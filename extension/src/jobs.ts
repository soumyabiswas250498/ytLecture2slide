import { z } from "zod";
import { api } from "./api";
import { jobSchema, sessionSchema, type Session } from "./contracts";
import { save } from "./state";

export async function checkUnfinishedJob(fallback: Session): Promise<void> {
  const jobs = z.array(jobSchema).parse(await api("/jobs"));
  const job = jobs.find((item) =>
    ["ready", "capturing", "paused", "awaiting_user_action"].includes(
      item.status,
    ),
  );
  if (!job) return;

  const stored = sessionSchema.safeParse(
    (await chrome.storage.local.get("session")).session,
  );
  const previous =
    stored.success && stored.data.jobId === job.id ? stored.data : fallback;
  const reason = `An unfinished capture has ${job.captured.length}/${job.timestamps.length} screenshots saved. Open https://www.youtube.com/watch?v=${job.request.video_id} and choose Resume — access confirmed, or Cancel before starting a new job.`;
  await save({
    ...previous,
    jobId: job.id,
    videoId: job.request.video_id,
    status: job.status,
    count: job.captured.length,
    timestamp: job.captured.at(-1) ?? 0,
    error: reason,
  });
  // A rejected new-job request must not override settings on a later fresh Start.
  await chrome.storage.local.remove("pendingRequest");
  throw new Error(reason);
}
