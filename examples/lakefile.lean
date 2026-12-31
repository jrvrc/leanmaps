import Lake
open Lake DSL

package «proofzoom-examples» where
  leanOptions := #[⟨`autoImplicit, false⟩]

@[default_target]
lean_lib Examples where
  roots := #[`Sqrt2]
