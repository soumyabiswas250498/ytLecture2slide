const FRAME_TOLERANCE_SECONDS = 0.3;
const PAUSED_FRAME_GRACE_MS = 1000;
const RECOVERY_PLAYBACK_LIMIT_MS = 3000;

/** Require decoded proof, with one bounded muted playback window for paused MSE stalls. */
export async function seekDecodedFrame(
  video: HTMLVideoElement,
  timestamp: number,
  timeoutMs = 30000,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let callbackId = 0;
    let settled = false;
    let sawStaleFrame = false;
    let recovering = false;
    let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      clearTimeout(recoveryTimer);
      video.removeEventListener("error", failed);
      video.cancelVideoFrameCallback(callbackId);
      if (recovering) video.pause();
    };
    const fail = (message: string) => {
      cleanup();
      reject(new Error(message));
    };
    const failed = () => fail("Video failed while seeking");
    const expired = () =>
      fail(
        sawStaleFrame
          ? "Rendered frame is stale; retry this timestamp"
          : "Frame rendering timed out. Check buffering and resume.",
      );
    const timer = setTimeout(expired, timeoutMs);
    const graceTimer = setTimeout(() => {
      if (settled) return;
      recovering = true;
      video.muted = true;
      // Some paused MSE players have data and a completed seek but never present
      // a decoded frame. Playback releases that wait; the callback pauses again.
      recoveryTimer = setTimeout(
        expired,
        Math.min(RECOVERY_PLAYBACK_LIMIT_MS, timeoutMs),
      );
      void video
        .play()
        .then(() => {
          // A delayed play promise must not leave playback running after timeout.
          if (settled) video.pause();
        })
        .catch(() => {
          if (!settled)
            fail(
              "Muted playback recovery failed; resume after checking the player",
            );
        });
    }, PAUSED_FRAME_GRACE_MS);
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      if (settled) return;
      if (
        !Number.isFinite(metadata.mediaTime) ||
        (!video.paused && !recovering)
      ) {
        fail("Rendered frame is stale; retry this timestamp");
        return;
      }
      const matches =
        Math.abs(metadata.mediaTime - timestamp) <= FRAME_TOLERANCE_SECONDS &&
        !video.seeking &&
        video.readyState >= 2 &&
        Math.abs(video.currentTime - timestamp) <= FRAME_TOLERANCE_SECONDS;
      if (!matches) {
        sawStaleFrame = true;
        if (
          recovering &&
          !video.seeking &&
          metadata.mediaTime > timestamp + FRAME_TOLERANCE_SECONDS
        ) {
          fail("Rendered frame is stale; retry this timestamp");
          return;
        }
        callbackId = video.requestVideoFrameCallback(onFrame);
        return;
      }
      if (recovering) video.pause();
      if (
        !video.paused ||
        video.seeking ||
        Math.abs(video.currentTime - timestamp) > FRAME_TOLERANCE_SECONDS
      ) {
        fail("Video frame is not stable after seeking");
        return;
      }
      cleanup();
      resolve();
    };
    video.addEventListener("error", failed, { once: true });
    callbackId = video.requestVideoFrameCallback(onFrame);
    video.currentTime = timestamp;
  });
}
