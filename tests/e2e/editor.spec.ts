import { expect, test } from "@playwright/test";
import { offsite, openSession, selectClip, state, watchRequests } from "./helpers";

test("import → READY → labelled timeline, with zero outside requests", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  await expect(page.getByTestId("suggested-cuts")).toContainText("Suggested cuts:");
  const labels = await state<string[]>(page, "[...new Set(clips.map(c => c.label))].sort()");
  expect(labels).toEqual(expect.arrayContaining(["FIGHT", "TALK"]));
  // The recordings were only read.
  expect(await page.evaluate(() => (window as unknown as { __ff: { deleted: string[] } }).__ff.deleted)).toEqual([]);
  expect(offsite(urls)).toEqual([]);
});

test("Auto rough cut: confirm text, never cuts a fight, AUTO chips, one-step undo", async ({ page }) => {
  await openSession(page);
  const before = await state<{ n: number; fights: number }>(page, "({ n: clips.length, fights: clips.filter(c => c.label === 'FIGHT').length })");
  await page.getByTestId("auto-rough-cut").click();
  await expect(page.getByTestId("auto-text")).toContainText(/Auto rough cut: keep \d+ clips? .* cut \d+ .* fights? kept and protected/);
  await page.getByTestId("auto-go").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Auto rough cut done" })).toBeVisible();
  await expect(page.getByTestId("toast").getByRole("button", { name: "Review" })).toBeVisible();
  const after = await state<{ n: number; fights: number; autoCut: number; autoKeep: number }>(page, "({ n: clips.length, fights: clips.filter(c => c.label === 'FIGHT').length, autoCut: p.cutPile.filter(e => e.auto).length, autoKeep: clips.filter(c => c.auto).length })");
  expect(after.fights).toBe(before.fights);
  expect(after.autoCut).toBeGreaterThan(0);
  expect(after.autoKeep).toBeGreaterThan(0);
  expect(after.n).toBe(before.n - after.autoCut);
  await page.keyboard.press("Control+z");
  expect(await state<number>(page, "clips.length")).toBe(before.n);
  expect(await state<number>(page, "p.cutPile.length")).toBe(0);
});

test("cutting a fight by hand needs a confirm, and can stop asking for this project", async ({ page }) => {
  await openSession(page);
  const fights = await state<number>(page, "clips.filter(c => c.label === 'FIGHT').length");
  await selectClip(page, "FIGHT");
  await page.keyboard.press("Shift+Delete");
  await expect(page.getByTestId("fight-dialog")).toBeVisible();
  await page.getByRole("button", { name: "Keep it" }).click();
  expect(await state<number>(page, "clips.filter(c => c.label === 'FIGHT').length")).toBe(fights);
  await selectClip(page, "FIGHT");
  await page.keyboard.press("Shift+Delete");
  await page.getByTestId("dont-ask").check();
  await page.getByTestId("fight-go").click();
  expect(await state<number>(page, "clips.filter(c => c.label === 'FIGHT').length")).toBe(fights - 1);
  expect(await state<string>(page, "p.log.map(l => l.what).join('\\n')")).toMatch(/fight.*confirmed by Hayden/);
  // Not asked again.
  await selectClip(page, "FIGHT");
  await page.keyboard.press("Shift+Delete");
  await expect(page.getByTestId("fight-dialog")).toHaveCount(0);
  expect(await state<number>(page, "clips.filter(c => c.label === 'FIGHT').length")).toBe(fights - 2);
});

test("bulk action asks first and never touches fights", async ({ page }) => {
  await openSession(page);
  const fights = await state<number>(page, "clips.filter(c => c.label === 'FIGHT').length");
  await page.getByTestId("bulk-cut-dead-air").click();
  await expect(page.getByTestId("bulk-dialog")).toBeVisible();
  await page.getByTestId("bulk-go").click();
  expect(await state<number>(page, "clips.filter(c => c.label === 'DEAD_AIR').length")).toBe(0);
  expect(await state<number>(page, "clips.filter(c => c.label === 'FIGHT').length")).toBe(fights);
});

test("razor splits at the playhead; shortcuts, help and maximise work", async ({ page }) => {
  await openSession(page);
  const n = await state<number>(page, "clips.length");
  await page.evaluate(() => (window as unknown as { __ffPlay: { getState(): { set(p: object): void } } }).__ffPlay.getState().set({ frame: 600 }));
  await page.keyboard.press("Control+k");
  expect(await state<number>(page, "clips.length")).toBe(n + 1);
  await page.keyboard.press("?");
  await expect(page.getByTestId("help-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("timeline-canvas").hover();
  await page.keyboard.press("Backquote");
  await expect(page.getByTestId("workspace")).toHaveClass(/max-timeline/);
  await page.keyboard.press("Backquote");
  await expect(page.getByTestId("workspace")).not.toHaveClass(/max-/);
});

test("settings preview says what would change before anything changes", async ({ page }) => {
  await openSession(page);
  const before = await state<string>(page, "JSON.stringify(p.settings)");
  await page.getByRole("button", { name: "⚙ Settings" }).first().click();
  await expect(page.getByTestId("settings-preview")).toContainText(/Would suggest cutting \d+ clips?/, { timeout: 10_000 });
  await page.getByTestId("settings-dialog").getByRole("radio", { name: "Battle royale" }).click();
  await expect(page.getByTestId("settings-preview")).toContainText(/Would suggest cutting/);
  expect(await state<string>(page, "JSON.stringify(p.settings)")).toBe(before);
  await page.getByTestId("settings-apply").click();
  await expect.poll(() => state<string>(page, "p.settings.preset")).toBe("battle-royale");
});
