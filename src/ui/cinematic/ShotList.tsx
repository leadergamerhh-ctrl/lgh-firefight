/** Shot list (§B8): what to film in Replay Mode for this style and length, ticked off from the footage you have. */
import { useMemo } from "react";
import { backend } from "../../backend";
import { inputsFor, myStyles } from "../../cinematic/commands";
import { activeOf, sourceCandidates, styleById, targetOf } from "../../cinematic/intro";
import { useMusic } from "../../cinematic/musicStore";
import { REPLAY_TIPS, shotList, shotListText } from "../../cinematic/shotList";
import { useCinematic } from "../../cinematic/store";
import { toast, useApp } from "../../state/store";

export function ShotList() {
  const p = useApp((s) => s.h?.present ?? null);
  const path = useApp((s) => s.projectPath);
  const shots = useCinematic((s) => s.shots);
  const analyses = useMusic((s) => s.analyses);
  const v = activeOf(p);
  const style = styleById(v?.styleId ?? "", myStyles());
  const target = v ? targetOf(v, (v.music && analyses[v.music.key]) || null) : 90_000;
  const items = useMemo(() => (p ? shotList(style, target, v ? sourceCandidates(v, { ...inputsFor(p), shots, analyses }) : []) : []), [p, v, style, target, shots, analyses]);
  const text = shotListText(style.name, Math.round(target / 1000), items);
  const close = () => useCinematic.setState({ shotList: false });
  const save = async () => {
    const dir = path ? path.replace(/[\\/][^\\/]*$/, "") : null;
    const name = `${(p?.name || "Intro").replace(/[\\/:*?"<>|]/g, "_")} shot list.md`;
    const out = await backend.saveAs({ title: "Save the shot list", defaultPath: dir ? `${dir}${dir.includes("\\") ? "\\" : "/"}${name}` : name, ext: "md", name: "Markdown" });
    if (!out) return;
    await backend.exportWrite(out, text).then(
      () => toast(`Saved ${out.split(/[\\/]/).pop()}`, "good"),
      (e: unknown) => toast(`Couldn't save: ${e instanceof Error ? e.message : e}`, "bad"),
    );
  };
  return (
    <div className="cine-shotlist" role="dialog" aria-label="Shot list" data-testid="shot-list">
      <div className="row">
        <h2 className="cine-h">Shot list · {style.name} · {Math.round(target / 1000)} s</h2>
        <span className="grow" />
        <button className="btn small" onClick={() => void navigator.clipboard?.writeText(text).then(() => toast("Copied the shot list."), () => toast("Couldn't copy.", "bad"))}>
          Copy as text
        </button>
        <button className="btn small" onClick={() => void save()} data-testid="shot-list-save">
          Save as .md
        </button>
        <button className="btn small ghost" onClick={close} aria-label="Close the shot list">
          ✕
        </button>
      </div>
      <ul className="cine-shots">
        {items.map((i) => {
          const done = i.found >= i.need;
          return (
            <li key={i.title} className={done ? "done" : ""} data-testid="shot-item">
              <span className="cine-tick" aria-hidden>{done ? "✓" : "○"}</span>
              <span className="grow">{i.how}</span>
              <span className="mono faint">need {i.need}</span>
              <span className={done ? "ok-text" : "dim"}>{i.found ? `✓ ${i.found} found` : "✗ none yet"}</span>
            </li>
          );
        })}
      </ul>
      <h3 className="sub">Replay Mode tips</h3>
      <ul className="cine-tips">
        {REPLAY_TIPS.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}
