// seam/backed.test.ts — a backed source (BACKING.md step 1) by hand, over
// the reference backing (conformance/backing-ref.ts) and over hand-told
// takes for the broken promises. The seeded check against a plain source
// (C2) is conformance/backed.test.ts.

import { test } from 'node:test'
import assert from 'node:assert'
import { backed, $, value, node, versionOf, batch, ingest, lane, HOT, handleFor, Runtime, runtime } from '../api/index.ts'
import { RefBacking } from '../conformance/backing-ref.ts'
import { conform, conformScalar } from '../conformance/harness.ts'
import { deeplyFrozen } from '../conformance/value-kit.ts'
import { encodeValue } from './value.ts'
import { BackedSource } from './backed.ts'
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

// A backing bound to data, listening, with rows already taken.
function setup(rows: Record<string, unknown> = {}): { b: RefBacking; h: any } {
  const b = new RefBacking({ rows })
  const h = backed(b)
  b.take() // the take that turns listening on (B5); its window is empty
  return { b, h }
}

test('backed: backed() binds the backing once and listens to the whole row', () => {
  const { b, h } = setup({ a: 1 })
  assert.strictEqual(b.calls.bind, 1)
  assert.deepStrictEqual(b.listens, [{ on: true, fields: null }])
  assert.ok(h[node] instanceof BackedSource)
  assert.strictEqual(h[node].kind, 'source')
})

test('backed: a read by key is one backing read and one new frozen value', () => {
  const { b, h } = setup({ a: { x: 1, list: [1, { y: 2 }], bin: new Uint8Array([7]) }, n: 5 })
  const calls = (): number[] => [b.calls.find, b.calls.read, b.calls.pass, b.calls.numOf, b.calls.size]
  let before = calls()
  const one = h.get('a')[value]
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
  assert.deepStrictEqual(handleFor(h[node]).get('a')[value], one)
  assert.deepStrictEqual(calls(), [before[0] + 1, before[1], before[2], before[3], before[4]])
})

test('backed: [value], snapshot(), each, rowCount, first/last; each read new and frozen', () => {
  const { h } = setup({ m: { v: 1 }, b: { v: 2 }, z: { v: 3 } })
  const v1 = h[value]
  const v2 = h[value]
  assert.deepStrictEqual(v1, { m: { v: 1 }, b: { v: 2 }, z: { v: 3 } })
  assert.notStrictEqual(v1, v2)
  assert.notStrictEqual(v1.m, v2.m)
  assert.ok(deeplyFrozen(v1) && deeplyFrozen(h.snapshot()))
  const seen: [unknown, unknown][] = []
  h.each((k: unknown, r: unknown) => seen.push([k, r]))
  assert.deepStrictEqual(seen, [['m', { v: 1 }], ['b', { v: 2 }], ['z', { v: 3 }]])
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
  b.set('p', 2)
  b.set('p', 1)
  b.remove('p') // and remove then add of an equal primitive: no phantom either
  b.set('p', 1)
  b.take()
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
  b.write('a', ['v'], 2)
  b.take()
  const [d1] = one.raw[0].rows
  const [d2] = two.raw[0].rows
  assert.strictEqual(d1, d2)
  assert.strictEqual(one.batches[0][0].row, two.batches[0][0].row) // one value, made once
  assert.throws(() => d1.row, /read for its row after its take ended/)
  assert.throws(() => d1.prev, /read for its prev after its take ended/)
  // a record nobody read during the commit throws too
  const lazy: any[] = []
  h.sink({ apply: (bt: any) => lazy.push(bt) })
  b.write('a', ['v'], 3)
  b.take()
  assert.throws(() => lazy[0].rows[0].row, /after its take ended/)
})

test('backed: every write verb throws, naming the backing', () => {
  const { h } = setup({ a: { v: 1 } })
  const verbs: [string, () => unknown][] = [
    ['set', () => h.set('a', 1)],
    ['update', () => h.a.update({ v: 2 })],
    ['set', () => h.a.set('v', 2)],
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
  ref.set('b', 2)
  ref.take() // the switch take
  const inits: unknown[] = []
  const applied: unknown[] = []
  ref.set('a', 10)
  ref.set('c', 30)
  hook = () =>
    h.sink({
      init: (m: Map<string, unknown>) => inits.push(Object.fromEntries(m)),
      apply: (bt: any) => applied.push(bt.rows.map((d: any) => d.key)),
    })
  ref.take()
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
  ref.set('c', 3)
  ref.take() // a read-again take: read() fills the slot with c's key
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
  ref.take() // the switch take; its window is empty
  const seen = record(h)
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
  refA.take()
  refB.take()
  const sumA = A.sum()
  const sumB = B.sum()
  assert.strictEqual(sumA[node].runtime, rtA) // a view commits on its parent's runtime
  const seenA = record(A)
  const seenB = record(B)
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
  assert.throws(() => backed(new RefBacking(), { runtime: 'default' as any }), /takes a Runtime/)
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

test('backed: a broken promise throws, names it, and leaves the runtime able to commit', () => {
  const { t, h, bytes, at, num } = handTold({ a: { v: 1 }, b: 2 })
  const backedSeen: unknown[] = []
  h.sink({ apply: (bt: any) => backedSeen.push(bt.seq) })
  const p = $({ x: 1 }) as any
  const plainCommits: unknown[] = []
  p.sink({ apply: (bt: any) => plainCommits.push(bt.seq) })
  const after = (): void => {
    // the runtime is not left mid-batch: a plain write still commits at once
    const n = plainCommits.length
    p.set('x', Math.random())
    assert.strictEqual(plainCommits.length, n + 1)
  }
  const [aAt, aLen] = at.a
  const cases: [RegExp, () => void][] = [
    [/broke B2.*outside a take/, () => t.notice(BEFORE, num.a, 1, aAt, aLen, 0, 0)],
    [/broke B2.*end\(\) came outside a take/, () => t.end()],
    [/broke B4.*without the row before/, () => {
      t.begin(bytes)
      t.notice(0, num.a, 1, aAt, aLen, -1, 0)
    }],
    [/broke B4.*without the row's bytes while data listens/, () => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, -1, 0, 0, 0)
    }],
    [/broke B3.*took the row out, but the row is not there/, () => {
      t.begin(bytes)
      t.notice(2 | BEFORE | OUT, num.a, 1, -1, 0, 0, 0)
    }],
    [/broke B3.*left the row as it was, but the row is not there/, () => {
      t.begin(bytes)
      t.notice(BEFORE | SAME, num.a, 1, -1, 0, 0, 0)
    }],
    [/broke B6.*row number 7 has no key/, () => {
      t.begin(bytes)
      t.notice(BEFORE, 7 as RowNumber, 1, aAt, aLen, 0, 0)
    }],
    [/broke B5.*more than once/, () => {
      t.begin(bytes)
      t.again(num.b, 0, 0)
      t.again(num.b, 0, 0)
    }],
    // B3: flags and lengths, refused at the notice itself
    [/broke B3.*bits 6 and 7 are 0/, () => {
      t.begin(bytes)
      t.notice(BEFORE | 64, num.a, 1, aAt, aLen, 0, 0)
    }],
    [/broke B3.*bits 6 and 7 are 0/, () => {
      t.begin(bytes)
      t.notice(BEFORE | 128, num.a, 1, aAt, aLen, 0, 0)
    }],
    [/broke B3.*flag bit 4.*whole rows/, () => {
      t.begin(bytes)
      t.notice(BEFORE | 16, num.a, 1, aAt, aLen, 0, 0)
    }],
    [/broke B3.*at least one byte/, () => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, aAt, 0, 0, 0) // a value is never zero bytes
    }],
    [/broke B3.*at least one byte/, () => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, -2, aLen, 0, 0)
    }],
    [/broke B3.*at least one byte/, () => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, aAt, bytes.length, 0, 0) // past the take's bytes
    }],
    [/broke B3.*at least one byte/, () => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, aAt + 0.5, aLen, 0, 0)
    }],
    [/broke B3.*row before/, () => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, aAt, aLen, -2, 0)
    }],
    [/broke B3.*row before/, () => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, aAt, aLen, 0, -1)
    }],
    [/broke B3.*row before/, () => {
      t.begin(bytes)
      t.notice(BEFORE, num.a, 1, aAt, aLen, bytes.length - 1, 2)
    }],
    [/broke B3.*read-again item's row before/, () => {
      t.begin(bytes)
      t.again(num.b, 0, -1)
    }],
    [/broke B3.*read-again item's row before/, () => {
      t.begin(bytes)
      t.again(num.b, -1, 3)
    }],
    [/broke B2.*inside a data call/, () => batch(() => t.begin(bytes))],
    [/broke B2.*the take before had not ended/, () => {
      t.begin(bytes)
      t.begin(bytes)
    }],
  ]
  for (const [re, fn] of cases) {
    assert.throws(fn, re)
    after()
  }
  // a good notice, then a refused one: the take is dropped whole
  t.begin(bytes)
  t.notice(BEFORE, num.a, 1, aAt, aLen, 0, 0)
  assert.throws(() => t.notice(BEFORE, num.b, 1, at.b[0], 0, 0, 0), /broke B3/)
  after()
  assert.deepStrictEqual(backedSeen, []) // no take of these committed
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
  h.dispose()
  b.set('a', 2)
  b.take()
  assert.deepStrictEqual(batches, [])
  assert.strictEqual(h.a[value], 2) // reads still go to the backing
})
