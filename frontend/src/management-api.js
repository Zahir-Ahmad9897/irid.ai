import { getApiAccessToken } from './auth-client.js';

// One error normalizer for every API client. Auth-service routes answer with
// `{ error: { code?, message } }`, FastAPI routes with `{ detail }` (a string or a
// validation list). The thrown Error also carries `status` and `data` so callers
// can react to 404/409/429 without parsing English text.
export function apiErrorMessage(data, fallback) {
  const detail = data?.error?.message || data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => {
      const location = Array.isArray(item?.loc) ? item.loc.filter((part) => part !== 'body').join(' → ') : '';
      return `${location ? `${location}: ` : ''}${item?.msg || 'Invalid value'}`;
    }).filter(Boolean);
    if (messages.length) return messages.join(' ');
  }
  if (detail && typeof detail === 'object' && typeof detail.message === 'string') return detail.message;
  return fallback;
}

export function apiError(response, data, fallback) {
  const failure = new Error(apiErrorMessage(data, fallback));
  failure.status = response.status;
  failure.code = data?.error?.code || null;
  failure.data = data;
  return failure;
}

export function networkError(message = 'The server could not be reached. Check your connection, then try again.') {
  const failure = new Error(message);
  failure.status = 0;
  failure.code = 'network';
  return failure;
}

export function fallbackMessage(response, { mutating = false, path = '' } = {}) {
  if (response.status === 401) return 'Your session has expired. Sign in again and retry.';
  if (response.status === 403) return 'You do not have permission to perform this action.';
  if (response.status === 404 && path.startsWith('/academic/semesters/')) return 'Semester edit/delete is not available in the running backend yet. Restart the auth-service or unified backend, then try again.';
  if (response.status === 409) return 'This record changed since you loaded it. Refresh and try again.';
  if (response.status === 429) return 'Too many requests right now. Wait a moment and try again.';
  if (response.status >= 500) return mutating
    ? 'The service is temporarily unavailable. Your changes were not saved; please try again.'
    : 'The service is temporarily unavailable. Try again shortly.';
  return 'The request could not be completed. Check the entered information and try again.';
}

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`/api/management${path}`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
  } catch {
    throw networkError('The server could not be reached. Check that the services are running, then try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const mutating = Boolean(options.method) && options.method !== 'GET';
    throw apiError(response, data, fallbackMessage(response, { mutating, path }));
  }
  return data;
}

async function timetableRequest(path, options = {}) {
  let response;
  try {
    const token = await getApiAccessToken();
    response = await fetch(`/api/timetable${path}`, {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(options.headers || {}) },
      ...options,
    });
  } catch {
    throw networkError('The timetable service could not be reached. Check that the local services are running.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const mutating = Boolean(options.method) && options.method !== 'GET';
    throw apiError(response, data, fallbackMessage(response, { mutating, path }));
  }
  return data;
}

export const managementApi = {
  context: () => request('/context'),
  timetableWorkspace: () => request('/timetable/workspace'),
  // `expectedUpdatedAt` enables optimistic concurrency: the server answers 409
  // with the live copy when another tab or device saved first. Omit it to force.
  saveTimetableWorkspace: (workspace, expectedUpdatedAt) => request('/timetable/workspace', { method: 'PUT', body: JSON.stringify(expectedUpdatedAt === undefined ? { workspace } : { workspace, expectedUpdatedAt }) }),
  externalTimetableClients: () => request('/external-timetable-clients'),
  signupRequests: () => request('/signup-requests'),
  reviewSignupRequest: (requestId, input) => request(`/signup-requests/${encodeURIComponent(requestId)}/review`, { method: 'POST', body: JSON.stringify(input) }),
  updateExternalTimetableSubscription: (userId, input) => request(`/external-timetable-clients/${encodeURIComponent(userId)}/subscription`, { method: 'PUT', body: JSON.stringify(input) }),
  listDepartmentEnrollments: (query = '', type = 'student', page = 1, pageSize = 10, departmentId = '', enrollmentYear = '', includeArchived = false) => request(`/department-enrollments?query=${encodeURIComponent(query)}&type=${encodeURIComponent(type)}&page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}&departmentId=${encodeURIComponent(departmentId)}&enrollmentYear=${encodeURIComponent(enrollmentYear)}&includeArchived=${includeArchived}`),
  updatePerson: (personId, input) => request(`/people/${encodeURIComponent(personId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  archivePerson: (personId, reason) => request(`/people/${encodeURIComponent(personId)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  restorePerson: (personId) => request(`/people/${encodeURIComponent(personId)}/restore`, { method: 'PATCH' }),
  // FR-BILLING-INVOICE-001: manual invoicing.
  listInvoices: (status = '') => request(`/invoices?status=${encodeURIComponent(status)}`),
  getInvoice: (invoiceId) => request(`/invoices/${encodeURIComponent(invoiceId)}`),
  createInvoice: (input) => request('/invoices', { method: 'POST', body: JSON.stringify(input) }),
  updateInvoice: (invoiceId, input) => request(`/invoices/${encodeURIComponent(invoiceId)}`, { method: 'PUT', body: JSON.stringify(input) }),
  issueInvoice: (invoiceId) => request(`/invoices/${encodeURIComponent(invoiceId)}/issue`, { method: 'POST' }),
  recordInvoicePayment: (invoiceId, input) => request(`/invoices/${encodeURIComponent(invoiceId)}/payment`, { method: 'POST', body: JSON.stringify(input) }),
  voidInvoice: (invoiceId, reason) => request(`/invoices/${encodeURIComponent(invoiceId)}/void`, { method: 'POST', body: JSON.stringify({ reason }) }),
  listOrganizationInvoices: () => request('/organization/invoices'),
  listOrganizations: (query = '', page = 1, pageSize = 10) => request(`/organizations?query=${encodeURIComponent(query)}&page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}`),
  createOrganization: (input) => request('/organizations', { method: 'POST', body: JSON.stringify(input) }),
  // FR-TENANT-OFFBOARD-001: returns the export file as a Blob (not parsed).
  exportOrganization: async (organizationId, reason) => {
    let response;
    try {
      response = await fetch(`/api/management/organizations/${encodeURIComponent(organizationId)}/export`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
      });
    } catch {
      throw networkError('The server could not be reached. Check that the services are running, then try again.');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw apiError(response, data, 'The organization data could not be exported.');
    }
    return response.blob();
  },
  purgeOrganization: (organizationId, input) => request(`/organizations/${encodeURIComponent(organizationId)}/purge`, { method: 'POST', body: JSON.stringify(input) }),
  suspendOrganization: (organizationId, input) => request(`/organizations/${encodeURIComponent(organizationId)}/suspension`, { method: 'POST', body: JSON.stringify(input) }),
  setEntitlement: (organizationId, moduleKey, status) => request(`/organizations/${encodeURIComponent(organizationId)}/entitlements/${encodeURIComponent(moduleKey)}`, {
    method: 'PUT', body: JSON.stringify({ status }),
  }),
  createDepartment: (input) => request('/departments', { method: 'POST', body: JSON.stringify(input) }),
  academicCatalog: () => request('/academic/catalog'),
  createTeacher: (input) => request('/academic/teachers', { method: 'POST', body: JSON.stringify(input) }),
  createStudent: (input) => request('/academic/students', { method: 'POST', body: JSON.stringify(input) }),
  updateTeacher: (teacherId, input) => request(`/academic/teachers/${encodeURIComponent(teacherId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  resourceSharing: () => request('/academic/resource-sharing'),
  requestSchedulingResource: (input) => request('/academic/resource-sharing/requests', { method: 'POST', body: JSON.stringify(input) }),
  reviewSchedulingResource: (requestId, input) => request(`/academic/resource-sharing/requests/${encodeURIComponent(requestId)}/review`, { method: 'POST', body: JSON.stringify(input) }),
  updateRoom: (roomId, input) => request(`/academic/rooms/${encodeURIComponent(roomId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  updateCourse: (courseId, input) => request(`/academic/courses/${encodeURIComponent(courseId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  setCourseActivation: (courseId, input) => request(`/academic/courses/${encodeURIComponent(courseId)}/activation`, { method: 'PATCH', body: JSON.stringify(input) }),
  createAcademicResource: (input) => request('/academic/resources', { method: 'POST', body: JSON.stringify(input) }),
  updateSemester: (semesterId, input) => request(`/academic/semesters/${encodeURIComponent(semesterId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  removeSemester: (semesterId, reason) => request(`/academic/semesters/${encodeURIComponent(semesterId)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  setSemesterActive: (semesterId, active, departmentIds = []) => request(`/academic/semesters/${encodeURIComponent(semesterId)}/active`, { method: 'PATCH', body: JSON.stringify({ active, departmentIds }) }),
  setSemesterActiveDays: (semesterId, activeDays, activeWeekdays) => request(`/academic/semesters/${encodeURIComponent(semesterId)}/active-days`, { method: 'PATCH', body: JSON.stringify({ activeDays, activeWeekdays }) }),
  updateDaySettings: (input) => request('/academic/day-settings', { method: 'PUT', body: JSON.stringify(input) }),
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
  incidents: (page = 1, status = 'all', pageSize = 25) => request(`/incidents?page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}&status=${encodeURIComponent(status)}`),
  createIncident: (input) => request('/incidents', { method: 'POST', body: JSON.stringify(input) }),
  updateIncidentStatus: (id, input) => request(`/incidents/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify(input) }),
  notifications: () => request('/notifications'),
  markNotificationRead: (id) => request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  announcements: () => request('/announcements'),
  startClass: (input) => request('/teacher/sessions/start', { method: 'POST', body: JSON.stringify(input) }),
  endClass: (sessionId) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/end`, { method: 'POST' }),
  sessionAttendance: (sessionId) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/attendance`),
  reviewAttendance: (sessionId, records) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/attendance`, { method: 'PUT', body: JSON.stringify({ records }) }),
  finalizeAttendance: (sessionId, records) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/finalize`, { method: 'POST', body: JSON.stringify({ records }) }),
  rejectAttendance: (sessionId, reason) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  deleteAttendance: (sessionId, reason) => request(`/teacher/sessions/${encodeURIComponent(sessionId)}/attendance`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  requestAcademicCorrection: (input) => request('/teacher/correction-requests', { method: 'POST', body: JSON.stringify(input) }),
  academicCorrectionRequests: () => request('/academic/correction-requests'),
  reviewAcademicCorrection: (requestId, input) => request(`/academic/correction-requests/${encodeURIComponent(requestId)}/review`, { method: 'POST', body: JSON.stringify(input) }),
  listCameras: () => request('/cameras'),
  createCamera: (input) => request('/cameras', { method: 'POST', body: JSON.stringify(input) }),
  setCameraState: (cameraId, enabled) => request(`/cameras/${encodeURIComponent(cameraId)}/state`, { method: 'PUT', body: JSON.stringify({ enabled }) }),
  archiveCamera: (cameraId) => request(`/cameras/${encodeURIComponent(cameraId)}`, { method: 'DELETE' }),
  organizationDepartments: () => request('/organization/departments'),
  removeDepartment: (id, reason) => request(`/organization/departments/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  restoreDepartment: (id, reason) => request(`/organization/departments/${encodeURIComponent(id)}/restore`, { method: 'PATCH', body: JSON.stringify({ reason }) }),
  requestDepartmentDeletion: (id, reason) => request(`/organization/departments/${encodeURIComponent(id)}/deletion-request`, { method: 'POST', body: JSON.stringify({ reason }) }),
  departmentDeletionRequests: () => request('/organization/department-deletion-requests'),
  reviewDepartmentDeletion: (id, decision, reason) => request(`/organization/department-deletion-requests/${encodeURIComponent(id)}/review`, { method: 'POST', body: JSON.stringify({ decision, reason }) }),
  removeDepartmentAdmin: (id, reason) => request(`/organization/department-admins/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  replaceDepartmentAdmin: (departmentId, input) => request(`/organization/departments/${encodeURIComponent(departmentId)}/administrator`, { method: 'POST', body: JSON.stringify(input) }),
  createAnnouncement: (input) => request('/announcements', { method: 'POST', body: JSON.stringify(input) }),
  adminSaveScore: (offeringId, input) => request(`/academic/gradebook/${encodeURIComponent(offeringId)}/scores`, { method: 'PUT', body: JSON.stringify(input) }),
  adminGradebook: (offeringId) => request(`/academic/gradebook/${encodeURIComponent(offeringId)}`),
  adminReviewAttendance: (sessionId, input) => request(`/academic/sessions/${encodeURIComponent(sessionId)}/attendance`, { method: 'PUT', body: JSON.stringify(input) }),
  timetableRuleCatalog: () => timetableRequest('/rules/catalog'),
  timetableRuleProfile: () => timetableRequest('/rules/profile'),
  saveTimetableRuleProfile: (profile) => timetableRequest('/rules/profile', { method: 'PUT', body: JSON.stringify({ profile }) }),
  generateTimetable: (payload) => timetableRequest('/generate', { method: 'POST', body: JSON.stringify(payload) }),
  timetableJob: (jobId) => timetableRequest(`/jobs/${encodeURIComponent(jobId)}`),
  cancelTimetableJob: (jobId) => timetableRequest(`/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }),
  // The latest generated timetable per data source, kept on the server until deleted.
  timetableDraft: (dataSource) => timetableRequest(`/drafts/${encodeURIComponent(dataSource)}`),
  saveTimetableDraft: (dataSource, draft) => timetableRequest(`/drafts/${encodeURIComponent(dataSource)}`, { method: 'PUT', body: JSON.stringify(draft) }),
  deleteTimetableDraft: (dataSource, jobId) => timetableRequest(`/drafts/${encodeURIComponent(dataSource)}${jobId ? `?job_id=${encodeURIComponent(jobId)}` : ''}`, { method: 'DELETE' }),
  applyGeneratedTimetable: (input) => request('/academic/timetable/apply', { method: 'POST', body: JSON.stringify(input) }),
};
