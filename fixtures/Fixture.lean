/-!
A small, dependency-free Lean fixture for proofzoom.

It contains a chain of elementary arithmetic lemmas, helper definitions, a
typeclass instance, a diamond of dependencies, and a second theorem that both
uses a custom axiom and contains a `sorry`.
-/

namespace Fixture

/-- Doubling on natural numbers. -/
def twice (n : Nat) : Nat := n + n

/-- Applying `twice` twice. -/
def quad (n : Nat) : Nat := twice (twice n)

/-- Increment by one. -/
def shift (n : Nat) : Nat := n + 1

/-- A tiny typeclass used to exercise instance nodes. -/
class Labeled (α : Type) where
  label : Nat

/-- An instance node reachable from the target theorem. -/
instance labeledNat : Labeled Nat where
  label := 7

/-- A definition depending on the typeclass instance. -/
def natLabel : Nat := Labeled.label Nat

theorem add_zero_left (n : Nat) : 0 + n = n :=
  Nat.zero_add n

/-- An induction proof with explicit zero/succ branches for L3 step extraction. -/
theorem add_zero_left_ind (n : Nat) : 0 + n = n := by
  induction n with
  | zero => rfl
  | succ k ih =>
    rw [Nat.add_succ, ih]

theorem add_zero_right (n : Nat) : n + 0 = n :=
  Nat.add_zero n

theorem add_comm_local (a b : Nat) : a + b = b + a :=
  Nat.add_comm a b

theorem add_assoc_local (a b c : Nat) : a + b + c = a + (b + c) :=
  Nat.add_assoc a b c

theorem succ_add_local (a b : Nat) : (a + 1) + b = (a + b) + 1 := by
  rw [Nat.add_assoc, Nat.add_comm 1 b, ← Nat.add_assoc]

theorem twice_eq (n : Nat) : twice n = n + n :=
  rfl

theorem shift_eq (n : Nat) : shift n = n + 1 :=
  rfl

theorem quad_eq (n : Nat) : quad n = twice (twice n) :=
  rfl

theorem twice_zero : twice 0 = 0 := by
  rw [twice_eq 0, add_zero_right 0]

theorem twice_one : twice 1 = 2 := by
  rw [twice_eq 1]

theorem twice_add (a b : Nat) : twice (a + b) = twice a + twice b := by
  rw [twice_eq (a + b), twice_eq a, twice_eq b]
  calc
    (a + b) + (a + b) = a + (b + (a + b)) := add_assoc_local a b (a + b)
    _ = a + ((b + a) + b) := by rw [← add_assoc_local b a b]
    _ = a + ((a + b) + b) := by rw [add_comm_local b a]
    _ = a + (a + (b + b)) := by rw [add_assoc_local a b b]
    _ = (a + a) + (b + b) := by rw [← add_assoc_local a a (b + b)]

theorem twice_succ_eq (n : Nat) : twice (n + 1) = twice n + twice 1 :=
  twice_add n 1

theorem quad_zero : quad 0 = 0 := by
  rw [quad_eq, twice_zero, twice_zero]

theorem quad_zero_add : quad 0 + 0 = 0 := by
  rw [quad_zero, add_zero_right]

theorem zero_plus_quad_zero : 0 + quad 0 = 0 := by
  rw [add_zero_left, quad_zero]

theorem natLabel_eq : natLabel = 7 :=
  rfl

/-- Main target: normalizes a shifted `quad` expression, a zero annotation,
and the typeclass-derived label. -/
theorem main_theorem (n : Nat) :
    quad (shift n) + (twice 0 + natLabel)
      = twice (twice n + 2) + 7 := by
  have hshift : shift n = n + 1 := shift_eq n
  have hquad : quad (shift n) = twice (twice (shift n)) := quad_eq (shift n)
  have hsucc : twice (n + 1) = twice n + twice 1 := twice_succ_eq n
  have hone : twice 1 = 2 := twice_one
  have hzero : twice 0 = 0 := twice_zero
  have hlabel : natLabel = 7 := natLabel_eq
  have hleft : 0 + 7 = 7 := add_zero_left_ind 7
  rw [hquad, hshift, hsucc, hone, hzero, hlabel, hleft]

/-- A custom axiom, used by the intentionally incomplete theorem below. -/
axiom shift_eq_axiom (n : Nat) : shift n = n + 1

/-- A wrapper lemma that propagates the custom axiom. -/
theorem shift_eq_from_axiom (n : Nat) : shift n = n + 1 :=
  shift_eq_axiom n

/-- Second target: uses a custom axiom and leaves the final step as `sorry`. -/
theorem sorry_theorem (n : Nat) :
    quad (shift n) = twice (twice (n + 1)) := by
  have hshift : shift n = n + 1 := shift_eq_from_axiom n
  rw [hshift]
  sorry

/-- Native-decision target: exercises compiler-trust axiom detection. -/
theorem native_checked : (2 : Nat) + 2 = 4 := by
  native_decide

/-- Wrapper propagating a `native_decide` trust-boundary dependency. -/
theorem native_wrapper : (2 : Nat) + 2 = 4 :=
  native_checked

end Fixture
