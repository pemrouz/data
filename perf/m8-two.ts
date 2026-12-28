// M8 gate: sources in two levels (data 5, D3; fero's data-store.6 and .7).
//
// "A source can hold rows in two levels, partition then row, and an
// operator can run inside one partition." D3 makes one store a source,
// keyed inside by one key a pair, with the partition index in the store,
// kept in the same step as the row on every write (STATUS.md, "fero's
// slice 4, part 2: sources in two levels, decided before the code", item
// 3 (a)). This gate reads it against the ways fero's E-55 claim 19 read
// on data before D3 (its bench/depth2.mjs), by that bench's method.
//
// The ways, each on data's real engine unless named plain:
//   flat      one source keyed `p/r` (no index)
//   flatidx   the same, and PA-17's index kept by the bench on every fold:
//             a Map from a partition to the Set of its row keys (the
//             bars' base)
//   d2data    one data source a partition (claim 19's depth 2 on today's
//             data)
//   d2plain   a plain two-level Map (partition, then row), data's
//             path-copy rule and no engine: the floor
//   rowtext   one source keyed by the row's text alone (`r`): its bytes
//             only, for the bytes a row of a pair key
//   two       D3's source of rows in two levels (from T2 on; absent on a
//             tree without kernel/grouped.ts)
// d2data and d2plain are the base's readings: on a tree with two they run
// only with M8_ALL=1.
//
// The grid is claim 19's: 10^3 rows at 1 and 100 rows a partition; 10^5
// and 10^6 rows at 1, 100 and 10,000. In each process, as E-55 reads it:
// the rows alone are made and measured; the store is built (the heap
// before and after, each after a full collection: its bytes, rows
// included); the fold, 1,000,000 records at 10^6 rows (200,000 below),
// E-54's mix (45 % field writes, 45 % row writes, 5 % adds, 5 % removes;
// an add joins a partition already there, so the partition count stays),
// one commit each, ns a record over one pass; a partition's first state,
// the median of 21 partitions drawn at random; and a row write, 100,000
// whole-row writes spread over the rows, the median of 5.
//
// The lines and their bars are the frame's (item 6, "Speed lines"), fixed
// before any code; each is judged on the median of every run, the lowest
// and the highest run given (E-55's one verdict rule):
//   1. the fold, ns a record, two over flatidx, at each cell: at most 1.10
//   2. bytes a partition, two less flatidx (their stores' bytes, over the
//      partitions), at each cell: at most 300 B
//   3. a 100-row partition's first state at 10^6 rows (get(), and a
//      link's first call): at most 0.74 ms
//   4. a row write, two over flat, at each cell: at most 1.2 (the absolute
//      ns recorded, not judged)
//   5. a record's key in JSON over flat's `p/r`: at most 8 B more, counted
//   6. 10,000 partitions each with a link, writes spread over 10^5 rows,
//      over none: at most 1.3, by m6's method (perf/m8-two-way.ts,
//      linksReading); and by count, a write tells its partition's links
//      once and no other partition's
//   7. the partition nodes a commit settles: by count, exactly those of the
//      partitions it touched (read on a filter at every partition, with no
//      link: a link makes no partition node)
// Recorded, not judged: the build of each store
// (a source of two levels made of 10^6 rows among them), the bytes a row of
// each store over the rows alone, and two's bytes a row over rowtext's;
// and, in a process of their own (perf/m8-two-way.ts, recordedReading), a
// filter at a partition over the same on a depth-1 source of its rows, a
// view's each() over every row over flat's, and bytes a watched partition.
//
// Decided (the frame leaves these open; fixed here, before any kernel
// code, in the commit that reads the base):
// - each way and cell in a fresh Node process (as E-55 ran them), with
//   `--max-old-space-size=8192` (one data source a partition at 10^6 rows
//   holds about 2 GB); 3 runs a gate run (M8_RUNS sets it), each run every
//   cell, the cells taking turns and the ways in an order turned by one
//   each run;
// - the row write takes live rows only: E-55's comment says "a live row",
//   but its code could take a row the fold removed, which writes an add;
// - a partition's first state at the base is E-55's walk for each way (its
//   rows counted: flat walks every row, flatidx goes by its index, d2data
//   walks its partition's source, d2plain its Map); for d2data and two the
//   root lens's get() of the partition too, the bar's form (two from T2;
//   its link's first call from T3);
// - a record's key is counted as E-55 counts it: the JSON of a lane record
//   keyed [p, r, 'n'] over one keyed ['p/r', 'n'].
//
// Readings: STATUS.md, "fero's slice 4, part 2: sources in two levels, T1
// to T4": the base's in its part decided before the code, the tip's in
// its part as built.
//
// Run: node --experimental-strip-types --no-warnings --expose-gc perf/m8-two.ts
//   (M8_ONLY=<rows>/<rows a partition> reads one cell, for the speed work;
//   lines 6 and 7 then run only with M8_LINKS=1, the recorded row only
//   with M8_REC=1)

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import type { LinksReading, RecordedReading } from './m8-two-way.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const HAS_TWO = existsSync(path.join(ROOT, 'kernel', 'grouped.ts'))

const CELLS: readonly (readonly [number, number])[] = [
  [1_000, 1],
  [1_000, 100],
  [100_000, 1],
  [100_000, 100],
  [100_000, 10_000],
  [1_000_000, 1],
  [1_000_000, 100],
  [1_000_000, 10_000],
]
const FOLD_BAR = 1.1
const BYTES_BAR = 300
const FIRST_BAR = 0.74
const WRITE_BAR = 1.2
const KEY_BAR = 8
const LINKS_BAR = 1.3

const med = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}
const r1 = (x: number): number => Math.round(x * 10) / 10
const r3 = (x: number): number => Math.round(x * 1000) / 1000

// ── one way at one cell, in a process of its own ─────────────────────────────

interface Reading {
  way: string
  rows: number
  rpp: number
  partitions: number
  buildMs: number
  storeBytes: number
  rowsBytes: number
  foldNs: number | null
  records: number
  walkMs: number | null // E-55's walk of a partition's rows
  getMs: number | null // the root lens's get() of a partition
  linkMs: number | null // a partition link's first call (from T3)
  writeNs: number | null
  keyExtra: number
}

async function child(way: string, N: number, P: number): Promise<void> {
  const g = (globalThis as { gc?: () => void }).gc
  if (g === undefined) throw new Error('m8-two: run with --expose-gc')
  const gc = (): void => {
    g()
    g()
  }
  const heap = (): number => process.memoryUsage().heapUsed
  const now = (): bigint => process.hrtime.bigint()
  const { Runtime } = await import('../kernel/runtime.ts')
  const { SourceNode } = await import('../kernel/node.ts')
  const { handleFor } = await import('../api/index.ts')

  const parts = Math.ceil(N / P)
  const row = (i: number, s: number) => ({ name: 'user-' + i, email: 'u' + i + '.example.com', region: 'r' + (i % 16), n: s, active: (i & 1) === 0 })
  const pOf = (i: number): string => 'p' + Math.floor((i % N) / P)
  const rOf = (i: number): string => 'm' + i
  // E-54's generator (an LCG)
  let seedState = 19
  const rng = (): number => {
    seedState = (Math.imul(seedState, 1103515245) + 12345) & 0x7fffffff
    return seedState
  }

  // the rows alone
  gc()
  const h00 = heap()
  // held from outside, so no compile of the loop can drop the rows (one
  // that kept them in a local only measured 33 KB for 10^6 rows)
  const held = globalThis as { __rows?: unknown[] | null }
  held.__rows = new Array(N)
  for (let i = 0; i < N; i++) held.__rows[i] = row(i, 0)
  gc()
  const rowsBytes = heap() - h00
  held.__rows = null
  gc()

  const rt = new Runtime()
  const EMPTY: readonly string[] = Object.freeze([])
  const ONE: readonly string[] = Object.freeze(['n'])
  let fold: (x: any[]) => void = () => {}
  let walk: ((p: string) => number) | null = null
  let get: ((p: string) => number) | null = null
  let link: ((p: string) => number) | null = null

  const h0 = heap()
  const t0 = performance.now()
  if (way === 'flat' || way === 'flatidx' || way === 'rowtext') {
    const o: Record<string, unknown> = {}
    const idx = way === 'flatidx' ? new Map<string, Set<string>>() : null
    for (let i = 0; i < N; i++) {
      const p = pOf(i)
      const r = rOf(i)
      o[way === 'rowtext' ? r : p + '/' + r] = row(i, 0)
      if (idx !== null) {
        let s = idx.get(p)
        if (s === undefined) idx.set(p, (s = new Set()))
        s.add(r)
      }
    }
    const src = new SourceNode<any>(rt, o)
    src.promote()
    ;(globalThis as any).__keep = { src, idx }
    if (way === 'flat')
      fold = (x) => {
        const k = x[1] + '/' + x[2]
        if (x[0] === 2) src.remove(k)
        else src.write(k, x[3] === null ? EMPTY : ONE, x[4])
      }
    else if (way === 'flatidx')
      fold = (x) => {
        const k = x[1] + '/' + x[2]
        if (x[0] === 2) {
          src.remove(k)
          idx!.get(x[1])?.delete(x[2])
        } else {
          if (x[0] === 1) idx!.get(x[1])!.add(x[2])
          src.write(k, x[3] === null ? EMPTY : ONE, x[4])
        }
      }
    if (way === 'flat')
      walk = (p) => {
        // no index: a walk of every row
        let n = 0
        const pre = p + '/'
        src.each((k) => {
          if ((k as string).startsWith(pre)) n++
        })
        return n
      }
    else if (way === 'flatidx')
      walk = (p) => {
        let n = 0
        for (const rk of idx!.get(p)!) if (src.get(p + '/' + rk) !== undefined) n++
        return n
      }
  } else if (way === 'd2data') {
    const m = new Map<string, Record<string, unknown>>()
    for (let i = 0; i < N; i++) {
      const p = pOf(i)
      let o = m.get(p)
      if (o === undefined) m.set(p, (o = {}))
      o[rOf(i)] = row(i, 0)
    }
    const st = new Map<string, InstanceType<typeof SourceNode<any>>>()
    for (const [p, o] of m) {
      const s = new SourceNode<any>(rt, o)
      s.promote()
      st.set(p, s)
    }
    ;(globalThis as any).__keep = st
    fold = (x) => {
      const s = st.get(x[1])!
      if (x[0] === 2) s.remove(x[2])
      else s.write(x[2], x[3] === null ? EMPTY : ONE, x[4])
    }
    walk = (p) => {
      let n = 0
      st.get(p)!.each(() => n++)
      return n
    }
    get = (p) => Object.keys(handleFor(st.get(p)!).get() as object).length
  } else if (way === 'd2plain') {
    const st = new Map<string, Map<string, any>>()
    for (let i = 0; i < N; i++) {
      const p = pOf(i)
      let m = st.get(p)
      if (m === undefined) st.set(p, (m = new Map()))
      m.set(rOf(i), row(i, 0))
    }
    ;(globalThis as any).__keep = st
    fold = (x) => {
      const m = st.get(x[1])!
      if (x[0] === 2) m.delete(x[2])
      else if (x[3] === null) m.set(x[2], x[4])
      else {
        const c = { ...m.get(x[2]) }
        c.n = x[4]
        m.set(x[2], c)
      }
    }
    walk = (p) => {
      let n = 0
      for (const _ of st.get(p)!.values()) n++
      return n
    }
  } else if (way === 'two') {
    const { twoWay } = await import('./m8-two-way.ts')
    const w = twoWay(rt, N, pOf, rOf, row)
    ;(globalThis as any).__keep = w
    fold = w.fold
    walk = w.walk
    get = w.get
    link = w.link
  } else throw new Error(`m8-two: no way ${way}`)
  const buildMs = performance.now() - t0
  gc()
  const storeBytes = heap() - h0

  // the fold (no fold for rowtext: its bytes only)
  let foldNs: number | null = null
  const H = Math.min(1_000_000, Math.max(200_000, N))
  const live = new Int32Array(N + H)
  for (let i = 0; i < N; i++) live[i] = i
  let nl = N
  if (way !== 'rowtext') {
    let next = N
    const recs: any[][] = new Array(H)
    for (let i = 0; i < H; i++) {
      const m = rng() % 100
      if (m < 45) {
        const j = live[rng() % nl]
        recs[i] = [0, pOf(j), rOf(j), 'n', i]
      } else if (m < 90) {
        const j = live[rng() % nl]
        recs[i] = [0, pOf(j), rOf(j), null, row(j, i)]
      } else if (m < 95) {
        const j = next++
        live[nl++] = j
        recs[i] = [1, pOf(j), rOf(j), null, row(j, i)]
      } else {
        const x = rng() % nl
        const j = live[x]
        live[x] = live[--nl]
        recs[i] = [2, pOf(j), rOf(j)]
      }
    }
    gc()
    const tf = now()
    for (let i = 0; i < H; i++) fold(recs[i])
    foldNs = r1(Number(now() - tf) / H)
  }

  // a partition's first state
  const timed = (fn: ((p: string) => number) | null): number | null => {
    if (fn === null) return null
    const ms: number[] = []
    for (let i = 0; i < 21; i++) {
      const p = 'p' + (rng() % parts)
      const t = now()
      fn(p)
      ms.push(Number(now() - t) / 1e6)
    }
    return r3(med(ms))
  }
  const walkMs = timed(walk)
  const getMs = timed(get)
  const linkMs = timed(link)

  // a row write: whole rows, live rows only, spread over them
  let writeNs: number | null = null
  if (way !== 'rowtext') {
    const W = 100_000
    const wr: number[] = []
    for (let rep = 0; rep < 5; rep++) {
      gc()
      const t = now()
      for (let i = 0; i < W; i++) {
        const j = live[(i * 7919) % nl]
        fold([0, pOf(j), rOf(j), null, row(j, rep * W + i)])
      }
      wr.push(Number(now() - t) / W)
    }
    writeNs = r1(med(wr))
  }

  // a record's key in JSON: [p, r, 'n'] over ['p/r', 'n']
  const sp = 'p' + Math.floor(N / 2 / P)
  const sr = 'm' + Math.floor(N / 2)
  const keyExtra = JSON.stringify([0, [sp, sr, 'n'], 5]).length - JSON.stringify([0, [sp + '/' + sr, 'n'], 5]).length

  const out: Reading = { way, rows: N, rpp: P, partitions: parts, buildMs: Math.round(buildMs), storeBytes, rowsBytes, foldNs, records: H, walkMs, getMs, linkMs, writeNs, keyExtra }
  console.log(JSON.stringify(out))
}

// ── the gate ─────────────────────────────────────────────────────────────────

function runChild(way: string, N: number, P: number): Reading {
  const out = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--no-warnings', '--expose-gc', '--max-old-space-size=8192', fileURLToPath(import.meta.url), '--child', way, String(N), String(P)],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 20 },
  )
  if (out.status !== 0) throw new Error(`m8-two: ${way} at ${N}/${P} failed:\n${out.stderr}`)
  return JSON.parse(out.stdout.trim().split('\n').pop() as string) as Reading
}

const span = (xs: number[], d = 1): string => {
  const f = (x: number) => (d === 3 ? x.toFixed(3) : d === 2 ? x.toFixed(2) : x.toFixed(1))
  return `${f(med(xs))} (${f(Math.min(...xs))} to ${f(Math.max(...xs))})`
}

async function gate(): Promise<boolean> {
  const RUNS = Number(process.env.M8_RUNS ?? 3)
  const only = process.env.M8_ONLY
  const cells = only === undefined ? CELLS : CELLS.filter(([n, p]) => `${n}/${p}` === only)
  if (cells.length === 0) throw new Error(`m8-two: no cell ${only}`)
  // a data source a partition and the plain floor are the base's readings:
  // on a tree with two, read again only with M8_ALL=1
  const all = !HAS_TWO || process.env.M8_ALL === '1'
  const ways = ['flat', 'flatidx', ...(all ? ['d2data', 'd2plain'] : []), 'rowtext', ...(HAS_TWO ? ['two'] : [])]
  const got = new Map<string, Reading[]>() // `${way} ${rows}/${rpp}` → its runs
  for (let run = 0; run < RUNS; run++) {
    for (const [N, P] of cells) {
      for (let i = 0; i < ways.length; i++) {
        const way = ways[(i + run) % ways.length]
        const r = runChild(way, N, P)
        console.log(`m8-two: run ${run + 1} ${JSON.stringify(r)}`)
        const k = `${way} ${N}/${P}`
        ;(got.get(k) ?? got.set(k, []).get(k)!).push(r)
      }
    }
  }
  const of = (way: string, N: number, P: number): Reading[] => got.get(`${way} ${N}/${P}`) ?? []
  const nums = (rs: Reading[], f: (r: Reading) => number | null): number[] => rs.map(f).filter((x): x is number => x !== null)
  let ok = true
  const judge = (line: string, value: string, pass: boolean): void => {
    console.log(`m8-two: ${line}: ${value}: ${pass ? 'PASS' : 'FAIL'}`)
    if (!pass) ok = false
  }
  console.log(`m8-two: ${RUNS} run(s); the median of the runs, the lowest and the highest in brackets`)
  for (const [N, P] of cells) {
    const cell = `${N} rows, ${P} a partition (${Math.ceil(N / P)} partitions)`
    for (const way of ways) {
      const rs = of(way, N, P)
      const fold = nums(rs, (r) => r.foldNs)
      const write = nums(rs, (r) => r.writeNs)
      const walk = nums(rs, (r) => r.walkMs)
      const get = nums(rs, (r) => r.getMs)
      const perRow = rs.map((r) => (r.storeBytes - r.rowsBytes) / N)
      const build = rs.map((r) => r.buildMs)
      console.log(
        `m8-two: ${cell}, ${way.padEnd(7)}: fold ${fold.length > 0 ? span(fold) : '-'} ns a record; row write ${write.length > 0 ? span(write) : '-'} ns; ` +
          `first state walk ${walk.length > 0 ? span(walk, 3) : '-'} ms, get() ${get.length > 0 ? span(get, 3) : '-'} ms; ` +
          `store ${span(perRow)} B a row over the rows; build ${span(build, 1)} ms`,
      )
    }
    const base = of('flatidx', N, P)
    const flat = of('flat', N, P)
    const d2 = of('d2data', N, P)
    // a data source a partition, over flat with the index, run by run
    if (d2.length > 0) {
      const d2fold = d2.map((r, i) => (r.foldNs as number) / (base[i].foldNs as number))
      const d2bytes = d2.map((r, i) => (r.storeBytes - base[i].storeBytes) / r.partitions)
      const d2write = d2.map((r, i) => (r.writeNs as number) / (flat[i].writeNs as number))
      console.log(
        `m8-two: ${cell}, d2data over flatidx (recorded): fold ${span(d2fold, 2)}; bytes a partition ${span(d2bytes)}; row write over flat ${span(d2write, 2)}`,
      )
    }
    const rowtext = of('rowtext', N, P)
    const flatOverText = flat.map((r, i) => (r.storeBytes - rowtext[i].storeBytes) / N)
    console.log(`m8-two: ${cell}, flat's bytes a row over rowtext's (recorded): ${span(flatOverText)}`)
    if (!HAS_TWO) continue
    const two = of('two', N, P)
    judge(`${cell}: line 1, the fold, two over flatidx (≤ ${FOLD_BAR})`, span(two.map((r, i) => (r.foldNs as number) / (base[i].foldNs as number)), 3), med(two.map((r, i) => (r.foldNs as number) / (base[i].foldNs as number))) <= FOLD_BAR)
    const bytes = two.map((r, i) => (r.storeBytes - base[i].storeBytes) / r.partitions)
    judge(`${cell}: line 2, bytes a partition, two less flatidx (≤ ${BYTES_BAR} B)`, span(bytes), med(bytes) <= BYTES_BAR)
    const wr = two.map((r, i) => (r.writeNs as number) / (flat[i].writeNs as number))
    judge(`${cell}: line 4, a row write, two over flat (≤ ${WRITE_BAR}; ${span(nums(two, (r) => r.writeNs))} ns, recorded)`, span(wr, 3), med(wr) <= WRITE_BAR)
    const overText = two.map((r, i) => (r.storeBytes - rowtext[i].storeBytes) / N)
    console.log(`m8-two: ${cell}, two's bytes a row over rowtext's (recorded): ${span(overText)}`)
    if (N === 1_000_000 && P === 100) {
      const g = nums(two, (r) => r.getMs)
      judge(`line 3, a 100-row partition's first state at 10^6 rows, get() (≤ ${FIRST_BAR} ms)`, span(g, 3), g.length > 0 && med(g) <= FIRST_BAR)
      const l = nums(two, (r) => r.linkMs)
      if (l.length > 0) judge(`line 3, a 100-row partition's first state at 10^6 rows, a link's first call (≤ ${FIRST_BAR} ms)`, span(l, 3), med(l) <= FIRST_BAR)
    }
  }
  // lines 6 and 7: m6's method in a process of its own (perf/m8-two-way.ts)
  if (HAS_TWO && (only === undefined || process.env.M8_LINKS === '1')) {
    const out = spawnSync(
      process.execPath,
      ['--experimental-strip-types', '--no-warnings', '--expose-gc', '--max-old-space-size=8192', fileURLToPath(import.meta.url), '--links'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 20 },
    )
    if (out.status !== 0) throw new Error(`m8-two: the links' reading failed:\n${out.stderr}`)
    const l = JSON.parse(out.stdout.trim().split('\n').pop() as string) as LinksReading
    console.log(`m8-two: links ${JSON.stringify(l)}`)
    const f0 = (x: number) => x.toFixed(0)
    console.log(
      `m8-two: 10,000 partitions, 10^5 rows: ns a write with no link ${f0(med(l.ns0))} (${f0(Math.min(...l.ns0))} to ${f0(Math.max(...l.ns0))}; ${l.W0} writes a sample), ` +
        `with a link a partition ${f0(med(l.nsK))} (${f0(Math.min(...l.nsK))} to ${f0(Math.max(...l.nsK))}; ${l.WK} writes a sample); every run's ratio ${l.ratio.map(r3).join(', ')}`,
    )
    judge(`line 6, 10,000 partitions each with a link over none, ${l.ratio.length} runs (≤ ${LINKS_BAR})`, span(l.ratio, 3), med(l.ratio) <= LINKS_BAR)
    judge(`line 6, by count: each link called once at its making and once a write or a batch into its partition, never for another's (${l.writes} writes, ${l.batches} batches a case)`, l.toldOk ? 'exact' : l.toldBad, l.toldOk)
    const settledOk = l.settledWrites === l.settledDue && l.batchSettledOk
    judge(
      `line 7, by count: the partition nodes a commit settles are those of the partitions it touched (a filter at every partition, no link: ${l.opWrites} single writes, ${l.batches} batches a case)`,
      settledOk ? `exact (${l.settledWrites} settled over the single writes)` : l.batchBad || `${l.settledWrites} settled over the single writes, ${l.settledDue} due`,
      settledOk,
    )
    console.log(
      `m8-two: m6's own geometry, 10^5 one-row partitions, a link on every tenth (recorded, not judged): ns a write with no link ${f0(med(l.ns0b))} (${f0(Math.min(...l.ns0b))} to ${f0(Math.max(...l.ns0b))}), ` +
        `with 10,000 links ${f0(med(l.nsKb))} (${f0(Math.min(...l.nsKb))} to ${f0(Math.max(...l.nsKb))}); over none ${span(l.ratioB, 3)}`,
    )
  }
  // the frame's last speed row, recorded and not judged (perf/m8-two-way.ts)
  if (HAS_TWO && (only === undefined || process.env.M8_REC === '1')) {
    const out = spawnSync(
      process.execPath,
      ['--experimental-strip-types', '--no-warnings', '--expose-gc', '--max-old-space-size=8192', fileURLToPath(import.meta.url), '--recorded'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 20 },
    )
    if (out.status !== 0) throw new Error(`m8-two: the recorded reading failed:\n${out.stderr}`)
    const r = JSON.parse(out.stdout.trim().split('\n').pop() as string) as RecordedReading
    console.log(`m8-two: recorded ${JSON.stringify(r)}`)
    if (!r.told) throw new Error('m8-two: the recorded reading miscounted its links or its passes')
    console.log(
      `m8-two: recorded, not judged: a filter at a partition over the same on a depth-1 source of its 100 rows (10^5 rows, 1,000 partitions), ${r.opRatio.length} runs: ` +
        `ns a write ${span(r.opTwo)} against ${span(r.opOne)}, over it ${span(r.opRatio, 3)}; its making and its link's first call ${span(r.makeTwo, 3)} ms against ${span(r.makeOne, 3)} ms`,
    )
    console.log(
      `m8-two: recorded, not judged: each() of a view over every row, 10^5 rows in 1,000 partitions: ${span(r.eachTwo, 2)} ms a pass, flat's ${span(r.eachFlat, 2)} ms; over flat's ${span(r.eachRatio, 3)}`,
    )
    console.log(`m8-two: recorded, not judged: bytes a watched partition (a link on each of 10,000, 10^5 rows): ${span(r.watched)} B`)
  }
  const keys = [...got.values()].flat().map((r) => r.keyExtra)
  const most = Math.max(...keys)
  if (HAS_TWO) judge(`line 5, a record's key in JSON over flat's p/r (≤ ${KEY_BAR} B, counted)`, `+${most} B`, most <= KEY_BAR)
  else console.log(`m8-two: a record's key in JSON over flat's p/r (recorded): +${most} B`)
  if (!HAS_TWO) console.log('m8-two: no source of two levels on this tree (kernel/grouped.ts): the readings above are the base, recorded')
  return ok
}

const argv = process.argv.slice(2)
if (argv[0] === '--child') await child(argv[1], Number(argv[2]), Number(argv[3]))
else if (argv[0] === '--links') {
  const { linksReading } = await import('./m8-two-way.ts')
  console.log(JSON.stringify(await linksReading()))
}
else if (argv[0] === '--recorded') {
  const { recordedReading } = await import('./m8-two-way.ts')
  console.log(JSON.stringify(await recordedReading()))
}
else {
  const ok = await gate()
  console.log(`m8-two: ${ok ? 'PASS' : 'FAIL'}`)
  if (!ok) process.exit(1)
}
