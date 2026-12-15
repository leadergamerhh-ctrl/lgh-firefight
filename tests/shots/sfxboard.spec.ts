/** Screenshots of SFX Board's key screens into build-cache/shots. A look check, not a gate. */
import { test } from "@playwright/test";
import { openSpoken } from "../e2e/helpers";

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
});
