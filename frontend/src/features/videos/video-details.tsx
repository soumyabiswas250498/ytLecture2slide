import { useState } from "react";
import { Info } from "lucide-react";
import { ActionButton } from "@/components/shared/action-button";
import { Modal } from "@/components/ui/modal";
import type { DetailsPopoverItem } from "@/components/shared/details-popover";
export function VideoDetails({
  title,
  ariaLabel,
  items,
}: {
  title: string;
  ariaLabel: string;
  items: DetailsPopoverItem[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ActionButton
        size="icon"
        tooltip="View details"
        ariaLabel={ariaLabel}
        onClick={() => setOpen(true)}
      >
        <Info size={14} />
      </ActionButton>
      <Modal
        open={open}
        title={title}
        size="metadata"
        onClose={() => setOpen(false)}
      >
        <div
          role="region"
          aria-label="Video metadata content"
          className="max-h-[65vh] overflow-y-auto [overflow-wrap:anywhere]"
        >
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            {items.map((item) => (
              <div
                key={item.label}
                className={
                  item.label === "Description"
                    ? "col-span-full border-t pt-3"
                    : ""
                }
              >
                <dt className="text-xs text-muted-foreground">{item.label}</dt>
                <dd className="whitespace-pre-wrap">{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Modal>
    </>
  );
}
