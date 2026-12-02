# Running SSMS

Commands to start, test and check the whole project on Windows (PowerShell).
Run them from the repository root `D:\FaceRecognition` unless a step says otherwise.

## 1. One-time setup

```powershell
# Configuration: copy the examples, then fill in real values (never commit .env files)
Copy-Item .env.example .env
Copy-Item backend\.env.example backend\.env
Copy-Item auth-service\.env.example auth-service\.env
Copy-Item frontend\.env.example frontend\.env

# Python (one venv for backend, timetable and the OBE agent service)
python -m venv .venv
.\.venv\Scripts\pip install -r backend\requirements.txt -r backend\requirements-dev.txt -r obe-agent-service\requirements.txt
.\.venv\Scripts\pip install -e timetable

# Node
cd auth-service; npm install; cd ..
cd frontend; npm install; cd ..
```

PostgreSQL 16 (with pgvector) and Qdrant 1.15 must be running and match
`DATABASE_URL` / Qdrant settings in `backend\.env`. AI review needs `GROQ_API_KEY`
and `OBE_AGENT_SHARED_SECRET` in `.env`.

## 2. Start everything (local, no Docker)

Two terminals:

```powershell
# Terminal 1 — backend: runs auth (applies all migrations), OBE agent, timetable and the API
cd backend; ..\.venv\Scripts\python.exe run_unified.py
```

```powershell
# Terminal 2 — frontend
cd frontend; npm run dev
```

Optional third terminal, for background timetable generation:

```powershell
$env:PYTHONPATH = "backend;timetable\src"; .\.venv\Scripts\python.exe -m timetable.worker
```

| Process | Address | Started by |
|---|---|---|
| Frontend (Vite) | http://localhost:3000 | `npm run dev` |
| Backend API (public) | http://localhost:8000 (`/health`) | `run_unified.py` |
| Auth + academics + OBE routes | 127.0.0.1:3005 (`/health`) | `run_unified.py` |
| OBE agent service | 127.0.0.1:8010 | `run_unified.py` |
| Timetable service | 127.0.0.1:8020 (`/health/ready`) | `run_unified.py` |

First administrator: `cd auth-service; npm run bootstrap:super-admin`.

## 3. Start everything (Docker)

```powershell
docker compose up -d --build     # frontend at http://localhost:3000
docker compose ps
docker compose logs -f backend
docker compose down              # stop (keeps data volumes; never add -v unless you mean to delete data)
```

The backend image runs as a non-root user. Its model caches live in the
`hf_cache_ssms` and `insightface_cache_ssms` volumes; the old root-owned
`hf_cache` and `insightface_cache` volumes are unused and can be removed by hand
once the new ones work.

## 4. Tests

```powershell
# Auth service (PGlite runs every migration; no database needed), ~4 min
cd auth-service; npm test; cd ..

# Frontend
cd frontend; npm test; npm run build; cd ..

# OBE agent service
cd obe-agent-service; ..\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider tests; cd ..

# Backend (a dummy DATABASE_URL is enough for collection)
cd backend; $env:DATABASE_URL = "postgresql://test:test@localhost/test"; ..\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider --basetemp=..\.pytest_tmp tests; cd ..

# Timetable solver
cd timetable; ..\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider --basetemp=..\.pytest_tmp tests; cd ..

# Edge node
cd edge-node; ..\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider --basetemp=..\.pytest_tmp tests; cd ..

# Mobile timetable app (separate product)
cd timetable-mobile; pnpm test; cd ..
```

One file at a time, for example the OBE SQA tests:

```powershell
cd auth-service; node --test tests/sqa-obe.test.js
```

## 5. Quick health check before a commit

```powershell
cd frontend; npm run build
cd ..\auth-service; node --check src/server.js; node --check src/auth.js
cd ..; python -m compileall -q backend
docker compose config
```

## 6. Security scans

CI runs Gitleaks, OSV-Scanner, Semgrep, zizmor and Trivy on every push. Commands
to run them locally, and the exception policy, are in
[docs/security/ci-security-scanning.md](docs/security/ci-security-scanning.md).

## Notes

- The default pytest temp folder is blocked on this machine, so keep `--basetemp=..\.pytest_tmp`.
- `npm test` in `auth-service` runs 2 test files at a time; more ran out of memory on an 8 GB machine.
- The edge node runs per camera: `python -m ssms_edge --config edge-node\config.json` (see `edge-node\README.md`).
