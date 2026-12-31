import { useCallback, useMemo, useRef, useState } from "react";
import {
  BUNDLED_GRAPH_KEYS,
  BUNDLED_GRAPH_LABELS,
  BUNDLED_GRAPHS,
  type BundledGraphKey,
} from "./data";
import {
  collapseToL1ExpandedClusterIds,
  expandAllClusterIds,
  projectGraph,
  toggleClusterExpansion,
  type LayerMode,
} from "./graph/projection";
import { updateTraceSelection } from "./graph/trace";
import { parseGraphJson } from "./graph/validateGraph";
import { GraphCanvas, type GraphCanvasHandle } from "./components/GraphCanvas";
import { Inspector } from "./components/Inspector";
import { Toolbar, type GraphOption } from "./components/Toolbar";
import type { Graph } from "./types";

type GraphKey = BundledGraphKey | "custom";

interface CustomGraph {
  name: string;
  graph: Graph;
}

export default function App() {
  const [graphKey, setGraphKey] = useState<GraphKey>("sqrt2_irrational");
  const [customGraph, setCustomGraph] = useState<CustomGraph | null>(null);
  const [customRevision, setCustomRevision] = useState(0);

  const resolvedGraph: Graph =
    graphKey === "custom" && customGraph
      ? customGraph.graph
      : BUNDLED_GRAPHS[graphKey === "custom" ? "sqrt2_irrational" : graphKey];

  const [layer, setLayer] = useState<LayerMode>("proof");
  const [showPlumbing, setShowPlumbing] = useState(false);
  const [showTransitive, setShowTransitive] = useState(false);
  const [showExternal, setShowExternal] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [expandedClusterIds, setExpandedClusterIds] = useState<string[]>(() =>
    collapseToL1ExpandedClusterIds(BUNDLED_GRAPHS.sqrt2_irrational),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [traceMode, setTraceMode] = useState(false);
  const [traceSelection, setTraceSelection] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [workspaceRoot, setWorkspaceRoot] = useState<string>(() => {
    try {
      return window.localStorage.getItem("leanmaps.workspaceRoot") ?? "";
    } catch {
      return "";
    }
  });
  const canvasRef = useRef<GraphCanvasHandle | null>(null);

  const projected = useMemo(
    () =>
      projectGraph({
        graph: resolvedGraph,
        layer,
        showPlumbing,
        showTransitive,
        showExternal,
        showSteps,
        expandedClusterIds,
      }),
    [
      resolvedGraph,
      layer,
      showPlumbing,
      showTransitive,
      showExternal,
      showSteps,
      expandedClusterIds,
    ],
  );

  const graphOptions = useMemo<GraphOption[]>(
    () => [
      ...BUNDLED_GRAPH_KEYS.map((key) => ({
        value: key,
        label: `${key} — ${BUNDLED_GRAPH_LABELS[key]}`,
      })),
      ...(customGraph ? [{ value: "custom", label: `${customGraph.name} (local)` }] : []),
    ],
    [customGraph],
  );

  const graphRevisionKey =
    graphKey === "custom" ? `custom:${customRevision}:${customGraph?.name ?? ""}` : graphKey;

  const resetForGraph = useCallback((nextGraph: Graph, nextKey: GraphKey) => {
    setGraphKey(nextKey);
    setExpandedClusterIds(collapseToL1ExpandedClusterIds(nextGraph));
    setSelectedId(null);
    setTraceSelection([]);
    setErrorMessage(null);
  }, []);

  const handleGraphChange = useCallback(
    (key: string) => {
      if (key === "custom") {
        if (!customGraph) return;
        resetForGraph(customGraph.graph, "custom");
        return;
      }
      if (!BUNDLED_GRAPH_KEYS.includes(key as BundledGraphKey)) return;
      resetForGraph(BUNDLED_GRAPHS[key as BundledGraphKey], key as BundledGraphKey);
    },
    [customGraph, resetForGraph],
  );

  const loadGraphText = useCallback(
    (text: string, fileName: string): boolean => {
      const result = parseGraphJson(text);
      if (!result.ok) {
        const shown = result.errors.slice(0, 4).join(" · ");
        const more = result.errors.length > 4 ? ` · +${result.errors.length - 4} more` : "";
        setErrorMessage(`Could not open ${fileName}: ${shown}${more}`);
        return false;
      }
      setCustomGraph({ name: fileName, graph: result.graph });
      setCustomRevision((revision) => revision + 1);
      setGraphKey("custom");
      setExpandedClusterIds(collapseToL1ExpandedClusterIds(result.graph));
      setSelectedId(null);
      setTraceSelection([]);
      setErrorMessage(null);
      return true;
    },
    [],
  );

  const handleOpenFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith(".json")) {
        setErrorMessage(`Could not open "${file.name}": expected a local .json file`);
        return;
      }
      try {
        const text = await file.text();
        loadGraphText(text, file.name);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setErrorMessage(`Could not read "${file.name}": ${detail}`);
      }
    },
    [loadGraphText],
  );

  const handleDropFile = useCallback(
    (file: File) => {
      void handleOpenFile(file);
    },
    [handleOpenFile],
  );

  const handleToggleCluster = useCallback(
    (clusterId: string) => {
      setExpandedClusterIds((current) =>
        toggleClusterExpansion(resolvedGraph, current, clusterId),
      );
      setSelectedId(clusterId);
    },
    [resolvedGraph],
  );

  const handleExpandAll = useCallback(() => {
    setExpandedClusterIds(expandAllClusterIds(resolvedGraph));
  }, [resolvedGraph]);

  const handleCollapseToL1 = useCallback(() => {
    setExpandedClusterIds(collapseToL1ExpandedClusterIds(resolvedGraph));
    setSelectedId(null);
  }, [resolvedGraph]);

  const handleNavigate = useCallback(
    (id: string) => {
      const targetNode = resolvedGraph.nodes.find((node) => node.id === id);
      if (targetNode?.role === "step") setShowSteps(true);
      setSelectedId(id);
      canvasRef.current?.focusNode(id);
    },
    [resolvedGraph],
  );

  const handleTraceModeChange = useCallback(
    (next: boolean) => {
      setTraceMode(next);
      if (!next) setTraceSelection([]);
    },
    [],
  );

  const handleTraceNodeClick = useCallback(
    (id: string, enableTrace: boolean) => {
      if (enableTrace) setTraceMode(true);
      setTraceSelection((current) => updateTraceSelection(current, id));
      setSelectedId(id);
    },
    [],
  );

  const handleClearTrace = useCallback(() => {
    setTraceSelection([]);
  }, []);

  const handleTraceFromInspector = useCallback((id: string) => {
    setTraceMode(true);
    setTraceSelection([id]);
    setSelectedId(id);
  }, []);

  const handleWorkspaceRootChange = useCallback((value: string) => {
    setWorkspaceRoot(value);
    try {
      if (value.trim().length === 0) {
        window.localStorage.removeItem("leanmaps.workspaceRoot");
      } else {
        window.localStorage.setItem("leanmaps.workspaceRoot", value);
      }
    } catch {
      // Local storage is optional; the input still works for this session.
    }
  }, []);

  return (
    <div className="app">
      <Toolbar
        graphKey={graphKey}
        graphOptions={graphOptions}
        onGraphChange={handleGraphChange}
        layer={layer}
        onLayerChange={setLayer}
        showPlumbing={showPlumbing}
        onShowPlumbingChange={setShowPlumbing}
        showTransitive={showTransitive}
        onShowTransitiveChange={setShowTransitive}
        showExternal={showExternal}
        onShowExternalChange={setShowExternal}
        showSteps={showSteps}
        onShowStepsChange={setShowSteps}
        projected={projected}
        onExpandAll={handleExpandAll}
        onCollapseToL1={handleCollapseToL1}
        onFit={() => canvasRef.current?.fit()}
        traceMode={traceMode}
        traceSelectionCount={traceSelection.length}
        onTraceModeChange={handleTraceModeChange}
        inspectorOpen={inspectorOpen}
        onInspectorToggle={() => setInspectorOpen((open) => !open)}
        onOpenFile={(file) => void handleOpenFile(file)}
        onNavigate={handleNavigate}
      />
      {errorMessage ? (
        <div className="error-banner" role="alert">
          <span className="error-banner-icon" aria-hidden="true">
            !
          </span>
          <span className="error-banner-text">{errorMessage}</span>
          <button
            type="button"
            className="error-banner-close"
            onClick={() => setErrorMessage(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}
      <div className="workspace">
        <GraphCanvas
          ref={canvasRef}
          projected={projected}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onToggleCluster={handleToggleCluster}
          onShowPlumbing={() => setShowPlumbing(true)}
          resetKey={graphRevisionKey}
          traceMode={traceMode}
          traceSelection={traceSelection}
          onTraceNodeClick={handleTraceNodeClick}
          onClearTrace={handleClearTrace}
          onDropFile={handleDropFile}
        />
        {inspectorOpen ? (
          <Inspector
            graph={resolvedGraph}
            projected={projected}
            selectedId={selectedId}
            onNavigate={handleNavigate}
            onClose={() => setInspectorOpen(false)}
            onTraceFrom={handleTraceFromInspector}
            workspaceRoot={workspaceRoot}
            onWorkspaceRootChange={handleWorkspaceRootChange}
          />
        ) : null}
      </div>
    </div>
  );
}
