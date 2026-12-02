# CI security scanning

FR-SEC-SCAN-001. Every push and pull request runs five scanners in
[.github/workflows/ci.yml](../../.github/workflows/ci.yml). A finding blocks the
merge unless it is fixed or recorded as a reviewed, expiring exception.

✅ = implemented and verified locally on 2026-12-02 · ➕ = proposed.

| Tool | What it checks | CI job | Blocks on | Status |
|---|---|---|---|---|
| Gitleaks v2.3.9 | Secrets in files and Git history | `secret-scan`; also a pre-commit hook ([.pre-commit-config.yaml](../../.pre-commit-config.yaml)) | Any secret | ✅ (existing) |
| OSV-Scanner v2.7.1 | Known vulnerable packages in `package-lock.json` and `requirements.txt` files | `dependency-scan` | Any vulnerability not in [osv-scanner.toml](../../osv-scanner.toml) | ✅ |
| Semgrep 1.187.0 | Insecure code patterns (JS, Python, Dockerfiles) | `code-scan` | ERROR-severity findings | ✅ |
| zizmor 1.33.1 | Risky GitHub Actions settings | `workflow-scan` | Medium or higher | ✅ |
| Trivy v0.77.0 | Vulnerable OS and language packages inside the deployed image (`backend/Dockerfile.unified`) | `docker-build` | CRITICAL with a fix (HIGH is reported) | ✅ configured; ➕ first CI run pending (no Docker on the dev machine) |
| Nuclei / Strix | Running-service and AI-assisted pentests | — | — | ➕ Only against a staging deployment, with written authorization |
| Checkov | Terraform/Kubernetes | — | — | Not applicable: the project uses neither |

## Findings from the first run (2026-12-02) and what was done

### Dependencies (OSV-Scanner): 23 packages, 100 known vulnerabilities → 0 open

| Package | Was | Now | Worst issue | Where |
|---|---|---|---|---|
| PyJWT | 2.10.1 | 2.15.1 | CVSS 9.1 (17 advisories) — verifies every API token | `backend/requirements.txt` |
| FastAPI / Starlette | 0.115.0 / 0.38.6 | 0.162.5 / 1.7.0 | CVSS 8.7 | backend, OBE agent |
| python-multipart | 0.0.9 | 0.0.32 | CVSS 8.7 — parses every image upload | backend |
| python-dotenv | 1.0.1 | 1.2.4 | CVSS 6.6 | backend |
| LangGraph (+checkpoint, sdk) | 1.0.3 | 1.2.25 | CVSS 7.6 | OBE agent |
| requests | 2.32.3 | 2.34.2 | CVSS 5.5 | edge node |
| certifi, idna, anyio (indirect) | — | floors `>=2026.10.18`, `>=3.15`, `>=4.14.2` | CVSS 9.3 | all Python services |
| Vite (+esbuild) | 5.4.21 | 6.4.6 | Dev-server only (path traversal, launch-editor on Windows) | frontend |
| React Router | 6.30.6 | 7.18.7 | Open redirect via `<Link>`/`useNavigate`, ReDoS in `matchPath` | frontend |

Verification after the upgrades: backend 360/360, OBE agent 8/8, edge node
89/89, frontend 240/240 and production build. FastAPI 0.16x stores included
routers as `_IncludedRouter`; the route-contract tests now use
[backend/tests/route_helpers.py](../../backend/tests/route_helpers.py) so the
"every biometric route sets tenant scope" check still covers all 18 routes.

**Exception:** `GHSA-w5hq-g745-h8pq` (uuid 8.3.2 via exceljs, no fixed exceljs
release). Not reachable: exceljs only calls `uuidv4()` without a buffer.
Expires 2027-03-01 ([osv-scanner.toml](../../osv-scanner.toml)).

OSV-Scanner cannot read `timetable/pyproject.toml`. Its FastAPI range allowed
the vulnerable versions, so the floor is now `fastapi>=0.162.5` (same as the
backend); the timetable packages installed in the image are covered by Trivy.

CI uses `--no-resolve`: OSV's remote transitive resolution for
`requirements.txt` produced packages and versions that are not installed
(e.g. "requests 2.9.2" derived from the `pydantic==2.9.2` line). Indirect
Python packages are covered by the version floors and by Trivy on the image.

### Code (Semgrep): 29 findings → 2 real, fixed

| Finding | Verdict | Action |
|---|---|---|
| `gcm-no-tag-length` — `auth-service/src/camera-secrets.js` | Real (minor): a truncated GCM tag would be accepted | Tag pinned to 16 bytes, short payloads rejected; tests `camera-secrets.test.js` |
| `missing-user` — `obe-agent-service/Dockerfile` | Real: container ran as root | Runs as `ssms-agent`; the auth-service (`node`) and deployed unified image (`ssms`) also no longer run as root |
| 11 × `sqlalchemy-execute-raw-query`, `formatted-sql-query` | False positive: psycopg with parameters; f-strings insert fixed column lists or a constant channel name | Rule excluded in CI with this reason |
| `detect-non-literal-regexp` — `obe-privacy.js` | False positive: every roster value is escaped | None (WARNING, not blocking) |
| `python-logger-credential-disclosure` — `backend/api/security.py` | False positive: logs only the exception type | None (WARNING) |
| 13 × `github-actions-mutable-action-tag` | Real | Fixed with zizmor below |

### Workflows (zizmor): 36 findings → 0

- Actions pinned to full commit SHAs (13).
- `permissions: contents: read` for CI and `permissions: {}` for deploy (8).
- `persist-credentials: false` on every checkout (7).
- `deploy.yml` (`workflow_run`): runs only for a successful **push** to `main`,
  checks out no code, reads the hook URL from an environment variable; the
  trigger is ignored with that justification.

## Running the scanners locally

```powershell
# Tools in a separate venv, never in the project venv
python -m venv $env:TEMP\scanvenv; & $env:TEMP\scanvenv\Scripts\pip install zizmor==1.33.1 semgrep==1.187.0
& $env:TEMP\scanvenv\Scripts\zizmor --offline --min-severity medium .github/workflows
# OSV-Scanner: download osv-scanner_windows_amd64.exe v2.7.1 from GitHub releases
.\osv-scanner.exe scan source --no-resolve --config osv-scanner.toml -L frontend/package-lock.json -L auth-service/package-lock.json -L backend/requirements.txt -L obe-agent-service/requirements.txt -L edge-node/requirements.txt
```

Semgrep on Windows is slow (about 10 minutes for this repository); CI runs it on Linux.

## Exception policy

An exception in `osv-scanner.toml` (or a Semgrep rule exclusion in CI) needs:
the advisory or rule ID, a reason checked against the code, and for packages an
`ignoreUntil` date at most 3 months away. Remove it as soon as a fix exists.

## Container changes not yet run in Docker

The non-root users in `backend/Dockerfile.unified`, `auth-service/Dockerfile`
and `obe-agent-service/Dockerfile` were not built here (no Docker on the dev
machine); the CI `docker-build` job builds them. The Compose model-cache
volumes were renamed to `hf_cache_ssms` and `insightface_cache_ssms` because the
old volumes are owned by root; models download again on first start. Check
`docker compose up` on a test machine before the next deployment.
