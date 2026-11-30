import { configureTrace, trace } from "./trace";
import { z } from "zod";
import { api, json, configureApiContext } from "../api";
import { configSchema } from "../contracts";
import { streamApi } from "./api";
import { createAcquirer } from "./acquisition";
import { StreamController } from "./controller";
import { RetainedMedia } from "./retention";
import { acceptSession } from "./session";

configureTrace("offscreen", (entry) => {
  void chrome.runtime
    .sendMessage({ target: "stream-background", action: "trace", data: entry })
    .catch(() => console.error("Diagnostic forwarding failed"));
});
trace("offscreen.started", { resolverLimit: 1 });
const retention = new RetainedMedia();
let controller: StreamController | null = null;
let identity = "";
let enabled = true;
let cycling: Promise<void> | null = null;
let immediate = false;
function importantChange(): void {
  if (cycling) immediate = true;
  else schedule();
}
async function cycle(): Promise<void> {
  if (!enabled) return;
  trace("controller.cycle.started");
  const stored = z
    .object({
      config: z.unknown(),
      backendOrigin: z.url(),
      acquisitionEnabled: z.boolean().default(false),
    })
    .parse(
      await chrome.runtime.sendMessage({
        target: "stream-background",
        action: "context",
      }),
    );
  const config = configSchema.safeParse(stored.config);
  const next = config.success
    ? `${stored.backendOrigin}:${config.data.installationId}:${config.data.token}`
    : "";
  if (next !== identity) {
    await controller?.close();
    controller = null;
    identity = next;
  }
  if (!config.success) {
    configureApiContext(null);
    return;
  }
  configureApiContext({
    backendOrigin: stored.backendOrigin,
    config: config.data,
  });
  if (!controller) {
    try {
      await retention.initialize();
    } catch (error) {
      trace("storage.initialization.failed", { error });
      await chrome.runtime.sendMessage({
        target: "stream-background",
        action: "publish",
        data: {
          capacity: 0,
          workers: [],
          logs: [
            "Temporary video storage unavailable; workers cannot start. No RAM fallback.",
          ],
          retainedBytes: retention.bytes,
          memoryLimitBytes: retention.limitBytes,
          observedAt: Date.now(),
          backendCapacity: 0,
          acquisitionEnabled: stored.acquisitionEnabled,
        },
      });
      await api(
        "/availability",
        json("PUT", {
          selected_workers: 1,
          effective_capacity: 0,
          active_workers: 0,
          enabled: stored.acquisitionEnabled,
        }),
        "stream",
      );
      return;
    }
    controller = new StreamController(
      streamApi,
      createAcquirer(retention),
      retention,
      config.data.installationId,
      importantChange,
    );
  }
  let capacity: number;
  try {
    capacity = z
      .object({ concurrent_limit: z.number().int().min(1).max(4) })
      .parse(await api("/health")).concurrent_limit;
  } catch (error) {
    trace("controller.capacity.failed", { error });
    // Still poll occupied assignments so leases/commands remain authoritative during health errors.
    capacity = controller.snapshot().capacity;
  }
  trace("controller.capacity", { capacity });
  await controller.tick(stored.acquisitionEnabled ? capacity : 0);
  const snapshot = controller.snapshot();
  const activeWorkers = snapshot.workers.filter((w) =>
    [
      "preparing",
      "downloading",
      "downloaded",
      "uploading",
      "paused",
      "retrying",
    ].includes(w.status),
  ).length;
  await api(
    "/availability",
    json("PUT", {
      // Health failures can leave zero observed capacity; availability requires a positive limit.
      selected_workers: Math.max(1, capacity),
      effective_capacity: snapshot.capacity,
      active_workers: activeWorkers,
      enabled: stored.acquisitionEnabled,
    }),
    "stream",
  );
  await chrome.runtime.sendMessage({
    target: "stream-background",
    action: "publish",
    data: {
      ...snapshot,
      observedAt: Date.now(),
      backendCapacity: capacity,
      acquisitionEnabled: stored.acquisitionEnabled,
    },
  });
  trace("controller.cycle.finished");
}
function schedule(): void {
  if (cycling) return;
  cycling = cycle()
    .catch((error: unknown) => {
      trace("controller.cycle.failed", { error });
      console.error(
        "Stream synchronization unavailable; retrying controller polling",
      );
    })
    .finally(() => {
      cycling = null;
      if (immediate && enabled) {
        immediate = false;
        queueMicrotask(schedule);
      }
    });
}
chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL("worker.js")
  ) {
    // Service worker messages carry no document URL on some Chrome versions.
    if (sender.id !== chrome.runtime.id || sender.url) return;
  }
  const message = z
    .object({
      target: z.literal("stream-offscreen"),
      action: z.string(),
      data: z.unknown().optional(),
    })
    .safeParse(raw);
  if (!message.success) return;
  trace("offscreen.command", { action: message.data.action });
  if (message.data.action === "session") {
    acceptSession(message.data.data);
    respond(true);
    return;
  }
  if (message.data.action === "stop") {
    enabled = false;
    void (async () => {
      await cycling;
      await controller?.close();
      controller = null;
      identity = "";
      respond(true);
    })().catch((error: unknown) => {
      trace("storage.shutdown.failed", { error });
      respond({
        ok: false,
        error: "Temporary video cleanup failed; retry Clear Connection",
      });
    });
    return true;
  }
  if (message.data.action === "wake") {
    enabled = true;
    schedule();
    respond(true);
  }
});
setInterval(schedule, 2000);
schedule();
