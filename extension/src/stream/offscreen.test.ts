import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  tick: vi.fn(),
  close: vi.fn(),
  configure: vi.fn(),
  health: vi.fn(),
  constructed: vi.fn(),
  storage: vi.fn(),
}));
vi.mock("../api", () => ({
  api: mocks.health,
  configureApiContext: mocks.configure,
  json: (method: string, payload: unknown) => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }),
}));
vi.mock("./api", () => ({ streamApi: {} }));
vi.mock("./retention", () => ({
  RetainedMedia: class {
    initialize = mocks.storage;
    bytes = 0;
    limitBytes = 1024 * 1024 * 1024;
  },
}));
vi.mock("./acquisition", () => ({ createAcquirer: vi.fn() }));
vi.mock("./session", () => ({ acceptSession: vi.fn() }));
vi.mock("./controller", () => ({
  StreamController: class {
    constructor() {
      mocks.constructed();
    }
    tick = mocks.tick;
    close = mocks.close;
    snapshot() {
      return {
        capacity: 1,
        workers: [],
        logs: [],
        retainedBytes: 0,
        memoryLimitBytes: 536870912,
      };
    }
  },
}));
let listener: (
  raw: unknown,
  sender: chrome.runtime.MessageSender,
  respond: (result: unknown) => void,
) => unknown;
const send = vi.fn();
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  mocks.health.mockResolvedValue({ concurrent_limit: 2 });
  mocks.tick.mockResolvedValue(undefined);
  mocks.close.mockResolvedValue(undefined);
  mocks.storage.mockResolvedValue(undefined);
  send.mockImplementation(async (message) =>
    message.action === "context"
      ? {
          config: {
            token: "a".repeat(43),
            installationId: "35262052-eef7-4a73-b47d-d3913b38a633",
          },
          backendOrigin: "http://127.0.0.1:8080",
          selectedWorkers: 4,
          acquisitionEnabled: true,
        }
      : true,
  );
  // Offscreen intentionally exposes only Chrome runtime, matching MV3 restrictions.
  vi.stubGlobal("chrome", {
    runtime: {
      id: "extension",
      getURL: (path: string) => `chrome-extension://extension/${path}`,
      sendMessage: send,
      onMessage: {
        addListener: (fn: typeof listener) => {
          listener = fn;
        },
      },
    },
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
it("starts and publishes through runtime bridge without Chrome storage APIs", async () => {
  await import("./offscreen");
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.configure).toHaveBeenCalledWith(
    expect.objectContaining({ backendOrigin: "http://127.0.0.1:8080" }),
  );
  expect(mocks.tick).toHaveBeenCalledWith(2);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ action: "publish" }),
  );
});
it("keeps existing downloads across service worker wake and releases media on disconnect", async () => {
  await import("./offscreen");
  await vi.advanceTimersByTimeAsync(1);
  listener(
    { target: "stream-offscreen", action: "wake" },
    { id: "extension" },
    vi.fn(),
  );
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.constructed).toHaveBeenCalledTimes(1);
  const responded = vi.fn();
  listener(
    { target: "stream-offscreen", action: "stop" },
    { id: "extension" },
    responded,
  );
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.close).toHaveBeenCalledTimes(1);
  expect(responded).toHaveBeenCalledWith(true);
  const count = mocks.tick.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(mocks.tick).toHaveBeenCalledTimes(count);
});
it("follows dashboard capacity despite legacy preferences and drains existing work on stop", async () => {
  const selectedWorkers = 1;
  let acquisitionEnabled = true;
  send.mockImplementation(async (message) =>
    message.action === "context"
      ? {
          config: {
            token: "a".repeat(43),
            installationId: "35262052-eef7-4a73-b47d-d3913b38a633",
          },
          backendOrigin: "http://127.0.0.1:8080",
          selectedWorkers,
          acquisitionEnabled,
        }
      : true,
  );
  await import("./offscreen");
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.tick).toHaveBeenLastCalledWith(2);
  expect(mocks.health).toHaveBeenCalledWith(
    "/availability",
    expect.objectContaining({
      body: JSON.stringify({
        selected_workers: 2,
        effective_capacity: 1,
        active_workers: 0,
        enabled: true,
      }),
    }),
    "stream",
  );
  mocks.health.mockImplementation(async (path: string) =>
    path === "/health" ? { concurrent_limit: 4 } : undefined,
  );
  await vi.advanceTimersByTimeAsync(2000);
  expect(mocks.tick).toHaveBeenLastCalledWith(4);
  mocks.health.mockImplementation(async (path: string) =>
    path === "/health" ? { concurrent_limit: 1 } : undefined,
  );
  await vi.advanceTimersByTimeAsync(2000);
  expect(mocks.tick).toHaveBeenLastCalledWith(1);
  acquisitionEnabled = false;
  await vi.advanceTimersByTimeAsync(2000);
  expect(mocks.tick).toHaveBeenLastCalledWith(0);
  expect(mocks.close).not.toHaveBeenCalled();
  expect(mocks.health).toHaveBeenLastCalledWith(
    "/availability",
    expect.objectContaining({
      method: "PUT",
      body: JSON.stringify({
        selected_workers: 1,
        effective_capacity: 1,
        active_workers: 0,
        enabled: false,
      }),
    }),
    "stream",
  );
});

it("blocks claims and publishes an explicit error while OPFS initialization is unavailable", async () => {
  mocks.storage.mockRejectedValueOnce(new Error("storage_unavailable"));
  await import("./offscreen");
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.constructed).not.toHaveBeenCalled();
  expect(mocks.tick).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "publish",
      data: expect.objectContaining({
        capacity: 0,
        logs: [expect.stringContaining("No RAM fallback")],
      }),
    }),
  );
  await vi.advanceTimersByTimeAsync(2000);
  expect(mocks.constructed).toHaveBeenCalledOnce();
  expect(mocks.tick).toHaveBeenCalledWith(2);
});
it("reports shutdown cleanup failures instead of acknowledging successful cleanup", async () => {
  await import("./offscreen");
  await vi.advanceTimersByTimeAsync(1);
  mocks.close.mockRejectedValueOnce(new Error("storage_cleanup_failed"));
  const respond = vi.fn();
  listener(
    { target: "stream-offscreen", action: "stop" },
    { id: "extension" },
    respond,
  );
  await vi.advanceTimersByTimeAsync(1);
  expect(respond).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
});
