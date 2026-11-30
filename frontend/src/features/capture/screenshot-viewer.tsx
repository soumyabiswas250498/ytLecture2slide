import { formatDuration } from "@/lib/utils";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { captureUrl, getScreenshotPage } from "@/services/capture";

export function ScreenshotViewer({
  job,
  onClose,
  onRetry,
  canRetry = true,
}: {
  job: {
    id: string;
    request: { title: string };
    status: string;
    timestamps: number[];
    screenshot_count?: number;
  };
  onClose: () => void;
  onRetry: (timestamp: number) => void;
  canRetry?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [enlarged, setEnlarged] = useState(false);
  const [failedTimestamp, setFailedTimestamp] = useState<number>();
  const page = Math.floor(index / 20) + 1;
  const frames = useQuery({
    queryKey: ["capture", "screenshots", job.id, page],
    queryFn: ({ signal }) => getScreenshotPage(job.id, page, signal),
    refetchInterval: ["queued", "assigned", "capturing", "retrying"].includes(
      job.status,
    )
      ? 5000
      : false,
  });
  const item = frames.data?.items[index % 20];
  const count =
    frames.data?.total ?? job.screenshot_count ?? job.timestamps.length;
  const timestamp = item?.timestamp ?? job.timestamps[index];
  const move = (offset: number) =>
    setIndex((current) => Math.max(0, Math.min(count - 1, current + offset)));
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.key === "Home") {
        event.preventDefault();
        setIndex(0);
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        setIndex(count - 1);
        return;
      }
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      setIndex((current) => Math.max(0, Math.min(count - 1, current + offset)));
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [count]);
  return (
    <Modal
      open
      title={`Screenshots — ${job.request.title}`}
      size="fullscreen"
      onClose={onClose}
    >
      <div tabIndex={0} className="flex h-full flex-col gap-2 outline-none">
        <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
          <Button size="sm" disabled={index === 0} onClick={() => setIndex(0)}>
            First
          </Button>
          <Button disabled={index === 0} onClick={() => move(-1)}>
            Previous
          </Button>
          <span>
            {index + 1}/{count} · {formatDuration(timestamp)}
          </span>
          <Button disabled={index >= count - 1} onClick={() => move(1)}>
            Next
          </Button>
          <Button
            size="sm"
            disabled={index === count - 1}
            onClick={() => setIndex(count - 1)}
          >
            Last
          </Button>
          <label>
            Frame{" "}
            <input
              aria-label="Frame number"
              className="w-20 rounded border p-1"
              type="number"
              min={1}
              max={count}
              value={index + 1}
              onChange={(e) => {
                if (Number.isFinite(e.target.valueAsNumber))
                  setIndex(
                    Math.max(
                      0,
                      Math.min(count - 1, e.target.valueAsNumber - 1),
                    ),
                  );
              }}
            />
          </label>
          <Button size="sm" onClick={() => setEnlarged(!enlarged)}>
            {enlarged ? "Fit to screen" : "Native resolution"}
          </Button>
          <span>← / → · Home / End</span>
        </div>
        {frames.isPending ? (
          <p role="status">Loading screenshots…</p>
        ) : frames.error ? (
          <p role="alert">{frames.error.message}</p>
        ) : item?.frame && failedTimestamp !== item.timestamp ? (
          <>
            <p className="text-xs">
              {item.frame.width} × {item.frame.height} native pixels
            </p>
            <button
              type="button"
              title="Toggle enlarged image"
              aria-label="Toggle enlarged image"
              className="flex min-h-0 w-full flex-1 items-center justify-center overflow-auto"
              onClick={() => setEnlarged(!enlarged)}
            >
              <img
                key={item.timestamp}
                onError={() => setFailedTimestamp(item.timestamp)}
                src={captureUrl(`jobs/${job.id}/screenshots/${item.timestamp}`)}
                alt={`Screenshot at ${formatDuration(item.timestamp)}`}
                className={
                  enlarged
                    ? "max-w-none shrink-0"
                    : "h-full max-h-full max-w-full object-contain"
                }
              />
            </button>
          </>
        ) : (
          <div>
            {failedTimestamp === item?.timestamp ? (
              <>
                <p role="alert">
                  Image unavailable. Check your administrator session or retry
                  this timestamp.
                </p>
                <Button
                  onClick={() => {
                    setFailedTimestamp(undefined);
                    void frames.refetch();
                  }}
                >
                  Reload screenshot
                </Button>
              </>
            ) : (
              <p>Missing screenshot at {formatDuration(timestamp)}.</p>
            )}
            {canRetry && job.status !== "cancelled" && (
              <Button onClick={() => onRetry(timestamp)}>
                Retry timestamp
              </Button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
