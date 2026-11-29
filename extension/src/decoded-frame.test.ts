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

  it("resets a remembered playback position to the decoded initial frame", async () => {
    const { video, render } = player(1906);
    const pending = seekDecodedFrame(video, 0);
    expect(video.currentTime).toBe(0);
    render(0);
    await pending;
  });

  it("rejects stale pixels despite correct currentTime and seeked event", async () => {
    const { video, render } = player();
    vi.useFakeTimers();
    const pending = seekDecodedFrame(video, 1920, 100);
    const result = expect(pending).rejects.toThrow("Rendered frame is stale");
    video.dispatchEvent(new Event("seeked"));
    render(1560);
    await vi.advanceTimersByTimeAsync(100);
    await result;
  });

  it("ignores a pre-seek callback until the target frame is actually decoded", async () => {
    const { video, render } = player();
    let resolved = false;
    const pending = seekDecodedFrame(video, 1920).then(() => {
      resolved = true;
    });
    render(1560);
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(2);
    render(1920);
    await pending;
    expect(resolved).toBe(true);
  });

  it("requires paused, buffered and settled playback even at the correct media time", async () => {
    const { video, render } = player();
    Object.assign(video, { seeking: true });
    const pending = seekDecodedFrame(video, 60);
    render(60);
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(2);
    Object.assign(video, { seeking: false });
    render(60);
    await pending;
  });

  it("never extends the original deadline for repeated stale callbacks", async () => {
    vi.useFakeTimers();
    const { video, render } = player();
    const pending = seekDecodedFrame(video, 1920, 100);
    const result = expect(pending).rejects.toThrow("Rendered frame is stale");
    render(1560);
    await vi.advanceTimersByTimeAsync(60);
    render(1560);
    await vi.advanceTimersByTimeAsync(40);
    await result;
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

  it.each([NaN, Infinity])(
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
