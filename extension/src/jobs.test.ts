import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { checkUnfinishedJob } from "./jobs";
import type { Session } from "./contracts";
vi.mock("./api", () => ({ api: vi.fn() }));
const fallback: Session = {
  jobId: "4b88a33f-c926-40f7-8bb4-b3108b44b9db",
  tabId: 10,
  windowId: 1,
  videoId: "Y0WVP4xzAR0",
  strategy: "canvas",
  status: "ready",
  count: 0,
  timestamp: 0,
  error: null,
  generation: "51470619-f543-42a5-889e-173c3bb87599",
  strategies: {},
};
const job = {
  id: "22499da9-2b2a-4311-887f-d2514538f6b1",
  request: { video_id: "KJ0OdCpIcZ4", title: "Lecture", duration: 4833.021 },
  status: "awaiting_user_action",
  timestamps: Array.from({ length: 81 }, (_, i) => i * 60),
  captured: Array.from({ length: 66 }, (_, i) => i * 60),
  message: "Rendered frame is stale",
  pdf_size: 0,
};
const get = vi.fn(),
  set = vi.fn(),
  remove = vi.fn();
beforeEach(() => {
  get.mockResolvedValue({});
  set.mockResolvedValue(undefined);
  remove.mockResolvedValue(undefined);
  vi.stubGlobal("chrome", { storage: { local: { get, set, remove } } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
describe("unfinished capture recovery on Start", () => {
  it("recovers a paused job without creating or resuming a capture", async () => {
    vi.mocked(api).mockResolvedValue([job]);
    await expect(checkUnfinishedJob(fallback)).rejects.toThrow(
      "66/81 screenshots saved",
    );
    expect(set).toHaveBeenCalledWith({
      session: expect.objectContaining({
        jobId: job.id,
        videoId: job.request.video_id,
        status: "awaiting_user_action",
        count: 66,
        timestamp: 3900,
      }),
    });
    expect(remove).toHaveBeenCalledWith("pendingRequest");
    expect(api).toHaveBeenCalledExactlyOnceWith("/jobs");
  });
  it("preserves the original tab and generation for a running job", async () => {
    const previous = {
      ...fallback,
      jobId: job.id,
      tabId: 42,
      status: "capturing",
    };
    get.mockResolvedValue({ session: previous });
    vi.mocked(api).mockResolvedValue([{ ...job, status: "capturing" }]);
    await expect(checkUnfinishedJob(fallback)).rejects.toThrow(
      "Resume — access confirmed",
    );
    expect(set).toHaveBeenCalledWith({
      session: expect.objectContaining({
        tabId: 42,
        generation: previous.generation,
        status: "capturing",
      }),
    });
  });
  it.each(["completed", "cancelled", "failed"])(
    "allows a fresh Start after %s",
    async (status) => {
      vi.mocked(api).mockResolvedValue([{ ...job, status }]);
      await expect(checkUnfinishedJob(fallback)).resolves.toBeUndefined();
      expect(set).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    },
  );
  it("does not alter recovery data when the backend is unreachable", async () => {
    vi.mocked(api).mockRejectedValue(new TypeError("Disconnected"));
    await expect(checkUnfinishedJob(fallback)).rejects.toThrow("Disconnected");
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
