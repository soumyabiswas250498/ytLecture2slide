import { expect, it } from "vitest";
import { resolveDurationMs } from "./readiness";
const selected = { itag: 135, mimeType: "video/mp4", approxDurationMs: "1000" };
it("prefers selected duration over other formats and video-level duration", () => {
  expect(
    resolveDurationMs(selected, [{ ...selected, approxDurationMs: "2000" }], 3),
  ).toBe(1000);
});
it.each([undefined, "", "0", "-1", "Infinity", "NaN", "bad"])(
  "rejects invalid stream duration %s and uses video seconds",
  (value) => {
    expect(
      resolveDurationMs({ ...selected, approxDurationMs: value }, [], 3),
    ).toBe(3000);
  },
);
it("never accepts overflowed or nonpositive video duration", () => {
  expect(
    resolveDurationMs(
      { ...selected, approxDurationMs: undefined },
      [],
      Number.MAX_VALUE,
    ),
  ).toBeNull();
  expect(
    resolveDurationMs({ ...selected, approxDurationMs: undefined }, [], -1),
  ).toBeNull();
});
