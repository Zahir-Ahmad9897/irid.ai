from fastapi import APIRouter, Depends, File, Form, Header, UploadFile, status

from api.core.image_io import MAX_UPLOAD_BYTES, decode_base64_image, decode_image_file
from api.core.inference import execute_inference
from api.deps import get_capacity, get_recognizer, limit_enrollment, require_enrollment_user
from api.schemas import Base64EnrollmentRequest, EnrollmentResponse
from api.services.enrollment import EnrollmentCommand, enroll_person

router = APIRouter(tags=["enrollment"])


@router.post("/enroll", response_model=EnrollmentResponse, status_code=status.HTTP_200_OK,
             summary="Enroll a new face identity")
async def enroll_face(
    name: str = Form(..., description="Name or unique ID of the person to enroll"),
    file: UploadFile = File(..., description="Image file containing a single face"),
    registration_number: str | None = Form(None, max_length=80),
    department_id: str | None = Form(None),
    person_type: str = Form("student", pattern="^(student|faculty)$"),
    semester_id: str | None = Form(None),
    batch_number: str | None = Form(None, max_length=80),
    enrollment_year: int | None = Form(None, ge=2000, le=2100),
    intake_term: str = Form("fall", pattern="^(fall|spring)$"),
    idempotency_key: str | None = Header(None, alias="Idempotency-Key", min_length=8, max_length=128),
    consent_purpose: str | None = Form(None, max_length=160),
    consent_legal_basis: str | None = Form(None, pattern="^(consent|legitimate_interest|legal_obligation|contract)$"),
    consent_policy_version: str | None = Form(None, max_length=80),
    consent_evidence_reference: str | None = Form(None, max_length=240),
    user: dict = Depends(require_enrollment_user),
    _rate_limit=Depends(limit_enrollment),
    recognizer=Depends(get_recognizer),
    capacity=Depends(get_capacity),
) -> EnrollmentResponse:
    """Enrolls one person from an uploaded image that contains exactly one face."""
    file_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    cmd = EnrollmentCommand(
        name=name, registration_number=registration_number, department_id=department_id,
        person_type=person_type, semester_id=semester_id, batch_number=batch_number, enrollment_year=enrollment_year, intake_term=intake_term,
        idempotency_key=idempotency_key,
        consent_purpose=consent_purpose, consent_legal_basis=consent_legal_basis,
        consent_policy_version=consent_policy_version, consent_evidence_reference=consent_evidence_reference,
    )
    return await execute_inference(
        capacity, lambda: enroll_person(recognizer, user, cmd, decode_image_file(file_bytes))
    )


@router.post("/enroll/base64", response_model=EnrollmentResponse,
             summary="Enroll from a transient base64 image")
async def enroll_face_base64(
    payload: Base64EnrollmentRequest,
    idempotency_key: str | None = Header(None, alias="Idempotency-Key", min_length=8, max_length=128),
    user: dict = Depends(require_enrollment_user),
    _rate_limit=Depends(limit_enrollment),
    recognizer=Depends(get_recognizer),
    capacity=Depends(get_capacity),
) -> EnrollmentResponse:
    cmd = EnrollmentCommand(
        name=payload.name, registration_number=payload.registration_number,
        department_id=payload.department_id, person_type=payload.person_type,
        semester_id=payload.semester_id, batch_number=payload.batch_number, enrollment_year=payload.enrollment_year, intake_term=payload.intake_term,
        course_offering_ids=payload.course_offering_ids, require_class_metadata=True,
        idempotency_key=idempotency_key,
        consent_purpose=payload.consent_purpose, consent_legal_basis=payload.consent_legal_basis,
        consent_policy_version=payload.consent_policy_version, consent_evidence_reference=payload.consent_evidence_reference,
    )
    return await execute_inference(
        capacity, lambda: enroll_person(recognizer, user, cmd, decode_base64_image(payload.image_base64))
    )
