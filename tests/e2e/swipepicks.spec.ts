/**
 * SFX Board · Swipe Picks (2.5) in the real interface, with the mock backend's in-memory library of synthesised
 * tones: three fitting cards per clip, drag right keeps (the only approval), drag left replaces just that slot,
 * re-roll swaps every card that isn't kept, keyboard-only, Ctrl+Z per step, protected clips, Reduce motion, touch,
 * and the kept sound is the only marker in the Premiere XML.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { offsite, openSpoken, selectClip, state, watchRequests } from "./helpers";

type Cue = { status: string; soundName: string | null };
const cues = (page: Page) => state<Cue[]>(page, "(p.sfx ? p.sfx.cues : []).map(q => ({ status: q.status, soundName: q.soundName }))");
const approved = async (page: Page) => (await cues(page)).filter((c) => c.status === "approved");
const names = (page: Page) => page.getByTestId("sp-card").evaluateAll((els) => els.map((e) => e.getAttribute("data-sound")));
const slotSound = (page: Page, i: number) => page.locator(`[data-slot="${i}"]`).getAttribute("data-sound");

// Privacy (§8.6): every Swipe Picks flow stays on the app's own origin: no request leaves the computer.
let seen: string[] = [];
test.beforeEach(({ context }) => {
  seen = [];
  context.on("request", (r) => seen.push(r.url()));
});
test.afterEach(() => expect(offsite(seen)).toEqual([]));

async function addLibrary(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.getByTestId("sfx-add-folder").click();
  await expect(page.getByTestId("sfx-sound")).toHaveCount(14);
  await page.keyboard.press("Escape");
}

/** A funny clip with the Swipe Picks hand open. */
async function openHand(page: Page, nth = 0) {
  await openSpoken(page);
  await addLibrary(page);
  await selectClip(page, "TALK", nth);
  await page.keyboard.press("2"); // Funny
  await page.keyboard.press("g");
  await expect(page.getByTestId("tab-sfx")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("sp-hand")).toBeVisible();
  await expect(page.getByTestId("sp-card").first()).toBeVisible();
}

/** Drags a card by a fraction of its width (+ right, − left) or height (+ down, − up), with real pointer moves. */
async function drag(page: Page, card: Locator, fx: number, fy = 0) {
  const b = (await card.boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 3;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(x + (b.width * fx * i) / 6, y + (b.height * fy * i) / 6);
  await page.mouse.up();
}

test("Swipe Picks: 3 fitting cards → drag right keeps → drag left replaces one slot → re-roll → Ctrl+Z each step", async ({ page }) => {
  const urls = watchRequests(page);
  await openHand(page);
  await expect(page.getByRole("heading", { name: "SFX Board · Swipe Picks" })).toBeVisible();
  const first = await names(page);
  expect(first.length).toBeGreaterThanOrEqual(2);
  expect(first.length).toBeLessThanOrEqual(3);
  expect(new Set(first).size).toBe(first.length);
  for (const why of await page.getByTestId("sp-why").allTextContents()) expect(why.length).toBeGreaterThan(8);
  await expect(page.getByTestId("sp-moment")).toContainText("Moment:");
  await expect(page.getByTestId("sp-count")).toContainText(`Seen ${first.length} of`);
  // Dealt cards are pending: nothing approved yet.
  expect(await approved(page)).toHaveLength(0);

  // Drag right on card 1: kept (approved), the slot shows it as kept, a diamond appears on the timeline.
  await drag(page, page.locator('[data-slot="0"]'), 0.6);
  await expect(page.getByTestId("sp-kept")).toHaveCount(1);
  await expect(page.getByTestId("sp-kept")).toHaveAttribute("data-sound", first[0]!);
  expect((await approved(page)).map((c) => c.soundName)).toEqual([first[0]]);

  // A short drag springs back and does nothing.
  const s1 = await slotSound(page, 1);
  await drag(page, page.locator('[data-slot="1"]'), -0.1);
  expect(await slotSound(page, 1)).toBe(s1);

  // Drag left on card 2: only slot 2 changes.
  const s2 = await slotSound(page, 2);
  await drag(page, page.locator('[data-slot="1"]'), -0.6);
  await expect.poll(() => slotSound(page, 1)).not.toBe(s1);
  expect(await slotSound(page, 0)).toBe(first[0]);
  expect(await slotSound(page, 2)).toBe(s2);
  expect(await approved(page)).toHaveLength(1);
  const afterReplace = [await slotSound(page, 1), await slotSound(page, 2)];

  // Re-roll: the kept card stays, the others are new (never one already seen).
  await page.getByTestId("sp-reroll").click();
  await expect.poll(async () => [await slotSound(page, 1), await slotSound(page, 2)]).not.toEqual(afterReplace);
  expect(await slotSound(page, 0)).toBe(first[0]);
  expect(await approved(page)).toHaveLength(1);

  // Ctrl+Z: the re-roll, then the replace, then the keep, one step each.
  await page.locator("body").focus();
  await page.keyboard.press("Control+z");
  await expect.poll(async () => [await slotSound(page, 1), await slotSound(page, 2)]).toEqual(afterReplace);
  await page.keyboard.press("Control+z");
  await expect.poll(() => slotSound(page, 1)).toBe(s1);
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("sp-kept")).toHaveCount(0);
  expect(await approved(page)).toHaveLength(0);
  expect(await names(page)).toEqual(first);
  expect(offsite(urls)).toEqual([]);
});

test("Swipe Picks keyboard-only: 1–3 focus, ↓ skips, ← replaces, → keeps, Shift+R re-rolls, leave clean, Enter goes on", async ({ page }) => {
  await openHand(page);
  await page.getByTestId("sp").focus();
  const first = await names(page);
  const rejected = () => state<string[]>(page, "Object.values((p.sfx && p.sfx.picks) || {}).flatMap(r => r.rejected || [])");
  // ↓ skips card 3 (no dislike): only that card changes, nothing is remembered against it.
  await page.keyboard.press("3");
  await expect(page.locator('[data-slot="2"]')).toHaveClass(/\bon\b/);
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => slotSound(page, 2)).not.toBe(first[2]);
  expect([await slotSound(page, 0), await slotSound(page, 1)]).toEqual(first.slice(0, 2));
  expect(await rejected()).toHaveLength(0);
  // ← replaces card 2 (turned down for this clip).
  await page.keyboard.press("2");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => slotSound(page, 1)).not.toBe(first[1]);
  expect(await slotSound(page, 0)).toBe(first[0]);
  expect(await rejected()).toEqual([expect.any(String)]);
  // → keeps card 1.
  await page.keyboard.press("1");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("sp-kept")).toHaveCount(1);
  expect((await approved(page)).map((c) => c.soundName)).toEqual([first[0]]);
  // Shift+R re-rolls; this small library has no unseen fitting sound left, and the hand says so honestly.
  await page.keyboard.press("Shift+R");
  await expect(page.getByTestId("sp-note")).toContainText("You've seen them all");
  expect(await approved(page)).toHaveLength(1);
  // Leave it clean: a decision; the kept sound comes off (Ctrl+Z puts it back).
  await page.getByTestId("sfx-leave-clean").click();
  await expect(page.getByTestId("sfx-clean")).toBeVisible();
  expect(await approved(page)).toHaveLength(0);
  await page.locator("body").focus();
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("sp-kept")).toHaveCount(1);
  // Enter = Done → next clip without a decision (this one has a kept sound and is the only funny clip: it stays).
  const sel = await state<string>(page, "s.sel[0]");
  await page.getByTestId("sp").focus();
  await page.keyboard.press("Enter");
  expect(await state<string>(page, "s.sel[0]")).toBe(sel);
});

test("Swipe Picks: a protected clip gets no comedy cards; the List view is one click away", async ({ page }) => {
  await openSpoken(page);
  await addLibrary(page);
  await selectClip(page, "TALK", 1);
  await page.keyboard.press("2"); // Funny
  await page.keyboard.press("5"); // Cinematic
  await page.keyboard.press("g");
  await expect(page.getByTestId("sfx-guarded")).toContainText("Cinematic");
  const comedy = ["Boing Cartoon 01", "Boing Cartoon 02", "Bonk", "Sad Trombone", "Womp Womp", "Record Scratch", "Crowd Gasp", "Huh Question", "Freeze Frame Stop"];
  for (const n of await names(page)) expect(comedy).not.toContain(n);
  await page.getByTestId("sp-view-list").click();
  await expect(page.getByRole("heading", { name: "SFX Board", exact: true })).toBeVisible();
  await expect(page.getByTestId("sfx-clip")).toBeVisible();
  await page.getByTestId("sp-view-swipe").click();
  await expect(page.getByTestId("sp")).toBeVisible();
});

test("Swipe Picks: the kept sound is the only marker in the Premiere XML; replaced cards never go out", async ({ page }) => {
  await openHand(page);
  const keepName = (await slotSound(page, 1))!;
  await page.locator('[data-slot="0"]').getByTestId("sp-replace").click();
  await page.locator('[data-slot="1"]').getByTestId("sp-keep").click();
  await expect(page.getByTestId("sp-kept")).toHaveAttribute("data-sound", keepName);
  const exports = () => page.evaluate(() => (window as unknown as { __ff: { exports: Record<string, string> } }).__ff.exports);
  await page.keyboard.press("Control+e");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  const xml = Object.entries(await exports()).filter(([k]) => k.endsWith(".xml")).pop()![1];
  expect(xml.match(/SFX: [^<]*/g)).toEqual([`SFX: ${keepName}`]);
});

test("Swipe Picks with Reduce motion and touch: a finger swipe keeps, cards swap without flying", async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, reducedMotion: "reduce", viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const urls = watchRequests(page);
  await openHand(page);
  const s0 = await slotSound(page, 0);
  const card = page.locator('[data-slot="0"]');
  const b = (await card.boundingBox())!;
  // Touch: pointer events with pointerType "touch", same thresholds as clip swipes.
  await card.dispatchEvent("pointerdown", { pointerId: 7, pointerType: "touch", isPrimary: true, button: 0, clientX: b.x + 20, clientY: b.y + 30 });
  for (let i = 1; i <= 5; i++) await card.dispatchEvent("pointermove", { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: b.x + 20 + (b.width * 0.7 * i) / 5, clientY: b.y + 30 });
  await card.dispatchEvent("pointerup", { pointerId: 7, pointerType: "touch", isPrimary: true, button: 0, clientX: b.x + 20 + b.width * 0.7, clientY: b.y + 30 });
  await expect(page.getByTestId("sp-kept")).toHaveAttribute("data-sound", s0!);
  expect((await approved(page)).map((c) => c.soundName)).toEqual([s0]);
  await expect(page.getByTestId("sp")).toHaveClass(/reduce/);
  expect(offsite(urls)).toEqual([]);
  await ctx.close();
});

test("Swipe Picks: changing the Moment re-deals the cards that aren't kept, is remembered, and Ctrl+Z puts it back", async ({ page }) => {
  await openHand(page);
  const chip = page.getByTestId("sp-moment");
  const detected = (await chip.textContent())!.replace(/^Moment: /, "").replace(/ ▾$/, "").trim();
  // Keep one card first: it must survive the change of moment.
  await page.getByTestId("sp-keep").first().click();
  await expect(page.getByTestId("sp-kept")).toHaveCount(1);
  const kept = await page.getByTestId("sp-kept").getAttribute("data-sound");
  await chip.click();
  await expect(page.getByTestId("sp-moment-menu")).toBeVisible();
  const pick = detected.startsWith("Hype") ? "fail" : "hype";
  await page.getByTestId(`sp-moment-${pick}`).click();
  await expect(chip).toContainText(pick === "hype" ? "Hype / win" : "Fail");
  await expect(chip).toContainText("(yours)");
  await expect(page.getByTestId("sp-kept")).toHaveAttribute("data-sound", kept!);
  expect(await state<string>(page, "p.sfx.picks[s.sel[0]].intent")).toBe(pick);
  expect(await approved(page)).toHaveLength(1);
  // A Hype / win moment never gets a Fail sound.
  if (pick === "hype") for (const c of await page.getByTestId("sp-card").all()) await expect(c.locator(".chip").first()).not.toHaveText("Fail / letdown");
  // One Ctrl+Z: the detected moment again, the kept card still kept.
  await page.keyboard.press("Control+z");
  await expect(chip).toContainText(detected);
  await expect(chip).not.toContainText("(yours)");
  await expect(page.getByTestId("sp-kept")).toHaveCount(1);
});

test("Swipe Picks settings: own directions, strictness, Big cards; reset puts the defaults back", async ({ page }) => {
  await openHand(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  const set = page.getByTestId("sp-settings");
  await expect(set).toBeVisible();
  // Following the 2.4 clip directions by default: right keeps, left replaces.
  await expect(set.getByTestId("sp-set-dir-right")).toHaveText("Keep");
  await expect(set.getByTestId("sp-set-dir-left")).toHaveText("Replace this one");
  // Own directions: swipe right now replaces.
  await set.getByTestId("sp-set-follow").uncheck();
  await set.getByTestId("sp-set-dir-right").selectOption("replace");
  await set.getByTestId("sp-set-dir-left").selectOption("keep");
  await set.getByTestId("sp-set-strict-strict").click();
  await expect(set.getByTestId("sp-set-strict-strict")).toHaveAttribute("aria-checked", "true");
  // An emptied palette row is refused with a plain message.
  await set.getByTestId("sp-pal-tense-suspense").click();
  await expect(set.getByTestId("sp-pal-msg")).toContainText("needs at least one kind of sound");
  await expect(set.getByTestId("sp-pal-tense-suspense")).toBeChecked();
  await page.keyboard.press("Escape");
  const saved = await page.evaluate(() => (window as unknown as { __ffApp: { getState(): { settings: { sfxBoard: { picks: { followSwipe: boolean; dirs: { right: string }; threshold: number } } } } } }).__ffApp.getState().settings.sfxBoard.picks);
  expect(saved).toMatchObject({ followSwipe: false, dirs: { right: "replace" }, threshold: 60 });
  // Strict is saved; back to Normal for the swipes below.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await set.getByTestId("sp-set-strict-normal").click();
  await page.keyboard.press("Escape");
  // The override works on the cards: → now replaces (nothing approved), ← keeps.
  await expect(page.getByTestId("sp-card").first()).toBeVisible();
  const before = await page.getByTestId("sp-card").first().getAttribute("data-sound");
  await page.getByTestId("sp").focus();
  await page.keyboard.press("1");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => names(page)).not.toContain(before);
  expect(await approved(page)).toHaveLength(0);
  const slot = Number(await page.getByTestId("sp-card").first().getAttribute("data-slot"));
  await page.keyboard.press(String(slot + 1));
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await approved(page)).length).toBe(1);
  // Big cards: the hand opens over the editor; ✕ closes it and nothing changes.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await set.getByTestId("sp-set-size-big").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sp-overlay")).toBeVisible();
  await page.getByTestId("sp-close").click();
  await expect(page.getByTestId("sp-overlay")).toHaveCount(0);
  await page.getByTestId("sp-open-big").click();
  await expect(page.getByTestId("sp-overlay")).toBeVisible();
  await page.keyboard.press("Escape");
  // Reset to defaults.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await set.getByTestId("sp-set-reset").click();
  await set.getByTestId("sp-set-reset-yes").click();
  await expect(set.getByTestId("sp-set-follow")).toBeChecked();
  await expect(set.getByTestId("sp-set-strict-normal")).toHaveAttribute("aria-checked", "true");
  await expect(set.getByTestId("sp-set-size-inspector")).toHaveAttribute("aria-checked", "true");
});

test("Swipe Picks: panel keys are rebindable and never steal editor keys; a missing sound file is swapped out", async ({ page }) => {
  await openHand(page);
  // Rebind re-roll to Shift+X under Settings → Keyboard → SFX Board · Swipe Picks.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "Keyboard" }).click();
  await expect(page.getByTestId("settings-dialog").getByText("SFX Board · Swipe Picks", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Change shortcut for Re-roll every card that isn't kept" }).click();
  await page.keyboard.press("Shift+X");
  await page.keyboard.press("Escape");
  const rerolls = () => state<number>(page, "(p.sfx && p.sfx.picks && p.sfx.picks[s.sel[0]] && p.sfx.picks[s.sel[0]].hand ? p.sfx.picks[s.sel[0]].hand.rerolls : 0)");
  await page.getByTestId("sp").focus();
  await page.keyboard.press("Shift+R");
  expect(await rerolls()).toBe(0);
  await page.keyboard.press("Shift+X");
  await expect.poll(rerolls).toBe(1);
  // A sound whose file can't be played: the card goes, a note says why, and it isn't dealt again.
  await page.evaluate(() => {
    URL.createObjectURL = () => "mock-media/no-such-sound.wav";
  });
  const gone = await slotSound(page, 0);
  await page.getByTestId("sp-card").first().getByTestId("sp-preview").click();
  await expect(page.getByTestId("sp-broken")).toContainText(gone!);
  await expect.poll(() => names(page)).not.toContain(gone);
  expect(await approved(page)).toHaveLength(0);
});

test("Swipe Picks: an offline library and fewer than 3 fitting sounds say so plainly (never padded)", async ({ page }) => {
  await openHand(page);
  // Strict: fewer cards fit; whatever is shown is all that fits, with the message when it's under 3.
  await page.evaluate(() => {
    const a = (window as unknown as { __ffApp: { getState(): { settings: { sfxBoard?: { picks?: object } } }; setState(x: object): void } }).__ffApp;
    const st = a.getState().settings;
    a.setState({ settings: { ...st, sfxBoard: { ...(st.sfxBoard ?? {}), picks: { ...(st.sfxBoard?.picks ?? {}), threshold: 75 } } } });
  });
  const n = await page.getByTestId("sp-card").count();
  if (n === 0) await expect(page.getByTestId("sp-none").or(page.getByTestId("sp-empty").first())).toBeVisible();
  else if (n < 3) await expect(page.getByTestId("sp-fewer")).toContainText(`Only ${n} sound`);
  // Offline library.
  await page.evaluate(() => {
    const s = (window as unknown as { __ffSfx: { getState(): { lib: { folders: object[] }; sounds: object[] }; setState(x: object): void } }).__ffSfx;
    const st = s.getState();
    s.setState({ lib: { ...st.lib, folders: st.lib.folders.map((f) => ({ ...f, offline: true })) }, sounds: st.sounds.map((x) => ({ ...x, offline: true })) });
  });
  await expect(page.getByTestId("sfx-offline")).toContainText("Your sound folder is offline");
  await expect(page.getByTestId("sp-card")).toHaveCount(0);
});

test("Swipe Picks timings: hand ≤ 1 s after opening, cached preview starts ≤ 150 ms, the keep animation holds 60 fps", async ({ page }) => {
  // Each audio element's start is stamped when it really starts playing.
  await page.addInitScript(() => {
    const w = window as unknown as { __spPlaying: number[] };
    w.__spPlaying = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      this.addEventListener("playing", () => w.__spPlaying.push(performance.now()), { once: true });
      return play.call(this);
    };
  });
  await openSpoken(page);
  await addLibrary(page);
  await selectClip(page, "TALK", 0);
  await page.keyboard.press("2");
  const t0 = await page.evaluate(() => performance.now());
  await page.keyboard.press("g");
  await page.getByTestId("sp-card").first().waitFor();
  const handMs = (await page.evaluate(() => performance.now())) - t0;

  // "Sound alone" twice: the second start is the cached one.
  await page.getByTestId("sp").focus();
  await page.keyboard.press("1");
  const playing = () => page.evaluate(() => (window as unknown as { __spPlaying: number[] }).__spPlaying.length);
  const previewOnce = async () => {
    const n = await playing();
    const t = await page.evaluate(() => performance.now());
    await page.keyboard.press("Alt+p");
    await expect.poll(playing).toBeGreaterThan(n);
    return (await page.evaluate(() => (window as unknown as { __spPlaying: number[] }).__spPlaying.at(-1)!)) - t;
  };
  await previewOnce();
  const previewMs = await previewOnce();

  // Frame gaps while a kept card flies out.
  await page.evaluate(() => {
    const w = window as unknown as { __spFrames: number[] };
    w.__spFrames = [];
    let last = performance.now();
    const end = last + 600;
    const tick = (t: number) => {
      w.__spFrames.push(t - last);
      last = t;
      if (t < end) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(700);
  const frames = (await page.evaluate(() => (window as unknown as { __spFrames: number[] }).__spFrames)).slice(1).sort((a, b) => a - b);
  const median = frames[Math.floor(frames.length / 2)];
  const fps = Math.round(1000 / median);
  await expect(page.getByTestId("sp-kept")).toHaveCount(1);
  test.info().annotations.push({ type: "timings", description: `hand ${Math.round(handMs)} ms · cached preview ${Math.round(previewMs)} ms · keep animation ${fps} fps (median frame ${median.toFixed(1)} ms, ${frames.length} frames)` });
  console.log(`Swipe Picks timings: hand ${Math.round(handMs)} ms · cached preview ${Math.round(previewMs)} ms · keep animation ${fps} fps`);
  expect(handMs).toBeLessThanOrEqual(1000);
  expect(previewMs).toBeLessThanOrEqual(150);
  expect(fps).toBeGreaterThanOrEqual(55);
});
