// conformance/backed-schedule.test.ts — C3 (BACKING.md section 10): the
// SCHEDULE clauses 1 to 8 that a read-only source can show hold over a
// backed source too; each has a test below. (Clauses 9 and 10 are about
// data's own writes, coalesced or deep, which a backed source has none of;
// clause 11's value domain is C1's and C2's, through the value form.) The backed source sits over the reference backing
// (conformance/backing-ref.ts), wrapped so a test can run a hook between
// two notices of a take, while the take is told.
//
// - Clauses 1 and 3: one take is one commit; each node settles it once, in
//   height order; no sink sees a half-applied graph.
// - Clause 2: a read made while a take is told shows the take (B1), and no
//   effect fires until its end().
// - Clause 4: the take's effects run after every view has settled, each
//   isolated; their failures come out of end() as one AggregateError, after
//   the commit is complete, and the source goes on.
// - Clause 5: a write from an effect, to a plain source, is the next commit.
// - Clause 6: a backed source has no writer inside data, so a take carries
//   the runtime's default origin (as a plain write outside withOrigin does):
//   a sink with an origin of its own gets every take; one whose origin is
//   that default token gets none, as for plain writes.
// - Clause 7: an attach inside a batch(), inside a take (between two
//   notices), or inside one of the take's effects: init is settled state,
//   then every later commit exactly once (no gap, no overlap).
// - Clause 8: every test here runs the backed source and its views under
//   conform() (conformance/legality.ts), and C2 (conformance/backed.test.ts)
//   does so for every backed batch of its seeded runs.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, backed, batch, node, value, runtime } from '../api/index.ts'
import type { RowBacking, Teller } from '../seam/backing.ts'
import { RefBacking } from './backing-ref.ts'
import { conform, conformScalar } from './harness.ts'

// A reference backing bound to a backed source, with `hook` run (once)
// after the next notice data is told. conform()'s sink is the first
// listener; the empty take after it turns listening on (B5), so the tests'
// takes are told in full from their first.
function hooked(rows: Record<string, unknown> = {}): { ref: RefBacking; h: any; hook: { after: (() => void) | null } } {
  const ref = new RefBacking({ rows })
  const hook: { after: (() => void) | null } = { after: null }
  const wrapped: RowBacking = {
    bind: (t: Teller) =>
      ref.bind({
        begin: (bytes) => t.begin(bytes),
        notice: (...a) => {
          t.notice(...a)
          const f = hook.after
          hook.after = null
          f?.()
        },
        again: (...a) => t.again(...a),
        end: () => t.end(),
        abort: (r) => t.abort(r),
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
  conform(h[node])
  ref.take() // the take that turns listening on (B5): nothing in its window
  return { ref, h, hook }
}

// A sink that keeps a replica from init and every apply, and the seq of
// each commit it is given.
function replica(h: any): { rows: Map<string, unknown>; seqs: number[]; inits: number } {
  const r = { rows: new Map<string, unknown>(), seqs: [] as number[], inits: 0 }
  h.sink({
    init(m: Map<string, unknown>) {
      r.inits++
      for (const [k, v] of m) r.rows.set(k, v)
    },
    apply(b: any) {
      r.seqs.push(b.seq)
      for (const d of b.rows) {
        if (d.op === 'remove') r.rows.delete(d.key)
        else r.rows.set(d.key, d.row)
      }
    },
  })
  return r
}

const reads = (h: any): Record<string, unknown> => ({ ...h[value] })

test('C3 clauses 1 and 3: one take is one commit; each node settles it once, in height order', () => {
  const { ref, h } = hooked({ a: { v: 1 }, b: { v: 2 } })
  const f = h.filter((r: any) => r.v > 1)
  const len = h.length()
  const fl = f.length()
  conform(f[node])
  conformScalar(len[node])
  conformScalar(fl[node])
  const order: string[] = []
  const seen: { at: string; seq: number; self: unknown; f: unknown; len: unknown; fl: unknown }[] = []
  const look = (at: string) => (b: any) => {
    order.push(at)
    // no half-applied graph: every node already shows the whole take
    seen.push({ at, seq: b.seq, self: reads(h), f: reads(f), len: len[value], fl: fl[value] })
  }
  h.sink({ apply: look('h') })
  f.sink({ apply: look('f') })
  const s0 = runtime().seq
  ref.set('a', { v: 5 })
  ref.write('b', ['v'], 0)
  ref.set('c', { v: 3 })
  ref.remove('a')
  ref.set('a', { v: 9 })
  ref.write('c', ['v'], 4)
  ref.take()
  assert.strictEqual(runtime().seq, s0 + 1, 'one take, one commit')
  assert.deepStrictEqual(order, ['h', 'f'], 'each sink once, the source before its view')
  const after = { self: { a: { v: 9 }, b: { v: 0 }, c: { v: 4 } }, f: { a: { v: 9 }, c: { v: 4 } }, len: 3, fl: 2 }
  for (const s of seen) {
    assert.strictEqual(s.seq, s0 + 1)
    assert.deepStrictEqual({ self: s.self, f: s.f, len: s.len, fl: s.fl }, after, `${s.at} saw a half-applied graph`)
  }
  for (const v of [fl, len, f]) v.dispose()
  h.dispose()
})

test('C3 clause 2: a read made while a take is told shows the take; no effect fires before end()', () => {
  const { ref, h, hook } = hooked({ a: 1, b: 2 })
  const f = h.filter((r: any) => r > 1)
  conform(f[node])
  let applied = 0
  h.sink({ apply: () => void applied++ })
  f.sink({ apply: () => void applied++ })
  let mid: { a: unknown; all: unknown; f: unknown; applied: number } | null = null
  ref.set('a', 10)
  ref.set('c', 30)
  hook.after = () => {
    mid = { a: h.a[value], all: reads(h), f: reads(f), applied }
  }
  ref.take()
  // the backing's reads show the whole take from its begin (B1); a view read
  // then is pulled from them; no sink has run
  assert.deepStrictEqual(mid, { a: 10, all: { a: 10, b: 2, c: 30 }, f: { a: 10, b: 2, c: 30 }, applied: 0 })
  assert.strictEqual(applied, 2)
  f.dispose()
  h.dispose()
})

test('C3 clause 4: the take\'s effects run after its views settle, each isolated; end() throws them as one AggregateError', () => {
  const { ref, h } = hooked({ a: { v: 1 } })
  // views made before the sinks, as an app builds its graph: a numbered one
  // (a filter), and ones with keys of their own (a group, a sum)
  const f = h.filter((r: any) => r.v > 1)
  const len = h.length()
  const gv = h.group((r: any) => (r.v > 1 ? 'hi' : 'lo'))
  const sum = h.sum('v')
  conform(f[node])
  conformScalar(len[node])
  conformScalar(sum[node])
  const order: string[] = []
  let throws = 1
  h.sink({
    apply() {
      order.push('thrower')
      if (throws-- > 0) throw new Error('the first sink threw')
    },
  })
  const kept: unknown[] = []
  h.sink({
    apply(b: any) {
      order.push('next')
      kept.push({ rows: b.rows.map((d: any) => [d.op, d.key]), f: reads(f), len: len[value] })
    },
  })
  f.sink({ apply: () => void order.push('view') })
  gv.sink({ apply: () => void order.push('group') })
  sum.connect({}, () => void order.push('sum'), { initial: false })
  ref.set('a', { v: 2 })
  ref.set('b', { v: 3 })
  let caught: unknown = null
  try {
    ref.take()
  } catch (e) {
    caught = e
  }
  assert.ok(caught instanceof AggregateError, 'end() throws one AggregateError')
  assert.strictEqual((caught as AggregateError).errors.length, 1)
  assert.match(String((caught as AggregateError).errors[0]), /the first sink threw/)
  // every other effect ran, after every view had settled, in topological
  // order: the source's sinks first, then its views' in the order made
  assert.deepStrictEqual(order, ['thrower', 'next', 'view', 'group', 'sum'])
  assert.deepStrictEqual(kept, [{ rows: [['update', 'a'], ['add', 'b']], f: { a: { v: 2 }, b: { v: 3 } }, len: 2 }])
  // the commit is complete and the source goes on
  assert.strictEqual(h[node].broken, false)
  assert.deepStrictEqual(reads(h), { a: { v: 2 }, b: { v: 3 } })
  ref.remove('a')
  ref.take()
  assert.deepStrictEqual(order.slice(5), ['thrower', 'next', 'view', 'group', 'sum'])
  assert.deepStrictEqual(reads(f), { b: { v: 3 } })
  sum.dispose()
  gv.dispose()
  len.dispose()
  f.dispose()
  h.dispose()
})

test('C3 clause 5: a write from a take\'s effect to a plain source is the next commit', () => {
  const { ref, h } = hooked({ a: 1 })
  const P = $({ x: 0 })
  const order: string[] = []
  let inside: unknown = 'not run'
  let takeSeq = -1
  h.sink({
    apply(b: any) {
      takeSeq = b.seq
      order.push('backed')
      P.set('x', b.rows.length)
      inside = P.x[value] // queued: not applied yet
    },
  })
  h.sink({ apply: () => void order.push('backed, second') })
  const pSeqs: number[] = []
  P.sink({
    apply(b: any) {
      order.push('plain')
      pSeqs.push(b.seq)
    },
  })
  const s0 = runtime().seq
  ref.set('a', 2)
  ref.set('b', 3)
  ref.take()
  assert.strictEqual(inside, 0, 'the write waits for the next commit')
  assert.strictEqual(P.x[value], 2)
  assert.deepStrictEqual(order, ['backed', 'backed, second', 'plain'])
  assert.strictEqual(takeSeq, s0 + 1)
  assert.deepStrictEqual(pSeqs, [s0 + 2])
  assert.strictEqual(runtime().seq, s0 + 2)
  P.dispose()
  h.dispose()
})

test('C3 clause 6: a take carries the runtime\'s default origin, so a sink with an origin of its own gets every take', () => {
  const { ref, h } = hooked({ a: 1 })
  const mine = Symbol('mine')
  const origins: symbol[] = []
  h.sink({ origin: mine, apply: (b: any) => void origins.push(b.origin) })
  const P = $({ x: 0 })
  const plain: symbol[] = []
  P.sink({ apply: (b: any) => void plain.push(b.origin) })
  P.set('x', 1) // a plain write outside withOrigin: the runtime's default origin
  const dflt = plain[0]
  assert.strictEqual(typeof dflt, 'symbol')
  // a sink whose origin is that token is suppressed for takes as for plain writes
  const suppressed: number[] = []
  h.sink({ origin: dflt, apply: (b: any) => void suppressed.push(b.seq) })
  for (let i = 2; i <= 4; i++) {
    ref.set('a', i)
    ref.take()
  }
  assert.strictEqual(origins.length, 3) // every take
  for (const o of origins) assert.strictEqual(o, dflt)
  assert.notStrictEqual(origins[0], mine)
  assert.deepStrictEqual(suppressed, [])
  P.dispose()
  h.dispose()
})

test('C3 clause 7: an attach inside a batch(), inside a take, or inside a take\'s effect: settled init, then every later commit once', () => {
  const { ref, h, hook } = hooked({ a: 1, b: 2 })
  const P = $({ p: 0 })
  const all: { name: string; r: ReturnType<typeof replica> }[] = []
  const attach = (name: string): void => void all.push({ name, r: replica(h) })
  // inside a batch(): the whole attach waits for the batch's commit
  batch(() => {
    P.set('p', 1)
    attach('in a batch')
    assert.strictEqual(all[0].r.inits, 0, 'no init inside the batch')
    P.set('p', 2)
  })
  assert.strictEqual(all[0].r.inits, 1)
  // inside a take, between two notices: init is the state after the whole take
  ref.set('a', 10)
  ref.set('c', 30)
  hook.after = () => attach('in a take')
  ref.take()
  // inside one of a take's effects: init already holds this commit
  let once = true
  h.sink({
    apply() {
      if (once) attach('in an effect')
      once = false
    },
  })
  ref.remove('b')
  ref.set('d', 4)
  ref.take()
  const seqAfterAttach = runtime().seq
  // later takes: each replica gets each commit exactly once
  for (let i = 0; i < 5; i++) {
    ref.set('a', 100 + i)
    if (i % 2 === 0) ref.remove('c')
    else ref.set('c', i)
    ref.write('d', [], i)
    ref.take()
  }
  const now = reads(h)
  for (const { name, r } of all) {
    assert.strictEqual(r.inits, 1, `${name}: one init`)
    assert.deepStrictEqual(Object.fromEntries(r.rows), now, `${name}: the replica is the source (no gap, no overlap)`)
    assert.strictEqual(new Set(r.seqs).size, r.seqs.length, `${name}: a commit given twice`)
  }
  // the take's own deltas are not given to a sink attached inside it
  const inTake = all.find((x) => x.name === 'in a take')!.r
  assert.strictEqual(inTake.seqs.length, 6)
  const inEffect = all.find((x) => x.name === 'in an effect')!.r
  assert.deepStrictEqual(inEffect.seqs, [seqAfterAttach + 1, seqAfterAttach + 2, seqAfterAttach + 3, seqAfterAttach + 4, seqAfterAttach + 5])
  P.dispose()
  h.dispose()
})
