# Scaling proofzoom to 1M+ lines (v0.5.0 implementation, v0.6.0 plan)

`proofzoom` v0.4.0 removed the two biggest measured extraction bottlenecks of
v0.3.0 on the path to Mathlib-scale / million-line AI-generated proofs; v0.5.0
adds the offline index + Proof Brief layer below. Both keep the deterministic,
zero-LLM, Apache-2.0 contract:

1. **Per-module isolated `InfoTree` extraction** — `--with-steps` no longer
   keeps every project module's `InfoTree` in one Lean process. Phase 1 is a
   fast `.olean`-only declaration/edge/analysis pass. Phase 2 spawns an
   isolated `proofzoom --steps-module ...` subprocess for each project module,
   merges the step nodes in canonical sorted order, and lets each process exit
   and free 100% of its RAM before the next module starts. A failed module is a
   warning; the declaration-level graph stays intact. On the 198-declaration
   stress project this cut peak single-process RSS from **4.32 GB → 324 MB**
   (13.3× lower) while fixing multi-module step coverage (45 → 490 steps).
2. **AI-proof trust-boundary auditing** — nodes now carry `usesNativeDecide`
   and clusters propagate `containsNativeDecide` for compiler-trust axioms
   introduced by `native_decide` (`Lean.ofReduceBool`, `Lean.trustCompiler`,
   and Lean 4.37.1's generated `*_native.native_decide.ax*` axioms), alongside
   `sorryAx` and custom axioms. Trust-boundary nodes are never plumbing,
   landmarks, or hidden by default. Schema bumped to **3.0.0**; the viewer
   normalizes legacy v1.1–v2.0 inputs.
3. **Integer-indexed sharded tile bundle** — `--bundle-dir <dir>` emits a
   byte-identical static bundle: tiny `manifest.json`, integer-indexed
   `skeleton.json.gz` (no repeated Lean names in edges or `memberIds`; heavy
   statements/snippets/signatures/step diffs omitted), and per-module
   `details/<module-slug>.json.gz` shards fetched lazily on click/expansion.
   `?bundle=<url>` and local folder selection open bundles; single
   `.json`/`.json.gz` and `?source=` keep working.
4. **Responsive viewer** — ELKjs runs in a dedicated Web Worker with clean
   cancellation of stale/in-flight layouts, and `Expand all` guards against
   rendering >350 DOM nodes at once, suggesting per-chapter expansion or
   `Find`/`Files`.

## v0.5.0 implemented: DuckDB + Parquet offline index + Proof Brief

`v0.5.0` ships the first half of this roadmap: a deterministic offline index and
a `program2prompt`-inspired L−1 abstraction layer, with **zero new npm/Lean
dependencies** and **zero runtime LLM/network calls**.

### Indexer stack chosen

Linux had no preinstalled `duckdb` CLI or Python package, but Rust/Node/Python
were available and the `duckdb==2.0.1` Python wheel installs as a single
prebuilt ~25 MB binary (MIT license, no C++/Rust compilation). The indexer is
therefore small Python modules under `index/` using DuckDB's built-in JSON
reader + ZSTD Parquet writer, plus standard-library brief/map-reduce/citation/
diff logic. Minimal install: `python3 -m pip install -r index/requirements.txt`.
DuckDB is **not** bundled into `web/dist`; its license text is in
`LICENSES/MIT-DuckDB.txt`.

- `--stream-ndjson <dir>` exports Phase-1 `.olean`-only NDJSON streams with
  integer node indices (`nodes.ndjson`, `edges.ndjson`, `clusters.ndjson`,
  `modules.ndjson`, `meta.json`).
- `index/proofzoom-index ingest` accepts NDJSON streams, v0.4.0 bundles, or
  single `.json[.gz]` graphs and emits `nodes.parquet`, `edges.parquet`,
  `clusters.parquet`, `modules.parquet`, `meta.json`, and an indexed
  `index.duckdb` (indexes on node id and edge endpoints). `--memory-limit` and
  `--temp-dir` configure DuckDB out-of-core spill.
- Queries: `stats`, `slice` (`backward` = dependency cone from seed,
  `forward` = dependents, `both`), `path` (shortest dependency path),
  `trust-report` (sorry / native_decide / non-standard axioms + shortest path
  back to target).
- Proof Brief: budgeted `full`/`digest`/`stub`/`omitted` plan with trust-first
  promotion, exact pruning accounting, untrusted-source fencing
  (`<untrusted_lean_source>` escaped), offline token estimator
  `ceil(UTF-8 bytes / 4)`; deterministic bottom-up SCC-condensation
  `map-reduce` (bounded leaf briefs + `reduce.md`); `check-citations`
  hallucination/unmentioned-trust firewall; deterministic `diff`.
- Browser: pure-TS `web/src/graph/brief.ts` powers a **Brief** drawer (budget
  selector, Skeleton/Full/Trust audit/Slice modes, live pruning bar, Markdown
  preview, Copy/Download, live citation verifier) with no DuckDB or LLM needed.

### Measured 50,000-declaration / 499,470-edge benchmark

Synthetic heavy-diamond DAG: 200 modules × 250 declarations, 499,470 edges
(chain + 9 cross-module dependencies per declaration), 201 chapter clusters,
buried `sorry` (module 10), `native_decide` + generated axiom (modules 50/51),
and custom axiom (module 100/101). Generator/scripts were temporary and are
not committed.

| Metric | Result |
| --- | ---: |
| Input NDJSON (stream dir) | **74.4 MiB** (78,024,460 B) |
| Ingest wall time (2 fresh runs) | **2.94 s / 2.77 s** |
| Ingest peak RSS (`/usr/bin/time -v`) | **276 MB / 253 MB** |
| Parquet tables total (`nodes` 0.94 MB, `edges` 2.57 MB, `clusters` 0.09 MB, `modules` 1.6 KB) | **3.44 MiB** (3,604,005 B) |
| `index.duckdb` file | **34.5 MiB** (36,188,160 B) |
| Parquet vs NDJSON | **~21.6× smaller** |
| `stats` latency | **0.31 s** |
| `slice` backward from target (full 50k-node JSON, 108 MB) | **4.3 s** |
| `trust-report` latency | **1.19 s** |
| Shortest buried-trust paths (sorry / native / custom → target) | **189 / 149 / 99 edges** |
| `brief` planning (`--budget 4000`, auto) | **6.2 s** |
| `map-reduce` planning (`--budget 4000`) | **6.63 s** |
| Map-reduce output | **600** leaf files, max leaf **3,989 / 4,000** tokens, `reduce.md` **3,997 / 4,000**, 22 MB total, all 50k nodes covered |
| `check-citations` latency (mock Markdown answer) | **0.79 s** |
| Determinism | Parquet + `meta.json` + query outputs + `brief.md`/`plan.json` + all map-reduce files **byte-identical** across fresh runs |

Caveat: DuckDB's own `index.duckdb` binary embeds internal database metadata,
so the `.duckdb` file hash differs between fresh builds even though its tables
and all Parquet/meta/query/brief outputs are canonical and deterministic.

### Fixtures end-to-end

`Sqrt2.irrational_sqrt_two`, `Fixture.sorry_theorem`, and
`Fixture.native_wrapper` were each extracted with `--stream-ndjson`, ingested,
briefed, and citation-checked. `Fixture.sorry_theorem` preserved all 4 trust
nodes (`sorryAx`, custom axiom `Fixture.shift_eq_axiom`, tainted lemma/target)
in the brief and flagged unmentioned trust nodes in mock LLM answers;
`Fixture.native_wrapper` preserved all 3 `native_decide`-tainted nodes and
reported the generated `*_native.native_decide.ax_1_1` trust axiom. A mock
answer with `Fixture.invented_lemma` was reported as hallucinated with exit 1.

### Next: DuckDB-Wasm over remote Parquet + tiles

The Parquet tables are already the stable shard boundary: a future
`DuckDB-Wasm` client can register `nodes.parquet` / `edges.parquet` /
`clusters.parquet` over HTTP range requests (or local `File` slices) and run
the same `stats`/`slice`/`trust-report` queries in the browser without changing
the deterministic extractor or index schemas. Combine that with precomputed CI
layout tiles and an optional Canvas/WebGL satellite view (the existing DOM/ELK
path stays for focused working sets) to hit the original 100k-declaration
budget (<500 KB initial payload, <2 s first map, <100 ms warm queries).

## Measured v0.4.0 baseline

Hardware/software: Linux, Lean `v4.37.1`, Node 24, deterministic `.json.gz`
via pure-Lean RFC 1952/1951 gzip (`MTIME = 0`). Benchmarks live in
`/tmp/proofzoom-bench/` during measurement and are not committed.

### 1,096-declaration stress project (16 modules, 16,126 edges)

| Metric | Result |
| --- | ---: |
| Phase 1 `.olean`-only wall time | **8.29 s** |
| Phase 1 peak RSS | **349 MB** |
| Phase 2 (`--with-steps`, 15 module workers) total wall | **30.45 s** |
| Max single-process peak RSS (parent or worker) | **537 MB** |
| Single raw JSON (`--no-steps` / `--with-steps`) | 3.71 MB / 8.97 MB |
| Single `.json.gz` (`--no-steps` / `--with-steps`) | 235 KB / 488 KB |
| Graph (`--with-steps`) | 3,640 nodes, 16,126 edges, 522 clusters, 2,544 steps |
| Bundle manifest / skeleton / all details | 137 KB / 278 KB / 159 KB |
| Detail shard sizes (min / median / max) | 0.2 KB / 11.1 KB / 11.1 KB |
| Lazy initial bundle payload (manifest + skeleton) | **415 KB** vs 488 KB single `.json.gz` |
| ELK L1 layout in Web Worker | **258 ms** (main-thread timer kept ticking 24× during layout) |

The bundle's raw skeleton is 4.23 MB vs 8.97 MB single raw JSON; after gzip the
initial payload is ~15% smaller than the single `.json.gz` and never downloads
step bodies or full statements until needed. Sharded gzip has some per-shard
overhead, so total bytes over all shards (573 KB) are ~17% larger than the
single `.json.gz`; the win is first-paint/lazy fetch and independent caching.

### Recreated 198-declaration benchmark (199 project-local declarations)

The original v0.3.0 stress generator was not committed, so this benchmark was
recreated to match the declaration/module/trust-boundary shape and measured
back-to-back with a rebuilt v0.3.0 extractor:

| Metric | v0.3.0 | v0.4.0 |
| --- | ---: | ---: |
| `--no-steps` raw / gz | 683 KB / 44.2 KB | 693 KB / 44.3 KB |
| `--with-steps` raw / gz | 760 KB / 48.9 KB | 1.57 MB* / 94.7 KB* |
| `--with-steps` wall time | 9.13 s | **6.7–7.2 s** |
| `--with-steps` max single-process RSS | **4.32 GB** | **324 MB** |
| Extracted steps (`--with-steps`) | 45 (1 module) | **490 (all modules)** |
| Bundle manifest / skeleton / details | — | 25 KB / 53 KB / 37 KB |

\* v0.4.0 extracts steps for every project module; v0.3.0's single-process
elaboration silently skipped most modules after the first. The ~1.3% no-steps
size growth is the explicit trust-boundary flags. The ELK L1 layout on the
bundle ran in the Web Worker with clean cancellation and no main-thread stalls.

## Why v0.4.0 is still not enough for 50k–100k+ declarations

The remaining limits are structural, not micro-optimizations:

- **Full graph is still loaded into the browser** as one skeleton with all
  edges and clusters. At 100k declarations (~1M+ edges) even a compact
  integer skeleton is tens of MB and graph algorithms/projection are O(V+E) on
  the main thread.
- **Layout is all-or-nothing per projection.** ELKjs compound layout is a good
  fit for ≤ a few thousand visible nodes, but not for an entire 100k-node DAG.
- **Extraction analysis is in-memory per process.** Dominators, transitive
  reduction, and cluster boundaries are recomputed from scratch; phase 2 still
  spawns one Lean process per module and loads the target's `.olean` imports.
- **Trust-boundary and provenance queries** (all declarations using
  `native_decide`, `sorry`, custom axioms; reverse dependency cones; shortest
  paths across shards) need an indexed query layer rather than a JSON file.

## v0.5.0: embedded offline index + range-request tiles + precomputed layouts

### 1. Offline embedded index layer (deterministic, zero runtime LLM)

Keep the Lean extractor and pure-Lean serialization as the single deterministic
source of truth. Add an **offline index builder** (Node/Rust, run in CI or via
`proofzoom index`) that ingests the v3 graph/bundle and emits an immutable
columnar/graph store. Candidate engines:

| Engine | License | Fit | Notes |
| --- | --- | --- | --- |
| **DuckDB v2.0 + Onager (Rust) / DuckPGQ + Parquet** | MIT (DuckDB), Apache-2.0/MIT extensions | Strong SQL analytics over declarations/edges; Parquet is cheap to shard and HTTP-range readable via `httpfs` | Best for deterministic queries (cones, axioms, counts, top-k prominence); DuckPGQ adds path queries. Browser queries go through a small precompiled query API or a WASM build. |
| **LadybugDB** | MIT | Embedded graph database with Cypher and property-graph storage | Small footprint, single-file database; shard/compact offline and serve indexed pages via HTTP range requests. Good fit for graph traversal and path queries. |
| **Relate** | Apache-2.0 (Rust) | Relational/graph query engine with typed queries; Rust library | Embed in a native offline CLI/server or compile to WASM for local bundle queries; Apache-2.0 matches proofzoom. |

Recommended path: **Parquet + DuckDB query engine** as the primary offline
analytics/index format (easy CI generation, compact, range-readable), with a
thin deterministic query manifest exposed to the viewer. Keep the existing
`.json` / `.json.gz` and v1.0.0 bundle formats as portable exports.

Proposed `manifest.json` v2:

```json
{
  "bundleFormatVersion": "2.0.0",
  "schemaVersion": "3.0.0",
  "stats": { "declarations": 100000, "edges": 1200000 },
  "shards": {
    "nodes.parquet": { "bytes": 123456, "sha256": "..." },
    "edges.parquet": { "bytes": 234567, "sha256": "..." },
    "clusters.parquet": { "bytes": 34567, "sha256": "..." },
    "layout_l0.bin": { "bytes": 87654, "sha256": "..." }
  },
  "range": { "endpoint": "immutable static host", "chunkBytes": 65536 },
  "l0": { "target": "...", "landmarks": ["..."] }
}
```

### 2. HTTP range-request query layer

- Serve immutable shards from any static host/CDN (GitHub Pages/object
  storage) with `Accept-Ranges: bytes` and immutable cache headers.
- The viewer queries only the needed column chunks: e.g. decls by module/file,
  outgoing/incoming adjacency slices, clusters intersecting a bounding region,
  trust-boundary index (`usesNativeDecide`, `hasSorry`, `nonStandardAxioms`).
- Query results are deterministic pure functions of the shard bytes; cache
  decoded rows in IndexedDB with content-hash keys so repeated navigations are
  instant offline.
- For local bundles (`Open bundle` folder / drag-and-drop), run the same query
  API over local `File` slices (range reads) without uploading anything.

### 3. Precomputed CI layout tiles

- Compute L0/L1 (and optionally per-module L2) deterministic ELK layouts during
  CI/bundle generation and store quantized coordinates in `layout_*.bin`/
  Parquet. The browser loads coordinates directly for overview levels; ELK in
  the Worker is reserved for on-demand expansion of a small visible subgraph.
- Canonical tile key = deterministic graph hash + projection options; repeated
  builds remain byte-identical.
- Cache layout tiles immutably; invalidate only when the graph hash changes.

### 4. Optional Canvas/WebGL satellite view for 50k–100k+ declarations

- Keep DOM/React Flow for the focused working set (bounded by the existing
  >350-node expansion guard).
- Add a Canvas/WebGL **satellite layer** (no new heavy runtime dependency
  required; optional tiny renderer) that draws all 50k–100k declarations and
  edges as instanced points/lines from precomputed layout tiles, with LOD
  aggregation (file/module/cluster tiles) and viewport culling.
- Selection/trace/find drive range queries and show the local DOM neighborhood;
  the satellite view provides global context at 60 fps.

### 5. Milestones and budgets for v0.5.0

1. **Index builder + schema** (Parquet/DuckDB offline), deterministic hashes,
   trust-boundary reverse indexes, cross-shard cone/path queries.
2. **Range client** (HTTP range + local file slices + IndexedDB cache) with
   query tests on 50k synthetic declarations.
3. **Precomputed layouts** for L0/L1, deterministic tile keys, verified against
   on-demand ELK for small graphs.
4. **Satellite renderer** with file/module LOD, click-to-focus and trace
   overlays; keep existing v1.0.0 bundle and single JSON paths intact.
5. **Budgets**: initial payload < 500 KB for 100k declarations; time-to-first-map
   < 2 s on a laptop; node click/paths < 100 ms warm; deterministic bundle
   SHA-256 across two runs in CI.
