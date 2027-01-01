import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  useViewportStore,
  type NodeMouseHandler,
} from "@xyflow/react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from "react";
import {
  findContainerById,
  findNodeById,
  type ProjectedGraph,
} from "../graph/projection";
import type { ReadingLens } from "../graph/plain";
import type { ProgressCount } from "../graph/progress";
import { semanticZoomFor } from "../graph/semanticZoom";
import type { StoryWalkthrough } from "../graph/story";
import { computeTraceHighlight, type TraceTone } from "../graph/trace";
import {
  LayoutCancelledError,
  cancelPendingLayout,
  layoutProjectedGraph,
  type LayoutNode,
  type LayoutResult,
} from "../layout/elkLayout";
import { EDGE_COLORS } from "../theme";
import { BundleEdge } from "./BundleEdge";
import { GraphLegendPanel } from "./LegendPanel";
import {
  ClusterContainerNode,
  ClusterSummaryNode,
  DeclarationNode,
  FileNode,
  FolderContainerNode,
} from "./LeanNodes";
import { StoryBar } from "./StoryBar";
import { TraceBar } from "./TraceBar";
import type { LeanFlowEdge, LeanFlowNode } from "./flowTypes";

const NODE_TYPES = {
  declaration: DeclarationNode,
  "cluster-summary": ClusterSummaryNode,
  "cluster-container": ClusterContainerNode,
  file: FileNode,
  "folder-container": FolderContainerNode,
};

const EDGE_TYPES = {
  bundle: BundleEdge,
};

/** Isolated viewport subscriber: only the tiny HUD re-renders while zooming. */
function ZoomHud() {
  const zoom = useViewportStore((state) => state.transform[2]);
  const semanticZoom = semanticZoomFor(zoom);
  return (
    <div className="zoom-hud" title={semanticZoom.description}>
      <span className="zoom-tier">{semanticZoom.label}</span>
      <span className="zoom-value">{zoom.toFixed(2)}×</span>
    </div>
  );
}

export interface GraphCanvasHandle {
  fit: () => void;
  focusNode: (id: string) => void;
}

interface GraphCanvasProps {
  projected: ProjectedGraph;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onToggleCluster: (clusterId: string) => void;
  onShowPlumbing: () => void;
  resetKey: string;
  traceMode: boolean;
  traceSelection: string[];
  onTraceNodeClick: (id: string, enableTrace: boolean) => void;
  onClearTrace: () => void;
  onDropFile: (file: File) => void;
  understoodIds: ReadonlySet<string>;
  progressByClusterId: Record<string, ProgressCount>;
  lens: ReadingLens;
  storyWalkthrough: StoryWalkthrough | null;
  storyIndex: number | null;
  onStoryPrev: () => void;
  onStoryNext: () => void;
  onStoryGoTo: (index: number) => void;
  onStoryExit: () => void;
}

interface LaidOutState {
  projected: ProjectedGraph;
  layout: LayoutResult;
  resetKey: string;
}

interface PendingAnchor {
  clusterId: string;
  screenX: number;
  screenY: number;
  zoom: number;
}

function absoluteCenter(layout: LayoutResult, id: string): { x: number; y: number } | null {
  const byId = new Map(layout.nodes.map((node) => [node.id, node]));
  const node = byId.get(id);
  if (!node) return null;
  const resolve = (current: LayoutNode, seen: Set<string>): { x: number; y: number } => {
    if (current.parentId === null || seen.has(current.id)) {
      return { x: current.x + current.width / 2, y: current.y + current.height / 2 };
    }
    seen.add(current.id);
    const parent = byId.get(current.parentId);
    if (!parent) {
      return { x: current.x + current.width / 2, y: current.y + current.height / 2 };
    }
    const parentPos = resolve(parent, seen);
    return {
      x: parentPos.x - parent.width / 2 + current.x + current.width / 2,
      y: parentPos.y - parent.height / 2 + current.y + current.height / 2,
    };
  };
  return resolve(node, new Set());
}

function nodeLabel(projected: ProjectedGraph, id: string): string {
  const node = findNodeById(projected, id);
  if (node) {
    if (node.kind === "declaration") return node.node.name;
    if (node.kind === "file") return `file ${node.label}`;
    return `chapter ${node.label} (${node.memberCount} decls)`;
  }
  const container = findContainerById(projected, id);
  if (container) {
    return container.kind === "folder-container"
      ? `folder ${container.path}`
      : `chapter ${container.label}`;
  }
  return id;
}

function dragHasFiles(event: ReactDragEvent<HTMLDivElement>): boolean {
  return Array.from(event.dataTransfer.types).includes("Files");
}

export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas(
  {
    projected,
    selectedId,
    onSelect,
    onToggleCluster,
    onShowPlumbing,
    resetKey,
    traceMode,
    traceSelection,
    onTraceNodeClick,
    onClearTrace,
    onDropFile,
    understoodIds,
    progressByClusterId,
    lens,
    storyWalkthrough,
    storyIndex,
    onStoryPrev,
    onStoryNext,
    onStoryGoTo,
    onStoryExit,
  },
  ref,
) {
  const flow = useReactFlow();
  const detail = useViewportStore((state) => semanticZoomFor(state.transform[2]).cardDetail);
  const nodesInitialized = useNodesInitialized();
  const [laidOut, setLaidOut] = useState<LaidOutState | null>(null);
  const [showSlowLayout, setShowSlowLayout] = useState(false);
  const requestIdRef = useRef(0);
  const pendingAnchorRef = useRef<PendingAnchor | null>(null);
  const pendingFocusRef = useRef<string | null>(null);
  const lastFitResetKeyRef = useRef<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const requestId = ++requestIdRef.current;
    setShowSlowLayout(false);
    // Non-blocking feedback: keep the previous layout interactive and only
    // surface a lightweight "Laying out…" pill if ELK takes a noticeable beat.
    const slowTimer = window.setTimeout(() => {
      if (!cancelled && requestId === requestIdRef.current) {
        setShowSlowLayout(true);
      }
    }, 150);
    layoutProjectedGraph(projected)
      .then((layout) => {
        if (cancelled || requestId !== requestIdRef.current) return;
        window.clearTimeout(slowTimer);
        setLaidOut({ projected, layout, resetKey });
        setShowSlowLayout(false);
      })
      .catch((error: unknown) => {
        if (error instanceof LayoutCancelledError || (error as { name?: string })?.name === "LayoutCancelledError") {
          return;
        }
        if (!cancelled && requestId === requestIdRef.current) {
          window.clearTimeout(slowTimer);
          setShowSlowLayout(false);
          console.error("proofzoom layout failed", error);
        }
      });
    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      cancelPendingLayout();
    };
  }, [projected, resetKey]);

  const traceHighlight = useMemo(
    () => computeTraceHighlight(laidOut?.projected.edges ?? [], traceSelection),
    [laidOut, traceSelection],
  );

  const storyStop = useMemo(() => {
    if (!storyWalkthrough || storyIndex === null) return null;
    return storyWalkthrough.stops[storyIndex] ?? null;
  }, [storyIndex, storyWalkthrough]);

  const storyFocusIds = useMemo(() => {
    const ids = new Set<string>();
    if (!laidOut || !storyStop) return ids;
    const displayProjected = laidOut.projected;
    for (const graphId of storyStop.nodeIds) {
      const representative = displayProjected.representativeByNodeId[graphId] ?? null;
      if (representative) ids.add(representative);
      else if (
        displayProjected.nodes.some((node) => node.id === graphId) ||
        displayProjected.containers.some((container) => container.id === graphId)
      ) {
        ids.add(graphId);
      }
    }
    if (ids.size === 0) {
      const targetGraphId = storyWalkthrough?.target ?? "";
      const representative = displayProjected.representativeByNodeId[targetGraphId] ?? null;
      if (representative) ids.add(representative);
    }
    return ids;
  }, [laidOut, storyStop, storyWalkthrough]);

  const storyActive = storyStop !== null && storyFocusIds.size > 0;
  const storyFocusKey = `${resetKey}:${storyWalkthrough?.target ?? ""}:${storyIndex ?? "off"}:${
    storyStop?.id ?? ""
  }`;
  const lastStoryFocusKeyRef = useRef<string | null>(null);

  // Story Mode pans/focuses without re-running ELK: it only reads the existing
  // layout geometry and adjusts the viewport.
  useEffect(() => {
    if (!laidOut || !nodesInitialized) return;
    if (!storyStop || storyIndex === null || storyFocusIds.size === 0) {
      lastStoryFocusKeyRef.current = null;
      return;
    }
    if (lastStoryFocusKeyRef.current === storyFocusKey) return;
    const centers = [...storyFocusIds]
      .map((id) => {
        const center = absoluteCenter(laidOut.layout, id);
        if (!center) return null;
        const place = laidOut.layout.nodes.find((node) => node.id === id);
        if (!place) return null;
        return {
          x: center.x,
          y: center.y,
          width: place.width,
          height: place.height,
        };
      })
      .filter(
        (rect): rect is { x: number; y: number; width: number; height: number } => rect !== null,
      );
    if (centers.length === 0) return;
    lastStoryFocusKeyRef.current = storyFocusKey;
    if (centers.length === 1) {
      const rect = centers[0]!;
      const zoomLevel = Math.min(1.25, Math.max(flow.getZoom(), 0.58));
      void flow.setCenter(rect.x, rect.y, { zoom: zoomLevel, duration: 420 });
      return;
    }
    const minX = Math.min(...centers.map((rect) => rect.x - rect.width / 2));
    const minY = Math.min(...centers.map((rect) => rect.y - rect.height / 2));
    const maxX = Math.max(...centers.map((rect) => rect.x + rect.width / 2));
    const maxY = Math.max(...centers.map((rect) => rect.y + rect.height / 2));
    void flow.fitBounds(
      {
        x: minX - 32,
        y: minY - 32,
        width: maxX - minX + 64,
        height: maxY - minY + 64,
      },
      { padding: "18%", duration: 420 },
    );
  }, [flow, laidOut, nodesInitialized, storyFocusIds, storyFocusKey, storyIndex, storyStop]);

  const handleToggleCluster = useCallback(
    (clusterId: string) => {
      if (laidOut) {
        const center = absoluteCenter(laidOut.layout, clusterId);
        if (center) {
          const viewport = flow.getViewport();
          pendingAnchorRef.current = {
            clusterId,
            screenX: center.x * viewport.zoom + viewport.x,
            screenY: center.y * viewport.zoom + viewport.y,
            zoom: viewport.zoom,
          };
        }
      }
      onToggleCluster(clusterId);
    },
    [flow, laidOut, onToggleCluster],
  );

  const fit = useCallback(() => {
    // `%` padding is a fraction of the viewport in React Flow v13 (a raw
    // number is interpreted as pixels).
    void flow.fitView({ padding: "10%", duration: 260 });
  }, [flow]);

  const focusNode = useCallback(
    (id: string) => {
      if (!laidOut) {
        pendingFocusRef.current = id;
        return;
      }
      const center = absoluteCenter(laidOut.layout, id);
      if (!center) {
        // The node may be inside a just-expanded chapter; retry after the next
        // layout settles instead of dropping the navigation request.
        pendingFocusRef.current = id;
        return;
      }
      pendingFocusRef.current = null;
      const zoomLevel = Math.max(flow.getZoom(), 0.72);
      void flow.setCenter(center.x, center.y, { zoom: zoomLevel, duration: 320 });
    },
    [flow, laidOut],
  );

  useImperativeHandle(ref, () => ({ fit, focusNode }), [fit, focusNode]);

  useEffect(() => {
    if (!laidOut || !nodesInitialized) return;
    const id = pendingFocusRef.current;
    if (!id) return;
    const center = absoluteCenter(laidOut.layout, id);
    if (!center) return;
    pendingFocusRef.current = null;
    const zoomLevel = Math.max(flow.getZoom(), 0.72);
    void flow.setCenter(center.x, center.y, { zoom: zoomLevel, duration: 320 });
  }, [flow, laidOut, nodesInitialized]);

  // One-time initial fit per graph switch; retry until the layout nodes have
  // measured dimensions in the React Flow store. Never called on expand/collapse.
  useEffect(() => {
    if (!laidOut) return;
    const resetKey = laidOut.resetKey;
    if (lastFitResetKeyRef.current === resetKey) return;
    let cancelled = false;
    let attempts = 0;
    let timer: number | undefined;
    const tryFit = () => {
      if (cancelled) return;
      attempts += 1;
      void flow.fitView({ padding: "10%", duration: 0 }).then((fitted) => {
        if (cancelled) return;
        if (fitted) {
          lastFitResetKeyRef.current = resetKey;
          pendingAnchorRef.current = null;
        } else if (attempts < 20) {
          timer = window.setTimeout(tryFit, 50);
        }
      });
    };
    timer = window.setTimeout(tryFit, 0);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [flow, laidOut]);

  // Cluster toggles anchor the toggled chapter's screen position instead of
  // re-fitting the viewport.
  useEffect(() => {
    if (!laidOut || !nodesInitialized) return;
    const frame = window.requestAnimationFrame(() => {
      const anchor = pendingAnchorRef.current;
      if (!anchor) return;
      const center = absoluteCenter(laidOut.layout, anchor.clusterId);
      pendingAnchorRef.current = null;
      if (!center) return;
      const nextViewport = {
        x: anchor.screenX - center.x * anchor.zoom,
        y: anchor.screenY - center.y * anchor.zoom,
        zoom: anchor.zoom,
      };
      void flow.setViewport(nextViewport, { duration: 280 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [flow, laidOut, nodesInitialized]);

  const flowNodes = useMemo<LeanFlowNode[]>(() => {
    if (!laidOut) return [];
    const displayProjected = laidOut.projected;
    const traceActive = traceHighlight.mode !== "none";
    const highlightedNodes = new Set(traceHighlight.highlightedNodeIds);
    const upstream = new Set(traceHighlight.upstream);
    const downstream = new Set(traceHighlight.downstream);
    const isDimmed = (id: string): boolean => {
      if (storyActive && !storyFocusIds.has(id)) return true;
      if (traceActive && !highlightedNodes.has(id)) return true;
      return false;
    };
    const storyFocusFor = (id: string): boolean => storyActive && storyFocusIds.has(id);

    const traceToneFor = (id: string): TraceTone | null => {
      if (!traceActive) return null;
      if (traceHighlight.mode === "path") {
        return highlightedNodes.has(id) ? "path" : null;
      }
      if (traceHighlight.selectedIds[0] === id) return "root";
      if (upstream.has(id)) return "upstream";
      if (downstream.has(id)) return "downstream";
      return highlightedNodes.has(id) ? "path" : null;
    };

    const result: LeanFlowNode[] = [];
    for (const place of laidOut.layout.nodes) {
      const common = {
        id: place.id,
        position: { x: place.x, y: place.y },
        draggable: false,
        connectable: false,
        width: place.width,
        height: place.height,
        style: { width: place.width, height: place.height },
        parentId: place.parentId ?? undefined,
      };
      if (place.kind === "cluster-container") {
        const container = findContainerById(displayProjected, place.id);
        if (!container || container.kind !== "cluster-container") continue;
        result.push({
          ...common,
          type: "cluster-container",
          className: "cluster-container-flow-node",
          selectable: false,
          selected: selectedId === place.id,
          data: {
            kind: "cluster-container",
            projected: container,
            detail,
            onToggleCluster: handleToggleCluster,
            onSelect,
            progress: progressByClusterId[container.clusterId] ?? null,
          },
        });
      } else if (place.kind === "folder-container") {
        const container = findContainerById(displayProjected, place.id);
        if (!container || container.kind !== "folder-container") continue;
        result.push({
          ...common,
          type: "folder-container",
          className: "cluster-container-flow-node folder-container-flow-node",
          selectable: false,
          selected: selectedId === place.id,
          data: {
            kind: "folder-container",
            projected: container,
            detail,
            onSelect,
          },
        });
      } else if (place.kind === "cluster-summary") {
        const node = findNodeById(displayProjected, place.id);
        if (!node || node.kind !== "cluster-summary") continue;
        result.push({
          ...common,
          type: "cluster-summary",
          sourcePosition: Position.Right,
          targetPosition: Position.Left,
          selected: selectedId === place.id,
          data: {
            kind: "cluster-summary",
            projected: node,
            selected: selectedId === place.id,
            detail,
            dimmed: isDimmed(place.id),
            traceTone: traceToneFor(place.id),
            onToggleCluster: handleToggleCluster,
            progress: progressByClusterId[node.id] ?? null,
            lens,
            storyFocus: storyFocusFor(place.id),
          },
        });
      } else if (place.kind === "file") {
        const node = findNodeById(displayProjected, place.id);
        if (!node || node.kind !== "file") continue;
        result.push({
          ...common,
          type: "file",
          sourcePosition: Position.Right,
          targetPosition: Position.Left,
          selected: selectedId === place.id,
          data: {
            kind: "file",
            projected: node,
            selected: selectedId === place.id,
            detail,
            dimmed: isDimmed(place.id),
            traceTone: traceToneFor(place.id),
            storyFocus: storyFocusFor(place.id),
          },
        });
      } else {
        const node = findNodeById(displayProjected, place.id);
        if (!node || node.kind !== "declaration") continue;
        result.push({
          ...common,
          type: "declaration",
          sourcePosition: Position.Right,
          targetPosition: Position.Left,
          selected: selectedId === place.id,
          data: {
            kind: "declaration",
            projected: node,
            selected: selectedId === place.id,
            detail,
            dimmed: isDimmed(place.id),
            traceTone: traceToneFor(place.id),
            isUnderstood: node.node.role !== "step" && understoodIds.has(node.id),
            lens,
            storyFocus: storyFocusFor(place.id),
          },
        });
      }
    }
    return result;
  }, [
    detail,
    handleToggleCluster,
    laidOut,
    lens,
    onSelect,
    progressByClusterId,
    selectedId,
    storyActive,
    storyFocusIds,
    traceHighlight,
    understoodIds,
  ]);

  const flowEdges = useMemo<LeanFlowEdge[]>(() => {
    if (!laidOut) return [];
    const displayProjected = laidOut.projected;
    const traceActive = traceHighlight.mode !== "none";
    const highlightedEdges = new Set(traceHighlight.highlightedEdgeIds);
    return displayProjected.edges.map((edge) => {
      const storyEdgeFocus =
        storyActive && (storyFocusIds.has(edge.from) || storyFocusIds.has(edge.to));
      const dimmed =
        (storyActive && !storyEdgeFocus) || (traceActive && !highlightedEdges.has(edge.id));
      const highlighted =
        (storyActive && storyEdgeFocus) || (traceActive && highlightedEdges.has(edge.id));
      return {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        sourceHandle: "out",
        targetHandle: "in",
        type: "bundle",
        selectable: false,
        data: {
          projected: edge,
          sourceLabel: nodeLabel(displayProjected, edge.from),
          targetLabel: nodeLabel(displayProjected, edge.to),
          dimmed,
          highlighted,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16,
          height: 16,
          color: dimmed ? "#cbd5e1" : EDGE_COLORS[edge.kind],
        },
      };
    });
  }, [laidOut, storyActive, storyFocusIds, traceHighlight]);

  const handlePaneClick = useCallback(() => {
    onSelect(null);
  }, [onSelect]);

  const handleNodeClick: NodeMouseHandler<LeanFlowNode> = useCallback(
    (event, node) => {
      if (event.shiftKey) {
        onTraceNodeClick(node.id, true);
        return;
      }
      if (traceMode) {
        onTraceNodeClick(node.id, false);
        return;
      }
      onSelect(node.id);
    },
    [onSelect, onTraceNodeClick, traceMode],
  );

  const minimapNodeColor = useCallback((node: LeanFlowNode) => {
    if (node.data.kind === "cluster-container") return "#ddd6fe";
    if (node.data.kind === "folder-container") return "#dbeafe";
    if (node.data.kind === "cluster-summary") {
      if (node.data.dimmed) return "#e2e8f0";
      return "#a78bfa";
    }
    if (node.data.kind === "file") {
      if (node.data.dimmed) return "#e2e8f0";
      const file = node.data.projected;
      if (file.containsSorry) return "#ef4444";
      if (file.containsNonStandardAxiom) return "#f59e0b";
      if (file.isTargetFile) return "#4338ca";
      return "#0ea5e9";
    }
    if (node.data.dimmed) return "#e2e8f0";
    const graphNode = node.data.projected.node;
    if (graphNode.role === "step") return "#6366f1";
    if (graphNode.role === "sorry" || graphNode.hasSorry) return "#ef4444";
    if (graphNode.role === "axiom") return "#f59e0b";
    if (node.data.projected.isTarget) return "#4338ca";
    if (graphNode.isPlumbing) return "#94a3b8";
    if (graphNode.role === "external") return "#cbd5e1";
    if (graphNode.role === "def" || graphNode.role === "inductive") return "#14b8a6";
    if (graphNode.role === "instance") return "#8b5cf6";
    return "#3b82f6";
  }, []);

  const handleDragEnter = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingOver(true);
  }, []);

  const handleDragOver = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, []);

  const handleDragLeave = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    const related = event.relatedTarget as Node | null;
    if (related === null || !event.currentTarget.contains(related)) {
      dragDepthRef.current = 0;
      setIsDraggingOver(false);
      return;
    }
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingOver(false);
  }, []);

  const handleDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      if (!dragHasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingOver(false);
      const file = Array.from(event.dataTransfer.files)[0];
      if (file) onDropFile(file);
    },
    [onDropFile],
  );

  const foldedPlumbing = !projected.showPlumbing ? projected.stats.foldedPlumbingCount : 0;
  const displayProjected = laidOut?.projected ?? projected;

  return (
    <div
      className={`canvas-wrap ${isDraggingOver ? "is-drop-target" : ""}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {showSlowLayout ? (
        <div className="layout-indicator" role="status" aria-live="polite">
          Laying out…
        </div>
      ) : null}
      {isDraggingOver ? (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-card">
            <span className="drop-overlay-icon">⇪</span>
            <span>Drop a schema-valid proofzoom .json or .json.gz file to open it</span>
          </div>
        </div>
      ) : null}
      <ReactFlow<LeanFlowNode, LeanFlowEdge>
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodeClick={handleNodeClick}
        onPaneClick={handlePaneClick}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        onlyRenderVisibleElements={flowNodes.length > 250}
        fitView={false}
        minZoom={0.08}
        maxZoom={2.4}
        defaultViewport={{ x: 40, y: 40, zoom: 0.85 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.1}
          color="#cbd5e1"
          bgColor="#eef2f8"
        />
        <Controls showInteractive={false} position="bottom-left" />
        {storyIndex === null ? (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            nodeColor={minimapNodeColor}
            nodeStrokeWidth={2}
            maskColor="rgba(238, 242, 248, 0.78)"
          />
        ) : null}
        <GraphLegendPanel />
        <Panel position="top-left" className="canvas-hud-panel">
          <ZoomHud />
          {foldedPlumbing > 0 ? (
            <button
              type="button"
              className="canvas-pill"
              title="Plumbing nodes are folded deterministically; click to inspect them"
              onClick={onShowPlumbing}
            >
              <span className="pill-dot" />
              {foldedPlumbing} plumbing {foldedPlumbing === 1 ? "node" : "nodes"} folded · show
            </button>
          ) : null}
        </Panel>
        {storyIndex !== null && storyWalkthrough ? (
          <Panel position="bottom-center" className="story-bar-panel">
            <StoryBar
              walkthrough={storyWalkthrough}
              index={storyIndex}
              onPrev={onStoryPrev}
              onNext={onStoryNext}
              onGoTo={onStoryGoTo}
              onExit={onStoryExit}
            />
          </Panel>
        ) : traceMode || traceSelection.length > 0 ? (
          <Panel position="bottom-center" className="trace-bar-panel">
            <TraceBar
              traceMode={traceMode}
              selection={traceSelection}
              highlight={traceHighlight}
              labelFor={(id) => nodeLabel(displayProjected, id)}
              onClear={onClearTrace}
            />
          </Panel>
        ) : (
          <Panel position="bottom-center" className="direction-hint-panel">
            <div className="direction-hint">
              A <span className="direction-arrow">→</span> B means <strong>A uses B</strong>
            </div>
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
});
