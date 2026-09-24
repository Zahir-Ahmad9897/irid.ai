"""Enrollment business rules."""
from dataclasses import dataclass, field

import numpy as np

from api.core.errors import DomainError
from api.repositories import academics, departments
from api.schemas import EnrollmentResponse
from src.config import ARCFACE_MODEL_VERSION
from src.db import (
    compensate_failed_vector_enrollment,
    insert_audit,
    insert_biometric_identity,
    insert_log,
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
    course_offering_ids: list[str] = field(default_factory=list)
    require_class_metadata: bool = False


def enroll_person(recognizer, user: dict, cmd: EnrollmentCommand, image: np.ndarray) -> EnrollmentResponse:
    clean_name = cmd.name.strip()
    if not clean_name:
        raise DomainError(400, "Name parameter cannot be empty.")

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
    if (cmd.person_type == "student" and cmd.require_class_metadata
            and (not cmd.semester_id or not (cmd.batch_number or "").strip() or not cmd.course_offering_ids)):
        raise DomainError(400, "Semester, batch number, and at least one class course are required.")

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
    try:
        metadata = insert_biometric_identity(
            organization_id=org_id, department_id=selected_department,
            gallery_name=clean_name, display_name=clean_name, enrolled_by_user_id=user["sub"],
            registration_number=registration, person_type=cmd.person_type,
            semester_id=cmd.semester_id if is_student else None,
            batch_number=(cmd.batch_number or "").strip() if is_student else None,
            course_offering_ids=cmd.course_offering_ids if is_student else [],
        )
    except ValueError as exc:
        raise DomainError(409, str(exc)) from exc

    person_id = metadata["person_id"]
    if not person_id:
        raise DomainError(409, "A stable person record is required for biometric enrollment.")

    try:
        result = recognizer.commit_enrollment(
            VectorIdentity(
                organization_id=org_id, person_id=person_id, display_name=clean_name,
                department_id=selected_department, person_type=cmd.person_type,
                model_version=ARCFACE_MODEL_VERSION,
            ),
            prepared["embedding"],
        )
    except (VectorStoreError, VectorValidationError) as exc:
        compensate_failed_vector_enrollment(org_id, person_id, metadata["record_created"])
        raise DomainError(503, "Biometric enrollment could not be committed safely.") from exc

    enrolled_name = result["enrolled_name"]
    insert_log(camera="System Enrollment", name=enrolled_name, status="known", confidence=1.0,
               organization_id=org_id, department_id=selected_department)
    insert_audit(action="ENROLL_IDENTITY", target=person_id, actor=user["sub"], organization_id=org_id)
    return EnrollmentResponse(
        status=result["status"], message=result["message"], enrolled_name=enrolled_name,
        samples_count=result.get("samples_count"), person_id=person_id,
    )
