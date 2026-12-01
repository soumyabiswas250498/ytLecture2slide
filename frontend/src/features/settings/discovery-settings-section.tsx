import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/shared/states";
import {
  getDiscoverySettings,
  updateDiscoverySettings,
} from "@/services/settings";

export function DiscoverySettingsSection() {
  const client = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["settings", "discovery"],
    queryFn: ({ signal }) => getDiscoverySettings(signal),
  });
  const save = useMutation({
    mutationFn: updateDiscoverySettings,
    onSuccess: (data) => {
      client.setQueryData(["settings", "discovery"], data);
      setDraft(null);
    },
  });
  const value = draft ?? String(query.data?.lookback_days ?? "");
  const days = Number(value);
  const valid =
    value !== "" && Number.isInteger(days) && days >= 1 && days <= 30;

  return (
    <section
      aria-labelledby="discovery-settings-heading"
      className="rounded-xl border border-border bg-white p-5 shadow-xs"
    >
      <h2 id="discovery-settings-heading" className="text-base font-semibold">
        Discover Videos
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Search active channels for videos published in the last 1–30 days.
        Changes apply to the next discovery run. Previously saved videos remain
        available. Discovery runs manually from Videos. Each channel's search
        keyword controls the YouTube query; include and exclude rules check the
        returned video titles.
      </p>
      {query.isPending ? (
        <LoadingState message="Loading discovery settings…" />
      ) : query.isError ? (
        <ErrorState
          message={query.error.message}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) save.mutate(days);
          }}
        >
          <label className="text-sm">
            Look back (days)
            <input
              type="number"
              min={1}
              max={30}
              step={1}
              required
              value={value}
              disabled={save.isPending}
              onChange={(event) => {
                setDraft(event.target.value);
                save.reset();
              }}
              className="ml-2 w-24 rounded-md border border-border p-2"
            />
          </label>
          <Button
            type="submit"
            size="sm"
            disabled={
              !valid || days === query.data?.lookback_days || save.isPending
            }
          >
            {save.isPending ? "Saving…" : "Save discovery settings"}
          </Button>
        </form>
      )}
      {draft !== null && !valid && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          Enter a whole number from 1 to 30.
        </p>
      )}
      {save.error && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {save.error.message}
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="mt-2 text-xs">
          Discovery settings saved.
        </p>
      )}
    </section>
  );
}
