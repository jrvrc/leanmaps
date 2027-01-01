import Lean
import ProofZoom.Types
import Lean.Meta.Instances
import Lean.Meta.Coe

open Lean

namespace ProofZoom.Plumbing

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

/--
Compiler-hoisted proof/match auxiliaries such as
`Sqrt2.isEven_of_square_isEven._proof_1_1`, `Foo._match_1`, `Foo._aux_2`,
`Foo._unary_1`, or `Foo._cstage_1` are elaborated as ordinary theorem/definition
constants even though they are not user-facing lemmas. Classify them as plumbing
by their fully-qualified name so they never pollute collapsed chapters or duplicate
a theorem under a synthetic helper name.
-/
private def compilerHoistedReason (name : Name) : Option String :=
  let n := name.toString
  if n.contains "._proof_" then
    some "compiler-hoisted subproof"
  else if n.contains "._match_" || (lastNameComponent name).startsWith "match_" then
    some "compiler-hoisted match auxiliary"
  else if n.contains "._aux_" then
    some "compiler-hoisted auxiliary"
  else if n.contains "._unary" || n.contains "._cstage" then
    some "compiler-hoisted auxiliary"
  else
    none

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
  else if n == "congrArg" || n == "congrArg'" || n == "congrFun" ||
      n == "congrFun'" || n == "congr" then
    some s!"congruence wrapper ({n})"
  else if n == "id" then
    some "identity wrapper (id)"
  else if n == "rfl" then
    some "reflexivity wrapper (rfl)"
  else if n == "eq_self" || n == "of_eq_true" then
    some s!"core simp equality lemma ({n})"
  else if (lastNameComponent name).startsWith "_simp_" then
    some "simp-generated auxiliary theorem"
  else if n == "Nat.recAux" then
    some "compiler-generated auxiliary recursor"
  else if n == "Lean.Name" || n.startsWith "Lean.Name." then
    some "Lean name bookkeeping"
  else if n.startsWith "Lean.Omega." then
    some "core omega tactic machinery"
  else if n.startsWith "Lean.Elab." || n.startsWith "Lean.Meta." ||
      n.startsWith "Lean.Parser." || n.startsWith "Lean.Macro." ||
      n.startsWith "Lean.Syntax." || n.startsWith "Lean.Tactic." then
    some "core Lean elaboration/tactic machinery"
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
  else if name == ``sorryAx || ProofZoom.isNativeDecideTrustAxiom name.toString then
    none
  else
    match info with
    | .axiomInfo _ => none
    | _ =>
      -- Equality/congruence wrappers, Lean.Name helpers, core tactic machinery
      -- and compiler-hoisted proof/match auxiliaries include theorems, so test
      -- them before the generic theorem shortcut below. Protected declarations
      -- (target, sorryAx, native_decide trust axioms and all axioms) were
      -- already excluded above.
      match compilerHoistedReason name with
      | some reason => some reason
      | none =>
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

end ProofZoom.Plumbing
