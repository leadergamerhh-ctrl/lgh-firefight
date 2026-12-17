import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { customOf, fillerList } from "./migrate";
import { DEFAULT_CUSTOM, BUILT_IN_WORKSPACES, type Custom } from "./schema";
import { exportSettings, importSettings, readSettingsFile, SECTIONS, SettingsFileError } from "./backup";
import { applyTemplate, exportName, freeFileName, freshProject, offTracks, orderDeck, templateFrom, withDetection } from "./apply";
import { accentSet, accentWarnings, applyAccent, contrastRatio, LIVE } from "../theme/accent";
import { T } from "../theme/tokens";
import { newProject } from "../edit/projectfile";
import { addTrack } from "../tracks/ops";
import { DEFAULT_SETTINGS } from "../analysis/presets";
import { wantFiller, DEFAULT_CLEANUP } from "../callout/core";
import { defaultKeymap } from "../state/keys";
import type { AppSettings } from "../backend/types";

const mine = (patch: Partial<Custom>): Custom => ({ ...DEFAULT_CUSTOM, ...patch });

describe("Make it yours: the settings schema", () => {
  it("no custom section, or a damaged one, reads as the app's defaults", () => {
    expect(customOf(undefined)).toEqual(DEFAULT_CUSTOM);
    expect(customOf("nonsense")).toEqual(DEFAULT_CUSTOM);
    const c = customOf({ look: { accent: "red", transcriptPx: 999 }, swipe: { card: "xl", speed: 7 }, workspaces: [{ id: 3 }], defaults: { backups: -4 } });
    expect(c.look.accent).toBeNull();
    expect(c.look.transcriptPx).toBe(24);
    expect(c.swipe).toEqual(DEFAULT_CUSTOM.swipe);
    expect(c.workspaces).toEqual(BUILT_IN_WORKSPACES);
    expect(c.defaults.backups).toBe(3);
  });

  it("any JSON at all reads without throwing and gives a complete, valid object (property)", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (j) => {
        const c = customOf(j);
        expect(c.workspaces.length).toBeGreaterThanOrEqual(4);
        expect([1, 5, 15, 30, 60]).toContain(c.defaults.autosaveSec);
        expect(c.defaults.backups).toBeGreaterThanOrEqual(3);
        return customOf(JSON.parse(JSON.stringify(c))).look.transcriptPx === c.look.transcriptPx;
      }),
      { numRuns: 300 },
    );
  });

  it("round-trips every section through save and reload", () => {
    const c: Custom = mine({
      workspaces: [...BUILT_IN_WORKSPACES, { id: "w5", name: "Review", bin: 300, insp: 600, tl: 410, tab: "callout" }],
      look: { accent: "#4FC3FF", transcriptPx: 18, clipThumbs: false, clipText: false },
      labels: { FIGHT: { name: "BATTLE", color: "#FF0000" }, TALK: { name: "CHAT" } },
      detection: [{ id: "d1", name: "Warzone", s: { ...withDetection(DEFAULT_SETTINGS, { id: "x", name: "x", s: { ...DEFAULT_SETTINGS, mergeMs: 15000 } }), calibratedDb: undefined, preset: undefined } as never }],
      cleanup: [{ id: "c1", name: "Tight", opts: { ...DEFAULT_CLEANUP, scope: undefined, pauseMs: 600, extra: ["bruh"] } as never }],
      fillers: ["bruh", "literally"],
      swipe: { up: 2, dirs: { right: "cut", left: "keep", up: 2, down: "star" }, card: "l", speed: 1.5, deck: "talk", order: "longest" },
      tracks: { template: "t1", roleColours: { mic: "#00FF00" }, syncLock: false },
      templates: [{ id: "t1", name: "Music + SFX", tracks: [{ kind: "free", name: "Music", colour: "#4ade80", syncLock: true, volumeDb: -6 }] }],
      exports: [{ id: "e1", name: "Phone", pattern: "{project}_{date}", folder: "C:\\Exports", files: { xml: true, edl: false, csv: true, srt: true, txt: false, mp4: true }, stereo: "mono", skipEmpty: true, off: ["Party"], height: 480 }],
      defaultExport: "e1",
      // 2.3: a tag's chosen quick key travels with the default tags.
      // 2.4: auto-analyse off survives the round trip.
      defaults: { autosaveSec: 15, backups: 40, targetMin: 8, tags: [{ id: 1, name: "Hype", color: "#ff0000" }, { id: 2, name: "Clutch", color: "#00ff00", key: 4 }], autoAnalyse: false },
    });
    const back = customOf(JSON.parse(JSON.stringify(c)));
    expect(back.look).toEqual(c.look);
    expect(back.labels).toEqual(c.labels);
    expect(back.workspaces).toEqual(c.workspaces);
    expect(back.swipe).toEqual(c.swipe);
    expect(back.tracks).toEqual(c.tracks);
    expect(back.templates).toEqual(c.templates);
    expect(back.exports).toEqual(c.exports);
    expect(back.defaultExport).toBe("e1");
    expect(back.defaults).toEqual(c.defaults);
    expect(back.fillers).toEqual(["bruh", "literally"]);
    expect(back.cleanup[0]!.opts.pauseMs).toBe(600);
    expect(back.cleanup[0]!.opts.extra).toEqual(["bruh"]);
    expect(back.detection[0]!.s.mergeMs).toBe(15000);
    // A damaged quick key is dropped (the tag then follows its place in the list); the tag itself is kept.
    const bad = customOf({ defaults: { tags: [{ id: 1, name: "Hype", color: "#ff0000", key: 99 }, { id: 2, name: "X", color: "#ff0000", key: "1" }] } });
    // Older settings files (no autoAnalyse) keep analysing as before; only an explicit false turns it off.
    expect(customOf({ defaults: {} }).defaults.autoAnalyse).toBe(true);
    expect(customOf({ defaults: { autoAnalyse: "no" } }).defaults.autoAnalyse).toBe(true);
    expect(bad.defaults.tags).toEqual([{ id: 1, name: "Hype", color: "#ff0000" }, { id: 2, name: "X", color: "#ff0000" }]);
  });

  it("2.4 swipe directions: a 2.2/2.3 file keeps its ↑; damaged directions fall back; ↑ stays readable by older versions", () => {
    expect(customOf({ swipe: { up: 3 } }).swipe.dirs).toEqual({ right: "keep", left: "cut", up: 3, down: "later" });
    expect(customOf({}).swipe.dirs).toEqual({ right: "keep", left: "cut", up: "star", down: "later" });
    const c = customOf({ swipe: { up: "star", dirs: { right: "later", left: "bin it", up: 0, down: 4 } } });
    expect(c.swipe.dirs).toEqual({ right: "later", left: "cut", up: "star", down: 4 });
    expect(customOf({ swipe: { dirs: { up: 5 } } }).swipe.up).toBe(5);
    expect(customOf({ swipe: { up: 5, dirs: { up: "cut" } } }).swipe.up).toBe(5);
  });

  it("built-in workspaces always exist and keep their names; a dangling template or export id is dropped", () => {
    const c = customOf({ workspaces: [{ id: "editing", name: "Hacked", bin: 500, insp: 300, tl: 300, tab: "inspector" }], tracks: { template: "gone" }, defaultExport: "gone" });
    expect(c.workspaces.map((w) => w.name)).toEqual(["Editing", "Swipe", "Callout", "Big timeline"]);
    expect(c.workspaces[0]!.bin).toBe(500);
    expect(c.tracks.template).toBeNull();
    expect(c.defaultExport).toBeNull();
  });

  it("filler words are single clean words, no repeats", () => {
    expect(fillerList(["  Bruh ", "bruh", "you know", "ok!", 5, ""])).toEqual(["bruh", "youknow", "ok"]);
  });
});

describe("Backup & move", () => {
  const base: AppSettings = {
    uiScale: 1.2,
    reduceMotion: true,
    keymap: { ...defaultKeymap(), play: ["P"] },
    recent: ["C:\\secret\\project.eclipse"],
    cacheCapGb: 80,
    cinematic: { musicFolder: "D:\\Music", tagline: "LGH STUDIOS", styles: [] },
    custom: mine({ look: { ...DEFAULT_CUSTOM.look, accent: "#FF5FB4" }, fillers: ["bruh"] }),
  };

  it("exports every section, without the recent projects or this PC's music folder", () => {
    const text = exportSettings(base, "2.2.0", 1);
    const f = readSettingsFile(text);
    expect(f.sections).toEqual(SECTIONS.map((s) => s.id));
    expect(text).not.toContain("secret");
    expect(text).not.toContain("D:\\\\Music");
    expect(f.settings.uiScale).toBe(1.2);
    expect(f.settings.custom?.look.accent).toBe("#FF5FB4");
  });

  it("imports only the chosen sections, and checks what it brings in", () => {
    const file = readSettingsFile(exportSettings(base, "2.2.0"));
    const empty: AppSettings = { recent: ["mine.eclipse"], cinematic: { musicFolder: "E:\\Songs" } };
    const onlyLook = importSettings(empty, file, ["look"]);
    expect(onlyLook.uiScale).toBe(1.2);
    expect(onlyLook.custom?.look.accent).toBe("#FF5FB4");
    expect(onlyLook.keymap).toBeUndefined();
    expect(onlyLook.custom?.fillers).toEqual([]);
    expect(onlyLook.recent).toEqual(["mine.eclipse"]);
    const all = importSettings(empty, file, SECTIONS.map((s) => s.id));
    expect(all.keymap?.play).toEqual(["P"]);
    expect(all.custom?.fillers).toEqual(["bruh"]);
    expect(all.cinematic?.musicFolder).toBe("E:\\Songs");
    expect(all.cinematic?.tagline).toBe("LGH STUDIOS");
    // A tampered file can't push values out of range.
    const bad = readSettingsFile(JSON.stringify({ kind: "eclipse-slash-settings", v: 1, sections: ["look"], settings: { uiScale: 40, custom: { look: { accent: "javascript:" } } } }));
    const r = importSettings(empty, bad, ["look"]);
    expect(r.uiScale).toBe(1.5);
    expect(r.custom?.look.accent).toBeNull();
  });

  it("refuses files that aren't settings files", () => {
    expect(() => readSettingsFile("{")).toThrow(SettingsFileError);
    expect(() => readSettingsFile(JSON.stringify({ kind: "lgh-firefight-project" }))).toThrow(SettingsFileError);
  });
});

describe("Accent colour", () => {
  it("Corona Gold is the default and passes; a dark accent gets a plain warning", () => {
    expect(accentWarnings(T.gold)).toEqual([]);
    expect(accentWarnings("#202020").join(" ")).toMatch(/Too dark/);
    expect(accentWarnings("#3050A0").join(" ")).toMatch(/hard to read|Too dark/);
  });

  it("text on the accent is black or white, whichever reads better", () => {
    expect(accentSet("#FFB940").onGold).toBe("#000000");
    expect(accentSet("#3A1B8C").onGold).toBe("#FFFFFF");
    fc.assert(fc.property(fc.integer({ min: 0, max: 0xffffff }), (n) => {
      const hex = "#" + n.toString(16).padStart(6, "0");
      const s = accentSet(hex);
      return contrastRatio(hex, s.onGold) >= 4.5 || contrastRatio(hex, s.onGold) >= Math.max(contrastRatio(hex, "#000000"), contrastRatio(hex, "#FFFFFF")) - 1e-9;
    }));
  });

  it("applies live to the canvas colours and back", () => {
    applyAccent("#4FC3FF", null);
    expect(LIVE.gold).toBe("#4FC3FF");
    applyAccent(null, null);
    expect(LIVE.gold).toBe(T.gold);
  });
});

describe("Templates, defaults and export names", () => {
  it("a track template round-trips: save the setup, start a new project from it", () => {
    let p = newProject();
    p = addTrack(p, "Music").p;
    p = addTrack(p, "SFX").p;
    const tpl = templateFrom(p, "t1", "My setup");
    expect(tpl.tracks.map((t) => t.name)).toEqual(["Music", "SFX"]);
    const q = applyTemplate(newProject(), tpl);
    expect(q.tracks!.map((t) => [t.name, t.colour, t.kind])).toEqual(p.tracks!.map((t) => [t.name, t.colour, t.kind]));
    // Applying again adds nothing (names already there).
    expect(applyTemplate(q, tpl)).toBe(q);
  });

  it("a fresh project gets Hayden's tags, target length and default template; nothing set changes nothing", () => {
    const p = newProject();
    expect(freshProject(p, DEFAULT_CUSTOM)).toBe(p);
    const tpl = { id: "t1", name: "S", tracks: [{ kind: "free" as const, name: "Music", colour: "#4ade80", syncLock: false, volumeDb: -3 }] };
    const q = freshProject(p, mine({ templates: [tpl], tracks: { ...DEFAULT_CUSTOM.tracks, template: "t1" }, defaults: { ...DEFAULT_CUSTOM.defaults, targetMin: 8, tags: [{ id: 1, name: "Hype", color: "#ff0000" }] } }));
    expect(q.tags).toEqual([{ id: 1, name: "Hype", color: "#ff0000" }]);
    expect(q.settings.targetRuntimeMs).toBe(8 * 60_000);
    expect(q.tracks![0]).toMatchObject({ name: "Music", syncLock: false, volumeDb: -3, kind: "free" });
  });

  it("2.3 New project from template: the picked template replaces the default one; 'No template' adds none", () => {
    const p = newProject();
    const a = { id: "a", name: "A", tracks: [{ kind: "free" as const, name: "Music", colour: "#4ade80", syncLock: true, volumeDb: 0 }] };
    const b = { id: "b", name: "B", tracks: [{ kind: "free" as const, name: "Voiceover", colour: "#4ade80", syncLock: true, volumeDb: 0 }] };
    const c = mine({ templates: [a, b], tracks: { ...DEFAULT_CUSTOM.tracks, template: "a" } });
    expect(freshProject(p, c).tracks!.map((t) => t.name)).toEqual(["Music"]);
    expect(freshProject(p, c, "b").tracks!.map((t) => t.name)).toEqual(["Voiceover"]);
    expect(freshProject(p, c, null)).toBe(p);
    expect(freshProject(p, c, "gone")).toBe(p);
  });

  it("export preset names fill in the pattern and never replace an earlier file", () => {
    const d = new Date(2026, 11, 16, 9, 5);
    expect(exportName({ pattern: "{project}_{date}_{time}_{preset}", name: "Phone" }, "Win: day 3", d)).toBe("Win_ day 3_2026-12-16_0905_Phone");
    const taken = new Set(["a.xml", "a (2).xml"]);
    expect(freeFileName("a", "xml", (n) => taken.has(n))).toBe("a (3).xml");
    expect(freeFileName("b", "xml", (n) => taken.has(n))).toBe("b.xml");
    const p = addTrack(newProject(), "Music").p;
    expect(offTracks(p, { ...DEFAULT_CUSTOM.exports[0]!, off: ["music"] } as never)).toEqual([p.tracks![0]!.id]);
  });

  it("detection presets keep the project's calibration; swipe order sorts by length, ties in timeline order", () => {
    const s = withDetection({ ...DEFAULT_SETTINGS, calibratedDb: 7 }, { id: "d", name: "War", s: { ...DEFAULT_SETTINGS, mergeMs: 15000 } });
    expect(s.calibratedDb).toBe(7);
    expect(s.mergeMs).toBe(15000);
    expect(s.preset).toBe("custom");
    const len: Record<string, number> = { a: 3, b: 9, c: 3, d: 1 };
    expect(orderDeck(["a", "b", "c", "d"], (id) => len[id]!, "longest")).toEqual(["b", "a", "c", "d"]);
    expect(orderDeck(["a", "b", "c", "d"], (id) => len[id]!, "shortest")).toEqual(["d", "a", "c", "b"]);
    expect(orderDeck(["a", "b"], () => 0, "timeline")).toEqual(["a", "b"]);
  });

  it("Clean up cuts Hayden's own filler words only when listed", () => {
    const w = { id: "w", text: "Bruh,", srcStartMs: 0, srcEndMs: 300, conf: 1, speaker: "mic" } as never;
    expect(wantFiller(w, DEFAULT_CLEANUP)).toBe(false);
    expect(wantFiller(w, { ...DEFAULT_CLEANUP, extra: ["bruh"] })).toBe(true);
  });
});

describe("Make it yours: Settings search and new tracks", () => {
  it("search finds sections by what's in them", async () => {
    const { matchesSearch } = await import("../ui/settings/nav");
    expect(matchesSearch("accent").map((n) => n.id)).toEqual(["app"]);
    expect(matchesSearch("filler").map((n) => n.id)).toEqual(["callout"]);
    expect(matchesSearch("obs").map((n) => n.id)).toEqual(expect.arrayContaining(["detection", "tracks"]));
    expect(matchesSearch("export preset").map((n) => n.id)).toContain("exports");
    expect(matchesSearch("zzzz")).toEqual([]);
  });
  it("new free tracks follow the default sync lock", async () => {
    const { newTrack, NEW_TRACK } = await import("../tracks/trackTable");
    expect(newTrack("free", "Music", "#fff").syncLock).toBe(true);
    NEW_TRACK.syncLock = false;
    try {
      expect(newTrack("free", "Music", "#fff").syncLock).toBe(false);
      expect(newTrack("source", "Mic", "#fff").syncLock).toBe(false);
    } finally {
      NEW_TRACK.syncLock = true;
    }
  });
});
