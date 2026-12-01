import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: vi.fn().mockResolvedValue({
          config: {
            token: "a".repeat(43),
            installationId: "35262052-eef7-4a73-b47d-d3913b38a633",
          },
        }),
      },
    },
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
describe("backend boundary", () => {
  it("sends bearer auth, omits browser credentials and rejects redirects", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: "ready" }), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    await api("/health");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/capture/health"),
      expect.objectContaining({
        headers: { Authorization: `Bearer ${"a".repeat(43)}` },
        credentials: "omit",
        redirect: "error",
      }),
    );
  });
  it.each([
    [401, false],
    [422, false],
    [429, true],
    [503, true],
  ] as const)("classifies HTTP %d", async (status, retryable) => {
    fetchMock.mockResolvedValue(
      new Response("private server error", { status }),
    );
    await expect(api("/health")).rejects.toMatchObject({ retryable });
    await expect(api("/health")).rejects.not.toThrow("private server error");
  });
  it("fails on disconnection", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network disconnected"));
    await expect(api("/health")).rejects.toThrow("Network disconnected");
  });
});

describe("actionable backend conflicts", () => {
  it("shows validated capture conflict details and preserves HTTP status", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "capture_error",
            message: "Finish or cancel the existing capture job first",
          },
        }),
        { status: 409 },
      ),
    );
    await expect(api("/jobs")).rejects.toMatchObject({
      message: "Finish or cancel the existing capture job first",
      status: 409,
      retryable: false,
    });
  });
  it("does not expose internal server error details", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: "internal_error", message: "private server details" },
        }),
        { status: 500 },
      ),
    );
    await expect(api("/jobs")).rejects.not.toThrow("private server details");
  });
});

it("uses the same installation authentication on stream startup without cookies", async () => {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ job: null })));
  await api("/workers/worker-1/claim", { method: "POST" }, "stream");
  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining("/api/v1/stream/workers/worker-1/claim"),
    expect.objectContaining({
      headers: { Authorization: `Bearer ${"a".repeat(43)}` },
      credentials: "omit",
      redirect: "error",
    }),
  );
});

it("supports offscreen authenticated fetches with only the runtime-provided context", async () => {
  const { configureApiContext } = await import("./api");
  vi.stubGlobal("chrome", { runtime: {} });
  configureApiContext({
    backendOrigin: "http://127.0.0.1:8080",
    config: {
      token: "a".repeat(43),
      installationId: "35262052-eef7-4a73-b47d-d3913b38a633",
    },
  });
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ job: null })));
  try {
    await api("/workers/worker-1/claim", { method: "POST" }, "stream");
  } finally {
    configureApiContext(null);
  }
  expect(fetchMock).toHaveBeenCalledWith(
    "http://127.0.0.1:8080/api/v1/stream/workers/worker-1/claim",
    expect.objectContaining({ credentials: "omit" }),
  );
});

it("traces backend requests and responses with correlation IDs and redacted credentials", async () => {
  const { configureTrace } = await import("./stream/trace");
  const sink = vi.fn();
  configureTrace("offscreen", sink);
  fetchMock.mockResolvedValue(
    new Response(
      JSON.stringify({
        job: null,
        reason: "queue_paused",
        token: "private-response-token",
      }),
    ),
  );
  await api(
    "/workers/worker-1/claim",
    {
      method: "POST",
      body: JSON.stringify({
        secret: "private-request-secret",
        assignment_generation: 1,
      }),
    },
    "stream",
  );
  const events = sink.mock.calls.map(([entry]) => entry);
  expect(events.map((entry) => entry.event)).toEqual([
    "backend.request",
    "backend.response",
  ]);
  expect(events[0].data.requestId).toBe(events[1].data.requestId);
  expect(events[1].data.payload.reason).toBe("queue_paused");
  expect(JSON.stringify(events)).not.toContain("private-");
});

it.each([
  "/../admin/session",
  "/workers/../../jobs",
  "/workers\\claim",
  "https://evil.example/api",
  "/workers#fragment",
])("rejects unsafe worker path %s before sending credentials", async (path) => {
  await expect(api(path)).rejects.toThrow("Invalid worker API path");
  expect(fetchMock).not.toHaveBeenCalled();
});
it("rejects untrusted offscreen backend origins", async () => {
  const { configureApiContext } = await import("./api");
  expect(() =>
    configureApiContext({
      backendOrigin: "http://public.example",
      config: {
        token: "a".repeat(43),
        installationId: "35262052-eef7-4a73-b47d-d3913b38a633",
      },
    }),
  ).toThrow();
  configureApiContext(null);
});
