import { describe, expect, it } from "vitest";
import {
  assertPreparedResolution,
  parseQualityLabel,
  selectTargetQualityHeight,
} from "./resolution";

describe("automatic video quality selection and verification", () => {
  it("parses manual and automatic YouTube quality labels", () => {
    expect(parseQualityLabel("480p")).toEqual({ height: 480, isAuto: false });
    expect(parseQualityLabel("480p60")).toEqual({ height: 480, isAuto: false });
    expect(parseQualityLabel("1080p HD")).toEqual({
      height: 1080,
      isAuto: false,
    });
    expect(parseQualityLabel("360p")).toEqual({ height: 360, isAuto: false });
    expect(parseQualityLabel("Auto (480p)")).toEqual({
      height: 480,
      isAuto: true,
    });
    expect(parseQualityLabel("Auto")).toEqual({ height: 0, isAuto: true });
    expect(parseQualityLabel("Playback speed")).toBeNull();
    expect(parseQualityLabel("")).toBeNull();
  });

  it("prefers 480p and falls back to 360p when 480p is unavailable", () => {
    expect(selectTargetQualityHeight([1080, 720, 480, 360, 240])).toBe(480);
    expect(selectTargetQualityHeight([480])).toBe(480);
    expect(selectTargetQualityHeight([1080, 720, 360, 240])).toBe(360);
    expect(selectTargetQualityHeight([360, 240, 144])).toBe(360);
    expect(selectTargetQualityHeight([240, 144])).toBeNull();
    expect(selectTargetQualityHeight([])).toBeNull();
  });

  it("verifies decoded resolution matches the selected target without upscaling", () => {
    expect(() => assertPreparedResolution(480, 480)).not.toThrow();
    expect(() => assertPreparedResolution(360, 360)).not.toThrow();
    expect(() => assertPreparedResolution(1080, 480)).toThrow(
      "expected 480p, got 1080p",
    );
    expect(() => assertPreparedResolution(360, 480)).toThrow(
      "expected 480p, got 360p",
    );
    expect(() => assertPreparedResolution(0, 360)).toThrow(
      "expected 360p, got 0p",
    );
    expect(() => assertPreparedResolution(NaN, 480)).toThrow(
      "expected 480p, got NaNp",
    );
  });

  it.each([0, 144, 240, 720, 1080, 1440, 2160, NaN, Infinity])(
    "rejects unsupported prepared height %s",
    (height) => {
      expect(() => assertPreparedResolution(height, 480)).toThrow(
        "Video resolution mismatch",
      );
    },
  );
});
