// conformance/schedule.test.ts — SCHEDULE.md made EXECUTABLE (W4).
//
// One test per numbered clause of contract/SCHEDULE.md, run against the real
// kernel (fresh Runtime per test — no shared graph state). This suite is the
// cross-repo timing contract: data CI runs it here, fero CI runs this same
// file against data HEAD, and any clause change must bump SCHEDULE_VERSION
// (contract/index.ts) — the constant is asserted below, so a behavioral edit
// that forgets the bump fails in BOTH repos on the clause it changed. The
// existence proof for why this file must be executable and not prose: data
// c870bde changed re-entrant write timing (inline → deferred drain), no test
// on either side pinned it, and fero shipped a cluster-wide silent lost write
// (fero DECISIONS Z).

import { test } from '../../shim/test.js'
import assert from '../../shim/assert.js'
import { Runtime } from '../kernel/runtime.js'
import { SourceNode } from '../kernel/node.js'
import { conform } from './harness.js'
import { filter } from '../ops/rowops.js'
import { sum } from '../ops/aggregate.js'
import { az } from '../ops/ordered.js'
import { intersect } from '../ops/setops.js'
import { SCHEDULE_VERSION } from '../contract/index.js'
import { $, handleFor, node, value, backed } from '../api/index.js'
import { scope, runInScope, onCleanup } from '../kernel/scope.js'
import { RefBacking } from './backing-ref.js'
                                                       
import { ingest, fromAsync, InMemoryBacking } from '../seam/index.js'

const same = assert.deepStrictEqual
const ok = assert.ok

                        

function capture   (node     , origin                = null)                   {
  const out                   = []
  node.connect({ wantsOrder: true, origin, apply: (b                ) => out.push(b) })
  return out
}

//! SCHEDULE_VERSION — the constant this suite executes; a clause change without a bump fails here.
test('SCHEDULE_VERSION is exported at runtime and matches this suite', () => {
  same(SCHEDULE_VERSION, 6) // v2: clause 10 deep-path law (W3); v3: clause 11 value domain (W15); v4: clause 7 mid-batch attach; v5: clause 4 isolates operators, clause 5's cap leaves nothing behind; v6: a view whose rows come from a disposed or stopped view is cut off
})

//! Clause 1 — a bare write is a SYNCHRONOUS batch of one; central Object.is no-op drop.
test('clause 1: bare write = synchronous batch of one; Object.is-equal write emits nothing', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, { a: { n: 1 } })
  conform(src)
  const batches = capture     (src)

  src.write('a', ['n'], 2)
  same(batches.length, 1) // delivered BEFORE write() returned — no microtask hop
  same(batches[0].rows.length, 1)
  same(src.snapshot().get('a'), { n: 2 })

  src.write('a', ['n'], 2) // Object.is at the written leaf — dropped centrally
  same(batches.length, 1) // no phantom batch
})

//! Clause 2 — read-your-writes mid-batch: sources AND derived reads consistent; no emission until close.
test('clause 2: mid-batch reads see all writes so far; no effect fires until batch close', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, { a: { n: 1 } })
  const big = filter(src, (r     ) => r.n > 10)
  conform(src)
  conform(big)
  const srcBatches = capture     (src)
  const bigBatches = capture     (big)

  rt.batch(() => {
    src.write('a', ['n'], 50)
    same(src.get('a'), { n: 50 }) // (a) source read post-write mid-batch
    ok(big.hasRow('a')) // (b) derived read consistent mid-batch (pull recompute)
    same(srcBatches.length, 0) // ...but NO effect fired, no record emitted
    same(bigBatches.length, 0)
  })
  same(srcBatches.length, 1) // one consolidated commit at close
  same(bigBatches.length, 1)
})

//! Clause 2b (SCHEDULE_VERSION 6) — a disposed view, and a view cut off with it (clause 4),
//! gives its last state, inside a batch too. Pre-v6 a read inside the batch recomputed it with
//! the batch's writes, rows the view would never be told, and gave them up again at the close.
test('clause 2b: a disposed view, and a view cut off with it, gives its last state inside a batch too', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const P = S.filter((r     ) => r.n > 0)
  const C = P.map((r     ) => ({ m: r.n })) // its rows come from P
  const Z = P.az((x     , y     ) => x.n - y.n) // reads its rows through P
  const last = { a: { m: 1 }, b: { m: 5 } }
  rt.batch(() => {
    S.at('c').set({ n: 3 })
    same(C[value], { ...last, c: { m: 3 } }) // live: it reflects the write so far (2b)
    P.dispose()
    same(P[value], { a: { n: 1 }, b: { n: 5 } }) // disposed: its last state
    same(C[value], last) // cut off with it: its last state
    same(Z[value], [{ n: 1 }, { n: 5 }])
    same(S[value], { a: { n: 1 }, b: { n: 5 }, c: { n: 3 } }) // the source reads its writes (2a)
  })
  same(C[value], last)
  same(Z[value], [{ n: 1 }, { n: 5 }])
})

//! Clause 2b (SCHEDULE_VERSION 6) — by every read, whatever is written after: a disposed view
//! whose rows are its parents' (an order, values) keeps a copy of the rows it had. Before, one
//! with no view below it kept none and read its live parents after its dispose: a write after
//! it showed, and a row removed read as null in the order.
test('clause 2b: a disposed view whose rows are its parents\' (an order, values) gives its last state after later writes, a row removed and inside a batch too, and an except made over it later reads that state', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 2 } }, { runtime: rt })
  const Z = S.az((x     , y     ) => x.n - y.n)
  const T = S.values()
  Z.dispose() // no view below either of them
  T.dispose()
  const lastZ = [{ n: 1 }, { n: 2 }]
  const lastT = { a: { n: 1 }, b: { n: 2 } }
  S.at('a').at('n').set(40)
  S.at('c').set({ n: 3 })
  same(Z[value], lastZ)
  same(T[value], lastT)
  rt.batch(() => {
    S.at('b').remove()
    S.at('d').set({ n: 0 })
    same(Z[value], lastZ) // a disposed view never pulls (2b)
    same(T[value], lastT)
  })
  same(Z[value], lastZ)
  same(T[value], lastT)
  same(Z[node].rowCount(), 2)
  same(Z[node].currentOrder(), ['a', 'b'])
  // an except made now over a live source, the disposed values view its other
  // operand: it is not cut off (its rows are its first operand's), and it
  // reads the values view at its last state, a and b
  const A = $({ a: 0, b: 0, c: 0, d: 0 }, { runtime: rt })
  const E = A.except(T)
  same(E[node].held, false)
  same(Object.keys(E[value]), ['c', 'd'])
  S.at('e').set({ n: 5 })
  same(Object.keys(E[value]), ['c', 'd'])
})

//! Clause 2b (SCHEDULE_VERSION 6), data 5 — over a backed source a disposed view's rows are
//! keyed by row numbers a later take may give to other keys (BACKING.md section 5 item 2):
//! a read of its rows or keys throws, naming the dispose; its own state still reads.
test('clause 2b: over a backed source, a read of a disposed or cut-off view\'s rows or keys throws, inside a batch too, and its reads served from its own state give its last state', () => {
  const rt = new Runtime()
  const b = new RefBacking({ rows: { a: { n: 1 }, b: { n: 5 } } })
  const X = backed(b, { runtime: rt })
  const P = X.filter((r     ) => r.n > 0)
  const C = P.filter((r     ) => r.n > 2) // cut off with P
  const L = C.length() // a scalar view below it
  b.take()
  P.dispose()
  b.set('c', { n: 9 })
  b.take()
  for (const h of [P, C]         ) {
    assert.throws(() => h[value], /disposed/)
    assert.throws(() => h.at('b')[value], /disposed/)
    assert.throws(() => h.each(() => {}), /disposed/)
    rt.batch(() => {
      $({ t: 0 }, { runtime: rt }).at('t').set(1)
      assert.throws(() => h[value], /disposed/)
    })
  }
  same(C[node].rowCount(), 1)
  same(L[value], 1)
})

//! Clause 3 — topological flush: exactly-once per node per commit; no sink sees a half-applied graph.
test('clause 3: height-ordered propagation, exactly once, parents settled before a child sink fires', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, { a: { n: 5 }, b: { n: 20 } })
  const lo = filter(src, (r     ) => r.n < 100)
  const hi = filter(src, (r     ) => r.n > 1)
  const both = intersect(lo, hi)
  conform(both)

  let applies = 0
  both.connect({
    wantsOrder: false,
    origin: null,
    apply(b                  ) {
      applies++
      // No half-applied graph: when this child's effect observes the commit,
      // BOTH parents are already settled to post-write state.
      ok(lo.hasRow('c'))
      ok(hi.hasRow('c'))
      same(b.rows.length, 1)
    },
  })

  src.write('c', [], { n: 7 })
  same(applies, 1) // exactly once, not once per parent path through the diamond
})

//! Clause 4 — effects run LAST, exception-isolated; failures aggregate into ONE AggregateError.
//! Operators are isolated too (SCHEDULE_VERSION 5): pre-v5 a throwing operator escaped the
//! commit half-way — the source's sinks missed it, later siblings never settled, and the stale
//! agenda made EVERY later commit in the runtime, on any source, rethrow the same error.
test('clause 4: a throwing effect or operator never starves siblings or later commits; failures collect into one AggregateError', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, {})
  const total = sum(src, 'n')
  const seen           = []

  src.connect({
    wantsOrder: false,
    origin: null,
    apply() {
      // Effects run after ALL operator state settles: the downstream
      // aggregate already reflects this commit's write.
      same((total       ).value(), 3)
      throw new Error('sink boom')
    },
  })
  src.connect({ wantsOrder: false, origin: null, apply: (b                  ) => seen.push(b.seq) })

  assert.throws(
    () => src.write('a', [], { n: 3 }),
    (e         ) => e instanceof AggregateError && /1 effect\(s\) failed during commit/.test((e         ).message),
  )
  same(seen.length, 1) // the sibling sink still received the commit
  same(src.snapshot().get('a'), { n: 3 }) // and the write itself committed

  // Operators. A row operator (filter/map) leaves the row its function throws on OUT of its
  // view; any other operator that throws is stopped (disposed), and the views whose rows come
  // from it are cut off with it (none here: see the next test). Nothing else is touched.
  const rt2 = new Runtime()
  const cats = new SourceNode     (rt2, { luna: { n: 1 } })
  const got = capture     (cats)
  const big = filter(cats, (r     ) => r.n > 0) // throws on a null row
  conform(big)
  const ranked = az(cats, (x     , y     ) => x.n - y.n) // a non-row operator: throws on null too
  const tally = sum(cats, 'n') // a sibling with no function of its own
  let err      = null
  try {
    cats.write('mochi', [], null)
  } catch (e) {
    err = e
  }
  ok(err instanceof AggregateError)
  same(err.message, 'data: 2 view(s) failed during commit')
  same(err.errors.map((e       ) => e.message).sort(), [
    'data: az view threw during a commit and is stopped (disposed) — the other views and effects still updated; the views whose rows come from it are cut off with it',
    'data: filter threw on row "mochi" — left out of that view until the row changes',
  ])
  ok(err.errors.every((e       ) => e.cause instanceof TypeError)) // the original throw rides as cause
  same(got.length, 1) // the source's sink still received the commit
  same(cats.snapshot().get('mochi'), null) // the write committed
  ok(!big.hasRow('mochi'))
  ok(ranked.disposed)
  same(cats.children.includes(ranked), false)

  // Later commits start clean — on this source, and on one built after the failure.
  cats.write('biscuit', [], { n: 2 })
  same([...big.snapshot().keys()], ['luna', 'biscuit'])
  same(tally.value(), 3)
  same(got.length, 2) // each commit delivered once: no stale redelivery of the failed one
  const later = new SourceNode     (rt2, {})
  const all = filter(later, () => true)
  later.write('x', [], { n: 1 })
  ok(all.hasRow('x'))
  cats.write('mochi', [], { n: 5 }) // the left-out row comes back when it changes
  ok(big.hasRow('mochi'))
  same(tally.value(), 8)
})

//! Clause 4 (SCHEDULE_VERSION 6) — a view whose rows come from a disposed or stopped view
//! (through views too; a union's any operand, an intersect's or an except's first, over a
//! backed source any operand; not a mirror) is cut off with it: it keeps its last state, settles in no later commit (nor in
//! the one in flight), calls no function again, and tells its effects nothing more. Pre-v6
//! such a view stayed linked to its other parents (a filter's dependency) and, at their next
//! change, called its function on the stopped view's stale rows and told its effects so.
test('clause 4: a view whose rows come from a disposed or stopped view is cut off with it: last state kept, never settled again, no function called, its effects told nothing', () => {
  const rt = new Runtime()
  const tell = (h     ) => {
    const out           = []
    h.sink({ apply: (b     ) => void out.push(...b.rows.map((d     ) => `${d.op}:${d.key}`)) })
    return out
  }
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const D = $({ t: 0 }, { runtime: rt })
  let calls = 0
  const count = (r     ) => (calls++, r.n > (D.t       )[value])

  // stopped: a sort whose comparator throws, a filter with a dependency below it, and the
  // dependency moves in the very commit that stops the sort
  const Z = S.az((x     , y     ) => {
    if (x.n === 99 || y.n === 99) throw new Error('no 99')
    return x.n - y.n
  })
  const C = Z.filter(count, D)
  const below = C.map((r     ) => ({ m: r.n })) // through views too
  conform(C[node])
  const toldC = tell(C)
  const toldBelow = tell(below)
  const lastC = C[value]
  const was = calls
  assert.throws(
    () =>
      rt.batch(() => {
        S.at('c').set({ n: 99 })
        D.at('t').set(1)
      }),
    (e     ) =>
      e instanceof AggregateError &&
      e.errors.length === 1 &&
      e.errors[0].message.startsWith('data: az view threw during a commit and is stopped (disposed) — '),
  )
  ok(Z[node].disposed)
  same(calls, was) // not settled in the stopping commit: its function is not called there
  same([toldC, toldBelow], [[], []]) // and its effects are told nothing
  D.at('t').set(3) // a later move of the dependency
  S.at('d').set({ n: 2 })
  same(calls, was) // nor in any later commit
  same([toldC, toldBelow], [[], []])
  same(C[value], lastC) // it keeps its last state
  same(below[value], { a: { m: 1 }, b: { m: 5 } })
  same([C[node].held, below[node].held], [true, true])

  // disposed by its owner, and by its scope's end: the same
  const P = S.filter((r     ) => r.n > 0)
  const byOwner = P.filter(count, D)
  const toldOwner = tell(byOwner)
  const sc = scope()
  const Q = runInScope(sc, () => S.filter((r     ) => r.n > 0))
  const byScope = Q.filter(count, D) // made outside the scope
  const toldScope = tell(byScope)
  const lastOwner = byOwner[value]
  const lastScope = byScope[value]
  P.dispose()
  sc.dispose()
  const was2 = calls
  D.at('t').set(6)
  same(calls, was2)
  same([toldOwner, toldScope], [[], []])
  same([byOwner[value], byScope[value]], [lastOwner, lastScope])

  // set operators: a union with any operand disposed is cut off; an except or an intersect
  // only with its first, its other operands read at their last state, as a dependency is
  const X = S.filter((r     ) => r.n > 1)
  const Y = S.filter((r     ) => r.n > 1)
  const W = S.filter((r     ) => r.n > 1)
  const U = S.union(X)
  const E = S.except(Y)
  const I = W.intersect(S)
  const toldU = tell(U)
  const toldE = tell(E)
  const toldI = tell(I)
  X.dispose()
  Y.dispose()
  W.dispose()
  S.at('e').set({ n: 7 })
  same(toldU, [])
  same(toldI, [])
  same(toldE, ['add:e']) // not cut off: it follows S; Y, disposed, excludes nothing more
  same([U[node].held, I[node].held, E[node].held], [true, true, false])

  // a mirror is not cut off (it can be moved): it reads the last state until it is moved
  const F = S.filter((r     ) => r.n < 3)
  const M = F.mirror()
  F.dispose()
  ok(!M[node].held)
  M.set(S.filter((r     ) => r.n > 6))
  same(M[value], { c: { n: 99 }, e: { n: 7 } })
})

//! Clause 4 (SCHEDULE_VERSION 6) — a disposed source cuts off the views whose rows come
//! from it, as a disposed view does; the source itself still takes writes, as in data 4.
test('clause 4: a view whose rows come from a disposed source is cut off with it, while the source still takes writes and gives them to its own reads', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const F = S.filter((r     ) => r.n > 2)
  const Z = S.az((x     , y     ) => x.n - y.n)
  const told           = []
  F.sink({ apply: (bt     ) => void told.push(...bt.rows.map((d     ) => `${d.op}:${d.key}`)) })
  S.dispose()
  same([F[node].held, Z[node].held], [true, true])
  rt.batch(() => {
    S.at('c').set({ n: 9 })
    S.at('a').remove()
    same(Z[value], [{ n: 1 }, { n: 5 }])
  })
  same(S[value], { b: { n: 5 }, c: { n: 9 } })
  same(F[value], { b: { n: 5 } })
  same(Z[value], [{ n: 1 }, { n: 5 }])
  same(told, [])
})

//! Clause 4 (SCHEDULE_VERSION 6), data 5 — over a backed source an except or an intersect is
//! cut off with any operand: a disposed operand's last rows are keyed by row numbers, and a
//! later take may give one to a new key, which it would take for the old row.
test('clause 4: over a backed source, an except or an intersect is cut off with any operand disposed', () => {
  for (const op of ['except', 'intersect']         ) {
    const rt = new Runtime()
    const b = new RefBacking({ rows: { a: { n: 1 }, b: { n: 5 } }, reuse: true })
    const X = backed(b, { runtime: rt })
    const B = X.filter((r     ) => r.n > 4)
    const E = op === 'except' ? X.except(B) : X.intersect(B)
    const L = E.length()
    const told           = []
    E.sink({ apply: (bt     ) => void told.push(...bt.rows.map((d     ) => `${d.op}:${d.key}`)) })
    b.take()
    B.dispose()
    same(E[node].held, true, op)
    b.remove('b')
    b.take()
    b.set('c', { n: 5 }) // it gets the row number b had
    b.take()
    same(told, [], op)
    same(L[value], 1, op)
  }
})

//! Clause 4 (SCHEDULE_VERSION 6) — a scope's end disposes in the order things were made, and
//! a child scope's cleanups run as it goes: so the views below a disposed view are cut off at
//! its dispose, though the same scope disposes them later, and a cleanup's write misses them.
test('clause 4: a scope\'s end cuts off the views below each view it disposes at that dispose, those it disposes later among them: a cleanup that writes in between reaches none of them', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const D = $({ t: 0 }, { runtime: rt })
  const sc = scope()
  let P     , C     , U     
  let calls = 0
  runInScope(sc, () => {
    P = S.filter((r     ) => r.n > 0)
    // a child scope made between P and the views below P: its cleanup runs
    // after P's dispose and before theirs
    runInScope(scope(), () =>
      onCleanup(() => {
        D.at('t').set(3)
        S.at('q').set({ n: 200 })
      }),
    )
    C = P.filter((r     ) => (calls++, r.n > (D.t       )[value]), D)
    U = P.union(S.filter((r     ) => r.n > 100))
  })
  const told           = []
  for (const h of [C, U]) h.sink({ apply: (bt     ) => void told.push(...bt.rows.map((d     ) => `${d.op}:${d.key}`)) })
  const last = [C[value], U[value]]
  calls = 0
  sc.dispose()
  same(calls, 0)
  same(told, [])
  same([C[value], U[value]], last)
})

//! Clause 4 (SCHEDULE_VERSION 6) — as the views cut off with it, a disposed view settles in
//! no later commit, nor in the commit in flight if it has not settled in it yet (a view's
//! function disposed it). Before, it settled there, and gave a state no sink was told.
test('clause 4: a view disposed while it waits to settle in the commit in flight (from a view\'s function) settles neither in it nor later: it keeps its last state', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const F = S.filter(() => true)
  const P = F.filter((r     ) => r.n < 50) // above it: it settles after the view below
  const T = F.sum('n')
  let fire = false
  S.filter((r     ) => {
    if (fire && r.n === 77) {
      fire = false
      P.dispose()
      T.dispose()
    }
    return true
  })
  fire = true
  rt.batch(() => {
    S.at('b').at('n').set(6)
    S.at('z').set({ n: 77 })
  })
  same(P[value], { a: { n: 1 }, b: { n: 5 } })
  same(T[value], 6)
  S.at('a').at('n').set(2)
  same(P[value], { a: { n: 1 }, b: { n: 5 } })
  same(T[value], 6)
})

//! Clause 5 — re-entrancy: a write inside an effect queues as the NEXT commit, FIFO; cycles hit the cap.
test('clause 5: effect-issued writes drain FIFO as separate next commits', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, {})
  conform(src)
  const commits             = []
  let armed = true
  src.connect({
    wantsOrder: false,
    origin: null,
    apply(b                  ) {
      commits.push(b.rows.map((d) => String(d.key)))
      if (armed) {
        armed = false
        src.write('second', [], { n: 2 }) // queued — must NOT join this commit
        src.write('third', [], { n: 3 }) // queued behind it, FIFO
      }
    },
  })

  src.write('first', [], { n: 1 })
  // Three separate commits, program order: the re-entrant writes were not
  // folded into the triggering batch and not reordered.
  same(commits, [['first'], ['second'], ['third']])
})

test('clause 5: an unbounded write cascade throws at the cycle cap, not an infinite loop', () => {
  const rt = new Runtime()
  const src = new SourceNode               (rt, { k: { n: 0 } })
  let i = 0
  src.connect({
    wantsOrder: false,
    origin: null,
    apply() {
      src.write('k', ['n'], ++i) // always-fresh value: a genuine cycle
    },
  })
  assert.throws(() => src.write('k', ['n'], -1), /re-entrant write cascade exceeded 1000 commits/)
  // The cap leaves nothing behind (SCHEDULE_VERSION 5): it used to fire with the source still
  // dirty and the queue full, so the next write — even on an unrelated source — resumed the
  // cycle and threw the same error.
  const other = new SourceNode               (rt, {})
  const got = capture               (other)
  other.write('x', [], { n: 1 })
  same(got.length, 1)
  same(src.snapshot().get('k'), { n: i - 1 }) // the last write that ran committed; the queued one the cap dropped never applied
})


//! Clause 5 (SCHEDULE_VERSION 6) — a mirror's move from an effect is a write: it queues
//! whole, after the writes queued before it. Before, the mirror moved at once and only its
//! control write queued, so an earlier queued write reached it below its new view.
test('clause 5: a mirror\'s move issued inside an effect queues whole, in order: until it runs the mirror reads the rows it had, as a source read right after a queued write gives the value before it', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 2 } }, { runtime: rt })
  const X = S.filter((r     ) => r.n < 2)
  const Y = S.filter((r     ) => r.n >= 2)
  const M = X.mirror()
  conform(M[node])
  const told           = []
  M.sink({ apply: (bt     ) => void told.push(bt.rows.map((d     ) => `${d.op}:${d.key}`).join(',')) })
  const seen            = []
  const T = $({ go: 0 }, { runtime: rt })
  T.sink({
    apply: () => {
      S.at('b').at('n').set(3)
      seen.push(S.at('b')[value])
      M.set(Y)
      seen.push(M[value])
    },
  })
  T.at('go').set(1)
  same(seen, [{ n: 2 }, { a: { n: 1 } }])
  same(told, ['remove:a,add:b']) // the write first (it reaches Y, not M), then the move
  same(M[value], { b: { n: 3 } })
})
//! Clause 6 — origin tokens: batch carries its origin; suppression is a declarative identity compare; issue-time capture for queued writes.
test('clause 6: same-origin sinks are suppressed (source AND derived); re-entrant writes carry issue-time origin', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, {})
  const mine = Symbol('peer-A')
  const view = filter(src, (r     ) => r.n > 0)

  const asMine = capture     (src, mine)
  const asOther = capture     (src, Symbol('peer-B'))
  const asNull = capture     (src, null)
  const derivedAsMine = capture     (view, mine)

  ingest(src, [{ t: 'add', k: 'a', v: { n: 1 } }], { origin: mine })
  same(asMine.length, 0) // echo suppressed at the kernel effect loop
  same(derivedAsMine.length, 0) // suppression reaches DERIVED sinks too
  same(asOther.length, 1)
  same(asNull.length, 1)
  same(asNull[0].origin, mine) // the batch itself carries the producing origin

  // Issue-time origin capture: a write queued from inside an effect keeps the
  // origin that was installed WHEN IT WAS ISSUED — the next commit carries it,
  // so the issuing side's own sinks stay suppressed for the cascade too.
  let armed = true
  src.connect({
    wantsOrder: false,
    origin: null,
    apply() {
      if (armed) {
        armed = false
        rt.withOrigin(mine, () => src.write('b', [], { n: 2 }))
      }
    },
  })
  ingest(src, [{ t: 'add', k: 'c', v: { n: 3 } }], { origin: mine })
  same(asMine.length, 0) // neither the trigger nor the cascade echoed back
  same(asOther.length, 3) // trigger + cascade both reached the other peer
  same(asOther[2].origin, mine)
})

//! Clause 7 — snapshot-then-deltas: init reflects settled state; then every commit exactly once, in order.
test('clause 7: init(snapshot) then apply per commit — no gap, no overlap', () => {
  const rt = new Runtime()
  const backing = new InMemoryBacking     (rt, { a: { n: 1 } })
  backing.source.write('b', [], { n: 2 }) // pre-subscribe commit — must be in init, not replayed

  const seqs           = []
  let snapshotAtInit                       = null
  backing.subscribe({
    wantsOrder: false,
    init(snap) {
      snapshotAtInit = new Map(snap)
    },
    apply(b) {
      seqs.push(b.seq)
    },
  })

  same(snapshotAtInit .size, 2) // fully-settled state at init — the pre-subscribe write included
  backing.source.write('c', [], { n: 3 })
  backing.source.write('a', ['n'], 9)
  same(seqs.length, 2) // every subsequent commit, exactly once each
  ok(seqs[0] < seqs[1]) // in commit order — no reordering, no overlap
})

//! Clause 7 addendum (SCHEDULE_VERSION 4) — an attach INSIDE an open batch() observes the
//! batch boundary: the whole attach defers to that batch's commit. Pre-v4 the init snapshot
//! read the half-applied batch (read-your-writes) and apply() then redelivered the same
//! batch — a mid-batch subscriber double-counted every pending write.
test('clause 7: sink()/connect() attached INSIDE batch() — init is the settled commit, apply starts at the NEXT commit', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, { a: { n: 1 } })
  conform(src)
  const h = handleFor(src)

  // sink(): no gap (init carries writes made before AND after the attach in
  // the batch), no overlap (the batch's own deltas are not redelivered).
  let snap                           = null
  const applies            = []
  rt.batch(() => {
    src.write('b', [], { n: 2 }) // before the attach
    h.sink({
      init: (s                   ) => (snap = new Map(s)),
      apply: (b         ) => applies.push(b),
    })
    src.write('c', [], { n: 3 }) // after the attach, same batch
    ok(snap === null) // nothing delivered mid-batch (clause 2b)
  })
  same([...snap .keys()].sort(), ['a', 'b', 'c']) // no gap — the whole settled batch
  same(applies.length, 0) // no overlap — the attach batch is not redelivered
  src.write('c', ['n'], 9)
  same(applies.length, 1) // delivery starts at the NEXT commit, exactly once

  // connect([]): one settled whole-value opening record, no per-key
  // duplicates for the attach batch, then one record per subsequent commit.
  const recs        = []
  rt.batch(() => {
    src.write('d', [], { n: 4 })
    h.connect(recs)
  })
  same(recs.length, 1)
  same(recs[0].type, 'update')
  same(recs[0].key, [])
  ok('d' in recs[0].value) // settled state including the mid-batch write
  src.remove('d')
  same(recs.length, 2)
  same(recs[1].type, 'remove')

  // A write-free batch never commits — the attach lands at batch close
  // against the unchanged state.
  const recs2        = []
  rt.batch(() => h.connect(recs2))
  same(recs2.length, 1)

  // dispose() before the deferred attach ran cancels it entirely.
  const recs3        = []
  rt.batch(() => {
    src.write('e', [], { n: 5 })
    h.connect(recs3).disconnect()
  })
  same(recs3.length, 0)
  src.write('e', ['n'], 6)
  same(recs3.length, 0)
})

//! Clause 7 (SCHEDULE_VERSION 6) — an attach on a disposed view, or on one cut off with it
//! (clause 4), gets that view's last state as its first state, inside a batch too, and is
//! told nothing after it. Pre-v6 such a view went on following its other parents (a filter's
//! dependency; a view reading its rows through a disposed order to the live source), so an
//! attach got rows from after the dispose, and later changes too.
test('clause 7: an attach on a disposed or cut-off view gets its last state as its first state, in a batch too, and nothing after', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const D = $({ t: 0 }, { runtime: rt })
  const P = S.filter((r     ) => r.n > 0)
  const C = P.filter((r     ) => r.n > (D.t       )[value], D)
  const Z = S.az((x     , y     ) => x.n - y.n)
  const T = Z.limit(2) // reads its rows through Z, in Z's order
  const first                          = {}
  const told           = []
  const attach = (name        , h     ) =>
    h.sink({
      init: (snap                       , order                     ) =>
        void (first[name] = { rows: Object.fromEntries(snap       ), order: order ? [...order] : null }),
      apply: () => void told.push(name),
    })
  const last = { rows: { a: { n: 1 }, b: { n: 5 } }, order: null }
  rt.batch(() => {
    S.at('a').at('n').set(2)
    D.at('t').set(1)
    attach('C in a batch', C) // deferred to the commit (clause 7, SCHEDULE_VERSION 4)
    attach('T in a batch', T)
    P.dispose()
    Z.dispose()
  })
  same(first['C in a batch'], last)
  same(first['T in a batch'], { rows: last.rows, order: ['a', 'b'] })
  D.at('t').set(4)
  attach('C after', C)
  same(first['C after'], last)
  S.at('b').at('n').set(6)
  D.at('t').set(0)
  same(told, [])
})

//! Clause 7 (SCHEDULE_VERSION 6) — whatever is written after: an attach on a disposed view
//! whose rows are its parents' (an order, values) gets the rows it had. Before, one with no
//! view below it gave its live parents' rows.
test('clause 7: an attach on a disposed view whose rows are its parents\' (an order, values) gets its last state as its first state after later writes, a row removed and inside a batch too, and nothing after', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 2 } }, { runtime: rt })
  const Z = S.az((x     , y     ) => x.n - y.n)
  const T = S.values()
  Z.dispose()
  T.dispose()
  const first                          = {}
  const told           = []
  const attach = (name        , h     ) =>
    h.sink({
      init: (snap                       , order                     ) =>
        void (first[name] = { rows: Object.fromEntries(snap       ), order: order ? [...order] : null }),
      apply: () => void told.push(name),
    })
  const last = { rows: { a: { n: 1 }, b: { n: 2 } }, order: ['a', 'b'] }
  const lastT = { rows: last.rows, order: null } // a values view has no order
  S.at('a').at('n').set(40)
  S.at('b').remove()
  S.at('c').set({ n: 3 })
  attach('Z after', Z)
  attach('T after', T)
  rt.batch(() => {
    S.at('d').set({ n: 0 })
    attach('Z in a batch', Z) // deferred to the commit (SCHEDULE_VERSION 4)
    attach('T in a batch', T)
    S.at('a').at('n').set(41)
  })
  same(first['Z after'], last)
  same(first['Z in a batch'], last)
  same(first['T after'], lastT)
  same(first['T in a batch'], lastT)
  S.at('c').remove()
  rt.batch(() => S.at('e').set({ n: 9 }))
  same(told, [])
})

//! Clause 7 (SCHEDULE_VERSION 6), data 5 — over a backed source an attach on a disposed or
//! cut-off view throws, as a read of its rows does (clause 2b).
test('clause 7: over a backed source, an attach on a disposed or cut-off view throws, as a read of its rows does; inside a batch, as the batch commits', () => {
  const rt = new Runtime()
  const b = new RefBacking({ rows: { a: { n: 1 }, b: { n: 5 } } })
  const X = backed(b, { runtime: rt })
  const P = X.filter((r     ) => r.n > 0)
  const C = P.filter((r     ) => r.n > 2)
  b.take()
  P.dispose()
  for (const h of [P, C]         ) {
    assert.throws(() => h.sink({ init() {}, apply() {} }), /disposed/)
    assert.throws(
      () =>
        rt.batch(() => {
          $({ t: 0 }, { runtime: rt }).at('t').set(1)
          h.sink({ init() {}, apply() {} }) // deferred to the commit
        }),
      (e     ) => /disposed/.test((e.errors?.[0] ?? e).message),
    )
  }
})

//! Clause 8 — emission legality: consolidation ≤1 delta/key; net-zero flips annihilate to NOTHING.
test('clause 8: A→B→A and add+remove annihilate; multi-write batches consolidate to one delta per key', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, { a: { n: 1 } })
  conform(src) // legality-checks every emission this test does produce
  const batches = capture     (src)

  rt.batch(() => {
    src.write('a', ['n'], 2)
    src.write('a', ['n'], 3)
    src.write('a', ['n'], 1) // net-zero at the leaf: A→B→C→A
    src.insert // (no-op read; keep the batch write-only)
    src.write('ghost', [], { n: 9 })
    src.remove('ghost') // add + remove annihilate
  })
  same(batches.length, 0) // the ENTIRE batch consolidated away — no commit, no phantom events

  rt.batch(() => {
    src.write('a', ['n'], 5)
    src.write('a', ['n'], 6)
    src.write('b', [], { n: 7 })
  })
  same(batches.length, 1)
  same(batches[0].rows.length, 2) // ≤1 delta per key: a's two writes consolidated
  const a = batches[0].rows.find((d) => d.key === 'a') 
  ok(a.op === 'update' && (a       ).prev.n === 1) // first prev, last row
})

//! Clause 10a — nested-field removal: property deleted, delta carries deleted:true, no phantom.
test('clause 10a: remove(key, path) deletes the field; the delta is a deleted-marked update', () => {
  const rt = new Runtime()
  const src = new SourceNode                                    (rt, { r: { a: { b: 1, c: 2 } } })
  conform(src)
  const batches = capture     (src)

  src.remove('r', ['a', 'b'])
  same(batches.length, 1)
  const d = batches[0].rows[0]       
  same(d.op, 'update')
  same(d.deleted, true)
  same(d.path, ['a', 'b'])
  same(src.snapshot().get('r'), { a: { c: 2 } }) // property GONE, not undefined
  ok(!Object.hasOwn(src.snapshot().get('r') .a , 'b')) // enumeration changed
  same((d.prev       ).a.b, 1) // prev carries the deleted leaf's value

  // Array-element deletion is refused loudly — a sparse hole is version-broken.
  const arr = new SourceNode                                (rt, { r: { xs: [1, 2, 3] } })
  assert.throws(() => arr.remove('r', ['xs', 1]), /sparse hole/)
  // The refusal outranks the undefined-leaf no-op: an OWNED slot holding
  // explicit `undefined` still throws; only an out-of-range index is the
  // clause-10b absent-target no-op (pinned at SCHEDULE_VERSION 4).
  arr.write('r', ['xs'], [1, undefined, 3])
  assert.throws(() => arr.remove('r', ['xs', 1]), /sparse hole/)
  arr.remove('r', ['xs', 9]) // out of range — silent 10b no-op
  same(arr.snapshot().get('r') .xs, [1, undefined, 3])
})

//! Clause 10b — removes are idempotent everywhere: non-live key, absent ancestor, un-owned leaf.
test('clause 10b: every absent-target remove is a silent no-op, never a throw or a write', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, { r: { a: { b: 1 } }, s: { flat: 0 }, u: { x: undefined } })
  conform(src)
  const batches = capture     (src)

  src.remove('ghost') // non-live key
  src.remove('ghost', ['a']) // non-live key, deep
  src.remove('r', ['nope', 'deep']) // absent ancestor
  src.remove('r', ['a', 'nope']) // un-owned leaf
  src.remove('s', ['flat', 'under-scalar']) // scalar ancestor
  src.remove('u', ['x']) // owned-but-undefined leaf: absence ≡ undefined at the leaf
  same(batches.length, 0) // not one emission, not one throw
  same(src.snapshot().get('r'), { a: { b: 1 } }) // and not one write
})

//! Clause 10c — deep writes vivify under null/scalar on LIVE rows; stay loud on dead keys.
test('clause 10c: vivify-under-null/scalar on live rows; deep write to a non-live key throws', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, { r: { a: null, s: 5 } })
  conform(src)

  src.write('r', ['a', 'deep'], 1) // null intermediate → vivified object
  same(src.snapshot().get('r').a, { deep: 1 })
  src.write('r', ['s', 'deep'], 2) // scalar intermediate → vivified object
  same(src.snapshot().get('r').s, { deep: 2 })
  // A STRING intermediate vivifies CLEAN (SCHEDULE_VERSION 4): spreading the
  // string would leak its index characters ({'0':'a','1':'b',...}) into the
  // vivified object — junk that would replicate to every peer.
  src.write('r', ['t'], 'abc')
  src.write('r', ['t', 'deep'], 3)
  same(src.snapshot().get('r').t, { deep: 3 })
  // ...and so does a ROW that is a string or a number: a write below it
  // makes the row a clean {} too (data 5: a string row leaked its
  // characters into the row the write made).
  const rows = new SourceNode     (rt, { w: 'ab', x: 7 })
  rows.write('w', ['deep'], 4)
  same(rows.snapshot().get('w'), { deep: 4 })
  rows.write('x', ['a', 'b'], 5)
  same(rows.snapshot().get('x'), { a: { b: 5 } })
  assert.throws(() => src.write('dead', ['a'], 1), /not live/) // a deep write cannot invent a row
})

//! Clause 8 × 10a — same-batch field-write + field-delete consolidation. The four merge
//! shapes recordUpdate implements; a regression in the keeps-the-marker branch would emit
//! the exact update-to-undefined shape clause 10a outlaws.
test('clause 8: same-batch field-write/field-delete merges — annihilate, keep-delete, drop-marker, restore', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, { a: { n: 1 }, b: { n: 2 }, c: { n: 3 }, d: { n: 4 } })
  conform(src)
  const batches = capture     (src)

  // (1) set-then-delete of a NEVER-OWNED field: annihilates (net zero).
  rt.batch(() => {
    src.write('a', ['tmp'], 5)
    src.remove('a', ['tmp'])
  })
  same(batches.length, 0)
  ok(!Object.hasOwn(src.snapshot().get('a'), 'tmp'))

  // (2) set-then-delete of an OWNED field: ONE update keeping deleted:true —
  // never an update-to-undefined.
  rt.batch(() => {
    src.write('b', ['n'], 9)
    src.remove('b', ['n'])
  })
  same(batches.length, 1)
  const d2 = batches[0].rows[0]
  same(d2.op, 'update')
  same(d2.deleted, true)
  same(d2.path, ['n'])
  ok(!Object.hasOwn(d2.row, 'n')) // the field is GONE on the merged row
  same(d2.prev.n, 2) // first prev

  // (3) delete-then-set: the marker DROPS — one plain field update.
  rt.batch(() => {
    src.remove('c', ['n'])
    src.write('c', ['n'], 7)
  })
  same(batches.length, 2)
  const d3 = batches[1].rows[0]
  same(d3.op, 'update')
  same(d3.deleted, undefined)
  same(d3.path, ['n'])
  same(d3.row.n, 7)
  same(d3.prev.n, 3)

  // (4) delete-then-restore the SAME value: annihilates (no phantom update).
  rt.batch(() => {
    src.remove('d', ['n'])
    src.write('d', ['n'], 4)
  })
  same(batches.length, 2) // nothing new emitted
  same(src.snapshot().get('d').n, 4)
})

//! Clause 10d — ingest isolates per record: siblings commit, rejects surface after the flush.
test('clause 10d: a poison record never aborts its siblings; rejects collect into one AggregateError', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, {})
  conform(src)
  const batches = capture     (src)

  // Default: loud — AggregateError AFTER the good records committed + emitted.
  assert.throws(
    () =>
      ingest(src, [
        { t: 'add', k: 'a', v: { n: 1 } },
        { t: 'update', k: 'ghost', path: ['n'], v: 9 }, // poison: deep write to a dead key
        { t: 'add', k: 'b', v: { n: 2 } }, // the pre-v4 bug LOST this one
      ]),
    (e         ) => e instanceof AggregateError && /rejected 1 of 3/.test((e         ).message),
  )
  same(batches.length, 1) // ONE batch, already flushed before the throw
  same(src.snapshot().size, 2) // both siblings committed
  same(src.snapshot().get('b'), { n: 2 })

  // onReject: consumed, no throw, report returned.
  const rejects           = []
  const report = ingest(
    src,
    [
      { t: 'update', k: 'a', path: ['n'], v: 10 },
      { t: 'update', k: 'ghost2', path: ['n'], v: 9 },
    ],
    { onReject: (rj) => rejects.push(rj.index) },
  )
  same(report, { applied: 1, rejected: 1 })
  same(rejects, [1])
  same(src.snapshot().get('a'), { n: 10 })
})

//! Clause 9 — coalescing is opt-in sugar: same final state, fewer commits; default stays sync.
test('clause 9: coalescing changes commit COUNT, never semantics — default stays sync per chunk', async () => {
  const rt = new Runtime()
  // Already-resolved next() promises: both chunks settle back-to-back in one
  // tick (an async generator's resumption takes extra hops and would defeat
  // the same-tick premise — the seam suite pinned this construction).
  const chunks = [[{ n: 1 }], [{ n: 2 }]]
  const mkIter = () => {
    let i = 0
    return {
      [Symbol.asyncIterator]: () => ({
        next: () =>
          Promise.resolve(
            i < chunks.length ? { value: chunks[i++], done: false          } : { value: undefined, done: true          },
          ),
      }),
    }
  }
  const sync = fromAsync(rt, mkIter())
  const syncBatches = capture               (sync.source)
  await new Promise((r) => setTimeout(r, 20))
  same(sync.status(), 'ready')
  same(syncBatches.length, 2) // the DEFAULT: one synchronous commit per chunk (clause 1)

  const co = fromAsync(rt, mkIter(), { coalesce: 'microtask' })
  const coBatches = capture               (co.source)
  await new Promise((r) => setTimeout(r, 20))
  same(co.status(), 'ready')
  same(coBatches.length, 1) // opted in: one merged commit...
  same(co.source.rowCount(), sync.source.rowCount()) // ...identical final state — sugar, not semantics
})

//! Clause 11 — the value-domain portability table: NUL keys, first-class NaN/undefined, by-ref immutability.
test('clause 11: NUL/unicode keys are total; undefined/NaN are first-class; by-ref values are shared-immutable', () => {
  const rt = new Runtime()
  const src = new SourceNode     (rt, {})
  conform(src)

  // NUL and friends in KEYS — no separator assumption may leak (the v2 \x00 bug class).
  const evil = ['\x00', 'a\x00b', '\x00\x00', 'ключ🔑', 'a.b[c]']
  for (const k of evil) src.write(k, [], { n: k.length })
  for (const k of evil) ok(src.hasRow(k), `key ${JSON.stringify(k)} lost`)
  src.remove('a\x00b')
  ok(!src.hasRow('a\x00b') && src.hasRow('\x00')) // no over-matching via separators

  // undefined and NaN as first-class VALUES (dense — the row exists).
  src.write('u', [], undefined)
  ok(src.hasRow('u') && src.rowAt('u') === undefined)
  src.write('nan', [], { x: NaN })
  ok(Number.isNaN((src.rowAt('nan')       ).x)) // in-engine NaN survives (wire codecs own their fate)

  // By-ref surfaces share the SAME reference (the shared-immutable contract).
  const row = { deep: { v: 1 } }
  let seen     
  src.connect({ wantsOrder: false, origin: null, apply: (b     ) => (seen = b.rows[0]?.row) })
  src.write('r', [], row)
  ok(seen === row)
})
