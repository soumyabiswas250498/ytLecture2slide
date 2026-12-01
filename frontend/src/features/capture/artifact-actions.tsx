import { useState } from "react";
import { Images, FileText, Download } from "lucide-react";
import { ActionButton, ActionLink } from "@/components/shared/action-button";
import { pdfDownloadUrl } from "@/services/pdfs";
import { ScreenshotViewer } from "./screenshot-viewer";

export function ScreenshotAction({
  id,
  title,
  count,
}: {
  id: string;
  title: string;
  count: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ActionButton
        size="icon"
        tooltip="Preview screenshots"
        onClick={() => setOpen(true)}
      >
        <Images size={14} />
      </ActionButton>
      {open && (
        <ScreenshotViewer
          job={{
            id,
            request: { title },
            status: "completed",
            timestamps: [],
            screenshot_count: count,
          }}
          onClose={() => setOpen(false)}
          canRetry={false}
          onRetry={() => undefined}
        />
      )}
    </>
  );
}
export function PdfActions({
  videoId = 0,
  jobId,
  title,
  onPreview,
}: {
  videoId?: number;
  jobId?: string | null;
  title?: string;
  onPreview: () => void;
}) {
  return (
    <>
      <ActionButton
        size="icon"
        tooltip="Preview PDF"
        ariaLabel={title ? `Preview ${title}` : "Preview PDF"}
        onClick={onPreview}
      >
        <FileText size={14} />
      </ActionButton>
      <ActionLink
        tooltip="Download PDF"
        aria-label={title ? `Download ${title}` : "Download PDF"}
        href={pdfDownloadUrl(videoId, jobId)}
      >
        <Download size={14} />
      </ActionLink>
    </>
  );
}
