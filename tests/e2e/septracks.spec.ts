/**
 * Separate tracks (2.6): the Export dialog's section. A WAV per track by default (the mock backend writes them like
 * the real job), the track map, link mode, the Mix switch, all remembered per project; no network.
 */
import { expect, test, type Page } from "@playwright/test";
import { offsite, openSession, state, watchRequests } from "./helpers";

type Wavs = { outDir: string; items: { key: string; stream: number; fileName: string; channel?: number | null }[] }[];
const ff = <T,>(page: Page, f: string) => page.evaluate(`(() => { const g = window.__ff; return (${f}); })()`) as Promise<T>;
const latestXml = (page: Page) => ff<string>(page, "Object.entries(g.exports).filter(([k]) => k.endsWith('.xml')).pop()[1]");

test("Separate tracks: a WAV per track by default, the track map, link mode and Mix remembered per project", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  await page.keyboard.press("Control+e");
  const dlg = page.getByTestId("export-dialog");
  await expect(dlg.getByTestId("export-audio-wav")).toBeChecked();
  await expect(dlg.getByTestId("export-audio-link")).not.toBeChecked();
  await expect(dlg.getByTestId("export-wav-estimate")).toHaveText(/^\d+ (tracks? × \d+ min|WAVs from \d+ recordings) ≈ [\d.]+ [MG]B, about \d+ (s|min)$/);
  await expect(dlg.getByTestId("export-track-map-line")).toHaveText(/^V1 · A1 \S/);
  await expect(dlg.getByTestId("export-mix-hint")).toContainText("Turn it off if you only want the separate tracks");
  await expect(dlg.getByTestId("export-names-note")).toContainText("A marker at 0:00 lists the map");
  await dlg.getByTestId("export-tracks").screenshot({ path: "test-results/septracks-section.png" });

  // Toasts sit behind an open dialog, so an old message never covers Export.
  await expect(page.getByTestId("toasts")).toHaveClass(/behind/);

  // Export: one WAV job into <Exports>/<project>_audio, then the XML points each track at its WAV.
  await page.getByTestId("export-go").click();
  await expect(dlg).toHaveCount(0, { timeout: 15_000 });
  const wavs = await ff<Wavs>(page, "g.wavs");
  expect(wavs).toHaveLength(1);
  expect(wavs[0]!.outDir).toMatch(/^E:\\VIDEO DIRECTOR\\Exports\\.+_audio$/);
  expect(wavs[0]!.items.length).toBeGreaterThan(1);
  for (const it of wavs[0]!.items) expect(it.fileName).toMatch(new RegExp(`_A${it.stream + 1}_[^\\\\/]+\\.wav$`));
  let xml = await latestXml(page);
  expect(xml).toContain('<file id="wfile-1">');
  for (const it of wavs[0]!.items) expect(xml).toContain(`<name>${it.fileName.replace(/&/g, "&amp;")}</name>`);
  expect(xml).toMatch(/<comment>A1 [^<]+ · A2 [^<]+<\/comment><name>Audio tracks<\/name><in>0<\/in>/);
  expect(await state<unknown>(page, "p.exportAudio ?? null")).toBeNull();

  // Link mode: no WAVs, the XML reads the recordings; remembered for the project.
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-audio-link").check();
  await expect(page.getByTestId("export-wav-estimate")).toHaveCount(0);
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  expect(await ff<number>(page, "g.wavs.length")).toBe(1);
  xml = await latestXml(page);
  expect(xml).not.toContain("wfile-");
  expect(await state<string>(page, "p.exportAudio.audio")).toBe("link");
  await page.keyboard.press("Control+e");
  await expect(page.getByTestId("export-audio-link")).toBeChecked();

  // Mix off: left out of the export, and remembered (a fresh dialog starts with it off).
  await page.getByTestId("export-audio-wav").check();
  const mixRow = page.getByTestId("export-mix-hint").locator("xpath=ancestor::tr");
  await mixRow.getByRole("checkbox").uncheck();
  await expect(page.getByTestId("export-tracks-off")).toContainText("left out of this export");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0, { timeout: 15_000 });
  expect(await state<boolean>(page, "p.exportAudio.mix")).toBe(false);
  const second = (await ff<Wavs>(page, "g.wavs"))[1]!;
  expect(second.items.length).toBeLessThan(wavs[0]!.items.length);
  await page.keyboard.press("Control+e");
  await expect(page.getByTestId("export-mix-hint").locator("xpath=ancestor::tr").getByRole("checkbox")).not.toBeChecked();
  expect(offsite(urls)).toEqual([]);
});

test("Separate tracks: a too-full drive is caught before writing, Cancel stops the WAVs, and it all works from the keyboard", async ({ page }) => {
  await openSession(page);
  // Drive too full: nothing is written, the dialog says what's needed and offers the two ways out.
  await page.evaluate(() => ((window as unknown as { __ff: { wavFreeBytes: number } }).__ff.wavFreeBytes = 100e6));
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-go").click();
  const warn = page.getByTestId("export-wav-space");
  await expect(warn).toContainText(/these WAVs need [\d.]+ [MG]B and it has 100 MB free/);
  await expect(warn).toContainText("Nothing was written");
  expect(await ff<unknown[] | undefined>(page, "g.wavs")).toBeUndefined();
  expect(await ff<number>(page, "Object.keys(g.exports).filter((k) => k.endsWith('.xml')).length")).toBe(0);
  await warn.getByTestId("export-wav-space-used").click();
  await expect(warn).toHaveCount(0);
  await expect(page.getByTestId("export-only-used")).toBeChecked();
  expect(await state<boolean>(page, "p.exportAudio.onlyUsed")).toBe(true);

  // Cancel while the WAVs are being written: the job stops, no XML is written, the dialog stays open.
  await page.evaluate(() => {
    const g = (window as unknown as { __ff: { wavFreeBytes: number; jobsSpeed: number } }).__ff;
    g.wavFreeBytes = 500e9;
    g.jobsSpeed = 0;
  });
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-go")).toHaveText(/Writing WAVs… \d+%/);
  await page.getByTestId("export-cancel").click();
  await expect(page.getByTestId("toast").last()).toContainText("Cancelled. Nothing was exported");
  await expect(page.getByTestId("export-cancel")).toHaveText("Cancel");
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  expect(await ff<number>(page, "Object.keys(g.exports).filter((k) => k.endsWith('.xml')).length")).toBe(0);
  expect(await ff<string>(page, "g.wavs.length ? 'asked' : 'none'")).toBe("asked");
  await page.evaluate(() => ((window as unknown as { __ff: { jobsSpeed: number } }).__ff.jobsSpeed = 1));

  // Keyboard only: arrow between the two modes, Space for a switch, Enter to export.
  await page.getByTestId("export-audio-wav").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("export-audio-link")).toBeChecked();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("export-audio-wav")).toBeChecked();
  await page.getByTestId("export-only-used").focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("export-only-used")).not.toBeChecked();
  await page.getByTestId("export-go").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-dialog")).toHaveCount(0, { timeout: 15_000 });
  expect(await latestXml(page)).toContain('<file id="wfile-1">');
  expect(await state<boolean>(page, "p.exportAudio.onlyUsed")).toBe(false);
});
