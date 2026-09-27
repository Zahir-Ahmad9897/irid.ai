import { createAccessControl } from 'better-auth/plugins/access';
import {
  defaultStatements as organizationStatements,
  ownerAc,
} from 'better-auth/plugins/organization/access';
import {
  defaultAc as adminAccessControl,
  adminAc,
  userAc,
} from 'better-auth/plugins/admin/access';

const statements = {
  ...organizationStatements,
  department: ['create', 'read', 'update', 'delete'],
  departmentAdmin: ['create', 'read', 'update', 'delete'],
  faculty: ['create', 'read', 'update', 'delete'],
  student: ['create', 'read', 'update', 'delete'],
  biometric: ['enroll', 'delete', 'recognize'],
  securityLog: ['read'],
  customField: ['create', 'read', 'update', 'archive'],
};

export const organizationAccessControl = createAccessControl(statements);

export const organizationAdmin = organizationAccessControl.newRole({
  ...ownerAc.statements,
  department: ['create', 'read', 'update', 'delete'],
  departmentAdmin: ['create', 'read', 'update', 'delete'],
  faculty: ['create', 'read', 'update', 'delete'],
  student: ['create', 'read', 'update', 'delete'],
  biometric: ['enroll', 'delete', 'recognize'],
  securityLog: ['read'],
  customField: ['create', 'read', 'update', 'archive'],
});

export const departmentAdmin = organizationAccessControl.newRole({
  department: ['read', 'update'],
  faculty: ['create', 'read', 'update'],
  student: ['create', 'read', 'update', 'delete'],
  biometric: ['enroll', 'recognize'],
  securityLog: [],
  customField: ['create', 'read', 'update', 'archive'],
});

export const teacher = organizationAccessControl.newRole({
  department: ['read'],
  student: ['read'],
  biometric: ['recognize'],
  securityLog: [],
  customField: [],
});

export const student = organizationAccessControl.newRole({
  department: ['read'],
  student: ['read'],
  biometric: [],
  securityLog: [],
  customField: [],
});

export const logViewer = organizationAccessControl.newRole({
  department: ['read'],
  securityLog: ['read'],
});

export const superAdmin = adminAccessControl.newRole(adminAc.statements);
export { adminAccessControl, userAc };
