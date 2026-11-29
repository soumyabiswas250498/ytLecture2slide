import { z } from "zod";
import { apiGet, apiPost } from "./api";
import { config } from "@/lib/config";

export const captureStatus = z.enum([
  "queued",
  "assigned",
  "capturing",
  "retrying",
  "paused",
  "awaiting_user_action",
  "generating_pdf",
  "completed",
  "failed",
  "cancelled",
]);
export const captureJobSchema = z.object({
  id: z.string(),
  video_db_id: z.number().nullable(),
  is_excluded: z.boolean().optional(),
  request: z.object({
    title: z.string(),
    video_id: z.string(),
    duration: z.number(),
  }),
  status: captureStatus,
  message: z.string().nullable(),
  timestamps: z.array(z.number()),
  captured: z.array(z.number()),
  missing_timestamps: z.array(z.number()),
  progress_percent: z.number(),
  elapsed_seconds: z.number().optional().default(0),
  estimated_remaining_seconds: z.number().nullable().optional().default(null),
  assigned_installation_id: z.string().nullable(),
  assigned_worker_id: z.string().nullable(),
  pdf_size: z.number(),
  created_at: z.number(),
  updated_at: z.number(),
  retry_states: z.array(
    z.object({
      timestamp: z.number(),
      attempt_count: z.number(),
      last_failure_reason: z.string().nullable(),
    }),
  ),
});
export type CaptureJob = z.infer<typeof captureJobSchema>;
export const jobPageSchema = z.object({
  items: z.array(captureJobSchema),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
  total_pages: z.number(),
});
export const statsSchema = z.object({
  discovered: z.number(),
  eligible_unprocessed: z.number(),
  queued: z.number(),
  active: z.number(),
  completed: z.number(),
  attention: z.number(),
  pdfs: z.number(),
  connected_extensions: z.number(),
  active_workers: z.number(),
  capacity: z.number(),
});
export const workerSchema = z.object({
  installation_id: z.string(),
  worker_id: z.string(),
  assigned_job_id: z.string().nullable(),
  status: z.enum(["idle", "assigned", "capturing", "offline", "error"]),
  last_heartbeat_at: z.number(),
  last_error: z.string().nullable(),
  video_title: z.string().nullable().optional(),
  current_timestamp: z.number().nullable().optional(),
  captured_count: z.number().optional(),
  expected_count: z.number().optional(),
});
export const framePageSchema = z.object({
  items: z.array(
    z.object({
      timestamp: z.number(),
      frame: z.object({ width: z.number(), height: z.number() }).nullable(),
    }),
  ),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
});
export const captureUrl = (path: string) =>
  `${config.apiUrl.replace(/\/$/, "")}/capture/${path}`;
export const getCaptureStats = (signal?: AbortSignal) =>
  apiGet("capture/dashboard", statsSchema, signal);
export function listCaptureJobs(
  params: {
    search?: string;
    status?: string;
    page?: number;
    page_size?: number;
    video_ids?: number[];
    oldest_first?: boolean;
  } = {},
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value))
      value.forEach((id) => query.append(key, String(id)));
    else if (value !== undefined) query.set(key, String(value));
  }
  return apiGet(`capture/dashboard/jobs?${query}`, jobPageSchema, signal);
}
export const getCaptureWorkers = (signal?: AbortSignal) =>
  apiGet("capture/admin/workers", z.array(workerSchema), signal);
export const queueCaptures = (ids: number[], regenerate = false) =>
  apiPost(
    "capture/jobs",
    { videos: ids.map((video_db_id) => ({ video_db_id })), regenerate },
    z.object({
      created: z.array(captureJobSchema),
      skipped: z.array(
        z.object({ identifier: z.string(), reason: z.string() }),
      ),
    }),
  );
export const recaptureLecture = (job: CaptureJob) =>
  apiPost(
    "capture/jobs",
    {
      videos: [
        {
          youtube_video_id: job.request.video_id,
          title: job.request.title,
          duration: job.request.duration,
          timestamps: job.timestamps,
        },
      ],
      regenerate: true,
    },
    z.object({
      created: z.array(captureJobSchema),
      skipped: z.array(
        z.object({ identifier: z.string(), reason: z.string() }),
      ),
    }),
  ).then((result) => {
    if (result.created.length === 0) {
      throw new Error(
        `Capture not queued: ${result.skipped[0]?.reason ?? "unknown reason"}`,
      );
    }
    return result.created[0];
  });
export type JobAction = "pause" | "resume" | "cancel" | "retry-frames" | "pdf";
export const controlCapture = (
  id: string,
  action: JobAction,
  timestamps?: number[],
) =>
  apiPost(
    `capture/jobs/${id}/${action}`,
    action === "resume"
      ? { access_confirmed: true }
      : timestamps
        ? { timestamps }
        : {},
    captureJobSchema,
  );
export const getScreenshotPage = (
  id: string,
  page: number,
  signal?: AbortSignal,
) =>
  apiGet(
    `capture/jobs/${id}/screenshots?page=${page}&page_size=20`,
    framePageSchema,
    signal,
  );
export const isLiveJob = (job: CaptureJob) =>
  ["queued", "assigned", "capturing", "retrying", "generating_pdf"].includes(
    job.status,
  );
