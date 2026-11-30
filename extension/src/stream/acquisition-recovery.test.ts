import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  FormatInitializationMetadata,
  MediaHeader,
  NextRequestPolicy,
  SabrError,
  UMPPartId,
} from "googlevideo/protos";
import { createAcquirer } from "./acquisition";
import { RetainedMedia } from "./retention";
import { fakeOpfs } from "./testing/fake-opfs";
import type { TransportBridge } from "./transport-client";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), metadata: vi.fn() }));
vi.mock("./session", () => ({ resolveSession: mocks.resolve }));
vi.mock("./integrity", async (original) => ({
  ...(await original<typeof import("./integrity")>()),
  verifyMetadata: mocks.metadata,
}));

// The real SDK parses these synthetic UMP/protobuf responses. Only session
// discovery, native video decoding and the network are mocked.
function join(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
function part(type: number, data: Uint8Array): Uint8Array<ArrayBuffer> {
  // Fixtures deliberately fit UMP's single-byte integer encoding.
  if (type >= 128 || data.length >= 128) throw new Error("Fixture too large");
  return join(new Uint8Array([type, data.length]), data);
}
function box(
  name: string,
  payload = new Uint8Array(),
): Uint8Array<ArrayBuffer> {
  return join(
    new Uint8Array([
      0,
      0,
      0,
      8 + payload.length,
      ...new TextEncoder().encode(name),
    ]),
    payload,
  );
}
const initBytes = join(box("ftyp"), box("moov"));
const firstBytes = new Uint8Array([0, 0, 0, 16, 109, 100, 97, 116, 1, 2, 3, 4]);
const lastBytes = new Uint8Array([5, 6, 7, 8]);
const expected = join(initBytes, firstBytes, lastBytes);
const initialization = part(
  UMPPartId.FORMAT_INITIALIZATION_METADATA,
  FormatInitializationMetadata.encode({
    formatId: { itag: 135 },
    mimeType: "video/mp4",
    durationUnits: "2000",
    durationTimescale: "1000",
    endSegmentNumber: "2",
  }).finish(),
);
function segment(sequence: number, data: Uint8Array, complete = true) {
  return join(
    part(
      UMPPartId.MEDIA_HEADER,
      MediaHeader.encode({
        headerId: sequence,
        itag: 135,
        isInitSeg: sequence === 0,
        sequenceNumber: sequence,
        durationMs: sequence === 0 ? "0" : "1000",
        contentLength: String(data.length),
      }).finish(),
    ),
    part(UMPPartId.MEDIA, join(new Uint8Array([sequence]), data)),
    ...(complete
      ? [part(UMPPartId.MEDIA_END, new Uint8Array([sequence]))]
      : []),
  );
}
const beginning = join(
  initialization,
  segment(0, initBytes),
  segment(1, firstBytes),
);
const ending = segment(2, lastBytes);
const policy = part(
  UMPPartId.NEXT_REQUEST_POLICY,
  NextRequestPolicy.encode({ backoffTimeMs: 0 }).finish(),
);
const sabrError = part(
  UMPPartId.SABR_ERROR,
  SabrError.encode({ type: "sabr.test_transient", code: 1 }).finish(),
);
function response(data: Uint8Array<ArrayBuffer>) {
  return new Response(data, {
    headers: { "content-type": "application/vnd.yt-ump" },
  });
}
function interruptedResponse() {
  let reads = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (reads++ === 0)
          controller.enqueue(join(beginning, segment(2, lastBytes, false)));
        else controller.error(new TypeError("Failed to fetch"));
      },
    }),
    { headers: { "content-type": "application/vnd.yt-ump" } },
  );
}
const bridge: TransportBridge = {
  register: async () => undefined,
  lookup: async () => null,
  finish: async () => undefined,
};
let retention: RetainedMedia;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  retention = new RetainedMedia(1000, fakeOpfs().open);
  fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  mocks.resolve.mockResolvedValue({
    serverAbrStreamingUrl: "https://fixture.googlevideo.com/videoplayback",
    videoPlaybackUstreamerConfig: "AA==",
    poToken: "AA==",
    clientName: 1,
    clientVersion: "fixture",
    formats: [
      {
        itag: 135,
        width: 640,
        height: 360,
        mimeType: 'video/mp4; codecs="avc1"',
        approxDurationMs: "2000",
        contentLength: String(expected.length),
      },
      { itag: 140, mimeType: "audio/mp4" },
    ],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function acquire(signal = new AbortController().signal) {
  return createAcquirer(retention, bridge)(
    "job:1",
    "stream00001",
    signal,
    vi.fn(),
  );
}

it.each(["network", "sabr"] as const)(
  "recovers a %s failure without duplicating completed or partial segments",
  async (failure) => {
    fetchMock
      .mockResolvedValueOnce(
        failure === "network"
          ? interruptedResponse()
          : response(join(beginning, segment(2, lastBytes, false), sabrError)),
      )
      // The server can repeat a completed segment; SDK bookkeeping discards it.
      .mockResolvedValueOnce(response(join(segment(1, firstBytes), ending)))
      .mockImplementation(async () => response(policy));
    const operation = acquire();
    await vi.advanceTimersByTimeAsync(0);
    expect(retention.bytes).toBe(initBytes.length + firstBytes.length);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    const result = await operation;
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(expected);
    expect(retention.bytes).toBe(expected.length);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.progress.download?.percent).toBe(100);
    expect(mocks.resolve).toHaveBeenCalledTimes(1);
    expect(mocks.metadata).toHaveBeenCalledTimes(1);
  },
);

it.each(["network", "sabr"] as const)(
  "exhausts two %s retries and releases partial media",
  async (failure) => {
    fetchMock
      .mockResolvedValueOnce(response(beginning))
      .mockImplementation(async () => {
        if (failure === "network") throw new TypeError("Failed to fetch");
        return response(sabrError);
      });
    const operation = acquire();
    const assertion = expect(operation).rejects.toMatchObject({
      reason: "download_network_error",
      diagnostic: {
        category:
          failure === "network" ? "fetch_failed" : "sabr_protocol_error",
        receivedBytes: initBytes.length + firstBytes.length,
      },
    });
    await vi.advanceTimersByTimeAsync(2000);
    await assertion;
    // One successful request, then exactly three attempts at the failing segment.
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(retention.bytes).toBe(0);
    expect(mocks.metadata).not.toHaveBeenCalled();
  },
);

it("recovers on the final allowed retry with exponential backoff", async () => {
  fetchMock
    .mockResolvedValueOnce(interruptedResponse())
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(response(ending))
    .mockImplementation(async () => response(policy));
  const operation = acquire();
  await vi.advanceTimersByTimeAsync(499);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(999);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  const result = await operation;
  expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(expected);
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it("cancellation aborts an in-flight response body and releases completed segments", async () => {
  let requestSignal: AbortSignal | null | undefined;
  fetchMock.mockImplementationOnce(async (_input, init) => {
    requestSignal = init?.signal;
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(beginning);
          requestSignal?.addEventListener("abort", () =>
            controller.error(new DOMException("Aborted", "AbortError")),
          );
        },
      }),
      { headers: { "content-type": "application/vnd.yt-ump" } },
    );
  });
  const owner = new AbortController();
  const operation = acquire(owner.signal);
  const assertion = expect(operation).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(0);
  expect(retention.bytes).toBeGreaterThan(0);
  owner.abort();
  await assertion;
  expect(requestSignal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(retention.bytes).toBe(0);
});

it("cancellation during SDK backoff prevents further network requests", async () => {
  fetchMock.mockResolvedValueOnce(interruptedResponse());
  const controller = new AbortController();
  const operation = acquire(controller.signal);
  const assertion = expect(operation).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(0);
  expect(retention.bytes).toBeGreaterThan(0);
  controller.abort();
  await assertion;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(retention.bytes).toBe(0);
});

it.each([false, true])(
  "stall watchdog ends recovery (received media: %s)",
  async (received) => {
    // Server-directed backoff exceeds the unchanged first-byte / media stall limit.
    const backoff = part(
      UMPPartId.NEXT_REQUEST_POLICY,
      NextRequestPolicy.encode({ backoffTimeMs: 40_000 }).finish(),
    );
    fetchMock.mockResolvedValueOnce(
      response(join(...(received ? [beginning] : []), backoff)),
    );
    const operation = acquire();
    const assertion = expect(operation).rejects.toThrow("download_stalled");
    await vi.advanceTimersByTimeAsync(received ? 26_000 : 13_000);
    await assertion;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(retention.bytes).toBe(0);
  },
);

it("rejects an SDK-complete stream with fewer bytes than the selected format", async () => {
  const session = await mocks.resolve();
  session.formats[0].contentLength = String(expected.length + 1);
  fetchMock
    .mockResolvedValueOnce(response(join(beginning, ending)))
    .mockImplementation(async () => response(policy));
  const operation = acquire();
  const assertion = expect(operation).rejects.toThrow("incomplete_download");
  await vi.advanceTimersByTimeAsync(0);
  await assertion;
  expect(retention.bytes).toBe(0);
  expect(mocks.metadata).not.toHaveBeenCalled();
});

it("real SDK completes a stream with no format duration or content length using video-level duration", async () => {
  const session = await mocks.resolve();
  delete session.formats[0].approxDurationMs;
  delete session.formats[0].contentLength;
  session.durationSeconds = 2;
  mocks.resolve.mockResolvedValue(session);
  fetchMock
    .mockResolvedValueOnce(response(join(beginning, ending)))
    .mockImplementation(async () => response(policy));
  const operation = acquire();
  await vi.advanceTimersByTimeAsync(0);
  const result = await operation;
  expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(expected);
  expect(result.progress.download.total_bytes).toBe(expected.length);
  expect(result.progress.download.percent).toBe(100);
});
