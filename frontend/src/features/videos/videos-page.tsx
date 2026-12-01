import { ExecutionLogs } from "@/features/capture/execution-logs";
import { formatDuration, formatISTDateTime as formatIST } from "@/lib/utils";
import { PdfPreviewModal } from "@/features/library/pdf-preview-modal";
import { PdfActions } from "@/features/capture/artifact-actions";
import { useCaptureSession } from "@/features/capture/use-capture-session";
import {
  StreamActions,
  StreamProgress,
} from "@/features/capture/stream-controls";
import { CaptureSessionNotice } from "@/features/capture/capture-session";
import { VideoCaptureToolbar } from "@/features/capture/video-capture-toolbar";
import { listStreamJobs, queueStreams, isLiveStream } from "@/services/stream";
import { ActionButton, ActionLink } from "@/components/shared/action-button";
import { Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, RefreshCw, Search, X } from "lucide-react";
import { DataTable } from "@/components/shared/data-table";
import { VideoDetails as DetailsPopover } from "./video-details";
import { FilterToolbar } from "@/components/shared/filter-toolbar";
import { NotificationAlert } from "@/components/shared/notification-alert";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Select, type SelectOption } from "@/components/ui/select";
import { ApiError } from "@/services/api";
import { listChannels } from "@/services/channels";
import {
  getVideoSummary,
  listVideos,
  runChannelDiscovery,
  runDiscovery,
  type DiscoveryRun,
  type EligibilityFilter,
} from "@/services/videos";

const PAGE_SIZE = 20;

const ELIGIBILITY_OPTIONS: readonly SelectOption<EligibilityFilter>[] = [
  { value: "all", label: "All videos" },
  { value: "eligible", label: "Eligible videos" },
  { value: "excluded", label: "Excluded videos" },
];

type SortBy = "published_at" | "discovered_at" | "title" | "duration_seconds";
type SortOrder = "asc" | "desc";

const SORT_OPTIONS: readonly SelectOption<string>[] = [
  { value: "published_at:desc", label: "Newest published" },
  { value: "published_at:asc", label: "Oldest published" },
  { value: "discovered_at:desc", label: "Recently discovered" },
  { value: "duration_seconds:desc", label: "Longest first" },
  { value: "title:asc", label: "Title A–Z" },
];

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return "An unexpected error occurred.";
}

export function VideosPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [channelIdFilter, setChannelIdFilter] = useState<number | undefined>(
    undefined,
  );
  const session = useCaptureSession();
  const [selected, setSelected] = useState<number[]>([]);
  const [pdfPreview, setPdfPreview] = useState<{
    id: number;
    title: string;
    jobId?: string | null;
  } | null>(null);
  const [eligibilityFilter, setEligibilityFilter] =
    useState<EligibilityFilter>("all");
  const [publishedAfterDate, setPublishedAfterDate] = useState("");
  const [publishedBeforeDate, setPublishedBeforeDate] = useState("");
  const [sortBy, setSortBy] = useState<SortBy>("published_at");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");
  const [page, setPage] = useState(1);
  const [lastRun, setLastRun] = useState<DiscoveryRun | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const handleSearchChange = (value: string) => {
    setSearch(value);
  };
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const channelsQuery = useQuery({
    queryKey: ["channels", "videos-filter"],
    queryFn: ({ signal }) => listChannels({ page: 1, pageSize: 100 }, signal),
  });

  const channelNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const ch of channelsQuery.data?.items ?? []) {
      map.set(ch.id, ch.name);
    }
    return map;
  }, [channelsQuery.data]);

  const channelOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: "", label: "All channels" },
      ...(channelsQuery.data?.items ?? []).map((ch) => ({
        value: String(ch.id),
        label: ch.name,
      })),
    ],
    [channelsQuery.data],
  );

  const summaryQuery = useQuery({
    queryKey: ["video-summary"],
    queryFn: ({ signal }) => getVideoSummary(signal),
  });

  const publishedAfterIso = publishedAfterDate
    ? `${publishedAfterDate}T00:00:00+05:30`
    : undefined;
  const publishedBeforeIso = publishedBeforeDate
    ? `${publishedBeforeDate}T23:59:59+05:30`
    : undefined;

  const videosQuery = useQuery({
    queryKey: [
      "videos",
      debouncedSearch,
      channelIdFilter,
      eligibilityFilter,
      publishedAfterIso,
      publishedBeforeIso,
      sortBy,
      sortOrder,
      page,
    ],
    queryFn: ({ signal }) =>
      listVideos(
        {
          search: debouncedSearch || undefined,
          channel_id: channelIdFilter,
          eligibility: eligibilityFilter,
          published_after: publishedAfterIso,
          published_before: publishedBeforeIso,
          sort_by: sortBy,
          sort_order: sortOrder,
          page,
          page_size: PAGE_SIZE,
        },
        signal,
      ),
  });

  const captureJobs = useQuery({
    queryKey: [
      "capture",
      "video-jobs",
      videosQuery.data?.items.map((video) => video.id),
    ],
    queryFn: ({ signal }) =>
      listStreamJobs(
        {
          video_ids: videosQuery.data?.items.map((video) => video.id),
          page_size: 100,
        },
        signal,
      ),
    enabled:
      session.data?.authenticated === true &&
      (videosQuery.data?.items.length ?? 0) > 0,
    refetchInterval: (q) =>
      q.state.data?.items.some(isLiveStream) ? 2000 : 15000,
    retry: false,
  });
  const jobs = captureJobs.data?.items ?? [];
  const queue = useMutation({
    mutationFn: (id: number) => queueStreams([id]),
    onSuccess: (result) => {
      if (!result.created.length)
        setMutationError(
          `Job not queued: ${result.skipped[0]?.reason ?? "unknown reason"}`,
        );
      void queryClient.invalidateQueries({ queryKey: ["capture"] });
    },
    onError: (error) => setMutationError(error.message),
  });
  const discoverMutation = useMutation({
    mutationFn: () => runDiscovery(),
    onSuccess: (run) => {
      setLastRun(run);
      setMutationError(null);
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
      void queryClient.invalidateQueries({ queryKey: ["video-summary"] });
    },
    onError: (err) => setMutationError(getErrorMessage(err)),
  });

  const discoverChannelMutation = useMutation({
    mutationFn: (channelId: number) => runChannelDiscovery(channelId),
    onSuccess: (run) => {
      setLastRun(run);
      setMutationError(null);
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
      void queryClient.invalidateQueries({ queryKey: ["video-summary"] });
    },
    onError: (err) => setMutationError(getErrorMessage(err)),
  });

  const isDiscovering =
    discoverMutation.isPending || discoverChannelMutation.isPending;
  const summary = summaryQuery.data;
  const videoList = videosQuery.data;
  const selectedChannelName =
    channelIdFilter !== undefined
      ? channelNameById.get(channelIdFilter)
      : undefined;

  const hasActiveFilters = Boolean(
    debouncedSearch ||
    channelIdFilter !== undefined ||
    eligibilityFilter !== "all" ||
    publishedAfterDate ||
    publishedBeforeDate,
  );

  const resetFilters = () => {
    setSearch("");
    setDebouncedSearch("");
    setChannelIdFilter(undefined);
    setEligibilityFilter("all");
    setPublishedAfterDate("");
    setPublishedBeforeDate("");
    setPage(1);
  };

  return (
    <PageContainer>
      {/* 1. Page heading and Discover Videos action */}
      <PageHeader
        eyebrow="WORKSPACE"
        title="Videos"
        actions={
          <>
            {channelIdFilter !== undefined && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => discoverChannelMutation.mutate(channelIdFilter)}
                disabled={isDiscovering}
                aria-busy={discoverChannelMutation.isPending}
              >
                <RefreshCw
                  size={14}
                  className={
                    discoverChannelMutation.isPending ? "animate-spin" : ""
                  }
                  aria-hidden="true"
                />
                {discoverChannelMutation.isPending
                  ? "Discovering channel…"
                  : `Discover ${selectedChannelName ?? "Channel"}`}
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => discoverMutation.mutate()}
              disabled={isDiscovering}
              aria-busy={discoverMutation.isPending}
            >
              <RefreshCw
                size={14}
                className={discoverMutation.isPending ? "animate-spin" : ""}
                aria-hidden="true"
              />
              {discoverMutation.isPending ? "Discovering…" : "Discover Videos"}
            </Button>
          </>
        }
      />

      {mutationError && (
        <NotificationAlert
          tone="error"
          summary={mutationError}
          onDismiss={() => setMutationError(null)}
        />
      )}

      {lastRun && (
        <NotificationAlert
          tone={lastRun.errors.length > 0 ? "warning" : "success"}
          summary={`Discovery complete — ${lastRun.new_videos_added} new video${lastRun.new_videos_added !== 1 ? "s" : ""} added`}
          onDismiss={() => setLastRun(null)}
          details={
            <div className="space-y-1.5">
              <p>
                Channels checked: {lastRun.channels_checked} · Found:{" "}
                {lastRun.videos_found} · Skipped:{" "}
                {lastRun.existing_videos_skipped} · Duration rejected:{" "}
                {lastRun.videos_rejected_duration} · Livestreams deferred:{" "}
                {lastRun.livestreams_deferred} · API requests:{" "}
                {lastRun.api_requests_made} (search:{" "}
                {lastRun.search_requests_made}) ·{" "}
                {formatDuration(lastRun.duration_seconds)}
              </p>
              {lastRun.errors.length > 0 && (
                <ul className="list-inside list-disc text-red-800">
                  {lastRun.errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              )}
            </div>
          }
        />
      )}

      {/* 2. Compact summary statistics */}
      <section
        aria-label="Video summary"
        className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      >
        <StatCard label="Total videos" value={summary?.total ?? "—"} />
        <StatCard
          label="Eligible"
          value={summary?.eligible ?? "—"}
          tone="success"
        />
        <StatCard
          label="Excluded"
          value={summary?.excluded ?? "—"}
          tone="muted"
        />
        <StatCard
          label="Latest run"
          value={
            summary?.latest_discovery_at
              ? formatIST(summary.latest_discovery_at)
              : "—"
          }
        />
      </section>

      {/* 3. Search and filter toolbar */}
      <FilterToolbar ariaLabel="Filters">
        <div className="relative min-w-[180px] flex-1">
          <Search
            size={14}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search videos by title"
            placeholder="Search by title…"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="h-9 w-full rounded-md border border-border bg-white py-1.5 pr-3 pl-8 text-sm focus:border-primary focus:outline-none"
          />
        </div>

        <Select
          ariaLabel="Filter by channel"
          value={channelIdFilter !== undefined ? String(channelIdFilter) : ""}
          options={channelOptions}
          onValueChange={(val) => {
            setChannelIdFilter(val ? Number(val) : undefined);
            setPage(1);
          }}
          className="w-40"
        />

        <Select
          ariaLabel="Filter by eligibility"
          value={eligibilityFilter}
          options={ELIGIBILITY_OPTIONS}
          onValueChange={(val) => {
            setEligibilityFilter(val);
            setPage(1);
          }}
          className="w-36"
        />

        <input
          type="date"
          aria-label="Published after"
          title="Published after"
          value={publishedAfterDate}
          onChange={(e) => {
            setPublishedAfterDate(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-md border border-border bg-white px-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
        />

        <input
          type="date"
          aria-label="Published before"
          title="Published before"
          value={publishedBeforeDate}
          onChange={(e) => {
            setPublishedBeforeDate(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-md border border-border bg-white px-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
        />

        <Select
          ariaLabel="Sort videos"
          value={`${sortBy}:${sortOrder}`}
          options={SORT_OPTIONS}
          onValueChange={(val) => {
            const [by, order] = val.split(":") as [SortBy, SortOrder];
            setSortBy(by);
            setSortOrder(order);
            setPage(1);
          }}
          className="w-44"
        />

        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            <X size={14} aria-hidden="true" />
            Clear filters
          </Button>
        )}
      </FilterToolbar>

      <CaptureSessionNotice>
        <VideoCaptureToolbar
          selected={selected}
          onClear={() => setSelected([])}
          filters={{
            eligibility: eligibilityFilter,
            search: debouncedSearch || undefined,
            channel_id: channelIdFilter,
            published_after: publishedAfterIso,
            published_before: publishedBeforeIso,
          }}
        />
      </CaptureSessionNotice>
      {captureJobs.error && <p role="alert">{captureJobs.error.message}</p>}
      {/* 5. Video table */}
      {videosQuery.isLoading ? (
        <LoadingState message="Loading videos…" />
      ) : videosQuery.isError ? (
        <ErrorState
          message={getErrorMessage(videosQuery.error)}
          onRetry={() => videosQuery.refetch()}
        />
      ) : videoList && videoList.total > 0 ? (
        <div className="space-y-3">
          <DataTable>
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase">
                <th className="w-px px-3 py-1.5 text-left font-semibold">
                  <input
                    type="checkbox"
                    aria-label="Select all eligible videos on page"
                    disabled={!session.data?.authenticated}
                    checked={
                      (videoList?.items.filter((video) => !video.is_excluded)
                        .length ?? 0) > 0 &&
                      videoList!.items
                        .filter((video) => !video.is_excluded)
                        .every((video) => selected.includes(video.id))
                    }
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [
                              ...new Set([
                                ...selected,
                                ...videoList!.items
                                  .filter((video) => !video.is_excluded)
                                  .map((video) => video.id),
                              ]),
                            ]
                          : selected.filter(
                              (id) =>
                                !videoList!.items.some(
                                  (video) => video.id === id,
                                ),
                            ),
                      )
                    }
                  />
                </th>
                <th className="w-60 min-w-60 px-3 py-1.5 text-left font-semibold">
                  Video
                </th>
                <th className="w-px whitespace-nowrap px-3 py-1.5 text-left font-semibold">
                  Channel
                </th>
                <th className="w-px whitespace-nowrap px-3 py-1.5 text-left font-semibold">
                  Duration
                </th>
                <th className="w-px whitespace-nowrap px-3 py-1.5 text-left font-semibold">
                  Published
                </th>
                <th className="w-px whitespace-nowrap px-3 py-1.5 text-left font-semibold">
                  Eligibility
                </th>
                <th className="w-90 px-3 py-1.5 text-center font-semibold">
                  Processing
                </th>
                <th className="w-px whitespace-nowrap px-3 py-1.5 text-center font-semibold">
                  PDF
                </th>
                <th className="w-px whitespace-nowrap px-3 py-1.5 text-left font-semibold">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {videoList.items.map((video) => {
                const channelLabel =
                  (video.channel_id !== null
                    ? channelNameById.get(video.channel_id)
                    : undefined) ??
                  video.channel_name ??
                  (video.channel_id !== null
                    ? `Channel #${video.channel_id}`
                    : "Unknown Channel");
                const job = jobs.find((item) => item.video_db_id === video.id);
                const hasPdf = Boolean(
                  job?.pdf_size || video.pdf_available || video.pdf_job_id,
                );
                const disabled =
                  video.is_excluded || !session.data?.authenticated;
                return (
                  <tr
                    key={video.id}
                    data-excluded={video.is_excluded ? "true" : "false"}
                    className={
                      video.is_excluded
                        ? "align-top bg-muted/40 text-muted-foreground opacity-80"
                        : "align-top transition-colors hover:bg-muted/20"
                    }
                  >
                    <td className="px-3 py-1.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${video.title}`}
                        disabled={
                          video.is_excluded || !session.data?.authenticated
                        }
                        checked={selected.includes(video.id)}
                        onChange={(event) =>
                          setSelected((current) =>
                            event.target.checked
                              ? [...current, video.id]
                              : current.filter((id) => id !== video.id),
                          )
                        }
                      />
                    </td>
                    <td className="w-60 max-w-60 px-3 py-1.5">
                      <p
                        title={video.title}
                        className="truncate text-xs font-medium leading-snug"
                      >
                        {video.title}
                      </p>
                      <div className="mt-1 flex flex-nowrap items-center gap-1">
                        {video.thumbnail_url && (
                          <img
                            loading="lazy"
                            className="h-8 w-14 shrink-0 rounded object-cover"
                            src={video.thumbnail_url}
                            alt={`Thumbnail for ${video.title}`}
                          />
                        )}
                        <ActionLink
                          href={video.video_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          tooltip="Open original YouTube video"
                          aria-label={`Watch ${video.title} on YouTube`}
                        >
                          <ExternalLink size={14} />
                        </ActionLink>
                        <DetailsPopover
                          title="Video metadata"
                          ariaLabel={`View details for ${video.title}`}
                          items={[
                            { label: "Title", value: video.title },
                            { label: "Channel", value: channelLabel },
                            {
                              label: "Published",
                              value: formatIST(video.published_at),
                            },
                            {
                              label: "Duration",
                              value: formatDuration(video.duration_seconds),
                            },
                            { label: "URL", value: video.video_url },
                            {
                              label: "Discovered",
                              value: formatIST(video.discovered_at),
                            },
                            {
                              label: "YouTube ID",
                              value: video.youtube_video_id,
                            },
                            { label: "Description", value: video.description },
                          ]}
                        />
                      </div>
                      {video.is_excluded && (
                        <span
                          className="text-xs"
                          title={
                            video.excluded_keywords.length
                              ? `Excluded by keyword(s): ${video.excluded_keywords.join(", ")}`
                              : "Title does not match any include keyword"
                          }
                        >
                          {video.excluded_keywords.join(", ") ||
                            "No include keyword matched"}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted-foreground">
                      {channelLabel}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-xs tabular-nums text-muted-foreground">
                      {formatDuration(video.duration_seconds)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted-foreground">
                      {formatIST(video.published_at)}
                    </td>
                    <td className="px-3 py-1.5 text-xs">
                      <StatusBadge
                        label={video.is_excluded ? "Excluded" : "Eligible"}
                        tone={video.is_excluded ? "warning" : "success"}
                      />
                    </td>
                    <td className="w-90 px-3 py-1.5 text-center">
                      <div className="mx-auto w-84 [&>div>div:first-child]:justify-center">
                        {session.data?.authenticated &&
                        !captureJobs.isPending &&
                        !captureJobs.isError ? (
                          <StreamProgress
                            job={job}
                            statusAction={<ExecutionLogs jobId={job?.id} />}
                          />
                        ) : (
                          <span>—</span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-center text-xs">
                      <div className="flex flex-nowrap items-center justify-center gap-1">
                        {job &&
                          (job.captured.length > 0 || job.pdf_size > 0) && (
                            <StreamActions
                              job={job}
                              disabled={disabled}
                              section="artifacts"
                            />
                          )}
                        {hasPdf && !job?.pdf_size && (
                          <PdfActions
                            videoId={video.id}
                            jobId={video.pdf_job_id}
                            onPreview={() =>
                              setPdfPreview({
                                id: video.id,
                                title: video.title,
                                jobId: video.pdf_job_id,
                              })
                            }
                          />
                        )}
                        {!hasPdf && <span>—</span>}
                      </div>
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="flex flex-nowrap items-center gap-1">
                        {job ? (
                          <StreamActions
                            job={job}
                            disabled={disabled}
                            section="processing"
                          />
                        ) : !disabled &&
                          !hasPdf &&
                          !captureJobs.isPending &&
                          !captureJobs.isError ? (
                          <ActionButton
                            size="icon"
                            tooltip="Start processing"
                            disabled={queue.isPending}
                            onClick={() => queue.mutate(video.id)}
                          >
                            <Play size={14} />
                          </ActionButton>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>

          {/* 6. Pagination */}
          {videoList.total_pages > 1 && (
            <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
              <span>
                Page {videoList.page} of {videoList.total_pages} (
                {videoList.total} videos)
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= videoList.total_pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <EmptyState
          title="No videos discovered yet"
          description="Click 'Discover Videos' to search for lecture videos from your registered channels."
        />
      )}
      <PdfPreviewModal
        open={pdfPreview !== null}
        videoId={pdfPreview?.id ?? null}
        title={pdfPreview?.title ?? "PDF preview"}
        captureJobId={pdfPreview?.jobId}
        onClose={() => setPdfPreview(null)}
      />
    </PageContainer>
  );
}
