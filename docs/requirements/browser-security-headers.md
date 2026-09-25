# Browser security header requirements

## FR-SEC-002 — Hardened browser policy

- Goal: reduce browser-side compromise and privacy leakage for the biometric operator UI.
- Expected behavior: production responses include a self-only CSP, frame denial, MIME sniffing protection, strict referrer policy, permissions restrictions, same-origin resource policy, and HSTS.
- Resource policy: scripts, fonts, and connections are same-origin; transient enrollment/recognition previews may use `data:` and `blob:` images/media; no Google Fonts or other third-party font source is permitted.
- Development: HSTS is omitted for HTTP local development, while the remaining headers remain active.
- Acceptance: frontend asset inspection confirms no remote font dependency; header tests verify CSP directives and production-only HSTS.
