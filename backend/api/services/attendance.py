"""Teacher attendance session access."""
from api.core.errors import DomainError
from api.repositories import attendance

CLASS_ENDED_MESSAGE = "This class has ended. Close the camera and open the review to submit attendance."


def get_teacher_session_camera_id(user: dict, session_id: str) -> str | None:
    if user.get("organization_role") != "teacher":
        raise DomainError(403, "Teacher attendance access required.")
    session = attendance.get_teacher_active_session(session_id, user.get("organization_id"), user.get("sub"))
    if not session:
        raise DomainError(404, "Your active attendance session was not found.")
    if not session["is_live"]:
        raise DomainError(409, CLASS_ENDED_MESSAGE)
    return session["camera_id"]
