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
// write into another, in the timed writes and in seeded batches of 1 to 64
// writes (line 6's count). A link makes no partition node (it is a reader
// in its node's path index), so line 7 is read on cases of its own, not
// timed: the same two geometries, each on a source and a runtime of its
// own, with an operator (d.at(p).filter(fn), fn keeping every row) at every
// partition and no link; every commit settles exactly the partition nodes
// of the partitions it touched: one a single write (two passes over every
// row in turn), and in 2,000 seeded batches of 1 to 64 writes, the count of
// distinct partitions they wrote.

export interface LinksReading {
  ns0: number[] // ns a write, K = 0, each run
  nsK: number[] // ns a write, K = 10,000, each run
  ratio: number[] // K = 10,000 over K = 0, each run
  W0: number
  WK: number
  writes: number // timed and warm writes at K = 10,000, every case
  toldOk: boolean // every link's calls exact
  toldBad: string // the first link off, when one is
  settledWrites: number // line 7: partition nodes settled over the single writes
  settledDue: number // the single writes (each into a partition with a node)
  opWrites: number // line 7's single writes, every case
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
  let toldOk = true
  let toldBad = ''
  let writesAll = 0
  for (const c of cases) {
    writesAll += c.written
    for (let p = 0; p < c.P; p++) {
      const linked = c.K > 0 && p % c.every === 0
      const want = linked ? 1 + into(c, p) : 0
      if (c.told[p] !== want) {
        toldOk = false
        toldBad ||= `${c.P} partitions, K = ${c.K}, p${p}: ${c.told[p]} calls, ${want} due`
      }
    }
  }
  // seeded batches, 1 to 64 writes each: a link is called once a batch
  // that writes its partition
  let seed = 7
  const rand = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
    return seed % n
  }
  const BATCHES = 2_000
  const before = cases.map((c) => c.told.slice())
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
      c.rt.batch(() => {
        for (const i of rows) c.leaves[i].set(++c.v)
      })
      for (const p of linked) before[ci][p]++
    }
  }
  for (let ci = 0; ci < cases.length; ci++) {
    const c = cases[ci]
    for (let p = 0; p < c.P; p++)
      if (toldOk && c.told[p] !== before[ci][p]) {
        toldOk = false
        toldBad = `in batches, ${c.P} partitions, K = ${c.K}, p${p}: ${c.told[p]} calls, ${before[ci][p]} due`
      }
  }
  // line 7, on cases of its own: a filter at every partition, no link
  gc()
  let settledWrites = 0
  let settledDue = 0
  let opWrites = 0
  let batchSettledOk = true
  let batchBad = ''
  for (const P of [10_000, N]) {
    const v: Record<string, Record<string, unknown>> = {}
    for (let i = 0; i < N; i++) (v['p' + (i % P)] ??= {})[rOf(i)] = row(i)
    const rt = new RT()
    const d = lensOf(new GroupedSource<any>(rt, v))
    const keep = () => true
    const views: any[] = []
    for (let p = 0; p < P; p++) views.push(d.at('p' + p).filter(keep))
    const leaves: any[] = new Array(N)
    for (let i = 0; i < N; i++) leaves[i] = d.at('p' + (i % P), rOf(i), 'n')
    let x = 1e9
    const s0 = PartNode.settled
    for (let w = 0; w < 2 * N; w++) leaves[w % N].set(++x)
    settledWrites += PartNode.settled - s0
    settledDue += 2 * N
    opWrites += 2 * N
    seed = 7
    for (let b = 0; b < BATCHES; b++) {
      const n = 1 + rand(64)
      const touched = new Set<number>()
      const rows: number[] = []
      for (let k = 0; k < n; k++) {
        const i = rand(N)
        rows.push(i)
        touched.add(i % P)
      }
      const s = PartNode.settled
      rt.batch(() => {
        for (const i of rows) leaves[i].set(++x)
      })
      const got = PartNode.settled - s
      if (got !== touched.size && batchSettledOk) {
        batchSettledOk = false
        batchBad = `${P} partitions, a filter at each, batch ${b}: ${got} partition nodes settled, ${touched.size} touched`
      }
    }
    for (const view of views) view.dispose()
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
    opWrites,
    batches: BATCHES,
    batchSettledOk,
    batchBad,
    ns0b: cases[2].ns,
    nsKb: cases[3].ns,
    ratioB,
  }
}

// ── recorded, not judged: the frame's last speed row ────────────────────────
//
// In a process of its own (`--recorded`), each case on a runtime of its
// own, 5 runs taking turns, a full GC before each; each number the median
// of the runs, the lowest and the highest given:
// - an operator at a partition over the same operator on a depth-1 source
//   of its rows: 10^5 rows in 1,000 partitions of 100 (row i in partition
//   i mod 1,000), d.at('p7').filter(fn) with a link, against $(p7's 100
//   rows).filter(fn) with a link; ns a write (a kept leaf lens's set(v) over
//   the partition's rows in turn, 100,000 writes a run), and ms to make the
//   view and its link (the link's first call, then both ended);
// - a whole view's each() over 10^5 rows in 1,000 partitions, over flat's:
//   d.filter(() => true).each(fn) against the same over one source keyed
//   `p/r`, ms a pass (21 passes a run, their median);
// - bytes a watched partition: 10^5 rows in 10,000 partitions, the heap
//   after a full collection with a link on every partition less the heap
//   before, over 10,000.
// The build of a source of two levels made of 10^6 rows, and its bytes a
// row over a source keyed by row text alone, are the grid's (lines 1, 2).

export interface RecordedReading {
  opTwo: number[] // ns a write, the filter at a partition, each run
  opOne: number[] // ns a write, the same filter on a depth-1 source
  opRatio: number[]
  makeTwo: number[] // ms, the view at a partition and its link
  makeOne: number[]
  eachTwo: number[] // ms a pass of each() over every row
  eachFlat: number[]
  eachRatio: number[]
  watched: number[] // B a watched partition
  told: boolean // every link called as its writes say (a check of the reading)
}

export async function recordedReading(): Promise<RecordedReading> {
  const g = (globalThis as { gc?: () => void }).gc
  if (g === undefined) throw new Error('m8-two: run with --expose-gc')
  const gc = (): void => {
    g()
    g()
  }
  const { Runtime: RT } = await import('../kernel/runtime.ts')
  const { SourceNode } = await import('../kernel/node.ts')
  const N = 100_000
  const RUNS = 5
  const row = (i: number) => ({ name: 'user-' + i, email: 'u' + i + '.example.com', region: 'r' + (i % 16), room: i % 100, n: i, active: (i & 1) === 0, tags: ['a', 'b'] })
  const rOf = (i: number): string => 'm' + i
  const nested = (P: number): Record<string, Record<string, unknown>> => {
    const v: Record<string, Record<string, unknown>> = {}
    for (let i = 0; i < N; i++) (v['p' + (i % P)] ??= {})[rOf(i)] = row(i)
    return v
  }
  const keep = (r: any): boolean => (r.n & 1) === 0
  let told = true
  // an operator at a partition, and the same on a depth-1 source
  const opCase = (two: boolean) => {
    const rt = new RT()
    const v = nested(1_000)
    const d = two ? lensOf(new GroupedSource<any>(rt, v)) : lensOf(new SourceNode<any>(rt, v.p7))
    const at = (r: string, f: string) => (two ? d.at('p7', r, f) : d.at(r, f))
    const leaves = Object.keys(v.p7).map((r) => at(r, 'n'))
    let calls = 0
    const view = two ? d.at('p7').filter(keep) : d.filter(keep)
    view.connect(() => {
      calls++
    })
    return { rt, d, leaves, view, calls: () => calls, cursor: 0, v: 1e9, writes: 0 }
  }
  const W = 100_000
  const opRun = (c: ReturnType<typeof opCase>): number => {
    const leaves = c.leaves
    let i = c.cursor
    let v = c.v
    const t0 = process.hrtime.bigint()
    for (let x = 0; x < W; x++) {
      leaves[i].set(++v)
      if (++i === leaves.length) i = 0
    }
    const ns = Number(process.hrtime.bigint() - t0) / W
    c.cursor = i
    c.v = v
    c.writes += W
    return ns
  }
  const makeRun = (c: ReturnType<typeof opCase>, two: boolean): number => {
    const t0 = process.hrtime.bigint()
    const view = two ? c.d.at('p7').filter((r: any) => r.n >= 0) : c.d.filter((r: any) => r.n >= 0)
    const l = view.connect(() => {})
    const ms = Number(process.hrtime.bigint() - t0) / 1e6
    l.disconnect()
    view.dispose()
    return ms
  }
  // each() over every row
  const eachCase = (two: boolean) => {
    const rt = new RT()
    const v = nested(1_000)
    let src: any
    if (two) src = new GroupedSource<any>(rt, v)
    else {
      const o: Record<string, unknown> = {}
      for (const p in v) for (const r in v[p]) o[p + '/' + r] = v[p][r]
      src = new SourceNode<any>(rt, o)
    }
    return lensOf(src).filter(() => true)
  }
  const eachRun = (view: any): number => {
    const ms: number[] = []
    let n = 0
    for (let k = 0; k < 21; k++) {
      const t0 = process.hrtime.bigint()
      view.each(() => {
        n++
      })
      ms.push(Number(process.hrtime.bigint() - t0) / 1e6)
    }
    if (n !== 21 * N) told = false
    return med(ms)
  }
  const watchedRun = (): number => {
    const rt = new RT()
    const d = lensOf(new GroupedSource<any>(rt, nested(10_000)))
    gc()
    const h0 = process.memoryUsage().heapUsed
    const links: any[] = new Array(10_000)
    for (let p = 0; p < 10_000; p++) links[p] = d.at('p' + p).connect(() => {})
    gc()
    const h1 = process.memoryUsage().heapUsed
    for (const l of links) l.disconnect()
    return (h1 - h0) / 10_000
  }
  const c2 = opCase(true)
  const c1 = opCase(false)
  const e2 = eachCase(true)
  const e1 = eachCase(false)
  opRun(c2)
  opRun(c1)
  eachRun(e2)
  eachRun(e1)
  const out: RecordedReading = { opTwo: [], opOne: [], opRatio: [], makeTwo: [], makeOne: [], eachTwo: [], eachFlat: [], eachRatio: [], watched: [], told: true }
  for (let r = 0; r < RUNS; r++) {
    const first = r % 2 === 0
    for (const two of first ? [true, false] : [false, true]) {
      gc()
      ;(two ? out.opTwo : out.opOne).push(opRun(two ? c2 : c1))
      gc()
      ;(two ? out.makeTwo : out.makeOne).push(makeRun(two ? c2 : c1, two))
      gc()
      ;(two ? out.eachTwo : out.eachFlat).push(eachRun(two ? e2 : e1))
    }
    out.opRatio.push(out.opTwo[r] / out.opOne[r])
    out.eachRatio.push(out.eachTwo[r] / out.eachFlat[r])
    out.watched.push(watchedRun())
  }
  // each write into p7 changes a kept row (n stays even or odd by turns, so
  // half the rows' writes go in or out of the view): the link is told at
  // least once for its making, and no more than once a write
  for (const c of [c2, c1]) if (c.calls() < 1 || c.calls() > 1 + c.writes) told = false
  out.told = told
  return out
}

function med(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2
}
