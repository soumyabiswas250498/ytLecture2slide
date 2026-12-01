import type { AdaptiveFormatItem, SelectedVideoFormat } from "./types.js";

export function parseYouTubeUrl(
  raw: string
): { videoId: string; canonicalUrl: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  let videoId: string | null = null;

  if (host === "youtu.be") {
    const part = parsed.pathname.split("/").filter(Boolean)[0];
    if (part) videoId = part;
  } else if (
    host === "www.youtube.com" ||
    host === "youtube.com" ||
    host === "m.youtube.com"
  ) {
    if (parsed.pathname === "/watch") {
      videoId = parsed.searchParams.get("v");
    } else if (
      parsed.pathname.startsWith("/shorts/") ||
      parsed.pathname.startsWith("/live/") ||
      parsed.pathname.startsWith("/embed/")
    ) {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2) videoId = parts[1];
    }
  }

  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return null;
  }

  return {
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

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
  adaptiveFormats: AdaptiveFormatItem[]
): SelectedVideoFormat | null {
  const videoOnly = adaptiveFormats.filter(
    (f) =>
      typeof f.mimeType === "string" &&
      f.mimeType.startsWith("video/") &&
      !f.drmFamilies?.length &&
      (f.height ?? 0) > 0 &&
      (f.height ?? 0) <= 480
  );

  if (videoOnly.length === 0) return null;

  videoOnly.sort((a, b) => {
    // Highest resolution <= 480p first (480p -> 360p -> 240p -> 144p)
    const heightDiff = (b.height ?? 0) - (a.height ?? 0);
    if (heightDiff !== 0) return heightDiff;

    // Codec preference
    const codecDiff = getCodecPriority(a.mimeType) - getCodecPriority(b.mimeType);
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
  };
}

export function sanitizeFilename(
  title: string,
  videoId: string,
  ext: string
): string {
  const cleaned = title
    .replace(/\s*-\s*YouTube\s*$/i, "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

  const base = cleaned || `video_${videoId}`;
  return `${base} [${videoId}].${ext}`;
}

export interface ParsedWatchPage {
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

export function extractPlayerResponseFromHtml(html: string): ParsedWatchPage | null {
  const match = html.match(YT_INITIAL_PLAYER_RESPONSE_PATTERN);
  if (!match?.[1]) return null;

  try {
    const pr = JSON.parse(match[1]) as {
      playabilityStatus?: { status?: string; reason?: string };
      videoDetails?: { title?: string };
      streamingData?: {
        drmFamilies?: unknown[];
        adaptiveFormats?: AdaptiveFormatItem[];
      };
    };

    const adaptiveFormats = pr.streamingData?.adaptiveFormats ?? [];
    const hasDrm = Boolean(
      pr.streamingData?.drmFamilies?.length ||
        (adaptiveFormats.length > 0 && adaptiveFormats.every((f) => f.drmFamilies?.length))
    );

    const versionMatch = html.match(CLIENT_VERSION_PATTERN);
    const nameIdMatch = html.match(CLIENT_NAME_ID_PATTERN);

    return {
      title: pr.videoDetails?.title ?? "",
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
