import { formatDuration } from "@/lib/utils";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Images,
  RefreshCw,
  Square,
  RotateCcw,
  FileText,
  Download,
} from "lucide-react";
import { ActionButton, ActionLink } from "@/components/shared/action-button";
import { DetailsPopover } from "@/components/shared/details-popover";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Modal } from "@/components/ui/modal";
import {
  controlCapture,
  captureUrl,
  isLiveJob,
  type CaptureJob,
  type JobAction,
} from "@/services/capture";
import { recaptureLecture } from "@/services/stream";
import { ScreenshotViewer } from "./screenshot-viewer";

export function CaptureProgress({ job }: { job?: CaptureJob }) {
  if (!job) return <span>Not started</span>;
  return (
    <div className="flex items-center gap-1">
      <div className="min-w-28">
        <span className="text-xs capitalize">
          {job.status.replaceAll("_", " ")} · {job.captured.length}/
          {job.timestamps.length}
        </span>
        {isLiveJob(job) && (
          <progress
            className="block h-1 w-full"
            aria-label="Screenshot progress"
            value={job.progress_percent}
            max={100}
          />
        )}
      </div>
      <DetailsPopover
        title="Capture details"
        items={[
          { label: "Expected", value: job.timestamps.length },
          { label: "Received", value: job.captured.length },
          { label: "Missing", value: job.missing_timestamps.length },
          { label: "Worker", value: job.assigned_worker_id ?? "Unassigned" },
          {
            label: "Current timestamp",
            value: formatDuration(job.captured.at(-1)),
          },
          {
            label: "Retries",
            value: job.retry_states.reduce((n, r) => n + r.attempt_count, 0),
          },
          {
            label: "Elapsed",
            value: formatDuration(job.elapsed_seconds),
          },
          { label: "Last error", value: job.message },
        ]}
      />
    </div>
  );
}
export function CaptureActions({
  job,
  disabled = false,
}: {
  job: CaptureJob;
  disabled?: boolean;
}) {
  disabled = disabled || job.is_excluded === true;
  const client = useQueryClient();
  const [viewer, setViewer] = useState(false);
  const [pdf, setPdf] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [recapture, setRecapture] = useState(false);
  const mutation = useMutation({
    mutationFn: async (action: JobAction | "recapture") => {
      if (action === "recapture") await recaptureLecture(job);
      else await controlCapture(job.id, action);
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ["capture", "admin-session"] });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["capture"] });
      void client.invalidateQueries({ queryKey: ["pdf-library"] });
      setRecapture(false);
      setCancel(false);
    },
  });
  const run = (action: JobAction) => mutation.mutate(action);
  return (
    <>
      <div className="inline-flex flex-nowrap gap-1">
        {["completed", "cancelled", "failed"].includes(job.status) && (
          <ActionButton
            size="icon"
            tooltip="Recapture lecture"
            disabled={disabled || mutation.isPending}
            onClick={() => setRecapture(true)}
          >
            <RefreshCw size={14} />
          </ActionButton>
        )}
        {["failed", "completed"].includes(job.status) &&
          job.missing_timestamps.length === 0 && (
            <ActionButton
              size="icon"
              tooltip="Regenerate PDF"
              disabled={disabled || mutation.isPending}
              onClick={() => run("pdf")}
            >
              <RotateCcw size={14} />
            </ActionButton>
          )}
        {!["completed", "cancelled", "failed"].includes(job.status) && (
          <ActionButton
            size="icon"
            tooltip="Cancel capture"
            disabled={disabled || mutation.isPending}
            onClick={() => setCancel(true)}
          >
            <Square size={14} />
          </ActionButton>
        )}
        {job.captured.length > 0 && (
          <ActionButton
            size="icon"
            tooltip="Preview screenshots"
            onClick={() => setViewer(true)}
          >
            <Images size={14} />
          </ActionButton>
        )}
        {job.pdf_size > 0 && (
          <>
            <ActionButton
              size="icon"
              tooltip="Preview PDF"
              onClick={() => setPdf(true)}
            >
              <FileText size={14} />
            </ActionButton>
            <ActionLink
              tooltip="Download PDF"
              aria-label="Download PDF"
              href={captureUrl(`jobs/${job.id}/pdf`)}
            >
              <Download size={14} />
            </ActionLink>
          </>
        )}
      </div>
      {mutation.error && (
        <p role="alert" className="text-xs text-red-700">
          {mutation.error.message}
        </p>
      )}
      {viewer && (
        <ScreenshotViewer
          job={job}
          canRetry={false}
          onClose={() => setViewer(false)}
          onRetry={() => {}}
        />
      )}
      <Modal
        open={pdf}
        title={`PDF — ${job.request.title}`}
        size="fullscreen"
        onClose={() => setPdf(false)}
      >
        {pdf && (
          <iframe
            title="Capture PDF preview"
            src={captureUrl(`jobs/${job.id}/pdf?preview=true`)}
            className="h-[75vh] w-full"
          />
        )}
      </Modal>
      <ConfirmDialog
        open={recapture}
        title="Recapture lecture"
        description="Queue a separate stream job with the same timestamps? Original screenshots and PDF remain available."
        confirmLabel="Queue new capture"
        isPending={mutation.isPending}
        onConfirm={() => mutation.mutate("recapture")}
        onClose={() => setRecapture(false)}
      />
      <ConfirmDialog
        open={cancel}
        title="Cancel capture"
        description="Stop this job? Saved screenshots remain available."
        confirmLabel="Cancel capture"
        isPending={mutation.isPending}
        onConfirm={() => run("cancel")}
        onClose={() => setCancel(false)}
      />
    </>
  );
}
