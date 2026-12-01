import { beforeEach, expect, it, vi } from "vitest";
import { acceptSession, resolveSession } from "./session";
const remove = vi.fn();
const append = vi.fn();
const send = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("document", {
    createElement: () => ({ style: {}, remove, addEventListener: vi.fn() }),
    body: { append },
  });
  vi.stubGlobal("chrome", { runtime: { sendMessage: send } });
  send.mockImplementation(async (message) => {
    if (message.action === "observe") {
      acceptSession({
        key: message.key,
        serverAbrStreamingUrl: "https://r.googlevideo.com/videoplayback",
        poToken: "private",
        videoPlaybackUstreamerConfig: "private",
      });
      return true;
    }
    if (message.action === "watchInfo")
      return {
        info: {
          clientName: 1,
          clientVersion: "test",
          adaptiveFormats: [{ itag: 135, height: 480, mimeType: "video/mp4" }],
        },
      };
    return true;
  });
});
it("combines isolated iframe session with POC background metadata fetch", async () => {
  const session = await resolveSession(
    "nonce",
    "KJ0OdCpIcZ4",
    new AbortController().signal,
  );
  expect(session.formats[0].height).toBe(480);
  expect(send).toHaveBeenCalledWith({
    target: "stream-background",
    action: "watchInfo",
    key: "nonce",
    videoId: "KJ0OdCpIcZ4",
  });
  expect(remove).toHaveBeenCalled();
});
it("reports registration failures distinctly and removes the hidden iframe", async () => {
  send.mockResolvedValue({ ok: false });
  await expect(
    resolveSession("nonce", "KJ0OdCpIcZ4", new AbortController().signal),
  ).rejects.toMatchObject({
    reason: "worker_disconnected",
    phase: "session_registration",
  });
  expect(remove).toHaveBeenCalled();
});

it.each([
  [false, false, "frame_observation_timeout"],
  [true, false, "session_request_timeout"],
  [true, true, "session_attestation_timeout"],
] as const)(
  "classifies timeout with frame=%s request=%s without alleging security verification",
  async (frameBound, requestObserved, reason) => {
    const timeout = new AbortController();
    const timer = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(timeout.signal);
    const baseline = send.getMockImplementation()!;
    send.mockImplementation(async (message) => {
      if (message.action === "observe") return true;
      if (message.action === "observationStatus")
        return { frameBound, requestObserved };
      return baseline(message);
    });
    try {
      const operation = resolveSession(
        "nonce",
        "KJ0OdCpIcZ4",
        new AbortController().signal,
      );
      const assertion = expect(operation).rejects.toMatchObject({
        reason,
        phase: "session_attestation",
      });
      await vi.waitFor(() =>
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({ action: "watchInfo" }),
        ),
      );
      timeout.abort();
      await assertion;
    } finally {
      timer.mockRestore();
    }
  },
);

it("uses the POC's single iframe resolver while backend assignments remain independent", async () => {
  const pendingInfo = new Map<string, (value: unknown) => void>();
  send.mockImplementation((message) => {
    if (message.action === "observe") return Promise.resolve(true);
    if (message.action === "watchInfo")
      return new Promise((resolve) => pendingInfo.set(message.key, resolve));
    return Promise.resolve(true);
  });
  const first = resolveSession(
    "worker-a",
    "KJ0OdCpIcZ4",
    new AbortController().signal,
  );
  await vi.waitFor(() => expect(pendingInfo.has("worker-a")).toBe(true));
  const second = resolveSession(
    "worker-b",
    "stream00002",
    new AbortController().signal,
  );
  await Promise.resolve();
  expect(pendingInfo.has("worker-b")).toBe(false);
  const finish = (key: string) => {
    acceptSession({
      key,
      serverAbrStreamingUrl: "https://r.googlevideo.com/videoplayback",
      poToken: "private",
      videoPlaybackUstreamerConfig: "private",
    });
    pendingInfo.get(key)!({
      info: {
        clientName: 1,
        clientVersion: "test",
        adaptiveFormats: [{ itag: 135, height: 480, mimeType: "video/mp4" }],
      },
    });
  };
  finish("worker-a");
  await first;
  await vi.waitFor(() => expect(pendingInfo.has("worker-b")).toBe(true));
  finish("worker-b");
  await second;
  expect(append).toHaveBeenCalledTimes(2);
});

it("cancels an assignment waiting for resolution without opening another iframe", async () => {
  let releaseInfo!: (value: unknown) => void;
  send.mockImplementation((message) => {
    if (message.action === "observe") return Promise.resolve(true);
    if (message.action === "watchInfo")
      return new Promise((resolve) => {
        releaseInfo = resolve;
      });
    return Promise.resolve(true);
  });
  const first = resolveSession(
    "active",
    "KJ0OdCpIcZ4",
    new AbortController().signal,
  );
  await vi.waitFor(() => expect(releaseInfo).toBeDefined());
  const controller = new AbortController();
  const second = resolveSession("cancelled", "stream00002", controller.signal);
  const assertion = expect(second).rejects.toThrow();
  controller.abort();
  await assertion;
  expect(append).toHaveBeenCalledTimes(1);
  acceptSession({
    key: "active",
    serverAbrStreamingUrl: "https://r.googlevideo.com/videoplayback",
    poToken: "private",
    videoPlaybackUstreamerConfig: "private",
  });
  releaseInfo({
    info: { clientName: 1, clientVersion: "test", adaptiveFormats: [] },
  });
  await first;
});

it("uses the latest valid capture while watch metadata is pending", async () => {
  let finishInfo!: (value: unknown) => void;
  const baseline = send.getMockImplementation()!;
  send.mockImplementation((message) => {
    if (message.action === "watchInfo")
      return new Promise((resolve) => {
        finishInfo = resolve;
      });
    return baseline(message);
  });
  const operation = resolveSession(
    "latest",
    "stream00001",
    new AbortController().signal,
  );
  await vi.waitFor(() => expect(finishInfo).toBeDefined());
  const capture = (key: string, value: string) => ({
    key,
    serverAbrStreamingUrl: `https://r.googlevideo.com/videoplayback?fixture=${value}`,
    poToken: value,
    videoPlaybackUstreamerConfig: value,
  });
  acceptSession(capture("latest", "second"));
  acceptSession(capture("latest", "third"));
  acceptSession(capture("other-worker", "unrelated"));
  acceptSession({ ...capture("latest", "invalid"), poToken: "" });
  finishInfo({
    info: { clientName: 1, clientVersion: "test", adaptiveFormats: [] },
  });
  expect(await operation).toMatchObject({
    poToken: "third",
    videoPlaybackUstreamerConfig: "third",
    serverAbrStreamingUrl:
      "https://r.googlevideo.com/videoplayback?fixture=third",
  });
  acceptSession(capture("latest", "late"));
  expect(
    send.mock.calls.filter(([m]) => m.action === "unobserve"),
  ).toHaveLength(1);
});

it.each(["cancel", "timeout"] as const)(
  "cleans up on %s even after a session arrived while metadata is pending",
  async (action) => {
    const owner = new AbortController();
    const timeout = new AbortController();
    const timer = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(timeout.signal);
    const baseline = send.getMockImplementation()!;
    send.mockImplementation((message) => {
      if (message.action === "watchInfo") return new Promise(() => undefined);
      if (message.action === "observationStatus")
        return Promise.resolve({ frameBound: true, requestObserved: true });
      return baseline(message);
    });
    try {
      const operation = resolveSession("cleanup", "stream00001", owner.signal);
      const assertion = expect(operation).rejects.toMatchObject({
        reason:
          action === "cancel"
            ? "download_network_error"
            : "session_attestation_timeout",
      });
      await vi.waitFor(() =>
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({ action: "watchInfo" }),
        ),
      );
      (action === "cancel" ? owner : timeout).abort();
      await assertion;
      expect(remove).toHaveBeenCalled();
      expect(send).toHaveBeenCalledWith({
        target: "stream-background",
        action: "unobserve",
        key: "cleanup",
      });
    } finally {
      timer.mockRestore();
    }
  },
);

it("cleans up a live/post-live check even when no attested stream session arrives", async () => {
  send.mockImplementation(async (message) => {
    if (message.action === "observe") return true;
    if (message.action === "watchInfo")
      return { error: "recording_processing", phase: "watch_page_parse" };
    return true;
  });
  await expect(
    resolveSession("not-ready", "KJ0OdCpIcZ4", new AbortController().signal),
  ).rejects.toMatchObject({ reason: "recording_processing" });
  expect(remove).toHaveBeenCalled();
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ action: "unobserve", key: "not-ready" }),
  );
});
