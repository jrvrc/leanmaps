import { memo } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
} from "@xyflow/react";
import { EDGE_COLORS } from "../theme";
import type { LeanFlowEdge } from "./flowTypes";

function BundleEdgeImpl({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
}: EdgeProps<LeanFlowEdge>) {
  if (!data) return null;
  const { projected, sourceLabel, targetLabel, dimmed, highlighted } = data;
  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 16,
    offset: 18,
  });

  const color = EDGE_COLORS[projected.kind];
  const baseWidth = 1.5 + Math.min(3.2, Math.log2(Math.max(1, projected.count)) * 0.95);
  const width = highlighted ? baseWidth + 0.9 : baseWidth;
  const isClusterEdge =
    projected.sourceIsCluster || projected.targetIsCluster || projected.isFileEdge === true;
  const showBadge = projected.count > 1 || isClusterEdge;
  const strokeDasharray = projected.kind === "type" ? "7 5" : undefined;
  const directionLabel =
    projected.count > 1
      ? `${projected.count} bundled ${projected.kind} edges`
      : `${projected.kind} edge`;
  const tooltip = `${sourceLabel} → ${targetLabel}\n${directionLabel}${
    projected.hasTransitive ? ` (${projected.transitiveCount} transitive)` : ""
  }\n${projected.edgeIds.join("\n")}`;
  const opacity = dimmed
    ? 0.12
    : highlighted
      ? 1
      : projected.hasTransitive && projected.count === projected.transitiveCount
        ? 0.55
        : 0.88;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        interactionWidth={20}
        style={{
          stroke: color,
          strokeWidth: width,
          strokeDasharray,
          opacity,
        }}
      />
      {showBadge ? (
        <EdgeLabelRenderer>
          <div
            className={`edge-count-badge edge-kind-${projected.kind} ${
              projected.count > 1 ? "is-bundled" : ""
            } ${dimmed ? "is-dimmed" : ""} ${highlighted ? "is-highlighted" : ""}`}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              opacity: dimmed ? 0.15 : 1,
            }}
            title={tooltip}
          >
            ×{projected.count}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const BundleEdge = memo(BundleEdgeImpl);
