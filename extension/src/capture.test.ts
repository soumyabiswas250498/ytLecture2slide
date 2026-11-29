import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureFrame } from "./capture";
import type { Session, Snapshot } from "./contracts";

const sendMessage = vi.fn();
const session: Session = {
  jobId: crypto.randomUUID(),
  tabId: 1,
  windowId: 1,
  videoId: "KJ0OdCpIcZ4",
  strategy: "canvas",
  status: "capturing",
  count: 0,
  timestamp: 0,
  error: null,
  generation: crypto.randomUUID(),
  strategies: {},
};
function snapshot(height = 720): Snapshot {
  return {
    videoId: session.videoId,
    title: "Lecture",
    duration: 121,
    time: 60,
    paused: true,
    seeking: false,
    seekMs: 100,
    geometry: {
      x: 0,
      y: 0,
      width: (height * 16) / 9,
      height,
      viewportWidth: 1280,
      viewportHeight: 720,
      videoWidth: Math.round((height * 16) / 9),
      videoHeight: height,
    },
  };
}
beforeEach(() => {
  sendMessage.mockReset();
  vi.stubGlobal("chrome", { runtime: { sendMessage } });
});
describe("Canvas screenshot boundary", () => {
  it.each([360, 480, 720])(
    "keeps native %ip frame bytes for durable upload",
    async (height) => {
      const info = snapshot(height);
      sendMessage
        .mockResolvedValueOnce({
          ok: true,
          data: {
            dataUrl: "data:image/jpeg;base64,AQID",
            width: info.geometry.videoWidth,
            height,
            snapshot: info,
          },
        })
        .mockResolvedValueOnce({ ok: true, data: info });
      const frame = await captureFrame(session, info, 60);
      expect(frame.width).toBe(info.geometry.videoWidth);
      expect(frame.height).toBe(height);
      expect(frame.strategy).toBe("canvas");
      expect([...new Uint8Array(await frame.blob.arrayBuffer())]).toEqual([
        1, 2, 3,
      ]);
    },
  );
  it("surfaces Canvas security failures without acquiring another capture surface", async () => {
    sendMessage.mockResolvedValueOnce({
      ok: false,
      error: "Canvas is tainted",
    });
    await expect(captureFrame(session, snapshot(), 60)).rejects.toThrow(
      "tainted",
    );
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
  it.each([{ time: 61 }, { paused: false }, { seeking: true }])(
    "rejects a frame changed during capture: %o",
    async (patch) => {
      const info = snapshot();
      sendMessage
        .mockResolvedValueOnce({
          ok: true,
          data: {
            dataUrl: "data:image/jpeg;base64,AQID",
            width: 1280,
            height: 720,
            snapshot: info,
          },
        })
        .mockResolvedValueOnce({ ok: true, data: { ...info, ...patch } });
      await expect(captureFrame(session, info, 60)).rejects.toThrow(
        "changed during capture",
      );
    },
  );
});
