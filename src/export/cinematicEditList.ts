/**
 * Cinematic Open's edit list (§B9): one row per shot and card, for rebuilding the intro by hand in any editor.
 * Saved as .md (readable) and .csv (a spreadsheet) side by side.
 */
import { actAt } from "../cinematic/assemble";
import { timecode, type Project } from "../edit/model";
import { CARD_NAME, planIntro } from "../cinematic/exportPlan";
import { ROLE_NAME, type IntroVersion } from "../cinematic/types";
import { msToF } from "../cinematic/exportPlan";

export interface EditRow {
  n: number;
  slot: string;
  act: string;
  role: string;
  file: string;
  srcIn: string;
  srcOut: string;
  seqIn: string;
  seqOut: string;
  speed: string;
  transition: string;
  grade: string;
  effects: string;
  why: string;
}

export function editRows(p: Project, v: IntroVersion, offline: ReadonlySet<string> = new Set()): { rows: EditRow[]; offline: string[] } {
  const built = v.built;
  if (!built) return { rows: [], offline: [] };
  const plan = planIntro(p, built, offline);
  const rows: EditRow[] = plan.shots.map((s, i) => ({
    n: i + 1,
    slot: s.slot.id,
    act: actAt(built, s.slot.act)?.name ?? "",
    role: s.slot.role ? ROLE_NAME[s.slot.role] : "",
    file: s.media.path,
    srcIn: timecode(s.inF, s.media.fps),
    srcOut: timecode(s.outF, s.media.fps),
    seqIn: timecode(s.seqIn, plan.fps),
    seqOut: timecode(s.seqOut, plan.fps),
    speed: s.speed === 1 ? "100%" : `${Math.round(s.speed * 100)}%`,
    transition: s.slot.transitionIn,
    grade: s.slot.grade,
    effects: [s.slot.move === "push" ? "push in 100→106 %" : "", s.slot.flags.includes("hud") ? "has the game HUD" : ""].filter(Boolean).join("; "),
    why: s.slot.why,
  }));
  for (const c of built.cards)
    rows.push({ n: rows.length + 1, slot: c.slotId ?? "", act: actAt(built, c.act)?.name ?? "", role: "card", file: CARD_NAME[c.kind] ?? c.kind, srcIn: "", srcOut: "", seqIn: timecode(msToF(c.startMs, plan.fps), plan.fps), seqOut: timecode(msToF(c.endMs, plan.fps), plan.fps), speed: "", transition: "", grade: "", effects: c.slotId ? "over the shot" : "on its own", why: "" });
  return { rows, offline: plan.offline };
}

const COLS: (keyof EditRow)[] = ["n", "slot", "act", "role", "file", "srcIn", "srcOut", "seqIn", "seqOut", "speed", "transition", "grade", "effects", "why"];
const HEAD = ["#", "Slot", "Act", "Role", "Source file", "Source in", "Source out", "Sequence in", "Sequence out", "Speed", "Transition in", "Grade", "Effects", "Why"];
const csvCell = (s: string | number) => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));

export function editListCsv(p: Project, v: IntroVersion, offline?: ReadonlySet<string>): string {
  const { rows } = editRows(p, v, offline);
  return [HEAD.join(","), ...rows.map((r) => COLS.map((c) => csvCell(r[c])).join(","))].join("\r\n") + "\r\n";
}

export function editListMd(p: Project, v: IntroVersion, offline?: ReadonlySet<string>): string {
  const { rows, offline: left } = editRows(p, v, offline);
  const md = (s: string | number) => String(s).replace(/\|/g, "\\|");
  return [
    `# Cinematic Open – ${v.name}`,
    "",
    `${p.name || "Untitled"} · ${((v.built?.lengthMs ?? 0) / 1000).toFixed(1)} s · ${rows.filter((r) => r.role !== "card").length} shots`,
    ...(v.music ? [`Music: ${v.music.name} (from ${((v.music.fix.offsetMs ?? 0) / 1000).toFixed(1)} s)`] : ["Music: none chosen"]),
    ...(left.length ? [`Left out (offline): ${left.join(", ")}`] : []),
    "",
    `| ${HEAD.join(" | ")} |`,
    `| ${HEAD.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${COLS.map((c) => md(r[c])).join(" | ")} |`),
    "",
  ].join("\n");
}
