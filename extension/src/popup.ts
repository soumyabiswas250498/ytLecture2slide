import { getWorkerPreference, saveWorkerPreference } from "./worker-preference";
import "./popup.css";
import { errorMessage, message, poolStatusSchema } from "./contracts";
import type { ConnectionState } from "./connection";

function element<T extends HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing UI element: ${id}`);
  return result as T;
}
const showError = (err: unknown) => {
  element("error").textContent = errorMessage(err);
};
async function refresh(): Promise<void> {
  const pool = poolStatusSchema.parse(await message("status"));
  element("active-workers").textContent =
    `Active workers: ${pool.workers.filter((w) => w.jobId !== null).length} · Pool slots: ${pool.running ? pool.concurrency : 0}`;
  element("workers").replaceChildren(
    ...pool.workers.map((w) => {
      const li = document.createElement("li");
      li.textContent = `${w.workerId}: ${w.status}${w.videoId ? ` · ${w.videoId} (${w.committedCount}/${w.totalTimestamps})` : ""}${w.lastError ? ` · ${w.lastError}` : ""}`;
      return li;
    }),
  );
}
let connectionRevision = 0;
let backendConnected = false;
async function checkConnection(): Promise<void> {
  const revision = ++connectionRevision;
  const state = await message<ConnectionState>("connection");
  if (revision !== connectionRevision) return;
  const configuring = state.state === "configuration";
  const connected = state.state === "connected";
  element("backend-config").hidden = !configuring;
  element("saved-backend").hidden = configuring;
  element("saved-url").textContent = state.url;
  element("connect-dashboard").hidden = configuring || connected;
  element<HTMLButtonElement>("connect-dashboard").disabled =
    state.pairing === "pending";
  element("clear-connection").hidden = configuring;
  backendConnected = connected;
  element<HTMLButtonElement>("start").disabled =
    !connected || element<HTMLSelectElement>("concurrency").disabled;
  element("connection").textContent = connected
    ? "Backend connected"
    : state.pairing === "pending"
      ? "Waiting for approval in Dashboard…"
      : configuring
        ? "Save your backend URL"
        : "Backend URL saved — connect to backend";
  element("error").textContent = state.error;
}
function action(id: string, run: () => Promise<void>) {
  element(id).addEventListener("click", () => {
    element("error").textContent = "";
    const button = element<HTMLButtonElement>(id);
    button.disabled = true;
    void run()
      .catch(showError)
      .finally(() => {
        button.disabled = false;
        if (id === "start") void checkConnection().catch(showError);
      });
  });
}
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
action("start", async () => {
  await message("start", {
    concurrency: Number(element<HTMLSelectElement>("concurrency").value),
  });
  await refresh();
});
action("stop", async () => {
  await message("stop");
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
  if (changes.poolStatus) void refresh().catch(showError);
  if (changes.config || changes.pairingStatus || changes.backendUrl)
    void checkConnection().catch(showError);
});

const concurrencySelect = element<HTMLSelectElement>("concurrency");
concurrencySelect.disabled = true;
void getWorkerPreference()
  .then((value) => {
    concurrencySelect.value = String(value);
    concurrencySelect.disabled = false;
    element<HTMLButtonElement>("start").disabled = !backendConnected;
  })
  .catch(showError);
concurrencySelect.addEventListener("change", () => {
  void saveWorkerPreference(Number(concurrencySelect.value)).catch(showError);
});
