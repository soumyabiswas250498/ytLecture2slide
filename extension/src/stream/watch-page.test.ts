import { beforeEach, expect, it, vi } from "vitest";
import { fetchWatchInfo } from "./watch-page";
const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
it("reuses POC service-worker credentialed watch fetch and parser", async () => {
  fetchMock.mockResolvedValue(
    new Response(
      'var ytInitialPlayerResponse = {"playabilityStatus":{"status":"OK"},"streamingData":{"adaptiveFormats":[{"itag":135,"mimeType":"video/mp4","height":480}]}};</script>',
    ),
  );
  const signal = new AbortController().signal;
  const result = await fetchWatchInfo("KJ0OdCpIcZ4", signal);
  expect(result.info?.adaptiveFormats[0].height).toBe(480);
  expect(fetchMock).toHaveBeenCalledWith(
    "https://www.youtube.com/watch?v=KJ0OdCpIcZ4&app=desktop",
    { credentials: "include", signal },
  );
});
it("returns fixed network diagnostics without signed URLs", async () => {
  fetchMock.mockRejectedValue(new TypeError("private URL?token=secret"));
  const result = await fetchWatchInfo(
    "KJ0OdCpIcZ4",
    new AbortController().signal,
  );
  expect(result).toEqual({
    error: "download_network_error",
    phase: "watch_page_fetch",
  });
  expect(JSON.stringify(result)).not.toContain("secret");
});
it("rejects protected metadata instead of starting acquisition", async () => {
  fetchMock.mockResolvedValue(
    new Response(
      'var ytInitialPlayerResponse = {"streamingData":{"drmFamilies":["DRM"]}};</script>',
    ),
  );
  expect(
    await fetchWatchInfo("KJ0OdCpIcZ4", new AbortController().signal),
  ).toEqual({ error: "protected_content", phase: "watch_page_parse" });
});
