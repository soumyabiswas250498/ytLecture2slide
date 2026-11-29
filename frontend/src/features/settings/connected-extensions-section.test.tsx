import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ConnectedExtensionsSection } from "./connected-extensions-section";

function renderSection(initialEntry = "/settings") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={client}>
        <ConnectedExtensionsSection />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("ConnectedExtensionsSection", () => {
  it("authenticates admin, approves pending request, and revokes connected extension", async () => {
    let authenticated = false;
    let pending = [
      {
        request_id: "req-1234",
        installation_id: "11111111-1111-1111-1111-111111111111",
        label: "Chrome Desktop",
        status: "pending",
        created_at: 1700000000,
        expires_at: 1700000300,
        decided_at: null,
      },
    ];
    let extensions = [
      {
        installation_id: "22222222-2222-2222-2222-222222222222",
        label: "Chrome Existing",
        status: "connected",
        created_at: 1700000000,
        last_seen_at: 1700000100,
        revoked_at: null,
        active_worker_count: 2,
        last_heartbeat_at: 1700000100,
      },
    ];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (
          url.endsWith("/capture/admin/session") &&
          (!init?.method || init.method === "GET")
        ) {
          return new Response(JSON.stringify({ authenticated }), {
            status: 200,
          });
        }
        if (url.endsWith("/capture/admin/session") && init?.method === "POST") {
          authenticated = true;
          return new Response(JSON.stringify({ authenticated: true }), {
            status: 200,
          });
        }
        if (url.endsWith("/capture/admin/extensions")) {
          return new Response(
            JSON.stringify({ pending_requests: pending, extensions }),
            {
              status: 200,
            },
          );
        }
        if (url.endsWith("/capture/admin/pairing/requests/req-1234/approve")) {
          pending = [];
          return new Response(
            JSON.stringify({
              request_id: "req-1234",
              installation_id: "11111111-1111-1111-1111-111111111111",
              label: "Chrome Desktop",
              status: "approved",
              created_at: 1700000000,
              expires_at: 1700000300,
              decided_at: 1700000050,
            }),
            { status: 200 },
          );
        }
        if (
          url.endsWith(
            "/capture/admin/extensions/22222222-2222-2222-2222-222222222222/revoke",
          )
        ) {
          extensions = [
            { ...extensions[0], status: "revoked", active_worker_count: 0 },
          ];
          return new Response(JSON.stringify(extensions[0]), { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    renderSection("/settings?pairing_request=req-1234");

    await screen.findByLabelText("Administrator Token");
    fireEvent.change(screen.getByLabelText("Administrator Token"), {
      target: { value: "admin-secret-token" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await screen.findByText("Chrome Desktop");
    expect(screen.getByText(/Active workers: 2/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /approve/i }));
    await waitFor(() =>
      expect(
        screen.getByText("Extension pairing request approved."),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /revoke/i }));
    await waitFor(() =>
      expect(
        screen.getByText("Extension connection revoked."),
      ).toBeInTheDocument(),
    );

    vi.unstubAllGlobals();
  });
});
