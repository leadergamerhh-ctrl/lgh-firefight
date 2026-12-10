import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { openSession, openSpoken, spokenWords, state } from "./helpers";

/**
 * §12.8 smoothness: a 1,200-clip timeline drawn by the real canvas renderer in Chromium, while scrubbing, playing,
 * scrolling and zoomed all the way out (every clip on screen). Measures each draw's cost (mock-only hook) and the
 * gap between animation frames. Writes the numbers to test-results/perf.json for PERFORMANCE.md.
 */

const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : 0;
};
const sum = (xs: number[]) => ({ n: xs.length, p50: +pct(xs, 0.5).toFixed(2), p95: +pct(xs, 0.95).toFixed(2), max: +Math.max(0, ...xs).toFixed(2) });

/** Runs `act` while collecting draw costs and frame gaps. */
async function measure(page: Page, act: () => Promise<void>) {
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
  await act();
  const r = await page.evaluate(() => {
    const w = window as unknown as { __ffDrawMs: number[]; __gaps: number[]; __on: boolean };
    w.__on = false;
    return { draw: [...w.__ffDrawMs], gaps: w.__gaps.slice(2) };
  });
  return { draw: sum(r.draw), frames: { ...sum(r.gaps), over33: r.gaps.filter((g) => g > 33.4).length } };
}

test("1,200-clip timeline: draw cost and frame pacing while scrubbing, playing, scrolling and fully zoomed out", async ({ page }) => {
  test.setTimeout(120_000);
  await openSession(page);
  // Grow the session to 1,200 clips (the real clips, repeated with new ids) — about a 10-hour edit.
  await page.evaluate(() => {
    const w = window as unknown as { __ffApp: { getState(): { h: { present: { seq: { items: { kind: string; clip?: { id: string } }[] } } } }; setState(p: object): void } };
    const s = w.__ffApp.getState();
    const base = s.h.present.seq.items.filter((i) => i.kind === "clip");
    const items = Array.from({ length: 1200 }, (_, n) => {
      const i = base[n % base.length]!;
      return { ...i, clip: { ...i.clip!, id: `perf-${n}` } };
    });
    w.__ffApp.setState({ h: { ...s.h, present: { ...s.h.present, seq: { ...s.h.present.seq, items } } }, sel: [] });
  });
  expect(await state<number>(page, "clips.length")).toBe(1200);

  const cv = page.getByTestId("timeline-canvas");
  const box = (await cv.boundingBox())!;
  const results: Record<string, unknown> = { clips: 1200, viewport: page.viewportSize(), canvas: { w: Math.round(box.width), h: Math.round(box.height) } };

  // Warm-up, not measured: the first draws of a fresh page include compiling the drawing code and decoding the
  // filmstrip images. The budgets are for steady editing, so measure from the second pass on (budgets unchanged).
  await page.mouse.move(box.x + 140, box.y + 8);
  await page.mouse.down();
  for (let i = 0; i < 120; i++) await page.mouse.move(box.x + 140 + ((i * 11) % (box.width - 160)), box.y + 8);
  await page.mouse.up();
  for (const k of ["=", "-", "ArrowRight", "ArrowLeft"]) await page.keyboard.press(k);
  await page.waitForTimeout(500);

  // Scrub: drag along the ruler, 240 steps.
  results.scrub = await measure(page, async () => {
    await page.mouse.move(box.x + 140, box.y + 8);
    await page.mouse.down();
    for (let i = 0; i < 240; i++) await page.mouse.move(box.x + 140 + ((i * 7) % (box.width - 160)), box.y + 8);
    await page.mouse.up();
  });

  // Play for three seconds (the playhead moves every frame and the view follows it).
  results.play = await measure(page, async () => {
    await page.keyboard.press("Space");
    await page.waitForTimeout(3000);
    await page.keyboard.press("Space");
  });

  // Scroll sideways with the wheel, 120 ticks.
  results.scroll = await measure(page, async () => {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 120; i++) await page.mouse.wheel(0, 120);
  });

  // Zoom to fit: all 1,200 clips on screen at once, then scrub across them.
  await page.keyboard.press("\\");
  results.fitScrub = await measure(page, async () => {
    await page.mouse.move(box.x + 140, box.y + 8);
    await page.mouse.down();
    for (let i = 0; i < 240; i++) await page.mouse.move(box.x + 140 + ((i * 7) % (box.width - 160)), box.y + 8);
    await page.mouse.up();
  });

  // Key press → the timeline has redrawn with the result (§10 budget: under 50 ms). Measured from the key event's own
  // timestamp to the end of the draw that shows it.
  const keyMs: number[] = [];
  for (let r = 0; r < 4; r++) {
    for (const k of ["=", "-", "ArrowRight", "ArrowLeft", "m", "Control+z", "ArrowDown", "ArrowUp"]) {
      await page.evaluate(() => {
        const w = window as unknown as { __kd: number; __ffDrawEnd: number };
        w.__ffDrawEnd = 0;
        addEventListener("keydown", (e) => (w.__kd = e.timeStamp), { capture: true, once: true });
      });
      await page.keyboard.press(k);
      const ms = await page
        .waitForFunction(() => {
          const w = window as unknown as { __kd: number; __ffDrawEnd: number };
          return w.__ffDrawEnd > 0 && w.__ffDrawEnd > w.__kd ? w.__ffDrawEnd - w.__kd : false;
        }, undefined, { timeout: 3000 })
        .catch(() => {
          throw new Error(`no redraw after ${k} (press ${r + 1})`);
        });
      keyMs.push((await ms.jsonValue()) as number);
    }
  }
  results.keyToPixels = sum(keyMs);

  // Idle: nothing moving for 5 s. Main-thread busy time (Chrome's TaskDuration) and JS heap.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metric = async () => Object.fromEntries(((await cdp.send("Performance.getMetrics")) as { metrics: { name: string; value: number }[] }).metrics.map((m) => [m.name, m.value]));
  await page.mouse.move(5, 5);
  // The key presses above edited the project (m, Ctrl+Z), so an autosave of all 1,200 clips follows 1 s later. That's
  // the edit's own cost, not idle cost: it landed inside or just before the window by chance (0.25 % vs 2.2 % busy).
  // Measure idle once it's done.
  await expect.poll(() => state<boolean>(page, "s.dirty"), { timeout: 10_000 }).toBe(false);
  await page.waitForTimeout(1000);
  const d0 = await page.evaluate(() => (window as unknown as { __ffDrawMs: number[] }).__ffDrawMs.length);
  const m0 = await metric();
  await page.waitForTimeout(5000);
  const m1 = await metric();
  const idleDraws = (await page.evaluate(() => (window as unknown as { __ffDrawMs: number[] }).__ffDrawMs.length)) - d0;
  results.idle = {
    mainThreadBusyPct: +((100 * (m1.TaskDuration! - m0.TaskDuration!)) / (m1.Timestamp! - m0.Timestamp!)).toFixed(2),
    jsHeapMb: +(m1.JSHeapUsedSize! / 1048576).toFixed(1),
    timelineRedraws: idleDraws,
  };

  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf.json", JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));

  // Budget: a draw must fit comfortably inside a 60 fps frame (16.7 ms) even with every clip on screen.
  for (const k of ["scrub", "play", "scroll", "fitScrub"] as const) {
    const r = results[k] as { draw: { n: number; p95: number } };
    expect(r.draw.n, `${k}: the timeline redrew`).toBeGreaterThan(10);
    expect(r.draw.p95, `${k}: 95th-percentile draw time`).toBeLessThan(8);
  }
  expect((results.keyToPixels as { p95: number }).p95, "key press → visual response (95th percentile)").toBeLessThan(50);
  expect((results.idle as { mainThreadBusyPct: number }).mainThreadBusyPct, "idle main-thread busy %").toBeLessThan(2);
  expect((results.idle as { timelineRedraws: number }).timelineRedraws, "the timeline doesn't redraw while nothing moves").toBe(0);
});

test("Callout on a 60,000-word timeline: open, scroll, follow playback, delete, Clean up, search", async ({ page }) => {
  test.setTimeout(240_000);
  await openSpoken(page);
  // The spoken recording's clips, repeated 345 times with new ids: ≈ 60,000 words on a ≈ 14.7-hour timeline
  // (more words than 6 hours of non-stop talk at 150 a minute).
  await page.evaluate(() => {
    const w = window as unknown as { __ffApp: { getState(): { h: { present: { seq: { items: { kind: string; clip?: { id: string } }[] } } } }; setState(p: object): void } };
    const s = w.__ffApp.getState();
    const base = s.h.present.seq.items.filter((i) => i.kind === "clip");
    const items = Array.from({ length: base.length * 345 }, (_, n) => {
      const i = base[n % base.length]!;
      return { ...i, clip: { ...i.clip!, id: `cp-${n}` } };
    });
    w.__ffApp.setState({ h: { ...s.h, present: { ...s.h.present, seq: { ...s.h.present.seq, items } } }, sel: [] });
  });
  const per = await spokenWords(page);
  const results: Record<string, unknown> = { wordsPerCopy: per };

  // Open the panel: click → the first words painted.
  const t0 = Date.now();
  await page.getByTestId("tab-callout").click();
  await page.locator(".callout .w").first().waitFor();
  results.openMs = Date.now() - t0;
  const meta = (await page.getByTestId("callout-meta").textContent())!;
  const onTimeline = Number(meta.match(/[\d,]+/)![0].replace(/,/g, ""));
  results.wordsOnTimeline = onTimeline;
  expect(onTimeline).toBeGreaterThan(55_000);
  // Rendered word elements stay bounded (virtualised), not 60,000.
  results.renderedWords = await page.locator(".callout .w").count();

  const doc = page.locator(".callout-doc");
  const db = (await doc.boundingBox())!;
  await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2);
  results.scroll = await frames(page, async () => {
    for (let i = 0; i < 120; i++) await page.mouse.wheel(0, 400);
  });
  results.renderedWordsAfterScroll = await page.locator(".callout .w").count();

  // Playback deep into the timeline: the highlighted word follows the playhead.
  await page.evaluate(() => (window as unknown as { __ffPlay: { getState(): { set(p: object): void } } }).__ffPlay.getState().set({ frame: 60 * 60 * 60 * 5 }));
  results.play = await frames(page, async () => {
    await page.keyboard.press("Space");
    await page.waitForTimeout(3000);
    await page.keyboard.press("Space");
  });

  // Delete one word: key → Cut pile updated and the text re-laid.
  await page.locator(".callout .w").nth(3).click();
  const t1 = Date.now();
  await page.keyboard.press("Delete");
  await expect.poll(() => state<number>(page, "p.cutPile.length"), { intervals: [5] }).toBe(1);
  await page.locator(".callout [data-testid=cut-pill]").first().waitFor();
  results.deleteMs = Date.now() - t1;

  // Clean up: Ctrl+Shift+C → the whole-timeline plan summarised.
  const t2 = Date.now();
  await page.keyboard.press("Control+Shift+c");
  await expect(page.getByTestId("cleanup-summary")).toContainText(/Removes \d+/);
  results.cleanupPlanMs = Date.now() - t2;
  results.cleanupSummary = await page.getByTestId("cleanup-summary").textContent();
  const t3 = Date.now();
  await page.getByTestId("cu-apply").click();
  await expect(page.getByTestId("toast").filter({ hasText: /Cleaned up/ })).toBeVisible({ timeout: 60_000 });
  results.cleanupApplyMs = Date.now() - t3;
  results.cleanupPieces = await state<number>(page, "p.cutPile.length");

  // Search: type a word → hits counted and highlighted.
  await page.locator(".callout .w").first().click();
  await page.keyboard.press("Control+f");
  const t4 = Date.now();
  await page.getByTestId("callout-search-input").fill("bridge");
  await page.getByTestId("callout-search-input").press("Enter");
  await expect(page.getByTestId("callout-hits")).toHaveText(/^\d+ of \d+$/);
  results.searchMs = Date.now() - t4;
  results.searchHits = await page.getByTestId("callout-hits").textContent();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const m = Object.fromEntries(((await cdp.send("Performance.getMetrics")) as { metrics: { name: string; value: number }[] }).metrics.map((x) => [x.name, x.value]));
  results.jsHeapMb = +(m.JSHeapUsedSize! / 1048576).toFixed(1);

  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf-callout.json", JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));

  // Budgets (generous for shared CI runners; PERFORMANCE.md has the measured numbers).
  expect(results.renderedWords as number).toBeLessThan(3000);
  expect(results.renderedWordsAfterScroll as number).toBeLessThan(3000);
  expect(results.openMs as number).toBeLessThan(3000);
  expect(results.deleteMs as number).toBeLessThan(2000);
  expect(results.cleanupPlanMs as number).toBeLessThan(2000);
  expect(results.cleanupApplyMs as number).toBeLessThan(3000);
  expect(results.searchMs as number).toBeLessThan(1500);
  for (const k of ["scroll", "play"] as const) expect((results[k] as { p95: number }).p95, `${k}: 95th-percentile frame gap`).toBeLessThan(50);
});

/** Frame gaps (ms) while `act` runs. */
async function frames(page: Page, act: () => Promise<void>) {
  await page.evaluate(() => {
    const w = window as unknown as { __gaps: number[]; __on: boolean };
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
  await act();
  const g = await page.evaluate(() => {
    const w = window as unknown as { __gaps: number[]; __on: boolean };
    w.__on = false;
    return w.__gaps.slice(2);
  });
  return { ...sum(g), over33: g.filter((x) => x > 33.4).length };
}
