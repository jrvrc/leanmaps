# `examples/` — Irrationality of √2

A standalone, dependency-free Lean 4 example project (pinned to
`leanprover/lean4:v4.37.1`, no Mathlib) used as the featured demo graph in the
`proofzoom` web viewer.

```bash
cd examples
lake build
cd ../extractor
lake build
lake exe proofzoom ../examples Sqrt2.irrational_sqrt_two --out /tmp/sqrt2.json
pnpm --dir ../web run validate-schema /tmp/sqrt2.json
```

The theorem `Sqrt2.irrational_sqrt_two` proves that there are no natural
numbers `a` and `b` with `b ≠ 0` and `a * a = 2 * (b * b)`, using helper
definitions (`IsEven`, `IsOdd`), parity lemmas, a case split, `have` steps, and
strong induction (infinite descent).
