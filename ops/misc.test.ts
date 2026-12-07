// ops/misc.test.ts — conformance-first tests for the misc family:
// max/min, some/every, reduce (2-arg + 3-arg), distinct, tap, toValue ('to'),
// keysView/valuesView. Every collection node is wrapped with conform() at
// creation, every scalar with conformScalar() — legality + replay are
// asserted on EVERY commit automatically; oracles are asserted per step.

import { test } from 'node:test'
import assert from 'node:assert'
import { Runtime } from '../kernel/runtime.ts'
import { SourceNode } from '../kernel/node.ts'
import type { DataNode } from '../kernel/node.ts'
import type { CommitBatch, RowKey } from '../contract/delta.ts'
import { filter } from './rowops.ts'
import { registry } from './registry.ts'
import { conform, conformScalar, assertOracle, assertScalarOracle } from '../conformance/harness.ts'
import { deepEq as oracleEq } from '../conformance/replay.ts'
import {
  max, min, some, every, reduce, distinct, tap, toValue, keysView, valuesView,
  tapHasParam,
} from './misc.ts'

const same = assert.deepStrictEqual
const ok = assert.ok

type Row = { region: string; val: number; nested: { deep: number } }

const rows = (): Record<string, Row> => ({
  a: { region: 'north', val: 10, nested: { deep: 1 } },
  b: { region: 'south', val: 20, nested: { deep: 2 } },
  c: { region: 'north', val: 30, nested: { deep: 3 } },
})

// Seeded LCG — deterministic pseudo-random churn (no Math.random anywhere).
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

const REGIONS = ['north', 'south', 'east', 'west']

// ── independent oracles ──────────────────────────────────────────────────────

const extremumOracle = (snap: Map<RowKey, any>, col: string | undefined, dir: 1 | -1) => {
  let m: any
  for (const row of snap.values()) {
    const x = col === undefined ? row : row?.[col]
    if (x === undefined || x === null) continue
    if (m === undefined || (dir === 1 ? x > m : x < m)) m = x
  }
  return m
}

const distinctOracle = (parent: DataNode<any>, fn: (r: any) => unknown) => (): Map<RowKey, unknown> => {
  const m = new Map<RowKey, unknown>()
  for (const row of parent.snapshot().values()) {
    const v = fn(row)
    const dk = oracleKey(v)
    if (!m.has(dk)) m.set(dk, v)
  }
  return m
}

// An independent statement of the bucket rule (NOT ops/misc.ts's bucketKey):
// a primitive buckets by String(v); a non-null object by its structure —
// recursively key-sorted JSON, arrays in order.
const oracleKey = (v: unknown): string => {
  const norm = (x: any): any =>
    x === null || typeof x !== 'object' ? x
    : Array.isArray(x) ? x.map(norm)
    : Object.fromEntries(Object.keys(x).sort().map((k) => [k, norm(x[k])]))
  if (v === null || typeof v !== 'object') return String(v)
  try {
    return JSON.stringify(norm(v))
  } catch {
    return '[object Object]' // a cycle (norm overflows the stack) cannot serialize
  }
}

// Bucketed-sum fold used across the reduce tests: region → Σ nested.deep.
const foldAdd = (acc: any, r: Row) => {
  acc[r.region] = (acc[r.region] ?? 0) + r.nested.deep
  return acc
}
const foldRemove = (acc: any, r: Row) => {
  if ((acc[r.region] -= r.nested.deep) === 0) delete acc[r.region]
  return acc
}
const foldOracle = (parent: DataNode<Row>) => () => {
  const acc: Record<string, number> = {}
  for (const r of parent.snapshot().values()) foldAdd(acc, r)
  return acc
}

// ── max / min ────────────────────────────────────────────────────────────────

test('max/min: object source — incremental improve, evict-recompute, projection exclusion, empty → undefined', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const mx = max(src, 'val')
  const mn = min(src, 'val')
  conformScalar(mx)
  conformScalar(mn)
  same(mx.value(), 30)
  same(mn.value(), 10)

  src.write('d', [], { region: 'east', val: 50, nested: { deep: 4 } }) // improving add
  same(mx.value(), 50)
  src.remove('d') // evict the current max → O(n) recompute from tracked
  same(mx.value(), 30)
  src.write('c', ['val'], 5) // update EVICTS max 30 (and improves min)
  same(mx.value(), 20)
  same(mn.value(), 5)
  src.write('a', ['val'], null as any) // null projection → excluded
  same(mx.value(), 20)
  same(mn.value(), 5)
  src.write('b', ['val'], null as any)
  src.write('c', ['val'], null as any)
  same(mx.value(), undefined) // empty projected set → undefined
  same(mn.value(), undefined)
  src.write('a', ['val'], 7) // re-enter from empty
  same(mx.value(), 7)
  same(mn.value(), 7)
})

test('max/min: array source — no-col projection, mid-insert, evict, seeded churn vs oracle', () => {
  const rt = new Runtime()
  const src = new SourceNode<number>(rt, [3, 9, 4])
  const mx = max(src)
  const mn = min(src)
  conformScalar(mx)
  conformScalar(mn)
  same(mx.value(), 9)
  same(mn.value(), 3)

  src.remove(1) // remove the 9 (current max) → recompute
  same(mx.value(), 4)
  src.insert(7, 0) // mid-insert
  same(mx.value(), 7)
  src.write(0, [], 1) // whole-slot overwrite of the 3 → new min
  same(mn.value(), 1)

  const rnd = lcg(7)
  for (let i = 0; i < 150; i++) {
    const keys = [...src.snapshot().keys()]
    const roll = Math.floor(rnd() * 3)
    if (roll === 0 || keys.length === 0) src.insert(Math.floor(rnd() * 100), Math.floor(rnd() * (keys.length + 1)))
    else if (roll === 1) src.remove(keys[Math.floor(rnd() * keys.length)])
    else src.write(keys[Math.floor(rnd() * keys.length)], [], Math.floor(rnd() * 100))
    same(mx.value(), extremumOracle(src.snapshot(), undefined, 1))
    same(mn.value(), extremumOracle(src.snapshot(), undefined, -1))
  }
})

test('max/min: chained downstream of filter, batch() writes, mid-batch flush-on-read', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const north = filter(src, (r) => r.region === 'north')
  conform(north)
  const mx = max(north, 'val')
  conformScalar(mx)
  same(mx.value(), 30)

  src.write('b', ['region'], 'north') // b enters the filter
  same(mx.value(), 30)
  src.write('b', ['val'], 99)
  same(mx.value(), 99)
  src.write('b', ['region'], 'west') // b leaves — evicts the max through the filter
  same(mx.value(), 30)

  rt.batch(() => {
    src.write('c', ['val'], 1) // evict
    src.write('z', [], { region: 'north', val: 55, nested: { deep: 5 } })
    same(mx.value(), 55) // SCHEDULE 2b: derived read consistent mid-batch
  })
  same(mx.value(), 55)
})

// ── some / every ─────────────────────────────────────────────────────────────

test('some/every: object source — transitions and the v2 empty-set contracts (some→false, every→true)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const s = some(src, (r) => r.val > 25)
  const e = every(src, (r) => r.val > 5)
  conformScalar(s)
  conformScalar(e)
  same(s.value(), true) // c: 30
  same(e.value(), true)

  src.write('c', ['val'], 12) // last >25 row drops
  same(s.value(), false)
  src.write('a', ['val'], 3) // a fails the every predicate
  same(e.value(), false)
  src.write('a', ['val'], 6)
  same(e.value(), true)

  src.remove('a')
  src.remove('b')
  src.remove('c')
  same(s.value(), false) // empty → false
  same(e.value(), true) // empty → true (vacuous truth)

  src.write('x', [], { region: 'east', val: 100, nested: { deep: 1 } })
  same(s.value(), true)
  same(e.value(), true)
})

test('some/every: array source with churn + batch writes; chained after filter', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, [
    { region: 'north', val: 2, nested: { deep: 1 } },
    { region: 'south', val: 4, nested: { deep: 2 } },
  ])
  const north = filter(src, (r) => r.region === 'north')
  const s = some(north, (r) => r.val > 3)
  const e = every(north, (r) => r.val % 2 === 0)
  conformScalar(s)
  conformScalar(e)
  same(s.value(), false)
  same(e.value(), true)

  rt.batch(() => {
    src.insert({ region: 'north', val: 8, nested: { deep: 3 } }, 1) // mid-insert, passes
    src.write(0, ['val'], 5) // key 0 now odd → every false
  })
  same(s.value(), true)
  same(e.value(), false)

  src.remove(0)
  same(e.value(), true)
  src.write(2, ['region'], 'south') // the val-8 row leaves the filter
  same(s.value(), false)
  same(e.value(), true) // filter view empty → vacuous truth

  const rnd = lcg(11)
  for (let i = 0; i < 100; i++) {
    const keys = [...src.snapshot().keys()]
    const roll = Math.floor(rnd() * 3)
    if (roll === 0 || keys.length === 0)
      src.insert(
        { region: REGIONS[Math.floor(rnd() * 4)], val: Math.floor(rnd() * 10), nested: { deep: 1 } },
        Math.floor(rnd() * (keys.length + 1)),
      )
    else if (roll === 1) src.remove(keys[Math.floor(rnd() * keys.length)])
    else src.write(keys[Math.floor(rnd() * keys.length)], ['val'], Math.floor(rnd() * 10))
    const nrows = [...north.snapshot().values()]
    same(s.value(), nrows.some((r) => r.val > 3))
    same(e.value(), nrows.every((r) => r.val % 2 === 0))
  }
})

// ── reduce ───────────────────────────────────────────────────────────────────

test('reduce 2-arg: numeric fold, ordered (array display-order) string fold, mutable-object init cloned per rebuild', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const total = reduce(src, (a: number, r: Row) => a + r.val, 0)
  conformScalar(total)
  same(total.value(), 60)
  src.write('a', ['val'], 40)
  same(total.value(), 90)
  src.remove('b')
  same(total.value(), 70)

  // Non-commutative fold over an ordered source: folds in DISPLAY order.
  const asrc = new SourceNode<number>(rt, [1, 2, 3])
  const joined = reduce(asrc, (a: string, x: number) => a + x, '')
  conformScalar(joined)
  same(joined.value(), '123')
  asrc.insert(9, 1) // mid-insert → display order [1, 9, 2, 3]
  same(joined.value(), '1923')
  asrc.remove(1) // the row valued 2
  same(joined.value(), '193')

  // Mutable {} init: each rebuild starts from a FRESH clone (v2 parity —
  // reusing one init object compounded contributions across rebuilds).
  const byRegion = reduce(src, (acc: any, r: Row) => { acc[r.region] = (acc[r.region] ?? 0) + r.val; return acc }, {})
  conformScalar(byRegion)
  same(byRegion.value(), { north: 70 })
  src.write('b', [], { region: 'south', val: 5, nested: { deep: 2 } })
  same(byRegion.value(), { north: 70, south: 5 })
  src.write('b', ['val'], 6)
  same(byRegion.value(), { north: 70, south: 6 }) // not 11 — fresh clone per rebuild
})

test('reduce: a DataNode init throws with guidance (assertPlainInit ported)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const other = new SourceNode<number>(rt, [1])
  assert.throws(() => reduce(src, (a: number, r: Row) => a + r.val, other as any), /identity element/)
  assert.throws(
    () => reduce(src, (a: any) => a, (a: any) => a, other as any),
    /identity element/,
  )
})

// I-38: the 3-arg fold used to seed with the caller's init object ITSELF, so
// an in-place `add` mutated it: the caller's `{}` filled up, and a second view
// built from the same `{}` started from the first one's totals.
test('reduce 3-arg: an object init is cloned — the caller\'s {} stays {}, two views are independent, a mid-batch read matches the oracle', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const shared: Record<string, number> = {}
  const v1 = reduce(src, foldAdd, foldRemove, shared)
  const v2 = reduce(src, foldAdd, foldRemove, shared)
  conformScalar(v1)
  conformScalar(v2)
  const oracle = foldOracle(src)
  same(shared, {}) // the caller's object is untouched
  same(v1.value(), { north: 4, south: 2 })
  same(v2.value(), { north: 4, south: 2 }) // not doubled by v1's fold
  src.write('a', ['nested', 'deep'], 9)
  same(shared, {})
  same(v1.value(), oracle())
  same(v2.value(), oracle())
  rt.batch(() => {
    src.write('n1', [], { region: 'east', val: 1, nested: { deep: 5 } })
    src.remove('b')
    same(v1.value(), oracle()) // mid-batch read: a fresh fold from a fresh seed
    same(v2.value(), oracle())
    same(shared, {})
  })
  same(v1.value(), oracle())
  same(v2.value(), oracle())
  same(shared, {})
})

test('reduce 3-arg: prev-based remove+add on updates (nested paths, region moves, whole-row overwrites) ≡ 2-arg ≡ fresh fold', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const inc = reduce(src, foldAdd, foldRemove, () => ({}))
  const re = reduce(src, foldAdd, {})
  conformScalar(inc)
  conformScalar(re)
  const oracle = foldOracle(src)
  same(inc.value(), { north: 4, south: 2 })
  same(inc.value(), oracle())

  // Nested-path update: prev carries the pre-write row, so remove(prev)
  // subtracts the OLD nested.deep (v2's P3 rebuild fallback, closed).
  src.write('a', ['nested', 'deep'], 9)
  same(inc.value(), oracle())
  same(inc.value(), re.value())

  // Bucket move: region change relocates the row's contribution.
  src.write('a', ['region'], 'south')
  same(inc.value(), { north: 3, south: 11 })
  same(inc.value(), oracle())

  // Whole-row overwrite (path []): prev is the full old row.
  src.write('b', [], { region: 'east', val: 1, nested: { deep: 7 } })
  same(inc.value(), oracle())

  // add / remove churn + batch consolidation (remove+add → update, etc).
  rt.batch(() => {
    src.remove('c')
    src.write('n1', [], { region: 'north', val: 7, nested: { deep: 5 } })
    src.write('a', ['nested', 'deep'], 2)
    same(inc.value(), oracle()) // mid-batch flush-on-read (fresh fold)
  })
  same(inc.value(), oracle())
  same(inc.value(), re.value())

  // Bucket emptied via subtraction-to-zero is deleted, matching the oracle.
  src.remove('b')
  same(inc.value(), oracle())
  ok(!('east' in (inc.value() as any)))
})

test('reduce 3-arg: unchanged fold result emits no scalar delta (deep cut-off on the cloned accumulator)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const inc = reduce(src, foldAdd, foldRemove, () => ({}))
  conformScalar(inc)
  let emissions = 0
  inc.connect({ wantsOrder: false, origin: null, apply: () => emissions++ })
  src.write('a', ['val'], 999) // val is not read by the fold → acc deep-equal
  same(emissions, 0)
  src.write('a', ['nested', 'deep'], 8) // read by the fold → emits
  same(emissions, 1)
})

// The deep cut-off used to compare Object.keys only. A Map, a Set and a Date
// all have no own keys, so their accumulator never looked changed: the view
// never re-emitted and value() stayed at the first fold. These pin the
// cut-off kind by kind.

type Item = { cat: string; n: number; on?: boolean }

// A fold into a Map: category → how many rows hold it.
const countAdd = (m: Map<string, number>, r: Item) => m.set(r.cat, (m.get(r.cat) ?? 0) + 1)
const countRemove = (m: Map<string, number>, r: Item) => {
  const n = m.get(r.cat)! - 1
  if (n === 0) m.delete(r.cat)
  else m.set(r.cat, n)
  return m
}

// Every scalar `next` a view emits, in order.
const nexts = (node: { connect(s: any): unknown }): unknown[] => {
  const seen: unknown[] = []
  node.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<never>) => seen.push(b.scalar!.next) })
  return seen
}

test('reduce 3-arg: a Map accumulator re-emits when its entries change, and stays silent when they do not', () => {
  const rt = new Runtime()
  const src = new SourceNode<Item>(rt, { a: { cat: 'x', n: 1 }, b: { cat: 'y', n: 2 } })
  const counts = reduce(src, countAdd, countRemove, () => new Map())
  conformScalar(counts)
  const seen = nexts(counts)
  same(counts.value(), new Map([['x', 1], ['y', 1]]))

  src.write('c', [], { cat: 'x', n: 3 }) // the same keys, a count goes up
  same(seen.length, 1, 're-emits')
  same(seen[0], new Map([['x', 2], ['y', 1]]))
  same(counts.value(), seen[0])

  src.write('d', [], { cat: 'z', n: 4 }) // a new key
  same(seen.length, 2, 're-emits')
  same(counts.value(), new Map([['x', 2], ['y', 1], ['z', 1]]))

  src.write('a', ['n'], 99) // a field the fold does not read
  same(seen.length, 2, 'an unread field leaves the Map as it was: silent')

  // remove(prev) deletes 'y' and add(row) sets it again, so 'y' moves to the
  // end of the Map. The entries are the same: silent, the way a plain object
  // accumulator ignores the order of its keys.
  src.write('b', [], { cat: 'y', n: 7 })
  same(seen.length, 2, 'the same entries in a new order: silent')

  src.write('c', ['cat'], 'z') // the same keys, two counts move
  same(seen.length, 3, 're-emits')
  same(counts.value(), new Map([['x', 1], ['z', 2], ['y', 1]]))

  src.write('a', ['cat'], 'w') // the same size and counts, but x is gone and w is new
  same(seen.length, 4, 're-emits')
  same(counts.value(), new Map([['z', 2], ['y', 1], ['w', 1]]))

  src.remove('b') // a key leaves
  same(seen.length, 5, 're-emits')
  same(counts.value(), new Map([['z', 2], ['w', 1]]))
})

test('reduce 3-arg: a Set accumulator re-emits when its members change, and stays silent when they do not', () => {
  const rt = new Runtime()
  const src = new SourceNode<Item>(rt, { a: { cat: 'x', n: 1, on: true }, b: { cat: 'y', n: 2, on: false } })
  // The keys of the rows that are on.
  const onKeys = reduce(
    src,
    (s: Set<RowKey>, r: Item, k: RowKey) => (r.on ? s.add(k) : s),
    (s: Set<RowKey>, _r: Item, k: RowKey) => {
      s.delete(k)
      return s
    },
    () => new Set(),
  )
  conformScalar(onKeys)
  const seen = nexts(onKeys)
  same(onKeys.value(), new Set(['a']))

  src.write('b', ['on'], true) // a member joins
  same(seen.length, 1, 're-emits')
  same(onKeys.value(), new Set(['a', 'b']))

  src.write('a', ['n'], 5) // remove(prev) then add(row): 'a' moves to the end
  same(seen.length, 1, 'the same members in a new order: silent')

  rt.batch(() => {
    src.write('a', ['on'], false) // the same size: a leaves, c joins
    src.write('c', [], { cat: 'z', n: 3, on: true })
  })
  same(seen.length, 2, 're-emits')
  same(onKeys.value(), new Set(['b', 'c']))
})

test('reduce 3-arg: a Date accumulator re-emits when its time changes, and stays silent when it does not', () => {
  const rt = new Runtime()
  const src = new SourceNode<Item>(rt, { a: { cat: 'x', n: 1000 }, b: { cat: 'y', n: 2000 } })
  // A start time pushed later by every row's n milliseconds.
  const end = reduce(
    src,
    (d: Date, r: Item) => new Date(d.getTime() + r.n),
    (d: Date, r: Item) => new Date(d.getTime() - r.n),
    new Date(0),
  )
  conformScalar(end)
  const seen = nexts(end)
  same(end.value(), new Date(3000))

  src.write('a', ['n'], 1500)
  same(seen.length, 1, 're-emits')
  same(end.value(), new Date(3500))

  src.write('a', ['cat'], 'z') // a field the fold does not read
  same(seen.length, 1, 'the same time: silent')

  src.write('b', ['n'], NaN) // the Date turns invalid
  same(seen.length, 2, 're-emits')
  ok(Number.isNaN((end.value() as Date).getTime()))

  src.write('a', ['n'], 7) // still invalid: two invalid Dates are the same value
  same(seen.length, 2, 'an invalid Date stays invalid: silent')
})

test('reduce 3-arg: a Map accumulator whose object values change in place re-emits', () => {
  const rt = new Runtime()
  const src = new SourceNode<Item>(rt, { a: { cat: 'x', n: 1 }, b: { cat: 'x', n: 2 } })
  // category → { total }, the total changed in place.
  const totals = reduce(
    src,
    (m: Map<string, { total: number }>, r: Item) => {
      const t = m.get(r.cat)
      if (t) t.total += r.n
      else m.set(r.cat, { total: r.n })
      return m
    },
    (m: Map<string, { total: number }>, r: Item) => {
      m.get(r.cat)!.total -= r.n
      return m
    },
    () => new Map(),
  )
  conformScalar(totals)
  const seen = nexts(totals)
  same(totals.value(), new Map([['x', { total: 3 }]]))

  src.write('a', ['n'], 10) // the same key, the object inside it changes
  same(seen.length, 1, 're-emits')
  same(totals.value(), new Map([['x', { total: 12 }]]))

  src.write('a', [], { cat: 'x', n: 10 }) // the same row again
  same(seen.length, 1, 'the same total: silent')
})

// A Set member (or a Map key) that is an object gets a new identity in every
// clone, so the cut-off cannot look it up; it walks both in insertion order.
test('reduce 3-arg: a Set of objects is compared in insertion order', () => {
  const rt = new Runtime()
  const src = new SourceNode<Item>(rt, { a: { cat: 'x', n: 1 }, b: { cat: 'y', n: 2 } })
  const held = reduce(
    src,
    (s: Set<Item>, r: Item) => s.add(r),
    (s: Set<Item>, r: Item) => {
      s.delete(r)
      return s
    },
    () => new Set(),
  )
  conformScalar(held)
  const seen = nexts(held)
  same(held.value(), new Set([{ cat: 'x', n: 1 }, { cat: 'y', n: 2 }]))

  src.write('a', ['n'], 5) // a member's contents change
  same(seen.length, 1, 're-emits')
  same(held.value(), new Set([{ cat: 'y', n: 2 }, { cat: 'x', n: 5 }]))

  src.write('a', [], { cat: 'x', n: 5 }) // the last member again, as it was
  same(seen.length, 1, 'the same members in the same order: silent')
})

test('reduce 3-arg: a Map keyed by objects is compared in insertion order', () => {
  const rt = new Runtime()
  const src = new SourceNode<Item>(rt, { a: { cat: 'x', n: 1 }, b: { cat: 'y', n: 2 } })
  // Each row object as a key, its n doubled as the value.
  const byRow = reduce(
    src,
    (m: Map<Item, number>, r: Item) => m.set(r, r.n * 2),
    (m: Map<Item, number>, r: Item) => {
      m.delete(r)
      return m
    },
    () => new Map(),
  )
  conformScalar(byRow)
  const seen = nexts(byRow)
  same(byRow.value(), new Map([[{ cat: 'x', n: 1 }, 2], [{ cat: 'y', n: 2 }, 4]]))

  src.write('a', ['n'], 5) // a key's contents change
  same(seen.length, 1, 're-emits')
  same(byRow.value(), new Map([[{ cat: 'y', n: 2 }, 4], [{ cat: 'x', n: 5 }, 10]]))

  src.write('a', [], { cat: 'x', n: 5 }) // the last entry again, as it was
  same(seen.length, 1, 'the same entries in the same order: silent')
})

// When a Map's keys are objects, the walk in insertion order must compare both
// the keys and the values. Each case changes only the LAST entry, so the order
// stays the same and only that half of the pair differs.
test('reduce 3-arg: a Map keyed by objects re-emits when only the last value, or only the last key, changes', () => {
  const rt = new Runtime()
  // One stable key object per category, so a write moves no entry.
  const K: Record<string, object> = { x: { name: 'x' }, y: { name: 'y' } }
  const src = new SourceNode<Item>(rt, { a: { cat: 'x', n: 1 }, b: { cat: 'y', n: 2 } })
  const byKey = reduce(
    src,
    (m: Map<object, number>, r: Item) => m.set(K[r.cat], r.n),
    (m: Map<object, number>, r: Item) => {
      m.delete(K[r.cat])
      return m
    },
    () => new Map(),
  )
  conformScalar(byKey)
  const seen = nexts(byKey)
  src.write('b', ['n'], 9) // y is deleted and set again: still last, a new value
  same(seen.length, 1, 're-emits')
  same(byKey.value(), new Map([[{ name: 'x' }, 1], [{ name: 'y' }, 9]]))

  // Each row object as a key, the same value for all.
  const src2 = new SourceNode<Item>(rt, { a: { cat: 'x', n: 1 }, b: { cat: 'y', n: 2 } })
  const byRow = reduce(
    src2,
    (m: Map<Item, number>, r: Item) => m.set(r, 1),
    (m: Map<Item, number>, r: Item) => {
      m.delete(r)
      return m
    },
    () => new Map(),
  )
  conformScalar(byRow)
  const seen2 = nexts(byRow)
  src2.write('b', ['n'], 9) // the last key's contents change, its value stays 1
  same(seen2.length, 1, 're-emits')
  same(byRow.value(), new Map([[{ cat: 'x', n: 1 }, 1], [{ cat: 'y', n: 9 }, 1]]))
})

// A Map that holds an object key is walked in insertion order, and that holds
// for the entries with a primitive key before the first object key too. Those
// keys are checked with Object.is, so a NaN key there matches itself.
test('reduce 3-arg: a Map with primitive keys before an object key re-emits when only their order moves, and a NaN key there matches', () => {
  const rt = new Runtime()
  const K = { name: 'k' }
  const src = new SourceNode<any>(rt, { a: { first: 'a' } })
  const mixed = reduce(
    src,
    (_m: Map<unknown, number>, r: any) =>
      r.first === 'a'
        ? new Map<unknown, number>([['a', 1], ['b', 2], [K, 3]])
        : new Map<unknown, number>([['b', 2], ['a', 1], [K, 3]]),
    (m: Map<unknown, number>) => m,
    () => new Map(),
  )
  conformScalar(mixed)
  const seen = nexts(mixed)
  src.write('a', ['tag'], 'p') // a field the fold does not read
  same(seen.length, 0, 'the same entries in the same order: silent')
  src.write('a', ['first'], 'b') // 'a' and 'b' swap places, K stays last
  same(seen.length, 1, 're-emits')
  same([...(mixed.value() as Map<unknown, number>).keys()].slice(0, 2), ['b', 'a'])

  const src2 = new SourceNode<any>(rt, { a: { n: 1 } })
  const nan = reduce(
    src2,
    (_m: Map<unknown, number>, r: any) => new Map<unknown, number>([[NaN, 1], [K, r.n]]),
    (m: Map<unknown, number>) => m,
    () => new Map(),
  )
  conformScalar(nan)
  const seen2 = nexts(nan)
  src2.write('a', ['tag'], 'p') // a field the fold does not read
  same(seen2.length, 0, 'the same entries in the same order: silent')
  src2.write('a', ['n'], 2) // K's value changes
  same(seen2.length, 1, 're-emits')
})

// The most common array fold: push a row's id, filter it out on remove.
test('reduce 3-arg: an array accumulator that grows by push re-emits', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { id: 'a' } })
  const ids = reduce(
    src,
    (xs: string[], r: any) => {
      xs.push(r.id)
      return xs
    },
    (xs: string[], r: any) => xs.filter((x) => x !== r.id),
    () => [],
  )
  conformScalar(ids)
  const seen = nexts(ids)
  src.write('b', [], { id: 'b' }) // [a] becomes [a, b]: a longer array
  same(seen.length, 1, 're-emits')
  same(ids.value(), ['a', 'b'])
  src.remove('b') // and back to [a]: a shorter one
  same(seen.length, 2, 're-emits')
  same(ids.value(), ['a'])
})

// A named key on an array accumulator. structuredClone keeps an array's
// named keys (h.total = 3 on a [] seed), and value() shows them, so a change
// to one alone must re-emit. The cut-off compared an array's items only, so
// it emitted nothing, and value() kept the old key. conformScalar hears only
// what the view emits, so the check is against a fresh fold, through the
// replay oracle (which compares named keys).
test('reduce 3-arg: a named key on an array accumulator: the replay oracle sees a change to it alone', () => {
  const rt = new Runtime()
  const src = new SourceNode<{ n: number }>(rt, { a: { n: 1 }, b: { n: 2 } })
  // The rows' total, kept as a named key on an array that holds no item.
  const add = (h: any, r: { n: number }) => {
    h.total = (h.total ?? 0) + r.n
    return h
  }
  const remove = (h: any, r: { n: number }) => {
    h.total -= r.n
    return h
  }
  const totals = reduce(src, add, remove, () => [])
  conformScalar(totals)
  const seen = nexts(totals)
  const fresh = () => {
    let h: any = []
    for (const r of src.snapshot().values()) h = add(h, r)
    return h
  }
  assertScalarOracle(totals, fresh, 'the seed')
  src.write('a', ['n'], 5) // only h.total moves, 3 to 7
  assertScalarOracle(totals, fresh, 'only the named key changed')
  same(seen.length, 1, 're-emits')
  same((totals.value() as any).total, 7)
  src.write('c', [], { n: 1 }) // a row joins: 7 to 8
  assertScalarOracle(totals, fresh, 'a row joins')
  same(seen.length, 2, 're-emits')
  src.write('c', ['m'], 1) // a field the fold does not read
  same(seen.length, 2, 'the same named key: silent')
})

// Once a settle has listed every array of the published value and found no
// named key, the next settles list only the new clone's arrays: the published
// value does not change until the next emit. An emit publishes a value no walk
// listed in full, so the listing starts again. Here a named key appears after
// silent settles (the new clone's listing shows it), then, after more silent
// settles, leaves: the published value holds it now, so it is listed again,
// and the leave re-emits. A reduce that kept skipping the published value's
// listing after the first emit would miss the leave.
test('reduce 3-arg: a named key that appears after silent settles, then leaves, re-emits both times', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { on: false } })
  const build = (r: any) => (r.on ? Object.assign([1, 2], { total: 3 }) : [1, 2])
  const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ on: false }))
  const seen = nexts(acc)
  const step = (k: string, v: unknown) => {
    src.write('a', [k], v)
    return seen.length
  }
  same([step('tag', 1), step('tag', 2)], [0, 0], 'the same value: silent')
  same(step('on', true), 1, 'a named key appears: re-emits')
  same((acc.value() as any).total, 3)
  same([step('tag', 3), step('tag', 4)], [1, 1], 'the same value again: silent')
  same(step('on', false), 2, 'the named key leaves: re-emits')
  same(Object.keys(acc.value() as object), ['0', '1'])
  same(step('tag', 5), 2, 'the same value again: silent')
})

// The settles that list the published clone's arrays too (the first one,
// and the first after an emit) must count its named keys by its items, not
// its length: one hole and one named key leave Object.keys as long as the
// array. Here the named key changes on the very first settle, then again on
// the first settle after that emit.
test('reduce 3-arg: a holey array as long as its keys re-emits when its named key changes on a settle that lists both sides', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { v: 0 } })
  const build = (r: any) => {
    const h: unknown[] = new Array(2)
    h[1] = 'b'
    return Object.assign(h, { n: r.v })
  }
  const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ v: 0 }))
  const seen = nexts(acc)
  src.write('a', ['v'], 1) // the first settle
  same(seen.length, 1, 'the named key changes on the first settle: re-emits')
  src.write('a', ['v'], 2) // the first settle after an emit
  same(seen.length, 2, 'and on the first settle after an emit: re-emits')
  same((acc.value() as any).n, 2)
  same(0 in (acc.value() as any), false, 'the hole is kept')
})

// The first settle puts off the listings (see LATER), then finds named keys
// on both sides, and compares the fold again the old way. The settle that
// does that must answer by the old way's walk, and that walk must start with
// no note. An array of more than 256 items, below the top, is noted by the
// first walk once its items match, before its named keys are compared: met
// by that note, the array would count as the same. And on a fold compared as
// a graph (past the budget, or cyclic), the noted walk puts off its listings
// too: answering by the walk that put them off would hide the change. Either
// way a change to a named key on this one settle would be hidden; on the
// settles after it the reduce walks the old way from the start.
test('reduce 3-arg: an array re-emits when its named key changes on the first settle, on any fold', () => {
  const nums = Array.from({ length: 300 }, (_, i) => i)
  const folds: [string, (top: any) => any][] = [['by its paths', (top) => top], ...graphFolds]
  for (const [fold, wrap] of folds) {
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { v: 0 } })
    const build = (r: any) => wrap({ body: Object.assign([...nums], { n: r.v }) })
    const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ v: 0 }))
    const seen = nexts(acc)
    src.write('a', ['v'], 1) // the first settle
    same(seen.length, 1, `${fold}: the named key changes on the first settle: re-emits`)
    same((acc.value() as any).body.n, 1)
  }
})

// The same, kind by kind, on a fold compared by its paths and on the two
// kinds compared as a graph (graphFolds, below). Each case builds an array
// from a number v: 0 for the seed, 1 after the change.
test('reduce 3-arg: a change to a named key on an array re-emits, on any fold', () => {
  const named = (xs: unknown[], keys: Record<string, unknown>): unknown[] => Object.assign(xs, keys)
  const holey = (n: number, at: Record<number, unknown>): unknown[] => {
    const h: unknown[] = new Array(n)
    for (const [i, x] of Object.entries(at)) h[Number(i)] = x
    return h
  }
  const ring = (v: number): unknown => {
    const a1: any = [1]
    const a2: any = [2]
    a1.next = a2
    a2.next = a1
    a2.v = v
    return a1
  }
  const cases: [string, (v: number) => unknown, number][] = [
    ['a named key changes', (v) => named([1, 2], { total: v }), 1],
    ['a named key on an empty array changes', (v) => named([], { total: v }), 1],
    ['a named key appears', (v) => named([1, 2], v ? { total: 0 } : {}), 1],
    ['a named key leaves', (v) => named([1, 2], v ? {} : { total: 0 }), 1],
    ['an undefined named key moves', (v) => named([1], v ? { y: undefined } : { x: undefined }), 1],
    ['a named key "01" changes', (v) => named([5, 6], { '01': v }), 1],
    ['a named key "1e3" changes', (v) => named([5], { '1e3': v }), 1],
    ['a named key "4294967295" (not an index) changes', (v) => named([], { '4294967295': v }), 1],
    ['a named key "-0" changes', (v) => named([5], { '-0': v }), 1],
    ['a named key that holds an object changes inside', (v) => named([1], { meta: { n: v } }), 1],
    ['a holey array: a named key changes', (v) => named(holey(3, { 1: 'b' }), { n: v }), 1],
    ['a holey array: a named key appears', (v) => named(holey(2, { 1: 'b' }), v ? { n: 0 } : {}), 1],
    // One hole and one named key leave Object.keys as long as the array: a
    // count of keys against its length, not its items, would miss this one.
    ['a holey array as long as its keys: a named key changes', (v) => named(holey(2, { 1: 'b' }), { n: v }), 1],
    ['a sparse array: a named key changes', (v) => named(holey(1000, { 999: 1 }), { n: v }), 1],
    ['a nested array: a named key changes', (v) => ({ rows: [[named([1], { n: v })]] }), 1],
    // An array of more than 256 items is noted once its items match, before
    // its named keys are compared (see LATER): the walk that compares them
    // must not meet it by that note.
    ['an array of 300 items: a named key changes', (v) => named(Array.from({ length: 300 }, (_, i) => i), { n: v }), 1],
    ['an array in a Map: a named key changes', (v) => new Map([['k', named([1], { n: v })]]), 1],
    ['an array in a Set: a named key changes', (v) => new Set([named([1], { n: v })]), 1],
    ['the same named keys in another order: silent', (v) => named([1], v ? { a: 1, b: 2 } : { b: 2, a: 1 }), 0],
    ['the same named key: silent', () => named([1], { total: 1 }), 0],
    ['the length grows by a hole', (v) => { const h = [1]; if (v) h.length = 2; return h }, 1],
    // Arrays whose items are flat, in a ring through their named keys: the
    // second walk tells an array's kind by its items, so without a note it
    // would follow the ring until the stack overflows, and count an unchanged
    // fold as changed on every settle.
    ['a ring through the named keys of flat arrays, unchanged', () => ring(0), 0],
    ['a ring through the named keys of flat arrays: a key on it changes', (v) => ring(v), 1],
  ]
  const folds: [string, (top: any) => any][] = [['by its paths', (top) => top], ...graphFolds]
  for (const [fold, wrap] of folds) {
    for (const [what, body, emits] of cases) {
      const name = `${fold}: ${what}`
      const build = (v: number) => wrap({ body: body(v) })
      const rt = new Runtime()
      const src = new SourceNode<any>(rt, { a: { v: 0 } })
      const acc = reduce(src, (_o: any, r: any) => build(r.v), (o: any) => o, () => build(0))
      const seen = nexts(acc)
      src.write('a', ['tag'], 1) // a field the fold does not read
      same(seen.length, 0, `${name}: the same value: silent`)
      src.write('a', ['v'], 1)
      same(seen.length, emits, `${name}: ${emits ? 're-emits' : 'silent'}`)
      ok(oracleEq((acc.value() as any).body, body(1)), `${name}: value() is the fold, by the replay oracle`)
      src.write('a', ['tag'], 2)
      same(seen.length, emits, `${name}: the same value again: silent`)
    }
  }
})

// The first walk puts off listing an array's keys until it has said the same
// (see LATER), so an update that changes the fold lists no array: the walk
// finds the change and stops. A walk that says the same lists them then: the
// new clone's alone once the published one is known to hold no named key,
// else both. When both sides of an array hold named keys, the listings cannot
// answer alone: the fold is compared again the old way, which compares them
// in place, and the reduce keeps to that way until a walk that says the same
// meets no named key. Here one array of 300 numbers, with or without a named
// key, sits before v, and each step counts how often its keys are listed.
// Then an array of 2 numbers: when only the new side is listed, an array of
// 16 items or fewer is listed in place, as before, so an update that changes
// the fold after a settle that said the same lists it, once.
test('reduce 3-arg: the first walk lists arrays only once it has said the same, and the old way while named keys stay', () => {
  const base = Array.from({ length: 300 }, (_, i) => i)
  const build = (r: any) => ({ arr: r.named ? Object.assign([...base], { total: 1 }) : base, v: r.v })
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { v: 0, named: false } })
  const seen = nexts(reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ v: 0, named: false })))
  const steps: [string, string, unknown, number, number][] = [
    // what, field, value, listings, emits so far
    ['the fold changes after the array: nothing listed', 'v', 1, 0, 1],
    ['the same: both sides listed, the published one unknown', 'tag', 1, 2, 1],
    ['the same: the new side alone', 'tag', 2, 1, 1],
    ['a named key appears: the new side shows it', 'named', true, 1, 2],
    ['the same: both sides hold one, then the old way lists both again', 'tag', 3, 4, 2],
    ['the same: the old way alone', 'tag', 4, 2, 2],
    ['the fold changes while the named key stays: the old way lists both', 'v', 2, 2, 3],
    ['the named key leaves: the old way lists both', 'named', false, 2, 4],
    ['the same, and no named key: the old way, for the last time', 'tag', 5, 2, 4],
    ['the fold changes: nothing listed again', 'v', 3, 0, 5],
    // The first settle after an emit lists both sides from the put-off list:
    // a named key on one side only is a change there too.
    ['a named key appears right after an emit: both sides listed', 'named', true, 2, 6],
    ['it leaves right after an emit: both sides listed', 'named', false, 2, 7],
    ['the fold changes: nothing listed', 'v', 4, 0, 8],
  ]
  for (const [what, field, value, listed, emits] of steps) {
    const n = listings((o) => (Array.isArray(o) && o.length === 300 ? 'arr' : undefined), () => src.write('a', [field], value))
    same(seen.length, emits, `${what}: emits`)
    same(n.arr ?? 0, listed, `${what}: listed ${listed} times`)
  }
  const small = [1, 2]
  const src2 = new SourceNode<any>(new Runtime(), { a: { v: 0 } })
  const seen2 = nexts(reduce(src2, (_o: any, r: any) => ({ arr: small, v: r.v }), (o: any) => o, () => ({ arr: small, v: 0 })))
  const smallSteps: [string, string, number, number, number][] = [
    ['a small array, the fold changes after it: nothing listed', 'v', 1, 0, 1],
    ['a small array, the same: both sides', 'tag', 1, 2, 1],
    ['a small array, the same: the new side alone, in place', 'tag', 2, 1, 1],
    ['a small array, the fold changes after a settle that said the same: the new side, in place', 'v', 2, 1, 2],
    ['a small array, the fold changes right after an emit: nothing listed', 'v', 3, 0, 3],
  ]
  for (const [what, field, value, listed, emits] of smallSteps) {
    const n = listings((o) => (Array.isArray(o) && o.length === 2 && o[0] === 1 ? 'arr' : undefined), () => src2.write('a', [field], value))
    same(seen2.length, emits, `${what}: emits`)
    same(n.arr ?? 0, listed, `${what}: listed ${listed} times`)
  }
})

// The old way (see LATER) helps only an update that says the same: on one
// that changes the fold it lists both sides of each array before the change.
// So OLD_WAY (16) updates in a row that change the fold end it, as a walk that
// says the same and meets no named key does. First, a fold whose array lost
// its named key and then changes v on every update: before, no walk said the
// same, so the old way never ended, and every update listed the array's 300
// numbers on both sides for good. Then a fold that keeps its named key: a walk
// that says the same and meets it starts the count again, and once 16 updates
// in a row have ended the old way, the next that says the same pays the two
// walks again (the put-off listings find the named key, the old way follows).
// Last, a fold whose named key changes on both sides: the walk that put off
// its listings says the same, the old way follows and finds the change, an
// emit. That walk set the count too, so the next update that changes the fold
// lists both sides, the old way.
test('reduce 3-arg: the old way ends after 16 updates in a row that change the fold', () => {
  const base = Array.from({ length: 300 }, (_, i) => i)
  const build = (r: any) => ({ arr: r.named ? Object.assign([...base], { total: r.total ?? 1 }) : base, v: r.v })
  const run = (fold: string, steps: [string, string, unknown, number, number][]) => {
    const src = new SourceNode<any>(new Runtime(), { a: { v: 0, named: true } })
    const seen = nexts(reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ v: 0, named: true })))
    for (const [what, field, value, listed, emits] of steps) {
      const n = listings((o) => (Array.isArray(o) && o.length === 300 ? 'arr' : undefined), () => src.write('a', [field], value))
      same(seen.length, emits, `${fold}: ${what}: emits`)
      same(n.arr ?? 0, listed, `${fold}: ${what}: listed ${listed} times`)
    }
  }
  // what, field, value, listings, emits so far
  const changes = (from: number, count: number, what: string, listed: number, emits: number) =>
    Array.from({ length: count }, (_, i): [string, string, unknown, number, number] =>
      [`${what} ${i + 1}`, 'v', from + i, listed, emits + i])
  run('the named key leaves', [
    ['the same: both sides hold one, then the old way lists both again', 'tag', 1, 4, 0],
    ['the named key leaves: the old way lists both, the 1st update in a row that changes the fold', 'named', false, 2, 1],
    ...changes(1, 15, 'the old way lists both, a change in a row', 2, 2),
    ['the 17th change in a row: the old way has ended, nothing listed', 'v', 16, 0, 17],
    ['the same: both sides from the put-off list', 'tag', 2, 2, 17],
    ['the same: the new side alone', 'tag', 3, 1, 17],
  ])
  run('the named key stays', [
    ['the same: both sides hold one, then the old way lists both again', 'tag', 1, 4, 0],
    ...changes(1, 10, 'the old way lists both, a change in a row', 2, 1),
    ['the same, and the named key: the count starts again', 'tag', 2, 2, 10],
    ...changes(11, 16, 'after the new count, the old way lists both, a change in a row', 2, 11),
    ['the 17th change in a row: the old way has ended, nothing listed', 'v', 27, 0, 27],
    ['the same: the put-off listings find the named key, the old way follows', 'tag', 3, 4, 27],
    ['the same: the old way alone', 'tag', 4, 2, 27],
  ])
  run('the named key changes', [
    ['it changes on both sides: the put-off listings find it, the old way follows and emits', 'total', 2, 4, 1],
    ['the fold changes: the old way lists both, on the count that emit set', 'v', 1, 2, 2],
  ])
})

// The noted walk puts off its listings too (see LATER). Here bulk, a typed
// array of 1000001 bytes, makes the first walk give up as it enters it, so
// the fold is compared by the noted walk: on the settle that gives up, and
// on the 16 after it. An array of 300 numbers sits before v, as in the test
// above: an update that changes the fold lists nothing, and one that does not
// lists both sides, then the new side alone. Before, the noted walk listed in
// place: a fold that changes v after an array of 999999 numbers, one value
// past the budget, paid about 4 times the code before named keys were seen.
test('reduce 3-arg: past the budget, the noted walk also lists arrays only once it has said the same', () => {
  const bulk = new Uint8Array(1_000_001)
  const arr = Array.from({ length: 300 }, (_, i) => i)
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { v: 0 } })
  const seen = nexts(reduce(src, (_o: any, r: any) => ({ bulk, arr, v: r.v }), (o: any) => o, () => ({ bulk, arr, v: 0 })))
  const steps: [string, string, number, number, number][] = [
    ['the first walk gives up, the noted walk finds the change: nothing listed', 'v', 1, 0, 1],
    ['the noted walk finds the change: nothing listed', 'v', 2, 0, 2],
    ['the same: both sides', 'tag', 1, 2, 2],
    ['the same: the new side alone', 'tag', 2, 1, 2],
    ['the fold changes: nothing listed', 'v', 3, 0, 3],
  ]
  for (const [what, field, value, listed, emits] of steps) {
    const n = listings((o) => (Array.isArray(o) && o.length === 300 ? 'arr' : undefined), () => src.write('a', [field], value))
    same(seen.length, emits, `${what}: emits`)
    same(n.arr ?? 0, listed, `${what}: listed ${listed} times`)
  }
})

// When the listings the first walk put off find named keys on both sides,
// the fold is compared again the old way, from the top, with a whole budget:
// the walk that put them off spent part of it already. Here bulk counts
// 600000 values, so a walk that went on with what the first one left would
// give up, and the fold would be compared as a graph, where x and y splitting
// into two equal copies re-emits (each holds an object that holds an object).
// With a whole budget the fold is compared by its paths, where it is silent.
test('reduce 3-arg: the old way, after put-off listings found named keys on both sides, walks with a whole budget', () => {
  const bulk = new Float64Array(600_000)
  const arr = Object.assign([1, 2], { total: 3 })
  const build = (r: any) => {
    const c = { n: 1, kid: { m: [1] } }
    return { bulk, arr, x: c, y: r.share ? c : { n: 1, kid: { m: [1] } } }
  }
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { share: true } })
  const seen = nexts(reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ share: true })))
  src.write('a', ['tag'], 1) // the first settle: both sides hold the named key, the old way follows
  same(seen.length, 0, 'the same value: silent')
  src.write('a', ['share'], false) // the old way again: y gets its own copy
  same(seen.length, 0, 'compared by its paths: the split is silent')
})

test('reduce 3-arg: a change of kind re-emits, a typed array compares by item, other built-ins count as changed', () => {
  const rt = new Runtime()

  // An empty {} becomes an empty Map: Object.keys is [] for both.
  const kinds = new SourceNode<any>(rt, { a: { kind: 'object' } })
  const shape = reduce(kinds, (acc: any, r: any) => (r.kind === 'map' ? new Map() : acc), (acc: any) => acc, () => ({}))
  conformScalar(shape)
  const shapes = nexts(shape)
  kinds.write('a', ['tag'], 1) // the fold keeps its empty {}
  same(shapes.length, 0, 'an empty {} that stays empty: silent')
  kinds.write('a', ['kind'], 'map')
  same(shapes.length, 1, 're-emits')
  ok(shape.value() instanceof Map)

  // An array and a plain object with the same items and length are two kinds.
  const lists = new SourceNode<any>(rt, { a: { asArray: true } })
  const list = reduce(lists, (_acc: any, r: any) => (r.asArray ? [1] : { 0: 1, length: 1 }), (acc: any) => acc, () => [])
  conformScalar(list)
  const lists2 = nexts(list)
  lists.write('a', ['asArray'], false)
  same(lists2.length, 1, 're-emits')
  ok(!Array.isArray(list.value()))

  // A typed array keeps its items as own keys, so it compares item by item.
  const bins = new SourceNode<any>(rt, { a: { bin: 0, tag: 'p' }, b: { bin: 2, tag: 'q' } })
  const hist = reduce(
    bins,
    (h: Float64Array, r: any) => {
      h[r.bin] += 1
      return h
    },
    (h: Float64Array, r: any) => {
      h[r.bin] -= 1
      return h
    },
    () => new Float64Array(3),
  )
  conformScalar(hist)
  const hists = nexts(hist)
  bins.write('a', ['tag'], 'r') // a field the fold does not read
  same(hists.length, 0, 'the same items: silent')
  bins.write('a', ['bin'], 1)
  same(hists.length, 1, 're-emits')
  same(Array.from(hist.value() as Float64Array), [0, 1, 1])

  // A RegExp keeps its source where Object.keys cannot see it, so the cut-off
  // counts it as changed. That may emit an unchanged one; it never hides a change.
  const pats = new SourceNode<any>(rt, { a: { p: 'ab' } })
  const re = reduce(pats, (_acc: any, r: any) => new RegExp(r.p), (acc: any) => acc, () => /(?:)/)
  conformScalar(re)
  const res = nexts(re)
  pats.write('a', ['p'], 'cd')
  same(res.length, 1, 're-emits')
  same((re.value() as RegExp).source, 'cd')
})

// The kind check reads `constructor` first and the prototypes only when it
// differs. A plain object can hold its own `constructor` key, so that key must
// compare like any other; and two typed array kinds must still never match.
test('reduce 3-arg: an own "constructor" key compares like any other key, and two typed array kinds never match', () => {
  const rt = new Runtime()

  // Word counts as { n } objects, and one of the words is "constructor".
  const words = new SourceNode<any>(rt, { a: { w: 'constructor' }, b: { w: 'map' } })
  const counts = reduce(
    words,
    (acc: any, r: any) => {
      if (Object.hasOwn(acc, r.w)) acc[r.w].n++
      else acc[r.w] = { n: 1 }
      return acc
    },
    (acc: any, r: any) => {
      if (--acc[r.w].n === 0) delete acc[r.w]
      return acc
    },
    () => ({}),
  )
  conformScalar(counts)
  const seen = nexts(counts)
  same(counts.value(), { constructor: { n: 1 }, map: { n: 1 } })
  words.write('a', ['tag'], 1) // a field the fold does not read
  same(seen.length, 0, 'the same counts: silent')
  words.write('c', [], { w: 'constructor' })
  same(seen.length, 1, 're-emits')
  same(counts.value(), { constructor: { n: 2 }, map: { n: 1 } })

  // The same items, first in an Int8Array and then in a Uint8Array.
  const flags = new SourceNode<any>(rt, { a: { signed: true } })
  const items = reduce(
    flags,
    (_acc: any, r: any) => (r.signed ? new Int8Array([1, 2]) : new Uint8Array([1, 2])),
    (acc: any) => acc,
    () => new Int8Array(0),
  )
  conformScalar(items)
  const itemsSeen = nexts(items)
  flags.write('a', ['signed'], false)
  same(itemsSeen.length, 1, 're-emits')
  ok(items.value() instanceof Uint8Array)
})

// A typed array is compared item by item, by index, with Object.is, as the
// rest of the cut-off compares numbers: -0 is not 0, NaN is NaN, and a
// BigInt64Array compares its bigints. Comparing by Object.keys, as the cut-off
// did before, makes a string of each index: an unchanged settle of this
// Float64Array of 999000 items then took 0.15 to 0.26 s here, against 10 to
// 16 ms by index. This pins it by count: no settle lists a typed array's
// keys. (A bound of 60 ms on the median of five settles failed once in the
// full suite, at 91.9 ms: each settle copies 8 MB, and the other test files
// run at the same time.)
test('reduce 3-arg: a typed array compares by index: -0, NaN and bigints, and its keys are never listed', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { v: 0 } })
  const kept = (acc: any) => acc
  const floats = reduce(src, (_h: any, r: any) => new Float64Array([1, r.v, NaN]), kept, () => new Float64Array([1, 0, NaN]))
  const bigs = reduce(src, (_h: any, r: any) => new BigInt64Array([1n, BigInt(r.v)]), kept, () => new BigInt64Array([1n, 0n]))
  const seen = [floats, bigs].map(nexts)
  src.write('a', ['tag'], 'p') // a field the folds do not read
  same(seen.map((s) => s.length), [0, 0], 'NaN is NaN: silent')
  src.write('a', ['v'], -0)
  same(seen.map((s) => s.length), [1, 0], '-0 is not 0; a bigint has no -0')
  ok(Object.is((floats.value() as Float64Array)[1], -0))
  src.write('a', ['v'], 2)
  same(seen.map((s) => s.length), [2, 1], 're-emits')
  same((bigs.value() as BigInt64Array)[1], 2n)

  const N = 999_000 // under the budget: the first walk compares it
  const bins = reduce(
    src,
    (h: Float64Array, r: any) => {
      h[0] = r.v
      return h
    },
    kept,
    () => new Float64Array(N),
  )
  const binsSeen = nexts(bins)
  const keys = Object.keys
  let listed = 0
  Object.keys = ((o: object) => {
    if (ArrayBuffer.isView(o)) listed++
    return keys(o)
  }) as typeof Object.keys
  try {
    for (let i = 0; i < 3; i++) src.write('a', ['tag'], i) // a field the fold does not read
  } finally {
    Object.keys = keys
  }
  same(listed, 0, 'no typed array had its keys listed')
  same(binsSeen.length, 0, 'the same items: silent')
  src.write('a', ['v'], 3)
  same(binsSeen.length, 1, 're-emits')
  same((bins.value() as Float64Array)[0], 3)
})

// An empty typed array has no own keys, like a RegExp, and so an earlier
// version of this cut-off counted it as changed on every settle (the
// keys-only cut-off before it called two empty ones equal). A DataView keeps
// its bytes where Object.keys cannot see them, so it still counts as changed.
test('reduce 3-arg: an empty typed array that stays empty is silent, and a DataView counts as changed', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 0 } })
  const bins = reduce(src, (_h: any, r: any) => new Float64Array(r.n), (h: any) => h, () => new Float64Array(0))
  conformScalar(bins)
  const seen = nexts(bins)
  src.write('a', ['tag'], 'p') // a field the fold does not read
  src.write('a', ['tag'], 'q')
  same(seen.length, 0, 'still empty: silent')
  src.write('a', ['n'], 2)
  same(seen.length, 1, 're-emits')
  same(Array.from(bins.value() as Float64Array), [0, 0])

  const bytes = reduce(
    src,
    (_v: any, r: any) => {
      const v = new DataView(new ArrayBuffer(1))
      v.setUint8(0, r.n)
      return v
    },
    (v: any) => v,
    () => new DataView(new ArrayBuffer(1)),
  )
  conformScalar(bytes)
  const seenBytes = nexts(bytes)
  src.write('a', ['n'], 3)
  same(seenBytes.length, 1, 're-emits')
  same((bytes.value() as DataView).getUint8(0), 3)
})

// A String object compares by its value, as one string. Compared by its own
// keys, its characters, as up to round 10, an empty one, which has no keys,
// counted as changed, so an unchanged fold that held one re-emitted on every
// settle (the keys-only cut-off before this lane was silent there), and any
// other cost a key listing and a read per character on each path to it: a
// small object that held a String object of 16 characters, met on paths in
// turn, cost 4 to 7 times round 7's own worst (review 10). This pins
// both, under the budget (the first walk) and past it (the noted walk): the
// empty one stays silent, and no settle lists a String object's keys.
test('reduce 3-arg: a String object compares by its value: an empty one that stays empty is silent, and its keys are never listed', () => {
  const bulk = new Uint8Array(1_000_001)
  const build = (r: any, big: boolean) => {
    const top: any = {
      s: new String(r.s),
      rows: Array.from({ length: 100 }, (_, i) => [i, new String(r.s + 'ab')]),
      m: new Map([[new String('k'), new String(r.s)]]),
    }
    if (big) top.bulk = bulk // 1000001 counted values: the first walk gives up as it enters it
    return top
  }
  for (const big of [false, true]) {
    const what = big ? 'past the budget' : 'under the budget'
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { s: '' } })
    const acc = reduce(src, (_o: any, r: any) => build(r, big), (o: any) => o, () => build({ s: '' }, big))
    const seen = nexts(acc)
    const keys = Object.keys
    let listed = 0
    Object.keys = ((o: object) => {
      if (o instanceof String) listed++
      return keys(o)
    }) as typeof Object.keys
    try {
      for (let i = 0; i < 3; i++) src.write('a', ['tag'], i) // a field the fold does not read
    } finally {
      Object.keys = keys
    }
    same(seen.length, 0, `${what}: an empty String object that stays empty: silent`)
    same(listed, 0, `${what}: no String object had its keys listed`)
    src.write('a', ['s'], 'x')
    same(seen.length, 1, `${what}: re-emits`)
    same(String((acc.value() as any).s), 'x')
    src.write('a', ['s'], 'y')
    same(seen.length, 2, `${what}: a character changes: re-emits`)
    same(String((acc.value() as any).m.values().next().value), 'y')
    src.write('a', ['tag'], 9)
    same(seen.length, 2, `${what}: the same value: silent`)
  }
})

// A Number, a Boolean and a BigInt object keep their value where Object.keys
// cannot see it, and a clone keeps each with no own keys. Up to round 11 the
// cut-off counted one as changed, so an unchanged fold that held one
// re-emitted on every settle (the keys-only cut-off before this lane was
// silent there), as an empty String object did before round 11. Each now
// compares by its value, with Object.is, as an item does: NaN is NaN, and -0
// is not 0. The BigInt object holds 2^60 + i, past 2^53, so a compare that
// went through Number() and lost the low bits would miss i turning 2. This
// pins it under the budget (the first walk) and past it (the noted walk), at
// the top, in rows, and as a Map key and value.
test('reduce 3-arg: a Number, a Boolean or a BigInt object compares by its value, so an unchanged one is silent', () => {
  const bulk = new Uint8Array(1_000_001)
  const past53 = 2n ** 60n
  const build = (r: any, big: boolean) => {
    const top: any = {}
    // First, so that the first walk gives up before it meets a boxed value.
    if (big) top.bulk = bulk // 1000001 counted values: the first walk gives up as it enters it
    top.n = new Number(r.n)
    top.b = new Boolean(r.b)
    top.i = Object(past53 + BigInt(r.i))
    top.rows = Array.from({ length: 100 }, (_, k) => [k, new Number(r.n), new Boolean(r.b)])
    top.m = new Map<unknown, unknown>([[new Number(r.n), Object(past53 + BigInt(r.i))]])
    return top
  }
  for (const big of [false, true]) {
    const what = big ? 'past the budget' : 'under the budget'
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 1, b: false, i: 1 } })
    const acc = reduce(src, (_o: any, r: any) => build(r, big), (o: any) => o, () => build({ n: 1, b: false, i: 1 }, big))
    const seen = nexts(acc)
    for (let k = 0; k < 3; k++) src.write('a', ['tag'], k) // a field the fold does not read
    same(seen.length, 0, `${what}: the same boxed values: silent`)
    src.write('a', ['n'], NaN)
    same(seen.length, 1, `${what}: a Number object turns NaN: re-emits`)
    ok(Number.isNaN((acc.value() as any).n.valueOf()))
    src.write('a', ['tag'], 9)
    same(seen.length, 1, `${what}: NaN stays NaN: silent`)
    src.write('a', ['n'], 0)
    src.write('a', ['n'], -0)
    same(seen.length, 3, `${what}: 0 turns -0: re-emits`)
    ok(Object.is((acc.value() as any).rows[5][1].valueOf(), -0))
    src.write('a', ['b'], true)
    same(seen.length, 4, `${what}: a Boolean object changes: re-emits`)
    same((acc.value() as any).b.valueOf(), true)
    src.write('a', ['i'], 2)
    same(seen.length, 5, `${what}: a BigInt object past 2^53 changes by one: re-emits`)
    same([...(acc.value() as any).m.values()][0].valueOf(), past53 + 2n)
    src.write('a', ['tag'], 10)
    same(seen.length, 5, `${what}: the same value: silent`)
  }
})

// A String object compares in one string compare, but its characters still
// count: against the first walk's budget, and in the small rule, so one of
// more than 16 characters is not flat. A clone keeps a String object shared,
// so a fold whose rows share one compares it on each path to it, at its
// length each time. With its characters uncounted (round 11's first fix),
// 20000 rows that shared one of a million characters took 2.8 s a settle,
// and the first walk never gave up; and paths in turn between two shared
// ones compared them in full on each path. Here 2000 rows share two String
// objects of 1000 characters, in turn, and this counts the string compares
// (two valueOf calls each). The first walk notes a pair whose compare counted
// more than 256 values (NOTE_AT), and a String object of 1000 characters
// counts 1000: so it compares each String object once, notes it, and meets it
// again by a lookup, on every settle: 2. The first settle also measures the
// road that notes every part (see ROADS in misc.ts), which compares each once
// more: 4. (Before the first walk kept a note, it gave up on row 997 and the
// second walk compared each once: 998, then 2.)
// With its characters uncounted, a String object counts nothing, so neither
// walk notes it or gives up: 2000 on every settle.
test('reduce 3-arg: String objects shared by many rows count their characters, so the first walk notes each and compares it once', () => {
  const S = new String('s'.repeat(1000))
  const T = new String('t'.repeat(1000))
  const build = () => ({ rows: Array.from({ length: 2000 }, (_, i) => ({ i, s: i & 1 ? T : S })) })
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 0 } })
  const seen = nexts(reduce(src, (_o: any, _r: any) => build(), (o: any) => o, () => build()))
  const valueOf = String.prototype.valueOf
  let calls = 0
  String.prototype.valueOf = function (this: String) {
    calls++
    return valueOf.call(this)
  }
  const compares: number[] = []
  try {
    for (let i = 0; i < 3; i++) {
      calls = 0
      src.write('a', ['tag'], i) // a field the fold does not read
      compares.push(calls / 2)
    }
  } finally {
    String.prototype.valueOf = valueOf
  }
  same(seen.length, 0, 'the same value: silent')
  same(compares, [4, 2, 2], 'string compares in each settle')
})

// A key that one side lacks reads as undefined there, so { x: undefined }
// used to equal { y: undefined }: the key moved and nothing was emitted.
test('reduce 3-arg: a key that moves while its value stays undefined re-emits', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { tag: 'x' } })
  // The tags in use, each held as a key whose value is undefined.
  const tags = reduce(
    src,
    (acc: any, r: any) => {
      acc[r.tag] = undefined
      return acc
    },
    (acc: any, r: any) => {
      delete acc[r.tag]
      return acc
    },
    () => ({}),
  )
  conformScalar(tags)
  const seen = nexts(tags)
  same(Object.keys(tags.value() as object), ['x'])

  src.write('a', ['tag'], 'y')
  same(seen.length, 1, 're-emits')
  same(Object.keys(tags.value() as object), ['y'])

  src.write('a', ['n'], 1) // a field the fold does not read
  same(seen.length, 1, 'the same keys: silent')
})

// A computed key in a literal makes an OWN "__proto__" key. Reading that name
// on an object that lacks it gives Object.prototype, which looked like an
// empty {}: so { __proto__: {} } used to equal { y: {} }.
test('reduce 3-arg: an own "__proto__" key compares like any other key', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { tag: '__proto__' } })
  // The tags in use, each held as a key whose value is {}, made the immutable way.
  const tags = reduce(
    src,
    (acc: any, r: any) => ({ ...acc, [r.tag]: {} }),
    (acc: any, r: any) => {
      const o = { ...acc }
      delete o[r.tag]
      return o
    },
    () => ({}),
  )
  conformScalar(tags)
  const seen = nexts(tags)
  ok(Object.hasOwn(tags.value() as object, '__proto__'), 'an own key')

  src.write('a', ['n'], 1) // a field the fold does not read
  same(seen.length, 0, 'the same keys: silent')

  src.write('a', ['tag'], 'y')
  same(seen.length, 1, 're-emits')
  same(Object.keys(tags.value() as object), ['y'])
})

// Array.prototype.every skips holes, so [, 1] used to equal [2, 1]: a fold
// that fills an array by index (a [] seed grows holes) missed a new slot.
test('reduce 3-arg: an array accumulator with a hole re-emits when the hole fills', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { i: 1, v: 1 } })
  // Each row's v at its index i.
  const slots = reduce(
    src,
    (h: unknown[], r: any) => {
      h[r.i] = r.v
      return h
    },
    (h: unknown[], r: any) => {
      delete h[r.i]
      return h
    },
    () => [],
  )
  conformScalar(slots)
  const seen = nexts(slots)
  const at = () => slots.value() as unknown[]
  same([0 in at(), at()[1]], [false, 1])

  src.write('b', [], { i: 0, v: 2 }) // the hole fills
  same(seen.length, 1, 're-emits')
  same([...at()], [2, 1])

  src.write('a', ['tag'], 'p') // a field the fold does not read
  same(seen.length, 1, 'the same slots: silent')

  src.write('b', ['v'], undefined) // the slot holds undefined now: not a hole
  same(seen.length, 2, 're-emits')
  ok(0 in at())

  src.remove('b') // the slot goes back to a hole
  same(seen.length, 3, 're-emits')
  ok(!(0 in at()))

  src.write('b', [], { i: 0, v: undefined }) // the hole holds undefined again
  same(seen.length, 4, 're-emits')
  ok(0 in at())
})

// Once a hole shows up, the cut-off walks only the items each side holds.
test('reduce 3-arg: a sparse array accumulator compares the items it holds and where they sit', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { i: 1, v: undefined } })
  // Each row's v at its index i, as above.
  const slots = reduce(
    src,
    (h: unknown[], r: any) => {
      h[r.i] = r.v
      return h
    },
    (h: unknown[], r: any) => {
      delete h[r.i]
      return h
    },
    () => [],
  )
  conformScalar(slots)
  const seen = nexts(slots)
  const at = () => slots.value() as unknown[]
  same([0 in at(), 1 in at()], [false, true])

  src.write('a', ['tag'], 'p') // a field the fold does not read
  same(seen.length, 0, 'the same slots: silent')

  src.write('a', ['i'], 0) // the undefined moves from slot 1 to slot 0
  same(seen.length, 1, 're-emits')
  same([0 in at(), 1 in at()], [true, false])

  src.write('b', [], { i: 9999, v: 1 }) // ten thousand slots, two items
  same(seen.length, 2, 're-emits')
  same(at().length, 10000)

  src.write('b', ['tag'], 'q')
  same(seen.length, 2, 'the same slots: silent')

  src.write('b', ['v'], 2)
  same(seen.length, 3, 're-emits')
  same(at()[9999], 2)

  src.write('b', ['v'], undefined) // the slot holds undefined now: not the 2 it held
  same(seen.length, 4, 're-emits')
  ok(9999 in at())
})

// Before it walks into a pair, the cut-off compares the two with Object.is,
// the same rule it applies to a number on its own: so 0 and -0 still differ.
// Each view reaches a different loop: the index loop, the walk of a sparse
// array's items, the key loop, a Map matched by key, and a Map keyed by an
// object, which is walked in insertion order.
test('reduce 3-arg: a 0 that turns -0 inside an array, a sparse array, an object, a Map or a Map keyed by an object re-emits', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 1 } })
  const kept = (acc: any) => acc
  const views = [
    reduce(src, (_acc: any, r: any) => [r.n * 0], kept, () => []),
    reduce(
      src,
      (_acc: any, r: any) => {
        const h: number[] = []
        h[1] = r.n * 0 // after a hole: the walk of the items compares it
        return h
      },
      kept,
      () => [],
    ),
    reduce(src, (_acc: any, r: any) => ({ n: r.n * 0 }), kept, () => ({})),
    reduce(src, (_acc: any, r: any) => new Map([['n', r.n * 0]]), kept, () => new Map()),
    reduce(src, (_acc: any, r: any) => new Map([[{ k: 1 }, r.n * 0]]), kept, () => new Map()),
  ]
  const seens = views.map((v) => {
    conformScalar(v)
    return nexts(v)
  })
  src.write('a', ['n'], 2) // still 0
  same(seens.map((s) => s.length), [0, 0, 0, 0, 0], 'the same 0: silent')
  src.write('a', ['n'], -1) // 0 * -1 is -0
  same(seens.map((s) => s.length), [1, 1, 1, 1, 1], 're-emits')
  ok(Object.is((views[0].value() as number[])[0], -0))
  ok(Object.is((views[1].value() as number[])[1], -0))
  ok(Object.is([...(views[4].value() as Map<object, number>).values()][0], -0))
})

// An earlier version of this cut-off walked an array with an item before its
// first hole, or a Map with a primitive key before an object key, twice: once
// up to the hole or the object key, then again from the start. Nested, that
// doubled the work at every level: an unchanged settle of 24 such arrays took
// about 2 s, and of 22 such Maps about 1.8 s. Each item of these folds is
// compared once now (under 1 ms here), so the 100 ms bound holds with a wide
// margin on this noisy box. Since the first walk gives up past a million
// counted values, such a double walk would now cost only 25 to 110 ms here
// (the arrays, then the Maps), near or within the bound. But it would count
// about 2 to the power of 24 values and hand the fold to the walk that
// compares it as a graph, so a change only in the sharing at the bottom of
// the nest would re-emit. That pins it by count. (The shared object holds an
// object that holds an object, so the walk that compares a graph notes it: it
// does not note a small one.)
test('reduce 3-arg: an accumulator nested 24 levels deep, with a hole or an object key at each level, settles in linear time', () => {
  const kept = (acc: any) => acc
  // At the bottom, l and r share one { n: 1, kid: { m: [1] } }, or r gets its own.
  const bottom = (r: any) => {
    const c = { n: 1, kid: { m: [1] } }
    return { l: c, r: r.share ? c : { n: 1, kid: { m: [1] } } }
  }
  const arrays = (r: any) => {
    let x: any = bottom(r)
    for (let i = 0; i < 24; i++) {
      const a: any[] = []
      a[0] = x // an item first
      a[2] = i // then a hole at 1
      x = a
    }
    return x
  }
  const maps = (r: any) => {
    let x: any = bottom(r)
    for (let i = 0; i < 22; i++) x = new Map<any, any>([['a', x], [{ k: i }, i]])
    return x
  }
  for (const [name, build] of [['arrays', arrays], ['maps', maps]] as const) {
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { share: true } })
    const seen = nexts(reduce(src, (_acc: any, r: any) => build(r), kept, () => build({ share: true })))
    src.write('a', ['tag'], 0) // warm
    const t0 = performance.now()
    src.write('a', ['tag'], 1) // a field the fold does not read
    const ms = performance.now() - t0
    ok(ms < 100, `nested ${name}: an unchanged settle took ${ms.toFixed(1)} ms`)
    same(seen.length, 0, 'the same value: silent')
    // Each level is compared once, so the bottom is compared once: its keys
    // are listed once in each clone. The time alone no longer shows a level
    // compared twice: once a level counts more than 256 values, the first
    // walk notes it (see FIRST), and meets it the second time by a lookup,
    // so the doubling stops a few levels up and the walk never reaches the
    // budget. The bottom, below those levels, still shows it: with each level
    // compared twice (holeyEq or mapOrder comparing again the items or the
    // values before the hole or the object key), it is listed 64 times, not 2.
    const n = listings((o) => (Object.hasOwn(o, 'l') ? 'bottom' : undefined), () => src.write('a', ['tag'], 2))
    same(seen.length, 0, 'the same value again: silent')
    same(n.bottom, 2, `nested ${name}: the bottom compared once, so listed once in each clone`)
    src.write('a', ['share'], false) // only the sharing at the bottom changed
    same(seen.length, 0, `nested ${name}: each level compared once, by its paths: silent`)
  }
})

// A clone keeps a cycle. The old cut-off followed a cycle of plain objects
// until the stack overflowed (it never looked inside a Map): the settle threw,
// and the view was stopped for good.
type Node = { id: string; kids: Node[]; n: number; parent?: Node }
// A node's n comes after its kids, so a walk into a node meets the cycle
// (a, its kid b, b's parent a, ...) before it reaches a's n.
const linkAdd = (m: Map<string, Node>, r: any) => {
  const node = m.get(r.id) ?? { id: r.id, kids: [], n: 0 }
  node.n = r.n
  m.set(r.id, node)
  if (r.parent !== null) {
    const p = m.get(r.parent) ?? { id: r.parent, kids: [], n: 0 }
    m.set(r.parent, p)
    node.parent = p
    p.kids.push(node)
  }
  return m
}
const linkRemove = (m: Map<string, Node>, r: any) => {
  const node = m.get(r.id)!
  if (node.parent) {
    node.parent.kids = node.parent.kids.filter((k) => k !== node)
    delete node.parent
  }
  return m
}

test('reduce 3-arg: a cyclic Map accumulator stays silent when unchanged, and re-emits when it changes', () => {
  const rt = new Runtime()
  // A tree as id → node, where each node links to its parent and the parent lists its kids.
  const src = new SourceNode<any>(rt, { a: { id: 'a', parent: null, n: 1 }, b: { id: 'b', parent: 'a', n: 2 } })
  const tree = reduce(src, linkAdd, linkRemove, () => new Map())
  const seen = nexts(tree)
  const node = (id: string) => (tree.value() as Map<string, Node>).get(id)!

  src.write('b', ['tag'], 'x') // a field the fold does not read
  same(seen.length, 0, 'the same tree: silent')

  // The first walk meets the cycle before it reaches a's n, so the second
  // walk must find this change.
  src.write('a', ['n'], 5)
  same(seen.length, 1, 're-emits')
  same(node('a').n, 5)
  ok(node('b').parent === node('a'), 'the clone keeps the cycle')

  src.write('a', ['tag'], 'y')
  same(seen.length, 1, 'the same tree: silent')

  src.write('b', ['n'], 6) // the view is still alive
  same(seen.length, 2, 're-emits')
  same(node('b').n, 6)
})

test('reduce 3-arg: a cyclic plain-object accumulator stays silent when unchanged, and re-emits when it changes', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { id: 'a', parent: null, n: 1 }, b: { id: 'b', parent: 'a', n: 2 } })
  // The same tree, as an object of nodes.
  const asMap = (o: Record<string, Node>) => new Map(Object.entries(o))
  const tree = reduce(
    src,
    (o: Record<string, Node>, r: any) => Object.fromEntries(linkAdd(asMap(o), r)),
    (o: Record<string, Node>, r: any) => Object.fromEntries(linkRemove(asMap(o), r)),
    () => ({}),
  )
  const seen = nexts(tree)
  src.write('b', ['tag'], 'x')
  same(seen.length, 0, 'the same tree: silent')
  src.write('a', ['n'], 5)
  same(seen.length, 1, 're-emits')
  same((tree.value() as Record<string, Node>).a.n, 5)
})

// The cycles above go round plain objects and arrays. A cycle through a Map or
// a Set takes more stack frames a level, so this pins that the first walk
// gives up, DEEP levels down, long before the stack runs out. A first walk
// that went 2000 levels down would overflow here first, the overflow counts
// as changed, and these unchanged folds would re-emit on every settle.
test('reduce 3-arg: a Map or a Set that holds itself stays silent when unchanged, and re-emits when it changes', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 1 } })
  const kept = (acc: any) => acc
  // The link to itself comes first, so the first walk goes round before it reaches n.
  const map = (r: any) => {
    const m = new Map<string, unknown>()
    m.set('self', m)
    m.set('n', r.n)
    return m
  }
  const set = (r: any) => {
    const s = new Set<unknown>()
    s.add(s)
    s.add(r.n)
    return s
  }
  const views = [map, set].map((build) => reduce(src, (_acc: any, r: any) => build(r), kept, () => build({ n: 1 })))
  const seens = views.map(nexts)
  src.write('a', ['tag'], 'p') // a field the folds do not read
  same(seens.map((s) => s.length), [0, 0], 'the same value: silent')

  src.write('a', ['n'], 2)
  same(seens.map((s) => s.length), [1, 1], 're-emits')
  const m = views[0].value() as Map<string, unknown>
  ok(m.get('self') === m && m.get('n') === 2)
  const s = views[1].value() as Set<unknown>
  ok(s.has(s) && s.has(2))

  src.write('a', ['tag'], 'q')
  same(seens.map((s) => s.length), [1, 1], 'the same value: silent')
})

// More than DEEP (100) levels down, with no cycle: the first walk gives up and
// the second one compares to the bottom.
test('reduce 3-arg: an accumulator deeper than the first walk goes compares to the bottom', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 1 } })
  type Link = { next?: Link; n?: number }
  const bottom = (l: Link): Link => {
    while (l.next) l = l.next
    return l
  }
  const chain = (): Link => {
    const top: Link = {}
    let l = top
    for (let i = 0; i < 150; i++) l = l.next = {}
    l.n = 0
    return top
  }
  const deep = reduce(
    src,
    (l: Link, r: any) => {
      bottom(l).n! += r.n
      return l
    },
    (l: Link, r: any) => {
      bottom(l).n! -= r.n
      return l
    },
    chain,
  )
  const seen = nexts(deep)
  src.write('a', ['tag'], 'x')
  same(seen.length, 0, 'the same chain: silent')
  src.write('a', ['n'], 4)
  same(seen.length, 1, 're-emits')
  same(bottom(deep.value() as Link).n, 4)
})

// structuredClone, which is native code, copies a chain deeper than a walk in
// JavaScript can follow: here 3000 nested Maps. The old cut-off never looked
// inside a Map, so this fold never re-emitted. A walk that looks inside one
// overflows the stack here, and before the catch the settle threw and the
// view was stopped for good. Now such a walk counts as changed: it may emit
// an unchanged fold, and it follows every change.
test('reduce 3-arg: an accumulator deeper than the stack still follows its changes', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 1 } })
  type Link = Map<string, any>
  const bottom = (l: Link): Link => {
    while (l.has('next')) l = l.get('next')
    return l
  }
  const chain = (): Link => {
    let l: Link = new Map([['n', 0]])
    for (let i = 0; i < 3000; i++) l = new Map([['next', l]])
    return l
  }
  const deep = reduce(
    src,
    (l: Link, r: any) => {
      const b = bottom(l)
      b.set('n', b.get('n') + r.n)
      return l
    },
    (l: Link, r: any) => {
      const b = bottom(l)
      b.set('n', b.get('n') - r.n)
      return l
    },
    chain,
  )
  const seen = nexts(deep)
  src.write('a', ['n'], 4)
  same(seen.length, 1, 're-emits')
  same(bottom(deep.value() as Link).get('n'), 4)
  src.write('a', ['n'], 6)
  same(seen.length, 2, 're-emits')
  same(bottom(deep.value() as Link).get('n'), 6)
})

// A small fold with no cycle, less than DEEP (100) levels deep, is answered by
// the first walk, which compares what every path reads, as
// util.isDeepStrictEqual does, and notes only a part whose compare counted
// more than 256 values (see FIRST). So a change only in which small objects
// it shares is silent, and value() keeps the old sharing until the next real
// change. This
// pins the cheap path: the noted second walk would see the split (the shared
// object holds an object that holds an object, so it is not small), and costs
// more. The shared
// object sits 90 levels down, so a first walk that gave up sooner fails here.
// (Small: the first walk also gives up past a million counted values; see the
// next test.)
test('reduce 3-arg: a small fold with no cycle, under 100 levels deep, is compared by its paths: a change only in its sharing is silent', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { share: true, n: 1 } })
  const build = (r: any) => {
    const c = { n: 1, kid: { m: [1] } }
    let l: any = { x: c, y: r.share ? c : { n: r.n, kid: { m: [1] } } }
    for (let i = 0; i < 90; i++) l = { next: l }
    return l
  }
  const bottom = () => {
    let l = acc.value() as any
    while (l.next) l = l.next
    return l
  }
  const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ share: true }))
  const seen = nexts(acc)
  src.write('a', ['share'], false) // y gets its own copy: only the sharing changed
  same(seen.length, 0, 'every path reads the same: silent')
  ok(bottom().x === bottom().y, 'value() keeps the old sharing')

  src.write('a', ['n'], 2) // y is { n: 2 } now
  same(seen.length, 1, 're-emits')
  same([bottom().x.n, bottom().y.n], [1, 2])
})

// The first walk also gives up once it has counted more than a million values
// (BUDGET in misc.ts), and the noted second walk takes over, so a fold that
// big is compared as a graph. The walk counts the items of an array, the own
// keys of an object, the entries of a Map and the members of a Set, as it
// enters each one, and again on each path it meets one by, unless it noted
// the pair (it notes one whose compare counted more than 256 values,
// NOTE_AT). Here one array of 50 numbers sits 18000 times in bulk: each
// compare of it counts 50, so the walk does not note it and counts it again
// on every path, 900000 in all. A Map, a Set and plain objects count too. The fold counts exactly the budget, then one
// value more. At the budget, a change only in its sharing is silent (compared
// by its paths). Past it, an unrelated write stays silent and that change
// re-emits (compared as a graph: the shared object holds an object that holds
// an object, so the second walk notes it). A count that left out any one kind,
// or counted each object once, would put both folds under the budget. The
// fold's last key, t, is a plain object, so the walk reaches the budget as it
// counts an object's keys (the next test reaches it as the walk enters an
// array, a typed array, a Map or a Set): a walk that gave up at the budget,
// not past it, fails here.
test('reduce 3-arg: a fold that counts more than a million values is compared as a graph, and one that counts a million by its paths', () => {
  const BUDGET = 1_000_000
  const K = 18000 // how many times one array sits in bulk
  const S = 50 // how many numbers it holds: too few for the first walk to note it
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  // { bulk, m, s, extra, l, r, t }: its 7 keys, the K items of bulk, K times
  // the array's S items, 10 entries in m, 10 members in s, the items of extra,
  // 4 values in each of l and r ({ n, kid }, kid's m and m's one item), and
  // t's one key, counted last.
  const counted = (extra: number) => 7 + K + K * S + 10 + 10 + extra + 8 + 1
  for (const over of [0, 1]) {
    const extra = BUDGET - counted(0) + over
    const what = `${counted(extra)} values`
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { share: true } })
    const build = (r: any) => {
      const q = nums(S)
      const c = { n: 1, kid: { m: [1] } }
      return {
        bulk: Array.from({ length: K }, () => q),
        m: new Map(nums(10).map((i) => [i, i])),
        s: new Set(nums(10)),
        extra: nums(extra),
        l: c,
        r: r.share ? c : { n: 1, kid: { m: [1] } },
        t: { u: 1 },
      }
    }
    const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ share: true }))
    const seen = nexts(acc)
    const now = () => acc.value() as any
    ok(now().bulk[0] === now().bulk[K - 1], 'the clone keeps one array')
    if (over) {
      // Past the budget the fold is not counted as changed: the noted walk compares it.
      src.write('a', ['tag'], 'p') // a field the fold does not read
      same(seen.length, 0, `${what}: the same value: silent`)
    }
    src.write('a', ['share'], false) // r gets its own copy: only the sharing changed
    if (over) {
      same(seen.length, 1, `${what}: compared as a graph, the split re-emits`)
      ok(now().l !== now().r)
    } else {
      same(seen.length, 0, `${what}: compared by its paths, the split is silent`)
      ok(now().l === now().r, 'value() keeps the old sharing')
    }
  }
})

// The test above crosses the budget at an object's own keys. The walk also
// counts as it enters an array, a typed array, a Map or a Set, so this one
// crosses it there: the fold's last key, big, is one of those, and it takes
// the count to exactly the budget, then one value past it. Before big the
// fold counts 918012: its 4 keys, the 18000 items of bulk and 18000 times
// the 50 numbers of the one array that sits in bulk (too few for the first
// walk to note it, as above), then l and r, each
// { n, kid } (2 keys) with kid { m } (1 key) and m [1] (1 item). An unrelated
// write stays silent
// either way: the walk past the budget gives up, it does not count the fold
// as changed. A change only in the sharing of l and r is silent at the
// budget (compared by its paths) and re-emits past it (compared as a graph).
test('reduce 3-arg: the budget holds when the walk crosses it entering an array, a typed array, a Map or a Set', () => {
  const BUDGET = 1_000_000
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const q = nums(50)
  const kinds: [string, (n: number) => unknown][] = [
    ['an array', (n) => nums(n)],
    ['a typed array', (n) => new Float64Array(n)],
    ['a Map', (n) => new Map(nums(n).map((i) => [i, i]))],
    ['a Set', (n) => new Set(nums(n))],
  ]
  for (const [kind, mk] of kinds) {
    for (const over of [0, 1]) {
      const size = BUDGET - 918012 + over
      const what = `${kind}, ${918012 + size} values`
      const big = mk(size)
      const build = (r: any) => {
        const c = { n: 1, kid: { m: [1] } }
        return { bulk: Array.from({ length: 18000 }, () => q), l: c, r: r.share ? c : { n: 1, kid: { m: [1] } }, big }
      }
      const rt = new Runtime()
      const src = new SourceNode<any>(rt, { a: { share: true } })
      const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ share: true }))
      const seen = nexts(acc)
      src.write('a', ['tag'], 1) // a field the fold does not read
      same(seen.length, 0, `${what}: the same value: silent`)
      src.write('a', ['share'], false) // r gets its own copy: only the sharing changed
      same(seen.length, over, `${what}: ${over ? 'compared as a graph, the split re-emits' : 'compared by its paths, the split is silent'}`)
    }
  }
})

// Lists of Object.keys calls on the objects that `mark` picks, in one settle.
function listings(mark: (o: object) => string | undefined, settle: () => void): Record<string, number> {
  const keys = Object.keys
  const n: Record<string, number> = {}
  Object.keys = function (o: any) {
    const m = typeof o === 'object' && o !== null ? mark(o) : undefined
    if (m !== undefined) n[m] = (n[m] ?? 0) + 1
    return keys(o)
  } as typeof Object.keys
  try {
    settle()
  } finally {
    Object.keys = keys
  }
  return n
}

// The first walk notes a pair once comparing it has counted more than 256
// values (NOTE_AT) and found them the same, and meets it again by a lookup.
// So a part that N paths share costs it N + S counted values, not N times S.
// Here 400 paths reach one part of 2000 values: 800000 by its paths, under
// the budget, so before the note the first walk compared it on every path
// (its keys listed 800 times) and never gave up. Now each clone's copy is
// listed once, and the walk ends: the top is listed once in each clone, not
// again by a second walk. A plain object and an array (its keys are listed
// once its items match, for its named keys) show it by their listings; a
// Map by its has calls (2000 for one compare).
test('reduce 3-arg: the first walk compares a part that many paths share once: N + S counted values, not N times S', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const N = 400
  const S = 2000
  const parts: [string, () => object][] = [
    ['a plain object', () => Object.fromEntries(nums(S).map((i) => ['k' + i, i]))],
    ['an array', () => Object.assign(nums(S), { mark: 1 })],
  ]
  for (const [what, mk] of parts) {
    const part = mk()
    const build = () => ({ top: 1, rows: nums(N).map(() => part) })
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 0 } })
    const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
    src.write('a', ['tag'], 0) // warm
    const n = listings(
      (o) => (Object.hasOwn(o, 'top') ? 'top' : Object.hasOwn(o, 'k0') || Object.hasOwn(o, 'mark') ? 'part' : undefined),
      () => src.write('a', ['tag'], 1), // a field the fold does not read
    )
    same(seen.length, 0, `${what}: the same value: silent`)
    same(n, { top: 2, part: 2 }, `${what}: listed once in each clone, by one walk`)
  }
  const m = new Map(nums(S).map((i) => [i, i]))
  const build = () => ({ top: 1, rows: nums(N).map(() => m) })
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 0 } })
  const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
  src.write('a', ['tag'], 0) // warm
  const has = Map.prototype.has
  let calls = 0
  Map.prototype.has = function (this: Map<unknown, unknown>, k: unknown) {
    if (this.size === S) calls++
    return has.call(this, k)
  }
  try {
    src.write('a', ['tag'], 1)
  } finally {
    Map.prototype.has = has
  }
  same(seen.length, 0, 'a Map: the same value: silent')
  same(calls, S, 'a Map: its entries looked up once, not once for each path')
})

// The first walk notes a pair whose compare counted more than 256 values,
// and no smaller one: a small part is cheap to compare again, and a note
// costs two writes. So an array of 256 numbers that 100 paths share is
// compared on each path, and one of 257 once. (Its keys are listed once for
// each compare: the new clone's side. The published value was listed on an
// earlier settle and holds no named key, see namedEq.)
test('reduce 3-arg: the first walk notes a part that counts more than 256 values, and no smaller one', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  for (const [size, listed] of [[256, 100], [257, 1]]) {
    const part = nums(size)
    const build = () => ({ rows: nums(100).map(() => part) })
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 0 } })
    const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
    src.write('a', ['tag'], 0) // warm
    const n = listings((o) => (Array.isArray(o) && o.length === size ? 'part' : undefined), () => src.write('a', ['tag'], 1))
    same(seen.length, 0, `${size} numbers: the same value: silent`)
    same(n.part, listed, `${size} numbers on 100 paths: its keys listed ${listed} times`)
  }
})

// The first walk counts an array's named keys as values too (see BUDGET), so
// an array of no items and 257 named keys counts more than 256 values, and
// the first walk notes it: 100 rows that share it compare it once, and its
// keys are listed once in each clone (both, since an array with a named key
// keeps the published side from being skipped, see namedEq). One of 256
// named keys is not noted, so it is compared on each path. With the named
// keys uncounted, both would be compared on each path, and a fold of many
// rows that share an array of many named keys would list them on every path,
// with no bound but the walk's other counts.
test('reduce 3-arg: the first walk counts an array\'s named keys, so one of more than 256 that many rows share is compared once', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  for (const [keys, listed] of [[256, 200], [257, 2]]) {
    const part = Object.assign([], Object.fromEntries(nums(keys).map((i) => ['n' + i, i])))
    const build = () => ({ rows: nums(100).map(() => part) })
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 0 } })
    const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
    src.write('a', ['tag'], 0) // warm
    const n = listings((o) => (Array.isArray(o) && Object.hasOwn(o, 'n0') ? 'part' : undefined), () => src.write('a', ['tag'], 1))
    same(seen.length, 0, `${keys} named keys: the same value: silent`)
    same(n.part, listed, `an array of ${keys} named keys on 100 paths: its keys listed ${listed} times`)
  }
})

// A primitive string longer than 64 characters counts one more value for each
// 64 of its characters, on the first walk: comparing it costs its length,
// and a clone keeps the object that holds it shared. So an object that holds
// a long string counts more than 256 values, the first walk notes it, and
// many rows that share it compare it once. Before, 20000 rows that shared one
// { body } of a million characters cost 1.7 to 3.6 s a settle: the string was
// compared on each path, uncounted, and the first walk never gave up. Here
// 2000 rows share one { body } of 100000 characters (1562 more values), in an
// array, a Map and a Set: it is listed once in each clone. A body of 64
// characters counts nothing more, so it is compared on each path (listed
// twice a path), as before.
test('reduce 3-arg: an object that holds a long string counts its length, so the first walk compares it once on many paths', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const holders: [string, (rows: object[]) => unknown][] = [
    ['an array', (rows) => rows],
    ['a Map', (rows) => new Map(rows.map((r, i) => [i, r]))],
    ['a Set', (rows) => new Set(rows)],
  ]
  for (const [chars, listed] of [[100_000, 2], [64, 4000]]) {
    for (const [what, hold] of holders) {
      const doc = { body: 'x'.repeat(chars) }
      const build = () => ({ rows: hold(nums(2000).map((i) => ({ i, doc }))) })
      const rt = new Runtime()
      const src = new SourceNode<any>(rt, { a: { n: 0 } })
      const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
      src.write('a', ['tag'], 0) // warm
      const n = listings((o) => (Object.hasOwn(o, 'body') ? 'doc' : undefined), () => src.write('a', ['tag'], 1))
      same(seen.length, 0, `${what}, a body of ${chars}: the same value: silent`)
      same(n.doc, listed, `${what}, a body of ${chars} characters on 2000 paths: listed ${listed} times`)
    }
  }
  // The same for an array whose item is the long string, a holey one, and one
  // whose named key holds it: each is listed once (only the new clone's side:
  // the published one was listed on an earlier settle), not once a path.
  const long = 'x'.repeat(100_000)
  const arrays: [string, () => unknown[]][] = [
    ['an array whose item is the string', () => [long]],
    ['a holey array whose item is the string', () => { const h: unknown[] = new Array(3); h[2] = long; return h }],
    ['an array whose named key holds the string', () => Object.assign([1], { body: long })],
  ]
  for (const [what, mk] of arrays) {
    const doc = mk()
    const build = () => ({ rows: nums(2000).map((i) => ({ i, doc })) })
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 0 } })
    const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
    src.write('a', ['tag'], 0) // warm
    const n = listings((o) => (Array.isArray(o) && o.length === doc.length ? 'doc' : undefined), () => src.write('a', ['tag'], 1))
    same(seen.length, 0, `${what}: the same value: silent`)
    same(n.doc, Object.hasOwn(doc, 'body') ? 2 : 1, `${what}, on 2000 paths: listed once`)
  }
  // The same for a small Map whose key or value is the long string, and a
  // small Set whose member is: each is noted, so its entries are looked up once
  // in all, not once for each path (counted by has calls with the key 'body',
  // or with the long string). A Map whose first key is an object, or a Set
  // whose first member is, is compared side by side (mapOrder, setOrder), and
  // the string that comes after the object counts there too: has is called
  // once with that object, not once for each path. Before, 20000 rows that
  // shared the first of those Maps, with a string of a million characters,
  // cost about 2 s a settle.
  const firstKey = (k: unknown) => typeof k === 'object' && k !== null && Object.hasOwn(k, 'k')
  const docs: [string, () => unknown, (k: unknown) => boolean][] = [
    ['a Map whose value is the string', () => new Map([['body', long]]), (k) => k === 'body'],
    ['a Map whose key is the string', () => new Map([[long, 1]]), (k) => typeof k === 'string' && k.length === long.length],
    ['a Set whose member is the string', () => new Set([long]), (k) => typeof k === 'string' && k.length === long.length],
    ['a Map whose object key comes first, then the string as a value', () => new Map<unknown, unknown>([[{ k: 1 }, 0], ['body', long]]), firstKey],
    ['a Map whose object key comes first, then the string as a key', () => new Map<unknown, unknown>([[{ k: 1 }, 0], [long, 1]]), firstKey],
    ['a Set whose object member comes first, then the string', () => new Set<unknown>([{ k: 1 }, long]), firstKey],
  ]
  for (const [what, mk, counts] of docs) {
    const doc = mk()
    const build = () => ({ rows: nums(2000).map((i) => ({ i, doc })) })
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 0 } })
    const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
    src.write('a', ['tag'], 0) // warm
    const mapHas = Map.prototype.has
    const setHas = Set.prototype.has
    let calls = 0
    Map.prototype.has = function (this: Map<unknown, unknown>, k: unknown) {
      if (counts(k)) calls++
      return mapHas.call(this, k)
    }
    Set.prototype.has = function (this: Set<unknown>, k: unknown) {
      if (counts(k)) calls++
      return setHas.call(this, k)
    }
    try {
      src.write('a', ['tag'], 1)
    } finally {
      Map.prototype.has = mapHas
      Set.prototype.has = setHas
    }
    same(seen.length, 0, `${what}: the same value: silent`)
    same(calls, 1, `${what}, on 2000 paths: looked up once`)
  }
})

// Long strings count against the budget too. Here bulk counts 990000 values
// and s, one string of 640064 characters, 10001 more, so the fold counts
// more than a million and the first walk gives up: the fold is compared as a
// graph, and a change only in the sharing of x and y (an object that holds an
// object that holds an object, which the second walk notes) re-emits. With
// the string's characters uncounted, the fold would count 990012 values and
// be compared by its paths, where that change is silent.
test('reduce 3-arg: long strings count against the budget, so a fold of long strings past it is compared as a graph', () => {
  const bulk = new Float64Array(990_000)
  const s = 'x'.repeat(640_064)
  const build = (r: any) => {
    const c = { n: 1, kid: { m: [1] } }
    return { bulk, s, x: c, y: r.share ? c : { n: 1, kid: { m: [1] } } }
  }
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { share: true } })
  const seen = nexts(reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ share: true })))
  src.write('a', ['tag'], 1) // a field the fold does not read
  same(seen.length, 0, 'the same value: silent')
  src.write('a', ['share'], false) // y gets its own copy: only the sharing changed
  same(seen.length, 1, 'compared as a graph: the split re-emits')
})

// The first walk pairs objects along the same paths in both clones. A part
// it noted, met again with another partner, means the clones share it
// differently there: one part on two paths in one clone, two equal copies in
// the other. That counts as changed, so it is emitted, never hidden: the
// first walk compares paths, but it does not compare a noted part again. So
// under the budget, with no cycle, a part of 2000 values that splits into two
// equal copies re-emits, and so do two that merge (the second clone's part is
// noted with the first copy, and met with the second). A small part that
// splits or merges is not noted, so that change stays silent, as before.
test('reduce 3-arg: on the first walk, a noted part that splits into equal copies, or copies that merge, re-emit', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const parts: [string, () => object, number][] = [
    ['a part of 2000 values', () => Object.fromEntries(nums(2000).map((i) => ['k' + i, i])), 1],
    ['a small part', () => ({ n: 1, kid: { m: [1] } }), 0],
  ]
  for (const [what, mk, emits] of parts) {
    const shared = mk()
    const build = (r: any) => ({ x: shared, y: r.share ? shared : mk() })
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { share: true } })
    const seen = nexts(reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ share: true })))
    src.write('a', ['tag'], 1) // a field the fold does not read
    same(seen.length, 0, `${what}: the same value: silent`)
    src.write('a', ['share'], false) // y gets an equal copy: a split
    same(seen.length, emits, `${what}: the split ${emits ? 're-emits' : 'is silent'}`)
    src.write('a', ['tag'], 2)
    same(seen.length, emits, `${what}: the same value again: silent`)
    src.write('a', ['share'], true) // x and y share one again: a merge
    same(seen.length, 2 * emits, `${what}: the merge ${emits ? 're-emits' : 'is silent'}`)
  }
})

// A Map of tasks, where each task links the two tasks it needs (task i needs
// tasks i-1 and i-2). It has no cycle and is under 100 levels deep, and the
// paths to a task grow like 1.6 to the power of the number of tasks. Without
// the budget and the first walk's note, an unchanged settle of these 34 tasks
// took about 11 s here (the old cut-off never looked inside a Map). With the
// budget alone, the first walk stopped after a million counted values, 0.1 to
// 0.2 s here, and the noted walk met each task once. Now the first walk notes
// a task once comparing it has counted more than 256 values (see FIRST) and
// meets it again by a lookup, so it ends without giving up: 1.5 to 3 ms here.
// The first settle also measures the road where the first walk notes every
// part and compares each task once (see ROADS), and from the second settle
// on the reduce keeps it: about 0.1 ms.
// The bound holds on either road, with five to ten times the slower one for a
// box that swings two to three times.
test('reduce 3-arg: a Map of tasks that link the tasks they need settles in bounded time', () => {
  const N = 34
  const rt = new Runtime()
  const rows: Record<string, any> = {}
  for (let i = 0; i < N; i++) {
    const needs = [i - 1, i - 2].filter((j) => j >= 0).map((j) => 't' + j)
    rows['t' + i] = { id: 't' + i, done: false, needs }
  }
  const src = new SourceNode<any>(rt, rows)
  const add = (m: Map<string, any>, r: any) => {
    let t = m.get(r.id)
    if (!t) m.set(r.id, (t = { id: r.id }))
    t.done = r.done
    t.deps = r.needs.map((d: string) => m.get(d))
    return m
  }
  const tasks = reduce(src, add, (m: Map<string, any>) => m, () => new Map())
  const seen = nexts(tasks)
  src.write('t3', ['note'], 'warm') // a field the fold does not read
  const t0 = performance.now()
  src.write('t3', ['note'], 'again')
  const ms = performance.now() - t0
  ok(ms < 1000, `an unchanged settle of ${N} tasks took ${ms.toFixed(1)} ms`)
  same(seen.length, 0, 'the same tasks: silent')

  src.write('t3', ['done'], true)
  same(seen.length, 1, 're-emits')
  ok((tasks.value() as Map<string, any>).get('t4').deps[0].done === true)
})

// The first walk takes one of two roads (see ROADS in misc.ts). On BIG_PARTS,
// where each reduce starts, it notes a part once its compare has counted more
// than 256 values. On linked tasks a lookup cuts most compares short, so it
// notes few tasks and compares most again on each path to them: about 2950
// task compares a settle on 60 tasks (5902 listings). That first settle
// counts more than 4096 values and meets a noted task again, so after it the
// first walk on EVERY_PART walks the same two clones, to measure that road:
// it notes every part it found the same and compares each task once (listed
// once in each clone: 120). That costs less, so from settle 2 the reduce
// keeps EVERY_PART, and 1024 first walks later, on settle 1026, it measures
// BIG_PARTS again. That measure walks as EVERY_PART does, comparing each task
// once and meeting it again by a lookup, and counts what BIG_PARTS would
// count comparing it again (see AGAIN): it stops once that passes EVERY_PART's
// count, after 9 tasks (18 listings), and EVERY_PART is kept. (Walked as
// BIG_PARTS, it listed the tasks 358 times before it stopped, and 330 with
// round 6's cap by values.) By count: a walk on BIG_PARTS over the whole fold
// lists the tasks more than 1000 times. The code before this rule listed
// them that often on every settle.
const linked = (n: number) => {
  const m = new Map<string, any>()
  for (let i = 0; i < n; i++) m.set('t' + i, { id: 't' + i, done: false, deps: [i - 1, i - 2].filter((j) => j >= 0).map((j) => m.get('t' + j)) })
  return m
}
const isTask = (o: object) => (Object.hasOwn(o, 'deps') ? 'task' : undefined)
test('reduce 3-arg: linked tasks: the first settle measures noting every part, the reduce keeps that road while it costs less, and measures the other again after 1024 first walks', () => {
  const m = linked(60)
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const acc = reduce(src, () => m, (o: any) => o, () => m)
  const seen = nexts(acc)
  const listed: number[] = []
  for (let i = 1; i <= 1030; i++) listed.push(listings(isTask, () => src.write('a', ['t'], i)).task ?? 0)
  same(seen.length, 0, 'the same tasks: silent')
  same(listed[0], 5902 + 120, 'settle 1: BIG_PARTS, then the measure of EVERY_PART')
  same(listed[1025], 120 + 18, 'settle 1026: EVERY_PART, then the measure of BIG_PARTS, which lists each task it meets once, and stops once it counts more')
  same(listed.filter((_, i) => i !== 0 && i !== 1025), Array(1028).fill(120), 'every other settle, on EVERY_PART: each task listed once in each clone')
  m.get('t3').done = true
  src.write('a', ['t'], 0)
  same(seen.length, 1, 'a change re-emits on EVERY_PART')
  ok((acc.value() as Map<string, any>).get('t5').deps[1].done === true, 'value() is the new fold')
})

// The tries go both ways, so a fold whose shape changes finds the cheaper
// road again. Here the tasks give way, on settle 3, to 500 rows { id, n }
// that share nothing: EVERY_PART notes each row (two writes in its note),
// which BIG_PARTS does not. The measure on settle 1026 finds BIG_PARTS
// cheaper (501 pairs compared against 501 and 500 noted), and the reduce
// keeps it: no write in a note on the settles after. That measure notes each
// row as EVERY_PART does, and keeps what comparing it counted (three writes
// a row, see AGAIN). A walk on BIG_PARTS
// that meets no noted object again leaves nothing to measure EVERY_PART
// against, so it is never measured again.
test('reduce 3-arg: a fold whose shape changes finds the cheaper road again at the next measure', () => {
  let fold: unknown = linked(60)
  const rows = new Map(Array.from({ length: 500 }, (_, i) => [i, { id: i, n: i }]))
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const set = Map.prototype.set
  let writes = 0
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (this.size > 0 || typeof k === 'object') writes++
    return set.call(this, k, v)
  }
  const noted: number[] = []
  try {
    for (let i = 1; i <= 1030; i++) {
      if (i === 3) fold = rows
      writes = 0
      src.write('a', ['t'], i)
      noted.push(writes)
    }
  } finally {
    Map.prototype.set = set
  }
  same(seen.length, 1, 'the change of shape re-emits, and the rest is silent')
  same(noted.slice(3, 1026), [...Array(1022).fill(1000), 1000 + 1500], 'settles 4 to 1026, on EVERY_PART: each row noted, two writes; settle 1026 measures BIG_PARTS too')
  same(noted.slice(1026), [0, 0, 0, 0], 'the measure on settle 1026 found BIG_PARTS cheaper: kept, and nothing noted')
})

// A fold whose first walk never meets a noted object again never tries
// EVERY_PART: rows that share nothing note nothing on any settle. Nor does a
// fold that counts 4096 values or fewer (TRY_FROM): 16 linked tasks count 2973
// on BIG_PARTS and keep to it, though they share (6 noted pairs, 12 writes);
// 20 count 4221, so their first settle measures EVERY_PART (39 noted pairs,
// 78 writes, after BIG_PARTS's 16), which is kept. And a fold that shares one
// big part among rows that share nothing measures EVERY_PART on its first
// settle, which notes every row, so that walk stops once it costs more than
// BIG_PARTS (675 pairs noted, 1350 writes, where BIG_PARTS notes 4), and
// BIG_PARTS is kept for the next 1024 first walks. A walk's cost is the pairs
// of objects it compares, plus two (NOTE_W) for each pair it notes: here
// EVERY_PART saves 14 compares of one array of 200 numbers, though by values
// that is 2800, against 2000 more pairs noted. When the part many paths
// share is an array of 20 objects of two keys, each path saves EVERY_PART 21
// compares: on 100 paths it saves 2079, less than its 2020 more noted pairs
// weigh (4040), and BIG_PARTS is kept (the measure stops after 1370 pairs
// noted); on 250 it saves 5229, more, and EVERY_PART is kept. A noted pair
// that weighed one would keep EVERY_PART on 100 paths, and one that weighed
// three would keep BIG_PARTS on 250.
test('reduce 3-arg: only a fold that counts more than 4096 values and meets a noted part again measures noting every part, and keeps the road that costs less', () => {
  const set = Map.prototype.set
  const writesPerSettle = (fold: unknown, settles: number): number[] => {
    const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
    const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
    let writes = 0
    Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
      if (typeof k === 'object') writes++
      return set.call(this, k, v)
    }
    const out: number[] = []
    try {
      for (let i = 1; i <= settles; i++) {
        writes = 0
        src.write('a', ['t'], i)
        out.push(writes)
      }
    } finally {
      Map.prototype.set = set
    }
    same(seen.length, 0, 'the same value: silent')
    return out
  }
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  same(writesPerSettle(new Map(nums(2000).map((i) => [i, { id: i, n: i }])), 5), [0, 0, 0, 0, 0], 'a Map of 2000 rows: nothing noted')
  same(writesPerSettle(nums(20000).map((i) => ({ id: i, n: i })), 5), [0, 0, 0, 0, 0], '20000 rows: nothing noted')
  same(writesPerSettle(linked(16), 4), [12, 12, 12, 12], '16 linked tasks keep to BIG_PARTS, never measured')
  same(writesPerSettle(linked(20), 4), [16 + 78, 78, 78, 78], '20 linked tasks: BIG_PARTS, then the measure of EVERY_PART, kept')
  const body = { body: 'x'.repeat(100_000) }
  const part = nums(200)
  const shared = { rows: nums(2000).map((i) => ({ id: i, body })), paths: nums(15).map(() => part) }
  same(writesPerSettle(shared, 6), [8 + 1350, 8, 8, 8, 8, 8], 'one shared body: EVERY_PART measured once, stopped once dearer, BIG_PARTS kept')
  const objects = nums(20).map((i) => ({ a: i, b: i }))
  const sharedObjects = (paths: number) => ({ rows: nums(2000).map((i) => ({ id: i, body })), paths: nums(paths).map(() => objects) })
  same(writesPerSettle(sharedObjects(100), 4), [8 + 2740, 8, 8, 8], '100 paths to 20 objects: EVERY_PART dearer, BIG_PARTS kept')
  same(writesPerSettle(sharedObjects(250), 4), [8 + 4048, 4048, 4048, 4048], '250 paths to 20 objects: EVERY_PART cheaper, kept')
})

// The two roads are measured on one settle, over the same two clones, so a
// settle that changes the fold measures them too: both walks stop at the
// first path that reads differently, and they are measured up to it. First,
// linked tasks kept on EVERY_PART whose measure of BIG_PARTS (settle 1026)
// lands on a settle that changes the first task: both walks stop there, at
// the same cost (each lists t0 once in each clone), a tie, so EVERY_PART is
// kept. (Round 4's rule tried the other road in place of the road kept, so it
// could weigh a try only against a walk on another settle that said the same:
// a try that found a change kept the road for 1024 first walks.) Then a fold
// where EVERY_PART saves less (250 paths to one array of 20 objects, next to
// 2000 rows that share one { body }; see the test above), whose first settle
// finds a change on the 101st path: up to there EVERY_PART costs more, so
// BIG_PARTS is kept, and since the walks found a change the next measure
// comes SOON, after 16 first walks: settle 18 measures EVERY_PART on the
// whole fold, where it costs less (6140 against 7260), and it is kept.
test('reduce 3-arg: the two roads are measured on one settle, up to the first change', () => {
  const m = linked(60)
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => m, (o: any) => o, () => m))
  const listed: number[] = []
  for (let i = 1; i <= 1030; i++) {
    if (i === 1026) m.get('t0').done = true
    listed.push(listings(isTask, () => src.write('a', ['t'], i)).task ?? 0)
  }
  same(seen.length, 1, 'the change on settle 1026 re-emits')
  same(listed.slice(1024, 1028), [120, 2 + 2, 120, 120], 'settle 1026: both walks stop at t0, a tie: EVERY_PART kept')
  same(listed.flatMap((n, i) => (n > 1000 ? [i + 1] : [])), [1], 'only the first settle walks BIG_PARTS over the whole fold')
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const body = { body: 'x'.repeat(100_000) }
  const objects = nums(20).map((i) => ({ a: i, b: i }))
  const fold: any = { rows: nums(2000).map((i) => ({ id: i, body })), paths: nums(250).map(() => objects) }
  const src2 = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen2 = nexts(reduce(src2, () => fold, (o: any) => o, () => fold))
  fold.paths[100] = nums(20).map((i) => ({ a: i, b: i === 7 ? -1 : i })) // the 101st path changes
  const set = Map.prototype.set
  let writes = 0
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (typeof k === 'object') writes++
    return set.call(this, k, v)
  }
  const noted: number[] = []
  try {
    for (let i = 1; i <= 20; i++) {
      writes = 0
      src2.write('a', ['t'], i)
      noted.push(writes)
    }
  } finally {
    Map.prototype.set = set
  }
  same(seen2.length, 1, 'the change on settle 1 re-emits, the rest is silent')
  same(noted, [8 + 2744, ...Array(16).fill(8), 8 + 4090, 4090, 4090], 'settle 1 measures EVERY_PART up to the change: dearer; settle 18 on the whole fold: cheaper, kept')
})

// A settle that changes the fold measures the roads too, so a fold that
// changes on every update still finds the cheaper road, both ways. Then the
// next measure comes after SOON (16) first walks, not 1024: the walks were
// measured only up to the change. Here, first, 60 linked tasks whose every
// update changes the last task: settle 1 walks BIG_PARTS (5900 listings) and
// measures EVERY_PART (120), which is kept, and every 17th settle measures
// BIG_PARTS again (18 listings before it stops). Round 4's rule measured a
// road only by a walk that said the same, so it walked BIG_PARTS on every
// update there (5900 listings each). Then the mirror: the tasks give way on
// settle 3 to 500 rows that share nothing, and every update from settle 4
// changes the last row. EVERY_PART notes the 499 rows before the change on
// each settle (998 writes), until the measure of settle 1026 finds BIG_PARTS
// cheaper up to the change; round 4's rule kept EVERY_PART for good.
test('reduce 3-arg: a fold that changes on every update still finds the cheaper road, both ways', () => {
  const m = linked(60)
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => m, (o: any) => o, () => m))
  const listed: number[] = []
  for (let i = 1; i <= 60; i++) {
    m.get('t59').done = i
    listed.push(listings(isTask, () => src.write('a', ['t'], i)).task ?? 0)
  }
  same(seen.length, 60, 'every update re-emits')
  same(listed, [5900 + 120, ...[0, 1, 2].flatMap(() => [...Array(16).fill(120), 120 + 18]), ...Array(8).fill(120)], 'EVERY_PART from settle 2, BIG_PARTS measured every 17th settle')

  let fold: unknown = linked(60)
  const rows = new Map(Array.from({ length: 500 }, (_, i) => [i, { id: i, n: 0 }]))
  const src2 = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  nexts(reduce(src2, () => fold, (o: any) => o, () => fold))
  const set = Map.prototype.set
  let writes = 0
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (typeof k === 'object') writes++
    return set.call(this, k, v)
  }
  const noted: number[] = []
  try {
    for (let i = 1; i <= 1030; i++) {
      if (i === 3) fold = rows
      if (i >= 4) rows.get(499)!.n = i
      writes = 0
      src2.write('a', ['t'], i)
      noted.push(writes)
    }
  } finally {
    Map.prototype.set = set
  }
  same(noted.slice(3, 1026), [...Array(1022).fill(998), 998 + 1497], 'settles 4 to 1026, on EVERY_PART: the rows before the change noted; settle 1026 measures BIG_PARTS too, three writes a row')
  same(noted.slice(1026), [0, 0, 0, 0], 'the measure on settle 1026 found BIG_PARTS cheaper up to the change: kept')
})

// A measure of BIG_PARTS walks as EVERY_PART does, and counts what BIG_PARTS
// would (see AGAIN), so it compares each part once whatever that part holds.
// Here 200 rows share one plain object S of 250 keys, behind an array of
// 60000 numbers and next to 60 linked tasks, and every update changes v. On
// BIG_PARTS a row's compare counts 252 values, not more than NOTE_AT, so S
// is compared on every row path (listed 200 times in each clone); the tasks
// keep the reduce on EVERY_PART, which compares S once. Settle 1 walks
// BIG_PARTS and measures EVERY_PART, which is kept; then every 17th settle
// (SOON) measures BIG_PARTS, which meets S again by a lookup and adds what
// comparing it again would count: S listed once in each clone, as on the
// walk kept, and the measure stops in the tasks (11 of them), once its count
// passes EVERY_PART's. Walked as BIG_PARTS, the measure compared S on every
// row before its count passed (S listed 400 times): on 2000 such rows, 87 to
// 99 ms every 17th update against a median of 3 (lane 17's fifth review).
// Round 6's cap by values stopped it in the 9th row only while the walk kept
// counted few values: with the array of 60000 numbers it let S be listed
// 400 times again (the sixth review). The road is the same: EVERY_PART on
// every settle after the first, each task listed once in each clone.
test('reduce 3-arg: a measure of BIG_PARTS compares each part once, as EVERY_PART does, and counts what BIG_PARTS would', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const S = Object.fromEntries(nums(250).map((i) => ['k' + i, i]))
  const fold: any = { big: nums(60000), rows: nums(200).map((i) => ({ id: i, s: S })), tasks: linked(60), v: 0 }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const mark = (o: object) => (Object.hasOwn(o, 'k249') ? 'S' : isTask(o))
  const s: number[] = []
  const t: number[] = []
  for (let i = 1; i <= 60; i++) {
    fold.v = i
    const n = listings(mark, () => src.write('a', ['t'], i))
    s.push(n.S ?? 0)
    t.push(n.task ?? 0)
  }
  same(seen.length, 60, 'every update re-emits')
  same(s, [400 + 2, ...[0, 1, 2].flatMap(() => [...Array(16).fill(2), 2 + 2]), ...Array(8).fill(2)], 'S listed once in each clone on EVERY_PART, and once more on each measure of BIG_PARTS')
  same(t, [5902 + 120, ...[0, 1, 2].flatMap(() => [...Array(16).fill(120), 120 + 22]), ...Array(8).fill(120)], 'EVERY_PART kept from settle 2; the measure of BIG_PARTS stops in the tasks')
})

// A measure lists none of the arrays it put off: its answer is not used, so
// it needs no listing (see LATER), and a listing costs about 100 ns an index. Here an
// array of 60000 numbers sits next to 60 linked tasks, and no update changes
// the fold. Settle 1 walks BIG_PARTS, which lists the array in both clones,
// and measures EVERY_PART, which lists nothing; every later settle lists the
// new clone's (the published one has no named key), and the measure of
// BIG_PARTS on settle 1026 lists nothing either.
test('reduce 3-arg: a measure lists none of the arrays it put off', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const fold = { big: nums(60000), tasks: linked(60) }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const mark = (o: object) => (Array.isArray(o) && o.length === 60000 ? 'big' : isTask(o))
  const b: number[] = []
  const t: number[] = []
  for (let i = 1; i <= 1030; i++) {
    const n = listings(mark, () => src.write('a', ['t'], i))
    b.push(n.big ?? 0)
    t.push(n.task ?? 0)
  }
  same(seen.length, 0, 'the same fold: silent')
  same(b, [2, ...Array(1029).fill(1)], 'the array listed in both clones on settle 1, then in the new one, and never by a measure')
  same([t[0], t[1025]], [5902 + 120, 120 + 18], 'settle 1 measures EVERY_PART, settle 1026 BIG_PARTS')
})

// A measure of BIG_PARTS counts, for a part it meets again, the values that
// comparing it again would count too, so a part whose repeats take it past
// NOTE_AT is noted, as BIG_PARTS notes it, and meeting it again is a hit.
// Here 60 linked tasks give way, on settle 3, to 2000 rows that share one
// array P of three paths to one array of 100 numbers. BIG_PARTS compares that
// array three times in P (303 values), so it notes P, and the first row and
// the rows' array, which hold it, and meets P again on each other row: 2012
// by count (2006 pairs and 3 noted), against EVERY_PART's 6010 (2004 pairs
// and 2003 noted). So the measure on settle 1026 takes BIG_PARTS, which then
// writes those 3 notes on each settle: 6 writes. That measure met P again
// and counted more than 4096 values, so the next measure waits 1024 first
// walks. With P's repeats uncounted, P would count 103 values and stay
// unnoted, and the measure would add its 4 pairs on each other row, about
// 10000 in all: EVERY_PART kept. With meeting P again not counted as a hit,
// settle 1027 would measure EVERY_PART again.
test('reduce 3-arg: a measure of BIG_PARTS counts the values of a part it meets again, so it notes what BIG_PARTS notes', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const part = nums(100)
  const P = [part, part, part]
  let fold: unknown = linked(60)
  const rows = { rows: nums(2000).map((i) => ({ id: i, p: P })) }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const set = Map.prototype.set
  let writes = 0
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (typeof k === 'object') writes++
    return set.call(this, k, v)
  }
  const noted: number[] = []
  try {
    for (let i = 1; i <= 1030; i++) {
      if (i === 3) fold = rows
      writes = 0
      src.write('a', ['t'], i)
      noted.push(writes)
    }
  } finally {
    Map.prototype.set = set
  }
  same(seen.length, 1, 'the change of shape re-emits, the rest is silent')
  same(noted.slice(3, 1025), Array(1022).fill(4006), 'settles 4 to 1025, on EVERY_PART: the rows, P, the array and the rows\' array noted')
  same(noted.slice(1025), [4006 + 6006, 6, 6, 6, 6], 'the measure on settle 1026 finds BIG_PARTS cheaper: kept, and the next measure waits')
})

// A measure of BIG_PARTS that meets a part again adds what comparing it
// again would count, but BIG_PARTS would compare it at that depth, and give
// up below DEEP (100) levels. So the measure keeps, for each part, how many
// levels below it the deepest object it met sits, and stops where BIG_PARTS
// would give up: the road kept stays. Here 60 linked tasks give way, on
// settle 3, to a chain C of 60 one-slot arrays (the last one empty, 59 levels
// below the first) at depth 1, the same chain again below k plain objects,
// and 100 rows that share nothing. With k = 40, C's second copy starts at
// depth 41 and its last array sits at depth 100: BIG_PARTS walks it, the
// measure on settle 1026 finds BIG_PARTS cheaper, and it is kept (it notes
// one pair, the rows' array). With k = 41 it would sit at 101: BIG_PARTS
// gives up there, so the measure stops and EVERY_PART is kept. With the
// depth not kept, the reduce would take BIG_PARTS there, give up on the next
// settle, and run the noted walk.
test('reduce 3-arg: a measure of BIG_PARTS stops where BIG_PARTS would give up by depth in a part it meets again', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const writesPerSettle = (k: number): number[] => {
    let C: any = []
    for (let i = 0; i < 59; i++) C = [C]
    let nest: any = C
    for (let i = 0; i < k; i++) nest = { x: nest }
    let fold: unknown = linked(60)
    const chain = { a: C, deep: nest, rows: nums(100).map((i) => ({ id: i, n: i })) }
    const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
    const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
    const set = Map.prototype.set
    let writes = 0
    Map.prototype.set = function (this: Map<unknown, unknown>, key: unknown, v: unknown) {
      if (typeof key === 'object') writes++
      return set.call(this, key, v)
    }
    const out: number[] = []
    try {
      for (let i = 1; i <= 1030; i++) {
        if (i === 3) fold = chain
        writes = 0
        src.write('a', ['t'], i)
        out.push(writes)
      }
    } finally {
      Map.prototype.set = set
    }
    same(seen.length, 1, 'the change of shape re-emits, the rest is silent')
    return out.slice(1025)
  }
  same(writesPerSettle(40), [400 + 599, 2, 2, 2, 2], 'k = 40: BIG_PARTS walks the chain to depth 100, cheaper: kept')
  same(writesPerSettle(41), [402 + 177, 402, 402, 402, 402], 'k = 41: BIG_PARTS would give up at depth 101: the measure stops, EVERY_PART kept')
})

// A measure of BIG_PARTS weighs the parts it notes as BIG_PARTS does: NOTE_W
// each. Here 60 linked tasks give way, on settle 3, to 4 rows that share one
// array Q of 10 objects { a }, next to an array of 300 numbers. EVERY_PART
// compares Q once and notes everything: 52 by count (18 pairs and 17 noted,
// 34 writes a settle). BIG_PARTS compares Q on each row and notes only the
// array of 300 numbers: 53 (51 pairs and 1 noted). So the measure on settle
// 1026 keeps EVERY_PART. With that note weighing nothing, BIG_PARTS would
// seem to cost 51, and the reduce would take it.
test('reduce 3-arg: a measure of BIG_PARTS weighs each part it notes as BIG_PARTS does', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const Q = nums(10).map((i) => ({ a: i }))
  let fold: unknown = linked(60)
  const next = { rows: nums(4).map((i) => ({ id: i, q: Q })), big: nums(300) }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const set = Map.prototype.set
  let writes = 0
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (typeof k === 'object') writes++
    return set.call(this, k, v)
  }
  const noted: number[] = []
  try {
    for (let i = 1; i <= 1030; i++) {
      if (i === 3) fold = next
      writes = 0
      src.write('a', ['t'], i)
      noted.push(writes)
    }
  } finally {
    Map.prototype.set = set
  }
  same(seen.length, 1, 'the change of shape re-emits, the rest is silent')
  same(noted.slice(1024), [34, 34 + 50, 34, 34, 34, 34], 'the measure on settle 1026 finds BIG_PARTS dearer: EVERY_PART kept')
})

// A measure of BIG_PARTS stops where EVERY_PART stops: at a part met with
// another partner than before, where the clones share it differently. The
// walk kept stopped there too, so the two roads are measured up to the same
// place, as at any change (see the test above on the first change). Here 60
// linked tasks give way, on settle 3, to 500 rows that share nothing, two
// paths t1 and t2 to one small object T, and 100 paths to one array of 20
// objects. Settle 1026 gives t2 an equal copy of T (an emit on EVERY_PART).
// Up to t2, BIG_PARTS costs less (EVERY_PART notes each row), so the reduce
// takes it; its walks never meet a noted part again, so it keeps it, as a
// fold that started there would (BIG_PARTS compares the array of 20 objects
// on each path, as before this lane). Comparing t2 by its paths, as
// BIG_PARTS would, the measure walked on and counted the 100 paths too,
// against EVERY_PART's count up to t2: EVERY_PART kept.
test('reduce 3-arg: a measure of BIG_PARTS stops where EVERY_PART stops, at a part shared differently', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const T = { tag: 'x' }
  const objects = nums(20).map((i) => ({ a: i, b: i }))
  let fold: unknown = linked(60)
  const next: any = { rows: nums(500).map((i) => ({ id: i, n: i })), t1: T, t2: T, paths: nums(100).map(() => objects) }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const set = Map.prototype.set
  let writes = 0
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (typeof k === 'object') writes++
    return set.call(this, k, v)
  }
  const noted: number[] = []
  try {
    for (let i = 1; i <= 1060; i++) {
      if (i === 3) fold = next
      if (i === 1026) next.t2 = { tag: 'x' }
      writes = 0
      src.write('a', ['t'], i)
      noted.push(writes)
    }
  } finally {
    Map.prototype.set = set
  }
  same(seen.length, 2, 'the change of shape and the split re-emit, the rest is silent')
  same(noted.slice(3, 1025), Array(1022).fill(1048), 'settles 4 to 1025, on EVERY_PART')
  same(noted.slice(1025), [2509, ...Array(34).fill(4)], 'settle 1026 measures both roads up to t2: BIG_PARTS cheaper, kept')
})

// The mirror of the test above: a MERGE. t1 and t2 start as two equal copies
// of T; settle 1026 gives t2 the very object t1 holds, so the new clone has
// one object on two paths where the published one had two. That goes through
// metAgain's miss branch (a new `a` whose `b` is noted with another partner),
// where the split went through its memo branch. The measure must stop there
// too: BIG_PARTS cheaper up to t2, taken, 4 writes a settle after. A measure
// that walks on (the miss branch's stop dropped) keeps EVERY_PART at 1050.
// (The seventh skeptic's probe a6, added at the merge.)
test('reduce 3-arg: a measure of BIG_PARTS stops where EVERY_PART stops, at a part shared differently: the merge', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const T = { tag: 'x' }
  const objects = nums(20).map((i) => ({ a: i, b: i }))
  let fold: unknown = linked(60)
  const next: any = { rows: nums(500).map((i) => ({ id: i, n: i })), t1: T, t2: { tag: 'x' }, paths: nums(100).map(() => objects) }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const set = Map.prototype.set
  let writes = 0
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (typeof k === 'object') writes++
    return set.call(this, k, v)
  }
  const noted: number[] = []
  try {
    for (let i = 1; i <= 1060; i++) {
      if (i === 3) fold = next
      if (i === 1026) next.t2 = next.t1
      writes = 0
      src.write('a', ['t'], i)
      noted.push(writes)
    }
  } finally {
    Map.prototype.set = set
  }
  same(seen.length, 2, 'the change of shape and the merge re-emit, the rest is silent')
  same(noted.slice(3, 1025), Array(1022).fill(1050), 'settles 4 to 1025, on EVERY_PART (t1 and t2 each noted)')
  same(noted.slice(1025), [2509, ...Array(34).fill(4)], 'settle 1026 measures both roads up to t2: BIG_PARTS cheaper, kept')
})

// A measure of BIG_PARTS stops where BIG_PARTS would give up by depth, also
// when the depth below a part it meets again comes through a part it met
// again inside it (a memo hit) or through a part BIG_PARTS notes (a hit on a
// big part). Here 60 linked tasks give way, on settle 3, to 500 rows that
// share nothing (BIG_PARTS cheaper by count) and one small part P met again
// at depth 99 or 100: P = { q: Q } with Q = [[1]] met inside it (height 2,
// through the memo), or P = { b: B } with B an array of 300 numbers (height
// 1, through a hit). Either way P's height carries BIG_PARTS past DEEP, so
// the measure on settle 1026 says BIG_PARTS gives up: EVERY_PART kept, 1204
// writes a settle before and after. A measure that forgets the height below
// a hit takes BIG_PARTS, whose next walk gives up, and the noted walk follows
// at about 200 writes a settle. (The seventh skeptic's probe a3, added at the
// merge.)
test('reduce 3-arg: a measure of BIG_PARTS keeps the height below a part met again through a memo hit or a big part', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const nest = (v: unknown, k: number) => { for (let i = 0; i < k; i++) v = { x: v }; return v }
  const run = (next: unknown): number[] => {
    let fold: unknown = linked(60)
    const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
    const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
    const set = Map.prototype.set
    let writes = 0
    Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
      if (typeof k === 'object') writes++
      return set.call(this, k, v)
    }
    const w: number[] = []
    try {
      for (let i = 1; i <= 1060; i++) {
        if (i === 3) fold = next
        writes = 0
        src.write('a', ['t'], i)
        w.push(writes)
      }
    } finally {
      Map.prototype.set = set
    }
    same(seen.length, 1, 'the change of shape re-emits, the rest is silent')
    return w
  }
  const Q = [[1]]
  const P1 = { q: Q }
  const memo = run({ q: Q, p: P1, rows: nums(500).map((i) => ({ id: i, n: i })), deep: nest(P1, 98) })
  same(memo.slice(1023, 1027), [1204, 1204, 2715, 1204], 'memo hit: the measure on settle 1026 sees BIG_PARTS give up by depth: EVERY_PART kept')
  same([...new Set(memo.slice(1026))], [1204], 'and every settle after stays on EVERY_PART')
  const B = nums(300)
  const P2 = { b: B }
  const hit = run({ b: B, p: P2, rows: nums(500).map((i) => ({ id: i, n: i })), deep: nest(P2, 99) })
  same(hit.slice(1023, 1027), [1204, 1204, 2711, 1204], 'big-part hit: the measure on settle 1026 sees BIG_PARTS give up by depth: EVERY_PART kept')
  same([...new Set(hit.slice(1026))], [1204], 'and every settle after stays on EVERY_PART')
})

// A measure's hits are BIG_PARTS's own: a part it keeps in memo, met again,
// is no hit, since BIG_PARTS would compare it again. Here 60 linked tasks give
// way, on settle 3, to 2000 rows that share nothing and 100 paths to one
// typed array of 200 numbers. The measure on settle 1026 finds BIG_PARTS
// cheaper (EVERY_PART notes each row) and takes it. That measure met no part
// BIG_PARTS notes again (the typed array counts 200 values, so BIG_PARTS
// compares it on each path), so the next measure does not wait (see the test
// on an early change). On settle 1030 the fold gains two paths to one array
// of 300 numbers (an emit), so the walk on BIG_PARTS on settle 1031 meets a
// noted part again, and measures EVERY_PART at once (which stops, dearer).
// Were each typed array met again a hit, the reduce would wait 1024 first
// walks. (Round 6's cap by values kept this fold on EVERY_PART.)
test('reduce 3-arg: a measure of BIG_PARTS counts no hit for a part it would compare again', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const typed = new Float64Array(200)
  const X = nums(300)
  let fold: unknown = linked(60)
  const next: any = { rows: nums(2000).map((i) => ({ id: i, n: i })), paths: nums(100).map(() => typed) }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const set = Map.prototype.set
  let writes = 0
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (typeof k === 'object') writes++
    return set.call(this, k, v)
  }
  const noted: number[] = []
  try {
    for (let i = 1; i <= 1040; i++) {
      if (i === 3) fold = next
      if (i === 1030) next.bigs = [X, X]
      writes = 0
      src.write('a', ['t'], i)
      noted.push(writes)
    }
  } finally {
    Map.prototype.set = set
  }
  same(seen.length, 2, 'the change of shape and the new paths re-emit, the rest is silent')
  same(noted.slice(1024, 1032), [4006, 4006 + 6007, 4, 4, 4, 0, 8 + 1408, 8], 'settle 1026: BIG_PARTS kept; settle 1031 measures EVERY_PART at once')
})

// Measures that land on updates that change the fold decide the road too.
// Here every 5th update from settle 2 changes the last of 60 linked tasks.
// Round 4's rule tried EVERY_PART in place of BIG_PARTS on settle 2, found a
// change, and could not weigh it, so it kept BIG_PARTS for the next 1024 first
// walks, and since 5 divides 1025 every later try landed on a change too:
// BIG_PARTS for good, 3 to 10 times the code before this lane. Here settle 1
// measures EVERY_PART and the reduce keeps it: only settle 1 walks BIG_PARTS
// over the whole fold.
test('reduce 3-arg: measures that land on updates that change the fold do not keep the dearer road', () => {
  const m = linked(60)
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => m, (o: any) => o, () => m))
  const listed: number[] = []
  for (let i = 1; i <= 1100; i++) {
    if (i % 5 === 2) m.get('t59').done = i
    listed.push(listings(isTask, () => src.write('a', ['t'], i)).task ?? 0)
  }
  same(seen.length, 220, 'every 5th update re-emits')
  same(listed.flatMap((n, i) => (n > 1000 ? [i + 1] : [])), [1], 'only settle 1 walks BIG_PARTS over the whole fold')
})

// An early change on a measure of BIG_PARTS: up to t3, BIG_PARTS costs less
// than EVERY_PART's notes, so the reduce goes to BIG_PARTS (each walk lists
// t0 to t3 once in each clone up to there, see AGAIN). That walk did not
// count more than 4096 values and meet a noted object again, which says
// nothing of the rest of the fold, so the next measure does not wait: the
// next walk on BIG_PARTS that does (settle 1027, which changes nothing)
// measures EVERY_PART at once, and it is kept again. With a wait of 16, the
// tasks would walk BIG_PARTS on settles 1027 to 1043.
test('reduce 3-arg: a measure that went to BIG_PARTS on an early change measures again at the next walk worth it', () => {
  const m = linked(60)
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  nexts(reduce(src, () => m, (o: any) => o, () => m))
  const listed: number[] = []
  for (let i = 1; i <= 1100; i++) {
    if (i === 1026) m.get('t3').done = 1
    listed.push(listings(isTask, () => src.write('a', ['t'], i)).task ?? 0)
  }
  same(listed.slice(1024, 1029), [120, 8 + 8, 5902 + 120, 120, 120], 'settle 1026: BIG_PARTS cheaper up to t3; settle 1027: BIG_PARTS, then EVERY_PART measured and kept')
  same(listed.flatMap((n, i) => (n > 1000 ? [i + 1] : [])), [1, 1027], 'BIG_PARTS over the whole fold only on settles 1 and 1027')
})

// The same, where the measure's walk on BIG_PARTS met a noted part again
// before the change: a walk is worth measuring EVERY_PART against only when
// it has both met a noted part again and counted more than 4096 values
// (TRY_FROM). Here one array of 300 numbers sits on two paths (p and q,
// noted on either road, and met again at q), then 100 rows that share
// nothing, then 60 linked tasks. Settle 1026 changes the last row: up to it
// BIG_PARTS costs less (EVERY_PART notes each row), and its walk met p again
// but counted 605 values, not more than 4096, so it says nothing of the rest
// of the fold: settle 1027 walks BIG_PARTS over the whole fold, measures
// EVERY_PART and keeps it. Were meeting a noted part again enough, BIG_PARTS
// would stay 16 first walks more.
test('reduce 3-arg: a measure that went to BIG_PARTS by a walk that met a noted part again but counted 4096 values or fewer measures again at the next walk worth it', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const p = nums(300)
  const fold: any = { p, q: p, rows: nums(100).map((i) => ({ id: i, n: 0 })), tasks: linked(60), v: 0 }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const listed: number[] = []
  for (let i = 1; i <= 1100; i++) {
    if (i === 1026) fold.rows[99].n = 1
    listed.push(listings(isTask, () => src.write('a', ['t'], i)).task ?? 0)
  }
  same(seen.length, 1, 'the change on settle 1026 re-emits')
  same(listed.slice(1024, 1029), [120, 0, 5902 + 120, 120, 120], 'settle 1026: BIG_PARTS cheaper up to the last row; settle 1027: BIG_PARTS, then EVERY_PART measured and kept')
  same(listed.flatMap((n, i) => (n > 1000 ? [i + 1] : [])), [1, 1027], 'BIG_PARTS over the whole fold only on settles 1 and 1027')
})

// On EVERY_PART the first walk notes small parts too, so a change in which
// small parts are shared, with no change in what any path reads, re-emits
// there; on BIG_PARTS it is silent (see the small fold above, compared by its
// paths). Both are allowed: the cut-off may emit an unchanged fold. Here two
// of 60 linked tasks share one { tag } object, and then get equal copies.
test('reduce 3-arg: on EVERY_PART a change only in which small parts are shared re-emits', () => {
  const m = linked(60)
  const tag = { tag: 'x' }
  m.get('t10').tag = tag
  m.get('t20').tag = tag
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const acc = reduce(src, () => m, (o: any) => o, () => m)
  const seen = nexts(acc)
  src.write('a', ['t'], 1) // BIG_PARTS, then the measure of EVERY_PART: kept
  src.write('a', ['t'], 2) // EVERY_PART
  same(seen.length, 0, 'the same tasks: silent')
  m.get('t20').tag = { tag: 'x' } // an equal copy: only the sharing changes
  src.write('a', ['t'], 3)
  same(seen.length, 1, 'the split re-emits on EVERY_PART')
  const v = acc.value() as Map<string, any>
  ok(v.get('t10').tag !== v.get('t20').tag, 'value() shows the copies')
})

// A first walk that gives up sends the reduce back to BIG_PARTS (see ROADS),
// as V4-73's memory starts: the noted walk for the next 16 settles, and the
// retry after them is on BIG_PARTS, which then measures EVERY_PART again.
// Here bulk, a typed array of 1000001 bytes, joins 60 linked tasks on settle
// 3 (an emit), the first walk on EVERY_PART gives up on it on settle 4, and
// bulk leaves on settle 5 (an emit). The noted walk runs on settles 5 to 20,
// the retry on settle 21 is on BIG_PARTS and measures EVERY_PART, which is
// kept. A road kept through the give-up would retry on EVERY_PART on settle
// 21, and list the tasks 120 times there.
test('reduce 3-arg: a first walk that gives up sends the reduce back to BIG_PARTS', () => {
  const bulk = new Uint8Array(1_000_001)
  const fold: any = { tasks: linked(60) }
  const src = new SourceNode<any>(new Runtime(), { a: { t: 0 } })
  const seen = nexts(reduce(src, () => fold, (o: any) => o, () => fold))
  const listed: number[] = []
  for (let i = 1; i <= 23; i++) {
    if (i === 3) fold.bulk = bulk
    if (i === 5) delete fold.bulk
    listed.push(listings(isTask, () => src.write('a', ['t'], i)).task ?? 0)
  }
  same(seen.length, 2, 'bulk comes and goes: two emits')
  same(listed.flatMap((n, i) => (n > 1000 ? [i + 1] : [])), [1, 21], 'on BIG_PARTS: the first settle, and the retry after the give-up on settle 4 and the 16 noted walks after it')
  same(listed.slice(21), [120, 120], 'then EVERY_PART, measured on settle 21 and kept')
})

// A reduce remembers a first walk that gave up: the next 16 settles start
// with the noted walk, and the one after them tries the first walk again. The
// noted walk compares the fold as a graph, so here it shows. The fold is past
// the budget once, then small, under it: x and y share one object that holds
// an object that holds an object (so the noted walk notes it), and every
// write after that only splits it into two equal ones or merges them again, a
// change only in its sharing. The noted walk emits each of those; the first
// walk, which compares paths, emits none. So after the give-up (settle 1) and
// the write that makes the fold small (settle 2), the 15 splits and merges of
// settles 3 to 17 re-emit, and from settle 18 on (the first walk tried again,
// and it ended) they are silent. Then the fold grows past the budget again
// and gives up again: once a first walk has ended, the wait starts again at
// 16, so the same 15 re-emit, not 31. A fold that never gave up starts with
// the first walk on every settle: the same splits and merges are silent from
// the start.
test('reduce 3-arg: a fold whose first walk gave up starts with the noted walk for 16 settles, then tries the first walk again', () => {
  const bulk = new Uint8Array(1_000_001)
  const build = (r: any) => {
    const c = { n: 1, kid: { m: [1] } }
    const top: any = { x: c, y: r.share ? c : { n: 1, kid: { m: [1] } } }
    if (r.big) top.bulk = bulk // 1000001 counted values: the first walk gives up as it enters it
    return top
  }
  for (const big of [true, false]) {
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { big, share: true } })
    const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ big, share: true }))
    const seen = nexts(acc)
    const emits: number[] = []
    const write = (k: string, v: unknown) => {
      const n = seen.length
      src.write('a', [k], v)
      emits.push(seen.length - n)
    }
    const phase = () => {
      const from = emits.length
      write('tag', emits.length) // settle 1: the same value
      write('big', false) // settle 2: small now (re-emits when it was big)
      for (let i = 3; i <= 40; i++) write('share', i % 2 === 0) // settles 3 to 40: split, merge, ...
      return emits.slice(from)
    }
    if (big) {
      const once = [0, 1, ...Array(15).fill(1), ...Array(23).fill(0)]
      same(phase(), once, 'gave up: the noted walk for 16 settles')
      write('big', true) // past the budget again: re-emits
      same(emits.at(-1), 1)
      same(phase(), once, 'gave up again after a first walk ended: the noted walk for 16 settles again')
    } else same(phase(), Array(40).fill(0), 'never gave up: the first walk on every settle')
  }
})

// A fold that keeps giving up, here one that links to itself, tries the first
// walk again after 16 settles, then after 32, 64 and so on, up to 1024, and
// stays there. By count: the first walk lists the ring's keys twice for each
// level it goes round it, 202 times before it gives up 100 levels down, and
// the noted walk 3 times. So a settle that tried the first walk lists them
// more than 10 times: settle 1, then settles 18, 51, 116, 245, 502, 1015,
// 2040 and 3065. A memory that never tried again, or that did not double, or
// that kept doubling past 1024, fails here.
test('reduce 3-arg: a fold whose first walk keeps giving up tries it again after 16, 32, ... settles, up to 1024', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 0 } })
  const ring = (r: any) => {
    const top: any = { n: r.n }
    top.self = top
    return top
  }
  const seen = nexts(reduce(src, (_o: any, r: any) => ring(r), (o: any) => o, () => ring({ n: 0 })))
  const keys = Object.keys
  let n = 0
  const tried: number[] = []
  const counts = new Set<number>()
  Object.keys = function (o: any) {
    if (typeof o === 'object' && o !== null && Object.hasOwn(o, 'self')) n++
    return keys(o)
  } as typeof Object.keys
  try {
    for (let i = 1; i <= 3100; i++) {
      n = 0
      src.write('a', ['tag'], i) // a field the fold does not read
      counts.add(n)
      if (n > 10) tried.push(i)
    }
  } finally {
    Object.keys = keys
  }
  same(seen.length, 0, 'the same ring: silent')
  same([...counts].sort((x, y) => x - y), [3, 205], 'the noted walk alone, or the first walk and then the noted one')
  same(tried, [1, 18, 51, 116, 245, 502, 1015, 2040, 3065])
})

// A first walk that ends starts the wait again from 16, whether it ends by
// saying the same or by finding a change, and whatever the wait was. Here the
// ring's n comes first, so on a retry that writes n, the first walk finds the
// change in n at once, before it goes round the ring: it ends, and it lists
// the ring's keys twice. The next settle changes nothing, so its first walk
// gives up again: that is a first give-up, so it waits 16 settles.
// - n changes on settle 18, the first retry (the wait was 16). Settle 19
//   gives up, and the next retries are settles 36 and 69. A memory that
//   started the wait again only when a first walk said the same would wait
//   32, with the next retry on settle 52.
// - n changes on settle 116, the fourth retry (the wait was 64: retries on
//   1, 18, 51 and 116). Settle 117 gives up, and the next retries are 134
//   and 167. A memory that halved the wait instead of starting it again would
//   wait 64 (16 halved is 8, which the next give-up doubles back to 16, so
//   the first case cannot tell), with the next retry on settle 182.
// - n changes on settle 2040, the seventh retry (the wait was 1024, the cap:
//   retries on 1, 18, 51, 116, 245, 502, 1015 and 2040). Settle 2041 gives
//   up, and the next retries are 2058 and 2091. A memory that started the
//   wait again only from a small wait (`if (walks.wait <= 64)`) would keep
//   1024, with the next retry on settle 3066.
test('reduce 3-arg: a first walk that ends by finding a change starts the wait again from 16', () => {
  const retries = (change: number, settles: number) => {
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 0 } })
    const ring = (r: any) => {
      const top: any = { n: r.n }
      top.self = top
      return top
    }
    const seen = nexts(reduce(src, (_o: any, r: any) => ring(r), (o: any) => o, () => ring({ n: 0 })))
    const keys = Object.keys
    let n = 0
    const tried: number[] = []
    const listed: number[] = []
    Object.keys = function (o: any) {
      if (typeof o === 'object' && o !== null && Object.hasOwn(o, 'self')) n++
      return keys(o)
    } as typeof Object.keys
    try {
      for (let i = 1; i <= settles; i++) {
        n = 0
        if (i === change) src.write('a', ['n'], 1) // the retry finds a change
        else src.write('a', ['tag'], i) // a field the fold does not read
        listed.push(n)
        if (n > 10) tried.push(i)
      }
    } finally {
      Object.keys = keys
    }
    same(seen.length, 1, 'the change in n re-emits, and the same ring is silent')
    same(listed[change - 1], 2, `settle ${change} tried the first walk, and it ended at n`)
    return tried
  }
  same(retries(18, 70), [1, 19, 36, 69], 'from a wait of 16: a give-up after a first walk that ended waits 16, then 32')
  same(retries(116, 200), [1, 18, 51, 117, 134, 167], 'from a wait of 64: a give-up after a first walk that ended waits 16, then 32')
  same(retries(2040, 2100), [1, 18, 51, 116, 245, 502, 1015, 2041, 2058, 2091], 'from the cap of 1024: a give-up after a first walk that ended waits 16, then 32')
})

// The second walk pairs each object of one clone with one object of the
// other. Here x and y share one object, then y gets its own: first with the
// same contents, so only the sharing changes, then with other contents. Then
// they share one again. A note of pairs alone would call the first split the
// same, and a note of the first clone's objects alone would also miss the
// merge. A cyclic fold is compared as a graph, so each of these re-emits.
// The shared object holds an object that holds an object, so the walk notes
// it (it does not note a small one: see the test after the next).
test('reduce 3-arg: on a cyclic accumulator, a shared object that splits in two, or two that merge, re-emit', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { share: true, n: 1 } })
  const acc = reduce(
    src,
    (o: any, r: any) => {
      o.y = r.share ? o.x : { n: r.n, kid: { m: [1] } }
      return o
    },
    (o: any) => o,
    () => {
      const o: any = {}
      o.self = o // first, so the first walk meets the cycle before x and y
      o.x = { n: 1, kid: { m: [1] } }
      return o
    },
  )
  const seen = nexts(acc)
  const now = () => acc.value() as any
  ok(now().x === now().y, 'x and y share one object')
  src.write('a', ['tag'], 'p')
  same(seen.length, 0, 'the same value: silent')

  src.write('a', ['share'], false) // y is its own copy now: only the sharing changed
  same(seen.length, 1, 're-emits')
  ok(now().x !== now().y)
  same([now().x.n, now().y.n], [1, 1])

  src.write('a', ['tag'], 'q')
  same(seen.length, 1, 'the same value: silent')

  src.write('a', ['n'], 2) // y is { n: 2 } now
  same(seen.length, 2, 're-emits')
  same([now().x.n, now().y.n], [1, 2])

  src.write('a', ['share'], true) // x and y share one object again
  same(seen.length, 3, 're-emits')
  ok(now().x === now().y)
})

// The same, with the shared object above the cycle, not on it. The second
// walk notes objects from the top, so it pairs x and y's objects before it
// goes round the ring. A second walk that noted only the objects more than
// DEEP levels down would meet them once each, by their paths, and miss it.
test('reduce 3-arg: a cyclic accumulator whose shared object sits above the cycle re-emits when it splits or merges', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { share: true } })
  const build = (r: any) => {
    const ring: any = { seat: 1 }
    ring.next = ring
    const c = { n: 1, kid: { m: [1] } }
    return { x: c, y: r.share ? c : { n: 1, kid: { m: [1] } }, ring }
  }
  const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ share: true }))
  const seen = nexts(acc)
  const now = () => acc.value() as any
  src.write('a', ['tag'], 'p')
  same(seen.length, 0, 'the same value: silent')

  src.write('a', ['share'], false) // y gets its own copy: only the sharing changed
  same(seen.length, 1, 're-emits')
  ok(now().x !== now().y)

  src.write('a', ['tag'], 'q')
  same(seen.length, 1, 'the same value: silent')

  src.write('a', ['share'], true) // x and y share one object again
  same(seen.length, 2, 're-emits')
  ok(now().x === now().y)
})

// The second walk does not note a small object: an array, a plain object, a
// Map, a Set, a typed array or a String object of 16 values or fewer (a
// String object's characters count, though it compares in one string
// compare), at most one of them an object, and that one flat (16 values or
// fewer, none of them an object), or a Date. Noting a million small objects
// cost 10 to 20 times what comparing them cost. So on a fold compared as a
// graph, a change only in which small objects it shares is silent, as on a
// fold compared by its paths. One value more, here or in the object it holds,
// a second object (even the same one again, or a Date), or an object that
// holds an object, and the walk notes the object, so the same split re-emits.
// A Map's entry counts once, though its key and its value may each be an
// object. Each limit is pinned at the top and one level down, for each kind.
// The fold links to itself first, so the first walk gives up and the second one
// compares it. The last cases are a fold past the budget instead, with no
// cycle.
test('reduce 3-arg: a fold compared as a graph does not see which small objects it shares', () => {
  const FLAT = 16
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const keyed = (n: number) => Object.fromEntries(nums(n).map((i) => ['k' + i, i]))
  const bulk = new Uint8Array(1_000_001)
  const cyclic = (top: any) => {
    top.self = top
    return top
  }
  const past = (top: any) => ({ bulk, ...top }) // 1000001 counted: the first walk gives up as it enters bulk
  const cases: [string, () => unknown, number, (top: any) => any][] = [
    ['an array of 16 numbers', () => nums(FLAT), 0, cyclic],
    ['an array of 17 numbers', () => nums(FLAT + 1), 1, cyclic],
    ['an object of 16 keys', () => keyed(FLAT), 0, cyclic],
    ['an object of 17 keys', () => keyed(FLAT + 1), 1, cyclic],
    ['a Map of 16 entries', () => new Map(nums(FLAT).map((i) => [i, i])), 0, cyclic],
    ['a Map of 17 entries', () => new Map(nums(FLAT + 1).map((i) => [i, i])), 1, cyclic],
    ['a Set of 16 members', () => new Set(nums(FLAT)), 0, cyclic],
    ['a Set of 17 members', () => new Set(nums(FLAT + 1)), 1, cyclic],
    ['a typed array of 16 items', () => new Float64Array(FLAT), 0, cyclic],
    ['a typed array of 17 items', () => new Float64Array(FLAT + 1), 1, cyclic],
    ['a Date', () => new Date(5), 0, cyclic],
    ['an object that holds a flat object', () => ({ n: 1, kid: {} }), 0, cyclic],
    ['an array that holds a flat array', () => [1, [2]], 0, cyclic],
    ['a Map whose value is a flat object', () => new Map([['a', { n: 1 }]]), 0, cyclic],
    ['a Map whose key is a flat object', () => new Map([[{ k: 1 }, 1]]), 0, cyclic],
    ['a Set whose member is a flat object', () => new Set([{ n: 1 }]), 0, cyclic],
    ['an object of 16 keys, one of them a flat object', () => ({ ...keyed(FLAT - 1), kid: { i: 1 } }), 0, cyclic],
    ['an object of 17 keys, one of them a flat object', () => ({ ...keyed(FLAT), kid: { i: 1 } }), 1, cyclic],
    ['an object that holds two flat objects', () => ({ a: { i: 1 }, b: { i: 2 } }), 1, cyclic],
    ['an object that holds one flat object twice', () => { const k = { i: 1 }; return { a: k, b: k } }, 1, cyclic],
    ['an object that holds a Date and a flat array', () => ({ at: new Date(5), tags: [1] }), 1, cyclic],
    ['an object of 16 flat objects', () => Object.fromEntries(nums(FLAT).map((i) => ['k' + i, { i }])), 1, cyclic],
    ['an array of 16 slots, one of them a flat array', () => [...nums(FLAT - 1), [1]], 0, cyclic],
    ['an array of 17 slots, one of them a flat array', () => [...nums(FLAT), [1]], 1, cyclic],
    ['an array that holds two flat arrays', () => [[1], [2]], 1, cyclic],
    ['a Map of 16 entries, one value a flat object', () => new Map<any, any>([...nums(FLAT - 1).map((i) => [i, i]), ['kid', { i: 1 }]]), 0, cyclic],
    ['a Map of 17 entries, one value a flat object', () => new Map<any, any>([...nums(FLAT).map((i) => [i, i]), ['kid', { i: 1 }]]), 1, cyclic],
    ['a Map whose one key and its value are flat objects', () => new Map([[{ k: 1 }, { v: 1 }]]), 1, cyclic],
    ['a Map of two entries whose keys are flat objects', () => new Map([[{ k: 1 }, 1], [{ k: 2 }, 2]]), 1, cyclic],
    ['a Set of two flat objects', () => new Set([{ n: 1 }, { n: 2 }]), 1, cyclic],
    ['an object that holds a String object of 16 characters', () => ({ kid: new String('x'.repeat(FLAT)) }), 0, cyclic],
    ['an object that holds a String object of 17 characters', () => ({ kid: new String('x'.repeat(FLAT + 1)) }), 1, cyclic],
    ['a String object of 16 characters', () => new String('x'.repeat(FLAT)), 0, cyclic],
    ['a String object of 1000 characters', () => new String('x'.repeat(1000)), 1, cyclic],
    ['an object that holds an object of 16 keys', () => ({ kid: keyed(FLAT) }), 0, cyclic],
    ['an object that holds an object of 17 keys', () => ({ kid: keyed(FLAT + 1) }), 1, cyclic],
    ['an array that holds a typed array of 16 items', () => [new Float64Array(FLAT)], 0, cyclic],
    ['an array that holds a typed array of 17 items', () => [new Float64Array(FLAT + 1)], 1, cyclic],
    ['an array that holds a Set of 17 members', () => [new Set(nums(FLAT + 1))], 1, cyclic],
    ['an object that holds an array of 16 numbers', () => ({ kid: nums(FLAT) }), 0, cyclic],
    ['an object that holds a Map of 16 entries', () => ({ kid: new Map(nums(FLAT).map((i) => [i, i])) }), 0, cyclic],
    ['an object that holds a Set of 16 members', () => ({ kid: new Set(nums(FLAT)) }), 0, cyclic],
    ['an object that holds a Date', () => ({ at: new Date(5) }), 0, cyclic],
    ['an object that holds a Map whose key is a flat object', () => ({ kid: new Map([[{ k: 1 }, 1]]) }), 1, cyclic],
    ['an object that holds an object that holds an object', () => ({ n: 1, kid: { m: {} } }), 1, cyclic],
    ['an array that holds an array that holds an array', () => [1, [[2]]], 1, cyclic],
    ['a Map whose value holds an object', () => new Map([['a', { n: [1] }]]), 1, cyclic],
    ['a Map whose key holds an object', () => new Map([[{ k: [1] }, 1]]), 1, cyclic],
    ['a Set whose member holds an object', () => new Set([{ n: [1] }]), 1, cyclic],
    ['past the budget, an object of one key', () => ({ n: 1 }), 0, past],
    ['past the budget, an object that holds a flat object', () => ({ n: 1, kid: { m: 1 } }), 0, past],
    ['past the budget, an object that holds an object that holds an object', () => ({ n: 1, kid: { m: [1] } }), 1, past],
  ]
  for (const [what, mk, emits, wrap] of cases) {
    const build = (r: any) => {
      const c = mk()
      return wrap({ x: c, y: r.share ? c : mk() })
    }
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { share: true } })
    const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ share: true }))
    const seen = nexts(acc)
    src.write('a', ['tag'], 'p') // a field the fold does not read
    same(seen.length, 0, `${what}: the same value: silent`)
    src.write('a', ['share'], false) // y gets its own copy: only the sharing changed
    same(seen.length, emits, `${what}: the split ${emits ? 're-emits' : 'is silent'}`)
  }
})

// Past the budget, the second walk notes no small object, by count. Its note
// is two Maps (one for each clone), so the number of Map.prototype.set calls
// with an object key in one unrelated settle is twice the number of pairs it
// notes (the runtime makes no such call in a settle).
// Each fold below holds bulk (a typed array of 1000001 bytes, so it is past
// the budget: the first walk gives up as it enters it, before the rows) and
// 1000 rows. The walk notes three pairs: the top object, bulk and rows. Rows
// of { a, kid: { b } }, [i, [i]] or { id, tags: ['x', 'y'] } are small, so it
// notes none of them: 6 sets. A row { a, kid: { b, kid: { c } } } holds an
// object that holds an object, so it notes each row, but not the small kid
// below it: 2006 sets. A walk that noted each object that holds an object
// (the rule before round 8's) makes 2006 sets for the first three folds, and
// 4006 for that one. A row { a: { b }, c: { d } } holds two flat objects, so
// it is not small either: 2006 sets, where round 8's rule, which let a small
// object hold up to 16 flat ones, made 6. A row that holds one DataView of 32
// bytes is small: deepEq does not walk a DataView's bytes, so it counts as
// holding none, and a walk that counted its bytes would note both the row and
// the DataView (10 sets). (Until the first walk kept a note of its own, bulk
// was 101 paths to one array of 10000 numbers, and the counts were 2 higher:
// the second walk noted that array too. The first walk now compares such a
// shared array once, so it no longer gives up on that fold.) A DataView counts as changed, so that fold re-emits
// on each settle, and the walk stops at the first one.
test('reduce 3-arg: past the budget, the second walk notes no small object, by count', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const big = new Uint8Array(1_000_001)
  const bulk = () => big
  const folds: [string, () => unknown, number][] = [
    // Under the budget the second walk does not run. The first walk notes one
    // pair, rows, whose compare counts 4000 values (more than 256: NOTE_AT).
    ['under the budget', () => ({ rows: nums(1000).map((i) => ({ a: i, kid: { b: i } })) }), 2],
    ['1000 { a, kid: { b } }', () => ({ bulk: bulk(), rows: nums(1000).map((i) => ({ a: i, kid: { b: i } })) }), 6],
    ['1000 [i, [i]]', () => ({ bulk: bulk(), rows: nums(1000).map((i) => [i, [i]]) }), 6],
    ['a Map of 1000 { id, tags }', () => ({ bulk: bulk(), rows: new Map(nums(1000).map((i) => ['r' + i, { id: i, tags: ['x', 'y'] }])) }), 6],
    ['1000 { a, kid: { b, kid: { c } } }', () => ({ bulk: bulk(), rows: nums(1000).map((i) => ({ a: i, kid: { b: i, kid: { c: i } } })) }), 2006],
    ['1000 { a: { b }, c: { d } }', () => ({ bulk: bulk(), rows: nums(1000).map((i) => ({ a: { b: i }, c: { d: i } })) }), 2006],
    ['1000 { a, kid: DataView(32) }', () => ({ bulk: bulk(), rows: nums(1000).map((i) => ({ a: i, kid: new DataView(new ArrayBuffer(32)) })) }), 6],
  ]
  const set = Map.prototype.set
  for (const [what, build, sets] of folds) {
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 1 } })
    const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
    src.write('a', ['tag'], 0) // warm
    const emits = what.includes('DataView') ? 1 : 0
    seen.length = 0
    let n = 0
    Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
      if (typeof k === 'object' && k !== null) n++
      return set.call(this, k, v)
    }
    try {
      src.write('a', ['tag'], 1) // a field the fold does not read
    } finally {
      Map.prototype.set = set
    }
    same(seen.length, emits, `${what}: ${emits ? 'a DataView counts as changed: re-emits' : 'the same value: silent'}`)
    same(n, sets, `${what}: Map.prototype.set calls with an object key`)
  }
})

// Past the budget, the second walk keeps the last pair it began to compare
// whose first object is small and holds an object, and the last whose first
// object is flat, and counts either as equal when it meets it again, so a
// fold with many paths in a row to one small object compares it once. By
// count: Map.prototype.get calls with an object key in one unrelated settle.
// The walk looks a new pair up in its note (two Maps, so two calls), but not
// a kept pair it meets again (the runtime makes no such call in a settle; under
// the budget the first walk notes rows only once it has compared them, and
// meets nothing after them: 0). Each fold holds bulk (as above, past the budget) and
// rows, an array of 1000 paths to one object: the top object, bulk and rows
// take 6 calls. One small object, { a, kid: { b } }, takes two more, and so
// does its kid: 10. A walk that kept no pair looks both up on each path:
// 4006. The same for a small array, Map or Set. One flat object, { a } or
// [1, 2]: 8, or 2006. Two small objects in turn are compared in full on each
// path, since the pair the walk keeps is always the other one: 4006. Rows
// that each hold one flat kid: each row is looked up, and the kid once: 2008,
// or 4006. One { a: { x }, b: { y } } holds two objects, so it is not small:
// the walk notes it, and looks it up on each path (2000), and its two flat
// kids once each (4): 2010. Round 8's rule let it be small and kept it: 12.
// Two of them in turn: each is looked up on each path, and each kid once:
// 2014 (round 8's rule compared both in full on each path: 6006).
// Paths that alternate between one flat object and one Map of 17 entries,
// which the walk notes: the flat object is looked up once (2), and the Map on
// each of its 500 paths (1000), so 1008. The Map is noted, not kept, so the
// kept flat pair stays the flat object. A walk that also kept the Map as its
// flat pair (as round 9's did, when deepEq found it had no own keys) loses
// the flat object once and looks it up again: 1010. (Until the first walk
// kept a note of its own, bulk was 101 paths to one array, and each count
// here was 202 higher: the second walk looked that array up on each path.)
test('reduce 3-arg: past the budget, the second walk compares a small object once on paths in a row to it, by count', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const big = new Uint8Array(1_000_001)
  const bulk = () => big
  const folds: [string, () => unknown, number][] = [
    ['under the budget', () => { const c = { a: 1, kid: { b: 2 } }; return { rows: nums(1000).map(() => c) } }, 0],
    ['1000 paths to one { a, kid: { b } }', () => { const c = { a: 1, kid: { b: 2 } }; return { bulk: bulk(), rows: nums(1000).map(() => c) } }, 10],
    ['1000 paths to one [1, [2]]', () => { const c = [1, [2]]; return { bulk: bulk(), rows: nums(1000).map(() => c) } }, 10],
    ['1000 paths to one Map whose value is { b }', () => { const c = new Map([['k', { b: 2 }]]); return { bulk: bulk(), rows: nums(1000).map(() => c) } }, 10],
    ['1000 paths to one Set whose member is { b }', () => { const c = new Set([{ b: 2 }]); return { bulk: bulk(), rows: nums(1000).map(() => c) } }, 10],
    ['1000 paths to one { a }', () => { const c = { a: 1 }; return { bulk: bulk(), rows: nums(1000).map(() => c) } }, 8],
    ['1000 paths to one [1, 2]', () => { const c = [1, 2]; return { bulk: bulk(), rows: nums(1000).map(() => c) } }, 8],
    ['1000 paths to two { a, kid: { b } } in turn', () => { const c = { a: 1, kid: { b: 2 } }; const d = { a: 1, kid: { b: 2 } }; return { bulk: bulk(), rows: nums(1000).map((i) => (i & 1 ? d : c)) } }, 4006],
    ['1000 rows that hold one flat kid', () => { const k = { b: 2 }; return { bulk: bulk(), rows: nums(1000).map((i) => ({ a: i, kid: k })) } }, 2008],
    ['1000 paths to one { a: { x }, b: { y } }', () => { const c = { a: { x: 1 }, b: { y: 2 } }; return { bulk: bulk(), rows: nums(1000).map(() => c) } }, 2010],
    ['1000 paths to two { a: { x }, b: { y } } in turn', () => { const c = { a: { x: 1 }, b: { y: 2 } }; const d = { a: { x: 1 }, b: { y: 2 } }; return { bulk: bulk(), rows: nums(1000).map((i) => (i & 1 ? d : c)) } }, 2014],
    ['1000 paths that alternate between one flat object and one noted Map', () => { const f = { a: 1 }; const m = new Map(nums(17).map((i) => [i, i])); return { bulk: bulk(), rows: nums(1000).map((i) => (i & 1 ? m : f)) } }, 1008],
  ]
  const get = Map.prototype.get
  for (const [what, build, gets] of folds) {
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 1 } })
    const seen = nexts(reduce(src, () => build(), (o: any) => o, () => build()))
    src.write('a', ['tag'], 0) // warm
    let n = 0
    Map.prototype.get = function (this: Map<unknown, unknown>, k: unknown) {
      if (typeof k === 'object' && k !== null) n++
      return get.call(this, k)
    }
    try {
      src.write('a', ['tag'], 1) // a field the fold does not read
    } finally {
      Map.prototype.get = get
    }
    same(seen.length, 0, `${what}: the same value: silent`)
    same(n, gets, `${what}: Map.prototype.get calls with an object key`)
  }
})

// The two kinds of fold the second walk compares, for the tests below: one
// that links to itself, and one past the budget (bulk, a typed array of
// 1000001 bytes, which the first walk gives up on as it enters it), with no
// cycle. Each case builds its fold's
// body from a number v: 0 for the seed, 1 after the change.
const graphFolds: [string, (top: any) => any][] = [
  ['cyclic', (top) => {
    top.self = top
    return top
  }],
  ['past the budget', (() => {
    const bulk = new Uint8Array(1_000_001)
    return (top: any) => ({ bulk, ...top })
  })()],
]
function graphCases(cases: [string, (v: number) => unknown, number][]) {
  for (const [fold, wrap] of graphFolds) {
    for (const [what, body, emits] of cases) {
      const name = `${fold}: ${what}`
      const build = (v: number) => wrap({ body: body(v) })
      const rt = new Runtime()
      const src = new SourceNode<any>(rt, { a: { v: 0 } })
      const acc = reduce(src, (_o: any, r: any) => build(r.v), (o: any) => o, () => build(0))
      const seen = nexts(acc)
      src.write('a', ['tag'], 1) // a field the fold does not read
      same(seen.length, 0, `${name}: the same value: silent`)
      src.write('a', ['v'], 1)
      same(seen.length, emits, `${name}: ${emits ? 're-emits' : 'silent'}`)
      src.write('a', ['tag'], 2)
      same(seen.length, emits, `${name}: the same value again: silent`)
    }
  }
}

// The second walk compares a small object in full each time it meets one,
// and never counts one as equal unseen. So a change inside a flat array, plain
// object, Map, Set, typed array or Date re-emits on a fold it compares, and
// so does a 0 that turns -0 in each, a change on either path to a shared flat
// object, and the same inside a small object, which holds flat ones. (Review
// 7 found that a second walk that took a flat Map, Set, typed array, Date or
// array as equal, or a viewEq that did, passed the whole suite.)
test('reduce 3-arg: on a fold compared as a graph, a change inside a flat or a small object re-emits', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const keyed = (n: number, last: number) => Object.fromEntries(nums(n).map((i) => ['k' + i, i === n - 1 ? last : i]))
  graphCases([
    ['a flat array: an item changes', (v) => [1, 2, v], 1],
    ['a flat array: 0 turns -0', (v) => [1, v ? -0 : 0], 1],
    ['a flat holey array: 0 turns -0', (v) => { const h: any[] = []; h[3] = v ? -0 : 0; return h }, 1],
    ['a flat holey array: a hole takes an undefined', (v) => { const h: any[] = [1, , 3]; if (v) h[1] = undefined; return h }, 1],
    ['a flat object: a value changes', (v) => ({ a: 1, b: v }), 1],
    ['a flat object: 0 turns -0', (v) => ({ a: v ? -0 : 0 }), 1],
    ['a flat object: an undefined value moves key', (v) => (v ? { y: undefined } : { x: undefined }), 1],
    ['an object of 16 keys: the last changes', (v) => keyed(16, v), 1],
    ['an object of 17 keys: the last changes', (v) => keyed(17, v), 1],
    ['a flat Map: a value changes', (v) => new Map([['a', 1], ['b', v]]), 1],
    ['a flat Map: 0 turns -0 in a value', (v) => new Map([['a', v ? -0 : 0]]), 1],
    ['a flat Map: a key changes', (v) => new Map([[v ? 'b' : 'a', 1]]), 1],
    ['a flat Map: only the order moves', (v) => new Map<any, any>(v ? [['b', 2], ['a', 1]] : [['a', 1], ['b', 2]]), 0],
    ['a flat Set: gains a member', (v) => new Set(v ? [1, 2] : [1]), 1],
    ['a flat Set: a member changes', (v) => new Set(v ? [1, 3] : [1, 2]), 1],
    ['a flat Set: 0 turns -0', (v) => new Set([1, v ? -0 : 0]), 0], // a Set holds -0 as 0
    ['a flat typed array: an item changes', (v) => new Float64Array([1, v]), 1],
    ['a flat typed array: 0 turns -0', (v) => new Float64Array([1, v ? -0 : 0]), 1],
    ['a flat typed array: NaN stays NaN', () => new Float64Array([NaN]), 0],
    ['a flat typed array: grows', (v) => new Float64Array(v ? 3 : 2), 1],
    ['a flat typed array: its kind changes', (v) => (v ? new Int8Array(2) : new Uint8Array(2)), 1],
    ['a typed array of 100: 0 turns -0', (v) => { const t = new Float64Array(100); t[50] = v ? -0 : 0; return t }, 1],
    ['a Date moves', (v) => new Date(1000 + v), 1],
    ['an invalid Date stays invalid', () => new Date(NaN), 0],
    ['a String object: a character changes', (v) => new String(v ? 'ab' : 'aa'), 1],
    ['a String object: grows', (v) => new String(v ? 'aa' : 'a'), 1],
    ['a String object of 17 characters: the last changes', (v) => new String('x'.repeat(16) + v), 1],
    ['an empty String object stays empty', () => new String(''), 0],
    ['a Map keyed by a String object: the key changes', (v) => new Map([[new String('k' + v), 1]]), 1],
    ['a shared flat array: the second path changes', (v) => { const c = [1, 2, 0]; return { x: c, y: v ? [1, 2, 1] : c } }, 1],
    ['a shared flat array: the first path changes', (v) => { const c = [1, 2, 0]; return { x: v ? [1, 2, 1] : c, y: c } }, 1],
    ['a shared flat object becomes two and one differs', (v) => { const c = { a: 0 }; return { x: c, y: v ? { a: 1 } : c, z: c } }, 1],
    ['a Map keyed by a flat object: the key changes', (v) => new Map<any, any>([[{ k: v }, 1]]), 1],
    ['a Map keyed by a flat object: 0 turns -0 in its value', (v) => new Map<any, any>([[{ k: 1 }, v ? -0 : 0]]), 1],
    ['a Set of flat objects: a member changes', (v) => new Set([{ a: 1 }, { a: v }]), 1],
    ['a flat array becomes one that holds an array', (v) => ({ x: v ? [1, [2]] : [1, 2] }), 1],
    ['a shared array that holds an array: one path gets a flat one', (v) => { const c = [1, [2]]; return { x: c, y: v ? [1, 2] : c } }, 1],
    ['a small object: an item of its flat array changes', (v) => ({ id: 1, tags: ['x', v ? 'z' : 'y'] }), 1],
    ['a small object: 0 turns -0 in its flat object', (v) => ({ a: 1, kid: { b: v ? -0 : 0 } }), 1],
    ['a small object: an undefined value moves key in its flat object', (v) => ({ kid: v ? { y: undefined } : { x: undefined } }), 1],
    ['a small object: a hole of its flat array takes an undefined', (v) => { const h: any[] = [1, , 3]; if (v) h[1] = undefined; return { h } }, 1],
    ['a small object: its flat Date moves', (v) => ({ at: new Date(1000 + v) }), 1],
    ['a small array: 0 turns -0 in its flat typed array', (v) => [1, new Float64Array([v ? -0 : 0])], 1],
    ['a small Map: a value of its flat Map changes', (v) => new Map([['a', new Map([['b', v]])]]), 1],
    ['a small Set: an item of its flat array changes', (v) => new Set([[1, v]]), 1],
    ['a shared small object: the second path changes inside', (v) => { const c = { id: 1, tags: ['x'] }; return { x: c, y: v ? { id: 1, tags: ['z'] } : c } }, 1],
    ['a shared small object: the first path changes inside', (v) => { const c = { id: 1, tags: ['x'] }; return { x: v ? { id: 1, tags: ['z'] } : c, y: c } }, 1],
    ['a small object becomes one that holds an object that holds an object', (v) => ({ x: v ? { k: { m: [1] } } : { k: { m: 1 } } }), 1],
  ])
})

// A ring of one-key objects or of one-slot arrays: each node holds the next,
// which holds another, so none of them is small, the second walk notes them,
// and the walk ends. A noted walk that skipped an object's first key or an
// array's first slot when it asked whether to note one would follow such a
// ring until the stack overflows, and so count an unchanged fold as changed
// on every settle. The same holds for a shared object whose object that holds
// an object sits at its first key, slot or entry: the walk notes it, so its
// split re-emits. A shared small { kid, n } or [[2], 1] is not noted, so its
// split is silent. A shared { a: null } holds no object (null is not one), so
// it is flat, and its split is silent too, and so is { a: { b: null } }'s.
test('reduce 3-arg: on a fold compared as a graph, a ring of one-key objects or one-slot arrays, and a shared object whose object comes first', () => {
  graphCases([
    ['a ring of one-key objects, unchanged', () => { const a: any = {}; a.next = { next: a }; return a }, 0],
    ['a ring of one-slot arrays, unchanged', () => { const a: any[] = []; a[0] = [a]; return a }, 0],
    ['a ring of one-key objects grows by an equal node', (v) => { const a: any = {}; a.next = v ? { next: a } : a; return a }, 1],
    ['a ring of one-slot arrays grows by an equal node', (v) => { const a: any[] = []; a[0] = v ? [a] : a; return a }, 1],
    ['a ring of { s, next } grows by an equal node', (v) => { const a: any = { s: 1 }; a.next = v ? { s: 1, next: a } : a; return a }, 1],
    ['a shared { kid: { m: [1] }, n } splits', (v) => { const c = { kid: { m: [1] }, n: 1 }; return { x: c, y: v ? { kid: { m: [1] }, n: 1 } : c } }, 1],
    ['a shared [[[2]], 1] splits', (v) => { const c = [[[2]], 1]; return { x: c, y: v ? [[[2]], 1] : c } }, 1],
    ['a shared Map whose first value holds an object splits', (v) => { const mk = () => new Map<string, any>([['a', { m: [1] }], ['b', 1]]); const c = mk(); return { x: c, y: v ? mk() : c } }, 1],
    ['a shared Set whose first member holds an object splits', (v) => { const mk = () => new Set<any>([{ m: [1] }, 1]); const c = mk(); return { x: c, y: v ? mk() : c } }, 1],
    ['a shared small { kid: { m }, n } splits', (v) => { const c = { kid: { m: 1 }, n: 1 }; return { x: c, y: v ? { kid: { m: 1 }, n: 1 } : c } }, 0],
    ['a shared small [[2], 1] splits', (v) => { const c = [[2], 1]; return { x: c, y: v ? [[2], 1] : c } }, 0],
    ['a shared { a: null } splits', (v) => { const c = { a: null }; return { x: c, y: v ? { a: null } : c } }, 0],
    ['a shared { a: { b: null } } splits', (v) => { const c = { a: { b: null } }; return { x: c, y: v ? { a: { b: null } } : c } }, 0],
  ])
})

// An object that holds an object which is not flat is not small, so the walk
// notes it, even when the object it holds is noted by itself: an object of 17
// keys, an array of 17 numbers, a typed array of 17 items, a Map of 17 entries,
// a Set of 17 members, a String object of 17 characters, an array, an object,
// a Map or a Set that holds a flat object, or a deep object the walk met
// before, on another path.
// Here a shared holder splits into two that still share that object, so only
// the holder's sharing changed: that re-emits. A walk that took the held object
// for flat (by its kind alone, without its size, or because the walk had noted
// it) would leave the holder unnoted, compare the two copies in full, find the
// one shared object on both paths, and stay silent. (Review 8 found that a walk
// that took an array or a Set of 17 for flat passed the whole suite, and round
// 9 that one that took a Set holding an object for flat did: since the second
// walk keeps its last small pair, a Set that holds itself no longer overflows
// the stack under that mistake.)
test('reduce 3-arg: on a fold compared as a graph, an object that holds a big or a noted object is noted, even when its copies share that object', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i)
  const keyed = (n: number) => Object.fromEntries(nums(n).map((i) => ['k' + i, i]))
  graphCases([
    ['two holders of one object of 17 keys', (v) => { const k = keyed(17); const c = { kid: k }; return { x: c, y: v ? { kid: k } : c } }, 1],
    ['two holders of one array of 17 numbers', (v) => { const h = nums(17); const c = { kid: h }; return { x: c, y: v ? { kid: h } : c } }, 1],
    ['two holders of one typed array of 17 items', (v) => { const t = new Float64Array(17); const c = [t]; return { x: c, y: v ? [t] : c } }, 1],
    ['two holders of one Map of 17 entries', (v) => { const m = new Map(Object.entries(keyed(17))); const c = { m }; return { x: c, y: v ? { m } : c } }, 1],
    ['two holders of one Set of 17 members', (v) => { const h = new Set(nums(17)); const c = { kid: h }; return { x: c, y: v ? { kid: h } : c } }, 1],
    ['two holders of one String object of 17 characters', (v) => { const t = new String('x'.repeat(17)); const c = { kid: t }; return { x: c, y: v ? { kid: t } : c } }, 1],
    ['two holders of one String object of 16 characters', (v) => { const t = new String('x'.repeat(16)); const c = { kid: t }; return { x: c, y: v ? { kid: t } : c } }, 0],
    ['two holders of one String object of 1000 characters', (v) => { const t = new String('x'.repeat(1000)); const c = { kid: t }; return { x: c, y: v ? { kid: t } : c } }, 1],
    ['two holders of one array that holds a flat object', (v) => { const h = [{ m: 1 }]; const c = { kid: h }; return { x: c, y: v ? { kid: h } : c } }, 1],
    ['two holders of one object that holds a flat object', (v) => { const h = { m: { n: 1 } }; const c = { kid: h }; return { x: c, y: v ? { kid: h } : c } }, 1],
    ['two holders of one Map whose key is a flat object', (v) => { const h = new Map([[{ k: 1 }, 1]]); const c = { kid: h }; return { x: c, y: v ? { kid: h } : c } }, 1],
    ['two holders of one Map whose value is a flat object', (v) => { const h = new Map([['a', { m: 1 }]]); const c = { kid: h }; return { x: c, y: v ? { kid: h } : c } }, 1],
    ['two holders of one Set whose member is a flat object', (v) => { const h = new Set([{ m: 1 }]); const c = { kid: h }; return { x: c, y: v ? { kid: h } : c } }, 1],
    ['two holders of one deep object met before', (v) => { const d = { m: { n: [1] } }; const c = { kid: d }; return { first: d, x: c, y: v ? { kid: d } : c } }, 1],
    ['two holders of one object of 16 keys', (v) => { const k = keyed(16); const c = { kid: k }; return { x: c, y: v ? { kid: k } : c } }, 0],
  ])
})

// A plain object can have an own "constructor" key, and reading `constructor`
// on it gives that key's value, not Object. The second walk still notes such
// an object when it is not small, as it tells a plain object by its
// prototype. A walk that told one by `constructor` alone would neither note
// nor keep it: it would follow a ring of them until the stack overflows, so
// the unchanged ring would re-emit on every settle, and it would walk a
// shared object of that kind again on each path to it: here a DAG of 24
// levels, past the budget, has 2 to the power 24 paths. The first unrelated
// settle runs the first walk to the budget and then the noted walk (about
// 0.1 s here); the bound leaves ten times that. A walk that followed every
// path takes seconds and fails the bound. (At 40 levels, as first written,
// such a walk would never end, and a broken budget or note would hang the
// whole suite instead of failing it.)
test('reduce 3-arg: on a fold compared as a graph, a plain object with an own "constructor" key is noted', () => {
  const ring = (r: any) => {
    const a: any = { constructor: 'x', n: r.n }
    a.next = { constructor: 'y', next: a }
    return a
  }
  const dag = (r: any) => {
    let x: any = { constructor: 'bottom', n: r.n }
    for (let i = 0; i < 24; i++) x = { constructor: i, l: x, r: x }
    return x
  }
  for (const [what, build] of [['a ring', ring], ['a DAG of 24 levels', dag]] as const) {
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 1 } })
    const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ n: 1 }))
    const seen = nexts(acc)
    const t0 = performance.now()
    src.write('a', ['tag'], 'p') // a field the fold does not read
    const ms = performance.now() - t0
    ok(ms < 1000, `${what}: an unchanged settle took ${ms.toFixed(1)} ms`)
    same(seen.length, 0, `${what}: the same value: silent`)
    src.write('a', ['n'], 2)
    same(seen.length, 1, `${what}: re-emits`)
    src.write('a', ['tag'], 'q')
    same(seen.length, 1, `${what}: the same value again: silent`)
  }
})

// The second walk looks in its note before it lists an object's keys. Listing
// the keys of an object as big as this one (10000 keys) costs about as much as
// comparing it. Here 2000 paths lead to one big object: the walk looks it up
// 1999 times, and does not list it 2000 times. Then 2000 small rows each hold
// that object: to tell whether a row is small, the walk asks whether the big
// object is flat, and it looks in its note first there too, so it lists the
// big object's keys once, not once for each row. The fold links to itself,
// so it is compared as a graph.
test('reduce 3-arg: on a fold compared as a graph, a big object that many paths reach is compared once', () => {
  const big = Object.fromEntries(Array.from({ length: 10000 }, (_, i) => ['k' + i, i]))
  const kinds: [string, () => unknown][] = [
    ['2000 paths', () => big],
    ['2000 rows that hold it', () => ({ big })],
  ]
  for (const [what, row] of kinds) {
    const build = (r: any) => {
      const top: any = { n: r.n }
      top.self = top
      top.rows = Array.from({ length: 2000 }, row)
      return top
    }
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { n: 1 } })
    const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ n: 1 }))
    const seen = nexts(acc)
    src.write('a', ['tag'], 'p') // warm
    const t0 = performance.now()
    src.write('a', ['tag'], 'q') // a field the fold does not read
    const ms = performance.now() - t0
    ok(ms < 200, `${what}: an unchanged settle took ${ms.toFixed(1)} ms`)
    same(seen.length, 0, `${what}: the same value: silent`)
    src.write('a', ['n'], 2)
    same(seen.length, 1, `${what}: re-emits`)
  }
})

// The second walk notes the top pair too. Here the top object links to
// itself, then to an equal copy that links to itself, then to itself again.
// Every path reads the same, but one object becomes two, and then two become
// one. A second walk that began its notes one level down would not note the
// top pair, so it would not see the old top meet two partners (the new top
// and its copy), and it would miss both changes. The top is a plain object, a
// Map or an array, since the walk notes a plain object in deepEq, once it has
// its keys, and the others in metBefore, before it goes into them.
test('reduce 3-arg: a fold whose top object links to itself re-emits when the link moves to an equal copy, and back', () => {
  const kinds: [string, () => any, (o: any, to: any) => void, (o: any) => any][] = [
    ['a plain object', () => ({ n: 1 }), (o, to) => (o.self = to), (o) => o.self],
    ['a Map', () => new Map<string, any>([['n', 1]]), (o, to) => o.set('self', to), (o) => o.get('self')],
    ['an array', () => [1], (o, to) => (o[1] = to), (o) => o[1]],
  ]
  for (const [kind, make, link, self] of kinds) {
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { a: { split: false } })
    const build = (r: any) => {
      const top = make()
      if (r.split) {
        const copy = make()
        link(copy, copy)
        link(top, copy)
      } else link(top, top)
      return top
    }
    const acc = reduce(src, (_o: any, r: any) => build(r), (o: any) => o, () => build({ split: false }))
    const seen = nexts(acc)
    const now = () => acc.value() as any
    src.write('a', ['tag'], 'p')
    same(seen.length, 0, `${kind}: the same value: silent`)

    src.write('a', ['split'], true)
    same(seen.length, 1, `${kind}: one object became two: re-emits`)
    ok(self(now()) !== now() && self(self(now())) === self(now()))

    src.write('a', ['tag'], 'q')
    same(seen.length, 1, `${kind}: the same value: silent`)

    src.write('a', ['split'], false)
    same(seen.length, 2, `${kind}: two objects became one: re-emits`)
    ok(self(now()) === now())
  }
})

// A ring of one seat and a ring of two equal seats read the same on every
// path, but walking next until you come back counts 1 and 2. Growing, a seat
// of the old ring meets a second seat of the new one; shrinking, two seats of
// the old ring meet one seat of the new one. Both count as changed.
test('reduce 3-arg: a ring that grows or shrinks by an equal node re-emits', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { size: 1 } })
  type Seat = { taken: boolean; next?: Seat }
  const ring = (n: number) => {
    const seats: Seat[] = Array.from({ length: n }, () => ({ taken: false }))
    seats.forEach((s, i) => (s.next = seats[(i + 1) % n]))
    return { first: seats[0] }
  }
  const seats = reduce(src, (_acc: any, r: any) => ring(r.size), (acc: any) => acc, () => ring(1))
  const seen = nexts(seats)
  const count = () => {
    const { first } = seats.value() as { first: Seat }
    let n = 1
    for (let s = first.next!; s !== first; s = s.next!) n++
    return n
  }
  same(count(), 1)
  src.write('a', ['tag'], 'p')
  same(seen.length, 0, 'the same ring: silent')

  const sizes = [2, 3, 2, 1]
  for (const [i, size] of sizes.entries()) {
    src.write('a', ['size'], size)
    same(seen.length, i + 1, `a ring of ${size} now: re-emits`)
    same(count(), size)
  }
  src.write('a', ['tag'], 'q')
  same(seen.length, sizes.length, 'the same ring: silent')
})

// ── distinct ─────────────────────────────────────────────────────────────────

test('distinct: representative determinism — first key in source insertion order; removal promotes the next holder', () => {
  const rt = new Runtime()
  // 1 (number) and '1' (string) share the distinct key String(v) === "1" but
  // are different VALUES — promotion is observable.
  const src = new SourceNode<any>(rt, { a: { v: 1 }, b: { v: '1' }, c: { v: 2 } })
  const d = distinct(src, (r: any) => r.v)
  conform(d)
  same(d.snapshot(), new Map<RowKey, unknown>([['1', 1], ['2', 2]]))

  const batches: CommitBatch<unknown>[] = []
  d.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<unknown>) => batches.push(b) })

  src.remove('a') // representative of "1" leaves → promote b (next in source order)
  same(d.snapshot().get('1'), '1')
  same(batches[0].rows, [{ op: 'update', key: '1', row: '1', prev: 1, path: [] }])

  // Re-added key moves to the END of source insertion order — b stays
  // representative, so re-adding a's value emits NOTHING (no phantom update).
  src.write('a', [], { v: 1 })
  same(batches.length, 1)
  same(d.snapshot().get('1'), '1')

  src.remove('b') // promote a again → exposed flips back to the number 1
  same(batches[2 - 1].rows, [{ op: 'update', key: '1', row: 1, prev: '1', path: [] }])

  src.remove('a') // last holder of "1" leaves → remove delta
  same(batches[2].rows, [{ op: 'remove', key: '1', prev: 1 }])
  same(d.snapshot(), new Map<RowKey, unknown>([['2', 2]]))
})

test('distinct: equal-value promotion is silent; projection moves via update; identity fn over array source', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { v: 7 }, b: { v: 7 } })
  const d = distinct(src, (r: any) => r.v)
  conform(d)
  const batches: CommitBatch<unknown>[] = []
  d.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<unknown>) => batches.push(b) })
  src.remove('a') // promotion between Object.is-equal values → NO emission
  same(batches.length, 0)
  same(d.snapshot(), new Map<RowKey, unknown>([['7', 7]]))

  // Projection move: b's value leaves bucket "7" (emptying it) and lands in "9".
  src.write('b', ['v'], 9)
  same(batches[0].rows.length, 2)
  same(new Map(batches[0].rows.map((r) => [r.key, r.op])), new Map([['7', 'remove'], ['9', 'add']]))
  same(d.snapshot(), new Map<RowKey, unknown>([['9', 9]]))

  // Identity projection over an array-born source.
  const asrc = new SourceNode<number>(rt, [1, 2, 1, 3, 2])
  const di = distinct(asrc)
  conform(di)
  same(di.snapshot(), new Map<RowKey, unknown>([['1', 1], ['2', 2], ['3', 3]]))
  asrc.remove(0) // key 0 held "1"'s representative; key 2 (also 1) promotes — silent
  same(di.snapshot().size, 3)
  asrc.remove(2) // last 1 leaves
  same(di.snapshot(), new Map<RowKey, unknown>([['2', 2], ['3', 3]]))
  asrc.insert(1, 0) // 1 re-enters (mid-insert)
  same(di.snapshot().size, 3)
})

// I-37: distinct() with no function used to key every object row by
// String(row) === "[object Object]", so ALL object rows shared one bucket.
// Object values now bucket by structure (recursively key-sorted JSON).
test('distinct(): object rows bucket by structure — equal rows share, a differing row has its own, an update moves it', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, {
    a: { x: 1, y: 2 },
    b: { y: 2, x: 1 }, // same fields, other key order
    c: { x: 1, y: 3 },
  })
  const d = distinct(src)
  conform(d)
  const oracle = distinctOracle(src, (r) => r)
  assertOracle(d, oracle, 'initial')
  same(d.snapshot().size, 2) // a ≡ b share; c is alone (was 1 bucket before the fix)
  same(d.snapshot().get('{"x":1,"y":2}'), { x: 1, y: 2 }) // a is the representative

  const batches: CommitBatch<unknown>[] = []
  d.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<unknown>) => batches.push(b) })

  src.write('c', ['y'], 2) // c moves into a/b's bucket: its own bucket empties
  same(batches[0].rows, [{ op: 'remove', key: '{"x":1,"y":3}', prev: { x: 1, y: 3 } }])
  assertOracle(d, oracle, 'c joined')
  same(d.snapshot().size, 1)

  src.write('b', ['x'], 9) // b leaves: a new bucket appears
  same(batches[1].rows, [{ op: 'add', key: '{"x":9,"y":2}', row: { x: 9, y: 2 } }])
  assertOracle(d, oracle, 'b moved')

  src.remove('a') // a was the representative of {x:1,y:2}: c promotes (an equal but different object)
  same(batches[2].rows, [{ op: 'update', key: '{"x":1,"y":2}', row: { x: 1, y: 2 }, prev: { x: 1, y: 2 }, path: [] }])
  assertOracle(d, oracle, 'a removed')
  src.remove('c') // last holder leaves
  same(batches[3].rows, [{ op: 'remove', key: '{"x":1,"y":2}', prev: { x: 1, y: 2 } }])
  assertOracle(d, oracle, 'c removed')

  // a batch: the midBatch read recomputes with the same key rule
  rt.batch(() => {
    src.write('p', [], { x: 5 })
    src.write('q', [], { x: 5 })
    assertOracle(d, oracle, 'mid-batch')
    same(d.snapshot().size, 2)
  })
  assertOracle(d, oracle, 'after batch')
})

test('distinct(): the bucket rule — nested objects, arrays, key order, undefined, cycles, primitives', () => {
  const rt = new Runtime()
  const cyc: any = { n: 1 }
  cyc.self = cyc
  const cyc2: any = { n: 2 }
  cyc2.self = cyc2
  const src = new SourceNode<any>(rt, {
    n1: { a: { b: 1, c: [1, 2] }, z: 0 },
    n2: { z: 0, a: { c: [1, 2], b: 1 } }, // nested key order is irrelevant
    n3: { a: { b: 1, c: [2, 1] }, z: 0 }, // array ORDER is part of the value
    u1: { x: 1, y: undefined }, // undefined fields are dropped (JSON rule) ...
    u2: { x: 1 }, // ... so these two are equal
    k1: cyc, // a cycle cannot serialize: falls back to [object Object]
    k2: cyc2, // ... so every cyclic row shares that one bucket
    s1: 1,
    s2: '1', // primitives keep String(v): 1 and '1' still share
    nul: null,
  })
  const d = distinct(src)
  conform(d)
  assertOracle(d, distinctOracle(src, (r) => r), 'rule')
  const keys = new Set(d.snapshot().keys())
  ok(keys.has('{"a":{"b":1,"c":[1,2]},"z":0}'))
  ok(keys.has('{"a":{"b":1,"c":[2,1]},"z":0}'))
  ok(keys.has('{"x":1}'))
  ok(keys.has('[object Object]')) // the cyclic rows
  ok(keys.has('1'))
  ok(keys.has('null'))
  same(keys.size, 6) // {n1,n2}, n3, {u1,u2}, {k1,k2}, {1,'1'}, null
  same(d.snapshot().get('1'), 1) // the number arrived first and stays the representative
})

// A cycle must be CAUGHT, not run into a stack overflow (about 20 ms and 8000
// frames per row). Count how often the row's own getter is read: a caught cycle
// reads it a handful of times, an overflow reads it thousands of times.
test('distinct(): a cyclic row is caught on the first repeat, not by a stack overflow', () => {
  let reads = 0
  const cyc: any = { n: 1 }
  Object.defineProperty(cyc, 'self', { enumerable: true, get() { reads++; return cyc } })
  const arr: any[] = [1]
  arr.push(arr)
  const viaArr: any = { list: arr }
  const shared = { s: 1 } // the same child twice is NOT a cycle
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { c: cyc, a: viaArr, p: { l: shared, r: shared }, q: { r: { s: 1 }, l: { s: 1 } } })
  const d = distinct(src)
  ok(reads < 10, `a cycle is read ${reads} times (an overflow reads thousands)`)
  const keys = [...d.snapshot().keys()]
  same(keys.filter((k) => k === '[object Object]').length, 1) // c and a share the fallback bucket
  ok(keys.includes('{"l":{"s":1},"r":{"s":1}}')) // p and q are one value
  same(d.snapshot().size, 2)
})

test('distinct(fn): an fn that returns objects buckets them structurally too', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { p: { k: 1 }, q: 1 }, b: { p: { k: 1 }, q: 2 }, c: { p: { k: 2 }, q: 3 } })
  const d = distinct(src, (r: any) => r.p)
  conform(d)
  assertOracle(d, distinctOracle(src, (r) => r.p), 'fn → objects')
  same(d.snapshot().size, 2)
})

// ── tap ──────────────────────────────────────────────────────────────────────

test('tapHasParam: source-inspecting arity dispatch (v2 port)', () => {
  same(tapHasParam(() => {}), false)
  same(tapHasParam(function () { return 1 }), false)
  same(tapHasParam((x: any) => x), true)
  same(tapHasParam((c = {}) => c), true) // defaulted param reports length 0
  same(tapHasParam(({ type }: any) => type), true) // destructured param reports length 0
  same(tapHasParam('nope' as any), false)
})

test('tap: param fn gets v2-shaped records — object source (initial whole-value, insert/nested update/remove)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, { a: { region: 'north', val: 10, nested: { deep: 1 } } })
  const recs: any[] = []
  const t = tap(src, (r: any) => recs.push(r))
  conform(t)
  same(recs, [{ type: 'update', key: [], value: { a: { region: 'north', val: 10, nested: { deep: 1 } } } }])

  src.write('b', [], { region: 'south', val: 2, nested: { deep: 2 } })
  same(recs[1], { type: 'insert', key: [], value: { region: 'south', val: 2, nested: { deep: 2 } }, at: 'b' })
  src.write('a', ['nested', 'deep'], 7)
  same(recs[2], { type: 'update', key: ['a', 'nested', 'deep'], value: 7 })
  src.remove('b')
  same(recs[3], { type: 'remove', key: ['b'], value: { region: 'south', val: 2, nested: { deep: 2 } } })
  same(recs.length, 4)

  // Records are structuredClone'd — mutating the source later must not
  // retroactively change an already-delivered record.
  const before = JSON.stringify(recs[2])
  src.write('a', ['nested', 'deep'], 99)
  same(JSON.stringify(recs[2]), before)
})

test('tap: param fn over an array source projects positional keys through the order channel', () => {
  const rt = new Runtime()
  const src = new SourceNode<number>(rt, [10, 20, 30])
  const recs: any[] = []
  const t = tap(src, (r: any) => recs.push(r))
  conform(t)
  same(recs[0], { type: 'update', key: [], value: [10, 20, 30] })
  src.insert(15, 1)
  same(recs[1], { type: 'insert', key: [], value: 15, at: 1 })
  src.remove(1) // the row VALUED 20, now at index 2
  same(recs[2], { type: 'remove', key: ['2'], value: 20 })
  src.write(0, [], 11)
  same(recs[3], { type: 'update', key: ['0'], value: 11 })
})

test('tap: bare (parameterless) fn fires once at construction and once per BATCH, not per row', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  let calls = 0
  const t = tap(src, () => calls++)
  conform(t)
  same(calls, 1) // construction (v2 TapBareValue XU0 parity)
  src.write('a', ['val'], 11)
  same(calls, 2)
  rt.batch(() => {
    src.write('a', ['val'], 12)
    src.write('b', ['val'], 21)
    src.write('z', [], { region: 'west', val: 1, nested: { deep: 1 } })
  })
  same(calls, 3) // ONE call for the whole batch
  src.write('a', ['val'], 12) // no-op write → no commit → no call
  same(calls, 3)
})

test('tap: passthrough view — downstream operators see the parent stream unchanged', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const t = tap(src, () => {})
  conform(t)
  const north = filter(t, (r) => r.region === 'north')
  conform(north)
  const mx = max(north, 'val')
  conformScalar(mx)
  same(mx.value(), 30)
  src.write('b', ['region'], 'north')
  same(north.snapshot().size, 3)
  src.write('b', ['val'], 99)
  same(mx.value(), 99)
  src.remove('b')
  same(mx.value(), 30)
  same(t.snapshot(), src.snapshot())
})

// ── toValue ('to') ───────────────────────────────────────────────────────────

test('toValue: whole-value projection with equality cut-off — object and array (display-order) sources', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const keysOf = toValue(src, (v: any) => Object.keys(v).sort().join(','))
  conformScalar(keysOf)
  same(keysOf.value(), 'a,b,c')

  let emissions = 0
  keysOf.connect({ wantsOrder: false, origin: null, apply: () => emissions++ })
  src.write('a', ['val'], 99) // keys unchanged → Object.is cut-off, no emission
  same(emissions, 0)
  src.write('d', [], { region: 'east', val: 1, nested: { deep: 1 } })
  same(emissions, 1)
  same(keysOf.value(), 'a,b,c,d')
  src.remove('b')
  same(keysOf.value(), 'a,c,d')

  const asrc = new SourceNode<number>(rt, [1, 2, 3])
  const joined = toValue(asrc, (a: any) => (a as number[]).join('-'))
  conformScalar(joined)
  same(joined.value(), '1-2-3')
  asrc.insert(9, 1) // dense array materializes in display order
  same(joined.value(), '1-9-2-3')
  rt.batch(() => {
    asrc.remove(0)
    asrc.write(1, [], 20)
    same(joined.value(), '9-20-3') // mid-batch flush-on-read
  })
  same(joined.value(), '9-20-3')
})

// ── keysView / valuesView ────────────────────────────────────────────────────

test('keys/values: object source — incremental adds/removes, update-inert keys, identity values', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const k = keysView(src)
  const v = valuesView(src)
  conform(k)
  conform(v)
  same(k.snapshot(), new Map<RowKey, string>([['a', 'a'], ['b', 'b'], ['c', 'c']]))
  same(v.snapshot(), src.snapshot())

  let keyBatches = 0
  let valBatches = 0
  k.connect({ wantsOrder: false, origin: null, apply: () => keyBatches++ })
  v.connect({ wantsOrder: false, origin: null, apply: () => valBatches++ })

  src.write('a', ['val'], 99) // update: keys are inert, values forward
  same(keyBatches, 0)
  same(valBatches, 1)

  src.write('d', [], { region: 'east', val: 1, nested: { deep: 1 } })
  same(keyBatches, 1)
  same(k.snapshot().get('d'), 'd')
  src.remove('b')
  same(k.snapshot().has('b'), false)
  same(v.snapshot().has('b'), false)

  rt.batch(() => {
    src.write('e', [], { region: 'west', val: 2, nested: { deep: 2 } })
    src.remove('a')
    same(k.snapshot().has('e'), true) // mid-batch recompute
    same(k.snapshot().has('a'), false)
  })
  same([...k.snapshot().keys()].sort(), ['c', 'd', 'e'])
})

test('keys/values: array source — minted int keys stringify; churn stays conformant', () => {
  const rt = new Runtime()
  const src = new SourceNode<number>(rt, [10, 20, 30])
  const k = keysView(src)
  const v = valuesView(src)
  conform(k)
  conform(v)
  same(k.snapshot(), new Map<RowKey, string>([[0, '0'], [1, '1'], [2, '2']]))

  src.insert(15, 1) // fresh key 3, regardless of position
  same(k.snapshot().get(3), '3')
  src.remove(1)
  same(k.snapshot().has(1), false)
  src.write(0, [], 11) // update — keys silent, values forward
  same(v.snapshot().get(0), 11)

  const rnd = lcg(23)
  for (let i = 0; i < 100; i++) {
    const keys = [...src.snapshot().keys()]
    const roll = Math.floor(rnd() * 3)
    if (roll === 0 || keys.length === 0) src.insert(Math.floor(rnd() * 100), Math.floor(rnd() * (keys.length + 1)))
    else if (roll === 1) src.remove(keys[Math.floor(rnd() * keys.length)])
    else src.write(keys[Math.floor(rnd() * keys.length)], [], Math.floor(rnd() * 100))
    same(new Set(k.snapshot().keys()), new Set(src.snapshot().keys()))
    same(v.snapshot(), src.snapshot())
  }
})

// ── seeded churn loops (conform + oracle at EVERY step) ──────────────────────

function churnLoop(kind: 'object' | 'array', seed: number, steps: number) {
  const rt = new Runtime()
  const src =
    kind === 'object'
      ? new SourceNode<Row>(rt, rows())
      : new SourceNode<Row>(rt, Object.values(rows()))
  const even = filter(src, (r) => r.val % 2 === 0) // compositions are where v2 bugs lived
  conform(even)
  const d = distinct(even, (r) => r.region)
  conform(d)
  const inc = reduce(even, foldAdd, foldRemove, () => ({}))
  const re = reduce(even, foldAdd, {})
  conformScalar(inc)
  conformScalar(re)

  const dOracle = distinctOracle(even, (r) => r.region)
  const fOracle = foldOracle(even as DataNode<Row>)

  const rnd = lcg(seed)
  let nk = 0
  const mkRow = (): Row => ({
    region: REGIONS[Math.floor(rnd() * 4)],
    val: Math.floor(rnd() * 10),
    nested: { deep: 1 + Math.floor(rnd() * 9) },
  })
  const step = () => {
    const keys = [...src.snapshot().keys()]
    const pick = () => keys[Math.floor(rnd() * keys.length)]
    const roll = Math.floor(rnd() * 6)
    if (roll === 0 || keys.length === 0) {
      if (kind === 'object') src.write('k' + nk++, [], mkRow())
      else src.insert(mkRow(), Math.floor(rnd() * (keys.length + 1)))
    } else if (roll === 1) src.remove(pick())
    else if (roll === 2) src.write(pick(), ['nested', 'deep'], 1 + Math.floor(rnd() * 9))
    else if (roll === 3) src.write(pick(), ['region'], REGIONS[Math.floor(rnd() * 4)])
    else if (roll === 4) src.write(pick(), ['val'], Math.floor(rnd() * 10))
    else src.write(pick(), [], mkRow()) // whole-row overwrite
  }

  for (let i = 0; i < steps; i++) {
    if (i % 7 === 6) rt.batch(() => { step(); step(); step() })
    else step()
    // conform() / conformScalar() have already legality+replay-checked the
    // commit; now assert against the independent plain-JS oracles.
    assertOracle(d, dOracle, `distinct oracle (${kind} step ${i})`)
    same(inc.value(), fOracle(), `reduce-3arg vs fresh fold (${kind} step ${i})`)
    same(re.value(), fOracle(), `reduce-2arg vs fresh fold (${kind} step ${i})`)
    same(inc.value(), re.value(), `3-arg ≡ 2-arg (${kind} step ${i})`)
  }
}

test('seeded churn: 400 steps object-born — filter → {distinct, reduce-3arg, reduce-2arg}, conform + oracle every step', () => {
  churnLoop('object', 42, 400)
})

test('seeded churn: 400 steps array-born (mid-inserts) — filter → {distinct, reduce-3arg, reduce-2arg}, conform + oracle every step', () => {
  churnLoop('array', 1337, 400)
})

// ── registry ─────────────────────────────────────────────────────────────────

test('registry: all misc operators registered with value-identity dedup keys', () => {
  for (const n of ['max', 'min', 'some', 'every', 'reduce', 'distinct', 'tap', 'to', 'keys', 'values'])
    ok(registry.has(n), `registry has ${n}`)
  same(registry.get('max')!.dedupKey!('val'), 'max:val')
  same(registry.get('min')!.dedupKey!(undefined), 'min:')
  same(registry.get('max')!.dedupKey!({}), null) // non-string col never dedups
  same(registry.get('some')!.dedupKey!(() => 1), null) // fns never dedup
  same(registry.get('reduce')!.dedupKey!((a: any) => a, 0), null)
  same(registry.get('distinct')!.dedupKey!(undefined), 'distinct')
  same(registry.get('distinct')!.dedupKey!(() => 1), null)
  same(registry.get('keys')!.dedupKey!(), 'keys')
  same(registry.get('values')!.dedupKey!(), 'values')
})

// ── toValue: the incremental plain mirror (STATUS gap 8 perf rework) ─────────
//
// Regression guard for the ToValueNode mirror: unordered parents hand fn an
// incrementally-maintained plain object instead of a per-batch
// snapshot()+materialize rebuild. Pins (1) exactness through add/update/
// remove, (2) the SAME-INSTANCE contract (v2 passed the live underlying
// value — fn must see one object mutated in place, not per-call copies),
// (3) correctness across mirror() repoints, including a repoint to an
// ORDERED (array-born) parent and back — the mirror is maintained through
// the ordered phase via the repoint's honest per-row diffs.
test('toValue: incremental mirror — writes, same-instance contract, mirror() repoints across ordered/unordered', async () => {
  const { mirror } = await import('../render/index.ts')
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const slot = mirror<Row>(src)

  const seen: unknown[] = []
  const tv = toValue(slot, (v: any) => {
    seen.push(v)
    return Array.isArray(v)
      ? v.join('-')
      : Object.keys(v)
          .sort()
          .map((k) => `${k}:${v[k].val}`)
          .join(',')
  })
  conformScalar(tv)
  same(tv.value(), 'a:10,b:20,c:30')

  src.write('d', [], { region: 'east', val: 40 })
  same(tv.value(), 'a:10,b:20,c:30,d:40')
  src.write('a', ['val'], 11)
  same(tv.value(), 'a:11,b:20,c:30,d:40')
  src.remove('b')
  same(tv.value(), 'a:11,c:30,d:40')

  // same-instance contract: every unordered call saw ONE object, mutated
  // in place between calls (the v2 exposure — never per-call copies)
  ok(seen.length >= 4)
  for (const v of seen) ok(v === seen[0])

  // repoint at an ORDERED parent: fn now gets the dense array in display order
  const arr = new SourceNode<number>(rt, [1, 2, 3])
  slot.set(arr)
  same(tv.value(), '1-2-3')
  arr.insert(9, 1)
  same(tv.value(), '1-9-2-3')

  // repoint BACK: the object mirror stayed exact through the ordered phase
  slot.set(src)
  same(tv.value(), 'a:11,c:30,d:40')
  src.write('c', ['val'], 31)
  same(tv.value(), 'a:11,c:31,d:40')
})

// ── distinct: the O(holders)-rescan cut-offs (STATUS gap 8, pass 2) ──────────
//
// Regression guard for the settle-time touched-set cut-offs: a non-projection
// update (same distinct key, Object.is-equal projected value) and an admit
// into an already-occupied holder set both provably cannot change the exposed
// value, so neither may mark the distinct key touched (phase 2's _exposed
// rescan is O(holders) per touched key). The cut-offs must NOT suppress the
// cases that DO change the view: a projection change on the representative,
// an admit into a NEW bucket, and the batch(remove-representative + add
// same-dk) interleaving (the expel touches the dk even though the add skips).
test('distinct: non-projection updates and occupied-bucket admits stay silent; rep changes still emit', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows()) // a/b/c: north(10), south(20), north(30)
  const d = distinct(src, (r: Row) => r.region)
  conform(d)
  const batches: CommitBatch<unknown>[] = []
  d.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<unknown>) => batches.push(b) })

  // non-projection edit: same dk, same projected value → NO emission
  src.write('a', ['val'], 99)
  same(batches.length, 0)

  // admit into an occupied bucket ('north' already has a, c) → NO emission
  src.write('d', [], { region: 'north', val: 40 })
  same(batches.length, 0)
  // admit into a NEW bucket → add
  src.write('e', [], { region: 'east', val: 50 })
  same(batches.length, 1)
  same(batches[0].rows, [{ op: 'add', key: 'east', row: 'east' }])

  // remove the representative + re-add a same-dk row in ONE batch: the expel
  // touches 'north', the diff sees an Object.is-equal exposure → silent
  batches.length = 0
  rt.batch(() => {
    src.remove('a')
    src.write('f', [], { region: 'north', val: 60 })
  })
  same(batches.length, 0)

  // projection change ON the representative (string vs number projections
  // share a dk only when String() collides — here move a rep to a new value):
  // 'east' rep (e) moves to 'west' → remove east + add west
  batches.length = 0
  src.write('e', ['region'], 'west')
  same(batches.length, 1)
  const ops = new Map(batches[0].rows.map((r) => [r.key, r.op]))
  same(ops.get('east'), 'remove')
  same(ops.get('west'), 'add')
})

test('W12: some(col)/every(col) — the column overload, ≡ the predicate form, dedups by column', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { active: true, n: 1 }, b: { active: false, n: 2 } })
  const s = some(src, 'active')
  const e = every(src, 'active')
  conformScalar(s as any)
  conformScalar(e as any)
  same((s as any).value(), true)
  same((e as any).value(), false)
  src.write('b', ['active'], true)
  same((e as any).value(), true)
  src.remove('a')
  src.remove('b')
  same((s as any).value(), false) // empty set: Array.prototype semantics
  same((e as any).value(), true) // vacuous truth
  same(registry.get('some')!.dedupKey!('active'), 'some:active')
  same(registry.get('every')!.dedupKey!(() => 1), null)
  assert.throws(() => some(src, 5 as any), /predicate fn or a column name/)
})
