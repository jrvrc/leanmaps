# proofzoom offline index + Proof Brief CLI

Deterministic, offline-only tooling for massive Lean dependency graphs. It makes
**zero network calls** and **zero LLM API calls**, and writes canonical sorted
JSON/Parquet/NDJSON outputs.

## Stack & minimal install

The indexer is a small Python 3 CLI backed by **DuckDB 2.0.1** (MIT license)
and its built-in compressed Parquet writer. Python standard-library modules
provide the Proof Brief planner, bottom-up map-reduce, citation firewall, and
diff.

```bash
# Only new optional dependency (not bundled into the web viewer):
python3 -m pip install -r index/requirements.txt
# or: python3 -m pip install duckdb==2.0.1
```

`duckdb` is a single prebuilt wheel (~25 MB) on Linux; no C++/Rust compilation
is required. The MIT license text is in
[`../LICENSES/MIT-DuckDB.txt`](../LICENSES/MIT-DuckDB.txt).

Run either `python3 index/proofzoom_index.py ...` or the executable
`index/proofzoom-index ...` (put `index/` on `PYTHONPATH` if you invoke it from
elsewhere).

## Input formats

All commands accept an **index directory**, a v0.4.0 **bundle folder**
(`manifest.json` + `skeleton.json.gz` + `details/`), or a single graph
`.json` / `.json.gz` (v1.1–v3.0 normalized). Ingest additionally accepts the
streaming Phase-1 NDJSON directory produced by:

```bash
lake exe proofzoom ../fixtures Fixture.sorry_theorem --stream-ndjson /tmp/stream
```

Streaming format `1.0.0` files:

- `nodes.ndjson` — canonical full node records sorted by id, each with `index`.
- `edges.ndjson` — integer references `{fromIndex, toIndex, kind, isTransitive}`
  sorted by canonical edge order.
- `clusters.ndjson` — integer-indexed compact clusters (`memberIndices`,
  `childClusterIndices`, `rootIndex`, `parentClusterIndex`).
- `modules.ndjson` — sorted module stats.
- `meta.json` — target, graph metadata, and trust-boundary summary.

`--stream-ndjson` is `.olean`-only and never runs Phase-2 `InfoTree` step
workers. All v0.4.0 single-file and bundle workflows remain unchanged.

## Commands

```bash
# NDJSON / bundle / graph -> index.duckdb + compressed Parquet + meta.json
proofzoom-index ingest <input> --out <index-dir> \
  [--memory-limit 512MB] [--temp-dir <dir>] [--threads 1]

proofzoom-index stats <index-dir>
proofzoom-index slice <index-dir> --seed <id> \
  --direction backward|forward|both [--out slice.json]
proofzoom-index path <index-dir> --from <id> --to <id> \
  [--direction backward|forward]
proofzoom-index trust-report <index-dir>

# Proof Brief / L-1 abstraction; writes plan.json + brief.md
proofzoom-index brief <input> --budget <tokens> \
  [--mode auto|full|slice|skeleton|map-reduce|trust-audit] \
  [--seed <id>] [--direction backward|forward|both] \
  [--focus-trust] [--out-dir <dir>]

# Deterministic bottom-up map-reduce; writes steps/step_0001.md..., reduce.md, plan.json
proofzoom-index map-reduce <input> --budget <tokens> --out-dir <dir> \
  [--seed <id>] [--direction backward|forward|both] [--focus-trust]

# Citation firewall for an external LLM answer
proofzoom-index check-citations <input> <answer.md> \
  [--plan <plan.json>] [--strict-trust] [--out report.json]

# Deterministic diff of two plans or index/graph/bundle exports
proofzoom-index diff <a> <b> [--format json|text] [--exit-code] [--out diff.json]
```

### Index layout

`ingest` writes:

- `nodes.parquet`, `edges.parquet`, `clusters.parquet`, `modules.parquet`
  (canonical `ORDER BY`, ZSTD, `ROW_GROUP_SIZE 100000`)
- `index.duckdb` (canonical tables + indexes on `nodes.id`, `edges.from_id`,
  `edges.to_id` used for local indexed queries)
- `meta.json` (format version, target, stats, trust boundary, Parquet byte sizes
  and SHA-256 hashes)

Out-of-core ingestion is controlled by `--memory-limit` and `--temp-dir`
(DuckDB spill directory, cleaned after the run). Default `--threads 1` keeps
Parquet output deterministic.

**Direction semantics**: graph edges point from a declaration to its
prerequisite/dependency (`from` depends on `to`).

- `backward` (default for proof slicing) follows dependency edges from the seed
  to its prerequisites — e.g. `slice --direction backward --seed <target>` is
  the target's full proof dependency cone.
- `forward` follows reverse edges to dependents that use the seed.
- `both` is the union of the two closures.
- `path` defaults to `--direction backward` (`--from` depends on `--to`).

### Trust-report

Reports sorted nodes with `sorry` / `sorryAx`, `native_decide` (including
Lean 4.37 `*_native.native_decide.ax*` axioms), and non-standard axioms, plus
the shortest dependency path back to the target (`pathToTarget`).

### Proof Brief token estimator

Offline deterministic estimator, identical in Python and TypeScript:

```
estimated_tokens(text) = ceil(UTF-8 byte length of text / 4)
```

It is intentionally dependency-free and approximate (not a model tokenizer);
budget accounting is exact with respect to this documented estimator. The
planner assigns every node reachable in the slice a tier `full`, `digest`,
`stub`, or `omitted`. The target theorem and all trust-boundary nodes
(`sorry`, `sorryAx`, `native_decide`, non-standard axioms) are promoted first
and are never omitted. `plan.json` and the `brief.md` header report exact
`full`, `digest`, `stub`, `omitted`, `edges_included`, `edges_omitted`,
`trust_nodes_preserved`, and `estimated_tokens` / `budget_tokens`.

Raw source snippets/bodies are wrapped in balanced, escaped
`<untrusted_lean_source>...</untrusted_lean_source>` fences. Any fence-like
tag in the Lean text is escaped to `&lt;…&gt;` so AI-generated comments cannot
break out of the fence when `brief.md` is pasted into another LLM.

`map-reduce` walks the chapter SCC condensation DAG bottom-up (callees first,
canonical unit-id tie-break), emits bounded `steps/step_NNNN.md` leaf briefs
(all nodes at least `digest`) plus a bounded `reduce.md` and aggregate
`plan.json`. If even a single-node digest-only leaf cannot fit, it exits
non-zero and prints the computed minimum required token budget.

`check-citations` extracts canonical Lean IDs from a Markdown answer, reports
verified IDs, unknown/hallucinated IDs, known IDs outside the sliced proof,
and trust-boundary nodes present in the proof but unmentioned. It exits `1`
when unknown IDs are found (`--strict-trust` also fails on unmentioned trust
nodes).

## Determinism notes

- Parquet tables, `meta.json`, stream NDJSON, query outputs, `plan.json`,
  `brief.md`, map-reduce leaves/reduce, citation reports, and diffs are
  byte-identical across repeated runs on identical inputs.
- The embedded `index.duckdb` binary stores DuckDB-internal file metadata and
  is not byte-identical across fresh runs. Its logical tables and all Parquet
  exports are canonical; deterministic checks compare Parquet + `meta.json` +
  query/plan outputs. Queries use explicit `ORDER BY` on every export.
