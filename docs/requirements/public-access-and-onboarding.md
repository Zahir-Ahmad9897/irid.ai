# Public access and onboarding requirements

## FR-AUTH-010 — Reviewed public registration

- **Goal:** A visitor can request either standalone timetable access or organization-administrator access.
- **Preconditions:** The email is not already registered and the password satisfies the configured minimum.
- **Expected behavior:** Registration creates a pending request. It does not create an active subscription or an active organization.
- **Failure behavior:** Invalid or duplicate input is rejected without creating a usable session.
- **Authorization:** Public registration is rate limited; only the platform owner can review a request.
- **Acceptance:** A pending account cannot pass the centralized session gate. Approval atomically activates the selected plan/modules; rejection remains non-authenticating.
- **Evidence:** `public-signup-approval.test.js`, auth-service integration migrations, and the production frontend build.

## FR-AUTH-011 — Subscription-scoped onboarding

- **Goal:** Approved users see a professional welcome experience and only the products included in their role and subscription.
- **Expected behavior:** Standalone users receive timetable access only. Organization administrators receive only owner-selected modules.
- **Authorization:** Navigation is descriptive; trusted services remain authoritative for every protected API.
- **Acceptance:** The first authenticated route is `/welcome`; protected routes still enforce role and module guards.

## FR-TIMETABLE-020 — Guided manual workspace

- **Goal:** A standalone timetable user can prepare a complete dataset without understanding internal solver structures.
- **Expected behavior:** The UI shows ordered resource groups, readiness progress, anchors, editable lists, save/recovery feedback, and the existing generator.
- **Constraint:** The solver architecture and timetable request schema are unchanged.
- **Acceptance:** Existing timetable payload, generation, edit, persistence, and Excel export tests continue to pass.

## FR-AUTH-012 — Trustworthy public product discovery

- **Goal:** A visitor can understand irid.ai's product areas, access model, and privacy posture before requesting access.
- **Preconditions:** No authenticated session is required.
- **Expected behavior:** The landing experience presents identity, academic, and timetable workflows with clear calls to action, keyboard-operable product exploration, and responsive navigation.
- **Failure behavior:** Marketing content must not imply biometric certainty, automatic account activation, certification, customer adoption, or performance claims that the platform cannot substantiate.
- **Authorization:** Public discovery does not weaken protected route or API authorization; calls to action lead only to sign-in or the reviewed access-request flow.
- **Acceptance:** The page reflows at 320 CSS pixels, interactive controls expose accessible names and state, reduced-motion preferences remain honored, and product claims match implemented privacy and authorization behavior.
- **Evidence:** Frontend production build, public-onboarding tests, accessibility tests, and rendered desktop/mobile inspection.
