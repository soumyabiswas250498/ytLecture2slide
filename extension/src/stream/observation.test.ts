import { beforeEach, expect, it, vi } from "vitest";
import { VideoPlaybackAbrRequest } from "googlevideo/protos";
let store: Record<string, unknown>;
const send = vi.fn();
beforeEach(() => {
  vi.resetModules();
  store = {};
  send.mockReset().mockResolvedValue(true);
  vi.stubGlobal("chrome", {
    storage: {
      session: {
        get: async () => store,
        set: async (data: object) => Object.assign(store, data),
        remove: async (key: string) => {
          delete store[key];
        },
      },
    },
    runtime: { sendMessage: send },
  });
});
function request(): chrome.webRequest.OnBeforeRequestDetails {
  const bytes = VideoPlaybackAbrRequest.encode({
    ...VideoPlaybackAbrRequest.decode(new Uint8Array()),
    streamerContext: {
      poToken: new Uint8Array(32),
      sabrContexts: [],
      unsentSabrContexts: [],
    },
    videoPlaybackUstreamerConfig: new Uint8Array(8),
  }).finish();
  return {
    frameId: 1,
    tabId: -1,
    method: "POST",
    url: "https://r.googlevideo.com/videoplayback?rn=1",
    requestBody: { raw: [{ bytes: bytes.buffer as ArrayBuffer }] },
  } as chrome.webRequest.OnBeforeRequestDetails;
}
it("captures attested POC subframe POST without document IDs or content-script handshake", async () => {
  const module = await import("./observation");
  await module.observe("a", "stream00001");
  await module.captureSession(request());
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        key: "a",
        serverAbrStreamingUrl: "https://r.googlevideo.com/videoplayback",
      }),
    }),
  );
  expect(await module.observationStatus("a")).toEqual({
    frameBound: true,
    requestObserved: true,
  });
});
it("permits only one resolution, cleans it, then isolates the next assigned worker", async () => {
  const module = await import("./observation");
  await module.observe("a", "stream00001");
  await expect(module.observe("b", "stream00002")).rejects.toThrow(
    "Another assigned worker",
  );
  await module.captureSession(request());
  await module.unobserve("a");
  await module.observe("b", "stream00002");
  await module.captureSession(request());
  expect(send.mock.calls.map(([message]) => message.data.key)).toEqual([
    "a",
    "b",
  ]);
});
it("recovers pending resolution after service worker suspension", async () => {
  let module = await import("./observation");
  await module.observe("a", "stream00001");
  vi.resetModules();
  module = await import("./observation");
  await module.captureSession(request());
  expect(send).toHaveBeenCalledTimes(1);
  await module.unobserve("a");
  await module.captureSession(request());
  expect(send).toHaveBeenCalledTimes(1);
});
it("ignores native tab traffic, offscreen fetches, non-POSTs and missing bodies", async () => {
  const module = await import("./observation");
  await module.observe("a", "stream00001");
  for (const patch of [
    { tabId: 1 },
    { frameId: 0 },
    { method: "GET" },
    { requestBody: undefined },
  ])
    await module.captureSession({ ...request(), ...patch });
  expect(send).not.toHaveBeenCalled();
});
it("obsolete cleanup cannot remove another active resolution", async () => {
  const module = await import("./observation");
  await module.observe("a", "stream00001");
  await module.unobserve("old");
  await module.captureSession(request());
  expect(send).toHaveBeenCalledTimes(1);
});
it("navigation evidence is diagnostic only and never gates capture", async () => {
  const module = await import("./observation");
  await module.observe("a", "stream00001");
  await module.observeNavigation({
    ...request(),
    type: "sub_frame",
    method: "GET",
    url: "https://www.youtube.com/watch?v=stream00001",
  });
  expect(await module.observationStatus("a")).toEqual({
    frameBound: true,
    requestObserved: false,
  });
});
