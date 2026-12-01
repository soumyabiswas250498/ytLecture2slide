import { z } from "zod";
import { apiGet, apiPut } from "@/services/api";

export const exclusionKeywordsSchema = z.object({
  keywords: z.array(z.string()),
  suggested_keywords: z.array(z.string()),
  updated_at: z.string().nullable().optional(),
  reevaluated_count: z.number().int().optional().default(0),
  excluded_video_count: z.number().int().optional().default(0),
  eligible_video_count: z.number().int().optional().default(0),
});

export type ExclusionKeywordsResponse = z.infer<typeof exclusionKeywordsSchema>;

export function getExclusionKeywords(
  signal?: AbortSignal,
): Promise<ExclusionKeywordsResponse> {
  return apiGet("settings/exclusion-keywords", exclusionKeywordsSchema, signal);
}

export function updateExclusionKeywords(
  keywords: string[],
): Promise<ExclusionKeywordsResponse> {
  return apiPut(
    "settings/exclusion-keywords",
    { keywords },
    exclusionKeywordsSchema,
  );
}

export function getInclusionKeywords(
  signal?: AbortSignal,
): Promise<ExclusionKeywordsResponse> {
  return apiGet("settings/inclusion-keywords", exclusionKeywordsSchema, signal);
}

export function updateInclusionKeywords(
  keywords: string[],
): Promise<ExclusionKeywordsResponse> {
  return apiPut(
    "settings/inclusion-keywords",
    { keywords },
    exclusionKeywordsSchema,
  );
}

const discoverySettingsSchema = z.object({
  lookback_days: z.number().int().min(1).max(30),
});

export function getDiscoverySettings(signal?: AbortSignal) {
  return apiGet("settings/discovery", discoverySettingsSchema, signal);
}

export function updateDiscoverySettings(lookbackDays: number) {
  return apiPut(
    "settings/discovery",
    { lookback_days: lookbackDays },
    discoverySettingsSchema,
  );
}
