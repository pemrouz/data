// conformance/two-bytes.test.ts — bytesPerRow over rows in two levels
// against the heap V8 measures (data 5, D3's T8; STATUS.md, "sources in two
// levels, decided before the code": the store's bytes, the partition index
// among them, over its rows; a partition's lens refused, since its rows
// share one store).
//
// The bytes step's own heap method (conformance/bytes-heap.ts): each case in
// a Node process of its own, heapUsed + arrayBuffers read settled with the
// source and with it dropped, the difference over the rows the measured
// bytes a row, and its line, fixed before any run: the report within 25 %
// of it, in every case. Each source is made on a Runtime of its own,
// written through lane() with a version a record as fero's client writes
// one (records keyed [p, r]), its rows decoded from their value bytes
// (conformance/bytes-kit.ts), unless the case says $(). The partitions are
// of every size, from one row each to all the rows in one, skewed, with
// names of every kind the index keeps apart (short ones its own texts, long
// ones slices of a joined key, wide ones, and the empty one), and rows
// removed alone and whole partitions at once.
//
// Each of three plants (a scratch copy of kernel/bytes.ts, put back after;
// STATUS has the readings) turns this red: the index left out (every case
// of a partition a row, 0.68 to 0.73, and the count by hand); a row's
// partition counted whole for each row drawn, not shared over its rows
// (every case with partitions of more than a row, 1.32 to 5,198, and the
// count by hand); and the index worked out from the partitions the draws
// meet, each counted once, times the partitions (the skewed case, 9.67).

import assert from 'node:assert'
import { $, lane, HOT, bytesPerRow, backed, node, Runtime } from '../api/index.ts'
import { Rand } from './value-kit.ts'
import { RefBacking } from './backing-ref.ts'
import { type Shape, made, small, mixed, nested, key } from './bytes-kit.ts'
import { cases, judge } from './bytes-heap.ts'

const { test, measure } = await cases(import.meta.url)

type Rec = { type: number; key: string[]; value?: unknown }

// A source of rows in two levels written by lane(), 1,000 records a call,
// row i in partition part(i), each with a version.
function laneTwo(n: number, part: (i: number) => string, shape: Shape, seed: number, row: (i: number) => string = key): any {
  const r = new Rand(seed)
  const d = $({}, { rows: 'grouped', runtime: new Runtime() }) as any
  const l = lane(d)
  for (let s = 0; s < n; s += 1000) {
    const recs: Rec[] = []
    const vers: number[] = []
    for (let i = s; i < Math.min(n, s + 1000); i++) {
      recs.push({ type: HOT.insert, key: [part(i), row(i)], value: made(shape(r, i, n)) })
      vers.push(i + 1)
    }
    l(recs, vers)
  }
  return d
}

const room = (i: number): string => 'room-' + i
const N = 100_000

test('two levels, T8: bytesPerRow over partitions of every size, from one row each to one of all the rows, is within 25 % of the measured heap', async (t) => {
  const j = judge(t)
  let seed = 1
  for (const [name, shape] of [['small flat rows', small], ['mixed sizes', mixed]] as const)
    for (const P of [1, 100, 10_000, N]) {
      const s = seed++
      j.within(`${name}, ${N} rows in ${P} partitions`, await measure(() => laneTwo(N, (i) => room(i % P), shape, s)))
    }
  j.within('nested rows, 10^4 rows in 1,000 partitions', await measure(() => laneTwo(10_000, (i) => room(i % 1000), nested, 9)))
  // 1,024 live rows or fewer are walked whole: every partition's share summed
  j.within('small flat rows, 1,000 rows in 100 partitions (walked whole)', await measure(() => laneTwo(1000, (i) => room(i % 100), small, 10)))
  j.within(
    'small flat rows made by $(), 10^5 rows in 10^4 partitions',
    await measure(() => {
      const r = new Rand(11)
      const v: Record<string, Record<string, unknown>> = {}
      for (let i = 0; i < N; i++) (v[room(i % 10_000)] ??= {})[key(i)] = made(small(r, i, N))
      return $(v, { rows: 'grouped', runtime: new Runtime() })
    }),
  )
  j.end()
})

test('two levels, T8: skewed partitions and every kind of partition name are within 25 % of the measured heap', async (t) => {
  const j = judge(t)
  // half the rows in one partition, the rest one a partition: a draw lands
  // in the big one half the time, and its share is its Set over its rows
  j.within('half the rows in one partition, the rest one a partition', await measure(() => laneTwo(N, (i) => (i % 2 === 0 ? 'big' : room(i)), small, 21)))
  // sizes log-even from 1 to 10^4 rows
  j.within(
    'partition sizes drawn log-evenly from 1 to 10^4 rows',
    await measure(() => {
      const r = new Rand(22)
      const of: string[] = []
      for (let p = 0; of.length < N; p++) for (let k = Math.max(1, Math.floor(Math.exp(r.next() * Math.log(10_000)))); k > 0 && of.length < N; k--) of.push(room(p))
      return laneTwo(N, (i) => of[i], small, 23)
    }),
  )
  // From 13 characters V8 keeps the index's key as a slice of a joined key
  j.within('long partition names (a slice), a row each', await measure(() => laneTwo(N, (i) => 'a-chat-room-of-the-team-' + i, small, 24)))
  j.within('long partition names (a slice), 10 rows each', await measure(() => laneTwo(N, (i) => 'a-chat-room-of-the-team-' + (i % 10_000), small, 25)))
  j.within('wide partition names, a row each', await measure(() => laneTwo(N, (i) => 'αίθ' + i, small, 26)))
  // a Latin name cut from a wide joined key is wide too
  j.within('Latin partition names, wide row keys, a row each', await measure(() => laneTwo(N, (i) => 'r' + i, small, 27, (i) => 'κλειδί-' + i)))
  // NUL in a name is escaped inside (kernel/pairkey.ts)
  j.within('partition names holding NUL, 10 rows each', await measure(() => laneTwo(N, (i) => 'r\0' + (i % 10_000), small, 28)))
  // '' and one character are V8's shared texts
  j.within("the partitions '', 'a' to 'z'", await measure(() => laneTwo(N, (i) => (i % 27 === 0 ? '' : String.fromCharCode(96 + (i % 27))), small, 29)))
  j.end()
})

test('two levels, T8: after rows removed one at a time and whole partitions removed, within 25 % of the measured heap', async (t) => {
  const j = judge(t)
  for (const [name, part] of [
    ['half the rows removed at random, 10 rows a partition', 0.5],
    ['90 % of the rows removed at random, 10 rows a partition', 0.9],
  ] as const)
    j.within(
      name,
      await measure(() => {
        const d = laneTwo(N, (i) => room(i % 10_000), small, 31)
        const r = new Rand(32)
        const order = Array.from({ length: N }, (_, i) => i)
        for (let i = N - 1; i > 0; i--) {
          const k = r.int(i + 1)
          const x = order[i]
          order[i] = order[k]
          order[k] = x
        }
        const l = lane(d)
        const gone = Math.round(N * part)
        for (let s = 0; s < gone; s += 1000) {
          const recs: Rec[] = []
          for (let i = s; i < Math.min(gone, s + 1000); i++) recs.push({ type: HOT.remove, key: [room(order[i] % 10_000), key(order[i])] })
          l(recs)
        }
        return d
      }),
    )
  j.within(
    'three partitions in four removed whole (a remove of [p]), 10 rows a partition',
    await measure(() => {
      const d = laneTwo(N, (i) => room(i % 10_000), small, 33)
      const l = lane(d)
      const recs: Rec[] = []
      for (let p = 0; p < 10_000; p++) if (p % 4 !== 0) recs.push({ type: HOT.remove, key: [room(p)] })
      l(recs)
      assert.equal((d[node] as any).store.parts.size, 2500)
      return d
    }),
  )
  j.within(
    'a partition a row, 90 % removed',
    await measure(() => {
      const d = laneTwo(N, room, small, 34)
      const l = lane(d)
      for (let s = 0; s < N; s += 1000) {
        const recs: Rec[] = []
        for (let i = s; i < s + 1000; i++) if (i % 10 !== 0) recs.push({ type: HOT.remove, key: [room(i), key(i)] })
        l(recs)
      }
      return d
    }),
  )
  j.end()
})

// The index's bytes as kernel/bytes.ts models them, worked out by hand from
// the partitions' sizes and names, for a store walked whole: the report less
// a one-level twin's (the same rows under the same joined keys) is exactly
// the index's share, to the rounding.
test('two levels, T8: over a store walked whole, the index adds each Set, each partition text and the Map, by hand', () => {
  const pow2 = (n: number): number => {
    let r = 4
    while (r < n) r *= 2
    return r
  }
  const text = (s: string): number => (s.length === 0 || (s.length === 1 && s.charCodeAt(0) < 256) ? 0 : s.length >= 13 ? 32 : Math.ceil((16 + s.length) / 8) * 8)
  const sizes: [string, number][] = [['general', 1], ['random', 3], ['a', 5], ['', 2], ['a-long-room-name', 9], ['x'.repeat(12), 4]]
  const v: Record<string, Record<string, unknown>> = {}
  const flat: Record<string, unknown> = {}
  for (const [p, n] of sizes)
    for (let i = 0; i < n; i++) {
      const row = { n: i, t: 'm' + i }
      ;(v[p] ??= {})['m' + i] = row
      flat[p + '\0\0' + 'm' + i] = row
    }
  const two = $(v, { rows: 'grouped', runtime: new Runtime() })
  const one = $({} as Record<string, unknown>, { runtime: new Runtime() }) as any
  for (const k of Object.keys(flat)) one.at(k).set(flat[k]) // a key Map store, as the family's
  const live = Object.keys(flat).length
  let index = 40 + 28 * pow2(sizes.length)
  for (const [p, n] of sizes) index += 72 + 20 * pow2(n) + text(p)
  const got = (bytesPerRow(two) as number) * live
  const base = (bytesPerRow(one) as number) * live
  assert.ok(Math.abs(got - base - index) < 2 * live, `the index's bytes: ${got - base} against ${index} by hand (to the rounding of two reports)`)
})

test('two levels, T8: bytesPerRow takes the source, its root lens or its node; a partition, a row, a view, a backed source are refused', () => {
  const rt = new Runtime()
  const d = $({ p: { a: { v: 1 } }, q: { b: { v: 2 }, c: { v: 3 } } }, { rows: 'grouped', runtime: rt }) as any
  const b = bytesPerRow(d) as number
  assert.ok(Number.isInteger(b) && b > 0, `a whole number of bytes (${b})`)
  assert.equal(bytesPerRow(d), b, 'the same for two calls on the same rows')
  assert.equal(bytesPerRow(d[node]), b, 'a raw node gives what its lens does')
  const part = {
    message: `data: bytesPerRow() counts a whole source's store, and a partition's rows share their source's — pass the source's root lens (bytesPerRow(d), not bytesPerRow(d.at("p")))`,
  }
  assert.throws(() => bytesPerRow(d.at('p')), part)
  assert.throws(() => bytesPerRow(d.filter(() => true).at('p')), part, "a view's partition")
  assert.throws(() => bytesPerRow(d.at('p', 'a')), {
    message: `data: bytesPerRow() counts a whole source's store, not a path below it — pass the source's root lens (bytesPerRow(d), not bytesPerRow(d.at("p", "a")))`,
  })
  assert.throws(() => bytesPerRow(d.at('p', 'a', 'v')), /not a path below it .*bytesPerRow\(d\.at\("p", "a"\)\)/)
  const view = { message: /^data: bytesPerRow\(\) counts a source's store — a view \(filter\) keeps no rows of its own, its rows are its source's: pass the source's root lens$/ }
  assert.throws(() => bytesPerRow(d.filter(() => true)), view, 'a view over every row')
  assert.throws(() => bytesPerRow(d.at('p').filter(() => true)), view, 'a view inside a partition')
  const pn = (d[node] as any).partNodes?.values().next().value
  assert.ok(pn !== undefined, 'a partition node lives')
  assert.throws(() => bytesPerRow(pn), /a view \(partition\) keeps no rows of its own/, 'a raw partition node')
  const bk = backed(new RefBacking({ pairs: true }), { rows: 'grouped', runtime: new Runtime() })
  assert.throws(() => bytesPerRow(bk), /a backed\(\) source keeps none: its rows live in its backing/)
  // no row, and emptied by removes
  assert.equal(bytesPerRow($({}, { rows: 'grouped', runtime: new Runtime() })), undefined)
  d.at('p').remove()
  d.at('q').remove()
  assert.equal(bytesPerRow(d), undefined, 'every partition removed')
  d.at('r', 'x').set({ v: 4 })
  assert.ok((bytesPerRow(d) as number) > 0, 'a row again')
})
