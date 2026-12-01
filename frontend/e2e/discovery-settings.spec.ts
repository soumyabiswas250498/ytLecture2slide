import { test, expect } from "./fixtures";

test("persists title include rules and the discovery lookback through Settings", async ({
  page,
}) => {
  await page.goto("/settings");
  const includes = page.getByRole("region", { name: "Include Keywords" });
  await includes.getByLabel("Add inclusion keyword").fill("IDO");
  await includes.getByRole("button", { name: "Add keyword" }).click();
  await includes.getByRole("button", { name: "Save changes" }).click();
  await expect(includes.getByText(/Saved 1 inclusion keyword/)).toBeVisible();
  await page.getByLabel("Look back (days)").fill("2");
  await page.getByRole("button", { name: "Save discovery settings" }).click();
  await expect(page.getByText("Discovery settings saved.")).toBeVisible();
  await page.reload();
  await expect(
    includes.getByRole("button", { name: "Remove IDO" }),
  ).toBeVisible();
  await expect(page.getByLabel("Look back (days)")).toHaveValue("2");
  await includes.getByRole("button", { name: "Remove IDO" }).click();
  await includes.getByRole("button", { name: "Save changes" }).click();
  await expect(includes.getByText(/Saved 0 inclusion keywords/)).toBeVisible();
  await page.getByLabel("Look back (days)").fill("7");
  await page.getByRole("button", { name: "Save discovery settings" }).click();
  await expect(page.getByText("Discovery settings saved.")).toBeVisible();
});
