// conformance/born.test.ts — views made inside a batch, seeded (data 4's K3).
//
// A view made inside an open batch makes its first state with the batch's
// writes so far in it (SCHEDULE clause 2); the batch's commit must give it
// only the rest (clause 3: each node processes each commit once). The hand
// tests in api/api.test.ts hold the shapes one by one; this run mixes them.
// Batches (some nested, some queued from an effect, up to three deep: clause
// 5) write a keyed source, an array source (adds at an index, and moves: an
// order change alone) and a control source that feeds reactive arguments and
// a filter's dependency, and make views at random points inside them: over
// the sources, over views made before the batch (reactive ones among them),
// over views made earlier in the same batch, and over mirrors that move (to
// a view made in this batch too, and back; to a mirror too; and with a
// mirror over values() of them). Reactive arguments include views
// of reactive views (a threshold from the min of a reactive gt, a window
// from the length of one, a between's bounds from a to() of one); set
// operators take two views of one source, each made before the batch or in
// it. Some kinds dedup, so a view asked for again may be a node made earlier
// in the batch. Each view made in a batch is checked from its first state on
// (conform(): every batch legal, and replayed onto its first state it gives
// its state). After each batch every live view is compared with the same
// chain of views made fresh over a twin graph on another runtime, told the
// same writes in one batch.
//
// Checked by their output only, as in G11's hand test: limit(), reverse()
// and length(fn). The first two follow the order rows came into the view,
// not their parent's order, so one made in a batch holds other rows than
// one made after it; length(fn) keeps a bucket that empties. Neither is a
// fault, so no view is made over them. A row's n is kept apart from every
// other row's of its source (and a map's n from its parent's), so an order
// by n has no ties: a tie follows the order rows came in, which differs in
// the same way.
//
// A mirror may be made over a mirror: when the inner
// mirror moves from an ordered view to an unordered one, or back, the outer
// one reads what a mirror made then over it reads, rows and order. A mirror
// may be made over values() of a mirror too, a view whose rows are its
// parent's between the two: when the inner mirror moves, values() takes
// the move's batch, and the outer one reads what a mirror made then over
// it reads (before the switch a tap of a mirror stood there). A
// dispose takes the view and every node below it, as a scope's end does,
// or the view alone (and each mirror pointed at a node it takes, which the
// run disposes too): then every view whose rows come from a node it
// disposes is cut off (a union with any operand, an except or an intersect
// with its first only), and keeps the state its last batch told
// (conform()'s check, called just after the dispose: a write earlier in the
// batch is not in it), unchanged through every write after, in the batch
// and later, its functions never called (a call on the disposed node's rows
// would change it, or throw). An except or an intersect whose other operand
// goes, or is cut off, and whose first stays, stays live: it reads that
// operand at the state its last batch told, so its twin is made over the
// source's rows with the ids that state held. A view is disposed only when
// no view left live reads a node the dispose takes (a dedup hit may have
// made one an inner node of another view, or its dependency); the nodes of
// the views that stay live, and such an except's or intersect's other
// operand, do not count.
//
// A view the run disposes gives its last state from then on (SCHEDULE
// clause 2b): it is read after later writes, inside a batch (one such view
// after a write now and then) and after it, and a sink attached to it as it
// goes (deferred to the commit, inside a batch: clause 7) gets that state
// first and is told nothing after. Every kind whose rows are its parents'
// (an order, between, a set operator, values) is met so.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, node, value, Runtime } from '../api/index.ts'
import { conform, conformScalar } from './harness.ts'
import { Rand } from './value-kit.ts'

const SEEDS = 40
const STEPS = 30

type Row = { id: string; n: number; m: number }
const byN = (a: Row, b: Row) => a.n - b.n || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
// the span of the n of a reactive view's rows, as a between's bounds
const spanOf = (o: Record<string, Row>) => {
  const ns = Object.values(o).map((r) => r.n)
  return ns.length === 0 ? [] : [Math.min(...ns), Math.max(...ns)]
}

type Spec = {
  name: string
  scalar: boolean
  base: boolean
  two?: boolean // a set operator over two views of one source
  outputOnly?: boolean
  make: (h: any, c: any, h2?: any) => any
}
const KINDS: Spec[] = [
  { name: 'filter', scalar: false, base: true, make: (h) => h.filter((r: Row) => r.n > 300) },
  { name: 'filter dep', scalar: false, base: true, make: (h, c) => h.filter((r: Row) => r.n > c.at('t')[value], c) },
  // n * 2 + 0.5: a map's n is never a whole number, nor another level's
  { name: 'map', scalar: false, base: true, make: (h) => h.map((r: Row) => ({ id: r.id, n: r.n * 2 + 0.5, m: r.m })) },
  { name: 'az', scalar: false, base: true, make: (h) => h.az(byN) },
  { name: 'az n', scalar: false, base: true, make: (h) => h.az('n') },
  { name: 'za 3', scalar: false, base: true, make: (h) => h.za(byN, 3) },
  { name: 'za n 3', scalar: false, base: true, make: (h) => h.za('n', 3) },
  { name: 'za reactive k', scalar: false, base: true, make: (h, c) => h.za(byN, c.at('k')) },
  { name: 'gt reactive t', scalar: false, base: true, make: (h, c) => h.gt('n', c.at('t')) },
  { name: 'gt 500', scalar: false, base: true, make: (h) => h.gt('n', 500) },
  { name: 'gt by min of reactive', scalar: false, base: true, make: (h, c) => h.gt('n', h.gt('n', c.at('t')).min('n')) },
  { name: 'za by length of reactive', scalar: false, base: true, make: (h, c) => h.za(byN, h.gt('n', c.at('t')).length()) },
  {
    name: 'za by length of dep filter',
    scalar: false,
    base: true,
    make: (h, c) => h.za('n', h.filter((r: Row) => r.n > c.at('t')[value], c).length()),
  },
  {
    name: 'filter dep on min of reactive',
    scalar: false,
    base: true,
    make: (h, c) => {
      const mn = h.gt('n', c.at('t')).min('n')
      return h.filter((r: Row) => r.n >= (mn[value] ?? 0), mn)
    },
  },
  { name: 'gt by max of between reactive', scalar: false, base: true, make: (h, c) => h.gt('n', h.between('n', c.at('w')).max('n')) },
  { name: 'between', scalar: false, base: true, make: (h) => h.between('n', [200, 800]) },
  { name: 'between reactive', scalar: false, base: true, make: (h, c) => h.between('n', c.at('w')) },
  { name: 'between by to', scalar: false, base: true, make: (h, c) => h.between('n', c.to((o: any) => [o.t - 250, o.t + 250])) },
  { name: 'between by to of reactive', scalar: false, base: true, make: (h, c) => h.between('n', h.gt('n', c.at('t')).to(spanOf)) },
  { name: 'union', scalar: false, base: true, make: (h) => h.union(h.filter((r: Row) => r.n % 2 === 0)) },
  { name: 'intersect', scalar: false, base: true, make: (h) => h.intersect(h.filter((r: Row) => r.n % 3 === 0)) },
  { name: 'except', scalar: false, base: true, make: (h) => h.except(h.filter((r: Row) => r.n % 3 === 0)) },
  { name: 'union2', scalar: false, base: true, two: true, make: (h, _c, h2) => h.union(h2) },
  { name: 'intersect2', scalar: false, base: true, two: true, make: (h, _c, h2) => h.intersect(h2) },
  { name: 'except2', scalar: false, base: true, two: true, make: (h, _c, h2) => h.except(h2) },
  { name: 'mirror', scalar: false, base: true, make: (h) => h.mirror() },
  { name: 'group', scalar: false, base: false, make: (h) => h.group((r: Row) => (r.n % 3 === 0 ? 'x' : 'y')) },
  { name: 'keys', scalar: false, base: false, make: (h) => h.keys() },
  { name: 'values', scalar: false, base: false, make: (h) => h.values() },
  { name: 'distinct', scalar: false, base: false, make: (h) => h.distinct((r: Row) => r.n % 4) },
  { name: 'top k of n', scalar: false, base: false, make: (h, c) => h.map((r: Row) => r.n).top(c.at('k')) },
  { name: 'sum', scalar: true, base: false, make: (h) => h.sum('n') },
  { name: 'sum by to col', scalar: true, base: false, make: (h, c) => h.sum(c.to((o: any) => o.col)) },
  { name: 'sum reactive col', scalar: true, base: false, make: (h, c) => h.sum(c.at('col')) },
  { name: 'avg', scalar: true, base: false, make: (h) => h.avg('n') },
  { name: 'length', scalar: true, base: false, make: (h) => h.length() },
  { name: 'max', scalar: true, base: false, make: (h) => h.max('n') },
  { name: 'min reactive col', scalar: true, base: false, make: (h, c) => h.min(c.at('col')) },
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
// the kinds whose rows are their parents' (DataNode.readsThrough): disposed,
// such a view keeps a copy of them while a parent can still change them
const THROUGH = [
  'az', 'az n', 'za 3', 'za n 3', 'za reactive k', 'between', 'between reactive', 'between by to', 'between by to of reactive',
  'union', 'intersect', 'except', 'union2', 'intersect2', 'except2', 'values', 'top k of n', 'limit 2', 'reverse',
]

interface View {
  h: any
  spec: Spec | null // null: a source
  base: View | null
  base2: View | null // a set operator's second operand
  root: 'S' | 'A'
  dead: boolean
  cut: boolean // cut off below a disposed view: it keeps `frozen`
  frozen: unknown
  // an except or an intersect whose other operand went (disposed or cut
  // off) while its first stayed: the ids of that operand's rows as it went
  other: Set<string> | null
  inBatch: number // the batch it was made in; -1: outside any batch
  own: boolean // its node was made by this making (not a dedup hit)
  path: string
}

// a mirror: it keeps its parent's order
const keepsOrder = (v: View | null): boolean => v !== null && v.spec !== null && v.spec.name === 'mirror'
// values() of a mirror: its rows are the mirror's, and move with it
const valuesOfMirror = (v: View | null): boolean => v !== null && v.spec !== null && v.spec.name === 'values' && keepsOrder(v.base)
const plain = (v: unknown) => JSON.parse(JSON.stringify(v ?? null))
// distinct's row for a value is the first to come: compared by its values
const readOf = (v: View) => (v.spec?.name === 'distinct' ? Object.keys(plain(v.h[value])).sort() : plain(v.h[value]))

// a node and every node below it (its children's, and so on), the lowest last
const below = (n: any): any[] => {
  const out: any[] = []
  const seen = new Set([n])
  const stack = [n]
  while (stack.length > 0) {
    const x = stack.pop()
    out.push(x)
    for (const c of x.children)
      if (!seen.has(c)) {
        seen.add(c)
        stack.push(c)
      }
  }
  return out
}
// dispose a node and every node below it, the lowest first, as a scope's end does
const disposeAll = (n: any) => {
  for (const x of below(n).reverse()) if (!x.disposed) x.dispose()
}

test('views made at random points inside batches each take the batch once (seeded, against the same views made after it)', async () => {
  const fails: string[] = []
  const counts = {
    made: 0, born: 0, reactiveBase: 0, argView: 0, two: 0, queued: 0, queued2: 0, queued3: 0, nested: 0,
    moved: 0, movedToBorn: 0, movedBack: 0, arrMoves: 0, dedupBorn: 0, disposed: 0, compared: 0, outputOnly: 0,
    overMirror: 0, valuesOfMirror: 0, overValues: 0, movedUnderValues: 0, movedToMirror: 0, turned: 0, keptBelow: 0, cut: 0, cutBorn: 0, cutCopied: 0, cutCompared: 0,
    kept2: 0, kept2Compared: 0, gone: 0, goneCopied: 0, goneCompared: 0, goneInBatch: 0, goneSinks: 0,
  }
  // the kinds whose rows are their parents' met disposed and read after
  const goneKinds = new Set<string>()
  const mark = new Runtime() // node ids only grow: a source made here before a making gives a mark
  for (let seed = 1; seed <= SEEDS && fails.length === 0; seed++) {
    // let the seed before's nodes go (a runtime keeps a WeakRef to each, so
    // they live until the synchronous job ends)
    await new Promise((r) => setTimeout(r, 0))
    const R = new Rand(seed * 104729)
    // the reads of disposed views inside a batch: their own draws, so the run
    // makes the same views and writes as without them
    const R2 = new Rand(seed * 7919)
    const rt = new Runtime()
    const rt2 = new Runtime()
    const keyed: Record<string, Row> = {}
    for (let i = 0; i < 6; i++) keyed['k' + i] = { id: 'k' + i, n: i * 150 + R.int(150), m: R.int(1000) }
    const arr: Row[] = []
    let ids = 0
    for (let i = 0; i < 6; i++) arr.push({ id: 'a' + ids++, n: i * 150 + R.int(150), m: R.int(1000) })
    const control = () => ({ t: 400, k: 2, w: [100, 700], col: 'n', z: 0 })
    const S = $(structuredClone(keyed), { runtime: rt })
    const A = $(structuredClone(arr), { runtime: rt })
    const C = $(control(), { runtime: rt })
    // the twin, told each batch's writes in one batch after it
    const twin = { S: $(structuredClone(keyed), { runtime: rt2 }), A: $(structuredClone(arr), { runtime: rt2 }) }
    const C2 = $(control(), { runtime: rt2 })
    const log: ((S: any, A: any, C: any) => void)[] = []
    const source = (h: any, root: 'S' | 'A'): View => ({
      h, spec: null, base: null, base2: null, root, dead: false, cut: false, frozen: undefined, other: null, inBatch: -1, own: false, path: root,
    })
    const roots: View[] = [source(S, 'S'), source(A, 'A')]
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
      for (const name of ['filter', 'map', 'az', 'gt reactive t', 'za reactive k', 'gt by min of reactive']) {
        const spec = kind(name)
        views.push({
          h: spec.make(r.h, C), spec, base: r, base2: null, root: r.root, dead: false, cut: false, frozen: undefined, other: null,
          inBatch: -1, own: false, path: `${r.path}.${name}`,
        })
      }
      const f = views[views.length - 6]
      views.push({
        h: f.h.mirror(), spec: kind('mirror'), base: f, base2: null, root: r.root, dead: false, cut: false,
        frozen: undefined, other: null, inBatch: -1, own: false, path: `${f.path}.mirror`,
      })
    }
    // each node checked from its first state: its check for later (conform())
    const checks = new Map<object, () => void>()
    for (const v of views) checks.set(v.h[node], conform(v.h[node]))
    const known = new WeakSet<object>(views.map((v) => v.h[node]))
    let batchNo = 0
    const backs: { m: View; prev: View }[] = [] // mirrors moved to a view made in this batch
    const live = (h: any) => [...h[node].snapshot().keys()]
    // values() of a mirror is a base too: a mirror is made over it
    const bases = () => [...roots, ...views.filter((v) => !v.dead && !v.cut && v.spec !== null && (v.spec.base || valuesOfMirror(v)))]
    // an n no other row of the source holds
    const uniqN = (h: any): number => {
      const used = new Set([...h[node].snapshot().values()].map((r: any) => r.n))
      for (;;) {
        const n = R.int(1000)
        if (!used.has(n)) return n
      }
    }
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
          const n = uniqN(S)
          const m = R.int(1000)
          if (!ks.includes(k)) w((S) => S.at(k).set({ id: k, n, m }))
          else w((S) => S.at(k).at('n').set(n))
        } else if (op === 1) {
          const k = R.pick(ks)
          w((S) => S.at(k).remove())
        } else if (op === 2) {
          const k = R.pick(ks)
          const n = uniqN(S)
          const m = R.int(1000)
          w((S) => S.at(k).set({ id: k, n, m }))
        } else if (op === 3) {
          const k = R.pick(ks)
          const was = S.at(k)[value].n
          const n = uniqN(S)
          w((S) => S.at(k).at('n').set(n))
          if (R.chance(0.5)) w((S) => S.at(k).at('n').set(was)) // put back
        } else {
          const k = R.pick(ks)
          const m = R.int(1000)
          w((S) => S.at(k).at('m').set(m))
        }
      } else if (which < 7) {
        const ks = live(A)
        const op = R.int(5)
        if (op === 0 || ks.length === 0) {
          const row = { id: 'a' + ids++, n: uniqN(A), m: R.int(1000) }
          const at = R.chance(0.6) ? R.int(ks.length + 1) : undefined
          w((_S, A) => A.insert({ ...row }, at))
        } else if (op === 1) {
          const k = R.pick(ks)
          w((_S, A) => A.at(k).remove())
        } else if (op === 2) {
          // an order change alone: the row moves in the array (the twin's
          // keys are the same minted keys: the same writes in the same order)
          const k = R.pick(ks)
          const to = R.int(ks.length)
          w((_S, A) => A[node].move(k, to))
          counts.arrMoves++
        } else {
          const k = R.pick(ks)
          const n = uniqN(A)
          w((_S, A) => A.at(k).at('n').set(n))
        }
      } else {
        const op = R.int(5)
        if (op === 0) {
          const t = R.int(1000)
          w((_S, _A, C) => C.at('t').set(t))
        } else if (op === 1) {
          const k = 1 + R.int(4)
          w((_S, _A, C) => C.at('k').set(k))
        } else if (op === 2) {
          const lo = R.int(500)
          const hi = lo + R.int(500)
          w((_S, _A, C) => C.at('w').set([lo, hi]))
        } else if (op === 3) {
          const col = R.pick(['n', 'm'])
          w((_S, _A, C) => C.at('col').set(col))
        } else {
          const z = R.int(1e9)
          w((_S, _A, C) => C.at('z').set(z)) // C commits: a queued batch, if one waits, runs
        }
      }
    }
    // the views disposed: each keeps the state it had then, and a sink
    // attached to it as it went gets that state first and nothing after
    type Gone = {
      v: View
      frozen: unknown
      first: { rows: unknown; order: readonly unknown[] | null }
      init: { rows: unknown; order: readonly unknown[] | null } | null
      told: number
    }
    const goneViews: Gone[] = []
    const goneNow = (when: string) => {
      if (goneViews.length === 0) return
      const g = R2.pick(goneViews)
      counts.goneInBatch++
      try {
        assert.deepStrictEqual(readOf(g.v), g.frozen)
      } catch (e: any) {
        fails.push(`seed ${seed}, ${when}: ${g.v.path} (disposed): ${e.message.split('\n')[0]}`)
      }
    }
    let lastMade: { base: View; spec: Spec; batch: number } | null = null
    const make = (where: string) => {
      // now and then the same kind over the same base again: a kind that
      // dedups gives the node made before
      const again =
        lastMade !== null && lastMade.batch === batchNo && !lastMade.base.dead && !lastMade.base.cut && R.chance(0.25)
      const base = again ? (lastMade as { base: View }).base : R.pick(bases())
      let spec = again ? (lastMade as { spec: Spec }).spec : R.pick(KINDS)
      if (!again && keepsOrder(base) && R.chance(0.3)) spec = kind(R.chance(0.3) ? 'values' : 'mirror') // over a mirror: a mirror, or values() of it
      else if (!again && valuesOfMirror(base) && R.chance(0.6)) spec = kind('mirror') // a mirror over values() of a mirror
      let base2: View | null = null
      if (spec.two === true) {
        const others = bases().filter((b) => b.root === base.root && b !== base)
        if (others.length === 0) spec = kind('filter')
        else base2 = R.pick(others)
      }
      const before = $({}, { runtime: mark })[node].id
      const h = spec.make(base.h, C, base2?.h)
      const n = h[node]
      const own = n.id > before
      // a node made before (a dedup hit) was checked from its own first
      // state, if this run asked for it; a second check connected mid-batch
      // would overlap the batch (clause 7)
      if (!known.has(n) && own) {
        known.add(n)
        checks.set(n, n.kind === 'scalar' ? conformScalar(n) : conform(n))
      } else if (n.birth !== null) counts.dedupBorn++
      if (n.birth !== null) counts.born++
      if (spec.two !== true) lastMade = { base, spec, batch: batchNo }
      const path = `${base.path}>${spec.name}${base2 !== null ? `(${base2.path})` : ''}`
      views.push({ h, spec, base, base2, root: base.root, dead: false, cut: false, frozen: undefined, other: null, inBatch: batchNo, own, path })
      counts.made++
      if (spec.name === 'mirror' && keepsOrder(base)) counts.overMirror++
      if (spec.name === 'values' && keepsOrder(base)) counts.valuesOfMirror++
      if (spec.name === 'mirror' && valuesOfMirror(base)) counts.overValues++
      if (base.spec !== null && /reactive|by /.test(base.spec.name)) counts.reactiveBase++
      if (/ by /.test(spec.name)) counts.argView++
      if (spec.two === true) counts.two++
      if (spec.outputOnly === true) counts.outputOnly++
      if (where in counts) (counts as Record<string, number>)[where]++
    }
    const moveBack = () => {
      const { m, prev } = backs.pop() as { m: View; prev: View }
      if (m.dead || prev.dead || prev.cut) return
      try {
        m.h.set(prev.h)
        m.base = prev
        counts.movedBack++
      } catch (e: any) {
        if (!/cyclic/.test(e.message)) throw e
      }
    }
    const move = () => {
      if (backs.length > 0 && R.chance(0.4)) return moveBack()
      const ms = views.filter((v) => !v.dead && v.spec?.name === 'mirror')
      if (ms.length === 0) return
      const m = R.pick(ms)
      const to_ = bases().filter((b) => b.root === m.root && b !== m)
      const bornHere = to_.filter((b) => b.inBatch === batchNo && b.h[node].birth !== null)
      const to = bornHere.length > 0 && R.chance(0.5) ? R.pick(bornHere) : R.pick(to_)
      try {
        const prev = m.base as View
        // ordered to unordered, or back, with a mirror over it
        const turns =
          (m.h[node].currentOrder() === null) !== (to.h[node].currentOrder() === null) &&
          views.some((o) => !o.dead && o.base === m && keepsOrder(o))
        const underValues = views.some((o) => !o.dead && o.spec?.name === 'mirror' && valuesOfMirror(o.base) && o.base?.base === m)
        m.h.set(to.h)
        m.base = to
        counts.moved++
        if (underValues) counts.movedUnderValues++
        if (keepsOrder(to)) counts.movedToMirror++
        if (turns) counts.turned++
        if (to.inBatch === batchNo && to.h[node].birth !== null) {
          counts.movedToBorn++
          if (R.chance(0.7)) backs.push({ m, prev })
        }
      } catch (e: any) {
        if (!/cyclic/.test(e.message)) throw e
      }
    }
    const dispose = () => {
      // only a node this run made itself: a dedup hit may be an inner node
      // of another view (a reactive argument's view), which its dispose kills
      const made = views.filter((v) => !v.dead && !v.cut && v.inBatch >= 0 && v.own)
      if (made.length === 0) return
      // now and then one with a view over it made in this batch (cut off
      // with the state it was made with), or the other operand of an except
      // or an intersect (which stays live, unless it goes too)
      const withBorn = made.filter((m) => views.some((b) => !b.dead && !b.cut && b.base === m && b.inBatch === batchNo))
      const other2 = made.filter((m) =>
        views.some((b) => !b.dead && !b.cut && b.base2 === m && (b.spec?.name === 'intersect2' || b.spec?.name === 'except2')),
      )
      const v =
        withBorn.length > 0 && R.chance(0.5) ? R.pick(withBorn) : other2.length > 0 && R.chance(0.9) ? R.pick(other2) : R.pick(made)
      const taken = new Set(below(v.h[node]))
      const all = R.chance(0.5) // every node below it, as a scope's end does; or it alone
      // the views that go with it (the same node; over it, with all; a mirror
      // pointed at one that goes or is cut off), and the views cut off: each
      // other view whose rows come from one that goes or is cut off (a
      // union's any operand; an except's or an intersect's first only)
      const gone = new Set<View>()
      const cut = new Set<View>()
      const goes = (b: View) => gone.has(b) || cut.has(b)
      for (let grew = true, first = true; grew; first = false) {
        grew = false
        for (const b of views) {
          if (b.dead || b.cut || goes(b)) continue
          const over1 = b.base !== null && goes(b.base)
          const over = over1 || (b.base2 !== null && goes(b.base2))
          const n = b.h[node]
          if ((first && b === v) || [...gone].some((r) => r.h[node] === n)) gone.add(b)
          else if ([...cut].some((r) => r.h[node] === n)) cut.add(b)
          else if (over && (all || b.spec?.name === 'mirror')) gone.add(b)
          else if (over1 || (over && b.spec?.name === 'union2')) cut.add(b)
          else continue
          grew = true
        }
      }
      // an except or an intersect whose other operand goes or is cut off, and
      // its first not: it stays live, that operand read at its last state
      const stays = (b: View) => !b.dead && !b.cut && !goes(b)
      const kept2 = views.filter((b) => stays(b) && b.base2 !== null && b.other === null && (b.base2.dead || b.base2.cut || goes(b.base2)))
      // a view left live that reads a node the dispose takes: skip (the
      // nodes of the views that stay live may be below it, and such an except
      // or intersect reads its other operand at its last state)
      const liveNodes = new Set(views.filter(stays).map((o) => o.h[node]))
      const otherGone = new Set(views.filter((b) => stays(b) && (b.other !== null || kept2.includes(b))).map((b) => b.h[node]))
      const reads = (n: any, acc: Set<any>) => {
        if (acc.has(n)) return
        acc.add(n)
        for (const p of otherGone.has(n) ? n.parents.slice(0, 1) : n.parents) reads(p, acc)
        if (n.args !== null) for (const a of n.args) reads(a, acc)
      }
      for (const o of views) {
        if (!stays(o)) continue
        const acc = new Set<any>()
        reads(o.h[node], acc)
        for (const x of taken) if (acc.has(x) && !liveNodes.has(x)) return
      }
      for (const r of gone) r.dead = true
      if (all) disposeAll(v.h[node])
      for (const r of gone) if (!r.h[node].disposed) r.h.dispose()
      counts.disposed++
      // each view disposed keeps the state its last batch told (or its first
      // state, if none came since): read from now on, and a sink attached
      for (const r of gone) {
        const n = r.h[node]
        checks.get(n)?.()
        const g: Gone = { v: r, frozen: readOf(r), first: { rows: null, order: null }, init: null, told: 0 }
        counts.gone++
        if (n.kept !== null) counts.goneCopied++
        if (n.kind !== 'scalar') {
          const o = n.currentOrder()
          g.first = { rows: plain(Object.fromEntries(n.snapshot())), order: o === null ? null : [...o] }
          r.h.sink({
            init: (snap: Map<unknown, unknown>, order?: readonly unknown[]) =>
              void (g.init = { rows: plain(Object.fromEntries(snap as any)), order: order ? [...order] : null }),
            apply: () => void g.told++,
          })
          counts.goneSinks++
        }
        goneViews.push(g)
      }
      if (cut.size > 0) counts.keptBelow++
      // each view cut off keeps the state its last batch told (or its first
      // state, if none came since), and from now on keeps what it reads now
      for (const r of cut) {
        r.cut = true
        checks.get(r.h[node])?.()
        r.frozen = readOf(r)
        counts.cut++
        if (r.inBatch === batchNo) counts.cutBorn++
        if (r.h[node].kept !== null) counts.cutCopied++ // its rows are its parents' (a set operator's other operand live)
      }
      // each except or intersect left live over an operand that went keeps
      // reading that operand's last state: the state its last batch told
      // (or its first), the ids of whose rows stand in for it on the twin
      for (const b of kept2) {
        const o = b.base2 as View
        checks.get(o.h[node])?.()
        b.other = new Set(Object.values(readOf(o) as Record<string, Row>).map((r) => r.id))
        counts.kept2++
      }
    }
    const steps = (count: number, where: string) => {
      for (let i = 0; i < count; i++) {
        const p = R.int(10)
        if (p < 5) {
          write()
          if (R2.chance(0.5)) goneNow(`a write in batch ${batchNo}`)
        } else if (p < 8) make(where)
        else if (p < 9) move()
        else if (R.chance(0.3)) dispose()
      }
    }
    // a batch opened by an effect; it may queue the next level, to three
    const queued = (depth: number) => () => {
      steps(2 + R.int(5), depth === 1 ? 'queued' : depth === 2 ? 'queued2' : 'queued3')
      if (depth < 3 && R.chance(0.6)) {
        queue.push(queued(depth + 1))
        C.at('z').set(R.int(1e9)) // C commits after this batch: its effect opens the next level
      }
    }
    // the same chain of views, made now over the twin: one fresh view for
    // each view of the run that a live view reads through, made once a
    // compare (`made`), all disposed at its end
    const fresh = (v: View, memo: Map<View, any>, made: any[]): any => {
      if (v.base === null) return twin[v.root]
      if (v.spec?.name === 'mirror') return fresh(v.base, memo, made) // a mirror reads as what it points at now
      const had = memo.get(v)
      if (had !== undefined) return had
      const b = fresh(v.base, memo, made)
      let b2 = v.base2 !== null && v.other === null ? fresh(v.base2, memo, made) : undefined
      if (v.other !== null) {
        // its other operand went: the source's rows with the ids it held then
        // stand in for it (an except or an intersect reads only its keys)
        const ids = v.other
        b2 = twin[v.root].filter((r: Row) => ids.has(r.id))
        made.push(b2)
      }
      const h = (v.spec as Spec).make(b, C2, b2)
      memo.set(v, h)
      made.push(h)
      return h
    }
    const compare = (when: string) => {
      const todo = log.splice(0)
      rt2.batch(() => {
        for (const f of todo) f(twin.S, twin.A, C2)
      })
      const memo = new Map<View, any>()
      const made: any[] = []
      for (const v of views) {
        if (v.dead) continue
        if (v.cut) {
          counts.cutCompared++
          try {
            assert.deepStrictEqual(readOf(v), v.frozen)
            checks.get(v.h[node])?.()
          } catch (e: any) {
            fails.push(`seed ${seed}, ${when}: ${v.path} (made in batch ${v.inBatch}, cut off): ${e.message.split('\n')[0]}`)
          }
          continue
        }
        if (v.spec?.outputOnly === true) continue
        const want = readOf({ ...v, h: fresh(v, memo, made) })
        const got = readOf(v)
        counts.compared++
        if (v.other !== null) counts.kept2Compared++
        try {
          assert.deepStrictEqual(got, want)
        } catch {
          fails.push(`seed ${seed}, ${when}: ${v.path} (made in batch ${v.inBatch}): ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
        }
      }
      for (const h of made.reverse()) if (!h[node].disposed) disposeAll(h[node])
      for (const g of goneViews) {
        counts.goneCompared++
        const name = g.v.spec?.name
        if (name !== undefined && THROUGH.includes(name)) goneKinds.add(name)
        try {
          assert.deepStrictEqual(readOf(g.v), g.frozen)
          if (g.v.h[node].kind !== 'scalar') {
            assert.deepStrictEqual(g.init, g.first, 'a sink attached as it went: its first state')
            assert.strictEqual(g.told, 0, 'a sink attached as it went: told nothing after')
          }
          checks.get(g.v.h[node])?.()
        } catch (e: any) {
          fails.push(`seed ${seed}, ${when}: ${g.v.path} (made in batch ${g.v.inBatch}, disposed): ${e.message.split('\n')[0]}`)
        }
      }
    }
    for (let step = 0; step < STEPS && fails.length === 0; step++) {
      batchNo++
      backs.length = 0
      try {
        const shape = R.int(10)
        rt.batch(() => {
          steps(2 + R.int(6), 'batch')
          if (shape < 3) rt.batch(() => steps(1 + R.int(4), 'nested'))
          steps(R.int(4), 'batch')
          // the mirrors moved to a view made in this batch go back, still in it
          while (backs.length > 0) {
            moveBack()
            if (R.chance(0.5)) write()
          }
          if (shape >= 6) {
            queue.push(queued(1))
            C.at('z').set(R.int(1e9))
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
  const floors: Record<keyof typeof counts, number> = {
    made: 2200, born: 1200, reactiveBase: 800, argView: 300, two: 120, queued: 350, queued2: 200, queued3: 110,
    nested: 190, moved: 650, movedToBorn: 25, movedBack: 12, arrMoves: 250, dedupBorn: 50, disposed: 200,
    compared: 40000, outputOnly: 130, overMirror: 60, valuesOfMirror: 25, overValues: 14, movedUnderValues: 8, movedToMirror: 40, turned: 20, keptBelow: 35, cut: 75,
    cutBorn: 25, cutCopied: 10, cutCompared: 1000, kept2: 8, kept2Compared: 30, gone: 340, goneCopied: 150,
    goneCompared: 4600, goneInBatch: 1600, goneSinks: 280,
  }
  for (const [k, n] of Object.entries(floors)) assert.ok(counts[k as keyof typeof counts] >= n, `${k}: ${counts[k as keyof typeof counts]}, under ${n}`)
  assert.deepStrictEqual(THROUGH.filter((k) => !goneKinds.has(k)), [], 'every kind whose rows are its parents\' met disposed')
})
