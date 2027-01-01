import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { LayerMode, ProjectedGraph } from "../graph/projection";
import type { ReadingLens } from "../graph/plain";
import type { ProgressSummary } from "../graph/progress";

export interface GraphOption {
  value: string;
  label: string;
}

interface ToolbarProps {
  graphKey: string;
  graphOptions: GraphOption[];
  onGraphChange: (key: string) => void;
  layer: LayerMode;
  onLayerChange: (layer: LayerMode) => void;
  showPlumbing: boolean;
  onShowPlumbingChange: (value: boolean) => void;
  showTransitive: boolean;
  onShowTransitiveChange: (value: boolean) => void;
  showExternal: boolean;
  onShowExternalChange: (value: boolean) => void;
  showSteps: boolean;
  onShowStepsChange: (value: boolean) => void;
  projected: ProjectedGraph;
  onExpandAll: () => void;
  onCollapseToL1: () => void;
  onFit: () => void;
  traceMode: boolean;
  traceSelectionCount: number;
  onTraceModeChange: (value: boolean) => void;
  inspectorOpen: boolean;
  onInspectorToggle: () => void;
  briefOpen: boolean;
  onBriefToggle: () => void;
  onOpenFile: (file: File) => void;
  onOpenBundleFiles: (files: File[]) => void;
  onNavigate: (id: string) => void;
  progress: ProgressSummary;
  onResetProgress: () => void;
  fileFilter: string | null;
  onClearFileFilter: () => void;
  lens: ReadingLens;
  onLensChange: (lens: ReadingLens) => void;
  storyActive: boolean;
  onStoryToggle: () => void;
}

const LAYERS: { value: LayerMode; label: string; hint: string }[] = [
  { value: "proof", label: "Proof", hint: "Proof / value dependency edges" },
  { value: "statement", label: "Statement", hint: "Statement / type dependency edges" },
  { value: "both", label: "Both", hint: "Proof and statement edges" },
  { value: "files", label: "Files", hint: "Files & imports: one node per source file/module" },
];

export function Toolbar({
  graphKey,
  graphOptions,
  onGraphChange,
  layer,
  onLayerChange,
  showPlumbing,
  onShowPlumbingChange,
  showTransitive,
  onShowTransitiveChange,
  showExternal,
  onShowExternalChange,
  showSteps,
  onShowStepsChange,
  projected,
  onExpandAll,
  onCollapseToL1,
  onFit,
  traceMode,
  traceSelectionCount,
  onTraceModeChange,
  inspectorOpen,
  onInspectorToggle,
  briefOpen,
  onBriefToggle,
  onOpenFile,
  onOpenBundleFiles,
  onNavigate,
  progress,
  onResetProgress,
  fileFilter,
  onClearFileFilter,
  lens,
  onLensChange,
  storyActive,
  onStoryToggle,
}: ToolbarProps) {
  const { stats, warnings } = projected;
  const filesMode = projected.layer === "files";
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bundleInputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const supportsDirectoryInput =
    typeof document !== "undefined" &&
    "webkitdirectory" in document.createElement("input");

  const focusTargets = useMemo(() => {
    const targets: Array<{ id: string; label: string }> = [];
    for (const node of projected.nodes) {
      const label =
        node.kind === "declaration"
          ? node.node.name
          : node.kind === "file"
            ? `file ${node.label}`
            : `chapter ${node.label}`;
      targets.push({ id: node.id, label });
    }
    return targets.sort((a, b) =>
      a.label < b.label ? -1 : a.label > b.label ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
  }, [projected]);

  const handleFocusSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const needle = query.trim().toLowerCase();
    if (!needle) return;
    const exact = focusTargets.find(
      (target) => target.label.toLowerCase() === needle || target.id.toLowerCase() === needle,
    );
    const prefix = focusTargets.find((target) => target.label.toLowerCase().startsWith(needle));
    const includes = focusTargets.find((target) => target.label.toLowerCase().includes(needle));
    const match = exact ?? prefix ?? includes;
    if (match) {
      onNavigate(match.id);
      setQuery("");
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onOpenFile(file);
  };

  const handleBundleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length > 0) onOpenBundleFiles(files);
  };

  return (
    <header className="toolbar">
      <div className="toolbar-brand">
        <span className="brand-mark" aria-hidden="true">
          ◈
        </span>
        <div>
          <div className="brand-title">proofzoom</div>
          <div className="brand-subtitle">Lean 4 proof dependency map</div>
        </div>
      </div>

      <div className="toolbar-group">
        <label className="control-label" htmlFor="graph-select">
          Graph
        </label>
        <select
          id="graph-select"
          className="graph-select"
          value={graphKey}
          onChange={(event) => onGraphChange(event.target.value)}
        >
          {graphOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div className="toolbar-group toolbar-search">
        <label className="control-label" htmlFor="focus-search">
          Find
        </label>
        <form className="focus-search-form" onSubmit={handleFocusSearch}>
          <input
            id="focus-search"
            className="focus-search-input"
            list="focus-search-targets"
            value={query}
            placeholder="Declaration or chapter…"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
          />
          <datalist id="focus-search-targets">
            {focusTargets.slice(0, 500).map((target) => (
              <option key={`${target.id}:${target.label}`} value={target.label} />
            ))}
          </datalist>
          <button type="submit" className="action-button" title="Focus the first matching visible item">
            Go
          </button>
        </form>
      </div>

      <div className="toolbar-group">
        <span className="control-label">Layer</span>
        <div className="segmented" role="group" aria-label="Dependency layer">
          {LAYERS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`segmented-button ${layer === item.value ? "is-active" : ""}`}
              aria-pressed={layer === item.value}
              title={item.hint}
              onClick={() => onLayerChange(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="toolbar-group">
        <span className="control-label">Filters</span>
        <div className="pill-row">
          {!filesMode ? (
            <>
              <button
                type="button"
                className={`toggle-pill ${showPlumbing ? "is-active" : ""}`}
                aria-pressed={showPlumbing}
                title="Show deterministically folded plumbing / boilerplate declarations"
                onClick={() => onShowPlumbingChange(!showPlumbing)}
              >
                <span className={`pill-dot ${showPlumbing ? "on" : ""}`} />
                Plumbing
                {!showPlumbing && stats.foldedPlumbingCount > 0 ? (
                  <span className="count-pill">{stats.foldedPlumbingCount} folded</span>
                ) : (
                  <span className="count-pill muted">{stats.totalPlumbingCount}</span>
                )}
              </button>

              <button
                type="button"
                className={`toggle-pill ${showTransitive ? "is-active" : ""}`}
                aria-pressed={showTransitive}
                title="Show transitive proof edges (marked, never deleted by the extractor)"
                onClick={() => onShowTransitiveChange(!showTransitive)}
              >
                <span className={`pill-dot ${showTransitive ? "on" : ""}`} />
                Transitive
              </button>

              <button
                type="button"
                className={`toggle-pill ${showExternal ? "is-active" : ""}`}
                aria-pressed={showExternal}
                title="Show external core / Std / Mathlib declarations"
                onClick={() => onShowExternalChange(!showExternal)}
              >
                <span className={`pill-dot ${showExternal ? "on" : ""}`} />
                External
                {!showExternal && stats.hiddenExternalCount > 0 ? (
                  <span className="count-pill">{stats.hiddenExternalCount} hidden</span>
                ) : null}
              </button>

              <button
                type="button"
                className={`toggle-pill step-pill ${showSteps ? "is-active" : ""}`}
                aria-pressed={showSteps}
                title="Show L3 internal proof steps (have/let/induction/cases/calc/tactic) inside their owning declaration's cluster"
                onClick={() => onShowStepsChange(!showSteps)}
              >
                <span className={`pill-dot ${showSteps ? "on" : ""}`} />
                L3 Steps
                <span className={`count-pill ${stats.totalStepCount === 0 ? "muted" : ""}`}>
                  {showSteps ? stats.renderedStepCount : stats.totalStepCount}
                </span>
              </button>
            </>
          ) : null}

          <button
            type="button"
            className={`toggle-pill trace-pill ${traceMode ? "is-active" : ""}`}
            aria-pressed={traceMode}
            title="Trace mode: click one node for cones, or two nodes for a shortest dependency path (Shift-click works anytime)"
            onClick={() => onTraceModeChange(!traceMode)}
          >
            <span className={`pill-dot ${traceMode ? "on" : ""}`} />
            Trace
            {traceMode ? (
              <span className="count-pill">{traceSelectionCount}/2</span>
            ) : null}
          </button>
        </div>
      </div>

      <div className="toolbar-group toolbar-actions">
        <button
          type="button"
          className="action-button"
          title="Open a schema-valid proofzoom JSON file"
          onClick={() => fileInputRef.current?.click()}
        >
          Open JSON
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.json.gz,.gz,application/json,application/gzip"
          className="file-input-hidden"
          onChange={handleFileChange}
        />
        <button
          type="button"
          className="action-button"
          title="Open a local sharded tile bundle folder (manifest.json + skeleton.json.gz + details/)"
          onClick={() => bundleInputRef.current?.click()}
        >
          Open bundle
        </button>
        <input
          ref={(element) => {
            bundleInputRef.current = element;
            if (element && supportsDirectoryInput) {
              element.setAttribute("webkitdirectory", "");
              element.setAttribute("directory", "");
            }
          }}
          type="file"
          multiple
          accept=".json,.gz,application/json,application/gzip"
          className="file-input-hidden"
          onChange={handleBundleChange}
        />
        <button type="button" className="action-button" onClick={onExpandAll}>
          Expand all
        </button>
        <button type="button" className="action-button" onClick={onCollapseToL1}>
          Collapse to L1
        </button>
        <button type="button" className="action-button primary" onClick={onFit}>
          Fit
        </button>
        <button
          type="button"
          className={`action-button story-toggle ${storyActive ? "is-active" : ""}`}
          aria-pressed={storyActive}
          title="Story Mode — guided step-by-step walkthrough of the proof"
          onClick={onStoryToggle}
        >
          Story
        </button>
        <button
          type="button"
          className={`action-button ${briefOpen ? "is-active" : ""}`}
          aria-pressed={briefOpen}
          title={briefOpen ? "Hide Proof Brief drawer" : "Show Proof Brief drawer"}
          onClick={onBriefToggle}
        >
          Brief
        </button>
        <button
          type="button"
          className={`action-button ${inspectorOpen ? "is-active" : ""}`}
          aria-pressed={inspectorOpen}
          title={inspectorOpen ? "Hide inspector drawer" : "Show inspector drawer"}
          onClick={onInspectorToggle}
        >
          Inspector
        </button>
      </div>

      <div className="toolbar-group toolbar-lens-group">
        <span className="control-label">Reading</span>
        <div className="segmented lens-segmented" role="group" aria-label="Reading lens">
          <button
            type="button"
            className={`segmented-button ${lens === "plain" ? "is-active" : ""}`}
            aria-pressed={lens === "plain"}
            title="Plain reading lens — simplified for reading; exact Lean stays available"
            onClick={() => onLensChange("plain")}
          >
            Plain
          </button>
          <button
            type="button"
            className={`segmented-button ${lens === "lean" ? "is-active" : ""}`}
            aria-pressed={lens === "lean"}
            title="Lean reading lens — exact Lean statements and metadata"
            onClick={() => onLensChange("lean")}
          >
            Lean
          </button>
        </div>
      </div>

      <div className="toolbar-stats">
        {fileFilter ? (
          <span className="file-filter-chip" title={`Declaration map filtered to ${fileFilter}`}>
            File: {fileFilter}
            <button
              type="button"
              className="file-filter-clear"
              aria-label="Clear file filter"
              onClick={onClearFileFilter}
            >
              ✕
            </button>
          </span>
        ) : null}
        {filesMode ? (
          <span>
            {stats.fileCount ?? 0} files · {stats.folderCount ?? 0} folders ·{" "}
            {stats.projectedEdgeCount} cross-file edges
          </span>
        ) : (
          <span>
            {stats.renderedDeclarationNodes} declarations
            {stats.totalStepCount > 0
              ? ` · ${stats.renderedStepCount}/${stats.totalStepCount} steps`
              : ""}{" "}
            · {stats.collapsedClusterNodes} chapters · {stats.projectedEdgeCount} edges
          </span>
        )}
        {stats.bundledEdgeCount > 0 ? (
          <span className="stat-accent">{stats.bundledEdgeCount} bundled</span>
        ) : null}
        {warnings.containsSorry ? <span className="warning-chip sorry">contains sorry</span> : null}
        {warnings.containsNonStandardAxiom ? (
          <span className="warning-chip axiom">non-standard axiom</span>
        ) : null}
        {warnings.containsNativeDecide ? (
          <span className="warning-chip trust" title="Depends on compiler-trust native_decide axioms">
            native_decide
          </span>
        ) : null}
        <span className="progress-controls" title="Reading progress is stored only in this browser">
          <span className="progress-text">
            Understood {progress.overall.done}/{progress.overall.total}
          </span>
          <button
            type="button"
            className="reset-progress-button"
            disabled={progress.overall.done === 0}
            onClick={onResetProgress}
          >
            Reset progress
          </button>
        </span>
      </div>
    </header>
  );
}
