import { expect, it } from "vitest";
import { acquisitionFailure } from "./failure";
it("preserves worker disconnection and phase without leaking upstream content", () => {
  const failure = acquisitionFailure(
    new Error("worker_disconnected"),
    "session_registration",
  );
  expect(failure.reason).toBe("worker_disconnected");
  expect(failure.phase).toBe("session_registration");
});
it("exposes safe error kind instead of secret upstream message", () => {
  const failure = acquisitionFailure(
    new TypeError("fetch failed https://private/?token=secret"),
    "watch_page_fetch",
  );
  expect(failure.reason).toBe("download_network_error");
  expect(failure.kind).toBe("TypeError");
  expect(failure.message).not.toContain("secret");
  expect(acquisitionFailure(failure, "stream_acquisition")).toBe(failure);
});
