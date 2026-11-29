import { z } from "zod";
import { snapshotSchema, type Snapshot } from "./contracts";

function dataUrlToBytes(value: string): Uint8Array {
  const [header, encoded] = value.split(",", 2);
  if (
    header !== "data:image/jpeg;base64" ||
    !encoded ||
    encoded.length > 32 * 1024 * 1024
  ) {
    throw new Error("Invalid or oversized capture data");
  }
  const binary = atob(encoded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

const canvasSchema = z.object({
  dataUrl: z.string().startsWith("data:image/jpeg;base64,"),
  width: z.number().positive(),
  height: z.number().positive(),
  snapshot: snapshotSchema,
});

export interface CapturedFrame {
  bytes: Uint8Array;
  width: number;
  height: number;
  actualTime: number;
  seekMs: number;
  captureMs: number;
}

export async function tabCommand(
  tabId: number,
  videoId: string,
  action: "prepare" | "inspect" | "seek" | "canvas" | "restore",
  timestamp?: number,
): Promise<unknown> {
  const raw: unknown = await chrome.tabs.sendMessage(tabId, {
    action,
    videoId,
    timestamp,
  });
  const result = z
    .object({
      ok: z.boolean(),
      error: z.string().optional(),
      data: z.unknown().optional(),
    })
    .parse(raw);
  if (!result.ok) {
    throw new Error(result.error ?? "Lecture access check failed");
  }
  return result.data;
}

export async function captureFrame(
  tabId: number,
  videoId: string,
  info: Snapshot,
  timestamp: number,
): Promise<CapturedFrame> {
  const started = performance.now();
  const raw = canvasSchema.parse(
    await tabCommand(tabId, videoId, "canvas", timestamp),
  );
  const after = snapshotSchema.parse(
    await tabCommand(tabId, videoId, "inspect"),
  );
  if (
    !after.paused ||
    after.seeking ||
    Math.abs(after.time - timestamp) > 0.3 ||
    JSON.stringify(after.geometry) !== JSON.stringify(info.geometry)
  ) {
    throw new Error("Video or player geometry changed during capture");
  }
  return {
    bytes: dataUrlToBytes(raw.dataUrl),
    width: raw.width,
    height: raw.height,
    actualTime: after.time,
    seekMs: info.seekMs,
    captureMs: performance.now() - started,
  };
}
