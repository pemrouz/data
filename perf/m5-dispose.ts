// M5 gate: what disposing a big graph costs, now that a disposed view keeps
// its last state (SCHEDULE clauses 2b, 4 and 7, VERSION 6).
//
// A view whose rows are its parents' (an order, a between, a tap, values, a
// set operator) copies them as it is disposed or cut off, while a parent it
// reads them from can still change them: one pass over its rows, and only
// once. A view below a disposed one is cut off at that dispose, its copy
// made then; its own dispose makes none. This gate watches that cost.
//
// Shapes (each disposed whole, five fresh graphs a shape, the median kept):
//   D1 a scope's end of 1,000 sorts of 1,000 rows over one live source,
//      a filter below each (every sort copies its rows: 10^6 rows)
//   D2 the same with a between of each and a tap below it (the between
//      copies; the tap reads the between's copy)
//   D3 a scope's end of a filter of a live source of 100 rows and 10^4
//      unions of it with that source (cut off at the filter's dispose, each
//      union copies there, and not again at its own dispose)
//   D4 an owner's dispose of a filter of that source with 10^4 views below
//      it, a quarter each sorts, betweens, taps and unions with the source
//      (the unions copy; the rest read the filter's frozen rows)
//
// What gates:
// 1. the copies, counted (machine-independent): one pass of the shape with
//    Runtime.lastReads counted (every copy is made inside it) must make
//    exactly the copies listed above, no more. A copy made twice, or made
//    for a view that needs none, fails here whatever the clock says.
// 2. absolute ceilings in ms per dispose, calibrated on the dev machine
//    (WSL2): each is 2 times the worst of three medians read at the commit
//    that brought this gate in, run under the box's perf lock, alternating
//    with npm run perf at 46610e4. A ceiling may only go down. First
//    readings (three runs, medians, ms):
//      D1 149.49, 149.87, 143.54 (worst 149.87)
//      D2 99.06, 90.65, 94.81 (worst 99.06)
//      D3 135.23, 143.02, 168.46 (worst 168.46)
//      D4 34.19, 33.69, 34.53 (worst 34.53)
//    Ceilings: D1 299.74, D2 198.12, D3 336.92, D4 69.06 ms.
//
// Methodology: a full GC before each sample (--expose-gc), the graph built
// fresh outside the timed part, one warm-up graph a shape, median of five.
//
// Run: node --experimental-strip-types --no-warnings --expose-gc perf/m5-dispose.ts

const { $, Runtime } = await import('../api/index.ts')
const { scope, runInScope } = await import('../kernel/scope.ts')

declare const global: any
if (typeof global.gc !== 'function') {
  console.error('m5-dispose: run with --expose-gc')
  process.exit(1)
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

type Row = { id: string; n: number }
const rowsOf = (n: number): Record<string, Row> => {
  const o: Record<string, Row> = {}
  for (let i = 0; i < n; i++) o['k' + i] = { id: 'k' + i, n: i }
  return o
}
const rows100 = rowsOf(100)
const rows1k = rowsOf(1000)
const byN = (a: Row, b: Row) => a.n - b.n

// Each shape: build a fresh graph on a fresh runtime, and give back its
// runtime and the dispose to time.
type Built = { rt: InstanceType<typeof Runtime>; go: () => void }
const SHAPES: { name: string; copies: number; ceiling: number; build: () => Built }[] = [
  {
    name: 'D1 scope end: 1,000 sorts of 1,000 rows, a filter below each',
    copies: 1000,
    ceiling: 299.74,
    build: () => {
      const rt = new Runtime()
      const S = $(rows1k, { runtime: rt })
      const sc = scope()
      runInScope(sc, () => {
        for (let i = 0; i < 1000; i++) S.az(byN).filter((r: Row) => r.n > i)
      })
      return { rt, go: () => sc.dispose() }
    },
  },
  {
    name: 'D2 scope end: 1,000 betweens of 1,000 rows, a tap below each',
    copies: 1000,
    ceiling: 198.12,
    build: () => {
      const rt = new Runtime()
      const S = $(rows1k, { runtime: rt })
      const sc = scope()
      runInScope(sc, () => {
        for (let i = 0; i < 1000; i++) S.between('n', [i, 900]).tap(() => {})
      })
      return { rt, go: () => sc.dispose() }
    },
  },
  {
    name: 'D3 scope end: 10^4 unions of a filter with its live source',
    copies: 10000,
    ceiling: 336.92,
    build: () => {
      const rt = new Runtime()
      const S = $(rows100, { runtime: rt })
      const sc = scope()
      runInScope(sc, () => {
        const F = S.filter(() => true)
        for (let i = 0; i < 10000; i++) F.union(S)
      })
      return { rt, go: () => sc.dispose() }
    },
  },
  {
    name: 'D4 owner dispose: a filter with 10^4 mixed views below it',
    copies: 2500,
    ceiling: 69.06,
    build: () => {
      const rt = new Runtime()
      const S = $(rows100, { runtime: rt })
      const F = S.filter(() => true)
      for (let i = 0; i < 10000; i++) {
        const j = i % 4
        if (j === 0) F.az(byN)
        else if (j === 1) F.between('n', [i % 50, 60 + (i % 40)])
        else if (j === 2) F.tap(() => {})
        else F.union(S)
      }
      return { rt, go: () => F.dispose() }
    },
  },
]

const fails: string[] = []
for (const shape of SHAPES) {
  // 1. the copies, counted on one graph (not timed)
  {
    const { rt, go } = shape.build()
    let copies = 0
    const lastReads = rt.lastReads.bind(rt)
    ;(rt as any).lastReads = (v: unknown, fn: () => unknown) => {
      copies++
      return lastReads(v as any, fn)
    }
    go()
    if (copies !== shape.copies) fails.push(`${shape.name.slice(0, 2)}: ${copies} copies, not ${shape.copies}`)
    console.log(`${shape.name.padEnd(62)} copies ${copies} (exactly ${shape.copies})`)
  }
  // 2. the time, median of five fresh graphs after one to warm up
  const ms: number[] = []
  for (let r = 0; r < 6; r++) {
    const { go } = shape.build()
    global.gc()
    const t0 = performance.now()
    go()
    const t = performance.now() - t0
    if (r > 0) ms.push(t)
  }
  const m = med(ms)
  console.log(`${''.padEnd(62)} median ${m.toFixed(2)} ms (min ${Math.min(...ms).toFixed(2)}; ceiling ${shape.ceiling})`)
  if (!(m <= shape.ceiling)) fails.push(`${shape.name.slice(0, 2)}: ${m.toFixed(2)} ms > ${shape.ceiling}`)
}
console.log('---')
if (fails.length) {
  console.log(`FAIL: M5 dispose budgets exceeded — ${fails.join('; ')}`)
  process.exit(1)
}
console.log('PASS: M5 dispose budgets — each copy made once, each shape under its ceiling')
