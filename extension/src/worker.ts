import { z } from "zod";
import {
  api,
  ApiError,
  claimJob,
  completeJob,
  createPairingRequest,
  getBackendOrigin,
  getInstructions,
  pollPairingRequest,
  registerWorker,
  reportFailure,
  sendHeartbeat,
  uploadScreenshot,
} from "./api";
import { captureFrame, tabCommand } from "./capture";
import {
  configSchema,
  errorMessage,
  lectureId,
  normalizeBackendOrigin,
  preparedVideoSchema,
  snapshotSchema,
  type PoolStatus,
  type WorkerSlotView,
} from "./contracts";
import { assertPreparedResolution } from "./resolution";

void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface WorkerSlot extends WorkerSlotView {
  assignmentGeneration: number | null;
  stopped: boolean;
  abortJob: (() => void) | null;
}

let poolRunning = false;
let poolConcurrency = 4;
const slots = new Map<string, WorkerSlot>();

function snapshotPool(): PoolStatus {
  return {
    running: poolRunning,
    concurrency: poolConcurrency,
    workers: [...slots.values()].map(
      ({
        workerId,
        tabId,
        jobId,
        videoId,
        status,
        committedCount,
        totalTimestamps,
        lastError,
      }) => ({
        workerId,
        tabId,
        jobId,
        videoId,
        status,
        committedCount,
        totalTimestamps,
        lastError,
      }),
    ),
  };
}

async function publishPoolState(): Promise<void> {
  await chrome.storage.local.set({ poolStatus: snapshotPool() });
}

export function classifyFailureReason(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("captcha") || lower.includes("security verification"))
    return "security_verification";
  if (lower.includes("unavailable") || lower.includes("removed video"))
    return "video_unavailable";
  if (lower.includes("consent") || lower.includes("dialog"))
    return "consent_dialog";
  if (lower.includes("password") || lower.includes("sign in"))
    return "auth_required";
  if (
    lower.includes("tainted") ||
    lower.includes("drm") ||
    lower.includes("protected")
  )
    return "protected_content";
  if (lower.includes("stale")) return "stale_frame";
  if (
    lower.includes("automatic quality preparation failed") ||
    lower.includes("menu did not open") ||
    lower.includes("submenu did not open")
  )
    return "buffering_timeout";
  if (lower.includes("timed out")) return "seek_timeout";
  if (
    lower.includes("480p") ||
    lower.includes("360p") ||
    lower.includes("quality") ||
    lower.includes("resolution") ||
    lower.includes("upscaling")
  )
    return "unsupported_playback";
  if (
    lower.includes("seekable") ||
    lower.includes("buffered") ||
    lower.includes("buffering") ||
    lower.includes("not ready")
  )
    return "buffering_timeout";
  if (lower.includes("duration")) return "invalid_duration";
  if (lower.includes("network") || lower.includes("disconnected"))
    return "upload_interrupted";
  return "worker_disconnected";
}

async function ensureWorkerTab(
  slot: WorkerSlot,
  videoId: string,
): Promise<number> {
  const targetUrl = `https://www.youtube.com/watch?v=${videoId}`;
  if (slot.tabId !== null) {
    try {
      const existing = await chrome.tabs.get(slot.tabId);
      if (existing.id !== undefined) {
        if (!existing.url || !existing.url.includes(`v=${videoId}`)) {
          await chrome.tabs.update(existing.id, { url: targetUrl });
          await waitForTabComplete(existing.id);
        }
        await chrome.scripting.executeScript({
          target: { tabId: existing.id },
          files: ["content.js"],
        });
        await chrome.tabs
          .update(existing.id, { autoDiscardable: false, muted: true })
          .catch(() => undefined);
        return existing.id;
      }
    } catch {
      slot.tabId = null;
    }
  }
  const created = await chrome.tabs.create({ url: targetUrl, active: false });
  if (created.id === undefined) {
    throw new Error("Failed to open worker capture tab");
  }
  slot.tabId = created.id;
  await chrome.tabs
    .update(created.id, { autoDiscardable: false, muted: true })
    .catch(() => undefined);
  await waitForTabComplete(created.id);
  await chrome.scripting.executeScript({
    target: { tabId: created.id },
    files: ["content.js"],
  });
  return created.id;
}

async function waitForTabComplete(tabId: number): Promise<void> {
  const current = await chrome.tabs.get(tabId);
  if (current.status === "complete") return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Lecture tab load timed out"));
    }, 30000);
    const onUpdated = (
      updatedId: number,
      change: { status?: string },
    ): void => {
      if (updatedId === tabId && change.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function runAssignedJob(
  slot: WorkerSlot,
  heartbeatMs: number,
): Promise<void> {
  if (!slot.jobId || !slot.videoId || slot.assignmentGeneration === null) {
    return;
  }
  const jobId = slot.jobId;
  const videoId = slot.videoId;
  const generation = slot.assignmentGeneration;
  let currentTimestamp: number | undefined;
  let jobAborted = false;
  slot.abortJob = () => {
    jobAborted = true;
  };
  const shouldContinue = () => poolRunning && !slot.stopped && !jobAborted;

  const heartbeat = setInterval(() => {
    void sendHeartbeat(slot.workerId, {
      job_id: jobId,
      assignment_generation: generation,
      status: "capturing",
    }).catch((err) => {
      slot.lastError = errorMessage(err);
      if (err instanceof ApiError && err.status === 409) {
        // Lease expired or superseded: abort this job only, keep worker loop alive.
        jobAborted = true;
      }
    });
  }, heartbeatMs);

  try {
    const tabId = await ensureWorkerTab(slot, videoId);
    const prepared = await preparedVideoSchema.parse(
      await tabCommand(tabId, videoId, "prepare"),
    );
    let targetHeight = prepared.targetHeight;

    while (shouldContinue()) {
      const instr = await getInstructions(slot.workerId, jobId, generation);
      slot.committedCount = instr.committed_count;
      slot.totalTimestamps = instr.total_timestamps;
      slot.status = instr.status;
      await publishPoolState();

      if (
        [
          "paused",
          "cancelled",
          "awaiting_user_action",
          "failed",
          "completed",
        ].includes(instr.status)
      ) {
        break;
      }

      if (instr.assigned_batch.length === 0) {
        if (instr.missing_timestamps.length === 0) {
          await completeJob(slot.workerId, jobId, generation);
          slot.status = "completed";
          break;
        }
        const waitMs =
          instr.next_retry_at !== null
            ? Math.min(
                5000,
                Math.max(500, instr.next_retry_at * 1000 - Date.now()),
              )
            : 2000;
        await sleep(waitMs);
        continue;
      }

      for (const timestamp of instr.assigned_batch) {
        if (!shouldContinue()) break;
        currentTimestamp = timestamp;
        let info = snapshotSchema.parse(
          await tabCommand(tabId, videoId, "seek", timestamp),
        );
        if (info.geometry.videoHeight !== targetHeight) {
          const recovered = preparedVideoSchema.parse(
            await tabCommand(tabId, videoId, "prepare"),
          );
          targetHeight = recovered.targetHeight;
          info = snapshotSchema.parse(
            await tabCommand(tabId, videoId, "seek", timestamp),
          );
        }
        assertPreparedResolution(info.geometry.videoHeight, targetHeight);
        const frame = await captureFrame(tabId, videoId, info, timestamp);
        assertPreparedResolution(frame.height, targetHeight);
        await uploadScreenshot(
          slot.workerId,
          jobId,
          generation,
          {
            timestamp,
            actualTime: frame.actualTime,
            width: frame.width,
            height: frame.height,
            seekMs: frame.seekMs,
            captureMs: frame.captureMs,
            reportedDuration: info.duration,
          },
          frame.bytes,
        );
        slot.committedCount++;
        currentTimestamp = undefined;
        await publishPoolState();
      }
    }
  } catch (err) {
    const msg = errorMessage(err);
    slot.lastError = msg;
    if (!jobAborted) {
      await reportFailure(slot.workerId, jobId, generation, {
        timestamp: currentTimestamp,
        reason: classifyFailureReason(msg),
        message: msg.slice(0, 1000),
      }).catch(() => undefined);
    }
  } finally {
    clearInterval(heartbeat);
    slot.abortJob = null;
    if (slot.tabId !== null) {
      await tabCommand(slot.tabId, videoId, "restore").catch(() => undefined);
    }
    slot.jobId = null;
    slot.videoId = null;
    slot.assignmentGeneration = null;
    slot.status = poolRunning ? "idle" : "stopped";
    await publishPoolState();
  }
}

async function runWorkerLoop(slot: WorkerSlot): Promise<void> {
  let heartbeatMs: number;
  try {
    const reg = await registerWorker(slot.workerId);
    heartbeatMs = Math.max(2000, reg.heartbeat_interval_seconds * 1000);
  } catch (err) {
    slot.lastError = errorMessage(err);
    slot.status = "error";
    await publishPoolState();
    return;
  }

  while (poolRunning && !slot.stopped) {
    try {
      const claim = await claimJob(slot.workerId);
      if (!claim.assigned || !claim.job || !claim.assignment_generation) {
        slot.status = "idle";
        await publishPoolState();
        await sleep(3000);
        continue;
      }
      slot.jobId = claim.job.id;
      slot.videoId = claim.job.request.video_id;
      slot.assignmentGeneration = claim.assignment_generation;
      slot.totalTimestamps = claim.job.timestamps.length;
      slot.committedCount = claim.job.captured.length;
      slot.status = "assigned";
      slot.lastError = null;
      await publishPoolState();
      await runAssignedJob(slot, heartbeatMs);
    } catch (err) {
      slot.lastError = errorMessage(err);
      slot.status = "error";
      await publishPoolState();
      await sleep(3000);
    }
  }
}

async function startPool(concurrency: number): Promise<PoolStatus> {
  if (poolRunning) return snapshotPool();
  poolRunning = true;
  poolConcurrency = Math.min(4, Math.max(1, concurrency));
  slots.clear();
  for (let i = 1; i <= poolConcurrency; i++) {
    const workerId = `worker-${i}`;
    const slot: WorkerSlot = {
      workerId,
      tabId: null,
      jobId: null,
      videoId: null,
      assignmentGeneration: null,
      status: "idle",
      committedCount: 0,
      totalTimestamps: 0,
      lastError: null,
      stopped: false,
      abortJob: null,
    };
    slots.set(workerId, slot);
    void runWorkerLoop(slot);
  }
  await publishPoolState();
  return snapshotPool();
}

async function stopPool(): Promise<PoolStatus> {
  poolRunning = false;
  for (const slot of slots.values()) {
    slot.stopped = true;
    slot.abortJob?.();
    if (slot.tabId !== null) {
      void chrome.tabs
        .update(slot.tabId, { autoDiscardable: true })
        .catch(() => undefined);
    }
    if (slot.status === "idle") slot.status = "stopped";
  }
  await publishPoolState();
  return snapshotPool();
}

let pairingInFlight = false;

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
): Promise<void> {
  try {
    while (Date.now() < expiresAt * 1000) {
      const result = await pollPairingRequest(requestId, secret);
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
    await chrome.storage.local.set({
      pairingStatus: {
        state: "expired",
        requestId,
        error: "Pairing request expired. Try connecting again.",
      },
    });
  } catch (err) {
    await chrome.storage.local.set({
      pairingStatus: {
        state: "error",
        requestId,
        error: errorMessage(err),
      },
    });
  } finally {
    pairingInFlight = false;
  }
}

function resolveDashboardOrigin(backendOrigin: string): string {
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
    await chrome.storage.local.set({
      pairingStatus: { state: "pending", requestId: created.request_id },
    });

    const dashboardOrigin = resolveDashboardOrigin(await getBackendOrigin());
    const approvalUrl = `${dashboardOrigin}/settings?pairing_request=${encodeURIComponent(created.request_id)}`;
    await chrome.tabs.create({ url: approvalUrl, active: true });

    void pollForApproval(
      created.request_id,
      installationId,
      secret,
      created.expires_at,
    );
    return { requestId: created.request_id, expiresAt: created.expires_at };
  } catch (err) {
    pairingInFlight = false;
    throw err;
  }
}

async function handle(
  raw: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  const input = z
    .object({ target: z.literal("worker"), action: z.string() })
    .passthrough()
    .parse(raw);
  if (
    sender.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL("popup.html")
  ) {
    throw new Error("Untrusted extension message");
  }
  if (input.action === "getBackendUrl") {
    return getBackendOrigin();
  }
  if (input.action === "setBackendUrl") {
    const backendUrl = normalizeBackendOrigin(z.string().parse(input.url));
    await chrome.storage.local.set({ backendUrl });
    return backendUrl;
  }
  if (input.action === "connect") {
    return connectToDashboard();
  }
  if (input.action === "health") return api("/workers");
  if (input.action === "status") return snapshotPool();
  if (input.action === "start") {
    const concurrency = z
      .number()
      .int()
      .min(1)
      .max(4)
      .default(4)
      .parse(input.concurrency);
    return startPool(concurrency);
  }
  if (input.action === "stop") return stopPool();
  throw new Error("Unsupported popup action");
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("target" in raw) ||
    raw.target !== "worker"
  ) {
    return;
  }
  void handle(raw, sender)
    .then((data) => respond({ ok: true, data }))
    .catch((error) => respond({ ok: false, error: errorMessage(error) }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const slot of slots.values()) {
    if (slot.tabId === tabId) {
      slot.tabId = null;
      slot.abortJob?.();
      if (slot.jobId && slot.assignmentGeneration !== null) {
        const msg = "Worker tab closed; re-queuing job for missing frames";
        slot.lastError = msg;
        void reportFailure(
          slot.workerId,
          slot.jobId,
          slot.assignmentGeneration,
          {
            reason: "worker_disconnected",
            message: msg,
          },
        ).catch(() => undefined);
      }
    }
  }
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.url) return;
  for (const slot of slots.values()) {
    if (slot.tabId === tabId && slot.videoId) {
      try {
        if (lectureId(change.url) === slot.videoId) continue;
      } catch {
        // Navigated away from assigned YouTube watch page
      }
      slot.tabId = null;
      slot.abortJob?.();
      if (slot.jobId && slot.assignmentGeneration !== null) {
        const msg = "Worker tab navigated away from assigned lecture";
        slot.lastError = msg;
        void reportFailure(
          slot.workerId,
          slot.jobId,
          slot.assignmentGeneration,
          {
            reason: "worker_disconnected",
            message: msg,
          },
        ).catch(() => undefined);
      }
    }
  }
});

void publishPoolState();
