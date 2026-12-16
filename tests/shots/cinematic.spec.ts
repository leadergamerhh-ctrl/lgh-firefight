/** Screenshots of Cinematic Open's key screens into build-cache/shots. A look check, not a gate. */
import { expect, test } from "@playwright/test";
import { openSession } from "../e2e/helpers";

const OUT = "build-cache/shots";
test.setTimeout(120_000);

test("Cinematic Open screens", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openSession(page);
  await expect(page.getByTestId("cine-badge")).toHaveCount(1, { timeout: 15_000 });
  await page.keyboard.press("Alt+o");
  await page.getByTestId("cinematic-open").waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/cine-1-setup.png` });
  await page.keyboard.press("b");
  await page.getByTestId("cine-slot").first().waitFor();
  await page.getByTestId("music-choose").click();
  await page.getByTestId("music-double").click();
  await page.getByTestId("cine-slot").nth(2).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/cine-2-built.png` });
  await page.getByTestId("cine-export").click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/cine-3-export-menu.png` });
  await page.keyboard.press("Escape");
  await page.getByTestId("cine-shot-list").click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/cine-4-shot-list.png` });
});
