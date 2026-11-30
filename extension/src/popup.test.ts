import { beforeEach, expect, it, vi } from "vitest";
import popupHtml from "../popup.html?raw";
class Element {
  hidden = false;
  open = false;
  disabled = false;
  value = "1";
  textContent = "";
  className = "";
  style = { width: "" };
  children: Element[] = [];
  attributes: Record<string, string> = {};
  append(...items: Element[]) {
    this.children.push(...items);
  }
  appendChild(item: Element) {
    this.children.push(item);
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  listeners = new Map<string, () => void>();
  addEventListener(event: string, callback: () => void) {
    this.listeners.set(event, callback);
  }
  replaceChildren(...items: Element[]) {
    this.children = items;
  }
  click() {
    this.listeners.get("click")?.();
  }
}
let elements: Map<string, Element>;
let state: { state: string; url: string; error: string; pairing?: string };
let store: Record<string, unknown>;
let changed: (changes: object) => void;
const sent = vi.fn();
beforeEach(async () => {
  vi.resetModules();
  sent.mockReset();
  store = { selectedWorkers: 4 };
  state = { state: "configuration", url: "", error: "" };
  elements = new Map();
  vi.stubGlobal("document", {
    getElementById: (id: string) => {
      if (!elements.has(id)) elements.set(id, new Element());
      return elements.get(id);
    },
    createElement: () => new Element(),
  });
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  vi.stubGlobal("chrome", {
    permissions: { request: vi.fn().mockResolvedValue(true) },
    storage: {
      local: {
        get: async () => store,
        set: async (data: object) => Object.assign(store, data),
      },
      onChanged: {
        addListener: (listener: typeof changed) => {
          changed = listener;
        },
      },
    },
    runtime: { sendMessage: sent },
  });
  sent.mockImplementation(async ({ action }: { action: string }) => {
    let data: unknown = null;
    if (action === "connection") data = state;
    if (action === "getBackendUrl") data = "http://127.0.0.1:8080";
    if (action === "status")
      data = {
        capacity: 1,
        workers: [],
        logs: [],
        retainedBytes: 0,
        memoryLimitBytes: 100,
      };
    if (action === "clearConnection")
      state = { state: "configuration", url: "", error: "" };
    return { ok: true, data };
  });
  await import("./popup");
  await vi.waitFor(() =>
    expect(elements.get("connection")?.textContent).toBe(
      "Save your backend URL",
    ),
  );
});
it("renders explicit configuration and saved states without starting pairing on save", async () => {
  expect(elements.has("start")).toBe(false);
  expect(elements.get("saved-backend")?.hidden).toBe(true);
  elements.get("backend-url")!.value = "http://127.0.0.1:8080";
  state = { state: "saved", url: "http://127.0.0.1:8080", error: "" };
  elements.get("save-backend-url")!.click();
  await vi.waitFor(() =>
    expect(elements.get("saved-backend")?.hidden).toBe(false),
  );
  expect(sent.mock.calls.some(([msg]) => msg.action === "connect")).toBe(false);
  expect(elements.has("start")).toBe(false);
});
it("restores pending and verified connected state, and clears without losing worker preference", async () => {
  state = {
    state: "saved",
    url: "http://127.0.0.1:8080",
    error: "",
    pairing: "pending",
  };
  changed({ pairingStatus: {} });
  await vi.waitFor(() =>
    expect(elements.get("connect-dashboard")?.disabled).toBe(true),
  );
  state = { state: "connected", url: "http://127.0.0.1:8080", error: "" };
  changed({ config: {} });
  await vi.waitFor(() =>
    expect(elements.get("connect-dashboard")?.hidden).toBe(true),
  );
  expect(elements.get("connect-dashboard")?.hidden).toBe(true);
  elements.get("clear-connection")!.click();
  await vi.waitFor(() =>
    expect(elements.get("saved-backend")?.hidden).toBe(true),
  );
  expect(store.selectedWorkers).toBe(4);
  expect(elements.has("start")).toBe(false);
  expect(elements.get("active-workers")?.textContent).toContain(
    "Dashboard limit: 1",
  );
});

it("has no extension processing controls and renders only status messages", () => {
  for (const id of ["start", "stop", "concurrency"])
    expect(elements.has(id)).toBe(false);
  expect(
    sent.mock.calls.every(([msg]) => !["start", "stop"].includes(msg.action)),
  ).toBe(true);
});

it("copies POC-style diagnostic panel without a processing command", async () => {
  elements.get("logs")!.textContent = "safe diagnostic";
  elements.get("copy-logs")!.click();
  await vi.waitFor(() =>
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "safe diagnostic",
    ),
  );
});

it("renders POC cards with backend progress, failure details and honest downloaded status", async () => {
  sent.mockImplementation(async ({ action }: { action: string }) => ({
    ok: true,
    data:
      action === "status"
        ? {
            capacity: 1,
            retainedBytes: 1024,
            memoryLimitBytes: 2048,
            logs: ["safe diagnostic"],
            workers: [
              {
                workerId: "worker-1",
                jobId: "job",
                videoId: "KJ0OdCpIcZ4",
                title: "Lecture",
                status: "downloaded",
                error: "diagnostic reason",
                progress: {
                  stage: "downloaded",
                  download: {
                    bytes: 1024,
                    total_bytes: 1024,
                    percent: 100,
                    bytes_per_second: 0,
                  },
                  width: 854,
                  height: 480,
                  overall_elapsed_seconds: 3661,
                  stage_elapsed_seconds: 1,
                  estimated_remaining_seconds: 0,
                },
              },
            ],
          }
        : state,
  }));
  changed({ streamStatus: {} });
  await vi.waitFor(() =>
    expect(elements.get("workers")?.children.length).toBe(1),
  );
  const card = elements.get("workers")!.children[0];
  expect(card.className).toBe("item");
  expect(card.children[0].children[1].textContent).toBe("downloaded");
  expect(card.children[1].attributes["aria-valuenow"]).toBe("100");
  expect(card.children[2].textContent).toContain("480p · 1.00 KB / 1.00 KB");
  expect(card.children[2].textContent).toContain("01:01:01");
  expect(card.children).toHaveLength(3); // Successful download hides stale failure.
});

it("copies the full persistent trace rather than only the visible tail", async () => {
  const entries = Array.from({ length: 201 }, (_, index) => ({
    at: "2026-11-30T09:00:00.000Z",
    source: "background",
    event: index === 0 ? "first-marker" : `event-${index}`,
    data: { requestId: index },
  }));
  sent.mockImplementation(async ({ action }: { action: string }) => ({
    ok: true,
    data: action === "getLogs" ? { entries, dropped: 3 } : null,
  }));
  elements.get("copy-logs")!.click();
  await vi.waitFor(() =>
    expect(navigator.clipboard.writeText).toHaveBeenCalled(),
  );
  expect(elements.get("logs")!.textContent).not.toContain("first-marker");
  expect(vi.mocked(navigator.clipboard.writeText).mock.calls[0][0]).toContain(
    "first-marker",
  );
  expect(vi.mocked(navigator.clipboard.writeText).mock.calls[0][0]).toContain(
    "3 older events",
  );
});

it("shows durable uploaded status instead of an active uploading stage", async () => {
  sent.mockImplementation(async ({ action }: { action: string }) => ({
    ok: true,
    data:
      action === "status"
        ? {
            capacity: 1,
            retainedBytes: 0,
            memoryLimitBytes: 536870912,
            logs: [],
            workers: [
              {
                workerId: "worker-1",
                jobId: "job",
                videoId: "KJ0OdCpIcZ4",
                title: "Lecture",
                status: "uploaded",
                error: null,
                progress: {
                  stage: "uploading",
                  download: {
                    bytes: 1024,
                    total_bytes: 1024,
                    percent: 100,
                    bytes_per_second: 0,
                  },
                  upload: {
                    bytes: 1024,
                    total_bytes: 1024,
                    percent: 100,
                    bytes_per_second: null,
                  },
                  width: 854,
                  height: 480,
                  overall_elapsed_seconds: 124,
                  stage_elapsed_seconds: 0,
                  estimated_remaining_seconds: null,
                },
              },
            ],
          }
        : state,
  }));
  changed({ streamStatus: {} });
  await vi.waitFor(() =>
    expect(elements.get("workers")?.children).toHaveLength(1),
  );
  const card = elements.get("workers")!.children[0];
  expect(card.children[0].children[1].textContent).toBe("uploaded");
  expect(card.children[1].attributes["aria-label"]).toBe("worker-1 uploaded");
  expect(card.children[2].textContent).toBe(
    "480p · 1.00 KB / 1.00 KB · 100.0%\nElapsed 00:02:04",
  );
  expect(elements.get("active-workers")?.textContent).toContain(
    "Active workers: 0",
  );
});
it("keeps worker count in the dashboard and provides safe start/stop commands", async () => {
  expect(popupHtml).not.toContain("<select");
  expect(popupHtml).not.toContain('id="worker-count"');
  expect(popupHtml.replace(/\s+/g, " ")).toContain("Maximum download workers");
  expect(elements.has("worker-count")).toBe(false);
  expect(elements.get("active-workers")?.textContent).not.toContain(
    "Selected workers",
  );
  state = { state: "connected", url: "http://127.0.0.1:8080", error: "" };
  let running = false;
  sent.mockImplementation(async ({ action }: { action: string }) => {
    if (action === "startWorkers") running = true;
    if (action === "stopWorkers") running = false;
    return {
      ok: true,
      data:
        action === "connection"
          ? state
          : action === "status"
            ? {
                capacity: running ? 1 : 0,
                backendCapacity: 1,
                workers: [],
                logs: [],
                retainedBytes: 0,
                memoryLimitBytes: 536870912,
                requestedEnabled: running,
                acquisitionEnabled: running,
                observedAt: Date.now(),
              }
            : null,
    };
  });
  changed({ config: {}, streamStatus: {} });
  await vi.waitFor(() =>
    expect(elements.get("toggle-workers")?.disabled).toBe(false),
  );
  elements.get("toggle-workers")!.click();
  await vi.waitFor(() =>
    expect(elements.get("worker-status")?.textContent).toBe(
      "Workers running — idle",
    ),
  );
  expect(elements.get("worker-status")?.attributes["data-state"]).toBe(
    "running",
  );
  expect(elements.get("toggle-workers")?.textContent).toBe("Stop workers");
  elements.get("toggle-workers")!.click();
  await vi.waitFor(() =>
    expect(elements.get("worker-status")?.textContent).toBe("Workers stopped"),
  );
  expect(elements.get("worker-status")?.attributes["data-state"]).toBe(
    "stopped",
  );
  expect(sent.mock.calls.some(([msg]) => msg.action === "startWorkers")).toBe(
    true,
  );
  expect(sent.mock.calls.some(([msg]) => msg.action === "stopWorkers")).toBe(
    true,
  );
});

it("opens setup when disconnected and keeps connection settings out of the connected view", async () => {
  expect(elements.get("connection-settings")?.open).toBe(true);
  state = { state: "connected", url: "http://127.0.0.1:8080", error: "" };
  changed({ config: {} });
  await vi.waitFor(() =>
    expect(elements.get("connection-settings")?.open).toBe(false),
  );
  expect(elements.get("connection")?.attributes["data-state"]).toBe(
    "connected",
  );
  elements.get("connection-settings")!.open = true;
  changed({ config: {} });
  await vi.waitFor(() =>
    expect(elements.get("connection-settings")?.open).toBe(true),
  );
});

it("keeps the popup free of an About and notices section", () => {
  expect(popupHtml).not.toContain("about-section");
  expect(popupHtml).not.toContain("About &amp; notices");
});
