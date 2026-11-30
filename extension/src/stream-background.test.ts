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

it("serializes session capture with resolver cleanup and the next registration", async () => {
  const { VideoPlaybackAbrRequest } = await import("googlevideo/protos");
  const state: Record<string, unknown> = {};
  let unblock!: () => void;
  let delayWrite = false;
  let blocked = false;
  chrome.storage.session.get = vi.fn(async () => structuredClone(state));
  chrome.storage.session.set = vi.fn(async (data: object) => {
    if (delayWrite) {
      delayWrite = false;
      blocked = true;
      await new Promise<void>((resolve) => {
        unblock = resolve;
      });
    }
    Object.assign(state, structuredClone(data));
  });
  chrome.storage.session.remove = vi.fn(async (key: string | string[]) => {
    for (const item of typeof key === "string" ? [key] : key)
      delete state[item];
  });
  const command = (action: string, key: string) =>
    new Promise((resolve) => {
      listener(
        { target: "stream-background", action, key, videoId: "stream00001" },
        { id: "extension", url: url("offscreen.html") },
        resolve,
      );
    });
  await command("observe", "old");
  const bytes = VideoPlaybackAbrRequest.encode({
    ...VideoPlaybackAbrRequest.decode(new Uint8Array()),
    streamerContext: {
      poToken: new Uint8Array(32),
      sabrContexts: [],
      unsentSabrContexts: [],
    },
    videoPlaybackUstreamerConfig: new Uint8Array(8),
  }).finish();
  delayWrite = true;
  const onRequest = vi.mocked(chrome.webRequest.onBeforeRequest.addListener)
    .mock.calls[0][0];
  onRequest({
    requestId: "capture",
    type: "xmlhttprequest",
    frameId: 1,
    tabId: -1,
    method: "POST",
    url: "https://r.googlevideo.com/videoplayback?rn=1",
    requestBody: { raw: [{ bytes: bytes.buffer as ArrayBuffer }] },
  } as chrome.webRequest.OnBeforeRequestDetails);
  await vi.waitFor(() => expect(blocked).toBe(true));
  const cleanup = command("unobserve", "old");
  const next = command("observe", "new");
  unblock();
  await Promise.all([cleanup, next]);
  expect(state.streamPendingResolution).toMatchObject({ key: "new", posts: 0 });
  expect(
    send.mock.calls
      .filter(([m]) => m.action === "session")
      .map(([m]) => m.data.key),
  ).toEqual(["old"]);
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

async function transportMessage(
  action: string,
  data: unknown,
  sender: chrome.runtime.MessageSender = {
    id: "extension",
    url: url("offscreen.html"),
    documentId: "offscreen",
  },
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  return new Promise((resolve) =>
    listener(
      { target: "stream-background", action, data },
      sender,
      (response) =>
        resolve(response as { ok: boolean; data?: unknown; error?: string }),
    ),
  );
}
const registration = {
  assignment: "job:generation-1",
  requestId: "00000000-0000-4000-8000-000000000001",
  url: "https://r.googlevideo.com/videoplayback?sig=private-signature",
  method: "POST",
};
it("authenticates diagnostic messages and correlates browser failures without persisting signed URLs", async () => {
  expect(
    (
      await transportMessage("transportRegister", registration, {
        id: "extension",
        url: url("popup.html"),
      })
    ).ok,
  ).toBe(false);
  expect(
    (
      await transportMessage("transportRegister", registration, {
        id: "extension",
        url: url("offscreen.html"),
        documentId: "foreign-document",
      })
    ).ok,
  ).toBe(false);
  expect((await transportMessage("transportRegister", registration)).ok).toBe(
    true,
  );
  const details = {
    requestId: "chrome-media-1",
    url: registration.url,
    method: "POST",
    documentId: "offscreen",
    documentLifecycle: "active" as const,
    frameType: "outermost_frame" as const,
    frameId: 0,
    parentFrameId: -1,
    tabId: -1,
    timeStamp: Date.now(),
    type: "xmlhttprequest" as const,
  };
  vi.mocked(chrome.webRequest.onBeforeRequest.addListener).mock.calls[0][0](
    details,
  );
  vi.mocked(chrome.webRequest.onErrorOccurred.addListener).mock.calls[0][0]({
    ...details,
    error: "net::ERR_QUIC_PROTOCOL_ERROR",
    fromCache: false,
  });
  expect(
    (
      await transportMessage("transportLookup", {
        assignment: registration.assignment,
      })
    ).data,
  ).toEqual({
    requestId: registration.requestId,
    status: null,
    networkError: "net::ERR_QUIC_PROTOCOL_ERROR",
  });
  const logs = await transportMessage(
    "getLogs",
    {},
    { id: "extension", url: url("popup.html") },
  );
  expect(JSON.stringify(logs)).not.toContain("private-signature");
  expect(JSON.stringify(logs)).toContain("net::ERR_QUIC_PROTOCOL_ERROR");
  expect(
    (
      await transportMessage("transportFinish", {
        assignment: registration.assignment,
      })
    ).ok,
  ).toBe(true);
  expect(
    (
      await transportMessage("transportLookup", {
        assignment: registration.assignment,
      })
    ).data,
  ).toBeNull();
});
it("rejects unverified diagnostic context and drops descriptors on Clear Connection", async () => {
  contexts = [];
  expect((await transportMessage("transportRegister", registration)).ok).toBe(
    false,
  );
  contexts = [{ documentId: "offscreen", documentUrl: url("offscreen.html") }];
  expect((await transportMessage("transportRegister", registration)).ok).toBe(
    true,
  );
  expect((await message("clearConnection")).ok).toBe(true);
  expect(
    (
      await transportMessage("transportLookup", {
        assignment: registration.assignment,
      })
    ).data,
  ).toBeNull();
});
it("retains an opaque unassociated browser error without assigning it to a download", async () => {
  vi.mocked(chrome.webRequest.onErrorOccurred.addListener).mock.calls[0][0]({
    requestId: "personal",
    url: registration.url,
    method: "POST",
    frameId: 0,
    parentFrameId: -1,
    tabId: 10,
    timeStamp: Date.now(),
    type: "xmlhttprequest",
    documentId: "personal",
    documentLifecycle: "active",
    frameType: "outermost_frame",
    error: "net::ERR_CONNECTION_RESET",
    fromCache: false,
  });
  const logs = await transportMessage(
    "getLogs",
    {},
    { id: "extension", url: url("popup.html") },
  );
  const data = logs.data as { entries: { event: string; data: unknown }[] };
  expect(
    data.entries.find((entry) => entry.event === "network.failed")?.data,
  ).toMatchObject({
    networkError: "net::ERR_CONNECTION_RESET",
    transport: null,
  });
  expect(JSON.stringify(logs)).not.toContain("private-signature");
});

it("preserves connection credentials and reports cleanup errors when offscreen stop fails", async () => {
  const config = store.config;
  send.mockImplementation(async (request) =>
    request.action === "stop"
      ? { ok: false, error: "storage_cleanup_failed" }
      : true,
  );
  const response = await message("clearConnection");
  expect(response).toMatchObject({
    ok: false,
    error: expect.stringContaining("cleanup failed"),
  });
  expect(close).not.toHaveBeenCalled();
  expect(store.config).toEqual(config);
  expect(store.installationId).toBe("keep");
  expect(store.selectedWorkers).toBe(4);
});
