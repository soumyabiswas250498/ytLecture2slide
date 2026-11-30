import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { useCaptureSession } from "@/features/capture/use-capture-session";
import { apiGet, apiPost, apiPut } from "@/services/api";

const policySchema = z.object({
  retention_days: z.number().int().min(0).max(3650),
  automatic_deletion: z.boolean(),
});
const summarySchema = z.object({
  temporary_video_bytes: z.number().default(0),
  retained_source_bytes: z.number().default(0),
  screenshot_bytes: z.number(),
  pdf_bytes: z.number(),
  reclaimable_bytes: z.number(),
  eligible_jobs: z.number(),
  protected_jobs: z.number(),
  cleaned_files: z.number(),
  cleaned_bytes: z.number(),
  dry_run: z.boolean(),
  policy: policySchema,
  errors: z.array(z.string()),
});
const mib = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2)} MiB`;

export function StorageSection() {
  const session = useCaptureSession();
  const client = useQueryClient();
  const [days, setDays] = useState<number>();
  const [confirmed, setConfirmed] = useState(false);
  const query = useQuery({
    queryKey: ["capture", "storage"],
    queryFn: ({ signal }) =>
      apiGet("capture/admin/storage", summarySchema, signal),
    enabled: session.data?.authenticated === true,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: () =>
      apiPut(
        "capture/admin/storage/policy",
        {
          retention_days: days ?? query.data?.policy.retention_days ?? 30,
          automatic_deletion: false,
        },
        policySchema,
      ),
    onSuccess: () => {
      setConfirmed(false);
      void client.invalidateQueries({ queryKey: ["capture", "storage"] });
    },
  });
  const cleanup = useMutation({
    mutationFn: (dryRun: boolean) =>
      apiPost(
        `capture/admin/storage/cleanup?dry_run=${dryRun}`,
        {},
        summarySchema,
      ),
    onSuccess: (data) => {
      setConfirmed(false);
      client.setQueryData(["capture", "storage"], data);
      if (!data.dry_run)
        void client.invalidateQueries({ queryKey: ["capture", "storage"] });
    },
  });
  if (!session.data?.authenticated) return null;
  const busy = save.isPending || cleanup.isPending || query.isFetching;
  return (
    <section
      className="space-y-3 rounded-lg border p-5"
      aria-label="Storage management"
    >
      <h2 className="font-semibold">Screenshot storage</h2>
      <p className="text-sm text-muted-foreground">
        Automatic deletion is disabled. Manual cleanup preserves incomplete jobs
        and verifies every original JPEG in the completed PDF. Preview and
        regeneration recover original JPEGs from that PDF.
      </p>
      {query.isPending ? (
        <p>Inspecting storage…</p>
      ) : query.error ? (
        <p role="alert">{query.error.message}</p>
      ) : (
        query.data && (
          <>
            <p className="text-sm">
              Temporary videos: {mib(query.data.temporary_video_bytes)} ·
              Retained failed/cancelled sources:{" "}
              {mib(query.data.retained_source_bytes)} · Screenshots:{" "}
              {mib(query.data.screenshot_bytes)} · PDFs:{" "}
              {mib(query.data.pdf_bytes)} · Reclaimable:{" "}
              {mib(query.data.reclaimable_bytes)} ({query.data.eligible_jobs}{" "}
              jobs) · Protected: {query.data.protected_jobs} jobs
            </p>
            <form
              className="flex flex-wrap items-center gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                save.mutate();
              }}
            >
              <label className="text-sm">
                Retain screenshots for days{" "}
                <input
                  className="ml-2 w-24 rounded border p-2"
                  type="number"
                  min={0}
                  max={3650}
                  required
                  value={days ?? query.data.policy.retention_days}
                  onChange={(event) => {
                    setDays(event.target.valueAsNumber);
                    setConfirmed(false);
                  }}
                />
              </label>
              <Button variant="outline" disabled={busy}>
                Save retention
              </Button>
            </form>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => cleanup.mutate(true)}
              >
                Dry run cleanup
              </Button>
              <label className="text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />{" "}
                I confirm removal of verified screenshots
              </label>
              <Button
                disabled={busy || !confirmed || !query.data.reclaimable_bytes}
                onClick={() => cleanup.mutate(false)}
              >
                Clean verified screenshots
              </Button>
            </div>
            {query.data.errors.map((error) => (
              <p role="alert" key={error}>
                {error}
              </p>
            ))}
          </>
        )
      )}
      {(save.error || cleanup.error) && (
        <p role="alert">{save.error?.message ?? cleanup.error?.message}</p>
      )}
      {save.isSuccess && (
        <p role="status">
          Retention saved. Automatic deletion remains disabled.
        </p>
      )}
      {cleanup.data && (
        <p role="status">
          {cleanup.data.dry_run
            ? `Dry run: ${mib(cleanup.data.reclaimable_bytes)} reclaimable.`
            : `Removed ${cleanup.data.cleaned_files} screenshots (${mib(cleanup.data.cleaned_bytes)}).`}
        </p>
      )}
    </section>
  );
}
