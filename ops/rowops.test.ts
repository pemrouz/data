// ops/rowops.test.ts — factory-level guards for filter/map. The row-op
// BEHAVIOR (membership, holes, batch legality) is covered by the kernel M1
// suite and every composition test; this file pins the construction-time
// fail-fasts: v2's non-predicate filter forms died LATE with a bare "pred is
// not a function" on the first write — and stayed SILENT over an empty
// source until a row arrived.
// Plus what a predicate/fn that THROWS on a row does (clause 4, VERSION 5).

import { test } from 'node:test'
import assert from 'node:assert'
import { Runtime } from '../kernel/runtime.ts'
import { SourceNode } from '../kernel/node.ts'
import { filter, map, rescopeFilter, RescopeFilterNode } from './rowops.ts'
import { sum } from './aggregate.ts'
import { conform } from '../conformance/harness.ts'
import { registry } from './registry.ts'

const same = assert.deepStrictEqual
const ok = assert.ok


type Row = { val: number; cat: string }

test('filter/map fail fast on non-fn args (v2 forms) — even over an EMPTY source', () => {
  const rt = new Runtime()
  const empty = new SourceNode<Row>(rt, {})
  assert.throws(() => filter(empty, 'cat' as any), /forms are gone/)
  assert.throws(() => filter(empty, { cat: 'x' } as any), /forms are gone/)
  assert.throws(() => map(empty, 'cat' as any), /takes a fn/)
  empty.write('a', [], { val: 1, cat: 'x' }) // runtime unharmed by the throws
  const f = filter(empty, (r) => r.cat === 'x')
  assert.strictEqual(f.hasRow('a'), true)
})

// ── W10: the re-scopable filter ──────────────────────────────────────────────

test('W10 filter(fn, dep): dep commits re-evaluate the predicate — O(moved) deltas, no teardown', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 1 }, b: { n: 2 }, c: { n: 3 } })
  // External state a closure reads — the fero owner-scoping shape.
  const owner = new Map([['a', 'me'], ['b', 'other'], ['c', 'me']])
  const epoch = new SourceNode<any>(rt, { e: { v: 0 } }) // the explicit dep/trigger
  const mine = rescopeFilter(src, (_r: any, k: any) => owner.get(String(k)) === 'me', epoch)
  conform(mine)
  const batches: any[] = []
  mine.connect({ wantsOrder: false, origin: null, apply: (b: any) => batches.push(b) })

  same([...mine.snapshot().keys()].sort(), ['a', 'c'])

  // A rebind: ownership flips externally, ONE dep write re-scopes.
  owner.set('a', 'other')
  owner.set('b', 'me')
  epoch.write('e', ['v'], 1)
  same(batches.length, 1)
  const ops = batches[0].rows.map((d: any) => `${d.op}:${d.key}`).sort()
  same(ops, ['add:b', 'remove:a']) // O(moved), not a rebuild; c untouched — no phantom
  same([...mine.snapshot().keys()].sort(), ['b', 'c'])

  // Source-only commits keep the ordinary per-delta path.
  src.write('d', [], { n: 4 })
  same(batches.length, 1) // d is not mine — nothing emitted
  owner.set('d', 'me')
  epoch.write('e', ['v'], 2)
  same(batches[1].rows.map((d: any) => `${d.op}:${d.key}`), ['add:d'])

  // Same-commit src + dep: exactly one delta per key (clause 8).
  owner.set('c', 'other')
  rt.batch(() => {
    src.write('c', ['n'], 30) // src update on a row that ALSO rescopes out
    epoch.write('e', ['v'], 3)
  })
  const last = batches[batches.length - 1]
  same(last.rows.filter((d: any) => d.key === 'c').length, 1)
  same(last.rows.find((d: any) => d.key === 'c').op, 'remove')
})

test('W10: downstream aggregates ride a rescope consistently; registry routes filter(fn, dep)', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 1 }, b: { n: 2 }, c: { n: 3 } })
  const allowed = new Set(['a', 'b', 'c'])
  const epoch = new SourceNode<any>(rt, { e: { v: 0 } })
  const mine = rescopeFilter(src, (_r: any, k: any) => allowed.has(String(k)), epoch)
  const total = sum(mine, 'n')
  same((total as any).value(), 6)
  allowed.delete('b')
  epoch.write('e', ['v'], 1)
  same((total as any).value(), 4) // the chain re-scoped without reconstruction
  same(registry.get('filter')!.create(src, (r: any) => r.n > 0, epoch) instanceof RescopeFilterNode, true)
  assert.throws(() => rescopeFilter(src, () => true, {} as any), /explicit re-scope subscription/)
})

// ── a function that throws on a row (SCHEDULE clause 4, VERSION 5) ───────────
// filter and map leave the row OUT of their view and carry on; the runtime
// names the rows once per view per commit in the flush's AggregateError, with
// the first throw as `cause`. Before, the throw escaped the commit half-way and
// wedged the whole runtime: the fero site's café demo, one cat with a null
// mood, stopped every later write in the process.

type Cat = { mood: string } | null
const hungry = (c: any) => c.mood === 'hungry' // throws on a null row
const thrown = (f: () => unknown): any => {
  try {
    f()
  } catch (e) {
    return e
  }
  return null
}

test('filter: a row the predicate throws on is left out; the rest of the batch lands; one error names the rows', () => {
  const rt = new Runtime()
  const cats = new SourceNode<Cat>(rt, { luna: { mood: 'hungry' } })
  const f = filter(cats, hungry)
  conform(f)
  const e = thrown(() =>
    rt.batch(() => {
      cats.write('mochi', [], null)
      cats.write('biscuit', [], { mood: 'hungry' }) // a good row in the same batch still lands
      cats.write('nori', [], null)
    }),
  )
  ok(e instanceof AggregateError)
  same(e.message, 'data: 1 view(s) failed during commit')
  same(e.errors.length, 1)
  same(e.errors[0].message, 'data: filter threw on 2 rows ("mochi", "nori") — left out of that view until they change')
  ok(e.errors[0].cause instanceof TypeError)
  same([...f.snapshot().keys()], ['luna', 'biscuit'])
  same(cats.rowCount(), 4) // every write committed

  // A member whose row starts throwing leaves (a legal remove downstream); a
  // left-out row that stops throwing joins; removing a left-out row is a no-op.
  ok(thrown(() => cats.write('luna', [], null)) instanceof AggregateError)
  ok(!f.hasRow('luna'))
  cats.write('mochi', [], { mood: 'hungry' })
  same([...f.snapshot().keys()], ['biscuit', 'mochi'])
  same(thrown(() => cats.remove('nori')), null)
  same(thrown(() => cats.remove('luna')), null)
  same([...f.snapshot().keys()], ['biscuit', 'mochi'])
})

test('filter(fn, dep): the re-scope sweep leaves a throwing row out and names it', () => {
  const rt = new Runtime()
  const cats = new SourceNode<Cat>(rt, { luna: { mood: 'hungry' }, biscuit: { mood: 'sleepy' } })
  const mood = new SourceNode<string>(rt, { m: 'hungry' }) // the dep
  const f = rescopeFilter(cats, (c: any) => c.mood === mood.get('m'), mood)
  conform(f)
  ok(thrown(() => cats.write('mochi', [], null)) instanceof AggregateError)
  const e = thrown(() => mood.write('m', [], 'sleepy')) // the dep fires: the sweep asks every row again
  ok(e instanceof AggregateError)
  same(e.errors.map((x: Error) => x.message), ['data: filter(rescope) threw on row "mochi" — left out of that view until the row changes'])
  same([...f.snapshot().keys()], ['biscuit'])
})

test('map: a row fn throws on is left out — a later update maps it in (add), a throwing update maps it out (remove)', () => {
  const rt = new Runtime()
  const cats = new SourceNode<Cat>(rt, { luna: { mood: 'sleepy' } })
  const m = map(cats, (c: any) => c.mood.toUpperCase())
  conform(m)
  const ops: string[] = []
  m.connect({ wantsOrder: false, origin: null, apply: (b) => ops.push(...b.rows.map((d) => `${d.op}:${String(d.key)}`)) })
  const e = thrown(() => cats.write('mochi', [], null))
  ok(e instanceof AggregateError)
  same(e.errors[0].message, 'data: map threw on row "mochi" — left out of that view until the row changes')
  same([...m.snapshot().keys()], ['luna'])
  cats.write('mochi', [], { mood: 'playful' }) // an update of a left-out row is an add
  same(m.rowAt('mochi'), 'PLAYFUL')
  ok(thrown(() => cats.write('luna', [], null)) instanceof AggregateError) // a throwing update is a remove
  ok(!m.hasRow('luna'))
  cats.remove('luna') // removing a left-out row emits nothing
  same(ops, ['add:mochi', 'remove:luna'])
})

test('map: a row that maps to undefined is IN the view — left out is membership, not the value', () => {
  const rt = new Runtime()
  const s = new SourceNode<number>(rt, { a: 1 })
  const m = map(s, () => undefined)
  conform(m)
  ok(m.hasRow('a'))
  s.write('a', [], 2) // undefined → undefined: the equality cut-off, no phantom update
  s.remove('a') // a legal remove of a live row (conform checks it)
  ok(!m.hasRow('a'))
})

test('filter/map: a mid-batch read leaves a throwing row out too; the commit names it', () => {
  const rt = new Runtime()
  const cats = new SourceNode<Cat>(rt, { luna: { mood: 'hungry' } })
  const f = filter(cats, hungry)
  const m = map(cats, (c: any) => c.mood.toUpperCase())
  let mid: unknown = null
  const e = thrown(() =>
    rt.batch(() => {
      cats.write('mochi', [], null)
      mid = { f: [...f.snapshot().keys()], m: [...m.snapshot()] } // the reads do not throw
    }),
  )
  same(mid, { f: ['luna'], m: [['luna', 'HUNGRY']] })
  ok(e instanceof AggregateError)
  same(e.message, 'data: 2 view(s) failed during commit')
})
