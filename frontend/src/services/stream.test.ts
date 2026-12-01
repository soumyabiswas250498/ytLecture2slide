import { afterEach, expect, it, vi } from "vitest";
import { captureJobSchema } from "./capture";
import { recaptureLecture } from "./stream";
import { streamFixture } from "@/test/stream-fixture";

afterEach(() => vi.unstubAllGlobals());

const historical = captureJobSchema.parse({
  id: "historical",
  video_db_id: null,
  request: { title: "Saved lecture", video_id: "fixture0001", duration: 120 },
  status: "completed",
  message: null,
  timestamps: [0, 60],
  captured: [0, 60],
  missing_timestamps: [],
  progress_percent: 100,
  assigned_installation_id: null,
  assigned_worker_id: null,
  pdf_size: 1,
  created_at: 1,
  updated_at: 2,
  retry_states: [],
});

it("recaptures historical lectures through the stream queue with their saved schedule", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ created: [streamFixture], skipped: [] })),
    );
  vi.stubGlobal("fetch", fetchMock);
  await recaptureLecture(historical);
  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining("/stream/dashboard/queue"),
    expect.objectContaining({
      method: "POST",
      credentials: "include",
      body: JSON.stringify({
        videos: [
          {
            youtube_video_id: "fixture0001",
            title: "Saved lecture",
            duration: 120,
            timestamps: [0, 60],
          },
        ],
        regenerate: true,
      }),
    }),
  );
});

it("reports a skipped recapture without claiming success", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          created: [],
          skipped: [
            { identifier: "fixture0001", reason: "duplicate_unfinished_job" },
          ],
        }),
      ),
    ),
  );
  await expect(recaptureLecture(historical)).rejects.toThrow(
    "duplicate_unfinished_job",
  );
});
