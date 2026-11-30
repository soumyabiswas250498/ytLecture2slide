import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  claimJob: vi.fn(),
  getInstructions: vi.fn(),
  completeJob: vi.fn(),
  reportFailure: vi.fn(),
  uploadScreenshot: vi.fn(),
  tabCommand: vi.fn(),
  open: vi.fn(),
  finish: vi.fn(),
  sendHeartbeat: vi.fn().mockResolvedValue({}),
}));
vi.mock("./connection", () => ({
  connectedCapacity: vi.fn(async () => 4),
  connectionState: vi.fn(),
}));
vi.mock("./api", () => ({
  ...mocks,
  api: vi.fn(),
  ApiError: class extends Error {},
  registerWorker: vi.fn(async () => ({ heartbeat_interval_seconds: 10 })),
  createPairingRequest: vi.fn(),
  getBackendOrigin: vi.fn(),
  pollPairingRequest: vi.fn(),
}));
vi.mock("./worker-tabs", () => ({
  WorkerTabs: class {
    reconcileRetained = vi.fn().mockResolvedValue(undefined);
    recover = vi.fn().mockResolvedValue(undefined);
    forget = vi.fn().mockResolvedValue(undefined);
    open = mocks.open;
    finish = mocks.finish;
  },
}));
vi.mock("./capture", () => ({
  tabCommand: mocks.tabCommand,
  captureFrame: vi.fn(async (_tab, _video, _info, timestamp: number) => ({
    actualTime: timestamp,
    height: 480,
    width: 854,
    seekMs: 1,
    captureMs: 1,
    bytes: new Uint8Array([1]),
  })),
}));
const snapshot = (time = 0) => ({
  videoId: "jjsNByVZHlo",
  title: "Lecture",
  duration: 2689,
  time,
  paused: true,
  seeking: false,
  seekMs: 1,
  geometry: {
    x: 0,
    y: 0,
    width: 854,
    height: 480,
    viewportWidth: 1000,
    viewportHeight: 800,
    videoWidth: 854,
    videoHeight: 480,
  },
});
let message: (
  raw: unknown,
  sender: unknown,
  respond: (value: unknown) => void,
) => void;
let removed: (id: number) => void;
let store: Record<string, unknown>;
async function popup(action: string) {
  return new Promise((respond) =>
    message(
      { target: "worker", action, concurrency: 1 },
      {
        id: "extension",
        url: "chrome-extension://extension/popup.html",
      },
      respond,
    ),
  );
}
const instructions = (
  missing: number[],
  committed = 0,
  status = "capturing",
) => ({
  status,
  assigned_batch: missing,
  missing_timestamps: missing,
  committed_count: committed,
  total_timestamps: 2,
  next_retry_at: null,
});
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  store = {};
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        remove: vi.fn().mockResolvedValue(undefined),
        setAccessLevel: vi.fn().mockResolvedValue(undefined),
        get: vi.fn(async (key: string) => ({ [key]: store[key] })),
        set: vi.fn(async (data: Record<string, unknown>) => {
          Object.assign(store, data);
        }),
      },
    },
    runtime: {
      id: "extension",
      getURL: (path: string) => `chrome-extension://extension/${path}`,
      onMessage: {
        addListener: vi.fn((fn) => {
          message = fn;
        }),
      },
    },
    scripting: { executeScript: vi.fn().mockResolvedValue(undefined) },
    tabs: {
      get: vi.fn(async () => ({ status: "complete" })),
      update: vi.fn().mockResolvedValue(undefined),
      onRemoved: {
        addListener: vi.fn((fn) => {
          removed = fn;
        }),
      },
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  });
  mocks.open.mockResolvedValue(12);
  mocks.finish.mockImplementation(async (_job: string, completed: boolean) => {
    if (completed) removed(12);
  });
  mocks.completeJob.mockResolvedValue({ status: "generating_pdf" });
  mocks.reportFailure.mockResolvedValue({});
  mocks.uploadScreenshot.mockResolvedValue(undefined);
  mocks.tabCommand.mockImplementation(
    async (_tab, _video, action, timestamp) =>
      action === "prepare"
        ? { snapshot: snapshot(timestamp), targetHeight: 480 }
        : snapshot(timestamp),
  );
  mocks.claimJob.mockReset().mockResolvedValue({ assigned: false });
  mocks.claimJob.mockResolvedValueOnce({
    assigned: true,
    assignment_generation: 1,
    job: {
      id: "job",
      request: { video_id: "jjsNByVZHlo" },
      timestamps: [0, 60],
      captured: [],
    },
  });
  await import("./worker");
});
afterEach(async () => {
  await popup("stop");
});

describe("assignment lifecycle", () => {
  it.each([
    [0, [0, 60]],
    [1, [60]],
  ] as const)(
    "initializes committed=%s at the backend's first missing frame",
    async (committed, missing) => {
      mocks.getInstructions
        .mockReset()
        .mockResolvedValueOnce(instructions([...missing], committed))
        .mockResolvedValueOnce(instructions([...missing], committed))
        .mockResolvedValue(instructions([], 2));
      await popup("start");
      await vi.waitFor(() =>
        expect(mocks.finish).toHaveBeenCalledWith("job", true),
      );
      expect(mocks.tabCommand).toHaveBeenCalledWith(
        12,
        "jjsNByVZHlo",
        "prepare",
        missing[0],
      );
      expect(
        mocks.uploadScreenshot.mock.calls.map(
          (call) => (call[3] as { timestamp: number }).timestamp,
        ),
      ).toEqual(missing);
      expect(mocks.tabCommand).not.toHaveBeenCalledWith(
        12,
        "jjsNByVZHlo",
        "seek",
        missing[0],
      );
      expect(mocks.completeJob).toHaveBeenCalledOnce();
      expect(mocks.reportFailure).not.toHaveBeenCalled();
      expect(mocks.claimJob.mock.calls.length).toBeGreaterThanOrEqual(2);
    },
  );

  it("opens the next backend assignment after closing the completed tab", async () => {
    mocks.claimJob.mockResolvedValueOnce({
      assigned: true,
      assignment_generation: 2,
      job: {
        id: "next-job",
        request: { video_id: "KJ0OdCpIcZ4" },
        timestamps: [0],
        captured: [],
      },
    });
    mocks.getInstructions
      .mockReset()
      .mockResolvedValueOnce(instructions([0]))
      .mockResolvedValueOnce(instructions([], 1))
      .mockResolvedValueOnce(instructions([0]))
      .mockResolvedValue(instructions([], 1));
    await popup("start");
    await vi.waitFor(() =>
      expect(mocks.finish).toHaveBeenCalledWith("next-job", true),
    );
    expect(mocks.open.mock.calls).toEqual([
      ["job", "jjsNByVZHlo", { workerId: "worker-1", generation: 1 }],
      ["next-job", "KJ0OdCpIcZ4", { workerId: "worker-1", generation: 2 }],
    ]);
    expect(mocks.reportFailure).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledTimes(2);
  });

  it("restores a running pool after service worker suspension", async () => {
    mocks.getInstructions.mockReset().mockResolvedValue(instructions([], 2));
    store.poolStatus = { running: true, concurrency: 1 };
    vi.resetModules();
    await import("./worker");
    await vi.waitFor(() => expect(mocks.completeJob).toHaveBeenCalledOnce());
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledWith("job", true);
  });

  it.each(["paused", "awaiting_user_action"])(
    "keeps %s tabs accessible",
    async (status) => {
      mocks.getInstructions
        .mockReset()
        .mockResolvedValueOnce(instructions([0, 60]))
        .mockResolvedValue(instructions([0, 60], 0, status));
      await popup("start");
      await vi.waitFor(() =>
        expect(mocks.finish).toHaveBeenCalledWith("job", false),
      );
      expect(mocks.completeJob).not.toHaveBeenCalled();
      expect(mocks.finish).toHaveBeenCalledWith("job", false);
    },
  );

  it.each(["cancelled", "failed"])(
    "closes backend-confirmed %s without unexpected closure reports",
    async (status) => {
      mocks.getInstructions
        .mockReset()
        .mockResolvedValueOnce(instructions([0]))
        .mockResolvedValue(instructions([0], 0, status));
      await popup("start");
      await vi.waitFor(() =>
        expect(mocks.finish).toHaveBeenCalledWith("job", true),
      );
      expect(mocks.reportFailure).not.toHaveBeenCalled();
      expect(mocks.uploadScreenshot).not.toHaveBeenCalled();
    },
  );

  it("confirms cancellation after preparation fails with an invalidated lease", async () => {
    mocks.getInstructions
      .mockReset()
      .mockResolvedValueOnce(instructions([0]))
      .mockResolvedValue(instructions([0], 0, "cancelled"));
    mocks.tabCommand.mockRejectedValueOnce(
      new Error("Preparation interrupted"),
    );
    mocks.reportFailure.mockRejectedValueOnce(new Error("Lease invalidated"));
    await popup("start");
    await vi.waitFor(() =>
      expect(mocks.finish).toHaveBeenCalledWith("job", true),
    );
    expect(mocks.uploadScreenshot).not.toHaveBeenCalled();
  });

  it.each(["failed", "queued"])(
    "closes failed attempts after backend reports %s",
    async (status) => {
      mocks.getInstructions.mockReset().mockResolvedValue(instructions([0]));
      mocks.tabCommand.mockRejectedValueOnce(new Error("Buffering timeout"));
      mocks.reportFailure.mockResolvedValueOnce({ status });
      await popup("start");
      await vi.waitFor(() =>
        expect(mocks.finish).toHaveBeenCalledWith("job", true),
      );
      expect(mocks.reportFailure).toHaveBeenCalledOnce();
    },
  );

  it("does not close when backend completeness verification rejects completion", async () => {
    mocks.getInstructions
      .mockReset()
      .mockResolvedValueOnce(instructions([0, 60]))
      .mockResolvedValue(instructions([], 2));
    mocks.completeJob.mockRejectedValueOnce(new Error("Missing screenshot"));
    await popup("start");
    await vi.waitFor(() =>
      expect(mocks.finish).toHaveBeenCalledWith("job", false),
    );
    expect(mocks.reportFailure).toHaveBeenCalledOnce();
  });

  it("reports unexpected closure once and ignores unrelated tab closures", async () => {
    mocks.getInstructions.mockReset().mockResolvedValue(instructions([0, 60]));
    let rejectPrepare: ((error: Error) => void) | undefined;
    mocks.tabCommand.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectPrepare = reject;
        }),
    );
    await popup("start");
    await vi.waitFor(() => expect(rejectPrepare).toBeDefined());
    removed(999);
    expect(mocks.reportFailure).not.toHaveBeenCalled();
    removed(12);
    rejectPrepare!(new Error("Tab gone"));
    await vi.waitFor(() =>
      expect(mocks.claimJob.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    expect(mocks.reportFailure).toHaveBeenCalledOnce();
    expect(mocks.reportFailure).toHaveBeenCalledWith(
      "worker-1",
      "job",
      1,
      expect.objectContaining({ reason: "worker_disconnected" }),
    );
  });
});

it("allows only one heartbeat request while the previous request is unacknowledged", async () => {
  vi.useFakeTimers();
  let releaseHeartbeat: (() => void) | undefined;
  mocks.sendHeartbeat.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        releaseHeartbeat = resolve;
      }),
  );
  let releasePreparation: (() => void) | undefined;
  mocks.tabCommand.mockImplementation(async (_tab, _video, action) => {
    if (action === "prepare")
      await new Promise<void>((resolve) => {
        releasePreparation = resolve;
      });
    return { snapshot: snapshot(), targetHeight: 480 };
  });
  mocks.getInstructions
    .mockReset()
    .mockResolvedValueOnce(instructions([0]))
    .mockResolvedValue(instructions([], 1));
  try {
    await popup("start");
    await vi.advanceTimersByTimeAsync(35000);
    expect(mocks.sendHeartbeat).toHaveBeenCalledTimes(1);
    releaseHeartbeat?.();
    await vi.advanceTimersByTimeAsync(10000);
    expect(mocks.sendHeartbeat).toHaveBeenCalledTimes(2);
    releaseHeartbeat?.();
    releasePreparation?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.finish).toHaveBeenCalledWith("job", true);
    const calls = mocks.sendHeartbeat.mock.calls.length;
    await vi.advanceTimersByTimeAsync(30000);
    expect(mocks.sendHeartbeat).toHaveBeenCalledTimes(calls);
  } finally {
    await popup("stop");
    vi.useRealTimers();
    mocks.sendHeartbeat.mockResolvedValue({});
  }
});
