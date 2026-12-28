// conformance/bytes-draws.test.ts — the sample bytesPerRow reads, where
// removed slots sit in a run (data 5, fero's data-store.9; STATUS.md, "a
// store's bytes a row, the review's fixes", item 2). A file of its own, so
// its twelve sources of 10^5 rows are measured beside bytes.test.ts.
//
// The review's case: a store whose oldest rows are removed (a log that
// drops its oldest) keeps a run of removed slots until it compacts. A
// removed slot passed its draw to the next live one, so every draw in the
// run read the first live row after it: about half the draws read one row,
// 0.654 to 1.483 over twelve seeds of the mixed rows. A removed draw is
// skipped now, and the mean is over the live draws.

import assert from 'node:assert'
import { lane, HOT, node } from '../api/index.ts'
import { WHOLE, DRAWS, SEED } from '../kernel/bytes.ts'
import { key, laneSource, mixed, small } from './bytes-kit.ts'
import { cases, judge } from './bytes-heap.ts'

const { test, measure } = await cases(import.meta.url)

test('bytesPerRow: the oldest 49,000 of 100,000 mixed rows removed, twelve seeds, each within 25 % of the measured heap', async (t) => {
  const j = judge(t)
  const N = 100_000
  const GONE = 49_000
  for (let seed = 1; seed <= 12; seed++)
    j.within(
      `seed ${seed}`,
      await measure(() => {
        const d = laneSource(N, mixed, 600 + seed)
        const l = lane(d)
        for (let s = 0; s < GONE; s += 1000) {
          const recs: { type: number; key: string[] }[] = []
          for (let i = s; i < s + 1000; i++) recs.push({ type: HOT.remove, key: [key(i)] })
          l(recs)
        }
        assert.equal((d[node] as any).store.holes, GONE, 'not compacted: the removed slots are one run')
        return d
      }),
    )
  j.end()
})

// The fallback: every draw falls on a removed slot (the removes are the
// draws themselves, fewer than half the slots, so the store does not
// compact). The call reads the first live rows of the key Map instead.
test('bytesPerRow: when every draw falls on a removed slot, the first live rows are read, within 25 %', async (t) => {
  const j = judge(t)
  const N = 100 * WHOLE // past WHOLE, so the rows are drawn; 10^5 rows or so, so the heap reads steady
  j.within(
    `${N} small rows, the ${DRAWS} the draws fall on removed`,
    await measure(() => {
      const d = laneSource(N, small, 610)
      const len = (d[node] as any).store.slots.length
      let x = SEED
      const recs: { type: number; key: string[] }[] = []
      for (let i = 0; i < DRAWS; i++) {
        x ^= x << 13
        x ^= x >>> 17
        x ^= x << 5
        recs.push({ type: HOT.remove, key: [key(Math.floor(((i + (x >>> 0) / 4294967296) * len) / DRAWS))] })
      }
      lane(d)(recs)
      const st = (d[node] as any).store
      assert.equal(st.holes, DRAWS, 'not compacted')
      assert.equal(st.size, N - DRAWS)
      return d
    }),
  )
  j.end()
})
