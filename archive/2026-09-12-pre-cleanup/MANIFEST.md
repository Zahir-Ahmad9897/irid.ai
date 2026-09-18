# Archived non-runtime files

Archived on 2026-09-12 after import, Docker-context, documentation-link, and
runtime-path review. These files are retained for recovery and historical
reference; none is used by the active application pipeline.

| Original path | Archived path | Reason |
|---|---|---|
| `backend/api/auth.py` | `backend/api/auth.py` | Obsolete unmounted SQLite/custom-session API superseded by Better Auth + JWT/JWKS. |
| `backend/src/model.py` | `backend/src/model.py` | Unused PyTorch training reference; production inference uses ONNX Runtime and PyTorch is not installed. |
| `face-recognition.ipynb` | `face-recognition.ipynb` | Exploratory notebook not referenced by builds, tests, Docker, or documentation. |
| `uv.lock` | `uv.lock` | Orphaned root lockfile with no corresponding root `pyproject.toml`. |

Restore a file by moving it back to its recorded original path and rerunning
the relevant build/tests. Do not copy the legacy authentication module into
the active API without a security review.
