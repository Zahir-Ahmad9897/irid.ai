export const ANNOUNCEMENT_LIMIT = 2000;

export function announcementAudienceFor(role) {
  if (role === 'owner' || role === 'org_admin') return 'department_admin';
  if (role === 'department_admin') return 'teacher';
  return null;
}

export function validateAnnouncementInput(body, role) {
  const targetRole = announcementAudienceFor(role);
  if (!targetRole) return { error: 'Only organization and department administrators may send announcements.' };
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!message) return { error: 'Announcement message is required.' };
  if (message.length > ANNOUNCEMENT_LIMIT) return { error: `Announcement message must not exceed ${ANNOUNCEMENT_LIMIT} characters.` };
  if (body?.targetRole && body.targetRole !== targetRole) return { error: `This account may announce only to ${targetRole === 'teacher' ? 'teachers' : 'department administrators'}.` };
  return { message, targetRole };
}
