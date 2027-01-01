# proofzoom

A deterministic, zero-LLM "Google Maps" visualizer for Lean 4 proofs.

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Lean 4.37.1](https://img.shields.io/badge/Lean-4.37.1-8b5cf6.svg)](examples/lean-toolchain)
[![Release: v0.6.0](https://img.shields.io/badge/Release-v0.6.0-brightgreen.svg)](#current-scope--roadmap)

![proofzoom animated walkthrough — expanding chapters, semantic zoom, inspector and trace mode](docs/assets/demo.gif)

[Static screenshot (2560×1440)](docs/assets/screenshot.png) · Featured demo: `Sqrt2.irrational_sqrt_two` from [`examples/`](examples/)

`proofzoom` extracts a Lean 4 theorem's transitive project dependencies and internal proof steps into one deterministic JSON graph or a lazy sharded tile bundle, then renders it as an interactive, multi-resolution map. v0.6.0 adds the deterministic **"understandable by anyone" layer**: a Plain reading lens with inline glossary, a guided **Story Mode** walkthrough, proof-shape mini-diagrams, and a verified non-mathematician Brief preset. v0.5.0 introduced the **DuckDB + Parquet offline index** and the **Proof Brief / L−1 abstraction layer**. Given the same Lean sources and target declaration, the extractor and indexer emit byte-identical outputs; there are no runtime LLM calls, summaries, or network dependencies.

## Try it live

**[Open the live viewer →](https://jrvrc.github.io/proofzoom/)** (replace `jrvrc` with your GitHub username if you fork the repository)

The web viewer is deployed as a static site to GitHub Pages by [`.github/workflows/pages.yml`](.github/workflows/pages.yml) on every push to `main`; no backend is required. Once enabled, visitors can:

- explore the bundled demos (`Sqrt2.irrational_sqrt_two`, `Fixture.main_theorem`, `Fixture.sorry_theorem`) and open the **Brief** drawer;
- drop their own `.json` / `.json.gz` graph or sharded bundle folder (`manifest.json` + `skeleton.json.gz` + `details/`) onto the page or use **Open JSON** / **Open bundle**;
- load a remote graph with `?source=https://host/map.json.gz` or a lazy bundle with `?bundle=https://host/bundle/` (or `.../manifest.json`).

To publish your fork's copy, enable **GitHub Pages → Source: GitHub Actions** in repository settings and push to `main` (or run the workflow manually via **Actions → Deploy web viewer to GitHub Pages → Run workflow**).

## Why `proofzoom`?

- **L0 → L1 → L2 (→ L3) semantic zoom**: zooming changes both the map scale and the card detail — from landmark titles to compact chapter cards to full statement previews, plus optional L3 proof steps inside each declaration's cluster.
- **Dominator-tree chapters**: proof bottlenecks are folded into deterministic chapters. Expanding a chapter preserves sibling anchor context and keeps its exact crossing-edge contract visible.
- **Exact boundary bundling**: collapsing nodes into a cluster exposes the exact union of incoming/outgoing boundary edges — real logical dependencies are never silently dropped.
- **Deterministic prominence, plumbing folding, and transitive reduction**: scores, plumbing classification, and redundant proof edges are computed reproducibly from the graph; transitive edges are marked, not deleted, and `sorry` / non-standard axioms / `native_decide` trust-boundary nodes are never hidden as plumbing.
- **AI-proof trust-boundary flags**: nodes record `usesNativeDecide` (covering `Lean.ofReduceBool`, `Lean.trustCompiler`, and Lean 4.37's generated `*_native.native_decide.ax*` axiom) and clusters propagate `containsNativeDecide` alongside `containsSorry` and `containsNonStandardAxiom`.
- **Lazy sharded bundles & Web Worker layout**: `--bundle-dir` emits a tiny manifest, integer-indexed skeleton, and per-module detail shards fetched on demand; ELKjs runs in a dedicated Web Worker with stale-layout cancellation.
- **Massive-scale offline index**: `--stream-ndjson` emits Phase-1 integer-indexed NDJSON streams; `index/proofzoom-index` ingests them (or bundles/single JSON) into compressed Parquet + an indexed DuckDB database with `stats`, `slice`, `path`, and `trust-report`.
- **Proof Brief / L−1 abstraction**: budgeted `full`/`digest`/`stub`/`omitted` tiers, trust-first promotion, untrusted-source fences, deterministic bottom-up `map-reduce` leaf briefs, and a `check-citations` hallucination + unmentioned-trust firewall — also available in the browser **Brief** drawer with zero DuckDB/LLM dependency.
- **Trace / Directions mode**: click one node for upstream/downstream dependency cones, or two nodes for a shortest dependency path with a compact Directions bar.
- **Deterministic node comprehension**: role summaries, canonical Given/Proves signature splits, source snippets, and before/after proof-state diffs are derived from source and Lean `InfoTree` data — no generated prose.

## What's new in v0.6.0

- **Plain reading lens (`Plain` / `Lean` toolbar toggle, persisted in `localStorage`)**: a pure, deterministic rule engine ([`web/src/graph/plain.ts`](web/src/graph/plain.ts)) rewrites common Lean notation (`∀`, `∃`, `→`, `↔`, `¬`, `∧`, `∨`, `≠`, `≤`, `≥`, `∣`, `⊢`, `rfl`, `Nat`/`Int`/`Bool`/`Prop`/`Type`/`List` binders, …) into everyday English while keeping exact identifiers verbatim and always labeling it *"Simplified for reading — exact Lean shown below / on toggle"*. Trust boundaries get plain explanations: verified → *"Fully checked by Lean"*, `sorry`/`sorryAx` → *"Contains an unfinished gap (`sorry`)"*, non-standard `axiom` → *"Relies on an unproven assumption (`axiom`)"*, `native_decide` → *"Trusts the compiler instead of a step-by-step proof"*. Plain summaries appear above raw Lean in the inspector, on chapter cards, and in Story Mode.
- **Hover/click inline glossary**: key symbols and tactics (`∀`, `∃`, `→`, `↔`, `¬`, `∣`, `⊢`, `rfl`, `sorry`, `axiom`, `native_decide`, `omega`, `simp`, `induction`, `cases`, …) show a crisp one-sentence meaning without any external dependency.
- **Proof-shape detection + inline SVG analogies ([`web/src/graph/proofShape.ts`](web/src/graph/proofShape.ts))**: deterministically classifies declarations/steps/chapters as induction (dominoes), contradiction (fork + dead end), cases (branching checks), calc (stepping stones), automation (calculator pill), or direct — rendered as tiny pure inline SVGs with a trust traffic-light.
- **Story Mode guided walkthrough ([`web/src/graph/story.ts`](web/src/graph/story.ts) + `StoryBar.tsx`)**: turns the DAG into a deterministic linear museum audio-guide: **The Question → The Cast of Characters → The Plot Beats → The Turning Point → The Audit Check**, with progress dots, `◀ Prev` / `Next ▶`, `Exit`, keyboard `←` / `→` / `Escape`, and shareable `?lens=plain&story=<index>` URL parameters (validated/clamped). Stops smoothly highlight/focus the relevant map nodes without re-running ELK layout.
- **Verified Non-Mathematician Story preset in the Brief drawer**: an Audience selector (`Standard` / `Non-mathematician`) formats `brief.md` to instruct the user's chosen external LLM to use everyday analogies, zero undefined jargon, and cite `[node.id]` for every claim and trust-boundary item — while preserving `<untrusted_lean_source>` fencing and exact pruning accounting. The **Verify citations** view now renders verified `[node.id]` citations as clickable chips that jump/select the node on the map, while hallucinated IDs and unmentioned trust nodes light up in red/amber.
- **Zero new runtime dependencies, no graph schema change**: works on v1.1–v3.0 JSON, `.json.gz`, and `bundle/` directories; everything deterministic and offline, Apache-2.0.
- **Refreshed demo assets**: updated `docs/assets/demo.gif` and `docs/assets/screenshot.png` show the clean proofzoom map, expanded `Sqrt2`, Plain lens, and Story Mode walkthrough. Live demo: **https://jrvrc.github.io/proofzoom/**

### Previously in v0.5.0

- **Streaming Phase-1 export (`--stream-ndjson <dir>`)**: `.olean`-only, low-memory canonical NDJSON (`nodes.ndjson`, integer-indexed `edges.ndjson`, `clusters.ndjson`, `modules.ndjson`, `meta.json`) so huge multi-module proofs never buffer one giant JSON document. Trust flags (`usesNativeDecide` / `hasSorry` / non-standard axioms) are identical to v0.4.0.
- **DuckDB + Parquet offline index (`index/proofzoom-index`)**: optional MIT-licensed stack — Python 3 + the `duckdb==2.0.1` wheel (single prebuilt install, no C++/Rust rebuild). Ingests NDJSON streams, v0.4.0 bundles, or single `.json[.gz]` into deterministic compressed Parquet (`nodes.parquet`, `edges.parquet`, `clusters.parquet`, `modules.parquet`), `meta.json`, and an indexed `index.duckdb`; supports out-of-core `--memory-limit` / `--temp-dir` and indexed `stats`, `slice` (`backward` | `forward` | `both`), shortest `path`, and `trust-report` with paths back to the target.
- **Proof Brief / L−1 abstraction (inspired by `program2prompt`)**: strictly offline/deterministic `plan.json` + `brief.md` with explicit `full` / `digest` / `stub` / `omitted` tiers; the target theorem and `sorry`/`sorryAx`/`native_decide`/non-standard axiom nodes are promoted first and never omitted; exact `edges_included`/`edges_omitted`/`trust_nodes_preserved` accounting and a documented offline token estimator (`ceil(UTF-8 bytes / 4)`). Raw source sits inside balanced, escaped `<untrusted_lean_source>` fences to block prompt injection.
- **Deterministic bottom-up `map-reduce`**: walks the chapter SCC condensation DAG callees-first, splits large proofs into bounded leaf briefs (`steps/step_0001.md`, …), emits a bounded `reduce.md` + aggregate `plan.json`, and fails loudly with the computed minimum required budget if even a digest-only leaf cannot fit.
- **Citation-verification firewall (`check-citations`)**: verifies Lean IDs in an external Markdown answer, reports verified IDs, unknown/hallucinated IDs, project IDs outside the sliced proof, and trust-boundary nodes present but unmentioned; non-zero exit on unknown IDs, optional `--strict-trust`. Plus deterministic `diff` for plans/index exports (declarations, trust boundaries, pruning tiers; `--exit-code`).
- **Browser Brief drawer + citation checker**: pure-TypeScript [`web/src/graph/brief.ts`](web/src/graph/brief.ts) (no DuckDB, no LLM) adds a **Brief** tab alongside the map/Files view: token budget (`2k`/`4k`/`8k`/`16k`), modes (Skeleton / Full / Trust audit / Slice from selected node), live pruning bar, rendered markdown preview, **Copy brief.md**, **Download brief.md**, and a live **Verify citations** box that highlights verified vs. hallucinated IDs and flags unmentioned trust nodes. v0.4.0 bundles and v1.1–v3.0 graphs remain backward-compatible.
- **Measured 50,000-declaration / 499,470-edge benchmark** (200 modules, 201 chapters, buried `sorry` + `native_decide` + custom axiom; 74.4 MB NDJSON):
  - Ingest → DuckDB + Parquet: **~2.8–2.9 s**, peak RSS **253–276 MB**.
  - Disk: **74.4 MB NDJSON → 34.5 MB DuckDB / 3.44 MB compressed Parquet** (Parquet ~21.6× smaller than NDJSON).
  - Query/planning latency: `stats` **0.31 s**, `slice` backward from target **4.3 s** (108 MB full-node JSON), `trust-report` **1.19 s** (shortest path from buried `sorry` = 189 hops), `brief` **6.2 s**, `map-reduce` **6.63 s** (600 bounded leaves, max 3,989/4,000 tokens; `reduce.md` 3,997/4,000), `check-citations` **0.79 s**.
  - Determinism: Parquet tables, `meta.json`, query outputs, `brief.md`/`plan.json`, all map-reduce files, and citations are byte-identical across fresh runs; only DuckDB's internal database file header differs.
- **Fixtures end-to-end verified**: `Sqrt2.irrational_sqrt_two`, `Fixture.sorry_theorem` (protects `sorryAx` + custom axiom in briefs and flags omitted trust nodes in mock LLM answers), and `Fixture.native_wrapper` (flags `native_decide` trust axiom + path).
- **Docs/notices**: detailed [`index/README.md`](index/README.md), updated [`docs/SCALE_1M.md`](docs/SCALE_1M.md) with measured numbers and the DuckDB-Wasm-over-remote-Parquet next step, `THIRD_PARTY_NOTICES.md` + [`LICENSES/MIT-DuckDB.txt`](LICENSES/MIT-DuckDB.txt) for the optional MIT DuckDB dependency (no new npm packages).

### Previously in v0.4.0


- **Two-phase per-module `InfoTree` extraction**: `--with-steps` now runs a fast `.olean`-only declaration/edge/analysis phase, then spawns an isolated `proofzoom --steps-module ...` subprocess per project module and merges step nodes in canonical sorted order. Each worker exits and frees 100% of its RAM before the next module starts; a failed module warns and keeps the declaration-level graph intact. Peak single-process RSS on the 198-decl benchmark dropped from **4.32 GB → 324 MB** (13.3×), and multi-module step coverage is complete (45 → 490 steps). On the new 1,096-declaration / 16-module benchmark: phase 1 **8.3 s / 349 MB**, `--with-steps` total **30.5 s** with **537 MB max single-process RSS**.
- **AI-proof trust-boundary detection (schema `3.0.0`)**: explicit `usesNativeDecide` on nodes and `containsNativeDecide` on clusters for compiler-trust axioms (`Lean.ofReduceBool`, `Lean.trustCompiler`, and generated `native_decide` axioms), propagated to ancestors and never classified as plumbing. Legacy `v1.1.0–v2.0.0` graphs still load and normalize automatically.
- **Integer-indexed sharded tile bundle (`--bundle-dir <dir>`)**: deterministic, byte-identical `manifest.json` (format `1.0.0`), `skeleton.json.gz` (integer node indices, compact `[srcIdx, dstIdx, flags]` edge tuples, `memberIndices`, heavy details omitted), and `details/<module-slug>.json.gz` shards. Validate the whole directory with `pnpm --dir web run validate-schema <bundle-dir>`; the schema lives in [`schema/bundle.schema.json`](schema/bundle.schema.json). Single `.json`/`.json.gz` output is unchanged.
- **Lazy bundle viewer**: open remote bundles with `?bundle=<http(s) manifest/directory URL>` or local folders/files via **Open bundle** (`webkitdirectory` + file-list fallback). `manifest.json` + `skeleton.json.gz` render L0/L1 immediately; detail shards are fetched, cached, and merged only when clicking a node or expanding L3 steps, with a lightweight inspector loading state. `?source=`, single-file upload, and drag-and-drop remain fully supported.
- **ELKjs in a Web Worker**: layout runs off the main UI thread with clean cancellation/ignoring of stale in-flight results on rapid toggles/layer switches (Node/Vitest use a pure direct fallback). `Expand all` guards against rendering >350 DOM nodes at once and suggests expanding one chapter at a time or using **Find** / **Files**.
- **Toolchain-portable extraction (`scripts/extract.sh`)**: reads the target project's `lean-toolchain`, stages the extractor into `<target>/.lake/proofzoom-extractor` without touching tracked files, builds there, and forwards `--out` / `--bundle-dir` / `--gzip` / `--no-steps`. Mismatched toolchains warn clearly; `--use-target-toolchain` offers an experimental path. Tested with Lean **`v4.37.1`**.
- **Mathlib smoke test (no source compilation)**: checked out `leanprover-community/mathlib4` tag `v4.37.1` and fetched prebuilt cache oleans via `lake exe cache get`; extracted real theorem `Prop.isCompl_iff` from `Mathlib.Order.PropInstances` as a `--bundle-dir` (89 nodes / 140 edges / 18 clusters / 6 steps, 1.93 s, ~1.09 GB peak parent RSS, valid bundle schema).
- **Scale roadmap**: [`docs/SCALE_1M.md`](docs/SCALE_1M.md) lays out the v0.5.0 path (DuckDB/Onager/DuckPGQ + Parquet, LadybugDB, or Relate; HTTP range-request queries; precomputed CI layout tiles; optional Canvas/WebGL satellite view for 50k–100k+ declarations).


### Previously in v0.3.0

- **Schema `2.0.0` compact boundaries**: replaced duplicated per-cluster `boundaryEdges` with `boundaryCounts`; exact unions computed on demand. Pure-Lean deterministic `.json.gz` (`MTIME = 0`) with native browser `DecompressionStream`.
- **Files & imports view**, client-side **Mark as understood** progress, **`?source=`** remote graph loading, and the reusable **GitHub Actions template**.

### Previously in v0.2.0

- Deterministic secondary grouping for wide diamond proofs (`Sqrt2` max direct children `117 → 10`), multi-package `.lake/packages` support, expanded plumbing detection, toolbar **Find**, and optional local source links.

## How it compares

| Tool | Main strength | How `proofzoom` differs |
| --- | --- | --- |
| **proofzoom** | Static, deterministic proof map with semantic zoom, dominator chapters, trace/directions, and opt-in L3 proof-step snapshots | — |
| **Paperproof** | Interactive natural-deduction proof trees and goal states inside VS Code during Lean development | Focuses on live editor proof trees; `proofzoom` is a standalone static dependency map across declarations with multi-resolution chapters and a shareable JSON contract. |
| **lean-tui** | Terminal interface for interacting with Lean 4 goals and proof state | `proofzoom` is a browser-based visual graph navigator, not a terminal/editor proof assistant. |
| **result-graph** | Clean per-declaration dependency figures from a built Lean project (Graphviz/DOT/SVG/PNG), with statement/proof edge handling | `result-graph` excels at crisp publication-style dependency figures; `proofzoom` adds interactive semantic zoom, dominator-tree chapters, plumbing folding, trace/directions, and L3 step diffs. Both are deterministic. |
| **Lean Atlas** | Interactive web dependency graph for project review, with edge classification and human verification workflow | Different workflow goals: `proofzoom` emphasizes compact proof navigation, exact chapter boundaries, semantic zoom tiers, and before/after proof-state diffs without a review/metadata workflow. |
| **Lean Blueprint** | LaTeX blueprint/plan linking informal statements to Lean declarations, with planning and coverage tracking | Blueprint is plan/coverage oriented and starts from a blueprint; `proofzoom` derives its map directly from the elaborated Lean environment and source `InfoTree` without requiring a blueprint. |
| **wiese42/lean-proof-map** | Blueprint comparison and Mathlib proof maps, paired with a closed-source commercial viewer | `proofzoom` offers a fully open-source Apache-2.0 stack (Lean extractor + web viewer) with zero-config dominator chapters, `sorry`/non-standard axiom auditing, and `InfoTree` proof-step diffs; `lean-proof-map` is a strong choice when blueprint comparison over Mathlib proofs is the priority. |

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
(cd extractor && lake exe proofzoom ../examples Sqrt2.irrational_sqrt_two \
  --out /tmp/proofzoom-sqrt2.json.gz --bundle-dir /tmp/proofzoom-sqrt2-bundle)

# 3. Install web tooling and validate raw / .json.gz / bundle directory against the schema
pnpm --dir web install
pnpm --dir web run validate-schema /tmp/proofzoom-sqrt2.json.gz
pnpm --dir web run validate-schema /tmp/proofzoom-sqrt2-bundle

# 4. (Optional) Offline DuckDB/Parquet index + Proof Brief (needs duckdb==2.0.1)
(cd extractor && lake exe proofzoom ../examples Sqrt2.irrational_sqrt_two --stream-ndjson /tmp/sqrt2-stream)
python3 -m pip install -r index/requirements.txt
python3 index/proofzoom_index.py ingest /tmp/sqrt2-stream --out /tmp/sqrt2-index
python3 index/proofzoom_index.py brief /tmp/sqrt2-index --budget 4000 --out-dir /tmp/sqrt2-brief
python3 index/proofzoom_index.py trust-report /tmp/sqrt2-index

# 5. Launch the viewer (the example graph is bundled as the featured demo)
pnpm --dir web dev --host 127.0.0.1
```

Open `http://127.0.0.1:5173/`. To try the bundled fixtures as well:

```bash
(cd fixtures && lake build)
(cd extractor && lake exe proofzoom ../fixtures Fixture.main_theorem --out /tmp/main.json)
pnpm --dir web run validate-schema /tmp/main.json

# Or use the toolchain-portable helper (stages into <target>/.lake/proofzoom-extractor):
scripts/extract.sh fixtures Fixture.main_theorem --out /tmp/main.json.gz
```

Production build/preview:

```bash
pnpm --dir web build
pnpm --dir web preview --host 127.0.0.1
```

### Publish a proof map with GitHub Actions

Copy [`templates/proofzoom.yml`](templates/proofzoom.yml) to `.github/workflows/proofzoom.yml`, fill in the placeholders, and enable **GitHub Pages → Source: GitHub Actions**:

```yaml
env:
  THEOREM: "MyProject.main_theorem"  # TODO: your fully qualified target declaration
  PROJECT_DIR: "."                   # TODO: path to your Lake project
  PROOFZOOM_REPO: "jrvrc/proofzoom"
  PROOFZOOM_REF: "v0.6.0"
```

The workflow checks that your project's `lean-toolchain` matches proofzoom's pinned Lean version (currently `leanprover/lean4:v4.37.1`), builds your project and the extractor, emits a deterministic `graph.json.gz` and sharded `bundle/`, builds the viewer with relative asset paths, and publishes them to Pages. The generated landing page opens the viewer directly with `?bundle=<bundle/>` (single-file `?source=<graph.json.gz>` also remains available).

## CLI & viewer features

### Extractor CLI

```bash
lake exe proofzoom <project-root> <DeclarationName> \
  [--out <file>] [--gzip] [--bundle-dir <dir>] [--stream-ndjson <dir>] [--with-steps|--no-steps]
lake exe proofzoom --steps-module <project-root> <Module> \
  --base <base.json> --file <rel.lean> --out <steps.json>   # internal worker
lake exe proofzoom --version
```

- `<project-root>`: a built Lake project directory containing `.olean` outputs under `.lake/build/lib/lean` (run `lake build` there first). The extractor reads the project's `lean-toolchain` and emits project-local modules plus external core/library nodes.
- `--out <file>`: write canonical pretty JSON to a file (stdout otherwise). An output path ending in `.gz` (for example `graph.json.gz`) emits deterministic gzip; `--gzip` forces gzip for any output path. The pure-Lean encoder uses `MTIME = 0` and fixed settings, so repeated runs are byte-identical.
- `--with-steps` / `--no-steps`: L3 `InfoTree` step extraction is **on by default** when source files are available. v0.4.0 isolates Step extraction into a phase-1 `.olean` pass plus per-module `--steps-module` worker subprocesses; `--no-steps` produces a clean declaration-only schema-valid graph. A failed module prints a warning and keeps the declaration-level graph intact.
- `--bundle-dir <dir>`: additionally emit a byte-identical sharded tile bundle (`manifest.json`, `skeleton.json.gz`, `details/<module-slug>.json.gz`). Validation: `pnpm --dir web run validate-schema <dir>`.
- `--stream-ndjson <dir>`: `.olean`-only Phase-1 streaming export (`nodes.ndjson`, integer-indexed `edges.ndjson`, `clusters.ndjson`, `modules.ndjson`, `meta.json`) for the offline indexer; never runs Phase-2 step workers. All files are byte-identical across repeated runs.
- `scripts/extract.sh <target-dir> <TheoremName> [...]`: detects the target's `lean-toolchain`, stages/builds the extractor under `<target>/.lake/proofzoom-extractor`, and forwards output flags without modifying tracked files. Mismatches warn clearly; `--use-target-toolchain` is an experimental opt-in. Tested with Lean `v4.37.1` (and Mathlib4 `v4.37.1` cache oleans).
- `--version`: prints `proofzoom 0.6.0`.

### Offline index & Proof Brief CLI (`index/proofzoom-index`)

Install the only optional dependency with `python3 -m pip install -r index/requirements.txt` (`duckdb==2.0.1`, MIT; no C++/Rust rebuild). See [`index/README.md`](index/README.md) for the stream/index layout, direction semantics, and determinism notes.

```bash
proofzoom-index ingest <ndjson-dir|bundle-dir|graph.json[.gz]> --out <index-dir> \
  [--memory-limit 512MB] [--temp-dir <dir>]
proofzoom-index stats <index-dir>
proofzoom-index slice <index-dir> --seed <id> --direction backward|forward|both
proofzoom-index path <index-dir> --from <id> --to <id> [--direction backward|forward]
proofzoom-index trust-report <index-dir>
proofzoom-index brief <index|bundle|json> --budget 4000 \
  [--mode auto|full|slice|skeleton|map-reduce|trust-audit] \
  [--seed <id>] [--direction backward|forward|both] [--focus-trust] [--out-dir <dir>]
proofzoom-index map-reduce <input> --budget 4000 --out-dir <dir>
proofzoom-index check-citations <input> <answer.md> [--plan plan.json] [--strict-trust]
proofzoom-index diff <a> <b> [--format json|text] [--exit-code]
```

- `ingest` emits deterministic ZSTD Parquet tables (`nodes`, `edges`, `clusters`, `modules`), `meta.json` (counts, trust summary, Parquet SHA-256), and an indexed `index.duckdb` for fast local queries; `--memory-limit` and `--temp-dir` enable DuckDB out-of-core spill.
- **Direction**: edges point from a declaration to its prerequisite (`from` depends on `to`). `backward` (default) follows dependencies (e.g. target's proof cone); `forward` follows dependents; `both` unions them.
- `brief` writes `plan.json` + `brief.md` with representation tiers (`full`/`digest`/`stub`/`omitted`) and exact pruning accounting. Target and all trust nodes are promoted first and never silently omitted; raw source is wrapped in balanced, escaped `<untrusted_lean_source>` fences. The offline token estimator is exactly `ceil(UTF-8 bytes / 4)`.
- `map-reduce` walks the chapter SCC condensation DAG callees-first into bounded `steps/step_0001.md…` leaf briefs + `reduce.md` + `plan.json`; fails loudly with the computed minimum token budget if a digest-only leaf cannot fit.
- `check-citations` extracts Lean IDs from a Markdown answer and reports verified IDs, unknown/hallucinated IDs, known IDs outside the sliced proof, and unmentioned trust-boundary nodes (exit 1 on hallucinations; `--strict-trust` also fails on unmentioned trust nodes).
- `diff` compares two `plan.json` files or index/graph/bundle exports deterministically (added/removed declarations, changed trust boundaries, changed pruning tiers); `--exit-code` returns 1 on differences.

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
- **Plain reading lens & glossary**: `Plain` / `Lean` toolbar toggle persists in `localStorage`; plain summaries, trust-boundary explanations, glossary popovers, and deterministic rule rewriting work on all legacy graphs.
- **Proof-shape mini-diagrams**: inspector and Story Mode show inline SVG analogies (dominoes, contradiction fork, branching cases, calc stepping stones, automation calculator, trust traffic-light).
- **Story Mode**: guided walkthrough stops (Question → Cast → Plot Beats → Turning Point → Audit Check) with floating `StoryBar`, keyboard shortcuts, map highlight/focus without ELK re-layout, and `?lens=plain&story=<index>` share links.
- **Brief drawer**: the toolbar **Brief** button opens the Pure TypeScript Proof Brief panel (no DuckDB or LLM required for loaded JSON/bundles): token budget (`2k`/`4k`/`8k`/`16k`), modes `Skeleton` / `Full` / `Trust audit` / `Slice from selected node`, **Audience** `Standard` / `Non-mathematician` preset, live pruning accounting bar + trust preservation, rendered Markdown preview, **Copy brief.md**, **Download brief.md**, and a live **Verify citations** box whose verified `[node.id]` chips jump/select the node on the map while highlighting hallucinated IDs and unmentioned trust nodes in red/amber.
- **Schema compatibility**: accepts v1.1.0–v1.3.0 legacy graphs (normalizing `boundaryEdges` to compact counts), v2.0.0 graphs (defaulting missing trust flags to false), and current v3.0.0 graphs with L3 step data, compact `boundaryCounts`, and trust-boundary flags.

## Determinism & guarantees

- **Byte-identical output**: nodes, edges, clusters, hypotheses, step ordering, and JSON keys are canonically sorted/normalized; repeated extraction of the same sources produces byte-identical raw JSON **and** `.json.gz` output (verified with SHA-256 in `pnpm --dir web verify-m2`).
- **Exact cluster boundaries**: every cluster carries compact `boundaryCounts` matching the exact crossing-edge union for its `memberIds`, including step nodes attached to clusters; full boundary edge objects are never duplicated — the exact sorted union is computed on demand in the viewer/verifier.
- **Exact abstraction**: folding only groups nodes; no real dependency is dropped. Transitive proof edges are marked `isTransitive: true`, not deleted.
- **Protected warnings & trust boundary**: `sorry` / `sorryAx`, non-standard axioms, and `native_decide` compiler-trust nodes (`usesNativeDecide`, `containsNativeDecide`) are never classified as plumbing or hidden by default; they propagate onto containing clusters and remain visible in the viewer.
- **Byte-identical bundles**: two consecutive `--bundle-dir` runs produce byte-identical SHA-256 across `manifest.json`, `skeleton.json.gz`, and every `details/*.json.gz` shard (skeleton edges are integer tuples and cluster `memberIndices` avoid repeated Lean names; heavy statements/snippets/signatures/step diffs live only in detail shards).
- **Schema is the single contract**: `schema/graph.schema.json`, `schema/bundle.schema.json`, the Lean serializer (`extractor/ProofZoom/Types.lean`, `Json.lean`, `Bundle.lean`, `Ndjson.lean`), and TypeScript types (`web/src/types.ts`, `web/src/graph/bundle.ts`, `web/src/graph/brief.ts`) are updated together (graph schema `3.0.0`, bundle format `1.0.0`; viewer accepts and normalizes legacy `1.1.0`–`2.0.0`).
- **Byte-identical offline index/brief**: streaming NDJSON, compressed Parquet tables, `meta.json`, `stats`/`slice`/`trust-report`/`check-citations` outputs, `plan.json`/`brief.md`, and map-reduce leaves/reduce are byte-identical across repeated runs on identical inputs. `index.duckdb` is logically canonical and used for indexed queries, but DuckDB's binary file contains internal database metadata and is not byte-identical across fresh files.
- **Untrusted-text fencing**: raw snippets/comments in `brief.md` (CLI and browser) are wrapped in balanced `<untrusted_lean_source>` fences with fence-like tags escaped, so untrusted AI-generated Lean comments cannot inject instructions into downstream LLMs.

## Current scope & Roadmap (v0.6.0)

**Current v0.6.0 scope**

- The Plain lens, glossary, proof-shape diagrams, and Story Mode are pure deterministic TypeScript helpers with unit tests; no LLM calls or network dependencies are introduced. The Brief drawer remains lazy-loaded, and Story Mode viewport highlighting avoids ELK re-layouts.

- Lean extraction stays focused on projects matching the pinned `v4.37.1` toolchain (bundled examples/fixtures have no external dependencies). `--stream-ndjson` is a Phase-1 `.olean`-only export; `--with-steps` keeps the isolated per-module worker path.
- The offline indexer is optional Python tooling (`duckdb==2.0.1`, MIT) and runs completely locally with zero network/LLM calls; Parquet + `meta.json` + queries/briefs are deterministic, while DuckDB's own binary file header is not byte-stable.
- Proof Brief covers loaded graphs/bundles/single JSON up to medium scale in the browser and arbitrary index sizes on the CLI; `map-reduce` bounds leaf briefs and reports minimum required budgets. The token estimator (`ceil(UTF-8 bytes / 4)`) is a deterministic offline approximation, not a model tokenizer.
- Progress tracking remains local (`localStorage`); proof-state diffing remains within a single extracted step.

**Roadmap**

- DuckDB-Wasm querying remote Parquet/HTTP-range shards (plus precomputed CI layout tiles and an optional Canvas/WebGL satellite view for 50k–100k+ declarations), building on [`docs/SCALE_1M.md`](docs/SCALE_1M.md).
- Broader Lean toolchain-version coverage, richer deterministic tactic/automation explanations, and cross-revision proof diffing.

## Contributing & License

- Run `cd extractor && lake build` and `pnpm --dir web test` after changes; `pnpm --dir web verify-m2` verifies raw + `.json.gz` + `--bundle-dir` shard + `--stream-ndjson` byte determinism, schema validity, trust-flag propagation, exact on-demand cluster boundaries, reachability, L3 steps, and `--no-steps` fallback. Regenerate bundled graphs with `pnpm --dir web bundle-fixtures`.
- Contributions are welcome under the [Apache License 2.0](LICENSE). By contributing, you agree your contributions are licensed under the same terms.
- Third-party dependencies and notices (including the `elkjs` EPL-2.0 notice, `lightningcss` MPL-2.0 build dependency, and optional MIT `duckdb==2.0.1` offline-index dependency) are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
