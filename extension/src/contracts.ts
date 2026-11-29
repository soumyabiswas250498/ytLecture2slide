import { z } from "zod";

declare global {
  const __BACKEND_ORIGIN__: string;
}
export const statusSchema = z.enum([
  "ready",
  "capturing",
  "paused",
  "awaiting_user_action",
  "completed",
  "failed",
  "cancelled",
]);
// Historical tags remain readable until all pending IndexedDB frames are recovered.
export const strategySchema = z.enum(["canvas", "tab", "visible"]);
export const geometrySchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().positive(),
  height: z.number().positive(),
  viewportWidth: z.number().positive(),
  viewportHeight: z.number().positive(),
  videoWidth: z.number().positive(),
  videoHeight: z.number().positive(),
});
export const snapshotSchema = z.object({
  videoId: z.string().regex(/^[\w-]{11}$/),
  title: z.string().min(1),
  duration: z.number().positive().max(86400),
  time: z.number().nonnegative(),
  paused: z.boolean(),
  seeking: z.boolean(),
  geometry: geometrySchema,
  seekMs: z.number().nonnegative(),
});
export const jobSchema = z.object({
  id: z.string().uuid(),
  request: z.object({
    video_id: z.string(),
    title: z.string(),
    duration: z.number(),
  }),
  status: statusSchema,
  timestamps: z.array(z.number().int().nonnegative()),
  captured: z.array(z.number().int().nonnegative()),
  message: z.string().nullable(),
  pdf_size: z.number(),
});
export type Job = z.infer<typeof jobSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export type Geometry = z.infer<typeof geometrySchema>;
export type Strategy = z.infer<typeof strategySchema>;
export const configSchema = z.object({
  token: z.string().min(32),
  installationId: z.string().uuid(),
});
export const sessionSchema = z.object({
  jobId: z.string().uuid(),
  tabId: z.number().int(),
  windowId: z.number().int(),
  videoId: z.string(),
  strategy: z.enum(["auto", "canvas", "tab", "visible"]),
  status: statusSchema,
  count: z.number(),
  timestamp: z.number(),
  error: z.string().nullable(),
  generation: z.string().uuid(),
  strategies: z.record(z.string(), z.string()).default({}),
});
export type Session = z.infer<typeof sessionSchema>;
export interface PendingFrame {
  key: string;
  jobId: string;
  timestamp: number;
  actual_time: number;
  width: number;
  height: number;
  strategy: Strategy;
  seek_ms: number;
  capture_ms: number;
  blob: Blob;
}
export function lectureId(url: string): string {
  const parsed = new URL(url);
  if (
    parsed.origin !== "https://www.youtube.com" ||
    parsed.pathname !== "/watch" ||
    !/^[\w-]{11}$/.test(parsed.searchParams.get("v") ?? "")
  ) {
    throw new Error("Open an authorized YouTube watch page in this Chrome tab");
  }
  return parsed.searchParams.get("v")!;
}
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
export async function message<T>(
  target: "worker" | "offscreen",
  action: string,
  data: object = {},
): Promise<T> {
  const raw: unknown = await chrome.runtime.sendMessage({
    target,
    action,
    ...data,
  });
  const envelope = z
    .object({
      ok: z.boolean(),
      data: z.unknown().optional(),
      error: z.string().optional(),
    })
    .parse(raw);
  if (!envelope.ok)
    throw new Error(envelope.error ?? "Extension request failed");
  return envelope.data as T;
}
