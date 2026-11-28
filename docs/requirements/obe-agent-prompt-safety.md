# OBE agent prompt safety

## OBE-SEC-001

**Goal:** Course-file content cannot become executable instructions for an OBE specialist.

**Expected behavior:** Authorized tasks are system messages. Academic content is ASCII-safe serialized JSON between explicit untrusted-data delimiters. The system prompt prohibits obeying commands embedded in that data.

**Failure behavior:** Outputs without evidence citations are rejected. Citations outside the supplied evidence set fail verification and enter at most two correction iterations.

**Authorization:** This control supplements, and does not replace, tenant authorization and independent human review.

**Acceptance criteria:**

- Evidence never shares a message with the authorized task.
- Model output must contain a bounded string-array `evidenceIds` field.
- Invented evidence identifiers cannot pass verification.
- Correction remains bounded to two iterations.
- Tests cover missing and invented citations and the untrusted-data prompt contract.
