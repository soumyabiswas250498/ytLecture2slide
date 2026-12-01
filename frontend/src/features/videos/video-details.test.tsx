import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { VideoDetails } from "./video-details";
it("centres responsive metadata, wraps description, dismisses with Escape/outside/button", async () => {
  render(
    <VideoDetails
      title="Video metadata"
      ariaLabel="View details"
      items={[
        {
          label: "Description",
          value: "বাংলা https://example.com/" + "x".repeat(500),
        },
      ]}
    />,
  );
  const open = () =>
    userEvent.click(screen.getByRole("button", { name: "View details" }));
  await open();
  expect(screen.getByRole("dialog")).toHaveClass("max-h-[85vh]");
  expect(screen.getByRole("dialog").parentElement).toHaveClass(
    "items-center",
    "justify-center",
  );
  expect(screen.getByText("Description").parentElement).toHaveClass(
    "col-span-full",
  );
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await open();
  fireEvent.click(screen.getByRole("dialog").parentElement!);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await open();
  await userEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
