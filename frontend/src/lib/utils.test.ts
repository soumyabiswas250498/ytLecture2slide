import { expect, it } from "vitest";
import { formatDuration, formatISTDateTime } from "./utils";
it.each([
  [60, "00:01:00"],
  [3216, "00:53:36"],
  [4800, "01:20:00"],
  [90000, "25:00:00"],
  [0, "00:00:00"],
  [-1, "00:00:00"],
  [null, "—"],
  [NaN, "—"],
])("formats %s as %s", (value, expected) =>
  expect(formatDuration(value as number | null)).toBe(expected),
);
it("keeps a date and 24-hour wall clock with seconds", () =>
  expect(formatISTDateTime("2026-11-30T12:30:01Z")).toContain("18:00:01"));
