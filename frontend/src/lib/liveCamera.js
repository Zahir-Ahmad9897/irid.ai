export function browserSecurityCameras(cameras = []) {
  return cameras.filter(
    (camera) =>
      camera.enabled &&
      camera.sourceType === 'browser' &&
      ['entrance', 'interior', 'exit'].includes(camera.purpose),
  );
}

export function quickBrowserCameraInput(catalog) {
  if (!catalog) return null;
  const departments = catalog.departments || [];
  if (!catalog.canManageOrganization && departments.length !== 1) return null;

  const department = catalog.canManageOrganization ? null : departments[0];
  return {
    name: 'This device camera',
    location: department ? `${department.code} browser device` : 'Operator browser device',
    purpose: 'interior',
    sourceType: 'browser',
    departmentId: department?.id || null,
    roomId: null,
    connectionUrl: '',
    username: '',
    password: '',
    sdkProvider: '',
    deviceIdentifier: '',
    enabled: true,
  };
}
