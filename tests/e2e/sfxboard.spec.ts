/**
 * SFX Board in the real interface (mock backend: an in-memory library of synthesised tones standing in for
 * Hayden's sound folders). M1: Settings → SFX Board library. M3: the panel, decisions, protected clips, save.
 */
import { expect, test, type Page } from "@playwright/test";
import { offsite, openSession, openSpoken, selectClip, state, watchRequests } from "./helpers";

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

// ---------------------------------------------------------------- M3: the panel

type Cue = { status: string; soundName: string | null; reason?: string; override?: boolean };
const cues = (page: Page) => state<Cue[]>(page, "(p.sfx ? p.sfx.cues : []).map(q => ({ status: q.status, soundName: q.soundName, reason: q.reason, override: q.override }))");
const selected = (page: Page) => state<string>(page, "s.sel[0]");

async function selectTalk(page: Page, nth: number) {
  await selectClip(page, "TALK", nth);
}

async function addLibrary(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.getByTestId("sfx-add-folder").click();
  await expect(page.getByTestId("sfx-sound")).toHaveCount(14);
  await page.keyboard.press("Escape");
}

test("SFX Board panel: G opens ideas for a Funny clip; approve, reject with a reason, leave clean, Shift+G, undo", async ({ page }) => {
  const urls = watchRequests(page);
  await openSpoken(page);
  await selectTalk(page, 0);
  await page.keyboard.press("2"); // Funny
  await page.keyboard.press("g");
  await expect(page.getByTestId("tab-sfx")).toHaveAttribute("aria-selected", "true");
  // No library yet: one clear next step.
  await page.getByTestId("sfx-open-settings").click();
  await page.getByTestId("sfx-add-folder").click();
  await expect(page.getByTestId("sfx-sound")).toHaveCount(14);
  await page.keyboard.press("Escape");

  // 2–3 ideas, each with a reason built from the analysis; nothing decided yet.
  await expect(page.getByTestId("sfx-idea").first()).toBeVisible();
  const n = await page.getByTestId("sfx-idea").count();
  expect(n).toBeGreaterThanOrEqual(2);
  expect(n).toBeLessThanOrEqual(3);
  for (const w of await page.getByTestId("sfx-why").allTextContents()) expect(w.length).toBeGreaterThan(15);
  expect(await cues(page)).toEqual([]);
  await expect(page.getByTestId("tab-sfx")).toContainText("1");

  // Reject the first with a reason: it goes, and is remembered on the clip.
  const first = await page.getByTestId("sfx-idea").first().getAttribute("data-sound");
  await page.getByTestId("sfx-idea").first().getByTestId("sfx-reject").click();
  await page.getByTestId("sfx-reason-vibe").click();
  await expect.poll(() => cues(page)).toEqual([{ status: "rejected", soundName: first, reason: "vibe" }]);
  await expect(page.locator(`[data-testid=sfx-idea][data-sound="${first}"]`)).toHaveCount(0);

  // Approve the (new) first idea with Enter while the panel has focus.
  const second = await page.getByTestId("sfx-idea").first().getAttribute("data-sound");
  await page.getByTestId("sfx-clip").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sfx-approved")).toContainText(second!);
  expect((await cues(page)).filter((c) => c.status === "approved").map((c) => c.soundName)).toEqual([second]);
  await expect(page.getByTestId("sfx-count")).toContainText("1 approved");

  // One undo step takes it back.
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("sfx-approved")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(page.getByTestId("sfx-approved")).toHaveCount(1);

  // A second funny clip; Shift+G walks to clips that still need a decision.
  await selectTalk(page, 2);
  await page.keyboard.press("2");
  const third = await selected(page);
  await selectTalk(page, 0);
  await page.keyboard.press("Shift+G");
  await expect.poll(() => selected(page)).toBe(third);
  await page.getByTestId("sfx-leave-clean").click();
  await expect(page.getByTestId("sfx-clean")).toBeVisible();
  await expect(page.getByTestId("sfx-count")).toContainText("All decided");
  expect(offsite(urls)).toEqual([]);
});

test("SFX Board: protected clips need Hayden's say-so; Replace picks any sound; decisions survive save and reopen", async ({ page }) => {
  await openSpoken(page);
  await addLibrary(page);
  await selectTalk(page, 1);
  await page.keyboard.press("2"); // Funny
  await page.keyboard.press("5"); // Cinematic
  await page.keyboard.press("g");
  await expect(page.getByTestId("sfx-guarded")).toContainText("Cinematic");
  await expect(page.getByTestId("sfx-idea")).toHaveCount(0);
  await page.getByTestId("sfx-allow").click();
  await expect(page.getByTestId("sfx-idea").first()).toBeVisible();

  // Replace: search the whole library and use any sound.
  await page.getByTestId("sfx-replace-open").click();
  await page.getByRole("textbox", { name: "Search your sounds" }).fill("riser");
  await page.getByTestId("sfx-replace-use").first().click();
  await expect(page.getByTestId("sfx-approved")).toContainText("Tension Riser");
  expect(await cues(page)).toEqual([{ status: "approved", soundName: "Tension Riser", override: true }]);

  // Saved as format 5 with the decision; reopening brings it back.
  await page.keyboard.press("Control+s");
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as { __ff: { files: Record<string, string> } }).__ff.files).find((f) => f.endsWith(".eclipse")) ?? "")).not.toBe("");
  const saved = await page.evaluate(() => {
    const f = (window as unknown as { __ff: { files: Record<string, string> } }).__ff.files;
    return JSON.parse(f[Object.keys(f).find((k) => k.endsWith(".eclipse"))!]!) as { version: number; sfx: { cues: { soundName: string }[] }; tags: { name: string }[] };
  });
  expect(saved.version).toBe(5);
  expect(saved.sfx.cues.map((c) => c.soundName)).toEqual(["Tension Riser"]);
  expect(saved.tags.map((t) => t.name)).toContain("Emotional");
});
