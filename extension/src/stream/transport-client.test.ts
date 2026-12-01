import { afterEach, expect, it, vi } from "vitest";
import {
  AcquisitionDiagnostics,
  failureCategory,
  runtimeTransport,
  sabrErrorDetails,
  type TransportBridge,
} from "./transport-client";
import { acquisitionFailure, failureExplanation } from "./failure";
import { sanitize } from "./trace";
const requestId = "00000000-0000-4000-8000-000000000001";
function bridge(): TransportBridge {
  return {
    register: vi.fn(async () => undefined),
    lookup: vi.fn(async () => ({ requestId, status: 200, networkError: null })),
    finish: vi.fn(async () => undefined),
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("retains HTTP 200 and an opaque browser transport failure without changing the backend reason", async () => {
  const transport = bridge();
  vi.mocked(transport.lookup).mockResolvedValue({
    requestId,
    status: null,
    networkError: "net::ERR_QUIC_PROTOCOL_ERROR",
  });
  const diagnostics = new AcquisitionDiagnostics("job:1", transport);
  diagnostics.response(200);
  const detail = await diagnostics.failure(
    new Error("private raw upstream text"),
    "reading_stream",
    70726508,
    new AbortController().signal,
  );
  expect(detail).toMatchObject({
    boundary: "reading_stream",
    receivedBytes: 70726508,
    latestHttpStatus: 200,
    networkError: "net::ERR_QUIC_PROTOCOL_ERROR",
  });
  const failure = acquisitionFailure(
    new Error("private"),
    "stream_acquisition",
    detail,
  );
  expect(failure.reason).toBe("download_network_error");
  expect(failureExplanation(failure)).toContain(
    "backend controls bounded retries",
  );
  expect(failureExplanation(failure)).toContain("net::ERR_QUIC_PROTOCOL_ERROR");
  expect(JSON.stringify(sanitize(failure))).not.toContain("private");
  await diagnostics.finish();
  expect(transport.finish).toHaveBeenCalledWith("job:1");
});
it("waits briefly for a late Chrome terminal event", async () => {
  vi.useFakeTimers();
  const transport = bridge();
  vi.mocked(transport.lookup)
    .mockResolvedValueOnce({ requestId, status: 200, networkError: null })
    .mockResolvedValueOnce({
      requestId,
      status: null,
      networkError: "net::ERR_CONNECTION_RESET",
    });
  const result = new AcquisitionDiagnostics("job", transport).failure(
    new TypeError("Failed to fetch"),
    "reading_stream",
    10,
    new AbortController().signal,
  );
  await vi.advanceTimersByTimeAsync(250);
  expect((await result).networkError).toBe("net::ERR_CONNECTION_RESET");
});
it("does not wait or query transport evidence for an intentional cancellation", async () => {
  const transport = bridge();
  const signal = AbortSignal.abort();
  const result = await new AcquisitionDiagnostics("job", transport).failure(
    new Error("aborted"),
    "reading_stream",
    10,
    signal,
  );
  expect(transport.lookup).not.toHaveBeenCalled();
  expect(result.networkError).toBeNull();
});
it("remains useful without a background registry after suspension/restart", async () => {
  const transport = bridge();
  vi.mocked(transport.register).mockRejectedValue(
    new Error("private transport error"),
  );
  const diagnostics = new AcquisitionDiagnostics("job", transport);
  await diagnostics.register(
    requestId,
    "https://r.googlevideo.com/videoplayback?sig=private",
    "POST",
  );
  const result = await diagnostics.failure(
    new Error("private"),
    "reading_stream",
    10,
    new AbortController().signal,
  );
  expect(result).toMatchObject({
    category: "unexpected_error",
    networkError: null,
    receivedBytes: 10,
  });
  expect(transport.lookup).not.toHaveBeenCalled();
});
it.each([
  ["Received empty response from server.", "empty_response"],
  ["Unexpected content type from server: private", "unexpected_content_type"],
  ["SABR Error: private", "sabr_protocol_error"],
  ["No valid parts received from server.", "invalid_protocol_response"],
  ["incomplete_download", "application_error"],
  ["unknown private message", "unexpected_error"],
])(
  "maps known SDK/application messages to fixed diagnostic labels",
  (message, category) => {
    expect(failureCategory(new Error(message))).toBe(category);
  },
);
it("bounds a missing service-worker response and never stores a signed URL in the result", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("chrome", {
    runtime: { sendMessage: vi.fn(() => new Promise(() => undefined)) },
  });
  const pending = runtimeTransport.register({
    assignment: "job",
    requestId,
    url: "https://r.googlevideo.com/videoplayback?sig=private",
    method: "POST",
  });
  const assertion = expect(pending).rejects.toThrow(
    "Diagnostic bridge unavailable",
  );
  await vi.advanceTimersByTimeAsync(500);
  await assertion;
});
it("does not attribute an earlier response status to a later request that received no headers", async () => {
  const transport = bridge();
  const diagnostics = new AcquisitionDiagnostics("job", transport);
  diagnostics.response(200);
  await diagnostics.register(
    requestId,
    "https://r.googlevideo.com/videoplayback",
    "POST",
  );
  const result = await diagnostics.failure(
    new Error("incomplete_download"),
    "reading_stream",
    10,
    new AbortController().signal,
  );
  expect(result.latestHttpStatus).toBeNull();
});

it("preserves safe SABR identifiers in diagnostics and the visible explanation", async () => {
  const transport = bridge();
  vi.mocked(transport.lookup).mockResolvedValue({
    requestId,
    status: null,
    networkError: "net::ERR_FAILED",
  });
  const error = new Error("SABR Error: sabr.no_audio_selected - 2");
  const detail = await new AcquisitionDiagnostics("job", transport).failure(
    error,
    "reading_stream",
    40,
    new AbortController().signal,
  );
  expect(detail.sabrError).toEqual({ type: "sabr.no_audio_selected", code: 2 });
  expect(sanitize(detail)).toMatchObject({ sabrError: detail.sabrError });
  expect(
    failureExplanation(acquisitionFailure(error, "stream_acquisition", detail)),
  ).toContain("SABR: sabr.no_audio_selected (code 2)");
});

it.each([
  "SABR Error: https://private/?token=secret - 2",
  "SABR Error: sabr.test token=secret - 2",
  "SABR Error: sabr.test - 2\nCookie: secret",
  `SABR Error: ${"x".repeat(97)} - 2`,
  "SABR Error: sabr.test - 99999999999999999999",
  "arbitrary secret",
])("omits malformed or potentially sensitive SABR details: %s", (message) => {
  expect(sabrErrorDetails(new Error(message))).toBeUndefined();
});

it("ignores a transport result belonging to an earlier segment request", async () => {
  const transport = bridge();
  vi.mocked(transport.lookup).mockResolvedValue({
    requestId,
    status: null,
    networkError: "net::ERR_QUIC_PROTOCOL_ERROR",
  });
  const diagnostics = new AcquisitionDiagnostics("job", transport);
  await diagnostics.register(
    "00000000-0000-4000-8000-000000000002",
    "https://r.googlevideo.com/videoplayback",
    "POST",
  );
  const detail = await diagnostics.failure(
    new Error("SABR Error: sabr.test - 2"),
    "reading_stream",
    10,
    new AbortController().signal,
  );
  expect(detail.networkError).toBeNull();
  expect(detail.requestId).toBeNull();
  expect(detail.sabrError).toEqual({ type: "sabr.test", code: 2 });
});
