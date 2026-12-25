// ops/reactive.test.ts — the uniform reactive value-slot binder.
//
// Covers: the reactiveArg normalizer (handles, raw nodes, plain values);
// compareR (moving gt threshold re-selects as ONE consolidated batch, oracle
// after every move); orderedR (reactive za window size re-windows in place,
// order script checked); sumR/avgR (reactive column re-aggregates with one
// scalar delta); construction-connect-is-noop; subscription lifetime
// (disposing the operator — directly or via its scope — detaches the param
// subscription); installReactive registry wrapping (reactive args route to
// the R factories, plain args delegate; dedup is by bound-node identity +
// handle key path); mid-batch read-your-writes through reactive params; and
// a 320-step seeded LCG churn mixing data writes with param moves, oracled
// at every step. Every collection node is conform()-wrapped; scalars use
// conformScalar().

import { test } from 'node:test'
import assert from 'node:assert'
import { Runtime } from '../kernel/runtime.ts'
import { SourceNode, DataNode } from '../kernel/node.ts'
import { scope, runInScope } from '../kernel/scope.ts'
import { conform, conformScalar, assertOracle } from '../conformance/harness.ts'
import { registry } from './registry.ts'
import { FilterNode } from './rowops.ts'
import { OrderedView } from './ordered.ts'
import { sum } from './aggregate.ts'
import { BetweenNode } from './between.ts'
import {
  reactiveArg, bindParam, installReactive, normN,
  compareR, orderedR, sumR, avgR, maxR, minR,
  CompareRNode, OrderedRNode, SumRNode, AvgRNode,
} from './reactive.ts'
import { $, runtime, batch, node as N, value as V } from '../api/index.ts'
import type { CommitBatch, RowKey } from '../contract/delta.ts'

const same = assert.deepStrictEqual
const ok = assert.ok

installReactive()

type Row = { val: number; qty?: number }

// Deterministic LCG (numerical-recipes constants) — no Math.random anywhere.
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

const collect = <T>(n: DataNode<T>): CommitBatch<T>[] => {
  const out: CommitBatch<T>[] = []
  n.connect({ wantsOrder: true, origin: null, apply: (b: CommitBatch<T>) => out.push(b) })
  return out
}

// ── the normalizer ───────────────────────────────────────────────────────────

test('reactiveArg: detects handles (with key-path identity) and raw nodes; plain values pass through', () => {
  const th = $({ v: 42, w: 7 })
  const ra = reactiveArg(th.at('v'))
  ok(ra.isReactive)
  ok(ra.node === (th[N] as DataNode<any>))
  same(ra.current(), 42)
  const ra2 = reactiveArg(th.at('w'))
  ok(ra2.isReactive)
  ok(ra.identity !== ra2.identity) // same node, DIFFERENT key path — never collides
  same(reactiveArg(th.at('v')).identity, ra.identity) // stable identity per (node, path)

  const whole = reactiveArg(th)
  ok(whole.isReactive)
  same(whole.current(), { v: 42, w: 7 })

  const raw = new SourceNode(runtime(), { p: 1 })
  const rr = reactiveArg(raw)
  ok(rr.isReactive && rr.node === raw)
  same(rr.current(), { p: 1 })

  for (const plain of [5, 'col', null, undefined, [10, 20], { a: 1 }, (x: number) => x]) {
    const rp = reactiveArg(plain)
    ok(!rp.isReactive, `plain arg ${String(plain)} must not be reactive`)
    same(rp.current(), plain)
  }
})

// ── compareR ─────────────────────────────────────────────────────────────────

test('compareR: moving gt threshold re-selects — one consolidated batch per move, oracle after each', () => {
  const src = new SourceNode<Row>(runtime(), {
    a: { val: 10 }, b: { val: 25 }, c: { val: 50 }, d: { val: 75 },
  })
  const th = $({ v: 30 })
  const gtN = compareR<Row>(src, 'gt', 'val', th.at('v'))
  conform(src)
  conform(gtN)
  const oracle = () => {
    const t = gtN.threshold() as number
    const m = new Map<RowKey, Row>()
    for (const [k, row] of src.snapshot()) if (row.val > t) m.set(k, row)
    return m
  }
  same([...gtN.snapshot().keys()].sort(), ['c', 'd'])
  assertOracle(gtN, oracle)

  const batches = collect(gtN)
  th.at('v').set(20) // b enters
  same(batches.length, 1)
  same(batches[0].rows.length, 1)
  ok(batches[0].rows[0].op === 'add' && batches[0].rows[0].key === 'b')
  assertOracle(gtN, oracle)

  th.at('v').set(60) // b and c leave — ONE batch, two removes
  same(batches.length, 2)
  same(batches[1].rows.map((d) => d.op).sort(), ['remove', 'remove'])
  same(batches[1].rows.map((d) => d.key).sort(), ['b', 'c'])
  assertOracle(gtN, oracle)

  th.at('v').set(60) // Object.is no-op at the arg source — nothing flows
  same(batches.length, 2)

  src.write('e', [], { val: 99 }) // data path still incremental (delegated to FilterNode)
  same(batches.length, 3)
  ok(batches[2].rows[0].op === 'add' && batches[2].rows[0].key === 'e')
  assertOracle(gtN, oracle)
})

test('compareR: construction-time seed is NOT emitted (construction-connect-is-noop)', () => {
  const src = new SourceNode<Row>(runtime(), { a: { val: 10 }, b: { val: 25 }, c: { val: 50 } })
  const th = $({ v: 30, other: 0 })
  const gtN = compareR<Row>(src, 'gt', 'val', th.at('v'))
  conform(gtN)
  const batches = collect(gtN)
  same(batches.length, 0)
  th.at('other').set(99) // arg-source commit on an UNRELATED key: effect fires, leaf unchanged → no-op
  same(batches.length, 0)
  th.at('v').set(30) // Object.is-equal write — dropped at the arg source
  same(batches.length, 0)
  th.at('v').set(20) // a real move still works after the no-ops
  same(batches.length, 1)
  same([...gtN.snapshot().keys()].sort(), ['b', 'c'])
})

test('compareR: raw scalar DataNode as a live threshold (aggregate-driven bound)', () => {
  const base = new SourceNode<{ val: number }>(runtime(), { x: { val: 20 } })
  const thr = sum(base, 'val') // scalar node — current value 20
  const src = new SourceNode<Row>(runtime(), { a: { val: 10 }, b: { val: 30 }, c: { val: 50 } })
  const gtN = compareR<Row>(src, 'gt', 'val', thr)
  conform(gtN)
  same([...gtN.snapshot().keys()].sort(), ['b', 'c'])
  base.write('x', ['val'], 40) // the aggregate moves → the threshold moves
  same([...gtN.snapshot().keys()], ['c'])
  same(gtN.threshold(), 40)
})

test('compareR: cross-runtime reactive arg throws', () => {
  const src = new SourceNode<Row>(runtime(), { a: { val: 10 } })
  const rt2 = new Runtime()
  const foreign = new SourceNode(rt2, { v: 5 })
  assert.throws(() => compareR<Row>(src, 'gt', 'val', foreign), /different runtime/)
})

// ── orderedR ─────────────────────────────────────────────────────────────────

test('orderedR: reactive window size on za re-windows in place (keyset diff + order script)', () => {
  const src = new SourceNode<Row>(runtime(), {
    a: { val: 10 }, b: { val: 25 }, c: { val: 50 }, d: { val: 75 }, e: { val: 90 },
  })
  const nCfg = $({ n: 2 })
  const win = orderedR<Row>(src, 'val', nCfg.at('n'), 'za')
  conform(src)
  conform(win)
  same([...win.currentOrder()], ['e', 'd'])

  const batches = collect(win)
  nCfg.at('n').set(4) // grow: ONE batch admitting c, b at the tail
  same(batches.length, 1)
  same(batches[0].rows.map((d) => d.op), ['add', 'add'])
  same([...win.currentOrder()], ['e', 'd', 'c', 'b'])

  nCfg.at('n').set(1) // shrink: ONE batch evicting d, c, b
  same(batches.length, 2)
  same(batches[1].rows.map((d) => d.op).sort(), ['remove', 'remove', 'remove'])
  same([...win.currentOrder()], ['e'])

  src.write('a', ['val'], 100) // data path: a rotates in, e rotates out (n still 1)
  same([...win.currentOrder()], ['a'])

  nCfg.at('n').set(undefined) // non-numeric → Infinity → unbounded
  same(win.windowSize(), Infinity)
  same([...win.currentOrder()], ['a', 'e', 'd', 'c', 'b'])

  batch(() => {
    src.write('b', ['val'], 95) // re-ranks b
    nCfg.at('n').set(2) // and shrink in the same batch()
  })
  same([...win.currentOrder()], ['a', 'b']) // 100, 95
  same([...win.snapshot().keys()].sort(), ['a', 'b'])

  nCfg.at('n').set(0) // empty window
  same([...win.currentOrder()], [])
  same(win.snapshot().size, 0)

  nCfg.at('n').set('3' as any) // string n coerces (the v2 limit($(n)) lesson)
  same(win.windowSize(), 3)
  same([...win.currentOrder()], ['a', 'b', 'e'])
})

test('orderedR: limit(n) with reactive n over view-arrival order', () => {
  const src = new SourceNode<Row>(runtime(), { a: { val: 3 }, b: { val: 1 }, c: { val: 2 } })
  const nCfg = $({ n: 2 })
  const lim = orderedR<Row>(src, undefined, nCfg.at('n'), 'limit')
  conform(lim)
  same([...lim.currentOrder()], ['a', 'b']) // arrival (source key-insertion) order, not value order
  nCfg.at('n').set(3)
  same([...lim.currentOrder()], ['a', 'b', 'c'])
  nCfg.at('n').set(1)
  same([...lim.currentOrder()], ['a'])
})

// ── sumR / avgR ──────────────────────────────────────────────────────────────

test('sumR: reactive column re-aggregates — ONE scalar delta per column move', () => {
  const src = new SourceNode<{ x: number; y: number }>(runtime(), {
    a: { x: 1, y: 10 }, b: { x: 2, y: 20 },
  })
  const cfg = $({ c: 'x' })
  const sm = sumR(src, cfg.at('c'))
  conformScalar(sm as any)
  same(sm.value(), 3)

  const batches = collect(sm as unknown as DataNode<never>)
  cfg.at('c').set('y')
  same(batches.length, 1)
  same(batches[0].rows.length, 0)
  same(batches[0].scalar, { prev: 3, next: 30 })
  same(sm.value(), 30)
  same(sm.column(), 'y')

  src.write('a', ['y'], 15) // incremental path stays correct AFTER the rebuild
  same(sm.value(), 35)
  same(batches.length, 2)

  cfg.at('c').set('x') // back — tracked set re-projects
  same(sm.value(), 3)
  src.write('b', ['x'], 7)
  same(sm.value(), 8)
})

test('sumR: a column move that lands on the same total emits NOTHING (state still rebuilt)', () => {
  const src = new SourceNode<{ x: number; y: number }>(runtime(), {
    a: { x: 5, y: 5 }, b: { x: 1, y: 1 },
  })
  const cfg = $({ c: 'x' })
  const sm = sumR(src, cfg.at('c'))
  conformScalar(sm as any)
  const batches = collect(sm as unknown as DataNode<never>)
  cfg.at('c').set('y') // Σx = Σy = 6 → no phantom scalar delta
  same(batches.length, 0)
  same(sm.value(), 6)
  src.write('a', ['y'], 9) // but the projection DID move to y — incremental proof
  same(sm.value(), 10)
  same(batches.length, 1)
})

test('avgR: reactive column, including a column with no comparable values (→ undefined)', () => {
  const src = new SourceNode<{ x: number; y?: number }>(runtime(), {
    a: { x: 1 }, b: { x: 3 },
  })
  const cfg = $({ c: 'x' })
  const av = avgR(src, cfg.at('c'))
  conformScalar(av as any)
  same(av.value(), 2)
  const batches = collect(av as unknown as DataNode<never>)
  cfg.at('c').set('y') // no row has y → empty tracked set → undefined (never NaN)
  same(batches.length, 1)
  same(batches[0].scalar, { prev: 2, next: undefined })
  same(av.value(), undefined)
  cfg.at('c').set('x')
  same(av.value(), 2)
})

// ── subscription lifetime ────────────────────────────────────────────────────

// The subscriptions on a node: its effects and its path readers (a child
// handle given as a reactive argument is one, data 5, D1's review).
const subsOn = (n: DataNode<any>): number => n.effects.length + (n.paths?.readers ?? 0)

test('lifetime: disposing the operator detaches the param subscription — no further recomputes', () => {
  const src = new SourceNode<Row>(runtime(), { a: { val: 10 }, b: { val: 50 } })
  const th = $({ v: 5 })
  const argNode = th[N] as DataNode<any>
  const before = subsOn(argNode)
  const gtN = compareR<Row>(src, 'gt', 'val', th.at('v'))
  same(subsOn(argNode), before + 1)
  same([...gtN.snapshot().keys()].sort(), ['a', 'b'])

  gtN.dispose()
  same(subsOn(argNode), before) // subscription detached with the owner
  ok(gtN.paramSrc.disposed) // the hidden param source is torn down too
  th.at('v').set(40) // no error, no recompute — the view is frozen post-dispose
  same(gtN.view.has('a'), true)
})

test('lifetime: scope disposal tears down the operator AND its param subscription', () => {
  const src = new SourceNode<Row>(runtime(), { a: { val: 10 }, b: { val: 50 } })
  const nCfg = $({ n: 1 })
  const argNode = nCfg[N] as DataNode<any>
  const before = subsOn(argNode)
  const s = scope(null)
  let win: OrderedRNode<Row>
  runInScope(s, () => {
    win = orderedR<Row>(src, 'val', nCfg.at('n'), 'za')
  })
  same(subsOn(argNode), before + 1)
  same([...win!.currentOrder()], ['b'])
  s.dispose()
  same(subsOn(argNode), before)
  ok(win!.disposed)
  ok(win!.paramSrc.disposed)
  nCfg.at('n').set(2) // arg keeps working; nothing downstream recomputes
  same(win!.window.length, 1)
})

// ── installReactive: registry wrapping ───────────────────────────────────────

test('installReactive: reactive args route to R nodes, plain args delegate to the original defs', () => {
  const th = $({ v: 30 })
  const nCfg = $({ n: 2 })
  const src = new SourceNode<Row>(runtime(), { a: { val: 10 }, b: { val: 50 } })

  const rGt = registry.get('gt')!.create(src, 'val', th.at('v'))
  ok(rGt instanceof CompareRNode)
  conform(rGt)
  same([...rGt.snapshot().keys()], ['b'])

  const pGt = registry.get('gt')!.create(src, 'val', 30)
  ok(pGt instanceof FilterNode && !(pGt instanceof CompareRNode))
  same([...pGt.snapshot().keys()], ['b'])

  const rZa = registry.get('za')!.create(src, 'val', nCfg.at('n'))
  ok(rZa instanceof OrderedRNode)
  const pZa = registry.get('za')!.create(src, 'val', 2)
  ok(pZa instanceof OrderedView && !(pZa instanceof OrderedRNode))

  const rTop = registry.get('top')!.create(src, nCfg.at('n'))
  ok(rTop instanceof OrderedRNode)
  const rLim = registry.get('limit')!.create(src, nCfg.at('n'))
  ok(rLim instanceof OrderedRNode)

  const cfg = $({ c: 'val' })
  ok(registry.get('sum')!.create(src, cfg.at('c')) instanceof SumRNode)
  ok(registry.get('avg')!.create(src, cfg.at('c')) instanceof AvgRNode)
  ok(!(registry.get('sum')!.create(src, 'val') instanceof SumRNode))
})

test('installReactive: dedup is by bound-node identity + key path; plain keys delegate; idempotent', () => {
  const th = $({ v: 30, w: 60 })
  const gtDef = registry.get('gt')!
  same(gtDef.dedupKey!('val', 30), 'gt:val:30') // plain → the original static key

  const k1 = gtDef.dedupKey!('val', th.at('v'))
  const k2 = gtDef.dedupKey!('val', th.at('v'))
  same(k1, k2) // identity dedup — same bound source
  ok(typeof k1 === 'string' && (k1 as string).startsWith('gt:val:@'))
  const k3 = gtDef.dedupKey!('val', th.at('w'))
  ok(k1 !== k3) // SAME node, different key path — must not collide

  const other = $({ v: 30 })
  ok(gtDef.dedupKey!('val', other.at('v')) !== k1) // different node — different key

  const zaDef = registry.get('za')!
  same(zaDef.dedupKey!('val', 2), 'za:val:2')
  ok((zaDef.dedupKey!('val', th.at('v')) as string).startsWith('za:val:@'))
  same(zaDef.dedupKey!((a: any, b: any) => 0, th.at('v')), null) // comparator by — never dedup

  const sumDef = registry.get('sum')!
  same(sumDef.dedupKey!('val'), 'sum:val')
  ok((sumDef.dedupKey!(th.at('v')) as string).startsWith('sum:@'))

  const snapshotGt = registry.get('gt')
  installReactive() // second install is a no-op — no double wrapping
  same(registry.get('gt'), snapshotGt)
})

test('handle dispatch end-to-end: h.gt(col, reactiveThreshold) routes, dedups, and updates live', () => {
  const h = $({ a: { val: 10 }, b: { val: 50 } })
  const th = $({ v: 20 })
  const g1 = h.gt('val', th.at('v'))
  const g2 = h.gt('val', th.at('v'))
  ok(g1[N] === g2[N]) // dedup hit by node identity (a new lens each call, one view)
  ok((g1[N] as any) instanceof CompareRNode)
  conform(g1[N] as DataNode<any>)
  same(Object.keys(g1[V]), ['b'])
  th.at('v').set(5)
  same(Object.keys(g1[V]).sort(), ['a', 'b']) // live re-select through the handle
  const g3 = h.gt('val', 20)
  ok(g3 !== g1) // plain arg — different dedup key

  const nCfg = $({ n: 1 })
  const w = h.za('val', nCfg.at('n'))
  ok((w[N] as any) instanceof OrderedRNode)
  same(w[V], [{ val: 50 }]) // ordered views materialize as arrays in rank order
  nCfg.at('n').set(2)
  same(w[V], [{ val: 50 }, { val: 10 }])
})

// ── mid-batch read-your-writes ───────────────────────────────────────────────

test('mid-batch: derived reads see the post-write TARGET param; no effect fires until flush', () => {
  const src = new SourceNode<Row>(runtime(), { a: { val: 10 }, b: { val: 40 } })
  const th = $({ v: 20 })
  const nCfg = $({ n: 1 })
  const gtN = compareR<Row>(src, 'gt', 'val', th.at('v'))
  const win = orderedR<Row>(gtN, 'val', nCfg.at('n'), 'za')
  conform(gtN)
  conform(win)
  let effects = 0
  gtN.connect({ wantsOrder: false, origin: null, apply: () => effects++ })

  batch(() => {
    th.at('v').set(5)
    same([...gtN.snapshot().keys()].sort(), ['a', 'b']) // target threshold visible mid-batch
    nCfg.at('n').set(2)
    same([...win.currentOrder()], ['b', 'a']) // target n visible mid-batch
    same(effects, 0) // no emission from a mid-batch read
  })
  same(effects, 1) // ONE consolidated re-select batch
  same([...gtN.snapshot().keys()].sort(), ['a', 'b'])
  same([...win.currentOrder()], ['b', 'a'])
  assertOracle(gtN, () => {
    const t = gtN.threshold() as number
    const m = new Map<RowKey, Row>()
    for (const [k, row] of src.snapshot()) if (row.val > t) m.set(k, row)
    return m
  })
})

// ── the binder primitive itself ──────────────────────────────────────────────

test('bindParam: plain arg returns as-is with no subscription; reactive returns initial (no seed emission)', () => {
  const src = new SourceNode<Row>(runtime(), { a: { val: 1 } })
  const owner = new SourceNode<Row>(runtime(), {}) // any node works as an owner
  same(bindParam(owner, 42, () => ok(false, 'plain arg must not subscribe')), 42)

  const th = $({ v: 7 })
  const argNode = th[N] as DataNode<any>
  const seen: unknown[] = []
  const init = bindParam(owner, th.at('v'), (v) => seen.push(v))
  same(init, 7)
  same(seen, []) // construction-time seed NOT emitted
  th.at('v').set(8)
  same(seen, [8])
  owner.dispose()
  th.at('v').set(9)
  same(seen, [8]) // detached with the owner
  same(subsOn(argNode), 0)
  void src
})

// ── seeded churn ─────────────────────────────────────────────────────────────

test('churn: 320 seeded steps mixing data writes, threshold moves, window resizes, column flips', () => {
  type CRow = { val: number; qty: number }
  const src = new SourceNode<CRow>(runtime(), {})
  const cfg = $({ t: 0, n: 3, col: 'qty' })
  const gtN = compareR<CRow>(src, 'gt', 'val', cfg.at('t'))
  const win = orderedR<CRow>(gtN, 'val', cfg.at('n'), 'za')
  const sm = sumR<CRow>(src, cfg.at('col'))
  conform(src)
  conform(gtN)
  conform(win)
  conformScalar(sm as any)

  const rnd = lcg(0xfeedbee5)
  // Unique, dyadic-exact vals: integer part strictly increases (no sort ties);
  // the /1024 fraction is exactly representable so incremental sums are exact.
  let vc = 0
  const uniqueVal = () => {
    vc++
    return vc + (vc % 997) / 1024
  }
  let nextId = 0
  const liveKeys = () => [...src.snapshot().keys()]
  const randKey = () => {
    const ks = liveKeys()
    return ks.length === 0 ? null : ks[(rnd() * ks.length) | 0]
  }
  const oneWrite = () => {
    const r = rnd()
    if (r < 0.4 || src.snapshot().size === 0) {
      src.write(`r${nextId++}`, [], { val: uniqueVal(), qty: (rnd() * 100) | 0 })
    } else if (r < 0.6) {
      const k = randKey()
      if (k !== null) src.remove(k)
    } else if (r < 0.85) {
      const k = randKey()
      if (k !== null) src.write(k, ['val'], uniqueVal())
    } else {
      const k = randKey()
      if (k !== null) src.write(k, ['qty'], (rnd() * 100) | 0)
    }
  }
  const oneParamMove = () => {
    const r = rnd()
    if (r < 0.45) {
      // threshold: a live row's exact val (boundary, strict >) or a random cut
      const k = randKey()
      const t = k !== null && rnd() < 0.5 ? src.snapshot().get(k)!.val : rnd() * vc
      cfg.at('t').set(t)
    } else if (r < 0.8) {
      cfg.at('n').set(rnd() < 0.12 ? undefined : (rnd() * 7) | 0) // includes 0 and Infinity
    } else {
      cfg.at('col').set((cfg.at('col')[V] as string) === 'qty' ? 'val' : 'qty')
    }
  }

  const gtOracle = () => {
    const t = gtN.threshold() as number
    const m = new Map<RowKey, CRow>()
    for (const [k, row] of src.snapshot()) if (row.val > t) m.set(k, row)
    return m
  }
  const winExpect = () => {
    const t = gtN.threshold() as number
    const entries = [...src.snapshot()].filter(([, r]) => r.val > t)
    entries.sort((a, b) => b[1].val - a[1].val) // vals unique — total order
    const n = win.windowSize()
    const lim = n === Infinity ? entries.length : Math.max(0, Math.min(entries.length, Math.trunc(n)))
    return entries.slice(0, lim)
  }
  const sumExpect = () => {
    const col = sm.column() as 'val' | 'qty'
    let total = 0
    for (const row of src.snapshot().values()) total += row[col]
    return total
  }

  for (let step = 0; step < 320; step++) {
    const r = rnd()
    if (r < 0.5) {
      oneWrite()
    } else if (r < 0.8) {
      oneParamMove()
    } else {
      batch(() => {
        const n = 1 + ((rnd() * 3) | 0)
        for (let i = 0; i < n; i++) oneWrite()
        if (rnd() < 0.6) oneParamMove()
      })
    }
    assertOracle(gtN, gtOracle, `gt oracle @ step ${step}`)
    assertOracle(win, () => new Map(winExpect()), `window oracle @ step ${step}`)
    same([...win.currentOrder()], winExpect().map((e) => e[0]), `window order @ step ${step}`)
    same(sm.value(), sumExpect(), `sum @ step ${step}`)
  }
  ok(src.snapshot().size > 0)
})

// ── betweenR ─────────────────────────────────────────────────────────────────

test('betweenR: reactive bounds through the $ handle — brush walk, oracle, dedup, lifetime', () => {
  const d = $({
    a: { val: 10 }, b: { val: 25 }, c: { val: 50 }, d: { val: 75 }, e: { val: 90 },
  } as Record<string, Row>)
  const filters = $({ r: [] as number[], other: [0, 1] as number[] })
  const dim = d.between('val', filters.at('r'))
  const bn = dim[N] as BetweenNode<Row>
  conform(bn)
  const oracle = () => {
    const m = new Map<RowKey, Row>()
    for (const [k, row] of (d[N] as DataNode<Row>).snapshot())
      if (row.val >= bn.lo && row.val <= bn.hi) m.set(k, row)
    return m
  }
  // [] = unfiltered (±∞) — the v2 empty-filter contract
  same(bn.view.size, 5)
  assertOracle(bn, oracle)

  const batches = collect(bn)
  filters.at('r').set([20, 60]) // a, d, e leave — ONE consolidated batch
  same(batches.length, 1)
  same(batches[0].rows.map((x) => x.op).sort(), ['remove', 'remove', 'remove'])
  assertOracle(bn, oracle)

  filters.at('r').set([20, 80]) // d re-enters via the walk (only the crossing row)
  same(batches.length, 2)
  same(batches[1].rows.length, 1)
  ok(batches[1].rows[0].op === 'add' && batches[1].rows[0].key === 'd')
  assertOracle(bn, oracle)

  filters.at('other').set([5, 6]) // unrelated key: effect fires, leaf unchanged → no-op
  same(batches.length, 2)

  filters.at('r').set([]) // reset re-opens to ±∞ — a and e re-enter
  same(batches.length, 3)
  same(batches[2].rows.map((x) => x.key).sort(), ['a', 'e'])
  assertOracle(bn, oracle)

  d.at('f').set({ val: 33 }) // the data path stays incremental
  same(batches.length, 4)
  assertOracle(bn, oracle)

  // dedup by bound-node identity + key path — never by current value
  ok(d.between('val', filters.at('r'))[N] === dim[N])
  ok(d.between('val', filters.at('other'))[N] !== dim[N])

  // lifetime: disposing the operator detaches the param subscription
  bn.dispose()
  const before = batches.length
  filters.at('r').set([0, 1])
  same(batches.length, before)
})

test('betweenR churn: 300 seeded steps mixing writes, removes, and bound moves — oracle every step', () => {
  const d = $({} as Record<string, Row>)
  const filters = $({ r: [] as number[] })
  const dim = d.between('val', filters.at('r'))
  const bn = dim[N] as BetweenNode<Row>
  conform(bn)
  const cnt = dim.length()
  const oracle = () => {
    const m = new Map<RowKey, Row>()
    for (const [k, row] of (d[N] as DataNode<Row>).snapshot())
      if (row.val >= bn.lo && row.val <= bn.hi) m.set(k, row)
    return m
  }
  const rnd = lcg(0xbe7)
  let nextId = 0
  for (let step = 0; step < 300; step++) {
    const r = rnd()
    if (r < 0.45) {
      d.at('k' + nextId++).set({ val: (rnd() * 100) | 0 })
    } else if (r < 0.6 && nextId > 0) {
      d.at('k' + ((rnd() * nextId) | 0)).remove()
    } else if (r < 0.85) {
      const lo = (rnd() * 100) | 0
      const hi = (rnd() * 100) | 0
      filters.at('r').set([lo, hi]) // crossed bounds normalize inside setBounds
    } else {
      filters.at('r').set([])
    }
    assertOracle(bn, oracle, `between oracle @ step ${step}`)
    same(cnt[V], oracle().size, `count @ step ${step}`)
  }
})

// ── maxR / minR ──────────────────────────────────────────────────────────────

// setBounds skips a write when the new bounds equal the bounds source's
// stored value. Called from an effect, an earlier bounds write may still
// wait in the queue: when the argument goes X, Y and back to X in one
// flush, the call for X saw X stored and wrote nothing, then the queued Y
// landed, and the view stayed at Y while its argument read X.
test('betweenR: bounds that go back to their stored value while an earlier bounds write waits in the queue end at the argument\'s value', () => {
  const names = (h: any) => Object.keys(h[V]).sort()
  // an effect connected before the view puts the bounds back in the same flush
  const d = $({ a: { val: 100 }, b: { val: 500 }, c: { val: 900 } } as Record<string, Row>)
  const filters = $({ w: [0, 1000] as number[] })
  filters.sink({
    apply() {
      if (filters.at('w')[V][1] === 200) filters.at('w').set([0, 1000])
    },
  })
  const dim = d.between('val', filters.at('w'))
  conform(dim[N])
  filters.at('w').set([0, 200])
  same(filters.at('w')[V], [0, 1000])
  same(names(dim), ['a', 'b', 'c'])
  same((dim[N] as BetweenNode<Row>).bounds(), [0, 1000])

  // bounds from a to() of a reactive view: no effect of the user's
  const s = $({ a: { val: 100 }, b: { val: 300 }, c: { val: 500 }, d: { val: 700 } } as Record<string, Row>)
  const c = $({ t: 400 })
  const span = (h: any) =>
    h.between(
      'val',
      h.gt('val', c.at('t')).to((o: Record<string, Row>) => {
        const vs = Object.values(o).map((r) => r.val)
        return vs.length === 0 ? [] : [Math.min(...vs), Math.max(...vs)]
      }),
    )
  const below = s.filter(() => true).except(s.gt('val', c.at('t'))) // rows with val <= t
  const b = span(below)
  conform(b[N])
  const bad: string[] = []
  for (const t of [200, 600, 50, 800, 250, 600]) {
    c.at('t').set(t)
    const fresh = span(s.filter(() => true).except(s.gt('val', c.at('t'))))
    if (names(b).join() !== names(fresh).join()) bad.push(`t = ${t}: ${names(b)}, not ${names(fresh)}`)
  }
  same(bad, [])
})

test('maxR/minR: reactive column re-projects — one scalar delta per move; incremental after', () => {
  // STATUS gap 3's "wrap max/min in installReactive": a reactive column arg
  // used to project rows through r?.[proxy] → undefined → a silently-
  // undefined extremum. Same param-source shape as sumR, plus the projFn
  // re-mint (TrackedScalarNode's projection closes over the ctor column).
  const src = new SourceNode<{ x: number; y: number }>(runtime(), {
    a: { x: 1, y: 10 }, b: { x: 2, y: 20 },
  })
  const cfg = $({ c: 'x' })
  const mx = maxR(src, cfg.at('c'))
  const mn = minR(src, cfg.at('c'))
  conformScalar(mx as any)
  conformScalar(mn as any)
  same(mx.value(), 2)
  same(mn.value(), 1)

  const batches = collect(mx as unknown as DataNode<never>)
  cfg.at('c').set('y')
  same(batches.length, 1)
  same(batches[0].scalar, { prev: 2, next: 20 })
  same(mx.value(), 20)
  same(mn.value(), 10)
  same(mx.column(), 'y')

  src.write('c', [], { x: 0, y: 99 }) // incremental add AFTER the rebuild
  same(mx.value(), 99)
  same(mn.value(), 10)
  src.remove('c') // eviction of the extremum → lazy rescan path
  same(mx.value(), 20)

  cfg.at('c').set('x') // back — tracked set re-projects
  same(mx.value(), 2)
  same(mn.value(), 1)
})

test('max/min via the handle: a reactive column arg dispatches to maxR/minR and dedups by identity', () => {
  const d = $({ a: { x: 1, y: 10 }, b: { x: 2, y: 20 } })
  const cfg = $({ c: 'x' })
  const m1 = d.max(cfg.at('c'))
  const m2 = d.max(cfg.at('c'))
  assert.strictEqual(m1[N], m2[N]) // dedup by bound-node identity, the sum/avg rule
  same(m1[V], 2)
  cfg.at('c').set('y')
  same(m1[V], 20)
  same(d.min(cfg.at('c'))[V], 10)
})

// data 4's own: a collection node's value as a reactive argument was built
// by assignment, and a row keyed __proto__ set the object's prototype
test('reactiveArg: a raw collection node\'s value holds a row keyed __proto__ as an own field', () => {
  const rt = new Runtime()
  const rows: any = { a: { n: 1 } }
  Object.defineProperty(rows, '__proto__', { value: { n: 2 }, enumerable: true, writable: true, configurable: true })
  const src = new SourceNode<any>(rt, rows)
  const v = reactiveArg(src).current() as any
  assert.ok(Object.hasOwn(v, '__proto__'))
  assert.strictEqual(Object.getPrototypeOf(v), Object.prototype)
  assert.deepStrictEqual(Object.keys(v), ['a', '__proto__'])
})

// ── reactive arguments given as child handles (data 5, D1's review) ─────────
//
// A child handle of a source given as a reactive argument is filed in the
// source's path index by its row key (kernel/paths.ts), so only the commits
// that touch its row reach the view it parameterizes, and a value that did
// not move is not handed on. Before, each was an effect on the whole source,
// and every commit of the source queued one param write for each such view,
// moved or not; the cascade cap counts queued writes, so 1,000 such views
// made every write to the source throw the cap's error, with no cycle.

const keysOf = (h: any): string[] => Object.keys(h[V]).sort()

test('reactive child-handle arguments: 1,000 views over one source, a write to a row none reads, or to a read row that leaves the value, throws nothing', () => {
  const rt = new Runtime()
  const rows: Record<string, { n: number; m: number }> = {}
  for (let i = 0; i < 2000; i++) rows['k' + i] = { n: i, m: 0 }
  const s = $(rows, { runtime: rt })
  const tRows: Record<string, { n: number }> = {}
  for (let j = 0; j < 50; j++) tRows['t' + j] = { n: j * 40 }
  const t = $(tRows, { runtime: rt })
  const K = 1000
  const views: any[] = []
  for (let i = 0; i < K; i++) views.push(t.gt('n', s.at('k' + i).at('n')))
  const check = (what: string): void => {
    for (let i = 0; i < K; i++) {
      const th = (s.at('k' + i)[V] as any).n
      const want = Object.keys(tRows).filter((k) => tRows[k].n > th).sort()
      same(keysOf(views[i]), want, `${what}: view ${i}`)
    }
  }
  check('made')
  // each argument a reader of its row in the source's path index, none an effect
  same([(s[N] as DataNode<any>).effects.length, (s[N] as DataNode<any>).paths?.readers], [0, K])
  same((s[N] as DataNode<any>).paths?.slots, K)
  s.at('k1500').at('n').set(7) // a row no argument reads
  check('a write to a row none reads')
  s.at('k3').at('m').set(1) // an argument's row, its value as it was
  check('a write to a read row that leaves the value')
  batch(() => {
    s.at('k1999').at('m').set(2)
    s.at('k5').at('m').set(2)
  })
  check('a batch of both')
  rt.batch(() => {
    s.at('k1999').at('m').set(3)
    s.at('k5').at('m').set(3)
  })
  check('a batch of both on its runtime')
  s.at('k3').at('n').set(1000) // the value moves: its view follows
  check('a moved value')
  same(keysOf(views[3]), ['t26', 't27', 't28', 't29', 't30', 't31', 't32', 't33', 't34', 't35', 't36', 't37', 't38', 't39', 't40', 't41', 't42', 't43', 't44', 't45', 't46', 't47', 't48', 't49'])
})

test('reactive child-handle arguments: 1,000 views on 1,000 fields of one row, a write to another field of it throws nothing', () => {
  const rt = new Runtime()
  const K = 1000
  const row: Record<string, number> = { x: 0 }
  for (let i = 0; i < K; i++) row['f' + i] = i
  const s = $({ r: row, other: { x: 0 } }, { runtime: rt })
  const tRows: Record<string, { n: number }> = {}
  for (let j = 0; j < 20; j++) tRows['t' + j] = { n: j * 50 }
  const t = $(tRows, { runtime: rt })
  const views: any[] = []
  for (let i = 0; i < K; i++) views.push(t.gt('n', s.at('r').at('f' + i)))
  const check = (what: string): void => {
    const r = s.at('r')[V] as any
    for (let i = 0; i < K; i++) {
      const want = Object.keys(tRows).filter((k) => tRows[k].n > r['f' + i]).sort()
      same(keysOf(views[i]), want, `${what}: view ${i}`)
    }
  }
  check('made')
  s.at('r').at('x').set(1) // the row every argument reads, none of their values
  check('a write to another field of the row')
  s.at('other').at('x').set(1)
  check('a write to another row')
  s.at('r').at('f5').set(500)
  check('one value moved')
})

test('reactive child-handle arguments: the param write is queued at the argument\'s place among its source\'s effects, as before', () => {
  const rt = new Runtime()
  const s = $({ a: { n: 1 }, b: { n: 1 } }, { runtime: rt })
  const t = $({ x: { n: 0 }, y: { n: 5 } }, { runtime: rt })
  const u = $({ c: 0 }, { runtime: rt })
  const log: string[] = []
  u.sink({ apply: (b: any) => log.push('u ' + b.rows.map((d: any) => d.row).join()) })
  let n = 0
  // before the view's argument: queues a write to u
  s.sink({ apply: () => u.at('c').set('A' + ++n) })
  const v = t.gt('n', s.at('a').at('n'))
  v.sink({ apply: (b: any) => log.push('view ' + b.rows.map((d: any) => d.op + ':' + d.key).join()) })
  // after it: another
  s.sink({ apply: () => u.at('c').set('B' + n) })
  s.at('a').at('n').set(9) // the argument moves: the view loses y
  same(log, ['u A1', 'view remove:y', 'u B1'])
  log.length = 0
  s.at('b').at('n').set(2) // a row the argument does not read: no param write
  same(log, ['u A2', 'u B2'])
  log.length = 0
  s.at('a').at('n').set(0) // back: the view gains y
  same(log, ['u A3', 'view add:y', 'u B3'])
})

test('reactive child-handle arguments over a backed source: only a take that touches the argument\'s row reads it, and its view follows', async () => {
  const { backed } = await import('../api/index.ts')
  const { RefBacking } = await import('../conformance/backing-ref.ts')
  const rt = new Runtime()
  const ref = new RefBacking({ rows: { a: { n: 3, m: 0 }, d: { n: 1, m: 0 } } })
  let reads = 0
  const find = ref.find.bind(ref)
  ref.find = (k: string, o: any) => {
    if (k === 'a') reads++
    return find(k, o)
  }
  const b = backed(ref, { runtime: rt })
  const t = $({ x: { n: 0 }, y: { n: 5 } }, { runtime: rt })
  const v = t.gt('n', b.at('a').at('n'))
  same(keysOf(v), ['y'])
  const r0 = reads
  ref.write('d', ['m'], 1)
  ref.take() // a row the argument does not read
  same(reads, r0, 'a take that does not touch the argument\'s row does not read it')
  ref.write('a', ['m'], 1)
  ref.take() // its row, its value as it was
  same(keysOf(v), ['y'])
  ref.write('a', ['n'], 9)
  ref.take() // its value moves
  same(keysOf(v), [])
  ref.write('a', ['n'], -1)
  ref.take()
  same(keysOf(v), ['x', 'y'])
})

// The one trace the move leaves (STATUS.md, "The review of D1, fixed:
// decided before the code", item 3): a between's bounds given as a child
// handle, its row written again while its first bounds write waits in the
// queue. Before, that commit asked between for the same bounds again, and
// since the stored ones were not yet the new ones it wrote them once more:
// one more commit, which told no sink (the bounds did not move). Now the
// argument's value did not move, so nothing is written. Every view and
// sink is told the same; only the runtime's commit count is one less.
test('reactive child-handle arguments: a between\'s bounds asked again with the same value while its write waits make no second commit', () => {
  const rt = new Runtime()
  const f = $({ r: { range: [2, 5], other: 0 } }, { runtime: rt })
  const d = $({ a: { v: 1 }, b: { v: 3 }, c: { v: 7 } }, { runtime: rt })
  let commits = 0
  rt.onCommit(() => commits++)
  let once = true
  // before the between's argument: writes the argument's row again, queued
  // ahead of the bounds write
  f.sink({ apply: () => {
    if (once) {
      once = false
      f.at('r').at('other').set(1)
    }
  } })
  const bt = d.between('v', f.at('r').at('range'))
  const log: string[] = []
  bt.sink({ apply: (x: any) => log.push(x.rows.map((e: any) => e.op + ':' + e.key).join()) })
  f.at('r').at('range').set([2, 8])
  same(log, ['add:c'])
  same(keysOf(bt), ['b', 'c'])
  same(commits, 3, 'the range, the other field, the bounds: no fourth commit of the same bounds')
})
