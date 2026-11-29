import { z } from "zod";
import { apiDelete, apiGet, ApiError } from "@/services/api";
import { config } from "@/lib/config";

export const pdfCompressionModeSchema = z.enum([
  "lossless",
  "maximum_quality",
  "high_quality",
  "compact",
]);

export const pdfLibraryItemSchema = z.object({
  capture_job_id: z.string().nullable().optional(),
  screenshot_count: z.number().optional(),
  status: z.string().optional(),
  video_id: z.number(),
  youtube_video_id: z.string(),
  video_title: z.string(),
  channel_id: z.number().nullable(),
  channel_name: z.string(),
  published_at: z.string(),
  generated_at: z.string(),
  page_count: z.number(),
  file_size_bytes: z.number(),
  pdf_filename: z.string(),
  compression: pdfCompressionModeSchema.optional().default("compact"),
  source_slide_generation: z.string().nullable(),
  is_excluded: z.boolean().optional().default(false),
});
export type PdfLibraryItem = z.infer<typeof pdfLibraryItemSchema>;

export const pdfLibraryPageSchema = z.object({
  items: z.array(pdfLibraryItemSchema),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
  total_pages: z.number(),
  total_bytes: z.number(),
  total_pages_sum: z.number(),
});
export type PdfLibraryPage = z.infer<typeof pdfLibraryPageSchema>;

export type PdfSortBy =
  "generated_at" | "published_at" | "title" | "page_count" | "file_size_bytes";
export type PdfSortOrder = "asc" | "desc";

export interface PdfListParams {
  search?: string;
  channel_id?: number;
  published_after?: string;
  published_before?: string;
  sort_by?: PdfSortBy;
  sort_order?: PdfSortOrder;
  page?: number;
  page_size?: number;
}

export function deletePdf(videoId: number, captureJobId?: string | null) {
  return apiDelete(
    captureJobId ? `capture/jobs/${captureJobId}/pdf` : `pdfs/${videoId}`,
  );
}

export function listPdfs(params: PdfListParams, signal?: AbortSignal) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.channel_id !== undefined) {
    qs.set("channel_id", String(params.channel_id));
  }
  if (params.published_after) qs.set("published_after", params.published_after);
  if (params.published_before) {
    qs.set("published_before", params.published_before);
  }
  if (params.sort_by) qs.set("sort_by", params.sort_by);
  if (params.sort_order) qs.set("sort_order", params.sort_order);
  if (params.page !== undefined) qs.set("page", String(params.page));
  if (params.page_size !== undefined) {
    qs.set("page_size", String(params.page_size));
  }
  const query = qs.toString();
  return apiGet(query ? `pdfs?${query}` : "pdfs", pdfLibraryPageSchema, signal);
}

export function pdfPreviewUrl(
  videoId: number,
  captureJobId?: string | null,
): string {
  if (captureJobId)
    return `${config.apiUrl.replace(/\/$/, "")}/capture/jobs/${captureJobId}/pdf?preview=true`;
  return `${config.apiUrl.replace(/\/$/, "")}/pdfs/${videoId}/preview`;
}

export function pdfDownloadUrl(
  videoId: number,
  captureJobId?: string | null,
): string {
  if (captureJobId)
    return `${config.apiUrl.replace(/\/$/, "")}/capture/jobs/${captureJobId}/pdf`;
  return `${config.apiUrl.replace(/\/$/, "")}/pdfs/${videoId}/download`;
}

export async function downloadPdfsZip(
  videoIds: number[],
  captureJobIds: string[] = [],
): Promise<{ blob: Blob; filename: string; unavailableCount: number }> {
  const base = config.apiUrl.replace(/\/$/, "");
  const response = await fetch(`${base}/pdfs/download-zip`, {
    credentials: "include",
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Protection": "1" },
    body: JSON.stringify({
      video_ids: videoIds,
      capture_job_ids: captureJobIds,
    }),
  });
  if (!response.ok) {
    let message = `ZIP download failed (${response.status})`;
    try {
      const data = (await response.json()) as {
        error?: { code?: string; message?: string };
      };
      if (data?.error?.message) {
        message = data.error.message;
      }
    } catch {
      // Ignore JSON parse failure
    }
    throw new ApiError(message, response.status);
  }
  const blob = await response.blob();
  const unavailableHeader = response.headers.get("X-Unavailable-Count");
  const unavailableCount = unavailableHeader
    ? Number(unavailableHeader) || 0
    : 0;
  return {
    blob,
    filename: "lecture-slides.zip",
    unavailableCount,
  };
}
