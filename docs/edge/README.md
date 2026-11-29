# Edge-to-central recognition

This guide covers how SSMS recognises people from 4–6 corridor, outdoor and attendance cameras. A small edge node beside each camera finds faces and sends the best crops to a central recognition box. SSMS then shows the results live.

The requirements behind it are in the SRS, *SSMS Edge–Central Face Recognition Integration*. The requirement IDs below (`FR-…`, `NFR-…`) refer to it.

```
camera ─► edge node (edge-node/)                central box (backend/)                  SSMS server
          motion gate → SCRFD → tracker  ─────►  /edge/v1/crops → embed (flip fusion)  ─► recognition_events
          → quality gate → align 112×112   HTTPS   → track fusion → top-2 search          + pg_notify
          → 1–3 best crops per person      device   → Known / Unknown / Review            ─► every backend's
          (attendance: + context crop)     secret   → liveness vote (attendance only)        LISTEN thread
                                                    → attendance mark / alert             ─► SSE /edge/events/stream
```

## Modules

| Concern | Code |
| --- | --- |
| Message contract `crop.v1` | `backend/src/edge/contract.py` |
| Known / Unknown / Review rule (INV-RECOG-001) | `backend/src/edge/decision.py` |
| Flip fusion and track fusion | `backend/src/edge/fusion.py` |
| Track state, one event per person pass | `backend/src/edge/tracks.py` |
| Temporary IDs for unknown people | `backend/src/edge/unknowns.py` |
| 2-of-3 liveness vote (attendance only) | `backend/src/edge/liveness_vote.py` |
| Alert rules (after hours, restricted, spoof) | `backend/src/edge/alerts.py` |
| Live fan-out: SSE broker and LISTEN/NOTIFY | `backend/src/edge/broker.py`, `notify_listener.py` |
| Ingest orchestration | `backend/api/services/edge_ingest.py` |
| Devices, policies, review | `backend/api/services/edge_admin.py`, `api/repositories/edge.py` |
| HTTP API | `backend/api/routers/edge.py` |
| Schema and RLS | `backend/migrations/135_edge_recognition.sql` |
| Edge node | `edge-node/` (its own README) |
| Operator UI (`/edge`: live events, review queue, devices) | `frontend/src/pages/EdgeCamerasPage.jsx`, `src/components/edge/`, `src/lib/sse.js` |

## API

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `POST /edge/v1/crops` | `Authorization: Device <id>.<secret>` | One aligned crop (≤ 320 KB body). Returns 202; a resent `message_id` returns `duplicate: true` |
| `POST /edge/v1/heartbeat` | Device | fps, temperature, queue depth, last error, version |
| `GET /edge/devices` | Owner, org admin, department admin (security module) | Devices, health, `online`, camera policy |
| `POST /edge/devices` | Same | Register a device; **the secret is returned once** and only its SHA-256 is stored |
| `POST /edge/devices/{id}/revoke` | Same | Revoke immediately (next request gets 403) |
| `PUT /edge/cameras/{id}/policy` | Same | `t_high`, `t_low`, `margin`, night profile, `restricted`, after-hours window, `shadow_mode` |
| `GET /edge/events` | Same | History, filterable by camera and outcome, with cursor `before`; no images or embeddings |
| `POST /edge/events/{id}/review` | Same | `confirm`, `reject` or `reassign` a pending Review or spoof event; audited |
| `GET /edge/events/stream` | Same | Server-Sent Events; a later `revision` of the same `event_id` replaces the earlier one |

Department admins see and manage only their departments' cameras and events.

## Decision rules

- **Known** only if `top1 ≥ t_high` **and** `top1 − top2 ≥ margin`. **Unknown** if `top1 < t_low`. Anything between is **Review**. A property test checks this rule on 5,000 random cases.
- Defaults: `t_high 0.40` (the existing calibrated default), `t_low 0.28`, `margin 0.05`. Calibrate them per camera from shadow-mode data. A night profile, if set, applies when the edge reports IR mode.
- **Attendance cameras only:** each crop is checked by MiniFASNet on its context crop. The track counts as live when 2 of its last 3 crops are live. Known + live marks attendance once, only for a student on that class's roster and only while the class is active. Two spoof results produce `spoof_suspected` and an alert, and nothing is marked. No context crop means no attendance (fail closed).
- **Corridor and outdoor cameras** run no liveness check. Unknown people get a temporary ID (`U-xxxxxx`), linked across cameras for 10 minutes in memory only.
- **Alerts:** spoof attempts, plus Unknown on restricted cameras or inside the after-hours window (default 22:00–06:00 in `EDGE_SITE_TIMEZONE`). **New cameras start in shadow mode** and never alert until an admin turns it off after calibration.

## Deployment

1. Apply migrations as usual. The auth service runs every file in `backend/migrations/`, including `135_edge_recognition.sql`.
2. **Central box:** run the backend image with the same `DATABASE_URL` and `QDRANT_*` settings as the SSMS server, on the recognition network zone. Expose only `/edge/v1/*` to the camera VLAN, through TLS (nginx or Caddy). Client-certificate (mTLS) checking can be added at that proxy as a second factor to the device secret.
3. **SSMS server:** the frontend nginx (`frontend/nginx.conf`) already proxies `/api/edge/events/stream` without buffering and limits `/api/edge/v1/` bodies to 400 KB.
4. **Register each camera:**
    1. Create the camera in Administration.
    2. On the Edge cameras page, click *Register device*.
    3. Copy the one-time secret into the edge node's `SSMS_DEVICE_SECRET` environment file.
    4. Start the edge node. It appears online within about 10 s.
5. **Calibrate:**
    1. Leave shadow mode on for at least one week.
    2. Review a sample of 500 or more events in the review queue.
    3. Set `t_high`, `t_low` and `margin` per camera so that unknown people are wrongly matched at most 0.1% of the time (FPIR ≤ 0.1%).
    4. Turn shadow mode off.
6. Settings (`.env`):
    - `EDGE_FLIP_FUSION=true`
    - `EDGE_MIN_EMBEDDING_NORM=0` (enable after calibration)
    - `EDGE_SITE_TIMEZONE` (for example, `Asia/Karachi`)

## Privacy

- Crops are decoded in memory and never stored.
- Events hold the decision, similarity score and margin only.
- Unknown embeddings live in memory for 10 minutes.
- `recognition_events` are deleted after `organization_retention_policies.recognition_event_days` (default 365). Idempotency keys are deleted after 1 day.
- Deleting a person deletes their events.
- All four new tables use the same fail-closed tenant row-level security as the rest of the schema.

## Differences from the SRS (to revisit)

- **Transport:** HTTPS with per-device secrets instead of MQTT or gRPC. The volume is small (≤ 60 crops/s), it reuses the existing auth and proxy stack, and it leaves one less broker to run 24/7.
- **Event thumbnails:** not stored (SRS NFR-PRIV-002 allowed 24 h / 72 h / 30 days). Add encrypted, expiring storage only if operators need images in the review queue.
- **Central batching and TensorRT:** each crop is embedded per request with the existing ONNX Runtime session (CPU by default). TensorRT FP16 and dynamic batching (FR-RECOG-001) are the next performance step for the central box.
- **SSO, MFA and the operator role** come from the existing Better Auth setup; the SRS roles map to owner, org admin and department admin.
