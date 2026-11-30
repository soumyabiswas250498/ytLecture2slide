import { z } from "zod";
import { api, ApiError, getBackendOrigin } from "./api";
import { configSchema, errorMessage, pairingStatusSchema } from "./contracts";

export interface ConnectionState {
  state: "configuration" | "saved" | "connected";
  url: string;
  error: string;
  pairing?: string;
}
export async function connectionState(): Promise<ConnectionState> {
  const stored = await chrome.storage.local.get([
    "backendUrl",
    "config",
    "pairingStatus",
  ]);
  const configured =
    typeof stored.backendUrl === "string" ||
    configSchema.safeParse(stored.config).success;
  if (!configured) return { state: "configuration", url: "", error: "" };
  const url = await getBackendOrigin();
  if (configSchema.safeParse(stored.config).success) {
    try {
      await api("/workers");
      return { state: "connected", url, error: "" };
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status ?? 0)) {
        // Retain the URL even for installations created before explicit URL saving.
        await chrome.storage.local.set({ backendUrl: url });
        await chrome.storage.local.remove(["config", "pairingStatus"]);
      }
      return { state: "saved", url, error: errorMessage(error) };
    }
  }
  const pairing = pairingStatusSchema.safeParse(stored.pairingStatus);
  return {
    state: "saved",
    url,
    pairing: pairing.success ? pairing.data.state : "idle",
    error: pairing.success ? (pairing.data.error ?? "") : "",
  };
}
export async function connectedCapacity(): Promise<number> {
  if ((await connectionState()).state !== "connected")
    throw new Error("Connect to Backend before starting workers");
  const health = z
    .object({
      concurrent_limit: z.number().int().min(1).max(4),
      max_workers: z.number().int().positive(),
    })
    .parse(await api("/health"));
  return Math.min(health.concurrent_limit, health.max_workers, 4);
}
