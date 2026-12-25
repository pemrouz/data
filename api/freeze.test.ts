// api/freeze.test.ts — a row is frozen the first time data hands it out,
// and not before (data 5: fero's data-sink.3; STATUS.md, "fero's slice 4,
// part 1", item 3).
//
// Every read that gives rows to the app freezes them deeply: [value] of a
// view (each row in it; the container is the reader's own and stays as it
// is) and of a child, rowOf, each, snapshot() (its rows; { freeze: true }
// freezes the container too), the handle's iterator, first()/last() and
// connect(obj, prop). A write freezes nothing. A scalar's value is not a
// row and is not frozen. Only plain data (arrays, objects whose prototype
// is Object.prototype or null) is walked and frozen, children before their
// parent; anything else (bytes, a class instance, a Date, a Map, a Set, a
// data handle) is an opaque leaf, handed out as it is. A part already
// frozen is taken as frozen deeply and not walked again.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, value, node, rowOf, backed } from './index.ts'
import { RefBacking } from '../conformance/backing-ref.ts'

const deep = (v: any): boolean => {
  if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return true
  if (!Object.isFrozen(v)) return false
  return Object.keys(v).every((k) => deep(v[k]))
}
const rows = () => ({ a: { x: 1, n: { y: 1 }, l: [{ z: 1 }] }, b: { x: 2, n: { y: 2 }, l: [] as { z: number }[] } })

test('a write freezes nothing; [value] of a source freezes its rows, not its container', () => {
  const d: any = $(rows())
  d.a.x.set(5)
  d.at('c').set({ x: 3, n: { y: 3 }, l: [] })
  const stored = (k: string) => d[node].get(k)
  assert.ok(!Object.isFrozen(stored('a')) && !Object.isFrozen(stored('c')) && !Object.isFrozen(stored('b').n))
  const all = d[value]
  assert.ok(!Object.isFrozen(all), 'the container is the reader\'s own')
  for (const k of ['a', 'b', 'c']) assert.ok(deep(all[k]), `row ${k} is frozen deeply`)
  // writes still work on a frozen row, and the new row is frozen only when read
  d.a.n.y.set(9)
  d.a.l.set([{ z: 7 }])
  assert.strictEqual(d[node].get('a').n.y, 9)
  assert.ok(!Object.isFrozen(stored('a')))
  assert.ok(deep(d.a[value]))
})

test('child reads freeze the row, or the part the path names', () => {
  const d: any = $(rows())
  const n = d.b.n[value]
  assert.ok(Object.isFrozen(n) && !Object.isFrozen(d[node].get('b')), 'the part, not the whole row')
  assert.ok(deep(d.at('a')[value]))
  assert.ok(deep(d.first()[value]) && deep(d.last()[value]))
  const arr: any = $([{ x: 1, n: { y: 1 } }, { x: 2, n: { y: 2 } }])
  const got = arr[value]
  assert.ok(Array.isArray(got) && !Object.isFrozen(got) && got.every(deep))
  assert.ok(deep(arr.at(1)[value]))
})

test('a view freezes what it hands out: [value], a path, rowOf, each, the rows of get()', () => {
  const d: any = $(rows())
  const f = d.filter((r: any) => r.x > 0)
  const v = f[value]
  assert.ok(!Object.isFrozen(v) && deep(v.a) && deep(v.b))
  const d2: any = $(rows())
  const f2 = d2.filter((r: any) => r.x > 0)
  assert.ok(deep(f2.a[value]))
  assert.ok(deep(rowOf(d2, 'b')))
  const d3: any = $(rows())
  assert.ok(deep(rowOf(d3.az('x'), 'a')))
  const d4: any = $(rows())
  const seen: unknown[] = []
  d4.filter((r: any) => r.x > 0).each((_k: unknown, r: unknown) => seen.push(r))
  assert.ok(seen.length === 2 && seen.every(deep))
  const d5: any = $(rows())
  const it = [...d5.az('x').get()] // a lens is not iterable: its value is
  assert.ok(it.length === 2 && it.every(deep))
})

test('snapshot() freezes its rows; { freeze: true } its container too; connect(obj, prop) hands out frozen rows', () => {
  const d: any = $(rows())
  const s = d.snapshot()
  assert.ok(!Object.isFrozen(s) && deep(s.a) && deep(s.b))
  const sf = d.snapshot({ freeze: true })
  assert.ok(Object.isFrozen(sf) && deep(sf))
  const d2: any = $(rows())
  const obj: any = {}
  const h = d2.connect(obj, 'rows')
  assert.ok(deep(obj.rows.a))
  d2.at('c').set({ x: 3, n: { y: 3 }, l: [] })
  assert.ok(deep(obj.rows.c))
  h.disconnect()
})

test('a scalar is not a row: its value is not frozen; bytes stay as they are; a frozen part is not walked', () => {
  const d: any = $(rows())
  const acc = d.reduce((a: { n: number }, r: any) => ({ n: a.n + r.x }), { n: 0 })
  assert.ok(!Object.isFrozen(acc[value]))
  const bytes = new Uint8Array([1, 2])
  const b: any = $({ r: { bytes, n: { y: 1 } } })
  const r = b.r[value]
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.n) && !Object.isFrozen(bytes))
  bytes[0] = 9 // bytes can still be written
  assert.strictEqual(r.bytes[0], 9)
  const inner = { y: 1 }
  const shallow = Object.freeze({ inner })
  const c: any = $({ k: shallow })
  void c.k[value]
  assert.ok(!Object.isFrozen(inner), 'a part already frozen is taken as frozen deeply')
})

test('only plain data is walked: a data lens, a class instance, a Date, a Map, a Set in a row are handed out as they are', () => {
  class Svc {
    count = 0
    bump() {
      this.count++
    }
  }
  const inner: any = $({ q: { z: 1 } })
  const svc = new Svc()
  const m = new Map([[1, { deep: 1 }]])
  const s = new Set([1])
  const dt = new Date(0)
  const bare = Object.assign(Object.create(null), { n: { y: 1 } })
  const row = { h: inner, svc, m, s, dt, bare, l: [{ z: 1 }] }
  const d: any = $({ a: row })
  const got = d[value] // a handle in a row used to throw here (its ownKeys trap); a lens is a function, a leaf
  assert.strictEqual(got.a, row)
  assert.ok(Object.isFrozen(row) && Object.isFrozen(row.l) && Object.isFrozen(row.l[0]))
  assert.ok(Object.isFrozen(bare) && Object.isFrozen(bare.n), 'an object with no prototype is plain data')
  assert.strictEqual(got.a.h, inner)
  inner.at('q2').set({ z: 2 }) // the lens is untouched
  assert.deepStrictEqual(inner[value].q2, { z: 2 })
  for (const leaf of [svc, m, s, dt]) assert.ok(!Object.isFrozen(leaf), `${leaf.constructor.name} is an opaque leaf`)
  svc.bump()
  dt.setTime(5)
  m.set(2, { deep: 2 })
  s.add(2)
  assert.strictEqual(svc.count, 1)
  // through a sink's commit object too
  const e: any = $({} as Record<string, unknown>)
  const seen: unknown[] = []
  e.connect((_v: unknown, c: any) => seen.push(...c.diff.map((x: any) => x.row)))
  const r2 = { h: inner, svc: new Svc() }
  e.at('k').set(r2)
  assert.strictEqual(seen[0], r2)
  assert.ok(Object.isFrozen(r2) && !Object.isFrozen(r2.svc))
})

test('children are frozen before their parent: a throw part-way leaves the row unfrozen, and the next read walks again; a cycle ends', () => {
  const stubborn = new Proxy({}, { preventExtensions: () => false }) // refuses to be frozen
  const row: any = { a: { x: 1 }, p: stubborn, later: { w: 1 } }
  const d: any = $({ k: row })
  assert.throws(() => d.k[value], TypeError)
  // never a row taken as frozen while a part below it is not
  assert.ok(!Object.isFrozen(row), 'the row above the throw is not frozen')
  assert.ok(!Object.isFrozen(row.later))
  assert.throws(() => d.k[value], TypeError) // walked again, not skipped
  // a cycle: each part frozen once, and the walk ends
  const c: any = { x: 1, n: { y: 1 } }
  c.self = c
  c.n.back = c
  const e: any = $({ c })
  assert.strictEqual(e.c[value], c)
  assert.ok(Object.isFrozen(c) && Object.isFrozen(c.n))
  const arr: any[] = [{ z: 1 }]
  arr.push(arr)
  const f: any = $({ arr: { arr } })
  assert.ok(deep(f.arr[value].arr[0]) && Object.isFrozen(arr))
})

test('a view over a backed source freezes the rows it makes: [value], a child and a part of it', () => {
  const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
  const h: any = backed(ref)
  ref.take()
  // map makes new rows: nothing but the read freezes them
  const m = h.map((r: any) => ({ w: r.v, n: { z: r.v } }))
  assert.ok(m[node].domain !== null, 'a numbered view')
  const all = m[value]
  assert.ok(!Object.isFrozen(all) && deep(all.a) && deep(all.b))
  const m2 = h.map((r: any) => ({ w: r.v, n: { z: r.v } }))
  assert.ok(deep(m2.at('b')[value]))
  const m3 = h.map((r: any) => ({ w: r.v, n: { z: r.v } }))
  assert.ok(Object.isFrozen(m3.a.n[value]))
})
