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
  // Labelling runs in a worker after the jobs end; wait until the edit holds still for 1.5 s before taking the snapshot.
  const snap = () => state<string>(page, "JSON.stringify(p.seq) + JSON.stringify(p.cutPile)");
  let before = "";
  await expect
    .poll(async () => {
      const a = await snap();
      await page.waitForTimeout(1500);
      before = await snap();
      return a === before;
    }, { timeout: 30_000 })
    .toBe(true);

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
  await expect.poll(async () => Object.keys(await exports()).filter((k) => k.endsWith("Cinematic Open - Version 1.xml")).length, { timeout: 60_000 }).toBe(1);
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
    // The intro's effect clips are (pretend) rendered first: about 4.7 s by itself, too close to the default 5.
    await expect(page.getByTestId("export-dialog")).toHaveCount(0, { timeout: 60_000 });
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

test("Story text, feel, narration with captions, intro sounds, and their export (§B5–B7, §B10)", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  await expect(page.getByTestId("cine-badge")).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => state<number>(page, `s.jobs.filter(j => ["queued", "running", "held"].includes(j.status.state)).length`), { timeout: 30_000 }).toBe(0);
  const before = await state<string>(page, "JSON.stringify(p.seq) + JSON.stringify(p.cutPile)");
  await page.keyboard.press("Alt+o");
  await page.keyboard.press("b");
  await expect(page.getByTestId("cine-slot").first()).toBeVisible();
  const ver = "p.cinematic.versions.find(v => v.id === p.cinematic.activeId)";

  // Story text: type the episode title, it's kept as typed (one undo step) and the card shows it.
  await expect(page.getByTestId("cine-story")).toBeVisible();
  await page.getByTestId("story-title-1").fill("NIGHT SHIFT");
  await page.getByTestId("story-title-1").press("Enter");
  await expect.poll(() => state<string>(page, `${ver}.text.title[0]`)).toBe("NIGHT SHIFT");

  // Feel: pick a slot, turn the sketch look on: stored on that slot only.
  await page.getByTestId("cine-slot").nth(1).click();
  await expect(page.getByTestId("cine-feel")).toBeVisible();
  await page.getByTestId("cine-sketch").check();
  await expect.poll(() => state<number>(page, `Object.values(${ver}.fx && ${ver}.fx.slots || {}).filter(f => f.sketch).length`)).toBe(1);

  // Narration: a voiceover file is read in place and transcribed locally; captions follow its words.
  await page.getByTestId("narr-vo-add").click();
  await expect(page.getByTestId("narr-cap").first()).toBeVisible({ timeout: 30_000 });
  const n = await page.getByTestId("narr-cap").count();
  expect(n).toBeGreaterThan(2);
  // A fix edits only that caption, and it's marked as edited.
  await page.getByTestId("narr-cap").first().fill("Welcome back, squad");
  await page.getByTestId("narr-cap").first().press("Enter");
  await expect(page.getByTestId("narr-caps").locator("li.edited")).toHaveCount(1);
  await expect(page.getByTestId("narr-cap")).toHaveCount(n);

  // Intro sounds: with no sound folder, a plain message on the slots that have a sound point.
  const slotN = await page.getByTestId("cine-slot").count();
  let found = false;
  for (let i = 0; i < slotN && !found; i++) {
    await page.getByTestId("cine-slot").nth(i).click();
    found = (await page.getByTestId("cine-sfx-nolib").count()) > 0;
  }
  expect(found).toBe(true);
  await page.getByTestId("cine-sfx-folder").click();
  // Ideas appear as hollow diamonds; nothing is approved until Hayden says so.
  await expect(page.getByTestId("cine-sfx-dia").first()).toBeVisible({ timeout: 15_000 });
  expect(await page.locator('[data-testid="cine-sfx-dia"][data-state="approved"]').count()).toBe(0);
  expect(await state<number>(page, `(${ver}.sound && ${ver}.sound.cues || []).length`)).toBe(0);
  await page.locator('[data-testid="cine-sfx-dia"][data-state="pending"]').first().click();
  await expect(page.getByTestId("cine-sfx-idea").first()).toBeVisible();
  await page.getByTestId("cine-sfx-approve").first().click();
  await expect(page.locator('[data-testid="cine-sfx-dia"][data-state="approved"]')).toHaveCount(1);
  expect(await state<string[]>(page, `${ver}.sound.cues.map(q => q.status)`)).toEqual(["approved"]);
  // Leave another point clean: it's remembered, nothing is placed there.
  const pending = page.locator('[data-testid="cine-sfx-dia"][data-state="pending"]');
  if ((await pending.count()) > 0) {
    await pending.first().click();
    await page.getByTestId("cine-sfx-clean").first().click();
    await expect(page.locator('[data-testid="cine-sfx-dia"][data-state="clean"]')).toHaveCount(1);
  }

  // Text behind the character (Experimental): only offered on the shot under a place/title card with text; off
  // until ticked.
  await page.getByTestId("story-place").fill("Sunny Steps");
  await page.getByTestId("story-place").press("Enter");
  expect(await state<number>(page, `Object.values(${ver}.fx && ${ver}.fx.slots || {}).filter(f => f.behind).length`)).toBe(0);
  let behindAt = -1;
  for (let i = 0; i < slotN && behindAt < 0; i++) {
    await page.getByTestId("cine-slot").nth(i).click();
    if ((await page.getByTestId("cine-behind").count()) > 0) behindAt = i;
  }
  expect(behindAt).toBeGreaterThanOrEqual(0);
  await expect(page.getByTestId("cine-behind")).not.toBeChecked();
  await expect(page.getByTestId("cine-feel")).toContainText("Experimental");
  await page.getByTestId("cine-behind").check();
  await expect.poll(() => state<number>(page, `Object.values(${ver}.fx.slots).filter(f => f.behind).length`)).toBe(1);

  // Export: the PNG cards, the captions file and the SFX track (only because it's ticked) go with the XML.
  const exports = () => page.evaluate(() => (window as unknown as { __ff: { exports: Record<string, string> } }).__ff.exports);
  await page.getByTestId("cine-export").click();
  await page.getByTestId("cine-export-sfx").check();
  await page.getByTestId("cine-export-premiere").click();
  // Two animated cards are drawn frame by frame and three clips render first: the XML is written last.
  await expect.poll(async () => Object.keys(await exports()).filter((k) => k.endsWith("Cinematic Open - Version 1.xml")).length, { timeout: 60_000 }).toBe(1);
  const ex = await exports();
  const xml = ex[Object.keys(ex).find((k) => k.endsWith("Cinematic Open - Version 1.xml"))!]!;
  expect(xml).toContain("<name>SFX · Intro</name>");
  expect(xml).toMatch(/<name>SFX: [^<]+<\/name>/);
  expect(xml).toContain("<name>Captions</name>");
  const srt = Object.keys(ex).find((k) => k.endsWith(" - captions.srt"))!;
  expect(ex[srt]).toContain("Welcome back, squad");
  expect(Object.entries(ex).filter(([k, v]) => k.endsWith(".png") && v.startsWith("binary") && v.includes("starts 137,80,78,71")).length).toBeGreaterThan(1);
  // The slam title moves: drawn frame by frame and made into a MOV with alpha (on the Cards track), not a still.
  const ff = await page.evaluate(() => (window as unknown as { __ff: { renders: { out: string; frames?: { set: string; count: number; fps: number } }[]; cardFrames: Record<string, number> } }).__ff);
  const mov = ff.renders.find((r) => r.frames && / - card \d+ Episode title [0-9a-f]{8}\.mov$/.test(r.out))!;
  expect(mov).toBeTruthy();
  expect(ff.cardFrames[mov.frames!.set]).toBe(mov.frames!.count);
  expect(mov.frames!.count).toBeGreaterThan(10);
  expect(xml).toContain(mov.out.split(/[\\/]/).pop()!.replace(/ /g, "%20"));

  // The place went into its effect clip (rendered by the desktop app's model), so it's not on the Cards track too.
  const rs = ff.renders as unknown as { out: string; segments: { effect?: string; text?: string }[] }[];
  const behind = rs.find((r) => r.segments[0]?.effect === "behind")!;
  expect(behind.out).toMatch(/ - fx behind [0-9a-f]{8}\.mp4$/);
  expect(behind.segments[0]!.text).toMatch(/ - behind title [0-9a-f]{8}\.png$/);
  expect(ex[behind.segments[0]!.text!]).toContain("starts 137,80,78,71");
  expect(xml).toContain("<name>Text behind subject (Experimental)</name>");
  expect(xml).not.toContain("<name>Location: SUNNY STEPS</name>");
  expect(xml).toContain("<name>Text behind subject</name>");

  // The main edit never changed.
  await page.keyboard.press("Alt+o");
  expect(await state<string>(page, "JSON.stringify(p.seq) + JSON.stringify(p.cutPile)")).toBe(before);
  expect(offsite(urls)).toEqual([]);
});

test("Save my style: save what's on screen, export it, import it back, remove it (§B7)", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  await expect(page.getByTestId("cine-badge")).toHaveCount(1, { timeout: 15_000 });
  await page.keyboard.press("Alt+o");
  await page.keyboard.press("b");
  await expect(page.getByTestId("cine-slot").first()).toBeVisible();
  const ver = "p.cinematic.versions.find(v => v.id === p.cinematic.activeId)";
  const styles = "(s.settings.cinematic && s.settings.cinematic.styles || [])";

  // Turn an extra on and pick a title look, then save: a new style card, chosen, kept in the app's settings.
  await page.getByTestId("cine-include-recap").check();
  await page.getByTestId("cine-style-save").click();
  await page.getByTestId("cine-style-name").fill("Night Heist");
  await page.getByTestId("cine-style-save-ok").click();
  await expect(page.getByTestId("cine-style")).toHaveCount(4);
  await expect(page.getByTestId("cine-style").nth(3)).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => state<string>(page, `${ver}.styleId`)).toBe("mine-night-heist");
  const saved = await state<{ name: string; acts: { kind: string; optional?: boolean }[] }>(page, `${styles}[0]`);
  expect(saved.name).toBe("Night Heist");
  expect(saved.acts.map((a) => a.kind)).toContain("recap");
  expect(saved.acts.some((a) => a.optional)).toBe(false);

  // Export: a .lghstyle file in the folder Hayden picked.
  await page.getByTestId("cine-style-export").click();
  const styleFile = () => page.evaluate(() => Object.entries(window.__ff!.exports).find(([k]) => k.endsWith(".lghstyle")));
  await expect.poll(styleFile).toBeTruthy();
  const file = (await styleFile())!;
  expect(file[0]).toMatch(/Night Heist\.lghstyle$/);
  expect(JSON.parse(file[1]).format).toBe("lgh-cinematic-style");

  // Import it back: added under a new id, never replacing the one there.
  await page.getByTestId("cine-style-file").setInputFiles({ name: "Night Heist.lghstyle", mimeType: "application/json", buffer: Buffer.from(file[1]) });
  await expect(page.getByTestId("cine-style")).toHaveCount(5);
  await expect.poll(() => state<string[]>(page, `${styles}.map(x => x.id)`)).toEqual(["mine-night-heist", "mine-night-heist-2"]);
  // A file that isn't a style is refused in plain English and adds nothing.
  await page.getByTestId("cine-style-file").setInputFiles({ name: "notes.lghstyle", mimeType: "application/json", buffer: Buffer.from("{\"hello\":1}") });
  await expect(page.getByText("This file isn't a Cinematic Open style.")).toBeVisible();
  await expect(page.getByTestId("cine-style")).toHaveCount(5);

  // Remove (asks first): the intro falls back to Episode Open.
  await page.getByTestId("cine-style-remove").click();
  await page.getByTestId("cine-style-remove-ok").click();
  await expect(page.getByTestId("cine-style")).toHaveCount(4);
  await expect.poll(() => state<string>(page, `${ver}.styleId`)).toBe("episode-open");
  expect(offsite(urls)).toEqual([]);
});
