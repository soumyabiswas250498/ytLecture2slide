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
      'var ytInitialPlayerResponse = {"videoDetails":{"videoId":"KJ0OdCpIcZ4"},"playabilityStatus":{"status":"OK"},"streamingData":{"adaptiveFormats":[{"itag":135,"mimeType":"video/mp4","height":480}]}};</script>',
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

function playerResponse(details: Record<string, unknown>, extra = {}) {
  fetchMock.mockResolvedValue(
    new Response(
      `var ytInitialPlayerResponse = ${JSON.stringify({
        videoDetails: { videoId: "KJ0OdCpIcZ4", ...details },
        playabilityStatus: { status: "OK" },
        streamingData: { adaptiveFormats: [] },
        ...extra,
      })};</script>`,
    ),
  );
}
it.each([
  [{ isLive: true }, "video_live"],
  [{ isUpcoming: true }, "video_upcoming"],
  [{ isPostLiveDvr: true, lengthSeconds: "3000" }, "recording_processing"],
])(
  "defers explicit broadcast state %j before playback rejection",
  async (details, reason) => {
    playerResponse(details, {
      playabilityStatus: { status: "LIVE_STREAM_OFFLINE" },
    });
    expect(
      await fetchWatchInfo("KJ0OdCpIcZ4", new AbortController().signal),
    ).toMatchObject({ error: reason, phase: "watch_page_parse" });
  },
);
it("accepts completed livestream origin and retains fresh duration and end time", async () => {
  playerResponse(
    { isLiveContent: true, lengthSeconds: "3112" },
    {
      microformat: {
        playerMicroformatRenderer: {
          liveBroadcastDetails: {
            isLiveNow: false,
            startTimestamp: "2026-11-30T10:00:00Z",
            endTimestamp: "2026-11-30T11:00:00Z",
          },
        },
      },
    },
  );
  expect(
    (await fetchWatchInfo("KJ0OdCpIcZ4", new AbortController().signal)).info,
  ).toMatchObject({
    durationSeconds: 3112,
    isLiveContent: true,
    isLive: false,
    broadcastEnd: "2026-11-30T11:00:00Z",
  });
});
it("detects a live broadcast from microformat even without videoDetails.isLive", async () => {
  playerResponse(
    {},
    {
      microformat: {
        playerMicroformatRenderer: {
          liveBroadcastDetails: { isLiveNow: true },
        },
      },
    },
  );
  expect(
    await fetchWatchInfo("KJ0OdCpIcZ4", new AbortController().signal),
  ).toMatchObject({ error: "video_live" });
});
it.each(["other000001", undefined])(
  "rejects mismatched or absent video identity %s",
  async (videoId) => {
    playerResponse({ videoId });
    expect(
      await fetchWatchInfo("KJ0OdCpIcZ4", new AbortController().signal),
    ).toMatchObject({ error: "video_metadata_mismatch" });
  },
);
it.each(["NaN", "Infinity", "0", "-1", "invalid", null])(
  "treats invalid duration %s as unavailable",
  async (lengthSeconds) => {
    playerResponse({ lengthSeconds });
    expect(
      (await fetchWatchInfo("KJ0OdCpIcZ4", new AbortController().signal)).info
        ?.durationSeconds,
    ).toBeNull();
  },
);
it("preserves authentication errors even when no video identity is supplied", async () => {
  playerResponse(
    { videoId: undefined },
    { playabilityStatus: { status: "LOGIN_REQUIRED" } },
  );
  expect(
    await fetchWatchInfo("KJ0OdCpIcZ4", new AbortController().signal),
  ).toMatchObject({ error: "auth_required" });
});
