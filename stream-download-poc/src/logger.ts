const LOGS_KEY = "yt_stream_poc_logs";
const MAX_LOGS = 200;

export interface LogEntry {
  ts: string;
  tag: string;
  msg: string;
}

let logLock: Promise<void> = Promise.resolve();

export function appendLog(tag: string, msg: string, data?: unknown): Promise<void> {
  const next = logLock.then(async () => {
    const now = new Date();
    const ts = now.toISOString().slice(11, 23);
    const fullMsg =
      data !== undefined ? `${msg} ${typeof data === "string" ? data : JSON.stringify(data)}` : msg;

    const res = await chrome.storage.local.get(LOGS_KEY);
    const logs = Array.isArray(res[LOGS_KEY]) ? (res[LOGS_KEY] as LogEntry[]) : [];
    logs.push({ ts, tag, msg: fullMsg });
    if (logs.length > MAX_LOGS) {
      logs.splice(0, logs.length - MAX_LOGS);
    }
    await chrome.storage.local.set({ [LOGS_KEY]: logs });
    chrome.runtime.sendMessage({ type: "LOGS_UPDATE", logs }).catch(() => {});
  });
  logLock = next.catch(() => {});
  return next;
}

export async function getLogs(): Promise<LogEntry[]> {
  const res = await chrome.storage.local.get(LOGS_KEY);
  return Array.isArray(res[LOGS_KEY]) ? (res[LOGS_KEY] as LogEntry[]) : [];
}

export async function clearLogs(): Promise<void> {
  await chrome.storage.local.set({ [LOGS_KEY]: [] });
  chrome.runtime.sendMessage({ type: "LOGS_UPDATE", logs: [] }).catch(() => {});
}
