import { createSafeRouter as Router } from './safe-router.js';
import { db } from './db.js';

const SEVERITIES = new Set(['low', 'medium', 'high', 'critical']);
const STATUSES = new Set(['open', 'investigating', 'resolved', 'closed']);

function error(response, status, message) {
  return response.status(status).json({ error: { message } });
}

async function incidentScope(request) {
  const membership = request.actor.memberships.find((item) => ['owner', 'org_admin', 'department_admin', 'log_viewer'].includes(item.role));
  if (!membership || !membership.securityEnabled) return null;
  if (membership.role !== 'department_admin') return { membership, departmentIds: null };
  const assigned = await db.query('SELECT department_id::text AS id FROM department_admin_assignments WHERE member_id=$1', [membership.memberId]);
  return { membership, departmentIds: assigned.rows.map((row) => row.id) };
}

export function createIncidentRouter() {
  const router = Router();

  router.get('/incidents', async (request, response) => {
    const scope = await incidentScope(request);
    if (!scope) return error(response, 403, 'Security incident access is not available.');
    const page = Math.max(1, Number.parseInt(request.query.page || '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(request.query.pageSize || '25', 10) || 25));
    const requestedStatus = String(request.query.status || 'all');
    if (requestedStatus !== 'all' && !STATUSES.has(requestedStatus)) return error(response, 400, 'Invalid incident status.');

    const where = ['i.organization_id=$1'];
    const params = [scope.membership.organizationId];
    if (scope.departmentIds) {
      params.push(scope.departmentIds);
      where.push(`i.department_id=ANY($${params.length}::uuid[])`);
    }
    if (requestedStatus !== 'all') {
      params.push(requestedStatus);
      where.push(`i.status=$${params.length}`);
    }

    try {
      const clause = where.join(' AND ');
      const total = await db.query(`SELECT COUNT(*)::int AS count FROM security_incidents i WHERE ${clause}`, params);
      const rows = await db.query(
        `SELECT i.id::text,i.title,i.description,i.severity,i.status,i.recognition_log_id AS "recognitionLogId",
                i.department_id::text AS "departmentId",d.name AS "departmentName",
                i.created_at AS "createdAt",i.updated_at AS "updatedAt",i.resolved_at AS "resolvedAt",
                i.resolution,creator.name AS "createdBy",assignee.name AS "assignedTo"
           FROM security_incidents i
           LEFT JOIN departments d ON d.id=i.department_id
           LEFT JOIN "user" creator ON creator.id=i.created_by_user_id
           LEFT JOIN "user" assignee ON assignee.id=i.assigned_to_user_id
          WHERE ${clause} ORDER BY
            CASE i.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
            i.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pageSize, (page - 1) * pageSize],
      );
      return response.json({ incidents: rows.rows, page, pageSize, total: total.rows[0].count, totalPages: Math.max(1, Math.ceil(total.rows[0].count / pageSize)) });
    } catch {
      return error(response, 503, 'Security incidents could not be loaded.');
    }
  });

  router.post('/incidents', async (request, response) => {
    const scope = await incidentScope(request);
    if (!scope || !['owner', 'org_admin', 'department_admin'].includes(scope.membership.role)) return error(response, 403, 'Incident creation requires administrator access.');
    const title = String(request.body?.title || '').trim();
    const description = String(request.body?.description || '').trim();
    const severity = String(request.body?.severity || '');
    const departmentId = request.body?.departmentId || null;
    if (title.length < 5 || title.length > 180 || description.length < 10 || description.length > 4000 || !SEVERITIES.has(severity)) {
      return error(response, 400, 'Provide a valid title, description, and severity.');
    }
    if (scope.departmentIds && (!departmentId || !scope.departmentIds.includes(departmentId))) return error(response, 403, 'The incident department is outside your scope.');

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const created = await client.query(
        `INSERT INTO security_incidents
          (organization_id,department_id,recognition_log_id,title,description,severity,created_by_user_id)
         VALUES($1,$2,$3,$4,$5,$6,$7)
         RETURNING id::text,title,severity,status,created_at AS "createdAt"`,
        [scope.membership.organizationId, departmentId, request.body?.recognitionLogId || null, title, description, severity, request.actor.user.id],
      );
      await client.query(
        `INSERT INTO security_incident_events(incident_id,actor_user_id,action,new_status,note)
         VALUES($1,$2,'CREATE','open',$3)`,
        [created.rows[0].id, request.actor.user.id, description],
      );
      await client.query('COMMIT');
      return response.status(201).json({ incident: created.rows[0] });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'The incident could not be created safely.');
    } finally {
      client.release();
    }
  });

  router.patch('/incidents/:incidentId/status', async (request, response) => {
    const scope = await incidentScope(request);
    if (!scope || !['owner', 'org_admin', 'department_admin'].includes(scope.membership.role)) return error(response, 403, 'Incident updates require administrator access.');
    const nextStatus = String(request.body?.status || '');
    const note = String(request.body?.note || '').trim();
    if (!STATUSES.has(nextStatus) || note.length < 5 || note.length > 2000) return error(response, 400, 'Choose a valid status and provide a review note.');

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const params = [request.params.incidentId, scope.membership.organizationId];
      let scoped = '';
      if (scope.departmentIds) {
        params.push(scope.departmentIds);
        scoped = ` AND department_id=ANY($${params.length}::uuid[])`;
      }
      const existing = await client.query(`SELECT id,status FROM security_incidents WHERE id=$1 AND organization_id=$2${scoped} FOR UPDATE`, params);
      if (!existing.rowCount) {
        await client.query('ROLLBACK');
        return error(response, 404, 'Incident not found in your authorized scope.');
      }
      await client.query(
        `UPDATE security_incidents SET status=$1::varchar(20),
           resolution=CASE WHEN $1::text IN ('resolved','closed') THEN $2 ELSE NULL END,
           resolved_at=CASE WHEN $1::text IN ('resolved','closed') THEN NOW() ELSE NULL END,
           updated_at=NOW() WHERE id=$3`,
        [nextStatus, note, request.params.incidentId],
      );
      await client.query(
        `INSERT INTO security_incident_events(incident_id,actor_user_id,action,previous_status,new_status,note)
         VALUES($1,$2,'STATUS_CHANGE',$3,$4,$5)`,
        [request.params.incidentId, request.actor.user.id, existing.rows[0].status, nextStatus, note],
      );
      await client.query('COMMIT');
      return response.json({ id: request.params.incidentId, status: nextStatus });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'The incident status could not be changed safely.');
    } finally {
      client.release();
    }
  });

  return router;
}
