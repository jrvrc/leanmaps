# proofzoom — v1 Spec

## Goal
Turn a Lean 4 theorem and its transitive project dependencies (plus top-level
internal proof steps like `have`, induction/case branches) into a single unified
DAG, then render it as a zoomable multi-resolution map.

## Zoom levels (v1)
- **L0 Landmarks**: Target theorem, axioms/`sorry`, key definitions, and high-
  prominence bottleneck results (dominators / cut vertices).
- **L1 Chapters**: Hierarchically folded clusters computed deterministically
  from the dominator tree. Each cluster exposes its boundary contract
  (external inputs → root conclusion).
- **L2 Skeleton**: Individual project lemmas and named/top-level `have` steps;
  plumbing nodes collapsed into expandable grey pills.
- **L3 Detail** (stretch for v1.5): Before/after proof-state diffs per step.

## Extractor pipeline (`extractor/`)
1. Load target module(s) from a given Lake project root and theorem name.
2. Walk transitive dependencies using `Lean.Environment` constants:
   - Separate **statement/type deps** from **proof/value deps**.
   - Tag each node role: `theorem`, `lemma`, `def`, `inductive`, `axiom`,
     `sorry`, `instance`, `plumbing`, `external` (core/Std/Mathlib), `local`.
   - Record source file + line range, pretty-printed short statement, and
     whether proof contains `sorry` or non-standard axioms.
3. Optionally walk `InfoTree` of project-local theorems to extract top-level
   `have`/branch sub-nodes (keep fallback working when unavailable).
4. Mark plumbing candidates deterministically (typeclass instances, projections,
   coercions, `Eq.rec`, `id`, `rfl`, compiler-generated auxiliaries).
5. Run graph analysis on the project-local proof subgraph:
   - Transitive reduction (mark redundant edges as `isTransitive: true`, do not
     delete them so users can inspect).
   - Dominator tree rooted at target theorem (for hierarchical clustering).
   - Prominence score (combines dominator subtree size, fan-in, local vs
     external, and statement-vs-proof compression ratio).
   - Deterministic cluster labels (root lemma name or compact goal type).
6. Emit canonical sorted JSON matching `schema/graph.schema.json`.

## Web viewer (`web/`)
- Tech: Vite + React + TypeScript + React Flow + ELKjs (compound/layered layout).
- Core features (v1):
  - Load JSON graph (bundled sample fixture + drag-and-drop local `.json`).
  - Toggle **Proof layer** vs **Statement/Definition layer**.
  - Toggle **Show plumbing** and **Show transitive edges**.
  - Semantic zoom: zoom level / prominence threshold controls which clusters
    expand and whether nodes show title-only vs title + compact statement.
  - Double-click any cluster to expand/collapse inline while keeping minimap.
  - **Trace / Directions mode**: click any two nodes (or a node alone) to
    highlight upstream/downstream cones and shortest dependency path.
  - Side inspector: full statement, role, axioms, source location, prominence
    breakdown, and incoming/outgoing edge list.
  - Color roles clearly (distinguish `sorry` and non-standard axioms).

## Fixtures (`fixtures/`)
Create a tiny standalone Lake project (matching `extractor/lean-toolchain`) with
a multi-step theorem (~15–25 lemmas, a couple of helper `def`s, a `have` block,
an `instance`, a diamond dependency so transitive reduction & dominators are
visible, and a second theorem with a `sorry` + custom axiom).

## Milestones
1. Scaffold repo, `fixtures/`, `schema/graph.schema.json`, and Lean `extractor`
   emitting deterministic JSON with declaration deps + roles + source spans.
2. Add graph algorithms (plumbing tagging, transitive reduction, dominator tree,
   prominence scoring, cluster tree) + tests against `fixtures/`.
3. Add `web/` with ELKjs compound layout, inspector, minimap, layer toggles, and
   manual expand/collapse.
4. Add semantic zoom thresholds, Trace/Directions highlighting, and JSON
   drag-and-drop.
5. (After v1) Add `InfoTree` internal step extraction + proof-state diffs (L3).
