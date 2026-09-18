# Multi-tenant security-platform authorization

## Scope

The current product is a security operations platform. Faculty and students are
organization records only and do not receive dashboard accounts. A future
attendance product may introduce separate student/faculty experiences through
new requirements; this design does not pre-authorize them.

## Roles

| Role | Scope | Capabilities |
|---|---|---|
| `super_admin` | Platform metadata only | Create/suspend organizations; assign/revoke organization administrators; manage subscriptions. No tenant identities, biometrics, recognition events, or tenant logs. |
| `org_admin` | One organization | Manage departments, department administrators, faculty records, delegated grants, and organization-wide security operations. |
| `department_admin` | Assigned departments | Manage student identity enrollment/deletion and security operations only in assigned departments. |
| `log_viewer` | Explicit organization/department grant | Read-only access to allowed activity logs. No recognition, enrollment, identity, user, or configuration mutation. |

`faculty` and `student` are domain record types, not authentication roles in the
current release.

## People and department-defined student fields

Student records expose `registration_number`, `name`, `department`, enrollment
state, and validated department-defined fields. A system-generated UUID remains
an internal relational key and is never presented as a Student ID.

Department administrators may define fields for their assigned departments.
Definitions support `text`, `number`, `date`, `boolean`, `email`, `phone`, and
`choice`, plus required, searchable, and uniqueness flags. Field keys are stable
and field labels are editable. Values are stored as validated JSONB against a
versioned definition; arbitrary HTML is forbidden. Removing a field archives its
definition and values so audit history is not silently destroyed.

Registration number and name are protected core fields. Registration number is
unique within an organization. Faculty records use the same extensible record
module but can be created, changed, enrolled, or deleted only by `org_admin`.

Operational limits are configuration, not schema: default 50 active custom
fields per department, 100 choices per choice field, 160-character labels, and
2,000-character text values.

## Permission model

Permissions are predefined server capabilities, not arbitrary strings supplied
by an organization administrator. Initial capabilities are:

- `organizations:manage` (super admin only)
- `organization:manage`
- `departments:manage`
- `department_admins:manage`
- `faculty:manage`
- `students:manage`
- `biometrics:enroll`
- `biometrics:delete`
- `recognition:execute`
- `logs:read`
- `audit:read`

An `org_admin` may delegate only delegable capabilities and only within their
own organization. A grant cannot expand tenant scope or create a super admin.
All grants are revocable and audited.

## Security invariants

- **INV-TENANT-001:** no request may read or mutate another organization's data.
- **INV-DEPT-001:** a department administrator may act only in an assigned department.
- **INV-ROLE-001:** only a super admin may create, promote, suspend, or replace an organization administrator.
- **INV-GRANT-001:** a grantor cannot delegate a capability they do not own, and no delegated capability may exceed the grantor's tenant scope.
- **INV-LOG-001:** logs are never public; every log read requires authenticated, explicit, revocable `logs:read` permission and matching tenant scope.
- **INV-OWNER-001:** a platform super admin cannot use application interfaces to read tenant people, biometric galleries, recognition events, or security logs.
- **INV-BIO-001:** every biometric gallery entry is keyed to an immutable student record plus organization and department, not a display name alone.
- **INV-AUDIT-001:** organization, department, membership, permission, and biometric mutations record actor, action, tenant, target, and timestamp.

## Migration safety

Existing name-only FAISS mappings cannot be safely assigned to an organization
automatically. They remain in a legacy-unassigned state until a super admin
explicitly assigns them. Tenant-aware recognition must not expose legacy entries
to organization-scoped users before assignment.
