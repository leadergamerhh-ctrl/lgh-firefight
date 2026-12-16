/**
 * Cinematic Open → Setup (left): Style cards, Length, Music, optional acts and Source. Every change is one undo
 * step and re-fits a built intro (locked shots stay where they fit).
 */
import { activeOf, DEFAULT_LENGTH_MS, LENGTHS, styleById } from "../../cinematic/intro";
import { myStyles, setLength, setSource, setStyle, toggleInclude } from "../../cinematic/commands";
import { BUILT_IN, type ActKind, type Style } from "../../cinematic/styles";
import { useApp } from "../../state/store";
import { MusicPanel } from "./MusicPanel";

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
