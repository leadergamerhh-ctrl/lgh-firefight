/** The release job's manifest (scripts/release-manifest.mjs): what the installed app reads to find and verify updates. */
import { readFileSync } from "node:fs";
import { builtFrom, checkVersion, manifest, NO_NOTES, releaseBody, whatsNew } from "../scripts/release-manifest.mjs";

const FIX = "src-tauri/tests/fixtures/update";
const sig = readFileSync(`${FIX}/payload.bin.sig`, "utf8");
const fixture = () => manifest({ version: "2.0.0", installer: "Firefight_2.0.0_x64-setup.exe", signature: sig, notes: "• Updates install themselves\n• Faster Callout", date: "2026-12-10T00:00:00Z" });

describe("release manifest", () => {
  it("matches the manifest the Rust updater test serves (same shape the real updater parses)", () => {
    const want = JSON.parse(readFileSync(`${FIX}/latest.json`, "utf8"));
    expect(fixture()).toEqual(want);
  });

  it("points both Windows keys at the signed installer in the public repo", () => {
    const m = fixture();
    const url = "https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/download/v2.0.0/Firefight_2.0.0_x64-setup.exe";
    expect(m.platforms["windows-x86_64-nsis"]).toEqual({ signature: sig.trim(), url });
    expect(m.platforms["windows-x86_64"]).toEqual({ signature: sig.trim(), url });
  });

  it("refuses a signature not bound to this version, a wrong installer, or a non-plain version", () => {
    expect(() => manifest({ version: "2.0.1", installer: "Firefight_2.0.1_x64-setup.exe", signature: sig, notes: "", date: "" })).toThrow(/bound to this version/);
    expect(() => manifest({ version: "2.0.0", installer: "Firefight_2.0.1_x64-setup.exe", signature: sig, notes: "", date: "" })).toThrow(/not version/);
    expect(() => manifest({ version: "2.0.0", installer: "evil.exe", signature: sig, notes: "", date: "" })).toThrow(/installer name/);
    expect(() => manifest({ version: "2.0.0", installer: "Firefight_2.0.0_x64-setup.exe", signature: "bm90IGEgc2ln", notes: "", date: "" })).toThrow();
    expect(() => checkVersion("1.1")).toThrow();
    expect(() => checkVersion("1.1.4-beta")).toThrow();
    expect(checkVersion("1.1.15")).toBe("1.1.15");
  });

  it("collects plain-English What's new lines, oldest first, without repeats", () => {
    const notes = whatsNew([
      "Callout: faster\n\nWhat's new: Callout writes down words faster.\nCo-Authored-By: x",
      "Fix\n\nwhat’s new: - Swipe cards show captions.\nWhat's new: Callout writes down words faster.",
      "CI only",
    ]);
    expect(notes).toBe("• Callout writes down words faster.\n• Swipe cards show captions.");
    expect(whatsNew(["CI only", ""])).toBe(NO_NOTES);
    const many = whatsNew(Array.from({ length: 20 }, (_, i) => `What's new: thing ${i}`));
    expect(many.split("\n")).toHaveLength(16);
    expect(many).toMatch(/…and 5 more$/);
  });

  it("remembers which commit a release was built from, so the next one lists only what's new since", () => {
    const body = releaseBody("• A", "0d60685eb67ef0ae4d59301f1fe95c81505b58fe");
    expect(body.startsWith("• A\n")).toBe(true);
    expect(builtFrom(body)).toBe("0d60685eb67ef0ae4d59301f1fe95c81505b58fe");
    expect(builtFrom("no marker")).toBeNull();
    expect(builtFrom(null)).toBeNull();
  });
});
