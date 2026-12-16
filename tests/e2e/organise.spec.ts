/**
 * §7 + §11.4: Tracks dialog, tags, bins, filters, drag between the timeline and bins, group by tag, grid view,
 * reordering, shortcut rebinding with a conflict, and that it all survives save and reopen.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSession, state } from "./helpers";

const setApp = (page: Page, patch: object) => page.evaluate((p) => (window as unknown as { __ffApp: { setState(p: object): void } }).__ffApp.setState(p), patch);

/** Page coordinates of the middle of the nth clip on the timeline's V1 row. */
async function clipPoint(page: Page, n: number) {
  return page.evaluate((n) => {
    const w = window as unknown as { __ffApp: { getState(): { zoom: number; scrollX: number; prefs: { uiScale: number }; h: { present: { seq: { fps: [number, number]; items: { kind: string; frames?: number; clip?: { inF: number; outF: number; mediaKey: string } }[] }; media: { key: string; fps: [number, number] }[] } } } } };
    const s = w.__ffApp.getState();
    const p = s.h.present;
    const sf = p.seq.fps[0] / p.seq.fps[1];
    let f = 0;
    const spans: [number, number][] = [];
    for (const it of p.seq.items) {
      const m = it.clip && p.media.find((x) => x.key === it.clip!.mediaKey)!;
      const len = it.kind === "gap" ? it.frames! : Math.round(((it.clip!.outF - it.clip!.inF) * sf) / (m!.fps[0] / m!.fps[1]));
      if (it.kind === "clip") spans.push([f, f + len]);
      f += len;
    }
    const [a, b] = spans[n]!;
    const r = document.querySelector('[data-testid="timeline-canvas"]')!.getBoundingClientRect();
    const sc = s.prefs.uiScale;
    const head = Number((document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement).dataset.head);
    const x = r.left + head + (((a + b) / 2 / sf) * s.zoom) - s.scrollX;
    const y = r.top + Math.round(28 * sc) + 6 + Math.round(36 * sc);
    return { x, y };
  }, n);
}

test("Tracks dialog: guesses marked, waveforms, change a role, remembered next time", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("new-project").click();
  await page.getByTestId("add-recordings").click();
  const dlg = page.getByTestId("tracks-dialog");
  await dlg.waitFor();
  await expect(dlg.getByTestId("guess-0").first()).toHaveText("guess");
  await expect.poll(() => dlg.getByTestId("miniwave").count(), { timeout: 30_000 }).toBeGreaterThan(3);
  // The titled 4-track MP4 (Mix / Mic / Game / Party): party → Other, switched off. (1.2: "Ignore" became the
  // role Other plus the Include switch, so leaving a track out is now the switch.)
  const card = (name: string) => dlg.locator(".tracks-media").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const mp4 = card("ff-h264-4trk.mp4");
  const mkv = card("ff-h264-4trk.mkv");
  const mkvBefore = await mkv.getByTestId("role-3").inputValue();
  await mp4.getByTestId("role-3").selectOption("other");
  await expect(mp4.getByTestId("guess-3")).toHaveCount(0);
  await mp4.getByTestId("include-3").click();
  await expect(dlg.getByTestId("tracks-off-warn")).toBeVisible();
  // The MKV's tracks have no names, so it's a different OBS layout: it keeps its own answer.
  // (Same-layout recordings changing together is unit-tested in src/analysis/roles.test.ts.)
  await expect(mkv.getByTestId("role-3")).toHaveValue(mkvBefore);
  await page.getByTestId("tracks-ok").click();
  const byName = (n: string, f: string) => state<unknown>(page, `(m => ${f})(p.media.find(m => m.name === ${JSON.stringify(n)}))`);
  expect(await byName("ff-h264-4trk.mp4", "m.roles")).toEqual(["mix", "mic", "game", "other"]);
  expect(await byName("ff-h264-4trk.mp4", "m.include")).toEqual([true, true, true, false]);
  expect(await byName("ff-h264-4trk.mp4", "m.rolesHow")).toBe("set");
  // Every other stream is on a timeline track (the Mix included): the MP4's 3, the MKV's 4.
  const onTracks = (n: string) => state<number[]>(page, `(m => p.tracks.flatMap(t => t.sources.filter(s => s.mediaKey === m.key).map(s => s.stream)).sort())(p.media.find(m => m.name === ${JSON.stringify(n)}))`);
  expect(await onTracks("ff-h264-4trk.mp4")).toEqual([0, 1, 2]);
  expect(await onTracks("ff-h264-4trk.mkv")).toEqual([0, 1, 2, 3]);

  // A new project with the same recordings: no dialog, the remembered layouts are used.
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: /^New project(?! from)/ }).click();
  await page.getByRole("button", { name: "Start new project" }).click();
  await page.getByTestId("add-recordings").click();
  await expect.poll(() => state<number>(page, "p.media.length")).toBe(3);
  await expect(page.getByTestId("tracks-dialog")).toHaveCount(0);
  expect(await byName("ff-h264-4trk.mp4", "m.roles")).toEqual(["mix", "mic", "game", "other"]);
  expect(await byName("ff-h264-4trk.mp4", "m.include")).toEqual([true, true, true, false]);
  expect(await byName("ff-h264-4trk.mp4", "m.rolesHow")).toBe("remembered");
  expect(await byName("ff-h264-4trk.mkv", "m.rolesHow")).toBe("remembered");
});

test("tags, bins, filters, drag both ways, group by tag, grid, reorder — all from keys or mouse — survive save + reopen", async ({ page }) => {
  await openSession(page);
  await page.keyboard.press("\\");

  // Multi-select tagging from the keyboard: 6 (Hook) on two clips, 7 (Ending) on another, 2 (Funny) on one.
  const ids = await state<string[]>(page, "clips.filter(c => c.label !== 'FIGHT').slice(0, 4).map(c => c.id)");
  await setApp(page, { sel: [ids[2], ids[3]] });
  await page.keyboard.press("6");
  await setApp(page, { sel: [ids[0]] });
  await page.keyboard.press("7");
  await setApp(page, { sel: [ids[1]] });
  await page.keyboard.press("2");
  expect(await state<number[][]>(page, `${JSON.stringify(ids)}.map(id => clips.find(c => c.id === id).tags)`)).toEqual([[7], [2], [6], [6]]);

  // Ctrl+B makes a bin and asks for its name; F2 renames it later.
  await setApp(page, { sel: [] });
  await page.keyboard.press("Control+b");
  await page.getByTestId("rename-input").fill("Story draft");
  await page.keyboard.press("Enter");
  await page.keyboard.press("F2");
  await page.getByTestId("rename-input").fill("Story");
  await page.keyboard.press("Enter");
  const binId = await state<string>(page, "p.bins.find(b => b.kind === 'custom').id");
  expect(await state<string>(page, `p.bins.find(b => b.id === '${binId}').name`)).toBe("Story");

  // Drag clips from the timeline onto the bin's tab (real mouse drag).
  for (const k of [0, 1, 2, 3]) {
    const idx = await state<number>(page, `clips.findIndex(c => c.id === '${ids[k]}')`);
    await setApp(page, { sel: [] });
    const pt = await clipPoint(page, idx);
    const tab = page.getByTestId("bin-tab-custom").first();
    const tb = (await tab.boundingBox())!;
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.down();
    await page.mouse.move(pt.x + 20, pt.y + 5, { steps: 3 });
    await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 8 });
    await expect(tab).toHaveClass(/drop-on/);
    await page.mouse.up();
  }
  expect(await state<string[]>(page, `p.bins.find(b => b.id === '${binId}').items`)).toEqual(ids);

  // Open the bin: Group by tag puts Hook first and Ending last.
  await page.getByTestId("bin-tab-custom").first().click();
  await expect(page.getByTestId("bin-clip")).toHaveCount(4);
  await page.getByTestId("group-by-tag").check();
  const heads = await page.locator(".group-head").allTextContents();
  expect(heads[0]).toMatch(/Hook/);
  expect(heads[heads.length - 1]).toMatch(/Ending/);

  // Send bin to timeline: appended in that order, one undo step.
  const n0 = await state<number>(page, "clips.length");
  await page.getByTestId("send-to-timeline").click();
  expect(await state<number>(page, "clips.length")).toBe(n0 + 4);
  expect(await state<number[][]>(page, "clips.slice(-4).map(c => c.tags)")).toEqual([[6], [6], [2], [7]]);
  await page.keyboard.press("Control+z");
  expect(await state<number>(page, "clips.length")).toBe(n0);

  // Drag a clip from the bin onto the timeline: inserted at the nearest edit point.
  const row = page.getByTestId("bin-clip").first();
  const rb = (await row.boundingBox())!;
  const canvas = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.mouse.move(rb.x + 30, rb.y + rb.height / 2);
  await page.mouse.down();
  await page.mouse.move(rb.x + 50, rb.y + rb.height / 2 + 10, { steps: 3 });
  await page.mouse.move(canvas.x + 120, canvas.y + 70, { steps: 10 });
  await expect(page.locator('[data-drop="timeline"]')).toHaveClass(/drop-on/);
  await page.mouse.up();
  expect(await state<number>(page, "clips.length")).toBe(n0 + 1);
  expect(await state<number[]>(page, "clips[0].tags")).toEqual([6]);
  await page.keyboard.press("Control+z");

  // Filter: FIGHT only dims the rest on the timeline and hides them in the bin.
  await page.getByTestId("timeline-filter-toggle").click();
  await page.getByTestId("timeline-filter").getByTestId("filter-FIGHT").click();
  expect(await state<string[]>(page, "s.filter.labels")).toEqual(["FIGHT"]);
  await expect(page.getByTestId("bin-clip")).toHaveCount(0);
  await page.getByTestId("timeline-filter").getByTestId("filter-tag").selectOption({ label: "Hook" });
  await page.getByTestId("timeline-filter").getByTestId("filter-FIGHT").click();
  await expect(page.getByTestId("bin-clip")).toHaveCount(2);
  await page.getByTestId("filter-clear").first().click();
  await expect(page.getByTestId("bin-clip")).toHaveCount(4);

  // Grid view.
  await page.getByTestId("bin-grid").click();
  await expect(page.locator(".clip-card")).toHaveCount(4);

  // A second bin, then reorder from the keyboard (Alt+← on its tab).
  await page.keyboard.press("Control+b");
  await page.getByTestId("rename-input").fill("B-roll");
  await page.keyboard.press("Enter");
  await expect.poll(() => state<number>(page, "p.bins.filter(b => b.kind === 'custom').length")).toBe(2);
  await page.getByTestId("bin-tab-custom").nth(1).focus();
  await page.keyboard.press("Alt+ArrowLeft");
  const order = await state<string[]>(page, "p.bins.filter(b => b.kind === 'custom').map(b => b.id)");
  expect(order[1]).toBe(binId);

  // A note on a clip (exported as a marker comment).
  await setApp(page, { sel: [ids[2]] });
  await page.getByTestId("clip-note").fill("Opening shot");
  await page.getByTestId("clip-note").blur();
  expect(await state<string>(page, `clips.find(c => c.id === '${ids[2]}').note`)).toBe("Opening shot");

  // Save, start over, reopen from Recent: tags, bins (order and contents), note all back.
  await page.evaluate(() => ((window as unknown as { __ff: { savePath: string } }).__ff.savePath = "E:\\VIDEO DIRECTOR\\Projects\\Organise.firefight"));
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("save-state")).toContainText(/Saved/);
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: /Close project/ }).click();
  await expect(page.getByTestId("recent-card")).toHaveCount(1);
  await expect(page.getByTestId("recent-card").locator(".thumb:not(.empty)")).toHaveCount(5);
  await page.getByTestId("recent-card").locator(".recent-open").click();
  await expect.poll(() => state<number>(page, "clips.length")).toBe(n0);
  expect(await state<number[][]>(page, `${JSON.stringify(ids)}.map(id => clips.find(c => c.id === id).tags)`)).toEqual([[7], [2], [6], [6]]);
  expect(await state<string[]>(page, "p.bins.filter(b => b.kind === 'custom').map(b => b.id)")).toEqual(order);
  expect(await state<string[]>(page, `p.bins.find(b => b.id === '${binId}').items`)).toEqual(ids);
  expect(await state<string>(page, `clips.find(c => c.id === '${ids[2]}').note`)).toBe("Opening shot");
});

test("shortcut rebinding warns about a conflict and the new key works", async ({ page }) => {
  await openSession(page);
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("tab", { name: "Keyboard" }).click();
  const markerBtn = page.getByRole("button", { name: "Change shortcut for Add marker" });
  // A free key: no warning.
  await markerBtn.click();
  await page.keyboard.press("b");
  await expect(page.locator(".warnbox")).toHaveCount(0);
  expect(await state<string[]>(page, "s.keymap.marker")).toEqual(["B"]);
  // A key in use (S = snapping): the warning names it and snapping loses the key.
  await markerBtn.click();
  await page.keyboard.press("s");
  await expect(page.locator(".warnbox")).toContainText("was used by “Snapping on/off”");
  expect(await state<string[]>(page, "s.keymap.marker")).toEqual(["S"]);
  expect(await state<string[]>(page, "s.keymap.snapping")).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
  // The new key works in the editor, the old one doesn't.
  await page.keyboard.press("m");
  expect(await state<number>(page, "p.seq.markers.length")).toBe(0);
  await page.keyboard.press("s");
  expect(await state<number>(page, "p.seq.markers.length")).toBe(1);
  // Reset brings back the Premiere-style defaults.
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("tab", { name: "Keyboard" }).click();
  await page.getByRole("button", { name: "Reset all" }).click();
  expect(await state<string[]>(page, "s.keymap.marker")).toEqual(["M"]);
  expect(await state<string[]>(page, "s.keymap.snapping")).toEqual(["S"]);
});
