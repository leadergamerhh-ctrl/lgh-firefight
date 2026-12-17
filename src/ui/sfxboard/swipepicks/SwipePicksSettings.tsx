/**
 * Settings → SFX Board → Swipe Picks (2.5): how the sound cards behave. Every control says what it does in one line.
 * Values live in settings.json (sfxBoard.picks); the taste model is shared with the rest of SFX Board.
 */
import { useState } from "react";
import { useCustom } from "../../../settings/store";
import { DIR_ARROW, DIRS, type Dir } from "../../../swipe/deck";
import { CATEGORIES, CATEGORY_NAME, type Category } from "../../../sfxboard/types";
import { DEFAULT_PICK_PREFS, INTENT_NAME, INTENTS, PICK_ACT_NAME, STRICTNESS, type Intent, type PickAct } from "../../../sfxboard/engine/palette";
import { resetPickPrefs, setPickPrefs, usePickPrefs } from "../../../sfxboard/swipepicks/commands";
import { soundDirs } from "../../../sfxboard/swipepicks/directions";
import { resetTaste } from "../../../sfxboard/store";

const ACTS: PickAct[] = ["keep", "replace", "star", "skip"];
const DIR_NAME: Record<Dir, string> = { right: "right", left: "left", up: "up", down: "down" };
const STRICT: [keyof typeof STRICTNESS, string][] = [
  ["loose", "Loose"],
  ["normal", "Normal"],
  ["strict", "Strict"],
];

export function SwipePicksSettings() {
  const pr = usePickPrefs();
  const clipDirs = useCustom((s) => s.c.swipe.dirs);
  const dirs = soundDirs(pr, clipDirs);
  const [sure, setSure] = useState<"reset" | "learn" | null>(null);
  const [learned, setLearned] = useState(false);
  const [paletteMsg, setPaletteMsg] = useState<string | null>(null);

  const setDir = (d: Dir, a: PickAct) => setPickPrefs({ dirs: { ...pr.dirs, [d]: a } });
  const togglePalette = (i: Intent, c: Category) => {
    const cur = pr.palette[i];
    const next = cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c];
    if (!next.length) {
      setPaletteMsg(`${INTENT_NAME[i]} needs at least one kind of sound, so ${CATEGORY_NAME[c]} stays on.`);
      return;
    }
    setPaletteMsg(null);
    setPickPrefs({ palette: { ...pr.palette, [i]: next } });
  };
  const strictness = (Object.entries(STRICTNESS) as [keyof typeof STRICTNESS, number][]).find(([, v]) => v === pr.threshold)?.[0] ?? null;

  return (
    <div className="col sp-settings" data-testid="sp-settings">
      <div className="mk-head">
        <div className="grow">
          <h3 className="sub">Swipe Picks</h3>
          <p className="dim">Three sound cards for the selected clip. Swipe to keep one; nothing is added until you keep it.</p>
        </div>
        {sure === "reset" ? (
          <span className="row">
            <button
              className="btn small danger"
              onClick={() => {
                resetPickPrefs();
                setSure(null);
                setPaletteMsg(null);
              }}
              data-testid="sp-set-reset-yes"
            >
              Reset
            </button>
            <button className="btn small ghost" onClick={() => setSure(null)}>
              Cancel
            </button>
          </span>
        ) : (
          <button className="btn small ghost" onClick={() => setSure("reset")} data-testid="sp-set-reset">
            Reset to defaults
          </button>
        )}
      </div>

      <label className="setting check">
        <input type="checkbox" checked={pr.followSwipe} onChange={(e) => setPickPrefs({ followSwipe: e.target.checked })} data-testid="sp-set-follow" />
        <span>Use my clip swipe directions</span>
      </label>
      <p className="hint">On: your Swipe review keep direction keeps a sound, your cut direction swaps the card. Off: choose below.</p>
      <div className="sp-set-dirs">
        {DIRS.map((d) => (
          <label className="setting" key={d}>
            <span>
              {DIR_ARROW[d]} (swipe {DIR_NAME[d]})
            </span>
            {pr.followSwipe ? (
              <span className="mono sp-set-dir" data-testid={`sp-set-dir-${d}`}>
                {PICK_ACT_NAME[dirs[d]]}
              </span>
            ) : (
              <select value={pr.dirs[d]} onChange={(e) => setDir(d, e.target.value as PickAct)} data-testid={`sp-set-dir-${d}`} aria-label={`Swipe ${DIR_NAME[d]} does`}>
                {ACTS.map((a) => (
                  <option key={a} value={a}>
                    {PICK_ACT_NAME[a]}
                  </option>
                ))}
              </select>
            )}
            <span />
          </label>
        ))}
      </div>
      {!pr.followSwipe && !DIRS.some((d) => pr.dirs[d] === "keep" || pr.dirs[d] === "star") ? (
        <p className="warnbox orange" data-testid="sp-set-nokeep">
          No direction keeps a sound. The ✓ Keep button on each card still does.
        </p>
      ) : null}

      <label className="setting check">
        <input type="checkbox" checked={pr.autoPreview} onChange={(e) => setPickPrefs({ autoPreview: e.target.checked })} data-testid="sp-set-preview" />
        <span>Hear a card when I pick it</span>
      </label>
      <p className="hint">Plays the clip around the moment with the sound on top. P plays it again any time.</p>

      <div className="setting">
        <span>After I keep a sound</span>
        <div className="row seg" role="radiogroup" aria-label="After I keep a sound">
          {(
            [
              ["stay", "Stay on this clip"],
              ["next", "Go to the next clip"],
            ] as const
          ).map(([v, n]) => (
            <button key={v} className={`btn small ${pr.afterKeep === v ? "on" : ""}`} role="radio" aria-checked={pr.afterKeep === v} onClick={() => setPickPrefs({ afterKeep: v })} data-testid={`sp-set-after-${v}`}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <p className="hint">Staying lets you keep a second sound on the same clip (an impact, then a reaction).</p>

      <div className="setting">
        <span>Card size</span>
        <div className="row seg" role="radiogroup" aria-label="Card size">
          {(
            [
              ["inspector", "In the Inspector"],
              ["big", "Big cards"],
            ] as const
          ).map(([v, n]) => (
            <button key={v} className={`btn small ${pr.size === v ? "on" : ""}`} role="radio" aria-checked={pr.size === v} onClick={() => setPickPrefs({ size: v })} data-testid={`sp-set-size-${v}`}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <p className="hint">Big cards open over the editor in the middle of the screen.</p>

      <div className="setting">
        <span>How strict</span>
        <div className="row seg" role="radiogroup" aria-label="How strict">
          {STRICT.map(([k, n]) => (
            <button key={k} className={`btn small ${strictness === k ? "on" : ""}`} role="radio" aria-checked={strictness === k} onClick={() => setPickPrefs({ threshold: STRICTNESS[k] })} data-testid={`sp-set-strict-${k}`}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <p className="hint">Strict deals fewer, closer matches; Loose deals more. A clip never gets padded with sounds that don't fit.</p>

      <h3 className="sub">Words that mean…</h3>
      <p className="hint">Words from Callout that tell Swipe Picks what's happening. Separate them with commas.</p>
      <div className="sp-set-words">
        {INTENTS.map((i) => (
          <WordsRow key={`${i}:${pr.words[i].join(",")}`} intent={i} words={pr.words[i]} onSave={(w) => setPickPrefs({ words: { ...pr.words, [i]: w } })} />
        ))}
      </div>

      <h3 className="sub">Which sounds suit each moment</h3>
      <p className="hint">Ticked kinds of sound are dealt for that moment. Comedy sounds are never dealt on protected clips, whatever is ticked.</p>
      <div className="sfx-table-wrap">
        <table className="sfx-table sp-palette" data-testid="sp-set-palette">
          <thead>
            <tr>
              <th>Moment</th>
              {CATEGORIES.filter((c) => c !== "uncategorised").map((c) => (
                <th key={c}>{CATEGORY_NAME[c]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {INTENTS.map((i) => (
              <tr key={i}>
                <td>{INTENT_NAME[i]}</td>
                {CATEGORIES.filter((c) => c !== "uncategorised").map((c) => (
                  <td key={c}>
                    <input type="checkbox" checked={pr.palette[i].includes(c)} onChange={() => togglePalette(i, c)} aria-label={`${CATEGORY_NAME[c]} for ${INTENT_NAME[i]}`} data-testid={`sp-pal-${i}-${c}`} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {paletteMsg ? (
        <p className="callout-note bad" role="alert" data-testid="sp-pal-msg">
          {paletteMsg}
        </p>
      ) : null}
      <div className="row">
        <button className="btn small ghost" onClick={() => (setPickPrefs({ palette: DEFAULT_PICK_PREFS.palette }), setPaletteMsg(null))} data-testid="sp-pal-reset">
          Reset this table to defaults
        </button>
      </div>

      <h3 className="sub">Learning</h3>
      <p className="hint">Keeps make a sound more likely, swaps less likely, skips change nothing. It stays on this PC.</p>
      <div className="row">
        {sure === "learn" ? (
          <>
            <button
              className="btn small danger"
              onClick={() => {
                resetTaste();
                setSure(null);
                setLearned(true);
              }}
              data-testid="sp-set-learn-yes"
            >
              Forget it all
            </button>
            <button className="btn small ghost" onClick={() => setSure(null)}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn small ghost" onClick={() => (setSure("learn"), setLearned(false))} data-testid="sp-set-learn">
            Reset learning
          </button>
        )}
        {learned ? (
          <span className="faint" role="status">
            Forgotten. Cards now rank by fit alone.
          </span>
        ) : null}
      </div>
    </div>
  );
}

function WordsRow({ intent, words, onSave }: { intent: Intent; words: string[]; onSave: (w: string[]) => void }) {
  const [v, setV] = useState(words.join(", "));
  return (
    <label className="setting col-setting">
      <span>{INTENT_NAME[intent]}</span>
      <input
        className="input"
        value={v}
        placeholder="No words yet"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => onSave(v.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean))}
        aria-label={`Words that mean ${INTENT_NAME[intent]}`}
        data-testid={`sp-words-${intent}`}
      />
    </label>
  );
}
