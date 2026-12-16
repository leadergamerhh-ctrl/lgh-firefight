/**
 * Cinematic Open → Setup → Story text (§B6): the words on the intro's cards, typed by Hayden. Each change is one undo
 * step (on Enter or leaving the box). Place names are remembered per project, episode titles across projects, and
 * the bumper's tagline once for every project. Nothing here is ever guessed.
 */
import { useEffect, useId, useState } from "react";
import { cardFace, PLACE_PRESETS, TIME_SUGGESTIONS, TITLE_PRESETS, type IntroText } from "../../cinematic/cards";
import { setText } from "../../cinematic/commands";
import { activeOf } from "../../cinematic/intro";
import { saveSettings, useApp } from "../../state/store";

export function TextField({ label, value, placeholder, list, onCommit, testid }: { label: string; value: string; placeholder?: string; list?: readonly string[]; onCommit: (v: string) => void; testid: string }) {
  const [draft, setDraft] = useState(value);
  const id = useId();
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft.trim() !== value.trim() && onCommit(draft.trim());
  return (
    <label className="cine-field">
      <span className="dim">{label}</span>
      <input
        value={draft}
        placeholder={placeholder}
        list={list?.length ? id : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setDraft(value);
            e.stopPropagation();
          }
        }}
        data-testid={testid}
      />
      {list?.length ? (
        <datalist id={id}>
          {list.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      ) : null}
    </label>
  );
}

const settingsOf = () => useApp.getState().settings.cinematic ?? {};

export function StoryText() {
  const p = useApp((s) => s.h?.present ?? null);
  const tagline = useApp((s) => s.settings.cinematic?.tagline ?? "");
  const recent = useApp((s) => s.settings.cinematic?.recentTitles);
  const v = activeOf(p);
  const cards = v?.built?.cards ?? [];
  if (!p || !v || !cards.length) return null;
  const t: IntroText = v.text ?? {};
  const has = (k: string) => cards.some((c) => c.kind === k);
  const places = [...new Set(cards.filter((c) => c.kind === "location").map((c) => c.act))];
  const title = t.title ?? ["", ""];
  const missing = cards.filter((c) => !cardFace(c, v, { projectName: p.name, tagline }).lines.length && c.kind !== "end").length;
  return (
    <div className="cine-story" data-testid="cine-story">
      {missing ? <p className="cine-note warn">{missing === 1 ? "1 card has" : `${missing} cards have`} no text yet. They stay blank (a marker in the export) until you type it.</p> : null}
      {has("bumper") ? (
        <TextField
          label="Bumper tagline (every project)"
          value={tagline}
          placeholder="LGH STUDIOS"
          onCommit={(x) => void saveSettings({ cinematic: { ...settingsOf(), tagline: x || undefined } })}
          testid="story-tagline"
        />
      ) : null}
      {has("recap") ? <TextField label="Recap: previous episode" value={t.recap ?? ""} list={recent} onCommit={(x) => setText({ recap: x }, "Intro: recap text")} testid="story-recap" /> : null}
      {has("time") ? <TextField label="Time card" value={t.time ?? ""} placeholder="e.g. ONE WEEK LATER" list={TIME_SUGGESTIONS} onCommit={(x) => setText({ time: x }, "Intro: time card text")} testid="story-time" /> : null}
      {places.map((act, i) => (
        <TextField
          key={act}
          label={places.length > 1 ? `Place ${i + 1}` : "Place"}
          value={t.places?.[String(act)] ?? ""}
          placeholder="Type the place name"
          list={p.cinematic?.places}
          onCommit={(x) => setText({ places: { ...(t.places ?? {}), [String(act)]: x } }, "Intro: place name", x)}
          testid="story-place"
        />
      ))}
      {places.length ? (
        <div className="seg" role="radiogroup" aria-label="Place card look">
          {PLACE_PRESETS.map((x) => (
            <button key={x.id} className={`btn small ${(t.placePreset ?? "glitch") === x.id ? "on" : ""}`} role="radio" aria-checked={(t.placePreset ?? "glitch") === x.id} title={x.blurb} onClick={() => setText({ placePreset: x.id }, `Intro: ${x.name} place cards`)}>
              {x.name}
            </button>
          ))}
        </div>
      ) : null}
      {has("title") ? (
        <>
          <TextField
            label="Episode title, line 1"
            value={title[0]}
            placeholder={p.name || "Episode title"}
            onCommit={(x) => {
              setText({ title: [x, title[1]] }, "Intro: episode title");
              if (x) void saveSettings({ cinematic: { ...settingsOf(), recentTitles: [x, ...(settingsOf().recentTitles ?? []).filter((r) => r !== x)].slice(0, 12) } });
            }}
            testid="story-title-1"
          />
          <TextField label="Line 2 (optional)" value={title[1]} onCommit={(x) => setText({ title: [title[0], x] }, "Intro: episode title")} testid="story-title-2" />
          <div className="seg" role="radiogroup" aria-label="Title look">
            {TITLE_PRESETS.map((x) => (
              <button key={x.id} className={`btn small ${(t.titlePreset ?? "slam") === x.id ? "on" : ""}`} role="radio" aria-checked={(t.titlePreset ?? "slam") === x.id} title={x.blurb} onClick={() => setText({ titlePreset: x.id }, `Intro: ${x.name} title`)} data-testid={`story-look-${x.id}`}>
                {x.name}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {has("end") ? <TextField label="End card (optional)" value={t.end ?? ""} onCommit={(x) => setText({ end: x }, "Intro: end card text")} testid="story-end" /> : null}
    </div>
  );
}
