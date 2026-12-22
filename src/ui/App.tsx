/** Intro → start screen → editor. Owns start-up, the global keyboard, motion and UI scale, file drops and autosave. */
import { useCallback, useEffect, useState } from "react";
import { backend } from "../backend";
import { comboOf, matchAction } from "../state/keys";
import { useCinematic } from "../cinematic/store";
import { autosaveNow, boot, importPaths, useApp } from "../state/store";
import { SwipeReview } from "../swipe/SwipeReview";
import * as engine from "./playback/engine";
import { repeatable, run } from "./commands";
import { Dialogs } from "./dialogs/Dialogs";
import { Editor } from "./Editor";
import { Intro } from "./Intro";
import { Start } from "./Start";
import { Moments } from "./Moments";
import { Toasts } from "./Toasts";
import { UpdateCard } from "./UpdateCard";
import { checkOnStart } from "../state/update";
import { startSfx } from "../sfxboard/store";
import { startHearing } from "../sfxboard/hear";
import { startMusicLib } from "../musicboard/library/store";
import { startElims } from "../musicboard/elims/store";
import { loadTaste } from "../musicboard/swipe/commands";
import { startMusicHearing } from "../musicboard/preview/hearMusic";

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return !["checkbox", "radio", "range", "button", "color"].includes(type);
  }
  return false;
};

let holdingK = false;
let jogging = false;
function jog(dir: 1 | -1) {
  jogging = true;
  engine.play(0.25 * dir);
}

export function App() {
  const screen = useApp((s) => s.screen);
  const swipe = useApp((s) => s.swipe);
  const prefs = useApp((s) => s.prefs);
  const [booted, setBooted] = useState(false);

  useEffect(() => {
    void boot()
      .catch((e) => console.error(e))
      .finally(() => setBooted(true));
  }, []);

  // Updates: a few seconds after start, when Hayden allows it (Settings → Updates).
  useEffect(() => (booted ? checkOnStart() : undefined), [booted]);

  // SFX Board: load the sound library index and play approved sounds along with the timeline (desktop app only).
  useEffect(() => {
    if (!booted) return;
    void startSfx();
    startHearing();
  }, [booted]);

  // Music Board: his song library, the elim finder and the Music track's own player (desktop app only).
  useEffect(() => {
    if (!booted) return;
    void startMusicLib();
    void startElims();
    void loadTaste();
    startMusicHearing();
  }, [booted]);

  // Motion and scale on the root, so CSS follows them everywhere.
  useEffect(() => {
    const r = document.documentElement;
    r.dataset.motion = prefs.motion === "full" ? "full" : prefs.motion === "off" ? "off" : "reduce";
    r.style.setProperty("--scale", String(prefs.uiScale));
  }, [prefs.motion, prefs.uiScale]);

  // Global keyboard: one dispatcher, rebindable keymap. Swipe review and dialogs handle their own keys.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const s = useApp.getState();
      if (s.screen !== "editor" || s.swipe || s.dialog) return;
      if (typing(e.target) && e.key !== "Escape") return;
      const ws = useCinematic.getState().ws;
      if (e.key === "Escape" && ws === "cinematic") {
        const c = useCinematic.getState();
        if (c.shotList) useCinematic.setState({ shotList: false });
        else if (c.sel) useCinematic.setState({ sel: null });
        return;
      }
      if (e.key === "Escape") {
        if (s.maximised) useApp.setState({ maximised: null });
        else if (s.jobsOpen) useApp.setState({ jobsOpen: false });
        else if (s.tool === "razor") useApp.setState({ tool: "select" });
        else useApp.setState({ sel: [] });
        return;
      }
      const a = matchAction(s.keymap, comboOf(e), ws);
      if (!a) return;
      e.preventDefault();
      if (a === "pause") holdingK = true;
      // K held + J / L: slow jog (quarter speed) while the key is down, like Premiere.
      if (holdingK && (a === "reverse" || a === "forward")) {
        if (!e.repeat) jog(a === "forward" ? 1 : -1);
        return;
      }
      if (e.repeat && !repeatable(a)) return;
      run(a);
    };
    const up = (e: KeyboardEvent) => {
      const a = matchAction(useApp.getState().keymap, comboOf(e), useCinematic.getState().ws);
      if (a === "pause") holdingK = false;
      if ((a === "reverse" || a === "forward") && jogging) {
        jogging = false;
        engine.stop();
      }
    };
    const blur = () => {
      holdingK = false;
    };
    window.addEventListener("keydown", h);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", h);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // Recordings dropped on the window.
  useEffect(
    () =>
      backend.onFileDrop((paths) => {
        if (useApp.getState().screen !== "editor") useApp.setState({ screen: "editor" });
        void importPaths(paths);
      }),
    [],
  );

  // Last-chance save when the window closes.
  useEffect(() => {
    const h = () => void autosaveNow();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  const introDone = useCallback(() => {
    if (useApp.getState().screen === "intro") useApp.setState({ screen: "start" });
  }, []);
  useEffect(() => {
    if (booted && screen === "intro" && useApp.getState().settings.introSeen) introDone();
  }, [booted, screen, introDone]);

  return (
    <>
      {screen === "intro" ? <Intro done={booted ? introDone : () => {}} /> : screen === "start" ? <Start /> : <Editor />}
      {swipe && screen === "editor" ? <SwipeReview /> : null}
      <Dialogs />
      <UpdateCard />
      <Toasts />
      <Moments />
    </>
  );
}
