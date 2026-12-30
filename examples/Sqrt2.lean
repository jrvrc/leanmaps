/-!
# Irrationality of √2

A self-contained, dependency-free Lean 4 proof that no natural numbers `a` and
`b` with `b ≠ 0` satisfy `a * a = 2 * (b * b)`. The proof is an infinite-descent
argument on `a`, using only Lean's core library.
-/

namespace Sqrt2

/-- A natural number is even when it is twice another natural number. -/
def IsEven (n : Nat) : Prop := ∃ k, n = 2 * k

/-- A natural number is odd when it is one more than twice another number. -/
def IsOdd (n : Nat) : Prop := ∃ k, n = 2 * k + 1

/-- Every natural number is either even or odd. -/
theorem even_or_odd (n : Nat) : IsEven n ∨ IsOdd n := by
  have hdiv := Nat.div_add_mod n 2
  cases Nat.mod_two_eq_zero_or_one n with
  | inl hmod =>
    exact Or.inl ⟨n / 2, by omega⟩
  | inr hmod =>
    exact Or.inr ⟨n / 2, by omega⟩

/-- A number whose square is even must itself be even. -/
theorem isEven_of_square_isEven (n : Nat) (h : IsEven (n * n)) : IsEven n := by
  cases even_or_odd n with
  | inl hn => exact hn
  | inr hodd =>
    exfalso
    rcases hodd with ⟨k, hk⟩
    rcases h with ⟨j, hj⟩
    have hnMod : n % 2 = 1 := by
      rw [hk]
      omega
    have hSquareMod : (n * n) % 2 = 1 := by
      rw [Nat.mul_mod, hnMod]
    have hSquareModZero : (n * n) % 2 = 0 := by
      rw [hj]
      omega
    omega

theorem even_mul_self (x : Nat) : (2 * x) * (2 * x) = 2 * (2 * (x * x)) := by
  rw [Nat.mul_assoc 2 x (2 * x), Nat.mul_left_comm x 2 x]

/-- One descent step: if `a * a = 2 * (b * b)` and `b ≠ 0`, then both `a`
and `b` are even, and halving both yields a strictly smaller solution. -/
theorem descent_step (a b : Nat) (hb : b ≠ 0) (h : a * a = 2 * (b * b)) :
    ∃ k l, a = 2 * k ∧ b = 2 * l ∧ l ≠ 0 ∧ k < a ∧ k * k = 2 * (l * l) := by
  have haEven : IsEven a := isEven_of_square_isEven a ⟨b * b, h⟩
  rcases haEven with ⟨k, hk⟩
  have hbSq : b * b = 2 * (k * k) := by
    have hEq : 2 * (2 * (k * k)) = 2 * (b * b) := by
      calc
        2 * (2 * (k * k)) = (2 * k) * (2 * k) := (even_mul_self k).symm
        _ = a * a := by rw [hk]
        _ = 2 * (b * b) := h
    exact (Nat.mul_left_cancel (by decide : 0 < 2) hEq).symm
  have hbEven : IsEven b := isEven_of_square_isEven b ⟨k * k, hbSq⟩
  rcases hbEven with ⟨l, hl⟩
  have hlNe : l ≠ 0 := by
    intro hl0
    apply hb
    rw [hl, hl0]
  have hkk : k * k = 2 * (l * l) := by
    rw [hk, hl, even_mul_self k, even_mul_self l] at h
    exact Nat.mul_left_cancel (by decide : 0 < 2)
      (Nat.mul_left_cancel (by decide : 0 < 2) h)
  have hkPos : k ≠ 0 := by
    intro hk0
    rw [hk0] at hkk
    have hlSq : l * l = 0 := by
      exact (Nat.mul_eq_zero.mp hkk.symm).resolve_left (by decide)
    have hl0 : l = 0 := (Nat.mul_eq_zero.mp hlSq).elim id id
    exact hlNe hl0
  have hkLt : k < a := by
    rw [hk]
    have hkPosNat : 0 < k := Nat.pos_of_ne_zero hkPos
    omega
  exact ⟨k, l, hk, hl, hlNe, hkLt, hkk⟩

/-- Strong-induction core: no solution exists for any `a`. -/
theorem no_sqrt_two_aux : ∀ a b : Nat, b ≠ 0 → a * a ≠ 2 * (b * b) := by
  intro a
  induction a using Nat.strongRecOn with
  | ind a ih =>
    intro b hb h
    rcases descent_step a b hb h with ⟨k, l, hk, hl, hlNe, hkLt, hkk⟩
    exact ih k hkLt l hlNe hkk

/-- **Theorem.** The square root of 2 is irrational: there are no natural
numbers `a` and `b` with `b ≠ 0` and `a * a = 2 * (b * b)`. -/
theorem irrational_sqrt_two : ¬ ∃ a b : Nat, b ≠ 0 ∧ a * a = 2 * (b * b) := by
  rintro ⟨a, b, hb, h⟩
  have haSqEven : IsEven (a * a) := ⟨b * b, h⟩
  cases even_or_odd a with
  | inl _haEven =>
    rcases descent_step a b hb h with ⟨k, l, _hk, _hl, hlNe, _hkLt, hkk⟩
    exact no_sqrt_two_aux k l hlNe hkk
  | inr haOdd =>
    have haEven : IsEven a := isEven_of_square_isEven a haSqEven
    rcases haEven with ⟨j, hj⟩
    rcases haOdd with ⟨m, hm⟩
    omega

end Sqrt2
