import { expect, test } from "@playwright/test";

test("connects to the real game server and persists guest preferences", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");

  const connectionStatus = page.locator(".connection-status--connected");
  await expect(connectionStatus).toContainText("Connected to game server", {
    timeout: 20_000,
  });
  await expect(page.locator(".connection-status__latency")).toContainText("ms");

  await page.getByLabel("Your nickname").fill("DoodleTester");
  await page.getByLabel("Preferred language").selectOption("hi");
  await page.getByRole("button", { name: "Choose Sprout avatar" }).click();

  await page.reload();

  await expect(page.getByLabel("Your nickname")).toHaveValue("DoodleTester");
  await expect(page.getByLabel("Preferred language")).toHaveValue("hi");
  await expect(
    page.getByRole("button", { name: "Choose Sprout avatar" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".connection-status--connected")).toBeVisible({
    timeout: 20_000,
  });

  expect(pageErrors).toEqual([]);
});
