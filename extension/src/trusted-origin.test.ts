import { expect, it } from "vitest";
import { isPrivateLanHost, normalizeBackendOrigin } from "./contracts";
it.each(["10.0.0.1", "192.168.1.20", "172.16.0.1", "172.31.255.254"])(
  "recognizes private IPv4 host %s",
  (host) => expect(isPrivateLanHost(host)).toBe(true),
);
it.each([
  "172.15.0.1",
  "172.32.0.1",
  "8.8.8.8",
  "192.168.1.999",
  "evil.example",
])("rejects public or invalid LAN host %s", (host) =>
  expect(isPrivateLanHost(host)).toBe(false),
);
it.each([
  "http://192.168.1.20",
  "https://user:secret@example.com",
  "https://example.com/path",
  "https://example.com?target=bad",
])("rejects unsafe backend URL %s", (url) =>
  expect(() => normalizeBackendOrigin(url)).toThrow(),
);
