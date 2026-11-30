import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { sha256 } from "./sha256";
it.each([0, 1, 3, 55, 56, 63, 64, 65, 1024 * 1024, 1024 * 1024 + 59])(
  "matches platform SHA-256 at padding and slice boundary %i",
  async (size) => {
    const bytes = new Uint8Array(size).map((_, i) => i % 251);
    expect(await sha256(new Blob([bytes]), new AbortController().signal)).toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
  },
);
it("stops hashing on cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(sha256(new Blob(["test"]), controller.signal)).rejects.toThrow();
});
