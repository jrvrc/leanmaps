import {
  findContainerById,
  findNodeById,
  type ProjectedEdge,
  type ProjectedGraph,
} from "../graph/projection";
import { ROLE_CLASS, ROLE_LABELS } from "../theme";
import type { Cluster, Graph, GraphNode } from "../types";

interface InspectorProps {
  graph: Graph;
  projected: ProjectedGraph;
  selectedId: string | null;
  onNavigate: (id: string) => void;
  onClose?: () => void;
  onTraceFrom?: (id: string) => void;
}

function labelFor(projected: ProjectedGraph, id: string): string {
  const node = findNodeById(projected, id);
  if (node) {
    return node.kind === "declaration"
      ? node.node.name
      : `chapter ${node.label} (${node.memberCount})`;
  }
  const container = findContainerById(projected, id);
  if (container) return `chapter ${container.label}`;
  return id;
}

function EdgeList({
  title,
  hint,
  edges,
  direction,
  projected,
  onNavigate,
}: {
  title: string;
  hint: string;
  edges: ProjectedEdge[];
  direction: "outgoing" | "incoming";
  projected: ProjectedGraph;
  onNavigate: (id: string) => void;
}) {
  return (
    <section className="inspector-section">
      <h3 className="inspector-heading">
        {title} <span className="heading-count">{edges.length}</span>
      </h3>
      <div className="section-hint">{hint}</div>
      {edges.length === 0 ? (
        <div className="empty-note">None in the current projection.</div>
      ) : (
        <div className="edge-list">
          {edges.map((edge) => {
            const otherId = direction === "outgoing" ? edge.to : edge.from;
            return (
              <button
                key={edge.id}
                type="button"
                className="edge-list-row"
                title={`${edge.edgeIds.join("\n")}`}
                onClick={() => onNavigate(otherId)}
              >
                <span className={`edge-kind-tag kind-${edge.kind}`}>{edge.kind}</span>
                <span className="edge-other-label">{labelFor(projected, otherId)}</span>
                {edge.count > 1 ? <span className="edge-count-tag">×{edge.count}</span> : null}
                <span className="edge-jump" aria-hidden="true">
                  ↗
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ProminenceBreakdown({ node }: { node: GraphNode }) {
  const b = node.prominenceBreakdown;
  const rows = [
    {
      label: "Subtree",
      weight: 300,
      score: b.subtreeScore,
      detail: `dominator subtree ${b.dominatorSubtreeSize}`,
    },
    {
      label: "Fan-in",
      weight: 250,
      score: b.fanInScore,
      detail: `proof fan-in ${b.proofFanIn}`,
    },
    {
      label: "Local",
      weight: 200,
      score: b.localScore,
      detail: node.isProjectLocal ? "project-local" : "external",
    },
    {
      label: "Compression",
      weight: 250,
      score: b.compressionRatio,
      detail: `hidden ${b.hiddenProofSize} / statement tokens ${b.statementComplexity}`,
    },
  ];

  return (
    <section className="inspector-section">
      <h3 className="inspector-heading">Prominence</h3>
      <div className="prominence-total">
        <span className="prominence-number">{node.prominence}</span>
        <span className="prominence-scale">/ 1000</span>
      </div>
      <div className="prominence-bars">
        {rows.map((row) => (
          <div className="prominence-row" key={row.label}>
            <div className="prominence-row-top">
              <span className="prominence-label">
                {row.label} <span className="prominence-weight">w{row.weight}</span>
              </span>
              <span className="prominence-detail">{row.detail}</span>
            </div>
            <div className="prominence-track" title={`${row.score} / 1000`}>
              <div
                className="prominence-fill"
                style={{ width: `${Math.min(100, (row.score / 1000) * 100)}%` }}
              />
            </div>
            <div className="prominence-score-line">{row.score} / 1000</div>
          </div>
        ))}
      </div>
    </section>
  );
}

function nodeSource(node: GraphNode): string {
  if (!node.source) return "external declaration (no source span)";
  const s = node.source;
  return `${s.file}:${s.startLine}:${s.startColumn}`;
}

function DeclarationInspector({
  node,
  projected,
  selectedId,
  onNavigate,
  onTraceFrom,
}: {
  node: GraphNode;
  projected: ProjectedGraph;
  selectedId: string;
  onNavigate: (id: string) => void;
  onTraceFrom?: (id: string) => void;
}) {
  const outgoing = projected.edges.filter((edge) => edge.from === selectedId);
  const incoming = projected.edges.filter((edge) => edge.to === selectedId);
  return (
    <>
      <div className="inspector-header">
        <div className="inspector-chips">
          <span className={`role-chip ${ROLE_CLASS[node.role]}`}>{ROLE_LABELS[node.role]}</span>
          {node.isLandmark ? <span className="chip chip-landmark">★ landmark</span> : null}
          {node.hasSorry ? <span className="badge badge-sorry">has sorry</span> : null}
          {node.nonStandardAxioms.length > 0 ? (
            <span className="badge badge-axiom">non-standard axiom</span>
          ) : null}
        </div>
        <div className="inspector-name">{node.name}</div>
        <div className="inspector-subname">{node.module}</div>
        {onTraceFrom ? (
          <div className="inspector-header-actions">
            <button
              type="button"
              className="inspector-action"
              onClick={() => onTraceFrom(selectedId)}
            >
              Trace cones &amp; directions
            </button>
          </div>
        ) : null}
      </div>

      <section className="inspector-section">
        <h3 className="inspector-heading">Declaration</h3>
        <dl className="meta-grid">
          <dt>role</dt>
          <dd>{node.role}</dd>
          <dt>kind</dt>
          <dd>{node.declarationKind}</dd>
          <dt>source</dt>
          <dd className="mono">{nodeSource(node)}</dd>
          {node.source ? (
            <>
              <dt>span</dt>
              <dd className="mono">
                {node.source.endLine}:{node.source.endColumn}
              </dd>
            </>
          ) : null}
          <dt>plumbing</dt>
          <dd>{node.isPlumbing ? node.plumbingReason ?? "yes" : "no"}</dd>
        </dl>
      </section>

      <section className="inspector-section">
        <h3 className="inspector-heading">Statement</h3>
        <pre className="statement-block">{node.statement || "(empty statement)"}</pre>
      </section>

      {node.plumbingReason ? (
        <section className="inspector-section">
          <h3 className="inspector-heading">Plumbing reason</h3>
          <div className="plumbing-reason">{node.plumbingReason}</div>
        </section>
      ) : null}

      <section className="inspector-section">
        <h3 className="inspector-heading">Soundness &amp; axioms</h3>
        <dl className="meta-grid">
          <dt>hasSorry</dt>
          <dd className={node.hasSorry ? "text-danger" : ""}>{node.hasSorry ? "true" : "false"}</dd>
          <dt>axioms</dt>
          <dd>
            {node.axioms.length === 0 ? (
              <span className="empty-inline">none</span>
            ) : (
              <span className="axiom-list">
                {node.axioms.map((axiom) => (
                  <code key={axiom} className="axiom-pill">
                    {axiom}
                  </code>
                ))}
              </span>
            )}
          </dd>
          <dt>nonStandardAxioms</dt>
          <dd>
            {node.nonStandardAxioms.length === 0 ? (
              <span className="empty-inline">none</span>
            ) : (
              <span className="axiom-list">
                {node.nonStandardAxioms.map((axiom) => (
                  <code key={axiom} className="axiom-pill axiom-pill-warning">
                    {axiom}
                  </code>
                ))}
              </span>
            )}
          </dd>
        </dl>
      </section>

      <ProminenceBreakdown node={node} />

      <EdgeList
        title="Outgoing (uses)"
        hint="This declaration depends on these nodes. Click to jump."
        edges={outgoing}
        direction="outgoing"
        projected={projected}
        onNavigate={onNavigate}
      />
      <EdgeList
        title="Incoming (used by)"
        hint="These declarations depend on this node. Click to jump."
        edges={incoming}
        direction="incoming"
        projected={projected}
        onNavigate={onNavigate}
      />
    </>
  );
}

function ClusterInspector({
  graph,
  projected,
  cluster,
  clusterId,
  onNavigate,
  onTraceFrom,
}: {
  graph: Graph;
  projected: ProjectedGraph;
  cluster: Cluster;
  clusterId: string;
  onNavigate: (id: string) => void;
  onTraceFrom?: (id: string) => void;
}) {
  const outgoing = projected.edges.filter((edge) => edge.from === clusterId);
  const incoming = projected.edges.filter((edge) => edge.to === clusterId);
  const rootNode = graph.nodes.find((node) => node.id === cluster.rootId) ?? null;
  const memberNames = cluster.memberIds
    .map((id) => graph.nodes.find((node) => node.id === id))
    .filter((node): node is GraphNode => Boolean(node));

  return (
    <>
      <div className="inspector-header">
        <div className="inspector-chips">
          <span className="role-chip role-cluster">chapter cluster</span>
          {cluster.containsSorry ? <span className="badge badge-sorry">contains sorry</span> : null}
          {cluster.containsNonStandardAxiom ? (
            <span className="badge badge-axiom">non-standard axiom</span>
          ) : null}
        </div>
        <div className="inspector-name">{cluster.label}</div>
        <div className="inspector-subname">{cluster.id}</div>
        {onTraceFrom ? (
          <div className="inspector-header-actions">
            <button
              type="button"
              className="inspector-action"
              onClick={() => onTraceFrom(clusterId)}
            >
              Trace cones &amp; directions
            </button>
          </div>
        ) : null}
      </div>

      <section className="inspector-section">
        <h3 className="inspector-heading">Chapter</h3>
        <dl className="meta-grid">
          <dt>members</dt>
          <dd>{cluster.memberIds.length} declarations</dd>
          <dt>root</dt>
          <dd className="mono">{cluster.rootId}</dd>
          <dt>depth</dt>
          <dd>{cluster.depth}</dd>
          <dt>containsSorry</dt>
          <dd className={cluster.containsSorry ? "text-danger" : ""}>
            {cluster.containsSorry ? "true" : "false"}
          </dd>
          <dt>nonStandardAxiom</dt>
          <dd className={cluster.containsNonStandardAxiom ? "text-warning" : ""}>
            {cluster.containsNonStandardAxiom ? "true" : "false"}
          </dd>
        </dl>
      </section>

      {rootNode ? <ProminenceBreakdown node={rootNode} /> : null}

      <EdgeList
        title="Outgoing (uses)"
        hint="Bundled dependencies leaving this chapter. Click to jump."
        edges={outgoing}
        direction="outgoing"
        projected={projected}
        onNavigate={onNavigate}
      />
      <EdgeList
        title="Incoming (used by)"
        hint="Bundled dependents entering this chapter. Click to jump."
        edges={incoming}
        direction="incoming"
        projected={projected}
        onNavigate={onNavigate}
      />

      <section className="inspector-section">
        <details>
          <summary className="inspector-heading members-summary">
            Members <span className="heading-count">{memberNames.length}</span>
          </summary>
          <ul className="member-list">
            {memberNames.map((member) => (
              <li key={member.id}>
                <span className={`role-dot ${ROLE_CLASS[member.role]}`} />
                <span className="mono">{member.name}</span>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </>
  );
}

export function Inspector({
  graph,
  projected,
  selectedId,
  onNavigate,
  onClose,
  onTraceFrom,
}: InspectorProps) {
  const selectedNode = selectedId ? findNodeById(projected, selectedId) : undefined;
  const selectedContainer =
    selectedId && !selectedNode ? findContainerById(projected, selectedId) : undefined;

  let content;
  if (selectedNode?.kind === "declaration") {
    content = (
      <DeclarationInspector
        node={selectedNode.node}
        projected={projected}
        selectedId={selectedNode.id}
        onNavigate={onNavigate}
        onTraceFrom={onTraceFrom}
      />
    );
  } else if (selectedNode?.kind === "cluster-summary") {
    content = (
      <ClusterInspector
        graph={graph}
        projected={projected}
        cluster={selectedNode.cluster}
        clusterId={selectedNode.id}
        onNavigate={onNavigate}
        onTraceFrom={onTraceFrom}
      />
    );
  } else if (selectedContainer) {
    const cluster = graph.clusters.find((item) => item.id === selectedContainer.id);
    content = cluster ? (
      <ClusterInspector
        graph={graph}
        projected={projected}
        cluster={cluster}
        clusterId={selectedContainer.id}
        onNavigate={onNavigate}
      />
    ) : null;
  } else {
    content = (
      <div className="inspector-empty">
        <div className="inspector-empty-title">Inspector</div>
        <p>Select any declaration or chapter card to inspect its proof metadata and edges.</p>
        {selectedId ? (
          <p className="empty-note">
            The selected item is not visible in the current layer, filter, or collapse state.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <aside className="inspector" aria-label="Inspector panel">
      {onClose ? (
        <button
          type="button"
          className="inspector-close"
          title="Close inspector"
          aria-label="Close inspector"
          onClick={onClose}
        >
          ✕
        </button>
      ) : null}
      {content}
    </aside>
  );
}
