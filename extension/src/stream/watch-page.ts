import { readinessReason } from "./readiness";
import { trace } from "./trace";
// Watch-page acquisition follows stream-download-poc's service-worker fetch path.
import { acquisitionFailure } from "./failure";
import { extractPlayerResponseFromHtml } from "./youtube";
export async function fetchWatchInfo(videoId: string, signal: AbortSignal) {
  trace("watch_page.request", { videoId });
  const started = Date.now();
  try {
    const response = await fetch(
      `https://www.youtube.com/watch?v=${videoId}&app=desktop`,
      { credentials: "include", signal },
    );
    trace("watch_page.response", {
      videoId,
      status: response.status,
      elapsedMs: Date.now() - started,
    });
    if (!response.ok)
      throw new Error(
        response.status === 403 ? "auth_required" : "download_network_error",
      );
    const html = await response.text();
    const info = extractPlayerResponseFromHtml(html);
    trace("watch_page.parsed", {
      videoId,
      htmlCharacters: html.length,
      valid: Boolean(info),
      playStatus: info?.playStatus,
      drm: info?.hasDrm,
      formatCount: info?.adaptiveFormats.length,
      readiness: info ? readinessReason(info) : null,
      durationSeconds: info?.durationSeconds,
      heights: info?.adaptiveFormats
        .map((format) => format.height)
        .filter(Boolean),
    });
    if (!info)
      return { error: "unsupported_playback", phase: "watch_page_parse" };
    if (info.hasDrm)
      return { error: "protected_content", phase: "watch_page_parse" };
    if (info.playStatus.includes("LOGIN"))
      return { error: "auth_required", phase: "watch_page_parse" };
    if (info.playStatus !== "OK" && !readinessReason(info) && !info.videoId)
      return { error: "video_unavailable", phase: "watch_page_parse" };
    if (info.videoId !== videoId)
      return { error: "video_metadata_mismatch", phase: "watch_page_parse" };
    const waiting = readinessReason(info);
    if (waiting) return { error: waiting, phase: "watch_page_parse" };
    if (info.playStatus !== "OK")
      return {
        error: "video_unavailable",
        phase: "watch_page_parse",
      };
    return { info };
  } catch (error) {
    trace("watch_page.failed", { videoId, error });
    const failure = acquisitionFailure(error, "watch_page_fetch");
    return { error: failure.reason, phase: failure.phase };
  }
}
