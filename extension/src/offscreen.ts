import { assertSupportedResolution } from "./resolution";
import { z } from "zod";
import { captureFrame } from "./capture";
import {
  errorMessage,
  jobSchema,
  message,
  sessionSchema,
  snapshotSchema,
  type Session,
} from "./contracts";
import { pendingFrames, persistFrame } from "./persistence";

let running: Promise<void> | undefined;
let stopped = false;
async function active(session: Session): Promise<boolean> {
  const latest = sessionSchema.parse(await message("worker", "state"));
  return (
    !stopped &&
    latest.status === "capturing" &&
    latest.generation === session.generation
  );
}
async function run(session: Session): Promise<void> {
  const heartbeat = setInterval(() => {
    void message("worker", "heartbeat").catch((error) =>
      console.error("Capture heartbeat failed", errorMessage(error)),
    );
  }, 15000);
  try {
    await message("worker", "heartbeat");
    for (const frame of await pendingFrames(session.jobId)) {
      if (!(await active(session))) return;
      await message("worker", "upload", { session, key: frame.key });
    }
    const job = jobSchema.parse(await message("worker", "job", { session }));
    let count = job.captured.length;
    for (const timestamp of job.timestamps) {
      if (job.captured.includes(timestamp)) continue;
      if (!(await active(session))) return;
      const info = snapshotSchema.parse(
        await message("worker", "content", {
          session,
          command: "seek",
          timestamp,
        }),
      );
      assertSupportedResolution(info.geometry.videoHeight);
      if (Math.abs(info.duration - job.request.duration) > 0.5)
        throw new Error("Lecture duration changed; verify the original video");
      if (!(await active(session))) return;
      const frame = await captureFrame(session, info, timestamp);
      await persistFrame(frame);
      if (!(await active(session))) return;
      await message("worker", "upload", { session, key: frame.key });
      count++;
      await message("worker", "progress", { session, count, timestamp });
    }
    if (await active(session)) await message("worker", "complete", { session });
  } catch (error) {
    if (await active(session))
      await message("worker", "failure", {
        session,
        error: errorMessage(error).slice(0, 1000),
        fatal: error instanceof z.ZodError,
      });
  } finally {
    clearInterval(heartbeat);
    await message("worker", "release", { session }).catch((error) =>
      console.error("Player layout restore failed", errorMessage(error)),
    );
  }
}
chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  const parsed = z
    .object({
      target: z.literal("offscreen"),
      action: z.enum(["run", "stop"]),
      session: sessionSchema.optional(),
    })
    .safeParse(raw);
  if (
    !parsed.success ||
    sender.id !== chrome.runtime.id ||
    (sender.url !== undefined &&
      sender.url !== chrome.runtime.getURL("worker.js"))
  )
    return;
  if (parsed.data.action === "stop") {
    stopped = true;
    respond({ ok: true });
    return;
  }
  const session = sessionSchema.parse(parsed.data.session);
  stopped = true;
  // Let any earlier seek/capture finish before starting another loop.
  void (running ?? Promise.resolve()).then(() => {
    stopped = false;
    running = run(session).catch((error) =>
      console.error("Capture processor stopped", errorMessage(error)),
    );
    respond({ ok: true });
  });
  return true;
});
