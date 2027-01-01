import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BUNDLED_GRAPH_KEYS,
  BUNDLED_GRAPH_LABELS,
  loadBundledGraph,
  type BundledGraphKey,
} from "./data/bundled";
import {
  createLocalBundleReader,
  createRemoteBundleReader,
  loadBundleDetailShard,
  loadBundleFromReader,
  mergeDetailShard,
  normalizeLocalBundlePaths,
  type BundleLoadResult,
  type BundleManifest,
  type BundleReader,
} from "./graph/bundle";
import { projectFilesGraph } from "./graph/filesProjection";
import {
  LARGE_EXPANSION_DOM_NODE_THRESHOLD,
  collapseToL1ExpandedClusterIds,
  expandAllClusterIds,
  projectGraph,
  projectedDomNodeCount,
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
  bundleParamFromSearch,
  decodeGraphBytes,
  fetchRemoteGraphText,
  sourceParamFromSearch,
  validateBundleUrl,
  validateSourceUrl,
} from "./graph/remoteSource";
import { updateTraceSelection } from "./graph/trace";
import { parseGraphJson } from "./graph/validateGraph";
import {
  buildStoryWalkthrough,
  type StoryWalkthrough,
} from "./graph/story";
import {
  clampStoryIndex,
  loadLensPreference,
  parseLensParam,
  parseStoryIndexParam,
  saveLensPreference,
  withViewParams,
} from "./graph/urlView";
import type { ReadingLens } from "./graph/plain";
import { GraphCanvas, type GraphCanvasHandle } from "./components/GraphCanvas";
const BriefDrawer = lazy(() =>
  import("./components/BriefDrawer").then((module) => ({ default: module.BriefDrawer })),
);
import { Inspector } from "./components/Inspector";
import { Toolbar, type GraphOption } from "./components/Toolbar";
import type { ProgressSummary } from "./graph/progress";
import type { Graph } from "./types";

type GraphKey = BundledGraphKey | "custom";

const EMPTY_PROGRESS: ProgressSummary = {
  overall: { done: 0, total: 0 },
  byClusterId: {},
};

interface CustomGraph {
  name: string;
  graph: Graph;
}

interface ActiveBundleState {
  manifest: BundleManifest;
  reader: BundleReader;
  loadedModules: Set<string>;
  loadingModules: Set<string>;
  detailErrors: Record<string, string>;
}

const WORKSPACE_ROOT_KEY = "proofzoom.workspaceRoot";
const LEGACY_WORKSPACE_ROOT_KEY = "leanmaps.workspaceRoot";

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
  const [bundledGraphs, setBundledGraphs] = useState<
    Partial<Record<BundledGraphKey, Graph>>
  >({});
  const [bundledLoadNonce, setBundledLoadNonce] = useState(0);
  const [customGraph, setCustomGraph] = useState<CustomGraph | null>(null);
  const [customRevision, setCustomRevision] = useState(0);
  const [activeBundle, setActiveBundle] = useState<ActiveBundleState | null>(null);
  const bundleTokenRef = useRef(0);
  const bundleInflightRef = useRef<Map<string, Promise<void>>>(new Map());
  const [pendingLargeExpansion, setPendingLargeExpansion] = useState<{
    expanded: string[];
    nodeCount: number;
  } | null>(null);

  const resolvedGraph: Graph | null =
    graphKey === "custom"
      ? customGraph?.graph ?? null
      : bundledGraphs[graphKey] ?? null;

  const [layer, setLayer] = useState<LayerMode>("proof");
  const [lastMapLayer, setLastMapLayer] = useState<MapLayerMode>("proof");
  const [lens, setLens] = useState<ReadingLens>(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return parseLensParam(search) ?? loadLensPreference(browserStorage());
  });
  const [storyIndex, setStoryIndex] = useState<number | null>(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return parseStoryIndexParam(search);
  });
  const [fileFilter, setFileFilter] = useState<string | null>(null);
  const [showPlumbing, setShowPlumbing] = useState(false);
  const [showTransitive, setShowTransitive] = useState(false);
  const [showExternal, setShowExternal] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [expandedClusterIds, setExpandedClusterIds] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [briefOpen, setBriefOpen] = useState(false);
  const [traceMode, setTraceMode] = useState(false);
  const [traceSelection, setTraceSelection] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sourceLoadingUrl, setSourceLoadingUrl] = useState<string | null>(null);
  const [workspaceRoot, setWorkspaceRoot] = useState<string>(() => {
    try {
      return (
        window.localStorage.getItem(WORKSPACE_ROOT_KEY) ??
        window.localStorage.getItem(LEGACY_WORKSPACE_ROOT_KEY) ??
        ""
      );
    } catch {
      return "";
    }
  });
  const [understoodIds, setUnderstoodIds] = useState<Set<string>>(() => new Set());
  const canvasRef = useRef<GraphCanvasHandle | null>(null);

  useEffect(() => {
    if (!resolvedGraph) return;
    setUnderstoodIds(loadUnderstoodIds(browserStorage(), resolvedGraph));
  }, [resolvedGraph]);

  const progress = useMemo(
    () => (resolvedGraph ? computeProgressSummary(resolvedGraph, understoodIds) : EMPTY_PROGRESS),
    [resolvedGraph, understoodIds],
  );

  const projected = useMemo(() => {
    if (!resolvedGraph) return null;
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

  const storyWalkthrough = useMemo<StoryWalkthrough | null>(
    () => (resolvedGraph ? buildStoryWalkthrough(resolvedGraph) : null),
    [resolvedGraph],
  );

  // Clamp a shared ?story=<index> once the walkthrough exists (and exit
  // gracefully if the graph has no stops).
  useEffect(() => {
    if (storyIndex === null || !storyWalkthrough) return;
    const clamped = clampStoryIndex(storyIndex, storyWalkthrough.stops.length);
    if (clamped !== storyIndex) setStoryIndex(clamped);
  }, [storyIndex, storyWalkthrough]);

  // Keep ?lens=plain and ?story=<index> shareable without disturbing
  // ?source= / ?bundle= parameters.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const nextSearch = withViewParams(window.location.search, lens, storyIndex);
    if (nextSearch === window.location.search) return;
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${nextSearch}${window.location.hash}`,
    );
  }, [lens, storyIndex]);

  useEffect(() => {
    if (storyIndex === null || !storyWalkthrough) return;
    const stop = storyWalkthrough.stops[storyIndex];
    if (!stop || stop.nodeIds.length === 0) return;
    const graphNodeId = stop.nodeIds[0]!;
    const representative = projected?.representativeByNodeId[graphNodeId] ?? null;
    setSelectedId(representative ?? graphNodeId);
  }, [projected, storyIndex, storyWalkthrough]);

  const handleLensChange = useCallback((next: ReadingLens) => {
    setLens(next);
    saveLensPreference(browserStorage(), next);
  }, []);

  const handleStoryToggle = useCallback(() => {
    if (storyIndex !== null) {
      setStoryIndex(null);
      return;
    }
    if (layer === "files") setLayer(lastMapLayer);
    setTraceMode(false);
    setTraceSelection([]);
    setStoryIndex(0);
  }, [lastMapLayer, layer, storyIndex]);

  const handleStoryGoTo = useCallback(
    (index: number) => {
      if (!storyWalkthrough) return;
      setStoryIndex(clampStoryIndex(index, storyWalkthrough.stops.length));
    },
    [storyWalkthrough],
  );

  const handleStoryPrev = useCallback(() => {
    setStoryIndex((current) => {
      if (current === null) return current;
      return Math.max(0, current - 1);
    });
  }, []);

  const handleStoryNext = useCallback(() => {
    setStoryIndex((current) => {
      if (current === null || !storyWalkthrough || storyWalkthrough.stops.length === 0) {
        return current;
      }
      return Math.min(storyWalkthrough.stops.length - 1, current + 1);
    });
  }, [storyWalkthrough]);

  const handleStoryExit = useCallback(() => {
    setStoryIndex(null);
  }, []);

  useEffect(() => {
    if (storyIndex === null || !storyWalkthrough) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable
        ) {
          return;
        }
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        handleStoryPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        handleStoryNext();
      } else if (event.key === "Escape") {
        event.preventDefault();
        handleStoryExit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleStoryExit, handleStoryNext, handleStoryPrev, storyIndex, storyWalkthrough]);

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

  const clearActiveBundle = useCallback(() => {
    bundleTokenRef.current += 1;
    bundleInflightRef.current.clear();
    setActiveBundle(null);
  }, []);

  const resetForGraph = useCallback((nextGraph: Graph, nextKey: GraphKey) => {
    setGraphKey(nextKey);
    setExpandedClusterIds(collapseToL1ExpandedClusterIds(nextGraph));
    setSelectedId(null);
    setTraceSelection([]);
    setErrorMessage(null);
    setFileFilter(null);
    setPendingLargeExpansion(null);
  }, []);

  // Lazily fetch the selected bundled fixture as a gzipped static asset so
  // the initial JS bundle does not inline every demo graph.
  useEffect(() => {
    if (graphKey === "custom") return;
    if (bundledGraphs[graphKey]) return;
    let cancelled = false;
    void loadBundledGraph(graphKey)
      .then((graph) => {
        if (cancelled) return;
        setBundledGraphs((previous) =>
          previous[graphKey] === graph ? previous : { ...previous, [graphKey]: graph },
        );
        resetForGraph(graph, graphKey);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const detail = error instanceof Error ? error.message : String(error);
        setErrorMessage(`Could not load bundled graph ${graphKey}: ${detail}`);
      });
    return () => {
      cancelled = true;
    };
  }, [bundledGraphs, bundledLoadNonce, graphKey, resetForGraph]);

  const applyBundleLoaded = useCallback(
    (name: string, loaded: BundleLoadResult, reader: BundleReader) => {
      bundleTokenRef.current += 1;
      bundleInflightRef.current.clear();
      setActiveBundle({
        manifest: loaded.manifest,
        reader,
        loadedModules: new Set(),
        loadingModules: new Set(),
        detailErrors: {},
      });
      setCustomGraph({ name: `${loaded.manifest.title} (bundle)`, graph: loaded.graph });
      setCustomRevision((revision) => revision + 1);
      setGraphKey("custom");
      setExpandedClusterIds(collapseToL1ExpandedClusterIds(loaded.graph));
      setSelectedId(null);
      setTraceSelection([]);
      setErrorMessage(null);
      setFileFilter(null);
      setPendingLargeExpansion(null);
      void name;
    },
    [],
  );

  const handleGraphChange = useCallback(
    (key: string) => {
      if (key === "custom") {
        if (!customGraph) return;
        resetForGraph(customGraph.graph, "custom");
        return;
      }
      if (!BUNDLED_GRAPH_KEYS.includes(key as BundledGraphKey)) return;
      clearActiveBundle();
      const loaded = bundledGraphs[key as BundledGraphKey];
      if (loaded) {
        resetForGraph(loaded, key as BundledGraphKey);
        return;
      }
      setGraphKey(key as BundledGraphKey);
      setSelectedId(null);
      setErrorMessage(null);
    },
    [bundledGraphs, clearActiveBundle, customGraph, resetForGraph],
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
      clearActiveBundle();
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
    [clearActiveBundle],
  );

  // Optional ?source=<http(s) URL> remote graph loading on page load.
  useEffect(() => {
    if (bundleParamFromSearch(window.location.search) !== null) return;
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

  // Optional ?bundle=<http(s) manifest/directory URL> lazy tile bundle loading.
  useEffect(() => {
    const bundleParam = bundleParamFromSearch(window.location.search);
    if (bundleParam === null) return;
    const validation = validateBundleUrl(bundleParam);
    if (!validation.ok) {
      setErrorMessage(`Could not load ?bundle= graph: ${validation.error}`);
      return;
    }
    let cancelled = false;
    setSourceLoadingUrl(validation.manifestUrl);
    const reader = createRemoteBundleReader(validation.manifestUrl);
    void loadBundleFromReader(reader)
      .then((loaded) => {
        if (cancelled) return;
        applyBundleLoaded(validation.directoryUrl, loaded, reader);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const detail = error instanceof Error ? error.message : String(error);
        setErrorMessage(`Could not load remote bundle: ${detail}`);
      })
      .finally(() => {
        if (!cancelled) setSourceLoadingUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [applyBundleLoaded]);

  const handleOpenBundleFiles = useCallback(
    async (files: File[]) => {
      try {
        const descriptors = files.map((file) => ({
          name: file.name,
          relativePath:
            (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "",
        }));
        const normalized = normalizeLocalBundlePaths(descriptors);
        if (!normalized.has("manifest.json")) {
          setErrorMessage(
            "Could not open local bundle: the selected folder/files do not include manifest.json",
          );
          return;
        }
        const fileMap = new Map<string, File>();
        for (const [relativePath, index] of normalized) {
          const file = files[index];
          if (file) fileMap.set(relativePath, file);
        }
        const reader = createLocalBundleReader(fileMap);
        const loaded = await loadBundleFromReader(reader);
        applyBundleLoaded("local bundle", loaded, reader);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setErrorMessage(`Could not open local bundle: ${detail}`);
      }
    },
    [applyBundleLoaded],
  );

  const loadBundleModule = useCallback(
    (moduleName: string) => {
      if (!activeBundle) return;
      if (
        activeBundle.loadedModules.has(moduleName) ||
        activeBundle.loadingModules.has(moduleName) ||
        bundleInflightRef.current.has(moduleName)
      ) {
        return;
      }
      const bundle = activeBundle;
      const token = bundleTokenRef.current;
      setActiveBundle((previous) =>
        previous && previous.manifest === bundle.manifest
          ? {
              ...previous,
              loadingModules: new Set(previous.loadingModules).add(moduleName),
            }
          : previous,
      );
      const promise = loadBundleDetailShard(bundle.reader, bundle.manifest, moduleName)
        .then((shard) => {
          if (token !== bundleTokenRef.current) return;
          setCustomGraph((previous) =>
            previous
              ? { ...previous, graph: mergeDetailShard(previous.graph, shard) }
              : previous,
          );
          setActiveBundle((previous) => {
            if (!previous || previous.manifest !== bundle.manifest) return previous;
            const loadedModules = new Set(previous.loadedModules);
            loadedModules.add(moduleName);
            const loadingModules = new Set(previous.loadingModules);
            loadingModules.delete(moduleName);
            const detailErrors = { ...previous.detailErrors };
            delete detailErrors[moduleName];
            return { ...previous, loadedModules, loadingModules, detailErrors };
          });
        })
        .catch((error: unknown) => {
          if (token !== bundleTokenRef.current) return;
          const detail = error instanceof Error ? error.message : String(error);
          setActiveBundle((previous) => {
            if (!previous || previous.manifest !== bundle.manifest) return previous;
            const loadingModules = new Set(previous.loadingModules);
            loadingModules.delete(moduleName);
            return {
              ...previous,
              loadingModules,
              detailErrors: { ...previous.detailErrors, [moduleName]: detail },
            };
          });
          setErrorMessage(`Could not load detail shard for module "${moduleName}": ${detail}`);
        })
        .finally(() => {
          bundleInflightRef.current.delete(moduleName);
        });
      bundleInflightRef.current.set(moduleName, promise);
    },
    [activeBundle],
  );

  // Lazy-fetch details when a node is selected in the inspector.
  useEffect(() => {
    if (!activeBundle || !selectedId || !resolvedGraph) return;
    const node = resolvedGraph.nodes.find((candidate) => candidate.id === selectedId);
    if (node) loadBundleModule(node.module);
  }, [activeBundle, loadBundleModule, resolvedGraph, selectedId]);

  // Lazy-fetch details for rendered L3 step nodes when steps are expanded.
  useEffect(() => {
    if (!activeBundle || !showSteps || !projected) return;
    const modules = new Set<string>();
    for (const node of projected.nodes) {
      if (node.kind === "declaration" && node.isStep) modules.add(node.node.module);
    }
    for (const moduleName of [...modules].sort()) loadBundleModule(moduleName);
  }, [activeBundle, loadBundleModule, projected, showSteps]);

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
      if (!resolvedGraph) return;
      setExpandedClusterIds((current) =>
        toggleClusterExpansion(resolvedGraph, current, clusterId),
      );
      setSelectedId(clusterId);
    },
    [resolvedGraph],
  );

  const handleExpandAll = useCallback(() => {
    if (!resolvedGraph) return;
    const next = expandAllClusterIds(resolvedGraph);
    if (layer !== "files") {
      const nextProjected = projectGraph({
        graph: resolvedGraph,
        layer,
        showPlumbing,
        showTransitive,
        showExternal,
        showSteps,
        fileFilter,
        expandedClusterIds: next,
      });
      const count = projectedDomNodeCount(nextProjected);
      if (count > LARGE_EXPANSION_DOM_NODE_THRESHOLD) {
        setPendingLargeExpansion({ expanded: next, nodeCount: count });
        return;
      }
    }
    setPendingLargeExpansion(null);
    setExpandedClusterIds(next);
  }, [
    fileFilter,
    layer,
    resolvedGraph,
    showExternal,
    showPlumbing,
    showSteps,
    showTransitive,
  ]);

  const handleCollapseToL1 = useCallback(() => {
    if (!resolvedGraph) return;
    setExpandedClusterIds(collapseToL1ExpandedClusterIds(resolvedGraph));
    setSelectedId(null);
  }, [resolvedGraph]);

  const handleNavigate = useCallback(
    (id: string) => {
      if (!resolvedGraph) return;
      const targetNode = resolvedGraph.nodes.find((node) => node.id === id);
      if (targetNode?.role === "step") setShowSteps(true);
      if (id.startsWith("file:") || id.startsWith("folder:")) {
        setSelectedId(id);
        return;
      }
      if (targetNode) {
        if (targetNode.role === "external") setShowExternal(true);
        if (targetNode.isPlumbing || targetNode.role === "plumbing") setShowPlumbing(true);
        if (layer === "files") setLayer(lastMapLayer);
        const representative = projected?.representativeByNodeId[id] ?? null;
        const hiddenInSummary =
          representative === null || representative.startsWith("cluster:");
        if (hiddenInSummary) {
          const containing = resolvedGraph.clusters
            .filter((cluster) => cluster.memberIds.includes(id))
            .map((cluster) => cluster.id);
          if (containing.length > 0) {
            setExpandedClusterIds((current) =>
              [...new Set([...current, ...containing])].sort(),
            );
          }
        }
      }
      setSelectedId(id);
      canvasRef.current?.focusNode(id);
    },
    [lastMapLayer, layer, projected, resolvedGraph],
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
        window.localStorage.removeItem(WORKSPACE_ROOT_KEY);
        window.localStorage.removeItem(LEGACY_WORKSPACE_ROOT_KEY);
      } else {
        window.localStorage.setItem(WORKSPACE_ROOT_KEY, value);
        window.localStorage.removeItem(LEGACY_WORKSPACE_ROOT_KEY);
      }
    } catch {
      // Local storage is optional; the input still works for this session.
    }
  }, []);

  const handleToggleUnderstood = useCallback(
    (id: string) => {
      if (!resolvedGraph) return;
      setUnderstoodIds((current) => {
        const next = toggleUnderstoodId(current, id);
        saveUnderstoodIds(browserStorage(), resolvedGraph, next);
        return next;
      });
    },
    [resolvedGraph],
  );

  const handleResetProgress = useCallback(() => {
    if (!resolvedGraph) return;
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
      if (!resolvedGraph) return;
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

  const selectedGraphNode = useMemo(() => {
    if (!selectedId || !resolvedGraph) return null;
    if (
      selectedId.startsWith("file:") ||
      selectedId.startsWith("folder:") ||
      selectedId.startsWith("cluster:")
    ) {
      return null;
    }
    return resolvedGraph.nodes.find((node) => node.id === selectedId) ?? null;
  }, [resolvedGraph, selectedId]);

  const detailStatus = useMemo(() => {
    if (!activeBundle || !selectedGraphNode) return null;
    const moduleName = selectedGraphNode.module;
    return {
      module: moduleName,
      loaded: activeBundle.loadedModules.has(moduleName),
      loading: activeBundle.loadingModules.has(moduleName),
      error: activeBundle.detailErrors[moduleName] ?? null,
    };
  }, [activeBundle, selectedGraphNode]);

  if (!resolvedGraph || !projected) {
    return (
      <div className="app">
        {errorMessage ? (
          <div className="error-banner" role="alert">
            <span className="error-banner-icon" aria-hidden="true">
              !
            </span>
            <span className="error-banner-text">{errorMessage}</span>
            <button
              type="button"
              className="error-banner-close"
              onClick={() => {
                setErrorMessage(null);
                setBundledLoadNonce((nonce) => nonce + 1);
              }}
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="loading-banner" role="status" aria-live="polite">
            <span className="loading-banner-spinner" aria-hidden="true" />
            <span>Loading graph…</span>
          </div>
        )}
      </div>
    );
  }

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
        briefOpen={briefOpen}
        onBriefToggle={() => setBriefOpen((open) => !open)}
        onOpenFile={(file) => void handleOpenFile(file)}
        onOpenBundleFiles={(files) => void handleOpenBundleFiles(files)}
        onNavigate={handleNavigate}
        progress={progress}
        onResetProgress={handleResetProgress}
        fileFilter={fileFilter}
        onClearFileFilter={handleClearFileFilter}
        lens={lens}
        onLensChange={handleLensChange}
        storyActive={storyIndex !== null}
        onStoryToggle={handleStoryToggle}
      />
      {sourceLoadingUrl ? (
        <div className="loading-banner" role="status" aria-live="polite">
          <span className="loading-banner-spinner" aria-hidden="true" />
          <span>Loading graph/bundle from {sourceLoadingUrl}…</span>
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
      {pendingLargeExpansion ? (
        <div className="expansion-warning-banner" role="alertdialog" aria-label="Large expansion warning">
          <span className="expansion-warning-text">
            Expand all would render <strong>{pendingLargeExpansion.nodeCount}</strong> nodes at once
            (above the {LARGE_EXPANSION_DOM_NODE_THRESHOLD}-node guard). Consider expanding one
            chapter at a time, or use <strong>Find</strong> / <strong>Files</strong> instead.
          </span>
          <button
            type="button"
            className="action-button"
            onClick={() => {
              setExpandedClusterIds(pendingLargeExpansion.expanded);
              setPendingLargeExpansion(null);
            }}
          >
            Expand anyway
          </button>
          <button
            type="button"
            className="action-button"
            onClick={() => setPendingLargeExpansion(null)}
          >
            Cancel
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
          lens={lens}
          storyWalkthrough={storyWalkthrough}
          storyIndex={storyIndex}
          onStoryPrev={handleStoryPrev}
          onStoryNext={handleStoryNext}
          onStoryGoTo={handleStoryGoTo}
          onStoryExit={handleStoryExit}
        />
        {briefOpen ? (
          <Suspense
            fallback={
              <aside className="brief-drawer" aria-label="Proof Brief">
                <div className="brief-subtitle">proofzoom · loading Proof Brief…</div>
              </aside>
            }
          >
            <BriefDrawer
              key={graphRevisionKey}
              graph={resolvedGraph}
              selectedId={selectedId}
              onNavigate={handleNavigate}
              onClose={() => setBriefOpen(false)}
            />
          </Suspense>
        ) : inspectorOpen ? (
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
            detailStatus={detailStatus}
            lens={lens}
            onLensChange={handleLensChange}
          />
        ) : null}
      </div>
    </div>
  );
}
