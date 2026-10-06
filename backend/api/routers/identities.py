from fastapi import APIRouter, Depends, Header, status

from api.deps import (
    ensure_department_admin,
    ensure_org_admin,
    get_capacity,
    get_recognizer,
    limit_enrollment,
    limit_identity_deletion,
    require_enrollment_user,
    require_security_user,
)
from api.core.image_io import decode_base64_image
from api.core.inference import execute_inference
from api.schemas import Base64Image, EnrollmentResponse, IdentityDeletionResponse, IdentitySummary
from api.schemas_admin import DeleteAllPayload, DeletionRequestPayload, DeletionReviewPayload
from api.security import require_admin
from api.services import identities as svc
from api.services.enrollment import append_person_sample

router = APIRouter(tags=["identities"])


@router.post("/people/{person_id}/biometric-samples", response_model=EnrollmentResponse,
             summary="Add a recognition sample to an existing person")
async def add_biometric_sample(
    person_id: str, payload: Base64Image,
    idempotency_key: str | None = Header(None, alias="Idempotency-Key", min_length=8, max_length=128),
    user: dict = Depends(require_enrollment_user), recognizer=Depends(get_recognizer),
    capacity=Depends(get_capacity), _rate_limit=Depends(limit_enrollment),
):
    return await execute_inference(
        capacity,
        lambda: append_person_sample(recognizer, user, person_id, decode_base64_image(payload.image_base64), idempotency_key),
    )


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
