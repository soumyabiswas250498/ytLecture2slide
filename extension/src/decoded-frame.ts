/** Require decoded media-time evidence even when Chrome suspends background rendering. */
export async function seekDecodedFrame(
  video: HTMLVideoElement,
  timestamp: number,
  timeoutMs = 30000,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let callbackId = 0;
    let settled = false;
    let sawStaleFrame = false;
    const cleanup = () => {
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("error", failed);
      video.cancelVideoFrameCallback(callbackId);
    };
    const failed = () => {
      cleanup();
      reject(new Error("Video failed while seeking"));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          sawStaleFrame
            ? "Rendered frame is stale; retry this timestamp"
            : "Frame rendering timed out. Check buffering and resume.",
        ),
      );
    }, timeoutMs);
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      if (settled) return;
      if (!Number.isFinite(metadata.mediaTime) || !video.paused) {
        cleanup();
        reject(new Error("Rendered frame is stale; retry this timestamp"));
        return;
      }
      if (
        Math.abs(metadata.mediaTime - timestamp) > 0.3 ||
        video.seeking ||
        video.readyState < 2 ||
        Math.abs(video.currentTime - timestamp) > 0.3
      ) {
        // A queued pre-seek callback can arrive before the requested frame. Reject its
        // pixels, but keep waiting within the same deadline for valid decoded proof.
        sawStaleFrame = true;
        callbackId = video.requestVideoFrameCallback(onFrame);
        return;
      }
      cleanup();
      resolve();
    };
    video.addEventListener("error", failed, { once: true });
    callbackId = video.requestVideoFrameCallback(onFrame);
    // A new seek is required even when the clock already equals the requested time.
    video.currentTime = timestamp;
  });
}
