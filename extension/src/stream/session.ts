import { playbackMetadataSchema } from "./readiness";
import { trace } from "./trace";
import { acquisitionFailure, type AcquisitionPhase } from "./failure";
import { z } from "zod";
import type { SabrSessionData } from "./types";

const sessionSchema = z.object({
  key: z.string(),
  serverAbrStreamingUrl: z.url(),
  videoPlaybackUstreamerConfig: z.string().min(1),
  poToken: z.string().min(1),
});
const waiting = new Map<
  string,
  (data: z.infer<typeof sessionSchema>) => void
>();
export function acceptSession(raw: unknown): void {
  const parsed = sessionSchema.safeParse(raw);
  trace("session.received", {
    valid: parsed.success,
    assignment: parsed.success ? parsed.data.key : null,
    waiting: parsed.success ? waiting.has(parsed.data.key) : false,
  });
  if (parsed.success) waiting.get(parsed.data.key)?.(parsed.data);
}
async function resolveSessionData(
  key: string,
  videoId: string,
  signal: AbortSignal,
): Promise<SabrSessionData> {
  const frame = document.createElement("iframe");
  frame.allow = "autoplay";
  frame.style.cssText =
    "position:fixed;top:-100px;left:-100px;width:1px;height:1px;opacity:0;pointer-events:none;border:0";
  const cleanup = new AbortController();
  const timeout = AbortSignal.timeout(30000);
  const bounded = AbortSignal.any([signal, timeout, cleanup.signal]);
  let abort: (() => void) | undefined;
  let latestSession: z.infer<typeof sessionSchema> | undefined;
  let rejectAborted!: (error: Error) => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAborted = reject;
  });
  void aborted.catch(() => undefined);
  let phase: AcquisitionPhase = "session_registration";
  try {
    const sessionPromise = new Promise<z.infer<typeof sessionSchema>>(
      (resolve) => {
        // Like the POC, keep refreshing session data until metadata is ready.
        waiting.set(key, (data) => {
          latestSession = data;
          resolve(data);
        });
        abort = () => {
          if (signal.aborted || cleanup.signal.aborted) {
            rejectAborted(new Error("cancelled"));
            return;
          }
          void chrome.runtime
            .sendMessage({
              target: "stream-background",
              action: "observationStatus",
              key,
            })
            .then((raw: unknown) => {
              const status = z
                .object({
                  frameBound: z.boolean(),
                  requestObserved: z.boolean(),
                })
                .safeParse(raw);
              const reason = !status.success
                ? "session_attestation_timeout"
                : !status.data.frameBound
                  ? "frame_observation_timeout"
                  : !status.data.requestObserved
                    ? "session_request_timeout"
                    : "session_attestation_timeout";
              rejectAborted(new Error(reason));
            })
            .catch(() =>
              rejectAborted(new Error("session_attestation_timeout")),
            );
        };
        bounded.addEventListener("abort", abort, { once: true });
      },
    );
    void sessionPromise.catch(() => undefined);
    // Registration precedes navigation. Only this offscreen document's child is observed.
    const registered: unknown = await chrome.runtime.sendMessage({
      target: "stream-background",
      action: "observe",
      key,
      videoId,
    });
    if (registered !== true) throw new Error("worker_disconnected");
    bounded.throwIfAborted();
    frame.src = `https://www.youtube.com/watch?v=${videoId}&mute=1&autoplay=1&app=desktop&yt_poc_frame=1`;
    frame.addEventListener("load", () =>
      trace("iframe.loaded", { assignment: key, videoId }),
    );
    frame.addEventListener("error", () =>
      trace("iframe.error", { assignment: key, videoId }),
    );
    document.body.append(frame);
    trace("iframe.created", { assignment: key, videoId, hidden: true });
    phase = "session_attestation";
    const infoPromise = chrome.runtime
      .sendMessage({
        target: "stream-background",
        action: "watchInfo",
        key,
        videoId,
      })
      .then((raw: unknown) => {
        const result = z
          .object({
            error: z.string().optional(),
            phase: z.enum(["watch_page_fetch", "watch_page_parse"]).optional(),
            info: z
              .object({
                ...playbackMetadataSchema.shape,
                clientName: z.number(),
                clientVersion: z.string(),
                adaptiveFormats: z.array(
                  z.object({
                    itag: z.number(),
                    mimeType: z.string(),
                    bitrate: z.number().optional(),
                    averageBitrate: z.number().optional(),
                    width: z.number().optional(),
                    height: z.number().optional(),
                    lastModified: z.string().optional(),
                    contentLength: z.string().optional(),
                    approxDurationMs: z.string().optional(),
                    xtags: z.string().optional(),
                    quality: z.string().optional(),
                    qualityLabel: z.string().optional(),
                    audioQuality: z.string().optional(),
                    audioTrack: z
                      .object({ id: z.string().optional() })
                      .optional(),
                    drmFamilies: z.array(z.unknown()).optional(),
                  }),
                ),
              })
              .optional(),
          })
          .parse(raw);
        if (result.error || !result.info)
          throw acquisitionFailure(
            new Error(result.error ?? "download_network_error"),
            result.phase ?? "watch_page_fetch",
          );
        return result.info;
      });
    const [session, info] = await Promise.race([
      Promise.all([sessionPromise, infoPromise]),
      aborted,
    ]);
    bounded.throwIfAborted();
    return {
      ...(latestSession ?? session),
      videoId,
      clientName: info.clientName,
      clientVersion: info.clientVersion,
      formats: info.adaptiveFormats,
      durationSeconds: info.durationSeconds,
    };
  } catch (error) {
    throw acquisitionFailure(error, phase);
  } finally {
    cleanup.abort();
    frame.remove();
    trace("iframe.removed", { assignment: key, videoId });
    waiting.delete(key);
    if (abort) bounded.removeEventListener("abort", abort);
    await chrome.runtime
      .sendMessage({ target: "stream-background", action: "unobserve", key })
      .catch((error: unknown) =>
        trace("session.cleanup.failed", { assignment: key, error }),
      );
  }
}

let resolutionTail: Promise<void> = Promise.resolve();
/** POC admission: only one attesting iframe; active downloads still run in parallel. */
export async function resolveSession(
  key: string,
  videoId: string,
  signal: AbortSignal,
): Promise<SabrSessionData> {
  const previous = resolutionTail;
  let release!: () => void;
  resolutionTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  let abort: (() => void) | undefined;
  trace("session.resolution.waiting", { assignment: key, videoId });
  try {
    await Promise.race([
      previous,
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(new Error("cancelled"));
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      }),
    ]);
    signal.throwIfAborted();
    trace("session.resolution.started", { assignment: key, videoId });
    const result = await resolveSessionData(key, videoId, signal);
    trace("session.resolution.finished", {
      assignment: key,
      videoId,
      formatCount: result.formats.length,
    });
    return result;
  } catch (error) {
    trace("session.resolution.failed", { assignment: key, videoId, error });
    throw acquisitionFailure(error, "initialization");
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
    void previous.then(release);
  }
}
