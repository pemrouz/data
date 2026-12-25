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
// every row in turn, each get(k).get('n').update(v), as E-55 timed data
// (since the lens, D2's switch: each reader a lens at its row,
// s.at(k).connect(records, { clone: false, initial: false }), the records
// an array whose push counts, and each write a kept leaf lens's set(v),
// s.at(k, 'n'); every reader's lens and every writer's leaf lens is made
// before any timing, so the gate times the index and not the steps, and
// on a tree with no lens, the base, the same shape on today's child
// handles, each kept the same way);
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
// 3. THE COUNT LINE (machine-independent, as m5 counts copies; STATUS.md,
//    "The review of D1, fixed: decided before the code", item 2): one more
//    source of the same 100,000 rows with 100,000 path readers on keys
//    with no row (q0 to q99999, never told), then one write to each row in
//    turn. The index's Map lookups plus the readers it visits, over the
//    writes, at most 1/16: the filter in front of the Map holds one bit a
//    key and is made again past one key in 16 bits, so a key no reader
//    holds passes it at most 1/16 of the time for a hash that spreads keys
//    evenly (at 100,000 keys the filter is 2^22 bits: about 0.024 is
//    expected). A filter that is off gives 1 a write, a walk of every
//    reader 100,000: both turn it red (planted). It does not replace the
//    timed bar.
//
// Methodology (item 9 of the frame, as written before the index ran): one
// process; a full GC before each sample (--expose-gc), and nothing more;
// every K warmed (100 ms of writes each), then each K's writes a sample
// fixed once from a timed probe of 50 ms or more, at about 100 ms of writes
// (at least 1,000, at most 100,000, a whole number of reader spacings; one
// write is K = 0's unit); values monotonic, so every write is real; the
// write cursor of each source runs on across samples, over every row in
// turn.
//
// Of b728977's three changes to this sampling, made after the index's
// first runs, the first two stand: they make the harness do what item 9
// says (K = 0's samples were 100,000 writes, about 250 ms, where the others
// took about 100 ms; each K's sample size came from a 1,000-write probe
// taken while the other Ks were cold). The third, a 200 ms pause after each
// full GC, was new method chosen after the index read over the bar: it does
// not decide. With M6_SETTLED=1 m6 prints a second reading of 9 more runs
// with that pause after each GC, marked as not judged, to show the box's
// noise; it never changes the verdict.
//
// Readings (the 4-core box, under its perf lock; ns a write, the median of
// 9 runs; STATUS.md has every run):
//   base (the old walk, data-5 at 089fbe0, with b728977's sampling):
//     K = 0 2,532; K = 10 2,683; K = 100 6,580; K = 1,000 36,889; K =
//     10,000 490,878; K = 100,000 5,355,761. K = 10,000 over K = 0: 196.7
//     (lowest 135.0, highest 234.6), and 186.7 on a second run: FAIL, as
//     the old walk must.
//   D1 and its review's fixes: STATUS.md, "The review of D1, fixed: as
//     built". By this method, at the review's tip, seven runs: medians
//     1.282, 1.151, 1.063, 1.164, 0.965, 0.805 and 0.945 (inside npm run
//     perf), each PASS; single runs 0.6 to 2.7. The count line 0.0248.
//
// Run: node --experimental-strip-types --no-warnings --expose-gc perf/m6-paths.ts

const { $, Runtime, node } = await import('../api/index.ts')

declare const global: any
if (typeof global.gc !== 'function') {
  console.error('m6-paths: run with --expose-gc')
  process.exit(1)
}
const gc = () => {
  global.gc()
  global.gc()
}
// The second reading's (not judged): a full GC, then 200 ms for the
// collector's own threads to finish (b728977's third change).
const SETTLED = process.env.M6_SETTLED === '1'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const settled = async () => {
  gc()
  await sleep(200)
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

const N = 100_000
const KS = [0, 10, 100, 1_000, 10_000, 100_000]
const RUNS = 9
const BAR = 1.3
const COUNT_BOUND = 1 / 16 // the count line's (above)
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
  unit: number // a sample's writes are a whole number of these: the spacing (1 when K = 0)
  s: any
  leaves: any[] // the leaf at each row's n, kept: every write goes through one
  told: number // deliveries, all readers
  cursor: number // the next row written
  written: number // writes so far
  v: number
  W: number // writes a sample
  ns: number[]
  settledNs: number[] // the second reading's (not judged)
}

// The reader and the writer's leaf, on either tree: a lens is a function,
// a handle is not.
const NO_COPY = { clone: false, initial: false }
const counted = (fn: () => void): unknown[] => {
  const a: unknown[] = []
  Object.defineProperty(a, 'push', {
    value: () => {
      fn()
      return 0
    },
  })
  return a
}
const reader = (s: any, k: string, fn: () => void): void => {
  if (typeof s === 'function') s.at(k).connect(counted(fn), NO_COPY)
  else s.get(k).connect({}, fn, NO_COPY)
}
const leavesOf = (s: any): any[] => {
  const l: any[] = new Array(N)
  for (let i = 0; i < N; i++) l[i] = typeof s === 'function' ? s.at(keys[i], 'n') : s.get(keys[i]).get('n')
  return l
}

function make(K: number): Case {
  const s = $(seed(), { runtime: new Runtime() })
  s.promote()
  const c: Case = { K, spacing: K === 0 ? N : N / K, unit: K === 0 ? 1 : N / K, s, leaves: [], told: 0, cursor: 0, written: 0, v: 1e9, W: 0, ns: [], settledNs: [] }
  const fn = () => {
    c.told++
  }
  for (let j = 0; j < K; j++) reader(s, keys[j * c.spacing], fn)
  // the leaf every write goes through, made outside the timed part
  c.leaves = leavesOf(s)
  return c
}

function writes(c: Case, w: number): number {
  const leaves = c.leaves
  let i = c.cursor
  let v = c.v
  let t0: bigint
  if (typeof c.s === 'function') {
    t0 = process.hrtime.bigint()
    for (let x = 0; x < w; x++) {
      leaves[i].set(++v)
      if (++i === N) i = 0
    }
  } else {
    t0 = process.hrtime.bigint()
    for (let x = 0; x < w; x++) {
      leaves[i].update(++v)
      if (++i === N) i = 0
    }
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

// Writes in whole spacings until at least ms of them have run; their ns a
// write.
function timed(c: Case, ms: number): number {
  const chunk = c.unit * Math.max(1, Math.ceil(1000 / c.unit))
  let t = 0
  let w = 0
  while (t < ms * 1e6) {
    t += writes(c, chunk) * chunk
    w += chunk
  }
  return t / w
}

const cases = KS.map(make)
for (const c of cases) timed(c, 100) // every K warmed first, so each probe meets the same code
for (const c of cases) {
  gc()
  const probe = timed(c, 50)
  let W = Math.round(TARGET_NS / probe)
  W = Math.min(100_000, Math.max(1_000, W))
  W = Math.max(c.unit, W - (W % c.unit))
  c.W = W
}

// The judged runs: a full GC before each sample, nothing more.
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

// The second reading, not judged: the same runs, each GC followed by a
// 200 ms pause.
const ratioSettled: number[] = []
if (SETTLED) {
  for (let r = 0; r < RUNS; r++) {
    for (let j = 0; j < cases.length; j++) {
      const c = cases[(j + r) % cases.length]
      await settled()
      c.settledNs.push(writes(c, c.W))
    }
    const at = (K: number) => cases[KS.indexOf(K)].settledNs[r]
    ratioSettled.push(at(10_000) / at(0))
  }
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
if (SETTLED)
  console.log(
    `not judged: with a 200 ms pause after each GC, K=10,000 over K=0, every run: ${ratioSettled.map(r3).join(', ')}; median ${r3(med(ratioSettled))} (lowest ${r3(Math.min(...ratioSettled))}, highest ${r3(Math.max(...ratioSettled))})`,
  )

// The count line (3, above): the timed sources let go first, so its heap
// does not weigh on them.
cases.length = 0
gc()
// It stops as soon as the count passes the bound for all N writes (the
// count only grows, so the verdict is known then; a walk of every reader
// would otherwise take hours).
function countLine(): { writes: number; lookups: number; visited: number; cut: boolean } {
  const s = $(seed(), { runtime: new Runtime() })
  s.promote()
  let told = 0
  const fn = () => {
    told++
  }
  for (let j = 0; j < N; j++) reader(s, 'q' + j, fn)
  const leaves = leavesOf(s)
  const lens = typeof s === 'function'
  const idx = s[node].paths
  const l0 = idx.lookups
  const v0 = idx.visited
  const most = COUNT_BOUND * N
  let v = 1e9
  let w = 0
  while (w < N) {
    if (lens) leaves[w++].set(++v)
    else leaves[w++].update(++v)
    if (idx.lookups - l0 + idx.visited - v0 > most) break
  }
  if (told !== 0) throw new Error(`m6 count line: ${told} readers told, none due`)
  return { writes: w, lookups: idx.lookups - l0, visited: idx.visited - v0, cut: w < N }
}
const cl = countLine()
const work = (cl.lookups + cl.visited) / (cl.cut ? N : cl.writes)
console.log(
  cl.cut
    ? `count line: ${N.toLocaleString('en')} never-told readers: ${cl.lookups} Map lookups + ${cl.visited} readers visited in the first ${cl.writes.toLocaleString('en')} writes, past the ${COUNT_BOUND * N} the bound (1/16) allows all ${N.toLocaleString('en')}; stopped there`
    : `count line: ${N.toLocaleString('en')} never-told readers, ${cl.writes.toLocaleString('en')} writes: ${cl.lookups} Map lookups + ${cl.visited} readers visited = ${work.toFixed(4)} a write; bound ≤ ${COUNT_BOUND} (1/16)`,
)
console.log('---')
console.log(`K=10,000 over K=0: median ${r3(m)} of ${RUNS} runs (lowest ${r3(Math.min(...ratio))}, highest ${r3(Math.max(...ratio))}); bar ≤ ${BAR}`)
if (!countsOk) {
  console.log('FAIL: M6 path gate: a reader was told a write it does not hold, or missed one')
  process.exit(1)
}
if (!(work <= COUNT_BOUND)) {
  console.log(`FAIL: M6 path gate: for readers never told the index did ${cl.lookups + cl.visited} lookups and reader visits${cl.cut ? ` in ${cl.writes} writes` : ''}, over the bound's ${COUNT_BOUND * N} for ${N} writes (1/16 a write)`)
  process.exit(1)
}
if (!(m <= BAR)) {
  console.log(`FAIL: M6 path gate: K=10,000 over K=0 is ${r3(m)} (median of ${RUNS} runs), over the bar ${BAR}`)
  process.exit(1)
}
console.log(`PASS: M6 path subscriptions found by key (deliveries exact; count ${work.toFixed(4)} ≤ 1/16; K=10,000 over K=0 ${r3(m)} ≤ ${BAR})`)
