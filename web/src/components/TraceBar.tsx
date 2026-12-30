import type { TraceHighlight } from "../graph/trace";

interface TraceBarProps {
  traceMode: boolean;
  selection: string[];
  highlight: TraceHighlight;
  labelFor: (id: string) => string;
  onClear: () => void;
}

export function TraceBar({
  traceMode,
  selection,
  highlight,
  labelFor,
  onClear,
}: TraceBarProps) {
  const hasSelection = selection.length > 0;

  return (
    <div className={`trace-bar ${hasSelection ? "has-selection" : "is-idle"}`}>
      {!hasSelection ? (
        <span className="trace-hint">
          {traceMode
            ? "Trace mode · click a node for its dependency cones, or two nodes for Source → Target directions"
            : "Tip: Shift-click nodes for trace cones or a shortest dependency path"}
        </span>
      ) : null}

      {hasSelection && highlight.mode === "cone" ? (
        <>
          <span className="trace-badge">Trace</span>
          <span className="trace-root" title={labelFor(highlight.selectedIds[0]!)}>
            {labelFor(highlight.selectedIds[0]!)}
          </span>
          <span className="trace-metric" title="Nodes that depend on this node (what uses it)">
            ↑ {highlight.upstream.length} used by
          </span>
          <span className="trace-metric" title="Nodes this node depends on (what it uses)">
            ↓ {highlight.downstream.length} depends on
          </span>
          <span className="trace-hint">click a second node for directions</span>
        </>
      ) : null}

      {hasSelection && selection.length >= 2 ? (
        highlight.path ? (
          <>
            <span className="trace-badge">Directions</span>
            <span className="trace-metric">
              {highlight.hops} {highlight.hops === 1 ? "hop" : "hops"}
            </span>
            <span
              className="trace-path"
              title={highlight.path.map((id) => labelFor(id)).join(" → ")}
            >
              {highlight.path.map((id, index) => (
                <span className="trace-path-step" key={`${id}-${index}`}>
                  <span className="trace-path-node">{labelFor(id)}</span>
                  {index < highlight.path!.length - 1 ? (
                    <span className="trace-arrow" aria-hidden="true">
                      →
                    </span>
                  ) : null}
                </span>
              ))}
            </span>
          </>
        ) : (
          <>
            <span className="trace-badge warn">No path</span>
            <span className="trace-path">
              <span className="trace-path-node">{labelFor(selection[0]!)}</span>
              <span className="trace-arrow" aria-hidden="true">
                →
              </span>
              <span className="trace-path-node">{labelFor(selection[1]!)}</span>
            </span>
            <span className="trace-hint">no directed dependency path in that direction</span>
          </>
        )
      ) : null}

      {hasSelection ? (
        <button type="button" className="trace-clear" onClick={onClear} title="Clear trace">
          Clear
        </button>
      ) : null}
    </div>
  );
}
