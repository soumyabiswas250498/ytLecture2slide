import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { DataTable } from "@/components/shared/data-table";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useCaptureSession } from "@/features/capture/use-capture-session";
import { CaptureSessionNotice } from "@/features/capture/capture-session";
import {
  CaptureActions,
  CaptureProgress,
} from "@/features/capture/capture-controls";
import {
  StreamActions,
  StreamProgress,
  TransferMetrics,
} from "@/features/capture/stream-controls";
import { listCaptureJobs } from "@/services/capture";
import {
  getStreamOverview,
  listStreamJobs,
  setStreamQueue,
  isLiveStream,
  streamStatuses,
} from "@/services/stream";
import { formatISTDateTime } from "@/lib/utils";

export function ProcessingJobsPage() {
  const session = useCaptureSession();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [oldest, setOldest] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const enabled = session.data?.authenticated === true;
  const jobs = useQuery({
    queryKey: ["capture", "stream-jobs", search, status, page, oldest],
    queryFn: ({ signal }) =>
      listStreamJobs({ search, status, page, oldest_first: oldest }, signal),
    enabled: enabled && !legacy,
    refetchInterval: (q) =>
      q.state.data?.items.some(isLiveStream) ? 2000 : 15000,
    retry: false,
  });
  const overview = useQuery({
    queryKey: ["capture", "stream-overview"],
    queryFn: ({ signal }) => getStreamOverview(signal),
    enabled,
    refetchInterval: (q) =>
      q.state.data &&
      (q.state.data.assignments.length ||
        q.state.data.active_processing.length ||
        q.state.data.pending_uploaded)
        ? 2000
        : 15000,
    retry: false,
  });
  const history = useQuery({
    queryKey: ["capture", "legacy", page, search],
    queryFn: ({ signal }) => listCaptureJobs({ page, search }, signal),
    enabled: enabled && legacy,
    retry: false,
  });
  const queue = useMutation({
    mutationFn: setStreamQueue,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["capture"] });
    },
  });
  const totalPages = legacy
    ? history.data?.total_pages
    : jobs.data?.total_pages;
  return (
    <PageContainer>
      <PageHeader
        title="Processing Jobs"
        description="Queue lectures in Videos, connect the extension in Settings, then start download workers in its popup."
      />
      <CaptureSessionNotice>
        <section aria-label="Download Workers" className="space-y-2">
          <h2 className="text-sm font-semibold">
            Download Workers · capacity{" "}
            {overview.data?.acquisition_capacity ?? "—"}
          </h2>
          {overview.error && <p role="alert">{overview.error.message}</p>}
          <DataTable>
            <thead>
              <tr>
                {[
                  "Worker",
                  "Connection",
                  "Video / stage",
                  "Last heartbeat",
                ].map((t) => (
                  <th className="p-2 text-left text-xs" key={t}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {overview.data?.workers.map((w) => {
                const job = overview.data.assignments.find(
                  (j) => j.id === w.assigned_job_id,
                );
                return (
                  <tr
                    className="border-t text-xs"
                    key={`${w.installation_id}:${w.worker_id}`}
                  >
                    <td className="p-2" title={w.installation_id}>
                      {w.worker_id}
                    </td>
                    <td>
                      {w.status === "offline" ? "Offline" : "Connected"}
                      {w.last_error && <p role="alert">{w.last_error}</p>}
                    </td>
                    <td className="p-2">
                      {job ? (
                        <>
                          {job.request.title}
                          <StreamProgress job={job} />
                          <TransferMetrics job={job} />
                        </>
                      ) : (
                        "Idle"
                      )}
                    </td>
                    <td>
                      {formatISTDateTime(
                        new Date(w.last_heartbeat_at * 1000).toISOString(),
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </section>
        <section aria-label="Backend Processing" className="space-y-2 text-xs">
          <h2 className="text-sm font-semibold">
            Backend Processing ·{" "}
            {overview.data?.active_processing.length ?? "—"}/
            {overview.data?.processing_capacity ?? "—"} active ·{" "}
            {overview.data?.pending_uploaded ?? "—"} pending uploaded
          </h2>
          {overview.data?.active_processing.map((job) => (
            <div className="flex flex-wrap gap-3 border-b py-2" key={job.id}>
              <span>{job.request.title}</span>
              <StreamProgress job={job} />
            </div>
          ))}
        </section>
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Search capture jobs"
            placeholder="Search jobs…"
            className="rounded border p-2 text-sm"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {!legacy && (
            <select
              aria-label="Filter capture job status"
              className="rounded border p-2 text-sm"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              {["", "active", ...streamStatuses].map((s) => (
                <option value={s} key={s}>
                  {s ? s.replaceAll("_", " ") : "All jobs"}
                </option>
              ))}
            </select>
          )}
          <Button
            variant="outline"
            onClick={() => {
              setOldest(!oldest);
              setPage(1);
            }}
          >
            {oldest ? "Oldest first" : "Newest first"}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setLegacy(!legacy);
              setPage(1);
            }}
          >
            {legacy ? "Stream jobs" : "Legacy history"}
          </Button>
          <Button
            disabled={!overview.data || queue.isPending}
            onClick={() => queue.mutate(!overview.data?.running)}
          >
            {overview.data?.running
              ? "Pause acquisition queue"
              : "Resume acquisition queue"}
          </Button>
          <Link to="/videos" className="text-sm text-primary">
            Queue videos
          </Link>
        </div>
        {queue.error && <p role="alert">{queue.error.message}</p>}
        {(legacy ? history.error : jobs.error) && (
          <p role="alert">{(legacy ? history.error : jobs.error)?.message}</p>
        )}
        {(legacy ? history.isPending : jobs.isPending) ? (
          <p role="status">Loading jobs…</p>
        ) : (
          <DataTable>
            <thead>
              <tr>
                {[
                  "Video",
                  "Worker",
                  "Processing status / progress",
                  "Actions",
                ].map((t) => (
                  <th className="p-2 text-left text-xs" key={t}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {legacy
                ? history.data?.items.map((job) => (
                    <tr className="border-t text-xs" key={job.id}>
                      <td className="p-2">{job.request.title}</td>
                      <td>{job.assigned_worker_id ?? "—"}</td>
                      <td>
                        <CaptureProgress job={job} />
                      </td>
                      <td>
                        <CaptureActions job={job} />
                      </td>
                    </tr>
                  ))
                : jobs.data?.items.map((job) => (
                    <tr className="border-t text-xs" key={job.id}>
                      <td className="max-w-72 p-2">{job.request.title}</td>
                      <td>{job.assigned_worker_id ?? "—"}</td>
                      <td className="p-2">
                        <StreamProgress job={job} detailed />
                      </td>
                      <td className="p-2">
                        <StreamActions job={job} />
                      </td>
                    </tr>
                  ))}
            </tbody>
          </DataTable>
        )}
        {(legacy ? history.data?.total : jobs.data?.total) === 0 && (
          <p>No jobs. Queue eligible videos from Videos.</p>
        )}
        <div className="flex items-center gap-3 text-sm">
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {totalPages ?? 1}
          </span>
          <Button
            disabled={page >= (totalPages ?? 1)}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      </CaptureSessionNotice>
    </PageContainer>
  );
}
