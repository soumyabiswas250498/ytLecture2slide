import { checkUnfinishedJob } from "./jobs";
import { assertSupportedResolution } from "./resolution";
import { z } from "zod";
import { api, json, ApiError } from "./api";
import {
  errorMessage,
  jobSchema,
  lectureId,
  snapshotSchema,
  type Session,
} from "./contracts";
import { current, save, setState } from "./state";
import { content, checkSession, ensureOffscreen, offscreen } from "./browser";
import { pendingFrames, deleteFrame } from "./persistence";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let starting = false;
export async function launch(
  strategy: "canvas",
  mode: string,
  resume: boolean,
): Promise<Session> {
  if (starting) throw new Error("Capture is already starting");
  starting = true;
  let session: Session | undefined;
  let inspected: Session | undefined;
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab?.id || !tab.url)
      throw new Error("Select the authorized lecture tab first");
    const videoId = lectureId(tab.url);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
    const temporary: Session = {
      jobId: crypto.randomUUID(),
      tabId: tab.id,
      windowId: tab.windowId,
      videoId,
      strategy,
      status: "ready",
      count: 0,
      timestamp: 0,
      error: null,
      generation: crypto.randomUUID(),
      strategies: {},
    };
    if (!resume) await checkUnfinishedJob(temporary);
    inspected = temporary;
    const info = snapshotSchema.parse(await content(temporary, "inspect"));
    // YouTube quality is selected by the user; never depend on private player APIs.
    assertSupportedResolution(info.geometry.videoHeight);
    if (resume) {
      const previous = await current();
      const job = jobSchema.parse(await api(`/jobs/${previous.jobId}`));
      if (job.request.video_id !== videoId)
        throw new Error("Open the original lecture before resuming");
      if (["completed", "cancelled"].includes(job.status)) {
        const finished: Session = {
          ...previous,
          status: job.status,
          count: job.captured.length,
          error: null,
        };
        await save(finished);
        return finished;
      }
      session = {
        ...previous,
        strategy: "canvas",
        tabId: tab.id,
        windowId: tab.windowId,
        generation: temporary.generation,
        status: "capturing",
        error: null,
      };
    } else {
      let timestamps: number[] | undefined;
      if (mode === "single")
        timestamps = [
          Math.min(Math.floor(info.time), Math.ceil(info.duration) - 1),
        ];
      if (mode === "random") {
        const count = Math.min(10, Math.ceil(info.duration));
        const set = new Set<number>();
        while (set.size < count)
          set.add(Math.floor(Math.random() * info.duration));
        timestamps = [...set];
      }
      // Store a stable request ID before POST so an interrupted create can be retried safely.
      const stored = await chrome.storage.local.get("pendingRequest");
      const requestSchema = z.object({
        request_id: z.string().uuid(),
        video_id: z.string(),
        title: z.string(),
        duration: z.number(),
        authorized: z.literal(true),
        timestamps: z.array(z.number()).optional(),
      });
      const previous = requestSchema.safeParse(stored.pendingRequest);
      const request = previous.success
        ? previous.data
        : {
            request_id: crypto.randomUUID(),
            video_id: videoId,
            title: info.title,
            duration: info.duration,
            authorized: true,
            timestamps,
          };
      if (request.video_id !== videoId)
        throw new Error(
          "An interrupted job creation belongs to another lecture; open that lecture and start to recover it",
        );
      await chrome.storage.local.set({ pendingRequest: request });
      let result: unknown;
      try {
        result = await api("/jobs", json("POST", request));
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          await checkUnfinishedJob(temporary);
          await chrome.storage.local.remove("pendingRequest");
        }
        throw error;
      }
      const job = jobSchema.parse(result);
      session = {
        ...temporary,
        jobId: job.id,
        status: "capturing",
        count: job.captured.length,
      };
      await save(session);
      await chrome.storage.local.remove("pendingRequest");
    }
    await save(session);
    await api(
      `/jobs/${session.jobId}`,
      json("PATCH", { status: "capturing", access_confirmed: true }),
    );
    if (resume) await chrome.storage.local.remove("pendingRequest");
    await ensureOffscreen();
    await offscreen("run", { session });
    await chrome.alarms.create("capture-watchdog", { periodInMinutes: 0.5 });
    return session;
  } catch (error) {
    if (inspected)
      await content(inspected, "restore").catch((problem) =>
        console.error("Player layout restore failed", errorMessage(problem)),
      );
    if (session)
      await setState(session, "awaiting_user_action", errorMessage(error));
    throw error;
  } finally {
    starting = false;
  }
}

export async function upload(session: Session, key: string): Promise<void> {
  const frame = (await pendingFrames(session.jobId)).find(
    (item) => item.key === key,
  );
  if (!frame) throw new Error("Pending screenshot is missing from IndexedDB");
  const { blob, key: _key, jobId: _jobId, ...metadata } = frame;
  void _key;
  void _jobId;
  const query = new URLSearchParams(
    Object.entries(metadata).map(([k, value]) => [k, String(value)]),
  );
  for (let attempt = 0; attempt < 3; attempt++) {
    await checkSession(session);
    try {
      await api(`/jobs/${session.jobId}/screenshots?${query}`, {
        method: "PUT",
        headers: { "Content-Type": "image/jpeg" },
        body: blob,
      });
      await deleteFrame(frame.key);
      return;
    } catch (error) {
      if (attempt === 2 || (error instanceof ApiError && !error.retryable))
        throw error;
      await sleep(1000 * 2 ** attempt);
    }
  }
}
