import { expect, type Page } from "@playwright/test";

/** Every request the page makes; the tests assert they all stay on the app's own origin. */
export function watchRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  return urls;
}

const HERE = `http://localhost:${process.env.FF_PORT ?? "4173"}/`;
export const offsite = (urls: string[]) => urls.filter((u) => !u.startsWith(HERE) && !u.startsWith("data:") && !u.startsWith("blob:"));

/** Reads app state through the mock-only test hook. */
export async function state<T>(page: Page, f: string): Promise<T> {
  return page.evaluate(`(() => { const s = window.__ffApp.getState(); const p = s.h && s.h.present; const clips = p ? p.seq.items.filter(i => i.kind === "clip").map(i => i.clip) : []; return (${f}); })()`) as Promise<T>;
}

/** Start screen → new project → add the three fixture recordings → wait until every one is READY. */
export async function openSession(page: Page) {
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("start").waitFor();
  await page.getByTestId("new-project").click();
  await page.getByTestId("add-recordings").click();
  await page.getByTestId("tracks-dialog").waitFor();
  await page.getByTestId("tracks-ok").click();
  await expect(page.getByTestId("recording")).toHaveCount(3);
  await expect.poll(async () => (await page.getByTestId("chips").allTextContents()).filter((t) => t.includes("READY")).length, { timeout: 30_000 }).toBe(3);
  await expect.poll(() => state<number>(page, "clips.length"), { timeout: 15_000 }).toBeGreaterThan(20);
}

export async function selectClip(page: Page, label: string, nth = 0) {
  await page.evaluate(
    ([l, n]) => {
      const w = window as unknown as { __ffApp: { getState(): { h: { present: { seq: { items: { kind: string; clip: { id: string; label: string } }[] } } } }; setState(p: object): void } };
      const cs = w.__ffApp.getState().h.present.seq.items.filter((i) => i.kind === "clip" && i.clip.label === l).map((i) => i.clip);
      w.__ffApp.setState({ sel: [cs[n as number]!.id] });
    },
    [label, nth] as const,
  );
}

const CALLOUT = "E:\\VIDEO DIRECTOR\\Recordings\\ff-callout.mp4";

/** Words Callout holds (all recordings, all tracks). */
export const spokenWords = (page: Page) =>
  page.evaluate(() => Object.values((window as unknown as { __ffCallout: { getState(): { transcripts: Record<string, { tracks: { words: unknown[] }[] }> } } }).__ffCallout.getState().transcripts).reduce((a, t) => a + t.tracks.reduce((b, x) => b + x.words.length, 0), 0));

/** A new project with Callout's spoken test recording (real speech-engine words); waits for its words. */
export async function openSpoken(page: Page, speech = true) {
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
  if (speech) await expect.poll(() => spokenWords(page), { timeout: 30_000 }).toBeGreaterThan(100);
}
