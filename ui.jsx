import React from "react";
import { createRoot } from "react-dom/client";
import Home from "./upstream/app/page";
// Vite mounts Home directly, bypassing upstream/app/layout.tsx.
import "./upstream/node_modules/katex/dist/katex.min.css";
import "./pi-web.css";
import "./upstream/app/settings.css";
import "./upstream/app/sidebar.css";
import "./upstream/app/sidebar-menu.css";
import "./upstream/app/debug-panel.css";
import "./upstream/app/system-panels.css";
import "./upstream/app/session-info.css";
export function show() {
  globalThis.process ??= {
    env: { NEXT_PUBLIC_APP_VERSION: "0.22.2", NEXT_PUBLIC_PI_VERSION: "1.0.0" },
  };
  createRoot(document.querySelector("#root")).render(<Home />);
}
