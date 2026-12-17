/** Screenshots of SFX Board · Swipe Picks into build-cache/shots (a look check, not a gate). */
import { expect, test } from "@playwright/test";
import { openSpoken, selectClip } from "../e2e/helpers";

const OUT = "build-cache/shots";
test.setTimeout(120_000);

test("Swipe Picks screens", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openSpoken(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.getByTestId("sfx-add-folder").click();
  await page.keyboard.press("Escape");
  await selectClip(page, "TALK", 0);
  await page.keyboard.press("2");
  await page.keyboard.press("g");
  await expect(page.getByTestId("sp-card").first()).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/sp-1-hand.png` });
  // Mid-swipe: hold a card two thirds of the way to keeping it.
  const card = page.locator('[data-slot="1"]');
  const b = (await card.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 40);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(b.x + b.width / 2 + i * 14, b.y + 40);
  await page.screenshot({ path: `${OUT}/sp-2-mid-swipe.png` });
  await page.mouse.move(b.x + b.width / 2 + b.width * 0.6, b.y + 40);
  await page.mouse.up();
  await page.getByTestId("sp-reroll").click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/sp-3-kept-reroll.png` });
  await selectClip(page, "TALK", 1);
  await page.keyboard.press("2");
  await page.keyboard.press("5");
  await page.keyboard.press("g");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/sp-4-protected.png` });
  // The Moment chip's menu.
  await selectClip(page, "TALK", 0);
  await page.keyboard.press("g");
  await page.getByTestId("sp-moment").click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/sp-5-moment.png` });
  await page.keyboard.press("Escape");
  // Settings → SFX Board → Swipe Picks.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.getByTestId("sp-settings").scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/sp-6-settings.png` });
  await page.getByTestId("sp-set-palette").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/sp-7-settings-palette.png` });
  // Big cards.
  await page.getByTestId("sp-set-size-big").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sp-overlay")).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/sp-8-big.png` });
});
