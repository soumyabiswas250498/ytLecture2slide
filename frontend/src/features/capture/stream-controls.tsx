import { ExecutionLogs } from "./execution-logs";
import { PdfActions, ScreenshotAction } from "./artifact-actions";
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Square, Pause, Play, RotateCcw } from "lucide-react";
import { ActionButton } from "@/components/shared/action-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Modal } from "@/components/ui/modal";
import { captureUrl, controlCapture } from "@/services/capture";
import {
  controlStream,
  recaptureStream,
  streamActions,
  type StreamJob,
  type StreamAction,
} from "@/services/stream";
import { formatBytes, formatDuration } from "@/lib/utils";

const readinessLabels: Record<string, string> = {
  video_live: "Waiting for livestream to end",
  video_upcoming: "Waiting for scheduled broadcast",
  recording_processing: "Waiting for YouTube recording",
  duration_unavailable: "Duration metadata unavailable",
  readiness_wait_expired:
    "Recording was not ready within the waiting window. Retry to check again.",
};

const stageLabels: Partial<Record<StreamJob["status"], string>> = {
  queued: "Waiting",
  downloaded: "Preparing upload",
  uploaded: "Waiting for validation",
  extracting: "Extracting screenshots",
  generating_pdf: "Generating PDF",
};

export function TransferMetrics({ job }: { job: StreamJob }) {
  const transfer =
    job.status === "uploading" ? job.progress?.upload : job.progress?.download;
  return (
    <p className="whitespace-nowrap text-xs">
      Speed{" "}
      {transfer?.bytes_per_second == null
        ? "—"
        : `${formatBytes(transfer.bytes_per_second)}/s`}{" "}
      · Elapsed {formatDuration(job.progress?.stage_elapsed_seconds)} · ETA{" "}
      {formatDuration(job.progress?.estimated_remaining_seconds)}
    </p>
  );
}

export function StreamProgress({
  job,
  detailed = false,
  statusAction,
}: {
  job?: StreamJob;
  detailed?: boolean;
  statusAction?: ReactNode;
}) {
  if (!job) return <span>Not queued</span>;
  const p = job.processing;
  const acquiring =
    ["downloading", "uploading"].includes(job.status) &&
    job.progress?.stage === job.status;
  const transfer =
    job.status === "uploading" ? job.progress?.upload : job.progress?.download;
  const percent = acquiring
    ? transfer?.percent
    : job.status === "extracting" && p.total_frames > 0
      ? p.extraction_percent
      : job.status === "generating_pdf"
        ? p.pdf_percent
        : null;
  return (
    <div className="min-w-36 space-y-1 text-xs">
      <div className="flex items-center gap-1">
        <span className="capitalize">
          {job.waiting_reason ??
            (job.status === "retrying"
              ? readinessLabels[job.failure_reason ?? ""]
              : null) ??
            stageLabels[job.status] ??
            job.status.replaceAll("_", " ")}
        </span>
        {statusAction}
      </div>
      {job.desired_state === "paused" && job.status !== "paused" && (
        <span> · Pause requested</span>
      )}
      {![
        "completed",
        "failed",
        "cancelled",
        "paused",
        "awaiting_user_action",
      ].includes(job.status) && (
        <progress
          className="block h-1 w-full"
          aria-label={`${job.status} progress`}
          max={100}
          value={percent ?? undefined}
        />
      )}
      {acquiring && (
        <p>
          {formatBytes(transfer?.bytes ?? 0)} /{" "}
          {transfer?.total_bytes == null
            ? "—"
            : formatBytes(transfer.total_bytes)}{" "}
          · {percent == null ? "—" : `${percent.toFixed(1)}%`}
        </p>
      )}
      {job.status === "extracting" && (
        <p>
          {job.captured.length}/{p.total_frames || job.timestamps.length}{" "}
          screenshots · {formatDuration(job.captured.at(-1))}
        </p>
      )}
      {acquiring && <TransferMetrics job={job} />}
      {job.readiness_deadline_at !== null &&
        ["retrying", "paused"].includes(job.status) && (
          <p>
            {job.status === "retrying" && job.next_retry_at !== null && (
              <>
                Next check{" "}
                <time
                  dateTime={new Date(job.next_retry_at * 1000).toISOString()}
                >
                  {new Date(job.next_retry_at * 1000).toLocaleString()}
                </time>{" "}
                ·{" "}
              </>
            )}
            Waiting deadline{" "}
            <time
              dateTime={new Date(
                job.readiness_deadline_at * 1000,
              ).toISOString()}
            >
              {new Date(job.readiness_deadline_at * 1000).toLocaleString()}
            </time>
          </p>
        )}
      {detailed && (
        <>
          {job.status === "validating" && (
            <p>
              Validation: {p.validation} · Stage elapsed {p.stage_elapsed}
            </p>
          )}
          {job.status === "extracting" && (
            <p>
              {p.frames_per_second == null
                ? "—"
                : `${p.frames_per_second.toFixed(2)} frames/s`}{" "}
              · ETA {p.eta ?? "—"}
            </p>
          )}
          {job.status === "generating_pdf" && (
            <p>
              PDF {p.pdf_percent.toFixed(1)}% · Stage elapsed {p.stage_elapsed}
            </p>
          )}
          {job.status === "completed" && (
            <p>
              PDF {job.captured.length} pages · {formatBytes(job.pdf_size)}
            </p>
          )}
          <p>
            Total elapsed{" "}
            {formatDuration(
              job.elapsed_seconds ?? job.updated_at - job.created_at,
            )}
          </p>
          {job.next_retry_at && job.status === "retrying" && (
            <p>Retry in {formatDuration(job.retry_remaining_seconds)}</p>
          )}
        </>
      )}
      {["retrying", "failed", "awaiting_user_action"].includes(job.status) &&
        job.failure_reason &&
        !(job.status === "retrying" && readinessLabels[job.failure_reason]) && (
          <p className="max-w-96 break-words text-red-700">
            {readinessLabels[job.failure_reason] ?? job.failure_reason}
          </p>
        )}
    </div>
  );
}
export function StreamActions({
  job,
  disabled = false,
  section = "all",
}: {
  job: StreamJob;
  disabled?: boolean;
  section?: "all" | "processing" | "artifacts";
}) {
  const client = useQueryClient();
  const [pdf, setPdf] = useState(false);
  const [confirm, setConfirm] = useState<"cancel" | "recapture" | null>(null);
  const mutation = useMutation({
    mutationFn: async (action: StreamAction | "pdf" | "recapture") => {
      if (action === "pdf") await controlCapture(job.id, "pdf");
      else if (action === "recapture") await recaptureStream(job);
      else await controlStream(job.id, action);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["capture"] });
      void client.invalidateQueries({ queryKey: ["pdf-library"] });
    },
    onSuccess: () => setConfirm(null),
  });
  const { reset } = mutation;
  useEffect(() => {
    reset();
  }, [job.status, job.desired_state, reset]);
  const showProcessing = section !== "artifacts";
  const showArtifacts = section !== "processing";
  const blocked = disabled || job.is_excluded || mutation.isPending;
  const icons = {
    pause: Pause,
    resume: Play,
    cancel: Square,
    retry: RotateCcw,
  };
  return (
    <>
      <div className="inline-flex flex-nowrap items-center gap-1">
        {section === "all" && <ExecutionLogs jobId={job.id} />}
        {showProcessing &&
          streamActions(job).map((action) => {
            const Icon = icons[action];
            return (
              <ActionButton
                key={action}
                size="icon"
                tooltip={`${action[0].toUpperCase()}${action.slice(1)} job`}
                disabled={blocked}
                onClick={() =>
                  action === "cancel"
                    ? setConfirm("cancel")
                    : mutation.mutate(action)
                }
              >
                <Icon size={14} />
              </ActionButton>
            );
          })}
        {showProcessing &&
          ["completed", "cancelled", "failed"].includes(job.status) && (
            <ActionButton
              size="icon"
              tooltip="Recapture lecture"
              disabled={blocked}
              onClick={() => setConfirm("recapture")}
            >
              <RefreshCw size={14} />
            </ActionButton>
          )}
        {showArtifacts && job.captured.length > 0 && (
          <ScreenshotAction
            id={job.id}
            title={job.request.title}
            count={job.timestamps.length}
          />
        )}
        {showArtifacts && job.pdf_size > 0 && (
          <PdfActions jobId={job.id} onPreview={() => setPdf(true)} />
        )}
        {showArtifacts &&
          ["completed", "failed"].includes(job.status) &&
          job.timestamps.length > 0 &&
          job.captured.length === job.timestamps.length && (
            <ActionButton
              size="icon"
              tooltip="Regenerate PDF"
              disabled={blocked}
              onClick={() => mutation.mutate("pdf")}
            >
              <RotateCcw size={14} />
            </ActionButton>
          )}
      </div>
      {mutation.error && <p role="alert">{mutation.error.message}</p>}
      <ConfirmDialog
        open={confirm !== null}
        title={confirm === "cancel" ? "Cancel job" : "Recapture lecture"}
        description={
          confirm === "cancel"
            ? "Stop this job? Committed video, screenshots and PDFs remain preserved."
            : "Create a separate stream job? Original artifacts remain available."
        }
        confirmLabel="Confirm"
        isPending={mutation.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && mutation.mutate(confirm)}
      />
      <Modal
        open={pdf}
        title={job.request.title}
        size="fullscreen"
        onClose={() => setPdf(false)}
      >
        <iframe
          title="PDF preview"
          className="h-full w-full"
          src={captureUrl(`jobs/${job.id}/pdf?preview=true`)}
        />
      </Modal>
    </>
  );
}
