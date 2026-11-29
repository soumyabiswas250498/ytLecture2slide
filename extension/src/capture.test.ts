import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureFrame } from "./capture";
import type { Snapshot } from "./contracts";

const sendMessage = vi.fn();
const VIDEO_ID = "KJ0OdCpIcZ4";

function snapshot(height = 720): Snapshot {
  return {
    videoId: VIDEO_ID,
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
  vi.stubGlobal("chrome", { tabs: { sendMessage } });
});

describe("Canvas screenshot boundary (no IndexedDB)", () => {
  it.each([360, 480, 720])(
    "captures native %ip JPEG bytes directly in memory",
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
      const frame = await captureFrame(1, VIDEO_ID, info, 60);
      expect(frame.width).toBe(info.geometry.videoWidth);
      expect(frame.height).toBe(height);
      expect([...frame.bytes]).toEqual([1, 2, 3]);
    },
  );

  it("surfaces Canvas security failures without acquiring another capture surface", async () => {
    sendMessage.mockResolvedValueOnce({
      ok: false,
      error: "Canvas is tainted",
    });
    await expect(captureFrame(1, VIDEO_ID, snapshot(), 60)).rejects.toThrow(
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
      await expect(captureFrame(1, VIDEO_ID, info, 60)).rejects.toThrow(
        "changed during capture",
      );
    },
  );
});
