import type { QueryClient } from "@tanstack/react-query";

const privateQueries = {
  predicate: (query: { queryKey: readonly unknown[] }) =>
    query.queryKey[0] !== "capture" || query.queryKey[1] !== "admin-session",
};

export function clearPrivateCache(client: QueryClient): void {
  void client.cancelQueries(privateQueries);
  client.removeQueries(privateQueries);
  client.getMutationCache().clear();
}

export function endLocalSession(client: QueryClient): void {
  void client.cancelQueries();
  client.setQueryData(["capture", "admin-session"], { authenticated: false });
  clearPrivateCache(client);
}
