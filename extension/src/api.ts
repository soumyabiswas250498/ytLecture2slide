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

async function parseResponse(response: Response): Promise<unknown> {
  if (!response.ok) {
    const detail = z
      .object({
        error: z.object({
          code: z.literal("capture_error"),
          message: z.string().min(1).max(1000),
        }),
      })
      .safeParse(await response.json().catch(() => null));
    const message = detail.success
      ? detail.data.error.message
      : `Backend request failed (${response.status}). Check connection, job state and credentials.`;
    throw new ApiError(
      message,
      response.status >= 500 || response.status === 429,
      response.status,
    );
  }
  return response.json();
}

export async function api(
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  const [stored, backendOrigin] = await Promise.all([
    chrome.storage.local.get("config"),
    getBackendOrigin(),
  ]);
  const token = configSchema.parse(stored.config).token;
  const response = await fetch(`${backendOrigin}/api/v1/capture${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token}` },
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  return parseResponse(response);
}

export async function createPairingRequest(
  installationId: string,
  secret: string,
  label = "Chrome Extension",
): Promise<z.infer<typeof createPairingResponseSchema>> {
  const backendOrigin = await getBackendOrigin();
  const response = await fetch(
    `${backendOrigin}/api/v1/capture/pairing/requests`,
    {
      ...json("POST", { installation_id: installationId, secret, label }),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    },
  );
  return createPairingResponseSchema.parse(await parseResponse(response));
}

export async function pollPairingRequest(
  requestId: string,
  secret: string,
): Promise<z.infer<typeof pollPairingResponseSchema>> {
  const backendOrigin = await getBackendOrigin();
  const response = await fetch(
    `${backendOrigin}/api/v1/capture/pairing/requests/${encodeURIComponent(requestId)}/poll`,
    {
      ...json("POST", { secret }),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    },
  );
  return pollPairingResponseSchema.parse(await parseResponse(response));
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
