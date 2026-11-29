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
      new Response(JSON.stringify({ status: "connected" }), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    await api("/health");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/capture-poc/health"),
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
