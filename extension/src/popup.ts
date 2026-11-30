import { getWorkerPreference, saveWorkerPreference } from "./worker-preference";
import {
  configureTrace,
  trace,
  traceSchema,
  formatTrace,
} from "./stream/trace";
import { z } from "zod";
import "./popup.css";
import { errorMessage } from "./contracts";
import type { ConnectionState } from "./connection";
import {
  formatTime,
  streamViewSchema,
  type WorkerView,
} from "./stream/contracts";
configureTrace("popup", (entry) => {
  void chrome.runtime
    .sendMessage({ target: "stream-background", action: "trace", data: entry })
    .catch(() => console.error("Popup diagnostic forwarding failed"));
});
let completeLogs = "";
async function refreshLogs(): Promise<void> {
  const parsed = z
    .object({ entries: z.array(traceSchema), dropped: z.number() })
    .safeParse(await message("getLogs"));
  if (!parsed.success) return;
  const lines = parsed.data.entries.map(formatTrace);
  const header = `Trace: ${lines.length} retained events; ${parsed.data.dropped} older events removed by bounds. Times: UTC.\n`;
  completeLogs = header + lines.join("\n");
  element("logs").textContent =
    header + (lines.slice(-200).join("\n") || "(no logs yet)");
}
async function message<T>(action: string, data: object = {}): Promise<T> {
  const result = await chrome.runtime.sendMessage({
    target: "stream-background",
    action,
    ...data,
  });
  if (!result?.ok) throw new Error(result?.error ?? "Extension request failed");
  return result.data as T;
}
function element<T extends HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing UI element: ${id}`);
  return result as T;
}
const showError = (error: unknown) => {
  element("error").textContent = errorMessage(error);
};
// Byte formatting and card layout adapted from stream-download-poc/src/popup.ts.
function size(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let index = 0;
  let value = bytes;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
}
function renderWorker(worker: WorkerView): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "item";
  const top = document.createElement("div");
  top.className = "item-top";
  const title = document.createElement("div");
  title.className = "item-title";
  title.textContent = `${worker.workerId} · ${worker.title || "Waiting for assignment"}`;
  const badge = document.createElement("span");
  badge.className = `badge ${worker.status}`;
  badge.textContent = worker.status;
  top.append(title, badge);
  li.appendChild(top);
  const progress = worker.progress;
  const track = document.createElement("div");
  track.className = "progress-track";
  const fill = document.createElement("div");
  fill.className = "progress-fill";
  const transfer =
    progress?.stage === "uploading" ? progress.upload : progress?.download;
  const percent = transfer?.percent ?? null;
  fill.style.width = `${percent ?? 0}%`;
  track.appendChild(fill);
  track.setAttribute("role", "progressbar");
  track.setAttribute(
    "aria-label",
    `${worker.workerId} ${worker.status === "uploaded" ? "uploaded" : (progress?.stage ?? "download")}`,
  );
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  if (percent !== null) track.setAttribute("aria-valuenow", String(percent));
  li.appendChild(track);
  const meta = document.createElement("div");
  meta.className = "item-meta";
  meta.textContent =
    progress && worker.status === "uploaded"
      ? `uploaded | ${progress.height ? `${progress.height}p | ` : ""}${size(transfer?.bytes ?? 0)} / ${transfer?.total_bytes ? size(transfer.total_bytes) : "unknown"} (${percent?.toFixed(1) ?? "?"}%) | elapsed ${formatTime(progress.overall_elapsed_seconds)}`
      : progress
        ? `${progress.stage} | ${progress.height ? `${progress.height}p` : "Preparing"} | ${size(transfer?.bytes ?? 0)} / ${transfer?.total_bytes ? size(transfer.total_bytes) : "unknown"} (${percent?.toFixed(1) ?? "?"}%) | ${transfer?.bytes_per_second == null ? "—" : `${size(transfer.bytes_per_second)}/s`} | stage ${formatTime(progress.stage_elapsed_seconds)} | elapsed ${formatTime(progress.overall_elapsed_seconds)} | ETA ${formatTime(progress.estimated_remaining_seconds)}`
        : (worker.videoId ?? "No assigned video");
  li.appendChild(meta);
  if (worker.error) {
    const error = document.createElement("div");
    error.className = "item-error";
    error.textContent = worker.error;
    li.appendChild(error);
  }
  return li;
}
async function refresh(): Promise<void> {
  const pool = streamViewSchema.parse(await message("status"));
  element("active-workers").textContent =
    `Active workers: ${pool.workers.filter((w) => ["preparing", "downloading", "downloaded", "uploading"].includes(w.status)).length} · Backend capacity: ${pool.backendCapacity ?? pool.capacity} · ${pool.acquisitionEnabled ? "Running" : "Stopped"}`;
  element("empty-state").hidden = pool.workers.length > 0;
  element("workers").replaceChildren(...pool.workers.map(renderWorker));
  element("retention").textContent =
    `Media budget: ${size(pool.retainedBytes)} / ${size(pool.memoryLimitBytes)}`;
  if (!completeLogs)
    element("logs").textContent = pool.logs.join("\n") || "(no logs yet)";
  await refreshLogs();
}
let revision = 0;
async function checkConnection(): Promise<void> {
  const current = ++revision;
  const state = await message<ConnectionState>("connection");
  if (current !== revision) return;
  const configuring = state.state === "configuration";
  const connected = state.state === "connected";
  element<HTMLButtonElement>("start-workers").disabled = !connected;
  element<HTMLButtonElement>("stop-workers").disabled = !connected;
  element("backend-config").hidden = !configuring;
  element("saved-backend").hidden = configuring;
  element("saved-url").textContent = state.url;
  element("connect-dashboard").hidden = configuring || connected;
  element<HTMLButtonElement>("connect-dashboard").disabled =
    state.pairing === "pending";
  element("clear-connection").hidden = configuring;
  element("connection").textContent = connected
    ? "Backend connected"
    : state.pairing === "pending"
      ? "Waiting for dashboard approval…"
      : configuring
        ? "Save your backend URL"
        : "Backend URL saved — connect to backend";
  element("error").textContent = state.error;
}
function action(id: string, run: () => Promise<void>): void {
  element(id).addEventListener("click", () => {
    trace("popup.action", { action: id });
    const button = element<HTMLButtonElement>(id);
    button.disabled = true;
    void run()
      .catch(showError)
      .finally(() => {
        button.disabled = false;
      });
  });
}
element<HTMLSelectElement>("worker-count").addEventListener("change", () => {
  void saveWorkerPreference(
    Number(element<HTMLSelectElement>("worker-count").value),
  ).catch(showError);
});
void getWorkerPreference()
  .then((count) => {
    element<HTMLSelectElement>("worker-count").value = String(count);
  })
  .catch(showError);
action("start-workers", async () => {
  await message("startWorkers");
  await refresh();
});
action("stop-workers", async () => {
  await message("stopWorkers");
  await refresh();
});
action("copy-logs", async () => {
  await refreshLogs();
  await navigator.clipboard.writeText(
    completeLogs || element("logs").textContent || "",
  );
  trace("popup.logs.copied", { characters: completeLogs.length });
});
action("clear-logs", async () => {
  await message("clearLogs");
  completeLogs = "";
  await refreshLogs();
});
action("save-backend-url", async () => {
  await message("setBackendUrl", {
    url: element<HTMLInputElement>("backend-url").value.trim(),
  });
  await checkConnection();
});
action("connect-dashboard", async () => {
  await message("connect");
  await checkConnection();
});
action("clear-connection", async () => {
  await message("clearConnection");
  await checkConnection();
  await refresh();
});
void message<string>("getBackendUrl")
  .then((url) => {
    element<HTMLInputElement>("backend-url").value = url;
  })
  .catch(showError);
void checkConnection().catch(showError);
void refresh().catch(showError);
chrome.storage.onChanged.addListener((changes) => {
  if (changes.streamStatus) void refresh().catch(showError);
  if (changes.streamTrace) void refreshLogs().catch(showError);
  if (changes.config || changes.pairingStatus || changes.backendUrl)
    void checkConnection().catch(showError);
});
// Recheck real backend connectivity while popup remains open.
let checking = false;
const connectionTimer = setInterval(() => {
  if (checking) return;
  checking = true;
  void checkConnection()
    .catch(showError)
    .finally(() => {
      checking = false;
    });
}, 10000);
globalThis.addEventListener?.("pagehide", () => clearInterval(connectionTimer));
