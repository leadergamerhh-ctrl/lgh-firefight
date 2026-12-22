import "@fontsource/chakra-petch/500.css";
import "@fontsource/chakra-petch/600.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/400-italic.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/500.css";
import "./theme/tokens.css";
import "./theme/cinematic-tokens.css";
import "./styles/app.css";
import "./styles/editor.css";
import "./styles/callout.css";
import "./styles/sfxboard.css";
import "./styles/musicboard.css";
import "./styles/cinematic.css";
import "./styles/tracks.css";
import "./theme/components.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { useApp } from "./state/store";
import { usePlay } from "./state/playhead";
import { useLane } from "./sfxboard/drag/laneActions";
// Callout plugs its hooks into the store when loaded (transcribe after analysis, load finished words).
import { useSfx } from "./sfxboard/store";
import { useCallout } from "./state/callout";
import { useSpot } from "./sfxboard/swipepicks/spotCommands";

// Test hook for the browser UI tests (mock builds only; the desktop app never exposes its state).
if (import.meta.env.VITE_MOCK) Object.assign(window, { __ffApp: useApp, __ffPlay: usePlay, __ffCallout: useCallout, __ffSfx: useSfx, __ffLane: useLane, __ffSpot: useSpot });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
