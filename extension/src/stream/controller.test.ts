import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { StreamController } from "./controller";
import { RetainedMedia } from "./retention";
import type { StreamApi } from "./api";
import type { Acquire } from "./acquisition";
import type { Instructions, Job, Progress, Report } from "./contracts";
const owner = "35262052-eef7-4a73-b47d-d3913b38a633";
const progress: Progress = {
  stage: "downloading",
  download: { bytes: 4, total_bytes: 4, percent: 100, bytes_per_second: 1 },
  width: 640,
  height: 360,
  stage_elapsed_seconds: 2,
  overall_elapsed_seconds: 3,
  estimated_remaining_seconds: 0,
};
let jobs: Map<string, Job>;
let reports: Array<{ worker: string; body: Report }>;
let api: StreamApi;
let acquire: ReturnType<typeof vi.fn<Acquire>>;
let retention: RetainedMedia;
let controller: StreamController;
function job(worker: string): Job {
  return {
    id: crypto.randomUUID(),
    request: {
      youtube_video_id: "stream00001",
      title: "Lecture",
      authorized: true,
    },
    status: "preparing",
    desired_state: "running",
    assignment_generation: 1,
    assigned_installation_id: owner,
    assigned_worker_id: worker,
    lease_expires_at: Date.now() / 1000 + 100,
    retained_media_id: null,
    failure_reason: null,
    progress: null,
    command: null,
  };
}
function instructions(job: Job | null): Instructions {
  return structuredClone({
    job,
    reason: null,
    heartbeat_interval_seconds: 10,
    retry_at: null,
    next_stage:
      job?.status === "retrying"
        ? null
        : job?.retained_media_id
          ? "uploading"
          : "preparing",
  });
}
beforeEach(() => {
  jobs = new Map();
  reports = [];
  retention = new RetainedMedia(100);
  api = {
    register: vi.fn().mockResolvedValue({}),
    claim: vi.fn(async (worker) => instructions(jobs.get(worker) ?? null)),
    poll: vi.fn(async (worker) => instructions(jobs.get(worker) ?? null)),
    report: vi.fn(async (worker, _id, body) => {
      reports.push({ worker, body });
      const current = jobs.get(worker)!;
      if (body.command_id && current.command) {
        current.command.acknowledged_at = Date.now() / 1000;
        current.status =
          current.desired_state === "paused"
            ? "paused"
            : current.desired_state === "cancelled"
              ? "cancelled"
              : "preparing";
      }
      if (body.progress) {
        current.progress = body.progress;
        current.status = body.progress.stage;
      }
      if (body.result === "download_complete") {
        current.status = "downloaded";
        current.retained_media_id = body.retained_media_id!;
      }
      if (body.result === "failure" || body.result === "media_missing") {
        current.status = "retrying";
        current.retained_media_id = null;
      }
      return instructions(current);
    }),
  };
  acquire = vi.fn(async (key, _video, _signal, report) => {
    retention.reserve(key, 4);
    report(progress);
    return { blob: new Blob(["test"]), progress };
  });
  controller = new StreamController(api, acquire, retention, owner);
});
it("registers and claims only backend capacity, with four isolated downloads", async () => {
  for (let i = 1; i <= 4; i++) jobs.set(`worker-${i}`, job(`worker-${i}`));
  await controller.tick(4);
  await controller.tick(4);
  expect(api.register).toHaveBeenCalledTimes(4);
  expect(acquire).toHaveBeenCalledTimes(4);
  const ids = [...jobs.values()].map((j) => j.retained_media_id);
  expect(new Set(ids).size).toBe(4);
  expect(retention.bytes).toBe(16);
  expect(
    reports.filter((r) => r.body.result === "download_complete"),
  ).toHaveLength(4);
  expect(
    controller.snapshot().workers.every((w) => w.status === "downloaded"),
  ).toBe(true);
});
it("backend capacity overrides local preference and changes limit new claims", async () => {
  await controller.tick(1);
  expect(api.register).toHaveBeenCalledTimes(1);
  await controller.tick(2);
  expect(controller.snapshot().capacity).toBe(2);
  await controller.tick(1);
  expect(vi.mocked(api.claim).mock.calls.at(-1)?.[0]).toBe("worker-1");
});
it("retains downloaded media, heartbeats and never reacquires or reports upload", async () => {
  jobs.set("worker-1", job("worker-1"));
  await controller.tick(1);
  await controller.tick(1);
  const current = jobs.get("worker-1")!;
  const id = current.retained_media_id!;
  for (let i = 0; i < 4; i++) await controller.tick(1);
  expect(acquire).toHaveBeenCalledTimes(1);
  expect(retention.lookup(id, owner, current.id)?.size).toBe(4);
  expect(reports.some((r) => r.body.progress?.stage === "uploading")).toBe(
    false,
  );
  expect(reports.at(-1)?.body).toEqual({ assignment_generation: 1 });
});
it("reports lost retained media after offscreen/browser restart without autonomous retry", async () => {
  const current = job("worker-1");
  current.status = "downloaded";
  current.retained_media_id = "lost";
  jobs.set("worker-1", current);
  await controller.tick(1);
  await controller.tick(1);
  expect(reports[0].body.result).toBe("media_missing");
  expect(acquire).not.toHaveBeenCalled();
});
it("reports interrupted partial media after restart and waits for backend retry", async () => {
  const current = job("worker-1");
  current.status = "downloading";
  jobs.set("worker-1", current);
  await controller.tick(1);
  await controller.tick(1);
  expect(reports[0].body.failure_reason).toBe("worker_disconnected");
  expect(acquire).not.toHaveBeenCalled();
});
it("waits for backend retry deadline, then prepares from zero", async () => {
  const current = job("worker-1");
  current.status = "retrying";
  jobs.set("worker-1", current);
  vi.mocked(api.claim).mockResolvedValueOnce({
    ...instructions(current),
    next_stage: "preparing",
    retry_at: Date.now() / 1000 + 60,
  });
  await controller.tick(1);
  expect(acquire).not.toHaveBeenCalled();
  vi.mocked(api.poll).mockResolvedValueOnce({
    ...instructions(current),
    next_stage: "preparing",
    retry_at: Date.now() / 1000 - 1,
  });
  await controller.tick(1);
  expect(acquire).toHaveBeenCalledTimes(1);
});
function command(
  current: Job,
  action: "pause" | "resume" | "cancel" | "start" | "retry",
) {
  current.command = {
    id: crypto.randomUUID(),
    action,
    assignment_generation: 1,
    acknowledged_at: null,
    invalidated_at: null,
  };
  current.desired_state =
    action === "pause"
      ? "paused"
      : action === "cancel"
        ? "cancelled"
        : "running";
}
it("executes pause cleanup before acknowledgment; resume starts a new acquisition", async () => {
  const current = job("worker-1");
  jobs.set("worker-1", current);
  let aborted = false;
  acquire.mockImplementation(
    (key, _video, signal) =>
      new Promise((_resolve, reject) => {
        retention.reserve(key, 4);
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("cancelled"));
        });
      }),
  );
  await controller.tick(1);
  command(current, "pause");
  const original = api.report;
  api.report = vi.fn(async (worker, id, body) => {
    if (body.command_id) {
      expect(aborted).toBe(true);
      expect(retention.bytes).toBe(0);
    }
    return original(worker, id, body);
  });
  await controller.tick(1);
  expect(current.status).toBe("paused");
  api.report = original;
  command(current, "resume");
  await controller.tick(1);
  expect(acquire).toHaveBeenCalledTimes(2);
  await controller.close();
  expect(retention.bytes).toBe(0);
});
it.each(["start", "retry"] as const)(
  "acknowledges backend %s after local readiness",
  async (action) => {
    const current = job("worker-1");
    command(current, action);
    jobs.set("worker-1", current);
    await controller.tick(1);
    expect(reports[0].body.command_id).toBe(current.command!.id);
    expect(acquire).toHaveBeenCalledTimes(1);
  },
);
it("cancels retained media using the revoked generation's exact command", async () => {
  const current = job("worker-1");
  jobs.set("worker-1", current);
  await controller.tick(1);
  await controller.tick(1);
  command(current, "cancel");
  current.status = "cancelled";
  current.assignment_generation = 2;
  await controller.tick(1);
  expect(retention.bytes).toBe(0);
  expect(reports.at(-1)?.body).toEqual({
    assignment_generation: 1,
    command_id: current.command!.id,
  });
});
it("rejects stale generations and stops partial work", async () => {
  const current = job("worker-1");
  jobs.set("worker-1", current);
  acquire.mockImplementation(
    (key, _video, signal) =>
      new Promise((_resolve, reject) => {
        retention.reserve(key, 4);
        signal.addEventListener("abort", () => reject(new Error("cancelled")));
      }),
  );
  await controller.tick(1);
  current.assignment_generation = 2;
  await controller.tick(1);
  expect(retention.bytes).toBe(0);
  expect(controller.snapshot().workers[0].jobId).toBeNull();
});
it("stops at lease expiry during backend outage", async () => {
  const current = job("worker-1");
  jobs.set("worker-1", current);
  await controller.tick(1);
  vi.mocked(api.poll).mockRejectedValue(new ApiError("stale", false, 409));
  await controller.tick(1);
  expect(retention.bytes).toBe(0);
  expect(controller.snapshot().workers[0].jobId).toBeNull();
});
it("sanitizes upstream failures and lets backend decide retries", async () => {
  jobs.set("worker-1", job("worker-1"));
  acquire.mockRejectedValue(new Error("secret signed URL"));
  await controller.tick(1);
  await controller.tick(1);
  await controller.tick(1);
  expect(
    reports.find((r) => r.body.result === "failure")?.body.failure_reason,
  ).toBe("download_network_error");
  expect(JSON.stringify(controller.snapshot())).not.toContain("secret");
  expect(acquire).toHaveBeenCalledTimes(1);
});

it("keeps backend intervention status and job identity visible after releasing execution", async () => {
  const current = job("worker-1");
  jobs.set("worker-1", current);
  await controller.tick(1);
  await controller.tick(1);
  current.status = "awaiting_user_action";
  current.failure_reason = "security_verification";
  await controller.tick(1);
  jobs.delete("worker-1");
  await controller.tick(1);
  expect(controller.snapshot().workers[0]).toMatchObject({
    jobId: current.id,
    videoId: "stream00001",
    status: "awaiting_user_action",
    title: "Lecture",
  });
});

it("does not display a previous backend failure as a current preparing error", async () => {
  const current = job("worker-1");
  current.failure_reason = "security_verification";
  jobs.set("worker-1", current);
  await controller.tick(1);
  expect(controller.snapshot().workers[0].error).toBeNull();
});
