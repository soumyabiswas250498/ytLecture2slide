import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  state: vi.fn(),
  pairing: vi.fn(),
  recover: vi.fn(),
  clear: vi.fn(),
}));
vi.mock("./connection", () => ({ connectionState: mocks.state }));
vi.mock("./pairing", () => ({
  connectToDashboard: mocks.pairing,
  recoverPairing: mocks.recover,
  clearPairing: mocks.clear,
}));
let store: Record<string, unknown>;
let listener: (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  respond: (result: unknown) => void,
) => unknown;
let alarm: () => void;
let contexts: object[];
const create = vi.fn();
const close = vi.fn();
const send = vi.fn();
const url = (path: string) => `chrome-extension://extension/${path}`;
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  store = {
    config: {
      token: "a".repeat(43),
      installationId: "35262052-eef7-4a73-b47d-d3913b38a633",
    },
    backendUrl: "http://127.0.0.1:8080",
    installationId: "keep",
    selectedWorkers: 4,
  };
  contexts = [];
  mocks.recover.mockResolvedValue(undefined);
  mocks.state.mockResolvedValue({
    state: "connected",
    url: store.backendUrl,
    error: "",
  });
  create.mockImplementation(async () => {
    contexts = [
      { documentId: "offscreen", documentUrl: url("offscreen.html") },
    ];
  });
  send.mockResolvedValue(true);
  close.mockResolvedValue(undefined);
  vi.stubGlobal("chrome", {
    runtime: {
      id: "extension",
      getURL: url,
      ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
      getContexts: async () => contexts,
      onMessage: {
        addListener: (fn: typeof listener) => {
          listener = fn;
        },
      },
      sendMessage: send,
    },
    storage: {
      local: {
        get: async () => ({ ...store }),
        set: async (data: object) => Object.assign(store, data),
        remove: async (keys: string[]) =>
          keys.forEach((key) => delete store[key]),
        setAccessLevel: vi.fn(),
      },
      session: {
        get: async () => ({}),
        set: vi.fn(),
        remove: vi.fn(),
        setAccessLevel: vi.fn(),
      },
      onChanged: { addListener: vi.fn() },
    },
    offscreen: {
      createDocument: create,
      closeDocument: close,
      Reason: { BLOBS: "BLOBS", IFRAME_SCRIPTING: "IFRAME_SCRIPTING" },
    },
    declarativeNetRequest: {
      updateDynamicRules: vi.fn(),
      RuleActionType: { MODIFY_HEADERS: "modifyHeaders" },
      HeaderOperation: { REMOVE: "remove" },
      ResourceType: { SUB_FRAME: "sub_frame" },
    },
    alarms: {
      create: vi.fn(),
      onAlarm: {
        addListener: (fn: () => void) => {
          alarm = fn;
        },
      },
    },
    webRequest: {
      onBeforeRequest: { addListener: vi.fn() },
      onCompleted: { addListener: vi.fn() },
      onErrorOccurred: { addListener: vi.fn() },
    },
  });
  await import("./stream-background");
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
});
async function message(
  action: string,
  sender = { id: "extension", url: url("popup.html") },
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    listener({ target: "stream-background", action }, sender, (response) =>
      resolve(response as { ok: boolean; error?: string }),
    );
  });
}
it("automatically starts authenticated installations and reuses offscreen context after suspension", async () => {
  expect(mocks.recover).toHaveBeenCalled();
  alarm();
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      target: "stream-offscreen",
      action: "wake",
    }),
  );
  expect(create).toHaveBeenCalledTimes(1);
});
it("does not create execution context for unpaired startup", async () => {
  delete store.config;
  contexts = [];
  create.mockClear();
  alarm();
  await Promise.resolve();
  await Promise.resolve();
  expect(create).not.toHaveBeenCalled();
});
it("rejects popup processing commands and untrusted senders", async () => {
  expect((await message("start")).error).toContain("backend");
  expect(
    (
      await message("clearConnection", {
        id: "foreign",
        url: url("popup.html"),
      })
    ).ok,
  ).toBe(false);
});
it("clears execution and credentials while preserving installation identity/preferences", async () => {
  expect((await message("clearConnection")).ok).toBe(true);
  expect(send).toHaveBeenCalledWith({
    target: "stream-offscreen",
    action: "stop",
  });
  expect(close).toHaveBeenCalled();
  expect(store.config).toBeUndefined();
  expect(store.installationId).toBe("keep");
  expect(store.selectedWorkers).toBe(4);
});

it("registers proven offscreen sender even when MessageSender omits documentId", async () => {
  const result = await new Promise((resolve) =>
    listener(
      {
        target: "stream-background",
        action: "observe",
        key: "nonce",
        videoId: "stream00001",
      },
      { id: "extension", url: url("offscreen.html") },
      resolve,
    ),
  );
  expect(result).toBe(true);
  expect(chrome.storage.session.set).toHaveBeenCalledWith({
    streamPendingResolution: expect.objectContaining({ key: "nonce" }),
  });
});
