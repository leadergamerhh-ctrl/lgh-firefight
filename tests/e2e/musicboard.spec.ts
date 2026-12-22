/**
 * Music Board in the real interface, with the mock backend's generated songs: the library in Settings, elims marked
 * and checked by hand, three songs already lined up with a fight, keep / replace / re-roll by drag, touch and keys,
 * one Ctrl+Z per step, sync styles, protected clips, Motion off. Nothing leaves the app's own origin.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { offsite, openSession, state } from "./helpers";

let seen: string[] = [];
test.beforeEach(({ context }) => {
  seen = [];
  context.on("request", (r) => seen.push(r.url()));
});
test.afterEach(() => expect(offsite(seen)).toEqual([]));

const SHOTS = "test-results/musicboard";
const cues = (page: Page) => state<{ id: string; style: string; songName: string; editedByHand?: boolean }[]>(page, "(p.music && p.music.cues) || []");
const musicClips = (page: Page) => state<{ musicCueId?: string; durF: number }[]>(page, "(p.audioClips || []).filter(c => c.musicCueId)");
const songs = (page: Page) => page.getByTestId("mb-card").evaluateAll((els) => els.map((e) => e.getAttribute("data-song")));
const slotSong = (page: Page, i: number) => page.locator(`[data-slot="${i}"]`).getAttribute("data-song");
const undo = (page: Page) => page.keyboard.press("Control+z");
const pastLen = (page: Page) => state<number>(page, "s.h.past.length");

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "Music Board" }).click();
}
async function addSongs(page: Page) {
  await openSettings(page);
  await page.getByTestId("mb-add-folder").click();
  await expect(page.getByTestId("mb-song").first()).toBeVisible();
  await page.keyboard.press("Escape");
}
/** Selects the n-th fight clip and opens Music Board on it. */
async function openFight(page: Page, nth = 0) {
  await openSession(page);
  await addSongs(page);
  await page.evaluate((n) => {
    const w = window as unknown as { __ffApp: { getState(): { h: { present: { seq: { items: { kind: string; clip: { id: string; label: string; srcOut: number; srcIn: number } }[] } } } }; setState(p: object): void } };
    const cs = w.__ffApp.getState().h.present.seq.items.filter((i) => i.kind === "clip" && i.clip.label === "FIGHT").map((i) => i.clip);
    w.__ffApp.setState({ sel: [cs[n]!.id] });
  }, nth);
  await page.keyboard.press("Shift+B");
  await expect(page.getByTestId("mb-panel")).toBeVisible();
}
async function drag(page: Page, card: Locator, fx: number, fy = 0) {
  const b = (await card.boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + 14;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(x + (b.width * fx * i) / 6, y + (b.height * fy * i) / 6);
  await page.mouse.up();
}

test("Settings → Music Board: a folder's songs with BPM, moods, drop and licence; his edits stick", async ({ page }) => {
  await openSession(page);
  await openSettings(page);
  await page.getByTestId("mb-add-folder").click();
  await expect(page.getByTestId("mb-folder")).toHaveCount(1);
  await expect(page.getByTestId("mb-song").first()).toBeVisible();
  const row = page.getByTestId("mb-song").filter({ hasText: "hype_trap_150" });
  await expect(row).toContainText("150");
  await expect(row).toContainText(/Hype/);
  // His correction wins, and survives looking through the folder again.
  await page.getByTestId("mb-search").fill("untitled");
  await expect(page.getByTestId("mb-song")).toHaveCount(1);
  await page.getByTestId("mb-song-open").first().click();
  await expect(page.getByTestId("mb-detail")).toBeVisible();
  await expect(page.getByTestId("mb-unsure")).toBeVisible();
  await page.locator(".mb-detail-row").getByTestId("mb-mood-epic").click();
  await expect(page.getByTestId("mb-song").first()).toContainText(/Epic/);
  // 208 BPM is past what counts as a tempo, so the button says so by being off.
  await expect(page.getByTestId("mb-double")).toBeDisabled();
  await page.getByTestId("mb-search").fill("sad_piano");
  await page.getByTestId("mb-song-open").first().click();
  await page.getByTestId("mb-double").click();
  await expect(page.getByTestId("mb-song").first()).toContainText("140");
  await page.getByTestId("mb-half").click();
  await expect(page.getByTestId("mb-song").first()).toContainText("70");
  await page.getByTestId("mb-search").fill("");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/settings.png` });
});

test("Elims: E marks one, the finder's matches are only possible elims until he confirms them", async ({ page }) => {
  await openSession(page);
  await addSongs(page);
  // Mark an elim by hand at the playhead.
  await page.evaluate(() => (window as unknown as { __ffPlay: { setState(p: object): void } }).__ffPlay.setState({ frame: 300 }));
  await page.keyboard.press("e");
  await expect.poll(async () => (await marks(page)).map((m) => [m.status, m.source])).toEqual([["confirmed", "hayden"]]);
  await undo(page);
  expect(await marks(page)).toHaveLength(0);
});

const marks = (page: Page) => state<{ id: string; status: string; source: string; hero?: boolean }[]>(page, "(p.music && p.music.elims) || []");
const seek = (page: Page, frame: number) => page.evaluate((f) => (window as unknown as { __ffPlay: { setState(p: object): void } }).__ffPlay.setState({ frame: f }), frame);
const selRange = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __ffApp: { getState(): { sel: string[]; h: { present: { seq: { items: { kind: string; frames?: number; clip: { id: string; inF: number; outF: number } }[] } } } } } };
    const s = w.__ffApp.getState();
    let at = 0;
    for (const i of s.h.present.seq.items) {
      const len = i.kind === "clip" ? i.clip.outF - i.clip.inF : (i as { frames?: number; lenF?: number }).frames ?? (i as { lenF?: number }).lenF ?? 0;
      if (i.kind === "clip" && i.clip.id === s.sel[0]) return { start: at, end: at + len };
      at += len;
    }
    throw new Error("nothing selected");
  });

/** Puts n elims by hand (E) spread over the selected clip. */
async function markElims(page: Page, at: number[]) {
  const r = await selRange(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const f of at) {
    await seek(page, Math.round(r.start + (r.end - r.start) * f));
    await page.keyboard.press("e");
  }
  await expect.poll(async () => (await marks(page)).filter((m) => m.status === "confirmed").length).toBe(at.length);
}

test("The hand: three songs lined up with a fight → drag right keeps → drag left swaps one card → re-roll → undo each step", async ({ page }) => {
  await openFight(page);
  await expect(page.getByTestId("mb-card")).toHaveCount(3);
  await markElims(page, [0.35, 0.6, 0.85]);
  await expect(page.getByTestId("mb-elims")).toContainText("3 elims");
  await expect(page.getByTestId("mb-sync").first()).toContainText(/of 3 elims|elims? on/i);
  expect(await cues(page)).toHaveLength(0);
  expect(await musicClips(page)).toHaveLength(0);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/hand.png` });

  const first = await songs(page);
  expect(new Set(first).size).toBe(3);
  // A card mid-swipe.
  const b = (await page.locator('[data-slot="0"]').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 14);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(b.x + b.width / 2 + i * 22, b.y + 16);
  await page.screenshot({ path: `${SHOTS}/mid-swipe.png` });
  await page.mouse.move(b.x + b.width / 2 + 2, b.y + 14);
  await page.mouse.up();
  expect(await cues(page)).toHaveLength(0);

  const base = await pastLen(page);
  await drag(page, page.locator('[data-slot="0"]'), 0.7);
  await expect(page.getByTestId("mb-kept")).toHaveCount(1);
  await expect.poll(async () => (await cues(page)).map((c) => c.songName)).toEqual([first[0]]);
  expect((await musicClips(page)).length).toBeGreaterThan(0);
  expect(await state<string>(page, "p.tracks.find(t => t.id === p.music.trackId).name")).toBe("Music");
  expect(await pastLen(page)).toBe(base + 1);

  await drag(page, page.locator('[data-slot="1"]'), -0.7);
  await expect.poll(() => slotSong(page, 1)).not.toBe(first[1]);
  expect([await slotSong(page, 0), await slotSong(page, 2)]).toEqual([first[0], first[2]]);
  expect(await pastLen(page)).toBe(base + 2);
  const third = await slotSong(page, 1);
  await page.getByTestId("mb-reroll").click();
  await expect.poll(() => slotSong(page, 1)).not.toBe(third);
  expect(await slotSong(page, 0)).toBe(first[0]);
  for (const n of [await slotSong(page, 1), await slotSong(page, 2)]) expect([...first, third]).not.toContain(n);
  expect(await pastLen(page)).toBe(base + 3);
  expect(await cues(page)).toHaveLength(1);

  // Keeping another asks first, and is one step too.
  await drag(page, page.locator('[data-slot="1"]'), 0.7);
  await page.getByTestId("mb-replace-kept").click();
  await expect.poll(async () => (await cues(page))[0]!.songName).not.toBe(first[0]);
  expect(await cues(page)).toHaveLength(1);
  expect(await pastLen(page)).toBe(base + 4);

  for (let i = 0; i < 4; i++) await undo(page);
  expect(await cues(page)).toHaveLength(0);
  expect(await musicClips(page)).toHaveLength(0);
  await expect.poll(() => songs(page)).toEqual(first);
});

test("Keyboard only: focus, [ and ] and styles change the sync, keep, take off, No music here", async ({ page }) => {
  await openFight(page);
  await markElims(page, [0.3, 0.7]);
  await page.getByTestId("mb-hand-box").focus();
  await page.keyboard.press("2");
  const two = await slotSong(page, 1);
  if (await page.getByTestId("mb-option").count()) {
    const was = await page.getByTestId("mb-option").textContent();
    await page.keyboard.press("]");
    await expect(page.getByTestId("mb-option")).not.toHaveText(was!);
    await page.keyboard.press("[");
    await expect(page.getByTestId("mb-option")).toHaveText(was!);
  }
  await page.keyboard.press("1");
  await page.getByTestId("mb-style-tight").click();
  await expect(page.getByTestId("mb-style-tight")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("mb-hand-box").focus();
  await page.keyboard.press("2");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await cues(page)).map((c) => c.songName)).toEqual([two]);
  await page.keyboard.press("3");
  const three = await slotSong(page, 2);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => slotSong(page, 2)).not.toBe(three);
  const now = await slotSong(page, 0);
  await page.keyboard.press("Shift+R");
  await expect.poll(() => slotSong(page, 0)).not.toBe(now);
  expect(await slotSong(page, 1)).toBe(two);
  await undo(page);
  await undo(page);
  await undo(page);
  expect(await cues(page)).toHaveLength(0);
  await page.getByTestId("mb-none").click();
  await expect(page.getByTestId("mb-nomusic")).toBeVisible();
  await undo(page);
  await expect(page.getByTestId("mb-card").first()).toBeVisible();
});

test("Why it lines up: Tight jumps by bars; a trim that breaks the sync says so, and Re-sync is one step", async ({ page }) => {
  await openFight(page);
  await markElims(page, [0.31, 0.47, 0.66, 0.88]);
  await expect(page.getByTestId("mb-sync").first()).toContainText("of 4 elims on a hit");
  await page.getByTestId("mb-style-tight").click();
  await expect(page.getByTestId("mb-sync").first()).toContainText("Tight");
  await expect(page.getByTestId("mb-sync").first()).toContainText("Drop on your 4th elim");
  await page.locator('[data-slot="0"]').getByTestId("mb-detail-open").click();
  await expect(page.getByTestId("mb-sync-detail")).toContainText("4th elim: on the drop");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.getByTestId("mb-sync-detail").scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/sync-detail.png` });
  await page.getByTestId("mb-detail-close").click();
  await page.locator('[data-slot="0"]').getByTestId("mb-keep").click();
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  await expect(page.getByTestId("mb-outofsync")).toHaveCount(0);

  // Cut the first five seconds off the fight: every elim now comes earlier than the music expects.
  const footage = await state<unknown>(page, "p.seq.items");
  const r = await selRange(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await seek(page, r.start + 300);
  await page.keyboard.press("q");
  await expect(page.getByTestId("mb-outofsync")).toBeVisible();
  const cut = await state<unknown>(page, "p.seq.items");
  expect(cut).not.toEqual(footage);
  const n = await pastLen(page);
  await page.getByTestId("mb-resync").click();
  await expect(page.getByTestId("mb-outofsync")).toHaveCount(0);
  expect(await pastLen(page)).toBe(n + 1);
  expect(await state<unknown>(page, "p.seq.items")).toEqual(cut);
  await undo(page);
  await expect(page.getByTestId("mb-outofsync")).toBeVisible();
});

test("Check possible elims: a swipe strip; only what he says yes to becomes an elim", async ({ page }) => {
  await openFight(page);
  await expect(page.getByTestId("mb-elims")).toBeVisible();
  await expect(page.getByTestId("mb-check")).toContainText(/possible elim/);
  expect(await marks(page)).toHaveLength(0);
  await page.getByTestId("mb-check").click();
  const card = page.getByTestId("mb-elim-card");
  await expect(card).toContainText("Possible elim");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/elim-review.png` });
  const n = Number(/(\d+) possible/.exec((await page.getByTestId("mb-review").textContent())!)![1]);
  await drag(page, card, 0.7);
  await expect.poll(async () => (await marks(page)).map((m) => m.status)).toEqual(["confirmed"]);
  if (n > 1) {
    await drag(page, card, -0.7);
    await expect.poll(async () => (await marks(page)).map((m) => m.status).sort()).toEqual(["confirmed", "rejected"]);
    await undo(page);
  }
  expect((await marks(page)).map((m) => m.status)).toEqual(["confirmed"]);
  await undo(page);
  expect(await marks(page)).toHaveLength(0);
});

test("The finder: teach the sound from one elim, and what it then hears waits as possible elims", async ({ page }) => {
  await openFight(page);
  await markElims(page, [0.5]);
  await openSettings(page);
  await expect(page.getByTestId("mb-nosound")).toBeVisible();
  await page.keyboard.press("Escape");
  // Right-click the mark on the timeline.
  const before = await state<number>(page, "(p.music.elims || []).length");
  const cv = page.getByTestId("timeline-canvas");
  const box = (await cv.boundingBox())!;
  const head = Number(await cv.getAttribute("data-head"));
  const r = await selRange(page);
  const sec = Math.round(r.start + (r.end - r.start) * 0.5) / (await state<number>(page, "p.seq.fps[0] / p.seq.fps[1]"));
  const x = head + sec * (await state<number>(page, "s.zoom")) - (await state<number>(page, "s.scrollX"));
  await page.mouse.click(box.x + x, box.y + 21, { button: "right" });
  await expect(page.getByTestId("elim-menu")).toBeVisible();
  await page.getByTestId("elim-teach").click();
  // It listens straight away. What it hears is a possible elim, with how alike it is.
  await expect(page.getByTestId("mb-check")).toContainText("1 possible elim to check", { timeout: 15000 });
  await page.getByTestId("mb-check").click();
  await expect(page.getByTestId("mb-elim-card")).toContainText("Possible elim");
  await expect(page.getByTestId("mb-elim-card")).toContainText("Sounds like your elim sound (91% alike)");
  await page.getByTestId("mb-review").getByRole("button", { name: "Close" }).click();
  await openSettings(page);
  await expect(page.getByTestId("mb-sounds")).toContainText("Elim sound 1");
  await page.keyboard.press("Escape");
  // Nothing it heard is an elim until he says so.
  expect(await state<number>(page, "(p.music.elims || []).length")).toBe(before);
});

test("Protected clip: only calm songs, no drop; allowing hype is his choice and undoable", async ({ page }) => {
  await openFight(page);
  await expect(page.getByTestId("mb-card")).toHaveCount(3);
  const tag = await page.evaluate(() => {
    const w = window as unknown as { __ffApp: { getState(): { sel: string[]; h: { present: { seq: { items: { kind: string; clip: { id: string; tags: string[] } }[] }; customTags?: unknown } } } } };
    return w.__ffApp.getState().sel.length;
  });
  expect(tag).toBe(1);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("9"); // Emotional
  await expect(page.getByTestId("mb-guarded")).toBeVisible();
  await expect(page.getByTestId("mb-card").first()).toBeVisible();
  for (const c of await page.getByTestId("mb-card").allTextContents()) expect(c).not.toMatch(/Hype|Aggressive|Funny/);
  await expect(page.getByTestId("mb-style-soft")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("mb-style-natural")).toBeDisabled();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/protected.png` });
  await page.getByTestId("mb-allow").click();
  await expect(page.getByTestId("mb-guarded")).toHaveCount(0);
  await undo(page);
  await expect(page.getByTestId("mb-guarded")).toBeVisible();
});

test.describe("touch", () => {
  test.use({ hasTouch: true });
  test("A touch swipe keeps, and with Motion off nothing flies", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openFight(page);
    await expect(page.getByTestId("mb-card")).toHaveCount(3);
    await expect(page.locator(".mb-hand-box.reduce")).toBeVisible();
    const b = (await page.locator('[data-slot="0"]').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const x = b.x + b.width / 2;
    const y = b.y + 14;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (b.width * 0.7 * i) / 6, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => (await cues(page)).length).toBe(1);
  });
});

const ff = <T>(page: Page, expr: string) => page.evaluate((e) => new Function("g", `return ${e}`)((window as unknown as { __ff: object }).__ff) as T, expr);

test("Export: a kept song goes to Premiere as clips with a marker, or as one WAV; cue sheet and credits; an offline song stops it", async ({ page }) => {
  await openFight(page);
  // Nothing kept: the dialog is as it was.
  await page.keyboard.press("Control+e");
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await expect(page.getByTestId("export-music-row")).toHaveCount(0);
  await expect(page.getByTestId("export-music")).toHaveCount(0);
  await page.getByTestId("export-cancel").click();
  await markElims(page, [0.4, 0.7]);
  await expect(page.locator('[data-slot="0"]')).toHaveAttribute("data-song", /.+/);
  const song = await slotSong(page, 0);
  await page.locator('[data-slot="0"]').getByTestId("mb-keep").click();
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  const name = (await cues(page))[0]!.songName;
  expect(song).toBeTruthy();

  await page.keyboard.press("Control+e");
  const row = page.getByTestId("export-music-row");
  await expect(row).toContainText("1 kept song");
  await expect(page.getByTestId("export-music-clips")).toBeChecked();
  await expect(page.getByTestId("export-music-warn")).toContainText(name);
  await page.getByTestId("export-audio-link").check();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await row.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/export.png` });
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  const xmlNow = () => ff<string>(page, "Object.entries(g.exports).filter(([k]) => k.endsWith('.xml')).pop()[1]");
  const xml = await xmlNow();
  expect(xml).toContain(`<name>♪ ${name}</name>`);
  expect(xml).toMatch(/drop (on elim )?at \d+:\d\d\.\d/);
  expect(xml).toContain("Generate Keyframes");

  // One rendered WAV: asked for once, with this song, then on the Music track instead of the clips.
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-music-wav").check();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  const asked = await ff<{ fileName: string; outDir: string; music: { segs: { path: string }[]; lenMs: number } }[]>(page, "g.musicWavs");
  expect(asked).toHaveLength(1);
  expect(asked[0]!.fileName).toMatch(/_Music\.wav$/);
  expect(asked[0]!.outDir).toMatch(/_audio$/);
  expect(asked[0]!.music.segs[0]!.path).toContain(name);
  const xml2 = await xmlNow();
  expect(xml2).toContain(`<name>${asked[0]!.fileName}</name>`);
  expect(xml2).not.toContain("Generate Keyframes");

  // Cue sheet, readable version and credits side by side.
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-music").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  const files = await ff<Record<string, string>>(page, "g.exports");
  const by = (end: string) => Object.entries(files).find(([k]) => k.endsWith(end))![1];
  expect(by("_music_cues.csv")).toContain(name);
  expect(by("_music_cues.md")).toContain(name);
  expect(by("_music_credits.txt")).toContain("Check before upload");

  // The song's drive is unplugged: plain words, nothing written, and a way on without music.
  await page.evaluate((path) => {
    (window as unknown as { __ff: { gone: string[]; exports: object } }).__ff.gone = [path];
    (window as unknown as { __ff: { gone: string[]; exports: object } }).__ff.exports = {};
  }, asked[0]!.music.segs[0]!.path);
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-music-offline")).toContainText("Music file is offline: ");
  expect(await ff<string[]>(page, "Object.keys(g.exports)")).toEqual([]);
  await page.getByTestId("export-music-without").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  expect(await xmlNow()).not.toContain("♪");
});
