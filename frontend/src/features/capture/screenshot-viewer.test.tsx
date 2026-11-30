import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { captureJobSchema, getScreenshotPage } from "@/services/capture";
import { ScreenshotViewer } from "./screenshot-viewer";
vi.mock("@/services/capture", async (original) => ({
  ...(await original<typeof import("@/services/capture")>()),
  getScreenshotPage: vi.fn(),
}));
const job = captureJobSchema.parse({
  id: "preview-job",
  video_db_id: 1,
  request: { title: "Lecture", video_id: "abcdefghijk", duration: 1260 },
  status: "capturing",
  message: null,
  timestamps: Array.from({ length: 21 }, (_, i) => i * 60),
  captured: [0],
  missing_timestamps: [60],
  progress_percent: 5,
  assigned_installation_id: null,
  assigned_worker_id: null,
  pdf_size: 0,
  created_at: 1,
  updated_at: 2,
  retry_states: [],
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getScreenshotPage).mockImplementation(async (_id, page) => ({
    items:
      page === 1
        ? Array.from({ length: 20 }, (_, i) => ({
            timestamp: i * 60,
            frame: i === 0 ? { width: 854, height: 480 } : null,
          }))
        : [{ timestamp: 1200, frame: { width: 854, height: 480 } }],
    total: 21,
    page,
    page_size: 20,
  }));
});
function show() {
  const retry = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ScreenshotViewer job={job} onClose={vi.fn()} onRetry={retry} />
    </QueryClientProvider>,
  );
  return retry;
}
it("loads one native screenshot, supports keyboard navigation, and retries missing timestamps", async () => {
  const retry = show();
  expect(
    await screen.findByText("854 × 480 native pixels"),
  ).toBeInTheDocument();
  expect(screen.getAllByRole("img")).toHaveLength(1);
  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(
    await screen.findByText("Missing screenshot at 00:01:00."),
  ).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Retry timestamp" }),
  );
  expect(retry).toHaveBeenCalledWith(60);
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  expect(await screen.findByRole("img")).toHaveAttribute(
    "src",
    "/api/v1/capture/jobs/preview-job/screenshots/0",
  );
});
it("fetches second metadata page only when navigation reaches it", async () => {
  show();
  await screen.findByRole("img");
  for (let index = 0; index < 20; index++)
    fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(await screen.findByRole("img")).toHaveAttribute(
    "src",
    "/api/v1/capture/jobs/preview-job/screenshots/1200",
  );
  expect(getScreenshotPage).toHaveBeenCalledWith(
    job.id,
    2,
    expect.any(AbortSignal),
  );
  expect(screen.getAllByRole("img")).toHaveLength(1);
});

it("supports first/last, direct navigation and native/fit views", async () => {
  show();
  await screen.findByRole("img");
  await userEvent.click(screen.getByRole("button", { name: "Last" }));
  expect(await screen.findByRole("img")).toHaveAttribute(
    "src",
    "/api/v1/capture/jobs/preview-job/screenshots/1200",
  );
  await userEvent.click(screen.getByRole("button", { name: "First" }));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Frame number" }), {
    target: { value: "21" },
  });
  expect(await screen.findByRole("img")).toHaveAttribute(
    "src",
    "/api/v1/capture/jobs/preview-job/screenshots/1200",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Native resolution" }),
  );
  expect(screen.getByRole("img")).toHaveClass("max-w-none");
  await userEvent.click(screen.getByRole("button", { name: "Fit to screen" }));
  expect(screen.getByRole("img")).toHaveClass("object-contain");
});
