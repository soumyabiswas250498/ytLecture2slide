import { z } from "zod";
import { seekDecodedFrame } from "./decoded-frame";
import { errorMessage, lectureId, snapshotSchema } from "./contracts";
import {
  fitPreservesFrame,
  isSafeVideoTransform,
  objectFitFrame,
} from "./geometry";
import {
  assertPreparedResolution,
  parseQualityLabel,
  selectTargetQualityHeight,
  type TargetQualityHeight,
} from "./resolution";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

class NonRetryablePreparationError extends Error {}

function assertNoBlockers(expectedId: string): void {
  if (lectureId(location.href) !== expectedId) {
    throw new NonRetryablePreparationError(
      "Lecture changed. Open the intended video and explicitly resume.",
    );
  }
  if (
    displayed(
      'input[type="password"], ytd-consent-bump-v2-lightbox, tp-yt-paper-dialog, .ytp-error, #error-screen',
    ) ||
    document.querySelector(".ad-showing, .ad-interrupting")
  ) {
    throw new NonRetryablePreparationError(
      "Advertisement, access restriction or dialog detected. Resolve it manually in the lecture tab.",
    );
  }
}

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
  assertNoBlockers(expectedId);
  const video = document.querySelector<HTMLVideoElement>(
    "video.html5-main-video",
  );
  if (video && !video.muted) {
    video.muted = true;
  }
  if (video && video.readyState === 0 && video.paused) {
    // Background tabs may defer MSE manifest/segment loading until playback is requested.
    void video.play().catch(() => undefined);
  }
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
    throw new Error("Lecture video player is not ready");
  }
  if (video.mediaKeys) {
    throw new Error("Protected DRM video cannot be captured");
  }
  if (video.readyState < 2) {
    throw new Error("Video is still buffering at requested timestamp");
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
  await seekDecodedFrame(video, timestamp);
  const info = snapshot(expectedId, performance.now() - started);
  if (video.seeking || !video.paused || Math.abs(info.time - timestamp) > 0.3)
    throw new Error("Video frame is not stable after seeking");
  return info;
}
async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number,
  intervalMs = 100,
): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return predicate();
}

function hasSeekableRange(video: HTMLVideoElement): boolean {
  return Array.from(
    { length: video.seekable.length },
    (_, i) => video.seekable.end(i) > video.seekable.start(i),
  ).some(Boolean);
}

async function waitForPlayerInitialized(
  expectedId: string,
): Promise<HTMLVideoElement> {
  const deadline = performance.now() + 30000;
  while (performance.now() < deadline) {
    assertNoBlockers(expectedId);
    const video = document.querySelector<HTMLVideoElement>(
      "video.html5-main-video",
    );
    if (video) {
      // Mute immediately before any playback or quality transition occurs.
      if (!video.muted) video.muted = true;
      if (video.mediaKeys) {
        throw new NonRetryablePreparationError(
          "Protected DRM video cannot be captured",
        );
      }
      if (video.readyState === 0 && video.paused) {
        // Background tabs may defer MSE manifest/segment loading until playback is requested.
        void video.play().catch(() => undefined);
      }
      if (
        Number.isFinite(video.duration) &&
        video.duration > 0 &&
        document.querySelector(".ytp-settings-button") !== null
      ) {
        return video;
      }
    }
    await sleep(250);
  }
  throw new Error("Lecture video player is not ready");
}

function getQualityMenuItems(settingsMenu: HTMLElement): HTMLElement[] {
  const qualityMenu =
    settingsMenu.querySelector<HTMLElement>(".ytp-quality-menu");
  const scope = qualityMenu ?? settingsMenu;
  return [
    ...scope.querySelectorAll<HTMLElement>(".ytp-panel-menu .ytp-menuitem"),
  ];
}

function isQualitySubmenuOpen(settingsMenu: HTMLElement): boolean {
  if (settingsMenu.querySelector(".ytp-quality-menu")) return true;
  const title = settingsMenu
    .querySelector<HTMLElement>(".ytp-panel-title")
    ?.textContent?.trim();
  if (title && /quality/i.test(title)) return true;
  return getQualityMenuItems(settingsMenu).some((item) => {
    const label =
      item.querySelector<HTMLElement>(".ytp-menuitem-label")?.textContent ?? "";
    return parseQualityLabel(label) !== null;
  });
}

async function applyPlayerQualityOnce(
  expectedId: string,
): Promise<TargetQualityHeight> {
  assertNoBlockers(expectedId);
  const playerRoot =
    document.querySelector("#movie_player, .html5-video-player") ?? document;
  const settingsButton = playerRoot.querySelector<HTMLElement>(
    ".ytp-settings-button",
  );
  if (!settingsButton) {
    throw new Error("YouTube player settings button not found");
  }
  const settingsMenu =
    playerRoot.querySelector<HTMLElement>(".ytp-settings-menu");
  const isMenuVisible = () =>
    settingsMenu !== null && getComputedStyle(settingsMenu).display !== "none";
  const closeMenu = async () => {
    if (isMenuVisible()) {
      settingsButton.click();
      await sleep(50);
    }
  };

  if (!isMenuVisible()) {
    settingsButton.click();
    const opened = await waitForCondition(
      () =>
        isMenuVisible() &&
        (settingsMenu?.querySelectorAll(".ytp-menuitem").length ?? 0) > 0,
      1500,
      50,
    );
    if (!opened || !settingsMenu) {
      await closeMenu();
      throw new Error("YouTube player settings menu did not open");
    }
  }
  if (!settingsMenu) {
    throw new Error("YouTube player settings menu not found");
  }

  if (!isQualitySubmenuOpen(settingsMenu)) {
    const qualityRow = [
      ...settingsMenu.querySelectorAll<HTMLElement>(
        ".ytp-panel-menu .ytp-menuitem",
      ),
    ].find((item) => {
      const label = (
        item.querySelector<HTMLElement>(".ytp-menuitem-label")?.textContent ??
        ""
      ).trim();
      if (/^quality$/i.test(label)) return true;
      const content = (
        item.querySelector<HTMLElement>(".ytp-menuitem-content")?.textContent ??
        ""
      ).trim();
      return /^(?:auto\b|\d{3,4}p)/i.test(content);
    });
    if (!qualityRow) {
      await closeMenu();
      throw new Error("YouTube quality menu item not found");
    }
    qualityRow.click();
    const submenuOpened = await waitForCondition(
      () => isQualitySubmenuOpen(settingsMenu),
      1500,
      50,
    );
    if (!submenuOpened) {
      await closeMenu();
      throw new Error("YouTube quality submenu did not open");
    }
  }

  const manualOptions = getQualityMenuItems(settingsMenu)
    .map((item) => {
      const label =
        item.querySelector<HTMLElement>(".ytp-menuitem-label")?.textContent ??
        item.textContent ??
        "";
      return {
        item,
        disabled: item.getAttribute("aria-disabled") === "true",
        parsed: parseQualityLabel(label),
      };
    })
    .filter(
      (
        entry,
      ): entry is {
        item: HTMLElement;
        disabled: boolean;
        parsed: { height: number; isAuto: boolean };
      } => !entry.disabled && entry.parsed !== null && !entry.parsed.isAuto,
    );

  const targetHeight = selectTargetQualityHeight(
    manualOptions.map((entry) => entry.parsed.height),
  );
  if (targetHeight === null) {
    await closeMenu();
    throw new NonRetryablePreparationError(
      "Neither 480p nor 360p quality is available in YouTube player",
    );
  }

  const chosen = manualOptions.find(
    (entry) => entry.parsed.height === targetHeight,
  );
  if (!chosen) {
    await closeMenu();
    throw new Error(`Quality option ${targetHeight}p not found`);
  }
  if (chosen.item.getAttribute("aria-checked") !== "true") {
    chosen.item.click();
  }
  await sleep(50);
  await closeMenu();
  return targetHeight;
}

async function verifyDecodedResolution(
  video: HTMLVideoElement,
  expectedId: string,
  targetHeight: TargetQualityHeight,
  timeoutMs = 8000,
): Promise<boolean> {
  if (!video.muted) video.muted = true;
  if (video.paused) {
    void video.play().catch(() => undefined);
  }
  const started = performance.now();
  let nudged = false;
  while (performance.now() - started < timeoutMs) {
    assertNoBlockers(expectedId);
    if (!video.muted) video.muted = true;
    if (
      video.videoHeight === targetHeight &&
      video.videoWidth >= video.videoHeight
    ) {
      return true;
    }
    if (
      !nudged &&
      performance.now() - started >= 3000 &&
      hasSeekableRange(video) &&
      video.duration > 2
    ) {
      nudged = true;
      video.currentTime = Math.min(
        video.duration - 0.5,
        video.currentTime + 0.25,
      );
    }
    await sleep(200);
  }
  return (
    video.videoHeight === targetHeight && video.videoWidth >= video.videoHeight
  );
}

async function prepareVideo(
  expectedId: string,
  initialTimestamp = 0,
): Promise<{
  snapshot: ReturnType<typeof snapshot>;
  targetHeight: TargetQualityHeight;
}> {
  const video = await waitForPlayerInitialized(expectedId);
  const targetHeight = await applyPlayerQualityOnce(expectedId);
  if (!(await verifyDecodedResolution(video, expectedId, targetHeight))) {
    throw new Error(
      `Automatic quality preparation failed: expected ${targetHeight}p decoded video resolution, got ${video.videoHeight}p`,
    );
  }

  const seekReady = await waitForCondition(
    () => {
      assertNoBlockers(expectedId);
      if (!video.muted) video.muted = true;
      return (
        video.readyState >= 2 &&
        hasSeekableRange(video) &&
        video.videoHeight === targetHeight
      );
    },
    15000,
    200,
  );

  if (!seekReady) {
    if (video.videoHeight !== targetHeight) {
      assertPreparedResolution(video.videoHeight, targetHeight);
    }
    throw new Error("Video is not ready for seeking yet");
  }

  if (!video.muted) video.muted = true;
  video.pause();
  await waitForCondition(() => !video.seeking, 3000, 50);
  assertPreparedResolution(video.videoHeight, targetHeight);

  return {
    snapshot: await seek(expectedId, initialTimestamp),
    targetHeight,
  };
}

async function handle(raw: unknown): Promise<unknown> {
  const input = z
    .object({
      action: z.enum(["prepare", "inspect", "seek", "canvas", "restore"]),
      videoId: z.string(),
      timestamp: z.number().optional(),
    })
    .parse(raw);
  if (input.action === "restore") {
    restoreLayout();
    return null;
  }
  if (input.action === "prepare")
    return prepareVideo(input.videoId, input.timestamp);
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
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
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
