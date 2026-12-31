import { useMemo, useState, type ReactNode } from "react";
import type { Graph } from "../types";
import {
  BriefBudgetError,
  planProofBrief,
  verifyCitations,
  type BriefMode,
  type CitationCheckResult,
  type ProofBriefResult,
} from "../graph/brief";

interface BriefDrawerProps {
  graph: Graph;
  selectedId: string | null;
  onClose?: () => void;
}

type UiMode = "skeleton" | "full" | "trust-audit" | "slice";

const BUDGETS = [2000, 4000, 8000, 16000] as const;

const UI_MODES: Array<{ value: UiMode; label: string; title: string }> = [
  { value: "skeleton", label: "Skeleton", title: "Compact stubs and digests" },
  { value: "full", label: "Full", title: "Prefer full statements, Given → Proves, and bodies" },
  { value: "trust-audit", label: "Trust audit", title: "Promote sorry / native_decide / custom axioms first" },
  { value: "slice", label: "Slice from selected node", title: "Slice around the selected map node" },
];

function inlineNodes(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter((part) => part.length > 0);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={`b:${index}`}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={`c:${index}`} className="brief-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={`t:${index}`}>{part}</span>;
  });
}

function BriefMarkdownPreview({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith("<untrusted_lean_source>")) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && lines[i] !== "</untrusted_lean_source>") {
        body.push(lines[i]!);
        i += 1;
      }
      i += 1;
      blocks.push(
        <div key={`fence:${blockKey++}`} className="brief-untrusted-fence">
          <div className="brief-untrusted-label">&lt;untrusted_lean_source&gt;</div>
          <pre className="brief-untrusted-code">{body.join("\n")}</pre>
          <div className="brief-untrusted-label">&lt;/untrusted_lean_source&gt;</div>
        </div>,
      );
      continue;
    }
    if (line.startsWith("### ")) {
      blocks.push(
        <h4 key={`h:${blockKey++}`} className="brief-md-heading brief-md-h3">
          {inlineNodes(line.slice(4))}
        </h4>,
      );
      i += 1;
      continue;
    }
    if (line.startsWith("## ")) {
      blocks.push(
        <h3 key={`h:${blockKey++}`} className="brief-md-heading brief-md-h2">
          {inlineNodes(line.slice(3))}
        </h3>,
      );
      i += 1;
      continue;
    }
    if (line.startsWith("# ")) {
      blocks.push(
        <h2 key={`h:${blockKey++}`} className="brief-md-heading brief-md-h1">
          {inlineNodes(line.slice(2))}
        </h2>,
      );
      i += 1;
      continue;
    }
    if (line.startsWith("> ")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i]!.startsWith("> ")) {
        quote.push(lines[i]!.slice(2));
        i += 1;
      }
      blocks.push(
        <div key={`q:${blockKey++}`} className="brief-md-quote">
          {quote.map((q, index) => (
            <div key={`ql:${index}`}>{inlineNodes(q)}</div>
          ))}
        </div>,
      );
      continue;
    }
    if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && lines[i]!.startsWith("- ")) {
        items.push(lines[i]!.slice(2));
        i += 1;
      }
      blocks.push(
        <ul key={`ul:${blockKey++}`} className="brief-md-list">
          {items.map((item, index) => (
            <li key={`li:${index}`}>{inlineNodes(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !lines[i]!.startsWith("#") &&
      !lines[i]!.startsWith("> ") &&
      !lines[i]!.startsWith("- ") &&
      !lines[i]!.startsWith("<untrusted_lean_source>")
    ) {
      para.push(lines[i]!);
      i += 1;
    }
    blocks.push(
      <p key={`p:${blockKey++}`} className="brief-md-para">
        {inlineNodes(para.join(" "))}
      </p>,
    );
  }
  return <div className="brief-md-preview">{blocks}</div>;
}

function highlightedAnswer(text: string, result: CitationCheckResult): ReactNode[] {
  const verified = new Set(result.verifiedIds);
  const unknown = new Set(result.unknownIds);
  const outside = new Set(result.outsideSliceIds);
  const tokenRe = /[A-Za-z_][A-Za-z0-9_']*(?:\.[A-Za-z_][A-Za-z0-9_']*)*/g;
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(tokenRe)) {
    const start = match.index ?? 0;
    const tok = match[0];
    if (start > last) out.push(text.slice(last, start));
    let className: string | undefined;
    if (unknown.has(tok)) className = "citation-token is-hallucinated";
    else if (outside.has(tok)) className = "citation-token is-outside";
    else if (verified.has(tok)) className = "citation-token is-verified";
    if (className) {
      out.push(
        <span key={`tok:${key++}`} className={className}>
          {tok}
        </span>,
      );
    } else {
      out.push(tok);
    }
    last = start + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function BriefDrawer({ graph, selectedId, onClose }: BriefDrawerProps) {
  const [budget, setBudget] = useState<number>(4000);
  const [uiMode, setUiMode] = useState<UiMode>("skeleton");
  const [answerText, setAnswerText] = useState("");
  const [copied, setCopied] = useState(false);

  const selectedGraphNodeId = useMemo(() => {
    if (selectedId && graph.nodes.some((node) => node.id === selectedId)) {
      return selectedId;
    }
    return null;
  }, [graph.nodes, selectedId]);

  const sliceSeed = selectedGraphNodeId ?? graph.target;

  const briefState = useMemo<{
    result: ProofBriefResult | null;
    error: string | null;
  }>(() => {
    const mode: BriefMode = uiMode === "trust-audit" ? "trust-audit" : uiMode;
    try {
      const result = planProofBrief(graph, {
        budget,
        mode,
        seed: uiMode === "slice" ? sliceSeed : undefined,
        direction: uiMode === "slice" ? "both" : "backward",
        focusTrust: uiMode === "trust-audit",
      });
      return { result, error: null };
    } catch (error) {
      if (error instanceof BriefBudgetError) {
        return { result: null, error: error.message };
      }
      return {
        result: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }, [budget, graph, sliceSeed, uiMode]);

  const citationResult = useMemo<CitationCheckResult | null>(() => {
    if (!answerText.trim()) return null;
    return verifyCitations(graph, answerText, {
      plan: briefState.result?.plan ?? null,
      strictTrust: false,
    });
  }, [answerText, briefState.result, graph]);

  const result = briefState.result;
  const accounting = result?.accounting;

  const handleCopy = () => {
    if (!result) return;
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (clipboard?.writeText) {
      void clipboard.writeText(result.brief).then(() => setCopied(true));
    } else {
      setCopied(true);
    }
  };

  const handleDownload = () => {
    if (!result) return;
    const blob = new Blob([result.brief], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "brief.md";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const barSegments = accounting
    ? [
        { key: "full", label: "full", count: accounting.full, className: "tier-full" },
        { key: "digest", label: "digest", count: accounting.digest, className: "tier-digest" },
        { key: "stub", label: "stub", count: accounting.stub, className: "tier-stub" },
        { key: "omitted", label: "omitted", count: accounting.omitted, className: "tier-omitted" },
      ]
    : [];

  return (
    <aside className="brief-drawer" aria-label="Proof Brief">
      <div className="brief-header">
        <div>
          <div className="brief-kicker">L−1 abstraction</div>
          <h2 className="brief-title">Proof Brief</h2>
          <div className="brief-subtitle">proofzoom · deterministic, offline, zero LLM calls</div>
        </div>
        {onClose ? (
          <button type="button" className="inspector-close" onClick={onClose} title="Close Proof Brief">
            ✕
          </button>
        ) : null}
      </div>

      <div className="brief-controls">
        <label className="brief-field">
          <span className="brief-field-label">Token budget</span>
          <select
            aria-label="Proof Brief token budget"
            value={budget}
            onChange={(event) => setBudget(Number(event.target.value))}
          >
            {BUDGETS.map((value) => (
              <option key={value} value={value}>
                {value / 1000}k
              </option>
            ))}
          </select>
        </label>
        <label className="brief-field brief-field-wide">
          <span className="brief-field-label">Mode</span>
          <div className="segmented brief-mode-segmented" role="group" aria-label="Proof Brief mode">
            {UI_MODES.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`segmented-button ${uiMode === item.value ? "is-active" : ""}`}
                aria-pressed={uiMode === item.value}
                title={item.title}
                onClick={() => setUiMode(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </label>
        {uiMode === "slice" ? (
          <div className="brief-hint">
            Seed: <code>{sliceSeed}</code>
            {selectedGraphNodeId ? "" : " (select a node on the map to slice elsewhere)"}
          </div>
        ) : null}
      </div>

      {briefState.error ? (
        <div className="brief-error" role="alert">
          {briefState.error}
        </div>
      ) : null}

      {accounting && result ? (
        <>
          <div className="brief-accounting">
            <div className="brief-accounting-top">
              <span className="brief-field-label">Pruning accounting</span>
              <span className="brief-token-count">
                ~{accounting.estimated_tokens.toLocaleString()} / {accounting.budget_tokens.toLocaleString()} tokens
              </span>
            </div>
            <div
              className="brief-accounting-bar"
              role="img"
              aria-label={`Full ${accounting.full}, digest ${accounting.digest}, stub ${accounting.stub}, omitted ${accounting.omitted}`}
            >
              {barSegments.map((segment) =>
                segment.count > 0 ? (
                  <span
                    key={segment.key}
                    className={`brief-accounting-segment ${segment.className}`}
                    style={{
                      width: `${accounting.total_nodes > 0 ? (segment.count / accounting.total_nodes) * 100 : 0}%`,
                    }}
                    title={`${segment.label}: ${segment.count}`}
                  />
                ) : null,
              )}
            </div>
            <div className="brief-accounting-legend">
              {barSegments.map((segment) => (
                <span key={segment.key} className={`brief-legend-item ${segment.className}`}>
                  <span className="brief-legend-dot" />
                  {segment.label} {segment.count}
                </span>
              ))}
              <span className="brief-legend-item trust">
                <span className="brief-legend-dot" />
                trust preserved {accounting.trust_nodes_preserved}/{accounting.trust_nodes_total}
              </span>
            </div>
            <div className="brief-accounting-meta">
              edges included {accounting.edges_included} · omitted {accounting.edges_omitted}
            </div>
          </div>

          <div className="brief-actions">
            <button type="button" className="inspector-action" onClick={handleCopy}>
              {copied ? "Copied brief.md" : "Copy brief.md"}
            </button>
            <button type="button" className="inspector-action" onClick={handleDownload}>
              Download brief.md
            </button>
          </div>

          <section className="brief-preview-section">
            <h3 className="inspector-heading">Preview</h3>
            <BriefMarkdownPreview text={result.brief} />
          </section>
        </>
      ) : null}

      <section className="brief-citations-section">
        <h3 className="inspector-heading">Verify citations</h3>
        <div className="section-hint">
          Paste an external LLM explanation. Known IDs, hallucinated IDs, outside-slice
          references, and unmentioned trust nodes are checked live against this graph.
        </div>
        <textarea
          className="brief-citation-input"
          aria-label="LLM explanation to verify"
          placeholder="Paste an explanation mentioning Lean IDs, e.g. `Fixture.main_theorem` …"
          value={answerText}
          spellCheck={false}
          onChange={(event) => setAnswerText(event.target.value)}
        />
        {citationResult ? (
          <div className={`brief-citation-result ${citationResult.ok ? "is-ok" : "has-warnings"}`}>
            <div className="brief-citation-status">
              {citationResult.ok
                ? "Citations verified"
                : citationResult.unknownIds.length > 0
                  ? "Hallucinated IDs found"
                  : "Unmentioned trust-boundary nodes"}
            </div>
            <div className="brief-citation-counts">
              verified {citationResult.counts.verified} · unknown{" "}
              {citationResult.counts.unknown} · outside slice{" "}
              {citationResult.counts.outsideSlice} · unmentioned trust{" "}
              {citationResult.counts.unmentionedTrust}
            </div>
            {citationResult.unknownIds.length > 0 ? (
              <div className="brief-citation-group is-hallucinated">
                <div className="brief-citation-group-title">Hallucinated / unknown IDs</div>
                <div className="brief-citation-chips">
                  {citationResult.unknownIds.map((id) => (
                    <code key={id} className="citation-chip is-hallucinated">
                      {id}
                    </code>
                  ))}
                </div>
              </div>
            ) : null}
            {citationResult.outsideSliceIds.length > 0 ? (
              <div className="brief-citation-group is-outside">
                <div className="brief-citation-group-title">Known IDs outside sliced proof</div>
                <div className="brief-citation-chips">
                  {citationResult.outsideSliceIds.map((id) => (
                    <code key={id} className="citation-chip is-outside">
                      {id}
                    </code>
                  ))}
                </div>
              </div>
            ) : null}
            {citationResult.unmentionedTrustIds.length > 0 ? (
              <div className="brief-citation-group is-trust">
                <div className="brief-citation-group-title">
                  Trust-boundary nodes present but unmentioned
                </div>
                <div className="brief-citation-chips">
                  {citationResult.unmentionedTrustIds.map((id) => (
                    <code key={id} className="citation-chip is-trust">
                      {id}
                    </code>
                  ))}
                </div>
              </div>
            ) : null}
            {citationResult.verifiedIds.length > 0 ? (
              <div className="brief-citation-group is-verified">
                <div className="brief-citation-group-title">Verified IDs</div>
                <div className="brief-citation-chips">
                  {citationResult.verifiedIds.map((id) => (
                    <code key={id} className="citation-chip is-verified">
                      {id}
                    </code>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="brief-citation-highlight">{highlightedAnswer(answerText, citationResult)}</div>
          </div>
        ) : null}
      </section>
    </aside>
  );
}
