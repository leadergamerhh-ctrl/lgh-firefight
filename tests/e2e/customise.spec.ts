/**
 * "Make it yours" (2.2): Settings search, Look (accent + contrast warning + Reset), renamed labels that leave exports
 * alone, workspaces on Alt+1…9, export presets on Ctrl+Shift+E (never replacing a file), a detection preset that
 * switches on by itself for an OBS layout, the keyboard list's search, and Backup & move round-tripping a section.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSession, selectClip, state } from "./helpers";

type Mock = { __ff: { settings: Record<string, unknown>; exports: Record<string, string> } };
const ff = <T,>(page: Page, f: string) => page.evaluate(`(() => { const g = window.__ff; return (${f}); })()`) as Promise<T>;
const openSettings = async (page: Page, tab?: string) => {
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const dlg = page.getByTestId("settings-dialog");
  await dlg.waitFor();
  if (tab) await dlg.getByTestId(`settings-tab-${tab}`).click();
  return dlg;
};
const gold = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gold").trim().toUpperCase());

test("search, accent with contrast warning and reset, renamed labels, workspaces", async ({ page }) => {
  await openSession(page);
  const dlg = await openSettings(page);

  // Search narrows the sections and jumps to the first match.
  await dlg.getByTestId("settings-search").fill("accent");
  await expect(dlg.getByRole("tab")).toHaveCount(1);
  await expect(dlg.getByTestId("mk-look")).toBeVisible();

  // An accent preset previews live and is saved; a dark pick warns in plain English; Reset puts it back.
  await dlg.getByTestId("mk-accent-5").click();
  await expect.poll(() => gold(page)).toBe("#4FC3FF");
  await expect(dlg.getByTestId("mk-accent-ok")).toBeVisible();
  await expect.poll(() => ff<string>(page, "g.settings.custom && g.settings.custom.look.accent")).toBe("#4FC3FF");
  await dlg.getByTestId("mk-accent-pick").fill("#1a1a24");
  await expect(dlg.getByTestId("mk-accent-warn")).toContainText(/dark/i);
  await dlg.getByTestId("mk-reset").click();
  await dlg.getByTestId("mk-reset-ok").click();
  await expect.poll(() => gold(page)).toBe("#FFB940");

  // Rename FIGHT: the app shows the new name, the export keeps the standard one.
  await dlg.getByTestId("settings-search").fill("");
  await dlg.getByTestId("settings-tab-tags").click();
  await dlg.getByLabel("Name for FIGHT").fill("BRAWL");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
  await selectClip(page, "FIGHT");
  await expect(page.getByTestId("clip-inspector")).toContainText("BRAWL");
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-csv").click();
  await page.getByTestId("export-go").click();
  await expect.poll(() => ff<number>(page, "Object.keys(g.exports).filter(k => k.endsWith('.csv')).length")).toBe(1);
  const csv = await ff<string>(page, "Object.entries(g.exports).find(([k]) => k.endsWith('.csv'))[1]");
  expect(csv).toContain("FIGHT");
  expect(csv).not.toContain("BRAWL");

  // Workspaces: Alt+3 is Callout (wide inspector), Alt+4 Big timeline, Alt+1 back to Editing.
  const ws = () => page.getByTestId("workspace").evaluate((e) => [(e as HTMLElement).style.getPropertyValue("--insp-w"), (e as HTMLElement).style.getPropertyValue("--tl-h")]);
  await page.keyboard.press("Alt+3");
  await expect.poll(ws).toEqual(["520px", "260px"]);
  await page.keyboard.press("Alt+4");
  await expect.poll(ws).toEqual(["300px", "520px"]);
  await page.keyboard.press("Alt+1");
  await expect.poll(ws).toEqual(["330px", "300px"]);
});

test("export presets: save from the dialog, Ctrl+Shift+E, never replaces a file; shortcuts search", async ({ page }) => {
  await openSession(page);
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-save-preset").click();
  await page.getByTestId("export-preset-name").fill("Daily");
  await page.getByTestId("export-preset-ok").click();
  await expect(page.getByTestId("export-preset")).toHaveValue(/.+/);
  await page.keyboard.press("Escape");

  const xml = () => ff<string[]>(page, "Object.keys(g.exports).filter(k => k.endsWith('.xml')).sort()");
  await page.keyboard.press("Control+Shift+E");
  await expect.poll(xml).toHaveLength(1);
  expect((await xml())[0]).toMatch(/_\d{4}-\d{2}-\d{2}_roughcut\.xml$/);
  await page.keyboard.press("Control+Shift+E");
  await expect.poll(xml).toHaveLength(2);
  expect((await xml()).some((k) => k.endsWith("_roughcut (2).xml"))).toBe(true);
  expect((await xml())[0]).toMatch(/E:\\VIDEO DIRECTOR\\Recordings\\/);

  // Keyboard: find, and "only the ones I changed".
  const dlg = await openSettings(page, "keys");
  await dlg.getByTestId("keys-find").fill("workspace 3");
  await expect(dlg.locator(".key-row")).toHaveCount(1);
  await dlg.getByTestId("keys-find").fill("");
  await dlg.getByTestId("keys-changed").check();
  await expect(dlg.locator(".key-row")).toHaveCount(0);
});

test("a detection preset switches on by itself for its OBS layout", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("new-project").click();
  await page.getByTestId("add-recordings").click();
  await page.getByTestId("tracks-dialog").waitFor();
  await page.getByTestId("tracks-save").check();
  await page.getByTestId("tracks-layout-name").fill("Squads");
  await page.getByTestId("tracks-ok").click();
  await expect.poll(() => state<number>(page, "p.media.length")).toBe(3);

  // Tune this project, save it as a preset, and tie the preset to the saved layout.
  const before = await state<number>(page, "p.settings.mergeMs");
  let dlg = await openSettings(page, "analysis");
  await dlg.getByRole("radio", { name: "Battle royale" }).click();
  await dlg.getByTestId("settings-apply").click();
  await expect.poll(() => state<string>(page, "p.settings.preset")).not.toBe("standard");
  const tuned = await state<string>(page, "JSON.stringify(p.settings)");
  dlg = await openSettings(page, "detection");
  await dlg.getByTestId("mk-det-save").click();
  await dlg.getByTestId("mk-det-save-name").fill("Warzone");
  await dlg.getByTestId("mk-det-save-ok").click();
  await expect(dlg.getByTestId("mk-det-0")).toBeVisible();
  const sel = dlg.getByTestId("mk-layout-preset").first().locator("select");
  await sel.selectOption({ label: "Warzone" });
  await expect.poll(() => ff<string>(page, "Object.values(g.settings.obsLayouts || {}).map(l => l.detection || '').join(',')")).toContain("d");
  await page.keyboard.press("Escape");

  // A new project with the same recordings: the preset is used straight away, and it says so.
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: /^New project(?! from)/ }).click();
  await page.getByRole("button", { name: "Start new project" }).click();
  expect(await state<number>(page, "p.settings.mergeMs")).toBe(before);
  await page.getByTestId("add-recordings").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Using your “Warzone” detection preset" })).toBeVisible({ timeout: 15_000 });
  const t = JSON.parse(tuned) as Record<string, unknown>;
  const now = JSON.parse(await state<string>(page, "JSON.stringify(p.settings)")) as Record<string, unknown>;
  for (const k of ["sensitivity", "mergeMs", "fightTailMs"]) expect(now[k], k).toEqual(t[k]);
});

test("Backup & move: export every setting, bring back just one section", async ({ page }) => {
  await openSession(page);
  const dlg = await openSettings(page, "app");
  await dlg.getByTestId("mk-accent-3").click();
  await expect.poll(() => gold(page)).not.toBe("#FFB940");
  const picked = await gold(page);
  await dlg.getByTestId("settings-tab-backup").click();
  await dlg.getByTestId("mk-settings-export").click();
  await expect.poll(() => ff<number>(page, "Object.keys(g.exports).filter(k => k.endsWith('.eclipse-settings')).length")).toBe(1);
  const file = await ff<string>(page, "Object.entries(g.exports).find(([k]) => k.endsWith('.eclipse-settings'))[1]");
  expect(JSON.parse(file).kind).toBe("eclipse-slash-settings");
  expect(file).not.toContain("recent");

  // Change the accent back and rename a label, then import only "Look" from the file.
  await dlg.getByTestId("settings-tab-app").click();
  await dlg.getByTestId("mk-accent-0").click();
  await expect.poll(() => gold(page)).toBe("#FFB940");
  await dlg.getByTestId("settings-tab-tags").click();
  await dlg.getByLabel("Name for TALK").fill("CHAT");
  await dlg.getByTestId("settings-tab-backup").click();
  await dlg.getByTestId("mk-settings-import-file").setInputFiles({ name: "mine.eclipse-settings", mimeType: "application/json", buffer: Buffer.from(file) });
  await expect(dlg.getByTestId("mk-import")).toBeVisible();
  for (const box of await dlg.locator('[data-testid^="mk-import-"][type="checkbox"]').all()) await box.uncheck();
  await dlg.getByTestId("mk-import-look").check();
  await dlg.getByTestId("mk-import-go").click();
  await expect.poll(() => gold(page)).toBe(picked);
  // Labels weren't ticked: the rename stays.
  expect(await page.evaluate(() => (window as unknown as Mock).__ff.settings.custom)).toMatchObject({ labels: { TALK: { name: "CHAT" } } });
});

test("2.3: any tag can have any quick key; picking a taken key swaps the two", async ({ page }) => {
  await openSession(page);
  const dlg = await openSettings(page, "tags");
  // Emotional (no key in 2.2) takes key 1 from ★ Select, which gets Emotional's old key 9.
  await dlg.getByTestId("tag-key-9").selectOption("1");
  await expect(dlg.getByTestId("tag-key-9")).toHaveValue("1");
  await expect(dlg.getByTestId("tag-key-1")).toHaveValue("9");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-dialog")).toHaveCount(0);

  await selectClip(page, "FIGHT");
  const tagsOfSel = () => state<number[]>(page, "clips.find(c => c.id === s.sel[0]).tags.slice().sort((a, b) => a - b)");
  const before = await tagsOfSel();
  await page.keyboard.press("1");
  await expect.poll(tagsOfSel).toEqual([...before, 9].sort((a, b) => a - b));
  await expect(page.getByTestId("clip-tag-9")).toContainText("1");
  await page.keyboard.press("9");
  await expect.poll(tagsOfSel).toEqual([...new Set([...before, 1, 9])].sort((a, b) => a - b));
  // The choice is saved in the project (each project keeps its own tags and keys).
  expect(await state<number | undefined>(page, "p.tags.find(t => t.id === 9).key")).toBe(1);
});

test("2.3: New project from template starts with the picked track setup", async ({ page }) => {
  const tpl = (id: string, name: string, track: string) => ({ id, name, tracks: [{ kind: "free", name: track, colour: "#4ade80", syncLock: true, volumeDb: 0 }] });
  await page.addInitScript((custom) => {
    (window as unknown as { __ff: object }).__ff = { files: {}, exports: {}, jobsSpeed: 1, settings: { introSeen: true, custom }, deleted: [] };
  }, { templates: [tpl("a", "Music bed", "Music"), tpl("b", "Story", "Voiceover")], tracks: { template: "a", roleColours: {}, syncLock: true } });
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("new-from-template").click();
  const dlg = page.getByTestId("from-template-dialog");
  await expect(dlg.getByTestId("from-template-a")).toContainText("(default)");
  await expect(dlg.getByTestId("from-template-b")).toContainText("Voiceover");
  await dlg.getByTestId("from-template-b").click();
  await dlg.getByTestId("from-template-go").click();
  await expect(page.getByTestId("from-template-dialog")).toHaveCount(0);
  const names = () => state<string[]>(page, "(p.tracks || []).filter(t => t.kind === 'free').map(t => t.name)");
  await expect.poll(names).toEqual(["Voiceover"]);

  // From the File menu too; "No template" gives a project with none of the extra tracks.
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: /New project from template/ }).click();
  await page.getByTestId("from-template-none").click();
  await page.getByTestId("from-template-go").click();
  await expect.poll(names).toEqual([]);
});

test("2.3: settings come back after the app restarts", async ({ page }) => {
  await openSession(page);
  let dlg = await openSettings(page, "app");
  await dlg.getByTestId("mk-accent-5").click();
  await dlg.getByTestId("settings-tab-tags").click();
  await dlg.getByLabel("Name for FIGHT").fill("BRAWL");
  await dlg.getByLabel("Name of tag 2").fill("Hype");
  await dlg.getByTestId("tag-default").click();
  await page.keyboard.press("Escape");
  await expect.poll(() => ff<string>(page, "g.settings.custom && g.settings.custom.labels.FIGHT && g.settings.custom.labels.FIGHT.name")).toBe("BRAWL");

  // Restart: a fresh page load reads the saved settings file (the mock keeps it where the app would).
  await page.reload();
  await page.keyboard.press("Escape");
  await page.getByTestId("start").waitFor();
  await expect.poll(() => gold(page)).toBe("#4FC3FF");
  await page.getByTestId("new-project").click();
  await expect.poll(() => state<string>(page, "p.tags[1].name")).toBe("Hype");
  dlg = await openSettings(page, "tags");
  await expect(dlg.getByLabel("Name for FIGHT")).toHaveValue("BRAWL");
  await dlg.getByTestId("settings-tab-app").click();
  await expect(dlg.getByTestId("mk-accent-ok")).toBeVisible();
});

test("2.4: OBS layouts can be renamed, edited and forgotten in Settings → Tracks", async ({ page }) => {
  await openSession(page);
  const layouts = () => ff<Record<string, { name: string; roles: string[]; include: boolean[]; names: string[] }>>(page, "g.settings.obsLayouts || {}");
  const before = Object.keys(await layouts()).length;
  expect(before).toBeGreaterThan(0);
  const dlg = await openSettings(page, "tracks");
  const box = dlg.getByTestId("mk-layout-0");
  await box.locator("summary").click();
  const key = Object.keys(await layouts())[0]!;
  await dlg.getByTestId("mk-layout-name-0").fill("Squads");
  await dlg.getByTestId("mk-layout-name-0").blur();
  await dlg.getByTestId("mk-layout-0-role-1").selectOption("music");
  await dlg.getByTestId("mk-layout-0-in-0").uncheck();
  await dlg.getByTestId("mk-layout-0-name-1").fill("Spotify");
  await dlg.getByTestId("mk-layout-0-name-1").blur();
  await expect.poll(async () => (await layouts())[key]).toMatchObject({ name: "Squads" });
  const l = (await layouts())[key]!;
  expect(l.roles[1]).toBe("music");
  expect(l.include[0]).toBe(false);
  expect(l.names[1]).toBe("Spotify");
  await expect(box.locator("summary")).toContainText("Squads");

  await dlg.getByTestId("mk-layout-forget-0").click();
  await dlg.getByTestId("mk-layout-forget-ok-0").click();
  await expect.poll(async () => Object.keys(await layouts()).length).toBe(before - 1);
  expect((await layouts())[key]).toBeUndefined();
});

test("2.4: with auto-analyse off, recordings wait for Analyse", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __ff: object }).__ff = { files: {}, exports: {}, jobsSpeed: 4, settings: { introSeen: true, custom: { defaults: { autoAnalyse: false } } }, deleted: [] };
  });
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("new-project").click();
  await page.getByTestId("add-recordings").click();
  await page.getByTestId("tracks-dialog").waitFor();
  await page.getByTestId("tracks-ok").click();
  await expect(page.getByTestId("recording")).toHaveCount(3);
  const chipTexts = () => page.getByTestId("chips").allTextContents();
  // Playable, never analysed: no clips appear by themselves.
  await expect.poll(async () => (await chipTexts()).filter((t) => t.includes("NOT ANALYSED")).length, { timeout: 30_000 }).toBe(3);
  await page.waitForTimeout(1500);
  expect(await state<number>(page, "clips.length")).toBe(0);
  expect((await chipTexts()).some((t) => t.includes("READY") || t.includes("ANALYSING"))).toBe(false);
  await expect(page.getByTestId("analyse-all")).toHaveText("Analyse all (3)");

  // One recording: only that one is analysed and gets clips.
  await page.getByTestId("recording").nth(0).getByTestId("analyse-one").click();
  await expect.poll(async () => (await chipTexts())[0], { timeout: 30_000 }).toContain("READY");
  await expect.poll(() => state<number>(page, "clips.length"), { timeout: 15_000 }).toBeGreaterThan(0);
  expect((await chipTexts()).filter((t) => t.includes("NOT ANALYSED")).length).toBe(2);
  await expect(page.getByTestId("analyse-all")).toHaveText("Analyse all (2)");

  // The rest at once; the button goes when nothing is waiting.
  await page.getByTestId("analyse-all").click();
  await expect.poll(async () => (await chipTexts()).filter((t) => t.includes("READY")).length, { timeout: 30_000 }).toBe(3);
  await expect(page.getByTestId("analyse-all")).toHaveCount(0);
  await expect(page.getByTestId("analyse-one")).toHaveCount(0);

  // The switch is in Settings → Defaults, and turning it on is saved.
  const dlg = await openSettings(page, "defaults");
  const box = dlg.getByTestId("mk-auto-analyse");
  await expect(box).not.toBeChecked();
  await box.check();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ff: { settings: { custom?: { defaults?: { autoAnalyse?: boolean } } } } }).__ff.settings.custom?.defaults?.autoAnalyse)).toBe(true);
});

test("2.4: choose the cache folder; it switches after a restart and a missing drive falls back", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __ff: object }).__ff = { files: {}, exports: {}, jobsSpeed: 4, settings: { introSeen: true }, deleted: [], pickFolder: "F:\\Cache" };
  });
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.getByTestId("new-project").click();
  let dlg = await openSettings(page, "cache");
  await expect(dlg.getByTestId("cache-folder")).toBeVisible();
  await expect(dlg.getByTestId("cache-folder-default")).toHaveCount(0);
  await expect(dlg.getByTestId("cache-folder-next")).toHaveCount(0);

  // Picking a folder saves it and says where the cache goes after a restart; nothing moves now.
  await dlg.getByTestId("cache-folder-pick").click();
  await expect(page.getByText(/New cache folder: F:\\Cache\\Eclipse Slash cache/)).toBeVisible();
  await expect(dlg.getByTestId("cache-folder-next")).toContainText("F:\\Cache\\Eclipse Slash cache");
  expect(await ff<string>(page, "g.settings.cacheFolder")).toBe("F:\\Cache");
  await dlg.getByTestId("cache-folder-restart").click();
  await expect.poll(() => ff<number>(page, "g.restarts ?? 0")).toBe(1);

  // Back to the default: the setting clears and the restart note goes.
  await dlg.getByTestId("cache-folder-default").click();
  await expect(dlg.getByTestId("cache-folder-next")).toHaveCount(0);
  expect(await ff<string>(page, "g.settings.cacheFolder")).toBe("");

  // A folder that isn't there is refused with a plain message and nothing is saved.
  await page.evaluate(() => ((window as unknown as { __ff: { pickFolder: string } }).__ff.pickFolder = "Z:\\unplugged drive"));
  await dlg.getByTestId("cache-folder-pick").click();
  await expect(dlg.getByTestId("cache-folder-error")).toContainText("Pick another folder");
  expect(await ff<string>(page, "g.settings.cacheFolder")).toBe("");
  await page.keyboard.press("Escape");

  // Saved folder on a drive that's gone at start: the default is used and Settings says why.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("ff-mock-settings") ?? "{}");
    localStorage.setItem("ff-mock-settings", JSON.stringify({ ...saved, cacheFolder: "G:\\unplugged" }));
  });
  await page.reload();
  await page.keyboard.press("Escape");
  await page.getByTestId("new-project").click();
  dlg = await openSettings(page, "cache");
  await expect(dlg.getByTestId("cache-folder-missing")).toContainText("G:\\unplugged\\Eclipse Slash cache");
  await expect(dlg.getByTestId("cache-folder-next")).toHaveCount(0);
});

test("polish: Motion is Full, Reduced or Off, applies to the whole app, is saved, and Off stops looping decoration", async ({ page }) => {
  await openSession(page);
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-motion", "full");
  const dlg = await openSettings(page, "app");
  const sel = dlg.getByTestId("mk-motion");
  await sel.selectOption("reduced");
  await expect(root).toHaveAttribute("data-motion", "reduce");
  expect(await ff<string>(page, "g.settings.motion")).toBe("reduced");
  expect(await ff<boolean>(page, "g.settings.reduceMotion")).toBe(true);
  // Reduced: durations are 0, quick fades stay (the browser may print 0ms as 0s, so compare as milliseconds).
  const ms = (name: string) =>
    page.evaluate((n) => {
      const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim();
      return v.endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000;
    }, name);
  expect(await ms("--dur-base")).toBe(0);
  expect(await ms("--dur-fade")).toBe(120);
  await sel.selectOption("off");
  await expect(root).toHaveAttribute("data-motion", "off");
  expect(await ms("--dur-fade")).toBe(0);
  // Off still lets a busy spinner turn.
  const spin = await page.evaluate(() => {
    const el = document.createElement("div");
    el.className = "spinner";
    document.body.appendChild(el);
    const a = getComputedStyle(el).animationName;
    el.remove();
    return a;
  });
  expect(spin).toBe("spin");
  await sel.selectOption("full");
  await expect(root).toHaveAttribute("data-motion", "full");
  expect(await ff<boolean>(page, "g.settings.reduceMotion")).toBe(false);
});
