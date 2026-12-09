import "@fontsource/big-shoulders-display/700.css";
import "@fontsource/big-shoulders-display/800.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles/app.css";
import "./styles/editor.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { useApp } from "./state/store";
import { usePlay } from "./state/playhead";

// Test hook for the browser UI tests (mock builds only; the desktop app never exposes its state).
if (import.meta.env.VITE_MOCK) Object.assign(window, { __ffApp: useApp, __ffPlay: usePlay });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
