import { Panel } from "@xyflow/react";
import { Legend } from "./Legend";

export function GraphLegendPanel() {
  return (
    <Panel position="top-right" className="legend-panel">
      <Legend />
    </Panel>
  );
}
