/** Require decoded media-time evidence even when Chrome suspends background rendering. */
export async function seekDecodedFrame(
  video: HTMLVideoElement,
  timestamp: number,
  timeoutMs = 30000,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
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
        new Error("Frame rendering timed out. Check buffering and resume."),
      );
    }, timeoutMs);
    video.addEventListener("error", failed, { once: true });
    const callbackId = video.requestVideoFrameCallback((_now, metadata) => {
      cleanup();
      if (
        !Number.isFinite(metadata.mediaTime) ||
        Math.abs(metadata.mediaTime - timestamp) > 0.3 ||
        video.seeking ||
        !video.paused ||
        video.readyState < 2 ||
        Math.abs(video.currentTime - timestamp) > 0.3
      ) {
        reject(new Error("Rendered frame is stale; retry this timestamp"));
      } else {
        resolve();
      }
    });
    // A new seek is required even when the clock already equals the requested time.
    video.currentTime = timestamp;
  });
}
