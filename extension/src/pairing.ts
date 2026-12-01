import { z } from "zod";
import {
  createPairingRequest,
  pollPairingRequest,
  getBackendOrigin,
} from "./api";
import { configSchema, errorMessage } from "./contracts";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let pairingInFlight = false;
let pairingEpoch = 0;

function generatePairingSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function pollForApproval(
  requestId: string,
  installationId: string,
  secret: string,
  expiresAt: number,
  epoch: number,
): Promise<void> {
  try {
    while (epoch === pairingEpoch && Date.now() < expiresAt * 1000) {
      const result = await pollPairingRequest(requestId, secret);
      if (epoch !== pairingEpoch) return;
      if (result.status === "approved" && result.token) {
        await chrome.storage.local.set({
          config: configSchema.parse({ token: result.token, installationId }),
          pairingStatus: { state: "connected", requestId },
        });
        return;
      }
      if (result.status === "rejected" || result.status === "expired") {
        await chrome.storage.local.set({
          pairingStatus: {
            state: result.status,
            requestId,
            error:
              result.status === "rejected"
                ? "Pairing request was rejected on the dashboard."
                : "Pairing request expired. Try connecting again.",
          },
        });
        return;
      }
      await sleep(2000);
    }
    if (epoch !== pairingEpoch) return;
    await chrome.storage.local.set({
      pairingStatus: {
        state: "expired",
        requestId,
        error: "Pairing request expired. Try connecting again.",
      },
    });
  } catch (err) {
    if (epoch !== pairingEpoch) return;
    await chrome.storage.local.set({
      pairingStatus: {
        state: "error",
        requestId,
        error: errorMessage(err),
      },
    });
  } finally {
    if (epoch === pairingEpoch) {
      pairingInFlight = false;
      await chrome.storage.local.remove("pairingRequest");
    }
  }
}

export function resolveDashboardOrigin(backendOrigin: string): string {
  const parsed = new URL(backendOrigin);
  if (
    parsed.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(parsed.hostname) &&
    parsed.port === "8000"
  ) {
    return __DASHBOARD_ORIGIN__ !== __BACKEND_ORIGIN__
      ? __DASHBOARD_ORIGIN__
      : "http://localhost:5173";
  }
  return backendOrigin;
}

export async function connectToDashboard(): Promise<{
  requestId: string;
  expiresAt: number;
}> {
  if (pairingInFlight) {
    throw new Error("A dashboard pairing request is already in progress");
  }
  pairingInFlight = true;
  const epoch = ++pairingEpoch;
  try {
    const stored = await chrome.storage.local.get("installationId");
    const installationId = z
      .string()
      .uuid()
      .catch(() => crypto.randomUUID())
      .parse(stored.installationId);
    await chrome.storage.local.set({ installationId });

    const secret = generatePairingSecret();
    const created = await createPairingRequest(installationId, secret);
    if (epoch !== pairingEpoch) throw new Error("Connection cleared");
    await chrome.storage.local.set({
      pairingStatus: { state: "pending", requestId: created.request_id },
      pairingRequest: {
        requestId: created.request_id,
        installationId,
        secret,
        expiresAt: created.expires_at,
      },
    });

    const dashboardOrigin = resolveDashboardOrigin(await getBackendOrigin());
    const approvalUrl = `${dashboardOrigin}/settings?pairing_request=${encodeURIComponent(created.request_id)}`;
    await chrome.tabs.create({ url: approvalUrl, active: true });

    void pollForApproval(
      created.request_id,
      installationId,
      secret,
      created.expires_at,
      epoch,
    );
    return { requestId: created.request_id, expiresAt: created.expires_at };
  } catch (err) {
    if (epoch === pairingEpoch) pairingInFlight = false;
    throw err;
  }
}

export function clearPairing(): void {
  ++pairingEpoch;
  pairingInFlight = false;
}
export async function recoverPairing(): Promise<void> {
  const pending = await chrome.storage.local.get("pairingRequest");
  const request = z
    .object({
      requestId: z.string(),
      installationId: z.string().uuid(),
      secret: z.string(),
      expiresAt: z.number(),
    })
    .safeParse(pending.pairingRequest);
  if (!request.success || pairingInFlight) return;
  pairingInFlight = true;
  const { requestId, installationId, secret, expiresAt } = request.data;
  void pollForApproval(
    requestId,
    installationId,
    secret,
    expiresAt,
    ++pairingEpoch,
  );
}
