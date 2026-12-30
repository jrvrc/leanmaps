import Lean
import Lean.Meta.Instances
import Lean.Meta.Coe

open Lean

namespace LeanMaps.Plumbing

/-- Last string component of a name, if any. -/
private def lastNameComponent (name : Name) : String :=
  match name with
  | .str _ s => s
  | _ => ""

/-- Deterministic syntactic detector for compiler-generated helper declarations. -/
private def isCompilerAuxName (name : Name) : Bool :=
  let c := lastNameComponent name
  c.startsWith "match_" ||
  c.startsWith "proof_" ||
  c.startsWith "_proof_" ||
  c.startsWith "_aux" ||
  c == "noConfusion" ||
  c == "noConfusionType" ||
  c.startsWith "noConfusion_" ||
  c == "below" ||
  c == "ibelow" ||
  c.endsWith "_below" ||
  c.endsWith "_ibelow" ||
  c == "sizeOf_spec" ||
  c == "lcProof"

/-- Lean elaboration / proof-bookkeeping constants that carry no proof content. -/
private def bookkeepingReason (name : Name) : Option String :=
  let n := name.toString
  if n == "Eq.rec" then
    some "equality eliminator (Eq.rec)"
  else if n == "Eq.mp" || n == "Eq.mpr" || n == "Eq.ndrec" then
    some s!"equality transport wrapper ({n})"
  else if n == "Eq.trans" || n == "Eq.symm" then
    some s!"equality chaining wrapper ({n})"
  else if n == "Eq.refl" then
    some "equality reflexivity wrapper (Eq.refl)"
  else if n == "congrArg" || n == "congrFun" || n == "congr" then
    some s!"congruence wrapper ({n})"
  else if n == "id" then
    some "identity wrapper (id)"
  else if n == "rfl" then
    some "reflexivity wrapper (rfl)"
  else if n == "Lean.Name" || n.startsWith "Lean.Name." then
    some "Lean name bookkeeping"
  else if n.startsWith "Lean.Elab.Tactic." || n.startsWith "Lean.Meta.Tactic." ||
      n.startsWith "Lean.Tactic." then
    some "core tactic machinery"
  else
    none

/--
Classify a declaration as deterministic plumbing, returning a short reason.
The target theorem, `sorry`, `sorryAx`, and every axiom are never plumbing.
User-defined project-local instances remain semantic (`instance`) nodes;
external infrastructure instances are treated as plumbing.
-/
def classify (env : Environment) (target : Name) (name : Name)
    (info : ConstantInfo) (isProjectLocal : Bool) : Option String :=
  if name == target then
    none
  else if name == ``sorryAx then
    none
  else
    match info with
    | .axiomInfo _ => none
    | _ =>
      -- Equality/congruence wrappers, Lean.Name helpers and core tactic
      -- machinery include theorems, so test them before the generic theorem
      -- shortcut below. Protected declarations were already excluded above.
      match bookkeepingReason name with
      | some reason => some reason
      | none =>
        match info with
        -- Ordinary lemmas/theorems are proof content, not boilerplate.
        | .thmInfo _ => none
        | _ =>
          if Lean.isAuxRecursor env name then
            some "compiler-generated auxiliary recursor"
          else if Lean.isNoConfusion env name then
            some "compiler-generated no-confusion lemma"
          else if Lean.isCasesOnLike env name then
            some "compiler-generated cases eliminator"
          else if isCompilerAuxName name then
            some "compiler-generated auxiliary"
          else if Lean.Meta.isCoeDecl env name then
            some "coercion"
          else
            match env.getProjectionFnInfo? name with
            | some proj =>
              if proj.fromClass then
                some "typeclass projection"
              else
                some "structure projection"
            | none =>
              match env.getAuxParentProjectionInfo? name with
              | some proj =>
                if proj.fromClass then
                  some "typeclass parent projection"
                else
                  some "structure parent projection"
              | none =>
                match info with
                | .recInfo _ => some "compiler-generated recursor"
                | _ =>
                  if !isProjectLocal && Lean.Meta.isInstanceCore env name then
                    some "typeclass instance"
                  else
                    none

end LeanMaps.Plumbing
