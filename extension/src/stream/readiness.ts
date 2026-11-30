import { z } from "zod";
import type { AdaptiveFormatItem } from "./types";

export const playbackMetadataSchema = z.object({
  videoId: z.string().optional(),
  durationSeconds: z.number().positive().nullable().default(null),
  isLive: z.boolean().default(false),
  isUpcoming: z.boolean().default(false),
  isPostLiveDvr: z.boolean().default(false),
  isLiveContent: z.boolean().default(false),
  broadcastStart: z.string().optional(),
  broadcastEnd: z.string().optional(),
});
export type PlaybackMetadata = z.infer<typeof playbackMetadataSchema>;
export type ReadinessReason =
  | "video_live"
  | "video_upcoming"
  | "recording_processing"
  | "duration_unavailable";

export function positiveDuration(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function readinessReason(
  info: PlaybackMetadata,
): ReadinessReason | null {
  if (info.isUpcoming) return "video_upcoming";
  if (info.isLive) return "video_live";
  if (info.isPostLiveDvr) return "recording_processing";
  return null;
}

/** Historical livestream origin is not evidence of an active broadcast. */
export function resolveDurationMs(
  selected: AdaptiveFormatItem,
  formats: AdaptiveFormatItem[],
  durationSeconds?: number | null,
): number | null {
  const duration = positiveDuration(selected.approxDurationMs);
  if (duration !== null) return duration;
  for (const format of formats) {
    const alternative = positiveDuration(format.approxDurationMs);
    if (alternative !== null) return alternative;
  }
  return positiveDuration((durationSeconds ?? 0) * 1000);
}
