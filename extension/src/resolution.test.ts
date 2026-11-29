import { describe, expect, it } from "vitest";
import { assertSupportedResolution } from "./resolution";

describe("supported playback resolutions", () => {
  it.each([360, 480, 720])("accepts %ip playback", (height) => {
    expect(() => assertSupportedResolution(height)).not.toThrow();
  });

  it.each([0, 144, 240, 1080, 1440, 2160, NaN, Infinity])(
    "rejects unsupported playback height %s with actionable guidance",
    (height) => {
      expect(() => assertSupportedResolution(height)).toThrow(
        "Select 360p, 480p or 720p",
      );
    },
  );
});
