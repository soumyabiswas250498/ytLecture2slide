import { afterEach, describe, expect, it, vi } from "vitest";
import { seekDecodedFrame } from "./decoded-frame";

function player(currentTime = 0) {
  let callback: VideoFrameRequestCallback | undefined;
  const video = Object.assign(new EventTarget(), {
    currentTime,
    seeking: false,
    paused: true,
    readyState: 2,
    requestVideoFrameCallback: vi.fn((fn: VideoFrameRequestCallback) => {
      callback = fn;
      return 7;
    }),
    cancelVideoFrameCallback: vi.fn(),
  });
  return {
    video: video as unknown as HTMLVideoElement,
    render: (mediaTime: number) =>
      callback?.(0, { mediaTime } as VideoFrameCallbackMetadata),
  };
}

afterEach(() => vi.useRealTimers());

describe("decoded seek validation", () => {
  it.each([0, 1920, 2640])(
    "requires fresh decoded proof at %s",
    async (timestamp) => {
      const { video, render } = player(timestamp);
      const pending = seekDecodedFrame(video, timestamp);
      expect(video.requestVideoFrameCallback).toHaveBeenCalledOnce();
      render(timestamp);
      await pending;
      expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
    },
  );

  it("rejects stale pixels despite correct currentTime and seeked event", async () => {
    const { video, render } = player();
    const pending = seekDecodedFrame(video, 1920);
    video.dispatchEvent(new Event("seeked"));
    render(1560);
    await expect(pending).rejects.toThrow("Rendered frame is stale");
  });

  it("times out safely when background decoding never supplies evidence", async () => {
    vi.useFakeTimers();
    const { video } = player();
    const pending = seekDecodedFrame(video, 1920, 100);
    const result = expect(pending).rejects.toThrow("Frame rendering timed out");
    video.dispatchEvent(new Event("seeked"));
    await vi.advanceTimersByTimeAsync(100);
    await result;
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
  });

  it.each([NaN, Infinity, 1560])(
    "rejects invalid media time %s",
    async (mediaTime) => {
      const { video, render } = player();
      const pending = seekDecodedFrame(video, 1920);
      render(mediaTime);
      await expect(pending).rejects.toThrow("Rendered frame is stale");
    },
  );

  it("reports playback failure and releases callback", async () => {
    const { video } = player();
    const pending = seekDecodedFrame(video, 1920);
    video.dispatchEvent(new Event("error"));
    await expect(pending).rejects.toThrow("Video failed while seeking");
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
  });
});
