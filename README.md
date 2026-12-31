# leanmaps

A deterministic, zero-LLM "Google Maps" visualizer for Lean 4 proofs.

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Lean 4.37.1](https://img.shields.io/badge/Lean-4.37.1-8b5cf6.svg)](examples/lean-toolchain)
[![Release: v0.4.0](https://img.shields.io/badge/Release-v0.4.0-brightgreen.svg)](#current-scope--roadmap)

![leanmaps animated walkthrough — expanding chapters, semantic zoom, inspector and trace mode](docs/assets/demo.gif)

[Static screenshot (2560×1440)](docs/assets/screenshot.png) · Featured demo: `Sqrt2.irrational_sqrt_two` from [`examples/`](examples/)

`leanmaps` extracts a Lean 4 theorem's transitive project dependencies and internal proof steps into one deterministic JSON graph or a lazy sharded tile bundle, then renders it as an interactive, multi-resolution map. Given the same Lean sources and target declaration, the extractor emits byte-identical outputs; there are no runtime LLM calls, summaries, or network dependencies.

## Why `leanmaps`?

- **L0 → L1 → L2 (→ L3) semantic zoom**: zooming changes both the map scale and the card detail — from landmark titles to compact chapter cards to full statement previews, plus optional L3 proof steps inside each declaration's cluster.
- **Dominator-tree chapters**: proof bottlenecks are folded into deterministic chapters. Expanding a chapter preserves sibling anchor context and keeps its exact crossing-edge contract visible.
- **Exact boundary bundling**: collapsing nodes into a cluster exposes the exact union of incoming/outgoing boundary edges — real logical dependencies are never silently dropped.
- **Deterministic prominence, plumbing folding, and transitive reduction**: scores, plumbing classification, and redundant proof edges are computed reproducibly from the graph; transitive edges are marked, not deleted, and `sorry` / non-standard axioms / `native_decide` trust-boundary nodes are never hidden as plumbing.
- **AI-proof trust-boundary flags**: nodes record `usesNativeDecide` (covering `Lean.ofReduceBool`, `Lean.trustCompiler`, and Lean 4.37's generated `*_native.native_decide.ax*` axiom) and clusters propagate `containsNativeDecide` alongside `containsSorry` and `containsNonStandardAxiom`.
- **Lazy sharded bundles & Web Worker layout**: `--bundle-dir` emits a tiny manifest, integer-indexed skeleton, and per-module detail shards fetched on demand; ELKjs runs in a dedicated Web Worker with stale-layout cancellation.
- **Trace / Directions mode**: click one node for upstream/downstream dependency cones, or two nodes for a shortest dependency path with a compact Directions bar.
- **Deterministic node comprehension**: role summaries, canonical Given/Proves signature splits, source snippets, and before/after proof-state diffs are derived from source and Lean `InfoTree` data — no generated prose.

## What's new in v0.4.0

- **Two-phase per-module `InfoTree` extraction**: `--with-steps` now runs a fast `.olean`-only declaration/edge/analysis phase, then spawns an isolated `leanmaps --steps-module ...` subprocess per project module and merges step nodes in canonical sorted order. Each worker exits and frees 100% of its RAM before the next module starts; a failed module warns and keeps the declaration-level graph intact. Peak single-process RSS on the 198-decl benchmark dropped from **4.32 GB → 324 MB** (13.3×), and multi-module step coverage is complete (45 → 490 steps). On the new 1,096-declaration / 16-module benchmark: phase 1 **8.3 s / 349 MB**, `--with-steps` total **30.5 s** with **537 MB max single-process RSS**.
- **AI-proof trust-boundary detection (schema `3.0.0`)**: explicit `usesNativeDecide` on nodes and `containsNativeDecide` on clusters for compiler-trust axioms (`Lean.ofReduceBool`, `Lean.trustCompiler`, and generated `native_decide` axioms), propagated to ancestors and never classified as plumbing. Legacy `v1.1.0–v2.0.0` graphs still load and normalize automatically.
- **Integer-indexed sharded tile bundle (`--bundle-dir <dir>`)**: deterministic, byte-identical `manifest.json` (format `1.0.0`), `skeleton.json.gz` (integer node indices, compact `[srcIdx, dstIdx, flags]` edge tuples, `memberIndices`, heavy details omitted), and `details/<module-slug>.json.gz` shards. Validate the whole directory with `pnpm --dir web run validate-schema <bundle-dir>`; the schema lives in [`schema/bundle.schema.json`](schema/bundle.schema.json). Single `.json`/`.json.gz` output is unchanged.
- **Lazy bundle viewer**: open remote bundles with `?bundle=<http(s) manifest/directory URL>` or local folders/files via **Open bundle** (`webkitdirectory` + file-list fallback). `manifest.json` + `skeleton.json.gz` render L0/L1 immediately; detail shards are fetched, cached, and merged only when clicking a node or expanding L3 steps, with a lightweight inspector loading state. `?source=`, single-file upload, and drag-and-drop remain fully supported.
- **ELKjs in a Web Worker**: layout runs off the main UI thread with clean cancellation/ignoring of stale in-flight results on rapid toggles/layer switches (Node/Vitest use a pure direct fallback). `Expand all` guards against rendering >350 DOM nodes at once and suggests expanding one chapter at a time or using **Find** / **Files**.
- **Toolchain-portable extraction (`scripts/extract.sh`)**: reads the target project's `lean-toolchain`, stages the extractor into `<target>/.lake/leanmaps-extractor` without touching tracked files, builds there, and forwards `--out` / `--bundle-dir` / `--gzip` / `--no-steps`. Mismatched toolchains warn clearly; `--use-target-toolchain` offers an experimental path. Tested with Lean **`v4.37.1`**.
- **Mathlib smoke test (no source compilation)**: checked out `leanprover-community/mathlib4` tag `v4.37.1` and fetched prebuilt cache oleans via `lake exe cache get`; extracted real theorem `Prop.isCompl_iff` from `Mathlib.Order.PropInstances` as a `--bundle-dir` (89 nodes / 140 edges / 18 clusters / 6 steps, 1.93 s, ~1.09 GB peak parent RSS, valid bundle schema).
- **Scale roadmap**: [`docs/SCALE_1M.md`](docs/SCALE_1M.md) lays out the v0.5.0 path (DuckDB/Onager/DuckPGQ + Parquet, LadybugDB, or Relate; HTTP range-request queries; precomputed CI layout tiles; optional Canvas/WebGL satellite view for 50k–100k+ declarations).

### Previously in v0.3.0

- **Schema `2.0.0` compact boundaries**: replaced duplicated per-cluster `boundaryEdges` with `boundaryCounts`; exact unions computed on demand. Pure-Lean deterministic `.json.gz` (`MTIME = 0`) with native browser `DecompressionStream`.
- **Files & imports view**, client-side **Mark as understood** progress, **`?source=`** remote graph loading, and the reusable **GitHub Actions template**.

### Previously in v0.2.0

- Deterministic secondary grouping for wide diamond proofs (`Sqrt2` max direct children `117 → 10`), multi-package `.lake/packages` support, expanded plumbing detection, toolbar **Find**, and optional local source links.

## How it compares

| Tool | Main strength | How `leanmaps` differs |
| --- | --- | --- |
| **leanmaps** | Static, deterministic proof map with semantic zoom, dominator chapters, trace/directions, and opt-in L3 proof-step snapshots | — |
| **Paperproof** | Interactive natural-deduction proof trees and goal states inside VS Code during Lean development | Focuses on live editor proof trees; `leanmaps` is a standalone static dependency map across declarations with multi-resolution chapters and a shareable JSON contract. |
| **lean-tui** | Terminal interface for interacting with Lean 4 goals and proof state | `leanmaps` is a browser-based visual graph navigator, not a terminal/editor proof assistant. |
| **result-graph** | Clean per-declaration dependency figures from a built Lean project (Graphviz/DOT/SVG/PNG), with statement/proof edge handling | `result-graph` excels at crisp publication-style dependency figures; `leanmaps` adds interactive semantic zoom, dominator-tree chapters, plumbing folding, trace/directions, and L3 step diffs. Both are deterministic. |
| **Lean Atlas** | Interactive web dependency graph for project review, with edge classification and human verification workflow | Different workflow goals: `leanmaps` emphasizes compact proof navigation, exact chapter boundaries, semantic zoom tiers, and before/after proof-state diffs without a review/metadata workflow. |
| **Lean Blueprint** | LaTeX blueprint/plan linking informal statements to Lean declarations, with planning and coverage tracking | Blueprint is plan/coverage oriented and starts from a blueprint; `leanmaps` derives its map directly from the elaborated Lean environment and source `InfoTree` without requiring a blueprint. |
| **wiese42/lean-proof-map** | Blueprint comparison and Mathlib proof maps, paired with a closed-source commercial viewer | `leanmaps` offers a fully open-source Apache-2.0 stack (Lean extractor + web viewer) with zero-config dominator chapters, `sorry`/non-standard axiom auditing, and `InfoTree` proof-step diffs; `lean-proof-map` is a strong choice when blueprint comparison over Mathlib proofs is the priority. |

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
#    Use an .json.gz path (or add --gzip) for deterministic gzip output.
#    Add --bundle-dir for a deterministic integer-indexed sharded tile bundle.
(cd extractor && lake exe leanmaps ../examples Sqrt2.irrational_sqrt_two \
  --out /tmp/leanmaps-sqrt2.json.gz --bundle-dir /tmp/leanmaps-sqrt2-bundle)

# 3. Install web tooling and validate raw / .json.gz / bundle directory against the schema
pnpm --dir web install
pnpm --dir web run validate-schema /tmp/leanmaps-sqrt2.json.gz
pnpm --dir web run validate-schema /tmp/leanmaps-sqrt2-bundle

# 4. Launch the viewer (the example graph is bundled as the featured demo)
pnpm --dir web dev --host 127.0.0.1
```

Open `http://127.0.0.1:5173/`. To try the bundled fixtures as well:

```bash
(cd fixtures && lake build)
(cd extractor && lake exe leanmaps ../fixtures Fixture.main_theorem --out /tmp/main.json)
pnpm --dir web run validate-schema /tmp/main.json

# Or use the toolchain-portable helper (stages into <target>/.lake/leanmaps-extractor):
scripts/extract.sh fixtures Fixture.main_theorem --out /tmp/main.json.gz
```

Production build/preview:

```bash
pnpm --dir web build
pnpm --dir web preview --host 127.0.0.1
```

### Publish a proof map with GitHub Actions

Copy [`templates/leanmaps.yml`](templates/leanmaps.yml) to `.github/workflows/leanmaps.yml`, fill in the placeholders, and enable **GitHub Pages → Source: GitHub Actions**:

```yaml
env:
  THEOREM: "MyProject.main_theorem"  # TODO: your fully qualified target declaration
  PROJECT_DIR: "."                   # TODO: path to your Lake project
  LEANMAPS_REPO: "jrvrc/leanmaps"
  LEANMAPS_REF: "v0.4.0"
```

The workflow checks that your project's `lean-toolchain` matches leanmaps' pinned Lean version (currently `leanprover/lean4:v4.37.1`), builds your project and the extractor, emits a deterministic `graph.json.gz` and sharded `bundle/`, builds the viewer with relative asset paths, and publishes them to Pages. The generated landing page opens the viewer directly with `?bundle=<bundle/>` (single-file `?source=<graph.json.gz>` also remains available).

## CLI & viewer features

### Extractor CLI

```bash
lake exe leanmaps <project-root> <DeclarationName> \
  [--out <file>] [--gzip] [--bundle-dir <dir>] [--with-steps|--no-steps]
lake exe leanmaps --steps-module <project-root> <Module> \
  --base <base.json> --file <rel.lean> --out <steps.json>   # internal worker
lake exe leanmaps --version
```

- `<project-root>`: a built Lake project directory containing `.olean` outputs under `.lake/build/lib/lean` (run `lake build` there first). The extractor reads the project's `lean-toolchain` and emits project-local modules plus external core/library nodes.
- `--out <file>`: write canonical pretty JSON to a file (stdout otherwise). An output path ending in `.gz` (for example `graph.json.gz`) emits deterministic gzip; `--gzip` forces gzip for any output path. The pure-Lean encoder uses `MTIME = 0` and fixed settings, so repeated runs are byte-identical.
- `--with-steps` / `--no-steps`: L3 `InfoTree` step extraction is **on by default** when source files are available. v0.4.0 isolates Step extraction into a phase-1 `.olean` pass plus per-module `--steps-module` worker subprocesses; `--no-steps` produces a clean declaration-only schema-valid graph. A failed module prints a warning and keeps the declaration-level graph intact.
- `--bundle-dir <dir>`: additionally emit a byte-identical sharded tile bundle (`manifest.json`, `skeleton.json.gz`, `details/<module-slug>.json.gz`). Validation: `pnpm --dir web run validate-schema <dir>`.
- `scripts/extract.sh <target-dir> <TheoremName> [...]`: detects the target's `lean-toolchain`, stages/builds the extractor under `<target>/.lake/leanmaps-extractor`, and forwards output flags without modifying tracked files. Mismatches warn clearly; `--use-target-toolchain` is an experimental opt-in. Tested with Lean `v4.37.1` (and Mathlib4 `v4.37.1` cache oleans).
- `--version`: prints `leanmaps 0.4.0`.

### Viewer

- **Graph switcher**: bundled featured `Sqrt2.irrational_sqrt_two` example, `Fixture.main_theorem`, `Fixture.sorry_theorem`, local `.json` / `.json.gz` files via **Open JSON** or drag-and-drop, and sharded tile bundles via **Open bundle** (folder / file list).
- **Remote source & bundle**: open `?source=https://host/map.json.gz` for a single graph, or `?bundle=https://host/bundle/` (or `.../manifest.json`) for a lazy bundle. Only `http:`/`https:` URLs are accepted; loading, CORS/network, gzip, and schema errors appear in dismissible banners and bundled demos remain selectable. Gzip payloads are decoded with native `DecompressionStream`.
- **Lazy bundle details**: `manifest.json` and integer-indexed `skeleton.json.gz` render L0/L1 immediately; per-module `details/<module-slug>.json.gz` shards are fetched/cached/merged when selecting a node or expanding L3 steps, with a lightweight inspector loading state.
- **Web Worker layout & guard**: ELKjs runs in a dedicated Web Worker with cancellation/stale-response handling; expanding all above 350 rendered DOM nodes shows a non-blocking confirmation suggesting one-chapter expansion or **Find** / **Files**.
- **Layer**: `Proof`, `Statement`, `Both`, or `Files`.
  - `Files` collapses project-local declarations into one node per source file/module (grouped into nested folder containers) with aggregated cross-file proof/type edges and counts. Click a file to inspect declarations inside it and jump to the declaration map filtered to that file.
- **Filters**: `Plumbing` (deterministically folded boilerplate; click the canvas chip to reveal), `Transitive` (show marked redundant proof edges), `External` (core/Std/Mathlib nodes), and `L3 Steps` (internal `have`/`let`/induction/cases/match/calc/branch/tactic steps).
- **Semantic zoom**: `L0 Landmarks` (minimal badges), `L1 Chapters` (compact cards), and `L2 Detail` (full cards with Lean statement previews); L3 steps appear as dashed cards inside their owning declaration's cluster when enabled.
- **Chapters**: double-click or use **Expand/Collapse** to toggle dominator-tree clusters; **Expand all** / **Collapse to L1** / **Fit** provide quick navigation without shuffling sibling context. Wide chapters use deterministic secondary group chapters for readable L1 overviews.
- **Progress**: mark declarations understood from the inspector; collapsed chapters show subtle `done/total` progress, the toolbar shows overall progress plus **Reset progress**, and card badges show a ✓. State lives only in `localStorage`, keyed by target + deterministic graph hash. Never written into JSON.
- **Find**: quickly focus a visible declaration or chapter from the toolbar.
- **Trace / Directions**: turn on `Trace` (or Shift-click anytime) to highlight one node's dependency cones, or click two nodes for the shortest directed path.
- **Inspector**: role summary, canonical `Given` / `Proves` signature split, raw statement, definition/source excerpt, clickable L3 proof-step chips, before/after proof-state diff for selected steps, deterministic prominence breakdown, chapter metadata/members, clickable incoming/outgoing edge chips, file declaration lists in Files mode, and optional local source-path copy / VS Code links when a workspace root is supplied.
- **Schema compatibility**: accepts v1.1.0–v1.3.0 legacy graphs (normalizing `boundaryEdges` to compact counts), v2.0.0 graphs (defaulting missing trust flags to false), and current v3.0.0 graphs with L3 step data, compact `boundaryCounts`, and trust-boundary flags.

## Determinism & guarantees

- **Byte-identical output**: nodes, edges, clusters, hypotheses, step ordering, and JSON keys are canonically sorted/normalized; repeated extraction of the same sources produces byte-identical raw JSON **and** `.json.gz` output (verified with SHA-256 in `pnpm --dir web verify-m2`).
- **Exact cluster boundaries**: every cluster carries compact `boundaryCounts` matching the exact crossing-edge union for its `memberIds`, including step nodes attached to clusters; full boundary edge objects are never duplicated — the exact sorted union is computed on demand in the viewer/verifier.
- **Exact abstraction**: folding only groups nodes; no real dependency is dropped. Transitive proof edges are marked `isTransitive: true`, not deleted.
- **Protected warnings & trust boundary**: `sorry` / `sorryAx`, non-standard axioms, and `native_decide` compiler-trust nodes (`usesNativeDecide`, `containsNativeDecide`) are never classified as plumbing or hidden by default; they propagate onto containing clusters and remain visible in the viewer.
- **Byte-identical bundles**: two consecutive `--bundle-dir` runs produce byte-identical SHA-256 across `manifest.json`, `skeleton.json.gz`, and every `details/*.json.gz` shard (skeleton edges are integer tuples and cluster `memberIndices` avoid repeated Lean names; heavy statements/snippets/signatures/step diffs live only in detail shards).
- **Schema is the single contract**: `schema/graph.schema.json`, `schema/bundle.schema.json`, the Lean serializer (`extractor/LeanMaps/Types.lean`, `Json.lean`, `Bundle.lean`), and TypeScript types (`web/src/types.ts`, `web/src/graph/bundle.ts`) are updated together (graph schema `3.0.0`, bundle format `1.0.0`; viewer accepts and normalizes legacy `1.1.0`–`2.0.0`).

## Current scope & Roadmap (v0.4.0)

**Current v0.4.0 scope**

- Focused on Lean 4 projects whose toolchain matches the pinned `v4.37.1` (tested exact match; `scripts/extract.sh --use-target-toolchain` is experimental). The bundled example and fixtures have **no external dependencies** (no Mathlib).
- `InfoTree` step extraction is isolated per project module in a short-lived subprocess, so peak RSS is bounded by one module + target `.olean` environment; `--with-steps` remains deterministic and falls back gracefully if a module fails.
- Sharded bundles are validated by [`schema/bundle.schema.json`](schema/bundle.schema.json) and deterministically reproducible; the viewer lazy-loads detail shards and runs ELK in a Web Worker.
- Progress tracking is strictly local to the browser (`localStorage`) and never written into exported JSON; proof-state diffing is within a single extracted step.

**Roadmap**

- v0.5.0 scale architecture: embedded offline index/query layer (DuckDB + Onager/DuckPGQ + Parquet, LadybugDB, or Relate), HTTP range-request queries, precomputed CI layout tiles, and an optional Canvas/WebGL satellite view for 50k–100k+ declarations / 1M+ lines — see [`docs/SCALE_1M.md`](docs/SCALE_1M.md).
- Broader Lean toolchain-version coverage and richer deterministic tactic/automation explanations.
- Cross-revision proof diffing and additional semantic zoom refinements.

## Contributing & License

- Run `cd extractor && lake build` and `pnpm --dir web test` after changes; `pnpm --dir web verify-m2` verifies raw + `.json.gz` + `--bundle-dir` shard determinism, schema validity, trust-flag propagation, exact on-demand cluster boundaries, reachability, L3 steps, and `--no-steps` fallback. Regenerate bundled graphs with `pnpm --dir web bundle-fixtures`.
- Contributions are welcome under the [Apache License 2.0](LICENSE). By contributing, you agree your contributions are licensed under the same terms.
- Third-party dependencies and notices (including the `elkjs` EPL-2.0 notice and `lightningcss` MPL-2.0 build dependency) are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
