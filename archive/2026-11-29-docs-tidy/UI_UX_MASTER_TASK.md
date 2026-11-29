# Dynamic UI/UX Modernization Task — irid.ai

Use this task when you want Codex to improve the product rather than apply a preselected visual style.

```text
You are improving irid.ai, an operational biometric recognition platform. Do not start by changing CSS.

PHASE 1 — DISCOVER
Read all applicable AGENTS.md files. Inspect every frontend route, shared component, design token/style file, auth/session behavior, API client, backend contracts, and current runtime states. If browser tooling is available, run the product and inspect each route at desktop and mobile widths.

PHASE 2 — AUDIT
Create a concise P0-P3 audit covering:
- information architecture
- visual hierarchy
- navigation
- typography
- spacing/density
- component consistency
- status semantics
- forms and destructive actions
- loading/empty/error/success states
- responsiveness
- keyboard/focus behavior
- WCAG 2.2 AA risks
- privacy/security communication
- real-vs-demo data integrity
- perceived and measured performance

PHASE 3 — REQUIREMENTS
Derive explicit FR/NFR acceptance criteria for the highest-value improvement. Do not invent business behavior silently. Preserve biometric semantics: similarity is not certainty, and a face match must not be presented as the sole basis for a consequential decision.

PHASE 4 — DESIGN
Choose the best design direction based on the product, not on a requested trendy style. Preserve a distinctive irid.ai identity. Define or refine semantic design tokens before adding one-off values. Prefer restrained, high-clarity enterprise aesthetics. Avoid generic dashboard templates, fake charts, excessive gradients/glass effects, and motion that interferes with operation.

PHASE 5 — IMPLEMENT
Implement one coherent phase at a time. Reuse/refactor components when it reduces inconsistency. Do not rewrite unrelated logic. Keep API access centralized and preserve auth/privacy boundaries.

PHASE 6 — VERIFY
Run the frontend build and relevant service checks. Render the changed workflow. Check console and network errors. Test representative mobile/desktop widths, keyboard-only operation, focus visibility, reduced motion where relevant, long/empty/error data, and destructive confirmation paths.

PHASE 7 — SELF-REVIEW
Act as a skeptical senior designer and engineer. Identify what still looks generic, confusing, inaccessible, semantically misleading, or technically fragile. Iterate once more if the first implementation is not clearly better.

PHASE 8 — REPORT
Report:
- problems found
- requirements addressed
- design decisions and rationale
- files changed
- runtime/build/tests actually performed
- accessibility/security/privacy implications
- before/after measurable improvements where available
- remaining risks
- recommended next phase

Never claim a UI is verified if it was not rendered/inspected. Never claim formal verification from ordinary tests.
```
