import { z } from "zod";
import {
  type PendingFrame,
  type Session,
  type Snapshot,
  message,
  snapshotSchema,
} from "./contracts";
function dataUrlBlob(value: string): Blob {
  const [header, encoded] = value.split(",", 2);
  if (
    !/^data:image\/(jpeg|png);base64$/.test(header) ||
    !encoded ||
    encoded.length > 32 * 1024 * 1024
  )
    throw new Error("Invalid or oversized capture data");
  const binary = atob(encoded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new Blob([bytes], {
    type: header.includes("jpeg") ? "image/jpeg" : "image/png",
  });
}
const canvasSchema = z.object({
  dataUrl: z.string().startsWith("data:image/jpeg;base64,"),
  width: z.number().positive(),
  height: z.number().positive(),
  snapshot: snapshotSchema,
});

export async function captureFrame(
  session: Session,
  info: Snapshot,
  timestamp: number,
): Promise<PendingFrame> {
  const started = performance.now();
  const raw = canvasSchema.parse(
    await message("worker", "content", {
      session,
      command: "canvas",
      timestamp,
    }),
  );
  const after = snapshotSchema.parse(
    await message("worker", "content", { session, command: "inspect" }),
  );
  if (
    !after.paused ||
    after.seeking ||
    Math.abs(after.time - timestamp) > 0.3 ||
    JSON.stringify(after.geometry) !== JSON.stringify(info.geometry)
  )
    throw new Error("Video or player geometry changed during capture");
  return {
    key: `${session.jobId}:${timestamp}`,
    jobId: session.jobId,
    timestamp,
    actual_time: after.time,
    width: raw.width,
    height: raw.height,
    blob: dataUrlBlob(raw.dataUrl),
    strategy: "canvas",
    seek_ms: info.seekMs,
    capture_ms: performance.now() - started,
  };
}
