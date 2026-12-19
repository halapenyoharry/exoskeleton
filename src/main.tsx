import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ensureInitialBundle } from "./bundle/index.ts";
import "dockview-react/dist/styles/dockview.css";
import "@xterm/xterm/css/xterm.css";
import "./theme.css";

// Seed the initial bundle (VITE_SEED_BUNDLE_URL, VITE_SEED_DOCUMENT_URL, or
// berry-thief.src-bundle) onto the canonical bundle bus.
void ensureInitialBundle();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
