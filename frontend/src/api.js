import { getApiAccessToken } from './auth-client.js';
import { prepareImagePayload } from './lib/imagePipeline.js';

// Base URL for the FastAPI backend in ../backend (api/main.py). Empty by
// default so requests go to same-origin `/api/...`, which nginx reverse-
// proxies to the backend container. For local dev without Docker, set
// VITE_API_URL=http://localhost:8000 in .env — matches `uvicorn api.main:app
// --port 8000`.
export const API_URL = import.meta.env.VITE_API_URL || '/api';

/**
 * Wraps fetch with JSON/multipart handling and consistent error surfacing.
 * @param {string} path - API path, e.g. '/enroll'.
 * @param {RequestInit} options
 * @returns {Promise<any>} Parsed JSON response body.
 * @throws {Error} With a human-readable message on network or non-2xx errors.
 */
async function request(path, options = {}) {
  let res;
  try {
    const token = await getApiAccessToken();
    const headers = new Headers(options.headers || {});
    headers.set('Authorization', `Bearer ${token}`);
    res = await fetch(`${API_URL}${path}`, { ...options, headers, credentials: 'include' });
  } catch (networkErr) {
    if (networkErr?.message?.includes('session')) throw networkErr;
    throw new Error('Could not reach the server. Check your connection and try again.');
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    // Non-JSON or empty body is fine for some responses; ignore parse errors.
  }

  if (!res.ok) {
    const message = body?.detail || body?.message || `Request failed (${res.status})`;
    throw new Error(message);
  }

  return body;
}

/**
 * Enroll a new identity.
 * @param {File} imageFile
 * @param {string} name
 */
export async function enrollIdentity(imageFile, name, registrationNumber, options = {}) {
  const image = await prepareImagePayload(imageFile);
  return request('/enroll/base64', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, registration_number: registrationNumber || undefined, department_id: options.departmentId || undefined, person_type: options.personType || 'student', semester_id: options.semesterId || undefined, batch_number: options.batchNumber || undefined, course_offering_ids: options.courseOfferingIds || [], ...image }),
  });
}

/**
 * Recognize faces in an image against enrolled identities.
 * @param {File|Blob} imageFile
 * @param {number} threshold - Similarity threshold between -1 and 1.
 * @param {{mode?:'image'|'video',streamId?:string}} options
 */
export async function recognizeFaces(imageFile, threshold, { mode = 'image', streamId, cameraId } = {}) {
  const image = await prepareImagePayload(imageFile);
  const data = await request('/recognize/base64', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(mode === 'video' && streamId ? { 'X-Recognition-Stream': streamId } : {}) },
    body: JSON.stringify({ threshold, mode, stream_id: streamId, camera_id: cameraId, ...image }),
  });

  // Detection coordinates refer to the prepared (potentially resized) image,
  // not necessarily to the original File shown in the preview.
  return {
    data,
    imageDims: { w: image.width, h: image.height },
  };
}

export async function recognizeAttendanceFaces(imageFile, sessionId, streamId, threshold = 0.45) {
  const image = await prepareImagePayload(imageFile);
  const data = await request(`/attendance/sessions/${encodeURIComponent(sessionId)}/recognize/base64`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Recognition-Stream': streamId },
    body: JSON.stringify({ threshold, mode: 'video', stream_id: streamId, ...image }),
  });
  return { data, imageDims: { w: image.width, h: image.height } };
}

// ── Auth ─────────────────────────────────────────────────────────────
/**
 * @param {string} username
 * @param {string} password
 * @returns {Promise<{token:string, user:{name:string, role:string}}>}
 */
export function login(username, password) {
  return request('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
}

/**
 * @param {string} username
 * @param {string} password
 * @param {string} [role='admin']
 * @returns {Promise<{token:string, user:{name:string, role:string}}>}
 */
export function signup(username, password, role = 'admin') {
  return request('/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, role }),
  });
}

// ── System logs (dashboard data grid) ──────────────────────────────────
/**
 * @param {{page?:number, pageSize?:number, status?:'all'|'known'|'unknown', search?:string}} params
 */
export function fetchLogs(params = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
  ).toString();
  return request(`/logs${qs ? `?${qs}` : ''}`);
}

export function fetchRecognitionReport(date = '') {
  return request(`/reports/recognition${date ? `?date=${encodeURIComponent(date)}` : ''}`);
}

/** Return the backend's actual model/readiness state. */
export function fetchHealth() {
  return request('/health');
}

// ── Identity / entity management ───────────────────────────────────────
export function listIdentities() {
  return request('/identities');
}

/** @param {string} name */
export function deleteIdentity(name) {
  return request(`/identities/${encodeURIComponent(name)}`, { method: 'DELETE' });
}

export function fetchAuditLog() {
  return request('/audit-log');
}

export function fetchTenantIdentities() { return request('/tenant-identities'); }
export function deleteTenantIdentity(id) { return request(`/tenant-identities/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
export function requestIdentityDeletion(id, reason) { return request(`/tenant-identities/${encodeURIComponent(id)}/deletion-request`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }); }
export function reviewIdentityDeletion(id, decision, reason) { return request(`/identity-deletion-requests/${encodeURIComponent(id)}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, reason }) }); }
export function deleteAllTenantIdentities(reason, confirmation) { return request('/tenant-identities', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason, confirmation }) }); }

// ── Bulk enrollment ─────────────────────────────────────────────────────
/**
 * Enroll one identity from a batch, reporting upload progress via XHR
 * (fetch has no upload-progress event).
 * @param {File} file
 * @param {string} name
 * @param {(pct:number)=>void} onProgress
 */
export function enrollIdentityWithProgress(file, name, onProgress, options = {}) {
  return new Promise(async (resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('name', name);
    formData.append('registration_number', options.registrationNumber);
    if (options.departmentId) formData.append('department_id', options.departmentId);
    formData.append('person_type', options.personType || 'student');
    if (options.personType !== 'faculty' && options.semesterId) {
      formData.append('semester_id', options.semesterId);
    }
    if (options.personType !== 'faculty' && options.batchNumber) {
      formData.append('batch_number', options.batchNumber);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}/enroll`);
    try {
      xhr.setRequestHeader('Authorization', `Bearer ${await getApiAccessToken()}`);
    } catch (error) {
      reject(error);
      return;
    }
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON body is fine
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve(body);
      } else {
        reject(new Error(body?.detail || body?.message || `Request failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('Could not reach the server. Check your connection.'));
    xhr.send(formData);
  });
}
