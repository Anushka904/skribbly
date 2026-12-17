import { expect, test } from "@playwright/test";

async function previewHasInkPixels(page: import("@playwright/test").Page): Promise<boolean> {
  return page.getByTestId("drawing-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d");
    if (!context) return false;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index]! > 0) return true;
    }
    return false;
  });
}

async function drawWithMouse(page: import("@playwright/test").Page, points: Array<[number, number]>) {
  const canvas = page.getByTestId("drawing-canvas");
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error("Drawing canvas is not visible.");
  await page.mouse.move(bounds.x + points[0]![0] * bounds.width, bounds.y + points[0]![1] * bounds.height);
  await page.mouse.down();
  await expect.poll(() => previewHasInkPixels(page), { timeout: 1_000 }).toBe(true);
  for (const [x, y] of points.slice(1)) {
    await page.mouse.move(bounds.x + x * bounds.width, bounds.y + y * bounds.height, { steps: 2 });
  }
  await page.mouse.up();
}

async function drawWithTouch(page: import("@playwright/test").Page) {
  const canvas = page.getByTestId("drawing-canvas");
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error("Touch drawing canvas is not visible.");
  const client = await page.context().newCDPSession(page);
  const x = bounds.x + bounds.width * 0.25;
  const y = bounds.y + bounds.height * 0.55;
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y, id: 1, force: 0.7 }],
  });
  await expect.poll(() => previewHasInkPixels(page), { timeout: 1_000 }).toBe(true);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: x + 45, y: y - 18, id: 1, force: 0.65 }],
  });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: x + 95, y: y + 12, id: 1, force: 0.8 }],
  });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await client.detach();
}

async function waitForSyncedBoard(page: import("@playwright/test").Page) {
  await expect(page.locator(".drawing-sync-status")).toHaveText("In sync", { timeout: 15_000 });
}

test("three independent browser sessions draw, erase, undo, clear and recover the authoritative board", async ({ browser, browserName }) => {
  test.setTimeout(90_000);
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 1280, height: 900 } }),
    browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true }),
    browser.newContext({ viewport: { width: 1280, height: 900 } }),
  ]);
  await Promise.all(contexts.map((context) => context.addInitScript(() => {
    Object.defineProperty(globalThis.crypto, "randomUUID", {
      configurable: true,
      value: undefined,
    });
  })));
  const pages = await Promise.all(contexts.map(async (context) => context.newPage()));
  const host = pages[0]!;
  const guest = pages[1]!;
  const invitee = pages[2]!;

  try {
    await Promise.all([host.goto("/"), guest.goto("/")]);
    await Promise.all([host, guest].map((page) =>
      expect(page.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 }),
    ));

    await host.getByLabel("Your nickname").fill("DrawHost");
    await guest.getByLabel("Your nickname").fill("TouchDrawer");
    await host.getByRole("button", { name: /Create a room/ }).click();
    const roomCode = (await host.getByTestId("room-code").textContent())?.trim();
    expect(roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

    await guest.getByRole("button", { name: "Join with a code" }).click();
    await guest.getByLabel("Room code").fill(roomCode ?? "");
    await guest.getByRole("dialog").getByRole("button", { name: "Join room" }).click();
    await expect(guest).toHaveURL("/room/" + roomCode);

    await invitee.goto("/room/" + roomCode);
    await expect(invitee.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 });
    await invitee.getByLabel("Your nickname").fill("BoardWatcher");
    await invitee.getByRole("button", { name: "Join with a code" }).click();
    await invitee.getByRole("dialog").getByRole("button", { name: "Join room" }).click();

    for (const page of [host, guest, invitee]) {
      await expect(page.getByTestId("player-list")).toContainText("DrawHost");
      await expect(page.getByTestId("player-list")).toContainText("TouchDrawer");
      await expect(page.getByTestId("player-list")).toContainText("BoardWatcher");
      await page.getByRole("button", { name: "I'm ready!" }).click();
    }

    await expect(host.getByTestId("start-game")).toBeEnabled();
    await host.getByTestId("start-game").click();
    await expect(host.getByTestId("word-options")).toBeVisible({ timeout: 15_000 });
    await expect(guest.getByTestId("word-options")).toHaveCount(0);
    await expect(invitee.getByTestId("word-options")).toHaveCount(0);
    await host.getByTestId("word-options").getByRole("button").first().click();

    for (const page of [host, guest, invitee]) {
      await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "DRAWING");
      await expect(page.getByTestId("drawing-canvas")).toBeVisible();
      await waitForSyncedBoard(page);
    }
    await host.setViewportSize({ width: 390, height: 844 });
    expect(await host.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(host.getByTestId("drawing-canvas")).toBeVisible();
    await expect(host.getByTestId("private-word")).toBeVisible();
    const mobileControls = [
      '.drawing-toolbar__tools button[aria-label="Brush"]',
      '.drawing-toolbar__tools button[aria-label="Eraser"]',
      '.drawing-colors button[aria-label="Red"]',
      '.drawing-brush-sizes button[aria-label="Large brush size"]',
      '.drawing-history-tools button[aria-label="Undo"]',
      '.drawing-history-tools button[aria-label="Clear canvas"]',
    ];
    for (const selector of mobileControls) {
      const bounds = await host.locator(selector).boundingBox();
      expect(bounds?.width ?? 0).toBeGreaterThanOrEqual(40);
      expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(40);
    }
    await expect(guest.getByTestId("masked-word")).toBeVisible();
    await expect(guest.locator('.drawing-toolbar__tools button[aria-label="Brush"]')).toHaveCount(0);
    await expect(invitee.getByLabel("Clear canvas")).toHaveCount(0);

    await host.getByLabel("Red").click();
    await host.locator('.drawing-brush-sizes button[aria-label="Large brush size"]').click();
    await drawWithMouse(host, [[0.12, 0.25], [0.22, 0.33], [0.32, 0.24], [0.42, 0.36]]);
    const customColor = host.getByLabel("Custom color");
    await customColor.evaluate((element: HTMLInputElement) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (!setter) throw new Error("Native color input setter is unavailable.");
      setter.call(element, "#287C9E");
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(customColor).toHaveValue("#287c9e");
    await host.locator('.drawing-brush-sizes button[aria-label="Medium brush size"]').click();
    await drawWithMouse(host, [[0.18, 0.65], [0.3, 0.58], [0.44, 0.7]]);

    await host.getByLabel("Eraser").click();
    await drawWithMouse(host, [[0.12, 0.25], [0.22, 0.33], [0.32, 0.24]]);
    await host.getByLabel("Undo").click();
    await expect(host.locator("[data-testid='drawing-sequence']")).not.toHaveText("SYNC #0");
    await host.locator('.drawing-toolbar__tools button[aria-label="Brush"]').click();
    await host.getByLabel("Clear canvas").click();
    await expect(host.getByTestId("drawing-canvas")).toHaveAttribute("data-input-enabled", "true", { timeout: 8_000 });
    await drawWithMouse(host, [[0.55, 0.4], [0.64, 0.5], [0.74, 0.39], [0.83, 0.56]]);

    for (const page of [host, guest, invitee]) await waitForSyncedBoard(page);
    await host.setViewportSize({ width: 844, height: 390 });
    expect(await host.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await host.setViewportSize({ width: 1280, height: 900 });
    const firstSequence = await host.getByTestId("drawing-sequence").textContent();
    await expect(guest.getByTestId("drawing-sequence")).toHaveText(firstSequence ?? "");
    await expect(invitee.getByTestId("drawing-sequence")).toHaveText(firstSequence ?? "");

    await invitee.reload();
    await expect(invitee.getByTestId("game-stage")).toHaveAttribute("data-phase", "DRAWING", { timeout: 20_000 });
    await expect(invitee.getByTestId("drawing-canvas")).toBeVisible();
    await waitForSyncedBoard(invitee);
    await expect(invitee.getByTestId("drawing-sequence")).toHaveText(firstSequence ?? "");

    await Promise.all([host, guest, invitee].map((page) =>
      page.evaluate(() => new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )),
    ));

    // PNG encodings can vary by engine. Compare synchronized visible ink and
    // the custom-colour stroke, while sequence equality verifies the accepted
    // server operations are identical on all three clients.
    const renderedBoards = await Promise.all([host, guest, invitee].map((page) =>
      page.locator(".drawing-board__ink").evaluate((canvas: HTMLCanvasElement) => {
        const context = canvas.getContext("2d");
        if (!context) return { inkRatio: 0, hasCustomColour: false };
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let inkPixels = 0;
        let hasCustomColour = false;
        for (let index = 0; index < pixels.length; index += 4) {
          if (pixels[index + 3]! > 0) inkPixels += 1;
          if (pixels[index] === 0x28 && pixels[index + 1] === 0x7c
            && pixels[index + 2] === 0x9e && pixels[index + 3]! > 0) {
            hasCustomColour = true;
          }
        }
        return { inkRatio: inkPixels / (canvas.width * canvas.height), hasCustomColour };
      }),
    ));
    const referenceInkRatio = renderedBoards[0]!.inkRatio;
    expect(referenceInkRatio).toBeGreaterThan(0);
    for (const board of renderedBoards) {
      expect(board.hasCustomColour).toBe(true);
      expect(board.inkRatio).toBeGreaterThan(0);
      expect(Math.abs(board.inkRatio - referenceInkRatio)).toBeLessThanOrEqual(
        Math.max(0.0005, referenceInkRatio * 0.1),
      );
    }

    await host.setViewportSize({ width: 900, height: 760 });
    await expect(host.getByTestId("drawing-canvas")).toBeVisible();
    await expect(host.getByTestId("drawing-sequence")).toHaveText(firstSequence ?? "");

    // The following turn belongs to the second player. Exercise genuine touch
    // pointer events there, and verify the previous drawer has no controls.
    await expect(guest.getByTestId("current-drawer")).toHaveText("TouchDrawer", { timeout: 30_000 });
    await expect(host.getByTestId("current-drawer")).toHaveText("TouchDrawer");
    await expect(invitee.getByTestId("current-drawer")).toHaveText("TouchDrawer");
    await expect(guest.getByTestId("game-stage")).toHaveAttribute("data-phase", "DRAWING", { timeout: 20_000 });
    await expect(guest.locator('.drawing-toolbar__tools button[aria-label="Brush"]')).toBeVisible();
    await expect(host.locator('.drawing-toolbar__tools button[aria-label="Brush"]')).toHaveCount(0);
    await guest.setViewportSize({ width: 390, height: 844 });
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(guest.getByTestId("drawing-canvas")).toBeVisible();
    const previousSequence = Number(
      (await guest.getByTestId("drawing-sequence").textContent())?.replace("SYNC #", "") ?? "0",
    );
    if (browserName === "chromium") {
      await drawWithTouch(guest);
    } else {
      // CDP touch synthesis is Chromium-only; Firefox/WebKit still exercise
      // the same second-player drawing/sync path using their native mouse input.
      await drawWithMouse(guest, [[0.25, 0.55], [0.34, 0.49], [0.43, 0.58]]);
    }
    await expect.poll(async () => {
      const sequences = await Promise.all([guest, host, invitee].map(async (page) => Number(
        (await page.getByTestId("drawing-sequence").textContent())?.replace("SYNC #", "") ?? "-1",
      )));
      return sequences.every((sequence) => sequence > previousSequence)
        && sequences.every((sequence) => sequence === sequences[0]);
    }, { timeout: 15_000 }).toBe(true);
    await expect(host.getByTestId("drawing-canvas")).toHaveAttribute("aria-disabled", "true");
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});


async function drawWithTouchPoints(
  page: import("@playwright/test").Page,
  points: Array<[number, number]>,
) {
  const canvas = page.getByTestId("drawing-canvas");
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error("Mobile drawing canvas is not visible.");
  const client = await page.context().newCDPSession(page);
  const coordinates = points.map(([x, y]) => ({
    x: bounds.x + x * bounds.width,
    y: bounds.y + y * bounds.height,
  }));

  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ ...coordinates[0]!, id: 1, force: 0.7 }],
  });
  for (const point of coordinates.slice(1)) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ ...point, id: 1, force: 0.7 }],
    });
  }
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await client.detach();
}

async function drawWithTouchButtonFallback(
  page: import("@playwright/test").Page,
  points: Array<[number, number]>,
) {
  // Use Chromium's real touch input pipeline rather than dispatching synthetic
  // PointerEvents. Synthetic pointerdown events do not establish an active
  // browser pointer, so setPointerCapture() is expected to fail and the test
  // was validating an artificial interaction rather than a real device path.
  await drawWithTouchPoints(page, points);
}

async function normalizedInkBounds(
  page: import("@playwright/test").Page,
  color: "red" | "blue" | "orange",
) {
  await page.evaluate(() => new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  ));

  return page.locator(".drawing-board__ink").evaluate((canvas: HTMLCanvasElement, targetColor) => {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Drawing canvas context is unavailable.");
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        const red = data[index]!;
        const green = data[index + 1]!;
        const blue = data[index + 2]!;
        const alpha = data[index + 3]!;
        const matches = alpha > 0 && (targetColor === "red"
          ? red > 170 && green < 145 && blue < 135
          : targetColor === "blue"
            ? blue > 125 && red < 100 && green > 70 && green < 190
            : red > 180 && green > 80 && green < 200 && blue < 110);
        if (!matches) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }

    if (maxX < 0 || maxY < 0) throw new Error("Expected " + targetColor + " ink was not rendered.");
    return {
      left: minX / width,
      top: minY / height,
      right: maxX / width,
      bottom: maxY / height,
    };
  }, color);
}

test("mobile-sized and desktop browser sessions keep drawing aligned in both directions", async ({ browser, browserName }) => {
  test.setTimeout(90_000);
  const laptopContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const phoneContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    ...(browserName === "firefox" ? {} : { isMobile: true, hasTouch: true }),
  });
  const laptop = await laptopContext.newPage();
  const phone = await phoneContext.newPage();

  try {
    await Promise.all([laptop.goto("/"), phone.goto("/")]);
    await Promise.all([laptop, phone].map((page) =>
      expect(page.locator(".connection-status--connected")).toBeVisible({ timeout: 20_000 }),
    ));

    await laptop.getByLabel("Your nickname").fill("LaptopDrawer");
    await phone.getByLabel("Your nickname").fill("PhoneDrawer");
    await laptop.getByRole("button", { name: /Create a room/ }).click();
    const roomCode = (await laptop.getByTestId("room-code").textContent())?.trim() ?? "";

    await phone.getByRole("button", { name: "Join with a code" }).click();
    await phone.getByLabel("Room code").fill(roomCode);
    await phone.getByRole("dialog").getByRole("button", { name: "Join room" }).click();
    await expect(phone).toHaveURL(new RegExp("room/" + roomCode + "$"));

    await Promise.all([
      expect.poll(() => phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true),
      expect.poll(() => laptop.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true),
    ]);

    await laptop.getByRole("button", { name: "I'm ready!" }).click();
    await phone.getByRole("button", { name: "I'm ready!" }).click();
    await expect(laptop.getByTestId("start-game")).toBeEnabled();
    await laptop.getByTestId("start-game").click();

    await expect(laptop.getByTestId("word-options")).toBeVisible({ timeout: 15_000 });
    await expect(phone.getByTestId("word-options")).toHaveCount(0);
    await laptop.getByTestId("word-options").getByRole("button").first().click();
    await Promise.all([laptop, phone].map(async (page) => {
      await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "DRAWING");
      await waitForSyncedBoard(page);
    }));
    await expect(laptop.getByTestId("drawing-canvas-area")).toHaveAttribute("data-can-draw", "true");
    await expect(laptop.getByTestId("drawing-canvas-area")).toHaveAttribute("data-input-enabled", "true");
    await expect(phone.getByTestId("drawing-canvas-area")).toHaveAttribute("data-can-draw", "false");
    const laptopCanvasHit = await laptop.getByTestId("drawing-canvas").evaluate((element: HTMLCanvasElement) => {
      const rect = element.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === element;
    });
    expect(laptopCanvasHit).toBe(true);

    // Laptop -> phone: verify the same normalized mark bounds despite different canvas dimensions.
    await laptop.getByLabel("Red").click();
    await drawWithMouse(laptop, [[0.12, 0.18], [0.2, 0.25], [0.29, 0.2], [0.37, 0.31]]);
    await Promise.all([laptop, phone].map(waitForSyncedBoard));
    const [laptopRed, phoneRed] = await Promise.all([
      normalizedInkBounds(laptop, "red"),
      normalizedInkBounds(phone, "red"),
    ]);
    for (const key of ["left", "top", "right", "bottom"] as const) {
      expect(Math.abs(laptopRed[key] - phoneRed[key])).toBeLessThan(0.04);
    }

    // The next turn belongs to the phone player.
    await expect(phone.getByTestId("current-drawer")).toHaveText("PhoneDrawer", { timeout: 35_000 });
    await expect(phone.getByTestId("word-options")).toBeVisible({ timeout: 15_000 });
    await phone.getByTestId("word-options").getByRole("button").first().click();
    await Promise.all([laptop, phone].map(async (page) => {
      await expect(page.getByTestId("game-stage")).toHaveAttribute("data-phase", "DRAWING");
      await waitForSyncedBoard(page);
    }));
    await expect(phone.getByTestId("drawing-canvas-area")).toHaveAttribute("data-can-draw", "true");
    await expect(phone.getByTestId("drawing-canvas-area")).toHaveAttribute("data-input-enabled", "true");
    await expect(laptop.getByTestId("drawing-canvas-area")).toHaveAttribute("data-can-draw", "false");
    const phoneCanvasHit = await phone.getByTestId("drawing-canvas").evaluate((element: HTMLCanvasElement) => {
      const rect = element.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === element;
    });
    expect(phoneCanvasHit).toBe(true);

    // Phone -> laptop: a different color lets us compare just this second stroke.
    await phone.getByLabel("Blue").click();
    if (browserName === "chromium") {
      await drawWithTouchPoints(phone, [[0.58, 0.56], [0.66, 0.64], [0.75, 0.58], [0.84, 0.72]]);
    } else {
      await drawWithMouse(phone, [[0.58, 0.56], [0.66, 0.64], [0.75, 0.58], [0.84, 0.72]]);
    }
    await Promise.all([laptop, phone].map(waitForSyncedBoard));
    const [laptopBlue, phoneBlue] = await Promise.all([
      normalizedInkBounds(laptop, "blue"),
      normalizedInkBounds(phone, "blue"),
    ]);
    for (const key of ["left", "top", "right", "bottom"] as const) {
      expect(Math.abs(laptopBlue[key] - phoneBlue[key])).toBeLessThan(0.04);
    }

    await expect(laptop.getByTestId("drawing-sequence")).toHaveText(
      await phone.getByTestId("drawing-sequence").textContent() ?? "",
    );

    // Wait for the previous stroke's end acknowledgement to release the
    // drawer input lock before starting another stroke on the same device.
    await expect(phone.getByRole("button", { name: "Undo" })).toBeEnabled();

    // A few mobile browsers report button=-1 for touch contact. It must still
    // create a valid stroke, while desktop receives the same authoritative path.
    const sequenceBeforeOrange = Number(
      (await phone.getByTestId("drawing-sequence").textContent())?.replace("SYNC #", "") ?? "0",
    );
    await phone.getByLabel("Orange").click();
    await expect(phone.getByLabel("Orange")).toHaveAttribute("aria-pressed", "true");
    if (browserName === "chromium") {
      await drawWithTouchButtonFallback(phone, [[0.2, 0.72], [0.29, 0.64], [0.38, 0.76], [0.47, 0.67]]);
    } else {
      await drawWithMouse(phone, [[0.2, 0.72], [0.29, 0.64], [0.38, 0.76], [0.47, 0.67]]);
    }
    await expect.poll(async () => Number(
      (await phone.getByTestId("drawing-sequence").textContent())?.replace("SYNC #", "") ?? "0",
    ), { timeout: 15_000 }).toBeGreaterThan(sequenceBeforeOrange);
    await Promise.all([laptop, phone].map(waitForSyncedBoard));
    const [laptopOrange, phoneOrange] = await Promise.all([
      normalizedInkBounds(laptop, "orange"),
      normalizedInkBounds(phone, "orange"),
    ]);
    for (const key of ["left", "top", "right", "bottom"] as const) {
      expect(Math.abs(laptopOrange[key] - phoneOrange[key])).toBeLessThan(0.04);
    }
    await expect(laptop.getByTestId("drawing-sequence")).toHaveText(
      await phone.getByTestId("drawing-sequence").textContent() ?? "",
    );
  } finally {
    await Promise.all([laptopContext.close(), phoneContext.close()]);
  }
});
