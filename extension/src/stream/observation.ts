// POC's single pending-resolution SABR observer. No document-ID handshake gates acquisition.
import { VideoPlaybackAbrRequest } from "googlevideo/protos";
import { z } from "zod";
import { requestMetadata, trace } from "./trace";
const pendingSchema = z.object({
  key: z.string(),
  videoId: z.string(),
  expires: z.number(),
  frameSeen: z.boolean(),
  posts: z.number(),
});
async function pending() {
  const stored = await chrome.storage.session.get("streamPendingResolution");
  const result = pendingSchema.safeParse(stored.streamPendingResolution);
  return result.success && result.data.expires > Date.now()
    ? result.data
    : null;
}
export async function observe(key: string, videoId: string): Promise<void> {
  const current = await pending();
  if (current && current.key !== key)
    throw new Error("Another assigned worker is resolving");
  await chrome.storage.session.set({
    streamPendingResolution: {
      key,
      videoId,
      expires: Date.now() + 35000,
      frameSeen: false,
      posts: 0,
    },
  });
  trace("session.observer.started", {
    assignment: key,
    videoId,
    strategy: "poc_single_resolver",
  });
}
export async function unobserve(key: string): Promise<void> {
  const current = await pending();
  if (current?.key === key)
    await chrome.storage.session.remove("streamPendingResolution");
  trace("session.observer.stopped", { assignment: key });
}
export async function observeNavigation(
  details: chrome.webRequest.OnBeforeRequestDetails,
): Promise<void> {
  trace("iframe.navigation", requestMetadata(details));
  const current = await pending();
  if (!current || details.tabId >= 0) return;
  const url = new URL(details.url);
  if (url.searchParams.get("v") !== current.videoId) return;
  current.frameSeen = true;
  await chrome.storage.session.set({ streamPendingResolution: current });
}
export async function observationStatus(
  key: string,
): Promise<{ frameBound: boolean; requestObserved: boolean }> {
  const current = await pending();
  const result = {
    frameBound: current?.key === key && current.frameSeen,
    requestObserved: current?.key === key && current.posts > 0,
  };
  trace("session.observer.status", { assignment: key, ...result });
  return result;
}
function base64(bytes: Uint8Array): string {
  let value = "";
  for (const byte of bytes) value += String.fromCharCode(byte);
  return btoa(value);
}
export async function captureSession(
  details: chrome.webRequest.OnBeforeRequestDetails,
): Promise<void> {
  const current = await pending();
  trace("player.request", {
    ...requestMetadata(details),
    assignment: current?.key ?? null,
  });
  // Same POC gate: hidden player subframes only; exclude native tab requests as well.
  if (!current || details.frameId <= 0 || details.tabId >= 0) {
    trace("player.request.ignored", {
      requestId: details.requestId,
      reason: !current ? "no_pending_resolution" : "not_hidden_player_subframe",
    });
    return;
  }
  if (details.method !== "POST") {
    trace("player.request.ignored", {
      requestId: details.requestId,
      reason: "not_POST",
    });
    return;
  }
  current.posts++;
  current.frameSeen = true;
  await chrome.storage.session.set({ streamPendingResolution: current });
  const raw = details.requestBody?.raw?.[0]?.bytes;
  if (!raw || raw.byteLength > 1024 * 1024) {
    trace("player.request.ignored", {
      requestId: details.requestId,
      reason: "missing_or_oversized_request_body",
      bytes: raw?.byteLength ?? 0,
    });
    return;
  }
  let decoded: VideoPlaybackAbrRequest;
  try {
    decoded = VideoPlaybackAbrRequest.decode(new Uint8Array(raw));
  } catch (error) {
    trace("player.request.decode_failed", {
      requestId: details.requestId,
      error,
    });
    return;
  }
  const token = decoded.streamerContext?.poToken;
  const config = decoded.videoPlaybackUstreamerConfig;
  trace("player.request.decoded", {
    assignment: current.key,
    requestId: details.requestId,
    proofBytes: token?.byteLength ?? 0,
    configurationBytes: config?.byteLength ?? 0,
  });
  if (!token || token.length < 32 || !config?.length) return;
  if ((await pending())?.key !== current.key) {
    trace("player.request.ignored", { reason: "obsolete_resolution" });
    return;
  }
  const url = new URL(details.url);
  url.searchParams.delete("rn");
  const result: unknown = await chrome.runtime.sendMessage({
    target: "stream-offscreen",
    action: "session",
    data: {
      key: current.key,
      serverAbrStreamingUrl: url.href,
      poToken: base64(token),
      videoPlaybackUstreamerConfig: base64(config),
    },
  });
  trace("session.delivered", {
    assignment: current.key,
    accepted: result === true,
  });
}
