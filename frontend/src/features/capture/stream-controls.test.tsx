import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { streamFixture } from "@/test/stream-fixture";
import {
  streamActions,
  streamStatuses,
  controlStream,
  recaptureStream,
} from "@/services/stream";
import { StreamProgress, StreamActions } from "./stream-controls";
vi.mock("@/services/stream", async (original) => ({
  ...(await original<typeof import("@/services/stream")>()),
  controlStream: vi.fn(),
  recaptureStream: vi.fn(),
}));
it.each(streamStatuses)(
  "renders authoritative %s lifecycle and applicable controls",
  (status) => {
    const job = { ...streamFixture, status };
    render(<StreamProgress job={job} detailed />);
    expect(screen.getByText(status.replaceAll("_", " "))).toBeInTheDocument();
    if (["completed", "cancelled"].includes(status))
      expect(streamActions(job)).toEqual([]);
    else if (status === "failed")
      expect(streamActions(job)).toEqual(["retry", "cancel"]);
    else if (["paused", "awaiting_user_action"].includes(status))
      expect(streamActions(job)).toEqual(["resume", "cancel"]);
    else expect(streamActions(job)).toEqual(["pause", "cancel"]);
  },
);
it("keeps unknown totals, speed and ETA indeterminate and reports real upload bytes", () => {
  const { rerender } = render(<StreamProgress job={streamFixture} detailed />);
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("value");
  expect(
    screen.getByText(/Speed — · Elapsed 00:01:00 · ETA —/),
  ).toBeInTheDocument();
  rerender(
    <StreamProgress
      job={{
        ...streamFixture,
        status: "uploading",
        progress: {
          ...streamFixture.progress!,
          stage: "uploading",
          upload: {
            bytes: 512,
            total_bytes: 1024,
            percent: 50,
            bytes_per_second: 256,
          },
        },
      }}
      detailed
    />,
  );
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "50");
  expect(screen.getByText(/512 B \/ 1.0 KB · 50.0%/)).toBeInTheDocument();
});
it("shows extraction/PDF progress and retained-media retry with confirmation for cancel", async () => {
  vi.mocked(controlStream).mockResolvedValue(streamFixture);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { rerender } = render(
    <StreamProgress
      job={{
        ...streamFixture,
        status: "extracting",
        captured: [0],
        timestamps: [0, 60],
        processing: {
          ...streamFixture.processing,
          extraction_percent: 50,
          total_frames: 2,
          extracted_frames: 1,
          frames_per_second: 2,
          eta: "00:00:01",
        },
      }}
      detailed
    />,
  );
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "50");
  rerender(
    <StreamProgress
      job={{
        ...streamFixture,
        status: "generating_pdf",
        processing: { ...streamFixture.processing, pdf_percent: 75 },
      }}
    />,
  );
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "75");
  rerender(
    <QueryClientProvider client={client}>
      <StreamActions job={streamFixture} />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Cancel job" }));
  expect(controlStream).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(controlStream).toHaveBeenCalledWith(streamFixture.id, "cancel");
  expect(recaptureStream).not.toHaveBeenCalled();
});
it("confirms stream recapture and hides exhausted retries", async () => {
  vi.clearAllMocks();
  const job = { ...streamFixture, status: "failed" as const, can_retry: false };
  expect(streamActions(job)).toEqual(["cancel"]);
  vi.mocked(recaptureStream).mockResolvedValue({
    created: [streamFixture],
    skipped: [],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StreamActions job={job} />
    </QueryClientProvider>,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Recapture lecture" }),
  );
  expect(recaptureStream).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(recaptureStream).toHaveBeenCalledWith(job);
  expect(controlStream).not.toHaveBeenCalled();
});
