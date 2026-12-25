// M7 gate: the lens's speed lines (data 5, D2; fero's data-lens.1).
//
// "The handle is the lens: each step down a path is a callable made on
// use, with at() and get(), and a parent keeps no child handle for its
// life." A step allocates and keeps nothing, so its cost is the step
// itself, and a reader of many keys holds nothing for them. Today's handle
// keeps every child it makes, in its parent's child map, for the source's
// life.
//
// The lines and their bars are the frame's (STATUS.md, "fero's slice 4,
// part 2: the lens, decided before the code", item 7, "Speed lines"),
// fixed from fero's design record (E-55, claims 1 to 3) before any code.
// B2 judged the first eight below; B3 adds the lines on connect and path
// links (9 to 11); B7 the line on DOM bindings (12).
//
//   1. bytes kept a key, 100,000 keys stepped and read, one deep
//      (`d[k].get()`) and two deep (`d[k].n.get()`): at most 16 B each
//      (the prototype 0 to 0.3; today's handle 318, and 990 to 1,333).
//   2. a step's share, one key again and again, at 10^3, 10^5 and 10^6
//      rows: at most 150 ns.
//   3. a step's share, keys spread, at 10^3 and 10^5 rows: at most 150 ns.
//   4. a step's share, keys spread, at 10^6 rows: recorded, not judged.
//   5. `d.at(k, 'n').get()` over the direct read, keys spread, at 10^3 and
//      10^5 rows: at most 300 ns (10^6 recorded).
//   6. a kept lens's `get()` over the direct read: at most 200 ns, at each
//      size; its `set(v)` over the direct write: at most 200 ns, at 10^3
//      and 10^5 rows (10^6 recorded).
//   7. a write through two steps (`d[k].n.set(v)`, keys spread) over the
//      direct write: at most +1.0 µs, at each size.
//   8. a write through a kept lens over the direct write, at 10^3 and 10^5
//      rows: at most +0.3 µs (10^6 recorded: the record's edge).
//   9. `connect(fn)` on a root: a commit's delivery within 1.10 times part
//      1's `sink(fn)`, the same code (over no listener: recorded).
//  10. a link at a path: a commit that changes its row, at most 198 ns over
//      D1's reader of that key, with `c` made only when read.
//  11. 10,000 path links on 100,000 rows over none: at most 1.3 (m6's bar,
//      on the lens form).
//  12. (B7) 10,000 DOM bindings on paths of 100,000 rows over none: at most
//      1.3 (today about 1,950: D1's review).
//
// Method (E-55's bench/step.mjs, as the frame names it): the rows are
// E-05's small row (m6's), keys k0 to k(N-1), one object-born source a
// size on a runtime of its own, promoted. Keys spread: the j-th operation
// takes row (j × 7919) mod N; one key: the middle row, every time. 200,000
// operations a way, the median of 5 rounds, the ways taking turns in each
// round (each round starts one way later, so drift meets each alike), a
// full GC before every sample. A step's share is (two steps and a read,
// less the direct read) / 2. The direct read is the source node's get(k)
// and the field read, with no handle: `src.get(k).n`; the direct write
// the node's write the verb turns into: `src.write(k, ['n'], v)`. Every
// write is a commit of its own and writes a value never written before
// (each way counts up from its own start, a small integer), so each
// changes its row. Each
// difference is of the ways' medians. The bytes line: for each way a
// fresh source of 100,000 rows, every row handed out (frozen) before, a
// full GC, each key stepped and read once, a full GC, the heap's growth
// over 100,000. A lens way steps every key from one root lens, made before
// the first GC (B2 made this stricter: the first form made a root lens a
// key, so a step that kept its child on its parent showed nothing).
//
// Decided (the frame leaves these open; fixed here, before any lens code
// ran, in the commit that reads today's handle, B1):
// - a full GC before every sample, not only before every round;
// - every way warmed first with one sample of 20,000 operations;
// - line 6's set(v) and line 8 are one measure (a kept lens's write over
//   the direct write), each judged against its own bar at 10^3 and 10^5;
//   line 6's get() is judged at all three sizes;
// - line 7 is timed with keys spread, and judged at all three sizes;
// - line 5 at 10^6 rows is recorded, as line 4 is;
// - the rows are handed out before the bytes line runs, so a read freezes
//   nothing there and the growth is the steps' alone.
//
// Decided in B3, with lines 9 to 11 (their method unchanged since their
// first run):
// - lines 9 and 10 at 10^3 and 10^5 rows, judged at both, each way a
//   source and a runtime of its own, by the method above: the direct write
//   to one row, again and again (each write a commit that changes the row,
//   so every listener is told), 200,000 writes a way, the median of 5
//   rounds, the ways taking turns, a full GC before every sample;
// - line 9 is the ratio of the two ways' medians, each a write and its
//   delivery; part 1's sink(fn) is today's handle's `s.sink(fn)`;
// - line 10's link is at the row (`lensOf(src)[k].connect(fn)`), D1's
//   reader m6's form on the same row (`get(k).connect({}, fn, { clone:
//   false, initial: false })`);
// - every listener's function counts its calls; it reads only c.first,
//   to leave out the first call at the attach (D1's reader, made with
//   initial: false, has none), and never its value; a count that is not
//   the writes made fails the gate;
// - on a tree with no lens the section reads the ways of today's code
//   alone (no listener, sink(fn), D1's reader), recorded;
// - line 11 by m6's method (its sampling, 9 runs, the median of the runs'
//   ratios) with K = 0 and K = 10,000 only, the links
//   `lensOf(src)[k].connect(fn)`, the writes `L[k].n.set(v)` from one root
//   lens, every row in turn; the calls counted as m6 counts deliveries.
//
// Decided in B7, with line 12, before the change it reads (its first run
// read today's bindings, effects on the whole source):
// - line 12 by line 11's method (m6's), with K = 0 and K = 10,000, each on
//   a source and a runtime of its own: K bindings `text(L[k].n, fn)` on K
//   evenly spaced rows, mounted in one render() under render's mock DOM
//   (render/mock-dom.ts: Node has no DOM), K = 0 an empty mount; the writes
//   `L[k].n.set(v)` from one root lens, every row in turn, so every write
//   to a bound row changes the value it shows;
// - fn counts its calls and gives its value back; the mount's calls are
//   not counted; each write to a bound row must call it once and no write
//   another, and after the runs every bound text must read its row's n:
//   a count or a text that is not so fails the gate (on today's code the
//   count fails: each write calls every binding);
// - `M7_ONLY=12` reads line 12 alone, for the speed work: never a gate
//   run.
//
// Today's handle, read by the same method (`M7_HANDLE=1`, and always on a
// tree with no api/lens.ts): its steps are property steps (`d[k].n[value]`)
// and its key verb (`d.get(k).get('n')[value]`), its kept verb a kept
// child's `[value]` and `update(v)`, its write `d[k].n.update(v)`. Its
// child map is warm after the first sample: from then on its steps are
// map lookups. Recorded, never judged.
//
// Readings: STATUS.md, "fero's slice 4, part 2: the lens, B1" (today's
// handle) and "B2" (the lens). At B2, three runs at 10^5 rows miss two
// lines, after the speed work that section gives: at(k, 'n').get() (344
// to 381 against 300) and a kept lens's set(v) (196 to 254 against 200).
// Lines 3 and 4 (137 to 183 against 150) and line 8 (208 to 400 against
// 300) sit at their bars at 10^5 and missed now and then in later runs on
// a busier box. At B3 ("B3 and B4: m7's speed work"), five runs after
// its speed work (a short path for get() and set(v), and a source's
// settle that no longer clears its Map): lines 6's set(v) and 8 pass in
// every run (0 to 124 at 10^5); line 5 at 10^5 misses in every run (359
// to 460), lines 3 and 4 at 10^5 (147 to 174), line 10 (156 to 389 at
// 10^3, up to 343 at 10^5) and line 11 (1.294 to 1.446) in four of
// five, and line 9 at 10^5 in one (1.860; 0.850 to 1.037 in the others).
// The bars stay; a looser bar is the owner's. Until then m7 is not part
// of `npm run perf`, and exits 1 on such a run.
//
// Run: node --experimental-strip-types --no-warnings --expose-gc perf/m7-lens.ts

import { existsSync } from 'node:fs'
import { installMockDom } from '../render/mock-dom.ts'

const { $, Runtime, node, value, render, el, text } = await import('../api/index.ts')
const { handOut } = await import('../kernel/node.ts')
// B2's lens, not exported from any entry; absent before B2
const LENS_FILE = new URL('../api/lens.ts', import.meta.url)
const lensMod: any = existsSync(LENS_FILE) ? await import(LENS_FILE.href) : null
const HANDLE = lensMod === null || process.env.M7_HANDLE === '1'
// Since the switch (B6) the api gives lenses, and today's handle is the
// test side's model (conformance/model/handle.ts: the handle's code as it
// was), made over the same node; on a tree before the switch the api's
// own. Its ways here, and part 1's sink(fn) and D1's reader below, are
// that handle.
const MODEL_FILE = new URL('../conformance/model/handle.ts', import.meta.url)
const model: any = existsSync(MODEL_FILE) ? await import(MODEL_FILE.href) : null
const handleOf = (s: any): any => (model === null ? s : model.handleFor(s[node]))

declare const global: any
if (typeof global.gc !== 'function') {
  console.error('m7-lens: run with --expose-gc')
  process.exit(1)
}
const gc = () => {
  global.gc()
  global.gc()
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

// line 12 alone (the speed work's reading; never a gate run)
const ONLY12 = process.env.M7_ONLY === '12'
const OPS = 200_000
const WARM = 20_000
const ROUNDS = 5
const SIZES = [1_000, 100_000, 1_000_000]
const BYTES_N = 100_000
const PN: readonly string[] = Object.freeze(['n'])

// E-05's small row, as m6 and E-55's seedRows make it
const row = (i: number) => ({ name: 'user-' + i, email: 'u' + i + '.example.com', region: 'r' + (i % 16), room: i % 100, n: i, active: (i & 1) === 0, tags: ['a', 'b'] })
const keysOf = (N: number): string[] => {
  const ks: string[] = []
  for (let i = 0; i < N; i++) ks.push('k' + i)
  return ks
}
const seed = (keys: string[]): Record<string, unknown> => {
  const o: Record<string, unknown> = {}
  for (let i = 0; i < keys.length; i++) o[keys[i]] = row(i)
  return o
}
const sourceOf = (keys: string[]) => {
  const s = $(seed(keys), { runtime: new Runtime() })
  s.promote()
  return s
}

let sink = 0 // every read lands here, so no loop is dead code

type Way = { name: string; run: (ops: number) => number } // ns an operation
const t = () => process.hrtime.bigint()
const per = (t0: bigint, ops: number) => Number(process.hrtime.bigint() - t0) / ops

function waysAt(N: number): { ways: Way[]; s: any } {
  const keys = keysOf(N)
  const s = sourceOf(keys)
  const lensS = s
  const src = s[node]
  const SK: string[] = new Array(OPS)
  for (let j = 0; j < OPS; j++) SK[j] = keys[(j * 7919) % N]
  const k1 = keys[N >> 1]
  // each write way counts up from its own start, w × 10^8: every value a
  // small integer (under 2^30), so a write never turns the row's field into
  // a boxed number (a trial run that counted up from 10^9 did)
  let w = 0
  const counter = () => {
    if (++w > 10) throw new Error("m7: more than ten write ways leave the small integers")
    return 1e8 * w
  }
  const ways: Way[] = []
  const add = (name: string, run: (ops: number) => number) => ways.push({ name, run })

  // the direct calls every verb turns into
  add('direct read, one key', (ops) => {
    let acc = 0
    const t0 = t()
    for (let j = 0; j < ops; j++) acc += src.get(k1).n
    const ns = per(t0, ops)
    sink += acc
    return ns
  })
  add('direct read, keys spread', (ops) => {
    let acc = 0
    const t0 = t()
    for (let j = 0; j < ops; j++) acc += src.get(SK[j]).n
    const ns = per(t0, ops)
    sink += acc
    return ns
  })
  let vd1 = counter()
  add('direct write, one key', (ops) => {
    const t0 = t()
    for (let j = 0; j < ops; j++) src.write(k1, PN, ++vd1)
    return per(t0, ops)
  })
  let vds = counter()
  add('direct write, keys spread', (ops) => {
    const t0 = t()
    for (let j = 0; j < ops; j++) src.write(SK[j], PN, ++vds)
    return per(t0, ops)
  })

  if (HANDLE) {
    // today's handle
    const s = handleOf(lensS)
    add('handle: two steps and [value], one key', (ops) => {
      let acc = 0
      const t0 = t()
      for (let j = 0; j < ops; j++) acc += s[k1].n[value]
      const ns = per(t0, ops)
      sink += acc
      return ns
    })
    add('handle: two steps and [value], keys spread', (ops) => {
      let acc = 0
      const t0 = t()
      for (let j = 0; j < ops; j++) acc += s[SK[j]].n[value]
      const ns = per(t0, ops)
      sink += acc
      return ns
    })
    add("handle: get(k).get('n')[value], keys spread", (ops) => {
      let acc = 0
      const t0 = t()
      for (let j = 0; j < ops; j++) acc += s.get(SK[j]).get('n')[value]
      const ns = per(t0, ops)
      sink += acc
      return ns
    })
    const H = s[k1].n
    add('handle: a kept child, [value]', (ops) => {
      let acc = 0
      const t0 = t()
      for (let j = 0; j < ops; j++) acc += H[value]
      const ns = per(t0, ops)
      sink += acc
      return ns
    })
    let vh1 = counter()
    add('handle: a kept child, update(v)', (ops) => {
      const t0 = t()
      for (let j = 0; j < ops; j++) H.update(++vh1)
      return per(t0, ops)
    })
    let vhs = counter()
    add('handle: two steps and update(v), keys spread', (ops) => {
      const t0 = t()
      for (let j = 0; j < ops; j++) s[SK[j]].n.update(++vhs)
      return per(t0, ops)
    })
  }

  if (lensMod !== null) {
    const L = lensMod.lensOf(src)
    add('lens: two steps and get(), one key', (ops) => {
      let acc = 0
      const t0 = t()
      for (let j = 0; j < ops; j++) acc += L[k1].n.get()
      const ns = per(t0, ops)
      sink += acc
      return ns
    })
    add('lens: two steps and get(), keys spread', (ops) => {
      let acc = 0
      const t0 = t()
      for (let j = 0; j < ops; j++) acc += L[SK[j]].n.get()
      const ns = per(t0, ops)
      sink += acc
      return ns
    })
    add("lens: at(k, 'n').get(), keys spread", (ops) => {
      let acc = 0
      const t0 = t()
      for (let j = 0; j < ops; j++) acc += L.at(SK[j], 'n').get()
      const ns = per(t0, ops)
      sink += acc
      return ns
    })
    const KL = L[k1].n
    add('lens: a kept lens, get()', (ops) => {
      let acc = 0
      const t0 = t()
      for (let j = 0; j < ops; j++) acc += KL.get()
      const ns = per(t0, ops)
      sink += acc
      return ns
    })
    let vl1 = counter()
    add('lens: a kept lens, set(v)', (ops) => {
      const t0 = t()
      for (let j = 0; j < ops; j++) KL.set(++vl1)
      return per(t0, ops)
    })
    let vls = counter()
    add('lens: two steps and set(v), keys spread', (ops) => {
      const t0 = t()
      for (let j = 0; j < ops; j++) L[SK[j]].n.set(++vls)
      return per(t0, ops)
    })
  }
  return { ways, s }
}

// ── timed ─────────────────────────────────────────────────────────────────────

type Reading = Map<string, number[]> // way → ns a round
const readings = new Map<number, Reading>()
for (const N of ONLY12 ? [] : SIZES) {
  let { ways, s } = waysAt(N)
  for (const w of ways) w.run(WARM)
  const r: Reading = new Map(ways.map((w) => [w.name, []]))
  for (let round = 0; round < ROUNDS; round++) {
    for (let j = 0; j < ways.length; j++) {
      const w = ways[(j + round) % ways.length]
      gc()
      r.get(w.name)!.push(w.run(OPS))
    }
  }
  readings.set(N, r)
  // the source and its ways go before the next size is made
  ways = []
  s = null
  gc()
}

// ── bytes kept a key ──────────────────────────────────────────────────────────

const bkeys = keysOf(BYTES_N)
// make(s) gives the way's read of one key; a lens way keeps one root lens
// for all the keys, as a reader of many keys does (a step that kept its
// child on the lens it was read from would show here)
function keptBytes(make: (s: any) => (k: string) => number): number {
  const s = sourceOf(bkeys)
  s[node].each((_k: unknown, r: unknown) => handOut(r))
  const read = make(s)
  let acc = 0
  gc()
  const h0 = process.memoryUsage().heapUsed
  for (let i = 0; i < BYTES_N; i++) acc += read(bkeys[i])
  gc()
  const h1 = process.memoryUsage().heapUsed
  sink += acc + (s[node].rowCount() > 0 ? 0 : 1) // s lives past h1
  return (h1 - h0) / BYTES_N
}
const bytes: { name: string; b: number; judged: boolean }[] = []
if (!ONLY12) bytes.push({ name: 'direct: src.get(k), one deep', b: keptBytes((s) => (k) => (s[node].get(k) === undefined ? 0 : 1)), judged: false })
if (HANDLE && !ONLY12) {
  bytes.push({ name: 'handle: d[k][value], one deep', b: keptBytes((s) => { const h = handleOf(s); return (k) => (h[k][value] === undefined ? 0 : 1) }), judged: false })
  bytes.push({ name: 'handle: d[k].n[value], two deep', b: keptBytes((s) => { const h = handleOf(s); return (k) => h[k].n[value] }), judged: false })
}
if (lensMod !== null && !ONLY12) {
  const lensRead = (deep: boolean) => (s: any) => {
    const L = lensMod.lensOf(s[node])
    return deep ? (k: string) => L[k].n.get() : (k: string) => (L[k].get() === undefined ? 0 : 1)
  }
  bytes.push({ name: 'lens: d[k].get(), one deep', b: keptBytes(lensRead(false)), judged: true })
  bytes.push({ name: 'lens: d[k].n.get(), two deep', b: keptBytes(lensRead(true)), judged: true })
}

// ── links (B3): lines 9 to 11 ─────────────────────────────────────────────────

// Lines 9 and 10, by the method above: at 10^3 and 10^5 rows, each way a
// source and a runtime of its own, the direct write to one row (each write
// a commit that changes the row, so every listener is told), 200,000
// writes a way, the median of 5 rounds, the ways taking turns, a full GC
// before every sample. Each listener counts its calls, and a way whose
// count is not its writes fails the gate.
const LINK_SIZES = [1_000, 100_000]
type LinkWay = Way & { told: () => number; written: () => number }
const linkReadings = new Map<number, Reading>()
{
  // with no lens (a tree before B2), the three ways of today's code only
  for (const N of ONLY12 ? [] : LINK_SIZES) {
    const keys = keysOf(N)
    const k1 = keys[N >> 1]
    const ways: LinkWay[] = []
    let w = 0
    // listen(s, tell): the way's listener on its source s, calling tell()
    // once a commit it is told of (its first call, at the attach, is not)
    const way = (name: string, listen: (s: any, tell: () => void) => void) => {
      const s = sourceOf(keys)
      const src = s[node]
      let told = 0
      let written = 0
      let v = 1e8 * ++w
      const none = name.endsWith('no listener')
      listen(s, () => {
        told++
      })
      ways.push({
        name,
        run: (ops) => {
          const t0 = t()
          for (let j = 0; j < ops; j++) src.write(k1, PN, ++v)
          const ns = per(t0, ops)
          written += ops
          return ns
        },
        told: () => (none ? written : told),
        written: () => written,
      })
    }
    way('write, one key, no listener', () => {})
    way("write, one key, part 1's sink(fn) on the root", (s, tell) =>
      handleOf(s).sink((_v: unknown, c: any) => {
        if (!c.first) tell()
      }),
    )
    if (lensMod !== null)
      way('write, one key, the lens: connect(fn) on the root', (s, tell) =>
        lensMod.lensOf(s[node]).connect((_v: unknown, c: any) => {
          if (!c.first) tell()
        }),
      )
    // m6's form: get(k).connect({}, fn, { clone: false, initial: false })
    way("write, one key, D1's reader of the row", (s, tell) => handleOf(s).get(k1).connect({}, tell, { clone: false, initial: false }))
    if (lensMod !== null)
      way('write, one key, the lens: a link at the row', (s, tell) =>
        lensMod.lensOf(s[node])[k1].connect((_v: unknown, c: any) => {
          if (!c.first) tell()
        }),
      )
    for (const x of ways) x.run(WARM)
    const r: Reading = new Map(ways.map((x) => [x.name, []]))
    for (let round = 0; round < ROUNDS; round++) {
      for (let j = 0; j < ways.length; j++) {
        const x = ways[(j + round) % ways.length]
        gc()
        r.get(x.name)!.push(x.run(OPS))
      }
    }
    for (const x of ways)
      if (x.told() !== x.written()) {
        console.error(`m7: ${x.name} at ${N} rows: ${x.told()} calls for ${x.written()} writes`)
        process.exit(1)
      }
    linkReadings.set(N, r)
    ways.length = 0
    gc()
  }
}

// Line 11, by m6's method (perf/m6-paths.ts) on the lens form: 100,000
// rows, K path links on K evenly spaced rows, each
// `lensOf(src)[k].connect(fn)`, and writes over every row in turn, each
// `L[k].n.set(v)` from one root lens; K = 0 and K = 10,000, each on a
// source and a runtime of its own; every K warmed (100 ms of writes),
// each K's sample size fixed once from a timed probe of 50 ms or more, at
// about 100 ms of writes (at least 1,000, at most 100,000, a whole number
// of link spacings); 9 runs, a run one sample of each K, the Ks taking
// turns, a full GC before each sample; K = 10,000 over K = 0, the median
// of the runs' ratios, at most 1.3. Each write to a row with a link calls
// it once, and no write calls another: counted.
const PL_N = 100_000
const PL_RUNS = 9
type PlCase = { K: number; spacing: number; unit: number; L: any; told: number; cursor: number; written: number; v: number; W: number; ns: number[] }
const plKeys = keysOf(PL_N)
const plCases: PlCase[] = []
const plRatio: number[] = []
if (lensMod !== null && !ONLY12) {
  const plMake = (K: number): PlCase => {
    const s = sourceOf(plKeys)
    const L = lensMod.lensOf(s[node])
    const c: PlCase = { K, spacing: K === 0 ? PL_N : PL_N / K, unit: K === 0 ? 1 : PL_N / K, L, told: 0, cursor: 0, written: 0, v: 1e8, W: 0, ns: [] }
    const fn = (_v: unknown, x: any) => {
      if (!x.first) c.told++
    }
    for (let j = 0; j < K; j++) L[plKeys[j * c.spacing]].connect(fn)
    return c
  }
  const plWrites = (c: PlCase, n: number): number => {
    const L = c.L
    let i = c.cursor
    let v = c.v
    const t0 = t()
    for (let x = 0; x < n; x++) {
      L[plKeys[i]].n.set(++v)
      if (++i === PL_N) i = 0
    }
    const ns = per(t0, n)
    c.cursor = i
    c.v = v
    c.written += n
    return ns
  }
  const plTimed = (c: PlCase, ms: number): number => {
    const chunk = c.unit * Math.max(1, Math.ceil(1000 / c.unit))
    let tt = 0
    let n = 0
    while (tt < ms * 1e6) {
      tt += plWrites(c, chunk) * chunk
      n += chunk
    }
    return tt / n
  }
  for (const K of [0, 10_000]) plCases.push(plMake(K))
  for (const c of plCases) plTimed(c, 100)
  for (const c of plCases) {
    gc()
    const probe = plTimed(c, 50)
    let W = Math.round(100e6 / probe)
    W = Math.min(100_000, Math.max(1_000, W))
    c.W = Math.max(c.unit, W - (W % c.unit))
  }
  for (let r = 0; r < PL_RUNS; r++) {
    for (let j = 0; j < plCases.length; j++) {
      const c = plCases[(j + r) % plCases.length]
      gc()
      c.ns.push(plWrites(c, c.W))
    }
    plRatio.push(plCases[1].ns[r] / plCases[0].ns[r])
  }
  for (const c of plCases) {
    const due = c.K === 0 ? 0 : Math.ceil(c.written / c.spacing)
    if (c.told !== due) {
      console.error(`m7: ${c.K} path links: ${c.told} calls where ${due} were due`)
      process.exit(1)
    }
  }
}

// Line 12 (B7), by line 11's method (above): 100,000 rows, K DOM bindings
// `text(L[k].n, fn)` on K evenly spaced rows, mounted in one render() under
// render's mock DOM, and writes over every row in turn, each
// `L[k].n.set(v)` from one root lens; K = 0 (an empty mount) and K =
// 10,000, each on a source and a runtime of its own; every K warmed (100 ms
// of writes), each K's sample size fixed once from a timed probe of 50 ms
// or more, at about 100 ms of writes (at least 1,000, at most 100,000, a
// whole number of binding spacings); 9 runs, a run one sample of each K,
// the Ks taking turns, a full GC before each sample; K = 10,000 over K = 0,
// the median of the runs' ratios, at most 1.3. Each write to a bound row
// calls its binding's fn once, and no write calls another: counted; and
// every bound text reads its row's n after the runs.
type BindCase = PlCase & { host: any }
const bindCases: BindCase[] = []
const bindRatio: number[] = []
const bindBad: string[] = []
if (lensMod !== null) {
  const dom = installMockDom() // render() needs a document; Node has none
  const bindMake = (K: number): BindCase => {
    const s = sourceOf(plKeys)
    const L = lensMod.lensOf(s[node])
    const host = dom.document.createElement('div')
    const c: BindCase = { K, spacing: K === 0 ? PL_N : PL_N / K, unit: K === 0 ? 1 : PL_N / K, L, told: 0, cursor: 0, written: 0, v: 1e8, W: 0, ns: [], host }
    const fn = (v: unknown) => {
      c.told++
      return v
    }
    const kids: unknown[] = []
    for (let j = 0; j < K; j++) kids.push(text(L[plKeys[j * c.spacing]].n, fn))
    render(host, el('div', null, ...(kids as any[])))
    c.told = 0 // the mount's calls are not counted
    return c
  }
  const bindWrites = (c: BindCase, n: number): number => {
    const L = c.L
    let i = c.cursor
    let v = c.v
    const t0 = t()
    for (let x = 0; x < n; x++) {
      L[plKeys[i]].n.set(++v)
      if (++i === PL_N) i = 0
    }
    const ns = per(t0, n)
    c.cursor = i
    c.v = v
    c.written += n
    return ns
  }
  const bindTimed = (c: BindCase, ms: number): number => {
    const chunk = c.unit * Math.max(1, Math.ceil(1000 / c.unit))
    let tt = 0
    let n = 0
    while (tt < ms * 1e6) {
      tt += bindWrites(c, chunk) * chunk
      n += chunk
    }
    return tt / n
  }
  for (const K of [0, 10_000]) bindCases.push(bindMake(K))
  for (const c of bindCases) bindTimed(c, 100)
  for (const c of bindCases) {
    gc()
    const probe = bindTimed(c, 50)
    let W = Math.round(100e6 / probe)
    W = Math.min(100_000, Math.max(1_000, W))
    c.W = Math.max(c.unit, W - (W % c.unit))
  }
  for (let r = 0; r < PL_RUNS; r++) {
    for (let j = 0; j < bindCases.length; j++) {
      const c = bindCases[(j + r) % bindCases.length]
      gc()
      c.ns.push(bindWrites(c, c.W))
    }
    bindRatio.push(bindCases[1].ns[r] / bindCases[0].ns[r])
  }
  for (const c of bindCases) {
    const due = c.K === 0 ? 0 : Math.ceil(c.written / c.spacing)
    if (c.told !== due) bindBad.push(`${c.K} DOM bindings: ${c.told} calls where ${due} were due`)
    const texts = c.K === 0 ? [] : c.host.children[0].children
    for (let j = 0; j < texts.length; j++) {
      const want = String(c.L[plKeys[j * c.spacing]].n.get())
      if (texts[j].textContent !== want) {
        bindBad.push(`${c.K} DOM bindings: binding ${j} reads ${JSON.stringify(texts[j].textContent)} where its row's n is ${want}`)
        break
      }
    }
  }
}

// ── the report ────────────────────────────────────────────────────────────────

const f1 = (x: number) => x.toFixed(1)
const size = (N: number) => `10^${Math.round(Math.log10(N))}`
for (const [N, r] of readings) {
  console.log(`${size(N)} rows (ns an operation: median of ${ROUNDS} rounds, lowest, highest)`)
  for (const [name, a] of r) console.log(`  ${name.padEnd(48)} ${f1(med(a)).padStart(9)}  (${f1(Math.min(...a))}, ${f1(Math.max(...a))})`)
}
console.log('bytes kept a key (100,000 keys stepped and read, after a full GC)')
for (const b of bytes) console.log(`  ${b.name.padEnd(48)} ${f1(b.b).padStart(9)} B`)
for (const [N, r] of linkReadings) {
  console.log(`links, ${size(N)} rows (ns a write and its calls: median of ${ROUNDS} rounds, lowest, highest)`)
  for (const [name, a] of r) console.log(`  ${name.padEnd(52)} ${f1(med(a)).padStart(9)}  (${f1(Math.min(...a))}, ${f1(Math.max(...a))})`)
}
if (bindCases.length > 0) {
  console.log(`DOM bindings on ${PL_N.toLocaleString('en-US')} rows (ns a write, ${PL_RUNS} runs; writes a sample: ${bindCases.map((c) => c.W).join(', ')})`)
  for (const c of bindCases) console.log(`  K = ${String(c.K).padEnd(6)} median ${f1(med(c.ns)).padStart(9)}  runs ${c.ns.map(f1).join(' ')}`)
  console.log(`  K = 10,000 over K = 0, each run: ${bindRatio.map((x) => x.toFixed(3)).join(' ')}`)
}
if (plCases.length > 0) {
  console.log(`path links on ${PL_N.toLocaleString('en-US')} rows (ns a write, ${PL_RUNS} runs; writes a sample: ${plCases.map((c) => c.W).join(', ')})`)
  for (const c of plCases) console.log(`  K = ${String(c.K).padEnd(6)} median ${f1(med(c.ns)).padStart(9)}  runs ${c.ns.map(f1).join(' ')}`)
  console.log(`  K = 10,000 over K = 0, each run: ${plRatio.map((x) => x.toFixed(3)).join(' ')}`)
}

const m = (N: number, way: string): number => med(readings.get(N)!.get(way)!)
type Line = { line: string; at: string; v: number; bar: number | null }
const lines: Line[] = []
const share = (who: string, N: number, keys: 'one key' | 'keys spread', read: string) =>
  (m(N, `${who}: two steps and ${read}, ${keys}`) - m(N, `direct read, ${keys}`)) / 2

if (HANDLE && !ONLY12) {
  console.log("today's handle (recorded, not judged)")
  for (const N of SIZES) {
    console.log(
      `  ${size(N)}: a step's share ${f1(share('handle', N, 'one key', '[value]'))} ns one key, ${f1(share('handle', N, 'keys spread', '[value]'))} ns keys spread;` +
        ` get(k).get('n') over the direct read ${f1(m(N, "handle: get(k).get('n')[value], keys spread") - m(N, 'direct read, keys spread'))} ns;` +
        ` a kept child's [value] ${f1(m(N, 'handle: a kept child, [value]') - m(N, 'direct read, one key'))} ns and update(v) ${f1(m(N, 'handle: a kept child, update(v)') - m(N, 'direct write, one key'))} ns over the direct call;` +
        ` two steps and update(v) ${f1(m(N, 'handle: two steps and update(v), keys spread') - m(N, 'direct write, keys spread'))} ns over the direct write`,
    )
  }
}

if (lensMod === null && linkReadings.size > 0) {
  const lm0 = (N: number, way: string): number => med(linkReadings.get(N)!.get(`write, one key, ${way}`)!)
  console.log("today's code, the references of lines 9 and 10 (recorded, not judged)")
  for (const N of LINK_SIZES)
    console.log(
      `  ${size(N)}: part 1's sink(fn) over no listener ${f1(lm0(N, "part 1's sink(fn) on the root") - lm0(N, 'no listener'))} ns;` +
        ` D1's reader of the row over no listener ${f1(lm0(N, "D1's reader of the row") - lm0(N, 'no listener'))} ns`,
    )
}

if (lensMod === null) {
  console.log('---')
  console.log('m7: no lens in this tree (api/lens.ts): readings of the direct calls and today\'s handle only, not judged')
  process.exit(0)
}

if (!ONLY12) {
  for (const b of bytes) if (b.judged) lines.push({ line: '1 bytes kept a key', at: b.name, v: b.b, bar: 16 })
  for (const N of SIZES) lines.push({ line: "2 a step's share, one key", at: size(N), v: share('lens', N, 'one key', 'get()'), bar: 150 })
  for (const N of SIZES) lines.push({ line: "3, 4 a step's share, keys spread", at: size(N), v: share('lens', N, 'keys spread', 'get()'), bar: N === 1_000_000 ? null : 150 })
  for (const N of SIZES)
    lines.push({ line: "5 at(k, 'n').get() over the direct read", at: size(N), v: m(N, "lens: at(k, 'n').get(), keys spread") - m(N, 'direct read, keys spread'), bar: N === 1_000_000 ? null : 300 })
  for (const N of SIZES) lines.push({ line: "6 a kept lens's get() over the direct read", at: size(N), v: m(N, 'lens: a kept lens, get()') - m(N, 'direct read, one key'), bar: 200 })
  for (const N of SIZES) {
    const v = m(N, 'lens: a kept lens, set(v)') - m(N, 'direct write, one key')
    lines.push({ line: "6 a kept lens's set(v) over the direct write", at: size(N), v, bar: N === 1_000_000 ? null : 200 })
    lines.push({ line: '8 a write through a kept lens over the direct write', at: size(N), v, bar: N === 1_000_000 ? null : 300 })
  }
  for (const N of SIZES)
    lines.push({ line: '7 a write through two steps over the direct write', at: size(N), v: m(N, 'lens: two steps and set(v), keys spread') - m(N, 'direct write, keys spread'), bar: 1000 })
  const lm = (N: number, way: string): number => med(linkReadings.get(N)!.get(`write, one key, ${way}`)!)
  for (const N of LINK_SIZES) {
    const conn = lm(N, 'the lens: connect(fn) on the root')
    lines.push({ line: "9 connect(fn) on a root over part 1's sink(fn), a ratio", at: size(N), v: conn / lm(N, "part 1's sink(fn) on the root"), bar: 1.1 })
    lines.push({ line: '9 connect(fn) on a root over no listener', at: size(N), v: conn - lm(N, 'no listener'), bar: null })
  }
  for (const N of LINK_SIZES)
    lines.push({ line: "10 a link at a path over D1's reader of the row", at: size(N), v: lm(N, 'the lens: a link at the row') - lm(N, "D1's reader of the row"), bar: 198 })
  lines.push({ line: '11 10,000 path links on 100,000 rows over none, a ratio', at: `the median of ${PL_RUNS} runs`, v: med(plRatio), bar: 1.3 })
}
lines.push({ line: '12 10,000 DOM bindings on paths of 100,000 rows over none, a ratio', at: `the median of ${PL_RUNS} runs`, v: med(bindRatio), bar: 1.3 })

console.log('---')
let ok = true
for (const l of lines) {
  const judged = l.bar !== null
  const pass = !judged || l.v <= l.bar!
  if (!pass) ok = false
  const ratio = l.line.endsWith('a ratio')
  const unit = l.line.startsWith('1 ') ? ' B' : ratio ? '' : ' ns'
  const num = ratio ? l.v.toFixed(3) : f1(l.v)
  console.log(`${pass ? (judged ? 'ok  ' : 'rec ') : 'FAIL'} ${l.line}, ${l.at}: ${num}${unit}${judged ? ` (bar ≤ ${l.bar}${unit})` : ' (recorded, not judged)'}`)
}
for (const b of bindBad) {
  ok = false
  console.log(`FAIL 12 counted: ${b}`)
}
if (sink === 0.5) console.log('') // the reads are used
if (ONLY12) {
  console.log(`m7: line 12 alone (M7_ONLY=12), not a gate run: ${ok ? 'within its bar' : 'over its bar'}`)
  process.exit(ok ? 0 : 1)
}
if (!ok) {
  console.log('FAIL: M7 lens gate: a line is over its bar')
  process.exit(1)
}
console.log('PASS: M7 the lens: bytes kept, a step, at(), a kept lens, a write through steps, connect, path links and DOM bindings on a path, each within its bar')
