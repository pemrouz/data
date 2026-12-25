// M6 gate: path subscriptions found by key (data 5; fero's data-paths.1, D1).
//
// "A change reaches only the path subscriptions on the keys it touches,
// found through an index by key, so the cost of a write does not grow with
// the number of path readers." Before D1 each path subscription was its own
// effect on the source and walked every row of every commit's batch for its
// key: K readers cost K times a batch (fero's E-55 read about 120 times no
// reader at K = 10,000).
//
// The shape is E-55 claim 8's (fero's design record): 100,000 rows of
// E-05's small row, K path subscriptions on K distinct rows, each
// get(k).connect({}, fn, { clone: false, initial: false }), and writes over
// every row in turn, each get(k).get('n').update(v), as E-55 timed data;
// ns a write, at K = 0, 10, 100, 1,000, 10,000 and 100,000, each K on a
// source and a runtime of its own. The readers sit on evenly spaced rows,
// so any run of writes meets a reader K/N of the time.
//
// What gates:
// 1. THE BAR, E-55's, fixed before any run: K = 10,000 over K = 0 at most
//    1.3, by E-55's one verdict rule: the median of every run's ratio
//    against the bar, with the lowest and the highest run given, over 9
//    runs (a run is one sample of each K, the Ks taking turns). The ratio
//    is machine-independent; the other Ks are recorded, not judged.
// 2. the deliveries, counted (machine-independent): each write to a row
//    with a reader tells that reader once, and no write tells another.
//
// Methodology: one process; a full GC before each sample (--expose-gc);
// each K warmed, then its writes a sample fixed once from a timed probe, at
// about 100 ms of writes (at least 1,000, at most 100,000, a whole number
// of reader spacings); values monotonic, so every write is real; the write
// cursor of each source runs on across samples, over every row in turn.
//
// Readings (the 4-core box, under its perf lock; ns a write, the median of
// 9 runs; STATUS.md has every run):
//   base (the old walk, data-5 at 089fbe0, 2026-12-25): K = 0 2,579;
//     K = 10 2,865; K = 100 7,303; K = 1,000 36,121; K = 10,000 469,021;
//     K = 100,000 4,972,940. K = 10,000 over K = 0: 166.9 (lowest 118.2,
//     highest 218.9): FAIL, as the old walk must.
//
// Run: node --experimental-strip-types --no-warnings --expose-gc perf/m6-paths.ts

const { $, Runtime } = await import('../api/index.ts')

declare const global: any
if (typeof global.gc !== 'function') {
  console.error('m6-paths: run with --expose-gc')
  process.exit(1)
}
const gc = () => {
  global.gc()
  global.gc()
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

const N = 100_000
const KS = [0, 10, 100, 1_000, 10_000, 100_000]
const RUNS = 9
const BAR = 1.3
const TARGET_NS = 100e6 // about 100 ms of writes a sample

// E-05's small row, as E-55's seedRows makes it
const row = (i: number) => ({ name: 'user-' + i, email: 'u' + i + '.example.com', region: 'r' + (i % 16), room: i % 100, n: i, active: (i & 1) === 0, tags: ['a', 'b'] })
const keys: string[] = []
for (let i = 0; i < N; i++) keys.push('k' + i)
const seed = (): Record<string, unknown> => {
  const o: Record<string, unknown> = {}
  for (let i = 0; i < N; i++) o[keys[i]] = row(i)
  return o
}

type Case = {
  K: number
  spacing: number // rows between two readers (N when K = 0: none is met)
  s: any
  told: number // deliveries, all readers
  cursor: number // the next row written
  written: number // writes so far
  v: number
  W: number // writes a sample
  ns: number[]
}

function make(K: number): Case {
  const s = $(seed(), { runtime: new Runtime() })
  s.promote()
  const c: Case = { K, spacing: K === 0 ? N : N / K, s, told: 0, cursor: 0, written: 0, v: 1e9, W: 0, ns: [] }
  const fn = () => {
    c.told++
  }
  for (let j = 0; j < K; j++) s.get(keys[j * c.spacing]).connect({}, fn, { clone: false, initial: false })
  // the child handles every write goes through, made outside the timed part
  for (let i = 0; i < N; i++) s.get(keys[i]).get('n')
  return c
}

function writes(c: Case, w: number): number {
  const s = c.s
  let i = c.cursor
  let v = c.v
  const t0 = process.hrtime.bigint()
  for (let x = 0; x < w; x++) {
    s.get(keys[i]).get('n').update(++v)
    if (++i === N) i = 0
  }
  const ns = Number(process.hrtime.bigint() - t0) / w
  c.cursor = i
  c.v = v
  c.written += w
  return ns
}

// the readers each write should tell, so far: a write at row i meets one
// when i is a multiple of the spacing (N is a multiple of every spacing)
const due = (c: Case) => (c.K === 0 ? 0 : Math.ceil(c.written / c.spacing))

const cases = KS.map(make)
for (const c of cases) {
  writes(c, c.spacing * Math.max(1, Math.ceil(1000 / c.spacing))) // warm
  gc()
  const probe = writes(c, c.spacing * Math.max(1, Math.ceil(1000 / c.spacing)))
  let W = Math.round(TARGET_NS / probe)
  W = Math.min(100_000, Math.max(1_000, W))
  W = Math.max(c.spacing, W - (W % c.spacing))
  c.W = W
}

const ratio: number[] = []
const ratioAll: number[] = []
for (let r = 0; r < RUNS; r++) {
  for (let j = 0; j < cases.length; j++) {
    const c = cases[(j + r) % cases.length] // the Ks take turns, so drift meets each alike
    gc()
    c.ns.push(writes(c, c.W))
  }
  const at = (K: number) => cases[KS.indexOf(K)].ns[r]
  ratio.push(at(10_000) / at(0))
  ratioAll.push(at(100_000) / at(0))
}

let countsOk = true
for (const c of cases) {
  if (c.told !== due(c)) {
    countsOk = false
    console.log(`FAIL: K=${c.K}: ${c.told} deliveries for ${c.written} writes, ${due(c)} due`)
  }
}

const f = (x: number) => x.toFixed(0)
for (const c of cases)
  console.log(
    `K=${String(c.K).padStart(6)}  ${f(med(c.ns)).padStart(9)} ns/write  (lowest ${f(Math.min(...c.ns))}, highest ${f(Math.max(...c.ns))}; ${c.W} writes a sample, ${c.told} told)`,
  )
const r3 = (x: number) => x.toFixed(3)
const m = med(ratio)
console.log(`K=10,000 over K=0, every run: ${ratio.map(r3).join(', ')}`)
console.log(`K=100,000 over K=0, every run (recorded, not judged): ${ratioAll.map(r3).join(', ')}`)
console.log('---')
console.log(`K=10,000 over K=0: median ${r3(m)} of ${RUNS} runs (lowest ${r3(Math.min(...ratio))}, highest ${r3(Math.max(...ratio))}); bar ≤ ${BAR}`)
if (!countsOk) {
  console.log('FAIL: M6 path gate: a reader was told a write it does not hold, or missed one')
  process.exit(1)
}
if (!(m <= BAR)) {
  console.log(`FAIL: M6 path gate: K=10,000 over K=0 is ${r3(m)} (median of ${RUNS} runs), over the bar ${BAR}`)
  process.exit(1)
}
console.log(`PASS: M6 path subscriptions found by key (deliveries exact; K=10,000 over K=0 ${r3(m)} ≤ ${BAR})`)
