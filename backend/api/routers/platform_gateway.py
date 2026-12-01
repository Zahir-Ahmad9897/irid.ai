"""Private-service gateway for the unified backend deployment.

Better Auth remains the authority for sessions and passwords.  The timetable
solver is also kept isolated, but neither service needs a public listener: the
single FastAPI deployment proxies the small control-plane requests to loopback.
"""

from __future__ import annotations

import os
import json
import re
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response

from api.core.errors import DomainError
from api.security import require_module, require_role, require_user


router = APIRouter()
_gateway_ready = False

_CLIENT_TIMEOUT = httpx.Timeout(connect=2.0, read=65.0, write=10.0, pool=2.0)
_CLIENT_LIMITS = httpx.Limits(max_connections=100, max_keepalive_connections=20)

_HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "transfer-encoding", "upgrade", "content-length",
}


async def start_gateway() -> None:
    global _gateway_ready
    _gateway_ready = True


async def close_gateway() -> None:
    global _gateway_ready
    _gateway_ready = False


def _new_gateway_client() -> httpx.AsyncClient:
    # A client cookie jar must never be shared across public requests. Better
    # Auth sets session cookies, and a shared AsyncClient would replay one
    # user's cookie into later requests from a different browser.
    return httpx.AsyncClient(timeout=_CLIENT_TIMEOUT, limits=_CLIENT_LIMITS)


async def _proxy(
    request: Request,
    upstream: str,
    path: str,
    *,
    trusted_headers: dict[str, str] | None = None,
    body: bytes | None = None,
) -> Response:
    """Forward one request to a loopback service.

    ``trusted_headers`` are set by the gateway from the verified identity. Any
    client-supplied header with the same name is dropped first so a browser can
    never impersonate the gateway's own assertions (for example job ownership).
    """
    if not _gateway_ready:
        raise DomainError(503, "The platform gateway is not ready.")
    url = f"{upstream.rstrip('/')}/{path.lstrip('/')}"
    reserved = {name.lower() for name in (trusted_headers or {})}
    headers = {
        name: value for name, value in request.headers.items()
        if name.lower() not in _HOP_BY_HOP and name.lower() != "host" and name.lower() not in reserved
        and not (body is not None and name.lower() == "content-length")
    }
    headers["x-forwarded-host"] = request.headers.get("host", "")
    headers["x-forwarded-proto"] = request.url.scheme
    # One request id across gateway and upstream logs (FR-OPS-OBSERVE-001).
    request_id = getattr(request.state, "request_id", None)
    if request_id:
        headers["x-request-id"] = request_id
    headers.update(trusted_headers or {})
    try:
        async with _new_gateway_client() as client:
            upstream_response = await client.request(
                request.method,
                url,
                params=request.query_params,
                content=body if body is not None else await request.body(),
                headers=headers,
            )
    except httpx.HTTPError as exc:
        # Connect/read/pool timeouts, protocol errors and disconnects all mean
        # the same thing to the caller: the module is unavailable right now.
        raise DomainError(503, "A required backend module is temporarily unavailable.") from exc

    content = upstream_response.content
    content_type = upstream_response.headers.get("content-type", "")
    if upstream_response.status_code >= 400 and "json" not in content_type.lower():
        # Keep one error envelope for the frontend: a crashed upstream must not
        # surface as plain-text "Internal Server Error".
        content = json.dumps({"detail": "A required backend module returned an unexpected response."}).encode()
        response = Response(content=content, status_code=upstream_response.status_code, media_type="application/json")
        return response
    response = Response(content=content, status_code=upstream_response.status_code)
    for name, value in upstream_response.headers.multi_items():
        if name.lower() not in _HOP_BY_HOP:
            response.headers.append(name, value)
    return response


AUTH_UPSTREAM = os.getenv("INTERNAL_AUTH_URL", "http://127.0.0.1:3005")
TIMETABLE_UPSTREAM = os.getenv("INTERNAL_TIMETABLE_URL", "http://127.0.0.1:8020")


@router.api_route("/api/auth/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def auth_gateway(request: Request, path: str) -> Response:
    return await _proxy(request, AUTH_UPSTREAM, f"api/auth/{path}")


@router.api_route("/api/management/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def management_gateway(request: Request, path: str) -> Response:
    return await _proxy(request, AUTH_UPSTREAM, f"api/management/{path}")


@router.api_route("/api/public/{path:path}", methods=["POST", "OPTIONS"])
async def public_auth_gateway(request: Request, path: str) -> Response:
    return await _proxy(request, AUTH_UPSTREAM, f"api/public/{path}")


# One bounded input contract for every data source (institution catalog and
# manual workspace). The solver's own request model keeps larger defensive
# bounds, so a request that passes here is never rejected later with a raw 422.
# The auth-service workspace policy mirrors these numbers for saved drafts.
TIMETABLE_COLLECTION_LIMITS = {
    "departments": (50, "departments"),
    "teachers": (2000, "teachers"),
    "rooms": (2000, "rooms and labs"),
    "batches": (64, "active semesters"),
    "sections": (1400, "sections"),
    "courses": (10000, "course assignments"),
}
TIMETABLE_OWNER_HEADER = "x-timetable-owner"


def _timetable_owner_key(user: dict) -> str:
    """Stable per-identity key the solver uses to bind jobs to their creator."""
    if user.get("account_type") == "external_user":
        return f"external_user:-:{user.get('sub', '')}"
    return f"member:{user.get('organization_id') or '-'}:{user.get('sub', '')}"


def _check_collection_limits(payload: dict) -> None:
    for key, (limit, label) in TIMETABLE_COLLECTION_LIMITS.items():
        value = payload.get(key)
        if value is None:
            continue
        if not isinstance(value, list):
            raise HTTPException(status_code=400, detail=f"Timetable {label} must be a list.")
        if len(value) > limit:
            raise HTTPException(
                status_code=400,
                detail=f"Too many {label} in one generation ({len(value)}); the limit is {limit}. "
                       "Narrow the department or semester selection, or ask the platform team for a reviewed quota change.",
            )


def _validate_timetable_scope(payload: dict, user: dict) -> None:
    require_module(user, "timetable")
    _check_collection_limits(payload)
    data_source = payload.get("data_source")
    def preference_minute(value: str) -> int:
        try:
            hour, minute_value = (int(part) for part in value.split(":"))
        except (AttributeError, TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Teacher preference times must use 24-hour HH:MM values.") from None
        if hour not in range(24) or minute_value not in (0, 30):
            raise HTTPException(status_code=400, detail="Teacher preference times must use 30-minute boundaries.")
        return hour * 60 + minute_value
    for teacher in payload.get("teachers", []):
        preferred_start = teacher.get("preferred_start_time")
        preferred_end = teacher.get("preferred_end_time")
        if bool(preferred_start) != bool(preferred_end):
            raise HTTPException(status_code=400, detail="Teacher preferences require both a start and end time.")
        if teacher.get("preference_priority", "low") not in {"low", "medium", "high", "maximum"}:
            raise HTTPException(status_code=400, detail="Teacher preference priority must be low, medium, high, or maximum.")
        if preferred_start and preference_minute(preferred_start) >= preference_minute(preferred_end):
            raise HTTPException(status_code=400, detail="A teacher preferred start time must be before its end time.")
    if user.get("account_type") == "external_user" and data_source != "manual":
        raise HTTPException(status_code=403, detail="External timetable accounts can generate only from their manual workspace.")
    if data_source == "manual":
        collections = {key: payload.get(key) for key in ("departments", "teachers", "rooms", "batches", "sections", "courses")}
        if any(not isinstance(value, list) for value in collections.values()):
            raise HTTPException(status_code=400, detail="Manual timetable resources are missing. Save the workspace and generate again.")
        if not collections["departments"] or not collections["batches"] or not collections["courses"]:
            raise HTTPException(status_code=400, detail="Add departments, active semesters, and assigned courses before generating.")
        config = payload.get("config") or {}
        for field in ("day_start_time", "day_end_time", "break_start_time", "break_end_time"):
            if not isinstance(config.get(field), str):
                raise HTTPException(status_code=400, detail="Complete the timetable day settings before generating.")
        def minute(value: str) -> int:
            try:
                hour, minute_value = (int(part) for part in value.split(":"))
            except (AttributeError, TypeError, ValueError):
                raise HTTPException(status_code=400, detail="Timetable times must use 24-hour HH:MM values.") from None
            if hour not in range(24) or minute_value not in (0, 30):
                raise HTTPException(status_code=400, detail="Timetable times must use valid 30-minute boundaries.")
            return hour * 60 + minute_value
        start = minute(config["day_start_time"]); end = minute(config["day_end_time"])
        break_start = minute(config["break_start_time"]); break_end = minute(config["break_end_time"])
        if not start < break_start < break_end < end:
            raise HTTPException(status_code=400, detail="The break must be entirely inside the teaching day.")
        department_ids = {str(item.get("id")) for item in collections["departments"] if item.get("id")}
        teacher_by_id = {str(item.get("id")): item for item in collections["teachers"] if item.get("id")}
        batch_by_id = {str(item.get("id")): item for item in collections["batches"] if item.get("id")}
        section_by_id = {str(item.get("id")): item for item in collections["sections"] if item.get("id")}
        if len(department_ids) != len(collections["departments"]) or len(teacher_by_id) != len(collections["teachers"]) or len(batch_by_id) != len(collections["batches"]):
            raise HTTPException(status_code=400, detail="Manual timetable records require unique non-empty identifiers.")
        if any(str(item.get("home_dept")) not in department_ids for item in collections["teachers"]):
            raise HTTPException(status_code=400, detail="Every teacher must belong to a registered department.")
        if any(str(item.get("dept")) not in department_ids for item in collections["rooms"] + collections["batches"]):
            raise HTTPException(status_code=400, detail="Every room, lab, and semester must belong to a registered department.")
        if len(section_by_id) != len(collections["sections"]):
            raise HTTPException(status_code=400, detail="Manual timetable sections require unique non-empty identifiers.")
        for section in collections["sections"]:
            try:
                student_count = int(section.get("student_count"))
            except (TypeError, ValueError):
                student_count = 0
            if str(section.get("batch_id")) not in batch_by_id or not str(section.get("name") or "").strip() or student_count < 1:
                raise HTTPException(status_code=400, detail="Every section requires a registered semester, name, and positive student count.")
        for room in collections["rooms"]:
            allowed = room.get("allowed_departments") or []
            if not isinstance(allowed, list) or any(str(department_id) not in department_ids or str(department_id) == str(room.get("dept")) for department_id in allowed):
                raise HTTPException(status_code=400, detail="A room can be shared only with other registered departments.")
        for batch in collections["batches"]:
            days = batch.get("active_days")
            if not isinstance(days, list) or not days or any(type(day) is not int or day not in range(7) for day in days) or len(set(days)) != len(days):
                raise HTTPException(status_code=400, detail="Each semester requires unique active teaching days from Monday through Sunday.")
        for course in collections["courses"]:
            teacher = teacher_by_id.get(str(course.get("teacher"))); batch = batch_by_id.get(str(course.get("batch")))
            try:
                session_hours = float(course.get("session_hours")); sessions_per_week = course.get("sessions_per_week")
            except (TypeError, ValueError):
                raise HTTPException(status_code=400, detail="Every course requires session hours and sessions per week.") from None
            if not teacher or not batch or session_hours < .5 or session_hours > 3 or session_hours * 2 % 1 or type(sessions_per_week) is not int or sessions_per_week not in range(1, 8):
                raise HTTPException(status_code=400, detail="A course has invalid teacher, semester, duration, or weekly frequency data.")
            if str(course.get("owner_department")) not in department_ids:
                raise HTTPException(status_code=400, detail="Every course must belong to a registered department.")
            section_ids = course.get("sections") or []
            if not isinstance(section_ids, list) or any(str(section_id) not in section_by_id or str(section_by_id[str(section_id)].get("batch_id")) != str(course.get("batch")) for section_id in section_ids):
                raise HTTPException(status_code=400, detail="A course can use only sections from its selected semester.")
            cross_department = str(teacher.get("home_dept")) != str(batch.get("dept"))
            borrowed_course = bool(course.get("owner_department")) and str(course.get("owner_department")) != str(batch.get("dept"))
            if cross_department and (teacher.get("scheduling_type") != "secondary-capable" or course.get("assignment_role") != "secondary"):
                raise HTTPException(status_code=400, detail="Cross-department courses require a secondary-capable teacher and a secondary assignment.")
            if course.get("assignment_role") == "primary" and (cross_department or borrowed_course):
                raise HTTPException(status_code=400, detail="A primary assignment must use a home teacher and home-department course.")
            if course.get("assignment_role") == "secondary" and not (cross_department or borrowed_course):
                raise HTTPException(status_code=400, detail="A secondary assignment must borrow a teacher, offer another department course, or both.")
        return
    if user.get("account_type") == "external_user":
        raise HTTPException(status_code=403, detail="External timetable accounts cannot use institution system data.")
    require_role(user, "owner", "org_admin", "department_admin")
    resource_departments = {str(item.get("id")) for item in payload.get("departments", []) if item.get("id")}
    target_departments = {str(item.get("dept")) for item in payload.get("batches", []) if item.get("dept")}
    if not target_departments:
        target_departments = set(resource_departments)
    if not target_departments:
        raise HTTPException(status_code=400, detail="Select at least one department.")
    assigned = set(user.get("department_ids") or [])
    if user.get("organization_role") == "department_admin" and target_departments != assigned:
        raise HTTPException(status_code=403, detail="Department administrators can generate only their assigned department timetable.")
    # Organization-wide visibility does not confer borrowing rights.
    if ("enforce_ownership" in payload
            and payload.get("enforce_ownership") is not True):
        raise HTTPException(
            status_code=403,
            detail="Room-pooling policy does not match your organization role.",
        )
    config = payload.get("config") or {}
    from src.db import get_tenant_db
    with get_tenant_db(user['organization_id']) as conn:
        # Whole-institution validation joins hundreds of RLS-checked rows; give
        # this one transaction a longer budget than ordinary requests.
        conn.execute("SELECT set_config('statement_timeout', '30000ms', true)")
        settings_row = conn.execute(
            """SELECT day_start::text,day_end::text,break_start::text,
                      (break_start + make_interval(mins => break_duration_minutes))::time::text AS break_end
                 FROM organization_settings WHERE organization_id=%s""",
            (user["organization_id"],),
        ).fetchone()
        expected_settings = settings_row or {"day_start": "08:00:00", "day_end": "17:00:00", "break_start": "13:00:00", "break_end": "14:00:00"}
        submitted_settings = (config.get("day_start_time"), config.get("day_end_time"), config.get("break_start_time"), config.get("break_end_time"))
        authoritative_settings = tuple(str(expected_settings[key])[:5] for key in ("day_start", "day_end", "break_start", "break_end"))
        if submitted_settings != authoritative_settings:
            raise HTTPException(status_code=409, detail="Institution day settings changed. Refresh the catalog and generate again.")
        rows = conn.execute(
            "SELECT id::text FROM departments WHERE organization_id=%s AND id=ANY(%s::uuid[]) AND archived_at IS NULL",
            (user["organization_id"], list(resource_departments)),
        ).fetchall()
        if {row["id"] for row in rows} != resource_departments:
            raise HTTPException(status_code=403, detail="One or more selected departments are outside your organization scope.")

        batches = {str(item.get("id")): item for item in payload.get("batches", []) if item.get("id")}
        if batches:
            semester_rows = conn.execute(
                """SELECT id::text,department_id::text,active_weekdays FROM academic_semesters
                   WHERE organization_id=%s AND id=ANY(%s::uuid[]) AND is_active AND archived_at IS NULL""",
                (user["organization_id"], list(batches)),
            ).fetchall()
            authoritative = {row["id"]: row for row in semester_rows}
            for semester_id, submitted in batches.items():
                row = authoritative.get(semester_id)
                expected_days = [int(day) - 1 for day in row["active_weekdays"]] if row else []
                if (not row or str(submitted.get("dept")) != row["department_id"]
                        or submitted.get("active_days") != expected_days):
                    raise HTTPException(status_code=409, detail="Semester active-day settings changed. Refresh the catalog and generate again.")

        submitted_assignments = set()
        for course in payload.get("courses", []):
            try:
                course_id = str(UUID(str(course.get("id", "")).split(":", 1)[0]))
                teacher_id = str(UUID(str(course.get("teacher", ""))))
                semester_id = str(UUID(str(course.get("batch", ""))))
            except ValueError:
                raise HTTPException(status_code=400, detail="A timetable course, teacher, or semester identifier is invalid.") from None
            submitted_assignments.add((course_id, teacher_id, semester_id))
        if submitted_assignments:
            active_rows = conn.execute(
                """SELECT assignment.course_id::text,assignment.teacher_id::text,assignment.semester_id::text
                   FROM teacher_course_assignments assignment
                   JOIN teacher_course_qualifications qualification
                     ON qualification.course_id=assignment.course_id AND qualification.teacher_id=assignment.teacher_id
                   JOIN courses course ON course.id=assignment.course_id AND course.archived_at IS NULL
                   JOIN teachers teacher ON teacher.id=assignment.teacher_id AND teacher.archived_at IS NULL
                   JOIN academic_semesters semester ON semester.id=assignment.semester_id
                     AND semester.is_active AND semester.archived_at IS NULL
                   WHERE assignment.organization_id=%s AND assignment.archived_at IS NULL
                     AND assignment.course_id=ANY(%s::uuid[])
                     AND assignment.teacher_id=ANY(%s::uuid[])
                     AND assignment.semester_id=ANY(%s::uuid[])""",
                (user["organization_id"], [item[0] for item in submitted_assignments],
                 [item[1] for item in submitted_assignments], [item[2] for item in submitted_assignments]),
            ).fetchall()
            active_assignments = {(row["course_id"], row["teacher_id"], row["semester_id"]) for row in active_rows}
            if not submitted_assignments.issubset(active_assignments):
                raise HTTPException(status_code=409, detail="An active teacher-course assignment changed. Refresh the catalog and generate again.")

        submitted_rooms = {}
        for room in payload.get("rooms", []):
            try:
                room_id = str(UUID(str(room.get("id", ""))))
            except ValueError:
                raise HTTPException(status_code=400, detail="A timetable room identifier is invalid.") from None
            submitted_rooms[room_id] = room
        if len(submitted_rooms) != len(payload.get("rooms", [])):
            raise HTTPException(status_code=400, detail="Timetable rooms require unique identifiers.")
        if submitted_rooms:
            room_rows = conn.execute(
                """SELECT room.id::text,room.department_id::text,room.room_type,
                          COALESCE(room.capacity,60)::int AS capacity,
                          ARRAY(SELECT grant_row.department_id::text
                                  FROM room_department_grants grant_row
                                 WHERE grant_row.room_id=room.id AND grant_row.revoked_at IS NULL) AS allowed_departments
                     FROM rooms room
                    WHERE room.organization_id=%s AND room.id=ANY(%s::uuid[]) AND room.archived_at IS NULL""",
                (user["organization_id"], list(submitted_rooms)),
            ).fetchall()
            authoritative_rooms = {row["id"]: row for row in room_rows}
            for room_id, submitted in submitted_rooms.items():
                row = authoritative_rooms.get(room_id)
                try:
                    submitted_capacity = int(submitted.get("capacity") or 60)
                except (TypeError, ValueError):
                    raise HTTPException(status_code=400, detail="A timetable room capacity is invalid.") from None
                submitted_allowed = {str(value) for value in submitted.get("allowed_departments", [])}
                expected_allowed = {str(value) for value in (row["allowed_departments"] if row else [])}
                if (not row or str(submitted.get("dept")) != row["department_id"]
                        or submitted.get("type") != row["room_type"]
                        or submitted_capacity != row["capacity"]
                        or submitted_allowed != expected_allowed):
                    raise HTTPException(
                        status_code=409,
                        detail="Room ownership, capacity, or sharing approvals changed. Refresh the catalog and generate again.",
                    )
            # Organization administrators may pool every department's rooms and
            # labs without sharing requests; the solver still prefers home rooms
            # and the result marks each borrowed resource. Department
            # administrators remain limited to approved sharing grants.
            if user.get("organization_role") in {"owner", "org_admin"}:
                for room in payload.get("rooms", []):
                    room["allowed_departments"] = sorted(resource_departments - {str(room.get("dept"))})
    referenced = {
        str(item.get(key))
        for collection, key in (("teachers", "home_dept"), ("rooms", "dept"), ("batches", "dept"))
        for item in payload.get(collection, []) if item.get(key)
    }
    if not referenced.issubset(resource_departments):
        raise HTTPException(status_code=403, detail="Timetable resources contain a department outside the selected scope.")


# FR-TIMETABLE-STABILITY-001: the live timetable a minimal-change generation
# keeps. Read from PostgreSQL for the payload's semesters (already checked to be
# inside the caller's scope), never accepted from the browser.
MAX_LIVE_TIMETABLE_ROWS = 20000
_UUID_TEXT = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)


def _load_live_timetable(user: dict, payload: dict) -> list[dict]:
    if user.get("account_type") == "external_user" or payload.get("data_source") != "system":
        return []  # manual workspaces are never applied to the institution timetable
    semester_ids = sorted({str(batch.get("id")) for batch in payload.get("batches", [])
                           if _UUID_TEXT.match(str(batch.get("id", "")))})
    if not semester_ids:
        return []
    from src.db import get_tenant_db
    with get_tenant_db(user["organization_id"]) as conn:
        rows = conn.execute(
            """SELECT co.course_id::text AS course_id, co.semester_id::text AS semester_id,
                      te.section_id::text AS section_id, sec.code AS section_code,
                      te.room_id::text AS room_id, co.teacher_id::text AS teacher_id, te.day_of_week,
                      to_char(te.start_time, 'HH24:MI') AS start_time, to_char(te.end_time, 'HH24:MI') AS end_time
                 FROM timetable_entries te
                 JOIN course_offerings co ON co.id = te.offering_id
                 LEFT JOIN academic_sections sec ON sec.id = te.section_id
                WHERE te.organization_id = %s AND te.archived_at IS NULL AND co.semester_id = ANY(%s::uuid[])
                ORDER BY te.day_of_week, te.start_time
                LIMIT %s""",
            (user["organization_id"], semester_ids, MAX_LIVE_TIMETABLE_ROWS + 1),
        ).fetchall()
    if len(rows) > MAX_LIVE_TIMETABLE_ROWS:
        raise HTTPException(status_code=400, detail="The applied timetable is too large to keep during regeneration. "
                                                    "Generate without keeping it, or narrow the departments.")
    return [dict(row) for row in rows]


RULE_PROFILE_PATH = "rules/profile"


def _load_rule_profile(user: dict) -> dict | None:
    """The organization's stored rule profile; ``None`` means the default preset.

    External (manual-workspace) accounts have no organization profile.
    """
    if user.get("account_type") == "external_user":
        return None
    from src.db import get_tenant_db
    with get_tenant_db(user["organization_id"]) as conn:
        row = conn.execute(
            "SELECT timetable_rule_profile FROM organization_settings WHERE organization_id=%s",
            (user["organization_id"],),
        ).fetchone()
    return (row or {}).get("timetable_rule_profile")


def _save_rule_profile(user: dict, profile: dict) -> None:
    from src.db import get_tenant_db
    organization_id = user["organization_id"]
    with get_tenant_db(organization_id) as conn:
        before = conn.execute(
            "SELECT timetable_rule_profile FROM organization_settings WHERE organization_id=%s",
            (organization_id,),
        ).fetchone()
        conn.execute(
            """INSERT INTO organization_settings (organization_id, timetable_rule_profile, updated_at)
               VALUES (%s, %s::jsonb, NOW())
               ON CONFLICT (organization_id)
               DO UPDATE SET timetable_rule_profile=EXCLUDED.timetable_rule_profile, updated_at=NOW()""",
            (organization_id, json.dumps(profile)),
        )
        conn.execute(
            """INSERT INTO tenant_audit_events
                   (organization_id, actor_user_id, action, target_type, target_id, before_values, after_values)
               VALUES (%s, %s, 'UPDATE_TIMETABLE_RULES', 'organization', %s, %s::jsonb, %s::jsonb)""",
            (organization_id, user.get("sub"), organization_id,
             json.dumps((before or {}).get("timetable_rule_profile")), json.dumps(profile)),
        )


async def _validate_rule_profile_upstream(profile, user: dict) -> dict:
    """The timetable service owns the catalog; it validates and normalizes."""
    try:
        async with _new_gateway_client() as client:
            response = await client.post(
                f"{TIMETABLE_UPSTREAM.rstrip('/')}/timetable/rules/validate",
                json={"profile": profile},
                headers={TIMETABLE_OWNER_HEADER: _timetable_owner_key(user)},
            )
    except httpx.HTTPError as exc:
        raise DomainError(503, "A required backend module is temporarily unavailable.") from exc
    if response.status_code == 400:
        detail = response.json().get("detail") if "json" in response.headers.get("content-type", "") else None
        raise HTTPException(status_code=400, detail=detail or "The timetable rules are invalid.")
    if response.status_code != 200:
        raise DomainError(503, "A required backend module returned an unexpected response.")
    return response.json()["profile"]


async def _rule_profile_endpoint(request: Request, user: dict) -> Response:
    if request.method == "GET":
        payload = {"profile": _load_rule_profile(user),
                   "editable": user.get("organization_role") in {"owner", "org_admin"}}
        return Response(content=json.dumps(payload), media_type="application/json")
    if request.method != "PUT":
        raise HTTPException(status_code=405, detail="Method not allowed.")
    if user.get("account_type") == "external_user":
        raise HTTPException(status_code=403, detail="Only an organization administrator can change timetable rules.")
    # Org Admin only (product decision 2026-11-30); never trust a client role.
    require_role(user, "owner", "org_admin")
    try:
        body = json.loads(await request.body())
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Invalid timetable rules request.") from None
    if not isinstance(body, dict) or not isinstance(body.get("profile"), dict):
        raise HTTPException(status_code=400, detail="Invalid timetable rules request.")
    profile = await _validate_rule_profile_upstream(body["profile"], user)
    _save_rule_profile(user, profile)
    return Response(content=json.dumps({"profile": profile, "editable": True}), media_type="application/json")


@router.api_route("/timetable/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def timetable_gateway(request: Request, path: str, user: dict = Depends(require_user)) -> Response:
    require_module(user, "timetable")
    if user.get("account_type") != "external_user":
        require_role(user, "owner", "org_admin", "department_admin")
    if path == RULE_PROFILE_PATH:
        return await _rule_profile_endpoint(request, user)
    if request.method == "POST" and path == "rules/validate":
        raise HTTPException(status_code=404, detail="Not found.")
    if request.method == "POST" and path == "generate":
        try:
            payload = json.loads(await request.body())
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise HTTPException(status_code=400, detail="Invalid timetable request.") from None
        _validate_timetable_scope(payload, user)
        # The rule profile always comes from PostgreSQL, never from the browser.
        payload["rule_profile"] = _load_rule_profile(user)
        # So does the live timetable a minimal-change generation keeps.
        policy = payload.get("change_policy", "full")
        if policy not in ("full", "minimal"):
            raise HTTPException(status_code=400, detail="Change policy must be full or minimal.")
        payload["reference_sessions"] = _load_live_timetable(user, payload) if policy == "minimal" else None
        # Forward the validated payload: the gateway may widen room access for
        # organization administrators (see _validate_timetable_scope).
        body = json.dumps(payload).encode()
    else:
        body = None
    return await _proxy(
        request, TIMETABLE_UPSTREAM, f"timetable/{path}",
        trusted_headers={TIMETABLE_OWNER_HEADER: _timetable_owner_key(user)},
        body=body,
    )
