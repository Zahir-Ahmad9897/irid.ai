"""Enrollment business rules."""
import hashlib
import json
from dataclasses import dataclass, field
from uuid import NAMESPACE_URL, uuid4, uuid5

import numpy as np

from api.core.errors import DomainError
from api.repositories import academics, departments, identities
from api.schemas import EnrollmentResponse
from src.config import ARCFACE_MODEL_VERSION
from src.db import (
    activate_biometric_enrollment,
    fail_biometric_enrollment,
    insert_biometric_identity,
    mark_enrollment_vector_committed,
)
from src.vector_store import VectorIdentity, VectorStoreError, VectorValidationError


@dataclass
class EnrollmentCommand:
    name: str
    registration_number: str | None = None
    department_id: str | None = None
    person_type: str = "student"
    semester_id: str | None = None
    batch_number: str | None = None
    enrollment_year: int | None = None
    intake_term: str = "fall"
    course_offering_ids: list[str] = field(default_factory=list)
    require_class_metadata: bool = False
    idempotency_key: str | None = None
    consent_purpose: str | None = None
    consent_legal_basis: str | None = None
    consent_policy_version: str | None = None
    consent_evidence_reference: str | None = None


def enroll_person(recognizer, user: dict, cmd: EnrollmentCommand, image: np.ndarray) -> EnrollmentResponse:
    clean_name = cmd.name.strip()
    if not clean_name:
        raise DomainError(400, "Name parameter cannot be empty.")
    if not cmd.consent_purpose or not cmd.consent_policy_version or cmd.consent_legal_basis not in {"consent", "legitimate_interest", "legal_obligation", "contract"}:
        raise DomainError(400, "A consent purpose, legal basis, and policy version are required for biometric enrollment.")

    org_id = user["organization_id"]
    role = user.get("organization_role")
    department_ids = user.get("department_ids") or []
    if role == "department_admin" and len(department_ids) != 1:
        raise DomainError(403, "Exactly one assigned department is required for enrollment.")

    registration = cmd.registration_number.strip().upper() if cmd.registration_number else None
    selected_department = department_ids[0] if len(department_ids) == 1 else cmd.department_id

    if role == "department_admin" and not registration:
        raise DomainError(400, "Registration number is required for student enrollment.")
    if role in {"owner", "org_admin"} and not selected_department:
        raise DomainError(400, "Department is required for organization enrollment.")
    if cmd.person_type == "student" and not registration:
        raise DomainError(400, "Registration number is required for student enrollment.")
    if cmd.person_type == "student" and cmd.require_class_metadata:
        if not (cmd.batch_number or "").strip() or cmd.enrollment_year is None:
            raise DomainError(400, "Batch number and enrollment year are required.")
        if cmd.enrollment_year < 2000 or cmd.enrollment_year > 2100:
            raise DomainError(400, "Enrollment year must be between 2000 and 2100.")
        if cmd.intake_term not in {"fall", "spring"}:
            raise DomainError(400, "Intake term must be Fall or Spring.")

    if not departments.get_active_department(selected_department, org_id):
        raise DomainError(403, "Department is outside your organization scope.")

    if cmd.person_type == "student" and cmd.semester_id:
        semester = academics.get_active_semester(cmd.semester_id, org_id, selected_department)
        valid = academics.list_valid_offering_ids(org_id, selected_department, cmd.semester_id, cmd.course_offering_ids)
        if not semester or len(valid) != len(set(cmd.course_offering_ids or [])):
            raise DomainError(400, "Selected semester or class course is outside the department.")

    prepared = recognizer.prepare_enrollment(image)
    if prepared["status"] == "error":
        raise DomainError(400, prepared["message"])

    is_student = cmd.person_type == "student"
    idempotency_key = (cmd.idempotency_key or str(uuid4())).strip()
    fingerprint = hashlib.sha256(json.dumps({
        "name": clean_name, "registration": registration,
        "department_id": str(selected_department), "person_type": cmd.person_type,
        "semester_id": cmd.semester_id if is_student else None,
        "batch_number": (cmd.batch_number or "").strip() if is_student else None,
        "enrollment_year": cmd.enrollment_year if is_student else None,
        "intake_term": cmd.intake_term if is_student else None,
        "course_offering_ids": sorted(set(cmd.course_offering_ids if is_student else [])),
        "model_version": ARCFACE_MODEL_VERSION,
    }, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    vector_point_id = str(uuid5(NAMESPACE_URL, f"iridai:{org_id}:{idempotency_key}:0"))
    try:
        metadata = insert_biometric_identity(
            organization_id=org_id, department_id=selected_department,
            gallery_name=clean_name, display_name=clean_name, enrolled_by_user_id=user["sub"],
            registration_number=registration, person_type=cmd.person_type,
            semester_id=cmd.semester_id if is_student else None,
            batch_number=(cmd.batch_number or "").strip() if is_student else None,
            enrollment_year=cmd.enrollment_year if is_student else None,
            intake_term=cmd.intake_term if is_student else "fall",
            course_offering_ids=cmd.course_offering_ids if is_student else [],
            idempotency_key=idempotency_key, request_fingerprint=fingerprint,
            vector_point_id=vector_point_id,
            consent_purpose=cmd.consent_purpose.strip(), consent_legal_basis=cmd.consent_legal_basis,
            consent_policy_version=cmd.consent_policy_version.strip(), consent_status="granted",
            consent_evidence_reference=cmd.consent_evidence_reference,
        )
    except ValueError as exc:
        raise DomainError(409, str(exc)) from exc

    person_id = metadata["person_id"]
    if not person_id:
        raise DomainError(409, "A stable person record is required for biometric enrollment.")

    was_active = metadata["operation_state"] == "active"
    try:
        result = recognizer.commit_enrollment(
            VectorIdentity(
                organization_id=org_id, person_id=person_id, display_name=clean_name,
                department_id=selected_department, person_type=cmd.person_type,
                model_version=ARCFACE_MODEL_VERSION,
            ),
            prepared["embedding"],
            point_id=metadata["vector_point_id"], idempotency_key=idempotency_key,
        )
    except (VectorStoreError, VectorValidationError) as exc:
        try:
            fail_biometric_enrollment(metadata["operation_id"], org_id, "Vector write or verification failed")
        except Exception:
            pass  # durable pending operation remains available to reconciliation
        raise DomainError(503, "Biometric enrollment could not be committed safely.") from exc

    if not was_active:
        try:
            mark_enrollment_vector_committed(metadata["operation_id"], org_id)
            activate_biometric_enrollment(metadata["operation_id"], org_id)
        except Exception as exc:
            # The deterministic vector is safe to rediscover. Do not attempt a
            # destructive compensation that could race a successful retry.
            raise DomainError(503, "Biometric enrollment is pending consistency recovery.") from exc

    enrolled_name = result["enrolled_name"]
    return EnrollmentResponse(
        status=result["status"], message=result["message"], enrolled_name=enrolled_name,
        samples_count=result.get("samples_count"), person_id=person_id,
    )


def append_person_sample(recognizer, user: dict, person_id: str, image: np.ndarray,
                         idempotency_key: str | None = None) -> EnrollmentResponse:
    org_id = user["organization_id"]
    department_scope = (user.get("department_ids") or []) if user.get("organization_role") == "department_admin" else None
    record = identities.get_active_person_for_sample(person_id, org_id, department_scope)
    if not record:
        raise DomainError(404, "An active biometric identity was not found in your scope.")
    prepared = recognizer.prepare_enrollment(image)
    if prepared["status"] == "error":
        raise DomainError(400, prepared["message"])
    key = (idempotency_key or str(uuid4())).strip()
    point_id = str(uuid5(NAMESPACE_URL, f"iridai:{org_id}:{key}:sample"))
    try:
        result = recognizer.commit_enrollment(
            VectorIdentity(
                organization_id=org_id, person_id=record["person_id"], display_name=record["display_name"],
                department_id=record["department_id"], person_type=record["person_type"],
                model_version=ARCFACE_MODEL_VERSION,
            ),
            prepared["embedding"], point_id=point_id, idempotency_key=key,
        )
        identities.record_sample_added(org_id, record["department_id"], record["person_id"], user["sub"], result.get("samples_count"))
    except (VectorStoreError, VectorValidationError) as exc:
        raise DomainError(503, "The biometric sample could not be committed safely.") from exc
    return EnrollmentResponse(
        status=result["status"], message=result["message"], enrolled_name=result["enrolled_name"],
        samples_count=result.get("samples_count"), person_id=record["person_id"],
    )
