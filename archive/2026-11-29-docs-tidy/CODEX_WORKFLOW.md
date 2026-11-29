# Codex Workflow for irid.ai

## Recommended Tool Set

Use the smallest useful tool set:

1. Repository/workspace access — required
2. Terminal — required
3. Git — required
4. Hosted Web Search — recommended for version-sensitive docs
5. GitHub integration — recommended for issues/PRs/remote context
6. Browser/Playwright — strongly recommended for UI/UX work
7. Deep Research — use for architecture, biometric evaluation literature, security/privacy comparisons, or complex technology decisions; not ordinary coding

Do not add unrelated MCP servers simply to increase tool count.

## Task Modes

### Small implementation

Prompt pattern:

```text
Inspect the relevant AGENTS.md and existing code first. Implement the smallest safe change, preserve API contracts unless the task requires changing them, run the relevant build/tests, inspect the diff, and report evidence.
```

### UI/UX improvement

Prompt pattern:

```text
Audit the current rendered workflow before changing it. Derive functional, accessibility, responsive, error-state, and visual-hierarchy requirements. Identify the highest-impact problems, implement one coherent phase using the existing design system or improve the system deliberately, then render and verify the result at mobile and desktop widths. Do not use fake metrics or generic SaaS-template styling.
```

### Cross-service feature

Prompt pattern:

```text
Trace the feature across frontend -> auth-service if relevant -> FastAPI -> PostgreSQL/FAISS. Write the request/response/auth contract first, identify invariants, implement incrementally, add contract/integration tests, run Docker Compose verification where practical, and report any unverified assumption.
```

### Security review

Prompt pattern:

```text
Review only this authorized repository. Threat-model the relevant workflow, identify concrete attack paths and evidence in code, rank findings by severity/exploitability, propose minimal fixes, add regression tests, and do not claim a vulnerability without a reproducible code path or strong evidence.
```

## UI Modernization Sequence

Recommended order:

1. baseline audit + screenshots
2. navigation/application shell
3. design tokens/typography/spacing/focus system
4. login/session states
5. dashboard information architecture
6. recognition workflow
7. enrollment + bulk enrollment
8. live camera workflow
9. identity administration
10. logs/audit
11. responsive/accessibility pass
12. performance pass
13. security/privacy UX pass
14. regression + visual QA

Do not redesign all pages in one uncontrolled commit.

## Verification Matrix

For each feature connect:

`Requirement -> Code -> Test -> Runtime/browser evidence`

Suggested requirement IDs:

- FR-AUTH-xxx
- FR-RECOG-xxx
- FR-ENROLL-xxx
- FR-IDENTITY-xxx
- FR-LOG-xxx
- NFR-SEC-xxx
- NFR-ACC-xxx
- NFR-PERF-xxx
- NFR-REL-xxx

## Definition of Done

A task is not done merely because code was generated. Applicable checks must pass:

- build/static validation
- relevant unit tests
- API contract test
- browser workflow verification
- responsive check
- keyboard/accessibility check
- security/privacy review
- invariant/regression test
- git diff inspection
