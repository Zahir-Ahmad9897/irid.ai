"""Fail-closed worker for unanimously approved department erasure requests."""
import asyncio
import logging

from psycopg import sql

from src.db import get_db

logger = logging.getLogger(__name__)


def _approved(limit: int = 10):
    with get_db() as conn:
        return conn.execute(
            "SELECT id::text,organization_id,department_id::text FROM department_deletion_requests "
            "WHERE status IN ('approved','processing') AND department_id IS NOT NULL ORDER BY requested_at LIMIT %s",
            (limit,),
        ).fetchall()


def _purge_relational(request_id: str, organization_id: str, department_id: str) -> None:
    """Delete department-scoped rows child-first; retain only governance/audit evidence."""
    with get_db() as conn:
        conn.execute("UPDATE department_deletion_requests SET status='processing',failure_message=NULL WHERE id=%s", (request_id,))
        tables = conn.execute(
            """WITH RECURSIVE scoped AS (
                 SELECT c.oid,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                 JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='department_id' AND NOT a.attisdropped
                 WHERE n.nspname='public' AND c.relkind='r' AND c.relname NOT IN
                   ('departments','department_deletion_requests','department_deletion_approvals','tenant_audit_events','audit_logs','system_logs')
               ), edges AS (
                 SELECT child.oid child_oid,parent.oid parent_oid FROM pg_constraint fk
                 JOIN scoped child ON child.oid=fk.conrelid JOIN scoped parent ON parent.oid=fk.confrelid WHERE fk.contype='f'
               ), depth(oid,value,path) AS (
                 SELECT oid,0,ARRAY[oid] FROM scoped UNION ALL
                 SELECT e.child_oid,d.value+1,d.path||e.child_oid FROM depth d JOIN edges e ON e.parent_oid=d.oid
                 WHERE NOT e.child_oid=ANY(d.path)
               ) SELECT s.relname,COALESCE(MAX(d.value),0)::int depth FROM scoped s LEFT JOIN depth d ON d.oid=s.oid
                 GROUP BY s.oid,s.relname ORDER BY depth DESC,s.relname"""
        ).fetchall()
        for table in tables:
            conn.execute(sql.SQL("DELETE FROM {} WHERE department_id=%s").format(sql.Identifier(table["relname"])), (department_id,))
        deleted = conn.execute("DELETE FROM departments WHERE id=%s AND organization_id=%s RETURNING id", (department_id, organization_id)).fetchone()
        if not deleted:
            raise RuntimeError("Department disappeared or crossed organization scope during purge")
        conn.execute(
            "UPDATE department_deletion_requests SET status='completed',resolved_at=NOW(),department_id=NULL WHERE id=%s",
            (request_id,),
        )


def recover_department_purges(recognizer) -> None:
    """Idempotently remove vectors first, then relational department data."""
    for request in _approved():
        try:
            recognizer.vector_store.delete_department(request["organization_id"], request["department_id"])
            _purge_relational(request["id"], request["organization_id"], request["department_id"])
        except Exception:
            logger.exception("Department purge failed for request %s", request["id"])
            with get_db() as conn:
                conn.execute(
                    "UPDATE department_deletion_requests SET status='failed',failure_message=%s WHERE id=%s",
                    ("Erasure failed safely; operator review and retry are required.", request["id"]),
                )


async def department_purge_worker(recognizer, interval_seconds: int = 60) -> None:
    while True:
        await asyncio.sleep(interval_seconds)
        await asyncio.to_thread(recover_department_purges, recognizer)
