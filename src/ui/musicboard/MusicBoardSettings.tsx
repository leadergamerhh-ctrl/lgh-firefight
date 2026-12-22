/**
 * Settings → Music Board, below the library: matching, elims, sync, ducking, swiping, the Music track and learning.
 * Every control says what it does in one line. Values live in settings.json (musicBoard); taught sounds in app data.
 */
import { useEffect, useRef, useState } from "react";
import { backend } from "../../backend";
import { audioCtx } from "../../musicboard/preview/songPlayer";
import { useCustom } from "../../settings/store";
import { DIR_ARROW, DIRS, type Dir } from "../../swipe/deck";
import { PICK_ACT_NAME, type PickAct } from "../../sfxboard/engine/palette";
import { DEFAULT_DUCK, DEFAULT_PALETTE, DEFAULT_PREFS, SAID_KINDS, type MusicPrefs, type SaidKind } from "../../musicboard/prefs";
import { setMusicPrefs, useMusicPrefs } from "../../musicboard/live";
import { musicDirs } from "../../musicboard/swipe/directions";
import { resetTaste } from "../../musicboard/swipe/commands";
import { findElims, forgetSound, NO_SOUND, startElims, useElims } from "../../musicboard/elims/store";
import { MOOD_NAME, SONG_MOODS, STYLE_NAME, SYNC_STYLES, VIBE_NAME, VIBES, type SongMood, type Vibe } from "../../musicboard/types";
import { useApp } from "../../state/store";
import { hms } from "../../edit/model";

const ACTS: PickAct[] = ["keep", "replace", "star", "skip"];
const SAID_NAME: Record<SaidKind, string> = { victory: "A win", fail: "A fail", funny: "Something funny", tense: "A tense wait" };

function Seg<T extends string | number>({ label, hint, value, options, onPick, id }: { label: string; hint: string; value: T; options: readonly (readonly [T, string])[]; onPick: (v: T) => void; id: string }) {
  return (
    <>
      <div className="setting">
        <span>{label}</span>
        <div className="row seg" role="radiogroup" aria-label={label}>
          {options.map(([v, n]) => (
            <button key={v} className={`btn small ${value === v ? "on" : ""}`} role="radio" aria-checked={value === v} onClick={() => onPick(v)} data-testid={`mb-set-${id}-${v}`}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <p className="hint">{hint}</p>
    </>
  );
}
function Check({ label, hint, value, onChange, id }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void; id: string }) {
  return (
    <>
      <label className="setting check">
        <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} data-testid={`mb-set-${id}`} />
        <span>{label}</span>
      </label>
      <p className="hint">{hint}</p>
    </>
  );
}
/** A number with limits. Out of range: says so and keeps the value it had. */
function Num({ label, hint, value, lo, hi, unit, onSave, id }: { label: string; hint: string; value: number; lo: number; hi: number; unit: string; onSave: (v: number) => void; id: string }) {
  const [v, setV] = useState(String(value));
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => setV(String(value)), [value]);
  const save = () => {
    const n = Number(v.replace("−", "-"));
    if (!v.trim() || !Number.isFinite(n) || n < lo || n > hi) {
      setBad(`Use a number from ${lo} to ${hi}. It's still ${value} ${unit}.`);
      setV(String(value));
      return;
    }
    setBad(null);
    if (n !== value) onSave(Math.round(n));
  };
  return (
    <>
      <label className="setting">
        <span>{label}</span>
        <span className="row">
          <input className="input mono mb-num" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()} aria-label={label} data-testid={`mb-set-${id}`} />
          <span className="faint">{unit}</span>
        </span>
      </label>
      {bad ? (
        <p className="callout-note bad" role="alert" data-testid={`mb-bad-${id}`}>
          {bad}
        </p>
      ) : (
        <p className="hint">{hint}</p>
      )}
    </>
  );
}
function Words({ kind, words, onSave }: { kind: SaidKind; words: string[]; onSave: (w: string[]) => void }) {
  const [v, setV] = useState(words.join(", "));
  return (
    <label className="setting col-setting">
      <span>{SAID_NAME[kind]}</span>
      <input className="input" value={v} placeholder="No words yet" onChange={(e) => setV(e.target.value)} onBlur={() => onSave(v.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean))} aria-label={`Words that mean ${SAID_NAME[kind]}`} data-testid={`mb-words-${kind}`} />
    </label>
  );
}

/** Two presses, so nothing he taught or set goes away by accident. */
function Sure({ label, yes, onYes, done, id }: { label: string; yes: string; onYes: () => void; done?: string; id: string }) {
  const [s, setS] = useState<"idle" | "ask" | "done">("idle");
  return (
    <span className="row">
      {s === "ask" ? (
        <>
          <button className="btn small danger" onClick={() => (onYes(), setS("done"))} data-testid={`${id}-yes`}>
            {yes}
          </button>
          <button className="btn small ghost" onClick={() => setS("idle")}>
            Cancel
          </button>
        </>
      ) : (
        <button className="btn small ghost" onClick={() => setS("ask")} data-testid={id}>
          {label}
        </button>
      )}
      {s === "done" && done ? (
        <span className="faint" role="status">
          {done}
        </span>
      ) : null}
    </span>
  );
}

function Elims({ pr }: { pr: MusicPrefs }) {
  const book = useElims((s) => s.book);
  const busy = useApp((s) => s.jobs.some((j) => j.kind === "elims" && ["queued", "running", "held"].includes(j.status.state)));
  const open = useApp((s) => !!s.h?.present.media.length);
  const media = useApp((s) => s.h?.present.media);
  const src = useRef<AudioBufferSourceNode | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => {
    void startElims();
    return () => src.current?.stop();
  }, []);
  const play = async (id: string) => {
    setBad(null);
    try {
      src.current?.stop();
      const c = audioCtx();
      await c.resume().catch(() => {});
      const n = c.createBufferSource();
      n.buffer = await c.decodeAudioData(await backend.music!.elimWav(id));
      n.connect(c.destination);
      n.start();
      src.current = n;
    } catch {
      setBad("Couldn't play that sound.");
    }
  };
  return (
    <>
      <h3 className="sub">Elims</h3>
      <p className="hint">Press E on the timeline to mark an elim. Teach Music Board the sound once and it listens for it in your recordings. What it finds is a possible elim until you say yes.</p>
      {book?.sounds.length ? (
        <ul className="mb-sounds" data-testid="mb-sounds">
          {book.sounds.map((s) => (
            <li key={s.id} className="row">
              <button className="btn icon small" onClick={() => void play(s.id)} aria-label={`Play ${s.name}`}>
                ▶
              </button>
              <span className="grow ellip">
                {s.name} <span className="faint">from {media?.find((m) => m.key === s.mediaKey)?.name ?? "another recording"} at {hms(s.srcMs)}</span>
              </span>
              <button className="btn small ghost" onClick={() => void forgetSound(s.id)} aria-label={`Remove ${s.name}`} data-testid="mb-forget">
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dim" data-testid="mb-nosound">
          {NO_SOUND}.
        </p>
      )}
      {bad ? (
        <p className="callout-note bad" role="alert">
          {bad}
        </p>
      ) : null}
      {book?.sounds.length ? (
        <div className="row">
          <button className="btn small" disabled={!open || busy} onClick={() => void findElims()} data-testid="mb-set-find">
            {busy ? "Listening…" : "Listen in this project's recordings"}
          </button>
          {book.notElims ? <span className="faint">{book.notElims} “not an elim” answer{book.notElims === 1 ? "" : "s"} remembered</span> : null}
        </div>
      ) : null}
      <Seg label="How many to suggest" hint="More catches quiet ones and brings more wrong ones; Fewer only suggests close matches." id="finder" value={pr.finder} options={[["fewer", "Fewer"], ["normal", "Normal"], ["more", "More"]]} onPick={(finder) => setMusicPrefs({ finder })} />
      <Check label="Also sync to possible elims I haven't checked" hint="Off: only elims you marked or confirmed move the music." id="possible" value={pr.alsoPossible} onChange={(alsoPossible) => setMusicPrefs({ alsoPossible })} />
      <Check label="Guess from the shots when there's no taught sound" hint="Where a burst of shot-like sounds stops in a fight. Low confidence, always a possible elim." id="guess" value={pr.guess} onChange={(guess) => setMusicPrefs({ guess })} />
    </>
  );
}

export function MusicBoardSettings() {
  const pr = useMusicPrefs();
  const clipDirs = useCustom((s) => s.c.swipe.dirs);
  const dirs = musicDirs(pr, clipDirs);
  const [msg, setMsg] = useState<string | null>(null);
  if (!backend.music) return null;
  const toggle = (v: Vibe, m: SongMood) => {
    const cur = pr.palette[v];
    const next = cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m];
    if (!next.length) return setMsg(`${VIBE_NAME[v]} needs at least one mood, so ${MOOD_NAME[m]} stays on.`);
    setMsg(null);
    setMusicPrefs({ palette: { ...pr.palette, [v]: next } });
  };
  const duck = (d: Partial<MusicPrefs["duck"]>) => setMusicPrefs({ duck: { ...pr.duck, ...d } });
  const setDir = (d: Dir, a: PickAct) => setMusicPrefs({ dirs: { ...pr.dirs, [d]: a } });
  const moods = SONG_MOODS.filter((m) => m !== "uncategorised");
  return (
    <div className="col sp-settings" data-testid="mb-rules">
      <div className="mk-head">
        <div className="grow">
          <h3 className="sub">Matching</h3>
          <p className="dim">How songs are picked for a clip. Nothing is added until you keep it.</p>
        </div>
        <Sure label="Reset to defaults" yes="Reset" onYes={() => (setMsg(null), setMusicPrefs(DEFAULT_PREFS))} id="mb-set-reset" />
      </div>
      <Seg label="How strict" hint="Strict deals fewer, closer matches; Loose deals more. Empty cards are never filled with songs that don't fit." id="strict" value={pr.strictness} options={[["loose", "Loose"], ["normal", "Normal"], ["strict", "Strict"]]} onPick={(strictness) => setMusicPrefs({ strictness })} />
      <Check label="Prefer instrumentals when you're talking" hint="Songs with singing count for less on clips where you talk a lot." id="vocals" value={pr.vocalsPenalty} onChange={(vocalsPenalty) => setMusicPrefs({ vocalsPenalty })} />
      <h4 className="sub">Words that mean…</h4>
      <p className="hint">Words from Callout that tell Music Board what's happening. Separate them with commas.</p>
      <div className="sp-set-words">
        {SAID_KINDS.map((k) => (
          <Words key={`${k}:${pr.words[k].join(",")}`} kind={k} words={pr.words[k]} onSave={(w) => setMusicPrefs({ words: { ...pr.words, [k]: w } })} />
        ))}
      </div>
      <h4 className="sub">Which moods suit each vibe</h4>
      <p className="hint">Ticked moods are dealt for that vibe. Protected clips never get hype or funny songs, whatever is ticked.</p>
      <div className="sfx-table-wrap">
        <table className="sfx-table sp-palette" data-testid="mb-set-palette">
          <thead>
            <tr>
              <th>Vibe</th>
              {moods.map((m) => (
                <th key={m}>{MOOD_NAME[m]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {VIBES.map((v) => (
              <tr key={v}>
                <td>{VIBE_NAME[v]}</td>
                {moods.map((m) => (
                  <td key={m}>
                    <input type="checkbox" checked={pr.palette[v].includes(m)} onChange={() => toggle(v, m)} aria-label={`${MOOD_NAME[m]} for ${VIBE_NAME[v]}`} data-testid={`mb-pal-${v}-${m}`} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {msg ? (
        <p className="callout-note bad" role="alert" data-testid="mb-pal-msg">
          {msg}
        </p>
      ) : null}
      <div className="row">
        <button className="btn small ghost" onClick={() => (setMsg(null), setMusicPrefs({ palette: DEFAULT_PALETTE }))}>
          Reset this table to defaults
        </button>
      </div>

      <Elims pr={pr} />

      <h3 className="sub">Sync</h3>
      <Seg label="New cards line up as" hint="Natural plays one unbroken piece. Tight also jumps by whole bars so more elims land. Drop only lines up the drop. Soft has no drop. Your footage never moves." id="style" value={pr.style} options={SYNC_STYLES.map((s) => [s, STYLE_NAME[s]] as const)} onPick={(style) => setMusicPrefs({ style })} />
      <Seg label="Bar-jumps in Tight" hint="The most jumps in 8 seconds of music. 0 means none." id="splices" value={pr.splicesPer8} options={[[0, "0"], [1, "1"], [2, "2"], [3, "3"]]} onPick={(splicesPer8) => setMusicPrefs({ splicesPer8 })} />
      <Seg label="How the music ends" hint="On the phrase waits up to a bar for the song's own ending; otherwise it fades out." id="ending" value={pr.ending} options={[["phrase", "On the phrase"], ["fade", "Always fade"]]} onPick={(ending) => setMusicPrefs({ ending })} />
      <Check label="Loop a song that's too short" hint="Repeats whole phrases to fill the clip. Off: a short song fades out before the end." id="loop" value={pr.loop} onChange={(loop) => setMusicPrefs({ loop })} />

      <h3 className="sub">Ducking under voices</h3>
      <Check label="Turn the music down while someone talks" hint="Uses the voice Eclipse Slash found on your tracks. Your recordings are never changed." id="duck" value={pr.duck.on} onChange={(on) => duck({ on })} />
      {pr.duck.on ? (
        <>
          <Num label="How far down" hint="−10 dB is about half as loud." value={pr.duck.db} lo={-24} hi={-3} unit="dB" onSave={(db) => duck({ db })} id="duck-db" />
          <Num label="Goes down in" hint="Starts before the first word, so it's already down when you speak." value={pr.duck.attackMs} lo={20} hi={1000} unit="ms" onSave={(attackMs) => duck({ attackMs })} id="duck-attack" />
          <Num label="Comes back in" hint="Longer sounds smoother." value={pr.duck.releaseMs} lo={50} hi={3000} unit="ms" onSave={(releaseMs) => duck({ releaseMs })} id="duck-release" />
          <Check label="For my voice (mic)" hint="Your own microphone track." id="duck-mic" value={pr.duck.mic} onChange={(mic) => duck({ mic })} />
          <Check label="For party chat" hint="Your friends' voices." id="duck-party" value={pr.duck.party} onChange={(party) => duck({ party })} />
          <div className="row">
            <button className="btn small ghost" onClick={() => duck(DEFAULT_DUCK)}>
              Reset ducking
            </button>
          </div>
        </>
      ) : null}

      <h3 className="sub">Swiping</h3>
      <Check label="Use my clip swipe directions" hint="On: your Swipe review keep direction keeps a song, your cut direction swaps the card. Off: choose below." id="follow" value={pr.followSwipe} onChange={(followSwipe) => setMusicPrefs({ followSwipe })} />
      <div className="sp-set-dirs">
        {DIRS.map((d) => (
          <label className="setting" key={d}>
            <span>
              {DIR_ARROW[d]} (swipe {d})
            </span>
            {pr.followSwipe ? (
              <span className="mono sp-set-dir">{PICK_ACT_NAME[dirs[d]]}</span>
            ) : (
              <select value={pr.dirs[d]} onChange={(e) => setDir(d, e.target.value as PickAct)} aria-label={`Swipe ${d} does`} data-testid={`mb-set-dir-${d}`}>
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
      {!pr.followSwipe && !DIRS.some((d) => pr.dirs[d] === "keep" || pr.dirs[d] === "star") ? <p className="warnbox orange">No direction keeps a song. The ✓ Keep button on each card still does.</p> : null}
      <Check label="Hear a card when I pick it" hint="Plays the clip with the song under it, exactly as it would be placed. P plays it again." id="preview" value={pr.autoPreview} onChange={(autoPreview) => setMusicPrefs({ autoPreview })} />
      <Seg label="Card size" hint="Big cards open over the editor in the middle of the screen." id="size" value={pr.size} options={[["inspector", "In the panel"], ["big", "Big cards"]]} onPick={(size) => setMusicPrefs({ size })} />

      <h3 className="sub">Music track</h3>
      <Seg label="Where it starts" hint="Only when the track is first made; drag it anywhere after that." id="track" value={pr.trackStart} options={[["under", "Under my recording's tracks"], ["bottom", "At the bottom"], ["sfx", "Under the SFX lane"]]} onPick={(trackStart) => setMusicPrefs({ trackStart })} />

      <h3 className="sub">Learning</h3>
      <Check label="Learn from what I keep and swap" hint="Keeps make a song more likely, swaps less likely, skips change nothing. It stays on this PC." id="learn" value={pr.learn} onChange={(learn) => setMusicPrefs({ learn })} />
      <div className="row">
        <Sure label="Reset learning" yes="Forget it all" onYes={() => void resetTaste()} done="Forgotten. Cards now rank by fit alone." id="mb-set-learn-reset" />
      </div>
    </div>
  );
}
