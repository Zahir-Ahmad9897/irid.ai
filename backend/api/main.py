"""
main.py
-------
FastAPI application defining HTTP endpoints for face enrollment 
and recognition using the ONNX FaceRecognizer engine.
"""

import logging
import json
import os
import base64
import binascii
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

import cv2
import numpy as np
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware

from api.schemas import (
    Base64EnrollmentRequest,
    Base64RecognitionRequest,
    DetectionPrediction,
    EnrollmentResponse,
    IdentityDeletionResponse,
    IdentitySummary,
    RecognitionResponse,
)
from src.config import DEFAULT_SIMILARITY_THRESHOLD
from src.runtime_config import assert_production_security_config
from src.recognizer import FaceRecognizer
from api.security import require_admin, require_module, require_role, require_user
from src.db import close_db, compensate_failed_vector_enrollment, init_db, insert_log, insert_audit, insert_biometric_identity, get_db
from src.config import ARCFACE_MODEL_VERSION
from src.camera_pipeline import allows_browser_capture, requires_liveness
from src.vector_store import VectorIdentity, VectorStoreError, VectorValidationError
from src.capacity import CapacityBusy, InferenceCapacity, validate_stream_affinity

assert_production_security_config(os.environ)

logger = logging.getLogger(__name__)

# Read allowed origins from environment variable (comma-separated).
# Default to localhost for local development.
CORS_ORIGINS = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",")

# 10 MB upload limit
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_IMAGE_PIXELS = 20_000_000


async def require_security_user(user: dict = Depends(require_user)) -> dict:
    require_module(user, "security")
    return user


async def require_enrollment_user(user: dict = Depends(require_user)) -> dict:
    if user.get("role") == "super_admin" or not user.get("organization_id"):
        raise HTTPException(status_code=403, detail="Tenant enrollment access required.")
    if not ({"security", "attendance_beta"} & set(user.get("modules") or [])):
        raise HTTPException(status_code=403, detail="No active module permits identity enrollment.")
    require_role(user, "owner", "org_admin", "department_admin")
    return user


async def require_attendance_user(user: dict = Depends(require_user)) -> dict:
    require_module(user, "attendance_beta")
    return user


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize heavy resources at startup, clean up on shutdown."""
    logger.info("Initializing PostgreSQL database...")
    init_db()
    app.state.inference_capacity = InferenceCapacity()
    try:
        logger.info("Loading FaceRecognizer model...")
        app.state.recognizer = FaceRecognizer()
        recover_biometric_deletions(app.state.recognizer)
        logger.info("FaceRecognizer ready.")
        yield
    finally:
        app.state.inference_capacity.close()
        close_db()
        logger.info("Shutting down.")


app = FastAPI(
    title="irid.ai API",
    description="irid.ai — Production-ready Face Recognition API using ArcFace ONNX and SCRFD.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


async def execute_inference(function, *args):
    try:
        return await app.state.inference_capacity.run(function, *args)
    except CapacityBusy as exc:
        raise HTTPException(
            status_code=503, detail=str(exc), headers={"Retry-After": "1"}
        ) from exc


def check_stream_affinity(mode: str, stream_id: str | None, header: str | None) -> None:
    try:
        validate_stream_affinity(
            mode, stream_id, header,
            required=os.getenv("REQUIRE_STREAM_AFFINITY_HEADER", "false").lower() == "true",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def decode_image_file(file_bytes: bytes) -> np.ndarray:
    """Decodes uploaded raw byte array into an OpenCV BGR image matrix."""
    if len(file_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Upload exceeds maximum size of {MAX_UPLOAD_BYTES // (1024*1024)} MB.",
        )
    nparr = np.frombuffer(file_bytes, np.uint8)
    image = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image file format or corrupted payload.",
        )
    if image.shape[0] * image.shape[1] > MAX_IMAGE_PIXELS:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Decoded image dimensions are too large.",
        )
    return image


def decode_base64_image(encoded: str) -> np.ndarray:
    """Strictly decode a bounded base64 image payload into an OpenCV matrix."""
    try:
        file_bytes = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid base64 image payload.",
        ) from exc
    return decode_image_file(file_bytes)


def recover_biometric_deletions(recognizer: FaceRecognizer) -> None:
    """Complete idempotent cross-store deletions left by an interrupted request."""
    with get_db() as conn:
        operations = conn.execute(
            "SELECT * FROM biometric_operations WHERE state IN ('requested','vector_deleted') ORDER BY created_at LIMIT 100"
        ).fetchall()
    for operation in operations:
        try:
            if operation["state"] == "requested":
                # Qdrant deletion is idempotent: zero points also means the desired
                # postcondition was already reached before an interrupted state update.
                recognizer.vector_store.delete_person(operation["organization_id"], str(operation["person_id"]))
                with get_db() as conn:
                    conn.execute("UPDATE biometric_operations SET state='vector_deleted',updated_at=NOW(),last_error=NULL WHERE id=%s", (operation["id"],))
            with get_db() as conn:
                conn.execute("UPDATE biometric_identity_records SET archived_at=COALESCE(archived_at,NOW()) WHERE id=%s AND organization_id=%s", (operation["identity_record_id"], operation["organization_id"]))
                conn.execute("UPDATE people SET enrollment_status='not_enrolled',updated_at=NOW() WHERE id=%s", (operation["person_id"],))
                conn.execute("UPDATE biometric_operations SET state='completed',updated_at=NOW(),last_error=NULL WHERE id=%s", (operation["id"],))
        except Exception:
            logger.exception("Biometric deletion recovery failed for operation %s", operation["id"])
            with get_db() as conn:
                conn.execute("UPDATE biometric_operations SET state='failed',updated_at=NOW(),last_error='Recovery failed; operator review required' WHERE id=%s", (operation["id"],))


def delete_biometric_record(record: dict, user: dict, reason: str) -> dict:
    operation_id = str(uuid4())
    with get_db() as conn:
        conn.execute(
            "INSERT INTO biometric_operations(id,organization_id,identity_record_id,person_id,operation,state,requested_by,reason) VALUES(%s,%s,%s,%s,'delete','requested',%s,%s)",
            (operation_id, user["organization_id"], record["id"], record["person_id"], user["sub"], reason),
        )
    result = app.state.recognizer.delete_identity(user["organization_id"], str(record["person_id"]), record["display_name"])
    if result["status"] == "error":
        with get_db() as conn:
            conn.execute("UPDATE biometric_operations SET state='failed',last_error='Vector deletion failed',updated_at=NOW() WHERE id=%s", (operation_id,))
        raise HTTPException(status_code=409, detail="Biometric gallery deletion failed; directory record was preserved.")
    with get_db() as conn:
        conn.execute("UPDATE biometric_operations SET state='vector_deleted',updated_at=NOW() WHERE id=%s", (operation_id,))
        conn.execute("UPDATE biometric_identity_records SET archived_at=NOW() WHERE id=%s AND organization_id=%s", (record["id"], user["organization_id"]))
        conn.execute("UPDATE people SET enrollment_status='not_enrolled',updated_at=NOW() WHERE id=%s", (record["person_id"],))
        conn.execute(
            "INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) VALUES(%s,%s,%s,'DELETE_IDENTITY','biometric_identity',%s,%s::jsonb,%s)",
            (user["organization_id"], record.get("department_id"), user["sub"], str(record["id"]), json.dumps({"name": record["display_name"], "operationId": operation_id}), reason),
        )
        conn.execute("UPDATE biometric_operations SET state='completed',updated_at=NOW() WHERE id=%s", (operation_id,))
    return result


def delete_legacy_biometric_record(record: dict, user: dict, reason: str) -> dict:
    """Remove a pre-person-directory identity without dropping tenant isolation."""
    reference = str(record.get("gallery_name") or record["display_name"])
    removed = app.state.recognizer.vector_store.delete_identity_reference(user["organization_id"], reference)
    if not removed and reference != record["display_name"]:
        removed = app.state.recognizer.vector_store.delete_identity_reference(user["organization_id"], record["display_name"])
    with get_db() as conn:
        conn.execute("UPDATE biometric_identity_records SET archived_at=NOW() WHERE id=%s AND organization_id=%s", (record["id"], user["organization_id"]))
        conn.execute(
            "INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) VALUES(%s,%s,%s,'DELETE_LEGACY_IDENTITY','biometric_identity',%s,%s::jsonb,%s)",
            (user["organization_id"], record.get("department_id"), user["sub"], str(record["id"]), json.dumps({"name": record["display_name"], "removedSamples": removed}), reason),
        )
    return {"status": "success", "removed_samples": removed}


def run_enrollment(name: str, image: np.ndarray, user: dict, registration_number: str | None = None, department_id: str | None = None, person_type: str = "student", semester_id: str | None = None, batch_number: str | None = None, course_offering_ids: list[str] | None = None, require_class_metadata: bool = False) -> EnrollmentResponse:
    clean_name = name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Name parameter cannot be empty.")
    department_ids = user.get("department_ids") or []
    if user.get("organization_role") == "department_admin" and len(department_ids) != 1:
        raise HTTPException(status_code=403, detail="Exactly one assigned department is required for enrollment.")
    clean_registration = registration_number.strip().upper() if registration_number else None
    selected_department = department_ids[0] if len(department_ids) == 1 else department_id
    if user.get("organization_role") == "department_admin" and not clean_registration:
        raise HTTPException(status_code=400, detail="Registration number is required for student enrollment.")
    if user.get("organization_role") in {"owner", "org_admin"} and not selected_department:
        raise HTTPException(status_code=400, detail="Department is required for organization enrollment.")
    if person_type == "student" and not clean_registration:
        raise HTTPException(status_code=400, detail="Registration number is required for student enrollment.")
    if person_type == "student" and require_class_metadata and (not semester_id or not (batch_number or "").strip() or not course_offering_ids):
        raise HTTPException(status_code=400, detail="Semester, batch number, and at least one class course are required.")
    with get_db() as conn:
        department = conn.execute(
            "SELECT id FROM departments WHERE id=%s AND organization_id=%s AND archived_at IS NULL",
            (selected_department, user["organization_id"]),
        ).fetchone()
    if not department:
        raise HTTPException(status_code=403, detail="Department is outside your organization scope.")
    if person_type == "student" and semester_id:
        with get_db() as conn:
            semester = conn.execute("SELECT id FROM academic_semesters WHERE id=%s AND organization_id=%s AND department_id=%s AND archived_at IS NULL", (semester_id,user["organization_id"],selected_department)).fetchone()
            valid_offerings = conn.execute("SELECT id::text AS id FROM course_offerings WHERE organization_id=%s AND department_id=%s AND semester_id=%s AND id=ANY(%s::uuid[]) AND archived_at IS NULL", (user["organization_id"],selected_department,semester_id,course_offering_ids or [])).fetchall()
        if not semester or len(valid_offerings) != len(set(course_offering_ids or [])):
            raise HTTPException(status_code=400, detail="Selected semester or class course is outside the department.")
    prepared = app.state.recognizer.prepare_enrollment(image)
    if prepared["status"] == "error":
        raise HTTPException(status_code=400, detail=prepared["message"])
    try:
        metadata = insert_biometric_identity(
            organization_id=user["organization_id"], department_id=selected_department,
            gallery_name=clean_name, display_name=clean_name, enrolled_by_user_id=user["sub"],
            registration_number=clean_registration, person_type=person_type,
            semester_id=semester_id if person_type == "student" else None,
            batch_number=(batch_number or "").strip() if person_type == "student" else None,
            course_offering_ids=course_offering_ids if person_type == "student" else [],
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    person_id = metadata["person_id"]
    if not person_id:
        raise HTTPException(status_code=409, detail="A stable person record is required for biometric enrollment.")
    try:
        result = app.state.recognizer.commit_enrollment(VectorIdentity(
            organization_id=user["organization_id"], person_id=person_id,
            display_name=clean_name, department_id=selected_department,
            person_type=person_type, model_version=ARCFACE_MODEL_VERSION,
        ), prepared["embedding"])
    except (VectorStoreError, VectorValidationError) as exc:
        compensate_failed_vector_enrollment(user["organization_id"], person_id, metadata["record_created"])
        raise HTTPException(status_code=503, detail="Biometric enrollment could not be committed safely.") from exc
    enrolled_name = result["enrolled_name"]
    insert_log(camera="System Enrollment", name=enrolled_name, status="known", confidence=1.0, organization_id=user["organization_id"], department_id=selected_department)
    insert_audit(action="ENROLL_IDENTITY", target=person_id, actor=user["sub"], organization_id=user["organization_id"])
    return EnrollmentResponse(
        status=result["status"],
        message=result["message"],
        enrolled_name=enrolled_name,
        samples_count=result.get("samples_count"),
        person_id=person_id,
    )


def run_recognition(
    image: np.ndarray,
    threshold: float,
    user: dict,
    mode: str = "image",
    stream_id: str | None = None,
    camera_id: str | None = None,
    session_id: str | None = None,
) -> RecognitionResponse:
    if mode == "video" and not stream_id:
        raise HTTPException(status_code=400, detail="Video recognition requires stream_id.")
    if session_id is None:
        require_role(user, "owner", "org_admin", "department_admin")
    # Kept in the request contract for older clients, but clients cannot lower
    # the deployment's acceptance rule. Calibration is an operator decision.
    threshold = DEFAULT_SIMILARITY_THRESHOLD
    camera_name = "Image verification"
    camera = None
    camera_purpose = None
    attendance_session_id = None
    attendance_updated = 0
    roster_person_ids = None
    if mode == "video":
        if not camera_id and not session_id:
            raise HTTPException(status_code=400, detail="Live security recognition requires a configured camera.")
        if camera_id:
            with get_db() as conn:
                camera = conn.execute(
                    """SELECT name,department_id,purpose,source_type FROM cameras WHERE id=%s AND organization_id=%s
                       AND purpose IN ('entrance','interior','exit','attendance') AND enabled AND archived_at IS NULL""",
                    (camera_id, user.get("organization_id")),
                ).fetchone()
            if not camera:
                raise HTTPException(status_code=403, detail="Camera is not enabled or is outside your organization scope.")
            if session_id is None and not allows_browser_capture(camera["purpose"], camera["source_type"]):
                raise HTTPException(status_code=403, detail="This camera must be processed by its configured deployment adapter.")
            if user.get("organization_role") == "department_admin" and str(camera["department_id"]) not in user.get("department_ids", []):
                raise HTTPException(status_code=403, detail="Camera is outside your department scope.")
            camera_name = camera["name"]
            camera_purpose = camera["purpose"]
        else:
            camera_name = "Teacher device camera"
            camera_purpose = "attendance"
        if camera_purpose == "attendance":
            if not session_id:
                raise HTTPException(status_code=403, detail="Use the assigned class attendance endpoint.")
            attendance_session_id = session_id
            with get_db() as conn:
                roster_person_ids = [
                    str(row["student_id"])
                    for row in conn.execute(
                        "SELECT student_id FROM attendance_records WHERE session_id=%s",
                        (session_id,),
                    ).fetchall()
                ]
    log_department_id = camera.get("department_id") if camera else ((user.get("department_ids") or [None])[0] if len(user.get("department_ids") or []) == 1 else None)
    actor = user.get("sub") or user.get("email") or "unknown"
    stream_key = f"{user['organization_id']}:{actor}:{camera_id}:{session_id}:{stream_id}" if mode == "video" else None
    predictions = []
    for pred in app.state.recognizer.recognize(
        image=image,
        organization_id=user["organization_id"],
        threshold=threshold,
        department_ids=user.get("department_ids") if user.get("organization_role") == "department_admin" else None,
        person_ids=roster_person_ids,
        mode=mode,
        stream_key=stream_key,
        # Camera purpose is authoritative. Security cameras skip PAD; classroom
        # attendance cameras fail closed unless temporal PAD reaches LIVE.
        require_liveness=requires_liveness(camera_purpose),
    ):
        predictions.append(DetectionPrediction(**{
            "bbox": pred["bbox"], "name": pred["name"],
            "similarity": pred["similarity"], "matched": pred["matched"],
            "liveness": pred["liveness"],
        }))
        liveness = pred.get("liveness")
        if camera_purpose == "attendance" and attendance_session_id and pred["matched"] and liveness and liveness["status"] == "live":
            with get_db() as conn:
                # Serialize with end/review/finalize operations on this row.
                active = conn.execute(
                    "SELECT id FROM class_sessions WHERE id=%s AND organization_id=%s "
                    "AND state='active' AND actual_end>NOW() FOR UPDATE",
                    (attendance_session_id, user["organization_id"]),
                ).fetchone()
                if not active:
                    continue
                updated = conn.execute(
                    """UPDATE attendance_records ar
                          SET evidence_status='live_match',first_seen_at=COALESCE(first_seen_at,NOW()),last_seen_at=NOW(),
                              best_similarity=GREATEST(COALESCE(best_similarity,-1),%s),updated_at=NOW()
                         FROM biometric_identity_records b
                        WHERE ar.session_id=%s AND b.organization_id=%s AND b.person_id=%s
                          AND b.person_id=ar.student_id AND b.archived_at IS NULL AND ar.status='unresolved'
                        RETURNING ar.student_id""",
                    (pred["similarity"], attendance_session_id, user.get("organization_id"), pred["person_id"]),
                ).fetchone()
            if updated:
                attendance_updated += 1
        if mode == "image" or pred.get("liveness_event", True):
            insert_log(
                camera=camera_name,
                name=pred["name"],
                status="known" if pred["matched"] else "unknown",
                confidence=pred["similarity"],
                liveness_status=liveness["status"] if liveness else None,
                liveness_score=liveness["score"] if liveness else None,
                liveness_model=liveness["model"] if liveness else None,
                liveness_frames=liveness["frames_evaluated"] if liveness else None,
                organization_id=user.get("organization_id"),
                department_id=log_department_id,
            )
    return RecognitionResponse(
        status="success", detected_faces=len(predictions), predictions=predictions,
        camera_purpose=camera_purpose, attendance_session_id=attendance_session_id,
        attendance_updated=attendance_updated,
    )


@app.get("/health", status_code=status.HTTP_200_OK)
def health_check() -> dict:
    """Health check endpoint to verify service status."""
    recognizer = app.state.recognizer
    model_health = recognizer.health_check()
    return {
        "status": "healthy" if model_health["vector_store_ready"] else "degraded",
        "recognition_model": recognizer.onnx_model_path.name,
        "liveness_model": recognizer.liveness_detector.model_id if recognizer.liveness_detector else None,
        **model_health,
    }


@app.post(
    "/enroll",
    response_model=EnrollmentResponse,
    status_code=status.HTTP_200_OK,
    summary="Enroll a new face identity",
)
async def enroll_face(
    name: str = Form(..., description="Name or unique ID of the person to enroll"),
    file: UploadFile = File(..., description="Image file containing a single face"),
    registration_number: str | None = Form(None, max_length=80),
    department_id: str | None = Form(None),
    person_type: str = Form("student", pattern="^(student|faculty)$"),
    semester_id: str | None = Form(None),
    batch_number: str | None = Form(None, max_length=80),
    user: dict = Depends(require_enrollment_user),
) -> EnrollmentResponse:
    """
    Enrolls a single person into the gallery database from an uploaded image.
    The uploaded image must contain exactly one detectable face.
    """
    if not name.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Name parameter cannot be empty.",
        )

    file_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    return await execute_inference(
        lambda: run_enrollment(
            name, decode_image_file(file_bytes), user, registration_number,
            department_id, person_type, semester_id, batch_number, [],
        )
    )


@app.post("/enroll/base64", response_model=EnrollmentResponse, summary="Enroll from a transient base64 image")
async def enroll_face_base64(
    payload: Base64EnrollmentRequest, user: dict = Depends(require_enrollment_user)
) -> EnrollmentResponse:
    return await execute_inference(lambda: run_enrollment(
        payload.name,
        decode_base64_image(payload.image_base64),
        user,
        payload.registration_number,
        payload.department_id,
        payload.person_type,
        payload.semester_id,
        payload.batch_number,
        payload.course_offering_ids,
        True,
    ))


@app.post(
    "/recognize",
    response_model=RecognitionResponse,
    status_code=status.HTTP_200_OK,
    summary="Recognize face(s) in an image",
)
async def recognize_face(
    file: UploadFile = File(..., description="Image file to scan and recognize"),
    threshold: float = Form(
        DEFAULT_SIMILARITY_THRESHOLD,
        ge=-1.0,
        le=1.0,
        description="Cosine similarity threshold for identification",
    ),
    mode: str = Form("image", pattern="^(image|video)$"),
    stream_id: str | None = Form(None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$"),
    camera_id: str | None = Form(None, min_length=36, max_length=36),
    recognition_stream: str | None = Header(None, alias="X-Recognition-Stream"),
    user: dict = Depends(require_security_user),
) -> RecognitionResponse:
    """
    Detects faces in an uploaded image and identifies them against the gallery database.
    """
    check_stream_affinity(mode, stream_id, recognition_stream)
    file_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    return await execute_inference(
        lambda: run_recognition(
            decode_image_file(file_bytes), threshold, user, mode, stream_id, camera_id,
        )
    )


@app.post("/recognize/base64", response_model=RecognitionResponse, summary="Recognize from a transient base64 image")
async def recognize_face_base64(
    payload: Base64RecognitionRequest,
    recognition_stream: str | None = Header(None, alias="X-Recognition-Stream"),
    user: dict = Depends(require_security_user),
) -> RecognitionResponse:
    check_stream_affinity(payload.mode, payload.stream_id, recognition_stream)
    return await execute_inference(lambda: run_recognition(
        decode_base64_image(payload.image_base64),
        payload.threshold,
        user,
        payload.mode,
        payload.stream_id,
        payload.camera_id,
    ))


@app.post(
    "/attendance/sessions/{session_id}/recognize/base64",
    response_model=RecognitionResponse,
    summary="Recognize attendance from a teacher-operated transient webcam frame",
)
async def recognize_attendance_base64(
    session_id: str,
    payload: Base64RecognitionRequest,
    recognition_stream: str | None = Header(None, alias="X-Recognition-Stream"),
    user: dict = Depends(require_attendance_user),
) -> RecognitionResponse:
    check_stream_affinity("video", payload.stream_id, recognition_stream)
    if user.get("organization_role") != "teacher":
        raise HTTPException(status_code=403, detail="Teacher attendance access required.")
    with get_db() as conn:
        session = conn.execute(
            """SELECT cs.camera_id::text AS camera_id
                 FROM class_sessions cs JOIN teachers t ON t.id=cs.teacher_id
                WHERE cs.id=%s AND cs.organization_id=%s AND t.user_id=%s AND cs.state='active'""",
            (session_id, user.get("organization_id"), user.get("sub")),
        ).fetchone()
    if not session:
        raise HTTPException(status_code=404, detail="Your active attendance session was not found.")
    return await execute_inference(lambda: run_recognition(
        decode_base64_image(payload.image_base64), payload.threshold, user,
        "video", payload.stream_id, None, session_id=session_id,
    ))


@app.get(
    "/identities",
    response_model=list[IdentitySummary],
    status_code=status.HTTP_200_OK,
    summary="List all enrolled identities",
)
def list_identities(user: dict = Depends(require_security_user)):
    """Returns a list of unique enrolled identities with their sample counts."""
    require_admin(user)
    recognizer = app.state.recognizer
    return recognizer.get_identities(user["organization_id"])


@app.get("/tenant-identities", summary="List organization-scoped identities and deletion history")
async def list_tenant_identities(user: dict = Depends(require_enrollment_user)):
    if user.get("organization_role") not in {"owner", "org_admin"}:
        raise HTTPException(status_code=403, detail="Organization-admin access required.")
    with get_db() as conn:
        identities = conn.execute(
            """SELECT b.id::text,b.display_name AS name,p.registration_number AS registration_number,
                      p.person_type,d.name AS department,b.enrolled_at
                 FROM biometric_identity_records b
                 LEFT JOIN people p ON p.id=b.person_id LEFT JOIN departments d ON d.id=b.department_id
                WHERE b.organization_id=%s AND b.archived_at IS NULL ORDER BY b.enrolled_at DESC LIMIT 500""",
            (user["organization_id"],),
        ).fetchall()
        deletions = conn.execute(
            """SELECT id,occurred_at AS timestamp,action,target_id,reason,
                      COALESCE(after_values->>'name',target_id) AS target
                 FROM tenant_audit_events WHERE organization_id=%s AND action='DELETE_IDENTITY'
                ORDER BY occurred_at DESC LIMIT 200""",
            (user["organization_id"],),
        ).fetchall()
        requests = conn.execute(
            """SELECT r.id::text,r.identity_record_id::text AS identity_id,b.display_name AS name,
                      r.reason,r.status,r.requested_at,r.review_reason
                 FROM identity_deletion_requests r JOIN biometric_identity_records b ON b.id=r.identity_record_id
                WHERE r.organization_id=%s ORDER BY r.requested_at DESC LIMIT 200""",
            (user["organization_id"],),
        ).fetchall()
    return {"identities": identities, "deletions": deletions, "deletion_requests": requests}


@app.delete("/tenant-identities/{identity_id}", summary="Delete one organization identity")
async def delete_tenant_identity(identity_id: str, user: dict = Depends(require_enrollment_user)):
    if user.get("organization_role") not in {"owner", "org_admin"}:
        raise HTTPException(status_code=403, detail="Organization-admin access required.")
    with get_db() as conn:
        record = conn.execute(
            """SELECT id,person_id,gallery_name,display_name,department_id FROM biometric_identity_records
                WHERE id=%s AND organization_id=%s AND archived_at IS NULL FOR UPDATE""",
            (identity_id, user["organization_id"]),
        ).fetchone()
        if not record:
            raise HTTPException(status_code=404, detail="Identity not found in your organization.")
    result = delete_biometric_record(record, user, "Confirmed by organization administrator") if record["person_id"] else delete_legacy_biometric_record(record, user, "Confirmed legacy cleanup by organization administrator")
    return {"deleted": True, "id": identity_id, "name": record["display_name"], "removed_samples": result["removed_samples"]}


@app.post("/tenant-identities/{identity_id}/deletion-request", status_code=201)
async def request_identity_deletion(identity_id: str, payload: dict, user: dict = Depends(require_enrollment_user)):
    if user.get("organization_role") != "department_admin":
        raise HTTPException(status_code=403, detail="Department-admin access required.")
    reason = str(payload.get("reason") or "").strip()
    if len(reason) < 5 or len(reason) > 500:
        raise HTTPException(status_code=400, detail="Provide a reason between 5 and 500 characters.")
    with get_db() as conn:
        record = conn.execute(
            """SELECT b.id,b.person_id,b.department_id FROM biometric_identity_records b
                WHERE b.id=%s AND b.organization_id=%s AND b.department_id=ANY(%s) AND b.archived_at IS NULL""",
            (identity_id, user["organization_id"], user.get("department_ids") or []),
        ).fetchone()
        if not record:
            raise HTTPException(status_code=404, detail="Identity not found in your assigned department.")
        try:
            request_id = str(uuid4())
            conn.execute("INSERT INTO identity_deletion_requests(id,organization_id,department_id,identity_record_id,person_id,requested_by_user_id,reason) VALUES(%s,%s,%s,%s,%s,%s,%s)", (request_id,user["organization_id"],record["department_id"],record["id"],record["person_id"],user["sub"],reason))
        except Exception as exc:
            raise HTTPException(status_code=409, detail="A deletion request for this identity is already pending.") from exc
    return {"id": request_id, "status": "pending"}


@app.post("/identity-deletion-requests/{request_id}/review")
async def review_identity_deletion(request_id: str, payload: dict, user: dict = Depends(require_enrollment_user)):
    if user.get("organization_role") not in {"owner", "org_admin"}:
        raise HTTPException(status_code=403, detail="Organization-admin access required.")
    decision = payload.get("decision")
    review_reason = str(payload.get("reason") or "").strip()
    if decision not in {"approved", "rejected"} or len(review_reason) < 3:
        raise HTTPException(status_code=400, detail="Choose approve or reject and provide a review reason.")
    with get_db() as conn:
        deletion = conn.execute("SELECT r.*,b.gallery_name,b.display_name FROM identity_deletion_requests r JOIN biometric_identity_records b ON b.id=r.identity_record_id WHERE r.id=%s AND r.organization_id=%s AND r.status='pending' FOR UPDATE", (request_id,user["organization_id"])).fetchone()
    if not deletion:
        raise HTTPException(status_code=404, detail="Pending deletion request not found.")
    if decision == "approved":
        identity_record = dict(deletion)
        identity_record["id"] = deletion["identity_record_id"]
        result = delete_biometric_record(identity_record, user, f"Approved request: {deletion['reason']}. Review: {review_reason}") if deletion["person_id"] else delete_legacy_biometric_record(identity_record, user, f"Approved request: {deletion['reason']}. Review: {review_reason}")
    else:
        result = {"removed_samples": 0}
    with get_db() as conn:
        conn.execute("UPDATE identity_deletion_requests SET status=%s,reviewed_by_user_id=%s,review_reason=%s,reviewed_at=NOW() WHERE id=%s", (decision,user["sub"],review_reason,request_id))
    return {"status": decision, "removed_samples": result["removed_samples"]}


@app.delete("/tenant-identities", summary="Remove every biometric enrollment in one organization")
async def delete_all_tenant_identities(payload: dict, user: dict = Depends(require_enrollment_user)):
    if user.get("organization_role") not in {"owner", "org_admin"}:
        raise HTTPException(status_code=403, detail="Organization-admin access required.")
    if payload.get("confirmation") != "DELETE ALL BIOMETRIC ENROLLMENTS":
        raise HTTPException(status_code=400, detail="Type the required confirmation phrase.")
    reason = str(payload.get("reason") or "").strip()
    if len(reason) < 5:
        raise HTTPException(status_code=400, detail="A cleanup reason is required.")
    removed = app.state.recognizer.vector_store.delete_organization(user["organization_id"])
    with get_db() as conn:
        records = conn.execute("UPDATE biometric_identity_records SET archived_at=NOW() WHERE organization_id=%s AND archived_at IS NULL RETURNING person_id", (user["organization_id"],)).fetchall()
        person_ids = [row["person_id"] for row in records if row["person_id"]]
        if person_ids:
            conn.execute("UPDATE people SET enrollment_status='not_enrolled',updated_at=NOW() WHERE organization_id=%s AND id=ANY(%s)", (user["organization_id"],person_ids))
        conn.execute("INSERT INTO tenant_audit_events(organization_id,actor_user_id,action,target_type,target_id,after_values,reason) VALUES(%s,%s,'DELETE_ALL_BIOMETRIC_ENROLLMENTS','organization',%s,%s::jsonb,%s)", (user["organization_id"],user["sub"],user["organization_id"],json.dumps({"records":len(records),"removedSamples":removed}),reason))
    return {"deleted_records": len(records), "removed_samples": removed}


@app.delete(
    "/identities/{name}",
    response_model=IdentityDeletionResponse,
    status_code=status.HTTP_200_OK,
    summary="Delete an identity",
)
async def delete_identity(name: str, user: dict = Depends(require_security_user)):
    """Deletes all embeddings for a given identity from the gallery."""
    if user.get("organization_role") not in {"owner", "org_admin"}:
        raise HTTPException(status_code=403, detail="Organization-admin access required.")
    with get_db() as conn:
        record = conn.execute(
            """SELECT id,person_id,display_name,department_id FROM biometric_identity_records
                 WHERE organization_id=%s AND display_name=%s AND archived_at IS NULL""",
            (user["organization_id"], name),
        ).fetchone()
    if not record or not record["person_id"]:
        raise HTTPException(status_code=404, detail="Identity was not found in your organization.")
    return delete_biometric_record(record, user, "Confirmed through legacy-compatible identity endpoint")


@app.get("/audit-log", status_code=status.HTTP_200_OK, summary="Get deletion audit log")
async def get_audit_log(user: dict = Depends(require_security_user)):
    """Return deletion events for the caller's organization only."""
    if user.get("organization_role") not in {"owner", "org_admin"}:
        raise HTTPException(status_code=403, detail="Organization-admin access required.")
    from api.audit_queries import deletion_audit_query
    query, params = deletion_audit_query(user.get("organization_id"))
    with get_db() as conn:
        rows = conn.execute(query, params).fetchall()
        return rows


@app.get("/reports/recognition", summary="Count recognition events in the authorized scope")
def recognition_report(date: str | None = None, user: dict = Depends(require_security_user)):
    """Aggregate all matching log rows in PostgreSQL rather than the first 500."""
    from datetime import date as date_type
    try:
        report_date = date_type.fromisoformat(date) if date else None
    except ValueError:
        raise HTTPException(status_code=422, detail="Date must use YYYY-MM-DD.") from None
    query = """SELECT COUNT(*) AS total,
                      COUNT(*) FILTER (WHERE status='known') AS known,
                      COUNT(*) FILTER (WHERE status='unknown') AS unknown
                 FROM system_logs WHERE organization_id=%s"""
    params = [user["organization_id"]]
    if user.get("organization_role") == "department_admin":
        departments = user.get("department_ids") or []
        if not departments:
            raise HTTPException(status_code=403, detail="Department assignment required.")
        query += " AND department_id = ANY(%s::uuid[])"
        params.append(departments)
    if report_date:
        query += " AND timestamp >= %s AND timestamp < %s"
        from datetime import timedelta
        params.extend([report_date, report_date + timedelta(days=1)])
    with get_db() as conn:
        counts = conn.execute(query, params).fetchone()
    return {"date": date, "total": counts["total"], "known": counts["known"], "unknown": counts["unknown"]}


@app.get("/logs", status_code=status.HTTP_200_OK, summary="Get paginated system recognition logs")
async def get_logs(
    status: str | None = None,
    search: str | None = None,
    page: int = 1,
    page_size: int = 50,
    paginated: bool = False,
    user: dict = Depends(require_security_user),
):
    """Return tenant-scoped recognition logs with bounded server pagination."""
    require_role(user, "owner", "org_admin", "department_admin", "log_viewer")
    if page < 1 or page_size < 1 or page_size > 200:
        raise HTTPException(status_code=400, detail="Page must be positive and page size must be between 1 and 200.")
    if status not in {None, "", "all", "known", "unknown"}:
        raise HTTPException(status_code=400, detail="Invalid recognition status filter.")

    where = ["organization_id = %s"]
    params: list[object] = [user["organization_id"]]
    if user.get("organization_role") == "department_admin":
        department_ids = user.get("department_ids") or []
        if not department_ids:
            raise HTTPException(status_code=403, detail="Department assignment required.")
        where.append("department_id = ANY(%s::uuid[])")
        params.append(department_ids)
    if status and status != "all":
        where.append("status = %s")
        params.append(status)
    if search:
        where.append("name ILIKE %s")
        params.append(f"%{search.strip()[:100]}%")

    clause = " AND ".join(where)
    with get_db() as conn:
        total = conn.execute(f"SELECT COUNT(*)::int AS count FROM system_logs WHERE {clause}", params).fetchone()["count"]
        rows = conn.execute(
            f"""SELECT * FROM system_logs WHERE {clause}
                ORDER BY timestamp DESC LIMIT %s OFFSET %s""",
            [*params, page_size, (page - 1) * page_size],
        ).fetchall()
    if not paginated:
        return rows
    return {
        "items": rows,
        "page": page,
        "pageSize": page_size,
        "total": total,
        "totalPages": max(1, (total + page_size - 1) // page_size),
        "filters": {"status": status or "all", "search": search or ""},
    }
