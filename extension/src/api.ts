import { trace } from "./stream/trace";
import { z } from "zod";
import {
  captureInstructionsResponseSchema,
  captureJobSchema,
  configSchema,
  createPairingResponseSchema,
  normalizeBackendOrigin,
  pollPairingResponseSchema,
  workerClaimResponseSchema,
  workerRegistrationResponseSchema,
  workerStateSchema,
  type CaptureInstructionsResponse,
  type CaptureJob,
  type WorkerClaimResponse,
  type WorkerState,
} from "./contracts";

interface ApiContext {
  backendOrigin: string;
  config: z.infer<typeof configSchema>;
}
let offscreenContext: ApiContext | null = null;
/** Offscreen pages can access only chrome.runtime; background supplies validated config. */
export function configureApiContext(context: ApiContext | null): void {
  offscreenContext = context
    ? {
        backendOrigin: normalizeBackendOrigin(context.backendOrigin),
        config: configSchema.parse(context.config),
      }
    : null;
}

export async function getBackendOrigin(): Promise<string> {
  const stored = await chrome.storage.local.get("backendUrl");
  if (typeof stored.backendUrl === "string" && stored.backendUrl.trim()) {
    return normalizeBackendOrigin(stored.backendUrl);
  }
  return __BACKEND_ORIGIN__;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
  }
}

export async function parseResponse(
  response: Response,
  context: object = {},
): Promise<unknown> {
  const payload: unknown = await response.json().catch(() => null);
  trace("backend.response", {
    ...context,
    status: response.status,
    ok: response.ok,
    payload,
  });
  if (!response.ok) {
    const detail = z
      .object({
        error: z.object({
          code: z.literal("capture_error"),
          message: z.string().min(1).max(1000),
        }),
      })
      .safeParse(payload);
    const message = detail.success
      ? detail.data.error.message
      : `Backend request failed (${response.status}). Check connection, job state and credentials.`;
    throw new ApiError(
      message,
      response.status >= 500 || response.status === 429,
      response.status,
    );
  }
  return payload;
}

async function backendRequest(
  url: string,
  init: RequestInit,
  operation: string,
): Promise<unknown> {
  const requestId = crypto.randomUUID();
  const started = Date.now();
  let payload: unknown;
  if (typeof init.body === "string") {
    try {
      payload = JSON.parse(init.body);
    } catch {
      payload = "[non-JSON request]";
    }
  } else if (init.body instanceof Blob)
    payload = { binaryBytes: init.body.size, mime: init.body.type };
  trace("backend.request", {
    requestId,
    operation,
    method: init.method ?? "GET",
    payload,
  });
  try {
    const response = await fetch(url, init);
    return await parseResponse(response, {
      requestId,
      operation,
      elapsedMs: Date.now() - started,
    });
  } catch (error) {
    trace("backend.request.failed", {
      requestId,
      operation,
      elapsedMs: Date.now() - started,
      error,
    });
    throw error;
  }
}

export async function api(
  path: string,
  init: RequestInit = {},
  scope: "capture" | "stream" = "capture",
): Promise<unknown> {
  if (
    !path.startsWith("/") ||
    path.includes("..") ||
    path.includes("\\") ||
    path.includes("#")
  )
    throw new Error("Invalid worker API path");
  const context = await getApiContext();
  const {
    backendOrigin,
    config: { token },
  } = context;
  return backendRequest(
    `${backendOrigin}/api/v1/${scope}${path}`,
    {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
      credentials: "omit",
      redirect: "error",
      signal: init.signal ?? AbortSignal.timeout(15000),
    },
    `${scope}${path}`,
  );
}

export async function createPairingRequest(
  installationId: string,
  secret: string,
  label = "Chrome Extension",
): Promise<z.infer<typeof createPairingResponseSchema>> {
  const backendOrigin = await getBackendOrigin();
  const response = await backendRequest(
    `${backendOrigin}/api/v1/capture/pairing/requests`,
    {
      ...json("POST", { installation_id: installationId, secret, label }),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    },
    "capture/pairing/create",
  );
  return createPairingResponseSchema.parse(response);
}

export async function pollPairingRequest(
  requestId: string,
  secret: string,
): Promise<z.infer<typeof pollPairingResponseSchema>> {
  const backendOrigin = await getBackendOrigin();
  const response = await backendRequest(
    `${backendOrigin}/api/v1/capture/pairing/requests/${encodeURIComponent(requestId)}/poll`,
    {
      ...json("POST", { secret }),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    },
    "capture/pairing/poll",
  );
  return pollPairingResponseSchema.parse(response);
}

export function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export async function registerWorker(
  workerId: string,
): Promise<z.infer<typeof workerRegistrationResponseSchema>> {
  return workerRegistrationResponseSchema.parse(
    await api("/workers/register", json("POST", { worker_id: workerId })),
  );
}

export async function claimJob(workerId: string): Promise<WorkerClaimResponse> {
  return workerClaimResponseSchema.parse(
    await api(
      `/workers/${encodeURIComponent(workerId)}/claim`,
      json("POST", {}),
    ),
  );
}

export async function sendHeartbeat(
  workerId: string,
  payload: {
    job_id?: string;
    assignment_generation?: number;
    status: "idle" | "assigned" | "capturing";
  },
): Promise<WorkerState> {
  return workerStateSchema.parse(
    await api(
      `/workers/${encodeURIComponent(workerId)}/heartbeat`,
      json("POST", payload),
    ),
  );
}

export async function getInstructions(
  workerId: string,
  jobId: string,
  assignmentGeneration: number,
): Promise<CaptureInstructionsResponse> {
  const query = new URLSearchParams({
    assignment_generation: String(assignmentGeneration),
  });
  return captureInstructionsResponseSchema.parse(
    await api(
      `/workers/${encodeURIComponent(workerId)}/jobs/${jobId}/instructions?${query}`,
    ),
  );
}

export async function uploadScreenshot(
  workerId: string,
  jobId: string,
  assignmentGeneration: number,
  params: {
    timestamp: number;
    actualTime: number;
    width: number;
    height: number;
    seekMs: number;
    captureMs: number;
    reportedDuration?: number;
  },
  jpegBytes: Uint8Array,
): Promise<void> {
  const query = new URLSearchParams({
    timestamp: String(params.timestamp),
    actual_time: String(params.actualTime),
    width: String(params.width),
    height: String(params.height),
    strategy: "canvas",
    seek_ms: String(params.seekMs),
    capture_ms: String(params.captureMs),
    assignment_generation: String(assignmentGeneration),
  });
  if (params.reportedDuration !== undefined) {
    query.set("reported_duration", String(params.reportedDuration));
  }
  const body = new Blob([jpegBytes as BlobPart], { type: "image/jpeg" });
  await api(
    `/workers/${encodeURIComponent(workerId)}/jobs/${jobId}/screenshots?${query}`,
    {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body,
    },
  );
}

export async function reportFailure(
  workerId: string,
  jobId: string,
  assignmentGeneration: number,
  payload: {
    timestamp?: number;
    reason: string;
    message?: string;
  },
): Promise<CaptureJob> {
  return captureJobSchema.parse(
    await api(
      `/workers/${encodeURIComponent(workerId)}/jobs/${jobId}/failures`,
      json("POST", {
        worker_id: workerId,
        assignment_generation: assignmentGeneration,
        ...payload,
      }),
    ),
  );
}

export async function completeJob(
  workerId: string,
  jobId: string,
  assignmentGeneration: number,
): Promise<CaptureJob> {
  const query = new URLSearchParams({
    assignment_generation: String(assignmentGeneration),
  });
  return captureJobSchema.parse(
    await api(
      `/workers/${encodeURIComponent(workerId)}/jobs/${jobId}/complete?${query}`,
      json("POST", {}),
    ),
  );
}

export async function getApiContext(): Promise<ApiContext> {
  return (
    offscreenContext ??
    (await (async () => {
      const [stored, backendOrigin] = await Promise.all([
        chrome.storage.local.get("config"),
        getBackendOrigin(),
      ]);
      return { config: configSchema.parse(stored.config), backendOrigin };
    })())
  );
}
