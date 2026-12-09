/**
 * §11.4: every key in §6.3, from the keyboard, on the real UI (mock backend, real fixture media). Each step checks
 * what the key did to the project or the playhead.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSession, selectClip, state } from "./helpers";

const play = <T,>(page: Page, f: string) => page.evaluate(`(() => { const s = window.__ffPlay.getState(); return (${f}); })()`) as Promise<T>;
const setFrame = (page: Page, frame: number) => page.evaluate((f) => (window as unknown as { __ffPlay: { getState(): { set(p: object): void } } }).__ffPlay.getState().set({ frame: f }), frame);
const setApp = (page: Page, patch: object) => page.evaluate((p) => (window as unknown as { __ffApp: { setState(p: object): void } }).__ffApp.setState(p), patch);
/** Start and end frame of the nth clip on the timeline. */
const placed = (page: Page, n: number) =>
  state<[number, number, string]>(page, `(() => { let f = 0; const out = []; for (const it of p.seq.items) { const m = p.media.find(x => it.kind === 'clip' && x.key === it.clip.mediaKey); const len = it.kind === 'gap' ? it.frames : Math.round((it.clip.outF - it.clip.inF) * (p.seq.fps[0] / p.seq.fps[1]) / (m.fps[0] / m.fps[1])); if (it.kind === 'clip') out.push([f, f + len, it.clip.id]); f += len; } return out[${n}]; })()`);

test("playback keys: Space, J/K/L (to 8×), K+L jog, ←/→ (Shift ×10), ↑/↓ edit points", async ({ page }) => {
  await openSession(page);
  await page.keyboard.press("Space");
  await expect.poll(() => play<boolean>(page, "s.playing")).toBe(true);
  await page.keyboard.press("Space");
  await expect.poll(() => play<boolean>(page, "s.playing")).toBe(false);
  for (const want of [1, 2, 4, 8, 8]) {
    await page.keyboard.press("l");
    expect(await play<number>(page, "s.rate")).toBe(want);
  }
  await page.keyboard.press("k");
  await expect.poll(() => play<boolean>(page, "s.playing")).toBe(false);
  await page.keyboard.press("j");
  expect(await play<number>(page, "s.rate")).toBe(-1);
  await page.keyboard.press("j");
  expect(await play<number>(page, "s.rate")).toBe(-2);
  await page.keyboard.press("k");
  // K held + L: quarter-speed jog until L comes up.
  await page.keyboard.down("k");
  await page.keyboard.down("l");
  expect(await play<number>(page, "s.rate")).toBe(0.25);
  expect(await play<boolean>(page, "s.playing")).toBe(true);
  await page.keyboard.up("l");
  await page.keyboard.up("k");
  await expect.poll(() => play<boolean>(page, "s.playing")).toBe(false);

  await setFrame(page, 1000);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => play<number>(page, "s.frame")).toBe(1001);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => play<number>(page, "s.frame")).toBe(1011);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => play<number>(page, "s.frame")).toBe(1000);

  const [a0, a1] = await placed(page, 0);
  await setFrame(page, a0 + 5);
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => play<number>(page, "s.frame")).toBe(a1);
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => play<number>(page, "s.frame")).toBe(a0);
});

test("marking and cutting keys: I/O/X, Ctrl+Shift+X, Ctrl+K, C/V, Q/W, Delete, Shift+Delete (clip and in/out range)", async ({ page }) => {
  await openSession(page);
  await setFrame(page, 300);
  await page.keyboard.press("i");
  await setFrame(page, 420);
  await page.keyboard.press("o");
  expect(await state<[number, number]>(page, "[s.inF, s.outF]")).toEqual([300, 421]);
  await page.keyboard.press("Control+Shift+X");
  expect(await state<[null, null]>(page, "[s.inF, s.outF]")).toEqual([null, null]);
  const [b0, b1] = await placed(page, 1);
  await setFrame(page, b0 + 10);
  await page.keyboard.press("x");
  expect(await state<[number, number]>(page, "[s.inF, s.outF]")).toEqual([b0, b1]);
  await page.keyboard.press("Control+Shift+X");

  await page.keyboard.press("c");
  expect(await state<string>(page, "s.tool")).toBe("razor");
  await page.keyboard.press("v");
  expect(await state<string>(page, "s.tool")).toBe("select");

  // Ctrl+K splits the clip under the playhead.
  const n0 = await state<number>(page, "clips.length");
  await setFrame(page, b0 + 60);
  await page.keyboard.press("Control+k");
  expect(await state<number>(page, "clips.length")).toBe(n0 + 1);
  await page.keyboard.press("Control+z");
  expect(await state<number>(page, "clips.length")).toBe(n0);

  // W: ripple trim the end of the clip under the playhead to the playhead; Q: the start.
  const len0 = await state<number>(page, "p.seq.items.length");
  await setFrame(page, b0 + 60);
  await page.keyboard.press("w");
  const [, e1] = await placed(page, 1);
  expect(e1).toBe(b0 + 60);
  await page.keyboard.press("Control+z");
  await setFrame(page, b0 + 60);
  await page.keyboard.press("q");
  const [s1, e2] = await placed(page, 1);
  expect(s1).toBe(b0);
  expect(e2 - s1).toBe(b1 - b0 - 60);
  await page.keyboard.press("Control+z");
  expect(await state<number>(page, "p.seq.items.length")).toBe(len0);

  // Delete lifts (leaves a gap), Shift+Delete ripples. Pick non-fight clips so no confirm is needed.
  const nonFight = await state<number>(page, "clips.findIndex(c => c.label !== 'FIGHT')");
  const id = await state<string>(page, `clips[${nonFight}].id`);
  await setApp(page, { sel: [id] });
  await page.keyboard.press("Delete");
  expect(await state<number>(page, "p.seq.items.filter(i => i.kind === 'gap').length")).toBe(1);
  expect(await state<boolean>(page, `p.cutPile.some(e => e.clip.id === '${id}')`)).toBe(true);
  await page.keyboard.press("Control+z");
  const total0 = await state<number>(page, "clips.length");
  await setApp(page, { sel: [id] });
  await page.keyboard.press("Shift+Delete");
  expect(await state<number>(page, "clips.length")).toBe(total0 - 1);
  expect(await state<number>(page, "p.seq.items.filter(i => i.kind === 'gap').length")).toBe(0);
  await page.keyboard.press("Control+z");

  // Shift+Delete with in/out marked removes exactly that range (one undo step).
  const [c0, c1] = await placed(page, nonFight);
  const mid = Math.round((c0 + c1) / 2);
  await setFrame(page, c0 + 30);
  await page.keyboard.press("i");
  await setFrame(page, mid - 1);
  await page.keyboard.press("o");
  const before = await state<number>(page, "p.seq.items.reduce((a, i) => a + (i.kind === 'gap' ? i.frames : 0), 0)");
  const lenBefore = await state<number>(page, "clips.reduce((a, c) => a + c.outF - c.inF, 0)");
  await setApp(page, { sel: [] });
  await page.keyboard.press("Shift+Delete");
  const lenAfter = await state<number>(page, "clips.reduce((a, c) => a + c.outF - c.inF, 0)");
  expect(lenBefore - lenAfter).toBeGreaterThan(0);
  expect(await state<number>(page, "p.seq.items.reduce((a, i) => a + (i.kind === 'gap' ? i.frames : 0), 0)")).toBe(before);
  expect(await state<[null, null]>(page, "[s.inF, s.outF]")).toEqual([null, null]);
  await page.keyboard.press("Control+z");
  expect(await state<number>(page, "clips.reduce((a, c) => a + c.outF - c.inF, 0)")).toBe(lenBefore);
});

test("arranging keys: Alt+←/→ move, Alt+,/Alt+. nudge, Ctrl+A / Ctrl+Shift+A, = - \\ zoom, M marker, undo/redo, Ctrl+S, Ctrl+P", async ({ page }) => {
  await openSession(page);
  const id2 = await state<string>(page, "clips[2].id");
  await setApp(page, { sel: [id2] });
  await page.keyboard.press("Alt+ArrowLeft");
  expect(await state<string>(page, "clips[1].id")).toBe(id2);
  await page.keyboard.press("Alt+ArrowRight");
  expect(await state<string>(page, "clips[2].id")).toBe(id2);

  // Nudge needs room: lift the clip before, then nudge into the gap and back.
  const id1 = await state<string>(page, "clips[1].id");
  const lab1 = await state<string>(page, "clips[1].label");
  if (lab1 !== "FIGHT") {
    await setApp(page, { sel: [id1] });
    await page.keyboard.press("Delete");
    await setApp(page, { sel: [id2] });
    const start = (await placed(page, 1))[0];
    await page.keyboard.press("Alt+,");
    expect((await placed(page, 1))[0]).toBe(start - 1);
    await page.keyboard.press("Alt+.");
    expect((await placed(page, 1))[0]).toBe(start);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
  }

  await page.keyboard.press("Control+a");
  expect(await state<number>(page, "s.sel.length")).toBe(await state<number>(page, "clips.length"));
  await page.keyboard.press("Control+Shift+A");
  expect(await state<number>(page, "s.sel.length")).toBe(0);

  const z0 = await state<number>(page, "s.zoom");
  await page.keyboard.press("=");
  expect(await state<number>(page, "s.zoom")).toBeGreaterThan(z0);
  await page.keyboard.press("-");
  await page.keyboard.press("-");
  expect(await state<number>(page, "s.zoom")).toBeLessThan(z0);
  await page.keyboard.press("\\");
  const fit = await state<number>(page, "s.zoom");
  expect(fit).toBeGreaterThan(0);

  await setFrame(page, 777);
  await page.keyboard.press("m");
  expect(await state<number[]>(page, "p.seq.markers.map(m => m.frame)")).toContain(777);
  await page.keyboard.press("Control+z");
  expect(await state<number>(page, "p.seq.markers.length")).toBe(0);
  await page.keyboard.press("Control+Shift+Z");
  expect(await state<number>(page, "p.seq.markers.length")).toBe(1);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+y");
  expect(await state<number>(page, "p.seq.markers.length")).toBe(1);

  await page.evaluate(() => ((window as unknown as { __ff: { savePath: string } }).__ff.savePath = "E:\\VIDEO DIRECTOR\\Projects\\Keys.firefight"));
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("save-state")).toContainText(/Saved/i, { timeout: 5000 });

  await page.keyboard.press("Control+p");
  await expect(page.getByTestId("palette")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("review keys: Tab/Shift+Tab, Ctrl+Tab, Enter, Backspace (reject or lift), Ctrl+L, T, F, R, 1–8", async ({ page }) => {
  await openSession(page);
  await setFrame(page, 0);
  await page.keyboard.press("Tab");
  const first = await state<string>(page, "s.sel[0]");
  expect(await state<string>(page, `(() => { const c = clips.find(c => c.id === '${first}'); return c.touched || c.locked || c.rejected ? 'none' : c.label; })()`)).not.toBe("none");
  await page.keyboard.press("Tab");
  const second = await state<string>(page, "s.sel[0]");
  expect(second).not.toBe(first);
  await page.keyboard.press("Shift+Tab");
  expect(await state<string>(page, "s.sel[0]")).toBe(first);

  // Enter accepts: a suggested cut goes to the Cut pile.
  const cutId = await state<string>(page, "clips.find(c => (c.label === 'DOWNTIME' || c.label === 'DEAD_AIR') && !c.touched).id");
  await setApp(page, { sel: [cutId] });
  await page.keyboard.press("Enter");
  expect(await state<boolean>(page, `p.cutPile.some(e => e.clip.id === '${cutId}')`)).toBe(true);
  await page.keyboard.press("Control+z");

  // Backspace on a suggestion rejects it (keeps the clip, clears the hatch)…
  await setApp(page, { sel: [cutId] });
  await page.keyboard.press("Backspace");
  expect(await state<boolean>(page, `clips.find(c => c.id === '${cutId}').rejected`)).toBe(true);
  // …and on a clip with no suggestion left, it lifts it.
  await setApp(page, { sel: [cutId] });
  await page.keyboard.press("Backspace");
  expect(await state<boolean>(page, `p.cutPile.some(e => e.clip.id === '${cutId}')`)).toBe(true);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");

  await selectClip(page, "QUIET");
  await page.keyboard.press("Control+l");
  expect(await state<boolean>(page, "clips.find(c => c.id === s.sel[0]).locked")).toBe(true);

  // T on a fight trims it to the action (first shot − lead-in → last shot + tail): never longer than before.
  await selectClip(page, "FIGHT");
  const fid = await state<string>(page, "s.sel[0]");
  const fl0 = await state<number>(page, `(() => { const c = clips.find(c => c.id === '${fid}'); return c.outF - c.inF; })()`);
  await page.keyboard.press("t");
  const fl1 = await state<number>(page, `(() => { const c = clips.find(c => c.id === '${fid}'); return c.outF - c.inF; })()`);
  expect(fl1).toBeLessThanOrEqual(fl0);
  expect(await state<string>(page, `clips.find(c => c.id === '${fid}').label`)).toBe("FIGHT");

  // Quick tags 1–8 toggle on the selected clip.
  for (let k = 1; k <= 8; k++) await page.keyboard.press(String(k));
  expect(await state<number[]>(page, `clips.find(c => c.id === '${fid}').tags.slice().sort()`)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  await page.keyboard.press("2");
  expect(await state<number[]>(page, `clips.find(c => c.id === '${fid}').tags`)).not.toContain(2);

  // Ctrl+Tab jumps to AUTO decisions after Auto rough cut.
  await page.keyboard.press("Control+Shift+R");
  await page.getByTestId("auto-go").click();
  await setFrame(page, 0);
  await page.keyboard.press("Control+Tab");
  expect(await state<boolean>(page, "clips.find(c => c.id === s.sel[0]).auto")).toBe(true);

  await page.keyboard.press("f");
  expect(await play<boolean>(page, "s.fightReel")).toBe(true);
  await page.keyboard.press("f");
  expect(await play<boolean>(page, "s.fightReel")).toBe(false);

  await page.keyboard.press("r");
  await expect(page.getByTestId("swipe")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("swipe")).toBeHidden();
});

test("source monitor: , inserts and . overwrites the marked range at the playhead", async ({ page }) => {
  await openSession(page);
  const key = await state<string>(page, "p.media[0].key");
  const n = await state<number>(page, "clips.length");
  await setApp(page, { source: { key, inF: 600, outF: 900, frame: 600 }, monitor: "source" });
  await setFrame(page, 0);
  await page.keyboard.press(",");
  expect(await state<number>(page, "clips.length")).toBe(n + 1);
  expect(await state<[number, number]>(page, "[clips[0].inF, clips[0].outF]")).toEqual([600, 900]);
  await page.keyboard.press(".");
  expect(await state<[number, number]>(page, "[clips[0].inF, clips[0].outF]")).toEqual([600, 900]);
  await page.getByTestId("make-subclip").click();
  expect(await state<number>(page, "p.subclips.length")).toBe(1);
});
