# OBE agent reproducibility metadata

## OBE-AUDIT-001

**Goal:** Every saved agent workflow identifies the exact analysis configuration used.

**Expected behavior:** Workflow records persist agent version, prompt version, model provider, model name, calculation version, and assigned policy version alongside the frozen input and output JSON.

**Failure behavior:** The auth service does not save a model-backed workflow result that fails its governed response contract.

**Acceptance criteria:**

- Model-backed responses expose every version field.
- Deterministic test output is explicitly labelled and cannot be confused with a production model.
- PostgreSQL columns make configuration metadata queryable without parsing arbitrary JSON.
- The frozen input snapshot retains the calculation and policy versions.
