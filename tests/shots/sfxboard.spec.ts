/** Screenshots of SFX Board's key screens into build-cache/shots. A look check, not a gate. */
import { test } from "@playwright/test";
import { openSpoken, selectClip } from "../e2e/helpers";

const OUT = "build-cache/shots";
test.setTimeout(120_000);

test("SFX Board screens", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openSpoken(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/sfx-1-settings-empty.png` });
  await page.getByTestId("sfx-add-folder").click();
  await page.getByTestId("sfx-sound").first().waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/sfx-2-settings-library.png` });
  await page.keyboard.press("Escape");

  // The panel with 2–3 ideas for a Funny clip, then the Replace browser.
  await selectClip(page, "TALK", 0);
  await page.keyboard.press("2");
  await page.keyboard.press("g");
  await page.getByTestId("sfx-idea").first().waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/sfx-3-panel-ideas.png` });
  await page.getByTestId("sfx-replace-open").click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/sfx-4-replace.png` });

  // Approve the first idea, then the Export dialog's SFX Board section.
  await page.getByTestId("sfx-replace-use").first().click();
  await page.getByTestId("sfx-approved").waitFor();
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-sfx-change").click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/sfx-5-export.png` });
});
