// seam/numbered.test.ts — a backed source's row numbers inside and text keys
// outward (BACKING.md section 5, step 2), by hand, over the reference
// backing (conformance/backing-ref.ts). The seeded check over two numberings
// (C4) is conformance/numbering.test.ts.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, backed, node, value } from '../api/index.ts'
import { RefBacking } from '../conformance/backing-ref.ts'

// A backing bound to data, listening, with rows already taken.
function setup(rows: Record<string, unknown> = {}, opts: { seed?: number; reuse?: boolean } = {}): { b: RefBacking; h: any } {
  const b = new RefBacking({ rows, numbering: opts.seed === undefined ? 'arrival' : { seed: opts.seed }, reuse: opts.reuse })
  const h = backed(b)
  b.take() // the take that turns listening on (B5); its window is empty
  return { b, h }
}

// ── the key domain ───────────────────────────────────────────────────────────

test('numbered: a node keeps its input\'s key domain; bucket views and scalars have none', () => {
  const { h } = setup({ a: { g: 'x', n: 1 }, b: { g: 'y', n: 2 } })
  const P = $({ t: 1, b: [0, 9] }) as any
  const src = h[node]
  assert.strictEqual(src.domain, src)
  const keeps = [
    h.filter((r: any) => r.n > 0), h.filter(() => true, P), h.map((r: any) => r.n), h.gt('n', 0), h.lte('n', P.get('t')),
    h.between('n', [0, 5]), h.between('n', P.get('b')), h.az('n'), h.za('n', 1), h.top(1), h.limit(1), h.reverse(),
    h.keys(), h.values(), h.tap(() => {}), h.mirror(), h.filter(() => true).union(h.gt('n', 0)),
    h.az('n').filter(() => true).map((r: any) => r),
  ]
  for (const v of keeps) assert.strictEqual(v[node].domain, src, v[node].opName)
  const own = [
    h.group((r: any) => r.g), h.length((r: any) => r.g), h.distinct((r: any) => r.g), h.sum('n'), h.avg('n'),
    h.length(), h.max('n'), h.min('n'), h.some('n'), h.every('n'), h.to((o: any) => o), h.reduce((a: number) => a + 1, 0),
    h.median('n'), h.percentile('n', 50), h.quantile('n', 0.5), h.group((r: any) => r.g).filter(() => true),
  ]
  for (const v of own) assert.strictEqual(v[node].domain, null, v[node].opName)
  // a plain source's views have none either
  assert.strictEqual(P[node].domain, null)
  assert.strictEqual(P.filter(() => true)[node].domain, null)
})

test('numbered: a set operator over two key domains throws when it is made, and links nothing', () => {
  const { h: A } = setup({ a: { n: 1 } })
  const { h: B } = setup({ a: { n: 2 } })
  const P = $({ a: { n: 3 } }) as any
  const fa = A.filter(() => true)
  const operands: any[] = [A, B, P, fa]
  const cases: [string, () => unknown][] = [
    ['union of two backings', () => A.union(B)],
    ['intersect of two backings', () => A.intersect(B.filter(() => true))],
    ['except of two backings', () => A.except(B)],
    ['union of a backing and a plain source', () => A.union(P)],
    ['union of a plain source and a backing', () => P.union(A)],
    ['intersect of a plain view and a backed view', () => P.filter(() => true).intersect(fa)],
    ['except of a backed view and a bucket view of it', () => fa.except(A.group((r: any) => r.n))],
    ['union of three, the last of another backing', () => A.union(fa, B)],
  ]
  for (const [what, make] of cases) assert.throws(make, /over views of two key domains/, what)
  // no set operator was linked to any operand (the views made as arguments are)
  const setOps = (x: any): string[] =>
    x[node].children.map((c: any) => c.opName).filter((o: string) => o === 'union' || o === 'intersect' || o === 'except')
  for (const x of operands) assert.deepStrictEqual(setOps(x), [], String(x))
  // one domain: made as before
  assert.doesNotThrow(() => A.filter(() => true).union(A.gt('n', 0)))
  assert.doesNotThrow(() => fa.intersect(A).except(A.az('n')))
  assert.doesNotThrow(() => P.union($({ b: 1 })))
})

test('numbered: a parent that only makes a view run again may be of another domain', () => {
  const { b, h: A } = setup({ a: { n: 1 }, c: { n: 5 } })
  const P = $({ t: 2, lo: [0, 3] }) as any
  const f = A.filter((r: any) => r.n > P.t[value], P) // dep: a plain source
  const g = A.gt('n', P.get('t')) // a reactive threshold on a plain source
  const w = A.between('n', P.get('lo')) // reactive bounds
  assert.deepStrictEqual(f[value], { c: { n: 5 } })
  assert.deepStrictEqual(g[value], { c: { n: 5 } })
  assert.deepStrictEqual(w[value], { a: { n: 1 } })
  P.set('t', 0)
  P.set('lo', [4, 9])
  assert.deepStrictEqual(f[value], { a: { n: 1 }, c: { n: 5 } })
  assert.deepStrictEqual(g[value], { a: { n: 1 }, c: { n: 5 } })
  assert.deepStrictEqual(w[value], { c: { n: 5 } })
  b.set('d', { n: 7 })
  b.take()
  assert.deepStrictEqual(Object.keys(f[value]).sort(), ['a', 'c', 'd'])
  assert.deepStrictEqual(Object.keys(w[value]).sort(), ['c', 'd'])
  // a backed view as a plain view's dep, too
  const pf = P.filter(() => true, A.length())
  assert.strictEqual(pf[node].domain, null)
})

test('numbered: a mirror moved to a view of another key domain throws, and keeps its view', () => {
  const { h: A } = setup({ a: { n: 1 } })
  const { h: B } = setup({ b: { n: 2 } })
  const P = $({ p: { n: 3 } }) as any
  const m = A.mirror()
  assert.throws(() => m[node].set(B), /another key domain/)
  assert.throws(() => m[node].set(P), /another key domain/)
  assert.throws(() => m[node].set(A.group((r: any) => r.n)), /another key domain/)
  assert.deepStrictEqual(m[value], { a: { n: 1 } })
  const pm = P.mirror()
  assert.throws(() => pm[node].set(A), /another key domain/)
  assert.deepStrictEqual(pm[value], { p: { n: 3 } })
  // within one domain it moves
  m[node].set(A.filter((r: any) => r.n > 5))
  assert.deepStrictEqual(m[value], {})
  m.set(A)
  assert.deepStrictEqual(m[value], { a: { n: 1 } })
})
