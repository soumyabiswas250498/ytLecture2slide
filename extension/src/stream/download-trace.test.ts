import { expect, it, vi } from "vitest";
import { DownloadTrace } from "./download-trace";
import { configureTrace, trace, type TraceEntry } from "./trace";
import { TraceStore } from "./trace-store";
import { FakeRetention as RetainedMedia } from "./testing/fake-retention";
it("aggregates 300,000 read/reservation events and keeps lifecycle/failure evidence in bounded storage", async () => {
  const area = {
    get: vi.fn(async () => ({})),
    set: vi.fn(async () => undefined),
  };
  const store = new TraceStore(area, 5000, 2 * 1024 * 1024);
  const emitted: TraceEntry[] = [];
  configureTrace("offscreen", (entry) => {
    emitted.push(entry);
    store.append(entry);
  });
  trace("session.resolved", { assignment: "job" });
  let now = 0;
  const reporter = new DownloadTrace("job", 300000, () => now);
  const retention = new RetainedMedia(300000);
  for (let i = 0; i < 300000; i++) {
    retention.reserve("job", 1);
    reporter.record(1, retention.bytes);
    if (i % 10000 === 9999) now += 1000;
  }
  reporter.flush(retention.bytes);
  trace("download.failed", { assignment: "job" });
  const result = await store.read();
  expect(
    emitted.filter((e) => e.event === "download.progress").length,
  ).toBeLessThanOrEqual(31);
  expect(
    emitted.some(
      (e) => e.event === "download.chunk" || e.event === "media.reserve",
    ),
  ).toBe(false);
  expect(result.entries[0].event).toBe("session.resolved");
  expect(result.entries.at(-1)?.event).toBe("download.failed");
  expect(
    emitted.filter((e) => e.event === "download.progress").at(-1)?.data,
  ).toMatchObject({ receivedBytes: 300000, chunks: 300000, terminal: true });
  expect(result.dropped).toBe(0);
  retention.releasePartial("job");
});
it("uses independent counters and at most one periodic sample per second per assignment", () => {
  const events: TraceEntry[] = [];
  configureTrace("offscreen", (e) => events.push(e));
  let now = 0;
  const a = new DownloadTrace("a", 100, () => now),
    b = new DownloadTrace("b", null, () => now);
  for (let i = 0; i < 999; i++) {
    a.record(1, 1);
    b.record(2, 2);
  }
  expect(events).toHaveLength(0);
  now = 1000;
  a.record(1, 1000);
  b.record(2, 2000);
  expect(events).toHaveLength(2);
  expect(events[0].data).toMatchObject({
    assignment: "a",
    receivedBytes: 1000,
  });
  expect(events[1].data).toMatchObject({
    assignment: "b",
    receivedBytes: 2000,
  });
});
