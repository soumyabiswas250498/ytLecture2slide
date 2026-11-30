import { getStreamOverview, listStreamJobs } from "@/services/stream";
vi.mock("@/services/stream", async (original) => ({
  ...(await original<typeof import("@/services/stream")>()),
  getStreamOverview: vi.fn(),
  listStreamJobs: vi.fn(),
}));
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { getAdminSession } from "@/services/extensions";
import {
  controlCapture,
  getCaptureStats,
  getCaptureWorkers,
  listCaptureJobs,
  captureJobSchema,
  recaptureLecture,
} from "@/services/capture";
import { ProcessingJobsPage } from "./processing-jobs-page";
vi.mock("@/services/extensions");
vi.mock("@/services/capture", async (original) => ({
  ...(await original<typeof import("@/services/capture")>()),
  controlCapture: vi.fn(),
  recaptureLecture: vi.fn(),
  getCaptureStats: vi.fn(),
  getCaptureWorkers: vi.fn(),
  listCaptureJobs: vi.fn(),
}));
const job = captureJobSchema.parse({
  id: "job-1",
  video_db_id: 1,
  request: { title: "Lecture 1", video_id: "abcdefghijk", duration: 120 },
  status: "capturing",
  message: null,
  timestamps: [0, 60],
  captured: [0],
  missing_timestamps: [60],
  progress_percent: 50,
  assigned_installation_id: "installation-1",
  assigned_worker_id: "worker-1",
  pdf_size: 0,
  created_at: 1,
  updated_at: 2,
  retry_states: [],
});
function renderPage() {
  return render(
    <MemoryRouter>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          })
        }
      >
        <ProcessingJobsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getAdminSession).mockResolvedValue({ authenticated: true });
  vi.mocked(listCaptureJobs).mockResolvedValue({
    items: [job],
    total: 1,
    page: 1,
    page_size: 20,
    total_pages: 1,
  });
  vi.mocked(getCaptureStats).mockResolvedValue({
    discovered: 4,
    eligible_unprocessed: 0,
    queued: 0,
    active: 1,
    completed: 0,
    attention: 0,
    pdfs: 0,
    connected_extensions: 1,
    active_workers: 1,
    capacity: 4,
  });
  const workers = Array.from({ length: 4 }, (_, index) => ({
    installation_id: "installation-1",
    worker_id: `worker-${index + 1}`,
    assigned_job_id: index === 0 ? job.id : null,
    status:
      index === 1
        ? ("error" as const)
        : index === 0
          ? ("capturing" as const)
          : ("idle" as const),
    last_heartbeat_at: 1,
    last_error: index === 1 ? "Upload failed" : null,
  }));
  vi.mocked(getCaptureWorkers).mockResolvedValue(workers);
  vi.mocked(getStreamOverview).mockResolvedValue({
    workers,
    assignments: [],
    processing_capacity: 1,
    active_processing: [],
    pending_uploaded: 0,
    acquisition_capacity: 4,
    running: true,
  });
  vi.mocked(listStreamJobs).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    total_pages: 1,
  });
});
it("shows four workers independently, capture progress, and pause action", async () => {
  renderPage();
  await userEvent.click(
    await screen.findByRole("button", { name: "Legacy history" }),
  );
  expect(
    await screen.findByText("worker-4", { exact: false }),
  ).toBeInTheDocument();
  expect(screen.getByText("Upload failed")).toBeInTheDocument();
  expect(screen.getByText(/capturing · 1\/2/)).toBeInTheDocument();
  expect(screen.getAllByText("Connected").length).toBeGreaterThan(0);
  vi.mocked(controlCapture).mockResolvedValue({ ...job, status: "paused" });
  await userEvent.click(
    await screen.findByRole("button", { name: "Pause capture" }),
  );
  expect(controlCapture).toHaveBeenCalledWith(job.id, "pause", undefined);
});
it("requires administrator session", async () => {
  vi.mocked(getAdminSession).mockResolvedValue({ authenticated: false });
  renderPage();
  expect(await screen.findByText(/Sign in once/)).toBeInTheDocument();
  expect(listCaptureJobs).not.toHaveBeenCalled();
});
it("queues a separate capture for a lecture without discovered metadata", async () => {
  const completed = { ...job, video_db_id: null, status: "completed" as const };
  vi.mocked(listCaptureJobs).mockResolvedValue({
    items: [completed],
    total: 1,
    page: 1,
    page_size: 20,
    total_pages: 1,
  });
  vi.mocked(recaptureLecture).mockResolvedValue({
    ...completed,
    id: "new-job",
    status: "queued",
  });
  renderPage();
  await userEvent.click(
    await screen.findByRole("button", { name: "Legacy history" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "Recapture lecture" }),
  );
  expect(recaptureLecture).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "Queue new capture" }),
  );
  expect(recaptureLecture).toHaveBeenCalledWith(completed);
  expect(controlCapture).not.toHaveBeenCalled();
});
it("resumes intervention only on explicit action", async () => {
  vi.mocked(listCaptureJobs).mockResolvedValue({
    items: [
      {
        ...job,
        status: "awaiting_user_action",
        message: "YouTube authentication required",
      },
    ],
    total: 1,
    page: 1,
    page_size: 20,
    total_pages: 1,
  });
  renderPage();
  await userEvent.click(
    await screen.findByRole("button", { name: "Legacy history" }),
  );
  expect(
    await screen.findByText("YouTube authentication required"),
  ).toBeInTheDocument();
  expect(controlCapture).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "Issue resolved — resume capture" }),
  );
  expect(controlCapture).toHaveBeenCalledWith(job.id, "resume", undefined);
});

it.each(["cancelled", "failed"] as const)(
  "uses distinct applicable icons for %s jobs",
  async (status) => {
    vi.mocked(listCaptureJobs).mockResolvedValue({
      items: [{ ...job, status }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", { name: "Legacy history" }),
    );
    const recapture = await screen.findByRole("button", {
      name: "Recapture lecture",
    });
    expect(recapture).toHaveAttribute("title", "Recapture lecture");
    expect(recapture.querySelector("svg")).toHaveClass("lucide-refresh-cw");
    expect(
      screen
        .getByRole("button", { name: "Preview screenshots" })
        .querySelector("svg"),
    ).toHaveClass("lucide-images");
    expect(
      screen.queryByRole("button", { name: "Cancel capture" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Queue screenshot capture" }),
    ).not.toBeInTheDocument();
  },
);
