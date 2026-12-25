// conformance/bytes-heap.ts — the heap that bytesPerRow is checked against
// (data 5, fero's data-store.9; STATUS.md, "fero's slice 4, part 2: a
// store's bytes a row, decided before the code", item 6), shared by
// conformance/bytes.test.ts and conformance/bytes-draws.test.ts.
//
// The test takes gc() with no node flag. After a macrotask (the runtime
// holds its nodes by WeakRef, which V8 keeps until the task ends) and four
// full collections, heapUsed + arrayBuffers is read with the source (its
// report taken before), and again with it dropped: the difference over the
// rows is the measured bytes a row. The line, fixed before any run: the
// report within 25 % of it, in every case.

import assert from 'node:assert'
import v8 from 'node:v8'
import vm from 'node:vm'
import { bytesPerRow, node } from '../api/index.ts'

v8.setFlagsFromString('--expose-gc')
const gc = vm.runInNewContext('gc') as () => void

export const LINE = 0.25

export async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 4; i++) gc()
}

export function heap(): number {
  const m = process.memoryUsage()
  return m.heapUsed + m.arrayBuffers
}

export interface Reading {
  readonly report: number
  readonly measured: number
  readonly rows: number
}

// The source build() makes, read: its report, then the heap with it and
// with it dropped. build keeps nothing of its own past its return.
export async function measure(build: () => any): Promise<Reading> {
  await settle()
  let d: any = build()
  const report = bytesPerRow(d) as number
  const rows = (d[node] as { rowCount(): number }).rowCount()
  await settle()
  const m1 = heap()
  d = null
  await settle()
  return { report, measured: (m1 - heap()) / rows, rows }
}

// A test reads every case it has and fails at its end, naming each case off
// the line, so one run shows all of them.
export interface Judge {
  within(name: string, x: { report: number; measured: number }): void
  end(): void
}

export function judge(t: { diagnostic(m: string): void }): Judge {
  const off: string[] = []
  return {
    within(name, x) {
      const ratio = x.report / x.measured
      t.diagnostic(`${name}: report ${x.report} B, measured ${x.measured.toFixed(1)} B a row, ratio ${ratio.toFixed(3)}`)
      if (!(Math.abs(x.report - x.measured) <= LINE * x.measured))
        off.push(`${name}: bytesPerRow gave ${x.report} B a row, the heap holds ${x.measured.toFixed(1)} (ratio ${ratio.toFixed(3)}, the line is 25 %)`)
    },
    end() {
      assert.deepEqual(off, [], off.join('\n'))
    },
  }
}
