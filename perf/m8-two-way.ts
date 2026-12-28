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
      // (a partition the fold emptied reads undefined)
      return Object.keys((d.at(p).get() ?? {}) as object).length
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

// ── lines 6 and 7: partition links, partition nodes ─────────────────────────
//
// m6's shape and method (perf/m6-paths.ts), applied to partitions: 10^5
// rows of E-05's small row in 10,000 partitions of 10 rows, row i in
// partition i mod 10,000; K = 0 (no link) and K = 10,000 (one link a
// partition, d.at(p).connect(fn), each counting its calls), each on a
// source and a runtime of its own; each write a kept leaf lens's set(v),
// d.at(p, r, 'n'), made before any timing, over every row in turn (so each
// write meets the next partition, and every write meets a link), values
// monotonic. One process; a full GC before each sample and nothing more;
// every case warmed (100 ms of writes each), then each case's sample fixed
// once from a timed probe of 50 ms or more, at about 100 ms of writes (at
// least 1,000, at most 100,000, a whole number of 10,000); 9 runs, the
// cases taking turns; the line is the median of every run's K = 10,000
// over K = 0, the lowest and the highest given (E-55's one verdict rule,
// m6's 9 runs).
//
// Recorded beside it, not judged (added after the line's first runs, so it
// decides nothing): m6's own geometry, where a write meets a reader one
// time in ten: the same rows in 10^5 partitions of one row, K = 0 and
// K = 10,000 links on every tenth partition.
//
// The counts (machine-independent): each link is called once at its
// making and then once for each write into its partition, and never for a
// write into another (line 6's count); every commit settles exactly the
// partition nodes of the partitions it touched (line 7): one a write into
// a partition with a link, none for one with none (no node), and in seeded
// batches of 1 to 64 writes, the count of distinct partitions with a link
// they wrote.

export interface LinksReading {
  ns0: number[] // ns a write, K = 0, each run
  nsK: number[] // ns a write, K = 10,000, each run
  ratio: number[] // K = 10,000 over K = 0, each run
  W0: number
  WK: number
  writes: number // timed and warm writes at K = 10,000, every case
  toldOk: boolean // every link's calls exact
  toldBad: string // the first link off, when one is
  settledWrites: number // partition nodes settled over the single writes
  settledDue: number // the single writes into a partition with a link
  batches: number
  batchSettledOk: boolean
  batchBad: string
  // m6's own geometry (recorded, not judged)
  ns0b: number[]
  nsKb: number[]
  ratioB: number[]
}

export async function linksReading(): Promise<LinksReading> {
  const g = (globalThis as { gc?: () => void }).gc
  if (g === undefined) throw new Error('m8-two: run with --expose-gc')
  const gc = (): void => {
    g()
    g()
  }
  const { Runtime: RT } = await import('../kernel/runtime.ts')
  const { PartNode } = await import('../kernel/node.ts')
  const N = 100_000
  const RUNS = 9
  const TARGET_NS = 100e6
  const CHUNK = 10_000 // writes are a whole number of these
  const row = (i: number) => ({ name: 'user-' + i, email: 'u' + i + '.example.com', region: 'r' + (i % 16), room: i % 100, n: i, active: (i & 1) === 0, tags: ['a', 'b'] })
  const rOf = (i: number): string => 'm' + i
  type Case = { K: number; P: number; every: number; rt: InstanceType<typeof RT>; leaves: any[]; told: Int32Array; cursor: number; written: number; v: number; W: number; ns: number[] }
  // P partitions, row i in partition i mod P; K links, on every (P / K)-th
  const make = (K: number, P: number): Case => {
    const v: Record<string, Record<string, unknown>> = {}
    for (let i = 0; i < N; i++) (v['p' + (i % P)] ??= {})[rOf(i)] = row(i)
    const rt = new RT()
    const src = new GroupedSource<any>(rt, v)
    const d = lensOf(src)
    const told = new Int32Array(P)
    const every = K === 0 ? P : P / K
    for (let j = 0; j < K; j++) {
      const p = j * every
      d.at('p' + p).connect(() => {
        told[p]++
      })
    }
    const leaves: any[] = new Array(N)
    for (let i = 0; i < N; i++) leaves[i] = d.at('p' + (i % P), rOf(i), 'n')
    return { K, P, every, rt, leaves, told, cursor: 0, written: 0, v: 1e9, W: 0, ns: [] }
  }
  const writes = (c: Case, w: number): number => {
    const leaves = c.leaves
    let i = c.cursor
    let v = c.v
    const t0 = process.hrtime.bigint()
    for (let x = 0; x < w; x++) {
      leaves[i].set(++v)
      if (++i === N) i = 0
    }
    const ns = Number(process.hrtime.bigint() - t0) / w
    c.cursor = i
    c.v = v
    c.written += w
    return ns
  }
  const timed = (c: Case, ms: number): number => {
    let t = 0
    let w = 0
    while (t < ms * 1e6) {
      t += writes(c, CHUNK) * CHUNK
      w += CHUNK
    }
    return t / w
  }
  // writes so far into partition p: the cursor ran over the rows in turn
  const into = (c: Case, p: number): number => {
    const full = Math.floor(c.written / N) * (N / c.P)
    const rest = c.written % N
    return full + Math.floor(rest / c.P) + (p < rest % c.P ? 1 : 0)
  }
  const cases = [make(0, 10_000), make(10_000, 10_000), make(0, N), make(10_000, N)]
  const s0 = PartNode.settled
  for (const c of cases) timed(c, 100)
  for (const c of cases) {
    gc()
    const probe = timed(c, 50)
    let W = Math.round(TARGET_NS / probe)
    W = Math.min(100_000, Math.max(1_000, W))
    c.W = Math.max(CHUNK, W - (W % CHUNK))
  }
  const ratio: number[] = []
  const ratioB: number[] = []
  for (let r = 0; r < RUNS; r++) {
    for (let j = 0; j < cases.length; j++) {
      const c = cases[(j + r) % cases.length]
      gc()
      c.ns.push(writes(c, c.W))
    }
    ratio.push(cases[1].ns[r] / cases[0].ns[r])
    ratioB.push(cases[3].ns[r] / cases[2].ns[r])
  }
  const settledWrites = PartNode.settled - s0
  let settledDue = 0
  let toldOk = true
  let toldBad = ''
  let writesAll = 0
  for (const c of cases) {
    writesAll += c.written
    for (let p = 0; p < c.P; p++) {
      const linked = c.K > 0 && p % c.every === 0
      const n = into(c, p)
      if (linked) settledDue += n
      const want = linked ? 1 + n : 0
      if (c.told[p] !== want) {
        toldOk = false
        toldBad ||= `${c.P} partitions, K = ${c.K}, p${p}: ${c.told[p]} calls, ${want} due`
      }
    }
  }
  // line 7 in batches: seeded, 1 to 64 writes each
  let seed = 7
  const rand = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
    return seed % n
  }
  const before = cases.map((c) => c.told.slice())
  let batchSettledOk = true
  let batchBad = ''
  const BATCHES = 2_000
  for (let b = 0; b < BATCHES; b++) {
    for (let ci = 0; ci < cases.length; ci++) {
      const c = cases[ci]
      const n = 1 + rand(64)
      const linked = new Set<number>()
      const rows: number[] = []
      for (let x = 0; x < n; x++) {
        const i = rand(N)
        rows.push(i)
        const p = i % c.P
        if (c.K > 0 && p % c.every === 0) linked.add(p)
      }
      const s = PartNode.settled
      c.rt.batch(() => {
        for (const i of rows) c.leaves[i].set(++c.v)
      })
      const got = PartNode.settled - s
      if (got !== linked.size) {
        batchSettledOk = false
        batchBad ||= `${c.P} partitions, K = ${c.K}, batch ${b}: ${got} partition nodes settled, ${linked.size} touched with a node`
      }
      for (const p of linked) before[ci][p]++
    }
  }
  for (let ci = 0; ci < cases.length; ci++) {
    const c = cases[ci]
    for (let p = 0; p < c.P; p++)
      if (c.told[p] !== before[ci][p]) {
        batchSettledOk = false
        batchBad ||= `in batches, ${c.P} partitions, K = ${c.K}, p${p}: ${c.told[p]} calls, ${before[ci][p]} due`
      }
  }
  return {
    ns0: cases[0].ns,
    nsK: cases[1].ns,
    ratio,
    W0: cases[0].W,
    WK: cases[1].W,
    writes: writesAll,
    toldOk,
    toldBad,
    settledWrites,
    settledDue,
    batches: BATCHES,
    batchSettledOk,
    batchBad,
    ns0b: cases[2].ns,
    nsKb: cases[3].ns,
    ratioB,
  }
}
