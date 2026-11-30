import { resolveDurationMs } from "./readiness";
import {
  AcquisitionDiagnostics,
  runtimeTransport,
  type TransportBridge,
} from "./transport-client";
import { DownloadTrace } from "./download-trace";
import { acquisitionFailure } from "./failure";
import type { AcquisitionDiagnostic } from "./transport-contracts";
import { trace } from "./trace";
// SABR acquisition adapted from stream-download-poc. See LICENSE / NOTICE.
import { SabrStream } from "googlevideo/sabr-stream";
import {
  buildSabrFormat,
  EnabledTrackTypes,
  Logger,
  LogLevel,
} from "googlevideo/utils";
import type { AdaptiveFormatItem } from "./types";
import type { Progress } from "./contracts";
import { resolveSession } from "./session";
import { selectVideoOnlyFormat } from "./youtube";
import { verifyCompletion, verifyContainer, verifyMetadata } from "./integrity";
import type { RetainedMedia } from "./retention";
Logger.getInstance().setLogLevels(LogLevel.NONE);

// Recover individual segments as in the POC; backend policy owns whole acquisitions.
const SEGMENT_MAX_RETRIES = 2;
const FIRST_BYTE_TIMEOUT_MS = 12_000;
const STALL_TIMEOUT_MS = 25_000;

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
export interface AcquisitionResult {
  blob: Blob;
  progress: Progress;
}
export type Acquire = (
  key: string,
  video: string,
  signal: AbortSignal,
  report: (progress: Progress) => void,
) => Promise<AcquisitionResult>;
export function createAcquirer(
  retention: RetainedMedia,
  transport: TransportBridge = runtimeTransport,
): Acquire {
  return async (key, videoId, signal, report) => {
    const started = Date.now();
    const session = await resolveSession(key, videoId, signal);
    signal.throwIfAborted();
    const selected = selectVideoOnlyFormat(session.formats);
    if (!selected) throw new Error("unsupported_playback");
    const durationMs = resolveDurationMs(
      selected.format,
      session.formats,
      session.durationSeconds,
    );
    if (durationMs === null) throw new Error("duration_unavailable");
    if (
      selected.exactBytes !== null &&
      selected.exactBytes + retention.bytes > retention.limitBytes
    )
      throw new Error("retention_limit");
    trace("download.format.selected", {
      assignment: key,
      videoId,
      itag: selected.format.itag,
      width: selected.format.width,
      height: selected.format.height,
      mime: selected.cleanMimeType,
      exactBytes: selected.exactBytes,
      estimatedBytes: selected.expectedBytes,
      durationMs,
    });
    const controller = new AbortController();
    const bounded = AbortSignal.any([signal, controller.signal]);
    const diagnostics = new AcquisitionDiagnostics(key, transport);
    const downloadTrace = new DownloadTrace(key, selected.exactBytes);
    let boundary: AcquisitionDiagnostic["boundary"] = "starting_stream";
    const stream = new SabrStream({
      fetch: async (input, init) => {
        const requestId = crypto.randomUUID();
        const address = new URL(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url,
        );
        const started = Date.now();
        const method = (
          init?.method ?? (input instanceof Request ? input.method : "GET")
        ).toUpperCase();
        // Tracking must never delay a video request, even while the worker wakes.
        void diagnostics.register(requestId, address.href, method);
        trace("sabr.http.request", {
          assignment: key,
          requestId,
          host: address.hostname,
          path: address.pathname,
          method,
        });
        try {
          const requestSignal =
            init?.signal ?? (input instanceof Request ? input.signal : null);
          const fetchSignal = requestSignal
            ? AbortSignal.any([bounded, requestSignal])
            : bounded;
          // SDK retries can wake after cancellation while awaiting their backoff.
          fetchSignal.throwIfAborted();
          const response = await fetch(input, {
            ...init,
            signal: fetchSignal,
            credentials: "include",
          });
          diagnostics.response(response.status);
          trace("sabr.http.response", {
            assignment: key,
            requestId,
            status: response.status,
            expectedLength: response.headers.get("content-length"),
            elapsedMs: Date.now() - started,
          });
          return response;
        } catch (error) {
          trace("sabr.http.failed", {
            assignment: key,
            requestId,
            elapsedMs: Date.now() - started,
            error,
          });
          throw error;
        }
      },
      serverAbrStreamingUrl: session.serverAbrStreamingUrl,
      videoPlaybackUstreamerConfig: session.videoPlaybackUstreamerConfig,
      poToken: session.poToken,
      clientInfo: {
        clientName: session.clientName,
        clientVersion: session.clientVersion,
      },
      formats: session.formats.map(toSabrFormat),
      durationMs,
    });
    let stalled = false;
    let timer: ReturnType<typeof setTimeout>;
    const reset = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        trace("download.stalled", {
          assignment: key,
          timeoutMs: ms,
          receivedBytes: bytes,
        });
        stalled = true;
        controller.abort();
      }, ms);
    };
    const abort = () => {
      trace("download.abort", {
        assignment: key,
        stalled,
        receivedBytes: bytes,
      });
      stream.abort();
    };
    bounded.addEventListener("abort", abort, { once: true });
    const chunks: BlobPart[] = [];
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let bytes = 0;
    let lastBytes = 0;
    let lastTime = Date.now();
    let speed = 0;
    const downloadStarted = Date.now();
    const progress = (): Progress => ({
      stage: "downloading",
      download: {
        bytes,
        total_bytes: selected.exactBytes,
        percent: selected.exactBytes
          ? (bytes * 100) / selected.exactBytes
          : null,
        bytes_per_second: speed,
      },
      width: selected.format.width ?? null,
      height: selected.format.height ?? null,
      stage_elapsed_seconds: (Date.now() - downloadStarted) / 1000,
      overall_elapsed_seconds: (Date.now() - started) / 1000,
      estimated_remaining_seconds:
        selected.exactBytes && speed > 0
          ? Math.max(0, (selected.exactBytes - bytes) / speed)
          : null,
    });
    try {
      reset(FIRST_BYTE_TIMEOUT_MS);
      report(progress());
      trace("sabr.start", {
        assignment: key,
        videoOnly: true,
        maxRetries: SEGMENT_MAX_RETRIES,
      });
      const { videoStream } = await stream.start({
        videoFormat: toSabrFormat(selected.format),
        enabledTrackTypes: EnabledTrackTypes.VIDEO_ONLY,
        maxRetries: SEGMENT_MAX_RETRIES,
      });
      bounded.throwIfAborted();
      trace("sabr.started", { assignment: key });
      reader = videoStream.getReader();
      boundary = "reading_stream";
      let ended = false;
      while (true) {
        bounded.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) {
          ended = true;
          trace("download.eof", { assignment: key, receivedBytes: bytes });
          break;
        }
        if (!value?.byteLength) continue;
        if (
          selected.exactBytes &&
          bytes + value.byteLength > selected.exactBytes
        )
          throw new Error("incomplete_download");
        retention.reserve(key, value.byteLength);
        // Hold original chunks; avoid the POC's additional Uint8Array copy.
        chunks.push(value as BlobPart);
        bytes += value.byteLength;
        downloadTrace.record(value.byteLength, retention.bytes);
        reset(STALL_TIMEOUT_MS);
        const elapsed = Date.now() - lastTime;
        if (elapsed >= 500) {
          speed = ((bytes - lastBytes) * 1000) / elapsed;
          lastTime = Date.now();
          lastBytes = bytes;
          report(progress());
        }
      }
      clearTimeout(timer!);
      boundary = "validating_media";
      trace("media.verification.started", {
        assignment: key,
        receivedBytes: bytes,
        expectedBytes: selected.exactBytes,
      });
      verifyCompletion(bytes, selected.exactBytes, ended, bounded.aborted);
      const blob = new Blob(chunks, { type: selected.cleanMimeType });
      chunks.length = 0;
      await verifyContainer(blob, selected.cleanMimeType);
      await verifyMetadata(
        blob,
        selected.format.width ?? 0,
        selected.format.height ?? 0,
        durationMs / 1000,
        bounded,
      );
      bounded.throwIfAborted();
      trace("media.verification.passed", {
        assignment: key,
        bytes: blob.size,
        width: selected.format.width,
        height: selected.format.height,
      });
      speed = 0;
      const final = progress();
      final.download = {
        bytes,
        total_bytes: bytes,
        percent: 100,
        bytes_per_second: 0,
      };
      final.estimated_remaining_seconds = 0;
      return { blob, progress: final };
    } catch (error) {
      clearTimeout(timer!);
      const diagnostic = await diagnostics.failure(
        error,
        boundary,
        bytes,
        signal,
      );
      const failure = acquisitionFailure(
        stalled ? new Error("download_stalled", { cause: error }) : error,
        "stream_acquisition",
        diagnostic,
      );
      trace(signal.aborted ? "download.cancelled" : "download.failed", {
        assignment: key,
        receivedBytes: bytes,
        stalled,
        diagnostic,
        error: failure,
      });
      retention.releasePartial(key);
      throw failure;
    } finally {
      clearTimeout(timer!);
      downloadTrace.flush(retention.bytes);
      await diagnostics.finish();
      bounded.removeEventListener("abort", abort);
      stream.abort();
      if (reader) {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      chunks.length = 0;
      trace("download.resources.released", { assignment: key });
    }
  };
}
