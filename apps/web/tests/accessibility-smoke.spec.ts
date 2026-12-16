import { expect, test, type Page } from "@playwright/test";

async function accessibleNameIssues(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const visible = (element: Element) => {
      const style = getComputedStyle(element);
      return element.getClientRects().length > 0 && style.display !== "none" && style.visibility !== "hidden";
    };
    const issues: string[] = [];
    for (const element of Array.from(document.querySelectorAll("button")).filter(visible)) {
      const name = element.getAttribute("aria-label")
        || element.getAttribute("aria-labelledby")
        || element.textContent?.trim()
        || element.getAttribute("title");
      if (!name) issues.push("Unnamed button");
    }
    for (const element of Array.from(document.querySelectorAll("a")).filter(visible)) {
      const name = element.getAttribute("aria-label")
        || element.getAttribute("aria-labelledby")
        || element.textContent?.trim()
        || element.getAttribute("title");
      if (!name) issues.push("Unnamed link");
    }
    for (const element of Array.from(document.querySelectorAll("input, textarea, select")).filter(visible)) {
      if (element instanceof HTMLInputElement && element.type === "hidden") continue;
      const labelled = Boolean(
        (element as HTMLInputElement).labels?.length
        || element.getAttribute("aria-label")
        || element.getAttribute("aria-labelledby")
        || element.getAttribute("title"),
      );
      if (!labelled) issues.push("Unlabelled " + element.tagName.toLowerCase());
    }
    return issues;
  });
}

function contrastRatio(foreground: string, background: string): number {
  const channels = (value: string) => {
    const match = value.match(/[\d.]+/g);
    if (!match || match.length < 3) throw new Error("Unexpected computed colour: " + value);
    return match.slice(0, 3).map(Number).map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
  };
  const luminance = (value: string) => {
    const [red, green, blue] = channels(value);
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
}

test("primary entry and lobby flows preserve accessible names, keyboard focus, contrast and mobile width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("main")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  expect(await accessibleNameIssues(page)).toEqual([]);

  const openJoin = page.getByRole("button", { name: "Join with a code" });
  await openJoin.click();
  const dialog = page.getByRole("dialog", { name: "Join a doodle room" });
  await expect(dialog).toBeVisible();
  const roomCode = dialog.getByLabel("Room code");
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  // The submit button is intentionally disabled until the code is valid.
  // Populate it so the tab-loop test includes the complete enabled tab order.
  await roomCode.fill("ABC234");

  const modalHeader = await dialog.locator(".modal__header").evaluate((element) => {
    const style = getComputedStyle(element);
    return { foreground: style.color, background: style.backgroundColor };
  });
  expect(contrastRatio(modalHeader.foreground, modalHeader.background)).toBeGreaterThanOrEqual(4.5);

  const closeDialog = dialog.getByRole("button", { name: "Close dialog" });
  await closeDialog.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Join room" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(closeDialog).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(roomCode).toBeFocused();
  const focusStyle = await roomCode.evaluate((element) => {
    const style = getComputedStyle(element);
    return { outlineStyle: style.outlineStyle, outlineWidth: Number.parseFloat(style.outlineWidth) };
  });
  expect(focusStyle.outlineStyle).not.toBe("none");
  expect(focusStyle.outlineWidth).toBeGreaterThanOrEqual(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(openJoin).toBeFocused();

  await page.getByLabel("Your nickname").fill("AccessQA");
  await page.getByRole("button", { name: /Create a room/ }).click();
  await expect(page).toHaveURL(new RegExp("/room/[A-HJ-NP-Z2-9]{6}$"));
  await expect(page.getByTestId("player-list")).toContainText("AccessQA");
  expect(await accessibleNameIssues(page)).toEqual([]);

  const placeholderContrast = await page.locator("input.text-input").first().evaluate((element) => {
    const foreground = getComputedStyle(element, "::placeholder").color;
    const background = getComputedStyle(element).backgroundColor;
    return { foreground, background };
  });
  expect(contrastRatio(placeholderContrast.foreground, placeholderContrast.background))
    .toBeGreaterThanOrEqual(4.5);

  const contrastSamples = await page.locator(".window__bar").evaluateAll((elements) =>
    elements.map((element) => {
      const style = getComputedStyle(element);
      return { foreground: style.color, background: style.backgroundColor, label: element.className };
    }),
  );
  expect(contrastSamples.length).toBeGreaterThan(0);
  for (const sample of contrastSamples) {
    expect(
      contrastRatio(sample.foreground, sample.background),
      sample.label + " must meet 4.5:1 normal-text contrast",
    ).toBeGreaterThanOrEqual(4.5);
  }

  for (const width of [320, 360, 375, 390, 430, 700, 701, 768, 900, 1024, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});
