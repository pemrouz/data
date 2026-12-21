// api/sink.test.ts — the function sink and its commit object (data 5:
// fero's data-sink.1 to .4; STATUS.md, "fero's slice 4, part 1").
//
// h.sink((value, c) => …): one call at attach (c.first) and one per commit
// that changed the view, where the object form's init and apply are called
// (SCHEDULE clauses 4, 6 and 7); value is the handle, c one frozen object
// per view per commit, shared by every function sink of the view, with
// c.diff (each entry with its row's version), c.order, c.origin, and
// c.recs()/c.text() made once. A row is frozen when c.diff hands it out,
// and not before.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, value, node, batch, lane, HOT, runtime, Runtime, backed, wireSink } from './index.ts'
import { RefBacking } from '../conformance/backing-ref.ts'

const same = assert.deepStrictEqual

type Call = { value: unknown; c: any }
function record(h: any): Call[] {
  const calls: Call[] = []
  h.sink((v: unknown, c: any) => calls.push({ value: v, c }))
  return calls
}
// an entry as plain data (version kept even when undefined)
const plain = (e: any) => ({ ...e })

test('sink(fn): called at attach with the rows so far, then once per commit that changed the view; value is the handle', () => {
  const d: any = $({ a: { v: 1 }, b: { v: 2 } })
  const f = d.filter((r: any) => r.v > 1)
  const calls = record(f)
  same(calls.length, 1)
  const c0 = calls[0].c
  assert.strictEqual(calls[0].value, f)
  same(c0.first, true)
  same(c0.origin, null)
  same(c0.diff.map(plain), [{ op: 'add', key: 'b', row: { v: 2 }, version: undefined }])
  same(c0.order, undefined)
  // a commit that leaves the view as it was calls nothing
  d.get('a').set('v', 0)
  same(calls.length, 1)
  // a batch of several writes is one commit: one call
  batch(() => {
    d.get('a').set('v', 5)
    d.get('b').set('v', 3)
    d.get('b').set('v', 4)
    d.set('c', { v: 9 })
  })
  same(calls.length, 2)
  const c1 = calls[1].c
  same(c1.first, false)
  assert.strictEqual(calls[1].value, f)
  assert.strictEqual(typeof c1.origin, 'symbol')
  same(c1.diff.map(plain), [
    { op: 'add', key: 'a', row: { v: 5 }, version: undefined },
    { op: 'update', key: 'b', row: { v: 4 }, prev: { v: 2 }, path: ['v'], version: undefined },
    { op: 'add', key: 'c', row: { v: 9 }, version: undefined },
  ])
  // a field delete keeps clause 10a's marker
  d.get('c').set('w', 1)
  d.get('c').get('w').remove()
  same(calls[3].c.diff.map(plain), [
    { op: 'update', key: 'c', row: { v: 9 }, prev: { v: 9, w: 1 }, path: ['w'], deleted: true, version: undefined },
  ])
  d.get('a').remove()
  same(calls[4].c.diff.map(plain), [{ op: 'remove', key: 'a', prev: { v: 5 }, version: undefined }])
})

test('sink(fn): each diff entry carries its row\'s version after the commit, kept when read later', () => {
  const d: any = $({} as Record<string, { v: number }>)
  const w = lane(d)
  w([{ type: HOT.update, key: ['a'], value: { v: 1 } }, { type: HOT.update, key: ['b'], value: { v: 2 } }], [1, 2])
  const all = record(d)
  const big = record(d.gt('v', 1))
  same(all[0].c.diff.map((e: any) => [e.key, e.version]), [['a', 1], ['b', 2]]) // the first call's rows too
  w([
    { type: HOT.update, key: ['a', 'v'], value: 7 },
    { type: HOT.remove, key: ['b'] },
    { type: HOT.insert, key: ['c'], value: { v: 0 } },
  ], [10, 11, 12])
  const c = all[1].c
  // read after later commits: still the versions after its own commit
  w([{ type: HOT.update, key: ['a', 'v'], value: 8 }], [20])
  w([{ type: HOT.update, key: ['c', 'v'], value: 9 }])
  same(c.diff.map((e: any) => [e.op, e.key, e.version]), [['update', 'a', 10], ['remove', 'b', 11], ['add', 'c', 12]])
  same(big[1].c.diff.map((e: any) => [e.op, e.key, e.version]), [['add', 'a', 10], ['remove', 'b', 11]])
  // a write that names none clears it; the row that left a view stays in its source
  same(all[3].c.diff.map((e: any) => [e.op, e.key, e.version]), [['update', 'c', undefined]])
  w([{ type: HOT.update, key: ['a', 'v'], value: 0 }], [30])
  same(big.at(-1)!.c.diff.map((e: any) => [e.op, e.key, e.version]), [['remove', 'a', 30]])
})

test('sink(fn): one commit object per view per commit, shared by its function sinks; recs() and text() made once', () => {
  const d: any = $({ a: { v: 1 } })
  const s = d.az('v')
  const one = record(s)
  const two = record(s)
  const other = record(d)
  const wires: any[] = []
  wireSink(s, (b) => wires.push(b))
  d.set('b', { v: 0 })
  same([one.length, two.length, other.length], [2, 2, 2])
  const c = one[1].c
  assert.strictEqual(two[1].c, c)
  assert.notStrictEqual(other[1].c, c) // another view: its own
  const r = c.recs()
  assert.strictEqual(two[1].c.recs(), r)
  assert.strictEqual(c.recs(), r)
  same(r, wires[1].records) // wireSink's records for the same commit
  same(r, [{ t: 'add', k: 'b', v: { v: 0 }, at: 0 }])
  const t = c.text()
  assert.strictEqual(two[1].c.text(), t)
  same(t, JSON.stringify(wires[1].records))
  assert.strictEqual(c.diff, two[1].c.diff)
  same(c.order, [{ op: 'orderInsert', key: 'b', index: 0 }])
  // the first call: one orderInsert a row, records as wireSink's seq-0 batch
  same(one[0].c.order, [{ op: 'orderInsert', key: 'a', index: 0 }])
  same(one[0].c.recs(), wires[0].records)
  assert.notStrictEqual(one[0].c, two[0].c) // each attach its own first state
  // an update that does not move: no order deltas
  d.get('a').set('v', 0.5)
  same(one[2].c.order, undefined)
  // an unordered view never has any
  same(other[1].c.order, undefined)
})

test('sink(fn): c and its parts are frozen; a row is frozen when c.diff hands it out, not before', () => {
  const d: any = $({ a: { v: 1, s: { d: 1 } } })
  const n = d[node]
  const calls = record(d.filter(() => true))
  const row = { v: 2, s: { d: 2 }, bytes: new Uint8Array([1, 2]) }
  d.set('b', row)
  // the write froze nothing, and neither did the call
  same(Object.isFrozen(row), false)
  same(Object.isFrozen(n.get('a')), false)
  const c = calls[1].c
  assert.ok(Object.isFrozen(c))
  const e = c.diff[0]
  assert.strictEqual(e.row, row) // by reference
  assert.ok(Object.isFrozen(c.diff) && Object.isFrozen(e) && Object.isFrozen(row) && Object.isFrozen(row.s))
  same(Object.isFrozen(row.bytes), false) // bytes cannot be frozen
  assert.throws(() => {
    ;(e.row as any).v = 3
  }, TypeError)
  assert.throws(() => {
    ;(c.diff as any).push(1)
  }, TypeError)
  assert.throws(() => {
    c.first = true
  }, TypeError)
  // the store keeps working: a frozen row is never written in place
  d.get('b').get('s').set('d', 5)
  same(d.get('b')[value].s.d, 5)
  same(row.s.d, 2)
  const r = calls[2].c.recs()
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r[0]))
})

test('sink(fn): clause 7 — an attach inside an open batch runs at its commit with the settled state, told nothing twice', () => {
  const d: any = $({ a: { v: 1 } })
  let calls: Call[] = []
  batch(() => {
    d.set('b', { v: 2 })
    calls = record(d)
    same(calls.length, 0) // waits for the batch's commit
    d.set('c', { v: 3 })
  })
  same(calls.length, 1)
  same(calls[0].c.first, true)
  same(calls[0].c.diff.map((e: any) => e.key), ['a', 'b', 'c'])
  d.set('e', { v: 5 })
  same(calls.length, 2)
  same(calls[1].c.diff.map((e: any) => e.key), ['e'])
  // an attach from inside an effect: its first state has the commit in it
  const inner: Call[][] = []
  const fx = d.sink((_v: unknown, c: any) => {
    if (!c.first && inner.length === 0) inner.push(record(d))
  })
  d.set('f', { v: 6 })
  same(inner[0].length, 1)
  same(inner[0][0].c.diff.map((e: any) => e.key), ['a', 'b', 'c', 'e', 'f'])
  d.set('g', { v: 7 })
  same(inner[0].length, 2)
  same(inner[0][1].c.diff.map((e: any) => e.key), ['g'])
  fx.dispose()
})

test('sink(fn): clauses 4 and 6 — a sink that throws is isolated; c.origin names the commit\'s origin; dispose stops the calls', () => {
  const rt = new Runtime()
  const d: any = $({ a: 1 } as Record<string, number>, { runtime: rt })
  const mine = Symbol('mine')
  const got: unknown[] = []
  const bad = d.sink((_v: unknown, c: any) => {
    if (!c.first) throw new Error('boom')
  })
  const sub = d.sink((_v: unknown, c: any) => got.push(c.origin))
  assert.throws(() => rt.withOrigin(mine, () => d.set('a', 2)), (e: any) => e instanceof AggregateError && /boom/.test(e.errors[0].message))
  same(got, [null, mine])
  bad.dispose()
  sub.dispose()
  d.set('a', 3)
  same(got, [null, mine])
})

test('sink(fn): on a disposed view the first call has its last state and no version, and no call follows', () => {
  const d: any = $({} as Record<string, { v: number }>)
  lane(d)([{ type: HOT.update, key: ['a'], value: { v: 1 } }], [5])
  const f = d.filter(() => true)
  f.dispose()
  lane(d)([{ type: HOT.update, key: ['b'], value: { v: 2 } }], [6])
  const calls = record(f)
  same(calls.length, 1)
  same(calls[0].c.diff.map(plain), [{ op: 'add', key: 'a', row: { v: 1 }, version: undefined }])
  lane(d)([{ type: HOT.update, key: ['c'], value: { v: 3 } }], [7])
  same(calls.length, 1)
})

test('sink(fn): over a backed source, text keys, rows made, the backing\'s versions; none for a remove', () => {
  const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
  const h: any = backed(ref)
  ref.take()
  const calls = record(h.az('v'))
  same(calls[0].c.diff.map((e: any) => [e.key, e.row.v, typeof e.version]), [['a', 1, 'number'], ['b', 2, 'number']])
  ref.set('a', { v: 9 }, 50)
  ref.remove('b', undefined, 51)
  ref.take()
  same(calls[1].c.diff.map((e: any) => [e.op, e.key, e.version]), [['update', 'a', 50], ['remove', 'b', undefined]])
  same(calls[1].c.recs().map((r: any) => [r.t, r.k]), [['remove', 'b'], ['update', 'a']])
})

test('sink(fn): refused on a scalar and on a child path, as the object form is; a mirror moved gives its diff', () => {
  const d: any = $({ a: { v: 1 }, b: { v: 2 } })
  assert.throws(() => d.sum('v').sink(() => {}), /attaches to collection views/)
  assert.throws(() => d.get('a').sink(() => {}), /not a child path/)
  assert.throws(() => d.sink(42), /takes a function \(value, c\)/)
  const lo = d.filter((r: any) => r.v < 2)
  const hi = d.filter((r: any) => r.v >= 2)
  const m = lo.mirror()
  const calls = record(m)
  m.set(hi)
  same(calls[1].c.diff.map((e: any) => [e.op, e.key]).sort(), [['add', 'b'], ['remove', 'a']])
  assert.strictEqual(calls[1].value, m)
  same(runtime() instanceof Runtime, true)
})

test('sink(fn): text() is made once a commit, for every sink and every ask', () => {
  const d: any = $({ a: { v: 1 } })
  const a = record(d)
  const b = record(d)
  const real = JSON.stringify
  let made = 0
  JSON.stringify = function (this: unknown, ...args: any[]) {
    made++
    return (real as any).apply(this, args)
  } as typeof JSON.stringify
  try {
    d.set('b', { v: 2 })
    const t = a[1].c.text()
    assert.strictEqual(a[1].c.text(), t)
    assert.strictEqual(b[1].c.text(), t)
    assert.strictEqual(b[1].c.text(), t)
  } finally {
    JSON.stringify = real
  }
  same(made, 1)
})

test('sink(fn): every row and prev c.diff hands out is frozen deeply, prevs of updates and removes too', () => {
  const d: any = $({ a: { v: 1, n: { y: 1 } }, b: { v: 2, n: { y: 2 } }, c: { v: 3, n: { y: 3 } } })
  const store = (k: string) => d[node].get(k)
  const calls = record(d) // the first call's c.diff is never read: nothing handed out yet
  const wasA = store('a')
  const wasB = store('b')
  const wasC = store('c')
  batch(() => {
    d.get('a').set('v', 5) // a field update: prev is the whole row before
    d.set('b', { v: 6, n: { y: 6 } }) // a whole-row update
    d.get('c').remove()
  })
  assert.ok(!Object.isFrozen(wasA) && !Object.isFrozen(wasB) && !Object.isFrozen(wasC), 'nothing frozen before c.diff is read')
  const es = calls[1].c.diff
  same(es.map((e: any) => [e.op, e.key]), [['update', 'a'], ['update', 'b'], ['remove', 'c']])
  for (const e of es) {
    assert.ok(Object.isFrozen(e.prev) && Object.isFrozen(e.prev.n), `${e.op} ${e.key}: prev frozen deeply`)
    if (e.op !== 'remove') assert.ok(Object.isFrozen(e.row) && Object.isFrozen(e.row.n), `${e.op} ${e.key}: row frozen deeply`)
  }
  assert.strictEqual(es[0].prev, wasA)
  assert.strictEqual(es[2].prev, wasC)
})

test('sink(fn): recs() freezes its rows, prevs and paths, without c.diff; a record\'s path is its own copy', () => {
  const d: any = $({ a: { v: 1, n: { y: 1 } }, b: { v: 2, n: { y: 2 } }, c: { v: 3, n: { y: 3 } } })
  const calls = record(d)
  const objs: any[] = []
  d.sink({ apply: (b: any) => objs.push(b) })
  const wasA = d[node].get('a')
  const wasC = d[node].get('c')
  batch(() => {
    d.get('a').set('n', { y: 7 }) // a field update whose leaf is an object
    d.set('b', { v: 6, n: { y: 6 } }) // a whole-row update
    d.get('c').remove()
    d.set('e', { v: 9, n: { y: 9 } })
  })
  const rs = calls[1].c.recs() // c.diff is never read here
  same(rs.map((r: any) => [r.t, r.k]), [['remove', 'c'], ['add', 'e'], ['update', 'a'], ['update', 'b']])
  for (const r of rs) {
    if ('v' in r) assert.ok(Object.isFrozen(r.v) && (r.v.n === undefined || Object.isFrozen(r.v.n)), `${r.t} ${r.k}: v frozen deeply`)
    if ('prev' in r) assert.ok(Object.isFrozen(r.prev) && (r.prev.n === undefined || Object.isFrozen(r.prev.n)), `${r.t} ${r.k}: prev frozen deeply`)
  }
  assert.ok(Object.isFrozen(wasA.n) && Object.isFrozen(wasC) && Object.isFrozen(wasC.n))
  const field = rs[2]
  same(field.path, ['n'])
  assert.ok(Object.isFrozen(field.path))
  assert.throws(() => field.path.push('x'), TypeError)
  assert.notStrictEqual(field.path, objs[0].rows[0].path, 'not the delta\'s own array')
  same(objs[0].rows[0].path, ['n'])
  same(calls[1].c.diff[0].path, ['n'])
})

test('sink(fn): text() refuses bytes loudly rather than reshape them; NaN becomes null, as in JSON', () => {
  const d: any = $({} as Record<string, unknown>)
  const calls = record(d)
  d.set('a', { b: new Uint8Array([1, 2]), n: NaN })
  assert.throws(() => calls[1].c.text(), /c\.text\(\) cannot write bytes \(a Uint8Array\)/)
  assert.ok(calls[1].c.recs()[0].v.b instanceof Uint8Array) // the records keep them
  d.set('k', { n: NaN, i: Infinity, u: undefined })
  same(calls[2].c.text(), '[{"t":"add","k":"k","v":{"n":null,"i":null}}]')
  d.set('z', { buf: new DataView(new ArrayBuffer(2)) })
  assert.throws(() => calls[3].c.text(), /a DataView/)
})
