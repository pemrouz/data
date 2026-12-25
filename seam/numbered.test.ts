// seam/numbered.test.ts — a backed source's row numbers inside and text keys
// outward (BACKING.md section 5, step 2), by hand, over the reference
// backing (conformance/backing-ref.ts). The seeded check over two numberings
// (C4) is conformance/numbering.test.ts.

import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert'
import { installMockDom } from '../render/mock-dom.ts'
import { $, backed, batch, node, value, wireSink, render, list, el, handleFor } from '../api/index.ts'
import { SourceNode } from '../kernel/node.ts'
import { translatorOf } from '../kernel/textkeys.ts'
import { Scope, runInScope } from '../kernel/scope.ts'
import { RefBacking } from '../conformance/backing-ref.ts'
import { inspect } from '../devtools/index.ts'
import { connectRecords } from '../compat/v2-records.ts'
import { into } from '../conformance/model/records.ts'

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
    h.filter((r: any) => r.n > 0), h.filter(() => true, P), h.map((r: any) => r.n), h.gt('n', 0), h.lte('n', P.at('t')),
    h.between('n', [0, 5]), h.between('n', P.at('b')), h.az('n'), h.za('n', 1), h.top(1), h.limit(1), h.reverse(),
    h.keys(), h.values(), h.mirror(), h.filter(() => true).union(h.gt('n', 0)),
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
  for (const x of operands) assert.deepStrictEqual(setOps(x), [], x[node].opName)
  // one domain: made as before
  assert.doesNotThrow(() => A.filter(() => true).union(A.gt('n', 0)))
  assert.doesNotThrow(() => fa.intersect(A).except(A.az('n')))
  assert.doesNotThrow(() => P.union($({ b: 1 })))
})

test('numbered: a parent that only makes a view run again may be of another domain', () => {
  const { b, h: A } = setup({ a: { n: 1 }, c: { n: 5 } })
  const P = $({ t: 2, lo: [0, 3] }) as any
  const f = A.filter((r: any) => r.n > P.t[value], P) // dep: a plain source
  const g = A.gt('n', P.at('t')) // a reactive threshold on a plain source
  const w = A.between('n', P.at('lo')) // reactive bounds
  assert.deepStrictEqual(f[value], { c: { n: 5 } })
  assert.deepStrictEqual(g[value], { c: { n: 5 } })
  assert.deepStrictEqual(w[value], { a: { n: 1 } })
  P.at('t').set(0)
  P.at('lo').set([4, 9])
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

// ── the key cache ────────────────────────────────────────────────────────────

// keyOf calls by row number, on top of the backing's own counts.
function countKeyOf(b: RefBacking): Map<number, number> {
  const per = new Map<number, number>()
  const keyOf = b.keyOf.bind(b)
  b.keyOf = (num: any) => {
    per.set(num, (per.get(num) ?? 0) + 1)
    return keyOf(num)
  }
  return per
}

test('numbered: the key cache reads a row number\'s key from the backing at most once', () => {
  const { b, h } = setup({ a: { n: 1 }, b: { n: 2 }, c: { n: 3 } }, { seed: 11 })
  const per = countKeyOf(b)
  const seen: string[] = []
  h.sink({ apply: (bt: any) => { for (const d of bt.rows) seen.push(`${d.op} ${d.key}`) } })
  const views = [h.filter((r: any) => r.n > 1), h.az('n'), h.keys(), h.group((r: any) => String(r.n % 2)), h.to((o: any) => o)]
  // the first state passed over every row: each pass filled the cache, no keyOf
  assert.strictEqual(b.calls.keyOf, 0)
  for (let i = 0; i < 5; i++) {
    b.write('a', ['n'], 10 + i)
    b.write('c', ['n'], 20 + i)
    b.take()
    void h[value], h.snapshot(), h.first(), h.last()
    for (const v of views) void v[value]
  }
  assert.strictEqual(b.calls.keyOf, 0, 'rows the cache holds are never read again')
  // a new row: one keyOf, at the end of the take that adds it (a row that
  // was not there drops its number's entry first); then none however often
  // it is read or changed
  b.set('d', { n: 4 })
  b.take()
  const d = b.numOf('d')
  assert.strictEqual(per.get(d), 1)
  for (let i = 0; i < 5; i++) {
    b.write('d', ['n'], 30 + i)
    b.take()
    for (const v of views) void v[value]
    void h.d[value], h.at('d')[value]
  }
  assert.strictEqual(per.get(d), 1)
  assert.deepStrictEqual([...per.keys()], [d])
  // a read by text key is one find(); a numbered view's child read is one
  // numOf(), then the view's own row (a filter holds its rows)
  const f0 = b.calls.find
  void h.d[value]
  assert.strictEqual(b.calls.find, f0 + 1)
  const n0 = b.calls.numOf
  const r0 = b.calls.read
  void views[0].d[value]
  assert.deepStrictEqual([b.calls.numOf - n0, b.calls.read - r0], [1, 0])
  assert.ok(seen.every((s) => /^(add|update|remove) [a-d]$/.test(s)), seen.join())
})

test('numbered: a place given to another key never shows the old key', () => {
  const { b, h } = setup({ a: { n: 1 }, b: { n: 2 } }, { reuse: true })
  const per = countKeyOf(b)
  const told: string[] = []
  h.sink({ apply: (bt: any) => { for (const d of bt.rows) told.push(`${d.op} ${d.key}`) } })
  const keyed: string[] = []
  const f = h.filter((_r: any, k: string) => (keyed.push(k), true))
  const ks = h.keys()
  const g = h.group(() => 'all')
  const z = h.az('n')
  const recs: any[] = []
  h.connect(recs)
  const placeA = b.numOf('a')
  b.remove('a')
  b.take()
  b.set('z', { n: 0 }) // takes a's place: its remove was told in the take before (B6)
  b.take()
  assert.strictEqual(b.numOf('z'), placeA, 'the backing gave z the place a had')
  assert.strictEqual(per.get(placeA), 1, 'the add read its key again (its entry was dropped first)')
  assert.deepStrictEqual(told, ['remove a', 'add z'])
  assert.deepStrictEqual(h[value], { b: { n: 2 }, z: { n: 0 } })
  assert.deepStrictEqual(Object.keys(f[value]).sort(), ['b', 'z'])
  assert.ok(keyed.includes('z') && keyed.every((k) => k === 'a' || k === 'b' || k === 'z'))
  assert.deepStrictEqual(Object.values(ks[value]).sort(), ['b', 'z'])
  assert.deepStrictEqual(Object.keys(g[value].all), ['b', 'z'])
  assert.deepStrictEqual(z[value], [{ n: 0 }, { n: 2 }])
  assert.deepStrictEqual(h.first()[value], { n: 2 }) // the smallest text key, 'b'; 'a' is gone
  assert.strictEqual(h.a[value], undefined)
  assert.deepStrictEqual(recs.slice(1), [
    { type: 'remove', key: ['a'], value: { n: 1 } },
    { type: 'insert', key: [], value: { n: 0 }, at: 'z' },
  ])
})

// ── subscriptions: on the node itself, through its translator ───────────────

// Every entry the runtime's registry holds, live or not (a node made is one).
const registrySize = (rt: any): number => rt.registry.size

test('numbered: subscriptions attach to the node itself, through one translator made with the first and dropped with the last', () => {
  const { b, h } = setup({ a: { n: 1 } })
  const f = h.filter(() => true)
  const src = h[node]
  const rt = src.runtime
  const kids = src.children.length
  const reg = registrySize(rt)
  // reads make no listener
  void h[value], h.snapshot(), h.first(), h.last(), h.a[value], f[value], f.a[value], f.first()[value]
  h.each(() => {})
  assert.strictEqual(translatorOf(src), undefined)
  assert.strictEqual(translatorOf(f[node]), undefined)
  assert.strictEqual(src.effects.length, 0)
  const s1 = h.sink({ apply: () => {} })
  const s2 = h.connect([])
  const s3 = h.connect(() => {})
  // the three are the node's own effects, in the order made; no node is made
  assert.strictEqual(src.effects.length, 3)
  assert.strictEqual(translatorOf(src)?.users, 3)
  assert.strictEqual(src.children.length, kids)
  assert.strictEqual(registrySize(rt), reg)
  s1.dispose()
  s2.disconnect()
  s1.dispose() // twice: leaves once
  assert.strictEqual(translatorOf(src)?.users, 1)
  s3.disconnect()
  assert.strictEqual(translatorOf(src), undefined, 'the last subscription took the translator with it')
  assert.strictEqual(src.effects.length, 0)
  // a new subscription makes a new translator
  const out: any[] = []
  const s4 = h.sink({ apply: (bt: any) => out.push(bt.rows.map((d: any) => d.key)) })
  assert.strictEqual(translatorOf(src)?.users, 1)
  b.write('a', ['n'], 2)
  b.take()
  assert.deepStrictEqual(out, [['a']])
  s4.dispose()
  assert.strictEqual(translatorOf(src), undefined)
  // a plain source never has one
  const P = $({ a: 1 }) as any
  const sp = P.sink({ apply: () => {} })
  assert.strictEqual(translatorOf(P[node]), undefined)
  assert.strictEqual(P[node].effects.length, 1)
  sp.dispose()
})

test('numbered: no subscription changes the node\'s children', () => {
  const { b, h } = setup({ a: { n: 1 }, b: { n: 2 } }, { seed: 9 })
  const f = h.filter(() => true)
  const z = h.az('n')
  const host = installMockDom().document.createElement('ul')
  for (const v of [h, f, z]) {
    const n = v[node]
    const kids = n.children.map((c: any) => c.id)
    const link = (l: any) => ({ dispose: () => l.disconnect() })
    const subs: { dispose(): void }[] = [
      v.sink({ apply: () => {} }),
      link(v.connect([])),
      link(v.connect(() => {})),
      link(v.connect({}, 'x')),
      wireSink(v, () => {}),
    ]
    if (v === h) subs.push(link(h.a.connect([])))
    if (v === z) render(host, list(z, (r: any, k: string) => el('li', null, k + r.n)))
    assert.deepStrictEqual(n.children.map((c: any) => c.id), kids, `${n.opName}: a subscription made a child`)
    b.write('a', ['n'], (n.id % 5) + 3)
    b.take()
    assert.deepStrictEqual(n.children.map((c: any) => c.id), kids, `${n.opName}: a commit made a child`)
    for (const s of subs) s.dispose()
    assert.deepStrictEqual(n.children.map((c: any) => c.id), kids)
  }
})

test('numbered: 100,000 subscribe and dispose cycles leave the registry and the children as they were (counted)', () => {
  const { b, h } = setup({ a: { n: 1 } })
  const f = h.filter(() => true)
  const rt = h[node].runtime
  const reg = registrySize(rt)
  const kids = [h[node].children.length, f[node].children.length]
  for (let i = 0; i < 100_000; i++) {
    const v = i % 2 === 0 ? h : f
    if (i % 3 === 1) v.connect([]).disconnect()
    else (i % 3 === 0 ? v.sink({ apply: () => {} }) : wireSink(v, () => {})).dispose()
  }
  assert.strictEqual(registrySize(rt), reg, 'the registry grew')
  assert.deepStrictEqual([h[node].children.length, f[node].children.length], kids)
  // and the source still goes on
  const got: string[] = []
  const s = f.sink({ apply: (bt: any) => got.push(...bt.rows.map((d: any) => d.key)) })
  b.set('c', { n: 3 })
  b.take()
  assert.deepStrictEqual(got, ['c'])
  s.dispose()
})

test('numbered: the translator holds no batch, and no row made for one, after its commit (counted)', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const alive = (refs: WeakRef<object>[]): number => refs.filter((r) => r.deref() !== undefined).length
  const b = new RefBacking()
  const h = backed(b)
  const batches: WeakRef<object>[] = []
  const rows: WeakRef<object>[] = []
  const keep = (bt: any): void => {
    batches.push(new WeakRef(bt))
    for (const d of bt.rows) rows.push(new WeakRef(d.row))
  }
  const s = h.sink({ apply: keep }) // the only listener: no view holds a row
  b.take() // listening is on from here: every take is told in full
  for (let i = 0; i < 2000; i++) b.set('k' + i, { n: i, s: 'x'.repeat(i % 7) })
  assert.strictEqual(b.take().kind, 'notices')
  assert.deepStrictEqual([batches.length, rows.length], [1, 2000])
  await new Promise((r) => setTimeout(r, 0)) // a WeakRef holds its target until the job ends
  gc()
  assert.deepStrictEqual([alive(batches), alive(rows)], [0, 0], 'the translator kept the batch, or the rows made for it')
  // a view's translator too; and every subscription goes on as before
  const f = h.filter((r: any) => r.n % 2 === 0)
  const keys: string[] = []
  const t = f.sink({ apply: (bt: any) => { batches.push(new WeakRef(bt)); for (const d of bt.rows) keys.push(d.key) } })
  for (let i = 0; i < 10; i++) b.write('k' + i, ['n'], 100 + i)
  b.take()
  assert.strictEqual(batches.length, 3)
  assert.deepStrictEqual(keys, ['k0', 'k2', 'k4', 'k6', 'k8'])
  assert.deepStrictEqual([translatorOf(h[node])?.users, translatorOf(f[node])?.users], [1, 1])
  await new Promise((r) => setTimeout(r, 0))
  gc()
  assert.strictEqual(alive(batches), 0, 'a view\'s translator kept its batch')
  s.dispose()
  t.dispose()
})

test('numbered: a subscription belongs to its own scope; another\'s end leaves it be', () => {
  const { b, h } = setup({ a: { n: 1 } }, { seed: 2 })
  const scope = new Scope(null)
  const inScope: string[] = []
  const outside: string[] = []
  runInScope(scope, () => h.sink({ apply: (bt: any) => inScope.push(...bt.rows.map((d: any) => d.key)) }))
  h.sink({ apply: (bt: any) => outside.push(...bt.rows.map((d: any) => d.key)) })
  assert.strictEqual(translatorOf(h[node])?.users, 2)
  scope.dispose()
  assert.strictEqual(translatorOf(h[node])?.users, 1)
  b.write('a', ['n'], 2)
  b.take()
  assert.deepStrictEqual([inScope, outside], [[], ['a']])
  // a subscription made in a scope already ended is disposed at once
  runInScope(scope, () => h.sink({ apply: () => inScope.push('late') }))
  assert.strictEqual(translatorOf(h[node])?.users, 1)
  b.write('a', ['n'], 3)
  b.take()
  assert.deepStrictEqual([inScope, outside], [[], ['a', 'a']])
})

test('numbered: a subscription made inside a batch attaches at the commit, with text keys (clause 7)', () => {
  const { b, h } = setup({ a: { n: 1 } }, { seed: 3 })
  const P = $({ x: 1 }) as any
  const inits: any[] = []
  const got: any[] = []
  P[node].runtime.batch(() => {
    P.at('x').set(2)
    h.sink({ init: (snap: Map<string, unknown>) => inits.push([...snap.keys()]), apply: (bt: any) => got.push(bt.rows.map((d: any) => d.key)) })
    assert.strictEqual(translatorOf(h[node]), undefined, 'the attach waits for the commit')
    assert.strictEqual(h[node].effects.length, 0)
  })
  assert.deepStrictEqual(inits, [['a']])
  assert.strictEqual(translatorOf(h[node])?.users, 1)
  b.set('b', { n: 2 })
  b.take()
  assert.deepStrictEqual(got, [['b']])
})

test('numbered: every user function gets text keys, and keys as values are text', () => {
  const { b, h } = setup({ a: { n: 1 }, b: { n: 2 } }, { seed: 7 })
  const P = $({ t: 0 }) as any
  const keys: unknown[] = []
  const k = (x: unknown) => (keys.push(x), x)
  const views = [
    h.filter((_r: any, key: string) => (k(key), true)),
    h.filter((_r: any, key: string) => (k(key), true), P),
    h.map((r: any, key: string) => (k(key), r)),
    h.group((_r: any, key: string) => (k(key), 'g')),
    h.length((_r: any, key: string) => (k(key), 'g')),
    h.reduce((acc: number, _r: any, key: string) => (k(key), acc + 1), 0),
    h.reduce((acc: number, _r: any, key: string) => (k(key), acc + 1), (acc: number, _r: any, key: string) => (k(key), acc - 1), 0),
  ]
  b.set('c', { n: 3 })
  b.write('a', ['n'], 5)
  b.remove('b')
  b.take()
  P.at('t').set(1)
  for (const v of views) void v[value]
  assert.ok(keys.length > 0)
  assert.deepStrictEqual([...new Set(keys)].sort(), ['a', 'b', 'c'])
  // keys as values
  assert.deepStrictEqual(Object.values(h.keys()[value]).sort(), ['a', 'c'])
  assert.deepStrictEqual(Object.keys(views[3][value].g), ['a', 'c'])
  assert.deepStrictEqual(Object.keys(h.to((o: any) => ({ ...o }))[value]).sort(), ['a', 'c'])
  assert.deepStrictEqual(
    h.reduce((acc: any, r: any, key: string) => ({ ...acc, [key]: r.n }), {})[value],
    { a: 5, c: 3 },
  )
  const tapped: any[] = []
  h.connect(into((c: any) => tapped.push(c)))
  b.set('d', { n: 4 })
  b.take()
  assert.deepStrictEqual(tapped, [
    { type: 'update', key: [], value: { a: { n: 5 }, c: { n: 3 } } },
    { type: 'insert', key: [], value: { n: 4 }, at: 'd' },
  ])
})

test('numbered: reads and the wire give text keys; wireSink\'s keyDomain is string', () => {
  const { b, h } = setup({ b: { n: 2 }, a: { n: 1 }, c: { n: 3 } }, { seed: 5 })
  const f = h.filter((r: any) => r.n > 0)
  const z = h.az('n')
  const each: unknown[] = []
  f.each((key: unknown) => each.push(key))
  assert.deepStrictEqual(each.sort(), ['a', 'b', 'c'])
  assert.deepStrictEqual(Object.keys(f.snapshot()).sort(), ['a', 'b', 'c'])
  assert.deepStrictEqual(f.first()[value], { n: 1 }) // smallest text key, 'a'
  assert.deepStrictEqual(f.last()[value], { n: 3 }) // largest, 'c'
  assert.deepStrictEqual([z.first()[value], z.last()[value]], [{ n: 1 }, { n: 3 }]) // the ends of its order
  assert.deepStrictEqual(z[value], [{ n: 1 }, { n: 2 }, { n: 3 }])
  assert.strictEqual(f.zz[value], undefined)
  const wires: any[] = []
  wireSink(z, (w: any) => wires.push(w))
  b.write('c', ['n'], 0)
  b.take()
  assert.deepStrictEqual(wires[0], {
    keyDomain: 'string', seq: 0,
    records: [{ t: 'add', k: 'a', v: { n: 1 }, at: 0 }, { t: 'add', k: 'b', v: { n: 2 }, at: 1 }, { t: 'add', k: 'c', v: { n: 3 }, at: 2 }],
  })
  assert.strictEqual(wires[1].keyDomain, 'string')
  assert.deepStrictEqual(wires[1].records.map((r: any) => [r.t, r.k]), [['move', 'c'], ['update', 'c']])
  // connectPath on a backed row
  const recs: any[] = []
  h.c.connect(recs)
  b.write('c', ['n'], 9)
  b.take()
  assert.deepStrictEqual(recs, [{ type: 'update', key: [], value: { n: 0 } }, { type: 'update', key: [], value: { n: 9 } }])
  assert.deepStrictEqual(wires[2].records.map((r: any) => [r.t, r.k]), [['move', 'c'], ['update', 'c']])
})

test('numbered: a view given as a reactive argument is held with text keys, in text order', () => {
  // numbered in arrival: m 0, b 1; a view given whole as a threshold is
  // held by the operator's hidden parameter source
  const { b, h } = setup({ m: { n: 1, g: 'y' }, b: { n: 2, g: 'x' } })
  const held = (v: any): unknown => {
    const param = v[node].parents.find((p: any) => p.opName.startsWith('param:'))
    return Object.values(inspect(param).value as object)[0]
  }
  const f = h.filter(() => true)
  const g = h.group((r: any) => r.g)
  const vf = h.gte('n', f)
  const vg = h.gte('n', g)
  assert.strictEqual(JSON.stringify(held(vf)), '{"b":{"n":2,"g":"x"},"m":{"n":1,"g":"y"}}')
  assert.strictEqual(JSON.stringify(held(vg)), '{"x":{"b":{"n":2,"g":"x"}},"y":{"m":{"n":1,"g":"y"}}}')
  b.set('a', { n: 3, g: 'w' })
  b.take()
  assert.strictEqual(JSON.stringify(held(vf)), '{"a":{"n":3,"g":"w"},"b":{"n":2,"g":"x"},"m":{"n":1,"g":"y"}}')
  assert.deepStrictEqual(Object.keys(held(vg) as object), ['w', 'x', 'y'])
})

test('numbered: connectRecords gives text keys, in text order; the wire\'s keyDomain is string for every numbered view', () => {
  const { b, h } = setup({ m: { n: 1 }, b: { n: 2 } })
  const recs: any[] = []
  connectRecords(h[node], recs)
  assert.strictEqual(JSON.stringify(recs[0]), '{"type":"update","key":[],"value":{"b":{"n":2},"m":{"n":1}}}')
  b.set('c', { n: 3 })
  b.set('a', { n: 4 })
  b.take()
  assert.deepStrictEqual(recs.slice(1).map((r: any) => [r.type, r.at]), [['insert', 'a'], ['insert', 'c']])
  const domains: string[] = []
  for (const v of [h, h.filter(() => true), h.map((r: any) => r.n), h.keys(), h.values(), h.mirror(), h.az('n'), h.filter(() => true).union(h.gt('n', 2)), h.group((r: any) => r.n)])
    wireSink(v, (w: any) => domains.push(w.keyDomain))
  assert.deepStrictEqual(new Set(domains), new Set(['string']))
})

// ── ties and orders by text key ──────────────────────────────────────────────

test('numbered: ties, limit, reverse, distinct and a fold follow text keys, whatever the numbering', () => {
  // rows arrive in an order that is not their text keys' order; most tie on n
  const rows = { m: { n: 1, g: 'x' }, b: { n: 1, g: 'x' }, z: { n: 1, g: 'y' }, a: { n: 2, g: 'y' }, k: { n: 1, g: 'x' } }
  const seen: string[] = []
  for (const seed of [undefined, 1, 2, 99]) {
    const { b, h } = setup(rows, { seed })
    const az = h.az('n')
    const za = h.za('n')
    const top = h.map((r: any) => r.n).top(3)
    const lim = h.limit(2)
    const rev = h.reverse()
    const dis = h.distinct((r: any) => r.g + r.n)
    const cat = h.reduce((acc: string, _r: any, k: string) => acc + k, '')
    const inc = h.reduce((acc: string, _r: any, k: string) => acc + k, (acc: string, _r: any, k: string) => acc.replace(k, ''), '')
    const order = (v: any): string => {
      const out: string[] = []
      v.sink({ init: (_s: unknown, o: string[]) => out.push(...o), apply: () => {} }).dispose()
      return out.join('')
    }
    // distinct exposes, for each value, its smallest text key's row: the
    // projection here is the value itself, so name the holder by a lookup
    const holder = (): string => {
      const v = dis[value]
      return Object.keys(v).sort().map((dk) => `${dk}=${v[dk]}`).join(',')
    }
    const state = (): string =>
      [order(az), order(za), order(top), order(lim), order(rev), holder(), cat[value], inc[value], h.first()[value].g + h.last()[value].g].join(' ')
    const before = state()
    b.set('c', { n: 1, g: 'y' }) // a new row between existing text keys, tied on n
    b.remove('b')
    b.take()
    seen.push(before + ' | ' + state())
  }
  assert.strictEqual(new Set(seen).size, 1, seen.join('\n'))
  assert.strictEqual(
    seen[0],
    // az: the ties b k m z in text order, then a; za: a, then the ties in
    // text order; top(3): a, then the first two ties; limit(2): the two
    // smallest text keys; reverse: largest first
    'bkmza abkmz abk ab zmkba x1=x1,y1=y1,y2=y2 abkmz abkmz yy' +
      ' | ckmza ackmz ack ac zmkca x1=x1,y1=y1,y2=y2 ackmz akmzc yy',
  )
})

test('numbered: distinct exposes, for each value, the row with the smallest text key', () => {
  // 1 and '1' are one distinct key ('1'); which one shows is the holder's
  const rows = { m: { p: 1 }, k: { p: '1' }, z: { p: 1 }, c: { p: '1' }, d: { p: 1 } }
  const seen: string[] = []
  for (const seed of [undefined, 4, 5]) {
    const { b, h } = setup(rows, { seed })
    const dis = h.distinct((r: any) => r.p)
    const out: unknown[] = [dis[value]['1']] // 'c' holds it: '1'
    b.remove('c')
    b.take()
    out.push(dis[value]['1']) // now 'd': 1
    b.set('a', { p: '1' })
    b.take()
    out.push(dis[value]['1']) // a new smallest text key takes it: '1'
    b.remove('a')
    b.remove('d')
    b.take()
    out.push(dis[value]['1']) // 'k': '1'
    seen.push(JSON.stringify(out))
  }
  assert.deepStrictEqual(seen, Array(3).fill(JSON.stringify(['1', 1, '1', '1'])))
})

test('numbered: a bucket view over a backed source has no arrival order either: its keys\' order instead', () => {
  const rows = { m: { g: 'q' }, b: { g: 'b' }, z: { g: 'm' }, a: { g: 'z' }, k: { g: 'a' } }
  const seen: string[] = []
  for (const seed of [undefined, 6, 8]) {
    const { h } = setup(rows, { seed })
    const g = h.group((r: any) => r.g)
    const order = (v: any): string => {
      const out: string[] = []
      v.sink({ init: (_s: unknown, o: string[]) => out.push(...o), apply: () => {} }).dispose()
      return out.join('')
    }
    assert.strictEqual(g[node].domain, null)
    assert.strictEqual(g[node].noArrival, true)
    seen.push([
      Object.keys(g.first()[value]).join(''), Object.keys(g.last()[value]).join(''),
      order(g.limit(2)), order(g.reverse()),
      g.reduce((acc: string, _b: unknown, k: string) => acc + k, '')[value],
      // one distinct value ('1'), shown as the smallest bucket's projection
      JSON.stringify(g.distinct((b: object) => (Object.keys(b)[0] === 'k' ? 1 : '1'))[value]),
    ].join(' '))
  }
  // buckets a b m q z hold k b z m a
  assert.deepStrictEqual(seen, Array(3).fill('k a ab zqmba abmqz {"1":1}'))
  // a mirror does not move between such a view and one with an arrival order
  const { h } = setup(rows)
  const P = $({ x: { g: 'x' } }) as any
  const pm = P.group((r: any) => r.g).mirror()
  assert.throws(() => pm.set(h.group((r: any) => r.g)), /arrival order/)
  const am = h.group((r: any) => r.g).mirror()
  assert.throws(() => am.set(P.group((r: any) => r.g)), /arrival order/)
  assert.doesNotThrow(() => am.set(h.length((r: any) => r.g)))
  // a plain source's bucket views keep their arrival order
  assert.strictEqual(P.group((r: any) => r.g)[node].noArrival, false)
})

test('numbered: every output with no order of its own comes in text-key order, never the row numbers\' (section 5 item 6)', () => {
  // numbered in arrival: m 0, b 1, z 2, a 3; text order a b m z
  const { b, h } = setup({ m: { g: 'y', n: 1 }, b: { g: 'x', n: 2 }, z: { g: 'y', n: 3 }, a: { g: 'x', n: 4 } })
  assert.deepStrictEqual(['m', 'b', 'z', 'a'].map((k) => b.numOf(k)), [0, 1, 2, 3])
  const f = h.filter(() => true)
  const g = h.group((_r: any, k: string) => k) // bucket keys came in row-number order
  const views: [string, any][] = [['source', h], ['filter', f], ['values', h.values()], ['mirror', h.mirror()], ['keys', h.keys()], ['group', g]]
  const keysOf = (v: any): string => {
    const ks: string[] = []
    v.each((k: string) => ks.push(k))
    return ks.join('')
  }
  for (const [name, v] of views) {
    assert.strictEqual(keysOf(v), 'abmz', `${name}: each`)
    assert.strictEqual(Object.keys(v[value]).join(''), 'abmz', `${name}: [value]`)
    assert.strictEqual(Object.keys(v.snapshot()).join(''), 'abmz', `${name}: snapshot()`)
    assert.strictEqual(Object.keys(inspect(v).value as object).join(''), 'abmz', `${name}: inspect`)
  }
  assert.strictEqual(JSON.stringify(h.keys()[value]), '{"a":"a","b":"b","m":"m","z":"z"}')
  const to = h.to((o: object) => o)
  assert.strictEqual(Object.keys(to[value]).join(''), 'abmz', 'to()')
  // a subscription's first state, and the rows of each commit
  const inits: string[] = []
  const commits: string[] = []
  const gcommits: string[] = []
  f.sink({ init: (snap: Map<string, unknown>) => inits.push([...snap.keys()].join('')), apply: (x: any) => commits.push(x.rows.map((d: any) => d.op[0] + d.key).join(' ')) })
  g.sink({ init: (snap: Map<string, unknown>) => inits.push([...snap.keys()].join('')), apply: (x: any) => gcommits.push(x.rows.map((d: any) => d.op[0] + d.key).join(' ')) })
  const wire: string[] = []
  wireSink(f, (w: any) => wire.push(w.records.map((r: any) => r.t[0] + r.k).join(' ')))
  const recs: any[] = []
  f.connect(recs)
  const taps: any[] = []
  g.connect(into((c: any) => taps.push(c)))
  assert.deepStrictEqual(inits, ['abmz', 'abmz'])
  assert.deepStrictEqual(wire, ['aa ab am az'])
  assert.strictEqual(Object.keys(recs[0].value).join(''), 'abmz')
  assert.strictEqual(Object.keys(taps[0].value).join(''), 'abmz')
  // the take tells c, then aa, then m's remove, then b's write: numbers 4, 5
  b.set('c', { g: 'x', n: 5 })
  b.set('aa', { g: 'y', n: 6 })
  b.remove('m')
  b.write('b', ['n'], 7)
  b.take()
  assert.deepStrictEqual(commits, ['aaa ub ac rm'])
  assert.deepStrictEqual(gcommits, ['aaa ub ac rm'])
  assert.deepStrictEqual(wire.slice(1), ['rm aaa ac ub']) // removes, adds, updates: text order inside each
  assert.deepStrictEqual(recs.slice(1).map((r: any) => r.type[0] + (r.type === 'insert' ? r.at : r.key[0])), ['iaa', 'ub', 'ic', 'rm'])
  assert.deepStrictEqual(taps.slice(1).map((r: any) => r.type[0] + (r.type === 'insert' ? r.at : r.key[0])), ['iaa', 'ub', 'ic', 'rm'])
  for (const [name, v] of views) assert.strictEqual(keysOf(v), 'aaabcz', `${name}: each after the take`)
  assert.strictEqual(Object.keys(to[value]).join(''), 'aaabcz', 'to() after the take')
  assert.strictEqual(Object.keys(f[value]).join(''), 'aaabcz')
  // a DOM list over an unordered view is refused when made; ordered, it shows its order
  const doc = installMockDom().document
  const host = doc.createElement('ul')
  assert.throws(() => render(host, list(f, (_r: unknown, k: string) => el('li', null, k))), /order the view last \(az or za after any filter\)/)
  // a filter of an ordered view has no order of its own: refused too, and
  // the message says to order last
  assert.throws(() => render(host, list(h.az('n').filter(() => true), (_r: unknown, k: string) => el('li', null, k))), /order the view last \(az or za after any filter\)/)
  assert.strictEqual(host.children.length, 0)
  render(host, list(f.az('n'), (_r: unknown, k: string) => el('li', null, k)))
  assert.deepStrictEqual(host.children.filter((c: any) => c.tag === 'li').map((c: any) => c.text), ['z', 'a', 'c', 'aa', 'b'])
})

test('numbered: the rows of one commit of an ordered view come in text-key order; its order deltas keep their own sequence (section 5 item 6)', () => {
  type Step = [string, number | null][] // one commit: whole-row sets, null a remove
  const steps: Step[] = [
    [['z', 1], ['a', 9], ['k', 6], ['c', 3]], // in az's order z c k a; in text order a c k z
    [['m', 0], ['z', null], ['b', 4], ['a', 2]], // a remove, an add, two moves
    [['k', -1], ['c', 10], ['aa', 7]],
  ]
  const shape = (bt: any): string =>
    bt.rows.map((d: any) => d.op[0] + d.key).join(',') + ' | ' + (bt.order ?? []).map((o: any) => `${o.op}:${o.key}@${o.index}${o.from === undefined ? '' : '<' + o.from}`).join(',')
  // a plain source with the same writes: its rows come in the view's own
  // order (data 4), its order deltas are the ones to keep
  const P = $({ m: { n: 5 } }) as any
  const plain: Record<string, string[]> = { az: [], za3: [] }
  P.az('n').sink({ wantsOrder: true, apply: (bt: any) => plain.az.push(shape(bt)) })
  P.za('n', 3).sink({ wantsOrder: true, apply: (bt: any) => plain.za3.push(shape(bt)) })
  for (const step of steps)
    batch(() => {
      for (const [k, n] of step) n === null ? P.at(k).remove() : P.at(k).set({ n })
    })
  assert.strictEqual(plain.az[0], 'az,ac,ak,aa | orderInsert:z@0,orderInsert:c@1,orderInsert:k@3,orderInsert:a@4')
  const textOrder = (line: string): string => {
    const [rows, order] = line.split(' | ')
    const sorted = rows.split(',').sort((x, y) => (x.slice(1) < y.slice(1) ? -1 : x.slice(1) > y.slice(1) ? 1 : 0))
    return sorted.join(',') + ' | ' + order
  }
  for (const numbering of ['arrival', { seed: 1 }, { seed: 2 }, { seed: 7 }] as const)
    for (const tell of ['change', 'number'] as const) {
      const at = `numbering ${JSON.stringify(numbering)}, told by ${tell}`
      const b = new RefBacking({ rows: { m: { n: 5 } }, numbering, tell })
      const X = backed(b) as any
      const got: Record<string, string[]> = { az: [], za3: [], limit3: [], reverse: [] }
      const views: Record<string, any> = { az: X.az('n'), za3: X.za('n', 3), limit3: X.limit(3), reverse: X.reverse() }
      for (const [name, v] of Object.entries(views)) v.sink({ wantsOrder: true, apply: (bt: any) => got[name].push(shape(bt)) })
      b.take() // listening is on from here: every take is told in full
      for (const step of steps) {
        for (const [k, n] of step) n === null ? b.remove(k) : b.set(k, { n })
        assert.strictEqual(b.take().kind, 'notices', at)
      }
      // each commit's rows in text-key order, each key once
      for (const [name, lines] of Object.entries(got))
        for (const line of lines) {
          const keys = line.split(' | ')[0].split(',').map((r) => r.slice(1))
          for (let i = 1; i < keys.length; i++) assert.ok(keys[i - 1] < keys[i], `${at}: ${name}: ${line}`)
        }
      // az and za: the plain source's rows, in text-key order, and its order deltas as they are
      assert.deepStrictEqual(got.az, plain.az.map(textOrder), `${at}: az`)
      assert.deepStrictEqual(got.za3, plain.za3.map(textOrder), `${at}: za('n', 3)`)
      assert.strictEqual(got.az[0], 'aa,ac,ak,az | orderInsert:z@0,orderInsert:c@1,orderInsert:k@3,orderInsert:a@4', at)
      assert.ok(got.limit3.length > 0 && got.reverse.length > 0, at)
    }
})

test('numbered: a mirror under a DOM list does not move to an unordered view with no arrival order, as the list over that view would be refused', () => {
  const b = new RefBacking({ rows: { m: { n: 1 }, b: { n: 2 }, z: { n: 3 } } })
  const h = backed(b)
  const doc = installMockDom().document
  const host = doc.createElement('ul')
  const host2 = doc.createElement('ul')
  const shown = (el0: any): string[] => el0.children.filter((c: any) => c.tag === 'li').map((c: any) => c.text)
  const z = h.az('n')
  const f = h.filter((r: any) => r.n > 0)
  const m = z.mirror()
  const t = m.mirror() // its order is the mirror's
  const one = render(host, list(m, (_r: unknown, k: string) => el('li', null, k)))
  b.take() // listening is on from here
  assert.deepStrictEqual(shown(host), ['m', 'b', 'z'])
  const refused = /mirror\.set\(\) to an unordered view whose rows came from a backed source, under a DOM list .* order the view last \(az or za after any filter\)/
  assert.throws(() => m.set(f), refused)
  assert.throws(() => m.set(h), refused)
  assert.strictEqual(m[node].current(), z[node], 'the mirror kept its view')
  assert.deepStrictEqual(m[value], [{ n: 1 }, { n: 2 }, { n: 3 }])
  // to another ordered view it moves, and the list follows its order
  m.set(h.za('n'))
  assert.deepStrictEqual(shown(host), ['z', 'b', 'm'])
  // a list over a view whose order is the mirror's (a mirror of it): refused too
  one.dispose()
  const two = render(host2, list(t, (_r: unknown, k: string) => el('li', null, k)))
  assert.deepStrictEqual(shown(host2), ['z', 'b', 'm'])
  assert.throws(() => m.set(f), refused)
  // with no list under it, it moves, as before
  two.dispose()
  m.set(f)
  assert.deepStrictEqual(Object.keys(m[value]), ['b', 'm', 'z'])
  // a plain source's mirror under a list moves to an unordered view, as in data 4
  const P = $({ q: { n: 2 }, a: { n: 1 } }) as any
  const pm = P.az('n').mirror()
  const host3 = doc.createElement('ul')
  render(host3, list(pm, (_r: unknown, k: string) => el('li', null, k)))
  assert.doesNotThrow(() => pm.set(P.filter(() => true)))
  assert.deepStrictEqual(shown(host3).slice().sort(), ['a', 'q'])
})

test('numbered: both reduce forms fold an ordered view in its order, as over a plain source; text order only where it has none', () => {
  const rows = { a: { n: 3 }, b: { n: 1 }, c: { n: 2 } }
  const add = (acc: string, _r: unknown, k: string): string => acc + k
  const rem = (acc: string, _r: unknown, k: string): string => acc.replace(k, '')
  const P = $(structuredClone(rows)) as any
  assert.strictEqual(P.az('n').reduce(add, rem, '')[value], 'bca')
  assert.strictEqual(P.az('n').reduce(add, '')[value], 'bca')
  // a plain source has an arrival order, and folds in it (data 4): never in
  // text-key order, at a fold or inside a batch
  const Q = $({ b: 1, c: 2, a: 3 }) as any
  const q2 = Q.reduce(add, '')
  const q3 = Q.reduce(add, rem, '')
  assert.deepStrictEqual([q2[value], q3[value]], ['bca', 'bca'])
  batch(() => {
    Q.at('d').set(4)
    assert.deepStrictEqual([q2[value], q3[value]], ['bcad', 'bcad'])
  })
  assert.deepStrictEqual([q2[value], q3[value]], ['bcad', 'bcad'])
  for (const seed of [undefined, 1, 2, 5]) {
    const { b, h } = setup(rows, { seed })
    const rt = h[node].runtime
    const ctl = handleFor(new SourceNode(rt, { t: 0 }))
    const r3 = h.az('n').reduce(add, rem, '')
    const r2 = h.az('n').reduce(add, '')
    assert.strictEqual(r3[value], 'bca', `seed ${seed}: three-argument, first state`)
    assert.strictEqual(r2[value], 'bca', `seed ${seed}: two-argument`)
    // inside an open batch every view recomputes from its parents
    rt.batch(() => {
      ctl.at('t').set(1)
      assert.strictEqual(r3[value], 'bca', `seed ${seed}: three-argument, inside a batch`)
    })
    // with no order: text keys, the first state and each commit's rows
    const u3 = h.filter(() => true).reduce(add, rem, '')
    assert.strictEqual(u3[value], 'abc')
    b.set('e', { n: 0 })
    b.set('d', { n: 9 })
    b.take()
    assert.strictEqual(u3[value], 'abcde', `seed ${seed}: a commit's rows in text-key order`)
    rt.batch(() => {
      ctl.at('t').set(2)
      assert.strictEqual(u3[value], 'abcde', `seed ${seed}: inside a batch`)
    })
  }
})

test('numbered: the three-argument reduce over an ordered view folds each commit\'s rows in the order the commit gives them, exactly as over a plain source', () => {
  // a fold whose steps do not commute; every n differs, so the order has no tie
  const add = (acc: string, _r: unknown, k: string): string => acc + k
  const rem = (acc: string, _r: unknown, k: string): string => acc.replace(k, '')
  type Step = [string, number | null][] // one commit: whole-row sets, null a remove
  const steps: Step[] = [
    [['z', 1], ['a', 9], ['k', 3]], // three adds: in its order z k a, in text order a k z
    [['a', 0], ['m', 7], ['b', 4]], // two rows move, one comes
    [['z', null], ['c', 2], ['k', 8]], // one goes, one comes, one moves
    [['b', 10], ['a', 11]], // two rows move to the end: b then a, in its order
  ]
  const P = $({ m: { n: 5 } }) as any
  const pr = P.az('n').reduce(add, rem, '')
  const plain: string[] = [pr[value]]
  for (const step of steps) {
    batch(() => {
      for (const [k, n] of step) n === null ? P.at(k).remove() : P.at(k).set({ n })
    })
    plain.push(pr[value])
  }
  assert.deepStrictEqual(plain, ['m', 'mzka', 'zkabm', 'abmck', 'mckba'])
  for (const numbering of ['arrival', { seed: 1 }, { seed: 2 }, { seed: 5 }] as const)
    for (const tell of ['change', 'number'] as const) {
      const b = new RefBacking({ rows: { m: { n: 5 } }, numbering, tell })
      const X = backed(b) as any
      const xr = X.az('n').reduce(add, rem, '')
      b.take() // listening is on from here: every take is told in full
      const got: string[] = [xr[value]]
      for (const step of steps) {
        for (const [k, n] of step) n === null ? b.remove(k) : b.set(k, { n })
        assert.strictEqual(b.take().kind, 'notices')
        got.push(xr[value])
      }
      assert.deepStrictEqual(got, plain, `numbering ${JSON.stringify(numbering)}, told by ${tell}`)
    }
})

test('numbered: a read of a disposed view over a backed source, or of one whose parent was, throws, saying so', () => {
  // a place freed and given to another key: a cut-off view's row numbers
  // would show the old row under the new key
  const { b, h } = setup({ a: { n: 1, g: 'x' }, b: { n: 2, g: 'y' } }, { reuse: true })
  const f = h.filter(() => true)
  const z = f.az('n')
  const g = h.group((r: any) => r.g)
  const k = g.keys()
  f.dispose()
  g.dispose()
  b.remove('a')
  b.take()
  b.set('zz', { n: 99, g: 'z' })
  b.take()
  assert.strictEqual(b.numOf('zz'), 0) // a's place
  const disposed = /a read of a view over a backed source that was disposed \(the view itself\)/
  const cut = /a read of a view over a backed source that was disposed \(the (filter|group) view it reads from\)/
  for (const [name, v, re] of [['filter', f, disposed], ['az over it', z, cut], ['group', g, disposed], ['keys over it', k, cut]] as const) {
    assert.throws(() => v[value], re, `${name} [value]`)
    assert.throws(() => v.snapshot(), re, `${name} snapshot()`)
    assert.throws(() => v.each(() => {}), re, `${name} each()`)
    assert.throws(() => v.first(), re, `${name} first()`)
    assert.throws(() => v.last(), re, `${name} last()`)
    assert.throws(() => v.at('zz')[value], re, `${name} get()`)
    assert.throws(() => v.zz[value], re, `${name} child read`)
  }
  // the source and a view made now read as they should
  assert.deepStrictEqual(h.filter(() => true)[value], { b: { n: 2, g: 'y' }, zz: { n: 99, g: 'z' } })
  // a plain source's disposed view keeps its last state (data 4)
  const P = $({ a: { n: 1 }, b: { n: 2 } }) as any
  const pf = P.filter(() => true)
  pf.dispose()
  P.at('a').remove()
  assert.deepStrictEqual(pf[value], { a: { n: 1 }, b: { n: 2 } })
})

test('numbered: a read checks the views it reads from once each: a stack of 24 diamonds reads in a bounded number of steps (counted)', () => {
  const b = new RefBacking({ rows: { b: { n: 2 }, a: { n: 1 }, c: { n: 3 } } })
  const h = backed(b)
  // each level is a view joined with a view of itself: 2^24 paths to the source
  let v = h.filter(() => true)
  const levels: any[] = [v]
  for (let i = 0; i < 24; i++) {
    v = v.union(v.filter(() => true))
    levels.push(v)
  }
  b.take()
  // every node of the graph, each once; a read of a view checks whether a
  // view was disposed: count those checks
  const nodes = new Set<any>()
  const stack = [v[node]]
  while (stack.length > 0) {
    const x = stack.pop()
    if (nodes.has(x)) continue
    nodes.add(x)
    stack.push(...x.parents)
  }
  assert.strictEqual(nodes.size, 50)
  const CAP = 100_000
  let steps = 0
  for (const x of nodes) {
    let d = x.disposed
    Object.defineProperty(x, 'disposed', {
      configurable: true,
      get() {
        if (++steps > CAP) throw new Error('the read walked the graph: more than 100,000 checks')
        return d
      },
      set(next) {
        d = next
      },
    })
  }
  const reads: [string, () => unknown][] = [
    ['[value]', () => v[value]],
    ['snapshot()', () => v.snapshot()],
    ['each()', () => v.each(() => {})],
    ['first()', () => v.first()[value]],
    ['last()', () => v.last()[value]],
    ['a child read', () => v.b[value]],
    ['a sink\'s first state', () => v.sink({ init: () => {}, apply: () => {} }).dispose()],
  ]
  const counts: Record<string, number> = {}
  for (const [name, read] of reads) {
    steps = 0
    read()
    counts[name] = steps
  }
  for (const [name, n] of Object.entries(counts)) assert.ok(n <= 4 * nodes.size, `${name}: ${n} checks for ${nodes.size} nodes`)
  assert.deepStrictEqual(v[value], { a: { n: 1 }, b: { n: 2 }, c: { n: 3 } })
  // a view disposed in the middle of the stack: every view over it refuses
  // its reads, in as few steps
  levels[12][node].parents[1].dispose() // the filter of level 12's diamond
  steps = 0
  assert.throws(() => v[value], /disposed \(the filter view it reads from\)/)
  assert.ok(steps <= 4 * nodes.size, `${steps} checks`)
  assert.deepStrictEqual(levels[11][value], { a: { n: 1 }, b: { n: 2 }, c: { n: 3 } })
  // a mirror moved off a disposed view reads again, and so do the views below it
  const f = h.filter((r: any) => r.n > 1)
  const m = f.mirror()
  const below = m.filter(() => true).union(m.az('n'))
  f.dispose()
  assert.throws(() => m[value], /disposed \(the filter view it reads from\)/)
  assert.throws(() => below[value], /disposed \(the filter view it reads from\)/)
  m.set(h.filter((r: any) => r.n < 3))
  assert.deepStrictEqual(m[value], { a: { n: 1 }, b: { n: 2 } })
  assert.deepStrictEqual(below[value], { a: { n: 1 }, b: { n: 2 } })
})

test('numbered: text order is UTF-16 code units, exactly (not code points, not locale, not numbers)', () => {
  // astral (two code units from 0xD83D) against fullwidth (one, 0xFF5E);
  // é as one code point (NFC) and as e and a combining mark (NFD); digits
  // against letters; upper case before lower
  const keys = ['～', '\u{1F600}', 'B', 'a', '10', '9', 'é', 'é', 'Z', 'b']
  const UTF16 = ['10', '9', 'B', 'Z', 'a', 'b', 'é', 'é', '\u{1F600}', '～']
  const rows: Record<string, unknown> = {}
  for (const k of keys) rows[k] = { n: 1, g: 'k' + k }
  const order = (v: any): string[] => {
    const out: string[] = []
    v.sink({ init: (_s: unknown, o: string[]) => out.push(...o), apply: () => {} }).dispose()
    return out
  }
  for (const seed of [undefined, 1, 2, 3]) {
    const { h } = setup(rows, { seed })
    const at = `numbering ${seed ?? 'arrival'}`
    // every row ties on n: the ties are the text order
    assert.deepStrictEqual(order(h.az('n')), UTF16, `${at}: az ties`)
    assert.deepStrictEqual(order(h.za('n')), UTF16, `${at}: za ties`)
    assert.deepStrictEqual(order(h.map((r: any) => r.n).top(3)), UTF16.slice(0, 3), `${at}: top ties`)
    assert.deepStrictEqual(order(h.limit(4)), UTF16.slice(0, 4), `${at}: limit`)
    assert.deepStrictEqual(order(h.reverse()), UTF16.slice().reverse(), `${at}: reverse`)
    const f = h.filter(() => true)
    assert.deepStrictEqual([h.first()[value].g, h.last()[value].g], ['k10', 'k～'], `${at}: the source's ends`)
    assert.deepStrictEqual([f.first()[value].g, f.last()[value].g], ['k10', 'k～'], `${at}: a view's ends`)
    // both folds, and distinct's pick: every row holds one distinct value
    // (an object bucketed by its structure, which a symbol key is no part
    // of), shown as the smallest text key's
    assert.deepStrictEqual(h.reduce((a: string[], _r: unknown, k: string) => [...a, k], [])[value], UTF16, `${at}: reduce`)
    assert.deepStrictEqual(
      h.reduce((a: string[], _r: unknown, k: string) => [...a, k], (a: string[], _r: unknown, k: string) => a.filter((x) => x !== k), () => [])[value],
      UTF16,
      `${at}: reduce(add, remove)`,
    )
    const WHO = Symbol('who')
    const picked = Object.values(h.distinct((r: any) => ({ n: r.n, [WHO]: r.g }))[value]) as any[]
    assert.deepStrictEqual([picked.length, picked[0]?.[WHO]], [1, 'k10'], `${at}: distinct`)
    // a group's members: an object, so integer-like names first, by number
    // (JavaScript's own rule), then the rest in text order
    assert.deepStrictEqual(Object.keys(h.group(() => 'all')[value].all), ['9', '10', ...UTF16.slice(2)], `${at}: group members`)
    // a bucket view over the backing: its own keys, in text order
    const g = h.group((r: any) => r.g)
    assert.deepStrictEqual(order(g.limit(3)), ['k10', 'k9', 'kB'], `${at}: limit over a group`)
    assert.deepStrictEqual([Object.keys(g.first()[value]), Object.keys(g.last()[value])], [['10'], ['～']], `${at}: a group's ends`)
  }
})
