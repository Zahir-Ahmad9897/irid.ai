from fastapi import APIRouter, Depends, status

from api.deps import (
    ensure_department_admin,
    ensure_org_admin,
    get_recognizer,
    limit_identity_deletion,
    require_enrollment_user,
    require_security_user,
)
from api.schemas import IdentityDeletionResponse, IdentitySummary
from api.schemas_admin import DeleteAllPayload, DeletionRequestPayload, DeletionReviewPayload
from api.security import require_admin
from api.services import identities as svc

router = APIRouter(tags=["identities"])


@router.get("/identities", response_model=list[IdentitySummary], status_code=status.HTTP_200_OK,
            summary="List all enrolled identities")
def list_identities(user: dict = Depends(require_security_user), recognizer=Depends(get_recognizer)):
    require_admin(user)
    return svc.list_gallery(recognizer, user)


@router.delete("/identities/{name}", response_model=IdentityDeletionResponse,
               status_code=status.HTTP_200_OK, summary="Delete an identity")
def delete_identity(name: str, user: dict = Depends(require_security_user),
                    recognizer=Depends(get_recognizer),
                    _rate_limit=Depends(limit_identity_deletion)):
    ensure_org_admin(user)
    return svc.delete_by_name(recognizer, user, name)


@router.get("/tenant-identities", summary="List organization-scoped identities and deletion history")
def list_tenant_identities(user: dict = Depends(require_enrollment_user)):
    ensure_org_admin(user)
    return svc.tenant_overview(user)


@router.delete("/tenant-identities/{identity_id}", summary="Delete one organization identity")
def delete_tenant_identity(identity_id: str, user: dict = Depends(require_enrollment_user),
                           recognizer=Depends(get_recognizer),
                           _rate_limit=Depends(limit_identity_deletion)):
    return svc.delete_tenant_identity(recognizer, user, identity_id)


@router.post("/tenant-identities/{identity_id}/deletion-request", status_code=201)
def request_identity_deletion(identity_id: str, payload: DeletionRequestPayload,
                              user: dict = Depends(require_enrollment_user),
                              _rate_limit=Depends(limit_identity_deletion)):
    ensure_department_admin(user)
    return svc.request_deletion(user, identity_id, payload.reason)


@router.post("/identity-deletion-requests/{request_id}/review")
def review_identity_deletion(request_id: str, payload: DeletionReviewPayload,
                             user: dict = Depends(require_enrollment_user),
                             recognizer=Depends(get_recognizer),
                             _rate_limit=Depends(limit_identity_deletion)):
    ensure_org_admin(user)
    return svc.review_deletion(recognizer, user, request_id, payload.decision, payload.reason)


@router.delete("/tenant-identities", summary="Remove every biometric enrollment in one organization")
def delete_all_tenant_identities(payload: DeleteAllPayload, user: dict = Depends(require_enrollment_user),
                                 recognizer=Depends(get_recognizer),
                                 _rate_limit=Depends(limit_identity_deletion)):
    ensure_org_admin(user)
    return svc.delete_all(recognizer, user, payload.confirmation, payload.reason)
