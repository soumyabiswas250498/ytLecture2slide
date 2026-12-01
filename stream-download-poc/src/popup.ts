import type { LogEntry } from "./logger.js";
import type { PopupMessage, QueueItem, QueueState } from "./types.js";

const urlsInput = document.getElementById("urls-input") as HTMLTextAreaElement;
const startBtn = document.getElementById("start-btn") as HTMLButtonElement;
const cancelBtn = document.getElementById("cancel-btn") as HTMLButtonElement;
const clearBtn = document.getElementById("clear-btn") as HTMLButtonElement;
const queueSummary = document.getElementById("queue-summary") as HTMLSpanElement;
const emptyState = document.getElementById("empty-state") as HTMLDivElement;
const queueList = document.getElementById("queue-list") as HTMLUListElement;
const logsBox = document.getElementById("logs-box") as HTMLPreElement;
const copyLogsBtn = document.getElementById("copy-logs-btn") as HTMLButtonElement;
const clearLogsBtn = document.getElementById("clear-logs-btn") as HTMLButtonElement;

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
}

function sendMsg(msg: PopupMessage): Promise<{ state: QueueState }> {
  return chrome.runtime.sendMessage(msg);
}

function renderItem(item: QueueItem): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "item";

  const top = document.createElement("div");
  top.className = "item-top";

  const title = document.createElement("div");
  title.className = "item-title";
  title.textContent = item.title || item.url;

  const badge = document.createElement("span");
  badge.className = `badge ${item.status}`;
  badge.textContent = item.status;

  top.append(title, badge);
  li.appendChild(top);

  const pct =
    item.totalBytes > 0
      ? Math.min(100, Math.round((item.bytesReceived / item.totalBytes) * 100))
      : item.status === "completed"
      ? 100
      : 0;

  const track = document.createElement("div");
  track.className = "progress-track";
  const fill = document.createElement("div");
  fill.className = "progress-fill";
  fill.style.width = `${pct}%`;
  track.appendChild(fill);
  li.appendChild(track);

  const meta = document.createElement("div");
  meta.className = "item-meta";
  const sizeText =
    item.totalBytes > 0
      ? `${formatBytes(item.bytesReceived)} / ${formatBytes(item.totalBytes)} (${pct}%)`
      : formatBytes(item.bytesReceived);
  const speedText = item.speedBps > 0 ? `${formatBytes(item.speedBps)}/s` : "-";
  const elapsedText = formatDuration(item.elapsedMs);

  meta.textContent = `${item.qualityLabel} | ${sizeText} | ${speedText} | ${elapsedText}`;
  li.appendChild(meta);

  if (item.error) {
    const errDiv = document.createElement("div");
    errDiv.className = "item-error";
    errDiv.textContent = item.error;
    li.appendChild(errDiv);
  }

  if (item.status === "completed" && item.downloadId !== null) {
    const dlId = item.downloadId;
    const actions = document.createElement("div");
    actions.className = "item-actions";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn small";
    openBtn.textContent = "Download / Open";
    openBtn.addEventListener("click", () => {
      chrome.downloads.open(dlId);
    });

    const showBtn = document.createElement("button");
    showBtn.type = "button";
    showBtn.className = "btn small";
    showBtn.textContent = "Show in Folder";
    showBtn.addEventListener("click", () => {
      chrome.downloads.show(dlId);
    });

    actions.append(openBtn, showBtn);
    li.appendChild(actions);
  }

  return li;
}

function renderState(state: QueueState): void {
  const total = state.items.length;
  const completed = state.items.filter((i) => i.status === "completed").length;
  queueSummary.textContent = state.isRunning
    ? `Running (${completed}/${total})`
    : total > 0
    ? `Done (${completed}/${total})`
    : "Idle";

  cancelBtn.disabled = !state.isRunning;
  clearBtn.disabled = !state.items.some(
    (i) => i.status === "completed" || i.status === "failed" || i.status === "cancelled"
  );

  emptyState.style.display = total === 0 ? "block" : "none";
  queueList.replaceChildren(...state.items.map(renderItem));
}

startBtn.addEventListener("click", async () => {
  const urlsText = urlsInput.value.trim();
  if (!urlsText) return;
  const res = await sendMsg({ type: "START_QUEUE", urlsText });
  urlsInput.value = "";
  renderState(res.state);
});

cancelBtn.addEventListener("click", async () => {
  const res = await sendMsg({ type: "CANCEL_QUEUE" });
  renderState(res.state);
});

clearBtn.addEventListener("click", async () => {
  const res = await sendMsg({ type: "CLEAR_COMPLETED" });
  renderState(res.state);
});

function renderLogs(logs: LogEntry[]): void {
  if (!logs.length) {
    logsBox.textContent = "(no logs yet)";
    return;
  }
  logsBox.textContent = logs.map((l) => `[${l.ts}] [${l.tag}] ${l.msg}`).join("\n");
  logsBox.scrollTop = logsBox.scrollHeight;
}

copyLogsBtn.addEventListener("click", async () => {
  const text = logsBox.textContent || "";
  await navigator.clipboard.writeText(text);
  copyLogsBtn.textContent = "Copied!";
  setTimeout(() => {
    copyLogsBtn.textContent = "Copy Logs";
  }, 1200);
});

clearLogsBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "CLEAR_LOGS" });
  renderLogs([]);
});

chrome.runtime.onMessage.addListener(
  (msg: { type?: string; state?: QueueState; logs?: LogEntry[] }) => {
    if (msg.type === "STATE_UPDATE" && msg.state) {
      renderState(msg.state);
    } else if (msg.type === "LOGS_UPDATE" && msg.logs) {
      renderLogs(msg.logs);
    }
  }
);

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.yt_stream_poc_logs?.newValue) {
    renderLogs(changes.yt_stream_poc_logs.newValue as LogEntry[]);
  }
  if (changes.yt_stream_poc_queue_state?.newValue) {
    renderState(changes.yt_stream_poc_queue_state.newValue as QueueState);
  }
});

void sendMsg({ type: "GET_STATE" }).then((res) => renderState(res.state));
void chrome.runtime
  .sendMessage({ type: "GET_LOGS" })
  .then((res: { logs?: LogEntry[] }) => renderLogs(res?.logs ?? []));
