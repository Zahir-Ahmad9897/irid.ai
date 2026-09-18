# Formal Verification Strategy for irid.ai

## What to Verify Formally

Formal methods are most valuable for discrete state and safety properties, not visual design quality.

Strong candidates:

### Authentication/session authorization

Property examples:

- no protected transition succeeds without a valid authenticated principal
- admin-only mutation is unreachable for non-admin principals
- expired/invalid tokens cannot authorize protected operations

### Enrollment

State sketch:

`Idle -> InputValidated -> FaceDetected -> EmbeddingCreated -> GalleryMutated -> Persisted -> Success`

Forbidden state:

`Success` while gallery mutation/persistence failed.

### Identity deletion

State sketch:

`Requested -> Authenticated -> AdminAuthorized -> IdentityLocated -> GalleryRebuilt/Mutated -> Persisted -> AuditRecorded -> Success`

Properties:

- non-admin cannot enter mutation state
- successful deletion leaves no vectors associated with the target under the defined identity semantics
- index/name mapping remains aligned

### Recognition decision

Property:

`matched == true => best_similarity >= configured_threshold`

Also validate index bounds and name mapping consistency.

### Gallery consistency

Invariant:

`faiss_index.ntotal == len(names)`

This should hold after load, enrollment, deletion, migration, and persistence/reload.

## Verification Ladder

Use the least costly technique that gives adequate confidence:

1. assertions/contracts
2. schema/type validation
3. unit tests
4. integration tests
5. property-based testing
6. model/state-machine testing
7. TLA+/Alloy specification when concurrency or failure-state complexity justifies it

## Evidence Rule

In reports use exact language:

- "unit-tested" when unit tests ran
- "property-tested" when generated property tests ran
- "model-checked" only when an actual formal model checker ran successfully
- "formally verified" only when the claimed property and model assumptions justify that statement

Never upgrade the wording beyond the evidence.
