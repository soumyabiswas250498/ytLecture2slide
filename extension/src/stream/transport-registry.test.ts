import { expect, it } from "vitest";
import {
  TransportRegistry,
  TRANSPORT_LIMIT,
  TRANSPORT_TTL_MS,
} from "./transport-registry";
import { safeNetworkError } from "./transport-contracts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const descriptor = (
  n: number,
  url = `https://r.googlevideo.com/videoplayback?sig=private-${n}`,
) => ({
  assignment: `job-${n}:generation-1`,
  requestId: id(n),
  url,
  method: "POST" as const,
});
const request = (n: number) => ({
  requestId: `chrome-${n}`,
  url: descriptor(n).url,
  method: "POST",
  documentId: "offscreen",
  tabId: -1,
  frameId: 0,
});
it("correlates four independent downloads and returns safe terminal evidence without signed URLs", () => {
  const registry = new TransportRegistry();
  for (let n = 1; n <= 4; n++) {
    registry.register(descriptor(n), "offscreen");
    registry.observe(request(n));
  }
  registry.complete(
    "chrome-2",
    null,
    "net::ERR_QUIC_PROTOCOL_ERROR.QUIC_TOO_MANY_RTOS",
  );
  registry.complete("chrome-3", 200);
  expect(registry.lookup(descriptor(2).assignment)).toEqual({
    requestId: id(2),
    status: null,
    networkError: "net::ERR_QUIC_PROTOCOL_ERROR.QUIC_TOO_MANY_RTOS",
  });
  expect(registry.lookup(descriptor(1).assignment)?.networkError).toBeNull();
  expect(registry.lookup(descriptor(3).assignment)?.status).toBe(200);
  expect(
    JSON.stringify(registry.lookup(descriptor(2).assignment)),
  ).not.toContain("private");
  registry.finish(descriptor(2).assignment);
  expect(registry.lookup(descriptor(2).assignment)).toBeNull();
  expect(registry.size).toBe(3);
});
it.each([
  { tabId: 1 },
  { frameId: 2 },
  { documentId: "personal-document" },
  { documentId: undefined },
])("does not associate unrelated or unproven requests %j", (change) => {
  const registry = new TransportRegistry();
  registry.register(descriptor(1), "offscreen");
  registry.observe({ ...request(1), ...change });
  expect(registry.complete("chrome-1", null, "net::ERR_FAILED")).toBeNull();
});
it("leaves indistinguishable descriptors unassociated rather than guessing a worker", () => {
  const registry = new TransportRegistry();
  registry.register(descriptor(1), "offscreen");
  registry.register(descriptor(2, descriptor(1).url), "offscreen");
  registry.observe(request(1));
  expect(registry.complete("chrome-1", null, "net::ERR_FAILED")).toBeNull();
  expect(registry.lookup(descriptor(1).assignment)?.networkError).toBeNull();
});
it("keeps browser request identity across redirects", () => {
  const registry = new TransportRegistry();
  registry.register(descriptor(1), "offscreen");
  registry.observe(request(1));
  registry.observe({
    ...request(1),
    url: "https://other.googlevideo.com/videoplayback?sig=private",
  });
  expect(registry.complete("chrome-1", 200)?.requestId).toBe(id(1));
});
it("bounds registry memory, expires descriptors and clears on disconnect", () => {
  let now = 0;
  const registry = new TransportRegistry(() => now);
  for (let n = 0; n < TRANSPORT_LIMIT + 10; n++)
    registry.register(descriptor(n), "offscreen");
  expect(registry.size).toBe(TRANSPORT_LIMIT);
  expect(registry.lookup(descriptor(0).assignment)).toBeNull();
  now = TRANSPORT_TTL_MS;
  expect(registry.size).toBe(0);
  registry.register(descriptor(1), "offscreen");
  registry.clear();
  expect(registry.size).toBe(0);
});
it.each([
  "https://googlevideo.com.evil.test/videoplayback",
  "http://r.googlevideo.com/videoplayback",
  "https://user:secret@r.googlevideo.com/videoplayback",
  "https://r.googlevideo.com/not-media",
])("rejects descriptor outside the media boundary: %s", (url) => {
  expect(() =>
    new TransportRegistry().register(descriptor(1, url), "offscreen"),
  ).toThrow("Invalid transport descriptor");
});
it("bounds opaque diagnostic descriptions without exposing arbitrary browser text", () => {
  expect(safeNetworkError("net::ERR_CONNECTION_RESET")).toBe(
    "net::ERR_CONNECTION_RESET",
  );
  expect(safeNetworkError("Error https://host/?sig=private")).toBe(
    "unavailable",
  );
});

it("returns the latest request instead of a recovered earlier QUIC failure", () => {
  const registry = new TransportRegistry();
  const assignment = "same-acquisition";
  registry.register({ ...descriptor(1), assignment }, "offscreen");
  registry.observe(request(1));
  registry.complete("chrome-1", null, "net::ERR_QUIC_PROTOCOL_ERROR");
  registry.register({ ...descriptor(2), assignment }, "offscreen");
  registry.observe(request(2));
  registry.complete("chrome-2", 200);
  expect(registry.lookup(assignment)).toEqual({
    requestId: id(2),
    status: 200,
    networkError: null,
  });
});

it.each([false, true])(
  "correlates immediate requests before registration (terminal first: %s)",
  (terminalFirst) => {
    const registry = new TransportRegistry();
    registry.observe(request(1));
    if (terminalFirst)
      registry.complete("chrome-1", null, "net::ERR_CONNECTION_RESET");
    registry.register(descriptor(1), "offscreen");
    if (!terminalFirst)
      registry.complete("chrome-1", null, "net::ERR_CONNECTION_RESET");
    expect(registry.lookup(descriptor(1).assignment)).toEqual({
      requestId: id(1),
      status: null,
      networkError: "net::ERR_CONNECTION_RESET",
    });
  },
);

it("expires early observations and refuses ambiguous or unrelated late matches", () => {
  let now = 0;
  const registry = new TransportRegistry(() => now);
  registry.observe(request(1));
  now = 5000;
  registry.register(descriptor(1), "offscreen");
  expect(registry.complete("chrome-1", 200)).toBeNull();
  registry.observe(request(2));
  registry.observe({ ...request(2), requestId: "duplicate" });
  registry.register(descriptor(2), "offscreen");
  expect(registry.complete("chrome-2", 200)).toBeNull();
  registry.observe({ ...request(3), documentId: "different-document" });
  registry.register(descriptor(3), "offscreen");
  expect(registry.complete("chrome-3", 200)).toBeNull();
});

it("bounds early observations and clears them on disconnect", () => {
  const registry = new TransportRegistry();
  for (let n = 0; n < TRANSPORT_LIMIT + 1; n++) registry.observe(request(n));
  registry.register(descriptor(0), "offscreen");
  expect(registry.complete("chrome-0", 200)).toBeNull();
  registry.clear();
  registry.register(descriptor(1), "offscreen");
  expect(registry.complete("chrome-1", 200)).toBeNull();
});

it("ignores a late registration after acquisition cleanup", () => {
  const registry = new TransportRegistry();
  registry.finish(descriptor(1).assignment);
  registry.observe(request(1));
  registry.register(descriptor(1), "offscreen");
  expect(registry.lookup(descriptor(1).assignment)).toBeNull();
  expect(registry.size).toBe(0);
});
