import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo, type MouseEvent } from "react";
import { shortDisplayName } from "../graph/display";
import {
  plainStatementForNode,
  plainStepSummary,
} from "../graph/plain";
import { statementPreview } from "../graph/semanticZoom";
import { ROLE_CLASS, ROLE_LABELS } from "../theme";
import type { LeanFlowNode } from "./flowTypes";

function stop(event: MouseEvent) {
  event.stopPropagation();
}

function WarningBadges({
  sorry,
  nonStandard,
  nativeDecide = false,
  compact = false,
}: {
  sorry: boolean;
  nonStandard: boolean;
  nativeDecide?: boolean;
  compact?: boolean;
}) {
  if (!sorry && !nonStandard && !nativeDecide) return null;
  return (
    <span className={`warning-badge-group ${compact ? "compact" : ""}`}>
      {sorry ? (
        <span className="badge badge-sorry" title="Depends on sorry / sorryAx">
          {compact ? "sorry" : "contains sorry"}
        </span>
      ) : null}
      {nonStandard ? (
        <span className="badge badge-axiom" title="Depends on a non-standard axiom">
          {compact ? "non-std axiom" : "non-standard axiom"}
        </span>
      ) : null}
      {nativeDecide ? (
        <span className="badge badge-trust" title="Depends on compiler-trust native_decide axioms">
          {compact ? "native_decide" : "uses native_decide"}
        </span>
      ) : null}
    </span>
  );
}

function DeclarationNodeImpl({ data, selected }: NodeProps<LeanFlowNode>) {
  if (data.kind !== "declaration") return null;
  const { projected, detail, dimmed, traceTone, isUnderstood, lens, storyFocus } = data;
  const node = projected.node;
  const isSelected = selected || data.selected;
  const roleClass = ROLE_CLASS[node.role];
  const displayName = shortDisplayName(node.name, node.module);
  const plainPreview =
    lens === "plain"
      ? node.role === "step"
        ? plainStepSummary(node)
        : plainStatementForNode(node)
      : null;
  const plainPreviewDisplay = plainPreview ? plainPreview.replace(/`/g, "") : null;
  const tooltip = `${node.name}\nrole: ${node.role} · prominence ${node.prominence}\n${
    node.statement
  }${plainPreview ? `\n\nSimplified for reading — exact Lean shown below / on toggle:\n${plainPreview}` : ""}`;
  const shortHint = node.source
    ? `${node.source.file}:${node.source.startLine}`
    : node.module || node.role;

  if (projected.isStep) {
    return (
      <div
        className={[
          "lean-node",
          "step-node",
          roleClass,
          `zoom-${detail}`,
          isSelected ? "is-selected" : "",
          dimmed ? "is-dimmed" : "",
          storyFocus ? "is-story-focus" : "",
          traceTone ? `trace-${traceTone}` : "",
        ]
          .filter(Boolean)
          .join(" ")}
        title={tooltip}
      >
        <Handle id="in" type="target" position={Position.Left} className="node-handle" />
        <Handle id="out" type="source" position={Position.Right} className="node-handle" />
        <div className="lean-node-topline">
          <span className={`role-chip ${roleClass}`}>step</span>
          <span className="chip chip-step-kind">{node.stepKind ?? "tactic"}</span>
          <span className="prominence-chip">#{node.stepOrder ?? 0}</span>
        </div>
        <div className="lean-node-name step-node-label" title={node.label ?? node.name}>
          {node.label ?? node.name}
        </div>
        <div
          className="node-statement-preview step-node-target"
          title={
            plainPreview
              ? `Simplified for reading — exact Lean shown in the inspector / on toggle\n${plainPreview}`
              : node.stateDiff?.goalAfter
          }
        >
          {plainPreviewDisplay
            ? statementPreview(plainPreviewDisplay)
            : node.stateDiff
              ? `⊢ ${node.stateDiff.goalAfter}`
              : statementPreview(node.statement)}
        </div>
        <div className="lean-node-footer">
          <span className="node-module" title={node.parentDecl}>
            {node.parentDecl ? node.parentDecl.split(".").pop() : node.module}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={[
        "lean-node",
        roleClass,
        `zoom-${detail}`,
        projected.isTarget ? "is-target" : "",
        node.isLandmark ? "is-landmark" : "",
        projected.containsSorry ? "has-sorry" : "",
        projected.containsNonStandardAxiom ? "has-axiom" : "",
        isUnderstood ? "is-understood" : "",
        isSelected ? "is-selected" : "",
        dimmed ? "is-dimmed" : "",
        storyFocus ? "is-story-focus" : "",
        lens === "plain" ? "is-plain-lens" : "",
        traceTone ? `trace-${traceTone}` : "",
      ]
        .filter(Boolean)
        .join(" ")}
      title={tooltip}
    >
      <Handle id="in" type="target" position={Position.Left} className="node-handle" />
      <Handle id="out" type="source" position={Position.Right} className="node-handle" />

      <div className="lean-node-topline">
        <span className={`role-chip ${roleClass}`}>{ROLE_LABELS[node.role]}</span>
        {projected.isTarget ? <span className="chip chip-target">TARGET</span> : null}
        {node.isLandmark && !projected.isTarget ? (
          <span className="chip chip-landmark" title="L0 landmark">
            ★ landmark
          </span>
        ) : null}
        <span className="prominence-chip" title="Deterministic prominence score (0..1000)">
          P {node.prominence}
        </span>
        {isUnderstood ? (
          <span className="understood-badge" title="Marked as understood">
            ✓
          </span>
        ) : null}
        <WarningBadges
          sorry={projected.containsSorry}
          nonStandard={projected.containsNonStandardAxiom}
          nativeDecide={projected.containsNativeDecide}
          compact
        />
      </div>

      <div className="lean-node-name" title={node.name}>
        {displayName}
      </div>

      <div className="node-short-hint" title={shortHint}>
        {shortHint}
      </div>

      <div
        className={`node-statement-preview ${lens === "plain" ? "is-plain" : ""}`}
        title={
          plainPreview
            ? `Simplified for reading — exact Lean shown in the inspector / on toggle\n${plainPreview}`
            : node.statement
        }
      >
        {plainPreviewDisplay
          ? statementPreview(plainPreviewDisplay)
          : statementPreview(node.statement)}
      </div>

      <div className="lean-node-footer">
        <span className="node-module" title={node.module}>
          {node.source ? `${node.source.file}:${node.source.startLine}` : node.module || "external"}
        </span>
      </div>
    </div>
  );
}

function ClusterSummaryNodeImpl({ data, selected }: NodeProps<LeanFlowNode>) {
  if (data.kind !== "cluster-summary") return null;
  const { projected, onToggleCluster, detail, dimmed, traceTone, progress, lens, storyFocus } =
    data;
  const isSelected = selected || data.selected;
  const plainChapter =
    lens === "plain" &&
    projected.rootNode &&
    projected.rootNode.role !== "external" &&
    !projected.rootNode.isPlumbing
      ? statementPreview(plainStatementForNode(projected.rootNode), 120).replace(/`/g, "")
      : null;
  const subtitleText = plainChapter ?? projected.subtitle;

  return (
    <div
      className={[
        "lean-node",
        "cluster-node",
        `zoom-${detail}`,
        projected.containsSorry ? "has-sorry" : "",
        projected.containsNonStandardAxiom ? "has-axiom" : "",
        isSelected ? "is-selected" : "",
        dimmed ? "is-dimmed" : "",
        storyFocus ? "is-story-focus" : "",
        lens === "plain" ? "is-plain-lens" : "",
        traceTone ? `trace-${traceTone}` : "",
      ]
        .filter(Boolean)
        .join(" ")}
      title={`Chapter cluster: ${projected.cluster.label}\n${projected.memberCount} total declarations incl. externals, plumbing & steps\nDouble-click to expand`}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onToggleCluster(projected.id);
      }}
    >
      <Handle id="in" type="target" position={Position.Left} className="node-handle" />
      <Handle id="out" type="source" position={Position.Right} className="node-handle" />

      <div className="lean-node-topline">
        <span className="role-chip role-cluster">chapter</span>
        <span
          className="member-chip"
          title={`${projected.memberCount} total incl. externals, plumbing & steps`}
        >
          {projected.readableCount} {projected.readableUnit}
        </span>
        {projected.partLabel ? (
          <span className="part-chip" title={projected.partLabel}>
            {projected.partLabel}
          </span>
        ) : null}
        <span className="prominence-chip" title="Root declaration prominence (0..1000)">
          P {projected.prominence}
        </span>
        <WarningBadges
          sorry={projected.containsSorry}
          nonStandard={projected.containsNonStandardAxiom}
          nativeDecide={projected.containsNativeDecide}
          compact
        />
      </div>

      <div className="lean-node-name cluster-label" title={projected.cluster.label}>
        {projected.label}
      </div>

      <div
        className={`node-short-hint cluster-subtitle ${plainChapter ? "is-plain" : ""}`}
        title={
          plainChapter
            ? `Simplified for reading — exact Lean shown in the inspector / on toggle\n${plainChapter}`
            : projected.subtitle
        }
      >
        {subtitleText}
      </div>

      <div className="cluster-node-footer">
        {progress && progress.total > 0 ? (
          <span
            className="progress-chip"
            title={`${progress.done} of ${progress.total} readable/visible declarations in this chapter marked understood`}
          >
            {progress.done}/{progress.total} understood
          </span>
        ) : null}
        <button
          type="button"
          className="cluster-toggle"
          title="Expand this chapter inline"
          onClick={(event) => {
            stop(event);
            onToggleCluster(projected.id);
          }}
        >
          Expand ▾
        </button>
      </div>
    </div>
  );
}

function ClusterContainerNodeImpl({ data }: NodeProps<LeanFlowNode>) {
  if (data.kind !== "cluster-container") return null;
  const { projected, onToggleCluster, onSelect, detail, progress } = data;
  const isRoot = projected.depth === 0;

  return (
    <div
      className={`cluster-container-node ${isRoot ? "is-root" : "is-nested"} ${
        projected.passThrough ? "is-passthrough" : ""
      } zoom-${detail}`}
    >
      <div
        className="cluster-container-header"
        title={`Expanded chapter: ${projected.label}\nDouble-click to collapse`}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(projected.id);
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          onToggleCluster(projected.id);
        }}
      >
        <span className="container-expander" aria-hidden="true">
          ▾
        </span>
        <span className="role-chip role-cluster">chapter</span>
        <span className="container-label">{projected.label}</span>
        <span
          className="container-meta member-chip"
          title={`${projected.memberCount} total incl. externals, plumbing & steps`}
        >
          {projected.readableCount} {projected.readableUnit}
        </span>
        {projected.partLabel ? (
          <span className="container-meta part-chip" title={projected.partLabel}>
            {projected.partLabel}
          </span>
        ) : null}
        {progress && progress.total > 0 ? (
          <span
            className="container-meta progress-chip"
            title={`${progress.done} of ${progress.total} readable/visible declarations in this chapter marked understood`}
          >
            {progress.done}/{progress.total}
            <span className="progress-suffix"> understood</span>
          </span>
        ) : null}
        <span className="container-meta prominence-chip">P {projected.prominence}</span>
        <WarningBadges
          sorry={projected.containsSorry}
          nonStandard={projected.containsNonStandardAxiom}
          nativeDecide={projected.containsNativeDecide}
          compact
        />
        <button
          type="button"
          className="cluster-toggle container-toggle"
          title="Collapse this chapter"
          onClick={(event) => {
            stop(event);
            onToggleCluster(projected.id);
          }}
        >
          Collapse ▴
        </button>
      </div>
    </div>
  );
}

function FileNodeImpl({ data, selected }: NodeProps<LeanFlowNode>) {
  if (data.kind !== "file") return null;
  const { projected, detail, dimmed, traceTone, storyFocus } = data;
  const isSelected = selected || data.selected;
  const title = `${projected.file}\n${projected.declarationCount} project-local declarations${
    projected.modules.length > 0 ? `\nmodule: ${projected.modules.join(", ")}` : ""
  }`;
  return (
    <div
      className={[
        "lean-node",
        "file-node",
        `zoom-${detail}`,
        projected.isTargetFile ? "is-target" : "",
        projected.containsSorry ? "has-sorry" : "",
        projected.containsNonStandardAxiom ? "has-axiom" : "",
        isSelected ? "is-selected" : "",
        dimmed ? "is-dimmed" : "",
        storyFocus ? "is-story-focus" : "",
        traceTone ? `trace-${traceTone}` : "",
      ]
        .filter(Boolean)
        .join(" ")}
      title={title}
    >
      <Handle id="in" type="target" position={Position.Left} className="node-handle" />
      <Handle id="out" type="source" position={Position.Right} className="node-handle" />

      <div className="lean-node-topline">
        <span className="role-chip role-file">file</span>
        {projected.isTargetFile ? <span className="chip chip-target">TARGET FILE</span> : null}
        <span className="prominence-chip" title="Maximum declaration prominence in this file (0..1000)">
          P {projected.prominence}
        </span>
        <WarningBadges
          sorry={projected.containsSorry}
          nonStandard={projected.containsNonStandardAxiom}
          nativeDecide={projected.containsNativeDecide}
          compact
        />
      </div>

      <div className="lean-node-name" title={projected.label}>
        {projected.label}
      </div>

      <div className="node-short-hint" title={projected.file}>
        {projected.file || projected.module || projected.fileKey}
      </div>

      <div className="node-statement-preview">
        {projected.folder ? `folder ${projected.folder} · ` : "root folder · "}
        {projected.declarationCount} declaration{projected.declarationCount === 1 ? "" : "s"}
      </div>

      <div className="lean-node-footer">
        <span className="node-module" title={projected.modules.join(", ")}>
          {projected.folder ? `${projected.folder}/` : ""}
          {projected.label}
        </span>
      </div>
    </div>
  );
}

function FolderContainerNodeImpl({ data }: NodeProps<LeanFlowNode>) {
  if (data.kind !== "folder-container") return null;
  const { projected, detail, onSelect } = data;
  return (
    <div className={`cluster-container-node folder-container-node zoom-${detail}`}>
      <div
        className="cluster-container-header"
        title={`Folder group: ${projected.path}\nDouble-click/click to inspect files`}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(projected.id);
        }}
      >
        <span className="container-expander" aria-hidden="true">
          ▾
        </span>
        <span className="role-chip role-folder">folder</span>
        <span className="container-label">{projected.label}</span>
        <span className="container-meta member-chip">
          {projected.fileCount} file{projected.fileCount === 1 ? "" : "s"}
        </span>
        <span className="container-meta member-chip">{projected.path}</span>
      </div>
    </div>
  );
}

export const DeclarationNode = memo(DeclarationNodeImpl);

export const ClusterSummaryNode = memo(ClusterSummaryNodeImpl);

export const ClusterContainerNode = memo(ClusterContainerNodeImpl);

export const FileNode = memo(FileNodeImpl);

export const FolderContainerNode = memo(FolderContainerNodeImpl);
