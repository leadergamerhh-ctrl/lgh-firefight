/** Screenshots of the 2.6 SFX lane into build-cache/shots. A look check, not a gate. */
import { test } from "@playwright/test";
import { openSpoken, selectClip } from "../e2e/helpers";

const OUT = "build-cache/shots";
test.setTimeout(120_000);

test("SFX lane", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openSpoken(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "SFX Board" }).click();
  await page.getByTestId("sfx-add-folder").click();
  await page.getByTestId("sfx-sound").first().waitFor();
  await page.keyboard.press("Escape");
  // Three kept sounds (two overlapping, so the lane stacks a second row), written straight into the project.
  await selectClip(page, "TALK", 0);
  await page.evaluate(() => {
    type Snd = { id: string; hash: string; path: string; name: string; durMs: number; category: string };
    const w = window as unknown as { __ffApp: { getState(): { h: { present: { seq: { items: { kind: string; clip?: { id: string; mediaKey: string; inF: number; label: string } }[] }; sfx?: { cues: object[] } } } }; setState(p: object): void }; __ffSfx: { getState(): { sounds: Snd[] } } };
    const s = w.__ffApp.getState();
    const talk = s.h.present.seq.items.filter((i) => i.clip?.label === "TALK").map((i) => i.clip!);
    const by = (n: string) => w.__ffSfx.getState().sounds.find((x) => x.name.toLowerCase().includes(n))!;
    const cue = (i: number, c: { id: string; mediaKey: string; inF: number }, snd: Snd, at: number, extra: object = {}) => ({ id: `shot${i}`, clipId: c.id, mediaKey: c.mediaKey, srcF: c.inF + at, momentType: "manual", soundId: snd.id, soundHash: snd.hash, soundPath: snd.path, soundName: snd.name, category: snd.category, gainDb: 0, soundStartMs: 0, leadMs: 0, durMs: snd.durMs, status: "approved", source: "manual", evidence: "", licence: "", createdAt: 0, decidedAt: 0, ...extra });
    const cues = [cue(1, talk[0]!, by("bonk"), 60), cue(2, talk[0]!, by("boom"), 75, { override: true }), cue(3, talk[0]!, by("whoosh"), 200)];
    const p = s.h.present;
    w.__ffApp.setState({ h: { ...s.h, present: { ...p, sfx: { ...(p.sfx ?? { protectedTags: [], funnyTag: 2, overrides: [], exportTrack: false, exportIdeas: false }), cues } } }, sel: [] });
  });
  await page.evaluate(() => {
    const a = (window as unknown as { __ffApp: { getState(): { h: { present: { sfx: { cues: { status: string; srcF: number }[] } } } }; setState(p: object): void } }).__ffApp;
    const f = Math.min(...a.getState().h.present.sfx.cues.filter((q) => q.status === "approved").map((q) => q.srcF));
    a.setState({ zoom: 40, scrollX: Math.max(0, (f / 60) * 40 - 200) });
  });
  await page.waitForTimeout(500);
  await page.locator('[data-panel="timeline"]').screenshot({ path: `${OUT}/sfxdrag-1-lane.png` });
});
