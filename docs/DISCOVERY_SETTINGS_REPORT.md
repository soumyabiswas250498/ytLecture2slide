# Discovery settings and include keywords — 2026-12-01

## 1. Implementation summary

Added Include Keywords alongside Exclude Keywords using one reusable editor. Title eligibility
requires any configured inclusion word/phrase; empty inclusion lists impose no restriction.
Exclusion matches take priority. Matching reuses existing Unicode-aware whole-word logic.
Saving either list reassesses existing records; titles that fail inclusion remain visible as
excluded, with a clear reason. Existing jobs, screenshots and PDFs are preserved.

Added Discover Videos settings with a persisted, validated integer lookback of 1–30 days.
Saved preferences override the environment default for both all-channel and single-channel
manual discovery. The window is read once for an all-channel run. Until saved, the environment
value is used (7 days by default).

## 2. Files created and modified

Created:

- `backend/app/domain/discovery_settings.py`
- `backend/tests/test_discovery_settings.py`
- `frontend/src/features/settings/discovery-settings-section.tsx`
- `frontend/src/features/settings/keyword-settings-section.tsx`
- `frontend/e2e/discovery-settings.spec.ts`
- `docs/DISCOVERY_SETTINGS_REPORT.md`

Modified:

- `backend/app/domain/exclusion.py`: shared title eligibility and keyword settings value object.
- `backend/app/repositories/settings.py`: persisted include lists and discovery preferences.
- `backend/app/services/exclusion.py`: combined eligibility and reassessment.
- `backend/app/services/discovery.py`: saved window for both discovery entry points.
- `backend/app/services/capture.py`: actionable missing-inclusion rejection reasons.
- `backend/app/api/settings.py`: additive inclusion/discovery settings endpoints.
- `backend/app/api/videos.py`: inject saved discovery settings.
- `backend/tests/test_exclusion.py`: matching, validation, precedence, preservation and persistence.
- `frontend/src/services/settings.ts`: typed, Zod-validated settings communication.
- `frontend/src/features/settings/settings-page.tsx`: compose the settings sections.
- `frontend/src/features/settings/settings-page.test.tsx`: include editor and lookback tests.
- `frontend/src/features/videos/videos-page.tsx`: explain missing include matches.
- `.env.example`, `README.md`, `CHANGELOG.md`, `PLANS.md`,
  `docs/ENDPOINT_AUTHORIZATION.md`: configuration, behavior, API contracts and history.

## 3. Architectural decisions

Reuse the existing SQLite `app_settings` table and exclusion classification/enforcement path.
No schema migration is required. Domain matching remains independent of FastAPI. Preferences
use Pydantic validation, settings use the existing repository, and API calls remain centralized
on the frontend. Existing endpoint shapes remain unchanged; new administrator-protected GET/PUT
routes are `/api/v1/settings/inclusion-keywords` and `/api/v1/settings/discovery`.

Channel keywords still control YouTube discovery. Inclusion is a local title eligibility rule,
not a replacement YouTube query, and never uses promotional text in descriptions.

## 4. Dependencies

None added. No paid service, LLM, OCR or new external integration.

## 5. Tests executed and actual results

- Backend full suite: `.venv/bin/pytest -q` — **344 passed**, 5 PyMuPDF/SWIG deprecation warnings.
- Backend focused discovery/filtering suites — **75 passed** (included in the full run).
- Frontend full Vitest suite: `npm run test` — **128 passed**, 19 files.
- Final focused Settings/Videos Vitest run — **38 passed** after editor adjustments.
- Playwright: `npx playwright test e2e/discovery-settings.spec.ts` — **1 passed**.
  Uses isolated temporary storage and exercises actual login, save, reload, and clearing rules.
- Regression coverage verifies whole-word/case-insensitive English and Bengali matching,
  OR semantics, empty lists, exclusion precedence, invalid/duplicate entries, persistence,
  saved lookback in both discovery routes, description-only false positives, duplicate discovery,
  retained video records, server eligibility enforcement and UI save failures.

Automated YouTube calls are mocked; tests do not spend live YouTube quota. The initial browser
attempt could not bind localhost inside the sandbox; the isolated rerun outside it passed.

## 6. Linting, formatting and type checks

- Backend `ruff check .` — passed.
- Backend Ruff format checks on all changed Python files — passed.
- Backend full `mypy` — passed, 120 source files.
- Frontend `npm run lint` — passed.
- Frontend `npm run typecheck` and final production `npm run build` — passed.
- Prettier checks on all changed TypeScript/TSX files — passed.
- `git diff --check` — passed.

Non-failing tool warnings: JSDOM navigation is unimplemented for an existing link test; build
reports Zod comment annotations and an output chunk larger than 500 kB. All checks above passed.

## 7. Acceptance criteria

- Include keyword section supports adding, editing, removing and saving: satisfied.
- English/Bengali title matching and exclusion precedence: satisfied.
- Existing videos reassessed without removing history/artifacts: satisfied.
- Discover Videos lookback editable and persistent: satisfied.
- Saved lookback used by both manual discovery endpoints: satisfied.
- Validation, actionable errors, existing access control and regression checks: satisfied.

## 8. Known issues and limitations

- An empty include list preserves prior behavior. Set include keywords such as `IDO` to enable
  title restrictions. A title-only rule can exclude useful lectures whose title omits the keyword.
- Excluded videos remain visible under All videos; use the Eligible filter to hide them.
- Include rules do not broaden channel search; configure each channel's query accordingly.
- The supported lookback remains 1–30 days; larger values were outside this task.
- Existing running work is not cancelled by changing rules. No automatic discovery was added.
- Local Docker backend/frontend rebuilt and restarted on user request. Port 8080 readiness, both new
  settings endpoints, Settings HTML and updated bundle returned HTTP 200. The library retains
  138 videos. No include keywords or discovery preferences were changed during deployment.

## 9. Pending work

Configure the desired include keywords and lookback in the updated Settings page. Local Docker
deployment is complete at http://127.0.0.1:8080. No commit, push, saved setting change or further
phase was performed. Browser test servers stopped after verification.
