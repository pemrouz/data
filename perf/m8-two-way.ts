// perf/m8-two-way.ts — m8's way `two` (perf/m8-two.ts): D3's source of rows
// in two levels, read as the gate reads the other ways. Kept apart so that
// the gate runs on a tree without kernel/grouped.ts (the base's).
//
// - made of a plain object { [partition]: { [row]: row } }, one walk;
// - the fold writes through the source as flat's fold does (src.write and
//   src.remove at the row's key inside, the pair joined);
// - a partition's first state: E-55's walk (the partition's rows through
//   the index), the root lens's get() of the partition, and a link's first
//   call at the partition (its node made, its rows handed to the link, the
//   link ended, so the node goes with it).

import type { Runtime } from '../kernel/runtime.ts'
import { GroupedSource } from '../kernel/grouped.ts'
import { joinPair } from '../kernel/pairkey.ts'
import { lensOf } from '../api/lens.ts'

export interface TwoWay {
  fold(x: any[]): void
  walk(p: string): number
  get(p: string): number
  link(p: string): number
}

const EMPTY: readonly string[] = Object.freeze([])
const ONE: readonly string[] = Object.freeze(['n'])

export function twoWay(
  rt: Runtime,
  N: number,
  pOf: (i: number) => string,
  rOf: (i: number) => string,
  row: (i: number, s: number) => unknown,
): TwoWay & { src: GroupedSource<any> } {
  const v: Record<string, Record<string, unknown>> = {}
  for (let i = 0; i < N; i++) {
    const p = pOf(i)
    const o = v[p] ?? (v[p] = {})
    o[rOf(i)] = row(i, 0)
  }
  const src = new GroupedSource<any>(rt, v)
  const d = lensOf(src)
  return {
    src,
    fold(x) {
      const k = joinPair(x[1], x[2])
      if (x[0] === 2) src.remove(k)
      else src.write(k, (x[3] === null ? EMPTY : ONE) as any, x[4])
    },
    walk(p) {
      let n = 0
      const ks = src.keysOf(p)
      if (ks !== undefined) for (const k of ks) if (src.get(k) !== undefined) n++
      return n
    },
    get(p) {
      return Object.keys(d.at(p).get() as object).length
    },
    link(p) {
      let n = 0
      const l = d.at(p).connect((_v: unknown, c: any) => {
        n = c.diff.length
      })
      l.disconnect()
      return n
    },
  }
}
