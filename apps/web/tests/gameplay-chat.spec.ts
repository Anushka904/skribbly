import { expect, test } from "@playwright/test";

async function sendChat(
  page: import("@playwright/test").Page,
  message: string,
  expectedDelivery: string | null = message,
) {
  const input = page.getByLabel("Chat or guess");
  await input.fill(message);
  await input.press("Enter");
  if (expectedDelivery !== null) {
    // The server acknowledgement alone is not sufficient: wait for the actual
    // broadcast to be reflected in this client's rendered chat log.
    await expect(page.locator(".game-chat-panel__messages")).toContainText(expectedDelivery, { timeout: 10_000 });
  }
}

test("three independent browsers chat, receive private close feedback, guess, score and honor Combination hints", async ({ browser }) => {
  test.setTimeout(90_000);
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 1360, height: 900 } }),
    browser.newContext({ viewport: { width: 1360, height: 900 } }),
    browser.newContext({ viewport: { width: 1360, height: 900 } }),
  ]);
  const host = await contexts[0]!.newPage();
  const guest = await contexts[1]!.newPage();
  const invitee = await contexts[2]!.newPage();

  try {
    await Promise.all([host.goto("/"), guest.goto("/")]);
    await Promise.all([host, guest].map((page) =>
      expect(page.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 }),
    ));

    await host.getByLabel("Your nickname").fill("Painter");
    await guest.getByLabel("Your nickname").fill("GuesserOne");
    await host.getByRole("button", { name: /Create a room/ }).click();
    const roomCode = (await host.getByTestId("room-code").textContent())?.trim();
    expect(roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

    await guest.getByRole("button", { name: "Join with a code" }).click();
    await guest.getByLabel("Room code").fill(roomCode ?? "");
    await guest.getByRole("dialog").getByRole("button", { name: "Join room" }).click();
    await expect(guest).toHaveURL("/room/" + roomCode);

    await invitee.goto("/room/" + roomCode);
    await expect(invitee.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 });
    await invitee.getByLabel("Your nickname").fill("GuesserTwo");
    await invitee.getByRole("button", { name: "Join with a code" }).click();
    await invitee.getByRole("dialog").getByRole("button", { name: "Join room" }).click();

    // Use a deterministic, sufficiently long custom-only word set for the close-guess and hint checks.
    for (const word of ["butterfly", "telescope", "watermelon"]) {
      await host.getByLabel("Add a custom word").fill(word);
      await host.getByRole("button", { name: "Add word" }).click();
      await expect(host.locator(".custom-word-list")).toContainText(word);
    }
    const customOnlyToggle = host.locator(".custom-only-toggle input");
    await customOnlyToggle.click();
    await expect(customOnlyToggle).toBeChecked({ timeout: 10_000 });
    await host.getByRole("button", { name: /Combination/ }).click();
    await host.getByTestId("rounds-select").selectOption("2");
    await expect(host.locator(".custom-only-toggle input")).toBeChecked();

    for (const page of [host, guest, invitee]) {
      await expect(page.getByTestId("player-list")).toContainText("Painter");
      await expect(page.getByTestId("player-list")).toContainText("GuesserOne");
      await expect(page.getByTestId("player-list")).toContainText("GuesserTwo");
      await page.getByRole("button", { name: "I'm ready!" }).click();
    }

    await expect(host.getByTestId("start-game")).toBeEnabled();
    await host.getByTestId("start-game").click();
    await expect(host.getByTestId("word-options")).toBeVisible({ timeout: 15_000 });
    await expect(guest.getByTestId("word-options")).toHaveCount(0);
    await expect(invitee.getByTestId("word-options")).toHaveCount(0);

    await sendChat(host, "Good luck, doodlers!");
    await expect(guest.locator(".game-chat-panel__messages")).toContainText("Good luck, doodlers!");

    await host.getByTestId("word-options").getByRole("button").first().click();
    await expect(host.getByTestId("private-word")).not.toHaveText("Loading your word…");
    const secret = (await host.getByTestId("private-word").textContent())?.trim() ?? "";
    expect(["butterfly", "telescope", "watermelon"]).toContain(secret);
    await expect(guest.getByTestId("masked-word")).toBeVisible();
    await expect(invitee.getByTestId("masked-word")).toBeVisible();
    await expect(host.getByLabel("Chat or guess")).toBeDisabled();
    await expect(host.getByRole("button", { name: "Send message" })).toBeDisabled();
    await expect(guest.getByLabel("Chat or guess")).toBeEnabled();
    await expect(invitee.getByLabel("Chat or guess")).toBeEnabled();
    await expect(guest.locator("body")).not.toContainText(secret);
    await expect(invitee.locator("body")).not.toContainText(secret);

    await sendChat(guest, "I have no idea yet");
    await expect(host.locator(".game-chat-panel__messages")).toContainText("I have no idea yet");

    const closeGuess = secret.slice(0, -1) + (secret.endsWith("x") ? "y" : "x");
    await sendChat(invitee, closeGuess, null);
    await expect(invitee.locator(".game-chat-feedback")).toContainText("You're very close!", { timeout: 5_000 });
    await expect(guest.locator(".game-chat-feedback")).toHaveCount(0);

    // The first Normal turn in Combination mode must reveal a letter on the server schedule.
    const initialMask = (await guest.getByTestId("masked-word").textContent()) ?? "";
    await expect.poll(
      async () => (await guest.getByTestId("masked-word").textContent()) ?? "",
      { timeout: 8_000, intervals: [100, 250, 500] },
    ).not.toBe(initialMask);

    // Refresh one guesser during the active drawing turn; game and chat history must recover.
    await invitee.reload();
    await expect(invitee.getByTestId("game-stage")).toHaveAttribute("data-phase", "DRAWING", { timeout: 20_000 });
    await expect(invitee.locator(".game-chat-panel__messages")).toContainText("Good luck, doodlers!", { timeout: 10_000 });
    await expect(invitee.getByTestId("drawing-canvas")).toBeVisible();
    await expect(invitee.locator("body")).not.toContainText(secret);

    // Exercise the real guesser layout at every requested responsive breakpoint.
    // These are browser viewport checks, not claims of physical-device testing.
    for (const width of [320, 360, 375, 390, 430, 480, 700, 701, 768, 900, 1024, 1366, 1920]) {
      await guest.setViewportSize({ width, height: 900 });
      await expect(guest.getByTestId("drawing-canvas")).toBeVisible();
      const layout = await guest.evaluate(() => {
        const chat = document.querySelector(".game-chat-panel")?.getBoundingClientRect();
        const canvas = document.querySelector(".drawing-play-area")?.getBoundingClientRect();
        return {
          documentWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
          chatTop: chat?.top ?? -1,
          chatLeft: chat?.left ?? -1,
          canvasTop: canvas?.top ?? -1,
          canvasLeft: canvas?.left ?? -1,
        };
      });
      expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.chatTop).toBeGreaterThanOrEqual(0);
      expect(layout.canvasTop).toBeGreaterThanOrEqual(0);
      if (width <= 700) {
        expect(layout.chatTop).toBeLessThan(layout.canvasTop);
      } else {
        expect(layout.chatLeft).toBeGreaterThan(layout.canvasLeft);
      }
    }
    await guest.setViewportSize({ width: 1360, height: 900 });

    // The drawer keeps the canvas ahead of the disabled chat panel on phones.
    for (const width of [320, 360, 375, 390, 430, 480, 700, 701, 768, 900, 1024, 1366, 1920]) {
      await host.setViewportSize({ width, height: 900 });
      const layout = await host.evaluate(() => {
        const chat = document.querySelector(".game-chat-panel")?.getBoundingClientRect();
        const canvas = document.querySelector(".drawing-play-area")?.getBoundingClientRect();
        return {
          documentWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
          chatTop: chat?.top ?? -1,
          chatLeft: chat?.left ?? -1,
          canvasTop: canvas?.top ?? -1,
          canvasLeft: canvas?.left ?? -1,
        };
      });
      expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.chatTop).toBeGreaterThanOrEqual(0);
      expect(layout.canvasTop).toBeGreaterThanOrEqual(0);
      if (width <= 700) {
        expect(layout.canvasTop).toBeLessThan(layout.chatTop);
      } else {
        expect(layout.chatLeft).toBeGreaterThan(layout.canvasLeft);
      }
    }
    await host.setViewportSize({ width: 1360, height: 900 });

    // Guesses mutate the shared game state version. Serialize these two
    // submissions so the second client sends against the version it has received,
    // rather than racing the first correct-guess broadcast.
    await sendChat(guest, secret.toLocaleUpperCase("en"), "GuesserOne guessed the word!");
    await sendChat(invitee, secret, "GuesserTwo guessed the word!");

    for (const page of [host, guest, invitee]) {
      await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "ROUND_RESULTS", { timeout: 10_000 });
      await expect(page.locator(".round-summary__word")).toHaveText(secret, { timeout: 5_000 });
      await expect(page.locator(".game-chat-panel__messages")).not.toContainText(secret);
    }

    const drawerRow = host.locator(".game-leaderboard__entry").filter({ hasText: "Painter" });
    const firstGuesserRow = host.locator(".game-leaderboard__entry").filter({ hasText: "GuesserOne" });
    const secondGuesserRow = host.locator(".game-leaderboard__entry").filter({ hasText: "GuesserTwo" });
    await expect(drawerRow.locator(".game-leaderboard__score")).toHaveText("200");
    await expect(firstGuesserRow.locator(".game-leaderboard__score")).not.toHaveText("0");
    await expect(secondGuesserRow.locator(".game-leaderboard__score")).not.toHaveText("0");

    await sendChat(host, "GG! That was fun.");
    await expect(guest.locator(".game-chat-panel__messages")).toContainText("GG! That was fun.");

    // The second turn is Hidden under Combination mode; no additional letters should appear.
    await expect(guest.getByTestId("current-drawer")).toHaveText("GuesserOne", { timeout: 20_000 });
    await expect(guest.getByTestId("word-options")).toBeVisible();
    await guest.getByTestId("word-options").getByRole("button").first().click();
    await expect(host.getByTestId("masked-word")).toBeVisible();
    const hiddenMask = (await host.getByTestId("masked-word").textContent()) ?? "";
    const initialTimer = await host.locator(".game-timer").textContent();
    await expect.poll(
      async () => await host.locator(".game-timer").textContent(),
      { timeout: 3_000, intervals: [100, 250, 500] },
    ).not.toBe(initialTimer);
    await expect(host.getByTestId("masked-word")).toHaveText(hiddenMask);
    await expect(host.getByTestId("game-stage")).toHaveAttribute("data-phase", "DRAWING");
    await expect(guest.getByLabel("Chat or guess")).toBeDisabled();
    await expect(host.getByLabel("Chat or guess")).toBeEnabled();
    await expect(invitee.getByLabel("Chat or guess")).toBeEnabled();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
