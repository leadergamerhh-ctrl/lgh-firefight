/**
 * Eclipse Slash 2.0 packaging (ECLIPSE_SLASH M5): the visible name changed; everything the installed app and the
 * updater rely on did not. These read the real config files, so a later edit can't quietly break the update path.
 */
import { readFileSync } from "node:fs";
import { INSTALLER_NAME, manifest } from "../scripts/release-manifest.mjs";

const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const hooks = readFileSync("src-tauri/windows/hooks.nsh", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");

describe("Eclipse Slash packaging", () => {
  it("shows the new name and version but keeps the identity the updater and Windows key on", () => {
    expect(conf.productName).toBe("Eclipse Slash");
    expect(conf.version).toBe("2.1.0");
    expect(conf.identifier).toBe("studio.lgh.firefight");
    expect(conf.plugins.updater.endpoints).toEqual(["https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest/download/latest.json"]);
    expect(conf.plugins.updater.pubkey).toMatch(/^dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDFDREE3Njk0MjQwMzJFNDcK/);
    expect(conf.bundle.windows.nsis.installMode).toBe("currentUser");
    expect(conf.bundle.windows.nsis.installerHooks).toBe("windows/hooks.nsh");
    expect(JSON.parse(readFileSync("package.json", "utf8")).version).toBe("2.1.0");
    expect(readFileSync("src-tauri/Cargo.toml", "utf8")).toMatch(/^version = "2\.1\.0"$/m);
  });

  it("removes the old Firefight install after installing, silently, and never deletes its data", () => {
    expect(hooks).toMatch(/!macro NSIS_HOOK_POSTINSTALL/);
    expect(hooks).toContain(String.raw`Software\Microsoft\Windows\CurrentVersion\Uninstall\Firefight`);
    expect(hooks).toMatch(/ExecWait '"\$R9\\uninstall\.exe" \/S _\?=\$R9'/);
    // The only switch that makes a Tauri uninstaller delete app data. Comments may name it; commands must not use it.
    const code = hooks.split(/\r?\n/).filter((l) => !l.trim().startsWith(";")).join("\n");
    expect(code).not.toMatch(/DELETEAPPDATA/i);
    expect(code).not.toMatch(/RMDir\s+\/r/i);
    // Never uninstalls itself.
    expect(code).toMatch(/\$\{AndIf\} \$R9 != \$INSTDIR/);
  });

  it("publishes the installer under a name the update manifest accepts", () => {
    expect(ci).toContain('$name = "Eclipse-Slash_$($env:FF_VERSION)_x64-setup.exe"');
    expect(ci).toContain("ls Eclipse-Slash_*_x64-setup.exe");
    expect(ci).toMatch(/\$v = "2\.1\.\$\{\{ github\.run_number \}\}"/);
    expect(ci).toMatch(/V: 2\.1\.\$\{\{ github\.run_number \}\}/);
    // CI's major.minor always follows package.json, so a version bump can't be forgotten in the release builds.
    const mm = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version.split(".").slice(0, 2).join(".");
    expect(ci.match(/(?:\$v = "|V: )(\d+\.\d+)\.\$\{\{ github\.run_number/g)!.map((x) => x.replace(/^(?:\$v = "|V: )/, "").replace(/\.\$.*/, ""))).toEqual([mm, mm]);
    expect(INSTALLER_NAME.test("Eclipse-Slash_2.0.31_x64-setup.exe")).toBe(true);
    expect(INSTALLER_NAME.test("Firefight_1.1.18_x64-setup.exe")).toBe(true);
    expect(INSTALLER_NAME.test("Eclipse Slash_2.0.31_x64-setup.exe")).toBe(false);
  });

  it("writes a manifest that points the updater at the renamed installer", () => {
    const sig = readFileSync("src-tauri/tests/fixtures/update/payload.bin.sig", "utf8");
    const m = manifest({ version: "2.0.0", installer: "Eclipse-Slash_2.0.0_x64-setup.exe", signature: sig, notes: "", date: "2026-12-10T00:00:00Z" });
    const url = "https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/download/v2.0.0/Eclipse-Slash_2.0.0_x64-setup.exe";
    expect(m.platforms["windows-x86_64-nsis"]?.url).toBe(url);
    expect(m.platforms["windows-x86_64"]?.url).toBe(url);
  });
});
