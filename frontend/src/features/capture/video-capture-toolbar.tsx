import { useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  listCaptureJobs,
  queueCaptures,
  controlCapture,
  type JobAction,
} from "@/services/capture";
import { listVideos, type ListVideosParams } from "@/services/videos";
import { downloadPdfsZip } from "@/services/pdfs";

export function VideoCaptureToolbar({
  selected,
  onClear,
  filters,
}: {
  selected: number[];
  onClear: () => void;
  filters: ListVideosParams;
}) {
  const client = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmRecapture, setConfirmRecapture] = useState(false);
  const mutation = useMutation({
    mutationFn: async (
      action: "queue" | "recapture" | "filtered" | "zip" | JobAction,
    ) => {
      const selectedJobs = [];
      if (!["queue", "recapture", "filtered"].includes(action)) {
        for (let offset = 0; offset < selected.length; offset += 100) {
          const result = await listCaptureJobs({
            video_ids: selected.slice(offset, offset + 100),
            page_size: 100,
          });
          selectedJobs.push(...result.items);
        }
      }
      if (action === "zip") {
        const capturePdfs = selectedJobs.filter((job) => job.pdf_size > 0);
        const result = await downloadPdfsZip(
          selected.filter(
            (id) => !capturePdfs.some((job) => job.video_db_id === id),
          ),
          capturePdfs.map((job) => job.id),
        );
        const url = URL.createObjectURL(result.blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = result.filename;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return `ZIP downloaded; ${result.unavailableCount} unavailable.`;
      }
      if (
        action === "queue" ||
        action === "recapture" ||
        action === "filtered"
      ) {
        let ids = selected;
        if (action === "filtered") {
          ids = [];
          let page = 1;
          let totalPages: number;
          do {
            const result = await listVideos({
              ...filters,
              eligibility: "eligible",
              page,
              page_size: 100,
            });
            ids.push(...result.items.map((video) => video.id));
            totalPages = result.total_pages;
            page++;
          } while (page <= totalPages);
        }
        let created = 0;
        let skipped = 0;
        for (let offset = 0; offset < ids.length; offset += 200) {
          const batch = ids.slice(offset, offset + 200);
          const result =
            action === "recapture"
              ? await queueCaptures(batch, true)
              : await queueCaptures(batch);
          created += result.created.length;
          skipped += result.skipped.length;
        }
        return `${created} queued; ${skipped} skipped (excluded, duplicate or existing PDF).`;
      }
      const applicable = selectedJobs.filter(
        (job) =>
          selected.includes(job.video_db_id ?? -1) &&
          !job.is_excluded &&
          (action === "pause"
            ? ["queued", "assigned", "capturing", "retrying"].includes(
                job.status,
              )
            : action === "resume"
              ? ["paused", "awaiting_user_action"].includes(job.status)
              : action === "retry-frames"
                ? job.status === "failed"
                : !["completed", "cancelled"].includes(job.status)),
      );
      const results = await Promise.allSettled(
        applicable.map((job) =>
          controlCapture(
            job.id,
            action === "retry-frames" && job.missing_timestamps.length === 0
              ? "pdf"
              : action,
          ),
        ),
      );
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length)
        throw new Error(
          `${failures.length} of ${results.length} operations failed. Refresh and inspect job errors.`,
        );
      return `${results.length} jobs updated.`;
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["capture"] });
    },
  });
  return (
    <div className="space-y-2">
      <ConfirmDialog
        open={confirmRecapture}
        title="Recapture selected lectures"
        description="Create new capture jobs even when PDFs already exist? Existing screenshots and PDFs remain available in their original jobs."
        confirmLabel="Queue new captures"
        isPending={mutation.isPending}
        onConfirm={() => {
          setConfirmRecapture(false);
          mutation.mutate("recapture");
        }}
        onClose={() => setConfirmRecapture(false)}
      />
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel selected captures"
        description="Stop selected jobs? Saved screenshots remain available."
        confirmLabel="Cancel selected jobs"
        isPending={mutation.isPending}
        onConfirm={() => {
          setConfirmCancel(false);
          mutation.mutate("cancel");
        }}
        onClose={() => setConfirmCancel(false)}
      />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span>{selected.length} selected</span>
        {(
          [
            ["queue", "Queue selected"],
            ["recapture", "Recapture selected"],
            ["filtered", "Queue all eligible filtered"],
            ["pause", "Pause selected"],
            ["resume", "Resume selected (issues resolved)"],
            ["cancel", "Cancel selected"],
            ["retry-frames", "Retry failed"],
            ["zip", "Download selected PDFs"],
          ] as const
        ).map(([action, label]) => (
          <Button
            key={action}
            size="sm"
            variant="outline"
            disabled={
              mutation.isPending ||
              (action === "filtered" && filters.eligibility === "excluded") ||
              (action !== "filtered" && selected.length === 0)
            }
            onClick={() => {
              if (action === "recapture") {
                setConfirmRecapture(true);
                return;
              }
              if (action === "cancel") {
                setConfirmCancel(true);
                return;
              }
              mutation.mutate(action);
            }}
          >
            {label}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={onClear}>
          Clear selection
        </Button>
      </div>
      {mutation.error && (
        <p role="alert" className="text-xs text-red-700">
          {mutation.error.message}
        </p>
      )}
      {mutation.data && (
        <p role="status" className="text-xs">
          {mutation.data}
        </p>
      )}
    </div>
  );
}
