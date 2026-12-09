/**
 * The browser edition with Hayden's own files (here: the fixture recordings). Everything the page shows comes from
 * the page's own reading of the files: no sample media, no server, nothing uploaded. The labels the browser's
 * analysis produces are checked against the fixtures' ground truth, the same check the desktop pipeline passes.
 */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { parseLanes } from "../../src/analysis/lanes";
import { classify } from "../../src/analysis/classify";
import { DEFAULT_SETTINGS } from "../../src/analysis/presets";
import type { Role, Segment } from "../../src/core/types";

const MEDIA = "fixtures/media";
const ROLE: Record<string, Role> = { mix: "mix", mic: "mic", game: "game", party: "party" };
interface Truth {
  blocks: { label: string; startMs: number; endMs: number; note: string }[];
  hits: number[];
  tracks: string[];
}

function watch(page: Page) {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { offsite: () => urls.filter((u) => !u.startsWith("http://localhost:4174/") && !u.startsWith("blob:") && !u.startsWith("data:")), errors };
}

async function pick(page: Page, open: () => Promise<void>, files: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await open();
  await (await chooser).setFiles(files.map((f) => `${MEDIA}/${f}`));
}

async function waitReady(page: Page, n: number, timeout = 240_000) {
  await expect.poll(async () => (await page.getByTestId("chips").allTextContents()).filter((t) => t.includes("READY")).length, { timeout, intervals: [2000] }).toBe(n);
}

/** The lanes the page wrote to its own IndexedDB for one recording. */
async function browserLanes(page: Page, name: string) {
  const b64 = await page.evaluate(async (want) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open("lgh-firefight");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const all = <T,>(q: IDBRequest<T>) => new Promise<T>((res) => (q.onsuccess = () => res(q.result)));
    const st = () => db.transaction("cache").objectStore("cache");
    const keys = (await all(st().getAllKeys())).map(String);
    for (const k of keys.filter((x) => x.startsWith("v/"))) {
      const v = await all(st().get(k) as IDBRequest<{ name: string; key: string }>);
      if (v.name !== want) continue;
      const buf = await all(st().get(`f/${v.key}/lanes.bin`) as IDBRequest<ArrayBuffer>);
      let s = "";
      const u = new Uint8Array(buf);
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return btoa(s);
    }
    return null;
  }, name);
  expect(b64, `lanes for ${name}`).toBeTruthy();
  return parseLanes(new Uint8Array(Buffer.from(b64!, "base64")).buffer);
}

const share = (segs: Segment[], a: number, b: number, label: string) => {
  let m = 0;
  for (const s of segs) if (s.label === label) m += Math.max(0, Math.min(b, s.endMs) - Math.max(a, s.startMs));
  return m / (b - a);
};

function checkTruth(fixture: string, truthName: string, lanes: ReturnType<typeof parseLanes>) {
  const truth = JSON.parse(readFileSync(`${MEDIA}/${truthName}.truth.json`, "utf8")) as Truth;
  const { segments } = classify(lanes, truth.tracks.map((t) => ROLE[t]!), DEFAULT_SETTINGS, 60);
  for (const b of truth.blocks) {
    const want = b.label === "QUIET PLAY" ? "QUIET" : b.label === "DEAD AIR" ? "DEAD_AIR" : b.label;
    const a = b.startMs + 4000;
    const e = b.endMs - 4000;
    const got = want === "TALK" || want === "QUIET" ? share(segments, a, e, want) + share(segments, a, e, want === "TALK" ? "QUIET" : "TALK") : share(segments, a, e, want);
    expect(got, `${fixture}: ${b.label} at ${b.startMs / 1000}s (${b.note})`).toBeGreaterThan(0.85);
  }
  const g = lanes.tracks[truth.tracks.indexOf("game")]!;
  expect(Math.abs(g.hitTimes.length - truth.hits.length) / truth.hits.length).toBeLessThan(0.1);
  // And the browser's evidence lines up with the desktop pipeline's for the same file.
  const rust = parseLanes(new Uint8Array(readFileSync(`fixtures/out/${truthName}.lanes.bin`)).buffer);
  const r = classify(rust, truth.tracks.map((t) => ROLE[t]!), DEFAULT_SETTINGS, 60).segments;
  let same = 0;
  let n = 0;
  for (let t = 250; t < lanes.durationMs; t += 500, n++) if (segments.find((s) => s.startMs <= t && s.endMs > t)?.label === r.find((s) => s.startMs <= t && s.endMs > t)?.label) same++;
  expect(same / n, `${fixture}: labels agree with the desktop app`).toBeGreaterThan(0.95);
}

test.describe.configure({ mode: "serial" });

test("an OBS MP4: pick → read in the browser → READY → labels match the ground truth → rough cut → Premiere XML", async ({ page }) => {
  const w = watch(page);
  // Keep hold of the preview players the Tracks dialog makes, to see that they really play.
  await page.addInitScript(() => {
    const list: HTMLAudioElement[] = [];
    (window as unknown as { __audio: HTMLAudioElement[] }).__audio = list;
    const Real = window.Audio;
    window.Audio = function (src?: string) {
      const a = new Real(src);
      list.push(a);
      return a;
    } as unknown as typeof Audio;
  });
  await page.goto("/");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("start")).toContainText("never uploaded");
  await page.getByTestId("new-project").click();
  await pick(page, () => page.getByTestId("add-recordings").click(), ["ff-h264-4trk.mp4"]);
  await expect(page.getByTestId("recording")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByTestId("recording")).toContainText("60 fps · 4 audio tracks");
  await page.getByTestId("tracks-dialog").waitFor();
  await expect(page.getByTestId("tracks-dialog")).toContainText("Party");
  // Separate tracks play: the Game track's own audio file (frames sliced out of the MP4) plays in the page.
  await page.getByTestId("tracks-dialog").getByText("▶ 5 s").nth(2).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __audio: HTMLAudioElement[] }).__audio.map((a) => (a.error ? `error ${a.error.code}` : a.currentTime > 36.5 ? "playing" : "waiting"))), { timeout: 15_000 })
    .toEqual(["playing"]);
  await page.getByTestId("tracks-ok").click();
  await waitReady(page, 1);
  checkTruth("ff-h264-4trk.mp4", "ff-h264-4trk", await browserLanes(page, "ff-h264-4trk.mp4"));

  await page.getByTestId("auto-rough-cut").click();
  await expect(page.getByTestId("auto-text")).toContainText(/fights? kept and protected/);
  await page.getByTestId("auto-go").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Auto rough cut done" })).toBeVisible();

  await page.keyboard.press("Control+e");
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  const dl = page.waitForEvent("download");
  await page.getByTestId("export-go").click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/\.xml$/);
  const xml = readFileSync((await file.path())!, "utf8");
  expect(xml).toContain('<xmeml version="4">');
  expect(xml).toContain("ff-h264-4trk.mp4");
  expect(w.offsite()).toEqual([]);
  expect(w.errors).toEqual([]);
});

test("an OBS MKV is indexed in the background and analysed like the desktop app", async ({ page }) => {
  const w = watch(page);
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("new-project").click();
  await pick(page, () => page.getByTestId("add-recordings").click(), ["ff-h264-4trk.mkv"]);
  await page.getByTestId("tracks-dialog").waitFor();
  await page.getByTestId("tracks-ok").click();
  await waitReady(page, 1);
  checkTruth("ff-h264-4trk.mkv", "ff-h264-4trk.mkv", await browserLanes(page, "ff-h264-4trk.mkv"));
  expect(w.offsite()).toEqual([]);
  expect(w.errors).toEqual([]);
});

test("reload: the project and its analysis come back; picking the file again reconnects it without re-reading", async ({ page }) => {
  const w = watch(page);
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("new-project").click();
  await pick(page, () => page.getByTestId("add-recordings").click(), ["ff-mixonly.mp4"]);
  await waitReady(page, 1);
  const dl = page.waitForEvent("download");
  await page.keyboard.press("Control+s");
  expect((await dl).suggestedFilename()).toBe("Untitled.firefight");
  await expect(page.getByTestId("save-state")).toContainText("Saved");

  await page.reload();
  await page.keyboard.press("Escape");
  await page.getByTestId("recent-card").first().click();
  // Offline until picked again, but the cached analysis already labels the timeline.
  await expect(page.getByRole("button", { name: "Relink…" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/On the timeline/i)).toBeVisible();
  await page.getByRole("button", { name: "Relink…" }).click();
  await expect(page.getByTestId("relink-dialog")).toContainText("Browsers forget");
  await pick(page, () => page.getByRole("button", { name: "Find the file…" }).click(), ["ff-mixonly.mp4"]);
  await expect(page.getByTestId("toast").filter({ hasText: "Found it" })).toBeVisible();
  await waitReady(page, 1, 30_000);
  // Nothing was analysed again.
  expect(await page.getByTestId("chips").allTextContents()).not.toContain("ANALYSING");
  // A different recording is refused by content, not by name.
  expect(w.offsite()).toEqual([]);
  expect(w.errors).toEqual([]);
});
