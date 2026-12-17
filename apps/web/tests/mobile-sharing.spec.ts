import { expect, test } from "@playwright/test";

declare global {
  interface Window {
    __skribblyCopiedText?: string;
  }
}

async function createMobileRoom(page: import("@playwright/test").Page, nickname: string) {
  await page.goto("/");
  await expect(page.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Your nickname").fill(nickname);
  await page.getByRole("button", { name: /Create a room/ }).click();
  await expect(page).toHaveURL(new RegExp("room/[A-HJ-NP-Z2-9]{6}$"));
}

test("room code and invitation copy fall back when Clipboard and Web Share APIs are unavailable", async ({ browser, browserName }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ...(browserName === "firefox" ? {} : { isMobile: true, hasTouch: true }),
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: (command: string) => {
        if (command !== "copy") return false;
        const active = document.activeElement;
        const value = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement
          ? active.value
          : window.getSelection()?.toString() ?? "";
        (window as Window & { __skribblyCopiedText?: string }).__skribblyCopiedText = value;
        return value.length > 0;
      },
    });
  });

  const page = await context.newPage();
  try {
    await createMobileRoom(page, "MobileHost");
    const code = (await page.getByTestId("room-code").textContent())?.trim() ?? "";

    await page.getByRole("button", { name: "Copy code" }).click();
    await expect(page.getByRole("button", { name: "Copied!" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__skribblyCopiedText)).toBe(code);

    const invitationUrl = new URL("/room/" + code, page.url()).toString();
    await page.getByRole("button", { name: "Share invite" }).click();
    await expect(page.getByRole("dialog", { name: "Share your room" })).toBeVisible();
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.locator(".share-dialog__feedback")).toHaveText("Invitation link copied");
    await expect.poll(() => page.evaluate(() => window.__skribblyCopiedText)).toBe(invitationUrl);
    await expect(page.locator("html")).toHaveJSProperty("scrollWidth", await page.evaluate(() => window.innerWidth));
  } finally {
    await context.close();
  }
});

test("manual selectable values are shown if the browser blocks both clipboard paths", async ({ browser, browserName }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ...(browserName === "firefox" ? {} : { isMobile: true, hasTouch: true }),
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: () => false,
    });
  });

  const page = await context.newPage();
  try {
    await createMobileRoom(page, "ManualHost");
    const code = (await page.getByTestId("room-code").textContent())?.trim() ?? "";

    await page.getByRole("button", { name: "Copy code" }).click();
    await expect(page.getByLabel("Room code to copy")).toHaveValue(code);

    const invitationUrl = new URL("/room/" + code, page.url()).toString();
    await page.getByRole("button", { name: "Share invite" }).click();
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByLabel("Invitation link to copy")).toHaveValue(invitationUrl);
    await page.getByLabel("Invitation link to copy").click();
    await expect(page.getByLabel("Invitation link to copy")).toBeFocused();
  } finally {
    await context.close();
  }
});


test("share dialog provides direct platform options with the correct room invitation", async ({ browser, browserName }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ...(browserName === "firefox" ? {} : { isMobile: true, hasTouch: true }),
  });
  const page = await context.newPage();

  try {
    await createMobileRoom(page, "PlatformHost");
    const code = (await page.getByTestId("room-code").textContent())?.trim() ?? "";
    const invitationUrl = new URL("/room/" + code, page.url()).toString();

    await page.getByRole("button", { name: "Share invite" }).click();
    const dialog = page.getByRole("dialog", { name: "Share your room" });
    await expect(dialog).toBeVisible();

    const whatsapp = dialog.getByRole("link", { name: /WhatsApp/ });
    const telegram = dialog.getByRole("link", { name: /Telegram/ });
    const email = dialog.getByRole("link", { name: /Email/ });
    const instagram = dialog.getByRole("link", { name: /Instagram/ });

    expect(await whatsapp.getAttribute("href")).toContain(encodeURIComponent(invitationUrl));
    expect(await telegram.getAttribute("href")).toContain(encodeURIComponent(invitationUrl));
    await expect(email).toHaveAttribute("href", /^mailto:/);
    await expect(instagram).toHaveAttribute("href", "https://www.instagram.com/direct/inbox/");
    await expect(dialog.getByRole("button", { name: "Copy link" })).toBeVisible();
    await expect(page.locator("html")).toHaveJSProperty("scrollWidth", await page.evaluate(() => window.innerWidth));
  } finally {
    await context.close();
  }
});
