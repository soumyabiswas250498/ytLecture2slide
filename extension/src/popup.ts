import "./popup.css";
import { api } from "./api";
import { errorMessage, message, sessionSchema } from "./contracts";

function element<T extends HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing UI element: ${id}`);
  return result as T;
}
async function refresh(): Promise<void> {
  const state = sessionSchema
    .nullable()
    .parse(await message("worker", "state"));
  element("status").textContent = state
    ? `${state.status} · ${state.count} screenshots · ${state.timestamp}s`
    : "Ready";
  element("error").textContent = state?.error ?? "";
}
async function perform(action: string): Promise<void> {
  element("error").textContent = "";
  try {
    if (action === "pdf") {
      await message("worker", "pdf");
      const session = sessionSchema.parse(await message("worker", "state"));
      const blob = (await api(`/jobs/${session.jobId}/pdf`)) as Blob;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "lecture-capture.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else if (action === "metrics") {
      const data = await message("worker", "metrics");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "capture-measurements.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else
      await message("worker", action, {
        mode: element<HTMLSelectElement>("mode").value,
        authorized: element<HTMLInputElement>("authorized").checked,
      });
    await refresh();
  } catch (error) {
    element("error").textContent = errorMessage(error);
  }
}
for (const action of ["start", "pause", "resume", "cancel", "pdf", "metrics"])
  element(action).addEventListener("click", () => {
    void perform(action);
  });
async function pair(key: string): Promise<void> {
  try {
    await message("worker", "pair", { key });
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
void message("worker", "health")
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
  if (changes.session)
    void refresh().catch((error) => {
      element("error").textContent = errorMessage(error);
    });
});
