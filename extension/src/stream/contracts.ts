import { z } from "zod";

const transferSchema = z.object({
  bytes: z.number().nonnegative(),
  total_bytes: z.number().positive().nullable(),
  percent: z.number().min(0).max(100).nullable(),
  bytes_per_second: z.number().nonnegative().nullable(),
});
export const progressSchema = z.object({
  stage: z.enum(["preparing", "downloading", "downloaded", "uploading"]),
  download: z.object({
    bytes: z.number().nonnegative(),
    total_bytes: z.number().positive().nullable(),
    percent: z.number().min(0).max(100).nullable(),
    bytes_per_second: z.number().nonnegative().nullable(),
  }),
  upload: transferSchema.optional(),
  stage_elapsed_seconds: z.number().nonnegative().nullable(),
  overall_elapsed_seconds: z.number().nonnegative().nullable(),
  estimated_remaining_seconds: z.number().nonnegative().nullable(),
  width: z.number().positive().nullable(),
  height: z.number().positive().nullable(),
});
export type Progress = z.infer<typeof progressSchema>;
export const jobSchema = z.object({
  id: z.string().uuid(),
  request: z.object({
    youtube_video_id: z.string().regex(/^[\w-]{11}$/),
    title: z.string(),
    authorized: z.literal(true),
  }),
  status: z.string(),
  desired_state: z.enum(["running", "paused", "cancelled"]),
  assignment_generation: z.number().int().positive(),
  assigned_installation_id: z.string().uuid(),
  assigned_worker_id: z.string(),
  lease_expires_at: z.number().nullable(),
  retained_media_id: z.string().nullable(),
  progress: progressSchema.nullable(),
  receipt_id: z.string().nullable().optional(),
  failure_reason: z.string().nullable(),
  command: z
    .object({
      id: z.string(),
      action: z.enum(["start", "pause", "resume", "cancel", "retry"]),
      assignment_generation: z.number().int(),
      acknowledged_at: z.number().nullable(),
      invalidated_at: z.number().nullable(),
    })
    .nullable(),
});
export type Job = z.infer<typeof jobSchema>;
export const instructionsSchema = z.object({
  job: jobSchema.nullable(),
  reason: z.string().nullable(),
  heartbeat_interval_seconds: z.number().positive(),
  retry_at: z.number().nullable(),
  next_stage: z
    .enum(["preparing", "downloading", "downloaded", "uploading"])
    .nullable(),
});
export type Instructions = z.infer<typeof instructionsSchema>;
export interface Report {
  assignment_generation: number;
  command_id?: string;
  progress?: Progress;
  result?: "download_complete" | "failure" | "media_missing";
  retained_media_id?: string;
  failure_reason?: string;
}
export const streamViewSchema = z.object({
  observedAt: z.number().optional(),
  requestedEnabled: z.boolean().optional(),
  backendCapacity: z.number().int().min(0).max(4).optional(),
  acquisitionEnabled: z.boolean().optional(),
  capacity: z.number().int().min(0).max(4),
  workers: z
    .array(
      z.object({
        workerId: z.string(),
        jobId: z.string().nullable(),
        videoId: z.string().nullable(),
        title: z.string(),
        status: z.string(),
        progress: progressSchema.nullable(),
        error: z.string().nullable(),
      }),
    )
    .max(4),
  logs: z.array(z.string().max(500)).max(30),
  retainedBytes: z.number().nonnegative(),
  memoryLimitBytes: z.number().positive(),
});
export type WorkerView = z.infer<typeof streamViewSchema>["workers"][number];
export type StreamView = z.infer<typeof streamViewSchema>;
export function formatTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "--:--:--";
  const value = Math.max(0, Math.floor(seconds));
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
