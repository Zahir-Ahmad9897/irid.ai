# Gradebook requirements

- **FR-STUDENT-CLASS-001:** Department and organization administrators enroll a student with name, registration number, department, semester, batch, biometric image, and at least one course offering. Invalid cross-tenant or cross-department selections fail before face enrollment.
- **FR-GRADE-001:** A teacher sees gradebooks only for course offerings assigned to their authenticated teacher account.
- **FR-GRADE-002:** A gradebook contains only actively enrolled students in that offering.
- **FR-GRADE-003:** Session marks contain Quiz 1–4 (2.5 each) and Assignment 1–4 (3 each); Mid is 25 and Final is 50. The server rejects negative and above-maximum scores.
- **FR-GRADE-004:** Every score change records actor, tenant, department, student, offering, component, value, maximum, and timestamp in the tenant audit trail.
- **INV-GRADE-001:** Client-side course IDs, student IDs, maximums, and teacher roles are never authoritative.

Acceptance evidence: schema constraints, teacher-owned offering query, active-enrollment query, maximum validation, audit insertion, frontend build, service tests, and Docker startup.
