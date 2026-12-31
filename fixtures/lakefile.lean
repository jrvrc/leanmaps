import Lake
open Lake DSL

package «proofzoom-fixtures» where
  leanOptions := #[⟨`autoImplicit, false⟩]

@[default_target]
lean_lib Fixtures where
  roots := #[`Fixture]
