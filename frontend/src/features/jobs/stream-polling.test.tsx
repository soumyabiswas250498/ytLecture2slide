import { act, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { getAdminSession } from "@/services/extensions";
import { listStreamJobs, getStreamOverview } from "@/services/stream";
import { ProcessingJobsPage } from "./processing-jobs-page";
vi.mock("@/services/extensions", () => ({ getAdminSession: vi.fn() }));
vi.mock("@/services/stream", async (original) => ({
  ...(await original<typeof import("@/services/stream")>()),
  listStreamJobs: vi.fn(),
  getStreamOverview: vi.fn(),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});
it("does not overlap pending polls and aborts them when unmounted", async () => {
  vi.useFakeTimers();
  vi.mocked(getAdminSession).mockResolvedValue({ authenticated: true });
  let signal: AbortSignal | undefined;
  vi.mocked(listStreamJobs).mockImplementation((_params, requestSignal) => {
    signal = requestSignal;
    return new Promise(() => undefined);
  });
  vi.mocked(getStreamOverview).mockResolvedValue({
    workers: [],
    assignments: [],
    processing_capacity: 1,
    active_processing: [],
    pending_uploaded: 0,
    acquisition_capacity: 4,
    running: true,
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ProcessingJobsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(listStreamJobs).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(45000);
  });
  expect(listStreamJobs).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(signal?.aborted).toBe(true);
  const count = vi.mocked(getStreamOverview).mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(getStreamOverview).toHaveBeenCalledTimes(count);
  client.clear();
});
it("stops job polling when an administrator session expires", async () => {
  vi.useFakeTimers();
  vi.mocked(getAdminSession).mockResolvedValue({ authenticated: true });
  vi.mocked(listStreamJobs).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    total_pages: 1,
  });
  vi.mocked(getStreamOverview).mockResolvedValue({
    workers: [],
    assignments: [],
    processing_capacity: 1,
    active_processing: [],
    pending_uploaded: 0,
    acquisition_capacity: 1,
    running: false,
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ProcessingJobsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  act(() => window.dispatchEvent(new Event("admin-session-expired")));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  const count = vi.mocked(listStreamJobs).mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(listStreamJobs).toHaveBeenCalledTimes(count);
  expect(client.getQueryData(["capture", "admin-session"])).toEqual({
    authenticated: false,
  });
  view.unmount();
  client.clear();
});
