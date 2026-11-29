import { beforeEach, describe, expect, it, vi } from "vitest";

const storageData: Record<string, unknown> = {
  config: {
    token: "a".repeat(43),
    installationId: "35262052-eef7-4a73-b47d-d3913b38a633",
  },
};
const listeners: Array<
  (raw: unknown, sender: unknown, respond: (res: unknown) => void) => unknown
> = [];

vi.stubGlobal("__BACKEND_ORIGIN__", "http://127.0.0.1:8000");
vi.stubGlobal(
  "fetch",
  vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        worker: {
          installation_id: "35262052-eef7-4a73-b47d-d3913b38a633",
          worker_id: "worker-1",
          assigned_job_id: null,
          status: "idle",
          last_heartbeat_at: 1,
          lease_expires_at: null,
          assignment_generation: 0,
          last_error: null,
        },
        heartbeat_interval_seconds: 10,
        lease_timeout_seconds: 45,
      }),
      { headers: { "Content-Type": "application/json" } },
    ),
  ),
);

vi.stubGlobal("chrome", {
  storage: {
    local: {
      setAccessLevel: vi.fn().mockResolvedValue(undefined),
      get: vi.fn((key: string) => Promise.resolve({ [key]: storageData[key] })),
      set: vi.fn((obj: Record<string, unknown>) => {
        Object.assign(storageData, obj);
        return Promise.resolve();
      }),
    },
  },
  runtime: {
    id: "ext-id",
    getURL: (path: string) => `chrome-extension://ext-id/${path}`,
    onMessage: {
      addListener: vi.fn((fn) => listeners.push(fn)),
    },
  },
  tabs: {
    onRemoved: { addListener: vi.fn() },
    onUpdated: { addListener: vi.fn() },
  },
});

const { classifyFailureReason } = await import("./worker");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("worker failure classification and pool", () => {
  it("classifies intervention, transient, and permanent errors", () => {
    expect(classifyFailureReason("Consent dialog detected")).toBe(
      "consent_dialog",
    );
    expect(classifyFailureReason("Sign in required")).toBe("auth_required");
    expect(classifyFailureReason("Canvas is tainted")).toBe(
      "protected_content",
    );
    expect(classifyFailureReason("Rendered frame is stale")).toBe(
      "stale_frame",
    );
    expect(classifyFailureReason("Frame rendering timed out")).toBe(
      "seek_timeout",
    );
    expect(classifyFailureReason("Not seekable yet; buffer")).toBe(
      "buffering_timeout",
    );
    expect(classifyFailureReason("Network disconnected")).toBe(
      "upload_interrupted",
    );
    expect(classifyFailureReason("Unsupported video resolution")).toBe(
      "unsupported_playback",
    );
  });

  it("rejects unconfirmed start and spawns 4 independent worker slots when authorized", async () => {
    const handler = listeners[0];
    expect(handler).toBeDefined();
    const sender = {
      id: "ext-id",
      url: "chrome-extension://ext-id/popup.html",
    };

    const unauth = await new Promise<{ ok: boolean; error?: string }>((res) => {
      handler(
        { target: "worker", action: "start", authorized: false },
        sender,
        res as (r: unknown) => void,
      );
    });
    expect(unauth.ok).toBe(false);
    expect(unauth.error).toContain("Confirm permission");

    const started = await new Promise<{
      ok: boolean;
      data?: {
        running: boolean;
        concurrency: number;
        workers: Array<{ workerId: string }>;
      };
    }>((res) => {
      handler(
        { target: "worker", action: "start", authorized: true, concurrency: 4 },
        sender,
        res as (r: unknown) => void,
      );
    });
    expect(started.ok).toBe(true);
    expect(started.data?.running).toBe(true);
    expect(started.data?.concurrency).toBe(4);
    expect(started.data?.workers.map((w) => w.workerId)).toEqual([
      "worker-1",
      "worker-2",
      "worker-3",
      "worker-4",
    ]);

    const stopped = await new Promise<{
      ok: boolean;
      data?: { running: boolean };
    }>((res) => {
      handler(
        { target: "worker", action: "stop" },
        sender,
        res as (r: unknown) => void,
      );
    });
    expect(stopped.ok).toBe(true);
    expect(stopped.data?.running).toBe(false);
  });
});
