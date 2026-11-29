import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { deleteFrame, pendingFrames, persistFrame } from "./persistence";
import type { PendingFrame } from "./contracts";

function frame(jobId: string, timestamp: number): PendingFrame {
  return {
    key: `${jobId}:${timestamp}`,
    jobId,
    timestamp,
    actual_time: timestamp,
    width: 1280,
    height: 720,
    strategy: "canvas",
    seek_ms: 100,
    capture_ms: 10,
    blob: new Blob(["JPEG payload"], { type: "image/jpeg" }),
  };
}
describe("durable screenshot outbox", () => {
  it("preserves Blob bytes across connections until explicit acknowledgement", async () => {
    await persistFrame(frame("job-a", 60));
    const pending = await pendingFrames("job-a");
    expect(pending).toHaveLength(1);
    expect(await pending[0].blob.text()).toBe("JPEG payload");
    expect((await pendingFrames("job-a"))[0].timestamp).toBe(60);
    await deleteFrame("job-a:60");
    expect(await pendingFrames("job-a")).toEqual([]);
  });
  it("isolates jobs and makes repeated persistence idempotent", async () => {
    await persistFrame(frame("job-b", 0));
    await persistFrame(frame("job-b", 0));
    await persistFrame(frame("job-c", 120));
    expect(await pendingFrames("job-b")).toHaveLength(1);
    expect((await pendingFrames("job-c"))[0].timestamp).toBe(120);
    await deleteFrame("job-b:0");
    expect(await pendingFrames("job-c")).toHaveLength(1);
  });
});
