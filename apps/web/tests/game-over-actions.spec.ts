import { expect, test, type Page } from "@playwright/test";

async function finishTurn(drawer: Page, guesser: Page) {
  const options = drawer.getByTestId("word-options");
  await expect(options).toBeVisible({ timeout: 15_000 });
  const word = (await options.getByRole("button").first().textContent())?.trim();
  expect(word).toBeTruthy();
  await options.getByRole("button").first().click();

  await expect(drawer.getByTestId("private-word")).toHaveText(word ?? "", { timeout: 10_000 });
  await expect(guesser.getByTestId("masked-word")).toBeVisible();
  const input = guesser.getByLabel("Chat or guess");
  await expect(input).toBeEnabled();
  await input.fill(word ?? "");
  await input.press("Enter");

  for (const page of [drawer, guesser]) {
    await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "ROUND_RESULTS", {
      timeout: 10_000,
    });
    await expect(page.locator(".round-summary__word")).toHaveText(word ?? "", { timeout: 5_000 });
  }
}

async function finishTwoRoundMatch(host: Page, guest: Page) {
  // Two players rotate the first drawer in round two:
  // Round 1: host, guest. Round 2: guest, host.
  await finishTurn(host, guest);
  await finishTurn(guest, host);
  await finishTurn(guest, host);
  await finishTurn(host, guest);
  for (const page of [host, guest]) {
    await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "GAME_OVER", {
      timeout: 15_000,
    });
    await expect(page.getByTestId("game-final-roster")).toContainText("LobbyHost");
    await expect(page.getByTestId("game-final-roster")).toContainText("LobbyGuest");
  }
}

test("host can play again and return every client to the same lobby", async ({ browser }) => {
  test.setTimeout(120_000);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const host = await contexts[0]!.newPage();
  const guest = await contexts[1]!.newPage();

  try {
    await Promise.all([host.goto("/"), guest.goto("/")]);
    await Promise.all([host, guest].map((page) =>
      expect(page.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 }),
    ));

    await host.getByLabel("Your nickname").fill("LobbyHost");
    await guest.getByLabel("Your nickname").fill("LobbyGuest");
    await host.getByRole("button", { name: /Create a room/ }).click();
    const roomCode = (await host.getByTestId("room-code").textContent())?.trim();
    expect(roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

    await guest.getByRole("button", { name: "Join with a code" }).click();
    await guest.getByLabel("Room code").fill(roomCode ?? "");
    await guest.getByRole("dialog").getByRole("button", { name: "Join room" }).click();
    await expect(guest).toHaveURL("/room/" + roomCode);

    await host.getByTestId("rounds-select").selectOption("2");
    for (const page of [host, guest]) {
      await expect(page.getByTestId("player-list")).toContainText("LobbyHost");
      await expect(page.getByTestId("player-list")).toContainText("LobbyGuest");
      await page.getByRole("button", { name: "I'm ready!" }).click();
    }
    await expect(host.getByTestId("start-game")).toBeEnabled();
    await host.getByTestId("start-game").click();
    await expect(host.getByTestId("word-options")).toBeVisible({ timeout: 15_000 });

    await finishTwoRoundMatch(host, guest);
    const firstGameId = await host.getByTestId("game-stage").getAttribute("data-game-id");
    expect(firstGameId).toBeTruthy();
    await expect(host.getByRole("button", { name: "Play again" })).toBeVisible();
    await expect(host.getByRole("button", { name: "Back to lobby" })).toBeVisible();
    await expect(guest.getByRole("button", { name: "Play again" })).toHaveCount(0);
    await expect(guest.locator(".game-over__hint")).toContainText("Waiting for the host");

    // The host restarts the real server session; both clients receive a new game ID.
    await host.getByRole("button", { name: "Play again" }).click();
    for (const page of [host, guest]) {
      await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "WORD_SELECTION", {
        timeout: 10_000,
      });
      await expect(page.getByTestId("game-stage")).not.toHaveAttribute("data-game-id", firstGameId ?? "");
      await expect(page.locator(".game-leaderboard__entry")).toHaveCount(2);
      await expect(page.locator(".game-leaderboard__score")).toHaveText(["0", "0"]);
    }
    await expect(host.getByTestId("word-options")).toBeVisible();
    await expect(guest.getByTestId("word-options")).toHaveCount(0);

    await finishTwoRoundMatch(host, guest);
    const rematchGameId = await host.getByTestId("game-stage").getAttribute("data-game-id");
    expect(rematchGameId).toBeTruthy();
    expect(rematchGameId).not.toBe(firstGameId);

    // The game:lobby server event returns both browser sessions without creating a new room.
    await host.getByRole("button", { name: "Back to lobby" }).click();
    await expect(host).toHaveURL("/room/" + roomCode, { timeout: 10_000 });
    await expect(guest).toHaveURL("/room/" + roomCode, { timeout: 10_000 });
    for (const page of [host, guest]) {
      await expect(page.getByTestId("room-code")).toHaveText(roomCode ?? "");
      await expect(page.getByTestId("player-list")).toContainText("LobbyHost");
      await expect(page.getByTestId("player-list")).toContainText("LobbyGuest");
      await expect(page.getByRole("button", { name: "I'm ready!" })).toBeVisible();
      await expect(page.getByTestId("game-stage")).toHaveCount(0);
    }
    // Start is a host-only control, not a disabled control on guest clients.
    await expect(host.getByTestId("start-game")).toBeDisabled();
    await expect(guest.getByTestId("start-game")).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
