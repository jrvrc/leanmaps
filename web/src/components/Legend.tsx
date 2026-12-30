const ROLES: { className: string; label: string }[] = [
  { className: "legend-target", label: "Target theorem" },
  { className: "legend-cluster", label: "Chapter cluster" },
  { className: "legend-landmark", label: "Landmark (★)" },
  { className: "role-lemma", label: "Lemma" },
  { className: "role-def", label: "Def / inductive" },
  { className: "role-instance", label: "Instance" },
  { className: "role-plumbing", label: "Plumbing" },
  { className: "role-external", label: "External" },
  { className: "role-step", label: "L3 proof step" },
  { className: "role-sorry", label: "sorry / sorryAx" },
  { className: "role-axiom", label: "Non-std axiom" },
];

export function Legend() {
  return (
    <div className="legend">
      <div className="legend-title">Legend</div>
      <div className="legend-direction">
        <span className="legend-direction-arrow">A → B</span> means <strong>A uses B</strong>
      </div>
      <div className="legend-grid">
        {ROLES.map((role) => (
          <div className="legend-item" key={role.className}>
            <span className={`legend-swatch ${role.className}`} />
            <span>{role.label}</span>
          </div>
        ))}
      </div>
      <div className="legend-divider" />
      <div className="legend-edge">
        <span className="legend-edge-line proof">──▶</span>
        <span>Proof edge</span>
      </div>
      <div className="legend-edge">
        <span className="legend-edge-line type">╍╍▶</span>
        <span>Statement edge</span>
      </div>
      <div className="legend-edge">
        <span className="legend-edge-badge">×N</span>
        <span>bundled dependency edges</span>
      </div>
      <div className="legend-note">
        Arrows point from user to dependency. The target sits on the left and its dependencies feed
        rightward. Double-click a chapter to expand or collapse it.
      </div>
    </div>
  );
}
