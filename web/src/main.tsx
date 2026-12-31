import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import App from "./App";
import { loadBundledGraph } from "./data/bundled";

// Start the default demo fetch before React mounts so it overlaps with boot.
void loadBundledGraph("sqrt2_irrational").catch(() => {});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ReactFlowProvider>
      <App />
    </ReactFlowProvider>
  </StrictMode>,
);
