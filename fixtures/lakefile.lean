import Lake
open Lake DSL

package «leanmaps-fixtures» where
  leanOptions := #[⟨`autoImplicit, false⟩]

@[default_target]
lean_lib Fixtures where
  roots := #[`Fixture]
