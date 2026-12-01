import { formatEvent } from "./execution-log-format";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ScrollText } from "lucide-react";
import { ActionButton } from "@/components/shared/action-button";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { getStreamLogs } from "@/services/stream";

export function ExecutionLogs({ jobId }: { jobId?: string }) {
  const [open, setOpen] = useState(false);
  const [cursors, setCursors] = useState([0]);
  const [copying, setCopying] = useState(false);
  const [copyState, setCopyState] = useState("");
  const cursor = cursors.at(-1)!;
  const query = useQuery({
    queryKey: ["capture", "execution-logs", jobId, cursor],
    queryFn: ({ signal }) => getStreamLogs(jobId!, cursor, signal),
    enabled: open && Boolean(jobId),
    refetchInterval: open ? 5000 : false,
  });
  async function copyLogs() {
    setCopying(true);
    setCopyState("");
    try {
      const lines: string[] = [];
      let after: number | null = 0;
      while (jobId && after !== null) {
        const page = await getStreamLogs(jobId, after);
        lines.push(...page.items.map(formatEvent));
        after = page.next_cursor;
      }
      await navigator.clipboard.writeText(
        lines.join("\n") || "No recorded events.",
      );
      setCopyState("Logs copied");
    } catch (error) {
      setCopyState(error instanceof Error ? error.message : "Copy failed");
    } finally {
      setCopying(false);
    }
  }
  return (
    <>
      <ActionButton
        size="icon"
        tooltip="View Logs"
        onClick={() => setOpen(true)}
      >
        <ScrollText size={14} />
      </ActionButton>
      <Modal
        open={open}
        title="Execution history"
        size="lg"
        onClose={() => setOpen(false)}
        description="All recorded attempts and recaptures for this video. Earlier events were not backfilled. Times use your local timezone."
      >
        <div className="mb-3 flex items-center gap-2">
          <Button size="sm" disabled={copying} onClick={() => void copyLogs()}>
            Copy Logs
          </Button>
          <Button
            size="sm"
            disabled={cursors.length === 1}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            Previous
          </Button>
          <Button
            size="sm"
            disabled={query.data?.next_cursor == null}
            onClick={() => setCursors([...cursors, query.data!.next_cursor!])}
          >
            Next
          </Button>
          <span role="status">{copyState}</span>
        </div>
        {jobId && query.isPending ? (
          <p>Loading logs…</p>
        ) : query.error ? (
          <p role="alert">{query.error.message}</p>
        ) : (
          <pre className="whitespace-pre-wrap break-words text-xs" role="log">
            {query.data?.items.map(formatEvent).join("\n") ||
              "No recorded events."}
          </pre>
        )}
      </Modal>
    </>
  );
}
