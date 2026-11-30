import { clearPairing, connectToDashboard, recoverPairing } from "./pairing";
export { connectToDashboard } from "./pairing";
import { connectedCapacity, connectionState } from "./connection";
import { z } from "zod";
import {
  ApiError,
  claimJob,
  completeJob,
  getBackendOrigin,
  getInstructions,
  registerWorker,
  reportFailure,
  sendHeartbeat,
  uploadScreenshot,
} from "./api";
import { captureFrame, tabCommand } from "./capture";
import {
  errorMessage,
  lectureId,
  normalizeBackendOrigin,
  preparedVideoSchema,
  snapshotSchema,
  shouldCloseWorkerTab,
  type PoolStatus,
  type WorkerSlotView,
} from "./contracts";
import { assertPreparedResolution } from "./resolution";
import { WorkerTabs } from "./worker-tabs";

void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface WorkerSlot extends WorkerSlotView {
  assignmentGeneration: number | null;
  stopped: boolean;
  abortJob: (() => void) | null;
}

let poolRunning = false;
let poolConcurrency = 1;
const slots = new Map<string, WorkerSlot>();
const workerTabs = new WorkerTabs();
let workerLoops: Promise<void>[] = [];
let startingPool: Promise<PoolStatus> | null = null;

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
  if (!slot.jobId) throw new Error("Worker has no assigned job");
  const tabId = await workerTabs.open(slot.jobId, videoId, {
    workerId: slot.workerId,
    generation: slot.assignmentGeneration!,
  });
  slot.tabId = tabId;
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
  });
  return tabId;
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
  let closeTab = false;
  slot.abortJob = () => {
    jobAborted = true;
  };
  const shouldContinue = () => poolRunning && !slot.stopped && !jobAborted;

  let heartbeatInFlight = false;
  const heartbeat = setInterval(() => {
    if (heartbeatInFlight || !shouldContinue()) return;
    heartbeatInFlight = true;
    void sendHeartbeat(slot.workerId, {
      job_id: jobId,
      assignment_generation: generation,
      status: "capturing",
    })
      .catch((err) => {
        slot.lastError = errorMessage(err);
        if (err instanceof ApiError && [401, 409].includes(err.status ?? 0)) {
          // Lease expired or superseded: abort this job only, keep worker loop alive.
          jobAborted = true;
        }
      })
      .finally(() => {
        heartbeatInFlight = false;
      });
  }, heartbeatMs);

  try {
    const initial = await getInstructions(slot.workerId, jobId, generation);
    if (!["assigned", "capturing", "retrying"].includes(initial.status)) {
      closeTab = shouldCloseWorkerTab(initial.status);
      return;
    }
    if (initial.missing_timestamps.length === 0) {
      await completeJob(slot.workerId, jobId, generation);
      closeTab = true;
      return;
    }
    const tabId = await ensureWorkerTab(slot, videoId);
    const prepared = await preparedVideoSchema.parse(
      await tabCommand(
        tabId,
        videoId,
        "prepare",
        initial.committed_count === 0 ? 0 : initial.missing_timestamps[0],
      ),
    );
    let targetHeight = prepared.targetHeight;
    let preparedSnapshot: typeof prepared.snapshot | null = prepared.snapshot;

    while (shouldContinue()) {
      const instr = await getInstructions(slot.workerId, jobId, generation);
      slot.committedCount = instr.committed_count;
      slot.totalTimestamps = instr.total_timestamps;
      slot.status = instr.status;
      await publishPoolState();

      if (
        shouldCloseWorkerTab(instr.status) ||
        ["paused", "awaiting_user_action"].includes(instr.status)
      ) {
        closeTab = shouldCloseWorkerTab(instr.status);
        break;
      }

      if (instr.assigned_batch.length === 0) {
        if (instr.missing_timestamps.length === 0) {
          await completeJob(slot.workerId, jobId, generation);
          closeTab = true;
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
        // Preparation already proved this paused decoded frame. Seeking it again can
        // leave a paused player without a new compositor callback for unchanged pixels.
        let info =
          preparedSnapshot?.time === timestamp
            ? preparedSnapshot
            : snapshotSchema.parse(
                await tabCommand(tabId, videoId, "seek", timestamp),
              );
        preparedSnapshot = null;
        if (info.geometry.videoHeight !== targetHeight) {
          const recovered = preparedVideoSchema.parse(
            await tabCommand(tabId, videoId, "prepare", timestamp),
          );
          targetHeight = recovered.targetHeight;
          info = recovered.snapshot;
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
      const result = await reportFailure(slot.workerId, jobId, generation, {
        timestamp: currentTimestamp,
        reason: classifyFailureReason(msg),
        message: msg.slice(0, 1000),
      }).catch(() => undefined);
      closeTab = result !== undefined && shouldCloseWorkerTab(result.status);
    }
  } finally {
    clearInterval(heartbeat);
    slot.abortJob = null;
    if (!closeTab) {
      // Cancellation invalidates the lease during preparation or upload. Read-only
      // instructions confirm the released assignment before any owned tab is closed.
      const final = await getInstructions(
        slot.workerId,
        jobId,
        generation,
      ).catch(() => null);
      closeTab = final !== null && shouldCloseWorkerTab(final.status);
    }
    if (slot.tabId !== null) {
      const tabId = slot.tabId;
      // Detach before Chrome emits onRemoved: intentional closure is not a failure.
      slot.tabId = null;
      await tabCommand(tabId, videoId, "restore").catch(() => undefined);
    }
    await workerTabs.finish(jobId, closeTab).catch((err) => {
      slot.lastError = errorMessage(err);
    });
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
      if (slot.workerId === "worker-1") {
        await workerTabs.reconcileRetained(
          async (jobId, workerId, generation) => {
            const instruction = await getInstructions(
              workerId,
              jobId,
              generation,
            ).catch((err) => {
              slot.lastError = errorMessage(err);
              return null;
            });
            return instruction?.status ?? "unknown";
          },
        );
      }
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
  if (startingPool) return startingPool;
  startingPool = initializePool(concurrency);
  try {
    return await startingPool;
  } finally {
    startingPool = null;
  }
}

async function initializePool(concurrency: number): Promise<PoolStatus> {
  if (poolRunning) return snapshotPool();
  await Promise.all(workerLoops);
  const capacity = await connectedCapacity();
  await workerTabs.recover();
  poolRunning = true;
  poolConcurrency = Math.min(capacity, concurrency);
  slots.clear();
  workerLoops = [];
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
    workerLoops.push(runWorkerLoop(slot));
  }
  await publishPoolState();
  return snapshotPool();
}

async function stopPool(): Promise<PoolStatus> {
  if (startingPool) await startingPool;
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

async function handle(
  raw: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  await startup;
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
    const current = await connectionState();
    if (current.state !== "configuration" && current.url !== backendUrl) {
      throw new Error("Clear Connection before changing the saved backend URL");
    }
    await chrome.storage.local.set({ backendUrl });
    return backendUrl;
  }
  if (input.action === "clearConnection") {
    clearPairing();
    await stopPool();
    await Promise.all(workerLoops);
    await workerTabs.recover();
    await workerTabs.closeAll();
    await chrome.storage.local.remove([
      "backendUrl",
      "config",
      "pairingStatus",
      "pairingRequest",
    ]);
    return null;
  }
  if (input.action === "connect") {
    const current = await connectionState();
    if (current.state === "configuration")
      throw new Error("Save the backend URL first");
    if (current.state === "connected") return current;
    return connectToDashboard();
  }
  if (input.action === "connection") return connectionState();
  if (input.action === "status") return snapshotPool();
  if (input.action === "start") {
    const concurrency = z
      .number()
      .int()
      .min(1)
      .max(4)
      .default(1)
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
  void workerTabs.forget(tabId);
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
      void workerTabs.forget(tabId);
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

const startup = chrome.storage.local
  .get("poolStatus")
  .then(async (stored) => {
    await recoverPairing();
    const previous = z
      .object({
        running: z.boolean(),
        concurrency: z.number().int().min(1).max(4),
      })
      .safeParse(stored.poolStatus);
    if (previous.success && previous.data.running) {
      await startPool(previous.data.concurrency);
    }
  })
  .catch((err) =>
    console.error("Worker pool recovery failed", errorMessage(err)),
  );
