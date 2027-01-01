import { useMemo, useState } from "react";
import {
  findContainerById,
  findNodeById,
  type ProjectedEdge,
  type ProjectedFileNode,
  type ProjectedFolderContainer,
  type ProjectedGraph,
} from "../graph/projection";
import { displayClusterLabel } from "../graph/display";
import {
  plainNodeSummary,
  plainStatementForNode,
  plainTrustStatusForCluster,
  type PlainTrustStatus,
  type ReadingLens,
} from "../graph/plain";
import {
  proofShapeForCluster,
  proofShapeForNode,
  type ProofShapeInfo,
} from "../graph/proofShape";
import { isTrackableNode } from "../graph/progress";
import { summarizeNode } from "../graph/roleSummary";
import { toSignatureView } from "../graph/signatureFormat";
import { ROLE_CLASS, ROLE_LABELS } from "../theme";
import type { Cluster, Graph, GraphNode } from "../types";
import { GlossaryChips, GlossaryText } from "./GlossaryTerm";
import { ProofShapeCard, TrustTrafficLight } from "./ProofShapeDiagram";
import { ProofStateDiff } from "./ProofStateDiff";

interface InspectorProps {
  graph: Graph;
  projected: ProjectedGraph;
  selectedId: string | null;
  onNavigate: (id: string) => void;
  onClose?: () => void;
  onTraceFrom?: (id: string) => void;
  workspaceRoot: string;
  onWorkspaceRootChange: (value: string) => void;
  understoodIds: ReadonlySet<string>;
  onToggleUnderstood: (id: string) => void;
  onOpenFileInMap: (fileKey: string, declarationId?: string | null) => void;
  detailStatus?: {
    module: string;
    loaded: boolean;
    loading: boolean;
    error: string | null;
  } | null;
  lens: ReadingLens;
  onLensChange?: (lens: ReadingLens) => void;
}

function PlainSummarySection({
  statement,
  trust,
  shape,
  glossary,
  lens,
  onLensChange,
}: {
  statement: string;
  trust: PlainTrustStatus;
  shape: ProofShapeInfo | null;
  glossary: readonly string[];
  lens: ReadingLens;
  onLensChange?: (lens: ReadingLens) => void;
}) {
  return (
    <section className="inspector-section plain-summary-section">
      <div className="plain-summary-head">
        <h3 className="inspector-heading">Plain summary</h3>
        <span className="plain-reading-note">
          Simplified for reading — exact Lean shown below / on toggle
        </span>
      </div>
      <p className="plain-summary-text">
        <GlossaryText text={statement} />
      </p>
      <div className={`plain-trust-row tone-${trust.tone}`}>
        <TrustTrafficLight trust={trust} />
        <span>
          <GlossaryText text={trust.text} />
        </span>
      </div>
      {shape ? <ProofShapeCard shape={shape} /> : null}
      <GlossaryChips terms={glossary} />
      {onLensChange ? (
        <button
          type="button"
          className="inspector-action plain-lens-switch"
          onClick={() => onLensChange(lens === "plain" ? "lean" : "plain")}
        >
          {lens === "plain" ? "Show exact Lean lens" : "Use Plain lens on map"}
        </button>
      ) : null}
    </section>
  );
}

function labelFor(projected: ProjectedGraph, id: string): string {
  const node = findNodeById(projected, id);
  if (node) {
    if (node.kind === "declaration") return node.node.name;
    if (node.kind === "file") return `file ${node.label}`;
    return `chapter ${node.label} (${node.memberCount})`;
  }
  const container = findContainerById(projected, id);
  if (container) {
    return container.kind === "folder-container"
      ? `folder ${container.path}`
      : `chapter ${container.label}`;
  }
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
        <div className="neighbor-chip-row">
          {edges.map((edge) => {
            const otherId = direction === "outgoing" ? edge.to : edge.from;
            const edgeLabel = direction === "outgoing" ? "depends on" : "used by";
            return (
              <button
                key={edge.id}
                type="button"
                className={`neighbor-chip kind-${edge.kind}`}
                title={`${edgeLabel} ${labelFor(projected, otherId)} via ${edge.kind} edge${
                  edge.count > 1 ? ` ×${edge.count}` : ""
                }\n${edge.edgeIds.join("\n")}`}
                onClick={() => onNavigate(otherId)}
              >
                <span className={`edge-kind-dot kind-${edge.kind}`} aria-hidden="true" />
                <span className="neighbor-chip-label">{labelFor(projected, otherId)}</span>
                {edge.count > 1 ? <span className="edge-count-tag">×{edge.count}</span> : null}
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

function joinWorkspacePath(root: string, file: string): string {
  const normalizedFile = file.replace(/\\/g, "/");
  const isAbsolute = normalizedFile.startsWith("/") || /^[A-Za-z]:\//.test(normalizedFile);
  if (isAbsolute) return normalizedFile;
  const cleanRoot = root.trim().replace(/[\\/]+$/g, "");
  const cleanFile = normalizedFile.replace(/^\.?\/+/g, "");
  return `${cleanRoot}/${cleanFile}`;
}

function SourceLocationActions({
  node,
  workspaceRoot,
}: {
  node: GraphNode;
  workspaceRoot: string;
}) {
  const [copied, setCopied] = useState(false);
  if (!node.source || workspaceRoot.trim().length === 0) return null;
  const path = joinWorkspacePath(workspaceRoot, node.source.file);
  const line = node.source.startLine;
  const column = node.source.startColumn + 1;
  const location = `${path}:${line}:${column}`;
  const vsCodePath = path.startsWith("/") ? path.slice(1) : path;
  const vsCodeHref = `vscode://file/${encodeURI(vsCodePath)}:${line}:${column}`;
  const handleCopy = () => {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (clipboard?.writeText) {
      void clipboard
        .writeText(location)
        .then(() => setCopied(true))
        .catch(() => setCopied(false));
    } else {
      setCopied(true);
    }
  };
  return (
    <section className="inspector-section source-location-actions">
      <h3 className="inspector-heading">Local source link</h3>
      <div className="source-location-row">
        <code className="source-location-path" title={location}>
          {location}
        </code>
      </div>
      <div className="source-location-buttons">
        <button type="button" className="inspector-action" onClick={handleCopy}>
          {copied ? "Copied path" : "Copy path"}
        </button>
        <a className="inspector-action" href={vsCodeHref}>
          Open in VS Code
        </a>
      </div>
    </section>
  );
}

function SignatureSection({
  node,
  signature,
}: {
  node: GraphNode;
  signature: ReturnType<typeof toSignatureView>;
}) {
  if (!signature) {
    return (
      <section className="inspector-section">
        <h3 className="inspector-heading">Statement</h3>
        <pre className="statement-block statement-block-glossary">
          <GlossaryText text={node.statement || "(empty statement)"} />
        </pre>
      </section>
    );
  }

  if (signature.kind === "theorem") {
    return (
      <section className="inspector-section signature-section">
        <h3 className="inspector-heading">Signature</h3>
        <div className="signature-card">
          <div className="signature-row">
            <div className="signature-label">Given</div>
            <div className="signature-body">
              {signature.binders.length === 0 && signature.hypotheses.length === 0 ? (
                <span className="empty-inline">no binders or hypotheses</span>
              ) : (
                <>
                  {signature.binders.length > 0 ? (
                    <div className="signature-group">
                      <span className="signature-sublabel">Binders</span>
                      <div className="signature-chip-row">
                        {signature.binders.map((binder, index) => (
                          <code key={`binder:${index}:${binder}`} className="signature-chip">
                            {binder}
                          </code>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {signature.hypotheses.length > 0 ? (
                    <div className="signature-group">
                      <span className="signature-sublabel">Hypotheses</span>
                      <div className="signature-chip-row">
                        {signature.hypotheses.map((hypothesis, index) => (
                          <code
                            key={`hyp:${index}:${hypothesis}`}
                            className="signature-chip signature-chip-hyp"
                          >
                            {hypothesis}
                          </code>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
          <div className="signature-row">
            <div className="signature-label">Proves</div>
            <pre className="signature-conclusion">{signature.proves}</pre>
          </div>
        </div>
        <details className="statement-details">
          <summary>Raw Lean statement</summary>
          <pre className="statement-block statement-block-glossary">
          <GlossaryText text={node.statement || "(empty statement)"} />
        </pre>
        </details>
      </section>
    );
  }

  return (
    <section className="inspector-section signature-section">
      <h3 className="inspector-heading">Signature</h3>
      <div className="signature-card">
        <div className="signature-row">
          <div className="signature-label">Params</div>
          <div className="signature-body">
            {signature.params.length === 0 ? (
              <span className="empty-inline">no parameters</span>
            ) : (
              <div className="signature-chip-row">
                {signature.params.map((param, index) => (
                  <code key={`param:${index}:${param}`} className="signature-chip">
                    {param}
                  </code>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="signature-row">
          <div className="signature-label">Returns</div>
          <pre className="signature-conclusion">{signature.returnType}</pre>
        </div>
        {signature.bodyPreview ? (
          <div className="signature-row">
            <div className="signature-label">Body</div>
            <pre className="signature-conclusion signature-body-preview">
              {signature.bodyPreview}
            </pre>
          </div>
        ) : null}
      </div>
      <details className="statement-details">
        <summary>Raw Lean statement</summary>
        <pre className="statement-block statement-block-glossary">
          <GlossaryText text={node.statement || "(empty statement)"} />
        </pre>
      </details>
    </section>
  );
}

function DeclarationInspector({
  graph,
  node,
  projected,
  selectedId,
  onNavigate,
  onTraceFrom,
  workspaceRoot,
  isUnderstood,
  onToggleUnderstood,
  lens,
  onLensChange,
}: {
  graph: Graph;
  node: GraphNode;
  projected: ProjectedGraph;
  selectedId: string;
  onNavigate: (id: string) => void;
  onTraceFrom?: (id: string) => void;
  workspaceRoot: string;
  isUnderstood: boolean;
  onToggleUnderstood: (id: string) => void;
  lens: ReadingLens;
  onLensChange?: (lens: ReadingLens) => void;
}) {
  const outgoing = projected.edges.filter((edge) => edge.from === selectedId);
  const incoming = projected.edges.filter((edge) => edge.to === selectedId);
  const signature = toSignatureView(node.signatureParts);
  const chapterRoot = graph.clusters.find((cluster) => cluster.rootId === node.id) ?? null;
  const childSteps = graph.nodes
    .filter((candidate) => candidate.role === "step" && candidate.parentDecl === node.id)
    .sort((a, b) => (a.stepOrder ?? 0) - (b.stepOrder ?? 0) || (a.id < b.id ? -1 : 1));
  const roleSummary = summarizeNode(
    node,
    {
      incomingCount: incoming.length,
      outgoingCount: outgoing.length,
      outgoingNames: outgoing.map((edge) => labelFor(projected, edge.to)),
    },
    chapterRoot ? chapterRoot.memberIds.length : null,
  );
  const plainSummary = useMemo(() => plainNodeSummary(node), [node]);
  const shape = useMemo(() => proofShapeForNode(node, graph), [node, graph]);
  const isDefinitionLike =
    node.role === "def" || node.role === "inductive" || node.role === "instance";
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
          {node.usesNativeDecide ? (
            <span className="badge badge-trust" title="Depends on compiler-trust native_decide axioms">
              native_decide
            </span>
          ) : null}
        </div>
        <div className="inspector-name">{node.name}</div>
        <div className="inspector-subname">{node.module}</div>
        <div className="role-summary">{roleSummary}</div>
        {onTraceFrom || isTrackableNode(node) ? (
          <div className="inspector-header-actions">
            {isTrackableNode(node) ? (
              <button
                type="button"
                className={`inspector-action understood-action ${isUnderstood ? "is-active" : ""}`}
                aria-pressed={isUnderstood}
                title="Track reading progress locally (never written into graph JSON)"
                onClick={() => onToggleUnderstood(selectedId)}
              >
                {isUnderstood ? "✓ Understood" : "Mark understood"}
              </button>
            ) : null}
            {onTraceFrom ? (
              <button
                type="button"
                className="inspector-action"
                onClick={() => onTraceFrom(selectedId)}
              >
                Trace cones &amp; directions
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <PlainSummarySection
        statement={plainSummary.statement}
        trust={plainSummary.trust}
        shape={shape}
        glossary={plainSummary.glossary}
        lens={lens}
        onLensChange={onLensChange}
      />

      {node.sourceSnippet && isDefinitionLike ? (
        <section className="inspector-section source-snippet-section">
          <h3 className="inspector-heading">Definition source</h3>
          <pre className="source-snippet">
            <GlossaryText text={node.sourceSnippet} />
          </pre>
        </section>
      ) : null}

      <SignatureSection node={node} signature={signature} />

      {node.sourceSnippet && !isDefinitionLike ? (
        <section className="inspector-section">
          <details className="statement-details">
            <summary>Source excerpt</summary>
            <pre className="source-snippet source-snippet-muted">{node.sourceSnippet}</pre>
          </details>
        </section>
      ) : null}

      {childSteps.length > 0 ? (
        <section className="inspector-section proof-steps-section">
          <h3 className="inspector-heading">
            Proof steps (L3) <span className="heading-count">{childSteps.length}</span>
          </h3>
          <div className="section-hint">
            Internal InfoTree steps extracted for this declaration. Click a chip to open its
            before/after proof-state diff.
          </div>
          <div className="neighbor-chip-row">
            {childSteps.map((step) => (
              <button
                key={step.id}
                type="button"
                className="neighbor-chip step-chip"
                title={`Step ${(step.stepOrder ?? 0) + 1}: ${step.label ?? step.name}`}
                onClick={() => onNavigate(step.id)}
              >
                <span className="step-chip-index">{(step.stepOrder ?? 0) + 1}</span>
                <span className="edge-kind-dot step-kind-dot" aria-hidden="true" />
                <span className="neighbor-chip-label">{step.label ?? step.name}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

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

      <SourceLocationActions key={node.id} node={node} workspaceRoot={workspaceRoot} />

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
          <dt>usesNativeDecide</dt>
          <dd className={node.usesNativeDecide ? "text-warning" : ""}>
            {node.usesNativeDecide ? "true" : "false"}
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
        title="Depends on"
        hint="This declaration depends on these nodes. Click a chip to jump."
        edges={outgoing}
        direction="outgoing"
        projected={projected}
        onNavigate={onNavigate}
      />
      <EdgeList
        title="Used by"
        hint="These declarations depend on this node. Click a chip to jump."
        edges={incoming}
        direction="incoming"
        projected={projected}
        onNavigate={onNavigate}
      />
    </>
  );
}

function StepInspector({
  graph,
  node,
  onNavigate,
  workspaceRoot,
  lens,
  onLensChange,
}: {
  graph: Graph;
  node: GraphNode;
  onNavigate: (id: string) => void;
  workspaceRoot: string;
  lens: ReadingLens;
  onLensChange?: (lens: ReadingLens) => void;
}) {
  const parent = node.parentDecl
    ? graph.nodes.find((candidate) => candidate.id === node.parentDecl) ?? null
    : null;
  const siblings = graph.nodes
    .filter(
      (candidate) =>
        candidate.role === "step" &&
        candidate.parentDecl === node.parentDecl &&
        candidate.id !== node.id,
    )
    .sort((a, b) => (a.stepOrder ?? 0) - (b.stepOrder ?? 0) || (a.id < b.id ? -1 : 1));
  const plainSummary = useMemo(() => plainNodeSummary(node), [node]);
  const shape = useMemo(() => proofShapeForNode(node, graph), [node, graph]);
  return (
    <>
      <div className="inspector-header">
        <div className="inspector-chips">
          <span className={`role-chip ${ROLE_CLASS.step}`}>{ROLE_LABELS.step}</span>
          <span className="chip chip-step-kind">{node.stepKind ?? "tactic"}</span>
          <span className="chip chip-step-order">L3 · #{node.stepOrder ?? 0}</span>
          {node.stepName ? (
            <span className="chip chip-step-name">{node.stepName}</span>
          ) : null}
        </div>
        <div className="inspector-name">{node.label ?? node.name}</div>
        <div className="inspector-subname">
          {node.parentDecl ?? "unknown declaration"} · {nodeSource(node)}
        </div>
        <div className="role-summary">
          Proof step ({node.stepKind ?? "tactic"}) #{node.stepOrder ?? 0}
          {node.stepName ? ` named ${node.stepName}` : ""} inside{" "}
          {node.parentDecl ?? "its declaration"}
        </div>
      </div>

      <PlainSummarySection
        statement={plainSummary.statement}
        trust={plainSummary.trust}
        shape={shape}
        glossary={plainSummary.glossary}
        lens={lens}
        onLensChange={onLensChange}
      />

      <section className="inspector-section">
        <h3 className="inspector-heading">Tactic / step</h3>
        <pre className="statement-block statement-block-glossary">
          <GlossaryText text={node.statement || node.label || "(empty step)"} />
        </pre>
        {node.sourceSnippet ? (
          <details className="statement-details" open>
            <summary>Source excerpt</summary>
            <pre className="source-snippet source-snippet-muted">
              <GlossaryText text={node.sourceSnippet} />
            </pre>
          </details>
        ) : null}
      </section>

      <section className="inspector-section signature-section">
        <h3 className="inspector-heading">Proof-state diff</h3>
        <ProofStateDiff node={node} />
      </section>

      <section className="inspector-section">
        <h3 className="inspector-heading">Declaration</h3>
        <dl className="meta-grid">
          <dt>stepKind</dt>
          <dd>{node.stepKind ?? "tactic"}</dd>
          <dt>stepOrder</dt>
          <dd>{node.stepOrder ?? 0}</dd>
          <dt>parent</dt>
          <dd className="mono">{node.parentDecl ?? "—"}</dd>
          <dt>module</dt>
          <dd>{node.module}</dd>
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
        </dl>
      </section>

      <SourceLocationActions key={node.id} node={node} workspaceRoot={workspaceRoot} />

      {parent || siblings.length > 0 ? (
        <section className="inspector-section">
          <h3 className="inspector-heading">Jump</h3>
          <div className="neighbor-chip-row">
            {parent ? (
              <button
                type="button"
                className="neighbor-chip parent-chip"
                title={`Open owning declaration ${parent.name}`}
                onClick={() => onNavigate(parent.id)}
              >
                <span className="edge-kind-dot step-kind-dot" aria-hidden="true" />
                <span className="neighbor-chip-label">{parent.name}</span>
              </button>
            ) : null}
            {siblings.map((sibling) => (
              <button
                key={sibling.id}
                type="button"
                className="neighbor-chip step-chip"
                title={`Step ${(sibling.stepOrder ?? 0) + 1}: ${sibling.label ?? sibling.name}`}
                onClick={() => onNavigate(sibling.id)}
              >
                <span className="step-chip-index">{(sibling.stepOrder ?? 0) + 1}</span>
                <span className="neighbor-chip-label">{sibling.label ?? sibling.name}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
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
  lens,
  onLensChange,
}: {
  graph: Graph;
  projected: ProjectedGraph;
  cluster: Cluster;
  clusterId: string;
  onNavigate: (id: string) => void;
  onTraceFrom?: (id: string) => void;
  lens: ReadingLens;
  onLensChange?: (lens: ReadingLens) => void;
}) {
  const outgoing = projected.edges.filter((edge) => edge.from === clusterId);
  const incoming = projected.edges.filter((edge) => edge.to === clusterId);
  const nodeMap = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph.nodes],
  );
  const rootNode = nodeMap.get(cluster.rootId) ?? null;
  const memberNames = cluster.memberIds
    .map((id) => nodeMap.get(id))
    .filter((node): node is GraphNode => Boolean(node));
  const readableCount = memberNames.filter(isTrackableNode).length;
  const clusterLabel = displayClusterLabel(cluster, nodeMap);
  const clusterTrust = useMemo(() => plainTrustStatusForCluster(cluster), [cluster]);
  const clusterShape = useMemo(
    () => proofShapeForCluster(cluster, nodeMap, graph),
    [cluster, graph, nodeMap],
  );
  const usableRoot =
    rootNode && !rootNode.isPlumbing && rootNode.role !== "plumbing" && rootNode.role !== "external"
      ? rootNode
      : null;
  const rootPlain = useMemo(
    () =>
      usableRoot
        ? plainNodeSummary(usableRoot)
        : { statement: "", trust: clusterTrust, glossary: [] },
    [clusterTrust, usableRoot],
  );

  return (
    <>
      <div className="inspector-header">
        <div className="inspector-chips">
          <span className="role-chip role-cluster">chapter cluster</span>
          {cluster.containsSorry ? <span className="badge badge-sorry">contains sorry</span> : null}
          {cluster.containsNonStandardAxiom ? (
            <span className="badge badge-axiom">non-standard axiom</span>
          ) : null}
          {cluster.containsNativeDecide ? (
            <span className="badge badge-trust">native_decide</span>
          ) : null}
        </div>
        <div className="inspector-name">{clusterLabel}</div>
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

      <PlainSummarySection
        statement={
          usableRoot
            ? `Chapter ${clusterLabel}: ${plainStatementForNode(usableRoot)}`
            : `Chapter ${clusterLabel} groups supporting definitions and lemmas used by this proof.`
        }
        trust={clusterTrust}
        shape={clusterShape}
        glossary={rootPlain.glossary}
        lens={lens}
        onLensChange={onLensChange}
      />

      <section className="inspector-section">
        <h3 className="inspector-heading">Chapter</h3>
        <dl className="meta-grid">
          <dt>members</dt>
          <dd
            title={`${cluster.memberIds.length} total incl. externals, plumbing & steps`}
          >
            {readableCount} readable · {cluster.memberIds.length} total incl. externals,
            plumbing &amp; steps
          </dd>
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
          <dt>containsNativeDecide</dt>
          <dd className={cluster.containsNativeDecide ? "text-warning" : ""}>
            {cluster.containsNativeDecide ? "true" : "false"}
          </dd>
        </dl>
      </section>

      {rootNode ? <ProminenceBreakdown node={rootNode} /> : null}

      <EdgeList
        title="Depends on"
        hint="Bundled dependencies leaving this chapter. Click a chip to jump."
        edges={outgoing}
        direction="outgoing"
        projected={projected}
        onNavigate={onNavigate}
      />
      <EdgeList
        title="Used by"
        hint="Bundled dependents entering this chapter. Click a chip to jump."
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

function FileInspector({
  node,
  onOpenFileInMap,
  onNavigate,
  graph,
}: {
  node: ProjectedFileNode;
  onOpenFileInMap: (fileKey: string, declarationId?: string | null) => void;
  onNavigate: (id: string) => void;
  graph: Graph;
}) {
  const declarations = node.declarations
    .map((id) => graph.nodes.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is GraphNode => Boolean(candidate));
  return (
    <>
      <div className="inspector-header">
        <div className="inspector-chips">
          <span className="role-chip role-file">file</span>
          {node.isTargetFile ? <span className="chip chip-target">TARGET FILE</span> : null}
          {node.containsSorry ? <span className="badge badge-sorry">contains sorry</span> : null}
          {node.containsNonStandardAxiom ? (
            <span className="badge badge-axiom">non-standard axiom</span>
          ) : null}
        </div>
        <div className="inspector-name">{node.label}</div>
        <div className="inspector-subname">{node.file || node.fileKey}</div>
        <div className="role-summary">
          {node.declarationCount} project-local declaration
          {node.declarationCount === 1 ? "" : "s"}
          {node.modules.length > 0 ? ` · module ${node.modules.join(", ")}` : ""}
        </div>
        <div className="inspector-header-actions">
          <button
            type="button"
            className="inspector-action"
            onClick={() => onOpenFileInMap(node.fileKey, null)}
          >
            Open declaration map for this file
          </button>
        </div>
      </div>

      <section className="inspector-section">
        <h3 className="inspector-heading">File &amp; imports</h3>
        <dl className="meta-grid">
          <dt>file</dt>
          <dd className="mono">{node.file || "—"}</dd>
          <dt>folder</dt>
          <dd className="mono">{node.folder || "/ (root)"}</dd>
          <dt>module</dt>
          <dd>{node.modules.length > 0 ? node.modules.join(", ") : "—"}</dd>
          <dt>declarations</dt>
          <dd>{node.declarationCount}</dd>
        </dl>
      </section>

      <section className="inspector-section">
        <h3 className="inspector-heading">
          Declarations <span className="heading-count">{declarations.length}</span>
        </h3>
        <div className="section-hint">
          Click a declaration to jump to the declaration map filtered to this file.
        </div>
        <div className="neighbor-chip-row">
          {declarations.map((declaration) => (
            <button
              key={declaration.id}
              type="button"
              className="neighbor-chip file-declaration-chip"
              title={`Open ${declaration.name} in the declaration map for ${node.file}`}
              onClick={() => onOpenFileInMap(node.fileKey, declaration.id)}
            >
              <span className={`role-dot ${ROLE_CLASS[declaration.role]}`} />
              <span className="neighbor-chip-label">{declaration.name}</span>
              {declaration.hasSorry ? <span className="edge-count-tag">sorry</span> : null}
            </button>
          ))}
        </div>
        <div className="inspector-header-actions">
          <button
            type="button"
            className="inspector-action"
            onClick={() => {
              if (declarations.length > 0) onNavigate(declarations[0]!.id);
            }}
          >
            Select first declaration node
          </button>
        </div>
      </section>
    </>
  );
}

function FolderInspector({
  container,
  projected,
  onNavigate,
}: {
  container: ProjectedFolderContainer;
  projected: ProjectedGraph;
  onNavigate: (id: string) => void;
}) {
  const files = projected.nodes
    .filter(
      (node): node is ProjectedFileNode =>
        node.kind === "file" &&
        (node.folder === container.path || node.folder.startsWith(`${container.path}/`)),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return (
    <>
      <div className="inspector-header">
        <div className="inspector-chips">
          <span className="role-chip role-folder">folder</span>
        </div>
        <div className="inspector-name">{container.path || "/"}</div>
        <div className="inspector-subname">Files &amp; imports folder group</div>
        <div className="role-summary">
          {container.fileCount} file{container.fileCount === 1 ? "" : "s"} ·{" "}
          {container.childFolderCount} nested folder{container.childFolderCount === 1 ? "" : "s"}
        </div>
      </div>
      <section className="inspector-section">
        <h3 className="inspector-heading">
          Files <span className="heading-count">{files.length}</span>
        </h3>
        <div className="neighbor-chip-row">
          {files.map((file) => (
            <button
              key={file.id}
              type="button"
              className="neighbor-chip file-declaration-chip"
              onClick={() => onNavigate(file.id)}
            >
              <span className="edge-kind-dot kind-proof" />
              <span className="neighbor-chip-label">{file.label}</span>
              <span className="edge-count-tag">{file.declarationCount}</span>
            </button>
          ))}
        </div>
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
  workspaceRoot,
  onWorkspaceRootChange,
  understoodIds,
  onToggleUnderstood,
  onOpenFileInMap,
  detailStatus,
  lens,
  onLensChange,
}: InspectorProps) {
  const selectedNode = selectedId ? findNodeById(projected, selectedId) : undefined;
  const selectedContainer =
    selectedId && !selectedNode ? findContainerById(projected, selectedId) : undefined;

  let content;
  if (selectedNode?.kind === "file") {
    content = (
      <FileInspector
        node={selectedNode}
        onOpenFileInMap={onOpenFileInMap}
        onNavigate={onNavigate}
        graph={graph}
      />
    );
  } else if (selectedNode?.kind === "declaration" && selectedNode.isStep) {
    content = (
      <StepInspector
        graph={graph}
        node={selectedNode.node}
        onNavigate={onNavigate}
        workspaceRoot={workspaceRoot}
        lens={lens}
        onLensChange={onLensChange}
      />
    );
  } else if (selectedNode?.kind === "declaration") {
    content = (
      <DeclarationInspector
        graph={graph}
        node={selectedNode.node}
        projected={projected}
        selectedId={selectedNode.id}
        onNavigate={onNavigate}
        onTraceFrom={onTraceFrom}
        workspaceRoot={workspaceRoot}
        isUnderstood={understoodIds.has(selectedNode.id)}
        onToggleUnderstood={onToggleUnderstood}
        lens={lens}
        onLensChange={onLensChange}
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
        lens={lens}
        onLensChange={onLensChange}
      />
    );
  } else if (selectedContainer?.kind === "folder-container") {
    content = (
      <FolderInspector
        container={selectedContainer}
        projected={projected}
        onNavigate={onNavigate}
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
        lens={lens}
        onLensChange={onLensChange}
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
      <details className="inspector-workspace">
        <summary>Workspace root (optional)</summary>
        <label className="section-hint" htmlFor="workspace-root-input">
          Local folder for copy path / VS Code links. Never written into graph JSON.
        </label>
        <input
          id="workspace-root-input"
          className="workspace-root-input"
          value={workspaceRoot}
          placeholder="/path/to/project"
          spellCheck={false}
          onChange={(event) => onWorkspaceRootChange(event.target.value)}
        />
      </details>
      {detailStatus && !detailStatus.loaded ? (
        <div
          className={`inspector-detail-status ${detailStatus.error ? "has-error" : ""}`}
          role="status"
          aria-live="polite"
        >
          {detailStatus.error ? (
            <span>Detail shard failed: {detailStatus.error}</span>
          ) : (
            <>
              <span className="inspector-detail-spinner" aria-hidden="true" />
              <span>
                Loading details for <code>{detailStatus.module || "(unknown module)"}</code>…
              </span>
            </>
          )}
        </div>
      ) : null}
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
