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
// B2 judges the first eight below; the lines on connect, path links and
// DOM bindings come with B3 and B7.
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
// a busier box. The bars stay; a looser bar is the owner's. Until then m7
// is not part of `npm run perf`, and exits 1 on such a run.
//
// Run: node --experimental-strip-types --no-warnings --expose-gc perf/m7-lens.ts

import { existsSync } from 'node:fs'

const { $, Runtime, node, value } = await import('../api/index.ts')
const { handOut } = await import('../kernel/node.ts')
// B2's lens, not exported from any entry; absent before B2
const LENS_FILE = new URL('../api/lens.ts', import.meta.url)
const lensMod: any = existsSync(LENS_FILE) ? await import(LENS_FILE.href) : null
const HANDLE = lensMod === null || process.env.M7_HANDLE === '1'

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
for (const N of SIZES) {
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
bytes.push({ name: 'direct: src.get(k), one deep', b: keptBytes((s) => (k) => (s[node].get(k) === undefined ? 0 : 1)), judged: false })
if (HANDLE) {
  bytes.push({ name: 'handle: d[k][value], one deep', b: keptBytes((s) => (k) => (s[k][value] === undefined ? 0 : 1)), judged: false })
  bytes.push({ name: 'handle: d[k].n[value], two deep', b: keptBytes((s) => (k) => s[k].n[value]), judged: false })
}
if (lensMod !== null) {
  const lensRead = (deep: boolean) => (s: any) => {
    const L = lensMod.lensOf(s[node])
    return deep ? (k: string) => L[k].n.get() : (k: string) => (L[k].get() === undefined ? 0 : 1)
  }
  bytes.push({ name: 'lens: d[k].get(), one deep', b: keptBytes(lensRead(false)), judged: true })
  bytes.push({ name: 'lens: d[k].n.get(), two deep', b: keptBytes(lensRead(true)), judged: true })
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

const m = (N: number, way: string): number => med(readings.get(N)!.get(way)!)
type Line = { line: string; at: string; v: number; bar: number | null }
const lines: Line[] = []
const share = (who: string, N: number, keys: 'one key' | 'keys spread', read: string) =>
  (m(N, `${who}: two steps and ${read}, ${keys}`) - m(N, `direct read, ${keys}`)) / 2

if (HANDLE) {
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

if (lensMod === null) {
  console.log('---')
  console.log('m7: no lens in this tree (api/lens.ts): readings of the direct calls and today\'s handle only, not judged')
  process.exit(0)
}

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

console.log('---')
let ok = true
for (const l of lines) {
  const judged = l.bar !== null
  const pass = !judged || l.v <= l.bar!
  if (!pass) ok = false
  const unit = l.line.startsWith('1 ') ? 'B' : 'ns'
  console.log(`${pass ? (judged ? 'ok  ' : 'rec ') : 'FAIL'} ${l.line}, ${l.at}: ${f1(l.v)} ${unit}${judged ? ` (bar ≤ ${l.bar} ${unit})` : ' (recorded, not judged)'}`)
}
if (sink === 0.5) console.log('') // the reads are used
if (!ok) {
  console.log('FAIL: M7 lens gate: a line is over its bar')
  process.exit(1)
}
console.log('PASS: M7 the lens: bytes kept, a step, at(), a kept lens, a write through steps, each within its bar')
