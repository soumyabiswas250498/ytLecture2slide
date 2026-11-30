import { trace } from "./trace";
import { acquisitionFailure, failureExplanation } from "./failure";
import { ApiError } from "../api";
import type { Acquire } from "./acquisition";
import type { StreamApi } from "./api";
import type {
  Instructions,
  Job,
  Progress,
  Report,
  StreamView,
  WorkerView,
} from "./contracts";
import { uploadVideo, type Upload } from "./upload";
import { MediaStorageError, type MediaRetention } from "./retention";

interface Slot {
  id: string;
  job: Job | null;
  lastJob?: Job;
  controller?: AbortController;
  task?: Promise<void>;
  progress: Progress | null;
  outcome?: { id: string; progress: Progress } | { failure: string };
  error: string | null;
  key: string;
  startedAt?: number;
  stageStartedAt?: number;
  uploadFailure?: string;
  received?: Job;
  leaseTimer?: ReturnType<typeof setTimeout>;
}
const stoppedStates = new Set([
  "cancelled",
  "failed",
  "awaiting_user_action",
  "completed",
]);
function preparing(): Progress {
  return {
    stage: "preparing",
    download: {
      bytes: 0,
      total_bytes: null,
      percent: null,
      bytes_per_second: null,
    },
    width: null,
    height: null,
    stage_elapsed_seconds: 0,
    overall_elapsed_seconds: 0,
    estimated_remaining_seconds: null,
  };
}
export class StreamController {
  private slots = new Map<string, Slot>();
  private capacity = 0;
  private logs: string[] = [];
  private busy = false;
  constructor(
    private api: StreamApi,
    private acquire: Acquire,
    readonly retention: MediaRetention,
    private owner: string,
    private importantChange: () => void = () => undefined,
    private upload: Upload = uploadVideo,
  ) {}
  snapshot(): StreamView {
    return {
      capacity: this.capacity,
      retainedBytes: this.retention.bytes,
      memoryLimitBytes: this.retention.limitBytes,
      logs: this.retention.cleanupPending
        ? [
            ...this.logs,
            "Temporary video cleanup pending; storage remains reserved",
          ].slice(-30)
        : [...this.logs],
      workers: [...this.slots.values()].map((slot): WorkerView => ({
        workerId: slot.id,
        jobId: slot.job?.id ?? slot.lastJob?.id ?? null,
        videoId: (slot.job ?? slot.lastJob)?.request.youtube_video_id ?? null,
        title: (slot.job ?? slot.lastJob)?.request.title ?? "",
        status: (slot.job ?? slot.lastJob)?.status ?? "idle",
        progress:
          this.currentProgress(slot) ??
          (slot.job ?? slot.lastJob)?.progress ??
          null,
        error:
          slot.error ??
          (["retrying", "failed", "awaiting_user_action"].includes(
            (slot.job ?? slot.lastJob)?.status ?? "",
          )
            ? ((slot.job ?? slot.lastJob)?.failure_reason ?? null)
            : null),
      })),
    };
  }
  private log(slot: Slot, reason: string): void {
    slot.error = reason;
    trace("worker.diagnostic", {
      workerId: slot.id,
      jobId: slot.job?.id,
      generation: slot.job?.assignment_generation,
      reason,
    });
    this.logs.push(
      `${new Date().toISOString().slice(11, 19)} ${slot.id} ${slot.job?.id ?? "idle"}: ${reason}`,
    );
    this.logs = this.logs.slice(-30);
  }
  async tick(capacity: number): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.retention.retryCleanup();
      this.capacity = Math.max(0, Math.min(4, capacity));
      for (let index = 1; index <= this.capacity; index++) {
        const id = `worker-${index}`;
        if (!this.slots.has(id))
          this.slots.set(id, {
            id,
            job: null,
            progress: null,
            error: null,
            key: "",
          });
      }
      // Existing leased workers keep heartbeats on capacity decrease. Backend caps new claims.
      await Promise.all(
        [...this.slots.values()].map((slot) =>
          this.tickSlot(slot, Number(slot.id.split("-")[1]) <= this.capacity),
        ),
      );
    } finally {
      this.busy = false;
    }
  }
  private async stop(slot: Slot, discardOutcome = true): Promise<void> {
    trace("worker.cleanup.started", {
      workerId: slot.id,
      jobId: slot.job?.id,
      assignment: slot.key,
      discardOutcome,
    });
    clearTimeout(slot.leaseTimer);
    slot.controller?.abort();
    await slot.task;
    slot.task = undefined;
    slot.controller = undefined;
    await this.retention.releasePartial(slot.key);
    if (
      discardOutcome &&
      slot.outcome &&
      "id" in slot.outcome &&
      slot.outcome.id !== slot.job?.retained_media_id
    )
      await this.retention.discard(slot.outcome.id);
    if (discardOutcome) slot.outcome = undefined;
    slot.progress = null;
    slot.uploadFailure = undefined;
    slot.received = undefined;
    trace("worker.cleanup.finished", {
      workerId: slot.id,
      jobId: slot.job?.id,
      mediaBytes: this.retention.bytes,
    });
  }
  private async releaseAssignment(slot: Slot): Promise<void> {
    const mediaId = slot.job?.retained_media_id;
    await this.stop(slot);
    if (mediaId) await this.retention.discard(mediaId);
  }
  async close(): Promise<void> {
    await Promise.all([...this.slots.values()].map((slot) => this.stop(slot)));
    await this.retention.clear();
    this.slots.clear();
  }
  private async send(
    slot: Slot,
    body: Omit<Report, "assignment_generation">,
  ): Promise<Instructions> {
    const job = slot.job!;
    const result = await this.api.report(slot.id, job.id, {
      assignment_generation: job.assignment_generation,
      ...body,
    });
    trace("worker.backend_state", {
      workerId: slot.id,
      jobId: job.id,
      generation: job.assignment_generation,
      previous: job.status,
      current: result.job?.status,
      desired: result.job?.desired_state,
      nextStage: result.next_stage,
      retryAt: result.retry_at,
    });
    slot.job = result.job;
    this.watchLease(slot);
    return result;
  }
  private watchLease(slot: Slot): void {
    clearTimeout(slot.leaseTimer);
    if (!slot.controller || slot.job?.lease_expires_at == null) return;
    slot.leaseTimer = setTimeout(
      () => {
        trace("worker.lease.expired", {
          workerId: slot.id,
          jobId: slot.job?.id,
        });
        slot.controller?.abort();
      },
      Math.max(0, slot.job.lease_expires_at * 1000 - Date.now()),
    );
    // Node test runner must not wait for Chrome's lease watchdog.
    if (typeof slot.leaseTimer === "object" && "unref" in slot.leaseTimer)
      slot.leaseTimer.unref();
  }
  private currentProgress(slot: Slot): Progress | null {
    if (!slot.progress || !slot.startedAt || slot.outcome) return slot.progress;
    return {
      ...slot.progress,
      overall_elapsed_seconds: (Date.now() - slot.startedAt) / 1000,
      stage_elapsed_seconds:
        (Date.now() - (slot.stageStartedAt ?? slot.startedAt)) / 1000,
    };
  }
  private launch(slot: Slot): void {
    const job = slot.job!;
    slot.error = null;
    const controller = new AbortController();
    slot.controller = controller;
    slot.startedAt = Date.now();
    slot.stageStartedAt = Date.now();
    this.watchLease(slot);
    slot.key = `${job.id}:${job.assignment_generation}:${crypto.randomUUID()}`;
    slot.progress = preparing();
    trace("worker.acquisition.started", {
      workerId: slot.id,
      jobId: job.id,
      generation: job.assignment_generation,
      assignment: slot.key,
      videoId: job.request.youtube_video_id,
    });
    slot.task = this.acquire(
      slot.key,
      job.request.youtube_video_id,
      controller.signal,
      (progress) => {
        if (!controller.signal.aborted) {
          const changed = slot.progress?.stage !== progress.stage;
          if (changed) slot.stageStartedAt = Date.now();
          slot.progress = progress;
          if (changed) this.importantChange();
        }
      },
    )
      .then(async ({ blob, progress }) => {
        if (controller.signal.aborted) {
          await this.retention.releasePartial(slot.key);
          return;
        }
        const id = this.retention.retain(slot.key, this.owner, job.id, blob);
        slot.outcome = { id, progress };
        slot.progress = progress;
        this.importantChange();
      })
      .catch(async (error: unknown) => {
        await this.retention.releasePartial(slot.key);
        if (!controller.signal.aborted) {
          const failure = acquisitionFailure(error, "stream_acquisition");
          slot.outcome = { failure: failure.reason };
          const explanation = failureExplanation(failure);
          this.log(
            slot,
            `Acquisition failed: ${failure.reason} [${failure.phase}; ${failure.kind}]; reported to backend${explanation ? ` · ${explanation}` : ""}`,
          );
          this.importantChange();
        }
      });
  }
  private launchUpload(slot: Slot, blob: Blob): void {
    const job = slot.job!;
    slot.error = null;
    const controller = new AbortController();
    slot.controller = controller;
    slot.stageStartedAt = Date.now();
    slot.startedAt ??=
      Date.now() - (job.progress?.overall_elapsed_seconds ?? 0) * 1000;
    this.watchLease(slot);
    slot.task = this.upload(slot.id, job, blob, controller.signal, (bytes) => {
      if (controller.signal.aborted || !slot.progress) return;
      const elapsed = (Date.now() - slot.stageStartedAt!) / 1000;
      const speed = elapsed > 0 ? bytes / elapsed : null;
      slot.progress = {
        ...slot.progress,
        upload: {
          bytes,
          total_bytes: blob.size,
          percent: (bytes * 100) / blob.size,
          bytes_per_second: speed,
        },
        estimated_remaining_seconds: speed ? (blob.size - bytes) / speed : null,
      };
    })
      .then((received) => {
        slot.received = received;
        this.importantChange();
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          slot.uploadFailure =
            error instanceof ApiError && error.status
              ? `upload_http_${error.status}`
              : "upload_interrupted";
          trace("upload.failed", { workerId: slot.id, jobId: job.id, error });
          this.log(
            slot,
            `Upload failed (${slot.uploadFailure}); retained video available for backend retry`,
          );
          this.importantChange();
        }
      });
  }
  private async tickSlot(slot: Slot, eligible: boolean): Promise<void> {
    try {
      // A validated HTTP receipt releases memory even if the next polling request fails.
      if (slot.received) {
        const received = slot.received;
        const mediaId = slot.job?.retained_media_id;
        await this.stop(slot);
        if (mediaId) await this.retention.discard(mediaId);
        slot.error = null;
        slot.lastJob = received;
        slot.job = null;
        return;
      }
      let instructions: Instructions;
      if (!slot.job) {
        if (!eligible || this.retention.cleanupPending) return;
        await this.api.register(slot.id);
        instructions = await this.api.claim(slot.id);
      } else {
        if (
          slot.job.lease_expires_at !== null &&
          slot.job.lease_expires_at * 1000 <= Date.now()
        )
          await this.stop(slot);
        try {
          instructions = await this.api.poll(
            slot.id,
            slot.job.id,
            slot.job.assignment_generation,
          );
        } catch (error) {
          if (
            error instanceof ApiError &&
            [401, 403, 404, 409].includes(error.status ?? 0)
          ) {
            if (error.status === 409) await this.stop(slot);
            else await this.releaseAssignment(slot);
            slot.job = null;
          }
          throw error;
        }
      }
      if (
        slot.error?.startsWith("Backend HTTP") ||
        slot.error === "Worker synchronization failed"
      )
        slot.error = null;
      const previous = slot.job;
      const job = instructions.job;
      if (!job) {
        await this.releaseAssignment(slot);
        slot.job = null;
        return;
      }
      const cancel =
        job.command?.action === "cancel" &&
        job.command.assignment_generation === previous?.assignment_generation;
      if (
        job.assigned_installation_id !== this.owner ||
        job.assigned_worker_id !== slot.id ||
        (previous &&
          previous.assignment_generation !== job.assignment_generation &&
          !cancel)
      ) {
        await this.releaseAssignment(slot);
        slot.job = null;
        throw new Error("Obsolete assignment rejected");
      }
      if (!previous) {
        slot.error = null;
        slot.lastJob = undefined;
      }
      trace("worker.instructions", {
        workerId: slot.id,
        jobId: job.id,
        generation: job.assignment_generation,
        status: job.status,
        desired: job.desired_state,
        command: job.command,
        nextStage: instructions.next_stage,
        retryAt: instructions.retry_at,
      });
      slot.job = job;
      this.watchLease(slot);
      if (slot.controller?.signal.aborted) await this.stop(slot);
      const command = job.command;
      if (
        command &&
        command.acknowledged_at === null &&
        command.invalidated_at === null
      ) {
        trace("worker.command.execute", {
          workerId: slot.id,
          jobId: job.id,
          command,
        });
        if (command.action === "pause" || command.action === "cancel") {
          await this.stop(slot);
          if (command.action === "cancel" && job.retained_media_id)
            await this.retention.discard(job.retained_media_id);
        } else {
          // Execute reset/readiness locally, then acknowledge. Acquisition reports follow ack.
          await this.stop(slot);
          slot.error = null;
        }
        instructions = await this.api.report(slot.id, job.id, {
          assignment_generation: command.assignment_generation,
          command_id: command.id,
        });
        slot.job = instructions.job;
        trace("worker.command.acknowledged", {
          workerId: slot.id,
          jobId: job.id,
          commandId: command.id,
        });
      }
      if (!slot.job) return;
      if (slot.job.receipt_id) {
        const received = slot.job;
        const mediaId = slot.job.retained_media_id;
        await this.stop(slot);
        if (mediaId) await this.retention.discard(mediaId);
        slot.error = null;
        slot.lastJob = received;
        slot.job = null;
        return;
      }
      if (
        stoppedStates.has(slot.job.status) ||
        (slot.job.status === "retrying" && slot.job.lease_expires_at === null)
      ) {
        if (["cancelled", "failed"].includes(slot.job.status))
          await this.releaseAssignment(slot);
        else await this.stop(slot);
        slot.lastJob = slot.job;
        slot.job = null;
        return;
      }
      if (slot.job.desired_state !== "running") {
        await this.send(slot, {});
        return;
      }
      if (slot.job.retained_media_id) {
        if (
          slot.outcome &&
          "id" in slot.outcome &&
          slot.outcome.id === slot.job.retained_media_id
        ) {
          // Download completion may have committed while its HTTP response was lost.
          await this.stop(slot, false);
          slot.outcome = undefined;
        }
        const retained = await this.retention.lookup(
          slot.job.retained_media_id,
          this.owner,
          slot.job.id,
        );
        if (!retained) {
          await this.send(slot, { result: "media_missing" });
        } else {
          if (slot.uploadFailure) {
            await this.send(slot, {
              result: "failure",
              failure_reason: slot.uploadFailure,
            });
            await this.stop(slot);
          } else if (slot.task) {
            await this.send(
              slot,
              this.currentProgress(slot)
                ? { progress: this.currentProgress(slot)! }
                : {},
            );
          } else if (instructions.next_stage === "uploading") {
            const blob = retained;
            const progress: Progress = {
              ...(slot.job.progress ?? preparing()),
              stage: "uploading",
              upload: {
                bytes: 0,
                total_bytes: blob.size,
                percent: 0,
                bytes_per_second: null,
              },
              stage_elapsed_seconds: 0,
              estimated_remaining_seconds: null,
            };
            // Backend validates transition/deadline before starting the HTTP request.
            await this.send(slot, { progress });
            slot.progress = progress;
            this.launchUpload(slot, blob);
          } else await this.send(slot, {});
        }
        return;
      }
      if (slot.outcome) {
        const outcome = slot.outcome;
        if ("failure" in outcome) {
          await this.send(slot, {
            result: "failure",
            failure_reason: outcome.failure,
          });
        } else {
          if (slot.job.status !== "downloading")
            await this.send(slot, { progress: outcome.progress });
          await this.send(slot, {
            result: "download_complete",
            retained_media_id: outcome.id,
            progress: outcome.progress,
          });
          await this.send(slot, {
            progress: { ...outcome.progress, stage: "downloaded" },
          });
        }
        clearTimeout(slot.leaseTimer);
        slot.outcome = undefined;
        slot.task = undefined;
        slot.controller = undefined;
        slot.progress = null;
        return;
      }
      if (
        instructions.retry_at !== null &&
        instructions.retry_at * 1000 > Date.now()
      ) {
        await this.send(slot, {});
        return;
      }
      if (slot.task) {
        await this.send(
          slot,
          this.currentProgress(slot)
            ? { progress: this.currentProgress(slot)! }
            : {},
        );
        return;
      }
      if (
        instructions.next_stage === "preparing" ||
        instructions.next_stage === "downloading"
      ) {
        if (slot.job.status === "downloading") {
          // Offscreen loss cannot resume partial bytes. Backend schedules restart from zero.
          await this.send(slot, {
            result: "failure",
            failure_reason: "worker_disconnected",
          });
          return;
        }
        await this.send(slot, { progress: preparing() });
        this.launch(slot);
      } else await this.send(slot, {});
    } catch (error) {
      if (error instanceof MediaStorageError && slot.job) {
        this.log(slot, `Temporary video storage failed (${error.reason})`);
        const mediaId = slot.job.retained_media_id;
        await this.stop(slot);
        if (error.reason === "storage_read_failed" && mediaId)
          await this.retention.discard(mediaId);
        try {
          await this.send(slot, {
            result:
              error.reason === "storage_read_failed"
                ? "media_missing"
                : "failure",
            failure_reason: error.reason,
          });
        } catch {
          this.log(slot, "Storage failure awaits backend synchronization");
        }
        return;
      }
      // Even during backend outage, stop work at lease expiry; no autonomous retries.
      if (
        slot.job?.lease_expires_at &&
        slot.job.lease_expires_at * 1000 <= Date.now()
      )
        await this.stop(slot);
      if (error instanceof ApiError && [401, 403].includes(error.status ?? 0))
        await this.stop(slot);
      this.log(
        slot,
        error instanceof ApiError
          ? `Backend HTTP ${error.status ?? "unavailable"}`
          : "Worker synchronization failed",
      );
    }
  }
}
