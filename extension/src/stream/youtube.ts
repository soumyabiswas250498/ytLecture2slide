import { z } from "zod";
import { positiveDuration, type PlaybackMetadata } from "./readiness";
// Adapted from stream-download-poc; see distributed LICENSE and NOTICE.
import type { AdaptiveFormatItem, SelectedVideoFormat } from "./types";
function getCodecPriority(mimeType: string): number {
  const lower = mimeType.toLowerCase();
  if (lower.includes("avc1")) return 1; // H.264 MP4 (widest native playback support)
  if (lower.includes("vp9") || lower.includes("vp09")) return 2; // VP9 WebM
  if (lower.includes("av01")) return 3; // AV1 MP4
  return 4;
}

function estimateBytes(format: AdaptiveFormatItem): number {
  const clen = parseInt(format.contentLength ?? "", 10);
  if (Number.isFinite(clen) && clen > 0) return clen;
  const bitrate = format.bitrate ?? 0;
  const durationMs = parseInt(format.approxDurationMs ?? "0", 10);
  if (bitrate > 0 && durationMs > 0) {
    return Math.round((bitrate * durationMs) / 1000 / 8);
  }
  return 0;
}

/**
 * Selects a video-only stream preferring 480p, then 360p, then highest <= 480p.
 * Within the same height, prefers H.264 (MP4) > VP9 (WebM) > AV1 (MP4).
 */
export function selectVideoOnlyFormat(
  adaptiveFormats: AdaptiveFormatItem[],
): SelectedVideoFormat | null {
  const videoOnly = adaptiveFormats.filter(
    (f) =>
      typeof f.mimeType === "string" &&
      f.mimeType.startsWith("video/") &&
      !f.drmFamilies?.length &&
      [480, 360].includes(f.height ?? 0),
  );

  if (videoOnly.length === 0) return null;

  videoOnly.sort((a, b) => {
    // Highest resolution <= 480p first (480p -> 360p -> 240p -> 144p)
    const heightDiff = (b.height ?? 0) - (a.height ?? 0);
    if (heightDiff !== 0) return heightDiff;

    // Codec preference
    const codecDiff =
      getCodecPriority(a.mimeType) - getCodecPriority(b.mimeType);
    if (codecDiff !== 0) return codecDiff;

    return (b.bitrate ?? 0) - (a.bitrate ?? 0);
  });

  const chosen = videoOnly[0];
  const isWebm = chosen.mimeType.toLowerCase().includes("video/webm");
  const ext: "mp4" | "webm" = isWebm ? "webm" : "mp4";
  const cleanMimeType = isWebm ? "video/webm" : "video/mp4";
  const codecTag = chosen.mimeType.toLowerCase().includes("avc1")
    ? "H.264"
    : chosen.mimeType.toLowerCase().includes("vp9")
      ? "VP9"
      : chosen.mimeType.toLowerCase().includes("av01")
        ? "AV1"
        : ext.toUpperCase();

  return {
    format: chosen,
    qualityLabel: `${chosen.height ?? "?"}p (video-only, ${codecTag})`,
    ext,
    cleanMimeType,
    expectedBytes: estimateBytes(chosen),
    exactBytes:
      Number(chosen.contentLength) > 0 ? Number(chosen.contentLength) : null,
  };
}

export interface ParsedWatchPage extends PlaybackMetadata {
  title: string;
  playStatus: string;
  playReason: string;
  hasDrm: boolean;
  adaptiveFormats: AdaptiveFormatItem[];
  clientVersion: string;
  clientName: number;
}

const YT_INITIAL_PLAYER_RESPONSE_PATTERN =
  /var ytInitialPlayerResponse\s*=\s*(\{.+?\});\s*(?:var\s|<\/script>)/s;
const CLIENT_VERSION_PATTERN = /"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/;
const CLIENT_NAME_ID_PATTERN = /"INNERTUBE_CLIENT_NAME_ID"\s*:\s*(\d+)/;

export function extractPlayerResponseFromHtml(
  html: string,
): ParsedWatchPage | null {
  const match = html.match(YT_INITIAL_PLAYER_RESPONSE_PATTERN);
  if (!match?.[1]) return null;

  try {
    const pr = JSON.parse(match[1]) as {
      playabilityStatus?: { status?: string; reason?: string };
      videoDetails?: unknown;
      microformat?: unknown;
      streamingData?: {
        drmFamilies?: unknown[];
        adaptiveFormats?: AdaptiveFormatItem[];
      };
    };

    const details = z
      .object({
        videoId: z.string().optional(),
        title: z.string().optional(),
        lengthSeconds: z.unknown().optional(),
        isLive: z.boolean().optional(),
        isUpcoming: z.boolean().optional(),
        isPostLiveDvr: z.boolean().optional(),
        isLiveContent: z.boolean().optional(),
      })
      .parse(pr.videoDetails ?? {});
    const microformat = z
      .object({
        playerMicroformatRenderer: z
          .object({
            liveBroadcastDetails: z
              .object({
                isLiveNow: z.boolean().optional(),
                startTimestamp: z.string().optional(),
                endTimestamp: z.string().optional(),
              })
              .optional(),
          })
          .optional(),
      })
      .parse(pr.microformat ?? {});
    const broadcast =
      microformat.playerMicroformatRenderer?.liveBroadcastDetails;
    const adaptiveFormats = pr.streamingData?.adaptiveFormats ?? [];
    const hasDrm = Boolean(
      pr.streamingData?.drmFamilies?.length ||
      (adaptiveFormats.length > 0 &&
        adaptiveFormats.every((f) => f.drmFamilies?.length)),
    );

    const versionMatch = html.match(CLIENT_VERSION_PATTERN);
    const nameIdMatch = html.match(CLIENT_NAME_ID_PATTERN);

    return {
      title: details.title ?? "",
      videoId: details.videoId,
      durationSeconds: positiveDuration(details.lengthSeconds),
      isLive: details.isLive === true || broadcast?.isLiveNow === true,
      isUpcoming: details.isUpcoming === true,
      isPostLiveDvr: details.isPostLiveDvr === true,
      isLiveContent: details.isLiveContent === true,
      broadcastStart: broadcast?.startTimestamp,
      broadcastEnd: broadcast?.endTimestamp,
      playStatus: pr.playabilityStatus?.status ?? "OK",
      playReason: pr.playabilityStatus?.reason ?? "",
      hasDrm,
      adaptiveFormats,
      clientVersion: versionMatch?.[1] ?? "2.20250101.00.00",
      clientName: nameIdMatch?.[1] ? Number(nameIdMatch[1]) : 1,
    };
  } catch {
    return null;
  }
}
