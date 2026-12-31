# leanmaps

A deterministic, zero-LLM "Google Maps" visualizer for Lean 4 proofs.

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Lean 4.37.1](https://img.shields.io/badge/Lean-4.37.1-8b5cf6.svg)](examples/lean-toolchain)
[![Release: v0.2.0](https://img.shields.io/badge/Release-v0.2.0-brightgreen.svg)](#current-scope--roadmap)

![leanmaps animated walkthrough — expanding chapters, semantic zoom, inspector and trace mode](docs/assets/demo.gif)

[Static screenshot (2560×1440)](docs/assets/screenshot.png) · Featured demo: `Sqrt2.irrational_sqrt_two` from [`examples/`](examples/)

`leanmaps` extracts a Lean 4 theorem's transitive project dependencies and internal proof steps into one deterministic JSON graph, then renders it as an interactive, multi-resolution map. Given the same Lean sources and target declaration, the extractor emits byte-identical JSON; there are no runtime LLM calls, summaries, or network dependencies.

## Why `leanmaps`?

- **L0 → L1 → L2 (→ L3) semantic zoom**: zooming changes both the map scale and the card detail — from landmark titles to compact chapter cards to full statement previews, plus optional L3 proof steps inside each declaration's cluster.
- **Dominator-tree chapters**: proof bottlenecks are folded into deterministic chapters. Expanding a chapter preserves sibling anchor context and keeps its exact crossing-edge contract visible.
- **Exact boundary bundling**: collapsing nodes into a cluster exposes the exact union of incoming/outgoing boundary edges — real logical dependencies are never silently dropped.
- **Deterministic prominence, plumbing folding, and transitive reduction**: scores, plumbing classification, and redundant proof edges are computed reproducibly from the graph; transitive edges are marked, not deleted, and `sorry` / non-standard axioms are never hidden as plumbing.
- **Trace / Directions mode**: click one node for upstream/downstream dependency cones, or two nodes for a shortest dependency path with a compact Directions bar.
- **Deterministic node comprehension**: role summaries, canonical Given/Proves signature splits, source snippets, and before/after proof-state diffs are derived from source and Lean `InfoTree` data — no generated prose.

## What's new in v0.2.0

- **Deterministic secondary grouping for wide diamond proofs**: large clusters split wide sibling sets into stable module/namespace sub-chapters while preserving exact boundary unions and warning flags. On the bundled `Sqrt2.irrational_sqrt_two` map, max direct children drop from **117 → 10**; on the 198-declaration stress benchmark they drop from **205 → 9**, and ELK L1 layout time drops from **166 ms → 8.2 ms**.
- **Multi-package Lake support**: extractor search paths include compiled `.lake/packages/*` library directories without walking or elaborating dependency sources, so project-local boundaries stay safe.
- **Expanded plumbing detection**: compressor/simp/omega/elaboration wrappers are folded with concise deterministic reasons while the target, `sorry`/`sorryAx`, and axioms remain protected.
- **Large-map navigation**: the toolbar **Find** control focuses visible declarations and chapters without re-running layout.
- **Optional local source links**: provide a workspace root in the inspector to get copyable source locations and `vscode://file/...` links; no local paths are ever written into graph JSON.

## How it compares

| Tool | Main strength | How `leanmaps` differs |
| --- | --- | --- |
| **leanmaps** | Static, deterministic proof map with semantic zoom, dominator chapters, trace/directions, and opt-in L3 proof-step snapshots | — |
| **Paperproof** | Interactive natural-deduction proof trees and goal states inside VS Code during Lean development | Focuses on live editor proof trees; `leanmaps` is a standalone static dependency map across declarations with multi-resolution chapters and a shareable JSON contract. |
| **lean-tui** | Terminal interface for interacting with Lean 4 goals and proof state | `leanmaps` is a browser-based visual graph navigator, not a terminal/editor proof assistant. |
| **result-graph** | Clean per-declaration dependency figures from a built Lean project (Graphviz/DOT/SVG/PNG), with statement/proof edge handling | `result-graph` excels at crisp publication-style dependency figures; `leanmaps` adds interactive semantic zoom, dominator-tree chapters, plumbing folding, trace/directions, and L3 step diffs. Both are deterministic. |
| **Lean Atlas** | Interactive web dependency graph for project review, with edge classification and human verification workflow | Different workflow goals: `leanmaps` emphasizes compact proof navigation, exact chapter boundaries, semantic zoom tiers, and before/after proof-state diffs without a review/metadata workflow. |
| **Lean Blueprint** | LaTeX blueprint/plan linking informal statements to Lean declarations, with planning and coverage tracking | Blueprint is plan/coverage oriented and starts from a blueprint; `leanmaps` derives its map directly from the elaborated Lean environment and source `InfoTree` without requiring a blueprint. |

## Quickstart (Linux)

Prerequisites:

- **Lean 4** via [elan](https://github.com/leanprover/elan). The repository pins `leanprover/lean4:v4.37.1` in `examples/`, `extractor/`, and `fixtures/`; `lake` selects it automatically.
- **Node.js** (20+) and **pnpm** for the web viewer. Verified with Node 24 and pnpm 12 on Linux.
- No Mathlib and no extra Lean packages are required.

From the repository root:

```bash
# Make elan's lake/lean available if they are not already on PATH
export PATH="$HOME/.elan/bin:$PATH"

# 1. Build the dependency-free featured example and the extractor
(cd examples && lake build)
(cd extractor && lake build)

# 2. Extract Sqrt2.irrational_sqrt_two with L3 proof steps (enabled by default)
(cd extractor && lake exe leanmaps ../examples Sqrt2.irrational_sqrt_two --out /tmp/leanmaps-sqrt2.json)

# 3. Install web tooling and validate the output against the schema
pnpm --dir web install
pnpm --dir web run validate-schema /tmp/leanmaps-sqrt2.json

# 4. Launch the viewer (the example graph is bundled as the featured demo)
pnpm --dir web dev --host 127.0.0.1
```

Open `http://127.0.0.1:5173/`. To try the bundled fixtures as well:

```bash
(cd fixtures && lake build)
(cd extractor && lake exe leanmaps ../fixtures Fixture.main_theorem --out /tmp/main.json)
pnpm --dir web run validate-schema /tmp/main.json
```

Production build/preview:

```bash
pnpm --dir web build
pnpm --dir web preview --host 127.0.0.1
```

## CLI & viewer features

### Extractor CLI

```bash
lake exe leanmaps <project-root> <DeclarationName> [--out <file>] [--with-steps|--no-steps]
lake exe leanmaps --version
```

- `<project-root>`: a built Lake project directory containing `.olean` outputs under `.lake/build/lib/lean` (run `lake build` there first). The extractor reads the project's `lean-toolchain` and emits project-local modules plus external core/library nodes.
- `--out <file>`: write canonical pretty JSON to a file (stdout otherwise).
- `--with-steps` / `--no-steps`: L3 `InfoTree` step extraction is **on by default** when source files are available. `--no-steps` produces a clean declaration-only schema-valid graph; failed per-file elaboration falls back gracefully instead of aborting declaration extraction.
- `--version`: prints `leanmaps 0.2.0`.

### Viewer

- **Graph switcher**: bundled featured `Sqrt2.irrational_sqrt_two` example, `Fixture.main_theorem`, `Fixture.sorry_theorem`, plus local files via **Open JSON** or drag-and-drop.
- **Layer**: `Proof`, `Statement`, or `Both`, separating proof/value edges from type/statement edges.
- **Filters**: `Plumbing` (deterministically folded boilerplate; click the canvas chip to reveal), `Transitive` (show marked redundant proof edges), `External` (core/Std/Mathlib nodes), and `L3 Steps` (internal `have`/`let`/induction/cases/match/calc/branch/tactic steps).
- **Semantic zoom**: `L0 Landmarks` (minimal badges), `L1 Chapters` (compact cards), and `L2 Detail` (full cards with Lean statement previews); L3 steps appear as dashed cards inside their owning declaration's cluster when enabled.
- **Chapters**: double-click or use **Expand/Collapse** to toggle dominator-tree clusters; **Expand all** / **Collapse to L1** / **Fit** provide quick navigation without shuffling sibling context. Wide chapters use deterministic secondary group chapters for readable L1 overviews.
- **Find**: quickly focus a visible declaration or chapter from the toolbar.
- **Trace / Directions**: turn on `Trace` (or Shift-click anytime) to highlight one node's dependency cones, or click two nodes for the shortest directed path.
- **Inspector**: role summary, canonical `Given` / `Proves` signature split, raw statement, definition/source excerpt, clickable L3 proof-step chips, before/after proof-state diff for selected steps, deterministic prominence breakdown, chapter metadata/members, clickable incoming/outgoing edge chips, and optional local source-path copy / VS Code links when a workspace root is supplied.
- **Schema compatibility**: accepts v1.1.0 and v1.2.0 declaration-only graphs as well as current v1.3.0 graphs with L3 step data.

## Determinism & guarantees

- **Byte-identical output**: nodes, edges, clusters, hypotheses, step ordering, and JSON keys are canonically sorted/normalized; repeated extraction of the same sources produces identical bytes (verified with SHA-256 in `pnpm --dir web verify-m2`).
- **Exact cluster boundaries**: every cluster's `boundaryEdges` equals the exact crossing-edge union for its members, including step nodes attached to clusters.
- **Exact abstraction**: folding only groups nodes; no real dependency is dropped. Transitive proof edges are marked `isTransitive: true`, not deleted.
- **Protected warnings**: `sorry` / `sorryAx` and non-standard axioms are never classified as plumbing or hidden by default; they propagate onto containing clusters and remain visible in the viewer.
- **Schema is the single contract**: `schema/graph.schema.json`, the Lean serializer (`extractor/LeanMaps/Types.lean`, `Json.lean`), and TypeScript types (`web/src/types.ts`) are updated together (schema version `1.3.0`).

## Current scope & Roadmap (v0.2.0)

**Current v0.2.0 scope**

- Focused on standalone Lean 4 projects on the pinned `v4.37.1` toolchain. The bundled example and fixtures have **no external dependencies** (no Mathlib).
- L3 extraction uses Lean's frontend/`InfoTree` and deterministic step heuristics (`have`, `let`, `induction`, `cases`, `match`, `calc`, branches, major tactics). It records before/after proof-state snapshots and diffs per step; it is not a full tactic replay or kernel proof log, and automation-heavy proofs may group steps coarsely.
- Proof-state diffing is within a single extracted proof step; cross-revision proof diffing is not implemented yet.

**Roadmap**

- **v0.3.0**: deduplicate cluster boundary edge lists / compute boundaries on demand to shrink JSON size and peak RSS for Mathlib-scale proofs, and add Mathlib-scale benchmark targets.
- Mathlib-scale and multi-module project testing, performance tuning, and toolchain-version coverage.
- Richer deterministic tactic/automation explanations and nested step structure.
- Cross-revision proof diffing and additional semantic zoom refinements.

## Contributing & License

- Run `cd extractor && lake build` and `pnpm --dir web test` after changes; `pnpm --dir web verify-m2` verifies determinism, schema validity, exact boundaries, reachability, L3 steps, and `--no-steps` fallback. Regenerate bundled graphs with `pnpm --dir web bundle-fixtures`.
- Contributions are welcome under the [Apache License 2.0](LICENSE). By contributing, you agree your contributions are licensed under the same terms.
- Third-party dependencies and notices (including the `elkjs` EPL-2.0 notice and `lightningcss` MPL-2.0 build dependency) are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
