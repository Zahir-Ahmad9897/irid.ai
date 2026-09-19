export const CAMERA_PURPOSES = new Set(['entrance', 'interior', 'exit', 'attendance']);
export const CAMERA_SOURCES = new Set(['browser', 'rtsp', 'http', 'sdk']);

export function cameraProcessingProfile(purpose) {
  return purpose === 'attendance' ? 'scrfd_minifasnet' : 'scrfd_security';
}

export function cameraAdapterState(sourceType) {
  return sourceType === 'browser' ? 'ready' : 'configured';
}

export function validateCameraInput(input) {
  if (!input?.name?.trim() || !input?.location?.trim()) return 'Camera name and location are required.';
  if (!CAMERA_PURPOSES.has(input.purpose)) return 'Invalid camera purpose.';
  if (!CAMERA_SOURCES.has(input.sourceType)) return 'Invalid camera source type.';
  if (input.purpose === 'attendance' && (!input.departmentId || !input.roomId)) return 'Attendance cameras require a department and room.';
  if (input.purpose !== 'attendance' && input.roomId) return 'Only attendance cameras may be assigned to classrooms.';
  if (input.sourceType === 'rtsp') {
    try { const url = new URL(input.connectionUrl); if (!['rtsp:', 'rtsps:'].includes(url.protocol)) return 'RTSP cameras require an rtsp:// or rtsps:// URL.'; }
    catch { return 'A valid RTSP camera URL is required.'; }
  }
  if (input.sourceType === 'http') {
    try { const url = new URL(input.connectionUrl); if (!['http:', 'https:'].includes(url.protocol)) return 'HTTP cameras require an http:// or https:// stream or snapshot URL.'; }
    catch { return 'A valid HTTP camera URL is required.'; }
  }
  if (input.sourceType === 'sdk' && (!input.sdkProvider?.trim() || !input.deviceIdentifier?.trim())) {
    return 'Vendor SDK cameras require a provider and device identifier.';
  }
  return null;
}

export function cameraPurposeAllows(purpose, operation) {
  return operation === 'attendance' ? purpose === 'attendance' : ['entrance', 'interior', 'exit'].includes(purpose);
}
