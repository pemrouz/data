// conformance/bytes-heap.ts — the heap that bytesPerRow is checked against
// (data 5, fero's data-store.9; STATUS.md, "fero's slice 4, part 2: a
// store's bytes a row, decided before the code", item 6), shared by
// conformance/bytes.test.ts, conformance/bytes-draws.test.ts and
// conformance/two-bytes.test.ts.
//
// Each case is measured in a fresh Node process that runs that case alone:
// the test file again, with DATA_BYTES_CASE naming the test and the case's
// place in it, so nothing else the file or the test runner holds or does (an
// earlier case's garbage, the runner's own reports, a test file run beside
// it) is in the heap it reads. V8 compiles there on the main thread
// (--no-concurrent-recompilation), so no optimized code made in the
// background lands between two readings at a moment the box's load picks,
// and the process first runs 32 rounds of a macrotask and a full
// collection, so the code of the rounds is compiled before the case begins.
// The heap is read settled: rounds of a macrotask and a full collection run
// until one gives the heapUsed + arrayBuffers one of the four before it gave
// (the least of those since is the reading), at most 100 rounds, else the
// case fails. A source is read by its report and by the settled heap with
// it and with it dropped: the difference over the rows is the measured
// bytes a row. The line, fixed before any run: the report within 25 % of
// it, in every case.
//
// A test file takes `test`, `measure` and `stages` from cases(import.meta.url).
// In the test runner's process `test` is node:test's and `measure` runs the
// case's process; in a case's process `test` runs only the test named, each
// `measure` before the case's place returns at once without building, and
// the case's own measure prints its reading and ends the process.

import assert from 'node:assert'
import { spawn } from 'node:child_process'
import { writeSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bytesPerRow, node } from '../api/index.ts'

export const LINE = 0.25

export interface Reading {
  readonly report: number
  readonly measured: number
  readonly rows: number
}

// one stage of a run measured against the heap before the run (stages())
export interface StageReading {
  readonly what: string
  readonly report: number
  readonly measured: number
}

export interface Stages {
  // reads the settled heap: the base every stage is measured against
  base(): Promise<void>
  // reads the settled heap with `count` rows held, the report taken before
  stage(what: string, report: number, count: number): Promise<void>
}

interface Diagnostics {
  diagnostic(m: string): void
}

export interface Cases {
  test(name: string, fn: (t: Diagnostics) => unknown): void
  // the source build() makes, measured in a process of its own; build keeps
  // nothing of its own past its return
  measure(build: () => any): Promise<Reading>
  // a run that reads the heap at stages against a base it takes itself, in
  // a process of its own
  stages(run: (s: Stages) => Promise<void>): Promise<StageReading[]>
}

const ROUNDS = 100
const WARM = 32
const CASE = process.env.DATA_BYTES_CASE

export function heap(): number {
  const m = process.memoryUsage()
  return m.heapUsed + m.arrayBuffers
}

async function round(): Promise<number> {
  await new Promise((r) => setTimeout(r, 0))
  ;(globalThis as { gc?: () => void }).gc!()
  return heap()
}

// The heap once a round gives what one of the four rounds before it gave:
// the heap no longer grows or shrinks, but may swing by a few bytes from
// round to round (the timer's own lists), so the reading is the least over
// the rounds since that repeat.
export async function settled(): Promise<number> {
  const seen: number[] = [await round()]
  for (let k = 1; k < ROUNDS; k++) {
    const h = await round()
    for (let back = 1; back <= 4 && back <= seen.length; back++)
      if (seen[seen.length - back] === h) return Math.min(h, ...seen.slice(seen.length - back))
    seen.push(h)
  }
  throw new Error(`the heap did not settle in ${ROUNDS} rounds`)
}

async function warm(): Promise<void> {
  if (typeof (globalThis as { gc?: unknown }).gc !== 'function') throw new Error('a case runs with --expose-gc')
  for (let k = 0; k < WARM; k++) await round()
}

function answer(x: unknown): never {
  writeSync(1, '\n' + JSON.stringify(x) + '\n')
  process.exit(0)
}

function caseSide(): Cases {
  const want = JSON.parse(CASE!) as { test: string; index: number }
  let index = 0
  let ran = false
  const skipped: Reading = { report: 0, measured: 1, rows: 1 }
  return {
    test(name, fn) {
      if (name !== want.test) return
      ran = true
      Promise.resolve()
        .then(() => fn({ diagnostic() {} }))
        .then(
          () => {
            writeSync(2, `no case ${want.index} in "${want.test}"\n`)
            process.exit(2)
          },
          (e) => {
            writeSync(2, String((e as Error)?.stack ?? e) + '\n')
            process.exit(1)
          },
        )
    },
    async measure(build) {
      if (index++ !== want.index) return skipped
      await warm()
      await settled()
      let d: any = build()
      const report = bytesPerRow(d) as number
      const rows = (d[node] as { rowCount(): number }).rowCount()
      const m1 = await settled()
      d = null
      const m2 = await settled()
      return answer({ report, measured: (m1 - m2) / rows, rows })
    },
    async stages(run) {
      if (index++ !== want.index) return []
      await warm()
      let base = NaN
      const out: StageReading[] = []
      await run({
        async base() {
          base = await settled()
        },
        async stage(what, report, count) {
          const h = await settled()
          out.push({ what, report, measured: (h - base) / count })
        },
      })
      return answer(out)
    },
  }
}

// one case's process: the test file again, under DATA_BYTES_CASE
function runCase(file: string, test: string, index: number): Promise<unknown> {
  return new Promise((done, fail) => {
    const p = spawn(
      process.execPath,
      ['--experimental-strip-types', '--no-warnings', '--expose-gc', '--no-concurrent-recompilation', file],
      { env: { ...process.env, DATA_BYTES_CASE: JSON.stringify({ test, index }) }, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let out = ''
    let err = ''
    p.stdout.on('data', (b) => (out += b))
    p.stderr.on('data', (b) => (err += b))
    p.on('error', fail)
    p.on('close', (code) => {
      const last = out.trim().split('\n').pop() ?? ''
      if (code !== 0 || last === '') fail(new Error(`case ${index} of "${test}" ended ${code}: ${err.trim() || out.trim()}`))
      else done(JSON.parse(last))
    })
  })
}

async function runnerSide(url: string): Promise<Cases> {
  const { test } = await import('node:test')
  const file = fileURLToPath(url)
  let current = ''
  let index = 0
  return {
    test(name, fn) {
      test(name, async (t) => {
        current = name
        index = 0
        await fn(t)
      })
    },
    async measure() {
      return (await runCase(file, current, index++)) as Reading
    },
    async stages() {
      return (await runCase(file, current, index++)) as StageReading[]
    },
  }
}

export async function cases(url: string): Promise<Cases> {
  return CASE === undefined ? runnerSide(url) : caseSide()
}

// A test reads every case it has and fails at its end, naming each case off
// the line, so one run shows all of them.
export interface Judge {
  within(name: string, x: { report: number; measured: number }): void
  end(): void
}

export function judge(t: Diagnostics): Judge {
  const off: string[] = []
  return {
    within(name, x) {
      const ratio = x.report / x.measured
      t.diagnostic(`${name}: report ${x.report} B, measured ${x.measured.toFixed(1)} B a row, ratio ${ratio.toFixed(3)}`)
      if (!(Math.abs(x.report - x.measured) <= LINE * x.measured))
        off.push(`${name}: bytesPerRow gave ${x.report} B a row, the heap holds ${x.measured.toFixed(1)} (ratio ${ratio.toFixed(3)}, the line is 25 %)`)
    },
    end() {
      if (CASE === undefined) assert.deepEqual(off, [], off.join('\n'))
    },
  }
}
