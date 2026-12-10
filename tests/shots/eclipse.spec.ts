/** Screenshots of the key screens (Eclipse Slash §6.7) into build-cache/shots. A look check, not a gate. */
import { test } from "@playwright/test";
import { openSession } from "../e2e/helpers";

const OUT = "build-cache/shots";
test.setTimeout(120_000);

test("key screens", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(1050); // the full eclipse, just before it fades
  await page.screenshot({ path: `${OUT}/0-intro.png` });
  await page.keyboard.press("Escape");
  await page.getByTestId("start").waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/1-start.png` });
  await openSession(page);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/2-editor.png` });
  await page.getByRole("button", { name: /Export/ }).first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/3-export.png` });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/4-settings.png` });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Swipe review/ }).first().click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/5-swipe.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+Shift+T").catch(() => {});
});
