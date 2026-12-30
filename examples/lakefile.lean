import Lake
open Lake DSL

package «leanmaps-examples» where
  leanOptions := #[⟨`autoImplicit, false⟩]

@[default_target]
lean_lib Examples where
  roots := #[`Sqrt2]
