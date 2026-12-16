import { expect, test } from "@playwright/test";

test("three independent browsers create, join, synchronize and leave a private lobby", async ({ browser, browserName }) => {
  const contexts = await Promise.all([
    browser.newContext({
      viewport: { width: 390, height: 844 },
      ...(browserName === "firefox" ? {} : { isMobile: true, hasTouch: true }),
    }),
    browser.newContext(),
    browser.newContext(),
  ]);
  const [hostContext, guestContext, inviteContext] = contexts;
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  const invitee = await inviteContext.newPage();

  try {
    await Promise.all([host.goto("/"), guest.goto("/")]);
    await Promise.all([
      expect(host.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 }),
      expect(guest.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 }),
    ]);
    await expect.poll(() => host.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await host.getByLabel("Your nickname").fill("SketchHost");
    await guest.getByLabel("Your nickname").fill("SketchB");
    await host.getByRole("button", { name: /Create a room/ }).click();

    await expect(host).toHaveURL(/\/room\/[A-HJ-NP-Z2-9]{6}$/);
    await expect(host.locator(".lobby-footer-actions")).toBeVisible();
    await expect.poll(() => host.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(host.getByTestId("player-list")).toContainText("SketchHost");
    const roomCode = (await host.getByTestId("room-code").textContent())?.trim();
    expect(roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

    await guest.getByRole("button", { name: "Join with a code" }).click();
    await guest.getByLabel("Room code").fill(roomCode ?? "");
    await guest.getByRole("dialog").getByRole("button", { name: "Join room" }).click();
    await expect(guest).toHaveURL("/room/" + roomCode);

    await invitee.goto("/room/" + roomCode);
    await expect(invitee.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 });
    await invitee.getByLabel("Your nickname").fill("SketchC");
    await invitee.getByRole("button", { name: "Join with a code" }).click();
    await expect(invitee.getByLabel("Room code")).toHaveValue(roomCode ?? "");
    await invitee.getByRole("dialog").getByRole("button", { name: "Join room" }).click();

    for (const page of [host, guest, invitee]) {
      await expect(page.getByTestId("player-list")).toContainText("SketchHost");
      await expect(page.getByTestId("player-list")).toContainText("SketchB");
      await expect(page.getByTestId("player-list")).toContainText("SketchC");
      await expect(page.locator(".player-count")).toHaveText("3/8");
    }

    await host.getByRole("button", { name: "I'm ready!" }).click();
    await guest.getByRole("button", { name: "I'm ready!" }).click();
    const guestCardOnHost = host.locator(".lobby-player-card").filter({ hasText: "SketchB" });
    await expect(guestCardOnHost).toContainText("Ready to doodle");
    await expect(invitee.locator(".lobby-player-card").filter({ hasText: "SketchB" })).toContainText("Ready to doodle");

    const roundsSelect = host.getByTestId("rounds-select");
    await roundsSelect.selectOption("5");
    await expect(guest.getByTestId("rounds-select")).toHaveValue("5");
    await expect(invitee.getByTestId("rounds-select")).toHaveValue("5");
    await expect(guest.getByTestId("rounds-select")).toBeDisabled();

    // A hard reload must restore the same room membership using the server-issued session credential.
    await invitee.reload();
    await expect(invitee.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 });
    await expect(invitee.getByTestId("player-list")).toContainText("SketchC");
    await expect(invitee.locator(".player-count")).toHaveText("3/8");

    await invitee.getByRole("button", { name: "Leave room" }).first().click();
    await invitee.getByRole("dialog").getByRole("button", { name: "Leave room" }).click();

    await expect(host.locator(".player-count")).toHaveText("2/8");
    await expect(guest.locator(".player-count")).toHaveText("2/8");
    await expect(host.getByTestId("player-list")).not.toContainText("SketchC");
    await expect(guest.getByTestId("player-list")).not.toContainText("SketchC");
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
