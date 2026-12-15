/**
 * SFX Board in the real interface (mock backend: an in-memory library of synthesised tones standing in for
 * Hayden's sound folders). M1: Settings → SFX Board library.
 */
import { expect, test } from "@playwright/test";
import { offsite, openSession, watchRequests } from "./helpers";

test("Settings → SFX Board: empty state, add a folder, search, re-tag, favourite, never suggest, preview, remove", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await expect(page.getByTestId("sfx-empty")).toContainText("Point SFX Board at your sound folders");

  await page.getByTestId("sfx-add-folder").click();
  await expect(page.getByTestId("sfx-folder")).toHaveCount(1);
  await expect(page.getByTestId("sfx-folder")).toContainText("14 sounds");
  await expect(page.getByTestId("sfx-sound")).toHaveCount(14);

  // Auto-tags from file and folder names, marked as guesses.
  const trombone = page.getByTestId("sfx-sound").filter({ hasText: "Sad Trombone" });
  await expect(trombone.getByRole("combobox", { name: "Category for Sad Trombone" })).toHaveValue("fail");
  await expect(trombone).toContainText("auto");

  // Search and filter.
  await page.getByTestId("sfx-search").fill("boing");
  await expect(page.getByTestId("sfx-sound")).toHaveCount(2);
  await page.getByTestId("sfx-search").fill("");
  await page.getByRole("combobox", { name: "Show category" }).selectOption("impact");
  await expect(page.getByTestId("sfx-sound")).toHaveCount(2);
  await page.getByRole("combobox", { name: "Show category" }).selectOption("all");

  // Hayden's edits win over the guess and are kept by content.
  await trombone.getByRole("combobox", { name: "Category for Sad Trombone" }).selectOption("stop");
  await expect(trombone.getByRole("combobox", { name: "Category for Sad Trombone" })).toHaveValue("stop");
  await expect(trombone).not.toContainText("auto");
  await trombone.getByRole("button", { name: "Favourite Sad Trombone" }).click();
  await expect(trombone.getByRole("button", { name: "Favourite Sad Trombone" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("combobox", { name: "Show category" }).selectOption("fav");
  await expect(page.getByTestId("sfx-sound")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Show category" }).selectOption("all");
  const bonk = page.getByTestId("sfx-sound").filter({ hasText: "Bonk" });
  await bonk.getByRole("checkbox", { name: "Never suggest Bonk" }).check();
  await expect(bonk.getByRole("checkbox", { name: "Never suggest Bonk" })).toBeChecked();
  const tags = bonk.getByRole("textbox", { name: "Tags for Bonk" });
  await tags.fill("bonk, head, mine");
  await tags.blur();
  await expect.poll(() => page.evaluate(() => JSON.stringify((window as unknown as { __ffSfx: { getState(): { sounds: { name: string; tags: string[] }[] } } }).__ffSfx.getState().sounds.find((s) => s.name === "Bonk")?.tags))).toBe('["bonk","head","mine"]');

  // Preview plays the sound alone (a play button that turns into stop).
  await bonk.getByRole("button", { name: "Play Bonk" }).click();
  await expect(bonk.getByRole("button", { name: "Stop Bonk" })).toBeVisible();
  await bonk.getByRole("button", { name: "Stop Bonk" }).click();

  // Suggestion rules are saved in settings.
  await page.getByRole("spinbutton", { name: "Most uses of one sound" }).fill("3");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ff: { settings: { sfxBoard?: { maxUses?: number } } } }).__ff.settings.sfxBoard?.maxUses)).toBe(3);

  // Removing asks first and says the files stay put.
  await page.getByTestId("sfx-folder-remove").click();
  await expect(page.getByTestId("sfx-folder")).toContainText("stay exactly where they are");
  await page.getByTestId("sfx-folder-remove-yes").click();
  await expect(page.getByTestId("sfx-empty")).toBeVisible();
  expect(offsite(urls)).toEqual([]);
});
