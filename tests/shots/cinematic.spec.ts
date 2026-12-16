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
  await page.getByTestId("cine-style-save").click();
  await page.getByTestId("cine-style-name").fill("Night Heist");
  await page.getByTestId("cine-setup").screenshot({ path: `${OUT}/cine-8-save-style.png` });
  await page.getByTestId("cine-style-save-ok").click();
  await page.getByTestId("cine-setup").screenshot({ path: `${OUT}/cine-9-my-style.png` });
  await page.getByTestId("cine-export").click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/cine-3-export-menu.png` });
  await page.keyboard.press("Escape");
  await page.getByTestId("cine-shot-list").click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/cine-4-shot-list.png` });
  await page.keyboard.press("Escape");
  // M11: story text, narration with captions, the slot's feel and sound ideas.
  await page.getByTestId("story-title-1").fill("NIGHT SHIFT");
  await page.getByTestId("story-title-1").press("Enter");
  await page.getByTestId("narr-vo-add").click();
  await page.getByTestId("narr-cap").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/cine-5-narration.png` });
  for (let i = 0; i < (await page.getByTestId("cine-slot").count()); i++) {
    await page.getByTestId("cine-slot").nth(i).click();
    if (await page.getByTestId("cine-sfx-folder").count()) break;
  }
  await page.getByTestId("cine-sfx-folder").click();
  await page.locator('[data-testid="cine-sfx-dia"][data-state="pending"]').first().click();
  await page.getByTestId("cine-sfx-idea").first().waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/cine-6-sound-ideas.png` });
  await page.getByTestId("cine-sfx-approve").first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/cine-7-sound-approved.png` });
});
