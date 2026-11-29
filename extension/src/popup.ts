import "./popup.css";
import { errorMessage, message, poolStatusSchema } from "./contracts";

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

element("start").addEventListener("click", () => {
  element("error").textContent = "";
  void message("start", {
    authorized: element<HTMLInputElement>("authorized").checked,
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

async function pair(key: string): Promise<void> {
  try {
    await message("pair", { key });
    element<HTMLInputElement>("key").value = "";
    element<HTMLInputElement>("key-file").value = "";
    element("connection").textContent = "Backend connected";
    element("pair").hidden = true;
  } catch (error) {
    element("error").textContent = errorMessage(error);
  }
}

element("pair").addEventListener("submit", (event) => {
  event.preventDefault();
  void pair(element<HTMLInputElement>("key").value);
});

element("key-file").addEventListener("change", () => {
  const file = element<HTMLInputElement>("key-file").files?.[0];
  if (!file) return;
  if (file.size > 4096) {
    element("error").textContent = "Pairing key file must be at most 4 KiB";
    return;
  }
  void file
    .text()
    .then((key) => pair(key.trim()))
    .catch((error) => {
      element("error").textContent = errorMessage(error);
    });
});

void message("health")
  .then(() => {
    element("connection").textContent = "Backend connected";
    element("pair").hidden = true;
  })
  .catch(() => {
    element("connection").textContent = "Backend disconnected — connect below";
  });

void refresh().catch((error) => {
  element("error").textContent = errorMessage(error);
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.poolStatus) {
    void refresh().catch((error) => {
      element("error").textContent = errorMessage(error);
    });
  }
});
