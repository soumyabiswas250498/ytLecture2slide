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

export const captureStatusSchema = z.enum([
  "queued",
  "assigned",
  "capturing",
  "retrying",
  "paused",
  "awaiting_user_action",
  "generating_pdf",
  "completed",
  "failed",
  "cancelled",
]);
export type CaptureStatus = z.infer<typeof captureStatusSchema>;

export function shouldCloseWorkerTab(status: string): boolean {
  return [
    "cancelled",
    "failed",
    "completed",
    "generating_pdf",
    "queued",
  ].includes(status);
}

export const workerStatusSchema = z.enum([
  "idle",
  "assigned",
  "capturing",
  "offline",
  "error",
]);
export type WorkerStatus = z.infer<typeof workerStatusSchema>;

export const geometrySchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().positive(),
  height: z.number().positive(),
  viewportWidth: z.number().positive(),
  viewportHeight: z.number().positive(),
  videoWidth: z.number().positive(),
  videoHeight: z.number().positive(),
});
export type Geometry = z.infer<typeof geometrySchema>;

export const snapshotSchema = z.object({
  videoId: z.string().regex(/^[\w-]{11}$/),
  title: z.string().min(1),
  duration: z.number().positive().max(86400),
  time: z.number().nonnegative(),
  paused: z.boolean(),
  seeking: z.boolean(),
  geometry: geometrySchema,
  seekMs: z.number().nonnegative(),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export const preparedVideoSchema = z.object({
  snapshot: snapshotSchema,
  targetHeight: z.union([z.literal(480), z.literal(360)]),
});
export type PreparedVideo = z.infer<typeof preparedVideoSchema>;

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

export const captureJobSchema = z.object({
  id: z.string().uuid(),
  request: z.object({
    video_id: z.string(),
    title: z.string(),
    duration: z.number(),
  }),
  status: captureStatusSchema,
  timestamps: z.array(z.number().int().nonnegative()),
  captured: z.array(z.number().int().nonnegative()),
  missing_timestamps: z.array(z.number().int().nonnegative()),
  progress_percent: z.number().min(0).max(100),
  assignment_generation: z.number().int().nonnegative(),
  message: z.string().nullable(),
});
export type CaptureJob = z.infer<typeof captureJobSchema>;

export const workerClaimResponseSchema = z.object({
  assigned: z.boolean(),
  job: captureJobSchema.nullable(),
  assignment_generation: z.number().int().positive().nullable(),
  lease_expires_at: z.number().nullable(),
  missing_timestamps: z.array(z.number().int().nonnegative()),
  reason: z.string().nullable(),
});
export type WorkerClaimResponse = z.infer<typeof workerClaimResponseSchema>;

export const captureInstructionsResponseSchema = z.object({
  job_id: z.string().uuid(),
  worker_id: z.string(),
  assignment_generation: z.number().int().positive(),
  youtube_video_id: z.string(),
  status: captureStatusSchema,
  total_timestamps: z.number().int().nonnegative(),
  committed_count: z.number().int().nonnegative(),
  missing_timestamps: z.array(z.number().int().nonnegative()),
  assigned_batch: z.array(z.number().int().nonnegative()),
  next_retry_at: z.number().nullable(),
});
export type CaptureInstructionsResponse = z.infer<
  typeof captureInstructionsResponseSchema
>;

export const workerSlotViewSchema = z.object({
  workerId: z.string(),
  tabId: z.number().int().nullable(),
  jobId: z.string().nullable(),
  videoId: z.string().nullable(),
  status: z.string(),
  committedCount: z.number().int().nonnegative(),
  totalTimestamps: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
});
export type WorkerSlotView = z.infer<typeof workerSlotViewSchema>;

export const poolStatusSchema = z.object({
  running: z.boolean(),
  concurrency: z.number().int().min(1).max(4),
  workers: z.array(workerSlotViewSchema),
});
export type PoolStatus = z.infer<typeof poolStatusSchema>;

export function lectureId(url: string): string {
  const parsed = new URL(url);
  if (
    parsed.origin !== "https://www.youtube.com" ||
    parsed.pathname !== "/watch" ||
    !/^[\w-]{11}$/.test(parsed.searchParams.get("v") ?? "")
  ) {
    throw new Error("Open an authorized YouTube watch page in this Chrome tab");
  }
  return parsed.searchParams.get("v")!;
}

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
