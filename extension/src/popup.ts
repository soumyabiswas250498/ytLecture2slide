import "./popup.css";
import {
  errorMessage,
  message,
  pairingStatusSchema,
  poolStatusSchema,
} from "./contracts";

function element<T extends HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing UI element: ${id}`);
  return result as T;
}

async function refresh(): Promise<void> {
  const pool = poolStatusSchema.parse(await message("status"));
  const list = element<HTMLUListElement>("workers");
  list.replaceChildren(
    ...pool.workers.map((w) => {
      const li = document.createElement("li");
      const progress = w.totalTimestamps
        ? `${w.committedCount}/${w.totalTimestamps}`
        : "idle";
      li.textContent = `${w.workerId}: ${w.status}${w.videoId ? ` · ${w.videoId} (${progress})` : ""}${w.lastError ? ` · ${w.lastError}` : ""}`;
      return li;
    }),
  );
}

function checkConnection(): void {
  const connectButton = element<HTMLButtonElement>("connect-dashboard");
  void message("health")
    .then(() => {
      element("connection").textContent = "Backend connected";
      connectButton.hidden = true;
    })
    .catch(async () => {
      const stored = await chrome.storage.local.get("pairingStatus");
      const parsed = pairingStatusSchema.safeParse(stored.pairingStatus);
      if (parsed.success && parsed.data.state === "pending") {
        element("connection").textContent =
          "Waiting for approval in Dashboard…";
        connectButton.hidden = false;
        return;
      }
      element("connection").textContent =
        "Backend disconnected — connect to dashboard";
      connectButton.hidden = false;
      if (parsed.success && parsed.data.error) {
        element("error").textContent = parsed.data.error;
      }
    });
}

async function saveBackendUrlIfEntered(): Promise<void> {
  const url = element<HTMLInputElement>("backend-url").value.trim();
  if (!url) return;
  const saved = String(await message("setBackendUrl", { url }));
  element<HTMLInputElement>("backend-url").value = saved;
}

element("save-backend-url").addEventListener("click", () => {
  element("error").textContent = "";
  void saveBackendUrlIfEntered()
    .then(() => checkConnection())
    .catch((err) => {
      element("error").textContent = errorMessage(err);
    });
});

element("connect-dashboard").addEventListener("click", () => {
  element("error").textContent = "";
  element("connection").textContent = "Opening Dashboard for approval…";
  void saveBackendUrlIfEntered()
    .then(() => message("connect"))
    .then(() => {
      element("connection").textContent = "Waiting for approval in Dashboard…";
    })
    .catch((err) => {
      element("connection").textContent =
        "Backend disconnected — connect to dashboard";
      element("error").textContent = errorMessage(err);
    });
});

element("start").addEventListener("click", () => {
  element("error").textContent = "";
  void message("start", {
    concurrency: Number(element<HTMLSelectElement>("concurrency").value),
  })
    .then(refresh)
    .catch((err) => {
      element("error").textContent = errorMessage(err);
    });
});

element("stop").addEventListener("click", () => {
  element("error").textContent = "";
  void message("stop")
    .then(refresh)
    .catch((err) => {
      element("error").textContent = errorMessage(err);
    });
});

void message("getBackendUrl")
  .then((url) => {
    element<HTMLInputElement>("backend-url").value = String(url);
  })
  .catch(() => undefined);

checkConnection();

void refresh().catch((error) => {
  element("error").textContent = errorMessage(error);
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.poolStatus) {
    void refresh().catch((error) => {
      element("error").textContent = errorMessage(error);
    });
  }
  if (changes.config || changes.pairingStatus || changes.backendUrl) {
    checkConnection();
  }
});
