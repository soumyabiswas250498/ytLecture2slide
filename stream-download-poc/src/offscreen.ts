import { SabrStream } from "googlevideo/sabr-stream";
import { buildSabrFormat, EnabledTrackTypes, Logger, LogLevel } from "googlevideo/utils";
import type {
  AdaptiveFormatItem,
  OffscreenCommand,
  OffscreenEvent,
  SabrSessionData,
  SelectedVideoFormat,
} from "./types.js";

Logger.getInstance().setLogLevels(LogLevel.NONE);

const activeControllers = new Map<string, AbortController>();
const downloadIframes = new Map<string, HTMLIFrameElement>();

function createDownloadIframe(videoId: string, watchUrl: string): void {
  removeDownloadIframe(videoId);
  const el = document.createElement("iframe");
  el.src = watchUrl;
  el.allow = "autoplay";
  el.style.cssText =
    "position:fixed;top:-100px;left:-100px;width:1px;height:1px;opacity:0;pointer-events:none;border:0";
  document.body.append(el);
  downloadIframes.set(videoId, el);
  sendEvent({ type: "OFFSCREEN_LOG", tag: "IFRAME", msg: "Created hidden iframe", data: { videoId, watchUrl } });
}

function removeDownloadIframe(videoId: string): void {
  const el = downloadIframes.get(videoId);
  if (el) {
    el.remove();
    downloadIframes.delete(videoId);
    sendEvent({ type: "OFFSCREEN_LOG", tag: "IFRAME", msg: "Removed hidden iframe", data: { videoId } });
  }
}

function toSabrFormat(format: AdaptiveFormatItem) {
  return buildSabrFormat({
    itag: format.itag,
    lastModified: String(format.lastModified ?? "0"),
    xtags: format.xtags,
    width: format.width,
    height: format.height,
    mimeType: format.mimeType,
    audioQuality: format.audioQuality,
    bitrate: format.bitrate ?? 0,
    averageBitrate: format.averageBitrate,
    quality: format.quality,
    qualityLabel: format.qualityLabel,
    audioTrackId: format.audioTrack?.id,
    approxDurationMs: format.approxDurationMs,
    contentLength: format.contentLength,
    isDrc: false,
  });
}

function sendEvent(event: OffscreenEvent): void {
  chrome.runtime.sendMessage(event).catch(() => {
    // Ignore if SW is waking up
  });
}

const FIRST_BYTE_TIMEOUT_MS = 12_000;
const STALL_TIMEOUT_MS = 25_000;

async function runSabrDownload(
  itemId: string,
  session: SabrSessionData,
  selected: SelectedVideoFormat
): Promise<void> {
  const controller = new AbortController();
  activeControllers.set(itemId, controller);
  let stalled = false;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;

  const resetStallTimer = (ms: number) => {
    if (stallTimer !== null) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      sendEvent({
        type: "OFFSCREEN_LOG",
        tag: "SABR",
        msg: "Stream stalled, aborting to stop bandwidth burn",
        data: { itemId, timeoutMs: ms },
      });
      controller.abort();
    }, ms);
  };

  try {
    resetStallTimer(FIRST_BYTE_TIMEOUT_MS);
    const sabrStream = new SabrStream({
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          signal: controller.signal,
          credentials: "include",
        }),
      serverAbrStreamingUrl: session.serverAbrStreamingUrl,
      videoPlaybackUstreamerConfig: session.videoPlaybackUstreamerConfig,
      poToken: session.poToken || undefined,
      clientInfo: {
        clientName: session.clientName,
        clientVersion: session.clientVersion,
      },
      formats: session.formats.map(toSabrFormat),
      durationMs: parseInt(selected.format.approxDurationMs ?? "0", 10),
    });

    sendEvent({
      type: "OFFSCREEN_LOG",
      tag: "SABR",
      msg: "Starting SabrStream",
      data: {
        itag: selected.format.itag,
        height: selected.format.height,
        mimeType: selected.format.mimeType,
        expectedBytes: selected.expectedBytes,
        poTokenLen: session.poToken.length,
      },
    });

    const { videoStream } = await sabrStream.start({
      videoFormat: toSabrFormat(selected.format),
      enabledTrackTypes: EnabledTrackTypes.VIDEO_ONLY,
      maxRetries: 2,
    });

    sendEvent({ type: "OFFSCREEN_LOG", tag: "SABR", msg: "SabrStream started, reading chunks..." });

    const reader = videoStream.getReader();
    const chunks: BlobPart[] = [];
    let bytesReceived = 0;
    let lastReportTime = Date.now();
    let lastReportBytes = 0;

    const onAbort = () => {
      reader.cancel().catch(() => {});
    };
    controller.signal.addEventListener("abort", onAbort, { once: true });

    while (true) {
      if (controller.signal.aborted) {
        if (stalled) break;
        throw new Error("USER_CANCELED");
      }

      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      resetStallTimer(STALL_TIMEOUT_MS);
      chunks.push(new Uint8Array(value));
      bytesReceived += value.byteLength;

      const now = Date.now();
      const dtMs = now - lastReportTime;
      if (dtMs >= 500) {
        const speedBps = Math.round(((bytesReceived - lastReportBytes) * 1000) / dtMs);
        lastReportTime = now;
        lastReportBytes = bytesReceived;
        sendEvent({
          type: "OFFSCREEN_PROGRESS",
          itemId,
          bytesReceived,
          totalBytes: selected.expectedBytes > 0 ? selected.expectedBytes : bytesReceived,
          speedBps,
        });
      }
    }

    if (stallTimer !== null) clearTimeout(stallTimer);

    if (controller.signal.aborted && !stalled) {
      throw new Error("USER_CANCELED");
    }

    if (stalled) {
      const ratio = selected.expectedBytes > 0 ? bytesReceived / selected.expectedBytes : 0;
      if (ratio < 0.98) {
        throw new Error(
          `SABR stream stalled at ${Math.round(ratio * 100)}% (${bytesReceived}/${selected.expectedBytes} bytes)`
        );
      }
      sendEvent({
        type: "OFFSCREEN_LOG",
        tag: "SABR",
        msg: "Stalled at >=98%; finalizing partial stream",
        data: { bytesReceived, expectedBytes: selected.expectedBytes },
      });
    }

    if (bytesReceived <= 0) {
      throw new Error("SABR stream returned 0 bytes");
    }

    const blob = new Blob(chunks, { type: selected.cleanMimeType });
    const blobUrl = URL.createObjectURL(blob);
    sendEvent({
      type: "OFFSCREEN_LOG",
      tag: "SABR",
      msg: "Blob assembled",
      data: { bytesReceived, cleanMimeType: selected.cleanMimeType },
    });

    sendEvent({
      type: "OFFSCREEN_COMPLETE",
      itemId,
      blobUrl,
      bytesReceived,
      cleanMimeType: selected.cleanMimeType,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack : undefined;
    const isCancelled = (controller.signal.aborted && !stalled) || msg === "USER_CANCELED";
    if (!isCancelled && stack) {
      sendEvent({ type: "OFFSCREEN_LOG", tag: "SABR_ERR", msg, data: stack });
    }
    sendEvent({
      type: "OFFSCREEN_ERROR",
      itemId,
      error: isCancelled ? "USER_CANCELED" : msg,
      retryable: !isCancelled,
    });
  } finally {
    if (stallTimer !== null) clearTimeout(stallTimer);
    activeControllers.delete(itemId);
  }
}

chrome.runtime.onMessage.addListener((message: OffscreenCommand) => {
  if (message.type === "OFFSCREEN_CREATE_IFRAME") {
    createDownloadIframe(message.videoId, message.watchUrl);
  } else if (message.type === "OFFSCREEN_REMOVE_IFRAME") {
    removeDownloadIframe(message.videoId);
  } else if (message.type === "OFFSCREEN_START_SABR") {
    void runSabrDownload(message.itemId, message.session, message.selected);
  } else if (message.type === "OFFSCREEN_CANCEL") {
    const ctrl = activeControllers.get(message.itemId);
    ctrl?.abort();
  } else if (message.type === "OFFSCREEN_REVOKE_BLOB") {
    URL.revokeObjectURL(message.blobUrl);
  }
});
