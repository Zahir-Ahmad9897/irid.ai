async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`/api/management${path}`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
  } catch {
    throw new Error('The server could not be reached. Check that the services are running, then try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fallback = response.status === 401
      ? 'Your session has expired. Sign in again and retry.'
      : response.status === 403
        ? 'You do not have permission to perform this action.'
        : response.status === 404 && path.startsWith('/academic/semesters/')
          ? 'Semester edit/delete is not available in the running backend yet. Restart the auth-service or unified backend, then try again.'
        : response.status >= 500
          ? 'The service is temporarily unavailable. Your changes were not saved; please try again.'
          : 'The request could not be completed. Check the entered information and try again.';
    throw new Error(data?.error?.message || data?.detail || fallback);
  }
  return data;
}

export const managementApi = {
  context: () => request('/context'),
  listDepartmentEnrollments: (query = '', type = 'student') => request(`/department-enrollments?query=${encodeURIComponent(query)}&type=${encodeURIComponent(type)}`),
  listOrganizations: (query = '') => request(`/organizations?query=${encodeURIComponent(query)}`),
  createOrganization: (input) => request('/organizations', { method: 'POST', body: JSON.stringify(input) }),
  suspendOrganization: (organizationId, input) => request(`/organizations/${encodeURIComponent(organizationId)}/suspension`, { method: 'POST', body: JSON.stringify(input) }),
  setEntitlement: (organizationId, moduleKey, status) => request(`/organizations/${encodeURIComponent(organizationId)}/entitlements/${encodeURIComponent(moduleKey)}`, {
    method: 'PUT', body: JSON.stringify({ status }),
  }),
  createDepartment: (input) => request('/departments', { method: 'POST', body: JSON.stringify(input) }),
  academicCatalog: () => request('/academic/catalog'),
  createTeacher: (input) => request('/academic/teachers', { method: 'POST', body: JSON.stringify(input) }),
  updateTeacher: (teacherId, input) => request(`/academic/teachers/${encodeURIComponent(teacherId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  createAcademicResource: (input) => request('/academic/resources', { method: 'POST', body: JSON.stringify(input) }),
  updateSemester: (semesterId, input) => request(`/academic/semesters/${encodeURIComponent(semesterId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  removeSemester: (semesterId, reason) => request(`/academic/semesters/${encodeURIComponent(semesterId)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  setSemesterActive: (semesterId, active) => request(`/academic/semesters/${encodeURIComponent(semesterId)}/active`, { method: 'PATCH', body: JSON.stringify({ active }) }),
  createAcademicSection: (input) => request('/academic/sections', { method: 'POST', body: JSON.stringify(input) }),
  semesterChangeRequests: () => request('/academic/semester-change-requests'),
  requestSemesterChange: (semesterId, input) => request(`/academic/semesters/${encodeURIComponent(semesterId)}/change-request`, { method: 'POST', body: JSON.stringify(input) }),
  reviewSemesterChange: (requestId, input) => request(`/academic/semester-change-requests/${encodeURIComponent(requestId)}/review`, { method: 'POST', body: JSON.stringify(input) }),
  removeRoom: (roomId, reason) => request(`/academic/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  removeCourse: (courseId, reason) => request(`/academic/courses/${encodeURIComponent(courseId)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  teacherSchedule: () => request('/teacher/schedule'),
  teacherGradebook: (offeringId) => request(`/teacher/gradebook/${encodeURIComponent(offeringId)}`),
  saveTeacherScore: (offeringId, input) => request(`/teacher/gradebook/${encodeURIComponent(offeringId)}/scores`, { method: 'PUT', body: JSON.stringify(input) }),
  submitTeacherGradebook: (offeringId) => request(`/teacher/gradebook/${encodeURIComponent(offeringId)}/submit`, { method: 'POST' }),
  incidents: (page = 1, status = 'all') => request(`/incidents?page=${encodeURIComponent(page)}&status=${encodeURIComponent(status)}`),
  createIncident: (input) => request('/incidents', { method: 'POST', body: JSON.stringify(input) }),
  updateIncidentStatus: (id, input) => request(`/incidents/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify(input) }),
  notifications: () => request('/notifications'),
  markNotificationRead: (id) => request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  announcements: () => request('/announcements'),
  startClass: (input) => request('/teacher/sessions/start', { method: 'POST', body: JSON.stringify(input) }),
  endClass: (sessionId) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/end`, { method: 'POST' }),
  sessionAttendance: (sessionId) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/attendance`),
  reviewAttendance: (sessionId, records) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/attendance`, { method: 'PUT', body: JSON.stringify({ records }) }),
  finalizeAttendance: (sessionId) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/finalize`, { method: 'POST' }),
  listCameras: () => request('/cameras'),
  createCamera: (input) => request('/cameras', { method: 'POST', body: JSON.stringify(input) }),
  setCameraState: (cameraId, enabled) => request(`/cameras/${encodeURIComponent(cameraId)}/state`, { method: 'PUT', body: JSON.stringify({ enabled }) }),
  archiveCamera: (cameraId) => request(`/cameras/${encodeURIComponent(cameraId)}`, { method: 'DELETE' }),
  organizationDepartments: () => request('/organization/departments'),
  removeDepartment: (id, reason) => request(`/organization/departments/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  removeDepartmentAdmin: (id, reason) => request(`/organization/department-admins/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  replaceDepartmentAdmin: (departmentId, input) => request(`/organization/departments/${encodeURIComponent(departmentId)}/administrator`, { method: 'POST', body: JSON.stringify(input) }),
  createAnnouncement: (input) => request('/announcements', { method: 'POST', body: JSON.stringify(input) }),
  adminSaveScore: (offeringId, input) => request(`/academic/gradebook/${encodeURIComponent(offeringId)}/scores`, { method: 'PUT', body: JSON.stringify(input) }),
  adminGradebook: (offeringId) => request(`/academic/gradebook/${encodeURIComponent(offeringId)}`),
  adminReviewAttendance: (sessionId, input) => request(`/academic/sessions/${encodeURIComponent(sessionId)}/attendance`, { method: 'PUT', body: JSON.stringify(input) }),
  generateTimetable: (payload) => request('/timetable/generate', { method: 'POST', body: JSON.stringify(payload) }),
  timetableJob: (jobId) => request(`/timetable/jobs/${encodeURIComponent(jobId)}`),
};
