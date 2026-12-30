import type { GraphNode } from "../types";
import { buildStepDiffModel } from "../graph/proofDiff";

/** Crisp before/after proof-state diff view for a role=step node. */
export function ProofStateDiff({ node }: { node: GraphNode }) {
  const model = buildStepDiffModel(node);
  if (!model) {
    return <div className="empty-note">No structured proof-state data for this node.</div>;
  }
  return (
    <div className="step-diff" data-step-kind={model.stepKind}>
      <div className="step-diff-goals">
        <div className="step-diff-goal-card">
          <div className="step-diff-goal-label">Before</div>
          <pre className="step-diff-goal-text">{model.goalBefore}</pre>
        </div>
        <div
          className={`step-diff-goal-arrow ${model.goalsChanged ? "is-changed" : ""}`}
          aria-hidden="true"
        >
          →
        </div>
        <div className="step-diff-goal-card">
          <div className="step-diff-goal-label">After</div>
          <pre className="step-diff-goal-text">{model.goalAfter}</pre>
        </div>
      </div>

      <div className="step-diff-hypotheses">
        <div className="step-diff-section-title">Hypothesis changes</div>
        {model.hasHypothesisChanges ? (
          <div className="step-diff-hyp-list">
            {model.rows.map((row) => (
              <div key={row.key} className={`step-diff-hyp diff-${row.tone}`}>
                <span className="step-diff-sign" aria-hidden="true">
                  {row.tone === "added" ? "+" : row.tone === "removed" ? "−" : "~"}
                </span>
                {row.tone === "changed" ? (
                  <span className="step-diff-changed">
                    <code className="diff-changed-before">{row.before}</code>
                    <span aria-hidden="true"> → </span>
                    <code className="diff-changed-after">{row.after}</code>
                  </span>
                ) : (
                  <code>{row.text}</code>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-inline">No hypothesis changes</div>
        )}
      </div>

      <details className="statement-details step-diff-snapshots">
        <summary>Full proof states ({model.beforeGoals.length} before / {model.afterGoals.length} after)</summary>
        <div className="step-diff-state-columns">
          <div>
            <div className="step-diff-section-title">Before</div>
            {model.beforeGoals.map((goal, index) => (
              <pre key={`before:${index}:${goal}`} className="step-diff-state">
                {goal}
              </pre>
            ))}
          </div>
          <div>
            <div className="step-diff-section-title">After</div>
            {model.afterGoals.map((goal, index) => (
              <pre key={`after:${index}:${goal}`} className="step-diff-state">
                {goal}
              </pre>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}
