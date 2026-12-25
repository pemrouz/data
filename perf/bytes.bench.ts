// The bytes bench (data 5, fero's data-store.9; STATUS.md, "fero's slice 4,
// part 2: a store's bytes a row", item 6, and the review's fixes, item 8).
// Two readings, each with its lines, fixed in the frames before any run.
// Not one of `npm run perf`'s gates: run it under the box's perf lock, and
// record its numbers in STATUS.md with the box and the commit.
//
// 1. The cost line (`npm run bench:bytes`): the time of one bytesPerRow()
//    call at 10^3, 10^5 and 10^6 rows, for each of the six shapes of
//    conformance/bytes-kit.ts, each source written through lane() with a
//    version a record. Each size and shape in a fresh Node process (the
//    10^6 sources of the larger shapes hold over a gigabyte). Five calls
//    first, then 21 timed one at a time; the first call's time is given
//    too (its draws miss the cache; no line). The line, on the small row:
//    the median at most 2 ms at each size, and at 10^6 at most 10 times
//    its time at 10^3. A store of 1,024 rows or fewer is walked whole, and
//    past them a call draws 256, so past them it should not grow with the
//    rows; a walk of every row would be about 1,000 times at 10^6. The
//    count line, on every shape, from the call's own counts (kernel/
//    bytes.ts's `last`): rows walked at most 1,024 at 10^3 and at most 256
//    at 10^5 and 10^6, and parts at most PARTS.
//
// 2. The write line (`npm run bench:bytes -- --base <dir>`, where <dir> is
//    a checkout of the commit before this step, 8e86153): the writes the
//    store's two new counters touch, 100,000 inserts of new keys and then
//    100,000 removes through lane() (1,000 records a call, a version a
//    record, as fero's client writes), the base's api and this tree's in
//    one process, taking turns, 21 pairs (the first of a pair alternates).
//    A full collection before each run; the source of each run is new. The
//    line: the median of tip over base at most 1.05, for the inserts and
//    for the removes. An update of a row already there runs none of the
//    new code, so it is not read. Beside them, recorded with no line:
//    100,000 removes of one field a row (the review's fix of a field
//    remove, kernel/node.ts's pathDelete), the same way.
//
// Each line is printed as met or not; the bench exits 1 when one is not, so
// a reading cannot be recorded as met by mistake.

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { performance } from 'node:perf_hooks'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const SIZES = [1_000, 100_000, 1_000_000]
const WARM = 5
const RUNS = 21
const PAIRS = 21
const COST_MS = 2
const COST_GROWTH = 10
const COUNT_ROWS = (n: number): number => (n <= 1024 ? 1024 : 256)
const WRITE_RATIO = 1.05

const gc = (globalThis as { gc?: () => void }).gc
if (gc === undefined) throw new Error('bytes.bench: run with --expose-gc (npm run bench:bytes does)')

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}

const argv = process.argv.slice(2)
const at = (flag: string): string | undefined => {
  const i = argv.indexOf(flag)
  return i < 0 ? undefined : argv[i + 1]
}

// ── 1. one call, in a child process a size and shape ─────────────────────────

async function costChild(n: number, shapeName: string): Promise<void> {
  const { bytesPerRow } = await import('../api/index.ts')
  const { last } = await import('../kernel/bytes.ts')
  const { SHAPES, laneSource } = await import('../conformance/bytes-kit.ts')
  const shape = SHAPES.find(([name]) => name === shapeName)
  if (shape === undefined) throw new Error(`bytes.bench: no shape ${shapeName}`)
  const d = laneSource(n, shape[1], 7)
  gc!()
  let t = performance.now()
  const report = bytesPerRow(d)
  const first = performance.now() - t
  const rows = last.rows
  const parts = last.parts
  for (let i = 1; i < WARM; i++) if (bytesPerRow(d) !== report) throw new Error('bytes.bench: two calls on the same rows differ')
  const times: number[] = []
  for (let i = 0; i < RUNS; i++) {
    t = performance.now()
    const r = bytesPerRow(d)
    times.push(performance.now() - t)
    if (r !== report) throw new Error('bytes.bench: two calls on the same rows differ')
  }
  process.stdout.write(JSON.stringify({ n, shape: shapeName, report, rows, parts, first, median: median(times), min: Math.min(...times), max: Math.max(...times) }) + '\n')
}

interface Cost {
  n: number
  shape: string
  report: number
  rows: number
  parts: number
  first: number
  median: number
  min: number
  max: number
}

async function costParent(): Promise<boolean> {
  const { PARTS } = await import('../kernel/bytes.ts')
  const shapes = ['small flat rows', 'long texts', 'nested rows', 'bytes', 'mixed sizes', 'small first']
  const got: Cost[] = []
  console.log(`bytes.bench: one bytesPerRow() call, ${WARM} calls then the median of ${RUNS} (ms)`)
  console.log('  shape             rows        B a row   walked   parts    first     median    min       max')
  for (const shape of shapes)
    for (const n of SIZES) {
      const out = spawnSync(
        process.execPath,
        ['--experimental-strip-types', '--no-warnings', '--expose-gc', '--max-old-space-size=6144', fileURLToPath(import.meta.url), '--cost', String(n), shape],
        { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 20 },
      )
      if (out.status !== 0) throw new Error(`bytes.bench: the ${shape} run at ${n} rows failed:\n${out.stderr}`)
      const c = JSON.parse(out.stdout.trim().split('\n').pop() as string) as Cost
      got.push(c)
      console.log(
        `  ${shape.padEnd(17)} ${String(n).padStart(9)}   ${String(c.report).padStart(7)}   ${String(c.rows).padStart(6)}   ${String(c.parts).padStart(6)}   ${c.first.toFixed(3).padStart(7)}   ${c.median.toFixed(3).padStart(7)}   ${c.min.toFixed(3).padStart(7)}   ${c.max.toFixed(3).padStart(7)}`,
      )
    }
  const small = SIZES.map((n) => got.find((c) => c.shape === 'small flat rows' && c.n === n) as Cost)
  const under = small.every((c) => c.median <= COST_MS)
  const growth = small[2].median / small[0].median
  const met = under && growth <= COST_GROWTH
  console.log(
    `bytes.bench: the cost line (small rows: median ≤ ${COST_MS} ms at each size, 10^6 ≤ ${COST_GROWTH}× 10^3): ` +
      `${small.map((c) => c.median.toFixed(3)).join(', ')} ms, 10^6 / 10^3 = ${growth.toFixed(2)}: ${met ? 'met' : 'NOT MET'}`,
  )
  const over = got.filter((c) => c.rows > COUNT_ROWS(c.n) || c.parts > PARTS)
  const most = Math.max(...got.map((c) => c.parts))
  console.log(
    `bytes.bench: the count line (every shape: rows walked ≤ 1,024 at 10^3 and ≤ 256 past it, parts ≤ ${PARTS}): ` +
      `the most parts ${most}${over.length === 0 ? '' : `; over: ${over.map((c) => `${c.shape} at ${c.n} (${c.rows} rows, ${c.parts} parts)`).join(', ')}`}: ${over.length === 0 ? 'met' : 'NOT MET'}`,
  )
  return met && over.length === 0
}

// ── 2. writes, base against tip ──────────────────────────────────────────────

interface Api {
  $: (v: unknown, opts?: unknown) => unknown
  lane: (d: unknown) => (recs: unknown[], vers?: number[]) => unknown
  Runtime: new () => unknown
  HOT: { insert: number; remove: number }
}

async function writeLine(base: string): Promise<boolean> {
  const baseApi = (await import(path.resolve(base, 'api/index.ts'))) as Api
  const tipApi = (await import('../api/index.ts')) as unknown as Api
  const N = 100_000
  const keys = Array.from({ length: N }, (_, i) => 'k' + String(i).padStart(7, '0'))
  const rows = keys.map((_, i) => ({ name: 'user-' + i, n: i }))
  // a seeded order for the removes (xorshift32, as kernel/bytes.ts draws)
  const order = keys.map((_, i) => i)
  let x = 0x2545f491
  for (let i = N - 1; i > 0; i--) {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    const j = (x >>> 0) % (i + 1)
    const t = order[i]
    order[i] = order[j]
    order[j] = t
  }
  const inserts = (api: Api): { calls: (() => void)[]; d: unknown } => {
    const d = api.$({}, { runtime: new api.Runtime() })
    const l = api.lane(d)
    const calls: (() => void)[] = []
    for (let s = 0; s < N; s += 1000) {
      const recs = []
      const vers = []
      for (let i = s; i < s + 1000; i++) {
        recs.push({ type: api.HOT.insert, key: [keys[i]], value: rows[i] })
        vers.push(i + 1)
      }
      calls.push(() => void l(recs, vers))
    }
    return { calls, d }
  }
  const removes = (api: Api): (() => void)[] => {
    const { calls, d } = inserts(api)
    for (const c of calls) c()
    const l = api.lane(d)
    const out: (() => void)[] = []
    for (let s = 0; s < N; s += 1000) {
      const recs = []
      const vers = []
      for (let i = s; i < s + 1000; i++) {
        recs.push({ type: api.HOT.remove, key: [keys[order[i]]] })
        vers.push(N + i + 1)
      }
      out.push(() => void l(recs, vers))
    }
    return out
  }
  const fieldRemoves = (api: Api): (() => void)[] => {
    const { calls, d } = inserts(api)
    for (const c of calls) c()
    const l = api.lane(d)
    const out: (() => void)[] = []
    for (let s = 0; s < N; s += 1000) {
      const recs = []
      const vers = []
      for (let i = s; i < s + 1000; i++) {
        recs.push({ type: api.HOT.remove, key: [keys[order[i]], 'name'] })
        vers.push(N + i + 1)
      }
      out.push(() => void l(recs, vers))
    }
    return out
  }
  const time = (calls: (() => void)[]): number => {
    gc!()
    const t = performance.now()
    for (const c of calls) c()
    return performance.now() - t
  }
  let met = true
  console.log(`bytes.bench: writes through lane(), base ${base} against this tree, ${PAIRS} pairs taking turns (ms)`)
  for (const [what, make, line] of [
    ['100,000 inserts of new keys', (api: Api) => inserts(api).calls, true],
    ['100,000 removes', removes, true],
    ['100,000 removes of one field a row', fieldRemoves, false],
  ] as const) {
    // two runs of each first, not counted
    for (let i = 0; i < 2; i++) {
      time(make(baseApi))
      time(make(tipApi))
    }
    const b: number[] = []
    const t: number[] = []
    const ratio: number[] = []
    for (let i = 0; i < PAIRS; i++) {
      let bt: number
      let tt: number
      if (i % 2 === 0) {
        bt = time(make(baseApi))
        tt = time(make(tipApi))
      } else {
        tt = time(make(tipApi))
        bt = time(make(baseApi))
      }
      b.push(bt)
      t.push(tt)
      ratio.push(tt / bt)
    }
    const r = median(ratio)
    const ok = r <= WRITE_RATIO
    if (line) met &&= ok
    const s = [...ratio].sort((p, q) => p - q)
    console.log(
      `  ${what}: base median ${median(b).toFixed(2)}, tip median ${median(t).toFixed(2)}, ` +
        `tip / base median ${r.toFixed(3)} (pairs ${s[0].toFixed(3)} to ${s[s.length - 1].toFixed(3)}), ` +
        (line ? `line ≤ ${WRITE_RATIO}: ${ok ? 'met' : 'NOT MET'}` : 'recorded, no line'),
    )
  }
  return met
}

// ── main ─────────────────────────────────────────────────────────────────────

if (argv[0] === '--cost') await costChild(Number(argv[1]), argv[2])
else {
  const base = at('--base')
  const met = base === undefined ? await costParent() : await writeLine(base)
  if (!met) process.exitCode = 1
}
