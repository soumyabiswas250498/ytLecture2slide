import { useCaptureSession } from "@/features/capture/use-capture-session";
import { CaptureSessionNotice } from "@/features/capture/capture-session";
import { getCaptureStats } from "@/services/capture";
import { StatCard } from "@/components/shared/stat-card";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { getHealth } from "@/services/api";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/states";
import { Button } from "@/components/ui/button";

export function Dashboard() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => getHealth(signal),
  });
  const session = useCaptureSession();
  const stats = useQuery({
    queryKey: ["capture", "stats"],
    queryFn: ({ signal }) => getCaptureStats(signal),
    enabled: session.data?.authenticated === true,
    refetchInterval: 5000,
    retry: false,
  });
  return (
    <PageContainer>
      <PageHeader
        eyebrow="YOUR WORKSPACE"
        title="Dashboard"
        description="A home for your lectures. Video discovery, Chrome lecture capture, and PDF downloads."
      />
      <CaptureSessionNotice>
        <section
          aria-label="Capture overview"
          className="grid grid-cols-2 gap-3 lg:grid-cols-5"
        >
          {stats.data &&
            Object.entries({
              "Discovered videos": stats.data.discovered,
              "Eligible unprocessed": stats.data.eligible_unprocessed,
              "Queued videos": stats.data.queued,
              "Active captures": stats.data.active,
              "Completed videos": stats.data.completed,
              "Needs attention": stats.data.attention,
              "Available PDFs": stats.data.pdfs,
              "Connected extensions": stats.data.connected_extensions,
              "Active workers": `${stats.data.active_workers}/${stats.data.capacity}`,
            }).map(([label, value]) => (
              <StatCard key={label} label={label} value={value} />
            ))}
          {stats.error && <p role="alert">{stats.error.message}</p>}
        </section>
      </CaptureSessionNotice>
      <section
        className="rounded-lg border border-border bg-white p-4"
        aria-labelledby="connection-title"
      >
        <div className="mb-3 flex items-center gap-2">
          <CircleCheck size={16} aria-hidden="true" />
          <h2 id="connection-title" className="text-sm font-semibold">
            Backend connection
          </h2>
        </div>
        {health.isPending ? (
          <LoadingState message="Checking backend connection…" />
        ) : health.isError ? (
          <ErrorState
            message={health.error.message}
            onRetry={() => {
              void health.refetch();
            }}
          />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-sm">
              <span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-600" />
              Backend is healthy
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={health.isFetching}
              onClick={() => {
                void health.refetch();
              }}
            >
              {health.isFetching ? "Checking…" : "Check again"}
            </Button>
          </div>
        )}
      </section>
      {stats.data?.discovered === 0 && (
        <EmptyState
          title="Your lecture library starts here"
          description="Discover lectures in Channels, then queue them from Videos."
        />
      )}
    </PageContainer>
  );
}
