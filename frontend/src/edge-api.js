import { API_URL } from './api.js';
import { clearApiAccessToken, getApiAccessToken } from './auth-client.js';
import { apiError, fallbackMessage, networkError } from './management-api.js';
import { createSseParser } from './lib/sse.js';

// Edge recognition admin API (backend/api/routers/edge.py, prefix /edge).
// Bearer auth; the server enforces role + module + department scope.
// Responses never contain images or embeddings.

async function authorizedFetch(path, options = {}) {
  const token = await getApiAccessToken();
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  // The biometric API uses an explicit bearer token; do not attach ambient cookies.
  return fetch(`${API_URL}${path}`, { ...options, headers, credentials: 'omit' });
}

async function request(path, { method = 'GET', body, signal } = {}) {
  let response;
  try {
    response = await authorizedFetch(path, {
      method,
      signal,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause;
    if (cause?.message?.includes('session')) throw cause;
    throw networkError();
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) clearApiAccessToken();
    throw apiError(response, data, fallbackMessage(response, { mutating: method !== 'GET', path }));
  }
  return data;
}

export const edgeApi = {
  listDevices: (options) => request('/edge/devices', options),
  registerDevice: (cameraId, name) => request('/edge/devices', { method: 'POST', body: { camera_id: cameraId, name } }),
  revokeDevice: (deviceId) => request(`/edge/devices/${encodeURIComponent(deviceId)}/revoke`, { method: 'POST' }),
  updatePolicy: (cameraId, policy) => request(`/edge/cameras/${encodeURIComponent(cameraId)}/policy`, { method: 'PUT', body: policy }),
  listEvents: ({ cameraId, outcome, pending, before, limit = 50 } = {}, options) => {
    const params = new URLSearchParams();
    if (cameraId) params.set('camera_id', cameraId);
    if (outcome) params.set('outcome', outcome);
    if (pending) params.set('pending', 'true');
    if (before) params.set('before', before);
    params.set('limit', String(limit));
    return request(`/edge/events?${params}`, options);
  },
  reviewEvent: (eventId, { action, personId, note }) => request(`/edge/events/${encodeURIComponent(eventId)}/review`, {
    method: 'POST',
    body: {
      action,
      ...(action === 'reassign' ? { person_id: personId } : {}),
      ...(note && note.trim() ? { note: note.trim() } : {}),
    },
  }),
};

/**
 * Open the authenticated SSE stream and deliver parsed `recognition` events.
 * Resolves when the server closes the stream; rejects on HTTP/network errors
 * (with `status` set for 401/403 so the caller can stop retrying).
 * @param {{ signal: AbortSignal, onOpen?: () => void, onEvent: (event: object) => void }} options
 */
export async function streamEdgeEvents({ signal, onOpen, onEvent }) {
  let response;
  try {
    response = await authorizedFetch('/edge/events/stream', {
      signal,
      cache: 'no-store',
      headers: { Accept: 'text/event-stream' },
    });
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause;
    if (cause?.message?.includes('session')) {
      cause.status = cause.status || 401;
      throw cause;
    }
    throw networkError('The live event stream could not be reached.');
  }
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) clearApiAccessToken();
    throw apiError(response, data, fallbackMessage(response, { path: '/edge/events/stream' }));
  }
  onOpen?.();
  const parser = createSseParser(({ event, data }) => {
    if (event !== 'recognition') return;
    try {
      onEvent(JSON.parse(data));
    } catch {
      // A malformed frame is dropped; the next revision of the event replaces it.
    }
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
  } finally {
    parser.end();
    try { reader.releaseLock(); } catch { /* already released after abort */ }
  }
}
