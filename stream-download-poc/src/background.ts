import { VideoPlaybackAbrRequest } from "googlevideo/protos";
import { appendLog, clearLogs, getLogs } from "./logger.js";
import { DEFAULT_STATE, loadQueueState, saveQueueState, updateItemInState } from "./storage.js";
import type {
  AdaptiveFormatItem,
  OffscreenCommand,
  OffscreenEvent,
  PopupMessage,
  QueueItem,
  QueueState,
  SabrSessionData,
  SelectedVideoFormat,
} from "./types.js";
import {
  extractPlayerResponseFromHtml,
  parseYouTubeUrl,
  sanitizeFilename,
  selectVideoOnlyFormat,
} from "./youtube.js";

const MAX_RETRIES = 2;
const MAX_CONCURRENT_DOWNLOADS = 4;
const RESOLVE_TIMEOUT_MS = 30_000;
const MIN_ATTESTED_PO_TOKEN_BYTES = 32;
const PROGRESS_ALARM_NAME = "yt_poc_progress_alarm";

let stateLock: Promise<void> = Promise.resolve();
let elapsedTimer: ReturnType<typeof setInterval> | null = null;
let resolveTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

interface PendingResolution {
  itemId: string;
  videoId: string;
  title: string;
  formats: AdaptiveFormatItem[];
  clientName: number;
  clientVersion: string;
  serverAbrStreamingUrl: string;
  videoPlaybackUstreamerConfig: string;
  poToken: string;
  hasPlayerInfo: boolean;
  hasSabrSession: boolean;
}

let pendingResolution: PendingResolution | null = null;
const pendingBlobUrls = new Map<number, string>();
const pendingFilenames = new Map<number, string>();

function withStateLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = stateLock.then(fn, fn);
  stateLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function broadcastState(state: QueueState): void {
  chrome.runtime.sendMessage({ type: "STATE_UPDATE", state }).catch(() => {});
}

function clearResolveTimer(): void {
  if (resolveTimeoutTimer !== null) {
    clearTimeout(resolveTimeoutTimer);
    resolveTimeoutTimer = null;
  }
}

function startElapsedTimer(): void {
  if (elapsedTimer !== null) return;
  chrome.alarms.create(PROGRESS_ALARM_NAME, { periodInMinutes: 1 });
  elapsedTimer = setInterval(() => {
    void withStateLock(async () => {
      let state = await loadQueueState();
      const activeItems = state.items.filter(
        (i) => i.status === "resolving" || i.status === "downloading"
      );
      if (!state.isRunning || activeItems.length === 0) {
        stopElapsedTimer();
        return;
      }
      const now = Date.now();
      for (const active of activeItems) {
        if (active.startedAtMs) {
          state = updateItemInState(state, active.id, {
            elapsedMs: now - active.startedAtMs,
          });
        }
      }
      await saveQueueState(state);
      broadcastState(state);
    });
  }, 1000);
}

function stopElapsedTimer(): void {
  if (elapsedTimer !== null) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
  chrome.alarms.clear(PROGRESS_ALARM_NAME).catch(() => {});
}

async function ensureOffscreenDocument(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (contexts.length > 0) return;

  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification:
      "Host hidden YouTube player iframe for SABR session attestation and assemble native MP4/WebM Blob.",
  });
}

async function sendToOffscreen(cmd: OffscreenCommand): Promise<void> {
  await ensureOffscreenDocument();
  await chrome.runtime.sendMessage(cmd);
}

async function handleItemFailure(
  itemId: string,
  errorMsg: string,
  retryable: boolean
): Promise<void> {
  if (pendingResolution?.itemId === itemId) {
    clearResolveTimer();
    const prevVideoId = pendingResolution.videoId;
    pendingResolution = null;
    sendToOffscreen({ type: "OFFSCREEN_REMOVE_IFRAME", videoId: prevVideoId }).catch(() => {});
  }

  let state = await loadQueueState();
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return;

  sendToOffscreen({ type: "OFFSCREEN_REMOVE_IFRAME", videoId: item.videoId }).catch(() => {});

  if (retryable && item.retries < MAX_RETRIES && state.isRunning) {
    const nextRetry = item.retries + 1;
    void appendLog("RETRY", `Retrying ${item.videoId} (${nextRetry}/${MAX_RETRIES})`, errorMsg);
    state = updateItemInState(state, itemId, {
      status: "queued",
      retries: nextRetry,
      error: `Retry ${nextRetry}/${MAX_RETRIES}: ${errorMsg}`,
      downloadId: null,
      speedBps: 0,
    });
    if (state.activeItemId === itemId) state.activeItemId = null;
    await saveQueueState(state);
    broadcastState(state);

    const backoffMs = 1500 * Math.pow(2, nextRetry - 1);
    setTimeout(() => {
      void withStateLock(() => processNextQueuedItem());
    }, backoffMs);
    return;
  }

  void appendLog("FAIL", `Failed ${item.videoId}`, errorMsg);
  state = updateItemInState(state, itemId, {
    status: "failed",
    error: errorMsg,
    finishedAtMs: Date.now(),
    elapsedMs: item.startedAtMs ? Date.now() - item.startedAtMs : item.elapsedMs,
    speedBps: 0,
  });
  if (state.activeItemId === itemId) state.activeItemId = null;
  await saveQueueState(state);
  broadcastState(state);

  await processNextQueuedItem();
}

async function maybeStartSabrDownload(): Promise<void> {
  if (!pendingResolution) return;
  if (!pendingResolution.hasPlayerInfo || !pendingResolution.hasSabrSession) return;

  const res = pendingResolution;
  pendingResolution = null;
  clearResolveTimer();

  sendToOffscreen({ type: "OFFSCREEN_REMOVE_IFRAME", videoId: res.videoId }).catch(() => {});

  let state = await loadQueueState();
  if (!state.isRunning || state.activeItemId !== res.itemId) return;

  const item = state.items.find((i) => i.id === res.itemId);
  if (!item || item.status !== "resolving") return;

  const selected: SelectedVideoFormat | null = selectVideoOnlyFormat(res.formats);
  if (!selected) {
    await handleItemFailure(
      item.id,
      "No 480p or 360p video-only format available for this video",
      false
    );
    return;
  }

  const filename = sanitizeFilename(res.title || item.title, item.videoId, selected.ext);
  const session: SabrSessionData = {
    videoId: item.videoId,
    serverAbrStreamingUrl: res.serverAbrStreamingUrl,
    videoPlaybackUstreamerConfig: res.videoPlaybackUstreamerConfig,
    poToken: res.poToken,
    clientName: res.clientName,
    clientVersion: res.clientVersion,
    formats: res.formats,
  };

  state = updateItemInState(state, item.id, {
    status: "downloading",
    title: res.title || item.title,
    qualityLabel: selected.qualityLabel,
    mimeType: selected.cleanMimeType,
    filename,
    totalBytes: selected.expectedBytes,
    error: null,
  });
  // Resolution slot is now free; allow next queued video to start resolving in parallel
  if (state.activeItemId === item.id) {
    state.activeItemId = null;
  }
  await saveQueueState(state);
  broadcastState(state);

  try {
    await sendToOffscreen({
      type: "OFFSCREEN_START_SABR",
      itemId: item.id,
      session,
      selected,
    });
    // Start resolving the next queued item immediately up to MAX_CONCURRENT_DOWNLOADS
    await processNextQueuedItem();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await handleItemFailure(item.id, `Offscreen SABR start failed: ${msg}`, true);
  }
}

async function fetchWatchPageInfo(itemId: string, videoId: string): Promise<void> {
  try {
    void appendLog("WATCH_FETCH", "Fetching watch page", { videoId });
    const resp = await fetch(`https://www.youtube.com/watch?v=${videoId}&app=desktop`, {
      credentials: "include",
    });
    void appendLog("WATCH_FETCH", "Watch page response", { status: resp.status, ok: resp.ok });
    if (!resp.ok) {
      throw new Error(`Watch page HTTP ${resp.status}`);
    }
    const html = await resp.text();
    const parsed = extractPlayerResponseFromHtml(html);
    if (!parsed) {
      throw new Error(`Could not parse ytInitialPlayerResponse (htmlLen=${html.length})`);
    }
    void appendLog("WATCH_FETCH", "Parsed playerResponse", {
      title: parsed.title,
      playStatus: parsed.playStatus,
      playReason: parsed.playReason,
      hasDrm: parsed.hasDrm,
      adaptiveCount: parsed.adaptiveFormats.length,
      heights: parsed.adaptiveFormats
        .filter((f) => f.mimeType?.startsWith("video/"))
        .map((f) => `${f.itag}:${f.height}p`),
    });

    await withStateLock(async () => {
      if (!pendingResolution || pendingResolution.itemId !== itemId) return;

      if (parsed.hasDrm) {
        await handleItemFailure(
          itemId,
          "Video is DRM-protected (cannot download without bypassing DRM)",
          false
        );
        return;
      }

      if (parsed.playStatus !== "OK") {
        await handleItemFailure(
          itemId,
          `Video unavailable (${parsed.playStatus}): ${parsed.playReason || "Restricted"}`,
          false
        );
        return;
      }

      pendingResolution.title = parsed.title || pendingResolution.title;
      pendingResolution.formats = parsed.adaptiveFormats;
      pendingResolution.clientName = parsed.clientName;
      pendingResolution.clientVersion = parsed.clientVersion;
      pendingResolution.hasPlayerInfo = true;

      await maybeStartSabrDownload();
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await withStateLock(async () => {
      if (!pendingResolution || pendingResolution.itemId !== itemId) return;
      await handleItemFailure(itemId, `Watch page fetch failed: ${msg}`, true);
    });
  }
}

async function processNextQueuedItem(): Promise<void> {
  let state = await loadQueueState();
  if (!state.isRunning) {
    stopElapsedTimer();
    return;
  }

  // Only 1 item resolves at a time (~1.4s) so PO token capture has zero cross-talk
  if (pendingResolution) {
    return;
  }

  const inFlightCount = state.items.filter(
    (i) => i.status === "resolving" || i.status === "downloading"
  ).length;
  if (inFlightCount >= MAX_CONCURRENT_DOWNLOADS) {
    return;
  }

  const nextItem = state.items.find((i) => i.status === "queued");
  if (!nextItem) {
    if (inFlightCount === 0) {
      state = { ...state, isRunning: false, activeItemId: null, activeTabId: null };
      await saveQueueState(state);
      broadcastState(state);
      stopElapsedTimer();
    }
    return;
  }

  state = updateItemInState(state, nextItem.id, {
    status: "resolving",
    startedAtMs: Date.now(),
    finishedAtMs: null,
    elapsedMs: 0,
    bytesReceived: 0,
    totalBytes: 0,
    speedBps: 0,
    error: null,
  });
  state.activeItemId = nextItem.id;
  state.activeTabId = null;
  await saveQueueState(state);
  broadcastState(state);
  startElapsedTimer();

  pendingResolution = {
    itemId: nextItem.id,
    videoId: nextItem.videoId,
    title: nextItem.title,
    formats: [],
    clientName: 1,
    clientVersion: "2.20250101.00.00",
    serverAbrStreamingUrl: "",
    videoPlaybackUstreamerConfig: "",
    poToken: "",
    hasPlayerInfo: false,
    hasSabrSession: false,
  };

  const watchUrl = `https://www.youtube.com/watch?v=${nextItem.videoId}&mute=1&autoplay=1&app=desktop&yt_poc_frame=1`;

  try {
    await sendToOffscreen({
      type: "OFFSCREEN_CREATE_IFRAME",
      videoId: nextItem.videoId,
      watchUrl,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await handleItemFailure(nextItem.id, `Failed to start offscreen iframe: ${msg}`, true);
    return;
  }

  // Fetch watch page HTML in parallel (no tab needed)
  void fetchWatchPageInfo(nextItem.id, nextItem.videoId);

  const targetItemId = nextItem.id;
  resolveTimeoutTimer = setTimeout(() => {
    void withStateLock(async () => {
      const cur = await loadQueueState();
      if (cur.activeItemId !== targetItemId) return;
      const curItem = cur.items.find((i) => i.id === targetItemId);
      if (!curItem || curItem.status !== "resolving") return;
      await handleItemFailure(
        targetItemId,
        "Timed out waiting for attested SABR player session (PO token)",
        true
      );
    });
  }, RESOLVE_TIMEOUT_MS);
}

// Capture attested BotGuard PO token & ustreamerConfig from the hidden offscreen iframe's SABR POST requests
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (!pendingResolution) return;
    // Ignore SabrStream's own fetch() calls from offscreen.html (frameId === 0);
    // only capture from the hidden YouTube <iframe> (frameId > 0).
    if (details.frameId <= 0) return;
    const urlObj = new URL(details.url);
    const sabrParam = urlObj.searchParams.get("sabr");
    const umpParam = urlObj.searchParams.get("ump");
    const itagParam = urlObj.searchParams.get("itag");

    if (details.method !== "POST") {
      void appendLog("WEB_REQ", "Observed non-POST videoplayback", {
        method: details.method,
        tabId: details.tabId,
        frameId: details.frameId,
        itag: itagParam,
        sabr: sabrParam,
        ump: umpParam,
      });
      return;
    }

    const rawBytes = details.requestBody?.raw?.[0]?.bytes;
    if (!rawBytes) {
      void appendLog("WEB_REQ", "POST videoplayback without raw requestBody", {
        tabId: details.tabId,
        frameId: details.frameId,
        hasBody: Boolean(details.requestBody),
      });
      return;
    }

    let decoded: VideoPlaybackAbrRequest;
    try {
      decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(rawBytes));
    } catch (err) {
      void appendLog("WEB_REQ", "Failed to decode VideoPlaybackAbrRequest", String(err));
      return;
    }

    const poToken = decoded.streamerContext?.poToken;
    const ustreamerConfig = decoded.videoPlaybackUstreamerConfig;
    void appendLog("WEB_REQ", "Decoded SABR POST", {
      tabId: details.tabId,
      frameId: details.frameId,
      poBytes: poToken?.byteLength ?? 0,
      ustreamerBytes: ustreamerConfig?.byteLength ?? 0,
    });

    if (
      !poToken ||
      poToken.byteLength < MIN_ATTESTED_PO_TOKEN_BYTES ||
      !ustreamerConfig?.byteLength
    ) {
      return;
    }

    const streamingUrl = new URL(details.url);
    streamingUrl.searchParams.delete("rn");

    void withStateLock(async () => {
      const state = await loadQueueState();
      if (
        !state.isRunning ||
        !state.activeItemId ||
        !pendingResolution ||
        pendingResolution.itemId !== state.activeItemId
      ) {
        return;
      }

      pendingResolution.serverAbrStreamingUrl = streamingUrl.href;
      pendingResolution.videoPlaybackUstreamerConfig = uint8ToBase64(ustreamerConfig);
      pendingResolution.poToken = uint8ToBase64(poToken);
      pendingResolution.hasSabrSession = true;

      await maybeStartSabrDownload();
    });
  },
  { urls: ["https://*.googlevideo.com/videoplayback*"] },
  ["requestBody"]
);

chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
  const customName = pendingFilenames.get(downloadItem.id);
  if (customName) {
    pendingFilenames.delete(downloadItem.id);
    suggest({ filename: `yt-stream-poc/${customName}`, conflictAction: "uniquify" });
  }
});

chrome.downloads.onChanged.addListener((delta) => {
  const stateDelta = delta.state;
  if (!stateDelta) return;

  void withStateLock(async () => {
    const blobUrl = pendingBlobUrls.get(delta.id);
    if (blobUrl && (stateDelta.current === "complete" || stateDelta.current === "interrupted")) {
      pendingBlobUrls.delete(delta.id);
      sendToOffscreen({ type: "OFFSCREEN_REVOKE_BLOB", blobUrl }).catch(() => {});
    }

    const state = await loadQueueState();
    const item = state.items.find((i) => i.downloadId === delta.id);
    if (!item || item.status !== "downloading") return;

      if (stateDelta.current === "complete") {
        const results = await chrome.downloads.search({ id: delta.id });
        const dl = results[0];
        const verifiedBytes = dl
          ? Math.max(dl.bytesReceived, dl.fileSize, item.bytesReceived)
          : item.bytesReceived;
        void appendLog("DL", `Download complete ${item.videoId}`, {
          downloadId: delta.id,
          verifiedBytes,
          filename: dl?.filename,
        });

      if (verifiedBytes <= 0) {
        await handleItemFailure(item.id, "Saved file is empty (0 bytes)", true);
        return;
      }

      const now = Date.now();
      let updated = updateItemInState(state, item.id, {
        status: "completed",
        bytesReceived: verifiedBytes,
        totalBytes: verifiedBytes,
        speedBps: 0,
        finishedAtMs: now,
        elapsedMs: item.startedAtMs ? now - item.startedAtMs : item.elapsedMs,
        error: null,
      });
      updated.activeItemId = null;
      await saveQueueState(updated);
      broadcastState(updated);
      await processNextQueuedItem();
    } else if (stateDelta.current === "interrupted") {
      const err = delta.error?.current || "Save to disk interrupted";
      if (err === "USER_CANCELED") {
        let updated = updateItemInState(state, item.id, {
          status: "cancelled",
          speedBps: 0,
          finishedAtMs: Date.now(),
          error: "Cancelled by user",
        });
        updated.activeItemId = null;
        await saveQueueState(updated);
        broadcastState(updated);
        return;
      }
      await handleItemFailure(item.id, err, true);
    }
  });
});

chrome.runtime.onMessage.addListener(
  (message: PopupMessage | OffscreenEvent, _sender, sendResponse) => {
    if (message.type === "GET_STATE") {
      void loadQueueState().then((state) => sendResponse({ state }));
      return true;
    }

    if (message.type === "GET_LOGS") {
      void getLogs().then((logs) => sendResponse({ logs }));
      return true;
    }

    if (message.type === "CLEAR_LOGS") {
      void clearLogs().then(() => sendResponse({ ok: true }));
      return true;
    }

    if (message.type === "OFFSCREEN_LOG") {
      void appendLog(message.tag, message.msg, message.data);
      return false;
    }

    if (message.type === "START_QUEUE") {
      void appendLog("QUEUE", "START_QUEUE", { chars: message.urlsText.length });
      void withStateLock(async () => {
        let state = await loadQueueState();
        const lines = message.urlsText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);

        const newItems: QueueItem[] = lines.map((line, idx) => {
          const parsed = parseYouTubeUrl(line);
          const id = `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`;
          if (!parsed) {
            return {
              id,
              url: line,
              videoId: "",
              title: line,
              status: "failed",
              qualityLabel: "-",
              mimeType: "",
              filename: "",
              bytesReceived: 0,
              totalBytes: 0,
              speedBps: 0,
              startedAtMs: null,
              finishedAtMs: null,
              elapsedMs: 0,
              retries: 0,
              downloadId: null,
              error: "Invalid YouTube URL",
            };
          }

          return {
            id,
            url: parsed.canonicalUrl,
            videoId: parsed.videoId,
            title: `YouTube (${parsed.videoId})`,
            status: "queued",
            qualityLabel: "Pending (480p -> 360p)",
            mimeType: "",
            filename: "",
            bytesReceived: 0,
            totalBytes: 0,
            speedBps: 0,
            startedAtMs: null,
            finishedAtMs: null,
            elapsedMs: 0,
            retries: 0,
            downloadId: null,
            error: null,
          };
        });

        state = {
          ...state,
          items: [...state.items, ...newItems],
          isRunning: true,
        };
        await saveQueueState(state);
        broadcastState(state);
        sendResponse({ state });

        await processNextQueuedItem();
      });
      return true;
    }

    if (message.type === "CANCEL_QUEUE") {
      void withStateLock(async () => {
        clearResolveTimer();
        stopElapsedTimer();
        const prevVideoId = pendingResolution?.videoId ?? null;
        pendingResolution = null;

        let state = await loadQueueState();
        if (prevVideoId) {
          sendToOffscreen({ type: "OFFSCREEN_REMOVE_IFRAME", videoId: prevVideoId }).catch(() => {});
        }

        for (const item of state.items) {
          if (item.status === "resolving" || item.status === "downloading") {
            sendToOffscreen({ type: "OFFSCREEN_REMOVE_IFRAME", videoId: item.videoId }).catch(() => {});
            sendToOffscreen({ type: "OFFSCREEN_CANCEL", itemId: item.id }).catch(() => {});
          }
          if (item.status === "downloading" && item.downloadId !== null) {
            try {
              await chrome.downloads.cancel(item.downloadId);
            } catch {
              // Ignore
            }
          }
        }

        const now = Date.now();
        state = {
          ...state,
          isRunning: false,
          activeItemId: null,
          activeTabId: null,
          items: state.items.map((item) => {
            if (item.status === "queued" || item.status === "resolving" || item.status === "downloading") {
              return {
                ...item,
                status: "cancelled",
                speedBps: 0,
                finishedAtMs: now,
                elapsedMs: item.startedAtMs ? now - item.startedAtMs : item.elapsedMs,
                error: "Cancelled by user",
              };
            }
            return item;
          }),
        };

        await saveQueueState(state);
        broadcastState(state);
        sendResponse({ state });
      });
      return true;
    }

    if (message.type === "CLEAR_COMPLETED") {
      void withStateLock(async () => {
        let state = await loadQueueState();
        state = {
          ...state,
          items: state.items.filter(
            (i) => i.status === "queued" || i.status === "resolving" || i.status === "downloading"
          ),
        };
        if (state.items.length === 0) {
          state = { ...DEFAULT_STATE };
        }
        await saveQueueState(state);
        broadcastState(state);
        sendResponse({ state });
      });
      return true;
    }

    if (message.type === "OFFSCREEN_PROGRESS") {
      void withStateLock(async () => {
        let state = await loadQueueState();
        const item = state.items.find((i) => i.id === message.itemId);
        if (!item || item.status !== "downloading") return;

        state = updateItemInState(state, item.id, {
          bytesReceived: message.bytesReceived,
          totalBytes: message.totalBytes,
          speedBps: message.speedBps,
          elapsedMs: item.startedAtMs ? Date.now() - item.startedAtMs : item.elapsedMs,
        });
        await saveQueueState(state);
        broadcastState(state);
      });
      return false;
    }

    if (message.type === "OFFSCREEN_COMPLETE") {
      void withStateLock(async () => {
        let state = await loadQueueState();
        const item = state.items.find((i) => i.id === message.itemId);
        if (!item || item.status !== "downloading") {
          sendToOffscreen({ type: "OFFSCREEN_REVOKE_BLOB", blobUrl: message.blobUrl }).catch(() => {});
          return;
        }

        try {
          const downloadId = await chrome.downloads.download({
            url: message.blobUrl,
            filename: `yt-stream-poc/${item.filename}`,
            conflictAction: "uniquify",
            saveAs: false,
          });
          pendingBlobUrls.set(downloadId, message.blobUrl);
          pendingFilenames.set(downloadId, item.filename);
          state = updateItemInState(state, item.id, {
            downloadId,
            bytesReceived: message.bytesReceived,
            totalBytes: message.bytesReceived,
            speedBps: 0,
          });
          await saveQueueState(state);
          broadcastState(state);
        } catch (err) {
          sendToOffscreen({ type: "OFFSCREEN_REVOKE_BLOB", blobUrl: message.blobUrl }).catch(() => {});
          const msg = err instanceof Error ? err.message : String(err);
          await handleItemFailure(item.id, `chrome.downloads.download failed: ${msg}`, true);
        }
      });
      return false;
    }

    if (message.type === "OFFSCREEN_ERROR") {
      void withStateLock(async () => {
        const state = await loadQueueState();
        const item = state.items.find((i) => i.id === message.itemId);
        if (!item || item.status !== "downloading") return;
        if (message.error === "USER_CANCELED") return;
        await handleItemFailure(item.id, message.error, message.retryable);
      });
      return false;
    }

    return false;
  }
);
