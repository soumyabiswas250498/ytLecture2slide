import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import {
  captureUrl,
  getScreenshotPage,
  type CaptureJob,
} from "@/services/capture";

export function ScreenshotViewer({
  job,
  onClose,
  onRetry,
  canRetry = true,
}: {
  job: CaptureJob;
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
  const move = (offset: number) =>
    setIndex((current) =>
      Math.max(0, Math.min(job.timestamps.length - 1, current + offset)),
    );
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      setIndex((current) =>
        Math.max(0, Math.min(job.timestamps.length - 1, current + offset)),
      );
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [job.timestamps.length]);
  return (
    <Modal
      open
      title={`Screenshots — ${job.request.title}`}
      size="fullscreen"
      onClose={onClose}
    >
      <div tabIndex={0} className="space-y-3 outline-none">
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={index === 0} onClick={() => move(-1)}>
            Previous
          </Button>
          <span>
            {index + 1}/{job.timestamps.length} · {job.timestamps[index]}{" "}
            seconds
          </span>
          <Button
            disabled={index >= job.timestamps.length - 1}
            onClick={() => move(1)}
          >
            Next
          </Button>
          <span className="text-xs">Use ← / → keys</span>
        </div>
        {frames.isPending ? (
          <p role="status">Loading screenshots…</p>
        ) : frames.error ? (
          <p role="alert">{frames.error.message}</p>
        ) : item?.frame && failedTimestamp !== item.timestamp ? (
          <>
            <p>
              {item.frame.width} × {item.frame.height} native pixels
            </p>
            <button
              type="button"
              title="Toggle enlarged image"
              aria-label="Toggle enlarged image"
              className="block w-full overflow-auto"
              onClick={() => setEnlarged(!enlarged)}
            >
              <img
                key={item.timestamp}
                onError={() => setFailedTimestamp(item.timestamp)}
                src={captureUrl(`jobs/${job.id}/screenshots/${item.timestamp}`)}
                alt={`Screenshot at ${item.timestamp} seconds`}
                className={
                  enlarged ? "max-w-none" : "mx-auto max-h-[65vh] max-w-full"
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
              <p>Missing screenshot at {job.timestamps[index]} seconds.</p>
            )}
            {canRetry && job.status !== "cancelled" && (
              <Button onClick={() => onRetry(job.timestamps[index])}>
                Retry timestamp
              </Button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
