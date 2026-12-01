import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { getStreamLogs, type ExecutionEvent } from "@/services/stream";
import { ExecutionLogs } from "./execution-logs";
import { formatEvent } from "./execution-log-format";

vi.mock("@/services/stream", async (original) => ({
  ...(await original<typeof import("@/services/stream")>()),
  getStreamLogs: vi.fn(),
}));
const event: ExecutionEvent = {
  id: 1,
  job_id: "previous-attempt",
  at: 1796032800,
  severity: "warning",
  stage: "retrying",
  message: "Failure: upload_interrupted",
};
it("opens persisted video history, paginates and copies all attempts with dated HH:MM:SS timestamps", async () => {
  const user = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  vi.mocked(getStreamLogs).mockImplementation(async (_id, after) =>
    after === 0
      ? { items: [event], next_cursor: 1 }
      : {
          items: [
            { ...event, id: 2, job_id: "recapture", message: "Job created" },
          ],
          next_cursor: null,
        },
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ExecutionLogs jobId="recapture" />
    </QueryClientProvider>,
  );
  expect(getStreamLogs).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "View Logs" }));
  expect(
    await screen.findByRole("dialog", { name: "Execution history" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole("log")).toHaveTextContent("previous-attempt"),
  );
  await user.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() =>
    expect(screen.getByRole("log")).toHaveTextContent("Job created"),
  );
  await user.click(screen.getByRole("button", { name: "Copy Logs" }));
  await waitFor(() =>
    expect(copy).toHaveBeenCalledWith(
      expect.stringContaining("previous-attempt"),
    ),
  );
  expect(copy.mock.calls[0][0]).toContain("recapture");
  expect(formatEvent(event)).toMatch(/\d{2}:\d{2}:\d{2}/);
  expect(formatEvent(event)).toContain("2026");
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
});

it("shows an honest empty history for videos never queued", async () => {
  vi.mocked(getStreamLogs).mockClear();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ExecutionLogs />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "View Logs" }));
  expect(screen.getByRole("log")).toHaveTextContent("No recorded events.");
  expect(getStreamLogs).not.toHaveBeenCalled();
});
