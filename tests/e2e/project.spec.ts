import { expect, test } from "@playwright/test";
import { offsite, openSession, state, watchRequests } from "./helpers";

test("export Premiere XML, EDL and CSV; MKV gets the MP4-copy offer", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  await page.keyboard.press("Control+e");
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await expect(page.getByTestId("remux-offer")).toBeVisible();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  for (const k of ["edl", "csv"]) {
    await page.keyboard.press("Control+e");
    await page.getByTestId(`export-${k}`).click();
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  }
  const ex = await page.evaluate(() => (window as unknown as { __ff: { exports: Record<string, string> } }).__ff.exports);
  const xml = Object.entries(ex).find(([k]) => k.endsWith(".xml"))![1];
  expect(xml).toContain("<xmeml version=\"4\">");
  expect(xml).toContain("file://localhost/E%3A/VIDEO%20DIRECTOR/Recordings/");
  expect(Object.keys(ex).some((k) => k.endsWith(".edl"))).toBe(true);
  expect(Object.entries(ex).find(([k]) => k.endsWith(".csv"))![1]).toMatch(/^\uFEFFrecording,start_tc,end_tc,label,intensity,tags,note/);
  expect(offsite(urls)).toEqual([]);
});

test("save, autosave, reopen from Recent", async ({ page }) => {
  await openSession(page);
  await page.evaluate(() => ((window as unknown as { __ff: { savePath: string } }).__ff.savePath = "E:\\VIDEO DIRECTOR\\Projects\\Squads.firefight"));
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("save-state")).toContainText("Saved");
  await expect(page.getByTestId("project-name")).toHaveText("Squads");
  // An edit autosaves to the project file within about a second.
  const n = await state<number>(page, "clips.length");
  await page.evaluate(() => (window as unknown as { __ffPlay: { getState(): { set(p: object): void } } }).__ffPlay.getState().set({ frame: 900 }));
  await page.keyboard.press("Control+k");
  await expect.poll(async () => JSON.parse(await page.evaluate(() => (window as unknown as { __ff: { files: Record<string, string> } }).__ff.files["E:\\VIDEO DIRECTOR\\Projects\\Squads.firefight"]!)).seq.items.filter((i: { kind: string }) => i.kind === "clip").length, { timeout: 5000 }).toBe(n + 1);
  // Back to the start screen (fresh page, same in-memory files) and open it from Recent.
  const files = await page.evaluate(() => (window as unknown as { __ff: { files: Record<string, string> } }).__ff.files);
  await page.addInitScript((f) => ((window as unknown as { __ff: object }).__ff = { files: f, exports: {}, jobsSpeed: 1, settings: {}, deleted: [] }), files);
  await page.reload();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Squads/ }).click();
  await expect(page.getByTestId("project-name")).toHaveText("Squads");
  await expect.poll(() => state<number>(page, "clips.length")).toBe(n + 1);
});

test("crash restore offers the unsaved work", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __ffCrashed: boolean }).__ffCrashed = true;
    (window as unknown as { __ff: object }).__ff = { files: { __recovery: JSON.stringify({ format: "lgh-firefight-project", version: 2, id: "p1", name: "Lost work", createdAt: 0, media: [], segments: {}, seq: { fps: [60, 1], items: [], markers: [] }, cutPile: [], bins: [], tags: [], subclips: [], settings: {}, dontAskFightRipple: false, log: [] }) }, exports: {}, jobsSpeed: 1, settings: {}, deleted: [] };
  });
  await page.goto("/");
  await expect(page.getByTestId("restore-dialog")).toBeVisible();
  await page.getByTestId("restore-go").click();
  await expect(page.getByTestId("project-name")).toHaveText("Lost work");
});

test("reduced motion and UI scale apply to the whole app", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  await page.getByTestId("start").waitFor();
  await page.getByRole("button", { name: "⚙ Settings" }).click();
  const slider = page.getByLabel("Interface size");
  await slider.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--scale"))).toBe("1.25");
});
