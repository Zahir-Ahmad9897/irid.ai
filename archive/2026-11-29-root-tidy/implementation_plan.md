

# Authorized implementation plan

Product: irid.ai remains the platform; OBE is an optional module.
Source baseline: 7e60697. User authorized implementation and push in this conversation.

1. FR-AUTH-001: repair startup, live entitlement/role checks, tenant audit isolation and server-authoritative recognition threshold.
2. FR-ATT-001: bind evidence to exact active session, serialize finalization, allow manual sessions and provide policy-based reports.
3. FR-MOD-001: independently gate assessments/OBE with shared academics; preserve legacy attendance entitlements; support active institution selection.
4. FR-POL-001: immutable policy versions for course offerings, validated attendance/assessment parameters.
5. FR-OBE-001: optional tenant-scoped OBE workspace, mappings, marks, deterministic attainment, approvals, CQI and exports.
6. FR-OPS-001: ordered migrations, tests, documentation and deployment guidance.
7. FR-AGENT-001: governed multi-agent OBE review with frozen inputs, evidence-linked specialist results, tenant authorization, immutable human decisions and audit events.
8. FR-CAMERA-001: purpose-isolated, adapter-based camera configuration; immediate browser/mobile/USB testing; teacher-device attendance fallback; explicit RTSP/HTTP/SDK worker readiness.
9. FR-ATT-UX-001: stop and release camera resources immediately, reset next-occurrence scheduling state, validate time order, and show actionable teacher-facing errors.
10. FR-ATT-GOV-001: verified room/capture selection, stop-to-review roster, fixed 48-hour teacher editing, scoped administrator correction, and policy-coloured attendance totals with a 5% default.
11. FR-AGENT-002: private FastAPI + LangGraph OBE orchestration using environment-configured Grok, bounded structured specialist outputs, no write tools, source-revision revalidation and mandatory independent human approval.

Every phase requires focused tests. No automatic deployment or claims of regulatory compliance. Preserve existing grading totals until an institution explicitly chooses a new version.

## Checkpoint outcome

The working branch now implements the core code-level controls in this plan. OBE remains optional and independently entitled. Production release is still gated on real infrastructure, camera/PAD calibration, privacy and academic-policy approval, accessibility/penetration/load testing, backup restoration, and a controlled pilot. Those activities require deployment credentials, hardware, institutional decisions or external evidence and cannot truthfully be completed from repository code alone.

The first multi-agent phase is deterministic and governed. It autonomously
coordinates evidence, QA, continuous-improvement and accreditation-readiness
specialists, but it cannot mutate academic records or approve its own output.
Model-backed LangGraph reasoning remains a later, separately gated phase.
