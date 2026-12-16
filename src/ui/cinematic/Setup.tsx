/**
 * Cinematic Open → Setup (left): Style cards, Length, Music, optional acts and Source. Every change is one undo
 * step and re-fits a built intro (locked shots stay where they fit).
 */
import { activeOf, DEFAULT_LENGTH_MS, LENGTHS, styleById } from "../../cinematic/intro";
import { useRef, useState } from "react";
import { exportStyleFile, importStyleText, myStyles, removeMyStyle, saveMyStyle, setLength, setSource, setStyle, toggleInclude } from "../../cinematic/commands";
import { STYLE_EXT } from "../../cinematic/styleIO";
import { BUILT_IN, type ActKind, type Style } from "../../cinematic/styles";
import { useApp } from "../../state/store";
import { MusicPanel } from "./MusicPanel";
import { StoryText } from "./StoryText";
import { Narration } from "./Narration";

const ACT_TONE: Partial<Record<ActKind, string>> = { bumper: "ad-card", recap: "ad-card", time: "ad-card", endcard: "ad-card", burst: "ad-burst", title: "ad-title" };

/** A tiny act diagram: one bar per act, as wide as its share of a 90 s intro. */
function ActDiagram({ s }: { s: Style }) {
  const w = (a: Style["acts"][number]) => a.share ? a.share * 60 : a.fixedSec ?? ((a.fixedBars?.[0] ?? 2) * 2);
  const total = s.acts.reduce((t, a) => t + w(a), 0);
  return (
    <div className="cine-actdia" aria-hidden>
      {s.acts.map((a, i) => (
        <i key={i} className={`${ACT_TONE[a.kind] ?? ""} ${a.optional ? "ad-opt" : ""}`} style={{ flexGrow: w(a) / total }} title={a.name} />
      ))}
    </div>
  );
}

/** Save my style / export / import / remove, under the style cards. */
function StyleTools({ style, canSave }: { style: Style; canSave: boolean }) {
  const [naming, setNaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const save = () => {
    if (naming === null || !naming.trim()) return;
    void saveMyStyle(naming).then(() => setNaming(null));
  };
  if (naming !== null)
    return (
      <form className="cine-styletools" onSubmit={(e) => (e.preventDefault(), save())}>
        <label className="cine-field">
          <span className="dim">Name for your style</span>
          <input autoFocus value={naming} maxLength={40} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setNaming(null)} data-testid="cine-style-name" />
        </label>
        <button type="submit" className="btn small primary" disabled={!naming.trim()} data-testid="cine-style-save-ok">
          Save
        </button>
        <button type="button" className="btn small ghost" onClick={() => setNaming(null)}>
          Cancel
        </button>
      </form>
    );
  if (removing)
    return (
      <div className="cine-styletools" role="group" aria-label="Remove style">
        <span>Remove “{style.name}”? Intros that use it switch to Episode Open.</span>
        <button className="btn small" onClick={() => void removeMyStyle(style.id).then(() => setRemoving(false))} data-testid="cine-style-remove-ok">
          Remove
        </button>
        <button className="btn small ghost" onClick={() => setRemoving(false)}>
          Keep
        </button>
      </div>
    );
  return (
    <div className="cine-styletools">
      <button className="btn small" disabled={!canSave} onClick={() => setNaming(style.builtIn ? `My ${style.name}` : `${style.name} 2`)} title={canSave ? "Keep the act pattern, lengths, transitions, grades and text looks as your own style" : "Make an intro version first"} data-testid="cine-style-save">
        Save my style…
      </button>
      <button className="btn small ghost" onClick={() => void exportStyleFile()} title={`Save this style as a .${STYLE_EXT} file to share or back up`} data-testid="cine-style-export">
        Export…
      </button>
      <button className="btn small ghost" onClick={() => file.current?.click()} title={`Add a style from a .${STYLE_EXT} file`} data-testid="cine-style-import">
        Import…
      </button>
      <input
        ref={file}
        type="file"
        accept={`.${STYLE_EXT},application/json`}
        hidden
        data-testid="cine-style-file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void f.text().then(importStyleText);
        }}
      />
      {!style.builtIn ? (
        <button className="btn small ghost" onClick={() => setRemoving(true)} data-testid="cine-style-remove">
          Remove
        </button>
      ) : null}
    </div>
  );
}

export function Setup({ burstAtMs }: { burstAtMs: number | null }) {
  const p = useApp((s) => s.h?.present ?? null);
  useApp((s) => s.settings.cinematic?.styles);
  const v = activeOf(p);
  const styleId = v?.styleId ?? BUILT_IN[0]!.id;
  const style = styleById(styleId, myStyles());
  const length = v?.length ?? DEFAULT_LENGTH_MS;
  const optional = style.acts.filter((a) => a.optional);
  const keys = v?.source?.mediaKeys ?? [];
  const recs = (p?.media ?? []).filter((m) => !!m.videoCodec);
  return (
    <aside className="cine-setup" data-testid="cine-setup">
      <h2 className="cine-h">Style</h2>
      <div className="cine-styles" role="radiogroup" aria-label="Intro style">
        {[...BUILT_IN, ...myStyles()].map((s) => (
          <button key={s.id} className={`cine-style ${s.id === styleId ? "on" : ""}`} role="radio" aria-checked={s.id === styleId} onClick={() => setStyle(s.id)} data-testid="cine-style">
            <b>{s.name}</b>
            <span className="dim">{s.description}</span>
            <ActDiagram s={s} />
          </button>
        ))}
      </div>
      <StyleTools style={style} canSave={!!v} />
      <h2 className="cine-h">Length</h2>
      <div className="seg" role="radiogroup" aria-label="Intro length">
        {[...LENGTHS, "fit" as const].map((l) => (
          <button key={String(l)} className={`btn small ${length === l ? "on" : ""}`} role="radio" aria-checked={length === l} onClick={() => setLength(l)} data-testid={`cine-len-${l}`}>
            {l === "fit" ? "Fit to music" : `${l / 1000} s`}
          </button>
        ))}
      </div>
      <h2 className="cine-h">Music</h2>
      <MusicPanel introMs={typeof length === "number" ? length : 90_000} burstAtMs={burstAtMs} />
      {v?.built?.cards.length ? (
        <>
          <h2 className="cine-h">Story text</h2>
          <StoryText />
        </>
      ) : null}
      {v?.built ? (
        <>
          <h2 className="cine-h">Narration</h2>
          <Narration />
        </>
      ) : null}
      {optional.length ? (
        <>
          <h2 className="cine-h">Extras</h2>
          {optional.map((a) => (
            <label key={a.kind} className="cine-check">
              <input type="checkbox" checked={!!v?.include.includes(a.kind)} onChange={() => toggleInclude(a.kind, a.name)} data-testid={`cine-include-${a.kind}`} />
              {a.name}
            </label>
          ))}
        </>
      ) : null}
      <h2 className="cine-h">Source</h2>
      <p className="faint">Build uses the whole project, HUD-free footage first. Footage in the Cut pile is never used.</p>
      {recs.length > 1 ? (
        <div className="cine-source" data-testid="cine-source">
          {recs.map((m) => {
            const on = !keys.length || keys.includes(m.key);
            return (
              <label key={m.key} className="cine-check">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => {
                    const cur = keys.length ? keys : recs.map((r) => r.key);
                    const next = on ? cur.filter((k) => k !== m.key) : [...cur, m.key];
                    if (!next.length) return;
                    setSource({ ...(v?.source ?? {}), mediaKeys: next.length === recs.length ? undefined : next }, on ? `Intro: left out ${m.name}` : `Intro: uses ${m.name} again`);
                  }}
                />
                <span className="ellipsis">{m.name}</span>
              </label>
            );
          })}
        </div>
      ) : null}
    </aside>
  );
}
