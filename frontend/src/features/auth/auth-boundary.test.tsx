import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthBoundary, LoginPage, LogoutButton } from "./auth-boundary";
import { safeReturnPath } from "./return-path";

function mount(
  path: string,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<AuthBoundary />}>
            <Route
              path="/settings"
              element={
                <>
                  <h1>Private settings</h1>
                  <LogoutButton />
                </>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
afterEach(() => vi.unstubAllGlobals());
it.each([
  "https://evil.example",
  "//evil.example",
  "/\\evil.example",
  "/login",
  "/LOGIN",
  "/login/",
  "/\n/evil.example",
])("rejects unsafe redirect %s", (path) =>
  expect(safeReturnPath(path)).toBe("/"),
);
it("guards direct navigation, logs in, and restores internal destination", async () => {
  let authenticated = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") authenticated = true;
      return new Response(JSON.stringify({ authenticated }));
    }),
  );
  mount("/settings?pairing_request=abc");
  expect(screen.queryByText("Private settings")).not.toBeInTheDocument();
  fireEvent.change(await screen.findByLabelText("Secret key"), {
    target: { value: "secret" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Show secret" }));
  expect(screen.getByLabelText("Secret key")).toHaveAttribute("type", "text");
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByText("Private settings")).toBeInTheDocument();
});
it("waits for authentication before mounting protected content", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
  mount("/settings");
  expect(screen.queryByText("Private settings")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Checking administrator session",
  );
});
it("clears private queries and unmounts protected routes on expiry", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ authenticated: true }))),
  );
  const client = mount("/settings");
  await screen.findByText("Private settings");
  client.setQueryData(["private-pdfs"], ["sensitive"]);
  act(() => window.dispatchEvent(new Event("admin-session-expired")));
  await screen.findByLabelText("Secret key");
  expect(screen.queryByText("Private settings")).not.toBeInTheDocument();
  expect(client.getQueryData(["private-pdfs"])).toBeUndefined();
});
it("clears private queries after logout", async () => {
  let authenticated = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") authenticated = false;
      return new Response(JSON.stringify({ authenticated }));
    }),
  );
  const client = mount("/settings");
  await screen.findByText("Private settings");
  client.setQueryData(["private-pdfs"], ["sensitive"]);
  fireEvent.click(screen.getByRole("button", { name: "Logout" }));
  await screen.findByLabelText("Secret key");
  await waitFor(() =>
    expect(client.getQueryData(["private-pdfs"])).toBeUndefined(),
  );
});
