import type { ExecutionEvent } from "@/services/stream";

export function formatEvent(event: ExecutionEvent): string {
  const date = new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(new Date(event.at * 1000));
  return `${date} [${event.severity}] [${event.stage}] ${event.job_id}: ${event.message}`;
}
