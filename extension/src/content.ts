import { MAX_CAPTURE_HEIGHT } from "./resolution";
import { z } from "zod";
import { errorMessage, lectureId, snapshotSchema } from "./contracts";
import {
  fitPreservesFrame,
  isSafeVideoTransform,
  objectFitFrame,
} from "./geometry";

function displayed(selector: string): boolean {
  return [...document.querySelectorAll<HTMLElement>(selector)].some(
    (element) => {
      const bounds = element.getBoundingClientRect();
      return (
        bounds.width > 0 &&
        bounds.height > 0 &&
        getComputedStyle(element).visibility !== "hidden"
      );
    },
  );
}
function checkedVideo(expectedId: string): HTMLVideoElement {
  if (lectureId(location.href) !== expectedId)
    throw new Error(
      "Lecture changed. Open the intended video and explicitly resume.",
    );
  if (
    displayed(
      'input[type="password"], ytd-consent-bump-v2-lightbox, tp-yt-paper-dialog, .ytp-error, #error-screen',
    ) ||
    document.querySelector(".ad-showing, .ad-interrupting")
  ) {
    throw new Error(
      "Advertisement, access restriction or dialog detected. Resolve it manually in the lecture tab.",
    );
  }
  const video = document.querySelector<HTMLVideoElement>(
    "video.html5-main-video",
  );
  if (
    !video ||
    video.mediaKeys ||
    !Number.isFinite(video.duration) ||
    video.duration <= 0 ||
    video.readyState < 2
  ) {
    throw new Error(
      "A permitted, buffered, unprotected lecture video is required",
    );
  }
  return video;
}
let normalizedVideo: HTMLVideoElement | undefined;
let originalFit = "";
let originalFitPriority = "";
function restoreLayout(): void {
  if (!normalizedVideo) return;
  if (originalFit)
    normalizedVideo.style.setProperty(
      "object-fit",
      originalFit,
      originalFitPriority,
    );
  else normalizedVideo.style.removeProperty("object-fit");
  normalizedVideo = undefined;
}
function snapshot(expectedId: string, seekMs = 0) {
  const video = checkedVideo(expectedId);
  const style = getComputedStyle(video);
  const rect = video.getBoundingClientRect();
  const matrix = new DOMMatrixReadOnly(
    style.transform === "none" ? undefined : style.transform,
  );
  // YouTube can use cover on an element whose rounded size differs from the video.
  // Contain shows every source pixel, rather than accepting even a narrow clipped edge.
  if (
    ["cover", "fill"].includes(style.objectFit) &&
    !fitPreservesFrame(
      style.objectFit,
      rect.width / rect.height,
      video.videoWidth / video.videoHeight,
    )
  ) {
    if (normalizedVideo !== video) {
      restoreLayout();
      normalizedVideo = video;
      originalFit = video.style.getPropertyValue("object-fit");
      originalFitPriority = video.style.getPropertyPriority("object-fit");
    }
    video.style.setProperty("object-fit", "contain", "important");
  }
  if (
    !isSafeVideoTransform(matrix) ||
    style.objectPosition !== "50% 50%" ||
    !fitPreservesFrame(
      style.objectFit,
      rect.width / rect.height,
      video.videoWidth / video.videoHeight,
    )
  ) {
    throw new Error(
      `Unsupported video layout: fit=${style.objectFit}, position=${style.objectPosition}, transform=${style.transform}. Restore the standard player layout.`,
    );
  }
  const frame = objectFitFrame(rect, video.videoWidth, video.videoHeight);
  return snapshotSchema.parse({
    videoId: expectedId,
    title: document.title.replace(/ - YouTube$/, ""),
    duration: video.duration,
    time: video.currentTime,
    paused: video.paused,
    seeking: video.seeking,
    seekMs,
    geometry: {
      ...frame,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
    },
  });
}
async function seek(expectedId: string, timestamp: number) {
  const video = checkedVideo(expectedId);
  video.pause();
  if (
    timestamp < 0 ||
    timestamp >= video.duration ||
    !Array.from(
      { length: video.seekable.length },
      (_, i) =>
        timestamp >= video.seekable.start(i) &&
        timestamp <= video.seekable.end(i),
    ).some(Boolean)
  ) {
    throw new Error(
      "Requested timestamp is not seekable yet. Buffer the lecture and resume.",
    );
  }
  video.scrollIntoView({
    block: "center",
    inline: "center",
    behavior: "instant",
  });
  const started = performance.now();
  if (Math.abs(video.currentTime - timestamp) > 0.05) {
    await new Promise<void>((resolve, reject) => {
      const frameIdHolder: { id?: number } = {};
      const onSeeked = () => {
        cleanup();
        resolve();
      };
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener("error", failed);
        video.removeEventListener("seeked", onSeeked);
        if (frameIdHolder.id !== undefined)
          video.cancelVideoFrameCallback(frameIdHolder.id);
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
      }, 30000);
      video.addEventListener("error", failed, { once: true });
      if (document.visibilityState === "visible") {
        frameIdHolder.id = video.requestVideoFrameCallback((_now, metadata) => {
          cleanup();
          if (Math.abs(metadata.mediaTime - timestamp) > 0.3)
            reject(
              new Error(
                "Rendered frame is stale; resume to retry this timestamp",
              ),
            );
          else resolve();
        });
      } else {
        // Background/minimized tabs throttle compositor BeginFrame so requestVideoFrameCallback
        // may never fire; wait for decoder seeked event instead.
        video.addEventListener("seeked", onSeeked, { once: true });
      }
      video.currentTime = timestamp;
    });
  }
  if (document.visibilityState === "visible") {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              "Viewport rendering is suspended; activate the lecture tab and resume",
            ),
          ),
        5000,
      );
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          clearTimeout(timer);
          resolve();
        }),
      );
    });
  } else {
    // Background tabs throttle requestAnimationFrame; yield briefly after requestVideoFrameCallback.
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  }
  const info = snapshot(expectedId, performance.now() - started);
  if (video.seeking || !video.paused || Math.abs(info.time - timestamp) > 0.3)
    throw new Error("Video frame is not stable after seeking");
  return info;
}
async function handle(raw: unknown): Promise<unknown> {
  const input = z
    .object({
      action: z.enum(["inspect", "seek", "canvas", "restore"]),
      videoId: z.string(),
      timestamp: z.number().optional(),
    })
    .parse(raw);
  if (input.action === "restore") {
    restoreLayout();
    return null;
  }
  if (input.action === "inspect") return snapshot(input.videoId);
  if (input.action === "seek") return seek(input.videoId, input.timestamp ?? 0);
  const info = snapshot(input.videoId);
  const video = checkedVideo(input.videoId);
  if (
    !video.paused ||
    video.seeking ||
    Math.abs(video.currentTime - (input.timestamp ?? 0)) > 0.3
  )
    throw new Error("Video is no longer paused at the requested timestamp");
  const scale = Math.min(1, MAX_CAPTURE_HEIGHT / video.videoHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(video.videoWidth * scale);
  canvas.height = Math.floor(video.videoHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  // Tainted canvases throw here. No protections are disabled or bypassed.
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let nonBlack = 0;
  for (let i = 0; i < pixels.length; i += 400)
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 15) nonBlack++;
  if (!nonBlack)
    throw new Error("Blank or protected frame; capture requires user review");
  return {
    dataUrl: canvas.toDataURL("image/jpeg", 0.85),
    width: canvas.width,
    height: canvas.height,
    snapshot: info,
  };
}
// Injection is repeatable after worker suspension without duplicate listeners.
declare global {
  var lectureCaptureInstalled: boolean | undefined;
}
if (!globalThis.lectureCaptureInstalled) {
  globalThis.lectureCaptureInstalled = true;
  chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    void handle(raw)
      .then((data) => respond({ ok: true, data }))
      .catch((error) => respond({ ok: false, error: errorMessage(error) }));
    return true;
  });
}
