import { useCaptureSession } from "@/features/capture/use-capture-session";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { apiGet, apiPut } from "@/services/api";
import { Button } from "@/components/ui/button";
const schema = z.object({
  processing_jobs: z.number().int().min(1).max(4).default(1),
  processing_max: z.number().default(4),
  acquisition_max: z.number().default(4),
  concurrent_videos: z.number().int().min(1).max(4),
  interval_seconds: z.number().int().min(1).max(3600),
});
export function CaptureSettingsSection() {
  const client = useQueryClient();
  const session = useCaptureSession();
  const [concurrency, setConcurrency] = useState<number>();
  const [processing, setProcessing] = useState<number>();
  const [interval, setInterval] = useState<number>();
  const query = useQuery({
    queryKey: ["capture", "settings"],
    queryFn: ({ signal }) => apiGet("capture/admin/settings", schema, signal),
    enabled: session.data?.authenticated === true,
    retry: false,
  });
  const save = useMutation({
    mutationFn: () =>
      apiPut(
        "capture/admin/settings",
        {
          concurrent_videos: concurrency ?? query.data?.concurrent_videos,
          processing_jobs: processing ?? query.data?.processing_jobs,
          interval_seconds: interval ?? query.data?.interval_seconds,
        },
        schema,
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["capture"] });
    },
  });
  if (!session.data?.authenticated) return null;
  return (
    <section className="space-y-3 rounded-lg border p-5">
      <h2 className="font-semibold">Acquisition and backend processing</h2>
      <p className="text-sm text-muted-foreground">
        Capacity changes affect future assignments and preserve running jobs.
        Backend processing supports 1–4 jobs, capped by the operator's
        STREAM_PROCESSING_LIMIT. Saved preferences apply within that environment
        limit. Download workers support 1–{query.data?.acquisition_max ?? 4}.
        Acquisition preserves the existing native 480p/360p strategy.
        Screenshots use fixed JPEG quality 85 without scaling. Screenshot
        interval applies to new jobs.
      </p>
      {query.isPending ? (
        <p>Loading settings…</p>
      ) : query.error ? (
        <p role="alert">{query.error.message}</p>
      ) : (
        <form
          className="flex flex-wrap items-end gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <label className="text-sm">
            Maximum download workers
            <input
              type="number"
              min={1}
              max={query.data?.acquisition_max ?? 4}
              required
              value={concurrency ?? query.data?.concurrent_videos ?? 1}
              onChange={(e) => setConcurrency(e.target.valueAsNumber)}
              className="ml-2 w-20 rounded border p-2"
            />
          </label>
          <label className="text-sm">
            Maximum backend processing jobs
            <input
              aria-label="Maximum backend processing jobs"
              type="number"
              min={1}
              max={query.data?.processing_max ?? 1}
              required
              value={processing ?? query.data?.processing_jobs ?? 1}
              onChange={(e) => setProcessing(e.target.valueAsNumber)}
              className="ml-2 w-20 rounded border p-2"
            />
          </label>
          <label className="text-sm">
            Screenshot interval (seconds)
            <input
              type="number"
              min={1}
              max={3600}
              required
              value={interval ?? query.data?.interval_seconds ?? 60}
              onChange={(e) => setInterval(e.target.valueAsNumber)}
              className="ml-2 w-24 rounded border p-2"
            />
          </label>
          <Button disabled={save.isPending}>Save capture settings</Button>
        </form>
      )}
      {save.error && <p role="alert">{save.error.message}</p>}
      {save.isSuccess && <p role="status">Capture settings saved.</p>}
    </section>
  );
}
