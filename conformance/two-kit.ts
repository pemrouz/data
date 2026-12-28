// conformance/two-kit.ts — what the checks of a source of rows in two levels
// share (conformance/two.test.ts, two-parts.test.ts, two-views.test.ts): the
// key alphabet, the writes at every level and how each is made on the
// family and on its models of one level.
//
// The models, each on the family's runtime:
// - M1, one source keyed by the pair as JSON, `[p, r]`;
// - M2, one source a partition, keyed by the row's key.

import { node } from '../api/index.ts'
import { joinPair } from '../kernel/pairkey.ts'
import type { GroupedSource } from '../kernel/grouped.ts'
import type { Runtime } from '../kernel/runtime.ts'
import type { Rand } from './value-kit.ts'

// `/`, NUL, U+0001, `__proto__`, an emoji, digits, the empty text, and
// partition keys that start others: a join with no escape makes two
// pairs one key (`a/b`, `c` and `a`, `b/c` by `/`; `a\0`, `b` and `a`,
// `\0b` by NUL)
export const PARTS = ['a', 'a/b', 'a\0', 'ab', '\0', '\u0001', '__proto__', '😀', '7', '10', '']
export const ROWS = ['c', 'b/c', 'b', '\0b', 'b\0', '__proto__', '😀', '7', '10', '\u0001', '']
export const PATHS: readonly (readonly string[])[] = [['a'], ['b', 'c'], ['b']]

export type Pair = [string, string]
export const J = (p: string, r: string): string => JSON.stringify([p, r])
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
export const pairCmp = (a: Pair, b: Pair): number => cmp(a[0], b[0]) || cmp(a[1], b[1])

// o[k] = v as an own field, '__proto__' too
export function put(o: Record<string, unknown>, k: string, v: unknown): void {
  Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true })
}

export type Op =
  | { k: 'row'; p: string; r: string; v: unknown }
  | { k: 'path'; p: string; r: string; path: readonly string[]; v: unknown }
  | { k: 'rmrow'; p: string; r: string }
  | { k: 'rmpath'; p: string; r: string; path: readonly string[] }
  | { k: 'setpart'; p: string; rows: Record<string, unknown> }
  | { k: 'rmpart'; p: string }
  | { k: 'patch'; p: string; pairs: [string, unknown][] }
  | { k: 'ver'; p: string; r: string; path: readonly string[]; v: unknown; ver: number }
  | { k: 'verrm'; p: string; r: string; ver: number }

let verNext = 1

// one write at a random level, its rows made by row()
export function opOf(rand: Rand, parts: readonly string[], rows: readonly string[], row: (rand: Rand) => unknown): Op {
  const p = rand.pick(parts)
  const r = rand.pick(rows)
  const some = (n: number): Record<string, unknown> => {
    const o: Record<string, unknown> = {}
    for (let i = 0; i < n; i++) put(o, rand.pick(rows), row(rand))
    return o
  }
  switch (rand.int(12)) {
    case 0:
    case 1:
    case 2:
      return { k: 'row', p, r, v: row(rand) }
    case 3:
    case 4:
      return { k: 'path', p, r, path: rand.pick(PATHS), v: rand.int(4) }
    case 5:
      return { k: 'rmrow', p, r }
    case 6:
      return { k: 'rmpath', p, r, path: rand.pick(PATHS) }
    case 7:
      return { k: 'setpart', p, rows: rand.chance(0.15) ? {} : some(1 + rand.int(4)) }
    case 8:
      return { k: 'rmpart', p }
    case 9: {
      const pairs: [string, unknown][] = []
      for (let i = rand.int(4); i >= 0; i--) pairs.push([rand.pick(rows), row(rand)])
      return { k: 'patch', p, pairs }
    }
    case 10:
      return { k: 'ver', p, r, path: rand.chance(0.5) ? [] : rand.pick(PATHS), v: row(rand), ver: verNext++ }
    default:
      return { k: 'verrm', p, r, ver: verNext++ }
  }
}

// What threw, so the models can be held to the family: true when fn threw.
export function threw(fn: () => void): boolean {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

// the op on the family, its lens at a partition or a pair made by at()
export function onFamily(at: (p: string, r?: string) => any, src: GroupedSource<any>, op: Op): boolean {
  const c = structuredClone
  switch (op.k) {
    case 'row':
      return threw(() => at(op.p, op.r).set(c(op.v)))
    case 'path':
      return threw(() => at(op.p, op.r).at(...op.path).set(op.v))
    case 'rmrow':
      return threw(() => at(op.p, op.r).remove())
    case 'rmpath':
      return threw(() => at(op.p, op.r).at(...op.path).remove())
    case 'setpart':
      return threw(() => at(op.p).set(c(op.rows)))
    case 'rmpart':
      return threw(() => at(op.p).remove())
    case 'patch':
      return threw(() => at(op.p).patch(c(op.pairs)))
    case 'ver':
      return threw(() => src.write(joinPair(op.p, op.r), op.path as any, c(op.v), undefined, op.ver))
    case 'verrm':
      return threw(() => src.remove(joinPair(op.p, op.r), undefined, op.ver))
  }
}

// the op on M2's source of op.p (one batch where the family's is one)
export function onM2(m2: any, rt: Runtime, op: Op): boolean {
  const c = structuredClone
  switch (op.k) {
    case 'row':
      return threw(() => m2.at(op.r).set(c(op.v)))
    case 'path':
      return threw(() => m2.at(op.r, ...op.path).set(op.v))
    case 'rmrow':
      return threw(() => m2.at(op.r).remove())
    case 'rmpath':
      return threw(() => m2.at(op.r, ...op.path).remove())
    case 'setpart': {
      const keep = Object.keys(op.rows)
      return threw(() =>
        rt.batch(() => {
          for (const r of Object.keys(m2.get())) if (!keep.includes(r)) m2.at(r).remove()
          for (const r of keep) m2.at(r).set(c(op.rows[r]))
        }),
      )
    }
    case 'rmpart':
      return threw(() => rt.batch(() => Object.keys(m2.get()).forEach((r) => m2.at(r).remove())))
    case 'patch':
      return threw(() => rt.batch(() => op.pairs.forEach(([r, v]) => m2.at(r).set(c(v)))))
    case 'ver':
      return threw(() => m2[node].write(op.r, op.path, c(op.v), undefined, op.ver))
    case 'verrm':
      return threw(() => m2[node].remove(op.r, undefined, op.ver))
  }
}

// the op on M1, whose rows of a partition are its keys of that partition
export function onM1(m1: any, rt: Runtime, op: Op): boolean {
  const c = structuredClone
  const k = (r: string) => J(op.p, r)
  const rowsOf = (): string[] => {
    const out: string[] = []
    for (const key of Object.keys(m1.get())) {
      const [pp, r] = JSON.parse(key)
      if (pp === op.p) out.push(r)
    }
    return out
  }
  switch (op.k) {
    case 'row':
      return threw(() => m1.at(k(op.r)).set(c(op.v)))
    case 'path':
      return threw(() => m1.at(k(op.r), ...op.path).set(op.v))
    case 'rmrow':
      return threw(() => m1.at(k(op.r)).remove())
    case 'rmpath':
      return threw(() => m1.at(k(op.r), ...op.path).remove())
    case 'setpart': {
      const keep = Object.keys(op.rows)
      return threw(() =>
        rt.batch(() => {
          for (const r of rowsOf()) if (!keep.includes(r)) m1.at(k(r)).remove()
          for (const r of keep) m1.at(k(r)).set(c(op.rows[r]))
        }),
      )
    }
    case 'rmpart':
      return threw(() => rt.batch(() => rowsOf().forEach((r) => m1.at(k(r)).remove())))
    case 'patch':
      return threw(() => rt.batch(() => op.pairs.forEach(([r, v]) => m1.at(k(r)).set(c(v)))))
    case 'ver':
      return threw(() => m1[node].write(k(op.r), op.path, c(op.v), undefined, op.ver))
    case 'verrm':
      return threw(() => m1[node].remove(k(op.r), undefined, op.ver))
  }
}
