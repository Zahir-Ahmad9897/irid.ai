from fastapi import APIRouter, Depends

from api.deps import ensure_org_admin, require_security_user
from api.security import require_role
from api.services import logs as svc

router = APIRouter(tags=["logs"])


@router.get("/logs", summary="Get paginated system recognition logs")
def get_logs(
    status: str | None = None,
    search: str | None = None,
    page: int = 1,
    page_size: int = 50,
    paginated: bool = False,
    user: dict = Depends(require_security_user),
):
    require_role(user, "owner", "org_admin", "department_admin", "log_viewer")
    return svc.list_logs(user, status, search, page, page_size, paginated)


@router.get("/audit-log", summary="Get deletion audit log")
def get_audit_log(user: dict = Depends(require_security_user)):
    ensure_org_admin(user)
    return svc.deletion_audit(user)


@router.get("/reports/recognition", summary="Count recognition events in the authorized scope")
def recognition_report(date: str | None = None, user: dict = Depends(require_security_user)):
    return svc.recognition_report(user, date)
