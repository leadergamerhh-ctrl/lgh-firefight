/**
 * SFX Board in the real interface (mock backend: an in-memory library of synthesised tones standing in for
 * Hayden's sound folders). M1: Settings → SFX Board library. M3: the panel, decisions, protected clips, save. M4: export.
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

/** 2.5: Swipe Picks is the panel's default view; these tests cover the List view (the 2.4 cards), one click away. */
async function listView(page: Page) {
  await page.getByTestId("sp-view-list").click();
  await expect(page.getByTestId("sp-view-list")).toHaveAttribute("aria-pressed", "true");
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
  await listView(page);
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
  await listView(page);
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

// ---------------------------------------------------------------- M4: export

test("Export: SFX Board section, sound markers in the XML, optional SFX track, EDL/CSV lines, cue sheet .csv + .md", async ({ page }) => {
  const urls = watchRequests(page);
  await openSpoken(page);
  await addLibrary(page);
  const exports = () => page.evaluate(() => (window as unknown as { __ff: { exports: Record<string, string> } }).__ff.exports);
  const latest = async (ext: string) => Object.entries(await exports()).filter(([k]) => k.endsWith(ext)).pop()?.[1] ?? "";

  // Before any decision: no SFX Board section, no cue sheet, the XML has no sound markers.
  await page.keyboard.press("Control+e");
  await expect(page.getByTestId("export-sfx")).toHaveCount(0);
  await expect(page.getByTestId("export-cues")).toHaveCount(0);
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  expect(await latest(".xml")).not.toContain("SFX: ");

  // Approve one idea.
  await selectTalk(page, 0);
  await page.keyboard.press("2");
  await page.keyboard.press("g");
  await listView(page);
  const sound = (await page.getByTestId("sfx-idea").first().getAttribute("data-sound"))!;
  await page.getByTestId("sfx-idea").first().getByTestId("sfx-approve").click();
  await expect(page.getByTestId("sfx-approved")).toContainText(sound);

  // Markers, and (Separate tracks, on by default since 2.6) the sound itself on an SFX track after all others.
  await page.keyboard.press("Control+e");
  await expect(page.getByTestId("export-sfx-summary")).toHaveText("1 sound marker + 1 SFX track");
  await expect(page.getByTestId("export-sfx-tracks-summary")).toHaveText("1 sound effect on 1 SFX track · 1 marker");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0, { timeout: 15_000 });
  let xml = await latest(".xml");
  expect(xml).toContain(`<name>SFX: ${sound}</name>`);
  expect(xml).toContain("<name>SFX 1</name>");
  // The sound is read from Hayden's own folder (the mock library lives under the picked folder).
  expect(xml).toMatch(/<pathurl>file:\/\/localhost\/E%3A\/VIDEO%20DIRECTOR\/Recordings\/\w+\/[^<]+\.wav<\/pathurl>/);
  // The other layouts: one track per kind ("SFX · Comedy"…) and one single track ("SFX"); remembered per project.
  for (const [layout, re] of [["kind", /<name>SFX · [A-Z][a-z]+<\/name>/], ["single", /<name>SFX<\/name>/]] as const) {
    await page.keyboard.press("Control+e");
    await page.getByTestId("export-sfx-layout").selectOption(layout);
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-dialog")).toHaveCount(0, { timeout: 15_000 });
    expect(await latest(".xml")).toMatch(re);
    expect(await state<string>(page, "p.exportAudio.sfxLayout")).toBe(layout);
  }
  // Switched off in the track map: markers only, remembered for the project.
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-track-sfx-0").uncheck();
  await expect(page.getByTestId("export-sfx-summary")).toHaveText("1 sound marker");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0, { timeout: 15_000 });
  xml = await latest(".xml");
  expect(xml).toContain(`<name>SFX: ${sound}</name>`);
  expect(xml).not.toContain("<name>SFX 1</name>");
  expect(await state<boolean>(page, "p.exportAudio.sfxTrack")).toBe(false);

  // EDL comment and CSV row.
  for (const k of ["edl", "csv"]) {
    await page.keyboard.press("Control+e");
    await page.getByTestId(`export-${k}`).click();
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  }
  expect(await latest(".edl")).toContain(`* SFX: `);
  expect(await latest(".csv")).toContain(`,SFX,,`);

  // Cue sheet: two files side by side.
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-cues").click();
  await expect(page.getByTestId("export-sfx-summary")).toHaveText("1 approved sound in the cue sheet");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  const ex = await exports();
  const csv = Object.entries(ex).find(([k]) => k.endsWith("_sound_cues.csv"))![1];
  const md = Object.entries(ex).find(([k]) => k.endsWith("_sound_cues.md"))![1];
  expect(csv).toMatch(/^﻿Source filename,Start–end timestamp,Verified context,Recommendation,Category/);
  expect(csv).toContain(sound);
  expect(md).toContain("# Sound cue sheet");
  expect(offsite(urls)).toEqual([]);
});

// ---------------------------------------------------------------- M5: polish

/** Page position of a sequence frame on V1's top edge (where the diamonds sit), or a clip's middle (`mid`). */
async function timelinePoint(page: Page, what: { frame: number } | { clipId: string }) {
  return page.evaluate((w) => {
    const s = (window as unknown as { __ffApp: { getState(): { zoom: number; scrollX: number; prefs: { uiScale: number }; h: { present: { seq: { fps: [number, number]; items: { kind: string; frames?: number; clip?: { id: string; inF: number; outF: number; mediaKey: string } }[] }; media: { key: string; fps: [number, number] }[] } } } } }).__ffApp.getState();
    const p = s.h.present;
    const sf = p.seq.fps[0] / p.seq.fps[1];
    let frame = 0;
    if ("frame" in w) frame = w.frame;
    else {
      let f = 0;
      for (const it of p.seq.items) {
        const m = it.clip && p.media.find((x) => x.key === it.clip!.mediaKey)!;
        const len = it.kind === "gap" ? it.frames! : Math.round(((it.clip!.outF - it.clip!.inF) * sf) / (m!.fps[0] / m!.fps[1]));
        if (it.clip?.id === w.clipId) frame = f + len / 2;
        f += len;
      }
    }
    const cv = document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement;
    const r = cv.getBoundingClientRect();
    const sc = s.prefs.uiScale;
    const x = r.left + Number(cv.dataset.head) + (frame / sf) * s.zoom - s.scrollX;
    const v1 = r.top + Math.round(28 * sc) + 6;
    return { x, y: "frame" in w ? v1 : v1 + Math.round(32 * sc) };
  }, what);
}

/** Sequence frame of the first approved cue (its moment on the timeline). */
const approvedFrame = (page: Page) =>
  state<number>(
    page,
    `(() => { const q = p.sfx.cues.find(c => c.status === "approved"); let f = 0; const sf = p.seq.fps[0] / p.seq.fps[1];
      for (const it of p.seq.items) { if (it.kind === "gap") { f += it.frames; continue; } const c = it.clip; const m = p.media.find(x => x.key === c.mediaKey); const r = sf / (m.fps[0] / m.fps[1]);
        const len = Math.round((c.outF - c.inF) * r); if (c.mediaKey === q.mediaKey && q.srcF >= c.inF && q.srcF < c.outF) return Math.min(f + len - 1, f + Math.round((q.srcF - c.inF) * r)); f += len; } return -1; })()`,
  );

test("SFX Board polish: density line, hear toggle, timeline diamond opens the clip, ♪ Funny bin tab, Add sound here…", async ({ page }) => {
  const urls = watchRequests(page);
  await openSpoken(page);
  await addLibrary(page);
  await selectTalk(page, 0);
  await page.keyboard.press("2");
  await page.keyboard.press("g");
  await listView(page);
  await expect(page.getByTestId("sfx-idea").first()).toBeVisible();
  const name = await page.getByTestId("sfx-idea").first().getAttribute("data-sound");
  await page.getByTestId("sfx-clip").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sfx-approved")).toContainText(name!);

  // Density line + "hear while playing" (a saved preference).
  await expect(page.getByTestId("sfx-density")).toContainText(/Comedy sounds: 1 in \d+:\d\d|No comedy sounds approved yet/);
  await page.getByTestId("sfx-hear").uncheck();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ff: { settings: { sfxBoard?: { hearApproved?: boolean } } } }).__ff.settings.sfxBoard?.hearApproved)).toBe(false);
  await page.getByTestId("sfx-hear").check();

  // The diamond: hover names the sound, a click selects the clip and opens its SFX Board tab.
  const clipId = await selected(page);
  await page.evaluate(() => (window as unknown as { __ffApp: { setState(p: object): void } }).__ffApp.setState({ sel: [] }));
  await page.getByTestId("tab-inspector").click();
  const at = await timelinePoint(page, { frame: await approvedFrame(page) });
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.getByTestId("timeline-canvas").getAttribute("title")).toContain(name!);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => selected(page)).toBe(clipId);
  await expect(page.getByTestId("tab-sfx")).toHaveAttribute("aria-selected", "true");

  // Bin: ♪ Funny lists funny clips with their status; a row jumps to the clip.
  await page.getByTestId("bin-tab-sfx").click();
  await expect(page.getByTestId("sfx-queue-row")).toHaveCount(1);
  await expect(page.getByTestId("sfx-queue-row")).toContainText("Sound approved");
  await page.evaluate(() => (window as unknown as { __ffApp: { setState(p: object): void } }).__ffApp.setState({ sel: [] }));
  await page.getByTestId("sfx-queue-row").click();
  await expect.poll(() => selected(page)).toBe(clipId);

  // Right-click any clip → Add sound here… opens the sound picker for that spot (works on a clip not tagged Funny).
  const other = await state<string>(page, "clips.filter(c => c.label === 'TALK')[1].id");
  const mid = await timelinePoint(page, { clipId: other });
  await page.mouse.click(mid.x, mid.y, { button: "right" });
  await page.getByRole("button", { name: "Add sound here…" }).click();
  await expect.poll(() => selected(page)).toBe(other);
  await expect(page.getByTestId("sfx-replace")).toContainText("Pick a sound for");
  await page.getByRole("textbox", { name: "Search your sounds" }).fill("bonk");
  await page.getByTestId("sfx-replace-use").first().click();
  await expect(page.getByTestId("sfx-approved")).toContainText("Bonk");
  expect((await cues(page)).filter((c) => c.status === "approved")).toHaveLength(2);
  expect(offsite(urls)).toEqual([]);
});

test("Swipe review: tagging Funny never interrupts; ♪ counter, end-of-deck prompt, and the right-away tray", async ({ page }) => {
  await openSession(page);
  await addLibrary(page);
  await page.keyboard.press("r");
  await expect(page.getByTestId("swipe")).toBeVisible();
  await page.getByTestId("swipe-filter").selectOption("all");
  const total = await state<number>(page, "clips.length");
  const n = Math.min(20, total);
  // 20 swipes in a row, each clip tagged Funny first: no dialog, no tray (default: pick sounds at the end).
  for (let i = 0; i < n; i++) {
    await page.keyboard.press("2");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("swipe-progress")).toHaveText(`${Math.min(i + 2, total)} / ${total}`);
  }
  expect(await state<unknown>(page, "s.dialog")).toBeNull();
  await expect(page.getByTestId("swipe-sfx-tray")).toHaveCount(0);
  await expect(page.getByTestId("swipe-sfx-count")).toContainText(/♪ \d+/);
  const waiting = Number((await page.getByTestId("swipe-sfx-count").textContent())!.replace(/\D/g, ""));
  expect(waiting).toBeGreaterThan(0);
  for (let i = n; i < total; i++) await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("swipe-sfx-prompt")).toContainText(`${waiting} funny clip`);
  await page.getByTestId("swipe-pick-sounds").click();
  await expect(page.getByTestId("swipe")).toHaveCount(0);
  await expect(page.getByTestId("tab-sfx")).toHaveAttribute("aria-selected", "true");
  expect(await state<boolean>(page, `clips.find(c => c.id === s.sel[0]).tags.includes(2)`)).toBe(true);

  // "Right away": a compact tray under the card; Enter on the tray approves, Esc leaves the ideas pending.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.getByRole("radio", { name: "Right away" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("r");
  await page.getByTestId("swipe-filter").selectOption("all");
  // Walk to a funny clip that still needs sounds and has ideas.
  for (let i = 0; i < total && !(await page.getByTestId("swipe-sfx-tray").count()); i++) await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("swipe-sfx-tray")).toBeVisible();
  const before = await page.getByTestId("swipe-progress").textContent();
  await page.getByTestId("swipe-sfx-idea").first().focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("swipe")).toBeVisible();
  expect((await cues(page)).filter((c) => c.status === "approved")).toHaveLength(0);
  await page.getByTestId("swipe-sfx-idea").first().focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cues(page)).filter((c) => c.status === "approved").length).toBe(1);
  await expect(page.getByTestId("swipe-progress")).toHaveText(before!);
  await expect(page.getByTestId("swipe-sfx-tray")).toHaveCount(0);
  // Backspace undoes the approval as one swipe-review step.
  await page.locator("body").focus();
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await cues(page)).filter((c) => c.status === "approved").length).toBe(0);
});
