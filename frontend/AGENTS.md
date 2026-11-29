# SSMS Frontend — Agent Instructions

These instructions extend the repository-level `AGENTS.md` for `frontend/`.

## Scope

The frontend is a React 18 + Vite 5 + Tailwind CSS operator interface using React Router, Better Auth client plugins, and Lucide icons.

Primary workflows include:

- sign in/session handling
- dashboard/operational overview
- recognition logs
- live camera recognition
- uploaded image recognition
- single enrollment
- bulk enrollment
- identity administration

This is an operational biometric product. Prioritize clarity, trust, accessibility, and operator speed over decorative novelty.

## UI/UX Objective

Aim for an exceptional, distinctive enterprise biometric interface rather than a generic admin template.

The design should feel:

- precise
- calm
- premium but restrained
- technical without being intimidating
- data-aware
- trustworthy

Preserve a coherent `SSMS` visual identity (shield-and-register mark in `src/components/BrandMark.jsx`). Evolve the existing Ink/Brass direction only when the result remains accessible and operationally clear.

## Dynamic Design Process

For broad UI requests do not immediately restyle components.

First:

1. inventory all routes and workflows
2. render/inspect current states when browser tooling is available
3. identify user goals per route
4. audit hierarchy, density, consistency, accessibility, responsiveness, and error handling
5. identify duplicated visual patterns and missing primitives
6. derive design tokens and component rules
7. prioritize issues P0-P3
8. implement one coherent phase at a time
9. visually verify and iterate

Do not assume the first generated design is acceptable.

## Design System

Prefer semantic tokens over arbitrary inline values.

Define/maintain coherent tokens for:

- canvas/background
- surfaces/elevation
- primary/secondary text
- muted text
- borders/dividers
- accent/brand
- success/warning/error/info
- focus ring
- spacing scale
- radius scale
- typography scale
- shadows
- motion durations/easing

Avoid adding near-duplicate colors or spacing values for one component.

## Information Architecture

Navigation labels must reflect operator tasks, not implementation jargon.

Each page must have:

- clear page title
- concise purpose/context when needed
- one obvious primary action where applicable
- consistent secondary actions
- meaningful empty/error/loading states

Do not overfill the dashboard with cards or charts that lack real backend data.

## Biometric UX Semantics

Never present similarity as certainty.

Prefer labels such as:

- Match / No match / Unknown
- Similarity score
- Acceptance threshold
- Review required

Avoid "Denied" for a simple biometric no-match unless the product requirement truly represents an access-control denial. Recognition is evidence, not automatically a consequential decision.

Where the UI says "confidence", verify whether the value is actually a similarity score. Rename misleading labels as part of a coherent API/product-language change.

## Authentication UX

- Better Auth session state is the source of login UX.
- Client route guards improve UX but do not provide authorization security.
- Handle expired sessions clearly and safely.
- Do not store bearer tokens manually if the existing auth client can manage the flow.
- Never log token contents.
- Redirect loops must be avoided.

## Image Privacy UX

When truthful, communicate that images are prepared in-browser, sent for transient processing, and not stored.

Do not promise privacy behavior the backend does not actually enforce.

Do not add analytics, external image upload, or third-party processing without explicit approval because biometric media is sensitive.

## Upload and Enrollment UX

Support deliberate states:

- idle
- drag/hover
- validating
- preview
- processing
- success
- invalid file
- no face
- multiple faces
- server error
- cancellation/retry where applicable

For bulk enrollment show per-item status, aggregate progress, failures, and retry behavior. Avoid one spinner for a multi-file process.

## Recognition UX

The primary recognition result should make these facts easy to parse:

- face location
- identity/name if matched
- match/no-match state
- similarity score
- active threshold
- processing/error state

Do not hide uncertainty.

## Live Camera UX

Design camera states explicitly:

- permission not requested
- permission denied
- camera unavailable
- selecting device
- initializing
- live
- paused
- processing degraded
- backend unavailable
- reconnecting

Overlay graphics must not obscure faces unnecessarily. Consider performance and avoid rerendering the whole page at frame frequency.

## Tables and Logs

For potentially large logs, design for server-side pagination/filtering/sorting when backend support exists or is being added.

Tables must remain usable via keyboard and at narrow widths. Use responsive alternatives when tabular structure stops being readable.

CSV export must export the intended filtered data and use safe field escaping.

## Accessibility

Target WCAG 2.2 AA.

Required checks for changed screens:

- keyboard-only completion of core task
- visible focus
- logical focus order
- correct labels and accessible names
- semantic headings/landmarks
- modal focus trap + return focus
- Escape behavior where appropriate
- non-color-only status communication
- contrast
- reduced-motion support
- 320px CSS-width reflow without loss of core functionality

Avoid `div`-as-button patterns.

## Responsive Rules

Do not treat responsiveness as simply hiding the sidebar.

Explicitly consider:

- 320-479px phone
- 480-767px large phone/small tablet
- 768-1023px tablet
- 1024-1439px desktop
- 1440px+ large desktop

Camera, image preview, tables, dialogs, filters, and batch queues need responsive behavior designed for their content.

## Motion

Use motion for state continuity, not decoration.

Respect `prefers-reduced-motion`.

Avoid long entrance animations on frequently visited operational pages. Avoid animation that delays input or obscures state changes.

## React Rules

- Preserve existing React Router architecture unless there is a strong reason to change it.
- Keep API access in the API/client layer rather than page components.
- Prefer small focused hooks/components over giant pages.
- Avoid introducing a global state library unless real cross-cutting state complexity justifies it.
- Clean up object URLs, media streams, timers, subscriptions, and listeners.
- Avoid stale closures and race conditions in async effects.
- Do not suppress hook dependency warnings as a default fix.

## API Rules

The frontend should consume explicit backend contracts. Do not add chains such as `data?.x || data?.y || data?.z` simply to guess response shapes unless backward compatibility is an explicit requirement.

Handle 401/403 distinctly from generic network/server failures.

## Frontend Verification

Run after relevant changes:

```powershell
cd frontend
npm run build
```

If lint/test tooling is added, keep it runnable through package scripts.

With browser automation/manual browser access, verify the changed workflows at representative desktop and mobile widths, check console errors and network requests, and test keyboard operation.

## Visual Review Checklist

Before declaring UI work complete, ask:

- Can a first-time operator identify the primary task in 3-5 seconds?
- Is hierarchy clearer than before?
- Are there unnecessary cards, borders, colors, shadows, or labels?
- Are dangerous actions visually and behaviorally safe?
- Does the interface still work with long names and empty data?
- Are backend failures understandable?
- Does the design look intentional at mobile and desktop widths?
- Are statuses semantically accurate?
- Are all displayed metrics real and traceable to data?

If not, iterate.
