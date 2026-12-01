import { expect, it, vi } from "vitest";
import {
  configureTrace,
  formatTrace,
  sanitize,
  trace,
  type TraceEntry,
} from "./trace";
import { TraceStore } from "./trace-store";
function entry(event: string): TraceEntry {
  return {
    at: new Date().toISOString(),
    source: "background",
    event,
    data: { value: 1 },
  };
}
function storage() {
  let data: Record<string, unknown> = {};
  return {
    get: vi.fn(async () => data),
    set: vi.fn(async (next: Record<string, unknown>) => {
      data = { ...data, ...next };
    }),
  } as unknown as Pick<chrome.storage.StorageArea, "get" | "set">;
}
it("redacts nested credentials, signed URLs, raw session bodies and binaries", () => {
  const value = sanitize({
    token: "private-token",
    nested: {
      secret: "private-secret",
      poToken: "private-proof",
      serverAbrStreamingUrl: "private-url",
      payload: "https://host/path?sig=private-signature",
      Authorization: "Bearer private-bearer",
    },
    body: "private-body",
    bytes: new Uint8Array(4),
  });
  expect(JSON.stringify(value)).not.toMatch(/private-/);
  expect(JSON.stringify(value)).toContain('"binaryBytes":4');
});
it("emits full timestamp and context while omitting arbitrary exception messages", () => {
  const sink = vi.fn();
  configureTrace("offscreen", sink);
  trace("test.action", {
    jobId: "job",
    error: new Error("secret upstream content"),
  });
  expect(sink.mock.calls[0][0]).toMatchObject({
    source: "offscreen",
    event: "test.action",
    data: { jobId: "job", error: { kind: "Error" } },
  });
  expect(sink.mock.calls[0][0].at).toMatch(/T.*Z$/);
});
it("persists across logger recreation, caps history and exposes dropped count", async () => {
  const area = storage();
  const store = new TraceStore(area, 2);
  store.append(entry("one"));
  store.append(entry("two"));
  store.append(entry("three"));
  const result = await store.read();
  expect(result.entries.map((item) => item.event)).toEqual(["two", "three"]);
  expect(result.dropped).toBe(1);
  const restored = new TraceStore(area, 2);
  expect((await restored.read()).entries).toEqual(result.entries);
});
it("read-only refresh does not cause recursive storage writes and clear removes history", async () => {
  const area = storage();
  const store = new TraceStore(area);
  store.append(entry("one"));
  await store.read();
  const writes = vi.mocked(area.set).mock.calls.length;
  await store.read();
  await store.read();
  expect(vi.mocked(area.set).mock.calls.length).toBe(writes);
  await store.clear();
  expect(await store.read()).toEqual({ entries: [], dropped: 0 });
});
it("enforces byte limit as well as event count", async () => {
  const store = new TraceStore(storage(), 5000, 400);
  store.append({ ...entry("large"), data: { text: "x".repeat(500) } });
  const result = await store.read();
  expect(result.entries).toHaveLength(0);
  expect(result.dropped).toBe(1);
});

it("formats diagnostic wall-clock time with date, timezone and HH:MM:SS", () => {
  expect(
    formatTrace({ ...entry("test"), at: "2026-11-30T09:00:00.123Z" }),
  ).toContain("2026-11-30 09:00:00 UTC");
});

it("coalesces slow storage writes and preserves the latest bounded diagnostics", async () => {
  let release: (() => void) | undefined;
  const area = storage();
  const original = area.set;
  let first = true;
  area.set = vi.fn(async (state) => {
    if (first) {
      first = false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    await original(state);
  });
  const store = new TraceStore(area, 10, 4000);
  store.append(entry("first"));
  const pending = store.flush();
  await vi.waitFor(() => expect(release).toBeDefined());
  const flushes: Promise<void>[] = [];
  for (let i = 0; i < 200; i++) {
    store.append(entry(`event-${i}`));
    flushes.push(store.flush());
  }
  release!();
  await Promise.all([pending, ...flushes]);
  expect(area.set).toHaveBeenCalledTimes(2);
  const result = await store.read();
  expect(result.entries).toHaveLength(10);
  expect(result.entries.at(-1)?.event).toBe("event-199");
  expect(result.dropped).toBe(191);
});
