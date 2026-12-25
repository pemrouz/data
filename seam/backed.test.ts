// seam/backed.test.ts — a backed source (BACKING.md step 1) by hand, over
// the reference backing (conformance/backing-ref.ts) and over hand-told
// takes for the broken promises. The seeded check against a plain source
// (C2) is conformance/backed.test.ts.

import { test, afterEach } from 'node:test'
import assert from 'node:assert'
import { backed, $, value, node, versionOf, batch, ingest, lane, HOT, handleFor, Runtime, runtime, wireSink } from '../api/index.ts'
import { RefBacking } from '../conformance/backing-ref.ts'
import { conform, conformScalar } from '../conformance/harness.ts'
import { deeplyFrozen } from '../conformance/value-kit.ts'
import { heard } from '../conformance/model/records.ts'
import { encodeValue, countMade } from './value.ts'
import { BackedSource } from './backed.ts'
import { DataNode } from '../kernel/node.ts'
import type { CommitBatch } from '../contract/delta.ts'
import type { RowBacking, RowNumber, RowRead, Teller } from './backing.ts'
import { BEFORE, SAME, OUT, FIELDS, TYPE_MASK } from './backing.ts'

type Delta = { op: string; key: unknown; row?: unknown; prev?: unknown; path?: unknown }

// A sink that copies each delta while the commit runs.
function record(h: any): { batches: Delta[][]; raw: any[] } {
  const batches: Delta[][] = []
  const raw: any[] = []
  h.sink({
    apply(b: any) {
      raw.push(b)
      batches.push(
        b.rows.map((d: any) =>
          d.op === 'add' ? { op: d.op, key: d.key, row: d.row } : d.op === 'remove' ? { op: d.op, key: d.key, prev: d.prev } : { op: d.op, key: d.key, row: d.row, prev: d.prev, path: d.path },
        ),
      )
    },
  })
  return { batches, raw }
}

// A test that fails, or forgets, between a take's begin and its end leaves
// that take open on the module's runtime, and every later test in this file
// would fail on it. Close it after each test (abort), and fail a test that
// left one open; a test that failed already keeps its own error.
afterEach(() => {
  const rt = runtime()
  const owner = rt.spanOwner as BackedSource | null
  if (owner === null && !rt.midBatch) return
  try {
    if (owner !== null) owner.takeAbort('the test ended with its take open')
    else rt.closeBatch()
  } catch {
    // an attach deferred into the take failed: the batch is closed all the same
  }
  throw new Error(`the test left ${owner === null ? 'a batch' : `a take on ${JSON.stringify(owner.opName)}`} open; it was closed`)
})

// A backing bound to data, with rows already taken. Nothing listens yet:
// the first take after a listener comes is the read-again take (B5), unless
// an empty take comes between (switch(), below).
// (Its empty take comes before any listener, so it turns nothing on: a
// test whose takes are to be told in full calls switched(b) after its
// first listener.)
function setup(rows: Record<string, unknown> = {}): { b: RefBacking; h: any } {
  const b = new RefBacking({ rows })
  const h = backed(b)
  b.take() // nothing in its window: tells nothing
  return { b, h }
}

// After the first listener: an empty take turns listening on (B5), so the
// takes after it are told in full (in notices, not read-again items).
function switched(b: RefBacking): void {
  assert.strictEqual(b.take().kind, 'none')
  assert.strictEqual(b.listening.lastTake, true)
}

test('backed: backed() binds the backing once and does not listen until a listener comes', () => {
  const { b, h } = setup({ a: 1 })
  assert.strictEqual(b.calls.bind, 1)
  assert.deepStrictEqual(b.listens, []) // nothing listens at bind (BACKING.md B7)
  assert.ok(h[node] instanceof BackedSource)
  assert.strictEqual(h[node].kind, 'source')
  const s = h.sink({ apply: () => {} })
  assert.deepStrictEqual(b.listens, [{ on: true, fields: null }]) // a sink reads the whole row
  s.dispose()
  assert.deepStrictEqual(b.listens, [{ on: true, fields: null }, { on: false, fields: null }])
})

test('backed: a read by key is one backing read and one new frozen value', () => {
  const { b, h } = setup({ a: { x: 1, list: [1, { y: 2 }], bin: new Uint8Array([7]) }, n: 5 })
  const calls = (): number[] => [b.calls.find, b.calls.read, b.calls.pass, b.calls.numOf, b.calls.size]
  let before = calls()
  const one = h.at('a')[value]
  assert.deepStrictEqual(calls(), [before[0] + 1, before[1], before[2], before[3], before[4]])
  before = calls()
  const two = h.a[value] // property sugar: the same one-read path
  assert.deepStrictEqual(calls(), [before[0] + 1, before[1], before[2], before[3], before[4]])
  assert.deepStrictEqual(one, two)
  assert.notStrictEqual(one, two)
  assert.notStrictEqual(one.list, two.list)
  assert.notStrictEqual(one.bin, two.bin) // bytes: a fresh copy each read
  assert.ok(deeplyFrozen(one) && deeplyFrozen(two))
  before = calls()
  assert.strictEqual(h.a.list[value][1].y, 2) // a deep child: still one read
  assert.strictEqual(h.a.x[value], 1)
  assert.deepStrictEqual(calls(), [before[0] + 2, before[1], before[2], before[3], before[4]])
  assert.strictEqual(h.n[value], 5)
  assert.strictEqual(h.missing[value], undefined)
  // handleFor over the raw node takes the same path
  before = calls()
  assert.deepStrictEqual(handleFor(h[node]).at('a')[value], one)
  assert.deepStrictEqual(calls(), [before[0] + 1, before[1], before[2], before[3], before[4]])
})

test('backed: [value], snapshot(), each, rowCount, first/last; each read new and frozen', () => {
  const { h } = setup({ m: { v: 1 }, b: { v: 2 }, z: { v: 3 } })
  const v1 = h[value]
  const v2 = h[value]
  assert.deepStrictEqual(v1, { m: { v: 1 }, b: { v: 2 }, z: { v: 3 } })
  // no arrival order: every read gives its keys in text order
  assert.deepStrictEqual(Object.keys(v1), ['b', 'm', 'z'])
  assert.deepStrictEqual(Object.keys(h.snapshot()), ['b', 'm', 'z'])
  assert.notStrictEqual(v1, v2)
  assert.notStrictEqual(v1.m, v2.m)
  assert.ok(deeplyFrozen(v1) && deeplyFrozen(h.snapshot()))
  const seen: [unknown, unknown][] = []
  h.each((k: unknown, r: unknown) => seen.push([k, r]))
  assert.deepStrictEqual(seen, [['b', { v: 2 }], ['m', { v: 1 }], ['z', { v: 3 }]])
  assert.ok(seen.every(([, r]) => Object.isFrozen(r)))
  assert.strictEqual(h.rowCount(), 3)
  // a backed source has no arrival order: first/last are the smallest and
  // largest text keys
  assert.deepStrictEqual(h.first()[value], { v: 2 })
  assert.deepStrictEqual(h.last()[value], { v: 3 })
  const snap = h[node].snapshot()
  assert.ok([...snap.values()].every((r: unknown) => Object.isFrozen(r)))
})

test('backed: a read between takes shows the last take, never the open window; a read after a take shows it', () => {
  const { b, h } = setup({ a: { v: 1 } })
  b.set('a', { v: 2 })
  b.set('c', 3)
  b.remove('a', ['v'])
  assert.deepStrictEqual(h.a[value], { v: 1 })
  assert.strictEqual(h.c[value], undefined)
  assert.strictEqual(h.rowCount(), 1)
  assert.deepStrictEqual(h[value], { a: { v: 1 } })
  b.take()
  assert.deepStrictEqual(h.a[value], {})
  assert.strictEqual(h.c[value], 3)
  assert.deepStrictEqual(h[value], { a: {}, c: 3 })
})

test('backed: versionOf reads the version from the backing; none is undefined', () => {
  const { b, h } = setup()
  b.set('a', { v: 1 }, 40)
  b.take()
  assert.strictEqual(versionOf(h, 'a'), 40)
  assert.strictEqual(versionOf(h[node], 'a'), 40)
  b.write('a', ['v'], 1, 41) // leaves the row as it was: the version still moves
  b.take()
  assert.strictEqual(versionOf(h, 'a'), 41)
  assert.strictEqual(versionOf(h, 'nope'), undefined)
  b.remove('a', undefined, 42)
  b.take()
  assert.strictEqual(versionOf(h, 'a'), undefined)
  // a plain source still reads its own
  const p = $({}) as any
  p[node].write('k', [], 1, undefined, 9)
  assert.strictEqual(versionOf(p, 'k'), 9)
})

test('backed: a take is one commit, merged by data\'s rules; whole-row updates; bit 3 makes no delta', () => {
  const { b, h } = setup({ u: { v: 1 }, r: { v: 2 }, ur: { v: 3 }, s: 5, same: { q: 1 } })
  const { batches } = record(h)
  switched(b) // a take told in full: notices, each with its flags
  b.write('u', ['v'], 10) // update
  b.remove('r') // remove
  b.set('n', { v: 0 }) // add
  b.write('ur', ['v'], 30) // update then remove: a remove with the first row before
  b.remove('ur')
  b.set('ar', 1) // add then remove: nothing
  b.remove('ar')
  b.set('au', 1) // add then update: an add of the last row
  b.set('au', 2)
  b.remove('s') // remove then add: an update with the first row before
  b.set('s', 6)
  b.write('same', ['q'], 1) // the leaf is already 1: bit 3, no delta
  b.take()
  assert.strictEqual(batches.length, 1)
  const byKey = new Map(batches[0].map((d) => [d.key, d]))
  assert.deepStrictEqual(byKey.get('u'), { op: 'update', key: 'u', row: { v: 10 }, prev: { v: 1 }, path: [] })
  assert.deepStrictEqual(byKey.get('r'), { op: 'remove', key: 'r', prev: { v: 2 } })
  assert.deepStrictEqual(byKey.get('n'), { op: 'add', key: 'n', row: { v: 0 } })
  assert.deepStrictEqual(byKey.get('ur'), { op: 'remove', key: 'ur', prev: { v: 3 } })
  assert.deepStrictEqual(byKey.get('au'), { op: 'add', key: 'au', row: 2 })
  assert.deepStrictEqual(byKey.get('s'), { op: 'update', key: 's', row: 6, prev: 5, path: [] })
  assert.strictEqual(byKey.has('ar'), false)
  assert.strictEqual(byKey.has('same'), false)
  assert.strictEqual(batches[0].length, 6)
  // a take of only "same" records makes no commit
  b.set('s', 6)
  b.write('u', ['v'], 10)
  b.take()
  assert.strictEqual(batches.length, 1)
})

test('backed: a primitive set back to its value in one take makes no delta (clause 8)', () => {
  const { b, h } = setup({ p: 1, o: { v: 1 } })
  const { batches } = record(h)
  switched(b) // the takes below are told in notices: their merge is checked
  b.set('p', 2)
  b.set('p', 1)
  b.remove('p') // and remove then add of an equal primitive: no phantom either
  b.set('p', 1)
  assert.strictEqual(b.take().kind, 'notices')
  assert.deepStrictEqual(batches, [])
  // an object row read from bytes is never Object.is another: a whole-row update
  b.write('o', ['v'], 2)
  b.write('o', ['v'], 1)
  b.take()
  assert.deepStrictEqual(batches, [[{ op: 'update', key: 'o', row: { v: 1 }, prev: { v: 1 }, path: [] }]])
})

test('backed: a change record makes its row once, shared by the commit\'s listeners; read after end() it throws', () => {
  const { b, h } = setup({ a: { v: 1 } })
  const one = record(h)
  const two = record(h)
  // the change records themselves, as an operator inside data meets them
  const inner: any[] = []
  h[node].connect({ wantsOrder: false, origin: null, apply: (bt: any) => inner.push(bt) })
  switched(b)
  b.write('a', ['v'], 2)
  assert.strictEqual(b.take().kind, 'notices')
  const [d1] = one.raw[0].rows
  const [d2] = two.raw[0].rows
  assert.strictEqual(d1, d2)
  assert.strictEqual(one.batches[0][0].row, two.batches[0][0].row) // one value, made once
  assert.strictEqual(inner[0].rows[0].key, h[node].backing.numOf('a')) // inside: the row number
  assert.throws(() => inner[0].rows[0].row, /read for its row after its take ended/)
  assert.throws(() => inner[0].rows[0].prev, /read for its prev after its take ended/)
  // a public consumer never meets a change record (BACKING.md section 4):
  // the translator made the rows it passed out, with text keys, and they stay
  assert.strictEqual(d1.key, 'a')
  assert.deepStrictEqual([d1.row, d1.prev], [{ v: 2 }, { v: 1 }])
  assert.ok(deeplyFrozen(d1.row) && deeplyFrozen(d1.prev))
  // a record nobody read during the commit throws too
  const lazy: any[] = []
  h[node].connect({ wantsOrder: false, origin: null, apply: (bt: any) => lazy.push(bt) })
  b.write('a', ['v'], 3)
  b.take()
  assert.throws(() => lazy[0].rows[0].row, /after its take ended/)
})

test('backed: every write verb throws, naming the backing', () => {
  const { h } = setup({ a: { v: 1 } })
  const verbs: [string, () => unknown][] = [
    ['set', () => h.at('a').set(1)],
    ['set', () => h.a.set({ v: 2 })],
    ['set', () => h.a.at('v').set(2)],
    ['remove', () => h.a.remove()],
    ['remove', () => h.a.v.remove()],
    ['insert', () => h.insert({ v: 3 })],
    ['patch', () => h.patch([['a', 1]])],
    ['ingest', () => h.ingest([{ t: 'add', k: 'b', v: 1 }])],
    ['promote', () => h.promote()],
    ['raf', () => h.a.raf()],
    ['ingest', () => ingest(h, [{ t: 'add', k: 'b', v: 1 }])],
    ['lane', () => lane(h)([{ type: HOT.update, key: ['a'], value: 1 }])],
    ['move', () => h[node].move('a', 0)],
    ['write', () => h[node].write('a', [], 1)],
  ]
  for (const [verb, fn] of verbs)
    assert.throws(fn, (e: Error) => e.message.startsWith(`data: ${verb}() on a backed source`) && /only in its backing/.test(e.message), verb)
  assert.deepStrictEqual(h.a[value], { v: 1 })
})

test('backed: the take that turns listening on reads each row again (B5)', () => {
  // rows there before bind, then changed in the window before the first take
  const b = new RefBacking({ rows: { keep: { v: 1 }, gone: { v: 2 }, back: 3 } })
  const h = backed(b)
  const { batches } = record(h)
  b.write('keep', ['v'], 10)
  b.remove('gone')
  b.set('new', 'n')
  b.set('back', 4)
  b.set('back', 3) // changed in the window, and back as it was: no delta
  const r = b.take()
  assert.strictEqual(r.kind, 'again')
  assert.deepStrictEqual(new Map(batches[0].map((d) => [d.key, d])), new Map<unknown, Delta>([
    ['keep', { op: 'update', key: 'keep', row: { v: 10 }, prev: { v: 1 }, path: [] }],
    ['gone', { op: 'remove', key: 'gone', prev: { v: 2 } }],
    ['new', { op: 'add', key: 'new', row: 'n' }],
  ]))
  // then full notices
  b.write('keep', ['v'], 11)
  assert.strictEqual(b.take().kind, 'notices')
  assert.deepStrictEqual(batches[1], [{ op: 'update', key: 'keep', row: { v: 11 }, prev: { v: 10 }, path: [] }])
})

test('backed: operators and sinks over a backed source keep their contract (conform)', () => {
  const { b, h } = setup({ a: { g: 'x', n: 1 }, b: { g: 'y', n: 2 } })
  conform(h[node])
  const big = h.filter((r: any) => r.n > 1)
  const groups = h.group((r: any) => r.g)
  const total = h.sum('n')
  const keys = h.keys()
  const sorted = h.az('n')
  conform(big[node])
  conform(groups[node])
  conformScalar(total[node])
  conform(sorted[node])
  switched(b) // every take below is told in notices
  for (let i = 0; i < 30; i++) {
    const k = 'k' + (i % 7)
    if (i % 5 === 4) b.remove(k)
    else if (i % 3 === 0 && h[k][value] !== undefined) b.write(k, ['n'], i)
    else b.set(k, { g: i % 2 ? 'x' : 'y', n: i })
    if (i % 2) b.take()
  }
  b.take()
  const rows = h[value] as Record<string, { g: string; n: number }>
  const want = Object.entries(rows).filter(([, r]) => r.n > 1)
  assert.deepStrictEqual(big[value], Object.fromEntries(want))
  assert.strictEqual(total[value], Object.values(rows).reduce((s, r) => s + r.n, 0))
  assert.deepStrictEqual(Object.keys(keys[value]).sort(), Object.keys(rows).sort())
  assert.deepStrictEqual(sorted[value].map((r: any) => r.n), Object.values(rows).map((r) => r.n).sort((x, y) => x - y))
  assert.deepStrictEqual(Object.keys(groups[value]).sort(), [...new Set(Object.values(rows).map((r) => r.g))].sort())
})

test('backed: a sink attached while a take is told waits for its commit (clause 7)', () => {
  const ref = new RefBacking({ rows: { a: 1 } })
  let hook: (() => void) | null = null
  // a backing that runs a hook between two notices of a take
  const wrapped: RowBacking = {
    bind: (t: Teller) =>
      ref.bind({
        begin: (bytes) => t.begin(bytes),
        notice: (...a) => {
          t.notice(...a)
          const f = hook
          hook = null
          f?.()
        },
        again: (...a) => t.again(...a),
        end: () => t.end(),
        abort: (r) => t.abort(r),
      }),
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  const h = backed(wrapped)
  // a first listener, so the take the sink attaches in is told in full: a
  // lean take commits no change, and the check below would hold whatever
  // the attach did
  h.sink({ apply: () => {} })
  ref.set('b', 2)
  assert.strictEqual(ref.take().kind, 'again') // the take that turns listening on (B5)
  const inits: unknown[] = []
  const applied: unknown[] = []
  ref.set('a', 10)
  ref.set('c', 30)
  hook = () =>
    h.sink({
      init: (m: Map<string, unknown>) => inits.push(Object.fromEntries(m)),
      apply: (bt: any) => applied.push(bt.rows.map((d: any) => d.key)),
    })
  assert.strictEqual(ref.take().kind, 'notices')
  assert.deepStrictEqual(inits, [{ a: 10, b: 2, c: 30 }]) // the settled state, after the whole take
  assert.deepStrictEqual(applied, []) // the take's own deltas are not delivered again
  ref.set('a', 11)
  ref.take()
  assert.deepStrictEqual(applied, [['a']])
})

test('backed: over a backing of Node Buffers, every row data keeps or hands out has bytes of its own', () => {
  // A native shell may hand out Node Buffers: their slice() shares memory.
  const b = new RefBacking({ nodeBuffers: true })
  const h = backed(b)
  b.set('a', { x: 1, bin: new Uint8Array([7, 7]) })
  b.set('z', { x: 2, bin: new Uint8Array([8]) })
  const { batches } = record(h)
  const kept: any[] = []
  h.sink({ apply: (bt: any) => { for (const d of bt.rows) if (d.op !== 'remove') kept.push(d.row) } })
  // the take that turns listening on: read-again items, each row read from
  // the backing's one read slot, which the next read overwrites
  assert.strictEqual(b.take().kind, 'again')
  assert.deepStrictEqual(new Map(batches[0].map((d) => [d.key, d])), new Map<unknown, Delta>([
    ['a', { op: 'add', key: 'a', row: { x: 1, bin: new Uint8Array([7, 7]) } }],
    ['z', { op: 'add', key: 'z', row: { x: 2, bin: new Uint8Array([8]) } }],
  ]))
  // a read: write into its bytes, and the backing is unchanged
  const r = h.a[value]
  assert.strictEqual(Object.getPrototypeOf(r.bin), Uint8Array.prototype)
  r.bin[0] = 99
  assert.deepStrictEqual(h.a[value].bin, new Uint8Array([7, 7]))
  // a row kept from a take does not change when the backing reuses its take
  // buffer for the next take
  b.set('a', { x: 3, bin: new Uint8Array([2, 2, 2]) })
  b.take()
  const fromTake = kept[kept.length - 1]
  assert.deepStrictEqual(fromTake.bin, new Uint8Array([2, 2, 2]))
  b.set('a', { x: 4, bin: new Uint8Array([9, 9, 9]) })
  b.take()
  assert.deepStrictEqual(fromTake.bin, new Uint8Array([2, 2, 2]))
  assert.deepStrictEqual(h.a[value].bin, new Uint8Array([9, 9, 9]))
})

test('backed: data sets a read slot\'s key before find(), which leaves the key it is given', () => {
  // find() fills a row by its text key and leaves out.key as it was given:
  // the slot must hold the key asked for, never a key from an earlier read
  const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
  const stale: string[] = []
  const wrapped: RowBacking = {
    bind: (t) => ref.bind(t),
    size: () => ref.size(),
    find: (k, o) => {
      if (o.key !== k) stale.push(`find(${k}) met the key ${JSON.stringify(o.key)}`)
      return ref.find(k, o)
    },
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  const h = backed(wrapped)
  ref.take()
  h.sink({ apply: () => {} }) // a listener: the next take reads its rows again (B5)
  ref.set('c', 3)
  assert.strictEqual(ref.take().kind, 'again') // read() fills the slot with c's key
  assert.deepStrictEqual(h.a[value], { v: 1 })
  assert.deepStrictEqual(h.b[value], { v: 2 })
  assert.strictEqual(versionOf(h, 'a'), versionOf(h, 'a'))
  assert.strictEqual(h.nope[value], undefined)
  assert.deepStrictEqual(stale, [])
})

test('backed: a sink attached while a take that commits nothing is told attaches at its end (clause 7)', () => {
  // A take of records that left their rows as they were commits nothing, so
  // no commit drains the attach: closeBatch() must run it at end(), against
  // the unchanged state, and delivery starts at the next take.
  const ref = new RefBacking({ rows: { a: 1, b: { v: 2 } } })
  let hook: (() => void) | null = null
  const wrapped: RowBacking = {
    bind: (t: Teller) =>
      ref.bind({
        begin: (bytes) => t.begin(bytes),
        notice: (...a) => {
          t.notice(...a)
          const f = hook
          hook = null
          f?.()
        },
        again: (...a) => t.again(...a),
        end: () => t.end(),
        abort: (r) => t.abort(r),
      }),
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  const h = backed(wrapped)
  const seen = record(h)
  ref.take() // the switch take, after the first listener; its window is empty
  const inits: unknown[] = []
  const applied: unknown[] = []
  ref.set('a', 1) // the same value: bit 3
  ref.write('b', ['v'], 2) // the same leaf: bit 3
  hook = () => {
    assert.strictEqual(inits.length, 0) // mid-take: the attach waits
    h.sink({
      init: (m: Map<string, unknown>) => inits.push(Object.fromEntries(m)),
      apply: (bt: any) => applied.push(bt.rows.map((d: any) => `${d.op}:${d.key}`)),
    })
  }
  assert.strictEqual(ref.take().kind, 'notices')
  assert.strictEqual(hook, null) // the hook ran
  assert.deepStrictEqual(seen.batches, []) // the take committed nothing
  assert.deepStrictEqual(inits, [{ a: 1, b: { v: 2 } }]) // attached at end(), against the unchanged state
  assert.deepStrictEqual(applied, [])
  ref.set('a', 5)
  ref.take()
  assert.deepStrictEqual(applied, [['update:a']])
})

test('backed: backed(backing, { runtime }) commits on that runtime; two servers in one process commit apart', () => {
  const rtA = new Runtime()
  const rtB = new Runtime()
  const refA = new RefBacking({ rows: { a: 1 } })
  const refB = new RefBacking({ rows: { a: 10 } })
  // B's take is told from inside A's, between two of A's notices: each
  // runtime has its own batch, so neither take is "inside a data call"
  let hook: (() => void) | null = null
  const A = backed(
    {
      bind: (t: Teller) =>
        refA.bind({
          begin: (bytes) => t.begin(bytes),
          notice: (...a) => {
            t.notice(...a)
            const f = hook
            hook = null
            f?.()
          },
          again: (...a) => t.again(...a),
          end: () => t.end(),
          abort: (r) => t.abort(r),
        }),
      size: () => refA.size(),
      find: (k, o) => refA.find(k, o),
      read: (n, o) => refA.read(n, o),
      numOf: (k) => refA.numOf(k),
      keyOf: (n) => refA.keyOf(n),
      pass: (o, v) => refA.pass(o, v),
      listen: (on, f) => refA.listen(on, f),
    },
    { name: 'server-a', runtime: rtA },
  )
  const B = backed(refB, { name: 'server-b', runtime: rtB })
  assert.strictEqual(A[node].runtime, rtA)
  assert.strictEqual(B[node].runtime, rtB)
  assert.notStrictEqual(A[node].runtime, runtime())
  const sumA = A.sum()
  const sumB = B.sum()
  assert.strictEqual(sumA[node].runtime, rtA) // a view commits on its parent's runtime
  const seenA = record(A)
  const seenB = record(B)
  refA.take() // the switch takes, after the first listeners: the takes below are told in full
  refB.take()
  const seqA = rtA.seq
  const seqB = rtB.seq
  const seqDefault = runtime().seq
  refA.set('a', 2)
  refA.set('b', 3)
  refB.set('a', 20)
  hook = () => refB.take()
  refA.take()
  assert.strictEqual(hook, null)
  assert.deepStrictEqual(seenA.batches, [[{ op: 'update', key: 'a', row: 2, prev: 1, path: [] }, { op: 'add', key: 'b', row: 3 }]])
  assert.deepStrictEqual(seenB.batches, [[{ op: 'update', key: 'a', row: 20, prev: 10, path: [] }]])
  assert.strictEqual(rtA.seq, seqA + 1)
  assert.strictEqual(rtB.seq, seqB + 1)
  assert.strictEqual(runtime().seq, seqDefault) // the module's runtime saw neither
  assert.strictEqual(sumA[value], 5)
  assert.strictEqual(sumB[value], 20)
  // anything given as the runtime that is not a Runtime is refused, null too
  for (const bad of ['default', null, 0, { seq: 0, batch: (fn: () => unknown) => fn() }])
    assert.throws(() => backed(new RefBacking(), { runtime: bad as any }), /takes a Runtime/, String(bad))
})

test('backed: a view whose parents are on two runtimes throws when it is made', () => {
  const rt = new Runtime()
  const ref = new RefBacking({ rows: { a: 1 } })
  const A = backed(ref, { runtime: rt })
  ref.take()
  const P = $({ a: 2, z: 3 }) // on the module's runtime
  const kids = A[node].children.length
  assert.throws(() => A.union(P), /parents on two runtimes/)
  assert.throws(() => P.union(A), /parents on two runtimes/)
  assert.strictEqual(A[node].children.length, kids) // nothing was linked
  assert.strictEqual(P[node].children.length, 0)
  // a mirror moved to a view on another runtime throws too
  const m = P.mirror()
  assert.throws(() => m[node].set(A), /another runtime/)
  assert.deepStrictEqual(m[value], { a: 2, z: 3 })
  // a view over one runtime's nodes is made as before
  const local = $({}) as any
  assert.doesNotThrow(() => P.union(local))
})

test('backed: a row number given to another key after its remove was told shows the new key, never the old one (B6)', () => {
  // Places freed and given again (fero's slice 3): a number goes to another
  // key only in a take after the one that told data of its remove, and that
  // add's notice says there was no row before. data's key cache by number
  // must then read the number's key again.
  const b = new RefBacking({ reuse: true })
  const h = backed(b)
  const seen = record(h)
  switched(b) // x's remove is told in a notice
  b.set('x', { v: 1 })
  b.set('y', { v: 2 })
  b.take()
  const xNum = b.numOf('x')
  b.remove('x')
  b.set('w', { v: 3 }) // in the take that tells x's remove: not x's number
  assert.strictEqual(b.take().kind, 'notices')
  assert.notStrictEqual(b.numOf('w'), xNum)
  b.set('z', { v: 4 }) // a later take: z takes x's number
  b.take()
  assert.strictEqual(b.numOf('z'), xNum)
  assert.strictEqual(b.keyOf(xNum), 'z')
  assert.deepStrictEqual(seen.batches, [
    [{ op: 'add', key: 'x', row: { v: 1 } }, { op: 'add', key: 'y', row: { v: 2 } }],
    [{ op: 'add', key: 'w', row: { v: 3 } }, { op: 'remove', key: 'x', prev: { v: 1 } }], // a commit's rows in text-key order
    [{ op: 'add', key: 'z', row: { v: 4 } }],
  ])
  assert.deepStrictEqual(h[value], { y: { v: 2 }, w: { v: 3 }, z: { v: 4 } })
  assert.strictEqual(h.x[value], undefined)
  // the number's next changes are z's
  b.write('z', ['v'], 5)
  b.take()
  assert.deepStrictEqual(seen.batches[3], [{ op: 'update', key: 'z', row: { v: 5 }, prev: { v: 4 }, path: [] }])
  // x comes back: a number of its own
  b.set('x', { v: 6 })
  b.take()
  assert.notStrictEqual(b.numOf('x'), xNum)
  assert.deepStrictEqual(seen.batches[4], [{ op: 'add', key: 'x', row: { v: 6 } }])
  assert.deepStrictEqual(h[value], { y: { v: 2 }, w: { v: 3 }, z: { v: 5 }, x: { v: 6 } })
})

test('backed: a place given to another key over takes while nothing listened shows the new key once a listener comes, never the old one (B7)', () => {
  // A take that begins while data does not listen is lean: data reads
  // nothing of it, so its notices cannot drop a number's key from the cache
  // as a full notice does (B6). A place freed and given to another key over
  // lean takes must still never show the old key: the cache is dropped at
  // the end of each lean take, and again when listening turns on, since the
  // backing may tell such a take by begin and end alone, or not at all
  // (B7; BACKING.md section 5). Each way of telling a lean take, with the
  // take after the listener comes read again or told in full.
  for (const lean of ['told', 'unnamed', 'silent'] as const) {
    for (const shape of ['again', 'notices'] as const) {
      const why = `${lean}, ${shape}`
      const b = new RefBacking({ reuse: true, lean })
      const h = backed(b)
      const s = h.sink({ apply: () => {} })
      b.take() // the switch: the next take is told in full
      b.set('a', { v: 1 })
      b.set('b', { v: 2 })
      b.take() // data holds a's number, with a as its key
      const aNum = b.numOf('a')
      s.dispose() // nothing listens: the takes below are lean
      b.remove('a')
      assert.strictEqual(b.take().kind, 'lean')
      // a take data was told of, lean: its key cache is dropped at its end
      if (lean !== 'silent') assert.strictEqual(h[node].keys.length, 0, `${why}: the cache after a lean take`)
      b.set('z', { v: 3 }) // a later take: z takes a's place
      assert.strictEqual(b.take().kind, 'lean')
      assert.strictEqual(b.numOf('z'), aNum)
      // a listener on the new key, and one on the old key, which is not there
      const recs: any[] = []
      h.z.connect(recs)
      const ghost: any[] = []
      h.a.connect(ghost)
      assert.deepStrictEqual(recs, [{ type: 'update', key: [], value: { v: 3 } }], why)
      assert.deepStrictEqual(ghost, [{ type: 'update', key: [], value: undefined }], why)
      if (shape === 'notices') assert.strictEqual(b.take().kind, 'none') // the switch: told in full from here
      b.remove('z')
      assert.strictEqual(b.take().kind, shape)
      // told of z's remove, by its own key; the old key is told nothing
      assert.deepStrictEqual(recs, [{ type: 'update', key: [], value: { v: 3 } }, { type: 'remove', key: [], value: { v: 3 } }], why)
      assert.deepStrictEqual(ghost, [{ type: 'update', key: [], value: undefined }], why)
      assert.deepStrictEqual(h[value], { b: { v: 2 } }, why)
    }
  }
})

// A backing over a reference backing's rows whose takes the test tells by
// hand: the reference backing is never bound (its take() tells no one and
// only moves its rows), and data's Teller is kept.
function byHand(ref: RefBacking): { backing: RowBacking; teller: () => Teller } {
  let teller: Teller | null = null
  const backing: RowBacking = {
    bind: (t) => void (teller = t),
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  return { backing, teller: () => teller as Teller }
}

// Bytes for a hand-told take: each value at its offset (offset 0 holds
// nothing).
function takeBytes(values: unknown[]): { bytes: Uint8Array; at: [number, number][] } {
  const parts = values.map((v) => encodeValue(v))
  const bytes = new Uint8Array(parts.reduce((s, p) => s + p.length, 1))
  const at: [number, number][] = []
  let o = 1
  for (const p of parts) {
    bytes.set(p, o)
    at.push([o, p.length])
    o += p.length
  }
  return { bytes, at }
}

test('backed: a take made while nothing listens reads nothing, its read-again items included (B7)', () => {
  // A backing may tell some rows of a lean take as read-again items (fero's
  // ROWSTORE part 5 overflows while nothing listens too). data holds no view
  // to give them to: it checks each item's offsets (B3) and reads nothing.
  const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
  const { backing, teller } = byHand(ref)
  const h = backed(backing)
  ref.set('a', { v: 10 })
  ref.remove('b')
  ref.set('c', { v: 3 })
  ref.take() // the rows move; the test tells data
  const { bytes, at } = takeBytes([{ v: 1 }, { v: 2 }])
  const aNum = ref.numOf('a') as RowNumber
  const cNum = ref.numOf('c') as RowNumber
  const calls = { ...ref.calls }
  const made: number[] = []
  let commits = 0
  const hook = runtime().onCommit(() => void commits++)
  countMade((n) => void made.push(n))
  try {
    teller().begin(bytes)
    teller().again(aNum, at[0][0], at[0][1])
    teller().notice(2 | OUT, 1 as RowNumber, 9, -1, 0, -1, 0) // b's remove, lean
    teller().again(cNum, at[1][0] + at[1][1], 0) // c: no row before
    teller().end()
  } finally {
    countMade(null)
    hook.dispose()
  }
  assert.deepStrictEqual(ref.calls, calls, 'no backing call')
  assert.deepStrictEqual(made, [], 'no row made')
  assert.strictEqual(commits, 0, 'no change committed')
  assert.strictEqual(h[node].broken, false)
  // a listener now reads the rows as they are
  const seen = record(h)
  assert.deepStrictEqual(h[value], { a: { v: 10 }, c: { v: 3 } })
  assert.deepStrictEqual(seen.batches, [])
  // the items are checked all the same (B3): one whose row before is past
  // the take's bytes breaks the source, read again or not
  const ref2 = new RefBacking({ rows: { a: { v: 1 } } })
  const two = byHand(ref2)
  const h2 = backed(two.backing)
  two.teller().begin(bytes)
  assert.throws(() => two.teller().again(0 as RowNumber, bytes.length, 4), /broke B3.*read-again item's row before/)
  assert.throws(() => h2[value], /is broken, since: .*B3/)
})

// A backing that answers keyOf only for a number that held a row in a take
// it told data (B6 promises a key only while data may hold the number).
class OnlyHeldKeys extends RefBacking {
  asked: number[] = []
  keyOf(num: RowNumber): string | undefined {
    this.asked.push(num)
    const taken = (this as unknown as { taken: (Uint8Array | null | undefined)[] }).taken
    if (taken[num] != null) this.held.add(num)
    return this.held.has(num) ? super.keyOf(num) : undefined
  }
  held = new Set<number>()
}

test('backed: a key at two row numbers in one take breaks the source, and nothing of the take commits (B6)', () => {
  // B6's converse: within a take a key keeps its number. A backing that
  // tells a key's remove at one number and its add at another would give
  // one text key two deltas in one batch (contract/delta.ts allows one),
  // and a consumer told the add first would end without the row.
  for (const order of ['remove first', 'add first'] as const) {
    const { bytes, at } = takeBytes([{ n: 1 }, { n: 2 }, { n: 3 }])
    const keys = ['a', 'a', 'b'] // numbers 0 and 1: one key
    let teller: Teller | null = null
    const backing: RowBacking = {
      bind: (t) => void (teller = t),
      size: () => 0,
      find: () => false,
      read: () => false,
      numOf: () => -1,
      keyOf: (n) => keys[n],
      pass: () => {},
      listen: () => {},
    }
    const h = backed(backing)
    const seen = record(h)
    const t = teller as unknown as Teller
    const remove = (): void => t.notice(2 | BEFORE | OUT, 0 as RowNumber, 1, -1, 0, at[0][0], at[0][1])
    const add = (): void => t.notice(1 | BEFORE, 1 as RowNumber, 2, at[1][0], at[1][1], -1, 0)
    t.begin(bytes)
    t.notice(1 | BEFORE, 2 as RowNumber, 3, at[2][0], at[2][1], -1, 0) // another key's add beside them
    if (order === 'remove first') (remove(), add())
    else (add(), remove())
    assert.throws(() => t.end(), /broke B6.*the key "a" came at two row numbers in one take \((0 and 1|1 and 0)\)/, order)
    assert.deepStrictEqual(seen.batches, [], `${order}: nothing of the take committed`)
    assert.throws(() => h[value], /is broken, since.*two row numbers/, order)
    const p = $({ x: 1 }) as any
    const plain = record(p)
    p.at('x').set(2) // the runtime is not left mid-batch
    assert.strictEqual(plain.batches.length, 1, order)
  }
})

test('backed: a key that is not text, from keyOf, read, pass or a read-again item\'s read, breaks the source (section 3, B6)', () => {
  // Every key the backing gives data is text; data checks each where it
  // takes it. Before the fix a key 42 from pass() or read() went into the
  // key cache and left data as a key: each() and a filter gave out 42.
  const row = encodeValue({ n: 1 })
  const make = (bad: 'keyOf' | 'read' | 'pass'): { h: any; t: () => Teller } => {
    let teller: Teller | null = null
    const keyFor = (from: typeof bad): string => (from === bad ? (42 as unknown as string) : 'a')
    const fill = (o: RowRead, key: string): void => {
      o.num = 0 as RowNumber
      o.key = key
      o.ver = 1
      o.buf = row
      o.at = 0
      o.len = row.length
    }
    const backing: RowBacking = {
      bind: (t) => void (teller = t),
      size: () => 1,
      find: (k, o) => (k === 'a' ? (fill(o, o.key), true) : false),
      read: (n, o) => (n === 0 ? (fill(o, keyFor('read')), true) : false),
      numOf: (k) => (k === 'a' ? (0 as RowNumber) : -1),
      keyOf: (n) => (n === 0 ? keyFor('keyOf') : undefined),
      pass: (o, visit) => {
        fill(o, keyFor('pass'))
        visit()
      },
      listen: () => {},
    }
    return { h: backed(backing), t: () => teller as Teller }
  }
  const named = (from: RegExp) => (e: Error): boolean => /broke B6/.test(e.message) && from.test(e.message) && /42/.test(e.message)
  const isBroken = (h: any, from: RegExp): void => {
    assert.strictEqual(h[node].broken, true)
    assert.throws(() => h.a[value], (e: Error) => /is broken, since/.test(e.message) && from.test(e.message))
  }
  // pass(): a read of every row, and first() (the smallest text key)
  for (const read of [(h: any) => h[value], (h: any) => h.each(() => {}), (h: any) => h.first()[value], (h: any) => h.keys()[value]]) {
    const { h } = make('pass')
    assert.throws(() => read(h), named(/pass\(\)/))
    isBroken(h, /pass\(\)/)
  }
  // read(): a row by number, as an operator asks it
  {
    const { h } = make('read')
    assert.throws(() => h[node].hasRow(0), named(/read\(\)/))
    isBroken(h, /read\(\)/)
  }
  // keyOf(): a row the take makes a delta for
  {
    const { h, t } = make('keyOf')
    const seen = record(h)
    const { bytes, at } = takeBytes([{ n: 2 }])
    t().begin(bytes)
    t().notice(1 | BEFORE, 0 as RowNumber, 2, at[0][0], at[0][1], -1, 0)
    assert.throws(() => t().end(), (e: Error) => /broke B6/.test(e.message) && /has no key|keyOf/.test(e.message))
    assert.deepStrictEqual(seen.batches, [])
    isBroken(h, /keyOf|has no key/)
  }
  // a read-again item's read(): the take is dropped
  {
    const { h, t } = make('read')
    const seen = record(h)
    t().begin(new Uint8Array(1))
    assert.throws(() => t().again(0 as RowNumber, -1, 0), named(/read-again item's read\(\)/))
    assert.deepStrictEqual(seen.batches, [])
    isBroken(h, /read-again item's read\(\)/)
    assert.strictEqual(runtime().spanOwner, null)
  }
})

test('backed: a read-again item whose read() throws, and a row told as an update whose bytes the decoder refuses as data compares the two rows (clause 8), break the source, each named as BACKING.md says', () => {
  // The words each error starts with are pinned: a consumer's fault
  // printer reads them.
  const hand = (read: (n: RowNumber, o: RowRead) => boolean): { h: any; t: Teller } => {
    let teller: Teller | null = null
    const backing: RowBacking = {
      bind: (t) => void (teller = t),
      size: () => 1,
      find: () => false,
      read,
      numOf: () => -1,
      keyOf: (n) => (n === 0 ? 'a' : undefined),
      pass: () => {},
      listen: () => {},
    }
    return { h: backed(backing), t: teller as unknown as Teller }
  }
  // a read-again item's read() throws
  {
    const cause = new Error('the read failed')
    const { h, t } = hand(() => {
      throw cause
    })
    const seen = record(h) // data listens: the item's row is read
    t.begin(new Uint8Array(1))
    const said = "the backing's a read-again item's read() threw (BACKING.md section 3): the read failed"
    assert.throws(() => t.again(0 as RowNumber, -1, 0), (e: Error) => e === h[node].fault)
    assert.deepStrictEqual(seen.batches, [])
    assert.strictEqual(h[node].broken, true)
    assert.strictEqual(h[node].fault.message, `data: ${said}`, 'the fault, as named')
    assert.strictEqual(h[node].fault.cause, cause, "the backing's throw is its cause")
    assert.throws(() => h[value], (e: Error) => e.message.includes(`is broken, since: ${said}`))
    assert.strictEqual(runtime().spanOwner, null)
  }
  // an update's row before and row after, each a float cut short (tag 6,
  // five bytes): the compare that tells a phantom update makes the values
  {
    const { h, t } = hand(() => false)
    const seen = record(h)
    const bytes = new Uint8Array([0, 6, 1, 2, 3, 4, 6, 1, 2, 3, 4])
    t.begin(bytes)
    const said = /is broken, since: the backing gave a row whose bytes are not a value \(BACKING\.md section 4\): /
    assert.throws(() => t.notice(0 | BEFORE, 0 as RowNumber, 1, 6, 5, 1, 5), (e: Error) => e === h[node].fault)
    assert.deepStrictEqual(seen.batches, [])
    assert.strictEqual(h[node].broken, true)
    const fault = h[node].fault
    assert.match(fault.message, /^data: the backing gave a row whose bytes are not a value \(BACKING\.md section 4\): /, 'the fault, as named')
    assert.ok(fault.cause instanceof Error && fault.message.endsWith(fault.cause.message.replace(/^data: /, '')), "the decoder's error is its cause")
    assert.throws(() => h[value], said)
    assert.strictEqual(runtime().spanOwner, null)
  }
})

test('backed: a key is read only for a row the take makes a delta for; a number data never held is never asked (B6)', () => {
  const b = new OnlyHeldKeys({ rows: { a: { n: 1 } } })
  const h = backed(b)
  void h[value] // data holds a (a pass gives its key)
  const seen = record(h)
  // the take that turns listening on reads again a row the window made and
  // took out: no row before, none now, no delta
  b.set('tmp', { n: 2 })
  b.remove('tmp')
  b.take()
  const tmp = b.numOf('tmp')
  // while data listens: a row made and taken out in one take, beside one kept
  b.set('tmp2', { n: 3 })
  b.remove('tmp2')
  b.set('c', { n: 4 })
  b.take()
  const tmp2 = b.numOf('tmp2')
  assert.strictEqual(h[node].broken, false)
  assert.ok(!b.asked.includes(tmp) && !b.asked.includes(tmp2), `asked for ${b.asked.join()}`)
  assert.deepStrictEqual(seen.batches, [[{ op: 'add', key: 'c', row: { n: 4 } }]])
  assert.deepStrictEqual(h[value], { a: { n: 1 }, c: { n: 4 } })
  // B6 is still checked when a key is read: a delta's row with no key
  // breaks the source at the take's end, and nothing of the take commits
  const liar = new (class extends RefBacking {
    keyOf(num: RowNumber): string | undefined {
      return num === this.numOf('d') ? undefined : super.keyOf(num)
    }
  })({ rows: { a: 1 } })
  const L = backed(liar)
  const lseen = record(L)
  liar.take() // the switch take: the next is told in full, and its new row's key is asked
  liar.set('d', 2)
  assert.throws(() => liar.take(), /broke B6.*has no key/)
  assert.deepStrictEqual(lseen.batches, [])
  assert.throws(() => L[value], /is broken, since: .*B6/)
})

test('backed: a read-again item in a take told in full takes its row\'s key from its read, never from the cache (B5)', () => {
  // fero's ROWSTORE part 5 hands a window out as read-again items when it
  // overflows, while data has listened all along. A place data was told
  // was freed (it keeps the old key until the place is given again) goes
  // to a new key, and the new row comes as a read-again item with no row
  // before: its key is the one the read gives.
  const ref = new RefBacking({ reuse: true, rows: { a: { n: 1 }, b: { n: 2 } } })
  const { backing, teller } = byHand(ref)
  const h = backed(backing)
  const seen = record(h)
  void h[value] // a pass: data holds each number with its key
  const aNum = ref.numOf('a') as RowNumber
  ref.remove('a')
  ref.take()
  const one = takeBytes([{ n: 1 }])
  teller().begin(one.bytes)
  teller().notice(2 | BEFORE | OUT, aNum, 3, -1, 0, one.at[0][0], one.at[0][1])
  teller().end()
  ref.set('z', { n: 26 }) // a's place
  ref.take()
  assert.strictEqual(ref.numOf('z'), aNum)
  teller().begin(takeBytes([{ n: 2 }]).bytes)
  teller().again(aNum, 1, 0) // no row before: an add, its key from the read
  teller().end()
  assert.deepStrictEqual(seen.batches, [
    [{ op: 'remove', key: 'a', prev: { n: 1 } }],
    [{ op: 'add', key: 'z', row: { n: 26 } }],
  ])
  assert.deepStrictEqual(h[value], { b: { n: 2 }, z: { n: 26 } })
})

test('backed: a take mixes notices for some rows with read-again items for others, as a plain source tells the same writes (B5)', () => {
  const rows = { a: { v: 1 }, b: { v: 2 }, c: { v: 3 }, e: 5 }
  const ref = new RefBacking({ rows })
  const { backing, teller } = byHand(ref)
  const h = backed(backing)
  const P = $(structuredClone(rows)) as any
  const seenH = record(h)
  const seenP = record(P)
  const sumH = h.sum('v')
  const sumP = P.sum('v')
  // a: a notice (one region); b, c, d, e: read-again items (another region's
  // window overflowed): an update, a remove, an add, a primitive left as it was
  ref.write('a', ['v'], 10)
  ref.write('b', ['v'], 20)
  ref.remove('c')
  ref.set('d', { v: 4 })
  ref.set('e', 6)
  ref.set('e', 5)
  ref.take()
  batch(() => {
    P.at('a').at('v').set(10)
    P.at('b').at('v').set(20)
    P.at('c').remove()
    P.at('d').set({ v: 4 })
  })
  const { bytes, at } = takeBytes([{ v: 1 }, { v: 10 }, { v: 2 }, { v: 3 }, 5])
  teller().begin(bytes)
  teller().notice(BEFORE, ref.numOf('a') as RowNumber, 9, at[1][0], at[1][1], at[0][0], at[0][1])
  teller().again(ref.numOf('b') as RowNumber, at[2][0], at[2][1])
  teller().again(2 as RowNumber, at[3][0], at[3][1]) // c, taken out
  teller().again(ref.numOf('d') as RowNumber, 1, 0)
  teller().again(ref.numOf('e') as RowNumber, at[4][0], at[4][1])
  teller().end()
  const byKey = (bs: Delta[][]): Record<string, Delta> => Object.fromEntries(bs.flat().map((d) => [d.key as string, { ...d, path: undefined }]))
  assert.deepStrictEqual(byKey(seenH.batches), byKey(seenP.batches))
  assert.deepStrictEqual(Object.keys(byKey(seenH.batches)).sort(), ['a', 'b', 'c', 'd'])
  assert.strictEqual(seenH.batches.length, 1)
  assert.strictEqual(sumH[value], sumP[value])
  assert.deepStrictEqual(h[value], P[value])
})

test('backed: a row told both as a notice and as a read-again item in one take, or twice read again, breaks the source (B5)', () => {
  const cases: [string, (t: Teller, num: RowNumber, at: [number, number][]) => void][] = [
    ['a notice, then a read-again item', (t, n, at) => {
      t.notice(BEFORE, n, 2, at[1][0], at[1][1], at[0][0], at[0][1])
      t.again(n, at[0][0], at[0][1])
    }],
    ['a read-again item, then a notice', (t, n, at) => {
      t.again(n, at[0][0], at[0][1])
      t.notice(BEFORE, n, 2, at[1][0], at[1][1], at[0][0], at[0][1])
    }],
    ['a read-again item twice', (t, n, at) => {
      t.again(n, at[0][0], at[0][1])
      t.again(n, at[0][0], at[0][1])
    }],
  ]
  for (const [name, tell] of cases) {
    const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
    const { backing, teller } = byHand(ref)
    const h = backed(backing)
    const seen = record(h)
    ref.write('a', ['v'], 10)
    ref.take()
    const { bytes, at } = takeBytes([{ v: 1 }, { v: 10 }])
    teller().begin(bytes)
    assert.throws(() => tell(teller(), ref.numOf('a') as RowNumber, at), /broke B5.*row "a"/, name)
    assert.strictEqual(runtime().midBatch, false, `${name}: the take is dropped`)
    assert.deepStrictEqual(seen.batches, [], name)
    assert.throws(() => h[value], /is broken, since: .*B5/, name)
  }
})

// The reference backing, as a kernel that reads call 7 as one flag while it
// applies each record (fero's ROWSTORE part 2) would tell it: a record
// applied while data's last listen() said off gets a lean notice (B7 lets
// it), unless the take comes as read-again items. Writes go through
// set/write/remove here, so the wrapper knows when each was applied.
function perRecordFlag(ref: RefBacking): { backing: RowBacking; set(k: string, v: unknown): void; write(k: string, p: string[], v: unknown): void; inside: { fn: (() => void) | null } } {
  let flag = false
  const lean = new Set<number>()
  const inside: { fn: (() => void) | null } = { fn: null }
  const mark = (k: string): void => {
    if (!flag) lean.add((ref as unknown as { keyNum: Map<string, number> }).keyNum.get(k) as number)
  }
  const backing: RowBacking = {
    bind: (t) =>
      ref.bind({
        begin: (x) => t.begin(x),
        notice: (flags, num, ver, at, len, pat, plen) => {
          if (lean.has(num)) t.notice(flags & ~BEFORE, num, ver, -1, 0, -1, 0)
          else t.notice(flags, num, ver, at, len, pat, plen)
          const f = inside.fn
          inside.fn = null
          f?.()
        },
        again: (num, pat, plen) => t.again(num, pat, plen),
        end: () => {
          lean.clear()
          t.end()
        },
        abort: (r) => t.abort(r),
      }),
    size: () => ref.size(), find: (k, o) => ref.find(k, o), read: (n, o) => ref.read(n, o), numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n), pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => {
      flag = on
      ref.listen(on, f)
    },
  }
  return {
    backing,
    inside,
    set: (k, v) => (ref.set(k, v), mark(k)),
    write: (k, p, v) => (ref.write(k, p, v), mark(k)),
  }
}

test('backed: listening that goes off and on between two takes, or inside one, reads again: right outputs, no break (B5)', () => {
  // between two takes: the last view disposed and a new one made, as a
  // re-render does; the records applied in between came while nothing
  // listened, though data listens at both takes
  {
    const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
    const k = perRecordFlag(ref)
    const h = backed(k.backing)
    const one = h.sum('v')
    switched(ref)
    k.write('a', ['v'], 10)
    assert.strictEqual(ref.take().kind, 'notices')
    assert.strictEqual(one[value], 12)
    one.dispose() // the last listener goes
    k.write('b', ['v'], 20) // applied while nothing listens
    const two = h.sum('v') // a new listener, before the next take
    const seen = record(h)
    k.set('c', { v: 5 })
    assert.strictEqual(ref.take().kind, 'again')
    assert.strictEqual(h[node].broken, false)
    assert.strictEqual(two[value], 35)
    assert.deepStrictEqual(seen.batches, [[
      { op: 'update', key: 'b', row: { v: 20 }, prev: { v: 2 }, path: [] },
      { op: 'add', key: 'c', row: { v: 5 } },
    ]])
    assert.deepStrictEqual(h[value], { a: { v: 10 }, b: { v: 20 }, c: { v: 5 } })
    k.write('a', ['v'], 11)
    assert.strictEqual(ref.take().kind, 'notices')
    assert.strictEqual(two[value], 36)
  }
  // inside a take: the last listener leaves and a new one comes while the
  // take is told, and a record is applied in between (it falls in the next
  // take's window)
  {
    const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
    const k = perRecordFlag(ref)
    const h = backed(k.backing)
    let f = h.filter((r: any) => r.v > 0)
    switched(ref)
    k.write('a', ['v'], 10)
    let g: any = null
    k.inside.fn = () => {
      f.dispose()
      k.write('b', ['v'], 20) // into the next window, while nothing listens
      g = h.filter((r: any) => r.v > 5)
      f = g
    }
    assert.strictEqual(ref.take().kind, 'notices')
    assert.deepStrictEqual(g[value], { a: { v: 10 } })
    k.write('a', ['v'], 3)
    assert.strictEqual(ref.take().kind, 'again')
    assert.strictEqual(h[node].broken, false)
    assert.deepStrictEqual(g[value], { b: { v: 20 } })
    assert.deepStrictEqual(h[value], { a: { v: 3 }, b: { v: 20 } })
  }
})

// A reference backing whose listen() throws while `boom` is set.
class ThrowsOnListen extends RefBacking {
  boom: string | null = null
  listen(on: boolean, fields: readonly string[] | null): void {
    super.listen(on, fields)
    if (this.boom !== null) throw new Error(this.boom)
  }
}

test('backed: a listen() that throws breaks the source, naming its error; the call that made it is not left half done (B7)', () => {
  const named = (msg: string) => (e: Error) => /is broken, since: the backing's listen\(.*\) threw/.test(e.message) && e.message.includes(msg)
  // a view's making: listening comes on, listen() throws; the view's first
  // state reads the source, which is broken, so the making throws, naming it
  {
    const b = new ThrowsOnListen({ rows: { a: { v: 1 } } })
    const h = backed(b)
    b.boom = 'no listening today'
    assert.throws(() => h.filter(() => true), named('no listening today'))
    assert.throws(() => h[value], named('no listening today'))
    assert.throws(() => h.sink({ apply: () => {} }), named('no listening today'))
    b.boom = null
    b.set('a', { v: 2 })
    assert.throws(() => b.take(), named('no listening today'))
    assert.strictEqual(b.listens.length, 1, 'a broken source calls listen() no more')
  }
  // a sink: it attaches (its first state was read before listen()), and
  // from then on the source is broken
  {
    const b = new ThrowsOnListen({ rows: { a: { v: 1 } } })
    const h = backed(b)
    b.boom = 'sink refused'
    const init: unknown[] = []
    const s = h.sink({ init: (m: Map<string, unknown>) => void init.push(Object.fromEntries(m)), apply: () => {} })
    assert.deepStrictEqual(init, [{ a: { v: 1 } }])
    assert.throws(() => h.a[value], named('sink refused'))
    s.dispose() // no call: the source is broken
    assert.strictEqual(b.listens.length, 1)
  }
  // a dispose: the view leaves (no child is kept), and the source is broken
  {
    const b = new ThrowsOnListen({ rows: { a: { v: 1 } } })
    const h = backed(b)
    const f = h.filter(() => true)
    const g = h.sum('v')
    b.boom = 'cannot stop'
    f.dispose()
    // the filter left the source; the fault then cut every view off its
    // parents (section 4: a view over a broken source is told nothing more)
    assert.ok(!h[node].children.includes(f[node]), 'the filter left the source')
    assert.deepStrictEqual(h[node].children, [], 'the fault cut the sum off too')
    assert.throws(() => h[value], named('cannot stop'))
    assert.strictEqual(g[value], 1, 'a view made before keeps its last state')
    // the source disposed: listen(false) throws there too, and is not thrown
    const b2 = new ThrowsOnListen({ rows: { a: 1 } })
    const h2 = backed(b2)
    h2.sum()
    b2.boom = 'gone'
    assert.doesNotThrow(() => h2.dispose())
  }
  // inside a take, after its last notice: the take is dropped at its end(),
  // data's batch is closed, and other sources commit after
  {
    const b = new ThrowsOnListen({ rows: { a: { v: 1 }, b: { v: 2 } } })
    let inside: (() => void) | null = null
    const backing: RowBacking = {
      bind: (t) => {
        b.bind({
          begin: (x) => t.begin(x),
          notice: (...a) => {
            t.notice(...a)
            const f = inside
            inside = null
            f?.()
          },
          again: (...a) => t.again(...a),
          end: () => t.end(),
          abort: (r) => t.abort(r),
        })
      },
      size: () => b.size(), find: (k, o) => b.find(k, o), read: (n, o) => b.read(n, o), numOf: (k) => b.numOf(k),
      keyOf: (n) => b.keyOf(n), pass: (o, v) => b.pass(o, v), listen: (on, f) => b.listen(on, f),
    }
    const h = backed(backing)
    const f = h.filter(() => true)
    switched(b)
    const p = $({ x: 1 }) as any
    const seen = record(p)
    b.write('a', ['v'], 10)
    inside = () => {
      p.at('x').set(2) // a write to a plain source inside the take: it waits for the take's commit
      b.boom = 'mid-take'
      f.dispose() // the last listener leaves: listen(false) throws
    }
    assert.throws(() => b.take(), named('mid-take'))
    assert.strictEqual(runtime().midBatch, false, 'the runtime is not left mid-batch')
    assert.deepStrictEqual(seen.batches.map((bt) => bt.map((d) => [d.op, d.key, d.row])), [[['update', 'x', 2]]], 'the plain write committed')
    p.at('x').set(3)
    assert.strictEqual(seen.batches.length, 2)
    assert.throws(() => h[value], named('mid-take'))
  }
})

// ── broken promises, told by hand ────────────────────────────────────────────

// A backing that keeps the Teller and answers reads from a fixed table.
function handTold(rows: Record<string, unknown>): { t: Teller; h: any; bytes: Uint8Array; at: Record<string, [number, number]>; num: Record<string, RowNumber> } {
  const keys = Object.keys(rows)
  const parts = keys.map((k) => encodeValue(rows[k]))
  const bytes = new Uint8Array(parts.reduce((s, p) => s + p.length, 1))
  const at: Record<string, [number, number]> = {}
  let o = 1
  keys.forEach((k, i) => {
    bytes.set(parts[i], o)
    at[k] = [o, parts[i].length]
    o += parts[i].length
  })
  const num: Record<string, RowNumber> = Object.fromEntries(keys.map((k, i) => [k, i as RowNumber]))
  let teller: Teller | null = null
  const backing: RowBacking = {
    bind: (t) => void (teller = t),
    size: () => 0,
    find: () => false,
    read: () => false,
    numOf: () => -1,
    keyOf: (n) => keys[n],
    pass: () => {},
    listen: () => {},
  }
  const h = backed(backing)
  return { t: teller as unknown as Teller, h, bytes, at, num }
}

// After a fault the source is broken: every read, take, view and sink on
// it throws, naming the first fault; the runtime and other sources go on.
function assertBroken(h: any, t: Teller, bytes: Uint8Array, first: RegExp): void {
  const named = (e: Error): boolean => /is broken, since/.test(e.message) && first.test(e.message)
  assert.throws(() => h.a[value], named, 'a read by key')
  assert.throws(() => h[value], named, '[value]')
  assert.throws(() => h.rowCount(), named, 'rowCount')
  assert.throws(() => versionOf(h, 'a'), named, 'versionOf')
  assert.throws(() => h.first(), named, 'first')
  assert.throws(() => h.each(() => {}), named, 'each')
  assert.throws(() => t.begin(bytes), named, 'a take')
  assert.throws(() => t.end(), named, 'end')
  assert.throws(() => h.filter(() => true), named, 'a view')
  assert.throws(() => h.sum(), named, 'a scalar view')
  assert.throws(() => h.sink({ apply: () => {} }), named, 'a sink')
  assert.throws(() => batch(() => h.sink({ apply: () => {} })), named, 'a sink inside batch()')
  assert.throws(() => h.connect([]), named, 'connect')
  const p = $({ x: 1 }) as any
  assert.throws(() => p.union(h), named, 'a view with the broken source as one parent')
  assert.strictEqual(p[node].children.length, 0) // and nothing was linked to the other parent
  t.abort('again') // an abort after the fault does nothing more
  assert.throws(() => h.a[value], named)
}

test('backed: a broken promise throws, names it, breaks the source, and leaves the runtime able to commit', () => {
  const p = $({ x: 1 }) as any
  const plainCommits: unknown[] = []
  p.sink({ apply: (bt: any) => plainCommits.push(bt.seq) })
  const after = (): void => {
    // the runtime is not left mid-batch: a plain write still commits at once
    const n = plainCommits.length
    p.at('x').set(Math.random())
    assert.strictEqual(plainCommits.length, n + 1)
    // and another backed source on the runtime still takes
    const other = setup({ a: 1 })
    const seen = record(other.h)
    switched(other.b)
    other.b.set('a', 2)
    assert.strictEqual(other.b.take().kind, 'notices')
    assert.deepStrictEqual(seen.batches, [[{ op: 'update', key: 'a', row: 2, prev: 1, path: [] }]])
  }
  type Case = [RegExp, (c: ReturnType<typeof handTold>) => void]
  const cases: Case[] = [
    [/broke B2.*outside a take/, ({ t, at, num }) => t.notice(BEFORE, num.a, 1, at.a[0], at.a[1], 0, 0)],
    [/broke B2.*end\(\) came outside a take/, ({ t }) => t.end()],
    [/broke B4.*without the row before/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(0, num.a, 1, at.a[0], at.a[1], -1, 0)
    }],
    [/broke B4.*without the row's bytes while data listens/, ({ t, bytes, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, -1, 0, 0, 0)
    }],
    [/broke B3.*took the row out, but the row is not there/, ({ t, bytes, num }) => {
      t.begin(bytes)
      t.notice(2 | BEFORE | OUT, num.a, 1, -1, 0, 0, 0)
    }],
    [/broke B3.*left the row as it was, but the row is not there/, ({ t, bytes, num }) => {
      t.begin(bytes)
      t.notice(BEFORE | SAME, num.a, 1, -1, 0, 0, 0)
    }],
    // B6: the key of a row the take makes a delta for is read at its end,
    // before the commit
    [/broke B6.*row number 7 has no key/, ({ t, bytes, at }) => {
      t.begin(bytes)
      t.notice(BEFORE, 7 as RowNumber, 1, at.a[0], at.a[1], 0, 0)
      t.end()
    }],
    [/broke B5.*more than once/, ({ t, bytes, num }) => {
      t.begin(bytes)
      t.again(num.b, 0, 0)
      t.again(num.b, 0, 0)
    }],
    // B3: flags and lengths, refused at the notice itself
    [/broke B3.*bits 6 and 7 are 0/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE | 64, num.a, 1, at.a[0], at.a[1], 0, 0)
    }],
    [/broke B3.*bits 6 and 7 are 0/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE | 128, num.a, 1, at.a[0], at.a[1], 0, 0)
    }],
    [/broke B3.*flag bit 4.*whole rows/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE | 16, num.a, 1, at.a[0], at.a[1], 0, 0)
    }],
    [/broke B3.*at least one byte/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, at.a[0], 0, 0, 0) // a value is never zero bytes
    }],
    [/broke B3.*at least one byte/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, -2, at.a[1], 0, 0)
    }],
    [/broke B3.*at least one byte/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, at.a[0], bytes.length, 0, 0) // past the take's bytes
    }],
    [/broke B3.*at least one byte/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, at.a[0] + 0.5, at.a[1], 0, 0)
    }],
    [/broke B3.*row before/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, at.a[0], at.a[1], -2, 0)
    }],
    [/broke B3.*row before/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, at.a[0], at.a[1], 0, -1)
    }],
    [/broke B3.*row before/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, at.a[0], at.a[1], bytes.length - 1, 2)
    }],
    [/broke B3.*read-again item's row before/, ({ t, bytes, num }) => {
      t.begin(bytes)
      t.again(num.b, 0, -1)
    }],
    [/broke B3.*read-again item's row before/, ({ t, bytes, num }) => {
      t.begin(bytes)
      t.again(num.b, -1, 3)
    }],
    [/broke B2.*inside a data call/, ({ t, bytes }) => batch(() => t.begin(bytes))],
    [/broke B2.*the take before had not ended/, ({ t, bytes }) => {
      t.begin(bytes)
      t.begin(bytes)
    }],
    // -1 says "no bytes" (at) or "not given" (pat) only with length 0
    [/broke B3.*row is at \[-1, \+3\).*or at -1 with length 0/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(2 | BEFORE | OUT, num.a, 1, -1, 3, at.a[0], at.a[1]) // the record took a out
    }],
    [/broke B3.*row is at \[-1, \+3\).*or at -1 with length 0/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE | SAME, num.a, 1, -1, 3, at.a[0], at.a[1]) // the record left a as it was
    }],
    [/broke B3.*row before is at \[-1, \+3\).*or at -1 with length 0/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, at.a[0], at.a[1], -1, 3)
    }],
    // a good notice, then a refused one: the take is dropped whole
    [/broke B3/, ({ t, bytes, at, num }) => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, at.a[0], at.a[1], 0, 0)
      t.notice(BEFORE, num.b, 1, at.b[0], 0, 0, 0)
    }],
  ]
  for (const [re, fn] of cases) {
    const c = handTold({ a: { v: 1 }, b: 2 })
    const backedSeen: unknown[] = []
    c.h.sink({ apply: (bt: any) => backedSeen.push(bt.seq) })
    assert.throws(() => fn(c), re)
    after()
    assert.deepStrictEqual(backedSeen, [], String(re)) // nothing of the take committed
    // the fault named is the first one: the source is broken
    const first = new RegExp(re.source.replace(/^broke /, ''))
    assertBroken(c.h, c.t, c.bytes, first)
  }
})

test('backed: abort() drops the take, closes data\'s batch, and breaks the source', () => {
  const { t, h, bytes, at, num } = handTold({ a: { v: 1 }, b: 2 })
  const seen = record(h)
  const p = $({ x: 1 }) as any
  const plain = record(p)
  t.begin(bytes)
  t.notice(BEFORE, num.a, 1, at.a[0], at.a[1], 0, 0)
  p.at('x').set(2) // a write to another source during the take: mid-batch, it waits
  assert.deepStrictEqual(plain.batches, [])
  t.abort('the kernel take failed')
  assert.deepStrictEqual(seen.batches, []) // nothing of the take
  assert.deepStrictEqual(plain.batches, [[{ op: 'update', key: 'x', row: 2, prev: 1, path: [] }]]) // the batch closed
  p.at('x').set(3)
  assert.strictEqual(plain.batches.length, 2) // and the runtime commits at once again
  assertBroken(h, t, bytes, /the shell aborted a take.*the kernel take failed/)
  // an abort with no take open breaks the source too
  const two = handTold({ a: 1 })
  two.t.abort('the shell gave up before begin')
  assertBroken(two.h, two.t, two.bytes, /the shell aborted a take.*before begin/)
  // after a broken promise the shell's abort keeps the first fault
  const three = handTold({ a: 1 })
  three.t.begin(three.bytes)
  assert.throws(() => three.t.notice(BEFORE | 64, three.num.a, 1, three.at.a[0], three.at.a[1], 0, 0), /broke B3/)
  three.t.abort('cleaning up')
  assertBroken(three.h, three.t, three.bytes, /B3.*bits 6 and 7/)
})

test('backed: after a fault, a view made before it throws on a read of the source\'s rows or keys, naming the fault; its own state reads as it was; no read asks the backing', () => {
  // the shell aborts a take: nothing of it is committed
  const b = new RefBacking({ rows: { a: { v: 1, g: 'x' }, c: { v: 3, g: 'y' } } })
  let teller: Teller | null = null
  const h = backed({
    bind: (t: Teller) => {
      teller = t
      b.bind(t)
    },
    size: () => b.size(),
    find: (k, o) => b.find(k, o),
    read: (n, o) => b.read(n, o),
    numOf: (k) => b.numOf(k),
    keyOf: (n) => b.keyOf(n),
    pass: (o, v) => b.pass(o, v),
    listen: (on, f) => b.listen(on, f),
  })
  b.take()
  const f = h.filter((r: any) => r.v > 0)
  const m = h.map((r: any) => r.v)
  const z = h.az('v')
  const zm = h.az('v').mirror() // an ordered view that holds its rows itself
  const k = h.keys()
  const s = h.sum('v')
  const avg = h.avg('v')
  const g = h.group((r: any) => r.g)
  const ok = { f: f[value], m: m[value], z: z[value], zm: zm[value], k: k[value], g: g[value] } // every key read once: the cache holds them
  assert.deepStrictEqual(ok.f, { a: { v: 1, g: 'x' }, c: { v: 3, g: 'y' } })
  ;(teller as unknown as Teller).begin(new Uint8Array(4))
  ;(teller as unknown as Teller).abort('the kernel take failed')
  const calls = JSON.stringify(b.calls)
  const named = (e: Error): boolean => /is broken, since: the shell aborted a take.*the kernel take failed/.test(e.message)
  // the source's rows or keys: a filter's rows (its keys as text), a child
  // read by text key, an ordered view's rows
  for (const [name, v] of [['filter', f], ['map', m], ['keys', k]] as const) {
    assert.throws(() => v[value], named, `${name} [value]`)
    assert.throws(() => v.snapshot(), named, `${name} snapshot()`)
    assert.throws(() => v.each(() => {}), named, `${name} each()`)
    assert.throws(() => v.a[value], named, `${name} child read`)
    assert.throws(() => v.at('a')[value], named, `${name} get()`)
    assert.throws(() => v.first(), named, `${name} first()`) // its smallest text key
  }
  assert.throws(() => z[value], named, 'az [value]')
  assert.throws(() => z.each(() => {}), named, 'az each()')
  assert.throws(() => z.a[value], named, 'az child read')
  assert.throws(() => zm[value], named, 'a mirror of az [value]')
  assert.throws(() => z.first(), named, 'az first()')
  // a subscription made now on such a view: its first state is such a read
  assert.throws(() => z.sink({ init: () => {}, apply: () => {} }), named, 'az sink()')
  assert.throws(() => wireSink(f, () => {}), named, 'filter wireSink()')
  // served wholly from the view's own state: as it was
  assert.strictEqual(s[value], 4)
  assert.strictEqual(avg[value], 2)
  assert.deepStrictEqual(g[value], ok.g)
  assert.strictEqual(f.rowCount(), 2)
  assert.strictEqual(JSON.stringify(b.calls), calls, 'no read asked the backing')
})

test('backed: a begin told from inside the take\'s own commit is refused and breaks the source there: the commit in flight completes, no later sink of the source\'s family is told it, and end() names the fault once (B2, BACKING.md section 4)', () => {
  // a sink of the take's commit calls begin() (the reviewers' reenter case).
  // Before the rule that a backed source's fault never unwinds a commit and
  // stops its family there, the sinks after the fault were told the take
  // of a source already broken, and end() returned as if nothing broke.
  const b = new RefBacking({ rows: { a: { v: 1 } } })
  let teller: Teller | null = null
  const B = backed({
    bind: (t: Teller) => {
      teller = t
      b.bind(t)
    },
    size: () => b.size(),
    find: (k, o) => b.find(k, o),
    read: (n, o) => b.read(n, o),
    numOf: (k) => b.numOf(k),
    keyOf: (n) => b.keyOf(n),
    pass: (o, v) => b.pass(o, v),
    listen: (on, f) => b.listen(on, f),
  })
  const seen: string[] = []
  B.sink({
    apply: () => {
      try {
        ;(teller as unknown as Teller).begin(new Uint8Array(4))
        seen.push('begin taken')
      } catch (e) {
        seen.push('begin refused: ' + (e as Error).message)
      }
    },
  })
  B.sink({ apply: (bt: any) => seen.push('second sink: ' + JSON.stringify(bt.rows.map((d: any) => [d.op, d.key, d.row, d.prev]))) })
  const view = B.map((r: any) => r.v * 10)
  const viewSeen = record(view)
  switched(b)
  b.write('a', ['v'], 2)
  // end() throws: the sink caught its error, but the source broke in the
  // commit, which completed, and the flush names the fault once
  let thrown: unknown = null
  try {
    b.take()
  } catch (e) {
    thrown = e
  }
  namedOnce(thrown, B, /^data: the backing broke B2.*inside a data call.*inside the commit of the take before/, 'end()')
  assert.strictEqual(seen.length, 1)
  assert.match(seen[0], /^begin refused: data: the backing broke B2.*inside a data call.*inside the commit of the take before/)
  // no sink of the source's family after the fault was told the take: not
  // the source's second sink, nor the view's; the view settled it, and a
  // read of it throws, naming the fault
  assert.deepStrictEqual(viewSeen.batches, [])
  assert.throws(() => view[value], /is broken, since: the backing broke B2.*inside the commit of the take before/)
  // the source is broken after its commit: the shell's take was refused
  assert.throws(() => B.a[value], /is broken, since: the backing broke B2.*inside the commit of the take before/)
  b.write('a', ['v'], 3)
  assert.throws(() => b.take(), /is broken, since/)
  // a plain source on the runtime goes on
  const p = $({ x: 1 }) as any
  const plain = record(p)
  p.at('x').set(2)
  assert.strictEqual(plain.batches.length, 1)
})

test('backed: two backed sources on one runtime: a begin while the other\'s take is open is refused, naming B2', () => {
  const A = handTold({ a: { v: 1 }, b: 2 })
  const B = handTold({ a: 3 })
  const seenA = record(A.h)
  A.t.begin(A.bytes)
  A.t.notice(1 | BEFORE, A.num.a, 1, A.at.a[0], A.at.a[1], 0, 0)
  // one take at a time on a runtime: two takes cannot be one commit each
  // while they overlap. Not "inside a data call": the other take is the
  // shell's, not data's.
  assert.throws(
    () => B.t.begin(B.bytes),
    (e: Error) => /broke B2.*another backed source's take.*open on this runtime/.test(e.message) && !/inside a data call/.test(e.message),
  )
  A.t.end() // A's take is untouched: it commits
  assert.deepStrictEqual(seenA.batches, [[{ op: 'add', key: 'a', row: { v: 1 } }]])
  assert.strictEqual(A.h[node].broken, false)
  assertBroken(B.h, B.t, B.bytes, /B2.*another backed source's take/)
  // A goes on
  A.t.begin(A.bytes)
  A.t.notice(0 | BEFORE, A.num.a, 2, A.at.b[0], A.at.b[1], A.at.a[0], A.at.a[1])
  A.t.end()
  assert.deepStrictEqual(seenA.batches[1], [{ op: 'update', key: 'a', row: 2, prev: { v: 1 }, path: [] }])
})

// A child of a backed source whose ingest throws `err` once `armed()` says
// so: a fault in data's own commit code, which unwinds the commit. Since
// SCHEDULE_VERSION 5 a view whose function throws never does (clause 4).
function faulty(h: any, err: Error, armed: () => boolean): void {
  class Faulty extends DataNode<any> {
    ingest(from: DataNode<any>, b: CommitBatch<any>): void {
      if (armed()) throw err
      super.ingest(from, b)
    }
    settle() {
      return null
    }
    snapshot() {
      return new Map()
    }
  }
  const n = h[node] as DataNode<any>
  new Faulty(n.runtime, 'operator', 'faulty', [n])
}

test('backed: a take\'s commit that unwinds breaks the source, naming it, and end() throws it (B2)', () => {
  // The commit does not complete: the views after the fault lose the take
  // for good, so the source cannot be kept right. Before the fix end() threw
  // the error and the source went on, silently wrong. (Until SCHEDULE 5 an
  // operator's throw unwound the commit too; now only a fault in data's own
  // commit code does.)
  const { b, h } = setup({ a: { v: 1 }, c: { v: 3 } })
  const fault = new Error('the fan-out threw')
  let arm = false
  faulty(h, fault, () => arm)
  const f = h.filter((r: any) => r.v > 0)
  const seen = record(f)
  b.write('a', ['v'], 2)
  b.set('d', { v: 4 })
  arm = true
  assert.throws(() => b.take(), (e: unknown) => e === fault) // thrown as it was: the only error
  arm = false
  assert.strictEqual(h[node].broken, true)
  const named = (e: Error): boolean => /is broken, since: the take's commit did not complete.*the fan-out threw/.test(e.message)
  assert.throws(() => h.a[value], named)
  assert.throws(() => h.rowCount(), named)
  assert.throws(() => h.filter(() => true), named)
  assert.throws(() => h.sink({ apply: () => {} }), named)
  b.write('d', ['v'], 5)
  assert.throws(() => b.take(), named) // the next take
  // a view made before the fault is told nothing more, and a read of its
  // rows throws, naming the fault (section 4)
  assert.deepStrictEqual(seen.batches, [])
  assert.throws(() => f[value], named)
  // the runtime goes on
  assert.strictEqual(runtime().spanOwner, null)
  const p = $({ x: 1 }) as any
  const plain = record(p)
  p.at('x').set(2)
  assert.strictEqual(plain.batches.length, 1)
})

test('backed: a plain source written inside a take whose row throws as clause 8 reads it does not break the source: the take commits (B2)', () => {
  // A plain source's settle reads, for a row written twice in the batch,
  // its leaves along the paths written (clause 8). A getter there that
  // threw unwound the commit, and the take's with it when that source was
  // written inside the take: the backed source broke. Now the read counts
  // the row as changed, and the commit completes.
  const one = handTold({ a: { v: 1 } })
  const seen = record(one.h)
  let armed = false
  const row = {
    get g() {
      if (armed) {
        armed = false
        throw new Error('the getter threw')
      }
      return { z: 1 }
    },
  }
  const P = $({ r: row, s: 1 }) as any
  const pSeen = record(P)
  one.t.begin(one.bytes)
  one.t.notice(1 | BEFORE, one.num.a, 1, one.at.a[0], one.at.a[1], 0, 0)
  P.at('r').at('g').at('z').set(2)
  P.at('r').at('g').at('z').set(1)
  armed = true
  one.t.end()
  assert.strictEqual(armed, false) // the settle read the row
  assert.strictEqual(one.h[node].broken, false)
  assert.deepStrictEqual(seen.batches, [[{ op: 'add', key: 'a', row: { v: 1 } }]])
  assert.deepStrictEqual(pSeen.batches.length, 1)
  assert.deepStrictEqual(pSeen.batches[0].map((d) => [d.op, d.key, d.path]), [['update', 'r', []]])
  assert.strictEqual(runtime().spanOwner, null)
})

test('backed: a commit that unwinds before the backed source\'s turn to settle leaves the take to the next commit of the flush: the source is not broken, and every view and sink takes the take once (B2)', () => {
  // A plain source written inside the take is first in the runtime's dirty
  // list; its commit unwinds as it settles (a fault in a node's ingest),
  // before the backed source settles. Before the fix the take's change was
  // dropped with that commit, never told to any view, and the source
  // broke: the take's commit was taken to be the first of the flush.
  const one = handTold({ a: { v: 1 } })
  const seen = record(one.h)
  const f = one.h.filter(() => true)
  const fSeen = record(f)
  conform(f[node])
  const P = $({ x: 0 }) as any
  const fault = new Error('the fan-out threw')
  let arm = false
  faulty(P, fault, () => {
    const was = arm
    arm = false
    return was
  })
  one.t.begin(one.bytes)
  one.t.notice(1 | BEFORE, one.num.a, 1, one.at.a[0], one.at.a[1], 0, 0)
  P.at('x').set(1) // P first in the dirty list
  arm = true
  assert.throws(() => one.t.end(), (e: unknown) => e === fault) // the one error, as it was thrown
  assert.strictEqual(one.h[node].broken, false)
  assert.deepStrictEqual(seen.batches, [[{ op: 'add', key: 'a', row: { v: 1 } }]])
  assert.deepStrictEqual(fSeen.batches, [[{ op: 'add', key: 'a', row: { v: 1 } }]])
  assert.deepStrictEqual(f[value], { a: { v: 1 } })
  assert.strictEqual(runtime().spanOwner, null)
  assert.strictEqual(runtime().midBatch, false)
})

test('backed: a later commit of the take\'s flush that unwinds does not break the source: the take\'s own commit completed (B2)', () => {
  // The take's sink writes a plain source (queued, clause 5); that write's
  // commit, the next of the flush, unwinds (a fault in a node's ingest).
  // end() throws its error, but the take's commit completed: every view and
  // sink took the take, and the source goes on.
  const { b, h } = setup({ a: { v: 1 } })
  const P = $({ x: 0 }) as any
  const fault = new Error('the fan-out threw')
  let arm = false
  faulty(P, fault, () => {
    const was = arm
    arm = false
    return was
  })
  let go = false
  h.sink({ apply: () => {
    if (!go) return
    go = false
    P.at('x').set(1)
  } })
  const f = h.filter(() => true)
  const seen = record(f)
  switched(b)
  b.set('c', { v: 3 })
  go = arm = true
  assert.throws(() => b.take(), (e: unknown) => e === fault)
  assert.strictEqual(h[node].broken, false)
  assert.deepStrictEqual(seen.batches, [[{ op: 'add', key: 'c', row: { v: 3 } }]])
  assert.strictEqual(P.at('x')[value], 1)
  b.set('d', { v: 4 })
  b.take() // the source goes on
  assert.deepStrictEqual(seen.batches[1], [{ op: 'add', key: 'd', row: { v: 4 } }])
  assert.deepStrictEqual(Object.keys(h[value]), ['a', 'c', 'd'])
})

test('backed: a sink asked for inside a take whose commit is dropped is refused, naming the fault; end() throws both errors (section 4, B2)', () => {
  // The fault is recorded as the commit is dropped, before the take's
  // deferred attaches run. Before the fix the sink attached first, its
  // first state read from a backing that showed the dropped take (z),
  // which no view was ever given, and the source broke just after.
  const ref = new RefBacking({ rows: { a: { n: 1 } } })
  let hook: (() => void) | null = null
  const wrapped: RowBacking = {
    bind: (t: Teller) =>
      ref.bind({
        begin: (bytes) => t.begin(bytes),
        notice: (...a) => {
          t.notice(...a)
          const f = hook
          hook = null
          f?.()
        },
        again: (...a) => t.again(...a),
        end: () => t.end(),
        abort: (r) => t.abort(r),
      }),
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  const h = backed(wrapped)
  const fault = new Error('the fan-out threw')
  let arm = false
  faulty(h, fault, () => arm)
  switched(ref)
  const inits: unknown[] = []
  let applied = 0
  const recs: unknown[] = []
  hook = () => {
    h.sink({ init: (m: Map<string, unknown>) => inits.push([...m]), apply: () => applied++ })
    h.connect(recs) // waits for the commit too
  }
  ref.set('z', { n: 99 })
  const named = /is broken, since: the take's commit did not complete.*the fan-out threw/
  arm = true
  assert.throws(
    () => ref.take(),
    (e: unknown) => {
      if (!(e instanceof AggregateError)) return false
      const [first, ...rest] = e.errors
      return first === fault && rest.length === 2 && rest.every((x) => named.test((x as Error).message))
    },
  )
  arm = false
  assert.strictEqual(hook, null) // the hook ran, inside the take
  assert.deepStrictEqual(inits, []) // never attached: no first state with z
  assert.deepStrictEqual(recs, [])
  assert.strictEqual(applied, 0)
  assert.strictEqual(h[node].broken, true)
  assert.throws(() => h.sink({ apply: () => {} }), named) // as one asked for after
  assert.strictEqual(runtime().spanOwner, null)
})

test('backed: an operator that throws as a take\'s commit settles is isolated: the take commits and the source is not broken; end() throws clause 4\'s AggregateError naming the row by its text key (B2, SCHEDULE 5)', () => {
  // Until SCHEDULE_VERSION 5 the map's throw unwound the take's commit and
  // broke the source. Now the map leaves the row out (clause 4) and asks
  // again when the row next changes; every other view takes the take.
  for (const numbering of ['arrival', { seed: 3 }] as const) {
    const b = new RefBacking({ rows: { a: { v: 1 }, c: { v: 3 } }, numbering })
    const h = backed(b)
    b.take()
    const mapErr = new Error('the map threw')
    const m = h.map((r: any) => {
      if (r.v === 2) throw mapErr
      return r.v * 10
    })
    const f = h.filter((r: any) => r.v > 0)
    const seen = record(f)
    const mSeen = record(m)
    b.write('a', ['v'], 2)
    b.set('d', { v: 4 })
    assert.throws(
      () => b.take(),
      (e: any) =>
        e instanceof AggregateError &&
        e.message === 'data: 1 view(s) failed during commit' &&
        e.errors.length === 1 &&
        e.errors[0].cause === mapErr &&
        e.errors[0].message === 'data: map threw on row "a" — left out of that view until the row changes',
    )
    assert.strictEqual(h[node].broken, false)
    // reads, views and sinks go on
    assert.deepStrictEqual(h.a[value], { v: 2 })
    assert.strictEqual(h.rowCount(), 3)
    assert.deepStrictEqual(seen.batches, [[{ op: 'update', key: 'a', row: { v: 2 }, prev: { v: 1 }, path: [] }, { op: 'add', key: 'd', row: { v: 4 } }]])
    assert.deepStrictEqual(mSeen.batches, [[{ op: 'remove', key: 'a', prev: 10 }, { op: 'add', key: 'd', row: 40 }]])
    assert.deepStrictEqual(m[value], { c: 30, d: 40 })
    assert.deepStrictEqual(Object.keys(h.filter(() => true)[value]), ['a', 'c', 'd'])
    // the row comes back when the map no longer throws on it
    b.write('a', ['v'], 5)
    b.take()
    assert.deepStrictEqual(mSeen.batches[1], [{ op: 'add', key: 'a', row: 50 }])
    assert.deepStrictEqual(m[value], { a: 50, c: 30, d: 40 })
    assert.strictEqual(runtime().spanOwner, null)
  }
})

test('backed: a sink asked for inside a take where an operator throws attaches at the take\'s commit as usual: the commit completes, so the source is not broken (section 4, SCHEDULE 5)', () => {
  const ref = new RefBacking({ rows: { a: { n: 1 } } })
  let hook: (() => void) | null = null
  const wrapped: RowBacking = {
    bind: (t: Teller) =>
      ref.bind({
        begin: (bytes) => t.begin(bytes),
        notice: (...a) => {
          t.notice(...a)
          const f = hook
          hook = null
          f?.()
        },
        again: (...a) => t.again(...a),
        end: () => t.end(),
        abort: (r) => t.abort(r),
      }),
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  const h = backed(wrapped)
  const mapErr = new Error('the map threw')
  h.map((r: any) => {
    if (r.n === 99) throw mapErr
    return r.n
  })
  switched(ref)
  const inits: unknown[] = []
  let applied = 0
  hook = () => {
    h.sink({ init: (m: Map<string, unknown>) => inits.push([...m]), apply: () => applied++ })
  }
  ref.set('z', { n: 99 })
  assert.throws(
    () => ref.take(),
    (e: unknown) => e instanceof AggregateError && e.errors.length === 1 && (e.errors[0] as Error).cause === mapErr && /map threw on row "z"/.test((e.errors[0] as Error).message),
  )
  assert.strictEqual(hook, null) // the hook ran, inside the take
  assert.deepStrictEqual(inits, [[['a', { n: 1 }], ['z', { n: 99 }]]]) // the take's settled state
  assert.strictEqual(applied, 0) // from the next commit on (clause 7)
  assert.strictEqual(h[node].broken, false)
  ref.set('y', { n: 2 })
  ref.take()
  assert.strictEqual(applied, 1)
  assert.strictEqual(runtime().spanOwner, null)
})

// ── the backing's faults, wherever data meets them (BACKING.md section 4) ────

// A backing over the reference backing whose pass(), read(), find(),
// size() and numOf() can be made to throw, and whose notices' rows can be
// given bytes the decoder refuses (tag 0xEE: SHAPES 4's tags are 1 to 10).
// hook.fn runs once, after the next notice.
function faultable(rows: Record<string, unknown>): {
  ref: RefBacking
  h: any
  arm: { pass: boolean; read: boolean; find: boolean; size: boolean; numOf: boolean; bad: boolean; badRead: boolean }
  hook: { fn: (() => void) | null }
} {
  const ref = new RefBacking({ rows })
  const arm = { pass: false, read: false, find: false, size: false, numOf: false, bad: false, badRead: false }
  const hook: { fn: (() => void) | null } = { fn: null }
  let bytes: Uint8Array | null = null
  const fails = (call: keyof typeof arm): void => {
    if (arm[call]) throw new Error(`the backing failed a ${call}`)
  }
  // badRead: a row read by key, by number or in a pass comes with bytes the
  // decoder refuses (tag 0xEE), in a copy
  const spoil = (found: boolean, o: RowRead): boolean => {
    if (found && arm.badRead) {
      const b = new Uint8Array(o.buf.subarray(o.at, o.at + o.len))
      b[0] = 0xee
      o.buf = b
      o.at = 0
    }
    return found
  }
  const backing: RowBacking = {
    bind: (t: Teller) =>
      ref.bind({
        begin: (b) => {
          bytes = b
          t.begin(b)
        },
        notice: (flags, num, ver, at, len, pat, plen) => {
          if (arm.bad && at >= 0) (bytes as Uint8Array)[at] = 0xee
          t.notice(flags, num, ver, at, len, pat, plen)
          const f = hook.fn
          hook.fn = null
          f?.()
        },
        again: (...a) => t.again(...a),
        end: () => t.end(),
        abort: (r) => t.abort(r),
      }),
    size: () => (fails('size'), ref.size()),
    find: (k, o) => (fails('find'), spoil(ref.find(k, o), o)),
    read: (n, o) => (fails('read'), spoil(ref.read(n, o), o)),
    numOf: (k) => (fails('numOf'), ref.numOf(k)),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => (fails('pass'), ref.pass(o, () => (spoil(true, o), v()))),
    listen: (on, f) => ref.listen(on, f),
  }
  const h = backed(backing)
  ref.take()
  return { ref, h, arm, hook }
}

// After a backing's fault: the source is broken, every later read and take
// throws naming the fault, no sink was told any of the take, and a plain
// source on the runtime still commits.
function brokenBy(ref: RefBacking, h: any, named: RegExp, sinks: { batches: unknown[] }[]): void {
  assert.strictEqual(h[node].broken, true)
  const said = (e: Error): boolean => /is broken, since/.test(e.message) && named.test(e.message)
  assert.throws(() => h.a[value], said, 'a later read')
  ref.set('z', { v: 26 })
  assert.throws(() => ref.take(), said, 'a later take')
  for (const s of sinks) assert.deepStrictEqual(s.batches, [], 'no sink is told the take')
  const p = $({ x: 1 }) as any
  const plain = record(p)
  p.at('x').set(2)
  assert.strictEqual(plain.batches.length, 1)
  assert.strictEqual(runtime().spanOwner, null)
  assert.strictEqual(runtime().midBatch, false)
}

// The flush's error when a backed source broke in a commit that went on:
// clause 4's AggregateError, the source's fault in it once (BACKING.md
// section 4), and nothing else for it.
function namedOnce(e: unknown, h: any, named: RegExp, what: string): void {
  assert.ok(e instanceof AggregateError, `${what}: clause 4's AggregateError`)
  assert.strictEqual(e.errors.length, 1, `${what}: the fault, once`)
  assert.strictEqual(e.errors[0], h[node].fault, `${what}: the source's own fault`)
  assert.match((e.errors[0] as Error).message, named, what)
  assert.strictEqual(e.message, 'data: 1 error(s) during commit: 1 backed source(s) broke', what)
}

test('backed: bytes the decoder refuses, wherever a take\'s commit meets them, break the source and never unwind the commit: the fault is named once, no sink of the source\'s family is told the take, a view that settled with part of it is not read, and a plain source written in the take commits (BACKING.md section 4)', () => {
  // Until this rule the fault unwound the take's commit when a view met it
  // (a plain source written inside the take lost its write for good), and
  // when only a sink met it (the translator reads the rows as the sinks are
  // told) the commit had gone on: sinks on the source's length() and keys()
  // were told the take, and two translators named the fault twice.
  const named = /the backing gave a row whose bytes are not a value \(BACKING\.md section 4\): value tag 238/
  const shapes = [
    'a filter with a sink',
    'a filter, and a length() made after it',
    'a map with a sink',
    'a group with a sink',
    'sum alone',
    'a sink alone',
    'sinks on the source and on its length()',
    'a sink on its length(), then one on a values view of it',
    'sinks on the source and on its keys()',
    'a sink on the source and one on a values view of it',
    'two views of it heard as records',
  ] as const
  for (const shape of shapes) {
    const { ref, h, arm, hook } = faultable({ a: { v: 1 }, b: { v: 2 } })
    const sinks: { batches: unknown[] }[] = []
    let spoiled: any = null // a view that settled in the take's commit
    let waiting: any = null // a view of the source after the fault on the commit's agenda: not settled
    let lengthRecs: unknown[] | null = null
    const tapped: unknown[] = []
    if (shape === 'a filter with a sink') {
      spoiled = h.filter((r: any) => r.v > 0)
      sinks.push(record(spoiled), record(h))
    }
    if (shape === 'a filter, and a length() made after it') {
      sinks.push(record(h.filter((r: any) => r.v > 0)))
      waiting = h.length()
    }
    if (shape === 'a map with a sink') {
      // it reads both rows (a map leaves out a row its function throws on):
      // the second's bytes are refused too, and the fault is still named once
      spoiled = h.map((r: any) => r.v)
      sinks.push(record(spoiled))
    }
    if (shape === 'a group with a sink') {
      spoiled = h.group((r: any) => (r.v > 2 ? 'big' : 'small'))
      sinks.push(record(spoiled))
    }
    if (shape === 'sum alone') spoiled = h.sum('v')
    if (shape === 'a sink alone') sinks.push(record(h), record(h))
    if (shape === 'sinks on the source and on its length()') {
      sinks.push(record(h))
      spoiled = h.length()
      lengthRecs = []
      spoiled.connect(lengthRecs)
    }
    if (shape === 'a sink on its length(), then one on a values view of it') {
      // the length's sink is told before the values view's (they settle in
      // that order); the values view's translator meets the fault: the
      // batches are made before any sink is told, so neither is
      spoiled = h.length()
      lengthRecs = []
      spoiled.connect(lengthRecs)
      sinks.push(record(h.values()))
    }
    if (shape === 'sinks on the source and on its keys()') sinks.push(record(h), record(h.keys()))
    if (shape === 'a sink on the source and one on a values view of it') sinks.push(record(h), record(h.values()))
    if (shape === 'two views of it heard as records') {
      heard(h, (r: unknown) => tapped.push(r))
      heard(h, (r: unknown) => tapped.push(r))
    }
    const tappedFirst = tapped.length
    const lengthFirst = lengthRecs?.length ?? 0
    // a plain source, and a view of it, written inside the take
    const P = $({ x: 0 }) as any
    const pm = P.map((x: number) => x * 2)
    const pSeen = record(P)
    const pmSeen = record(pm)
    switched(ref)
    ref.set('a', { v: 5 })
    ref.set('c', { v: 7 })
    hook.fn = () => P.at('x').set(1)
    arm.bad = true
    let thrown: unknown = null
    try {
      ref.take()
    } catch (e) {
      thrown = e
    }
    arm.bad = false
    assert.strictEqual(hook.fn, null, `${shape}: the write inside the take ran`)
    namedOnce(thrown, h, named, shape)
    // the plain source's commit is the take's: it completed
    assert.deepStrictEqual(pSeen.batches, [[{ op: 'update', key: 'x', row: 1, prev: 0, path: [] }]], shape)
    assert.deepStrictEqual(pmSeen.batches, [[{ op: 'update', key: 'x', row: 2, prev: 0, path: [] }]], shape)
    assert.deepStrictEqual(pm[value], { x: 2 }, shape)
    // no sink of the source's family was told any of the take
    assert.strictEqual(tapped.length, tappedFirst, `${shape}: a heard view's records`)
    assert.strictEqual(lengthRecs?.length ?? 0, lengthFirst, `${shape}: length()'s records`)
    // a view that settled in that commit is not read, nor built on: its
    // state may hold part of the take
    if (spoiled !== null) {
      const said = /is broken, since: the backing gave a row whose bytes are not a value/
      assert.strictEqual(spoiled[node].disposed, false, `${shape}: not stopped`)
      assert.throws(() => spoiled[value], said, `${shape}: a read of a view that settled in the commit`)
      if (spoiled[node].kind === 'scalar') assert.throws(() => spoiled.connect([]), said, `${shape}: a subscription to it`)
      else assert.throws(() => spoiled.filter(() => true), said, `${shape}: a view made on it`)
    }
    // a view of the source that the fault kept from settling gives its last state
    if (waiting !== null) assert.strictEqual(waiting[value], 2, `${shape}: a view that did not settle`)
    brokenBy(ref, h, named, sinks)
  }
})

test('backed: a backing call that throws as a take\'s commit settles (pass, read, find) breaks the source, naming it once; the commit completes without the source\'s family: no sink of it is told the take, and a plain source written in the take is (BACKING.md section 4)', () => {
  // pass() and read(): a filter whose dependency moved inside the take
  // sweeps the source at its commit (hasRow reads each row it holds, then
  // one pass); find(): a filter's function reads a row by key. Until this
  // rule the fault unwound the take's commit, and the dependency's own
  // write, made inside the take, was lost with it.
  for (const call of ['pass', 'read', 'find'] as const) {
    const { ref, h, arm, hook } = faultable({ a: { v: 1 }, b: { v: 2 } })
    const D = $({ t: 0 }) as any
    const f =
      call === 'find'
        ? h.filter((r: any) => {
            if (arm.find) void h.b[value]
            return r.v > 0
          })
        : h.filter((r: any) => r.v > D.at('t')[value], D)
    const sinks = [record(f), record(h)]
    const dSeen = record(D)
    switched(ref)
    hook.fn = () => {
      D.at('t').set(0.5) // inside the take
      arm[call] = true
    }
    ref.set('a', { v: 5 })
    const named = new RegExp(`the backing's ${call}\\(\\) threw \\(BACKING\\.md section 3\\): the backing failed a ${call}`)
    let thrown: unknown = null
    try {
      ref.take()
    } catch (e) {
      thrown = e
    }
    arm[call] = false
    namedOnce(thrown, h, named, call)
    assert.ok(((thrown as AggregateError).errors[0] as Error).cause instanceof Error, call)
    assert.strictEqual(f[node].disposed, false, call) // not stopped: the fault is not the filter's
    assert.deepStrictEqual(dSeen.batches, [[{ op: 'update', key: 't', row: 0.5, prev: 0, path: [] }]], call)
    brokenBy(ref, h, named, sinks)
    D.at('t').set(1) // the dependency commits, the filter cut off
    assert.strictEqual(D.at('t')[value], 1)
    assert.strictEqual(dSeen.batches.length, 2, call)
  }
})

test('backed: a backing\'s fault met in a plain source\'s commit, outside any take, breaks the source and never unwinds that commit: the plain source\'s sinks and sibling views are told, a filter that met it leaves the row out, another view is stopped, and the fault is named once (BACKING.md section 4, SCHEDULE clause 4)', () => {
  // Until this rule the fault unwound the plain source's commit: its sinks,
  // and the views after the one that met it, lost the write for good, and
  // the views before it held it (a half-applied graph).
  const named = /the backing's find\(\) threw \(BACKING\.md section 3\): the backing failed a find/
  {
    const { h, arm } = faultable({ a: { v: 1 } })
    const hs = h.sum('v') // a view of the source that does not settle in this commit
    const P = $({ x: 1 }) as any
    const before = P.map((r: number) => r * 10) // settles before the views that meet the fault
    let reads = false
    const F1 = P.filter(() => {
      if (reads) void h.a[value]
      return true
    })
    const F1b = P.filter(() => {
      if (reads) void h.a[value] // meets it after F1: the same fault
      return true
    })
    const R = P.reduce((acc: number, r: number) => {
      if (reads) void h.a[value]
      return acc + r
    }, 0)
    const after = P.map((r: number) => r + 1)
    const total = P.sum()
    const pSeen = record(P)
    const bSeen = record(before)
    const aSeen = record(after)
    reads = arm.find = true
    let thrown: unknown = null
    try {
      P.at('y').set(2)
    } catch (e) {
      thrown = e
    }
    reads = arm.find = false
    namedOnce(thrown, h, named, 'a plain commit')
    assert.deepStrictEqual(P[value], { x: 1, y: 2 })
    assert.deepStrictEqual(pSeen.batches, [[{ op: 'add', key: 'y', row: 2 }]])
    assert.deepStrictEqual(bSeen.batches, [[{ op: 'add', key: 'y', row: 20 }]])
    assert.deepStrictEqual(aSeen.batches, [[{ op: 'add', key: 'y', row: 3 }]])
    assert.deepStrictEqual(before[value], { x: 10, y: 20 })
    assert.deepStrictEqual(after[value], { x: 2, y: 3 })
    assert.strictEqual(total[value], 3)
    // the filters left the row out (clause 4), with no error of their own
    assert.strictEqual(F1[node].disposed, false)
    assert.deepStrictEqual(F1[value], { x: 1 })
    assert.deepStrictEqual(F1b[value], { x: 1 })
    // the reduce is stopped, as any other view whose function throws
    assert.strictEqual(R[node].disposed, true)
    // a view of the source that did not settle in that commit gives its last state
    assert.strictEqual(hs[value], 1)
    assert.strictEqual(h[node].broken, true)
    // the next write: the source broke before this commit, so a read of it
    // is the filter's own throw on the row, naming the break
    reads = true
    assert.throws(
      () => P.at('z').set(3),
      (e: any) =>
        e instanceof AggregateError &&
        e.errors.length === 2 && // F1 and F1b (the reduce was stopped)
        e.errors.every(
          (x: any) =>
            x.message === 'data: filter threw on row "z" — left out of that view until the row changes' &&
            /is broken, since: the backing's find\(\) threw/.test(x.cause.message),
        ),
    )
    reads = false
    assert.deepStrictEqual(after[value], { x: 2, y: 3, z: 4 })
    assert.deepStrictEqual(pSeen.batches[1], [{ op: 'add', key: 'z', row: 3 }])
  }
  // a filter over the source whose dependency is a plain source: the
  // dependency's commit, outside any take, sweeps the source, and read()
  // and pass() throw
  {
    const { h, arm } = faultable({ a: { v: 1 }, b: { v: 2 } })
    const D = $({ t: 0 }) as any
    const f = h.filter((r: any) => r.v > D.at('t')[value], D)
    const fSeen = record(f)
    const dSeen = record(D)
    const g = D.map((x: number) => x + 100) // made after the filter
    const gSeen = record(g)
    arm.pass = arm.read = true
    let thrown: unknown = null
    try {
      D.at('t').set(1.5)
    } catch (e) {
      thrown = e
    }
    arm.pass = arm.read = false
    namedOnce(thrown, h, /the backing's read\(\) threw \(BACKING\.md section 3\): the backing failed a read/, 'a dependency\'s commit')
    assert.deepStrictEqual(dSeen.batches, [[{ op: 'update', key: 't', row: 1.5, prev: 0, path: [] }]])
    assert.deepStrictEqual(gSeen.batches, [[{ op: 'update', key: 't', row: 101.5, prev: 100, path: [] }]])
    assert.deepStrictEqual(g[value], { t: 101.5 })
    assert.deepStrictEqual(fSeen.batches, [])
    assert.strictEqual(f[node].disposed, false) // a view of the source: left as it is, not read
    assert.throws(() => f[value], /is broken, since: the backing's read\(\) threw/)
    D.at('u').set(7) // the dependency goes on, the filter cut off
    assert.deepStrictEqual(g[value], { t: 101.5, u: 107 })
    assert.strictEqual(dSeen.batches.length, 2)
  }
})

test('backed: a backing call that throws in a read, or bytes it gives that the decoder refuses, outside a take or inside a batch, breaks the source, naming it, and is thrown (BACKING.md section 4)', () => {
  const cases: [keyof ReturnType<typeof faultable>['arm'], (h: any) => unknown, string][] = [
    ['find', (h) => h.a[value], 'a read by key'],
    ['find', (h) => versionOf(h, 'a'), 'versionOf'],
    ['size', (h) => h.rowCount(), 'rowCount'],
    ['pass', (h) => h[value], '[value]'],
    ['pass', (h) => h.first(), 'first()'],
    ['pass', (h) => h.last(), 'last()'],
    ['numOf', (h) => h.filter(() => true).at('a')[value], "a view's read by key"],
    ['badRead', (h) => h.a[value], 'a read by key'],
    ['badRead', (h) => h[value], '[value]'],
    ['badRead', (h) => h.filter(() => true).at('a')[value], "a view's read by key"],
  ]
  for (const inBatch of [false, true])
    for (const [call, read, what] of cases) {
      const { ref, h, arm } = faultable({ a: { v: 1 } })
      if (what === "a view's read by key") read(h) // makes a view first; the read below makes a text key a row number
      arm[call] = true
      const named =
        call === 'badRead'
          ? /the backing gave a row whose bytes are not a value \(BACKING\.md section 4\): value tag 238 at byte 0/
          : new RegExp(`the backing's ${call}\\(\\) threw \\(BACKING\\.md section 3\\): the backing failed a ${call}`)
      assert.throws(() => (inBatch ? batch(() => read(h)) : read(h)), named, `${call}, ${what}${inBatch ? ', inside a batch' : ''}`)
      arm[call] = false
      brokenBy(ref, h, named, [])
    }
  // a filter or a map over a plain source, read inside a batch, whose
  // function reads the backed source: a row the function throws on is left
  // out of that read, but the backing's fault is not the function's own:
  // it is thrown
  for (const op of ['filter', 'map'] as const) {
    const { ref, h, arm } = faultable({ a: { v: 1 } })
    const P = $({ x: 1 }) as any
    let once = false
    const reads = (r: number): number => {
      if (once) {
        once = false
        arm.find = true
        try {
          void h.a[value]
        } finally {
          arm.find = false
        }
      }
      return r
    }
    const F = op === 'filter' ? P.filter((r: number) => reads(r) > 0) : P.map(reads)
    const named = /the backing's find\(\) threw \(BACKING\.md section 3\): the backing failed a find/
    assert.throws(
      () =>
        batch(() => {
          P.at('x').set(2)
          once = true
          void F[value]
        }),
      named,
      op,
    )
    assert.deepStrictEqual(F[value], { x: 2 }, op)
    brokenBy(ref, h, named, [])
  }
})

test('backed: a row read by number as a take\'s commit settles (the row that comes into a limit window) whose read() throws breaks the source, naming the read() once; the window is not stopped and its sink is told nothing (BACKING.md section 4)', () => {
  const { ref, h, arm, hook } = faultable({ a: { v: 1 }, b: { v: 2 }, c: { v: 3 }, d: { v: 4 } })
  const w = h.az('v').limit(2)
  const seen = record(w)
  ref.take() // the take that turns listening on reads every row again (B5)
  assert.deepStrictEqual(w[value].map((r: any) => r.v), [1, 2])
  hook.fn = () => {
    arm.read = true // after the take's notice: the commit reads c by number
  }
  ref.remove('a')
  const named = /the backing's read\(\) threw \(BACKING\.md section 3\): the backing failed a read/
  let e: unknown = null
  try {
    ref.take()
  } catch (x) {
    e = x
  }
  arm.read = false
  namedOnce(e, h, named, 'the window')
  assert.strictEqual(w[node].disposed, false, 'the window is the source\'s, not stopped as a view whose function threw')
  brokenBy(ref, h, named, [seen])
})

test('backed: a reactive compare whose threshold throws leaves every row out, names them by text key in text order, and takes them back when the threshold moves again (SCHEDULE 5)', () => {
  // the threshold object's valueOf throws, so the compare throws on every
  // row it reads; a seeded numbering, so the rows' numbers are not in
  // their keys' order: the error names text keys, in text order
  const b = new RefBacking({ rows: { c: { v: 3 }, a: { v: 1 }, b: { v: 2 }, d: { v: 4 } }, numbering: { seed: 5 } })
  const h = backed(b)
  b.take()
  const P = $({ t: 0 })
  const gt = h.gt('v', P.at('t'))
  const seen = record(gt)
  conform(gt[node])
  switched(b)
  const bad = {
    valueOf(): number {
      throw new Error('no number')
    },
  }
  assert.throws(
    () => P.at('t').set(bad),
    (e: any) =>
      e instanceof AggregateError &&
      e.message === 'data: 1 view(s) failed during commit' &&
      e.errors[0].message === 'data: gt threw on 4 rows ("a", "b", "c", and 1 more) — left out of that view until they change',
  )
  assert.deepStrictEqual(gt[value], {})
  assert.strictEqual(h[node].broken, false)
  // a take while it throws: the row is asked again and left out again
  b.set('a', { v: 10 })
  assert.throws(() => b.take(), (e: any) => e instanceof AggregateError && /gt threw on row "a"/.test(e.errors[0].message))
  assert.deepStrictEqual(gt[value], {})
  // the threshold moves again: every row is asked again
  P.at('t').set(2)
  assert.deepStrictEqual(Object.keys(gt[value]).sort(), ['a', 'c', 'd'])
  assert.strictEqual(seen.batches.length, 2) // the removes, then the adds
})

test('backed: end() and abort() throw clause 4\'s AggregateError when an attach asked for during the take fails; the take is closed (B2)', () => {
  const closed = (): void => {
    assert.strictEqual(runtime().spanOwner, null)
    assert.strictEqual(runtime().midBatch, false)
    const p = $({ x: 1 }) as any
    const plain = record(p)
    p.at('x').set(2) // commits at once: data's batch is closed
    assert.strictEqual(plain.batches.length, 1)
  }
  const initThrew = (): { init(): void; apply(): void } => ({
    init: () => {
      throw new Error('the init threw')
    },
    apply: () => {},
  })
  // end(), in a take that commits: the commit completes, the source is not broken
  const one = handTold({ a: { v: 1 } })
  const seen = record(one.h)
  one.t.begin(one.bytes)
  one.t.notice(1 | BEFORE, one.num.a, 1, one.at.a[0], one.at.a[1], 0, 0)
  one.h.sink(initThrew()) // waits for the take's commit (clause 7)
  assert.throws(() => one.t.end(), (e: unknown) => e instanceof AggregateError && /the init threw/.test(String((e as AggregateError).errors[0])))
  assert.deepStrictEqual(seen.batches, [[{ op: 'add', key: 'a', row: { v: 1 } }]])
  assert.strictEqual(one.h[node].broken, false)
  closed()
  // end(), in a take that commits nothing: the attach runs as the batch closes
  const two = handTold({ a: 1 })
  two.t.begin(two.bytes)
  two.h.sink(initThrew())
  assert.throws(() => two.t.end(), (e: unknown) => e instanceof AggregateError && /attach\(es\) failed when the batch closed/.test((e as Error).message))
  assert.strictEqual(two.h[node].broken, false)
  closed()
  // abort(): the source is broken first, so the attach it closes fails on that
  const three = handTold({ a: { v: 1 } })
  three.t.begin(three.bytes)
  three.t.notice(1 | BEFORE, three.num.a, 1, three.at.a[0], three.at.a[1], 0, 0)
  three.h.sink({ apply: () => {} })
  assert.throws(
    () => three.t.abort('the kernel take failed'),
    (e: unknown) => e instanceof AggregateError && /is broken, since: the shell aborted a take.*the kernel take failed/.test(String((e as AggregateError).errors[0])),
  )
  assert.strictEqual(three.h[node].broken, true)
  closed()
})

test('backed: end() may throw clause 4\'s AggregateError after a completed commit; the source is not broken', () => {
  const { b, h } = setup({ a: 1 })
  const seen = record(h)
  h.sink({ apply: () => { throw new Error('a sink threw') } })
  b.set('a', 2)
  assert.throws(() => b.take(), (e: unknown) => e instanceof AggregateError && /a sink threw/.test(String((e as AggregateError).errors[0])))
  assert.deepStrictEqual(seen.batches, [[{ op: 'update', key: 'a', row: 2, prev: 1, path: [] }]])
  assert.strictEqual(h[node].broken, false)
  assert.strictEqual(h.a[value], 2)
  b.set('a', 3)
  assert.throws(() => b.take(), AggregateError)
  assert.strictEqual(seen.batches.length, 2)
})

test('backed: the notice flags are SHAPES 10.6 field 1, by their literal numbers', () => {
  // the shared constants against the numbers fero's SHAPES 10.6 gives, not
  // against each other: the reference backing uses the same constants, so
  // C2 alone could not see one of them moved to another bit
  assert.strictEqual(TYPE_MASK, 3)
  assert.strictEqual(BEFORE, 4)
  assert.strictEqual(SAME, 8)
  assert.strictEqual(FIELDS, 16)
  assert.strictEqual(OUT, 32)
  // and a take told with the numbers themselves
  const { t, h, bytes, at, num } = handTold({ a: { v: 1 }, b: { v: 2 }, c: 3 })
  const { batches } = record(h)
  t.begin(bytes)
  t.notice(1 | 4, num.a, 1, at.a[0], at.a[1], 1, 0) // insert; the row before follows: none
  t.notice(0 | 4, num.b, 1, at.b[0], at.b[1], at.a[0], at.a[1]) // update; the row before is { v: 1 }
  t.notice(0 | 4 | 8, num.c, 1, -1, 0, at.c[0], at.c[1]) // the record left c as it was
  t.notice(0, num.a, 2, at.c[0], at.c[1], -1, 0) // a's second notice: no row before (bit 2 clear)
  t.end()
  t.begin(bytes)
  t.notice(2 | 4 | 32, num.c, 3, -1, 0, at.c[0], at.c[1]) // remove; the record took c out
  t.end()
  assert.deepStrictEqual(batches, [
    [
      { op: 'add', key: 'a', row: 3 },
      { op: 'update', key: 'b', row: { v: 2 }, prev: { v: 1 }, path: [] },
    ],
    [{ op: 'remove', key: 'c', prev: 3 }],
  ])
  t.begin(bytes)
  assert.throws(() => t.notice(4 | 16, num.a, 4, at.a[0], at.a[1], 1, 0), /broke B3.*bit 4/)
})

test('backed: a disposed backed source ignores later takes', () => {
  const { b, h } = setup({ a: 1 })
  const { batches } = record(h)
  switched(b)
  b.set('a', 2)
  b.take()
  assert.deepStrictEqual(batches, [[{ op: 'update', key: 'a', row: 2, prev: 1, path: [] }]])
  h.dispose()
  // its dispose says listen(false); a backing need not go lean (B7), and
  // this one tells the next take in full (read again: listening went off
  // and on in its window, B5): data ignores it all the same
  b.listen(true, null)
  b.set('a', 3)
  assert.strictEqual(b.take().kind, 'again')
  assert.strictEqual(batches.length, 1)
  assert.strictEqual(h.a[value], 3) // reads still go to the backing
})

test('a row a view left out whose key the backing then fails to give: the source breaks there, and the flush\'s errors name the row as one the backing could not name, and the break once, by its fault (BACKING.md section 3)', () => {
  // The keys of the rows a commit's views meet are mostly in the key cache
  // when the error names them; a user function can drop the cache as the
  // commit settles (it disposes the source's last listener and makes a new
  // one). The key is then read from the backing, and here that read fails.
  const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
  let failKey = false
  const backing: RowBacking = {
    bind: (t: Teller) => ref.bind(t),
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => {
      if (failKey) throw new Error('keyOf failed')
      return ref.keyOf(n)
    },
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  const h = backed(backing) as any
  ref.take()
  const P = $({ t: 0 }) as any
  let armed = false
  let V: any = null
  V = h.filter((_r: any, k: string) => {
    if (!armed) return true
    if (k === 'a') {
      V.dispose() // the source's last listener goes
      h.length() // and a new one comes: the key cache is dropped
      throw new Error('the function threw on a')
    }
    failKey = true // b's key was read before the call; a's is read again when the error names it
    throw new Error('the function threw on b')
  }, P)
  armed = true
  assert.throws(
    () => P.at('t').set(1),
    (e: any) =>
      e instanceof AggregateError &&
      e.message === 'data: 2 error(s) during commit: 1 backed source(s) broke, 1 view(s) failed' &&
      e.errors.length === 2 &&
      e.errors[0] === h[node].fault &&
      e.errors[0].message === 'data: the backing\'s keyOf() threw (BACKING.md section 3): keyOf failed' &&
      e.errors[1].message ===
        'data: filter(rescope) threw on 2 rows ("b", a row the backing could not name) — left out of that view until they change',
  )
  assert.strictEqual(h[node].broken, true)
  assert.throws(() => h.a[value], /is broken, since: the backing's keyOf\(\) threw/)
  const p = $({ x: 1 }) as any
  const plain = record(p)
  p.at('x').set(2)
  assert.strictEqual(plain.batches.length, 1) // a plain source still commits
  // the same as a commit that unwinds is dropped (data's own commit code
  // threw after the view left its rows out): the rows are named as the
  // commit is dropped, and the fault with them, once
  {
    const ref2 = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
    let failKey2 = false
    const h2 = backed({ ...backing, bind: (t: Teller) => ref2.bind(t), find: (k, o) => ref2.find(k, o), read: (n, o) => ref2.read(n, o), numOf: (k) => ref2.numOf(k), pass: (o, v) => ref2.pass(o, v), listen: (on, f) => ref2.listen(on, f), size: () => ref2.size(), keyOf: (n) => {
      if (failKey2) throw new Error('keyOf failed')
      return ref2.keyOf(n)
    } }) as any
    ref2.take()
    const P2 = $({ t: 0 }) as any
    let armed2 = false
    let V2: any = null
    V2 = h2.filter((_r: any, k: string) => {
      if (!armed2) return true
      if (k === 'a') {
        V2.dispose()
        h2.length()
        throw new Error('the function threw on a')
      }
      failKey2 = true
      throw new Error('the function threw on b')
    }, P2)
    const unwound = new Error('the fan-out threw')
    let fanOut = false
    faulty(P2.map((x: number) => x), unwound, () => fanOut) // settles after the filter; its child's ingest throws
    armed2 = fanOut = true
    assert.throws(
      () => P2.at('t').set(1),
      (e: any) =>
        e instanceof AggregateError &&
        e.message === 'data: 3 error(s) during commit: 1 commit(s) did not complete, 1 backed source(s) broke, 1 view(s) failed' &&
        e.errors.length === 3 &&
        e.errors[0] === h2[node].fault &&
        e.errors[0].message === 'data: the backing\'s keyOf() threw (BACKING.md section 3): keyOf failed' &&
        e.errors[1].message === 'data: filter(rescope) threw on 2 rows ("b", a row the backing could not name) — left out of that view until they change' &&
        e.errors[2] === unwound,
    )
    assert.strictEqual(h2[node].broken, true)
  }
})
