/**
 * 2.6 Drag Anywhere in the real interface (mock backend). M1: the SFX lane under V1 — appears with a kept sound,
 * select, right-click menu (pin, duplicate, remove), Delete, collapse and hide; every change one Ctrl+Z.
 */
import { expect, test, type Page } from "@playwright/test";
import { offsite, openSpoken, selectClip, state, watchRequests } from "./helpers";

type W = { __ffApp: { getState(): { zoom: number; scrollX: number; prefs: { uiScale: number }; h: { present: { seq: { fps: [number, number] } } } }; setState(p: object): void }; __ffLane: { getState(): { sel: string | null } } };

async function addLibrary(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.getByTestId("sfx-add-folder").click();
  await expect(page.getByTestId("sfx-sound")).toHaveCount(14);
  await page.keyboard.press("Escape");
}

type Kept = { id: string; soundName: string | null; anchor?: string; seqF?: number; srcF: number };
const kept = (page: Page) => state<Kept[]>(page, "(p.sfx ? p.sfx.cues : []).filter(q => q.status === 'approved').map(q => ({ id: q.id, soundName: q.soundName, anchor: q.anchor, seqF: q.seqF, srcF: q.srcF }))");
const laneSel = (page: Page) => page.evaluate(() => (window as unknown as W).__ffLane.getState().sel);

/** Sequence frame of a kept cue's hit (the same mapping the app uses). */
const hitFrame = (page: Page, id: string) =>
  state<number>(
    page,
    `(() => { const q = p.sfx.cues.find(c => c.id === ${JSON.stringify(id)}); if (q.anchor === "sequence") return q.seqF; let f = 0; const sf = p.seq.fps[0] / p.seq.fps[1];
      for (const it of p.seq.items) { if (it.kind === "gap") { f += it.frames; continue; } const c = it.clip; const m = p.media.find(x => x.key === c.mediaKey); const r = sf / (m.fps[0] / m.fps[1]);
        const len = Math.round((c.outF - c.inF) * r); if (c.mediaKey === q.mediaKey && q.srcF >= c.inF && q.srcF < c.outF) return Math.min(f + len - 1, f + Math.round((q.srcF - c.inF) * r)); f += len; } return -1; })()`,
  );

/** Page point on the SFX lane's first row at a sequence frame. */
async function lanePoint(page: Page, frame: number) {
  return page.evaluate((frame) => {
    const s = (window as unknown as W).__ffApp.getState();
    const sf = s.h.present.seq.fps[0] / s.h.present.seq.fps[1];
    const cv = document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement;
    const r = cv.getBoundingClientRect();
    const sc = s.prefs.uiScale;
    const v1 = Math.round(28 * sc) + 6;
    return { x: r.left + Number(cv.dataset.head) + (frame / sf) * s.zoom - s.scrollX + 1, y: r.top + v1 + Math.round(64 * sc) + 4 + Math.round(11 * sc) };
  }, frame);
}

/** Zoom in on a frame so the blocks are wide enough to aim at. */
async function zoomTo(page: Page, frame: number) {
  await page.evaluate((frame) => {
    const a = (window as unknown as W).__ffApp;
    const fps = a.getState().h.present.seq.fps;
    a.setState({ zoom: 120, scrollX: Math.max(0, (frame / (fps[0] / fps[1])) * 120 - 300) });
  }, frame);
}

/** One kept sound via the clip menu's "Add sound here…" (no Funny tag needed). */
async function keepOne(page: Page, nth = 0, search = "bonk") {
  await selectClip(page, "TALK", nth);
  const id = await state<string>(page, "s.sel[0]");
  const mid = await page.evaluate((id) => {
    const s = (window as unknown as { __ffApp: { getState(): { zoom: number; scrollX: number; prefs: { uiScale: number }; h: { present: { seq: { fps: [number, number]; items: { kind: string; frames?: number; clip?: { id: string; inF: number; outF: number; mediaKey: string } }[] }; media: { key: string; fps: [number, number] }[] } } } } }).__ffApp.getState();
    const p = s.h.present;
    const sf = p.seq.fps[0] / p.seq.fps[1];
    let f = 0;
    let frame = 0;
    for (const it of p.seq.items) {
      const m = it.clip && p.media.find((x) => x.key === it.clip!.mediaKey)!;
      const len = it.kind === "gap" ? it.frames! : Math.round(((it.clip!.outF - it.clip!.inF) * sf) / (m!.fps[0] / m!.fps[1]));
      if (it.clip?.id === id) frame = f + len / 2;
      f += len;
    }
    const cv = document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement;
    const r = cv.getBoundingClientRect();
    return { x: r.left + Number(cv.dataset.head) + (frame / sf) * s.zoom - s.scrollX, y: r.top + Math.round(28 * s.prefs.uiScale) + 6 + Math.round(32 * s.prefs.uiScale) };
  }, id);
  await page.mouse.click(mid.x, mid.y, { button: "right" });
  await page.getByRole("button", { name: "Add sound here…" }).click();
  await page.getByRole("textbox", { name: "Search your sounds" }).fill(search);
  await page.getByTestId("sfx-replace-use").first().click();
  await expect(page.getByTestId("sfx-approved")).toBeVisible();
}

test("SFX lane: appears with a kept sound; select, menu, pin, duplicate, Delete, collapse and hide — each one undo", async ({ page }) => {
  const urls = watchRequests(page);
  await openSpoken(page);
  await addLibrary(page);
  // No kept sounds: no lane, nothing to fold.
  await expect(page.getByTestId("sfx-lane-fold")).toHaveCount(0);
  await expect(page.getByTestId("sfx-lane-toggle")).toHaveAttribute("aria-pressed", "true");

  await keepOne(page);
  const [q] = await kept(page);
  expect(q!.soundName).toBe("Bonk");
  await expect(page.getByTestId("sfx-lane-fold")).toBeVisible();

  // Click the block: it's selected (Delete now acts on the sound, not the clip).
  const f = await hitFrame(page, q!.id);
  await zoomTo(page, f);
  const at = await lanePoint(page, f);
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.getByTestId("timeline-canvas").getAttribute("title")).toContain("Bonk");
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => laneSel(page)).toBe(q!.id);

  // Right-click menu: where it lives, then pin to the timeline time and back.
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(page.getByTestId("sfx-block-menu")).toBeVisible();
  await expect(page.getByTestId("sfx-block-where")).toHaveText("Pinned to the footage");
  await page.getByTestId("sblk-pin-timeline").click();
  await expect.poll(async () => (await kept(page))[0]!.anchor).toBe("sequence");
  expect((await kept(page))[0]!.seqF).toBe(f);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(page.getByTestId("sfx-block-where")).toHaveText("Pinned to the timeline time");
  await page.getByTestId("sblk-pin-footage").click();
  await expect.poll(async () => (await kept(page))[0]!.anchor).toBeUndefined();
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await kept(page))[0]!.anchor).toBe("sequence");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await kept(page))[0]!.anchor).toBeUndefined();

  // Duplicate: a second kept cue of the same sound right after it; one undo takes it back.
  await page.mouse.click(at.x, at.y, { button: "right" });
  await page.getByTestId("sblk-duplicate").click();
  await expect.poll(async () => (await kept(page)).length).toBe(2);
  expect((await kept(page)).map((x) => x.soundName)).toEqual(["Bonk", "Bonk"]);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await kept(page)).length).toBe(1);

  // Delete with the block selected removes the sound; the clips are untouched.
  const clipsBefore = await state<number>(page, "clips.length");
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => laneSel(page)).toBe(q!.id);
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await kept(page)).length).toBe(0);
  expect(await state<number>(page, "clips.length")).toBe(clipsBefore);
  await expect(page.getByTestId("sfx-lane-fold")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await kept(page)).length).toBe(1);

  // Collapse to a thin strip and back; hide the lane from the toolbar (a saved preference).
  await page.getByTestId("sfx-lane-fold").click();
  await expect(page.getByTestId("sfx-lane-fold")).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ff: { settings: { sfxBoard?: { laneCollapsed?: boolean } } } }).__ff.settings.sfxBoard?.laneCollapsed)).toBe(true);
  await page.getByTestId("sfx-lane-fold").click();
  await expect(page.getByTestId("sfx-lane-fold")).toHaveAttribute("aria-expanded", "true");
  await page.getByTestId("sfx-lane-toggle").click();
  await expect(page.getByTestId("sfx-lane-fold")).toHaveCount(0);
  await expect(page.getByTestId("sfx-lane-toggle")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("sfx-lane-toggle").click();
  await expect(page.getByTestId("sfx-lane-fold")).toBeVisible();
  expect(offsite(urls)).toEqual([]);
});

test("SFX lane: double-click plays from a second before the hit; Delete on a clip still lifts the clip", async ({ page }) => {
  await openSpoken(page);
  await addLibrary(page);
  await keepOne(page);
  const [q] = await kept(page);
  const f = await hitFrame(page, q!.id);
  await zoomTo(page, f);
  const at = await lanePoint(page, f);
  await page.mouse.dblclick(at.x, at.y);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ffPlay: { getState(): { playing: boolean } } }).__ffPlay.getState().playing)).toBe(true);
  await page.keyboard.press("Space");
  // Clicking a clip clears the block selection, so Delete lifts the clip as before.
  await selectClip(page, "TALK", 1);
  expect(await laneSel(page)).toBeNull();
  const n = await state<number>(page, "clips.length");
  await page.keyboard.press("Delete");
  await expect.poll(() => state<number>(page, "clips.length")).toBe(n - 1);
  expect((await kept(page)).length).toBe(1);
});
