import { z } from "zod";
import { apiGet, apiPost, apiPut } from "./api";
import { type CaptureJob, workerSchema } from "./capture";

export const streamStatuses = [
  "queued",
  "preparing",
  "downloading",
  "downloaded",
  "uploading",
  "uploaded",
  "validating",
  "extracting",
  "generating_pdf",
  "completed",
  "paused",
  "retrying",
  "cancelled",
  "failed",
  "awaiting_user_action",
] as const;
const transfer = z.object({
  bytes: z.number(),
  total_bytes: z.number().nullable(),
  percent: z.number().nullable(),
  bytes_per_second: z.number().nullable(),
});
export const streamJobSchema = z.object({
  readiness_wait_started_at: z.number().nullable().default(null),
  readiness_deadline_at: z.number().nullable().default(null),
  readiness_check_count: z.number().int().nonnegative().default(0),
  waiting_reason: z.string().nullable().default(null),
  active_error: z.string().nullable().default(null),
  elapsed_seconds: z.number().nullable().default(null),
  retry_remaining_seconds: z.number().nullable().default(null),
  can_retry: z.boolean().default(true),
  id: z.string(),
  video_db_id: z.number().nullable().default(null),
  is_excluded: z.boolean().default(false),
  request: z.object({ youtube_video_id: z.string(), title: z.string() }),
  status: z.enum(streamStatuses),
  desired_state: z.enum(["running", "paused", "cancelled"]),
  assigned_worker_id: z.string().nullable(),
  lease_expires_at: z.number().nullable(),
  command: z
    .object({
      acknowledged_at: z.number().nullable(),
      invalidated_at: z.number().nullable(),
    })
    .nullable(),
  failure_reason: z.string().nullable(),
  next_retry_at: z.number().nullable(),
  progress: z
    .object({
      stage: z.string(),
      download: transfer,
      upload: transfer,
      stage_elapsed_seconds: z.number().nullable(),
      overall_elapsed_seconds: z.number().nullable(),
      estimated_remaining_seconds: z.number().nullable(),
    })
    .nullable(),
  processing: z.object({
    format_name: z.string().nullable().default(null),
    validation_elapsed: z.string().nullable().default(null),
    extraction_elapsed: z.string().nullable().default(null),
    pdf_elapsed: z.string().nullable().default(null),
    validation: z.string(),
    total_frames: z.number(),
    extracted_frames: z.number(),
    extraction_percent: z.number(),
    pdf_percent: z.number(),
    frames_per_second: z.number().nullable(),
    stage_elapsed: z.string(),
    overall_elapsed: z.string(),
    eta: z.string().nullable(),
    duration: z.number().nullable(),
    width: z.number().nullable(),
    height: z.number().nullable(),
  }),
  timestamps: z.array(z.number()),
  captured: z.array(z.number()),
  pdf_size: z.number(),
  created_at: z.number(),
  updated_at: z.number(),
});
export type StreamJob = z.infer<typeof streamJobSchema>;
const pageSchema = z.object({
  items: z.array(streamJobSchema),
  total: z.number(),
  page: z.number(),
  total_pages: z.number(),
});
export const overviewSchema = z.object({
  workers: z.array(workerSchema),
  assignments: z.array(streamJobSchema),
  processing_capacity: z.number(),
  active_processing: z.array(streamJobSchema),
  pending_uploaded: z.number(),
  acquisition_capacity: z.number(),
  running: z.boolean(),
});
export const isLiveStream = (job: StreamJob) =>
  ![
    "completed",
    "failed",
    "cancelled",
    "paused",
    "awaiting_user_action",
  ].includes(job.status);
export function listStreamJobs(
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
  return apiGet(`stream/dashboard/jobs?${query}`, pageSchema, signal);
}
export const getStreamOverview = (signal?: AbortSignal) =>
  apiGet("stream/dashboard/overview", overviewSchema, signal);
export const setStreamQueue = (running: boolean) =>
  apiPut("stream/queue", { running }, z.object({ running: z.boolean() }));
const queueResult = z.object({
  created: z.array(streamJobSchema),
  skipped: z.array(z.object({ identifier: z.string(), reason: z.string() })),
});
export const queueStreams = (ids: number[], regenerate = false) =>
  apiPost(
    "stream/dashboard/queue",
    { videos: ids.map((video_db_id) => ({ video_db_id })), regenerate },
    queueResult,
  );
export const recaptureStream = (job: StreamJob) =>
  apiPost(
    "stream/dashboard/queue",
    {
      videos: [
        {
          youtube_video_id: job.request.youtube_video_id,
          title: job.request.title,
          duration: job.processing.duration ?? 1,
          timestamps: job.timestamps.length ? job.timestamps : undefined,
        },
      ],
      regenerate: true,
    },
    queueResult,
  ).then((result) => {
    if (!result.created.length)
      throw new Error(result.skipped[0]?.reason ?? "Job not queued");
    return result;
  });
export type StreamAction = "pause" | "resume" | "cancel" | "retry";
export const controlStream = (id: string, action: StreamAction) =>
  apiPost(`stream/jobs/${id}/${action}`, {}, streamJobSchema);
export const bulkControlStream = (job_ids: string[], action: StreamAction) =>
  apiPost("stream/controls", { job_ids, action }, z.array(streamJobSchema));
export function streamActions(job: StreamJob): StreamAction[] {
  if (
    job.command &&
    job.command.acknowledged_at === null &&
    job.command.invalidated_at === null
  )
    return job.status === "cancelled" ? [] : ["cancel"];
  if (["completed", "cancelled"].includes(job.status)) return [];
  if (job.status === "failed")
    return job.can_retry ? ["retry", "cancel"] : ["cancel"];
  if (["paused", "awaiting_user_action"].includes(job.status))
    return ["resume", "cancel"];
  return ["pause", "cancel"];
}

const executionEventSchema = z.object({
  id: z.number(),
  job_id: z.string(),
  at: z.number(),
  severity: z.enum(["info", "warning", "error"]),
  stage: z.string(),
  message: z.string(),
});
export type ExecutionEvent = z.infer<typeof executionEventSchema>;
export const getStreamLogs = (id: string, after = 0, signal?: AbortSignal) =>
  apiGet(
    `stream/jobs/${id}/logs?after=${after}`,
    z.object({
      items: z.array(executionEventSchema),
      next_cursor: z.number().nullable(),
    }),
    signal,
  );

export const recaptureLecture = (job: CaptureJob) =>
  apiPost(
    "stream/dashboard/queue",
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
    queueResult,
  ).then((result) => {
    if (result.created.length === 0) {
      throw new Error(
        `Capture not queued: ${result.skipped[0]?.reason ?? "unknown reason"}`,
      );
    }
    return result.created[0];
  });
