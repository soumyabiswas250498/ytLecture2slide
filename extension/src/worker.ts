import { z } from "zod";
import { api, json } from "./api";
import {
  configSchema,
  errorMessage,
  jobSchema,
  sessionSchema,
} from "./contracts";

void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
import { current, save, setState } from "./state";
import { checkSession, content, offscreen } from "./browser";
import { launch, upload } from "./controller";
async function handle(
  raw: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  const envelope = z
    .object({ target: z.literal("worker"), action: z.string() })
    .passthrough()
    .parse(raw);
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  const fromOffscreen = sender.url === chrome.runtime.getURL("offscreen.html");
  if (sender.id !== chrome.runtime.id || (!fromPopup && !fromOffscreen))
    throw new Error("Untrusted extension message");
  const input = envelope;
  if (fromPopup) {
    if (input.action === "pair") {
      const pairingKey = z.string().min(32).parse(input.key);
      const stored = await chrome.storage.local.get("installationId");
      const installationId = z
        .string()
        .uuid()
        .catch(() => crypto.randomUUID())
        .parse(stored.installationId);
      await chrome.storage.local.set({ installationId });
      const registered = z
        .object({ token: z.string() })
        .parse(
          await api(
            "/register",
            json("POST", { installation_id: installationId }),
            pairingKey,
          ),
        );
      await chrome.storage.local.set({
        config: configSchema.parse({ token: registered.token, installationId }),
      });
      return "connected";
    }
    if (input.action === "health") return api("/health");
    if (input.action === "state")
      return (await chrome.storage.local.get("session")).session ?? null;
    if (input.action === "start" || input.action === "resume") {
      if (input.action === "start" && input.authorized !== true)
        throw new Error("Confirm permission to capture the lecture first");
      const strategy = "canvas";
      return launch(
        strategy,
        z.enum(["single", "random", "full"]).parse(input.mode),
        input.action === "resume",
      );
    }
    if (input.action === "pause" || input.action === "cancel") {
      const session = await current();
      if (
        session.status === "completed" ||
        (session.status === "cancelled" && input.action !== "cancel")
      )
        throw new Error("Job is already finished");
      await setState(
        session,
        input.action === "pause" ? "paused" : "cancelled",
      );
      if (await chrome.offscreen.hasDocument()) await offscreen("stop");
      return current();
    }
    if (input.action === "pdf")
      return api(`/jobs/${(await current()).jobId}/pdf`, json("POST", {}));
    if (input.action === "metrics") {
      const session = await current();
      return {
        backend: await api(`/jobs/${session.jobId}/metrics`),
        strategies: session.strategies,
      };
    }
    throw new Error("Unsupported popup action");
  }
  if (input.action === "state") return current();
  if (input.action === "heartbeat") {
    await chrome.storage.local.set({ heartbeat: Date.now() });
    return null;
  }
  if (input.action === "release") {
    const reported = sessionSchema.parse(input.session);
    const saved = await current();
    if (saved.generation === reported.generation)
      await content(saved, "restore");
    return null;
  }
  if (input.action === "failure") {
    const saved = await current();
    const reported = sessionSchema.parse(input.session);
    if (
      saved.generation === reported.generation &&
      saved.status === "capturing"
    ) {
      await setState(
        saved,
        input.fatal === true ? "failed" : "awaiting_user_action",
        z.string().max(1000).parse(input.error),
      );
    }
    return null;
  }
  const session = await checkSession(input.session);
  if (input.action === "job") return api(`/jobs/${session.jobId}`);
  if (input.action === "content")
    return content(
      session,
      z.enum(["inspect", "seek", "canvas"]).parse(input.command),
      z.number().optional().parse(input.timestamp),
    );
  if (input.action === "upload") {
    await upload(session, z.string().parse(input.key));
    return null;
  }
  if (input.action === "progress") {
    const latest = await current();
    latest.count = z.number().int().nonnegative().parse(input.count);
    latest.timestamp = z.number().nonnegative().parse(input.timestamp);
    await save(latest);
    return null;
  }
  if (input.action === "complete") {
    const job = jobSchema.parse(
      await api(`/jobs/${session.jobId}/complete`, json("POST", {})),
    );
    session.status = job.status;
    session.count = job.captured.length;
    await save(session);
    return job;
  }
  throw new Error("Unsupported offscreen action");
}
chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("target" in raw) ||
    raw.target !== "worker"
  )
    return;
  void handle(raw, sender)
    .then((data) => respond({ ok: true, data }))
    .catch((error) => respond({ ok: false, error: errorMessage(error) }));
  return true;
});
async function interrupt(reason: string, tabId?: number): Promise<void> {
  const parsed = sessionSchema.safeParse(
    (await chrome.storage.local.get("session")).session,
  );
  if (
    parsed.success &&
    parsed.data.status === "capturing" &&
    (tabId === undefined || parsed.data.tabId === tabId)
  ) {
    await setState(parsed.data, "awaiting_user_action", reason);
    if (await chrome.offscreen.hasDocument()) await offscreen("stop");
  }
}
chrome.tabs.onRemoved.addListener((tabId) => {
  void interrupt("Lecture tab closed. Reopen it and explicitly resume.", tabId);
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url || change.status === "loading")
    void interrupt(
      "Tab navigated or reloaded. Verify access and explicitly resume.",
      tabId,
    );
});
chrome.runtime.onStartup.addListener(() => {
  void interrupt("Chrome restarted. Verify access and explicitly resume.");
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== "capture-watchdog") return;
  void chrome.storage.local.get("heartbeat").then(async (stored) => {
    if (Date.now() - Number(stored.heartbeat ?? 0) > 90000)
      await interrupt(
        "Capture processor interrupted. Verify access and explicitly resume.",
      );
  });
});
