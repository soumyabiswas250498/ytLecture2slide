import { PdfPreviewModal } from "@/features/library/pdf-preview-modal";
import { pdfDownloadUrl } from "@/services/pdfs";
import { FileText, Download } from "lucide-react";
import { useCaptureSession } from "@/features/capture/use-capture-session";
import {
  CaptureActions,
  CaptureProgress,
} from "@/features/capture/capture-controls";
import { CaptureSessionNotice } from "@/features/capture/capture-session";
import { VideoCaptureToolbar } from "@/features/capture/video-capture-toolbar";
import { listCaptureJobs, queueCaptures, isLiveJob } from "@/services/capture";
import { ActionButton } from "@/components/shared/action-button";
import { Camera } from "lucide-react";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, RefreshCw, Search, X } from "lucide-react";
import { DataTable } from "@/components/shared/data-table";
import { DetailsPopover } from "@/components/shared/details-popover";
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

function formatDuration(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds));
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatIST(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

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
    clearTimeout(
      (window as unknown as Record<string, ReturnType<typeof setTimeout>>)
        ._videoSearchTimer,
    );
    (
      window as unknown as Record<string, ReturnType<typeof setTimeout>>
    )._videoSearchTimer = setTimeout(() => {
      setDebouncedSearch(value);
      setPage(1);
    }, 300);
  };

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
      listCaptureJobs(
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
      q.state.data?.items.some(isLiveJob) ? 2000 : 15000,
    retry: false,
  });
  const jobs = captureJobs.data?.items ?? [];
  const queue = useMutation({
    mutationFn: (id: number) => queueCaptures([id]),
    onSuccess: () => {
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
                {lastRun.duration_seconds.toFixed(1)}s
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
                <th className="w-14 px-1.5 py-1.5 text-left font-semibold">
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
                <th className="px-2 py-1.5 text-left font-semibold">Title</th>
                <th className="px-2 py-1.5 text-left font-semibold">Channel</th>
                <th className="px-2 py-1.5 text-left font-semibold">
                  Duration
                </th>
                <th className="px-2 py-1.5 text-left font-semibold">
                  Published
                </th>
                <th className="px-2 py-1.5 text-left font-semibold">
                  Eligibility
                </th>
                <th className="px-2 py-1.5 text-left font-semibold">
                  Screenshots
                </th>
                <th className="px-2 py-1.5 text-left font-semibold">PDF</th>
                <th className="px-2 py-1.5 text-left font-semibold">Actions</th>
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
                    <td className="px-1.5 py-1.5">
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
                    <td className="max-w-[200px] px-2 py-1.5">
                      <p className="line-clamp-2 text-xs font-medium leading-snug">
                        {video.title}
                      </p>
                      {video.thumbnail_url && (
                        <img
                          loading="lazy"
                          className="mt-1 h-8 w-14 rounded object-cover"
                          src={video.thumbnail_url}
                          alt={`Thumbnail for ${video.title}`}
                        />
                      )}
                      {video.is_excluded && (
                        <span
                          className="text-xs"
                          title={`Excluded by keyword(s): ${video.excluded_keywords.join(", ")}`}
                        >
                          {video.excluded_keywords.join(", ")}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs text-muted-foreground">
                      {channelLabel}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs tabular-nums text-muted-foreground">
                      {formatDuration(video.duration_seconds)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs text-muted-foreground">
                      {formatIST(video.published_at)}
                    </td>
                    <td className="px-2 py-1.5 text-xs">
                      <StatusBadge
                        label={video.is_excluded ? "Excluded" : "Eligible"}
                        tone={video.is_excluded ? "warning" : "success"}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      {session.data?.authenticated &&
                      !captureJobs.isPending &&
                      !captureJobs.isError ? (
                        <CaptureProgress
                          job={jobs.find((job) => job.video_db_id === video.id)}
                        />
                      ) : (
                        <span>—</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-xs">
                      {jobs.find((job) => job.video_db_id === video.id)
                        ?.pdf_size || video.pdf_available
                        ? "Available"
                        : "—"}
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex flex-nowrap items-center gap-1">
                        <a
                          href={video.video_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open original YouTube video"
                          aria-label={`Watch ${video.title} on YouTube`}
                          className="inline-flex h-8 w-8 items-center justify-center"
                        >
                          <ExternalLink size={14} />
                        </a>
                        {video.pdf_available && (
                          <>
                            <ActionButton
                              size="icon"
                              tooltip="Preview historical PDF"
                              onClick={() =>
                                setPdfPreview({
                                  id: video.id,
                                  title: video.title,
                                })
                              }
                            >
                              <FileText size={14} />
                            </ActionButton>
                            <a
                              href={pdfDownloadUrl(video.id)}
                              title="Download historical PDF"
                              aria-label="Download historical PDF"
                              className="inline-flex h-8 w-8 items-center justify-center"
                            >
                              <Download size={14} />
                            </a>
                          </>
                        )}
                        {jobs.find((job) => job.video_db_id === video.id) ? (
                          <CaptureActions
                            job={jobs.find(
                              (job) => job.video_db_id === video.id,
                            )!}
                            disabled={video.is_excluded}
                          />
                        ) : (
                          <ActionButton
                            size="icon"
                            tooltip="Queue screenshot capture"
                            disabled={
                              video.is_excluded ||
                              !session.data?.authenticated ||
                              queue.isPending
                            }
                            onClick={() => queue.mutate(video.id)}
                          >
                            <Camera size={14} />
                          </ActionButton>
                        )}
                        {jobs.find((job) => job.video_db_id === video.id)
                          ?.status === "cancelled" && (
                          <ActionButton
                            size="icon"
                            tooltip="Queue screenshot capture"
                            disabled={video.is_excluded || queue.isPending}
                            onClick={() => queue.mutate(video.id)}
                          >
                            <Camera size={14} />
                          </ActionButton>
                        )}
                        <DetailsPopover
                          title="Video metadata"
                          ariaLabel={`View details for ${video.title}`}
                          items={[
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
        onClose={() => setPdfPreview(null)}
      />
    </PageContainer>
  );
}
