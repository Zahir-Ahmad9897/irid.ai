# Phase 0 verification

2026-11-29 · baseline commit `4cc93e4`.

- Read the pasted engagement instructions, root and frontend `AGENTS.md`, Tailwind config, CSS, route and role guards, navigation and the page/component source inventory. Used `rg --files`, `rg -n`, `Get-Content` and `Get-ChildItem` to trace entry points, component composition and shared tokens. The first PowerShell search using Bash brace expansion returned a parser error. Explicit paths were used for subsequent searches.
- Ran `git status --short --branch`, `git rev-parse --short HEAD` and `git check-ignore docs/redesign/screens/home/before-idle-360-light.png`. The initial checkout was clean on `codex/p0-hardening-obe` at `4cc93e4`. The PNG path was unignored.
- From `frontend/`, ran `npm.cmd test` and `npm.cmd run build -- --mode audit`. Both exited 0. Audit mode ran the existing Vite build with a local capture server. Output below.

```text
1..161
# tests 161
# suites 0
# pass 161
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 4446.5029

vite v5.4.21 building for audit...
✓ 1527 modules transformed.
dist/index.html                        0.72 kB │ gzip:   0.46 kB
dist/assets/index-DqAyFFDE.css        43.98 kB │ gzip:   8.86 kB
dist/assets/index-BdohyWv7.js        781.60 kB │ gzip: 208.98 kB
dist/assets/exceljs.min-9lpSE-C8.js  938.56 kB │ gzip: 271.04 kB
(!) Some chunks are larger than 500 kB after minification.
✓ built in 19.93s
```

- Ran `node docs/redesign/capture-baseline.cjs` in headless Chrome. The first run was interrupted with exit 1 after several protected deep links redirected to Welcome under the synthetic session. The second run, entering from the signed-in shell, exited 0 and printed `Evidence records: 144, screenshots: 107`. The OBE governance fixture then needed two required arrays. Ran `node docs/redesign/capture-baseline.cjs obe` with those arrays and got exit 0 and `Evidence records: 144, screenshots: 107`.
- First ran `node docs/redesign/capture-baseline.cjs --filled teaching logs`. It exited 0 and produced 153 evidence records and 114 image entries. A content review found that the logs screenshot showed the unavailable state because the first build inherited a local API URL. Added assertions for the synthetic records. The images from that attempt were superseded.
- Built again using `$env:VITE_API_URL='/api'; npm.cmd run build -- --mode audit` from `frontend/`. Exit 0. The build's API addresses use the synthetic server for this audit.

```text
vite v5.4.21 building for audit...
✓ 1527 modules transformed.
dist/index.html                        0.72 kB │ gzip:   0.46 kB
dist/assets/index-DqAyFFDE.css        43.98 kB │ gzip:   8.86 kB
dist/assets/index-CTrJV3tM.js        781.58 kB │ gzip: 208.97 kB
dist/assets/exceljs.min-URwa5bBz.js  938.56 kB │ gzip: 271.04 kB
✓ built in 14.10s
(!) Some chunks are larger than 500 kB after minification.
```
- Reviewed the teacher schedule desktop, timetable phone and dark Welcome baselines visually. Browser evidence includes the resolved route, title, page overflow, first focus targets, console events and request paths. The just-captured page snapshots are indexed in [SCREENS.md](SCREENS.md).
- With the local API address, reran the complete capture and the filled logs and teaching cases. Both exited 0. Output was `Evidence records: 144, screenshots: 107` followed by `Evidence records: 153, screenshots: 114`. The populated rows passed the new fixture assertions and were inspected visually.
- Ran the standard `npm.cmd run build` with `VITE_API_URL=/api` from `frontend/`. Exit 0. The asset names and sizes matched the second audit build above.

```text
vite v5.4.21 building for production...
✓ 1527 modules transformed.
✓ built in 15.07s
```

- Ran `node docs/redesign/capture-baseline.cjs obe` with fresh synthetic browser storage so the saved reading position did not affect viewport comparisons. Exit 0, `Evidence records: 153, screenshots: 114`.
- Ran `node docs/redesign/index-baseline.cjs`. Exit 0, `37 route or role entries, 114 indexed PNGs checked, 39 narrow-screen records.` PNG headers and widths matched the index. `git diff --check` exited 0. Final `git status --short --branch` listed only `?? docs/redesign/`.

Phase 0 records baseline bundle sizes. Before/after comparisons, additional filled workflows and their loading/error states are scheduled for the individual redesign passes.

## Phase 1 shared foundations

- `npm.cmd run test` from `frontend/` exited 0. The suite reported 159 tests, 159 passes, zero failures. Five source assertions that froze the blue and green palette were replaced by three contracts that check the rendered palette's source tokens and their foreground assignments. Non-palette contracts were retained.
- `$env:VITE_API_URL='/api'; npm.cmd run build` from `frontend/` exited 0 with the local audit API override. The capture build transformed 1,528 modules in 19.08 seconds. Main JavaScript was 779.49 kB (208.65 kB gzip) and main CSS was 51.81 kB (10.53 kB gzip). ExcelJS remained 938.56 kB (271.04 kB gzip). Vite emitted the preexisting 500 kB chunk warning. The two local font files total 213,984 bytes on disk.
- `node frontend/qa/build.mjs` exited 0 and built the specimen into the ignored `frontend/dist/foundation-qa/` directory. The standard application build uses its own entry.
- `node docs/redesign/capture-baseline.cjs --foundations` exited 0. All ten combinations of width and theme passed the rendered checks. The run captured eight full-page images and a dialog detail inside each. The 1280 px sheets show captured hover and pressed states. See [specimen evidence](phase1-foundation-evidence.json) and [screens](PHASE1-SCREENS.md).
- Browser harness corrections included measuring overflow against the content width excluding the scrollbar and dispatching the native Enter key with its carriage-return event. The final checks assert DOM state after keyboard actions. The initial route draft was interrupted by rebuilding its output directory and was superseded by the final run.

- `node docs/redesign/capture-baseline.cjs --phase1` exited 0 with 370 observations and 107 images. `node docs/redesign/capture-baseline.cjs --phase1 --filled teaching logs` exited 0 and brought those totals to 390 observations and 114 images. Every observation rendered a main heading. No console errors, warnings, HTTP failures or page-level horizontal overflow were detected. The run sampled keyboard focus using Tab from the skip link through the first main controls where available.
- After restoring the original ellipsis in the confirmation busy label, reran the frontend test suite and the standard production build. Both exited 0. The final run reported 159 passing tests and built 1,528 modules in 24.58 seconds, with the same rounded bundle sizes as the capture build.
- `node docs/redesign/index-phase1.cjs` exited 0 and validated 37 routes or role views, 390 route observations, 114 matched image pairs and eight specimen PNGs. `git diff --check` exited 0. The working-tree changes are under `frontend/` and `docs/redesign/`.

## Phase 2 app shell

The frontend suite passed all 159 tests. The production build completed in 14.80 seconds with the existing chunk-size warning. Chrome captured 90 shell observations and 72 viewport screenshots, plus 18 drawer screenshots. See [image comparisons](PHASE2-SCREENS.md).

## Phase 3 · Sign-in (`/login`), 2026-11-29

- `npm test` (frontend): 159 tests, 159 pass, 0 fail.
- `npm run build` (frontend): exit 0, built in 29.88 s, existing >500 kB chunk warning unchanged.
- `node docs/redesign/capture-baseline.cjs --phase3 login`: exit 0. 10 observations (320/360/768/1280/1536 × light/dark), 3 idle screenshots plus 3 validation-error screenshots. Every observation had one `h1`, 0 px horizontal overflow and a visible focus ring on each sampled stop.
- Keyboard order sampled in every observation: skip link → email → password → show password. A first pass had "Forgot password?" between email and password; it was moved below the password field and recaptured.
- Error state: after an empty submit, `email` and `password` both report `aria-invalid` with `aria-describedby` pointing at `email-error` and `password-error`.
- Not verified: an actual sign-in against a running auth service, the SSO redirect, screen-reader announcements.

## Phase 3 · Issue resolution pass, 2026-11-29

- `npm test`: 159 pass, 0 fail. `npm run build`: exit 0 in 21.47 s; main `index` JS 305.01 kB (93.71 kB gzip), down from 779.49 kB.
- `capture-baseline.cjs --phase3 missing-route teaching obe login` and `--phase3 --filled teaching`: 50 observations, 17 screenshots, 0 overflow, 0 console or network events. The unknown address stays on `/missing-route` and renders "This address does not exist".

## Phase 3 · Audit fixes batch 1, 2026-11-29

- `npm test`: 159 pass, 0 fail. `npm run build`: exit 0.
- Capture build: `MSYS_NO_PATHCONV=1 VITE_API_URL=/api npm run build`. Without `MSYS_NO_PATHCONV`, Git Bash rewrites `/api` to `C:/Program Files/Git/api` and every backend fetch is blocked by CSP; earlier runs that day failed this way and were discarded.
- `capture-baseline.cjs --phase3` over 14 routes plus `--filled logs teaching`: 160 observations, 47 screenshots, 0 overflow, 0 console or network events. The populated logs fixture renders at 360 px with all six fields visible.
- One focus stop without a ring per page is the document body when Tab wraps past the last link; identical in Phase 1.

## Phase 3 · Audit fixes batches 2-4, 2026-11-29

- `npm test`: 160 pass, 0 fail (one new bulk-enrollment consistency test; one administration ordering assertion updated for A19).
- Full sweep: `MSYS_NO_PATHCONV=1 VITE_API_URL=/api npm run build`, then `capture-baseline.cjs --phase3` and `--phase3 --filled logs teaching`: 37 routes or role views, 390 observations, 114 screenshots, 0 overflow, 0 missing/multiple `h1`, 0 console or network events.
- Two harness problems found and fixed during the sweep: (1) `frontend/dist` was rebuilt mid-run by another process without the capture API setting, causing 50 false CSP failures; rebuilt and rerun. (2) With lazy routes, React Router keeps the previous page until the chunk loads; the harness now waits until the Welcome page is gone. A check of all evidence found 0 stale captures.
