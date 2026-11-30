# Endpoint authorization inventory — Phase 9.5A

Generated from registered FastAPI contracts. The ASGI boundary denies access by default, including future and unknown paths. No static media mount exists. Swagger, ReDoc and the public schema are disabled.

Administrator: valid server-side cookie plus CSRF header on mutations, or administrator Bearer for CLI. Installation: independently validated installation Bearer, never an administrator cookie/token. Worker handlers additionally check ownership, assignment generation and lease. Invalid credentials return 401; valid installations on administrator routes return 403.

Public session GET exposes only a boolean for the login guard; POST verifies the secret and is rate limited. Pairing bootstrap requires a high-entropy verification secret, expiry and administrator approval. Public health/readiness expose only status.

| Method | Route | Requirement |
| --- | --- | --- |
| GET | `/api/v1/capture/admin/extensions` | administrator |
| POST | `/api/v1/capture/admin/extensions/{installation_id}/revoke` | administrator |
| POST | `/api/v1/capture/admin/pairing/requests/{request_id}/approve` | administrator |
| POST | `/api/v1/capture/admin/pairing/requests/{request_id}/reject` | administrator |
| DELETE | `/api/v1/capture/admin/session` | administrator |
| GET | `/api/v1/capture/admin/session` | public |
| POST | `/api/v1/capture/admin/session` | public |
| GET | `/api/v1/capture/admin/settings` | administrator |
| PUT | `/api/v1/capture/admin/settings` | administrator |
| GET | `/api/v1/capture/admin/storage` | administrator |
| POST | `/api/v1/capture/admin/storage/cleanup` | administrator |
| PUT | `/api/v1/capture/admin/storage/policy` | administrator |
| GET | `/api/v1/capture/admin/workers` | administrator |
| GET | `/api/v1/capture/dashboard` | administrator |
| GET | `/api/v1/capture/dashboard/jobs` | administrator |
| GET | `/api/v1/capture/health` | installation |
| GET | `/api/v1/capture/jobs` | administrator |
| POST | `/api/v1/capture/jobs` | administrator |
| GET | `/api/v1/capture/jobs/{job_id}` | administrator |
| POST | `/api/v1/capture/jobs/{job_id}/cancel` | administrator |
| GET | `/api/v1/capture/jobs/{job_id}/metrics` | administrator |
| POST | `/api/v1/capture/jobs/{job_id}/pause` | administrator |
| DELETE | `/api/v1/capture/jobs/{job_id}/pdf` | administrator |
| GET | `/api/v1/capture/jobs/{job_id}/pdf` | administrator |
| POST | `/api/v1/capture/jobs/{job_id}/pdf` | administrator |
| POST | `/api/v1/capture/jobs/{job_id}/resume` | administrator |
| POST | `/api/v1/capture/jobs/{job_id}/retry-frames` | administrator |
| GET | `/api/v1/capture/jobs/{job_id}/screenshots` | administrator |
| GET | `/api/v1/capture/jobs/{job_id}/screenshots/{timestamp}` | administrator |
| POST | `/api/v1/capture/pairing/requests` | public |
| POST | `/api/v1/capture/pairing/requests/{request_id}/poll` | public |
| GET | `/api/v1/capture/workers` | installation |
| POST | `/api/v1/capture/workers/register` | installation |
| POST | `/api/v1/capture/workers/{worker_id}/claim` | installation |
| POST | `/api/v1/capture/workers/{worker_id}/heartbeat` | installation |
| POST | `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/complete` | installation |
| POST | `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/failures` | installation |
| GET | `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/instructions` | installation |
| PUT | `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/screenshots` | installation |
| GET | `/api/v1/channels` | administrator |
| POST | `/api/v1/channels` | administrator |
| GET | `/api/v1/channels/export` | administrator |
| POST | `/api/v1/channels/import` | administrator |
| GET | `/api/v1/channels/template` | administrator |
| DELETE | `/api/v1/channels/{channel_id}` | administrator |
| GET | `/api/v1/channels/{channel_id}` | administrator |
| PATCH | `/api/v1/channels/{channel_id}` | administrator |
| POST | `/api/v1/discovery/channel/{channel_id}` | administrator |
| POST | `/api/v1/discovery/run` | administrator |
| GET | `/api/v1/health` | public |
| GET | `/api/v1/pdfs` | administrator |
| GET | `/api/v1/pdfs/config` | administrator |
| POST | `/api/v1/pdfs/download-zip` | administrator |
| DELETE | `/api/v1/pdfs/{video_id}` | administrator |
| GET | `/api/v1/pdfs/{video_id}` | administrator |
| GET | `/api/v1/pdfs/{video_id}/download` | administrator |
| GET | `/api/v1/pdfs/{video_id}/preview` | administrator |
| GET | `/api/v1/pipeline/runs` | administrator |
| GET | `/api/v1/pipeline/runs/{run_id}` | administrator |
| GET | `/api/v1/ready` | public |
| GET | `/api/v1/settings/exclusion-keywords` | administrator |
| PUT | `/api/v1/settings/exclusion-keywords` | administrator |
| GET | `/api/v1/settings/pdf` | administrator |
| PUT | `/api/v1/settings/pdf` | administrator |
| PUT | `/api/v1/stream/availability` | installation |
| POST | `/api/v1/stream/controls` | administrator |
| GET | `/api/v1/stream/dashboard/jobs` | administrator |
| GET | `/api/v1/stream/dashboard/overview` | administrator |
| POST | `/api/v1/stream/dashboard/queue` | administrator |
| GET | `/api/v1/stream/jobs` | administrator |
| POST | `/api/v1/stream/jobs` | administrator |
| GET | `/api/v1/stream/jobs/{job_id}` | administrator |
| GET | `/api/v1/stream/jobs/{job_id}/logs` | administrator |
| GET | `/api/v1/stream/jobs/{job_id}/media` | administrator |
| POST | `/api/v1/stream/jobs/{job_id}/{action}` | administrator |
| GET | `/api/v1/stream/queue` | administrator |
| PUT | `/api/v1/stream/queue` | administrator |
| POST | `/api/v1/stream/workers/{worker_id}/claim` | installation |
| GET | `/api/v1/stream/workers/{worker_id}/jobs/{job_id}/instructions` | installation |
| PUT | `/api/v1/stream/workers/{worker_id}/jobs/{job_id}/media` | installation |
| POST | `/api/v1/stream/workers/{worker_id}/jobs/{job_id}/reports` | installation |
| GET | `/api/v1/videos` | administrator |
| GET | `/api/v1/videos/summary` | administrator |
| GET | `/api/v1/videos/{video_id}` | administrator |
| DELETE | `/api/v1/videos/{video_id}/pdf` | administrator |
| GET | `/api/v1/videos/{video_id}/pdf` | administrator |

Total: 86 method/route combinations. CORS preflight is handled only for explicitly configured origins. Proxy `/healthz` is public and status-only. Frontend HTML/assets contain no private data; `/login` is public and all workspace routes are guarded.
