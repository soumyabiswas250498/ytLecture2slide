import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ScrollText } from "lucide-react";
import { ActionButton } from "@/components/shared/action-button";
import { DataTable } from "@/components/shared/data-table";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { formatISTDateTime } from "@/lib/utils";
import { listPipelineRuns, type PipelineRun } from "@/services/pipeline";

export function ProcessingJobsPage() {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<PipelineRun | null>(null);
  const query = useQuery({
    queryKey: ["processing-history", page],
    queryFn: ({ signal }) => listPipelineRuns(page, 20, signal),
  });
  return (
    <PageContainer>
      <PageHeader
        eyebrow="WORKSPACE"
        title="Processing Jobs"
        description="Historical processing runs are read-only. Start, pause, resume and cancel lecture capture in the paired Chrome extension."
      />
      {query.isPending ? (
        <LoadingState message="Loading processing history…" />
      ) : query.isError ? (
        <ErrorState
          message={query.error.message}
          onRetry={() => void query.refetch()}
        />
      ) : query.data.total === 0 ? (
        <EmptyState
          title="No processing history"
          description="Capture jobs remain available in the paired Chrome extension."
        />
      ) : (
        <>
          <DataTable>
            <thead>
              <tr>
                <th className="p-2 text-left">Run</th>
                <th className="p-2 text-left">Recorded status</th>
                <th className="p-2 text-left">Created</th>
                <th className="p-2 text-right">Details</th>
              </tr>
            </thead>
            <tbody>
              {query.data.items.map((run) => (
                <tr key={run.id} className="border-t border-border text-xs">
                  <td className="p-2">#{run.id}</td>
                  <td className="p-2">{run.status}</td>
                  <td className="p-2">{formatISTDateTime(run.created_at)}</td>
                  <td className="p-2 text-right">
                    <ActionButton
                      tooltip={`View logs for run #${run.id}`}
                      ariaLabel={`View logs for run #${run.id}`}
                      onClick={() => setSelected(run)}
                    >
                      <ScrollText size={14} aria-hidden="true" />
                    </ActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          {query.data.total_pages > 1 && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= query.data.total_pages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
      <Modal
        open={selected !== null}
        title={`Run #${selected?.id ?? ""} Execution Logs`}
        onClose={() => setSelected(null)}
      >
        <div className="space-y-2 text-xs">
          {selected?.videos.map((video) => (
            <p key={video.id}>
              {video.video_title}: {video.status}
              {video.error ? ` — ${video.error}` : ""}
            </p>
          ))}
          {selected?.logs.map((entry, index) => (
            <p key={index}>
              {formatISTDateTime(entry.timestamp)} · {entry.level} ·{" "}
              {entry.message}
            </p>
          ))}
          {selected?.logs.length === 0 && <p>No recorded logs.</p>}
        </div>
      </Modal>
    </PageContainer>
  );
}
