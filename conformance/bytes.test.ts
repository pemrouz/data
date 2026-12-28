// conformance/bytes.test.ts — bytesPerRow(source) against the heap V8
// measures (data 5, fero's data-store.9; STATUS.md, "fero's slice 4, part 2:
// a store's bytes a row, decided before the code", item 6).
//
// The measured heap (conformance/bytes-heap.ts): each case in a Node
// process of its own, heapUsed + arrayBuffers read settled with the source
// and with it dropped, the difference over the rows the measured bytes a
// row. Each source is made on
// a Runtime of its own, through lane() with a version a record, as fero's
// client writes it, its rows values decoded by decodeValue from
// encodeValue's bytes (SHAPES section 4's form, as a client receives them),
// from a seeded generator. The line, fixed before any run: the report
// within 25 % of it, in every case. A source that grows and shrinks is read
// at each stage against the heap before it was made.
//
// The frame's five plants each turn this red (each in a scratch copy of
// kernel/bytes.ts, put back after; STATUS has the readings): texts counted
// one byte a character (the long texts, 0.61); nested parts not walked (the
// nested rows and the bytes, 0.15 to 0.18, and every shape with a part in
// it: the small rows' tags); the key index left out (the removes and the
// rows of one number, 0.12 to 0.74; the fresh small rows read 0.82, inside
// the line); the sample drawn from the first rows only (the small-first
// rows, 0.11 to 0.13); and the key Map's room worked out from its live
// count (0.59 on the case removed down to a quarter of the Map, added after
// the frame's stages left that plant at 0.77, inside the line).

import assert from 'node:assert'
import { $, lane, HOT, bytesPerRow, backed, node, rowOf, Runtime } from '../api/index.ts'
import { Rand } from './value-kit.ts'
import { RefBacking } from './backing-ref.ts'
import { type Shape, SHAPES, key, made, laneSource, small, mixed } from './bytes-kit.ts'
import { type Judge, cases, judge } from './bytes-heap.ts'

const { test, measure, stages } = await cases(import.meta.url)

// ── the shapes, at 10^4 and 10^5 rows ────────────────────────────────────────

test('bytesPerRow: every shape at 10^4 and 10^5 rows is within 25 % of the measured heap', async (t) => {
  const j = judge(t)
  let seed = 1
  for (const n of [10_000, 100_000])
    for (const [name, shape] of SHAPES) {
      const s = seed++
      j.within(`${name}, ${n} rows`, await measure(() => laneSource(n, shape, s)))
    }
  j.end()
})

// ── the store's kinds ────────────────────────────────────────────────────────

test("bytesPerRow: each kind of store, small rows at 10^5, is within 25 % of the measured heap", async (t) => {
  const j = judge(t)
  const N = 100_000
  j.within('object-born, lane with no versions', await measure(() => laneSource(N, small, 21, true)))
  j.within(
    'array-born ($(array))',
    await measure(() => {
      const r = new Rand(22)
      const a: unknown[] = []
      for (let i = 0; i < N; i++) a.push(made(small(r, i, N)))
      return $(a, { runtime: new Runtime() })
    }),
  )
  j.within(
    'an adopted object ($(obj))',
    await measure(() => {
      const r = new Rand(23)
      const o: Record<string, unknown> = {}
      for (let i = 0; i < N; i++) o[key(i)] = made(small(r, i, N))
      return $(o, { runtime: new Runtime() })
    }),
  )
  j.within(
    'array-born after one remove (its keys in a Map)',
    await measure(() => {
      const r = new Rand(24)
      const a: unknown[] = []
      for (let i = 0; i < N + 1; i++) a.push(made(small(r, i, N)))
      const d = $(a, { runtime: new Runtime() }) as any
      d.at(0).remove()
      return d
    }),
  )
  j.end()
})

// ── after writes and removes ─────────────────────────────────────────────────

test('bytesPerRow: after a field of every row is written, half the rows removed, 90 % removed, and a third removed among undefined rows', async (t) => {
  const j = judge(t)
  const N = 100_000
  j.within(
    'a field of every row written',
    await measure(() => {
      const d = laneSource(N, small, 31)
      const l = lane(d)
      for (let s = 0; s < N; s += 1000) {
        const recs: { type: number; key: string[]; value: unknown }[] = []
        const vers: number[] = []
        for (let i = s; i < s + 1000; i++) {
          recs.push({ type: HOT.update, key: [key(i), 'n'], value: i + 0.5 })
          vers.push(N + i + 1)
        }
        l(recs, vers)
      }
      return d
    }),
  )
  // The review's: a field remove copied the row and deleted the field from
  // the copy, which turns V8's object into a dictionary for its life (817
  // B a row against 442 counted, 0.541). The copy is now made without it.
  j.within(
    'one field removed from every row',
    await measure(() => {
      const d = laneSource(N, small, 35)
      const l = lane(d)
      for (let s = 0; s < N; s += 1000) {
        const recs: { type: number; key: string[] }[] = []
        for (let i = s; i < s + 1000; i++) recs.push({ type: HOT.remove, key: [key(i), 'region'] })
        l(recs)
      }
      assert.ok(!Object.hasOwn(rowOf(d, key(7)), 'region'), 'the field is gone')
      return d
    }),
  )
  for (const [name, part] of [
    ['half the rows removed (not compacted)', 0.5],
    ['90 % removed (compacted)', 0.9],
  ] as const)
    j.within(
      name,
      await measure(() => {
        const d = laneSource(N, small, 32)
        const r = new Rand(33)
        const order = Array.from({ length: N }, (_, i) => i)
        for (let i = N - 1; i > 0; i--) {
          const j = r.int(i + 1)
          const x = order[i]
          order[i] = order[j]
          order[j] = x
        }
        const l = lane(d)
        const gone = Math.round(N * part)
        for (let s = 0; s < gone; s += 1000) {
          const recs: { type: number; key: string[] }[] = []
          for (let i = s; i < Math.min(gone, s + 1000); i++) recs.push({ type: HOT.remove, key: [key(order[i])] })
          l(recs)
        }
        if (part === 0.5) assert.equal((d[node] as any).store.holes, gone, 'not compacted yet')
        else assert.ok((d[node] as any).store.holes < gone, 'compacted')
        return d
      }),
    )
  // A removed row leaves undefined in its slot, and a live row may be
  // undefined too: the draws look such a slot up in the key Map.
  j.within(
    'every other row undefined, a third removed (not compacted)',
    await measure(() => {
      const d = laneSource(N, (r, i, n) => (i % 2 === 1 ? undefined : small(r, i, n)), 34)
      const l = lane(d)
      for (let s = 0; s < N; s += 3000) {
        const recs: { type: number; key: string[] }[] = []
        for (let i = s; i < Math.min(N, s + 3000); i += 3) recs.push({ type: HOT.remove, key: [key(i)] })
        l(recs)
      }
      const st = (d[node] as any).store
      assert.equal(st.holes, Math.ceil(N / 3), 'not compacted yet')
      assert.ok(st.slots.some((x: unknown, i: number) => x === undefined && st.keySlot.get(st.slotKey[i]) === i), 'a live row undefined')
      return d
    }),
  )
  j.end()
})

// ── a source that grows and shrinks ──────────────────────────────────────────

// One run in a process of its own, its base read after its list of live
// rows is made, so that list is not counted among the rows.
async function growAndShrink(j: Judge, name: string, shape: Shape, seed: number): Promise<void> {
  const readings = await stages(async (at) => {
    const r = new Rand(seed)
    const live = new Int32Array(200_000) // the live rows' numbers, made before the base
    let count = 0
    let next = 0
    await at.base()
    let d: any = $({} as Record<string, unknown>, { runtime: new Runtime() })
    let l: any = lane(d)
    const add = (n: number): void => {
      for (let s = 0; s < n; s += 1000) {
        const recs: { type: number; key: string[]; value: unknown }[] = []
        const vers: number[] = []
        for (let i = s; i < Math.min(n, s + 1000); i++) {
          recs.push({ type: HOT.insert, key: [key(next)], value: made(shape(r, next, 100_000)) })
          vers.push(next + 1)
          live[count++] = next++
        }
        l(recs, vers)
      }
    }
    const drop = (n: number): void => {
      for (let s = 0; s < n; s += 1000) {
        const recs: { type: number; key: string[] }[] = []
        for (let i = s; i < Math.min(n, s + 1000); i++) {
          const j = r.int(count)
          recs.push({ type: HOT.remove, key: [key(live[j])] })
          live[j] = live[--count]
        }
        l(recs)
      }
    }
    const stage = (what: string): Promise<void> => at.stage(`${what} (${count} rows)`, bytesPerRow(d) as number, count)
    add(100_000)
    await stage('100,000 rows in')
    drop(50_000)
    await stage('a seeded half removed')
    add(50_000)
    await stage('50,000 new keys')
    for (let i = 0; i < 10; i++) {
      drop(10_000)
      add(10_000)
    }
    await stage('ten rounds of 10,000 removed and 10,000 new')
    drop(90_000)
    await stage('90 % removed')
    d = l = null
  })
  for (const x of readings) j.within(`${name}: ${x.what}`, x)
}

test('bytesPerRow: a source that grows and shrinks stays within 25 % at each stage', async (t) => {
  const j = judge(t)
  await growAndShrink(j, 'small rows', small, 51)
  await growAndShrink(j, 'one number a row', (_r, i) => i, 52)
  // Added after the first runs of the plants (STATUS): the frame's stages
  // left plant (e) at 0.771, inside the line. V8 halves a Map only when its
  // live keys fall below a quarter of its room, so a source removed down to
  // exactly a quarter keeps the most room a key can have (112 B, the bound
  // the frame names), where the live count alone gives a quarter of it.
  j.within(
    'one number a row, 100,000 in and a seeded 67,232 removed (32,768 rows, a quarter of the Map)',
    await measure(() => {
      const d = laneSource(100_000, (_r, i) => i, 53)
      const r = new Rand(54)
      const left = Array.from({ length: 100_000 }, (_, i) => i)
      const l = lane(d)
      for (let gone = 0; gone < 100_000 - 32_768; ) {
        const recs: { type: number; key: string[] }[] = []
        for (let i = 0; i < 1000 && gone < 100_000 - 32_768; i++, gone++) {
          const x = r.int(left.length)
          recs.push({ type: HOT.remove, key: [key(left[x])] })
          left[x] = left[left.length - 1]
          left.pop()
        }
        l(recs)
      }
      assert.equal((d[node] as any).store.room, 131_072, 'the Map not halved yet')
      return d
    }),
  )
  j.end()
})

// ── the review's shapes ──────────────────────────────────────────────────────

// Rows by make(i), written through lane() with a version a record.
function rowsBy(n: number, make: (i: number) => unknown): any {
  const d = $({} as Record<string, unknown>, { runtime: new Runtime() })
  const l = lane(d)
  for (let s = 0; s < n; s += 1000) {
    const recs: { type: number; key: string[]; value: unknown }[] = []
    const vers: number[] = []
    for (let i = s; i < Math.min(n, s + 1000); i++) {
      recs.push({ type: HOT.insert, key: [key(i)], value: make(i) })
      vers.push(i + 1)
    }
    l(recs, vers)
  }
  return d
}

test("bytesPerRow: the review's shapes are within 25 % of the measured heap", async (t) => {
  const j = judge(t)
  // V8 keeps an array of numbers only unboxed while it can grow: frozen
  // (decodeValue freezes every array it makes), each double is a box
  // (0.517 before).
  const doubles = (i: number): number[] => {
    const v: number[] = []
    for (let k = 0; k < 32; k++) v.push(i + k + 0.5)
    return v
  }
  j.within('32 doubles, frozen (decoded), 10^4 rows', await measure(() => rowsBy(10_000, (i) => made({ v: doubles(i) }))))
  j.within('32 doubles, not frozen, 10^4 rows', await measure(() => rowsBy(10_000, (i) => ({ v: doubles(i) }))))
  j.within('32 small integers, frozen (decoded), 10^4 rows', await measure(() => rowsBy(10_000, (i) => made({ v: doubles(i).map(Math.floor) }))))
  // Index keys live in V8's elements store, apart from the fields: a
  // FixedArray grown as push grows one, or a dictionary when a key is far
  // past its room (0.49 to 0.59 before).
  j.within("index keys '2021' and '2022', 10^5 rows", await measure(() => rowsBy(100_000, (i) => made({ n: i, s: { '2021': 5, '2022': 7 } }))))
  j.within('one index key of its own a row, String(i), 10^5 rows', await measure(() => rowsBy(100_000, (i) => made({ n: i, s: { [String(i)]: 1 } }))))
  const keyed = (n: number, step: number, v: (k: number) => unknown): Record<string, unknown> => {
    const o: Record<string, unknown> = {}
    for (let k = 0; k < n; k++) o[String(step * k)] = v(k)
    return o
  }
  j.within('ten dense index keys of doubles, 10^5 rows', await measure(() => rowsBy(100_000, (i) => made({ n: i, s: keyed(10, 1, (k) => k + 0.5) }))))
  j.within('forty index keys three apart, of texts, 10^4 rows', await measure(() => rowsBy(10_000, (i) => made({ n: i, s: keyed(40, 3, (k) => 'v' + k) }))))
  j.within('index keys beside named fields, 10^5 rows', await measure(() => rowsBy(100_000, (i) => made({ '0': i, '1': 'x' + i, a: 1, b: 'y' }))))
  // Once a field holds a number V8 boxes, every number in it is a box, in
  // every row of that hidden class: one row in 50 with fractions makes the
  // integers of the other 49 boxes too (four such fields: 0.701 when each
  // number is counted by its own value; one field among four: 0.916). Names
  // no other test uses, so no other row's class has boxed them first.
  j.within('four integer fields, one row in 50 with fractions, 10^5 rows', await measure(() =>
    rowsBy(100_000, (i) => made(i % 50 === 7 ? { q1: i + 0.5, q2: 0.5, q3: 0.5, q4: 0.5 } : { q1: i, q2: i * 2, q3: i % 7, q4: i % 3 }))))
  j.within('one integer field among four, one row in 50 with a fraction, 10^5 rows', await measure(() =>
    rowsBy(100_000, (i) => made({ r50: i, part: i % 50 === 7 ? i + 0.5 : i, twice: i * 2, t: 'x' + i }))))
  j.end()
})

// ── the room counters' one-pass paths ────────────────────────────────────────

// The first remove from an array-born source (materializeKeys) and the first
// new key of an adopted object (promote) fill the key Map in one pass, and
// set its room from the keys put in (roomOf, kernel/store.ts). Rows of one
// number, so the Map's share of the bytes is large enough to see: each case
// is red with its roomOf call planted out (the room left at 4).
test("bytesPerRow: the key Map's room after the one-pass paths is within 25 % of the measured heap", async (t) => {
  const j = judge(t)
  const N = 100_000
  j.within(
    'one number a row, array-born, after one remove (materializeKeys)',
    await measure(() => {
      const d = $(Array.from({ length: N + 1 }, (_, i) => i), { runtime: new Runtime() }) as any
      d.at(0).remove()
      return d
    }),
  )
  j.within(
    'one number a row, an adopted object, after one new key (promote)',
    await measure(() => {
      const o: Record<string, number> = {}
      for (let i = 0; i < N; i++) o[key(i)] = i
      const d = $(o, { runtime: new Runtime() }) as any
      lane(d)([{ type: HOT.insert, key: ['new'], value: 1 }])
      return d
    }),
  )
  j.end()
})

// ── a long array ──────────────────────────────────────────────────────────────

// A call walks PARTS parts at most: 100 rows, each an array of one item at
// index 10^7, took 22 to 28 s a call when every hole was walked. The line,
// fixed before any run: each of three calls under 250 ms, and the count at
// or above the heap measured (a sparse array is counted as if dense).
test('bytesPerRow: rows of a sparse array of length 10^7 + 1 take one call under 250 ms, three times, counted at or above the heap', async (t) => {
  const make = (): any => {
    const o: Record<string, unknown> = {}
    for (let i = 0; i < 100; i++) {
      const a: number[] = []
      a[10_000_000] = i
      o[key(i)] = { a }
    }
    return $(o, { runtime: new Runtime() })
  }
  const x = await measure(make)
  t.diagnostic(`report ${x.report} B, measured ${x.measured.toFixed(1)} B a row`)
  assert.ok(x.report >= x.measured, `bytesPerRow gave ${x.report} B a row, the heap holds ${x.measured.toFixed(1)}`)
  const d = make()
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now()
    const b = bytesPerRow(d) as number
    const ms = performance.now() - t0
    t.diagnostic(`call ${r + 1}: ${b} B a row, ${ms.toFixed(1)} ms`)
    assert.ok(ms < 250, `call ${r + 1} took ${ms.toFixed(1)} ms, the line is 250`)
  }
})

// ── no rows, and what is refused ─────────────────────────────────────────────

test('bytesPerRow: a source with no row gives undefined, one emptied by removes too', () => {
  assert.equal(bytesPerRow($({})), undefined)
  assert.equal(bytesPerRow($([])), undefined)
  const d = $({} as Record<string, number>) as any
  const l = lane(d)
  l([0, 1, 2].map((i) => ({ type: HOT.insert, key: [key(i)], value: i })))
  assert.ok((bytesPerRow(d) as number) > 0)
  l([0, 1, 2].map((i) => ({ type: HOT.remove, key: [key(i)] })))
  assert.equal(bytesPerRow(d), undefined)
  assert.equal(bytesPerRow(d[node]), undefined, 'a raw SourceNode')
})

test('bytesPerRow: a whole number of bytes, the same for two calls on the same rows, and a raw node gives what its lens does', () => {
  const d = laneSource(5_000, mixed, 41)
  const a = bytesPerRow(d) as number
  assert.ok(Number.isInteger(a) && a > 0)
  assert.equal(bytesPerRow(d), a)
  assert.equal(bytesPerRow(d[node]), a)
})

test('bytesPerRow: a view, a scalar, a lens at a path, a backed source and anything not a source are refused, naming what to pass', () => {
  const d = $({ a: { n: 1 }, b: { n: 2 } }) as any
  const v = d.filter((r: { n: number }) => r.n > 1)
  assert.throws(() => bytesPerRow(v), /bytesPerRow\(\) counts a source's store — a view \(filter\) keeps no rows of its own/)
  assert.throws(() => bytesPerRow(v[node]), /a view \(filter\) keeps no rows of its own/)
  assert.throws(() => bytesPerRow(d.sum('n')), /a view \(sum\) keeps no rows of its own/)
  assert.throws(() => bytesPerRow(d.at('a')), /not a path below it — pass the source's root lens \(bytesPerRow\(d\), not bytesPerRow\(d\.at\("a"\)\)\)/)
  const bk = backed(new RefBacking(), { runtime: new Runtime() }) as any
  assert.throws(() => bytesPerRow(bk), /a backed\(\) source keeps none: its rows live in its backing/)
  assert.throws(() => bytesPerRow(bk[node]), /a backed\(\) source keeps none/)
  assert.throws(() => bytesPerRow(42), /target must be a source .*\(got number\)/)
  assert.throws(() => bytesPerRow(null), /\(got null\)/)
  assert.throws(() => bytesPerRow({ a: 1 }), /\(got an object that is not a node\)/)
  assert.throws(() => bytesPerRow(() => 1), /\(got function\)/)
  assert.throws(() => bytesPerRow([1]), /\(got an array\)/)
})

test('bytesPerRow: a disposed source still counts its rows; a read inside a batch counts what is written so far', () => {
  const rt = new Runtime()
  const d = $({} as Record<string, unknown>, { runtime: rt }) as any
  const l = lane(d)
  l([{ type: HOT.insert, key: ['a'], value: { n: 1 } }])
  const one = bytesPerRow(d) as number
  rt.batch(() => {
    l([{ type: HOT.insert, key: ['b'], value: { n: 2, t: 'x'.repeat(4000) } }])
    assert.ok((bytesPerRow(d) as number) > 2000, 'the row written in the batch is counted')
  })
  d[node].dispose()
  assert.ok((bytesPerRow(d) as number) > one)
})
