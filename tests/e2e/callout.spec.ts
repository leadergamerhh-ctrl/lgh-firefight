/**
 * Callout in the real interface (mock backend; the words come from the REAL speech engine run on the spoken test
 * recording, see scripts/make-mock-media.sh). Every edit is checked in the project itself: ripple, Cut pile, AUTO,
 * one undo step, fights untouched.
 */
import { expect, test, type Page } from "@playwright/test";
import { offsite, state, watchRequests } from "./helpers";

const CALLOUT = "E:\\VIDEO DIRECTOR\\Recordings\\ff-callout.mp4";

/** A new project with Callout's spoken test recording; waits for its words. */
async function openSpoken(page: Page, speech = true) {
  await page.addInitScript(
    ([pick, sp]) => {
      (window as unknown as { __ff: object }).__ff = { files: {}, exports: {}, jobsSpeed: 4, settings: { introSeen: true }, deleted: [], speech: sp, pick: [pick] };
    },
    [CALLOUT, speech] as const,
  );
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("new-project").click();
  await page.getByTestId("add-recordings").click();
  await page.getByTestId("tracks-dialog").waitFor();
  await page.getByTestId("tracks-ok").click();
  await expect.poll(() => state<number>(page, "clips.length"), { timeout: 30_000 }).toBeGreaterThan(2);
  if (speech) await expect.poll(() => words(page), { timeout: 30_000 }).toBeGreaterThan(100);
}

const words = (page: Page) =>
  page.evaluate(() => Object.values((window as unknown as { __ffCallout: { getState(): { transcripts: Record<string, { tracks: { words: unknown[] }[] }> } } }).__ffCallout.getState().transcripts).reduce((a, t) => a + t.tracks.reduce((b, x) => b + x.words.length, 0), 0));
const seqJson = (page: Page) => state<string>(page, "JSON.stringify(p.seq.items)");
const fights = (page: Page) => state<string>(page, "JSON.stringify(clips.filter(c => c.label === 'FIGHT').map(c => [c.mediaKey, c.inF, c.outF]))");
/** Timeline length in sequence frames. */
const totalFrames = (page: Page) =>
  state<number>(page, "(() => { const m = new Map(p.media.map(x => [x.key, x])); let t = 0; for (const i of p.seq.items) { if (i.kind === 'gap') t += i.frames; else { const mm = m.get(i.clip.mediaKey); t += Math.round((i.clip.outF - i.clip.inF) * (p.seq.fps[0] / p.seq.fps[1]) / (mm.fps[0] / mm.fps[1])); } } return t; })()");

async function openCallout(page: Page) {
  await page.getByTestId("tab-callout").click();
  await expect(page.locator(".callout .w").first()).toBeVisible({ timeout: 15_000 });
}

const wordEl = (page: Page, text: string) => page.locator(".callout .w", { hasText: new RegExp(`^${text.replace(/[.,?]/g, "\\$&")}$`) }).first();

test("the panel shows the timeline's words by speaker, with chips, and follows the playhead", async ({ page }) => {
  const urls = watchRequests(page);
  await openSpoken(page);
  await openCallout(page);
  await expect(page.getByTestId("callout-meta")).toContainText("words on the timeline");
  await expect(page.locator(".speaker", { hasText: "YOU" }).first()).toBeVisible();
  await expect(page.locator(".speaker", { hasText: "PARTY" }).first()).toBeVisible();
  await expect(page.getByTestId("fight-chip").first()).toContainText("FIGHT");
  await expect(page.getByTestId("pause-chip").first()).toBeVisible();
  expect(await page.locator(".callout .w.filler.hard").count()).toBeGreaterThan(2);
  expect(await page.locator(".para-text").first().evaluate((e) => getComputedStyle(e).fontSize)).toBe("15px");
  // The word under the playhead lights up.
  const startMs = await page.evaluate(() => {
    const w = window as unknown as { __ffCallout: { getState(): { transcripts: Record<string, { tracks: { words: { text: string; srcStartMs: number }[] }[] }> } } };
    for (const t of Object.values(w.__ffCallout.getState().transcripts)) for (const x of t.tracks) for (const y of x.words) if (y.text === "warehouse") return y.srcStartMs;
    return -1;
  });
  expect(startMs).toBeGreaterThan(0);
  await page.evaluate((ms) => (window as unknown as { __ffPlay: { getState(): { set(p: object): void } } }).__ffPlay.getState().set({ frame: Math.round(((ms + 60) / 1000) * 60) }), startMs);
  await expect(wordEl(page, "warehouse")).toHaveClass(/\bnow\b/);
  await page.screenshot({ path: "test-results/callout-panel.png" });
  expect(offsite(urls)).toEqual([]);
});

test("delete words: ripple cut into the Cut pile, one undo step, a ✂ pill puts them back", async ({ page }) => {
  await openSpoken(page);
  await openCallout(page);
  const before = await seqJson(page);
  const t0 = await totalFrames(page);
  await wordEl(page, "big").click();
  await wordEl(page, "warehouse").click({ modifiers: ["Shift"] });
  await expect(page.locator(".callout .w.sel")).toHaveCount(2);
  await page.keyboard.press("Delete");
  await expect.poll(() => state<number>(page, "p.cutPile.filter(e => e.why === 'words').length")).toBe(1);
  expect(await totalFrames(page)).toBeLessThan(t0);
  expect(await state<number>(page, "p.seq.items.filter(i => i.kind === 'gap').length")).toBe(0);
  await expect(wordEl(page, "warehouse")).toHaveCount(0);
  await expect(page.getByTestId("cut-pill").first()).toContainText("✂");
  await page.keyboard.press("Control+z");
  await expect.poll(() => seqJson(page)).toBe(before);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => state<number>(page, "p.cutPile.length")).toBe(1);
  await page.getByTestId("cut-pill").first().click();
  await expect.poll(() => state<number>(page, "p.cutPile.length")).toBe(0);
  await expect(wordEl(page, "warehouse")).toBeVisible();
  expect(await totalFrames(page)).toBe(t0);
});

test("Alt+R puts back the removed words nearest the playhead", async ({ page }) => {
  await openSpoken(page);
  await openCallout(page);
  await wordEl(page, "honestly,").click();
  await page.keyboard.press("Backspace");
  await expect.poll(() => state<number>(page, "p.cutPile.length")).toBe(1);
  await page.keyboard.press("Alt+r");
  await expect.poll(() => state<number>(page, "p.cutPile.length")).toBe(0);
});

test("Clean up: preview first, one undo step, AUTO into the Cut pile, fights never touched", async ({ page }) => {
  await openSpoken(page);
  await openCallout(page);
  const before = await seqJson(page);
  const fightsBefore = await fights(page);
  const t0 = await totalFrames(page);
  await page.keyboard.press("Control+Shift+c");
  await expect(page.getByTestId("cleanup-sheet")).toBeVisible();
  await expect(page.getByTestId("cleanup-summary")).toContainText(/Removes [1-9]\d* pauses? and [1-9]\d* fillers?/);
  expect(await page.locator(".callout .w.struck").count()).toBeGreaterThan(0);
  await expect(page.locator(".callout .tok.pause.going").first()).toContainText("→ 0.3 s");
  expect(await seqJson(page)).toBe(before);
  await expect(page.getByTestId("cu-hard")).toBeChecked();
  await expect(page.getByTestId("cu-maybe")).not.toBeChecked();
  await page.screenshot({ path: "test-results/callout-cleanup.png" });
  // Fillers next to gunfire stay (the plan says how many, in plain words).
  const kept = await page.evaluate(() => (window as unknown as { __ffCallout: { getState(): { cleanup: { plan: { protectedFight: number } } } } }).__ffCallout.getState().cleanup.plan.protectedFight);
  if (kept) await expect(page.getByTestId("cleanup-summary")).toContainText(`${kept} left alone in fights or game action`);
  await page.getByTestId("cu-apply").click();
  await expect(page.getByTestId("toast").filter({ hasText: /Cleaned up: saved \d+:\d\d/ })).toBeVisible();
  const pile = await state<{ auto: boolean; why: string }[]>(page, "p.cutPile.map(e => ({ auto: e.auto, why: e.why }))");
  expect(pile.length).toBeGreaterThan(3);
  for (const e of pile) {
    expect(e.auto).toBe(true);
    expect(["pause", "filler"]).toContain(e.why);
  }
  expect(pile.some((e) => e.why === "pause")).toBe(true);
  expect(await totalFrames(page)).toBeLessThan(t0);
  expect(await fights(page)).toBe(fightsBefore);
  expect(await state<string>(page, "p.log[p.log.length - 1].what")).toMatch(/Clean up \(AUTO\)/);
  expect(await page.locator(".callout .w.filler.hard").count()).toBeLessThanOrEqual(kept);
  await page.keyboard.press("Control+z");
  await expect.poll(() => seqJson(page)).toBe(before);
  expect(await state<number>(page, "p.cutPile.length")).toBe(0);
});

test("Review each: Enter removes, Backspace keeps, Tab skips, Esc stops; only the yeses go", async ({ page }) => {
  await openSpoken(page);
  await openCallout(page);
  await page.getByTestId("callout-cleanup").click();
  await page.getByTestId("cu-review").click();
  await expect(page.getByTestId("cleanup-review")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cleanup-sheet")).toBeVisible();
  await page.getByTestId("cu-review").click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.getByTestId("review-apply").click();
  await expect.poll(() => state<number>(page, "p.cutPile.length")).toBe(2);
  for (const e of await state<{ auto: boolean }[]>(page, "p.cutPile")) expect(e.auto).toBe(true);
});

test("cutting words across a fight asks first, and Keep it changes nothing", async ({ page }) => {
  await openSpoken(page);
  await openCallout(page);
  const before = await seqJson(page);
  const idx = await page.evaluate(() => {
    const paras = [...document.querySelectorAll<HTMLElement>(".callout .para")];
    const k = paras.findIndex((p) => p.querySelector("[data-testid=fight-chip]"));
    const prev = paras[k - 1]!.querySelectorAll<HTMLElement>(".w");
    const next = paras[k + 1]!.querySelectorAll<HTMLElement>(".w");
    return [Number(prev[prev.length - 1]!.dataset.i), Number(next[0]!.dataset.i)];
  });
  await page.locator(`.callout .w[data-i="${idx[0]}"]`).click();
  await page.locator(`.callout .w[data-i="${idx[1]}"]`).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("fight-dialog")).toBeVisible();
  await expect(page.getByTestId("fight-dialog")).toContainText("fight");
  await page.getByRole("button", { name: "Keep it" }).click();
  expect(await seqJson(page)).toBe(before);
});

test("find words, tag every hit, gather hits in a bin; bin search finds spoken words", async ({ page }) => {
  await openSpoken(page);
  await openCallout(page);
  await page.locator(".callout .w").first().click();
  await page.keyboard.press("Control+f");
  await page.getByTestId("callout-search-input").fill("bridge");
  await expect(page.locator(".callout .w.hit").first()).toBeVisible();
  await page.getByTestId("callout-search-input").press("Enter");
  await expect(page.getByTestId("callout-hits")).toHaveText(/^1 of \d+$/);
  await page.getByTestId("tag-hits").click();
  expect(await state<number>(page, "clips.filter(c => c.tags.length).length")).toBeGreaterThan(0);
  await page.getByTestId("bin-hits").click();
  expect(await state<string>(page, "p.bins[p.bins.length - 1].name")).toBe('Said "bridge"');
  expect(await state<number>(page, "p.bins[p.bins.length - 1].items.length")).toBeGreaterThan(0);
  // The bins' own search reaches what was said (not just notes and labels).
  await page.getByTestId("bin-tab-custom").last().click();
  const search = page.getByTestId("bin-filter").getByRole("searchbox");
  await search.fill("footsteps");
  await expect(page.getByTestId("bin-clip")).not.toHaveCount(0);
  await search.fill("xylophone");
  await expect(page.getByTestId("bin-clip")).toHaveCount(0);
});

test("double-click fixes a word; SRT and TXT follow the edit and the fix", async ({ page }) => {
  await openSpoken(page);
  await openCallout(page);
  await wordEl(page, "warehouse").dblclick();
  await page.getByTestId("fix-word").fill("depot");
  await page.getByTestId("fix-word").press("Enter");
  await expect(wordEl(page, "depot")).toBeVisible();
  expect(Object.values(await state<Record<string, string>>(page, "p.wordEdits"))).toEqual(["depot"]);
  await wordEl(page, "honestly,").click();
  await page.keyboard.press("Delete");
  await expect.poll(() => state<number>(page, "p.cutPile.length")).toBe(1);
  for (const k of ["srt", "txt"]) {
    await page.keyboard.press("Control+e");
    await page.getByTestId(`export-${k}`).click();
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  }
  const ex = await page.evaluate(() => (window as unknown as { __ff: { exports: Record<string, string> } }).__ff.exports);
  const srt = Object.entries(ex).find(([k]) => k.endsWith(".srt"))![1];
  const txt = Object.entries(ex).find(([k]) => k.endsWith(".txt"))![1];
  expect(srt).toContain("depot");
  expect(srt).not.toMatch(/honestly/i);
  expect(srt).toMatch(/^1\r\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}\r\n/);
  const t = [...srt.matchAll(/(\d\d):(\d\d):(\d\d),(\d{3}) --> (\d\d):(\d\d):(\d\d),(\d{3})/g)].map((m) => [+m[1]! * 3600000 + +m[2]! * 60000 + +m[3]! * 1000 + +m[4]!, +m[5]! * 3600000 + +m[6]! * 60000 + +m[7]! * 1000 + +m[8]!]);
  for (let i = 1; i < t.length; i++) expect(t[i]![0]).toBeGreaterThanOrEqual(t[i - 1]![1]);
  const fps = await state<number>(page, "p.seq.fps[0] / p.seq.fps[1]");
  expect(t[t.length - 1]![1]).toBeLessThanOrEqual(((await totalFrames(page)) / fps) * 1000 + 1);
  expect(txt).toContain("YOU:");
  expect(txt).toContain("depot");
});

test("hooks: Inspector excerpt opens Callout, Swipe this, captions on swipe cards", async ({ page }) => {
  await openSpoken(page);
  await page.evaluate(() => {
    const w = window as unknown as { __ffApp: { getState(): { h: { present: { seq: { items: { kind: string; clip: { id: string; label: string } }[] } } } }; setState(p: object): void } };
    const c = w.__ffApp.getState().h.present.seq.items.find((i) => i.kind === "clip" && i.clip.label === "TALK")!.clip;
    w.__ffApp.setState({ sel: [c.id] });
  });
  await expect(page.getByTestId("words-excerpt")).toContainText("“");
  await page.getByTestId("open-in-callout").click();
  await expect(page.getByTestId("callout")).toBeVisible();
  await page.getByTestId("callout-swipe").click();
  await expect(page.getByTestId("swipe-card")).toBeVisible();
  await expect(page.getByTestId("swipe-filter")).toHaveValue("callout");
  await expect(page.getByTestId("card-caption")).toBeVisible();
  await page.getByTestId("swipe-close").click();
});

test("settings: Callout tab, model choice, pause while playing, the AI rule", async ({ page }) => {
  await openSpoken(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "Callout" }).click();
  await expect(page.getByTestId("ai-rule")).toHaveText("No cloud AI, no cost. The only model is the local speech-to-text model for Callout, bundled with the app.");
  await expect(page.getByTestId("pause-while-playing")).toBeChecked();
  await page.getByTestId("pause-while-playing").uncheck();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ff: { settings: { callout?: { pauseWhilePlaying?: boolean } } } }).__ff.settings.callout?.pauseWhilePlaying)).toBe(false);
  await page.getByRole("radio", { name: "Fast" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ff: { settings: { callout?: { model?: string } } } }).__ff.settings.callout?.model)).toBe("fast");
});

test("without the speech engine: a plain message, and the export dialog is exactly as before", async ({ page }) => {
  await openSpoken(page, false);
  await page.getByTestId("tab-callout").click();
  await expect(page.getByTestId("callout-empty")).toContainText("Callout needs the desktop app");
  await page.keyboard.press("Control+e");
  await expect(page.locator(".export-kind")).toHaveCount(4);
  await expect(page.getByTestId("export-srt")).toHaveCount(0);
  expect(await words(page)).toBe(0);
});
