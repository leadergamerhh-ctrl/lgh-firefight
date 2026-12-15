import { describe, expect, it } from "vitest";
import { allClips, applyAuto } from "./ops";
import { parseProject, ProjectError, relativePath, resolveRelative, serialise, VERSION } from "./projectfile";
import { projectWith, seg } from "./testkit";

describe("project file", () => {
  it("round-trips through JSON", () => {
    const p = applyAuto(projectWith([seg(0, 5000, "DOWNTIME"), seg(5000, 9000, "FIGHT")]));
    const q = parseProject(serialise(p, "E:\\VIDEO DIRECTOR\\Projects\\a.firefight"));
    expect(allClips(q).map((c) => c.id)).toEqual(allClips(p).map((c) => c.id));
    expect(q.cutPile.length).toBe(1);
    expect(q.version).toBe(VERSION);
  });

  it("stores relative paths and resolves them back", () => {
    expect(relativePath("E:\\VIDEO DIRECTOR\\Projects\\a.firefight", "E:\\VIDEO DIRECTOR\\Recordings\\x.mkv")).toBe("..\\Recordings\\x.mkv");
    expect(relativePath("E:\\P\\a.firefight", "D:\\R\\x.mkv")).toBeNull();
    expect(resolveRelative("F:\\Moved\\Projects\\a.firefight", "..\\Recordings\\x.mkv")).toBe("F:\\Moved\\Recordings\\x.mkv");
  });

  it("migrates version 1 files and refuses newer or foreign ones", () => {
    const p = projectWith([seg(0, 5000, "TALK")]);
    const v1 = JSON.parse(serialise(p, null));
    v1.version = 1;
    delete v1.tags;
    const q = parseProject(JSON.stringify(v1));
    // 8 default tags + Emotional (added in format 5 for SFX Board's protected tags).
    expect(q.tags.length).toBe(9);
    expect(() => parseProject(JSON.stringify({ ...v1, version: 99 }))).toThrow(/newer Eclipse Slash/);
    expect(() => parseProject("{}")).toThrow(ProjectError);
    expect(() => parseProject("nope")).toThrow(/isn't an Eclipse Slash project/);
  });

  it("format 4 → 5 adds only the Emotional tag; Hayden's own tags and everything else stay as they were", () => {
    const p = projectWith([seg(0, 5000, "TALK")]);
    const v4 = JSON.parse(serialise(p, null));
    v4.version = 4;
    v4.tags = [
      { id: 1, name: "★ Select", color: "#e8b84a" },
      { id: 2, name: "Laughs", color: "#f472b6" },
      { id: 9, name: "Mine", color: "#22c55e" },
    ];
    const q = parseProject(JSON.stringify(v4));
    expect(q.version).toBe(5);
    expect(q.tags.slice(0, 3)).toEqual(v4.tags);
    expect(q.tags[3]).toMatchObject({ id: 10, name: "Emotional" });
    expect(q.sfx).toBeUndefined();
    const was = parseProject(JSON.stringify({ ...v4, version: 5 }));
    expect({ ...q, tags: [] }).toEqual({ ...was, tags: [] });
    // A project that already has an Emotional tag (any case) gets no second one.
    const own = parseProject(JSON.stringify({ ...v4, tags: [{ id: 3, name: "emotional", color: "#38bdf8" }] }));
    expect(own.tags.map((t) => t.name)).toEqual(["emotional"]);
  });
});
