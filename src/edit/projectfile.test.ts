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
    expect(q.tags.length).toBe(8);
    expect(() => parseProject(JSON.stringify({ ...v1, version: 99 }))).toThrow(/newer Eclipse Slash/);
    expect(() => parseProject("{}")).toThrow(ProjectError);
    expect(() => parseProject("nope")).toThrow(/isn't an Eclipse Slash project/);
  });
});
