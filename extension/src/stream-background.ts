import { TransportRegistry } from "./stream/transport-registry";
import {
  safeNetworkError,
  transportRegistrationSchema,
  transportLookupSchema,
} from "./stream/transport-contracts";
import { getWorkerPreference, saveWorkerPreference } from "./worker-preference";
import {
  configureTrace,
  trace,
  traceSchema,
  requestMetadata,
} from "./stream/trace";
import { TraceStore } from "./stream/trace-store";
import { fetchWatchInfo } from "./stream/watch-page";
import { streamViewSchema } from "./stream/contracts";
import { z } from "zod";
import { getBackendOrigin } from "./api";
import { connectionState } from "./connection";
import {
  configSchema,
  errorMessage,
  normalizeBackendOrigin,
} from "./contracts";
import { clearPairing, connectToDashboard, recoverPairing } from "./pairing";
import {
  captureSession,
  observe,
  observeNavigation,
  observationStatus,
  unobserve,
} from "./stream/observation";

const transportRegistry = new TransportRegistry();
const traceStore = new TraceStore(chrome.storage.local);
configureTrace("background", (entry) => traceStore.append(entry));
trace("background.started", {
  strategy: "stream_download_poc",
  resolverLimit: 1,
  downloadLimit: 4,
});
let creating: Promise<void> | null = null;
async function ensureOffscreen(): Promise<void> {
  if (creating) return creating;
  creating = (async () => {
    const stored = await chrome.storage.local.get("config");
    if (!configSchema.safeParse(stored.config).success) {
      trace("offscreen.start.skipped", { reason: "not_paired" });
      return;
    }
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    });
    trace("offscreen.contexts", { count: contexts.length });
    if (!contexts.length) {
      // Static framing rule is copied unchanged from the tested POC.
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: [1],
      });
      trace("offscreen.create.request");
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: [
          chrome.offscreen.Reason.BLOBS,
          chrome.offscreen.Reason.IFRAME_SCRIPTING,
        ],
        justification:
          "Acquire authorized native video in hidden player frames and retain bounded complete media for future upload.",
      });
      trace("offscreen.created");
    } else
      await chrome.runtime.sendMessage({
        target: "stream-offscreen",
        action: "wake",
      });
  })().finally(() => {
    creating = null;
  });
  return creating;
}
let observations: Promise<unknown> = Promise.resolve();
const watchRequests = new Map<string, AbortController>();
function observationChange(run: () => Promise<void>): Promise<void> {
  const next = observations.then(run, run);
  observations = next;
  return next;
}
async function handle(
  raw: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  const input = z
    .object({
      target: z.literal("stream-background"),
      action: z.string(),
      url: z.string().optional(),
      data: z.unknown().optional(),
      key: z.string().max(200).optional(),
      videoId: z
        .string()
        .regex(/^[\w-]{11}$/)
        .optional(),
    })
    .parse(raw);
  if (sender.id !== chrome.runtime.id) throw new Error("Untrusted message");
  if (
    ["transportRegister", "transportLookup", "transportFinish"].includes(
      input.action,
    )
  ) {
    if (sender.url !== chrome.runtime.getURL("offscreen.html"))
      throw new Error("Untrusted transport source");
    if (input.action === "transportFinish") {
      transportRegistry.finish(
        transportLookupSchema.parse(input.data).assignment,
      );
      return null;
    }
    if (input.action === "transportLookup")
      return transportRegistry.lookup(
        transportLookupSchema.parse(input.data).assignment,
      );
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    });
    const context = contexts.find(
      (c) => c.documentUrl === chrome.runtime.getURL("offscreen.html"),
    );
    if (
      !context?.documentId ||
      (sender.documentId && sender.documentId !== context.documentId)
    )
      throw new Error("Unverified offscreen document");
    transportRegistry.register(
      transportRegistrationSchema.parse(input.data),
      context.documentId,
    );
    return null;
  }
  if (input.action === "trace") {
    if (
      ![
        chrome.runtime.getURL("offscreen.html"),
        chrome.runtime.getURL("popup.html"),
      ].includes(sender.url ?? "")
    )
      throw new Error("Untrusted diagnostics source");
    traceStore.append(traceSchema.parse(input.data));
    return true;
  }
  if (["context", "publish"].includes(input.action)) {
    if (sender.url !== chrome.runtime.getURL("offscreen.html"))
      throw new Error("Untrusted offscreen context");
    if (input.action === "context") {
      const stored = await chrome.storage.local.get("config");
      return {
        config: stored.config,
        backendOrigin: await getBackendOrigin(),
        selectedWorkers: await getWorkerPreference(),
        acquisitionEnabled:
          (await chrome.storage.local.get("acquisitionEnabled"))
            .acquisitionEnabled === true,
      };
    }
    const data = streamViewSchema.parse(input.data);
    await chrome.storage.local.set({ streamStatus: data });
    return true;
  }
  if (
    ["observe", "unobserve", "watchInfo", "observationStatus"].includes(
      input.action,
    )
  ) {
    if (sender.url !== chrome.runtime.getURL("offscreen.html") || !input.key)
      throw new Error("Untrusted observation");
    if (input.action === "observationStatus")
      return observationStatus(input.key);
    if (input.action === "watchInfo" && input.videoId) {
      const controller = new AbortController();
      watchRequests.set(input.key, controller);
      try {
        return await fetchWatchInfo(
          input.videoId,
          AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
        );
      } finally {
        if (watchRequests.get(input.key) === controller)
          watchRequests.delete(input.key);
      }
    }
    if (input.action === "observe" && input.videoId) {
      await observationChange(() => observe(input.key!, input.videoId!));
    } else {
      watchRequests.get(input.key)?.abort();
      await observationChange(() => unobserve(input.key!));
    }
    return true;
  }
  if (sender.url !== chrome.runtime.getURL("popup.html"))
    throw new Error("Untrusted popup");
  if (input.action === "getLogs") return traceStore.read();
  if (input.action === "clearLogs") {
    await traceStore.clear();
    return true;
  }
  if (input.action === "workerPreference") return getWorkerPreference();
  if (input.action === "selectWorkers") return saveWorkerPreference(input.data);
  if (["startWorkers", "stopWorkers"].includes(input.action)) {
    if (
      input.action === "startWorkers" &&
      (await connectionState()).state !== "connected"
    )
      throw new Error("Connect to Backend first");
    await chrome.storage.local.set({
      acquisitionEnabled: input.action === "startWorkers",
    });
    await ensureOffscreen();
    return true;
  }
  if (input.action === "getBackendUrl") return getBackendOrigin();
  if (input.action === "connection") return connectionState();
  if (input.action === "setBackendUrl") {
    const backendUrl = normalizeBackendOrigin(z.string().parse(input.url));
    const current = await connectionState();
    if (current.state !== "configuration" && current.url !== backendUrl)
      throw new Error("Clear Connection before changing backend URL");
    await chrome.storage.local.set({ backendUrl });
    return backendUrl;
  }
  if (input.action === "connect") {
    const current = await connectionState();
    if (current.state === "configuration")
      throw new Error("Save backend URL first");
    if (current.state === "connected") {
      await ensureOffscreen();
      return current;
    }
    return connectToDashboard();
  }
  if (input.action === "clearConnection") {
    transportRegistry.clear();
    clearPairing();
    await chrome.storage.local.set({ acquisitionEnabled: false });
    await creating;
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    });
    if (contexts.length) {
      const stopped: unknown = await chrome.runtime.sendMessage({
        target: "stream-offscreen",
        action: "stop",
      });
      if (stopped !== true)
        throw new Error(
          "Temporary video cleanup failed; retry Clear Connection",
        );
      await chrome.offscreen.closeDocument();
    }
    await chrome.storage.local.remove([
      "backendUrl",
      "config",
      "pairingStatus",
      "pairingRequest",
      "streamStatus",
    ]);
    await chrome.storage.session.remove([
      "streamObservations",
      "streamDocuments",
      "streamPendingResolution",
    ]);
    return null;
  }
  if (input.action === "status") {
    const stored = await chrome.storage.local.get([
      "streamStatus",
      "acquisitionEnabled",
    ]);
    return {
      ...(stored.streamStatus ?? {
        capacity: 0,
        workers: [],
        logs: [],
        retainedBytes: 0,
        memoryLimitBytes: 536870912,
      }),
      requestedEnabled: stored.acquisitionEnabled === true,
    };
  }
  throw new Error("Processing commands must originate from backend");
}
chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("target" in raw) ||
    raw.target !== "stream-background"
  )
    return;
  const observation =
    "action" in raw &&
    [
      "observe",
      "unobserve",
      "context",
      "publish",
      "watchInfo",
      "observationStatus",
      "trace",
    ].includes(String(raw.action));
  const action = "action" in raw ? String(raw.action) : "unknown";
  // Reading/writing the trace itself is excluded to prevent recursive logging.
  const logging = ![
    "trace",
    "getLogs",
    "clearLogs",
    "status",
    "transportRegister",
    "transportLookup",
    "transportFinish",
  ].includes(action);
  const requestId = crypto.randomUUID();
  const started = Date.now();
  if (logging)
    trace("runtime.request", {
      requestId,
      action,
      sender: sender.url?.endsWith("offscreen.html") ? "offscreen" : "popup",
      payload: raw,
    });
  void handle(raw, sender)
    .then((data) => {
      if (logging)
        trace("runtime.response", {
          requestId,
          action,
          elapsedMs: Date.now() - started,
          result: action === "publish" ? "snapshot_saved" : data,
        });
      respond(observation ? data : { ok: true, data });
    })
    .catch((error: unknown) => {
      trace("runtime.failed", {
        requestId,
        action,
        elapsedMs: Date.now() - started,
        error,
      });
      respond({ ok: false, error: errorMessage(error) });
    });
  return true;
});
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    transportRegistry.observe(details);
    if (details.type === "sub_frame") {
      void observationChange(() => observeNavigation(details)).catch(() =>
        console.error("Frame observation failed"),
      );
    } else {
      void observationChange(() => captureSession(details)).catch(() =>
        console.error("Session observation failed"),
      );
    }
    return undefined;
  },
  {
    urls: [
      "https://www.youtube.com/watch*",
      "https://*.googlevideo.com/videoplayback*",
    ],
  },
  ["requestBody"],
);
const observedUrls = {
  urls: [
    "https://www.youtube.com/watch*",
    "https://*.googlevideo.com/videoplayback*",
  ],
};
chrome.webRequest.onCompleted.addListener((details) => {
  const transport = transportRegistry.complete(
    details.requestId,
    details.statusCode,
  );
  trace("network.completed", {
    ...requestMetadata(details),
    status: details.statusCode,
    fromCache: details.fromCache,
    transport,
  });
}, observedUrls);
chrome.webRequest.onErrorOccurred.addListener((details) => {
  const transport = transportRegistry.complete(
    details.requestId,
    null,
    details.error,
  );
  trace("network.failed", {
    ...requestMetadata(details),
    networkError: safeNetworkError(details.error),
    transport,
  });
}, observedUrls);
chrome.alarms.onAlarm.addListener(() => {
  trace("background.alarm");
  void recoverPairing()
    .then(ensureOffscreen)
    .catch(() => console.error("Stream wake failed"));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.config?.newValue)
    void ensureOffscreen().catch(() => console.error("Stream startup failed"));
});
void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
void chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
void chrome.alarms.create("stream-controller", { periodInMinutes: 0.5 });
void recoverPairing()
  .then(ensureOffscreen)
  .catch(() => console.error("Stream recovery failed"));
