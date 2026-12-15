import { expect, test } from "@playwright/test";

test("three independent browsers complete two full rounds with private drawer words and server deadlines", async ({ browser }) => {
  test.setTimeout(90_000);

  const contexts = await Promise.all([
    browser.newContext(),
    browser.newContext(),
    browser.newContext(),
  ]);
  const [hostContext, guestContext, inviteContext] = contexts;
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  const [host, guest, invitee] = pages;

  try {
    await Promise.all([host.goto("/"), guest.goto("/")]);
    await Promise.all(pages.slice(0, 2).map((page) =>
      expect(page.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 }),
    ));

    await host.getByLabel("Your nickname").fill("GameHost");
    await guest.getByLabel("Your nickname").fill("GameGuest");
    await host.getByRole("button", { name: /Create a room/ }).click();
    await expect(host).toHaveURL(/\/room\/[A-HJ-NP-Z2-9]{6}$/);

    const roomCode = (await host.getByTestId("room-code").textContent())?.trim();
    expect(roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

    await guest.getByRole("button", { name: "Join with a code" }).click();
    await guest.getByLabel("Room code").fill(roomCode ?? "");
    await guest.getByRole("dialog").getByRole("button", { name: "Join room" }).click();
    await expect(guest).toHaveURL("/room/" + roomCode);

    await invitee.goto("/room/" + roomCode);
    await expect(invitee.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 });
    await invitee.getByLabel("Your nickname").fill("GameInvitee");
    await invitee.getByRole("button", { name: "Join with a code" }).click();
    await invitee.getByRole("dialog").getByRole("button", { name: "Join room" }).click();
    await expect(invitee).toHaveURL("/room/" + roomCode);

    for (const page of pages) {
      await expect(page.getByTestId("player-list")).toContainText("GameHost");
      await expect(page.getByTestId("player-list")).toContainText("GameGuest");
      await expect(page.getByTestId("player-list")).toContainText("GameInvitee");
    }

    await host.getByTestId("rounds-select").selectOption("2");
    await expect(guest.getByTestId("rounds-select")).toHaveValue("2");
    await expect(invitee.getByTestId("rounds-select")).toHaveValue("2");

    for (const page of pages) {
      await page.getByRole("button", { name: "I'm ready!" }).click();
      await expect(page.getByRole("button", { name: "✓ I'm ready" })).toBeVisible();
    }
    await expect(host.getByTestId("start-game")).toBeEnabled();
    await host.getByTestId("start-game").click();

    for (const page of pages) {
      await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "WORD_SELECTION");
      await expect(page.locator(".game-round-pill")).toHaveText("ROUND 1 / 2");
    }

    const expectedDrawerOrder = [
      "GameHost",
      "GameGuest",
      "GameInvitee",
      "GameGuest",
      "GameInvitee",
      "GameHost",
    ];

    for (let turn = 0; turn < expectedDrawerOrder.length; turn += 1) {
      for (const page of pages) {
        await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "WORD_SELECTION", {
          timeout: 12_000,
        });
      }

      const optionCounts = await Promise.all(pages.map((page) =>
        page.getByTestId("word-options").count(),
      ));
      expect(optionCounts.filter((count) => count > 0)).toHaveLength(1);

      const drawerIndex = optionCounts.findIndex((count) => count > 0);
      const drawerPage = pages[drawerIndex]!;
      const drawerName = expectedDrawerOrder[turn]!;
      await expect(drawerPage.getByTestId("current-drawer")).toHaveText(drawerName);

      const optionButtons = drawerPage.getByTestId("word-options").getByRole("button");
      const optionCount = await optionButtons.count();
      expect(optionCount).toBeGreaterThanOrEqual(2);
      const secretWord = (await optionButtons.first().textContent())?.trim();
      expect(secretWord).toBeTruthy();

      const guessingPages = pages.filter((_page, index) => index !== drawerIndex);
      for (const page of guessingPages) {
        await expect(page.getByTestId("word-options")).toHaveCount(0);
        await expect(page.getByTestId("private-word")).toHaveCount(0);
      }

      await optionButtons.first().click();

      for (const page of pages) {
        await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "DRAWING");
        await expect(page.locator(".game-timer")).toBeVisible();
      }

      await expect(drawerPage.getByTestId("private-word")).toHaveText(secretWord ?? "");
      for (const page of guessingPages) {
        await expect(page.getByTestId("private-word")).toHaveCount(0);
        await expect(page.getByTestId("masked-word")).toBeVisible();
        await expect(page.locator("body")).not.toContainText(secretWord ?? "");
      }

      for (const page of pages) {
        await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "ROUND_RESULTS", {
          timeout: 15_000,
        });
        await expect(page.getByTestId("revealed-word")).toHaveText(secretWord ?? "");
      }
    }

    for (const page of pages) {
      await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "GAME_OVER", {
        timeout: 10_000,
      });
      await expect(page.getByTestId("game-final-roster")).toContainText("GameHost");
      await expect(page.getByTestId("game-final-roster")).toContainText("GameGuest");
      await expect(page.getByTestId("game-final-roster")).toContainText("GameInvitee");
      await expect(page.getByRole("button", { name: "Back to home" })).toBeVisible();
      await expect(page.getByTestId("drawing-canvas")).toHaveCount(0);
      await expect(page.getByTestId("guess-input")).toHaveCount(0);
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
