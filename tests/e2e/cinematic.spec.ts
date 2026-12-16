/**
 * Cinematic Open in the real interface (mock backend serving shots.json made by the REAL Rust shot finder).
 * M6: the CINEMATIC badge in the bin, the right-click correction (one undo step) and Settings → Cinematic Open.
 */
import { expect, test, type Page } from "@playwright/test";
import { offsite, openSession, state, watchRequests } from "./helpers";

test("Shot finder: CINEMATIC badge, right-click correction with undo, settings status", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  // The fixtures give one recording that is mostly HUD-free (measured, not hard-coded).
  await expect(page.getByTestId("cine-badge")).toHaveCount(1, { timeout: 15_000 });
  const recs = page.getByTestId("recording");
  const badged = await Promise.all([0, 1, 2].map(async (i) => (await recs.nth(i).getByTestId("cine-badge").count()) > 0));
  const marked = recs.nth(badged.indexOf(true));
  const other = recs.nth(badged.indexOf(false));

  // Hayden says another recording is cinematic footage: badge with ✓, recorded in the project.
  await other.click({ button: "right" });
  await expect(page.getByTestId("cine-menu")).toBeVisible();
  await expect(page.getByTestId("cine-mark-auto")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("cine-mark-cinematic").click();
  await expect(page.getByTestId("cine-menu")).toHaveCount(0);
  await expect(page.getByTestId("cine-badge")).toHaveCount(2);
  await expect(other.getByTestId("cine-badge")).toContainText("CINEMATIC ✓");
  expect(Object.values((await state<Record<string, string>>(page, "p.cinematic && p.cinematic.hud")) ?? {})).toEqual(["none"]);

  // One undo step takes it back.
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("cine-badge")).toHaveCount(1);

  // "This has a HUD" removes the measured badge; Esc closes the menu without changing anything.
  await marked.click({ button: "right" });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cine-menu")).toHaveCount(0);
  await expect(page.getByTestId("cine-badge")).toHaveCount(1);
  await marked.click({ button: "right" });
  await page.getByTestId("cine-mark-hud").click();
  await expect(page.getByTestId("cine-badge")).toHaveCount(0);

  // Settings shows where every recording stands, in plain English.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "Cinematic Open" }).click();
  await expect(page.getByTestId("cine-recs").locator("li")).toHaveCount(3);
  await expect(page.getByTestId("cine-recs")).toContainText("Has a HUD (your call)");
  await expect(page.getByTestId("cine-recs")).toContainText("without HUD");
  expect(offsite(urls)).toEqual([]);
});

type Src = { mediaKey: string; inMs: number; outMs: number } | null;
const slots = (page: Page) => state<{ id: string; locked: boolean; src: Src }[]>(page, "p.cinematic.versions.find(v => v.id === p.cinematic.activeId).built.slots.map(s => ({ id: s.id, locked: s.locked, src: s.src }))");

test("Cinematic Open tab: build, lock, shuffle, swap, music, versions, shot list; the main edit never changes", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  await expect(page.getByTestId("cine-badge")).toHaveCount(1, { timeout: 15_000 });
  // Every background job (analysis, shot finding) has finished, so the rough cut is settled before the snapshot.
  await expect.poll(() => state<number>(page, `s.jobs.filter(j => ["queued", "running", "held"].includes(j.status.state)).length`), { timeout: 30_000 }).toBe(0);
  const before = await state<string>(page, "JSON.stringify(p.seq) + JSON.stringify(p.cutPile)");

  // Alt+O opens the tab; the editor panels are gone, nothing has been built yet.
  await page.keyboard.press("Alt+o");
  await expect(page.getByTestId("cinematic-open")).toBeVisible();
  await expect(page.getByTestId("ws-cinematic")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("workspace")).toHaveCount(0);
  await expect(page.getByTestId("cine-slot")).toHaveCount(0);

  // B builds: slots drop in, the note is honest about the missing music.
  await page.keyboard.press("b");
  await expect(page.getByTestId("cine-slot").first()).toBeVisible();
  const n = await page.getByTestId("cine-slot").count();
  expect(n).toBeGreaterThan(5);
  await expect(page.getByTestId("cine-notes")).toContainText("No music chosen");
  expect(await state<number>(page, "p.cinematic.versions.length")).toBe(1);

  // Pick a slot: the inspector explains it. L locks it; Shift+B shuffles everything else.
  await page.getByTestId("cine-slot").nth(2).click();
  await expect(page.getByTestId("cine-why")).not.toBeEmpty();
  await page.keyboard.press("l");
  await expect(page.getByTestId("cine-lock")).toHaveAttribute("aria-pressed", "true");
  const s1 = await slots(page);
  const locked = s1.find((s) => s.locked)!;
  await page.keyboard.press("Shift+B");
  await expect.poll(async () => JSON.stringify((await slots(page)).map((s) => s.src))).not.toBe(JSON.stringify(s1.map((s) => s.src)));
  const s2 = await slots(page);
  expect(s2.find((s) => s.id === locked.id)!.src).toEqual(locked.src);

  // Swap in an alternative on another slot, then one Ctrl+Z puts it back.
  await page.getByTestId("cine-slot").nth(3).click();
  await expect(page.getByTestId("cine-alt").first()).toBeVisible();
  await page.getByTestId("cine-alt").first().click();
  await expect.poll(async () => JSON.stringify(await slots(page))).not.toBe(JSON.stringify(s2));
  await page.keyboard.press("Control+z");
  await expect.poll(async () => JSON.stringify(await slots(page))).toBe(JSON.stringify(s2));

  // Music from the mock music folder, analysed by the REAL Rust analyser. It reads this 120 BPM song at half tempo
  // (60): the octave mix-up the 2× button is for. Hayden's fix is kept and marked as his.
  await page.getByTestId("music-choose").click();
  await expect(page.getByTestId("music-panel")).toContainText("Pulse Run 120");
  await expect(page.getByTestId("music-panel")).toContainText("60 BPM");
  await page.getByTestId("music-double").click();
  await expect(page.getByTestId("music-panel")).toContainText("120 BPM");
  await expect(page.getByTestId("music-panel")).toContainText("your fix");
  await expect(page.getByTestId("cine-drop")).toBeVisible();
  await expect(page.getByTestId("cine-notes")).not.toContainText("No music chosen");

  // Versions: duplicate, switch back, delete the copy.
  await page.getByTestId("cine-version-dup").click();
  await expect(page.getByTestId("cine-version").locator("option")).toHaveCount(2);
  await page.getByTestId("cine-version-delete").click();
  await page.getByTestId("cine-version-delete-yes").click();
  await expect(page.getByTestId("cine-version").locator("option")).toHaveCount(1);

  // The Shot list: what to film, with what's already found; Esc closes it.
  await page.getByTestId("cine-shot-list").click();
  await expect(page.getByTestId("shot-item").first()).toBeVisible();
  await expect(page.getByTestId("shot-list")).toContainText("Replay Mode");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("shot-list")).toHaveCount(0);

  // Back to the edit: the main timeline and Cut pile are exactly as they were.
  await page.keyboard.press("Alt+o");
  await expect(page.getByTestId("workspace")).toBeVisible();
  expect(await state<string>(page, "JSON.stringify(p.seq) + JSON.stringify(p.cutPile)")).toBe(before);

  // Send to timeline is the only door to the main edit: it lands at the start as one undo step, and Ctrl+Z takes it back.
  await page.keyboard.press("Alt+o");
  await page.getByTestId("cine-send").click();
  await page.getByTestId("cine-send-start").click();
  await expect.poll(() => state<number>(page, "clips.filter(c => c.intro).length")).toBeGreaterThan(5);
  expect(await state<boolean>(page, "!!clips[0].intro")).toBe(true);
  await page.keyboard.press("Control+z");
  await expect.poll(() => state<string>(page, "JSON.stringify(p.seq) + JSON.stringify(p.cutPile)")).toBe(before);

  // Export: a separate Premiere sequence (the main export is untouched) and the edit list as Markdown + CSV.
  const exports = () => page.evaluate(() => (window as unknown as { __ff: { exports: Record<string, string> } }).__ff.exports);
  await page.getByTestId("cine-export").click();
  await page.getByTestId("cine-export-premiere").click();
  await expect.poll(async () => Object.keys(await exports()).filter((k) => k.endsWith("Cinematic Open - Version 1.xml")).length).toBe(1);
  const ex = await exports();
  const xml = ex[Object.keys(ex).find((k) => k.endsWith(".xml"))!]!;
  expect(xml).toContain("<xmeml");
  expect(xml).toContain("Cinematic Open");
  await page.getByTestId("cine-export").click();
  await page.getByTestId("cine-export-editlist").click();
  await expect.poll(async () => Object.keys(await exports()).filter((k) => /edit list\.(md|csv)$/.test(k)).length).toBe(2);

  // The main Export dialog: Premiere XML gains a Cinematic Open section; ticked, the intro is a second file and the
  // main XML's bytes are the same as with it unticked.
  await page.keyboard.press("Alt+o");
  const mainXml = async (cineOn: boolean) => {
    await page.evaluate(() => void ((window as unknown as { __ff: { exports: Record<string, string> } }).__ff.exports = {}));
    await page.keyboard.press("Control+e");
    await expect(page.getByTestId("export-cine")).toBeVisible();
    if (!cineOn) await page.getByTestId("export-cine-on").uncheck();
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-dialog")).toHaveCount(0);
    const all = await exports();
    const main = Object.keys(all).find((k) => k.endsWith(".xml") && !k.includes("Cinematic Open"))!;
    return { main: all[main]!, intros: Object.keys(all).filter((k) => / - Cinematic Open - Version 1\.xml$/.test(k)) };
  };
  const off = await mainXml(false);
  expect(off.intros).toEqual([]);
  const on = await mainXml(true);
  expect(on.main).toBe(off.main);
  expect(on.intros.length).toBe(1);
  expect(await state<string>(page, "JSON.stringify(p.seq) + JSON.stringify(p.cutPile)")).toBe(before);
  expect(offsite(urls)).toEqual([]);
});
