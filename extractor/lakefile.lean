import Lake
open Lake DSL

package «leanmaps-extractor» where
  leanOptions := #[⟨`autoImplicit, false⟩]

@[default_target]
lean_lib LeanMaps where
  roots := #[`LeanMaps]

@[default_target]
lean_exe leanmaps where
  root := `Main
  supportInterpreter := true
