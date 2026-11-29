import { useCaptureSession } from "@/features/capture/use-capture-session";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { DataTable } from "@/components/shared/data-table";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import {
  getCaptureWorkers,
  listCaptureJobs,
  isLiveJob,
  getCaptureStats,
} from "@/services/capture";
import { CaptureSessionNotice } from "@/features/capture/capture-session";
import {
  CaptureActions,
  CaptureProgress,
} from "@/features/capture/capture-controls";

export function ProcessingJobsPage() {
  const session = useCaptureSession();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [oldest, setOldest] = useState(false);
  const enabled = session.data?.authenticated === true;
  const jobs = useQuery({
    queryKey: ["capture", "jobs", search, status, page, oldest],
    queryFn: ({ signal }) =>
      listCaptureJobs({ search, status, page, oldest_first: oldest }, signal),
    enabled,
    refetchInterval: (q) =>
      q.state.data?.items.some(isLiveJob) ? 2000 : 15000,
    retry: false,
  });
  const workers = useQuery({
    queryKey: ["capture", "workers"],
    queryFn: ({ signal }) => getCaptureWorkers(signal),
    enabled,
    refetchInterval: 5000,
    retry: false,
  });
  const stats = useQuery({
    queryKey: ["capture", "stats"],
    queryFn: ({ signal }) => getCaptureStats(signal),
    enabled,
    refetchInterval: 5000,
    retry: false,
  });
  return (
    <PageContainer>
      <PageHeader
        title="Processing Jobs"
        description="Backend capture queue. Connect extension in Settings, then start workers from its popup."
      />
      <CaptureSessionNotice>
        <section aria-label="Worker monitoring" className="space-y-2">
          <h2 className="text-sm font-semibold">
            Workers · {stats.data?.active_workers ?? "—"}/
            {stats.data?.capacity ?? "—"} active
          </h2>
          {workers.error && <p role="alert">{workers.error.message}</p>}
          <DataTable>
            <thead>
              <tr>
                {[
                  "Worker",
                  "Status",
                  "Video",
                  "Progress",
                  "Last heartbeat",
                  "Error",
                ].map((text) => (
                  <th className="px-2 py-2 text-xs" key={text}>
                    {text}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {workers.data?.map((worker) => {
                const job = jobs.data?.items.find(
                  (item) => item.id === worker.assigned_job_id,
                );
                return (
                  <tr
                    key={`${worker.installation_id}/${worker.worker_id}`}
                    className="border-t text-xs"
                  >
                    <td className="p-2">
                      {worker.worker_id}{" "}
                      <span className="text-muted-foreground">
                        {worker.installation_id.slice(0, 8)}
                      </span>
                    </td>
                    <td>{worker.status}</td>
                    <td>
                      {worker.video_title ??
                        job?.request.title ??
                        (worker.assigned_job_id
                          ? "Assigned (outside current page)"
                          : worker.status === "offline"
                            ? "Disconnected"
                            : "Awaiting assignment")}
                    </td>
                    <td>
                      {worker.captured_count ?? 0}/{worker.expected_count ?? 0}{" "}
                      · {worker.current_timestamp ?? "—"}s
                    </td>
                    <td>
                      {new Date(
                        worker.last_heartbeat_at * 1000,
                      ).toLocaleTimeString()}
                    </td>
                    <td>{worker.last_error ?? "—"}</td>
                  </tr>
                );
              })}
              {Array.from(
                {
                  length: Math.max(
                    0,
                    (stats.data?.capacity ?? 0) - (workers.data?.length ?? 0),
                  ),
                },
                (_, index) => (
                  <tr
                    key={`unregistered-${index}`}
                    className="border-t text-xs"
                  >
                    <td className="p-2">
                      Slot {(workers.data?.length ?? 0) + index + 1}
                    </td>
                    <td>Offline</td>
                    <td colSpan={4}>
                      Start workers in the connected Chrome extension.
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </DataTable>
        </section>
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Search capture jobs"
            placeholder="Search video title…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="rounded border p-2 text-sm"
          />
          <select
            aria-label="Filter capture jobs"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="rounded border p-2 text-sm"
          >
            {[
              "",
              "queued",
              "active",
              "paused",
              "awaiting_user_action",
              "completed",
              "failed",
              "cancelled",
            ].map((value) => (
              <option value={value} key={value}>
                {value ? value.replaceAll("_", " ") : "All jobs"}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            onClick={() => {
              setOldest(!oldest);
              setPage(1);
            }}
          >
            {oldest ? "Oldest first" : "Newest first"}
          </Button>
          <Link to="/videos" className="p-2 text-sm text-primary">
            Queue videos
          </Link>
        </div>
        {jobs.isPending ? (
          <p role="status">Loading capture jobs…</p>
        ) : jobs.error ? (
          <p role="alert">{jobs.error.message}</p>
        ) : jobs.data?.total === 0 ? (
          <p>No capture jobs. Queue eligible videos from Videos.</p>
        ) : (
          <>
            <DataTable>
              <thead>
                <tr>
                  {[
                    "Video",
                    "Worker",
                    "Screenshots",
                    "Elapsed",
                    "Remaining",
                    "Actions",
                  ].map((text) => (
                    <th className="p-2 text-xs" key={text}>
                      {text}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {jobs.data?.items.map((job) => {
                  const elapsed = job.elapsed_seconds;
                  return (
                    <tr key={job.id} className="border-t text-xs">
                      <td className="max-w-72 p-2">{job.request.title}</td>
                      <td>{job.assigned_worker_id ?? "—"}</td>
                      <td>
                        <CaptureProgress job={job} />
                      </td>
                      <td>{Math.round(elapsed)}s</td>
                      <td>
                        {job.estimated_remaining_seconds !== null
                          ? `~${Math.round(job.estimated_remaining_seconds)}s`
                          : "—"}
                      </td>
                      <td className="p-2">
                        <CaptureActions job={job} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
            <div className="flex items-center gap-3 text-sm">
              <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span>
                Page {page} of {jobs.data?.total_pages}
              </span>
              <Button
                disabled={page >= (jobs.data?.total_pages ?? 1)}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          </>
        )}
      </CaptureSessionNotice>
    </PageContainer>
  );
}
