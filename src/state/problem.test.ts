import { describe, expect, it, vi } from "vitest";
import { explain, problemText, rawText } from "./problem";

vi.mock("../backend", () => ({
  backend: new Proxy({}, { get: (_t, k) => (k === "cacheUrl" ? () => "" : async () => null) }),
}));

describe("problems in plain English", () => {
  it("explains the common causes and keeps the raw text for Details", () => {
    const busy = explain(new Error("The process cannot access the file because it is being used by another process. (os error 32)"));
    expect(busy.cause).toBe("That file is open in another program.");
    expect(busy.step).toContain("Close OBS");
    expect(busy.raw).toContain("os error 32");
    expect(explain("Access is denied. (os error 5)").cause).toContain("wouldn't let");
    expect(explain("There is not enough space on the disk. (os error 112)").cause).toBe("That drive is full.");
    expect(explain("The system cannot find the file specified. (os error 2)").cause).toContain("can't find");
    expect(explain("ffmpeg exited with exit code: 1: Invalid data found when processing input").cause).toContain("video tools");
    expect(explain("failed to fetch").cause).toContain("internet");
  });
  it("never shows a raw message in the sentence, and never says undefined or [object Object]", () => {
    const t = problemText("Couldn't export", new Error("boom 0x80070057"));
    expect(t).toBe("Couldn't export. Something went wrong. Try again. If it keeps happening, open Details and use Copy details.");
    expect(t).not.toContain("0x8007");
    expect(rawText({ code: 7 })).toBe('{"code":7}');
    expect(rawText(undefined)).toBe("");
    expect(rawText(null)).toBe("");
    expect(explain(undefined).raw).toBe("Unknown error");
  });
  it("doesn't double the full stop", () => {
    expect(problemText("Couldn't save.", "x").startsWith("Couldn't save. ")).toBe(true);
    expect(problemText("Couldn't save:", "x").startsWith("Couldn't save. ")).toBe(true);
  });
});

describe("reportProblem", () => {
  it("shows a plain toast with a Details action that opens the raw text", async () => {
    const { reportProblem, useApp } = await import("./store");
    reportProblem("Couldn't save your project.", new Error("os error 32: file in use"));
    const t = useApp.getState().toasts.at(-1)!;
    expect(t.text).toMatch(/^Couldn't save your project\./);
    expect(t.text).not.toMatch(/os error/);
    expect(t.actions?.map((a) => a.label)).toContain("Details");
    t.actions!.find((a) => a.label === "Details")!.run();
    const d = useApp.getState().dialog as { kind: string; raw: string };
    expect(d.kind).toBe("details");
    expect(d.raw).toMatch(/os error 32/);
  });
});

describe("plain messages we wrote ourselves", () => {
  it("are kept as written, with no filler step", () => {
    const e = explain(new Error("Cancelled. Nothing was exported, and any earlier export in that folder is as it was."));
    expect(e.cause).toMatch(/^Cancelled\. Nothing was exported/);
    expect(e.step).toBe("");
  });
});
