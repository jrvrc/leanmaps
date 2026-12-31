import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BUNDLED_GRAPH_KEYS,
  BUNDLED_GRAPH_LABELS,
  BUNDLED_GRAPHS,
  type BundledGraphKey,
} from "./data";
import { projectFilesGraph } from "./graph/filesProjection";
import {
  collapseToL1ExpandedClusterIds,
  expandAllClusterIds,
  projectGraph,
  toggleClusterExpansion,
  type LayerMode,
  type MapLayerMode,
} from "./graph/projection";
import {
  clearUnderstoodIds,
  computeProgressSummary,
  loadUnderstoodIds,
  saveUnderstoodIds,
  toggleUnderstoodId,
  type StorageLike,
} from "./graph/progress";
import {
  decodeGraphBytes,
  fetchRemoteGraphText,
  sourceParamFromSearch,
  validateSourceUrl,
} from "./graph/remoteSource";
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

function browserStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isSupportedLocalGraphName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".json") || lower.endsWith(".json.gz") || lower.endsWith(".gz");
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
  const [lastMapLayer, setLastMapLayer] = useState<MapLayerMode>("proof");
  const [fileFilter, setFileFilter] = useState<string | null>(null);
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
  const [sourceLoadingUrl, setSourceLoadingUrl] = useState<string | null>(null);
  const [workspaceRoot, setWorkspaceRoot] = useState<string>(() => {
    try {
      return window.localStorage.getItem("leanmaps.workspaceRoot") ?? "";
    } catch {
      return "";
    }
  });
  const [understoodIds, setUnderstoodIds] = useState<Set<string>>(() =>
    loadUnderstoodIds(browserStorage(), BUNDLED_GRAPHS.sqrt2_irrational),
  );
  const canvasRef = useRef<GraphCanvasHandle | null>(null);

  useEffect(() => {
    setUnderstoodIds(loadUnderstoodIds(browserStorage(), resolvedGraph));
  }, [resolvedGraph]);

  const progress = useMemo(
    () => computeProgressSummary(resolvedGraph, understoodIds),
    [resolvedGraph, understoodIds],
  );

  const projected = useMemo(() => {
    if (layer === "files") {
      return projectFilesGraph(resolvedGraph);
    }
    return projectGraph({
      graph: resolvedGraph,
      layer,
      showPlumbing,
      showTransitive,
      showExternal,
      showSteps,
      fileFilter,
      expandedClusterIds,
    });
  }, [
    resolvedGraph,
    layer,
    showPlumbing,
    showTransitive,
    showExternal,
    showSteps,
    fileFilter,
    expandedClusterIds,
  ]);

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
    setFileFilter(null);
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
      setFileFilter(null);
      return true;
    },
    [],
  );

  // Optional ?source=<http(s) URL> remote graph loading on page load.
  useEffect(() => {
    const source = sourceParamFromSearch(window.location.search);
    if (source === null) return;
    const validation = validateSourceUrl(source);
    if (!validation.ok) {
      setErrorMessage(`Could not load ?source= graph: ${validation.error}`);
      return;
    }
    let cancelled = false;
    setSourceLoadingUrl(validation.url);
    void fetchRemoteGraphText(validation.url)
      .then((text) => {
        if (cancelled) return;
        loadGraphText(text, validation.url);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const detail = error instanceof Error ? error.message : String(error);
        setErrorMessage(`Could not load remote graph: ${detail}`);
      })
      .finally(() => {
        if (!cancelled) setSourceLoadingUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [loadGraphText]);

  const handleOpenFile = useCallback(
    async (file: File) => {
      if (!isSupportedLocalGraphName(file.name)) {
        setErrorMessage(`Could not open "${file.name}": expected a local .json or .json.gz file`);
        return;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const text = await decodeGraphBytes(bytes, file.name);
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
      if (id.startsWith("file:") || id.startsWith("folder:")) {
        setSelectedId(id);
        return;
      }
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

  const handleToggleUnderstood = useCallback(
    (id: string) => {
      setUnderstoodIds((current) => {
        const next = toggleUnderstoodId(current, id);
        saveUnderstoodIds(browserStorage(), resolvedGraph, next);
        return next;
      });
    },
    [resolvedGraph],
  );

  const handleResetProgress = useCallback(() => {
    clearUnderstoodIds(browserStorage(), resolvedGraph);
    setUnderstoodIds(new Set());
  }, [resolvedGraph]);

  const handleLayerChange = useCallback(
    (next: LayerMode) => {
      if (next !== "files") setLastMapLayer(next);
      if ((layer === "files") !== (next === "files")) {
        setSelectedId(null);
        setTraceSelection([]);
      }
      setLayer(next);
    },
    [layer],
  );

  const handleOpenFileInMap = useCallback(
    (fileKey: string, declarationId?: string | null) => {
      setFileFilter(fileKey);
      setLayer(lastMapLayer);
      setTraceSelection([]);
      if (declarationId) {
        const declaration = resolvedGraph.nodes.find((node) => node.id === declarationId);
        if (declaration?.role === "step") setShowSteps(true);
        const containingClusters = resolvedGraph.clusters
          .filter((cluster) => cluster.memberIds.includes(declarationId))
          .map((cluster) => cluster.id);
        if (containingClusters.length > 0) {
          setExpandedClusterIds((current) =>
            [...new Set([...current, ...containingClusters])].sort(),
          );
        }
        setSelectedId(declarationId);
      } else {
        setSelectedId(null);
      }
    },
    [resolvedGraph, lastMapLayer],
  );

  const handleClearFileFilter = useCallback(() => {
    setFileFilter(null);
  }, []);

  return (
    <div className="app">
      <Toolbar
        graphKey={graphKey}
        graphOptions={graphOptions}
        onGraphChange={handleGraphChange}
        layer={layer}
        onLayerChange={handleLayerChange}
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
        progress={progress}
        onResetProgress={handleResetProgress}
        fileFilter={fileFilter}
        onClearFileFilter={handleClearFileFilter}
      />
      {sourceLoadingUrl ? (
        <div className="loading-banner" role="status" aria-live="polite">
          <span className="loading-banner-spinner" aria-hidden="true" />
          <span>Loading graph from {sourceLoadingUrl}…</span>
        </div>
      ) : null}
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
          understoodIds={understoodIds}
          progressByClusterId={progress.byClusterId}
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
            understoodIds={understoodIds}
            onToggleUnderstood={handleToggleUnderstood}
            onOpenFileInMap={handleOpenFileInMap}
          />
        ) : null}
      </div>
    </div>
  );
}
