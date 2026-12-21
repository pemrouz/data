// api/freeze.test.ts — a row is frozen the first time data hands it out,
// and not before (data 5: fero's data-sink.3; STATUS.md, "fero's slice 4,
// part 1", item 3).
//
// Every read that gives rows to the app freezes them deeply: [value] of a
// view (each row in it; the container is the reader's own and stays as it
// is) and of a child, rowOf, each, snapshot() (its rows; { freeze: true }
// freezes the container too), the handle's iterator, first()/last() and
// connect(obj, prop). A write freezes nothing. A scalar's value is not a
// row and is not frozen. Bytes cannot be frozen and stay as they are. A
// part already frozen is taken as frozen deeply and not walked again.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, value, node, rowOf } from './index.ts'

const deep = (v: any): boolean => {
  if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return true
  if (!Object.isFrozen(v)) return false
  return Object.keys(v).every((k) => deep(v[k]))
}
const rows = () => ({ a: { x: 1, n: { y: 1 }, l: [{ z: 1 }] }, b: { x: 2, n: { y: 2 }, l: [] as { z: number }[] } })

test('a write freezes nothing; [value] of a source freezes its rows, not its container', () => {
  const d: any = $(rows())
  d.a.x.update(5)
  d.set('c', { x: 3, n: { y: 3 }, l: [] })
  const stored = (k: string) => d[node].get(k)
  assert.ok(!Object.isFrozen(stored('a')) && !Object.isFrozen(stored('c')) && !Object.isFrozen(stored('b').n))
  const all = d[value]
  assert.ok(!Object.isFrozen(all), 'the container is the reader\'s own')
  for (const k of ['a', 'b', 'c']) assert.ok(deep(all[k]), `row ${k} is frozen deeply`)
  // writes still work on a frozen row, and the new row is frozen only when read
  d.a.n.y.update(9)
  d.a.l.update([{ z: 7 }])
  assert.strictEqual(d[node].get('a').n.y, 9)
  assert.ok(!Object.isFrozen(stored('a')))
  assert.ok(deep(d.a[value]))
})

test('child reads freeze the row, or the part the path names', () => {
  const d: any = $(rows())
  const n = d.b.n[value]
  assert.ok(Object.isFrozen(n) && !Object.isFrozen(d[node].get('b')), 'the part, not the whole row')
  assert.ok(deep(d.get('a')[value]))
  assert.ok(deep(d.first()[value]) && deep(d.last()[value]))
  const arr: any = $([{ x: 1, n: { y: 1 } }, { x: 2, n: { y: 2 } }])
  const got = arr[value]
  assert.ok(Array.isArray(got) && !Object.isFrozen(got) && got.every(deep))
  assert.ok(deep(arr.get(1)[value]))
})

test('a view freezes what it hands out: [value], a child, rowOf, each, the iterator', () => {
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
  const it = [...d5.az('x')]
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
  d2.set('c', { x: 3, n: { y: 3 }, l: [] })
  assert.ok(deep(obj.rows.c))
  h.dispose()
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
