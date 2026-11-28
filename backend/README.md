# irid.ai — Backend

FastAPI service exposing face enrollment and recognition over ONNX Runtime
(ArcFace embeddings + InsightFace SCRFD detection). PostgreSQL stores
operational metadata and Qdrant provides tenant-scoped 1:N vector search.

## Setup

```bash
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt

cp .env.example .env   # adjust CORS_ORIGINS to match your frontend URL
uvicorn api.main:app --reload --port 8000
```

The first run downloads the ONNX model from Hugging Face into the local
cache if it isn't already present under `models/`.

## Docker

```bash
docker compose up -d --build
```

## Endpoints

| Method | Path        | Description                                    |
|--------|-------------|-------------------------------------------------|
| GET    | `/health`   | Service + model status                          |
| POST   | `/enroll`   | `multipart/form-data`: `name`, `file` (image)    |
| POST   | `/recognize`| Transient recognition with liveness gating       |
| GET    | `/identities` | Enrolled identity metadata                     |
| DELETE | `/identities/{name}` | Admin-authorized identity deletion       |
| GET    | `/logs`     | Persisted recognition and PAD events             |
| GET    | `/audit-log` | Admin identity-mutation audit trail             |

Full request/response schemas are in `api/schemas.py`; interactive docs are
served at `/docs` (Swagger) and `/redoc` once the server is running.

## Project layout

```
backend/
├── api/          FastAPI app, routes, request/response schemas
├── src/          Detection, alignment, embedding, database, and vector-store logic
├── scripts/      CLI tools: batch enrollment, inference benchmarking
├── tests/        Unit tests (mocked ONNX/InsightFace)
├── migrations/   Canonical PostgreSQL schema migrations
├── data/         Ignored local legacy/runtime artifacts; not production storage
└── models/       ONNX model weights (downloaded on first run)
```

## Frontend integration

The `../frontend` app uses same-origin `/api` in Docker (nginx proxies it to
the backend). Set `VITE_API_URL=http://localhost:8000` for direct local Vite
development. Set `CORS_ORIGINS` here to include the frontend's dev server URL
(`http://localhost:5173` for `vite dev`, or your deployed origin) or requests
will be blocked by the browser.

Authentication and sessions are owned by the Better Auth service. The UI uses
live API contracts and does not synthesize fallback records on failure.
