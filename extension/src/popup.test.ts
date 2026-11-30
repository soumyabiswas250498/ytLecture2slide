import { beforeEach, expect, it, vi } from "vitest";
class Element {
  hidden = false;
  disabled = false;
  value = "1";
  textContent = "";
  listeners = new Map<string, () => void>();
  addEventListener(event: string, callback: () => void) {
    this.listeners.set(event, callback);
  }
  replaceChildren() {}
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
  vi.stubGlobal("chrome", {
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
      data = { running: true, concurrency: 1, workers: [] };
    if (action === "clearConnection")
      state = { state: "configuration", url: "", error: "" };
    return { ok: true, data };
  });
  await import("./popup");
  await vi.waitFor(() => expect(elements.get("concurrency")?.value).toBe("4"));
});
it("renders explicit configuration and saved states without starting pairing on save", async () => {
  expect(elements.get("start")?.disabled).toBe(true);
  expect(elements.get("saved-backend")?.hidden).toBe(true);
  elements.get("backend-url")!.value = "http://127.0.0.1:8080";
  state = { state: "saved", url: "http://127.0.0.1:8080", error: "" };
  elements.get("save-backend-url")!.click();
  await vi.waitFor(() =>
    expect(elements.get("saved-backend")?.hidden).toBe(false),
  );
  expect(sent.mock.calls.some(([msg]) => msg.action === "connect")).toBe(false);
  expect(elements.get("start")?.disabled).toBe(true);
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
  await vi.waitFor(() => expect(elements.get("start")?.disabled).toBe(false));
  expect(elements.get("connect-dashboard")?.hidden).toBe(true);
  elements.get("clear-connection")!.click();
  await vi.waitFor(() =>
    expect(elements.get("saved-backend")?.hidden).toBe(true),
  );
  expect(store.selectedWorkers).toBe(4);
  expect(elements.get("start")?.disabled).toBe(true);
  expect(elements.get("active-workers")?.textContent).toContain(
    "Pool slots: 1",
  );
});
