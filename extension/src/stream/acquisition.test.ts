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
let retention: RetainedMedia;
beforeEach(() => {
  vi.resetAllMocks();
  retention = new RetainedMedia(1000);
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
it("requires exact bytes and EOF, reports final progress and disables library retries", async () => {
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
    expect.objectContaining({ maxRetries: 0, enabledTrackTypes: 2 }),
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
