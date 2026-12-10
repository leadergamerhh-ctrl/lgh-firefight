#!/usr/bin/env node
/**
 * Writes what the release job publishes to the public installers repo (DEVLOG decision 36):
 *   latest.json   the update manifest the installed app reads (version, plain-English notes, installer URL, signature)
 *   notes.md      the release page text: the same notes, plus a hidden line naming the commit it was built from, so the
 *                 next release can list only what changed since.
 *
 * "What's new" comes from `What's new:` lines in commit messages (written in plain English for Hayden). A build with
 * none says "Small fixes and improvements."
 *
 * Usage (CI): node scripts/release-manifest.mjs --version 1.1.15 --installer Eclipse-Slash_2.0.15_x64-setup.exe
 *               --sig path/to/installer.exe.sig --since <sha or ""> --head <sha> --date <ISO> --out dir
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = "leadergamerhh-ctrl/lgh-firefight-releases";
export const NO_NOTES = "Small fixes and improvements.";
const MAX_LINES = 15;
/**
 * The installer's file name. 2.0 renamed the app to Eclipse Slash, so CI publishes `Eclipse-Slash_<v>_x64-setup.exe`
 * (a hyphen, not Tauri's space, which GitHub would turn into a dot). The old `Firefight_<v>_x64-setup.exe` stays valid so
 * a rebuild of an old release still passes.
 */
export const INSTALLER_NAME = /^(Eclipse-Slash|Firefight)_\d+\.\d+\.\d+_x64-setup\.exe$/;

/** The `What's new:` lines from commit messages, oldest first, without repeats. */
export function whatsNew(messages) {
  const seen = new Set();
  const out = [];
  for (const m of messages) {
    for (const line of m.split(/\r?\n/)) {
      const hit = /^\s*what['’]s new:\s*(.+?)\s*$/i.exec(line);
      if (!hit) continue;
      const text = hit[1].replace(/^[-•*]\s*/, "");
      const key = text.toLowerCase();
      if (!text || seen.has(key)) continue;
      seen.add(key);
      out.push(text);
    }
  }
  if (!out.length) return NO_NOTES;
  const shown = out.slice(0, MAX_LINES).map((t) => `• ${t}`);
  if (out.length > MAX_LINES) shown.push(`• …and ${out.length - MAX_LINES} more`);
  return shown.join("\n");
}

/** Strict x.y.z: the updater compares versions, and Windows installers need plain numbers. */
export function checkVersion(v) {
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`not a plain x.y.z version: ${v}`);
  return v;
}

/** The update manifest. Both Windows keys point at the same signed installer (the updater tries the NSIS one first). */
export function manifest({ version, installer, signature, notes, date }) {
  checkVersion(version);
  if (!INSTALLER_NAME.test(installer)) throw new Error(`unexpected installer name: ${installer}`);
  if (!installer.includes(`_${version}_`)) throw new Error(`installer ${installer} is not version ${version}`);
  const sig = signature.trim();
  const text = Buffer.from(sig, "base64").toString("utf8");
  if (!text.startsWith("untrusted comment:") || !text.includes(`version:${version}`)) {
    throw new Error("the signature isn't a Tauri signature bound to this version (sign with --app-version)");
  }
  const url = `https://github.com/${REPO}/releases/download/v${version}/${installer}`;
  const entry = { signature: sig, url };
  return { version, notes, pub_date: date, platforms: { "windows-x86_64-nsis": entry, "windows-x86_64": entry } };
}

export function releaseBody(notes, head) {
  return `${notes}\n\n<!-- built-from: ${head} -->\n`;
}

/** The commit the previous release was built from, read back from its release page text. */
export function builtFrom(body) {
  return /<!-- built-from: ([0-9a-f]{7,40}) -->/.exec(body ?? "")?.[1] ?? null;
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0 || i + 1 >= process.argv.length) throw new Error(`missing --${name}`);
  return process.argv[i + 1];
}

function commitMessages(since, head) {
  const range = since ? `${since}..${head}` : head;
  const args = ["log", "--format=%B%x00", range];
  // First release: only the latest commit's notes (the whole history isn't "new" to anyone).
  if (!since) args.splice(1, 0, "-1");
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0");
  } catch {
    // The old commit isn't in this checkout (history rewritten or shallow): fall back to the latest commit.
    return execFileSync("git", ["log", "-1", "--format=%B", head], { encoding: "utf8" }).split("\0");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = checkVersion(arg("version"));
  const head = arg("head");
  const notes = whatsNew(commitMessages(arg("since"), head));
  const m = manifest({ version, installer: arg("installer"), signature: readFileSync(arg("sig"), "utf8"), notes, date: arg("date") });
  const out = arg("out");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "latest.json"), JSON.stringify(m, null, 2) + "\n");
  writeFileSync(join(out, "notes.md"), releaseBody(notes, head));
  console.log(`Firefight ${version}\n${notes}`);
}
