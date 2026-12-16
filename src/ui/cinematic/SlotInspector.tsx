/**
 * Cinematic Open → Slot inspector (right): the selected slot's role, source and timecode, in/out, speed,
 * transition, grade and why line, with Lock (L), Shuffle (S) and the next six Alternatives (click to swap, hover to
 * preview it in place).
 */
import { useMemo } from "react";
import { actAt, type Alternative } from "../../cinematic/assemble";
import { inputsFor, lockSelected, myStyles, setIntroFx, setSlotFx, shuffleSelected, swap } from "../../cinematic/commands";
import { behindCard, CAM_NAME, camOf, comicOn, intensityOf, sketchOf, type Cam } from "../../cinematic/treatments";
import { TextField } from "./StoryText";
import { IntroSoundCards } from "./IntroSoundCards";
import { activeOf, slotAlternatives, styleById } from "../../cinematic/intro";
import { useCinematic } from "../../cinematic/store";
import { useMusic } from "../../cinematic/musicStore";
import { FAMILY_NAME, ROLE_NAME } from "../../cinematic/types";
import { useApp } from "../../state/store";
import { ShotThumb } from "./ShotThumb";

export const tc = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  const f = Math.floor((t % 1000) / 10);
  return `${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(f).padStart(2, "0")}`;
};
const MOVE: Record<string, string> = { static: "Still", push: "Slow push", pan: "Slow pan", orbit: "Orbit", fast: "Fast" };
const TRANS: Record<string, string> = { cut: "Cut", dissolve: "Dissolve", flash: "White flash", dip: "Dip to black" };

export function SlotInspector({ onHover }: { onHover: (a: Alternative | null) => void }) {
  const p = useApp((s) => s.h?.present ?? null);
  const sel = useCinematic((s) => s.sel);
  const shots = useCinematic((s) => s.shots);
  const analyses = useMusic((s) => s.analyses);
  const tagline = useApp((s) => s.settings.cinematic?.tagline ?? "");
  const v = activeOf(p);
  const slot = v?.built?.slots.find((s) => s.id === sel) ?? null;
  const alts = useMemo(() => (p && v && slot ? slotAlternatives(v, { ...inputsFor(p), shots, analyses }, slot.id, 6) : []), [p, v, slot, shots, analyses]);
  if (!v?.built) return <aside className="cine-insp faint" data-testid="cine-insp">Build the intro, then pick a slot to see why it was chosen and swap it.</aside>;
  if (!slot) return <aside className="cine-insp faint" data-testid="cine-insp">Pick a slot in the strip (← / → move between them).</aside>;
  const media = p?.media.find((m) => m.key === slot.src?.mediaKey);
  const act = actAt(v.built, slot.act);
  const cam = camOf(v, slot);
  const sketch = sketchOf(v, slot);
  const intensity = intensityOf(v, slot);
  const style = styleById(v.styleId, myStyles());
  const comicAllowed = style.acts.some((a) => a.kind === "burst" && a.comedy);
  const comic = comicOn(v, style);
  const behindOn = !!v.fx?.slots?.[slot.id]?.behind;
  const behind = slot.src ? behindCard(v, slot.id, { projectName: p?.name ?? "", tagline: tagline || undefined }) : null;
  return (
    <aside className="cine-insp" data-testid="cine-insp">
      <h2 className="cine-h">
        {slot.role ? ROLE_NAME[slot.role] : "Slot"} <span className="faint">· {act?.name}</span>
      </h2>
      {slot.src ? <ShotThumb mediaKey={slot.src.mediaKey} ms={(slot.src.inMs + slot.src.outMs) / 2} className="cine-thumb big" /> : <div className="cine-thumb big is-empty" />}
      {slot.flags.includes("empty") ? <p className="cine-note warn">Nothing suitable is left for this slot. Film more with the Shot list.</p> : null}
      {slot.flags.includes("hud") ? <p className="cine-note warn">This shot has a game HUD: there weren't enough HUD-free shots. Film more with the Shot list.</p> : null}
      {slot.flags.includes("nofit") ? <p className="cine-note warn">Doesn't fit the new grid. Trim or unlock.</p> : null}
      <dl className="cine-facts">
        <dt>Source</dt>
        <dd className="ellipsis" title={media?.path}>{media?.name ?? "—"}</dd>
        <dt>In / out</dt>
        <dd className="mono">{slot.src ? `${tc(slot.src.inMs)} – ${tc(slot.src.outMs)}` : "—"}</dd>
        <dt>In the intro</dt>
        <dd className="mono">{`${tc(slot.startMs)} – ${tc(slot.endMs)}`}</dd>
        <dt>Speed</dt>
        <dd>{slot.speed === 1 ? "Normal" : `${slot.speed}× (slow motion)`}</dd>
        <dt>Camera</dt>
        <dd>{slot.move ? MOVE[slot.move] : "—"}{slot.family && slot.family !== "neutral" ? ` · ${FAMILY_NAME[slot.family]}` : ""}</dd>
        <dt>Into it</dt>
        <dd>{TRANS[slot.transitionIn]}</dd>
        <dt>Grade</dt>
        <dd>{slot.grade === "auto" ? "Matched to the act" : slot.grade}</dd>
        <dt>Sound</dt>
        <dd>Game {slot.gameDb} dB{slot.micDb > -60 ? ` · mic ${slot.micDb} dB` : ""}</dd>
      </dl>
      <p className="cine-why" data-testid="cine-why">{slot.why}</p>
      {slot.src ? (
        <div className="cine-feel" data-testid="cine-feel">
          <h3 className="sub">Feel</h3>
          <div className="seg" role="radiogroup" aria-label="Camera feel">
            {(["push", "drift", "hold"] as Cam[]).map((c) => (
              <button key={c} className={`btn small ${cam === c ? "on" : ""}`} role="radio" aria-checked={cam === c} onClick={() => setSlotFx(slot.id, { cam: c }, `Intro: ${CAM_NAME[c].toLowerCase()} on a shot`)} data-testid={`cine-cam-${c}`}>
                {CAM_NAME[c]}
              </button>
            ))}
          </div>
          <label className="cine-check">
            <input type="checkbox" checked={sketch} onChange={(e) => setSlotFx(slot.id, { sketch: e.target.checked }, e.target.checked ? "Intro: sketch moment on" : "Intro: sketch moment off")} data-testid="cine-sketch" /> Sketch moment (pencil lines that fade into the shot)
          </label>
          {cam !== "hold" || sketch ? (
            <label className="cine-field">
              <span className="dim">Strength · {Math.round(intensity * 100)} %</span>
              <input type="range" min={0} max={100} step={5} value={Math.round(intensity * 100)} onChange={(e) => setSlotFx(slot.id, { intensity: Number(e.target.value) / 100 }, "Intro: effect strength")} data-testid="cine-intensity" />
            </label>
          ) : null}
          {behind || behindOn ? (
            <label className="cine-check" title="A small model on this PC finds the character in this shot, and the title goes between the background and them. It renders when you export; the preview shows the title on top. If the cut-out looks wrong, untick it.">
              <input type="checkbox" checked={behindOn} onChange={(e) => setSlotFx(slot.id, { behind: e.target.checked || undefined }, e.target.checked ? "Intro: text behind subject on" : "Intro: text behind subject off")} data-testid="cine-behind" /> Text behind the character <span className="cine-exp">Experimental</span>
            </label>
          ) : null}
          {behindOn && !behind ? <p className="cine-note">No place or title text on this shot right now, so nothing goes behind the character.</p> : null}
          {slot.actKind === "burst" && comicAllowed ? (
            <>
              <label className="cine-check">
                <input type="checkbox" checked={comic} onChange={(e) => setIntroFx({ comic: e.target.checked }, e.target.checked ? "Intro: comic burst on" : "Intro: comic burst off")} data-testid="cine-comic" /> Comic page for this burst
              </label>
              {comic ? (
                <TextField label="Sticker words (up to 3, space-separated)" value={(v.fx?.stickers ?? []).join(" ")} placeholder="e.g. BOOM CLUTCH" onCommit={(x) => setIntroFx({ stickers: x.split(/\s+/).filter(Boolean).slice(0, 3) }, "Intro: sticker words")} testid="cine-stickers" />
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
      <div className="row">
        <button className={`btn small ${slot.locked ? "on" : ""}`} onClick={lockSelected} disabled={!slot.src} data-testid="cine-lock" aria-pressed={slot.locked}>
          {slot.locked ? "Unlock" : "Lock"} <span className="kbd">L</span>
        </button>
        <button className="btn small" onClick={shuffleSelected} disabled={slot.locked || !alts.length} data-testid="cine-shuffle-slot">
          Shuffle <span className="kbd">S</span>
        </button>
      </div>
      <IntroSoundCards slotId={slot.id} />
      <h3 className="sub">Alternatives</h3>
      {alts.length ? (
        <ul className="cine-alts" data-testid="cine-alts" onMouseLeave={() => onHover(null)}>
          {alts.map((a) => (
            <li key={a.candidateId}>
              <button className="cine-alt" onClick={() => swap(slot.id, a)} onMouseEnter={() => onHover(a)} onFocus={() => onHover(a)} onBlur={() => onHover(null)} data-testid="cine-alt" title={`Swap in: ${a.why}`}>
                <ShotThumb mediaKey={a.src.mediaKey} ms={(a.src.inMs + a.src.outMs) / 2} />
                <span className="cine-alt-text">
                  <span className="ellipsis">{p?.media.find((m) => m.key === a.src.mediaKey)?.name} · <span className="mono">{tc(a.src.inMs)}</span></span>
                  <span className="faint ellipsis">{a.why}</span>
                </span>
                {a.hud !== "none" ? <span className="cine-badge hud">HUD</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="faint">No other shot fits this slot.</p>
      )}
    </aside>
  );
}
