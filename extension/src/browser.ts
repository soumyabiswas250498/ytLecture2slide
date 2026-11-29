import { z } from "zod";
import { lectureId, sessionSchema, type Session } from "./contracts";
import { current } from "./state";
export async function ensureOffscreen(): Promise<void> {
  if (!(await chrome.offscreen.hasDocument()))
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: [chrome.offscreen.Reason.BLOBS],
      justification:
        "Process user-authorized lecture frames and persist retryable JPEG uploads locally",
    });
}

export async function offscreen(
  action: string,
  data: object = {},
): Promise<unknown> {
  const response = z
    .object({
      ok: z.boolean(),
      error: z.string().optional(),
      data: z.unknown().optional(),
    })
    .parse(
      await chrome.runtime.sendMessage({
        target: "offscreen",
        action,
        ...data,
      }),
    );
  if (!response.ok)
    throw new Error(response.error ?? "Offscreen processor failed");
  return response.data;
}

export async function checkSession(candidate: unknown): Promise<Session> {
  const requested = sessionSchema.parse(candidate),
    stored = await current();
  if (
    requested.generation !== stored.generation ||
    stored.status !== "capturing"
  )
    throw new Error("Capture stopped or replaced");
  const tab = await chrome.tabs.get(stored.tabId);
  if (!tab.url || lectureId(tab.url) !== stored.videoId)
    throw new Error("Intended lecture tab is no longer available");
  return stored;
}

export async function content(
  session: Session,
  command: string,
  timestamp?: number,
): Promise<unknown> {
  const tab = await chrome.tabs.get(session.tabId);
  if (!tab.url || lectureId(tab.url) !== session.videoId)
    throw new Error("Intended lecture tab changed");
  const result = z
    .object({
      ok: z.boolean(),
      error: z.string().optional(),
      data: z.unknown().optional(),
    })
    .parse(
      await chrome.tabs.sendMessage(session.tabId, {
        action: command,
        videoId: session.videoId,
        timestamp,
      }),
    );
  if (!result.ok)
    throw new Error(result.error ?? "Lecture access check failed");
  return result.data;
}
