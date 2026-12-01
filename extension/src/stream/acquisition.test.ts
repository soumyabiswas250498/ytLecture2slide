import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  abort: vi.fn(),
  resolve: vi.fn(),
  container: vi.fn(),
  metadata: vi.fn(),
  options: vi.fn(),
}));
vi.mock("googlevideo/sabr-stream", () => ({
  SabrStream: class {
    constructor(options: unknown) {
      mocks.options(options);
    }
    start = mocks.start;
    abort = mocks.abort;
  },
}));
vi.mock("./session", () => ({ resolveSession: mocks.resolve }));
vi.mock("./integrity", async (original) => ({
  ...(await original<typeof import("./integrity")>()),
  verifyContainer: mocks.container,
  verifyMetadata: mocks.metadata,
}));
import { createAcquirer } from "./acquisition";
import { RetainedMedia } from "./retention";
import { fakeOpfs } from "./testing/fake-opfs";
let retention: RetainedMedia;
beforeEach(() => {
  vi.resetAllMocks();
  retention = new RetainedMedia(1000, fakeOpfs().open);
  mocks.resolve.mockResolvedValue({
    videoId: "stream00001",
    serverAbrStreamingUrl: "https://r.googlevideo.com/videoplayback",
    videoPlaybackUstreamerConfig: "private",
    poToken: "private",
    clientName: 1,
    clientVersion: "v",
    formats: [
      {
        itag: 135,
        width: 640,
        height: 360,
        mimeType: 'video/mp4; codecs="avc1"',
        approxDurationMs: "1000",
        contentLength: "100",
      },
    ],
  });
});
function stream(bytes: number, close = true) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      if (close) controller.close();
    },
  });
}
it("requires exact bytes and EOF, reports final progress and enables bounded segment recovery", async () => {
  mocks.start.mockResolvedValue({ videoStream: stream(100) });
  const progress = vi.fn();
  const result = await createAcquirer(retention)(
    "key",
    "stream00001",
    new AbortController().signal,
    progress,
  );
  expect(result.blob.size).toBe(100);
  expect(retention.bytes).toBe(100);
  expect(mocks.start).toHaveBeenCalledWith(
    expect.objectContaining({ maxRetries: 2, enabledTrackTypes: 2 }),
  );
  expect(result.progress.download).toMatchObject({
    bytes: 100,
    total_bytes: 100,
    percent: 100,
  });
  expect(progress).toHaveBeenCalledWith(
    expect.objectContaining({ stage: "downloading", height: 360 }),
  );
  expect(mocks.container).toHaveBeenCalled();
  expect(mocks.metadata).toHaveBeenCalled();
});
it("rejects the POC's former 98% completion and releases all partial media", async () => {
  mocks.start.mockResolvedValue({ videoStream: stream(98) });
  await expect(
    createAcquirer(retention)(
      "key",
      "stream00001",
      new AbortController().signal,
      vi.fn(),
    ),
  ).rejects.toThrow("incomplete_download");
  expect(retention.bytes).toBe(0);
  expect(mocks.abort).toHaveBeenCalled();
});
it("rejects invalid native media metadata with no retained output", async () => {
  mocks.start.mockResolvedValue({ videoStream: stream(100) });
  mocks.metadata.mockRejectedValue(new Error("invalid_media"));
  await expect(
    createAcquirer(retention)(
      "key",
      "stream00001",
      new AbortController().signal,
      vi.fn(),
    ),
  ).rejects.toThrow("invalid_media");
  expect(retention.bytes).toBe(0);
});
it("cancels a stalled stream and releases resources instead of completing at 98%", async () => {
  vi.useFakeTimers();
  const pending = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(98));
      mocks.abort.mockImplementation(() =>
        controller.error(new Error("aborted")),
      );
    },
  });
  mocks.start.mockResolvedValue({ videoStream: pending });
  const operation = createAcquirer(retention)(
    "key",
    "stream00001",
    new AbortController().signal,
    vi.fn(),
  );
  const assertion = expect(operation).rejects.toThrow("download_stalled");
  await vi.advanceTimersByTimeAsync(26000);
  await assertion;
  expect(retention.bytes).toBe(0);
  vi.useRealTimers();
});
it("cancellation aborts the library and cleans partial bytes", async () => {
  const controller = new AbortController();
  mocks.start.mockResolvedValue({
    videoStream: new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new Uint8Array(50));
        mocks.abort.mockImplementation(() =>
          stream.error(new Error("aborted")),
        );
      },
    }),
  });
  const operation = createAcquirer(retention)(
    "key",
    "stream00001",
    controller.signal,
    vi.fn(),
  );
  const assertion = expect(operation).rejects.toThrow();
  await vi.waitFor(() => expect(retention.bytes).toBe(50));
  controller.abort();
  await assertion;
  expect(retention.bytes).toBe(0);
});

it("captures a response-body failure after HTTP 200, releases partial bytes and keeps backend retry authority", async () => {
  const { configureTrace } = await import("./trace");
  const events: import("./trace").TraceEntry[] = [];
  configureTrace("offscreen", (entry) => events.push(entry));
  const bridge: import("./transport-client").TransportBridge = {
    register: vi.fn(async () => undefined),
    lookup: vi.fn(async () => ({
      requestId: vi.mocked(bridge.register).mock.calls.at(-1)![0].requestId,
      status: null,
      networkError: "net::ERR_QUIC_PROTOCOL_ERROR.QUIC_TOO_MANY_RTOS",
    })),
    finish: vi.fn(async () => undefined),
  };
  let reads = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (reads++ === 0) controller.enqueue(new Uint8Array(40));
      else controller.error(new TypeError("Failed to fetch"));
    },
  });
  const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  mocks.start.mockImplementation(async () => {
    const options = mocks.options.mock.calls[0][0] as { fetch: typeof fetch };
    const response = await options.fetch(
      "https://r.googlevideo.com/videoplayback?sig=private-signature",
      { method: "POST" },
    );
    return { videoStream: response.body };
  });
  try {
    await expect(
      createAcquirer(retention, bridge)(
        "job:generation-1",
        "stream00001",
        new AbortController().signal,
        vi.fn(),
      ),
    ).rejects.toMatchObject({
      reason: "download_network_error",
      diagnostic: {
        boundary: "reading_stream",
        receivedBytes: 40,
        latestHttpStatus: 200,
        networkError: "net::ERR_QUIC_PROTOCOL_ERROR.QUIC_TOO_MANY_RTOS",
      },
    });
    expect(retention.bytes).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bridge.finish).toHaveBeenCalledWith("job:generation-1");
    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({ maxRetries: 2 }),
    );
    expect(
      events.find((e) => e.event === "download.failed")?.data,
    ).toMatchObject({ diagnostic: { latestHttpStatus: 200 } });
    expect(
      events.filter((e) => e.event === "download.progress").at(-1)?.data,
    ).toMatchObject({ receivedBytes: 40, terminal: true });
    expect(JSON.stringify(events)).not.toContain("private-signature");
    expect(mocks.container).not.toHaveBeenCalled();
    expect(mocks.metadata).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
it("registers the actual method when the library supplies a Request object", async () => {
  const bridge: import("./transport-client").TransportBridge = {
    register: vi.fn(async () => undefined),
    lookup: vi.fn(async () => null),
    finish: vi.fn(async () => undefined),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array(100))),
  );
  mocks.start.mockImplementation(async () => {
    const options = mocks.options.mock.calls[0][0] as { fetch: typeof fetch };
    const response = await options.fetch(
      new Request("https://r.googlevideo.com/videoplayback", {
        method: "POST",
      }),
    );
    return { videoStream: response.body };
  });
  try {
    const result = await createAcquirer(retention, bridge)(
      "job:1",
      "stream00001",
      new AbortController().signal,
      vi.fn(),
    );
    expect(result.blob.size).toBe(100);
    expect(bridge.register).toHaveBeenCalledWith(
      expect.objectContaining({ assignment: "job:1", method: "POST" }),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(["init", "request"] as const)(
  "preserves the SDK abort signal supplied through %s",
  async (source) => {
    const sdk = new AbortController();
    const owner = new AbortController();
    const bridge: import("./transport-client").TransportBridge = {
      register: async () => undefined,
      lookup: async () => null,
      finish: async () => undefined,
    };
    let actualSignal: AbortSignal | null | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input, init?: RequestInit) => {
        actualSignal = init?.signal;
        return new Response(new Uint8Array(100));
      }),
    );
    mocks.start.mockImplementation(async () => {
      const options = mocks.options.mock.calls[0][0] as { fetch: typeof fetch };
      const url = "https://r.googlevideo.com/videoplayback";
      const response = await options.fetch(
        source === "request" ? new Request(url, { signal: sdk.signal }) : url,
        source === "init" ? { signal: sdk.signal } : undefined,
      );
      expect(actualSignal?.aborted).toBe(false);
      sdk.abort();
      expect(actualSignal?.aborted).toBe(true);
      expect(owner.signal.aborted).toBe(false);
      return { videoStream: response.body };
    });
    try {
      await createAcquirer(retention, bridge)(
        "key",
        "stream00001",
        owner.signal,
        vi.fn(),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("does not issue a fetch if cancellation arrives during diagnostic registration", async () => {
  const owner = new AbortController();
  const bridge: import("./transport-client").TransportBridge = {
    register: async () => owner.abort(),
    lookup: async () => null,
    finish: async () => undefined,
  };
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  mocks.start.mockImplementation(async () => {
    const options = mocks.options.mock.calls[0][0] as { fetch: typeof fetch };
    await options.fetch("https://r.googlevideo.com/videoplayback");
  });
  try {
    await expect(
      createAcquirer(retention, bridge)(
        "key",
        "stream00001",
        owner.signal,
        vi.fn(),
      ),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(retention.bytes).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(["pending", "rejected"] as const)(
  "starts fetch immediately when background registration is %s",
  async (state) => {
    const bridge: import("./transport-client").TransportBridge = {
      register: vi.fn(() =>
        state === "pending"
          ? new Promise<void>(() => undefined)
          : Promise.reject(new Error("Worker unavailable")),
      ),
      lookup: async () => null,
      finish: async () => undefined,
    };
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(100)));
    vi.stubGlobal("fetch", fetchMock);
    mocks.start.mockImplementation(async () => {
      const options = mocks.options.mock.calls[0][0] as { fetch: typeof fetch };
      const pending = options.fetch("https://r.googlevideo.com/videoplayback");
      // This assertion runs before any registration promise can settle.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      return { videoStream: (await pending).body };
    });
    try {
      const result = await createAcquirer(retention, bridge)(
        "key",
        "stream00001",
        new AbortController().signal,
        vi.fn(),
      );
      expect(result.blob.size).toBe(100);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it.each(["video-level", "another-format"])(
  "downloads with %s duration when selected format omits it",
  async (source) => {
    const session = await mocks.resolve();
    delete session.formats[0].approxDurationMs;
    if (source === "video-level") session.durationSeconds = 1;
    else
      session.formats.push({
        itag: 140,
        mimeType: "audio/mp4",
        approxDurationMs: "1000",
      });
    mocks.resolve.mockResolvedValue(session);
    mocks.start.mockResolvedValue({ videoStream: stream(100) });
    const result = await createAcquirer(retention)(
      "fallback",
      "stream00001",
      new AbortController().signal,
      vi.fn(),
    );
    expect(result.blob.size).toBe(100);
    expect(mocks.options).toHaveBeenCalledWith(
      expect.objectContaining({ durationMs: 1000 }),
    );
    expect(mocks.metadata).toHaveBeenCalledWith(
      expect.any(Blob),
      640,
      360,
      1,
      expect.any(AbortSignal),
    );
  },
);
it("defers unavailable duration without starting a stream or reserving memory", async () => {
  const session = await mocks.resolve();
  delete session.formats[0].approxDurationMs;
  mocks.resolve.mockResolvedValue(session);
  await expect(
    createAcquirer(retention)(
      "missing",
      "stream00001",
      new AbortController().signal,
      vi.fn(),
    ),
  ).rejects.toThrow("duration_unavailable");
  expect(mocks.start).not.toHaveBeenCalled();
  expect(retention.bytes).toBe(0);
});
it("downloads without content length using fresh video-level duration and EOF", async () => {
  const session = await mocks.resolve();
  delete session.formats[0].approxDurationMs;
  delete session.formats[0].contentLength;
  session.durationSeconds = 1;
  mocks.resolve.mockResolvedValue(session);
  mocks.start.mockResolvedValue({ videoStream: stream(100) });
  const report = vi.fn();
  const result = await createAcquirer(retention)(
    "unknown-size",
    "stream00001",
    new AbortController().signal,
    report,
  );
  expect(result.blob.size).toBe(100);
  expect(report.mock.calls[0][0].download.total_bytes).toBeNull();
  expect(result.progress.download.percent).toBe(100);
});

it("reports OPFS unavailability before starting acquisition without falling back to RAM", async () => {
  const store = new RetainedMedia(1000, async () => {
    throw new Error("no storage");
  });
  await expect(
    createAcquirer(store)(
      "key",
      "stream00001",
      new AbortController().signal,
      vi.fn(),
    ),
  ).rejects.toMatchObject({ reason: "storage_unavailable" });
  expect(mocks.start).not.toHaveBeenCalled();
  expect(store.bytes).toBe(0);
});
