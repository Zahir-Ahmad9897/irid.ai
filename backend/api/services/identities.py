"""Identity administration: listing, deletion, deletion requests and review."""
from api.core.errors import DomainError
from api.repositories import identities as repo
from api.services.biometric_deletion import (
    delete_any,
    delete_biometric_record,
)


def list_gallery(recognizer, user):
    return recognizer.get_identities(user["organization_id"])


def tenant_overview(user):
    org = user["organization_id"]
    return {
        "identities": repo.list_active_identities(org),
        "deletions": repo.list_deletion_events(org),
        "deletion_requests": repo.list_deletion_requests(org),
    }


def delete_tenant_identity(recognizer, user, identity_id: str) -> dict:
    is_department_admin = user.get("organization_role") == "department_admin"
    record = (repo.get_active_record_in_departments(
        identity_id, user["organization_id"], user.get("department_ids") or []
    ) if is_department_admin else repo.get_active_record(identity_id, user["organization_id"]))
    if not record:
        raise DomainError(404, "Identity not found in your administration scope.")
    reason = ("Confirmed by department administrator" if is_department_admin
              else "Confirmed by organization administrator" if record["person_id"]
              else "Confirmed legacy cleanup by organization administrator")
    result = delete_any(recognizer, record, user, reason)
    return {"deleted": True, "id": identity_id, "name": record["display_name"],
            "removed_samples": result["removed_samples"]}


def delete_by_name(recognizer, user, name: str) -> dict:
    record = repo.get_active_record_by_name(user["organization_id"], name)
    if not record or not record["person_id"]:
        raise DomainError(404, "Identity was not found in your organization.")
    return delete_biometric_record(
        recognizer, record, user, "Confirmed through legacy-compatible identity endpoint"
    )


def request_deletion(user, identity_id: str, reason_raw: str | None) -> dict:
    reason = str(reason_raw or "").strip()
    if len(reason) < 5 or len(reason) > 500:
        raise DomainError(400, "Provide a reason between 5 and 500 characters.")
    record = repo.get_active_record_in_departments(
        identity_id, user["organization_id"], user.get("department_ids") or []
    )
    if not record:
        raise DomainError(404, "Identity not found in your assigned department.")
    try:
        request_id = repo.insert_deletion_request(user["organization_id"], record, user["sub"], reason)
    except repo.DuplicateDeletionRequest:
        raise DomainError(409, "A deletion request for this identity is already pending.") from None
    return {"id": request_id, "status": "pending"}


def review_deletion(recognizer, user, request_id: str, decision, reason_raw) -> dict:
    review_reason = str(reason_raw or "").strip()
    if decision not in {"approved", "rejected"} or len(review_reason) < 3:
        raise DomainError(400, "Choose approve or reject and provide a review reason.")
    deletion = repo.get_pending_request(request_id, user["organization_id"])
    if not deletion:
        raise DomainError(404, "Pending deletion request not found.")
    if decision == "approved":
        record = dict(deletion)
        record["id"] = deletion["identity_record_id"]
        result = delete_any(
            recognizer, record, user,
            f"Approved request: {deletion['reason']}. Review: {review_reason}",
        )
    else:
        result = {"removed_samples": 0}
    repo.set_request_review(request_id, decision, user["sub"], review_reason)
    return {"status": decision, "removed_samples": result["removed_samples"]}


def delete_all(recognizer, user, confirmation, reason_raw) -> dict:
    if confirmation != "DELETE ALL BIOMETRIC ENROLLMENTS":
        raise DomainError(400, "Type the required confirmation phrase.")
    reason = str(reason_raw or "").strip()
    if len(reason) < 5:
        raise DomainError(400, "A cleanup reason is required.")
    org = user["organization_id"]
    removed = recognizer.vector_store.delete_organization(org)
    count = repo.archive_all_for_organization(org, user["sub"], removed, reason)
    return {"deleted_records": count, "removed_samples": removed}
