import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  tick: vi.fn(),
  close: vi.fn(),
  configure: vi.fn(),
  health: vi.fn(),
  constructed: vi.fn(),
}));
vi.mock("../api", () => ({
  api: mocks.health,
  configureApiContext: mocks.configure,
}));
vi.mock("./api", () => ({ streamApi: {} }));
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
it("caps selected workers by backend capacity and drains existing work on stop", async () => {
  let selectedWorkers = 1;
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
  expect(mocks.tick).toHaveBeenLastCalledWith(1);
  selectedWorkers = 4;
  await vi.advanceTimersByTimeAsync(2000);
  expect(mocks.tick).toHaveBeenLastCalledWith(2);
  acquisitionEnabled = false;
  await vi.advanceTimersByTimeAsync(2000);
  expect(mocks.tick).toHaveBeenLastCalledWith(0);
  expect(mocks.close).not.toHaveBeenCalled();
});
