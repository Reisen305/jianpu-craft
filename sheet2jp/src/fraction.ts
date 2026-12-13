/** 有理数工具：时值全程用分数表示，避免浮点误差破坏小节校验。 */
export interface Fraction {
  num: number
  den: number
}

export function gcd(a: number, b: number): number {
  a = Math.abs(a); b = Math.abs(b)
  while (b) { const t = a % b; a = b; b = t }
  return a || 1
}

export function frac(num: number, den = 1): Fraction {
  if (den === 0) throw new Error("分母不能为 0")
  const sign = den < 0 ? -1 : 1
  const g = gcd(num, den)
  return { num: (sign * num) / g, den: (sign * den) / g }
}

export const add = (a: Fraction, b: Fraction): Fraction =>
  frac(a.num * b.den + b.num * a.den, a.den * b.den)

export const sub = (a: Fraction, b: Fraction): Fraction =>
  frac(a.num * b.den - b.num * a.den, a.den * b.den)

export const mul = (a: Fraction, b: Fraction): Fraction => frac(a.num * b.num, a.den * b.den)

export const div = (a: Fraction, b: Fraction): Fraction => frac(a.num * b.den, a.den * b.num)

export const sum = (list: readonly Fraction[]): Fraction => list.reduce(add, frac(0, 1))

export const toNumber = (a: Fraction): number => a.num / a.den

export const eq = (a: Fraction, b: Fraction): boolean => a.num * b.den === b.num * a.den

export const lt = (a: Fraction, b: Fraction): boolean => a.num * b.den < b.num * a.den

export const gt = (a: Fraction, b: Fraction): boolean => a.num * b.den > b.num * a.den

export const isInteger = (a: Fraction): boolean => a.num % a.den === 0

export const ZERO: Fraction = { num: 0, den: 1 }
