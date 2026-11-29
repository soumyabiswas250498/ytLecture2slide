import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { upload } from "./controller";
import { pendingFrames, persistFrame } from "./persistence";
import type { Session } from "./contracts";
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: vi.fn(),
}));
vi.mock("./browser", () => ({
  checkSession: vi.fn().mockResolvedValue({}),
  content: vi.fn(),
  ensureOffscreen: vi.fn(),
  offscreen: vi.fn(),
}));
const session: Session = {
  jobId: "retry-job",
  tabId: 1,
  windowId: 1,
  videoId: "KJ0OdCpIcZ4",
  strategy: "canvas",
  status: "capturing",
  count: 0,
  timestamp: 0,
  error: null,
  generation: "generation",
  strategies: {},
};
async function pending(timestamp: number) {
  await persistFrame({
    key: `${session.jobId}:${timestamp}`,
    jobId: session.jobId,
    timestamp,
    actual_time: timestamp,
    width: 1280,
    height: 720,
    strategy: "canvas",
    seek_ms: 10,
    capture_ms: 5,
    blob: new Blob(["retained JPEG"], { type: "image/jpeg" }),
  });
}
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});
describe("retry-safe upload acknowledgement", () => {
  it("deletes the screenshot only after acknowledgement", async () => {
    await pending(0);
    vi.mocked(api).mockResolvedValue({});
    await upload(session, `${session.jobId}:0`);
    expect(
      (await pendingFrames(session.jobId)).find((f) => f.timestamp === 0),
    ).toBeUndefined();
  });
  it("retains rejected screenshots without retrying validation failures", async () => {
    await pending(60);
    vi.mocked(api).mockRejectedValue(new ApiError("Invalid screenshot", false));
    await expect(upload(session, `${session.jobId}:60`)).rejects.toThrow(
      "Invalid screenshot",
    );
    expect(vi.mocked(api)).toHaveBeenCalledTimes(1);
    expect(
      (await pendingFrames(session.jobId)).find((f) => f.timestamp === 60),
    ).toBeDefined();
  });
  it("bounds network retries and retains failed data", async () => {
    await pending(120);
    vi.useFakeTimers();
    vi.mocked(api).mockRejectedValue(new TypeError("Disconnected"));
    const result = expect(
      upload(session, `${session.jobId}:120`),
    ).rejects.toThrow("Disconnected");
    await vi.advanceTimersByTimeAsync(4000);
    await result;
    expect(vi.mocked(api)).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
    expect(
      (await pendingFrames(session.jobId)).find((f) => f.timestamp === 120),
    ).toBeDefined();
  });
});
