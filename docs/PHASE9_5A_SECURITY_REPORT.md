# Phase 9.5A — Authentication and access protection

Date: 2026-11-30. Scope ends at 9.5A; Phase 9.6 is unstarted.

## Implementation and architecture

- Dedicated `/login` page: one secret field, show/hide, generic credential errors, internal return
  destination validation, and redirect for authenticated users. Logout is in the workspace header.
  Settings no longer accepts administrator secrets.
- Existing session API and CSRF/origin checks now operate independently of capture being enabled.
  Constant-time comparison uses the existing `CAPTURE_ADMIN_TOKEN`. Five failed attempts within
  60 seconds block further login attempts for that client until the sliding window clears; login
  has a separate limiter from pairing. Nginx replaces client-supplied forwarded IPs.
- Existing SQLAlchemy/SQLite infrastructure persists SHA-256 session digests, expiry and an HMAC
  fingerprint bound to the administrator secret. Raw session identifiers and administrator secrets
  are not stored in the session table. IDs contain 32 random bytes and rotate on successful login.
  Expired/obsolete sessions are removed; startup removes sessions bound to an older secret.
- Cookies are HttpOnly, SameSite=Strict, scoped to `/api/v1`, and Secure on HTTPS. Default lifetime
  is seven days, configurable through `CAPTURE_ADMIN_SESSION_TTL_SECONDS` (300–2592000 seconds).
  Logout invalidates the server record. Sessions survive backend restart.
- Shared pure ASGI middleware denies access by default before handler validation, including legacy
  Canvas APIs, unknown routes and future endpoints. Only explicit method/path exceptions can use
  public or installation access. Existing administrator Bearers remain valid for CLI operations.
  Missing/expired/invalid authentication gives 401; a valid installation on an admin API gives 403.
- Global frontend guard waits for session verification before mounting workspace content. Any API
  401 cancels queries, clears private query/mutation caches and redirects through the guard. The
  session query remains observable during cache cleanup. A false session response also clears
  private queries. Protected polling stops; logout uses the same cleanup.
- Pairing, per-installation credentials, revocation and worker ownership/generation/lease checks
  remain intact. Administrator sessions and tokens cannot become worker identities. Explicit worker
  exceptions include capture health and stream availability, both required by the existing extension.
- Extension messages already validate sender identity, document/frame ownership and schemas;
  these checks remain. Backend context is validated, unsafe worker API paths rejected, requests
  omit cookies and reject redirects, and URL configuration requests an exact-host permission.
  Existing loopback/YouTube/video permissions remain to preserve working acquisition. Explicit
  build-time opt-in supports private IPv4 LAN HTTP; no externally connectable resources are added.
- Artifacts remain behind authenticated handlers with existing path, symlink, ownership, upload,
  quota and concurrency protections. Nginx has no application-data mount and rejects hidden/storage
  paths. No raw database, source video, backup, diagnostic log or environment static mount exists.
- Production requires the administrator secret. Trusted hosts are configurable; Compose CORS stays
  empty for same-origin access. Only Nginx is published, on loopback by default. Backend forwarding
  trust is confined by its unexposed Docker service; Nginx overwrites forwarded scheme and address.
  CSP, frame protection, nosniff, referrer policy and no-store headers protect responses. Public
  Swagger, ReDoc and OpenAPI routes are disabled.

No new application dependencies, authentication services, Redis, user database, acquisition changes
or processing features were introduced. The additive migration creates only `admin_sessions` and
uses the existing verified-backup migration workflow.

## Audit findings and corrections

| Finding | Correction / evidence |
| --- | --- |
| Non-capture administration APIs lacked a common boundary | Deny-by-default middleware; all 80 protected endpoint combinations reject unauthenticated live requests |
| PDF authorization depended on capture being enabled | Unconditional administrator protection, including when capture is disabled |
| Sessions were memory-only and not bound to secret changes | Durable digests, backend expiry, secret fingerprint, startup pruning and logout/rotation regressions |
| Cookie attributes depended on environment/host and used Lax | Request-scheme Secure flag and Strict cookies; HTTPS/LAN tests |
| Frontend rendered workspace before global authentication | Parent route guard, safe redirects and cache/poll cleanup tests |
| Forwarded client address could be forged to vary limiter keys | Nginx overwrites X-Forwarded-For; six attempts with different forged addresses produce 401 × 5, then 429 |
| No host allowlist or deployed CSP | TrustedHost middleware and Nginx headers; deployed HTTP checks |
| Extension origin context and optional host grants needed enforcement | Validated context, exact-host grant, unsafe-path rejection, configured-origin requests |

Reviewed SQLAlchemy query construction, filesystem boundaries, HTML rendering, extension sender and
payload handling, credential/log redaction, CORS, worker ownership, leases and revocation. No further
confirmed SQL injection, XSS or worker privilege-escalation defect was found in that review and the
regression suites. This is a scoped code review and automated verification, not an exhaustive pentest.

[Endpoint inventory](ENDPOINT_AUTHORIZATION.md): all **86** method/route combinations, including
6 public login/status/health/bootstrap combinations and 80 protected combinations. Future endpoints
inherit administrator protection. Cookie mutations require the CSRF header and accepted origin;
Bearer credentials do not authorize an extension to use administrator APIs.

## Automated validation — actual results

| Check | Result |
| --- | --- |
| Backend full `uv run pytest -q` | **307 passed**, five existing PyMuPDF/SWIG deprecation warnings |
| Follow-up authentication tests after final cookie/cache changes | **7 passed** |
| Frontend Vitest | **124 passed** in 18 files |
| Extension Vitest | **338 passed** in 31 files |
| Ruff check and format check | Pass |
| mypy | Pass, 110 source files |
| Frontend and extension ESLint / Prettier | Pass |
| Frontend production build / TypeScript | Pass |
| Extension production build / TypeScript | Pass; `extension/dist` rebuilt |
| npm audits, frontend and extension (including development dependencies) | Zero reported vulnerabilities |
| Python pip-audit using the backend uv environment | Zero reported vulnerabilities |
| Explicit private IPv4 LAN extension build and manifest validation | Pass; default `extension/dist` remains the loopback build |
| Docker backend/frontend builds / deployed `nginx -t` | Pass; both services healthy |
| Git whitespace validation | Pass; no commit, push or merge |

Backend suites include invalid/revoked installations, ownership and assignment generations, lease
recovery, revocation during upload, CSRF, symlink/traversal protection, additive migrations/backups,
and the local MP4/WebM upload → native frame processing → PDF/preview/regeneration workflow. Video
acquisition is mocked or uses fixtures; live Chrome downloading was not exercised. Playwright and
other browser automation were deliberately not run, as requested.

Remaining non-blocking output: existing jsdom navigation warning, PyMuPDF/SWIG deprecations, Zod
annotation warnings and the frontend bundle-size warning. No dependency upgrades were needed.

## Deployment and preservation evidence

- Verified pre-deployment SQLite backup:
  `/data/database/backups/app.f6ec79c48e9442e8b6f640ac8249321e.db`.
- Rebuilt and recreated backend/frontend; migration is `c4d5e6f7a8b9` and SQLite integrity is `ok`.
- Both containers are healthy at **http://127.0.0.1:8080**. Only frontend port 8080 is published;
  FastAPI 8000 remains internal. Private `.env` was not modified and no credentials were rotated.
- Existing row counts preserved: 26 videos, 21 jobs, 288 frames, 3 channels, 2 settings rows,
  1 installation, 1 pairing record, 4 workers and 214 stream events. Job states remain 5 completed,
  15 cancelled and 1 failed.
- All **310** existing media files match their pre-deployment SHA-256 digests. All historical table
  row digests match except normal live extension liveness updates: installation `last_seen_at`,
  worker `last_heartbeat_at`/`updated_at`, and availability `heartbeat_at`. Installation credentials,
  pairing, job payloads, frame mappings, settings and other history remain unchanged.
- Live Nginx HTTP checks: readiness 200; all 80 protected route combinations 401 without credentials;
  authenticated channel/video/library/dashboard/extension management reads 200; CSRF-less logout
  403; valid logout 200 followed by protected reads 401. Existing completed PDF and JPEG both
  return 200 authenticated and 401 after logout. Hidden environment/database paths return 404.
  Login HTML includes the deployed CSP. Forwarded-IP spoofing cannot evade login throttling.
- The existing paired installation continues reporting worker/availability heartbeats with its
  original credential. Reload the rebuilt unpacked extension manually to load extension changes.

## Manual acceptance and limitations

1. Open an incognito window at `/videos` or `/settings?pairing_request=...`. Confirm login appears
   without private content flashing. Try a wrong secret, then the configured secret. Test show/hide
   and confirm the requested internal destination is restored.
2. Refresh and directly open each workspace section. Open a screenshot and PDF preview/download.
   Copy their API URLs into incognito without login; expect 401 JSON, with no artifact bytes.
3. Use Logout. Confirm workspace navigation requires login again. With two signed-in tabs, logout
   in one; the other redirects when its next protected poll/session check discovers expiry.
4. Reload the existing `extension/dist` entry in `chrome://extensions`; preserve extension storage
   and pairing. Confirm connected status, then run an authorized short lecture through download,
   upload, screenshots and PDF. Verify old jobs/PDFs remain available. The acquisition mechanism
   was deliberately unchanged.
5. If testing LAN access, follow README trusted-host/bind settings. For HTTPS, install/trust a
   certificate at frontend Nginx and verify Secure cookies. For LAN HTTP, explicitly opt in in the
   backend and extension build. **Plain HTTP does not protect credentials from LAN interception.**

Manual browser/visual acceptance and a fresh live Chrome download-to-PDF run remain pending with
the user. Previously documented acquisition reliability limitations remain outside this phase.
The current deployment uses loopback HTTP; real TLS certificate provisioning/handshake was not
performed. HTTPS cookie and LAN opt-in behavior passed backend tests. Extension LAN HTTP opt-in
supports private IPv4 ranges; use HTTPS for hostname/IPv6 deployments.

Login throttling is process-local and resets on restart; the current deployment uses one backend
process. Session/installation credentials persist in SQLite. Administrative secret changes require
app restart/redeployment; no automatic credential rotation is performed. Revocation immediately
rejects subsequent worker requests and existing streaming upload checks retain their lease/retry
recovery behavior. Already transferred responses cannot be recalled.

## Acceptance criteria status

| Area | Status |
| --- | --- |
| Login, session lifecycle, route/API/media protection and worker isolation | Implemented; automated checks pass |
| Backup, additive migration, builds, healthy deployment and historical preservation | Verified |
| Endpoint inventory, audit and manual instructions | Delivered |
| User browser/extension visual checks and fresh live acquisition workflow | Pending manual acceptance; no browser automation used |
| Actual HTTPS deployment | Configuration documented; cookie behavior tested; certificate provisioning not performed |

## Files created and modified

Created:

- `backend/app/core/access.py`
- `backend/app/core/security.py`
- `backend/app/infrastructure/admin_session_models.py`
- `backend/app/repositories/admin_sessions.py`
- `backend/migrations/versions/c4d5e6f7a8b9_admin_sessions.py`
- `backend/tests/auth_helpers.py`
- `backend/tests/test_access_protection.py`
- `docs/ENDPOINT_AUTHORIZATION.md`
- `docs/PHASE9_5A_SECURITY_REPORT.md`
- `extension/src/trusted-origin.test.ts`
- `frontend/src/features/auth/auth-boundary.test.tsx`
- `frontend/src/features/auth/auth-boundary.tsx`
- `frontend/src/features/auth/return-path.ts`
- `frontend/src/features/auth/session-cache.ts`

Modified:

- `.env.example`
- `CHANGELOG.md`
- `PLANS.md`
- `README.md`
- `backend/app/api/capture.py`
- `backend/app/api/capture_dashboard.py`
- `backend/app/api/pdfs.py`
- `backend/app/api/stream.py`
- `backend/app/core/config.py`
- `backend/app/main.py`
- `backend/migrations/env.py`
- `backend/tests/test_capture.py`
- `backend/tests/test_capture_orchestration.py`
- `backend/tests/test_capture_security_and_pdf.py`
- `backend/tests/test_channels.py`
- `backend/tests/test_cleanup.py`
- `backend/tests/test_discovery.py`
- `backend/tests/test_exclusion.py`
- `backend/tests/test_foundation.py`
- `backend/tests/test_pdfs.py`
- `backend/tests/test_stream_dashboard.py`
- `backend/tests/test_stream_orchestration.py`
- `docker-compose.yml`
- `docs/OPERATIONS.md`
- `extension/src/api.test.ts`
- `extension/src/api.ts`
- `extension/src/contracts.ts`
- `extension/src/popup.test.ts`
- `extension/src/popup.ts`
- `extension/vite.config.ts`
- `frontend/nginx.conf`
- `frontend/src/app.test.tsx`
- `frontend/src/app.tsx`
- `frontend/src/features/capture/use-capture-session.ts`
- `frontend/src/features/settings/connected-extensions-section.test.tsx`
- `frontend/src/features/settings/connected-extensions-section.tsx`

Pending work: user manual acceptance only within this phase. Stop here; no Phase 9.6 work.
