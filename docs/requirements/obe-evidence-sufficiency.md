# OBE evidence sufficiency and uncertainty

## OBE-EVIDENCE-001

**Goal:** Reviewers can see whether an agent conclusion rests on complete governed evidence.

**Expected behavior:** Preflight reports deterministic checks for saved revision, approved source, versioned policy, non-empty roster, complete attainment, assessment coverage, outcome mappings, and an institution-approved reference when accreditation review is requested.

**Semantics:** The displayed ratio is evidence completeness, not model confidence. Uncertainty is a rule-based low/moderate/high label and explicitly declares that it is not a model probability.

**Acceptance criteria:**

- Each failed check is named.
- The UI displays satisfied checks out of total checks.
- The UI labels uncertainty as rule-based.
- No percentage is described as confidence.
- Missing structural evidence still fails preflight before governed acceptance.
