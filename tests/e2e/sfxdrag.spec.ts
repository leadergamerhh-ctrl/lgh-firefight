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
  // Hovering the middle of the block names it (its edges say "trim", its top line says the level).
  const bb = await blockBox(page, q!.id);
  await page.mouse.move(bb.x + bb.w / 2, bb.y);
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

// ---------- M2: drag and move (§4.2) ----------

type Cue = { id: string; soundName: string | null; placedBy?: string; soundStartMs: number; soundEndMs?: number; durMs: number; leadMs?: number; gainDb: number; override?: boolean };
const cues = (page: Page) => state<Cue[]>(page, "(p.sfx ? p.sfx.cues : []).filter(q => q.status === 'approved').map(q => ({ id: q.id, soundName: q.soundName, placedBy: q.placedBy, soundStartMs: q.soundStartMs, soundEndMs: q.soundEndMs, durMs: q.durMs, leadMs: q.leadMs, gainDb: q.gainDb, override: q.override }))");
const setFrame = (page: Page, frame: number) => page.evaluate((f) => (window as unknown as { __ffPlay: { getState(): { set(p: object): void } } }).__ffPlay.getState().set({ frame: f }), frame);
const seqFps = (page: Page) => state<number>(page, "p.seq.fps[0] / p.seq.fps[1]");

/** Page box of a kept sound's block on the lane's first row (as the canvas draws it). */
async function blockBox(page: Page, id: string) {
  const hit = await hitFrame(page, id);
  const q = (await cues(page)).find((c) => c.id === id)!;
  const fps = await seqFps(page);
  const fr = (ms: number) => Math.round((ms / 1000) * fps);
  const startF = Math.max(0, hit - fr(q.leadMs ?? 0));
  const endF = startF + Math.max(1, fr((q.soundEndMs ?? q.durMs) - q.soundStartMs));
  const a = await lanePoint(page, startF);
  const b = await lanePoint(page, endF);
  const top = await page.evaluate(() => {
    const s = (window as unknown as W).__ffApp.getState();
    const r = (document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement).getBoundingClientRect();
    const sc = s.prefs.uiScale;
    return r.top + Math.round(28 * sc) + 6 + Math.round(64 * sc) + 4 + 1;
  });
  return { x: a.x - 1, w: b.x - a.x, y: a.y, top, hit };
}

/** A real pointer drag in small steps (modifier keys held by the caller). */
async function pointerDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
  await page.mouse.up();
}

/** A funny clip with the Swipe Picks hand open. */
async function openHand(page: Page) {
  await openSpoken(page);
  await addLibrary(page);
  await selectClip(page, "TALK", 0);
  await page.keyboard.press("2"); // Funny
  await page.keyboard.press("g");
  await expect(page.getByTestId("sp-card").first()).toBeVisible();
}

test("Drag Anywhere: a card dragged onto the timeline is kept exactly there; Shift+Enter puts one on the playhead; each one undo", async ({ page }) => {
  const urls = watchRequests(page);
  await openHand(page);
  const card = page.getByTestId("sp-card").first();
  const name = await card.getAttribute("data-sound");
  const target = 25 * (await seqFps(page));
  await zoomTo(page, target);
  const to = await lanePoint(page, target);
  const grip = (await card.getByTestId("sp-grip").boundingBox())!;
  // Shift held: no snapping, so the hit lands on the exact frame under the pointer.
  await page.keyboard.down("Shift");
  await pointerDrag(page, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, { x: to.x, y: to.y });
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  const [q] = await cues(page);
  expect(q!.soundName).toBe(name);
  expect(q!.placedBy).toBe("drag");
  expect(Math.abs((await hitFrame(page, q!.id)) - target)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("sp-kept")).toHaveCount(1);
  await expect(page.getByTestId("toasts")).toContainText(name!);
  // One undo takes the whole thing back: not kept, card back in the hand.
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page)).length).toBe(0);
  await expect(page.getByTestId("sp-kept")).toHaveCount(0);

  // Keyboard: focus the cards, Shift+Enter puts the focused card's sound on the playhead.
  const at = 40 * (await seqFps(page));
  await setFrame(page, at);
  await page.getByTestId("sp").focus();
  await page.keyboard.press("1");
  await page.keyboard.press("Shift+Enter");
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  expect(await hitFrame(page, (await cues(page))[0]!.id)).toBe(at);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page)).length).toBe(0);
  expect(offsite(urls)).toEqual([]);
});

test("Drag Anywhere: library rows drag onto the timeline; a comedy sound on a protected clip asks first and logs the override", async ({ page }) => {
  await openSpoken(page);
  await addLibrary(page);
  await selectClip(page, "TALK", 1);
  await page.keyboard.press("5"); // Cinematic: protected from comedy sounds
  // The middle of the protected clip.
  const mid = await state<number>(
    page,
    `(() => { const id = s.sel[0]; let f = 0; const sf = p.seq.fps[0] / p.seq.fps[1]; for (const it of p.seq.items) { if (it.kind === "gap") { f += it.frames; continue; } const c = it.clip; const m = p.media.find(x => x.key === c.mediaKey); const len = Math.round((c.outF - c.inF) * sf / (m.fps[0] / m.fps[1])); if (c.id === id) return Math.round(f + len / 2); f += len; } return -1; })()`,
  );
  await zoomTo(page, mid);
  const to = await lanePoint(page, mid);
  // The library browser ("Add sound here…" from the clip menu), searched for a comedy sound.
  const v1 = await page.evaluate(() => {
    const r = (document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement).getBoundingClientRect();
    const sc = (window as unknown as W).__ffApp.getState().prefs.uiScale;
    return r.top + Math.round(28 * sc) + 6 + Math.round(32 * sc);
  });
  await page.mouse.click(to.x, v1, { button: "right" });
  await page.getByRole("button", { name: "Add sound here…" }).click();
  await page.getByRole("textbox", { name: "Search your sounds" }).fill("bonk");
  const row = page.getByTestId("sfx-replace-row").first();
  const grip = (await row.getByTestId("sp-grip").boundingBox())!;
  await pointerDrag(page, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, to);
  // Nothing is added until Hayden says so.
  await expect(page.getByTestId("sfx-ask")).toContainText("Cinematic");
  expect((await cues(page)).length).toBe(0);
  await page.getByTestId("sfx-ask-no").click();
  await expect(page.getByTestId("sfx-ask")).toHaveCount(0);
  expect((await cues(page)).length).toBe(0);
  // Again, and Enter = add anyway: kept, marked as an override for this clip, placed by "library".
  await pointerDrag(page, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, to);
  await expect(page.getByTestId("sfx-ask")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  const [q] = await cues(page);
  expect(q!.soundName).toBe("Bonk");
  expect(q!.placedBy).toBe("library");
  expect(q!.override).toBe(true);
  expect(await state<string[]>(page, "p.sfx.overrides")).toContain(await state<string>(page, "s.sel[0]"));
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page)).length).toBe(0);
});

test("Drag Anywhere: move a block, Alt-drag copies, , . < > nudge, trim the end, drag the level line — each one undo", async ({ page }) => {
  await openSpoken(page);
  await addLibrary(page);
  await keepOne(page);
  const [q] = await cues(page);
  const fps = await seqFps(page);
  const f0 = await hitFrame(page, q!.id);
  await zoomTo(page, f0);
  let b = await blockBox(page, q!.id);
  const body = { x: b.x + b.w / 2, y: b.y };
  // Move by 60 px (= half a second at this zoom), Shift = no snapping.
  await page.keyboard.down("Shift");
  await pointerDrag(page, body, { x: body.x + 60, y: body.y });
  await page.keyboard.up("Shift");
  await expect.poll(() => hitFrame(page, q!.id)).not.toBe(f0);
  expect(Math.abs((await hitFrame(page, q!.id)) - (f0 + fps / 2))).toBeLessThanOrEqual(1);
  await page.keyboard.press("Control+z");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0);

  // Alt-drag: a copy where it's dropped, the original stays.
  await page.keyboard.down("Alt");
  await pointerDrag(page, body, { x: body.x + 90, y: body.y });
  await page.keyboard.up("Alt");
  await expect.poll(async () => (await cues(page)).length).toBe(2);
  expect(await hitFrame(page, q!.id)).toBe(f0);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page)).length).toBe(1);

  // Select it, then , and . nudge a frame, < and > ten frames (the timeline keeps focus).
  await page.mouse.click(body.x, body.y);
  await expect.poll(() => laneSel(page)).toBe(q!.id);
  await page.keyboard.press(".");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0 + 1);
  await page.keyboard.press(",");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0);
  await page.keyboard.press(">");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0 + 10);
  await page.keyboard.press("<");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0);
  await page.keyboard.press("Control+z");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0 + 10);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0);

  // Trim the end: drag the right edge left; the sound now stops early. One undo.
  b = await blockBox(page, q!.id);
  await pointerDrag(page, { x: b.x + b.w - 2, y: b.y }, { x: b.x + b.w - 2 - Math.min(20, b.w / 3), y: b.y });
  await expect.poll(async () => (await cues(page))[0]!.soundEndMs).toBeLessThan(q!.durMs);
  expect(await hitFrame(page, q!.id)).toBe(f0);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page))[0]!.soundEndMs).toBeUndefined();

  // The level line along the top: drag up 15 px = +5 dB.
  b = await blockBox(page, q!.id);
  await page.mouse.move(b.x + b.w / 2, b.top + 1);
  await expect.poll(() => page.getByTestId("timeline-canvas").getAttribute("title")).toContain("dB");
  await pointerDrag(page, { x: b.x + b.w / 2, y: b.top + 1 }, { x: b.x + b.w / 2, y: b.top - 14 });
  await expect.poll(async () => (await cues(page))[0]!.gainDb).toBe(q!.gainDb + 5);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page))[0]!.gainDb).toBe(q!.gainDb);
});

// ---------- M3: smart picks for any spot (§4.4) ----------

const spotState = (page: Page) => page.evaluate(() => (window as unknown as { __ffSpot?: { getState(): { spot: { seqF: number; kind: string } | null } } }).__ffSpot?.getState().spot ?? null);

test("Picks for any spot: Ctrl+G pins the playhead, 3 cards for that moment, Keep puts the hit on the pin (one undo); Esc removes a pin and adds nothing", async ({ page }) => {
  const urls = watchRequests(page);
  await openSpoken(page);
  await addLibrary(page);
  const fps = await seqFps(page);
  // Inside the first TALK clip.
  await selectClip(page, "TALK", 0);
  const pin = await state<number>(
    page,
    `(() => { const id = s.sel[0]; let f = 0; const sf = p.seq.fps[0] / p.seq.fps[1]; for (const it of p.seq.items) { if (it.kind === "gap") { f += it.frames; continue; } const c = it.clip; const m = p.media.find(x => x.key === c.mediaKey); const len = Math.round((c.outF - c.inF) * sf / (m.fps[0] / m.fps[1])); if (c.id === id) return Math.round(f + len / 2); f += len; } return -1; })()`,
  );
  await setFrame(page, pin);
  await page.getByTestId("timeline-canvas").focus();
  await page.keyboard.press("Control+g");
  await expect(page.getByTestId("spot")).toBeVisible();
  await expect(page.getByTestId("spot-title")).toHaveText(new RegExp(`^Picks for `));
  await expect(page.getByTestId("spot-card").first()).toBeVisible();
  expect(await page.getByTestId("spot-card").count()).toBeLessThanOrEqual(3);
  expect((await cues(page)).length).toBe(0);
  const name = await page.getByTestId("spot-card").first().getAttribute("data-sound");
  await page.getByTestId("spot-card").first().getByTestId("spot-keep").click();
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  const [q] = await cues(page);
  expect(q!.soundName).toBe(name);
  expect(q!.placedBy).toBe("swipe");
  expect(await hitFrame(page, q!.id)).toBe(pin);
  await expect(page.getByTestId("spot")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page)).length).toBe(0);

  // Right-click → "Pick sounds for this spot", then Esc: the pin goes, nothing is added.
  await zoomTo(page, pin + 2 * fps);
  const at = await lanePoint(page, pin + 2 * fps);
  const v1y = await page.evaluate(() => {
    const r = (document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement).getBoundingClientRect();
    return r.top + Math.round(28 * (window as unknown as W).__ffApp.getState().prefs.uiScale) + 6 + 20;
  });
  await page.mouse.click(at.x, v1y, { button: "right" });
  await page.getByRole("button", { name: "Pick sounds for this spot" }).click();
  await expect(page.getByTestId("spot")).toBeVisible();
  await page.getByTestId("spot").focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("spot")).toHaveCount(0);
  expect((await cues(page)).length).toBe(0);
  expect(offsite(urls)).toEqual([]);
});

test("Suggest for this spot: re-deals for a kept sound's place; Swap keeps the same spot and timing (one undo); the ♪ pin drags onto the timeline", async ({ page }) => {
  await openSpoken(page);
  await addLibrary(page);
  await keepOne(page);
  const [q] = await cues(page);
  const f0 = await hitFrame(page, q!.id);
  await zoomTo(page, f0);
  const b = await blockBox(page, q!.id);
  await page.mouse.click(b.x + b.w / 2, b.y, { button: "right" });
  await page.getByTestId("sblk-suggest").click();
  await expect(page.getByTestId("spot")).toBeVisible();
  await expect(page.getByTestId("spot")).toContainText("instead of");
  const names = await page.getByTestId("spot-card").evaluateAll((els) => els.map((e) => e.getAttribute("data-sound")));
  expect(names).not.toContain("Bonk");
  await page.getByTestId("spot").focus();
  await page.keyboard.press("1");
  await page.keyboard.press("ArrowRight"); // keep = swap
  await expect.poll(async () => (await cues(page))[0]!.soundName).toBe(names[0]);
  const after = await cues(page);
  expect(after).toHaveLength(1);
  expect(after[0]!.id).toBe(q!.id);
  expect(await hitFrame(page, q!.id)).toBe(f0);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page))[0]!.soundName).toBe("Bonk");

  // The ♪ pin from the panel header, dropped on the timeline: cards for that spot.
  const grip = (await page.getByTestId("sfx-pin-grip").boundingBox())!;
  const to = await lanePoint(page, f0 + 30);
  await pointerDrag(page, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, to);
  await expect(page.getByTestId("spot")).toBeVisible();
  const s = await spotState(page);
  if (s) expect(Math.abs(s.seqF - (f0 + 30))).toBeLessThanOrEqual(1);
  await page.getByTestId("spot-close").click();
  await expect(page.getByTestId("spot")).toHaveCount(0);
  expect((await cues(page)).length).toBe(1);
});

test("Swap sound…: any library sound for a kept sound's spot, same id and timing, one undo; nothing added on Close", async ({ page }) => {
  await openSpoken(page);
  await addLibrary(page);
  await keepOne(page);
  const [q] = await cues(page);
  const f0 = await hitFrame(page, q!.id);
  await zoomTo(page, f0);
  const b = await blockBox(page, q!.id);
  await page.mouse.click(b.x + b.w / 2, b.y, { button: "right" });
  await page.getByTestId("sblk-swap").click();
  await expect(page.getByTestId("spot-lib")).toBeVisible();
  const rows = page.getByTestId("spot-lib-row");
  await expect(rows.first()).toBeVisible();
  expect(await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-sound")))).not.toContain("Bonk");
  const pick = await rows.first().getAttribute("data-sound");
  await rows.first().getByTestId("spot-lib-use").click();
  await expect.poll(async () => (await cues(page))[0]!.soundName).toBe(pick);
  expect(await cues(page)).toHaveLength(1);
  expect((await cues(page))[0]!.id).toBe(q!.id);
  expect(await hitFrame(page, q!.id)).toBe(f0);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await cues(page))[0]!.soundName).toBe("Bonk");
  // Browse from the cards and back, then Close: nothing changes.
  await page.mouse.click(b.x + b.w / 2, b.y, { button: "right" });
  await page.getByTestId("sblk-suggest").click();
  await page.getByTestId("spot-browse").click();
  await expect(page.getByTestId("spot-lib")).toBeVisible();
  await page.getByTestId("spot-browse").click();
  await expect(page.getByTestId("spot-hand")).toBeVisible();
  await page.getByTestId("spot-close").click();
  expect(await cues(page)).toHaveLength(1);
  expect((await cues(page))[0]!.soundName).toBe("Bonk");
});

// ---------- M4: settings, small screen, Reduce motion ----------

test("Settings → SFX Board → Drag Anywhere switches are saved; at 1366×768 with Reduce motion a block still moves (one undo) and the spot cards fit on screen", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const urls = watchRequests(page);
  await openSpoken(page);
  await addLibrary(page);
  const sfxSetting = (k: string) => page.evaluate((k) => (window as unknown as { __ff: { settings: { sfxBoard?: Record<string, unknown> } } }).__ff.settings.sfxBoard?.[k], k);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  for (const k of ["lane", "dragPreview", "snapWords", "snapVoice", "snapGame", "momentNote"]) await expect(page.getByTestId(`sfx-set-${k}`)).toBeChecked();
  await page.getByTestId("sfx-set-dragPreview").uncheck();
  await expect.poll(() => sfxSetting("dragPreview")).toBe(false);
  await page.getByTestId("sfx-set-snapWords").uncheck();
  await expect.poll(() => sfxSetting("snapWords")).toBe(false);
  await page.getByTestId("sfx-set-snapWords").check();
  await expect.poll(() => sfxSetting("snapWords")).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-dialog")).toHaveCount(0);

  await keepOne(page);
  const [q] = await cues(page);
  const f0 = await hitFrame(page, q!.id);
  const fps = await seqFps(page);
  await zoomTo(page, f0);
  const b = await blockBox(page, q!.id);
  const body = { x: b.x + b.w / 2, y: b.y };
  await page.keyboard.down("Shift"); // free, so it lands where it's dropped
  await pointerDrag(page, body, { x: body.x + 60, y: body.y });
  await page.keyboard.up("Shift");
  await expect.poll(() => hitFrame(page, q!.id)).not.toBe(f0);
  await page.keyboard.press("Control+z");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0);

  await page.getByTestId("timeline-canvas").focus();
  await setFrame(page, f0 + 2 * Math.round(fps));
  await page.keyboard.press("Control+g");
  await expect(page.getByTestId("spot")).toBeVisible();
  await expect(page.getByTestId("spot")).toHaveClass(/reduce/);
  const card = await page.getByTestId("spot-card").first().boundingBox();
  expect(card).not.toBeNull();
  expect(card!.x + card!.width).toBeLessThanOrEqual(1366);
  expect(card!.y + card!.height).toBeLessThanOrEqual(768);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("spot")).toHaveCount(0);
  expect(await cues(page)).toHaveLength(1);
  expect(offsite(urls)).toEqual([]);
  await ctx.close();
});

test("Drag Anywhere timings on a 2-hour edit with 200 kept sounds: drag draws inside a 60 fps frame, drop → block drawn ≤ 50 ms, spot cards ≤ 1 s", async ({ page }) => {
  test.setTimeout(180_000);
  await openSpoken(page);
  await addLibrary(page);
  await keepOne(page);
  const [q0] = await cues(page);
  // Grow the edit to two hours (the real clips repeated with new ids) and spread 200 kept sounds across it, pinned
  // to timeline time so each sits where it's put.
  const info = await page.evaluate((id0) => {
    type It = { kind: string; frames?: number; clip?: { id: string; inF: number; outF: number; mediaKey: string } };
    const w = window as unknown as { __ffApp: { getState(): { h: { present: { seq: { fps: [number, number]; items: It[] }; media: { key: string; fps: [number, number] }[]; sfx: { cues: Record<string, unknown>[] } } } }; setState(p: object): void } };
    const s = w.__ffApp.getState();
    const p = s.h.present;
    const sf = p.seq.fps[0] / p.seq.fps[1];
    const base = p.seq.items.filter((i) => i.kind === "clip");
    const lenOf = (i: It) => {
      const m = p.media.find((x) => x.key === i.clip!.mediaKey)!;
      return Math.round(((i.clip!.outF - i.clip!.inF) * sf) / (m.fps[0] / m.fps[1]));
    };
    const items: It[] = [];
    let total = 0;
    for (let n = 0; total < 7200 * sf; n++) {
      const i = base[n % base.length]!;
      items.push({ ...i, clip: { ...i.clip!, id: n < base.length ? i.clip!.id : `long-${n}` } });
      total += lenOf(i);
    }
    const q = p.sfx.cues.find((c) => c.id === id0)!;
    const many = Array.from({ length: 199 }, (_, n) => ({ ...q, id: `perf-q-${n}`, anchor: "sequence", seqF: Math.round(((n + 1) * total) / 201) }));
    w.__ffApp.setState({ h: { ...s.h, present: { ...p, seq: { ...p.seq, items }, sfx: { ...p.sfx, cues: [...p.sfx.cues, ...many] } } } });
    return { frames: total, clips: items.length };
  }, q0!.id);
  expect(info.frames / (await seqFps(page))).toBeGreaterThanOrEqual(7200);
  expect(await cues(page)).toHaveLength(200);

  const f0 = await hitFrame(page, q0!.id);
  await zoomTo(page, f0);
  const b = await blockBox(page, q0!.id);
  const body = { x: b.x + b.w / 2, y: b.y };
  // Warm-up drag (not measured), then undo it.
  await page.keyboard.down("Shift");
  await pointerDrag(page, body, { x: body.x + 40, y: body.y });
  await page.keyboard.up("Shift");
  await page.keyboard.press("Control+z");
  await expect.poll(() => hitFrame(page, q0!.id)).toBe(f0);

  // A long drag with snapping on (ghost, drop line, snap search every move), collecting draw costs and frame gaps.
  await page.evaluate(() => {
    const w = window as unknown as { __ffDrawMs: number[]; __gaps: number[]; __on: boolean };
    w.__ffDrawMs.length = 0;
    w.__gaps = [];
    w.__on = true;
    let last = performance.now();
    const tick = (t: number) => {
      w.__gaps.push(t - last);
      last = t;
      if (w.__on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(body.x, body.y);
  await page.mouse.down();
  for (let i = 1; i <= 120; i++) await page.mouse.move(body.x + (i % 60) * 4, body.y + (i % 2));
  await page.mouse.move(body.x, body.y);
  await page.mouse.up();
  const r = await page.evaluate(() => {
    const w = window as unknown as { __ffDrawMs: number[]; __gaps: number[]; __on: boolean };
    w.__on = false;
    return { draw: [...w.__ffDrawMs], gaps: w.__gaps.slice(2) };
  });
  // Drop → the block drawn at its new place: five drops, from the pointerup event to the end of the draw showing it.
  const drops: number[] = [];
  let from = await hitFrame(page, q0!.id);
  for (let n = 0; n < 5; n++) {
    const bb = await blockBox(page, q0!.id);
    const at = { x: bb.x + bb.w / 2, y: bb.y };
    await page.evaluate(() => {
      const w = window as unknown as { __pu: number; __ffDrawEnd: number };
      w.__pu = 0;
      addEventListener("pointerup", (e) => {
        w.__pu = e.timeStamp;
        w.__ffDrawEnd = 0;
      }, { capture: true, once: true });
    });
    await page.keyboard.down("Shift");
    await pointerDrag(page, at, { x: at.x + (n % 2 ? -50 : 50), y: at.y });
    await page.keyboard.up("Shift");
    const ms = await page.waitForFunction(() => {
      const w = window as unknown as { __pu: number; __ffDrawEnd: number };
      return w.__ffDrawEnd > 0 && w.__pu > 0 && w.__ffDrawEnd > w.__pu ? w.__ffDrawEnd - w.__pu : false;
    }, undefined, { timeout: 3000 });
    drops.push((await ms.jsonValue()) as number);
    await expect.poll(() => hitFrame(page, q0!.id)).not.toBe(from);
    from = await hitFrame(page, q0!.id);
  }
  const pct = (xs: number[], k: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(k * xs.length))] ?? 0;

  // Spot cards: Ctrl+G → three cards on screen.
  await page.getByTestId("timeline-canvas").focus();
  await setFrame(page, f0 + 300);
  const t0 = Date.now();
  await page.keyboard.press("Control+g");
  await expect(page.getByTestId("spot-card").first()).toBeVisible();
  const handMs = Date.now() - t0;
  await page.keyboard.press("Escape");

  const out = { sounds: 200, hours: +(info.frames / (await seqFps(page)) / 3600).toFixed(2), dragDrawP95: +pct(r.draw, 0.95).toFixed(2), dragDraws: r.draw.length, frameGapP95: +pct(r.gaps, 0.95).toFixed(1), dropToPixelsMedianMs: +pct(drops, 0.5).toFixed(1), dropToPixelsMaxMs: +Math.max(...drops).toFixed(1), spotHandMs: handMs };
  console.log(`Drag Anywhere timings: ${JSON.stringify(out)}`);
  expect(out.dragDraws).toBeGreaterThan(10);
  expect(out.dragDrawP95, "a drag frame's draw fits a 60 fps frame").toBeLessThan(16.7);
  expect(out.dropToPixelsMedianMs, "drop → block drawn (median of 5 drops)").toBeLessThanOrEqual(50);
  expect(out.spotHandMs, "spot cards on screen").toBeLessThanOrEqual(1000);
});
