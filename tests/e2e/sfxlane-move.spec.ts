/**
 * 2.8 Move the SFX lane anywhere, with REAL mouse and keyboard input: drag the lane's grip between tracks, the
 * right-click menu, Alt+Up/Down, an ordinary track's Move down stepping over the lane, a sound dragged in from the
 * panel to a lane that is scrolled out of view, a block moved/trimmed/levelled at a middle position, and the
 * Export dialog + Premiere XML agreeing with the order on screen. Motion Full / Reduced / Off.
 */
import { expect, test, type Page } from "@playwright/test";
import { offsite, openSpoken, selectClip, state, watchRequests } from "./helpers";

type W = {
  __ffApp: {
    getState(): {
      zoom: number;
      scrollX: number;
      scrollY: number;
      prefs: { uiScale: number; motion: string };
      h: { present: { seq: { fps: [number, number] } } };
    };
    setState(p: object): void;
  };
};
const ff = <T>(page: Page, f: string) =>
  page.evaluate(`(() => { const g = window.__ff; return (${f}); })()`) as Promise<T>;
const latestXml = (page: Page) =>
  ff<string>(page, "Object.entries(g.exports).filter(([k]) => k.endsWith('.xml')).pop()[1]");

async function addLibrary(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.getByTestId("sfx-add-folder").click();
  await expect(page.getByTestId("sfx-sound")).toHaveCount(14);
  await page.keyboard.press("Escape");
}

async function keepOne(page: Page, nth = 0, search = "bonk") {
  await selectClip(page, "TALK", nth);
  const id = await state<string>(page, "s.sel[0]");
  const mid = await page.evaluate((id) => {
    const s = (
      window as unknown as {
        __ffApp: {
          getState(): {
            zoom: number;
            scrollX: number;
            prefs: { uiScale: number };
            h: {
              present: {
                seq: {
                  fps: [number, number];
                  items: {
                    kind: string;
                    frames?: number;
                    clip?: { id: string; inF: number; outF: number; mediaKey: string };
                  }[];
                };
                media: { key: string; fps: [number, number] }[];
              };
            };
          };
        };
      }
    ).__ffApp.getState();
    const p = s.h.present;
    const sf = p.seq.fps[0] / p.seq.fps[1];
    let f = 0;
    let frame = 0;
    for (const it of p.seq.items) {
      const m = it.clip && p.media.find((x) => x.key === it.clip!.mediaKey)!;
      const len =
        it.kind === "gap" ? it.frames! : Math.round(((it.clip!.outF - it.clip!.inF) * sf) / (m!.fps[0] / m!.fps[1]));
      if (it.clip?.id === id) frame = f + len / 2;
      f += len;
    }
    const cv = document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement;
    const r = cv.getBoundingClientRect();
    return {
      x: r.left + Number(cv.dataset.head) + (frame / sf) * s.zoom - s.scrollX,
      y: r.top + Math.round(28 * s.prefs.uiScale) + 6 + Math.round(32 * s.prefs.uiScale),
    };
  }, id);
  await page.mouse.click(mid.x, mid.y, { button: "right" });
  await page.getByRole("button", { name: "Add sound here…" }).click();
  await page.getByRole("textbox", { name: "Search your sounds" }).fill(search);
  await page.getByTestId("sfx-replace-use").first().click();
  await expect(page.getByTestId("sfx-approved")).toBeVisible();
}

async function pointerDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++)
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
  await page.mouse.up();
}

const laneAt = (page: Page) => state<number>(page, "p.sfxLaneAt ?? 0");
const trackNames = (page: Page) => state<string[]>(page, "p.tracks.map((t) => t.name)");
const kept = (page: Page) =>
  state<{ id: string; gainDb: number; soundEndMs?: number; durMs: number }[]>(
    page,
    "(p.sfx ? p.sfx.cues : []).filter(q => q.status === 'approved').map(q => ({ id: q.id, gainDb: q.gainDb, soundEndMs: q.soundEndMs, durMs: q.durMs }))",
  );
const hitFrame = (page: Page, id: string) =>
  state<number>(
    page,
    `(() => { const q = p.sfx.cues.find(c => c.id === ${JSON.stringify(id)}); if (q.anchor === "sequence") return q.seqF; let f = 0; const sf = p.seq.fps[0] / p.seq.fps[1];
      for (const it of p.seq.items) { if (it.kind === "gap") { f += it.frames; continue; } const c = it.clip; const m = p.media.find(x => x.key === c.mediaKey); const r = sf / (m.fps[0] / m.fps[1]);
        const len = Math.round((c.outF - c.inF) * r); if (c.mediaKey === q.mediaKey && q.srcF >= c.inF && q.srcF < c.outF) return Math.min(f + len - 1, f + Math.round((q.srcF - c.inF) * r)); f += len; } return -1; })()`,
  );
const midFrame = (page: Page, nth: number) =>
  state<number>(
    page,
    `(() => { const id = clips.filter(c => c.label === "TALK")[${nth}].id; let f = 0; const sf = p.seq.fps[0] / p.seq.fps[1]; for (const it of p.seq.items) { if (it.kind === "gap") { f += it.frames; continue; } const c = it.clip; const m = p.media.find(x => x.key === c.mediaKey); const len = Math.round((c.outF - c.inF) * sf / (m.fps[0] / m.fps[1])); if (c.id === id) return Math.round(f + len / 2); f += len; } return -1; })()`,
  );
async function zoomTo(page: Page, frame: number) {
  await page.evaluate((frame) => {
    const a = (window as unknown as W).__ffApp;
    const fps = a.getState().h.present.seq.fps;
    a.setState({ zoom: 120, scrollX: Math.max(0, (frame / (fps[0] / fps[1])) * 120 - 300) });
  }, frame);
}
/** Page x of a sequence frame on the timeline. */
const xOfFrame = (page: Page, frame: number) =>
  page.evaluate((frame) => {
    const s = (window as unknown as W).__ffApp.getState();
    const sf = s.h.present.seq.fps[0] / s.h.present.seq.fps[1];
    const cv = document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement;
    return cv.getBoundingClientRect().left + Number(cv.dataset.head) + (frame / sf) * s.zoom - s.scrollX + 1;
  }, frame);
const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;
const headY = async (page: Page, id: string) => {
  const b = await box(page, id);
  return b.y + b.height / 2;
};

/** The lane's slot, read from where its header sits among the track headers on screen. */
async function slotOnScreen(page: Page) {
  const n = (await trackNames(page)).length;
  const y = await headY(page, "sfx-lane-head");
  let above = 0;
  for (let i = 0; i < n; i++) {
    const h = page.getByTestId(`thead-${i}`);
    if ((await h.count()) && (await h.boundingBox()) && (await headY(page, `thead-${i}`)) < y) above++;
  }
  return above;
}

async function setup(page: Page) {
  await openSpoken(page);
  await addLibrary(page);
  await keepOne(page);
  await expect(page.getByTestId("sfx-lane-head")).toBeVisible();
}

test("drag the SFX lane's grip: top → between two tracks → bottom, each one undo; the header says where Premiere puts it", async ({
  page,
}) => {
  const urls = watchRequests(page);
  await setup(page);
  const n = (await trackNames(page)).length;
  expect(n).toBeGreaterThanOrEqual(2);
  expect(await laneAt(page)).toBe(0);
  // New default: directly under the picture, so it is the first audio row.
  expect(await slotOnScreen(page)).toBe(0);
  await expect(page.getByTestId("sfx-lane-where")).toHaveText("→ A1 in Premiere");

  // To the gap under track k.
  const k = Math.min(2, n - 1);
  const grip = await box(page, "sfx-lane-grip");
  const under = await box(page, `thead-${k - 1}`);
  await pointerDrag(
    page,
    { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 },
    { x: under.x + 40, y: under.y + under.height + 1 },
  );
  await expect.poll(() => laneAt(page)).toBe(k);
  await expect.poll(() => slotOnScreen(page)).toBe(k);
  await expect(page.getByTestId("sfx-lane-where")).toHaveText(`→ A${k + 1} in Premiere`);
  // The track order itself did not change.
  expect((await trackNames(page)).length).toBe(n);

  // To the very bottom.
  const grip2 = await box(page, "sfx-lane-grip");
  const last = await box(page, `thead-${n - 1}`);
  await pointerDrag(
    page,
    { x: grip2.x + grip2.width / 2, y: grip2.y + grip2.height / 2 },
    { x: last.x + 40, y: last.y + last.height + 3 },
  );
  await expect.poll(() => laneAt(page)).toBe(n);
  await expect.poll(() => slotOnScreen(page)).toBe(n);

  // Ctrl+Z walks it back, one step each.
  await page.keyboard.press("Control+z");
  await expect.poll(() => laneAt(page)).toBe(k);
  await page.keyboard.press("Control+z");
  await expect.poll(() => laneAt(page)).toBe(0);
  expect(await state<string>(page, "s.h.label")).not.toBeUndefined();
  expect(offsite(urls)).toEqual([]);
});

test("right-click menu: move up / down / to top / to bottom, collapse and hide; Escape and a click outside close it", async ({
  page,
}) => {
  await setup(page);
  const n = (await trackNames(page)).length;
  const open = async () => {
    await page.getByTestId("sfx-lane-head").click({ button: "right" });
    await expect(page.getByTestId("sfx-lane-menu")).toBeVisible();
    return page.getByTestId("sfx-lane-menu");
  };
  let m = await open();
  // At the top: nothing above to move to.
  await expect(m.getByTestId("sfx-lane-menu-up")).toBeDisabled();
  await expect(m.getByTestId("sfx-lane-menu-top")).toBeDisabled();
  await m.getByTestId("sfx-lane-menu-down").click();
  await expect(page.getByTestId("sfx-lane-menu")).toHaveCount(0);
  await expect.poll(() => laneAt(page)).toBe(1);
  await expect.poll(() => slotOnScreen(page)).toBe(1);

  m = await open();
  await m.getByTestId("sfx-lane-menu-bottom").click();
  await expect.poll(() => laneAt(page)).toBe(n);
  m = await open();
  await expect(m.getByTestId("sfx-lane-menu-down")).toBeDisabled();
  await m.getByTestId("sfx-lane-menu-up").click();
  await expect.poll(() => laneAt(page)).toBe(n - 1);
  m = await open();
  await m.getByTestId("sfx-lane-menu-top").click();
  await expect.poll(() => laneAt(page)).toBe(0);

  // Escape and a click outside both close it, changing nothing.
  await open();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sfx-lane-menu")).toHaveCount(0);
  await open();
  await page.mouse.click(700, 120);
  await expect(page.getByTestId("sfx-lane-menu")).toHaveCount(0);
  expect(await laneAt(page)).toBe(0);

  // Hide SFX lane: it goes, the position is kept; the toolbar button brings it back where it was.
  await page.getByTestId("sfx-lane-head").click({ button: "right" });
  await page.getByTestId("sfx-lane-menu-down").click();
  await expect.poll(() => laneAt(page)).toBe(1);
  m = await open();
  await m.getByTestId("sfx-lane-menu-hide").click();
  await expect(page.getByTestId("sfx-lane-head")).toHaveCount(0);
  expect(await laneAt(page)).toBe(1);
  await page.getByTestId("sfx-lane-toggle").click();
  await expect(page.getByTestId("sfx-lane-head")).toBeVisible();
  await expect.poll(() => slotOnScreen(page)).toBe(1);

  // Collapse from the menu: a thin strip; the fold button in the header expands it again.
  m = await open();
  await m.getByRole("button", { name: "Collapse" }).click();
  await expect(page.getByTestId("sfx-lane-fold")).toHaveAttribute("aria-expanded", "false");
  await page.getByTestId("sfx-lane-fold").click();
  await expect(page.getByTestId("sfx-lane-fold")).toHaveAttribute("aria-expanded", "true");
});

test("an ordinary track's Move down steps over the SFX lane as one place; Alt+Up / Alt+Down move the selected lane or track", async ({
  page,
}) => {
  await setup(page);
  const names0 = await trackNames(page);
  // Lane between track 0 and track 1.
  await page.getByTestId("sfx-lane-head").click({ button: "right" });
  await page.getByTestId("sfx-lane-menu-down").click();
  await expect.poll(() => laneAt(page)).toBe(1);

  // Track 0's Move down passes the lane (the tracks keep their order)…
  await page.getByTestId("thead-0").click({ button: "right" });
  await page.getByTestId("track-menu-down").click();
  await expect.poll(() => laneAt(page)).toBe(0);
  expect(await trackNames(page)).toEqual(names0);
  // …and the next one swaps it with track 1.
  await page.getByTestId("thead-0").click({ button: "right" });
  await page.getByTestId("track-menu-down").click();
  await expect.poll(async () => (await trackNames(page))[0]).toBe(names0[1]);
  expect((await trackNames(page))[1]).toBe(names0[0]);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await trackNames(page))[0]).toBe(names0[0]);

  // Alt+Down on the selected lane (click its header first), then Alt+Up on an ordinary track.
  await page.getByTestId("sfx-lane-head").click();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => laneAt(page)).toBe(1);
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => laneAt(page)).toBe(2);
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => laneAt(page)).toBe(1);
  await page.getByTestId("thead-1").click();
  await page.keyboard.press("Alt+ArrowUp");
  // Track 1 sits just under the lane: Alt+Up passes the lane, tracks unchanged.
  await expect.poll(() => laneAt(page)).toBe(2);
  expect(await trackNames(page)).toEqual(names0);
});

for (const mode of ["full", "reduced", "off"] as const) {
  test(`a sound dragged in from the panel finds the lane at the bottom of 8 tracks (scrolled into view, Motion ${mode}); the hit lands on the frame`, async ({
    page,
  }) => {
    await setup(page);
    await page.evaluate((m) => {
      document.documentElement.setAttribute("data-motion", m === "reduced" ? "reduce" : m);
      (window as unknown as W).__ffApp.setState({
        prefs: { ...(window as unknown as W).__ffApp.getState().prefs, motion: m },
      });
    }, mode);
    // Grow to 8 tracks (Ctrl+Shift+T: the + Add track button scrolls away once the list is full), lane at the bottom.
    while ((await trackNames(page)).length < 8) await page.keyboard.press("Control+Shift+T");
    await page.getByTestId("sfx-lane-head").click({ button: "right" });
    await page.getByTestId("sfx-lane-menu-bottom").click();
    await expect.poll(() => laneAt(page)).toBe(8);
    // Tall tracks so the lane is really out of view.
    await page.evaluate(() => {
      const a = (window as unknown as W).__ffApp;
      a.setState({ scrollY: 0 });
    });
    const frame = await midFrame(page, 1);
    await zoomTo(page, frame);
    await page.evaluate(() => (window as unknown as W).__ffApp.setState({ scrollY: 0 }));

    // The library browser from the clip menu, searched for a sound; drag its grip toward the timeline.
    await selectClip(page, "TALK", 1);
    const x = await xOfFrame(page, frame);
    const cv = await box(page, "timeline-canvas");
    await page.mouse.click(x, cv.y + Math.round(28) + 6 + 32, { button: "right" });
    await page.getByRole("button", { name: "Add sound here…" }).click();
    await page.getByRole("textbox", { name: "Search your sounds" }).fill("bonk");
    const grip = (await page.getByTestId("sfx-replace-row").first().getByTestId("sp-grip").boundingBox())!;
    await page.keyboard.down("Shift");
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, cv.y + 200, { steps: 6 });
    // The timeline brings the lane into view while the drag is held.
    await expect.poll(() => state<number>(page, "s.scrollY")).toBeGreaterThan(0);
    if (mode !== "full") {
      // Reduced / Off: no glide, it is already where it will stay.
      const at = await state<number>(page, "s.scrollY");
      await page.waitForTimeout(400);
      expect(await state<number>(page, "s.scrollY")).toBe(at);
    }
    await expect.poll(() => state<number>(page, "s.scrollY")).toBeGreaterThan(0);
    await expect(page.getByTestId("sfx-lane-head")).toBeVisible();
    // With Motion Full the scroll glides for a moment: wait until the whole lane is inside the timeline.
    await expect
      .poll(async () => {
        const b = await box(page, "sfx-lane-head");
        return b.y >= cv.y && b.y + b.height <= cv.y + cv.height;
      })
      .toBe(true);
    const lane = await box(page, "sfx-lane-head");
    await page.mouse.move(x, lane.y + lane.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect.poll(async () => (await kept(page)).length).toBe(2);
    const added = (await kept(page)).slice(-1)[0]!;
    expect(Math.abs((await hitFrame(page, added.id)) - frame)).toBeLessThanOrEqual(3);
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await kept(page)).length).toBe(1);
  });
}

test("a block moves, trims and takes a level change at a middle lane position", async ({ page }) => {
  await setup(page);
  await page.getByTestId("sfx-lane-head").click({ button: "right" });
  await page.getByTestId("sfx-lane-menu-down").click();
  await page.getByTestId("sfx-lane-head").click({ button: "right" });
  await page.getByTestId("sfx-lane-menu-down").click();
  await expect.poll(() => laneAt(page)).toBe(2);
  const [q] = await kept(page);
  const f0 = await hitFrame(page, q!.id);
  await zoomTo(page, f0);
  const lane = await box(page, "sfx-lane-head");
  const y = lane.y + 11;
  const x = await xOfFrame(page, f0);
  // Move: Shift = no snapping.
  await page.keyboard.down("Shift");
  await pointerDrag(page, { x: x + 6, y }, { x: x + 66, y });
  await page.keyboard.up("Shift");
  await expect.poll(() => hitFrame(page, q!.id)).not.toBe(f0);
  await page.keyboard.press("Control+z");
  await expect.poll(() => hitFrame(page, q!.id)).toBe(f0);
  // Level line along the block's top edge: drag up 15 px = +5 dB.
  const top = lane.y + 2;
  await page.mouse.move(x + 8, top);
  await expect.poll(() => page.getByTestId("timeline-canvas").getAttribute("title")).toContain("dB");
  await pointerDrag(page, { x: x + 8, y: top }, { x: x + 8, y: top - 15 });
  await expect.poll(async () => (await kept(page))[0]!.gainDb).toBe(q!.gainDb + 5);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await kept(page))[0]!.gainDb).toBe(q!.gainDb);
});

test("Export dialog and the Premiere XML put the SFX track exactly where the lane sits", async ({ page }) => {
  await setup(page);
  // Turn the SFX track on for export (the Export dialog's own choice is remembered per project).
  await page.getByTestId("sfx-lane-head").click({ button: "right" });
  await page.getByTestId("sfx-lane-menu-down").click();
  await expect.poll(() => laneAt(page)).toBe(1);
  await page.keyboard.press("Control+e");
  const dlg = page.getByTestId("export-dialog");
  const line = dlg.getByTestId("export-track-map-line");
  await expect(dlg.getByTestId("export-premiere-line")).toContainText("Premiere tracks:");
  const text = (await line.textContent())!;
  const items = text.split(" · ");
  expect(items[0]).toBe("V1");
  expect(items[2]).toMatch(/^A2 SFX/);
  await expect(dlg.getByTestId("export-sfx-where")).toContainText("at A2");
  // The link closes the dialog and selects the lane's header.
  await dlg.getByTestId("export-move-sfx").click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByTestId("sfx-lane-head")).toHaveClass(/sel/);
  // Export for real: the 0:00 map marker lists the same order.
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0, { timeout: 15_000 });
  const xml = await latestXml(page);
  const marker = /<comment>(A1 [^<]+)<\/comment><name>Audio tracks<\/name><in>0<\/in>/.exec(xml);
  expect(marker).not.toBeNull();
  expect(marker![1]!.split(" · ")[1]).toMatch(/^A2 SFX/);
});

for (const mode of ["full", "reduced", "off"] as const) {
  test(`the lane's caption goes gold when it moves and settles back (Motion ${mode})`, async ({ page }) => {
    await setup(page);
    await page.evaluate((m) => {
      document.documentElement.setAttribute("data-motion", m === "reduced" ? "reduce" : m);
      (window as unknown as W).__ffApp.setState({
        prefs: { ...(window as unknown as W).__ffApp.getState().prefs, motion: m },
      });
    }, mode);
    const colour = () => page.getByTestId("sfx-lane-where").evaluate((e) => getComputedStyle(e).color);
    const rest = await colour();
    await page.getByTestId("sfx-lane-head").click({ button: "right" });
    await page.getByTestId("sfx-lane-menu-down").click();
    await expect.poll(() => laneAt(page)).toBe(1);
    await page.waitForTimeout(250);
    // Still not back to rest after a quarter second (fading, or held gold with Motion Off)…
    expect(await colour()).not.toBe(rest);
    // …and settled by two seconds.
    await expect.poll(colour, { timeout: 3000 }).toBe(rest);
  });
}
