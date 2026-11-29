# Phase 3 workflow screenshots

"Before" is the Phase 2 state of the page (Phase 1 tokens, original layout). "After" is the Phase 3 redesign. Every after-folder also holds the dark theme and any extra states captured for that page. Evidence per observation: [phase3-page-evidence.json](phase3-page-evidence.json).

## Sign-in · `/login` (A02)

| State | Before | After |
| --- | --- | --- |
| Idle, 1280 light | ![](screens/login/after-idle-1280-light.png) | ![](screens/login/phase3/after-idle-1280-light.png) |
| Idle, 360 light | ![](screens/login/after-idle-360-light.png) | ![](screens/login/phase3/after-idle-360-light.png) |
| Idle, 1280 dark | ![](screens/login/after-idle-1280-dark.png) | ![](screens/login/phase3/after-idle-1280-dark.png) |
| Validation error, 360 light | n/a (not captured before) | ![](screens/login/phase3/after-error-360-light.png) |
| Validation error, 1280 light / dark | n/a | [light](screens/login/phase3/after-error-1280-light.png) · [dark](screens/login/phase3/after-error-1280-dark.png) |

- The floating rounded card with a decorative fingerprint tile is replaced by a ruled register sheet: a strong ink top rule, a mono kicker and a left-aligned title.
- Password sign-in is the only filled action. "Forgot password?" sits under the password field, after it in tab order.
- Single sign-on has its own titled section. It names the email it will use, and when it is disabled it says why in text instead of only fading out.
- Account request and the pending/suspended rule move to a footer, with the rule shown as a margin annotation.
- Entrance animation removed.
