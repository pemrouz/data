// M0 gate: the kit is demonstrably red/green on a toy operator BEFORE any
// kernel code exists. A well-behaved toy stream passes both checkers; each
// class of illegal emission is caught by name.

import { test } from 'node:test'
import assert from 'node:assert'
import { LegalityChecker, LegalityError } from './legality.ts'
import { ReplaySink, ReplayError, deepEq } from './replay.ts'
import type { CommitBatch, RowKey } from '../contract/delta.ts'

const ORIGIN = Symbol('test')
const batch = <T>(seq: number, rows: CommitBatch<T>['rows'], order?: CommitBatch<T>['order']): CommitBatch<T> =>
  ({ seq, origin: ORIGIN, rows, order, scalar: undefined })

type Row = { v: number }

test('legality: a well-formed stream passes', () => {
  const c = new LegalityChecker<Row>('toy')
  c.init(new Map<RowKey, Row>([['a', { v: 1 }]]), ['a'])
  c.apply(batch(1, [{ op: 'add', key: 'b', row: { v: 2 } }], [{ op: 'orderInsert', key: 'b', index: 1 }]))
  c.apply(batch(2, [{ op: 'update', key: 'b', row: { v: 3 }, prev: { v: 2 }, path: ['v'] }]))
  c.apply(batch(3, [{ op: 'remove', key: 'a', prev: { v: 1 } }], [{ op: 'orderRemove', key: 'a', index: 0 }]))
  assert.deepStrictEqual([...c.live], ['b'])
})

test('legality: add for a live key is illegal', () => {
  const c = new LegalityChecker<Row>('toy')
  c.init(new Map([['a', { v: 1 }]]))
  assert.throws(
    () => c.apply(batch(1, [{ op: 'add', key: 'a', row: { v: 9 } }])),
    (e: Error) => e instanceof LegalityError && /add for already-live/.test(e.message),
  )
})

test('legality: update/remove for a non-live key is illegal', () => {
  const c = new LegalityChecker<Row>('toy')
  c.init(new Map())
  assert.throws(
    () => c.apply(batch(1, [{ op: 'update', key: 'x', row: { v: 1 }, prev: { v: 0 }, path: [] }])),
    LegalityError,
  )
  assert.throws(() => c.apply(batch(2, [{ op: 'remove', key: 'x', prev: { v: 0 } }])), LegalityError)
})

test('legality: two deltas for one key in one batch is illegal (consolidation contract)', () => {
  const c = new LegalityChecker<Row>('toy')
  c.init(new Map([['a', { v: 1 }]]))
  assert.throws(
    () =>
      c.apply(
        batch(1, [
          { op: 'update', key: 'a', row: { v: 2 }, prev: { v: 1 }, path: ['v'] },
          { op: 'update', key: 'a', row: { v: 3 }, prev: { v: 2 }, path: ['v'] },
        ]),
      ),
    (e: Error) => e instanceof LegalityError && />1 row delta/.test(e.message),
  )
})

test('legality: phantom update (unchanged leaf) is illegal — no-phantom-events', () => {
  const c = new LegalityChecker<Row>('toy')
  c.init(new Map([['a', { v: 1 }]]))
  assert.throws(
    () => c.apply(batch(1, [{ op: 'update', key: 'a', row: { v: 1 }, prev: { v: 1 }, path: ['v'] }])),
    (e: Error) => e instanceof LegalityError && /phantom update/.test(e.message),
  )
})

test('legality: phantom scalar is illegal', () => {
  const c = new LegalityChecker<Row>('scalar')
  c.init(new Map())
  assert.throws(
    () => c.apply({ seq: 1, origin: ORIGIN, rows: [], order: undefined, scalar: { prev: 5, next: 5 } }),
    (e: Error) => e instanceof LegalityError && /phantom scalar/.test(e.message),
  )
})

test('legality: order deltas — non-live key, out-of-bounds, key mismatch, duplicates all fail', () => {
  const c = new LegalityChecker<Row>('ordered')
  c.init(new Map([['a', { v: 1 }], ['b', { v: 2 }]]), ['a', 'b'])
  assert.throws(
    () => c.apply(batch(1, [], [{ op: 'orderInsert', key: 'ghost', index: 0 }])),
    (e: Error) => e instanceof LegalityError && /non-live/.test(e.message),
  )
  assert.throws(
    () => c.apply(batch(2, [], [{ op: 'orderMove', key: 'a', from: 5, index: 0 }])),
    (e: Error) => e instanceof LegalityError && /out of bounds/.test(e.message),
  )
  assert.throws(
    () => c.apply(batch(3, [], [{ op: 'orderRemove', key: 'b', index: 0 }])), // ord[0] is 'a'
    (e: Error) => e instanceof LegalityError && /mismatch/.test(e.message),
  )
})

test('legality: seq must be monotonic', () => {
  const c = new LegalityChecker<Row>('toy')
  c.init(new Map())
  c.apply(batch(5, [{ op: 'add', key: 'a', row: { v: 1 } }]))
  assert.throws(() => c.apply(batch(5, [{ op: 'add', key: 'b', row: { v: 2 } }])), LegalityError)
})

test('replay: stream folds back to the value (the duality law)', () => {
  const r = new ReplaySink<Row>('toy')
  r.init(new Map([['a', { v: 1 }]]), ['a'])
  r.apply(batch(1, [{ op: 'add', key: 'b', row: { v: 2 } }], [{ op: 'orderInsert', key: 'b', index: 0 }]))
  r.apply(batch(2, [{ op: 'update', key: 'a', row: { v: 10 }, prev: { v: 1 }, path: ['v'] }]))
  r.assertMatches(new Map([['a', { v: 10 }], ['b', { v: 2 }]]), ['b', 'a'], 2)
})

test('replay: a wrong incremental delta fails on the introducing commit (the C8 class)', () => {
  const r = new ReplaySink<Row>('toy')
  r.init(new Map([['a', { v: 1 }]]))
  // Toy operator "forgets" to emit the update (v2's C8: value right, stream wrong)
  r.apply(batch(1, []))
  assert.throws(
    () => r.assertMatches(new Map([['a', { v: 2 }]]), undefined, 1),
    (e: Error) => e instanceof ReplayError && /value mismatch/.test(e.message),
  )
})

test('replay: scalar channel folds', () => {
  const r = new ReplaySink<Row>('sum')
  r.initScalar(3)
  r.apply({ seq: 1, origin: ORIGIN, rows: [], order: undefined, scalar: { prev: 3, next: 7 } })
  r.assertScalar(7, 1)
  assert.throws(() => r.assertScalar(8, 1), ReplayError)
})

// The scalar check compares the replayed value with the node's own through
// the oracle's deepEq. That deepEq used to compare Object.keys only, and a
// Map, a Set and a Date have no own keys: a wrong one passed the check.
test('replay: a scalar check catches a wrong Map, Set or Date, and passes a right one', () => {
  const cases: [string, unknown, unknown, unknown][] = [
    ['a Map', new Map([['x', 1]]), new Map([['x', 2]]), new Map([['x', 1]])],
    ['a Set', new Set(['x', 'y']), new Set(['x', 'z']), new Set(['y', 'x'])],
    ['a Date', new Date(1000), new Date(2000), new Date(1000)],
  ]
  for (const [name, next, wrong, right] of cases) {
    const r = new ReplaySink('scalar')
    r.initScalar(undefined)
    r.apply({ seq: 1, origin: ORIGIN, rows: [], order: undefined, scalar: { prev: undefined, next } })
    assert.throws(() => r.assertScalar(wrong, 1), ReplayError, `${name}: a wrong value is caught`)
    r.assertScalar(right, 1) // the same value in another object passes
  }
})

test('replay: the rows check catches a wrong Map inside a row', () => {
  const r = new ReplaySink<any>('toy')
  r.init(new Map([['a', { tags: new Map([['x', 1]]) }]]))
  assert.throws(
    () => r.assertMatches(new Map([['a', { tags: new Map([['x', 2]]) }]]), undefined, 1),
    (e: Error) => e instanceof ReplayError && /value mismatch/.test(e.message),
  )
  r.assertMatches(new Map([['a', { tags: new Map([['x', 1]]) }]]), undefined, 1)
})

// The oracle's equality, kind by kind: each pair is [what, a, b, the same?].
// Every "right" pair is two objects (never one object twice), so the walk
// has to read them.
const named = (xs: unknown[], keys: Record<string, unknown>): unknown[] => Object.assign([...xs], keys)
const holey = (n: number, at: Record<number, unknown>): unknown[] => {
  const a: unknown[] = new Array(n)
  for (const [i, v] of Object.entries(at)) a[Number(i)] = v
  return a
}
const ka = { id: 1 }
// Two Maps whose object keys are tried in turn: a's first entry is tried
// against b's first, { n: 2 }, and fails; then a's second entry, { n: 2 } ->
// a's first key, meets b's first entry, { n: 2 } -> itself, and its value
// pair is the pair that failed. A try that left its pairs behind would vouch
// for it now and call the Maps the same.
const failedTry = (): [Map<unknown, unknown>, Map<unknown, unknown>] => {
  const a1 = { n: 1 }
  const b2 = { n: 2 }
  return [new Map<unknown, unknown>([[a1, 'p'], [{ n: 2 }, a1]]), new Map<unknown, unknown>([[b2, b2], [{ n: 1 }, 'p']])]
}
// The same for two Sets. a's first member P = { u: a1, w: 0 } is tried
// against b's first, R = { u: b2, w: b2 }, and fails on u, the pair (a1, b2).
// P then matches b's second, S = { u: { n: 1 }, w: 0 }. Then a's second
// member Q = { u: { n: 2 }, w: a1 } is tried against R, and its w is the
// pair (a1, b2) again. A try that left its pairs behind would vouch for that
// pair now, as one already begun, and match Q with R.
const failedSetTry = (): [Set<unknown>, Set<unknown>] => {
  const a1 = { n: 1 }
  const b2 = { n: 2 }
  return [new Set<unknown>([{ u: a1, w: 0 }, { u: { n: 2 }, w: a1 }]), new Set<unknown>([{ u: b2, w: b2 }, { u: { n: 1 }, w: 0 }])]
}
const oracleCases: [string, unknown, unknown, boolean][] = [
  ['a Map: a failed try at a match leaves no trace', ...failedTry(), false],
  ['a Set: a failed try at a match leaves no trace', ...failedSetTry(), false],
  ['a Map: a missing key is not a key whose value is undefined', new Map([['x', undefined]]), new Map([['y', undefined]]), false],
  ['primitives: NaN is NaN', NaN, NaN, true],
  ['primitives: -0 is not 0', -0, 0, false],
  ['primitives: 1 is not "1"', 1, '1', false],
  ['an array: the same items', [1, [2, 3]], [1, [2, 3]], true],
  ['an array: an item differs', [1, [2, 3]], [1, [2, 4]], false],
  ['an array: a hole is not an undefined', holey(2, { 1: 1 }), [undefined, 1], false],
  ['an array: a hole matches a hole', holey(2, { 1: 1 }), holey(2, { 1: 1 }), true],
  ['an array: a trailing hole changes the length', holey(2, { 0: 1 }), [1], false],
  ['an array: a hole moves', holey(3, { 0: 1, 2: 3 }), holey(3, { 0: 1, 1: 3 }), false],
  ['an array: the same named key', named([], { total: 1 }), named([], { total: 1 }), true],
  ['an array: a named key differs', named([], { total: 1 }), named([], { total: 2 }), false],
  ['an array: a named key on one side only', named([1], { total: 1 }), [1], false],
  ['an array: a missing named key is not an undefined one', named([1], { x: undefined }), named([1], { y: undefined }), false],
  ['an array: an index-like named key "01" is a key of its own', named([5, 6], { '01': 7 }), named([5, 6], { '01': 8 }), false],
  ['an array: "1e3" is a named key, not index 1000', named([5], { '1e3': 7 }), named([5], { '1e3': 8 }), false],
  ['an array: 2^32 - 1 is a named key', named([], { '4294967295': 1 }), named([], { '4294967295': 2 }), false],
  ['an array: holes and named keys together', named(holey(3, { 1: 'b' }), { n: 1 }), named(holey(3, { 1: 'b' }), { n: 1 }), true],
  ['an array: holes and named keys, the key differs', named(holey(3, { 1: 'b' }), { n: 1 }), named(holey(3, { 1: 'b' }), { n: 2 }), false],
  ['an array: holes and named keys, the hole moves', named(holey(3, { 1: 'b' }), { n: 1 }), named(holey(3, { 2: 'b' }), { n: 1 }), false],
  ['an array is not a plain object with the same keys', [1], { 0: 1 }, false],
  ['an array is not an object with a "length" key', [1], { 0: 1, length: 1 }, false],
  ['a plain object: keys in any order', { a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1 }, true],
  ['a plain object: a value differs', { a: 1, b: { c: 2 } }, { a: 1, b: { c: 3 } }, false],
  ['a plain object: a missing key is not an undefined one', { x: undefined }, { y: undefined }, false],
  ['a plain object: an undefined key is not a missing one', { x: undefined }, {}, false],
  ['a plain object: an own "__proto__" is a key', JSON.parse('{"__proto__":{}}'), {}, false],
  ['a plain object: two own "__proto__" keys compare', JSON.parse('{"__proto__":{"a":1}}'), JSON.parse('{"__proto__":{"a":2}}'), false],
  ['a plain object: a "length" key is a key', { length: 1 }, { length: 2 }, false],
  ['a plain object is not an empty Map', {}, new Map(), false],
  ['a Map: the same entries in another order', new Map([['x', 1], ['y', 2]]), new Map([['y', 2], ['x', 1]]), true],
  ['a Map: a value differs', new Map([['x', 1]]), new Map([['x', 2]]), false],
  ['a Map: a key differs', new Map([['x', 1]]), new Map([['y', 1]]), false],
  ['a Map: 1 is not "1"', new Map([[1, 'a']]), new Map([['1', 'a']]), false],
  ['a Map: object keys in another order', new Map<unknown, unknown>([[{ k: 1 }, 'a'], [{ k: 2 }, 'b']]), new Map<unknown, unknown>([[{ k: 2 }, 'b'], [{ k: 1 }, 'a']]), true],
  ['a Map: object keys swap their values', new Map<unknown, unknown>([[{ k: 1 }, 'a'], [{ k: 2 }, 'b']]), new Map<unknown, unknown>([[{ k: 1 }, 'b'], [{ k: 2 }, 'a']]), false],
  ['a Map: an object key differs', new Map<unknown, unknown>([[{ k: 1 }, 'a']]), new Map<unknown, unknown>([[{ k: 3 }, 'a']]), false],
  ['a Map: alike object keys, one shared, match by value', new Map<unknown, unknown>([[ka, 'x'], [{ id: 1 }, 'y']]), new Map<unknown, unknown>([[ka, 'y'], [{ id: 1 }, 'x']]), true],
  ['a Map: two equal object keys with other values, in another order', new Map<unknown, unknown>([[{ k: 1 }, 'a'], [{ k: 1 }, 'b']]), new Map<unknown, unknown>([[{ k: 1 }, 'b'], [{ k: 1 }, 'a']]), true],
  ['a Map: two equal object keys, one value differs', new Map<unknown, unknown>([[{ k: 1 }, 'a'], [{ k: 1 }, 'b']]), new Map<unknown, unknown>([[{ k: 1 }, 'a'], [{ k: 1 }, 'a']]), false],
  ['a Map: a primitive key and an object key', new Map<unknown, unknown>([['p', 1], [{ k: 1 }, 2]]), new Map<unknown, unknown>([['p', 1], [{ k: 1 }, 3]]), false],
  ['a Map: an object value differs', new Map([['x', { n: 1 }]]), new Map([['x', { n: 2 }]]), false],
  ['a Set: the same members in another order', new Set([1, 2]), new Set([2, 1]), true],
  ['a Set: a member differs', new Set([1, 2]), new Set([1, 3]), false],
  ['a Set: object members in another order', new Set([{ a: 1 }, { a: 2 }]), new Set([{ a: 2 }, { a: 1 }]), true],
  ['a Set: an object member differs', new Set([{ a: 1 }, { a: 2 }]), new Set([{ a: 1 }, { a: 3 }]), false],
  ['a Set is not a Map', new Set(), new Map(), false],
  ['a Date: the same time', new Date(5), new Date(5), true],
  ['a Date: another time', new Date(5), new Date(6), false],
  ['a Date: two invalid Dates', new Date(NaN), new Date(NaN), true],
  ['a typed array: the same items, NaN included', new Float64Array([NaN, 1]), new Float64Array([NaN, 1]), true],
  ['a typed array: an item differs', new Float64Array([1, 2]), new Float64Array([1, 3]), false],
  ['a typed array: -0 is not 0', new Float64Array([-0]), new Float64Array([0]), false],
  ['a typed array: another length', new Uint8Array(2), new Uint8Array(3), false],
  ['a typed array: another kind', new Int8Array(1), new Uint8Array(1), false],
  ['a typed array: its offset is not compared', new Uint8Array(new Uint8Array([9, 1, 2]).buffer, 1), new Uint8Array([1, 2]), true],
  ['a Number object: NaN is NaN', new Number(NaN), new Number(NaN), true],
  ['a Number object: -0 is not 0', new Number(-0), new Number(0), false],
  ['a Boolean object: another value', new Boolean(true), new Boolean(false), false],
  ['a BigInt object: past 2^53', Object(2n ** 60n + 1n), Object(2n ** 60n + 2n), false],
  ['a BigInt object: the same value', Object(2n ** 60n), Object(2n ** 60n), true],
  ['a String object: the same value', new String('ab'), new String('ab'), true],
  ['a String object: another value', new String('ab'), new String('ac'), false],
  ['a String object is not a string', new String('ab'), 'ab', false],
  ['a RegExp: the same source and flags', /a+/g, /a+/g, true],
  ['a RegExp: another source', /a+/g, /b+/g, false],
  ['a RegExp: other flags', /a+/g, /a+/i, false],
  ['an ArrayBuffer: the same bytes', new Uint8Array([1, 2]).buffer, new Uint8Array([1, 2]).buffer, true],
  ['an ArrayBuffer: a byte differs', new Uint8Array([1, 2]).buffer, new Uint8Array([1, 3]).buffer, false],
  ['an ArrayBuffer: another length', new ArrayBuffer(2), new ArrayBuffer(3), false],
  ['a DataView: the bytes it views, not its offset', new DataView(new Uint8Array([9, 1, 2]).buffer, 1), new DataView(new Uint8Array([1, 2]).buffer), true],
  ['a DataView: a byte differs', new DataView(new Uint8Array([1, 2]).buffer), new DataView(new Uint8Array([1, 3]).buffer), false],
  ['an Error: a clone of it', new TypeError('m', { cause: { k: 1 } }), structuredClone(new TypeError('m', { cause: { k: 1 } })), true],
  ['an Error: another message', new TypeError('m'), new TypeError('n'), false],
  ['an Error: another kind', new TypeError('m'), new RangeError('m'), false],
  ['an Error: another cause', new Error('m', { cause: { k: 1 } }), new Error('m', { cause: { k: 2 } }), false],
  ['an Error: a cause on one side only', new Error('m', { cause: 1 }), new Error('m'), false],
  ['a WeakMap matches only itself', new WeakMap(), new WeakMap(), false],
]

test('oracle: each kind compares what it holds, and a wrong value is caught', () => {
  for (const [what, a, b, want] of oracleCases) {
    assert.strictEqual(deepEq(a, b), want, what)
    assert.strictEqual(deepEq(b, a), want, `${what} (the other way round)`)
  }
})

test('oracle: a value with a cycle ends, and reads by its paths', () => {
  const ring = (n: number, v = 1): any => {
    const first: any = { v }
    let at = first
    for (let i = 1; i < n; i++) at = at.next = { v: 1 }
    at.next = first
    return first
  }
  assert.strictEqual(deepEq(ring(1), ring(1)), true, 'two rings of one node')
  assert.strictEqual(deepEq(ring(1), ring(2)), true, 'a ring of one node and of two equal nodes read the same on every path')
  assert.strictEqual(deepEq(ring(3, 2), ring(3, 1)), false, 'a node differs')
  const selfMap = (v: number): Map<string, unknown> => {
    const m = new Map<string, unknown>([['v', v]])
    m.set('me', m)
    return m
  }
  assert.strictEqual(deepEq(selfMap(1), selfMap(1)), true, 'a Map that holds itself')
  assert.strictEqual(deepEq(selfMap(1), selfMap(2)), false, 'a Map that holds itself, a value differs')
  const keyedBySelf = (v: number): Map<unknown, unknown> => {
    const m = new Map<unknown, unknown>()
    m.set(m, v)
    return m
  }
  assert.strictEqual(deepEq(keyedBySelf(1), keyedBySelf(1)), true, 'a Map keyed by itself')
  assert.strictEqual(deepEq(keyedBySelf(1), keyedBySelf(2)), false, 'a Map keyed by itself, the value differs')
  const selfSet = (): Set<unknown> => {
    const s = new Set<unknown>([1])
    s.add(s)
    return s
  }
  assert.strictEqual(deepEq(selfSet(), selfSet()), true, 'a Set that holds itself')
})

test('oracle: arrays nested 3500 deep, and far deeper, never overflow the stack', () => {
  const nest = (n: number, bottom: unknown): unknown => {
    let x: unknown = [bottom]
    for (let i = 0; i < n; i++) x = [x]
    return x
  }
  assert.strictEqual(deepEq(nest(3500, 1), nest(3500, 1)), true, '3500 deep, the same')
  assert.strictEqual(deepEq(nest(3500, 1), nest(3500, 2)), false, '3500 deep, the bottom differs')
  assert.strictEqual(deepEq(nest(3500, 1), nest(3501, 1)), false, '3500 and 3501 deep')
  assert.strictEqual(deepEq(nest(100000, 1), nest(100000, 1)), true, '100000 deep, the same')
  const maps = (n: number, bottom: unknown): unknown => {
    let x: unknown = bottom
    for (let i = 0; i < n; i++) x = new Map<unknown, unknown>([[{ level: i }, x]])
    return x
  }
  assert.strictEqual(deepEq(maps(3500, 1), maps(3500, 1)), true, '3500 Maps keyed by objects, the same')
  assert.strictEqual(deepEq(maps(3500, 1), maps(3500, 2)), false, '3500 Maps keyed by objects, the bottom differs')
})
