import { describe, expect, it } from "vitest";
import {
  objectFitFrame,
  isSafeVideoTransform,
  fitPreservesFrame,
} from "./geometry";
import { lectureId, poolStatusSchema } from "./contracts";

describe("full-frame layout", () => {
  it("accounts for letterboxing and pillarboxing", () => {
    expect(
      objectFitFrame({ x: 0, y: 0, width: 1000, height: 1000 }, 1600, 900),
    ).toEqual({ x: 0, y: 218.75, width: 1000, height: 562.5 });
    expect(
      objectFitFrame({ x: 0, y: 0, width: 1600, height: 900 }, 400, 300),
    ).toEqual({ x: 200, y: 0, width: 1200, height: 900 });
  });
});
describe("capture origin boundary", () => {
  it("accepts YouTube watch pages", () =>
    expect(lectureId("https://www.youtube.com/watch?v=KJ0OdCpIcZ4")).toBe(
      "KJ0OdCpIcZ4",
    ));
  it.each([
    "https://accounts.google.com/",
    "https://www.youtube.com.evil.test/watch?v=KJ0OdCpIcZ4",
    "https://www.youtube.com/feed/history",
    "https://www.youtube.com/watch?v=../secret",
  ])("rejects unrelated pages: %s", (url) =>
    expect(() => lectureId(url)).toThrow(),
  );
  it("rejects corrupted persisted state", () =>
    expect(
      poolStatusSchema.safeParse({ running: "yes", concurrency: 9 }).success,
    ).toBe(false));
});

describe("standard player layout regression", () => {
  it("accepts identity and uniform positive transforms", () => {
    expect(isSafeVideoTransform({ a: 1, b: 0, c: 0, d: 1, is2D: true })).toBe(
      true,
    );
    expect(
      isSafeVideoTransform({ a: 1.5, b: 0, c: 0, d: 1.5, is2D: true }),
    ).toBe(true);
  });
  it.each([
    { a: -1, b: 0, c: 0, d: 1, is2D: true },
    { a: 1, b: 1, c: 0, d: 1, is2D: true },
    { a: 1, b: 0, c: 0, d: 2, is2D: true },
  ])("rejects mirroring, skew and distortion %o", (matrix) =>
    expect(isSafeVideoTransform(matrix)).toBe(false),
  );
  it("accepts cover only when no part of the frame is clipped", () => {
    expect(fitPreservesFrame("cover", 16 / 9, 16 / 9)).toBe(true);
    expect(fitPreservesFrame("cover", 4 / 3, 16 / 9)).toBe(false);
    expect(fitPreservesFrame("fill", 4 / 3, 16 / 9)).toBe(false);
    expect(fitPreservesFrame("contain", 4 / 3, 16 / 9)).toBe(true);
  });
});
