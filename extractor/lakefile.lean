import Lake
open Lake DSL

package «proofzoom-extractor» where
  leanOptions := #[⟨`autoImplicit, false⟩]

@[default_target]
lean_lib ProofZoom where
  roots := #[`ProofZoom]

@[default_target]
lean_exe proofzoom where
  root := `Main
  supportInterpreter := true
