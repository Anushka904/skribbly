import { expect, test } from "@playwright/test";

function isSocketWebSocket(url: URL): boolean {
  return url.pathname === "/socket.io/" && url.searchParams.get("transport") === "websocket";
}

test("keeps the real game connection working when the WebSocket upgrade is rejected", async ({ page }) => {
  test.setTimeout(40_000);
  let rejectedWebSocketUpgrades = 0;

  await page.routeWebSocket(isSocketWebSocket, (webSocket) => {
    rejectedWebSocketUpgrades += 1;
    void webSocket.close({ code: 1011, reason: "WebSocket upgrade blocked by regression test" });
  });

  await page.goto("/");
  await expect(page.locator(".connection-status--connected")).toContainText(
    "Connected to game server",
    { timeout: 20_000 },
  );
  await expect.poll(() => rejectedWebSocketUpgrades, { timeout: 10_000 }).toBeGreaterThan(0);

  await page.getByLabel("Your nickname").fill("PollingFallback");
  await page.getByRole("button", { name: /Create a room/ }).click();
  await expect(page).toHaveURL(/\/room\/[A-HJ-NP-Z2-9]{6}$/);
});

test("diagnoses a healthy backend behind a failed Socket.IO handshake and Retry creates a fresh connection", async ({ page }) => {
  test.setTimeout(45_000);
  let blockSocketRequests = true;

  await page.route("**/socket.io/**", (route) => (
    blockSocketRequests ? route.abort() : route.continue()
  ));
  await page.routeWebSocket(isSocketWebSocket, (webSocket) => {
    void webSocket.close({ code: 1011, reason: "Socket.IO blocked by retry regression test" });
  });

  await page.goto("/");
  await expect(page.locator(".connection-warning")).toContainText(
    "The backend health check succeeded",
    { timeout: 20_000 },
  );

  blockSocketRequests = false;
  await page.unroute("**/socket.io/**");
  await page.unrouteWebSocket(isSocketWebSocket);
  await page.getByRole("button", { name: "Retry connection" }).click();

  await expect(page.locator(".connection-status--connected")).toContainText(
    "Connected to game server",
    { timeout: 20_000 },
  );
  await page.getByLabel("Your nickname").fill("RetryRecovered");
  await page.getByRole("button", { name: /Create a room/ }).click();
  await expect(page).toHaveURL(/\/room\/[A-HJ-NP-Z2-9]{6}$/);
});
