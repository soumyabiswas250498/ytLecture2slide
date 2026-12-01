import { z } from "zod";

declare global {
  const __BACKEND_ORIGIN__: string;
  const __DASHBOARD_ORIGIN__: string;
  const __ALLOW_LAN_HTTP__: boolean;
}

export const createPairingResponseSchema = z.object({
  request_id: z.string().min(1),
  expires_at: z.number(),
});

export const pollPairingResponseSchema = z.object({
  status: z.enum(["pending", "approved", "rejected", "completed", "expired"]),
  expires_at: z.number().nullable().optional(),
  token: z.string().nullable().optional(),
});

export const pairingStatusSchema = z.object({
  state: z.enum([
    "idle",
    "pending",
    "connected",
    "rejected",
    "expired",
    "error",
  ]),
  requestId: z.string().optional(),
  error: z.string().optional(),
});

export function isPrivateLanHost(hostname: string): boolean {
  const octets = hostname.split(".").map(Number);
  return (
    octets.length === 4 &&
    octets.every(
      (part) => Number.isInteger(part) && part >= 0 && part <= 255,
    ) &&
    (octets[0] === 10 ||
      (octets[0] === 192 && octets[1] === 168) ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31))
  );
}

export function normalizeBackendOrigin(raw: string): string {
  const parsed = new URL(raw.trim());
  if (
    (parsed.pathname !== "/" && parsed.pathname !== "") ||
    parsed.search ||
    parsed.hash ||
    parsed.username ||
    parsed.password ||
    !(
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" &&
        (["localhost", "127.0.0.1"].includes(parsed.hostname) ||
          (typeof __ALLOW_LAN_HTTP__ !== "undefined" &&
            __ALLOW_LAN_HTTP__ &&
            isPrivateLanHost(parsed.hostname))))
    )
  ) {
    throw new Error(
      "Backend URL must be an HTTPS origin or loopback HTTP origin (e.g. http://localhost:8080)",
    );
  }
  return parsed.origin;
}

export const workerStatusSchema = z.enum([
  "idle",
  "assigned",
  "capturing",
  "offline",
  "error",
]);
export type WorkerStatus = z.infer<typeof workerStatusSchema>;

export const configSchema = z.object({
  token: z.string().min(32),
  installationId: z.string().uuid(),
});

export const workerStateSchema = z.object({
  installation_id: z.string(),
  worker_id: z.string(),
  assigned_job_id: z.string().nullable(),
  status: workerStatusSchema,
  last_heartbeat_at: z.number(),
  lease_expires_at: z.number().nullable(),
  assignment_generation: z.number().int().nonnegative(),
  last_error: z.string().nullable(),
});
export type WorkerState = z.infer<typeof workerStateSchema>;

export const workerRegistrationResponseSchema = z.object({
  worker: workerStateSchema,
  heartbeat_interval_seconds: z.number().int().positive(),
  lease_timeout_seconds: z.number().int().positive(),
});

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function message<T>(
  action: string,
  data: object = {},
): Promise<T> {
  const raw: unknown = await chrome.runtime.sendMessage({
    target: "worker",
    action,
    ...data,
  });
  const envelope = z
    .object({
      ok: z.boolean(),
      data: z.unknown().optional(),
      error: z.string().optional(),
    })
    .parse(raw);
  if (!envelope.ok)
    throw new Error(envelope.error ?? "Extension request failed");
  return envelope.data as T;
}
