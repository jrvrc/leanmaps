# AGENTS.md

Deterministic "Google Maps" proof visualizer for Lean 4: multi-resolution
semantic zoom across declarations and internal proof structure, with zero LLM
dependency at runtime.

## Environment
- OS: Linux
- Lean 4 toolchain pinned via `extractor/lean-toolchain` (use `elan` / `lake`)
- Node + `pnpm` for `web/`
- Keep `fixtures/` dependency-free (no Mathlib) so tests run in seconds and
  stay under low memory limits.

## Architecture invariants
1. **100% deterministic**: Given identical Lean sources + target theorem,
   `extractor` MUST emit byte-identical JSON (sort all node lists, edge lists,
   cluster members, and keys canonically).
2. **Honest abstraction**: Collapsing nodes into a cluster MUST preserve
   external connectivity (boundary edges = union of external inputs/outputs).
   Never silently drop a real logical dependency; plumbing nodes may only be
   folded or hidden behind an explicit toggle.
3. **Single JSON contract**: Any change to the output format must update
   `schema/graph.schema.json`, Lean serializer in `extractor/`, and TS types in
   `web/src/types.ts` together.
4. **No layout thrashing**: Expanding/collapsing a cluster must keep sibling
   nodes and viewport context anchored as stably as possible.
5. **No runtime LLMs**: Never add LLM API calls or prompt-based summarization.

## Commands
- Build & run Lean extractor on fixture:
  `cd extractor && lake build && lake exe proofzoom ../fixtures <TheoremName> --out /tmp/graph.json`
- Verify schema:
  `pnpm --dir web run validate-schema /tmp/graph.json`
- Web dev / build / test:
  `pnpm --dir web dev`
  `pnpm --dir web build`
  `pnpm --dir web test`

## Coding conventions
- **Lean 4**: Keep extraction pure over `Lean.Environment` + `InfoTree`.
  Separate declaration extraction, plumbing classification, graph algorithms
  (transitive reduction, dominators, prominence scoring), and JSON encoding into
  distinct modules. Handle missing `InfoTree` gracefully (fall back to
  declaration-level graph).
- **TypeScript**: Strict mode, pure functions for graph slicing/filtering/zoom
  projection in `web/src/graph/` (unit-tested independently of React).
- Prefer small, testable milestones; run both `lake build` and `pnpm --dir web test`
  after changes. Do not claim a step works until you have executed it.

## Reference
- Full design and milestone plan: `docs/SPEC.md`
