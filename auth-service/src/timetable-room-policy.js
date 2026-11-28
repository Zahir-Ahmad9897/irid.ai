// Fixed SQL fragment for a room (r) and the receiving semester (s).
// The caller must join both records to the authenticated organization.
export const eligibleTimetableRoomSql = `(r.department_id=s.department_id OR EXISTS (
  SELECT 1 FROM room_department_grants g
  WHERE g.room_id=r.id AND g.department_id=s.department_id AND g.revoked_at IS NULL
))`;
