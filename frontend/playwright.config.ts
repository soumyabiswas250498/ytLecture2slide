import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const externalBaseUrl = process.env.E2E_BASE_URL;
const backendPort = process.env.E2E_BACKEND_PORT ?? "8000";
const frontendPort = process.env.E2E_FRONTEND_PORT ?? "5173";
const storage = externalBaseUrl
  ? ""
  : mkdtempSync(join(tmpdir(), "ytlecture2slide-e2e-"));

export default defineConfig({
  testDir: "./e2e",
  // Fixture workers share the backend queue; serialize to keep assignments isolated.
  workers: 1,
  use: { baseURL: externalBaseUrl ?? `http://127.0.0.1:${frontendPort}` },
  webServer: externalBaseUrl
    ? undefined
    : [
        {
          command:
            "sh -c '../backend/.venv/bin/alembic upgrade head && PYTHONPATH=. ../backend/.venv/bin/python scripts/seed_dashboard_verification.py --allow-test-data && exec ../backend/.venv/bin/python -m app'",
          cwd: "../backend",
          url: `http://127.0.0.1:${backendPort}/api/v1/ready`,
          env: {
            APP_ENV: "test",
            CAPTURE_ENABLED: "true",
            CAPTURE_ADMIN_TOKEN: "phase82e-isolated-test-admin-token-32chars",
            STORAGE_DIR: storage,
            DATABASE_PATH: join(storage, "database", "app.db"),
            BACKEND_PORT: backendPort,
          },
          reuseExistingServer: false,
        },
        {
          command: `npm run dev -- --port ${frontendPort}`,
          env: { BACKEND_PROXY_URL: `http://127.0.0.1:${backendPort}` },
          url: `http://127.0.0.1:${frontendPort}`,
          reuseExistingServer: false,
        },
      ],
});
