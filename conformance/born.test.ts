// conformance/born.test.ts — views made inside a batch, seeded (data 4's K3).
//
// A view made inside an open batch makes its first state with the batch's
// writes so far in it (SCHEDULE clause 2); the batch's commit must give it
// only the rest (clause 3: each node processes each commit once). The hand
// tests in api/api.test.ts hold the shapes one by one; this run mixes them.
// Batches (some nested, some queued from an effect: clause 5) write a keyed
// source, an array source and a control source that feeds reactive
// arguments and a filter's dependency, and make views at random points
// inside them: over the sources, over views made before the batch (reactive
// ones among them), over views made earlier in the same batch, over mirrors
// that move. Each view made in a batch is checked from its first state on
// (conform(): every batch legal, and replayed onto its first state it gives
// its state). After each batch every live view is compared with the same
// chain of views made fresh over a twin graph on another runtime, told the
// same writes in one batch.
//
// Checked by their output only, as in G11's hand test: limit(), reverse()
// and length(fn). The first two follow the order rows came into the view,
// not their parent's order, so one made in a batch holds other rows than
// one made after it; length(fn) keeps a bucket that empties. Neither is a
// fault, so no view is made over them.
//
// Left out, each data 4's own and on STATUS's open list: a mirror over a
// mirror (or over a tap of one), whose inner view moves from an ordered
// view to an unordered one, keeps an empty order; a view whose parent is
// disposed is disposed with it here, as a scope's end does, since a child
// that outlives its parent passes undefined rows to the user's function.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, node, value, Runtime } from '../api/index.ts'
import { conform, conformScalar } from './harness.ts'
import { Rand } from './value-kit.ts'

const SEEDS = 24
const STEPS = 30

type Row = { id: string; n: number; m: number }
const byN = (a: Row, b: Row) => a.n - b.n || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

type Spec = { name: string; scalar: boolean; base: boolean; outputOnly?: boolean; make: (h: any, c: any) => any }
const KINDS: Spec[] = [
  { name: 'filter', scalar: false, base: true, make: (h) => h.filter((r: Row) => r.n > 300) },
  { name: 'filter dep', scalar: false, base: true, make: (h, c) => h.filter((r: Row) => r.n > c.get('t')[value], c) },
  { name: 'map', scalar: false, base: true, make: (h) => h.map((r: Row) => ({ id: r.id, n: r.n * 2, m: r.m })) },
  { name: 'az', scalar: false, base: true, make: (h) => h.az(byN) },
  { name: 'za 3', scalar: false, base: true, make: (h) => h.za(byN, 3) },
  { name: 'za reactive k', scalar: false, base: true, make: (h, c) => h.za(byN, c.get('k')) },
  { name: 'gt reactive t', scalar: false, base: true, make: (h, c) => h.gt('n', c.get('t')) },
  { name: 'between', scalar: false, base: true, make: (h) => h.between('n', [200, 800]) },
  { name: 'between reactive', scalar: false, base: true, make: (h, c) => h.between('n', c.get('w')) },
  { name: 'union', scalar: false, base: true, make: (h) => h.union(h.filter((r: Row) => r.n % 2 === 0)) },
  { name: 'intersect', scalar: false, base: true, make: (h) => h.intersect(h.filter((r: Row) => r.n % 3 === 0)) },
  { name: 'except', scalar: false, base: true, make: (h) => h.except(h.filter((r: Row) => r.n % 3 === 0)) },
  { name: 'tap', scalar: false, base: true, make: (h) => h.tap(() => {}) },
  { name: 'tap records', scalar: false, base: true, make: (h) => h.tap((_r: unknown) => {}) },
  { name: 'mirror', scalar: false, base: true, make: (h) => h.mirror() },
  { name: 'group', scalar: false, base: false, make: (h) => h.group((r: Row) => (r.n % 3 === 0 ? 'x' : 'y')) },
  { name: 'keys', scalar: false, base: false, make: (h) => h.keys() },
  { name: 'values', scalar: false, base: false, make: (h) => h.values() },
  { name: 'distinct', scalar: false, base: false, make: (h) => h.distinct((r: Row) => r.n % 4) },
  { name: 'sum', scalar: true, base: false, make: (h) => h.sum('n') },
  { name: 'sum reactive col', scalar: true, base: false, make: (h, c) => h.sum(c.get('col')) },
  { name: 'avg', scalar: true, base: false, make: (h) => h.avg('n') },
  { name: 'length', scalar: true, base: false, make: (h) => h.length() },
  { name: 'max', scalar: true, base: false, make: (h) => h.max('n') },
  { name: 'min reactive col', scalar: true, base: false, make: (h, c) => h.min(c.get('col')) },
  { name: 'median', scalar: true, base: false, make: (h) => h.median('n') },
  { name: 'some', scalar: true, base: false, make: (h) => h.some((r: Row) => r.n > 900) },
  { name: 'every', scalar: true, base: false, make: (h) => h.every((r: Row) => r.n > 50) },
  { name: 'reduce', scalar: true, base: false, make: (h) => h.reduce((a: number, r: Row) => a + r.n, 0) },
  {
    name: 'reduce, three arguments',
    scalar: true,
    base: false,
    make: (h) => h.reduce((a: number, r: Row) => a + r.n, (a: number, r: Row) => a - r.n, 0),
  },
  { name: 'to', scalar: true, base: false, make: (h) => h.to((o: object) => Object.keys(o).length) },
  { name: 'limit 2', scalar: false, base: false, outputOnly: true, make: (h) => h.limit(2) },
  { name: 'reverse', scalar: false, base: false, outputOnly: true, make: (h) => h.reverse() },
  { name: 'length(fn)', scalar: false, base: false, outputOnly: true, make: (h) => h.length((r: Row) => (r.n % 2 ? 'odd' : 'even')) },
]
const kind = (name: string) => KINDS.find((k) => k.name === name) as Spec

interface View {
  h: any
  spec: Spec | null // null: a source
  base: View | null
  root: 'S' | 'A'
  dead: boolean
  inBatch: number // the batch it was made in; -1: outside any batch
  path: string
}

// a mirror, or a tap over one: it keeps its parent's order
const keepsOrder = (v: View | null): boolean =>
  v !== null && v.spec !== null && (v.spec.name === 'mirror' || (v.spec.name.startsWith('tap') && keepsOrder(v.base)))
const plain = (v: unknown) => JSON.parse(JSON.stringify(v ?? null))
// distinct's row for a value is the first to come: compared by its values
const readOf = (v: View) => (v.spec?.name === 'distinct' ? Object.keys(plain(v.h[value])).sort() : plain(v.h[value]))

test('views made at random points inside batches each take the batch once (seeded, against the same views made after it)', () => {
  const fails: string[] = []
  const counts = { made: 0, reactiveBase: 0, queued: 0, nested: 0, moved: 0, disposed: 0, compared: 0, outputOnly: 0 }
  for (let seed = 1; seed <= SEEDS && fails.length === 0; seed++) {
    const R = new Rand(seed * 7919)
    const rt = new Runtime()
    const rt2 = new Runtime()
    const keyed: Record<string, Row> = {}
    for (let i = 0; i < 6; i++) keyed['k' + i] = { id: 'k' + i, n: R.int(1000), m: R.int(1000) }
    const arr: Row[] = []
    let ids = 0
    for (let i = 0; i < 5; i++) arr.push({ id: 'a' + ids++, n: R.int(1000), m: R.int(1000) })
    const control = () => ({ t: 400, k: 2, w: [100, 700], col: 'n', z: 0 })
    const S = $(structuredClone(keyed), { runtime: rt })
    const A = $(structuredClone(arr), { runtime: rt })
    const C = $(control(), { runtime: rt })
    // the twin, told each batch's writes in one batch after it
    const twin = { S: $(structuredClone(keyed), { runtime: rt2 }), A: $(structuredClone(arr), { runtime: rt2 }) }
    const C2 = $(control(), { runtime: rt2 })
    const log: ((S: any, A: any, C: any) => void)[] = []
    const roots: View[] = [
      { h: S, spec: null, base: null, root: 'S', dead: false, inBatch: -1, path: 'S' },
      { h: A, spec: null, base: null, root: 'A', dead: false, inBatch: -1, path: 'A' },
    ]
    // Batches opened by an effect: connected before the reactive views'
    // own effects on C, so such a batch runs before their param sources are
    // written, while they read C's new values already
    const queue: (() => void)[] = []
    C.sink({
      apply() {
        const f = queue.shift()
        if (f !== undefined) rt.batch(f) // from an effect: queued as the next commit
      },
    })
    // views made outside any batch: plain ones, reactive ones, and a mirror
    const views: View[] = []
    for (const r of roots) {
      for (const name of ['filter', 'map', 'az', 'gt reactive t', 'za reactive k']) {
        const spec = kind(name)
        views.push({ h: spec.make(r.h, C), spec, base: r, root: r.root, dead: false, inBatch: -1, path: `${r.path}.${name}` })
      }
      const f = views[views.length - 5]
      views.push({ h: f.h.mirror(), spec: kind('mirror'), base: f, root: r.root, dead: false, inBatch: -1, path: `${f.path}.mirror` })
    }
    const known = new WeakSet<object>(views.map((v) => v.h[node]))
    let batchNo = 0
    const live = (h: any) => [...h[node].snapshot().keys()]
    const bases = () => [...roots, ...views.filter((v) => !v.dead && v.spec !== null && v.spec.base)]
    const w = (f: (S: any, A: any, C: any) => void) => {
      f(S, A, C)
      log.push(f)
    }
    const write = () => {
      const which = R.int(10)
      if (which < 4) {
        const ks = live(S)
        const op = R.int(5)
        if (op === 0 || ks.length === 0) {
          const k = 'k' + R.int(9)
          const n = R.int(1000)
          const m = R.int(1000)
          if (!ks.includes(k)) w((S) => S.set(k, { id: k, n, m }))
          else w((S) => S.get(k).set('n', n))
        } else if (op === 1) {
          const k = R.pick(ks)
          w((S) => S.get(k).remove())
        } else if (op === 2) {
          const k = R.pick(ks)
          const n = R.int(1000)
          const m = R.int(1000)
          w((S) => S.set(k, { id: k, n, m }))
        } else if (op === 3) {
          const k = R.pick(ks)
          const was = S.get(k)[value].n
          const n = R.int(1000)
          w((S) => S.get(k).set('n', n))
          if (R.chance(0.5)) w((S) => S.get(k).set('n', was)) // put back
        } else {
          const k = R.pick(ks)
          const m = R.int(1000)
          w((S) => S.get(k).set('m', m))
        }
      } else if (which < 7) {
        const ks = live(A)
        const op = R.int(4)
        if (op === 0 || ks.length === 0) {
          const row = { id: 'a' + ids++, n: R.int(1000), m: R.int(1000) }
          const at = R.chance(0.5) ? R.int(ks.length + 1) : undefined
          w((_S, A) => A.insert({ ...row }, at))
        } else if (op === 1) {
          const k = R.pick(ks)
          w((_S, A) => A.get(k).remove())
        } else {
          const k = R.pick(ks)
          const n = R.int(1000)
          w((_S, A) => A.get(k).set('n', n))
        }
      } else {
        const op = R.int(5)
        if (op === 0) {
          const t = R.int(1000)
          w((_S, _A, C) => C.set('t', t))
        } else if (op === 1) {
          const k = 1 + R.int(4)
          w((_S, _A, C) => C.set('k', k))
        } else if (op === 2) {
          const lo = R.int(500)
          const hi = lo + R.int(500)
          w((_S, _A, C) => C.set('w', [lo, hi]))
        } else if (op === 3) {
          const col = R.pick(['n', 'm'])
          w((_S, _A, C) => C.set('col', col))
        } else {
          const z = R.int(1e9)
          w((_S, _A, C) => C.set('z', z)) // C commits: a queued batch, if one waits, runs
        }
      }
    }
    const make = (where: string) => {
      const base = R.pick(bases())
      let spec = R.pick(KINDS)
      if (spec.name === 'mirror' && keepsOrder(base)) spec = kind('filter') // left out: see the header
      const h = spec.make(base.h, C)
      const n = h[node]
      // a dedup hit gives a node made before: it was checked from its own
      // first state, and a second check connected mid-batch would overlap
      // the batch (clause 7)
      if (!known.has(n)) {
        known.add(n)
        if (n.kind === 'scalar') conformScalar(n)
        else conform(n)
      }
      views.push({ h, spec, base, root: base.root, dead: false, inBatch: batchNo, path: `${base.path}>${spec.name}` })
      counts.made++
      if (base.spec !== null && /reactive/.test(base.spec.name)) counts.reactiveBase++
      if (where === 'queued') counts.queued++
      if (where === 'nested') counts.nested++
      if (spec.outputOnly === true) counts.outputOnly++
    }
    const move = () => {
      const ms = views.filter((v) => !v.dead && v.spec?.name === 'mirror')
      if (ms.length === 0) return
      const m = R.pick(ms)
      const to = R.pick(bases().filter((b) => b.root === m.root && b !== m && !keepsOrder(b)))
      try {
        m.h.set(to.h)
        m.base = to
        counts.moved++
      } catch (e: any) {
        if (!/cyclic/.test(e.message)) throw e
      }
    }
    const dispose = () => {
      const made = views.filter((v) => !v.dead && v.inBatch >= 0)
      if (made.length === 0) return
      const v = R.pick(made)
      const gone: View[] = []
      const mark = (r: View) => {
        r.dead = true
        gone.push(r)
        for (const b of views) if (!b.dead && (b.base === r || b.h[node] === r.h[node])) mark(b)
      }
      mark(v)
      for (const r of gone.reverse()) if (!r.h[node].disposed) r.h.dispose() // the views over it first
      counts.disposed++
    }
    const steps = (count: number, where: string) => {
      for (let i = 0; i < count; i++) {
        const p = R.int(10)
        if (p < 5) write()
        else if (p < 8) make(where)
        else if (p < 9) move()
        else if (R.chance(0.3)) dispose()
      }
    }
    // the same chain of views, made now over the twin
    const fresh = (v: View): { h: any; made: any[] } => {
      if (v.base === null) return { h: twin[v.root], made: [] }
      if (v.spec?.name === 'mirror') return fresh(v.base) // a mirror reads as what it points at now
      const b = fresh(v.base)
      const h = (v.spec as Spec).make(b.h, C2)
      return { h, made: [...b.made, h] }
    }
    const compare = (when: string) => {
      const todo = log.splice(0)
      rt2.batch(() => {
        for (const f of todo) f(twin.S, twin.A, C2)
      })
      for (const v of views) {
        if (v.dead || v.spec?.outputOnly === true) continue
        const f = fresh(v)
        const want = readOf({ ...v, h: f.h })
        for (const h of f.made.reverse()) h.dispose()
        const got = readOf(v)
        counts.compared++
        try {
          assert.deepStrictEqual(got, want)
        } catch {
          fails.push(`seed ${seed}, ${when}: ${v.path} (made in batch ${v.inBatch}): ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
        }
      }
    }
    for (let step = 0; step < STEPS && fails.length === 0; step++) {
      batchNo++
      try {
        const shape = R.int(10)
        rt.batch(() => {
          steps(2 + R.int(6), 'batch')
          if (shape < 3) rt.batch(() => steps(1 + R.int(4), 'nested'))
          steps(R.int(4), 'batch')
          if (shape >= 7) {
            queue.push(() => steps(2 + R.int(5), 'queued'))
            C.set('z', R.int(1e9))
          }
        })
        if (R.chance(0.5)) write() // a bare write between batches
      } catch (e: any) {
        fails.push(`seed ${seed}, batch ${batchNo}: ${(e.errors?.[0] ?? e).message}`)
        break
      }
      compare(`after batch ${batchNo}`)
    }
  }
  assert.deepStrictEqual(fails, [])
  // what the run must have met, so that it cannot pass by making nothing
  assert.ok(counts.made >= 1500, `views made: ${counts.made}`)
  assert.ok(counts.reactiveBase >= 300, `views made over a reactive view: ${counts.reactiveBase}`)
  assert.ok(counts.queued >= 200, `views made in a queued batch: ${counts.queued}`)
  assert.ok(counts.nested >= 150, `views made in a nested batch: ${counts.nested}`)
  assert.ok(counts.moved >= 400, `mirror moves: ${counts.moved}`)
  assert.ok(counts.disposed >= 100, `disposes: ${counts.disposed}`)
  assert.ok(counts.outputOnly >= 100, `views checked by output only: ${counts.outputOnly}`)
  assert.ok(counts.compared >= 25000, `comparisons: ${counts.compared}`)
})
