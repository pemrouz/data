// conformance/two.test.ts — a source of rows in two levels (data 5, D3; STATUS.md,
// "fero's slice 4, part 2: sources in two levels", T2 to T4).
//
// T2, the store and the source: a seeded run of writes at every level, in
// three shapes (one write a commit, inside a batch, from inside an effect),
// against two models on the same runtime:
// - M1, a source of one level keyed by the pair as JSON, `[p, r]`;
// - M2, a source of one level a partition, keyed by the row's key.
// After every step, inside each batch and inside each effect, every read at
// every level is compared (the root, each partition, each row, two paths
// below it; get(), snapshot(), each(), rowCount(), first() and last()), and
// every commit's diff is compared, entry for entry and in order: the
// family's entries in pair order, each with its partition beside its key,
// against M1's sorted so, and each partition's against M2's. The keys come
// from an alphabet that holds `/`, NUL, U+0001, `__proto__`, an emoji,
// digits, the empty text and partition keys that start others, so a join
// with no escape makes two pairs one key.
//
// The tests make the source through api/grouped.ts, which the public entry
// does not import: `$(value, { rows: 'grouped' })` stays refused until the
// source is given out.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { $, backed, bytesPerRow, ingest, lane, node, rowOf, versionOf, wireSink, text, render } from '../api/index.ts'
import { grouped, GroupedSource } from '../api/grouped.ts'
import { Runtime } from '../kernel/runtime.ts'
import { lensAt } from '../kernel/node.ts'
import { joinPair } from '../kernel/pairkey.ts'
import { Rand } from './value-kit.ts'
import { installMockDom } from '../render/mock-dom.ts'

const dom = installMockDom() // must precede any render() call

const PARTS = ['a', 'a/b', 'a\0', 'ab', '\0', '\u0001', '__proto__', '😀', '7', '10', '']
const ROWS = ['c', 'b/c', 'b', '\0b', 'b\0', '__proto__', '😀', '7', '10', '\u0001', '']
const PATHS: readonly (readonly string[])[] = [['a'], ['b', 'c'], ['b']]

type Pair = [string, string]
const J = (p: string, r: string): string => JSON.stringify([p, r])
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const pairCmp = (a: Pair, b: Pair): number => cmp(a[0], b[0]) || cmp(a[1], b[1])

// o[k] = v as an own field, '__proto__' too
function put(o: Record<string, unknown>, k: string, v: unknown): void {
  Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true })
}

function rowValue(rand: Rand): unknown {
  switch (rand.int(6)) {
    case 0:
      return rand.int(5)
    case 1:
      return 'x' + rand.int(3)
    case 2:
      return [rand.int(3), rand.int(3)]
    case 3:
      return { a: rand.int(4) }
    default:
      return { a: rand.int(4), b: { c: rand.int(3) } }
  }
}

function rowsValue(rand: Rand, n: number): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  for (let i = 0; i < n; i++) put(o, rand.pick(ROWS), rowValue(rand))
  return o
}

type Op =
  | { k: 'row'; p: string; r: string; v: unknown }
  | { k: 'path'; p: string; r: string; path: readonly string[]; v: unknown }
  | { k: 'rmrow'; p: string; r: string }
  | { k: 'rmpath'; p: string; r: string; path: readonly string[] }
  | { k: 'setpart'; p: string; rows: Record<string, unknown> }
  | { k: 'rmpart'; p: string }
  | { k: 'patch'; p: string; pairs: [string, unknown][] }
  | { k: 'ver'; p: string; r: string; path: readonly string[]; v: unknown; ver: number }
  | { k: 'verrm'; p: string; r: string; ver: number }

let verNext = 1
function opOf(rand: Rand): Op {
  const p = rand.pick(PARTS)
  const r = rand.pick(ROWS)
  switch (rand.int(12)) {
    case 0:
    case 1:
    case 2:
      return { k: 'row', p, r, v: rowValue(rand) }
    case 3:
    case 4:
      return { k: 'path', p, r, path: rand.pick(PATHS), v: rand.int(4) }
    case 5:
      return { k: 'rmrow', p, r }
    case 6:
      return { k: 'rmpath', p, r, path: rand.pick(PATHS) }
    case 7:
      return { k: 'setpart', p, rows: rand.chance(0.15) ? {} : rowsValue(rand, 1 + rand.int(4)) }
    case 8:
      return { k: 'rmpart', p }
    case 9: {
      const pairs: [string, unknown][] = []
      for (let i = rand.int(4); i >= 0; i--) pairs.push([rand.pick(ROWS), rowValue(rand)])
      return { k: 'patch', p, pairs }
    }
    case 10:
      return { k: 'ver', p, r, path: rand.chance(0.5) ? [] : rand.pick(PATHS), v: rowValue(rand), ver: verNext++ }
    default:
      return { k: 'verrm', p, r, ver: verNext++ }
  }
}

type Entry = Record<string, unknown>

function normEntry(e: any, partition: string, key: string): Entry {
  const o: Entry = { op: e.op, partition, key }
  if (e.op !== 'remove') o.row = e.row
  if (e.op !== 'add') o.prev = e.prev
  if (e.op === 'update') {
    o.path = [...e.path]
    if (e.deleted === true) o.deleted = true
  }
  o.version = e.version
  return o
}

class World {
  readonly rt = new Runtime()
  readonly d: any
  readonly src: GroupedSource<any>
  readonly m1: any
  readonly m2 = new Map<string, any>()
  readonly famLog: Entry[][] = []
  readonly m1Log: Entry[][] = []
  readonly m2Log = new Map<string, Entry[][]>()
  readonly trig: any
  effectOps: Op[] | null = null
  readonly rand: Rand

  constructor(rand: Rand) {
    this.rand = rand
    const rt = this.rt
    const v: Record<string, Record<string, unknown>> = {}
    const flat: Record<string, unknown> = {}
    for (let i = rand.int(12); i > 0; i--) {
      const p = rand.pick(PARTS)
      const r = rand.pick(ROWS)
      const row = rowValue(rand)
      if (!Object.hasOwn(v, p)) put(v, p, {})
      put(v[p], r, row)
      put(flat, J(p, r), structuredClone(row))
    }
    this.d = grouped(structuredClone(v), { runtime: rt })
    this.src = this.d[node]
    assert.ok(this.src instanceof GroupedSource)
    this.m1 = $(flat, { runtime: rt })
    for (const p of PARTS) {
      const rows: Record<string, unknown> = {}
      if (Object.hasOwn(v, p)) for (const r of Object.keys(v[p])) put(rows, r, structuredClone(v[p][r]))
      this.m2.set(p, $(rows, { runtime: rt }))
      this.m2Log.set(p, [])
    }
    this.d.connect((_v: unknown, c: any) => {
      this.famLog.push(c.diff.map((e: any) => normEntry(e, e.partition, e.key)))
      assert.equal(c.order, undefined)
    })
    this.m1.connect((_v: unknown, c: any) => {
      const es = c.diff.map((e: any) => {
        const [p, r] = JSON.parse(e.key)
        return normEntry(e, p, r)
      })
      es.sort((a: Entry, b: Entry) => pairCmp([a.partition, a.key] as Pair, [b.partition, b.key] as Pair))
      this.m1Log.push(es)
    })
    for (const p of PARTS) {
      this.m2.get(p).connect((_v: unknown, c: any) => {
        const es = c.diff.map((e: any) => normEntry(e, p, e.key))
        es.sort((a: Entry, b: Entry) => cmp(a.key as string, b.key as string))
        this.m2Log.get(p)!.push(es)
      })
    }
    this.trig = $({ n: 0 }, { runtime: rt })
    this.trig.at('n').connect(() => {
      const ops = this.effectOps
      if (ops === null) return
      this.effectOps = null
      this.check('inside an effect')
      for (const op of ops) this.apply(op)
      this.check('inside an effect, its writes queued')
    })
  }

  // the lens at a pair, by one of three spellings
  at(p: string, r?: string): any {
    const d = this.d
    const k = this.rand.int(3)
    const pk: string | number = p === '7' || p === '10' ? (this.rand.chance(0.5) ? Number(p) : p) : p
    if (r === undefined) return k === 0 ? d.at(pk) : d[p]
    if (k === 0) return d.at(pk, r)
    if (k === 1) return d.at(pk).at(r)
    return d[p][r]
  }

  m1Rows(p: string): string[] {
    const out: string[] = []
    for (const k of Object.keys(this.m1.get())) {
      const [pp, r] = JSON.parse(k)
      if (pp === p) out.push(r)
    }
    return out
  }

  // one op on the family and on each model, each its own call (a write a
  // commit outside a batch, one queued write a call inside an effect); what
  // threw must agree
  apply(op: Op): void {
    const threw: boolean[] = []
    const run = (fn: () => void): void => {
      try {
        fn()
        threw.push(false)
      } catch {
        threw.push(true)
      }
    }
    const rt = this.rt
    const m2 = this.m2.get(op.p)
    switch (op.k) {
      case 'row':
        run(() => this.at(op.p, op.r).set(structuredClone(op.v)))
        run(() => this.m1.at(J(op.p, op.r)).set(structuredClone(op.v)))
        run(() => m2.at(op.r).set(structuredClone(op.v)))
        break
      case 'path':
        run(() => this.at(op.p, op.r).at(...op.path).set(op.v))
        run(() => this.m1.at(J(op.p, op.r), ...op.path).set(op.v))
        run(() => m2.at(op.r, ...op.path).set(op.v))
        break
      case 'rmrow':
        run(() => this.at(op.p, op.r).remove())
        run(() => this.m1.at(J(op.p, op.r)).remove())
        run(() => m2.at(op.r).remove())
        break
      case 'rmpath':
        run(() => this.at(op.p, op.r).at(...op.path).remove())
        run(() => this.m1.at(J(op.p, op.r), ...op.path).remove())
        run(() => m2.at(op.r, ...op.path).remove())
        break
      case 'setpart': {
        const keep = Object.keys(op.rows)
        run(() => this.at(op.p).set(structuredClone(op.rows)))
        run(() =>
          rt.batch(() => {
            for (const r of this.m1Rows(op.p)) if (!keep.includes(r)) this.m1.at(J(op.p, r)).remove()
            for (const r of keep) this.m1.at(J(op.p, r)).set(structuredClone(op.rows[r]))
          }),
        )
        run(() =>
          rt.batch(() => {
            for (const r of Object.keys(m2.get())) if (!keep.includes(r)) m2.at(r).remove()
            for (const r of keep) m2.at(r).set(structuredClone(op.rows[r]))
          }),
        )
        break
      }
      case 'rmpart':
        run(() => this.at(op.p).remove())
        run(() => rt.batch(() => this.m1Rows(op.p).forEach((r) => this.m1.at(J(op.p, r)).remove())))
        run(() => rt.batch(() => Object.keys(m2.get()).forEach((r) => m2.at(r).remove())))
        break
      case 'patch':
        run(() => this.at(op.p).patch(structuredClone(op.pairs)))
        run(() => rt.batch(() => op.pairs.forEach(([r, v]) => this.m1.at(J(op.p, r)).set(structuredClone(v)))))
        run(() => rt.batch(() => op.pairs.forEach(([r, v]) => m2.at(r).set(structuredClone(v)))))
        break
      case 'ver':
        run(() => this.src.write(joinPair(op.p, op.r), op.path as any, structuredClone(op.v), undefined, op.ver))
        run(() => this.m1[node].write(J(op.p, op.r), op.path, structuredClone(op.v), undefined, op.ver))
        run(() => m2[node].write(op.r, op.path, structuredClone(op.v), undefined, op.ver))
        break
      case 'verrm':
        run(() => this.src.remove(joinPair(op.p, op.r), undefined, op.ver))
        run(() => this.m1[node].remove(J(op.p, op.r), undefined, op.ver))
        run(() => m2[node].remove(op.r, undefined, op.ver))
        break
    }
    assert.deepEqual(threw, [threw[0], threw[0], threw[0]], `the models threw apart on ${JSON.stringify(op)}`)
  }

  // every read at every level, against the models
  check(where: string): void {
    const d = this.d
    const at = `${where}`
    const flat = this.m1.get() as Record<string, unknown>
    const pairs: [string, string, unknown][] = Object.keys(flat).map((k) => {
      const [p, r] = JSON.parse(k)
      return [p, r, flat[k]]
    })
    pairs.sort((a, b) => pairCmp([a[0], a[1]], [b[0], b[1]]))
    // the root
    const nested: Record<string, Record<string, unknown>> = {}
    for (const [p, r, row] of pairs) {
      if (!Object.hasOwn(nested, p)) put(nested, p, {})
      put(nested[p], r, row)
    }
    const g = d.get()
    assert.deepStrictEqual(g, nested, `${at}: the root's get()`)
    assert.equal(Object.isFrozen(g), false, `${at}: the root's container is not frozen`)
    for (const p of Object.keys(g)) {
      assert.equal(Object.isFrozen(g[p]), false, `${at}: a partition's container is not frozen`)
      for (const r of Object.keys(g[p])) {
        const row = g[p][r]
        if (row !== null && typeof row === 'object') assert.ok(Object.isFrozen(row), `${at}: a row is frozen`)
      }
    }
    const snap = d.snapshot()
    const snapRows: [string, string, unknown][] = []
    for (const [p, inner] of snap) for (const [r, row] of inner) snapRows.push([p, r, row])
    assert.deepStrictEqual(snapRows, pairs, `${at}: the root's snapshot(), in pair order`)
    const each: [string, string, unknown][] = []
    d.each((k: string, row: unknown, p: string) => each.push([p, k, row]))
    assert.deepStrictEqual(each, pairs, `${at}: the root's each(), in pair order`)
    assert.equal(d.rowCount(), pairs.length, `${at}: the root's rowCount()`)
    const f = lensAt(d.first())!.path
    const l = lensAt(d.last())!.path
    assert.deepStrictEqual([...f], pairs.length === 0 ? ['0', '0'] : [pairs[0][0], pairs[0][1]], `${at}: first()`)
    assert.deepStrictEqual([...l], pairs.length === 0 ? ['0', '0'] : [pairs.at(-1)![0], pairs.at(-1)![1]], `${at}: last()`)
    // each partition and each row
    for (const p of PARTS) {
      const m2 = this.m2.get(p)
      const rows = pairs.filter((x) => x[0] === p)
      const mine = m2.get() as Record<string, unknown>
      assert.deepStrictEqual(Object.keys(mine).sort(cmp), rows.map((x) => x[1]), `${at}: M2 agrees with M1 at ${JSON.stringify(p)}`)
      const pg = this.at(p).get()
      if (rows.length === 0) assert.equal(pg, undefined, `${at}: a partition with no row reads undefined (${JSON.stringify(p)})`)
      else {
        assert.deepStrictEqual(pg, mine, `${at}: the partition ${JSON.stringify(p)}'s get()`)
        assert.equal(Object.isFrozen(pg), false)
      }
      assert.equal(this.at(p).rowCount(), rows.length, `${at}: the partition's rowCount()`)
      const pe: [string, string, unknown][] = []
      this.at(p).each((k: string, row: unknown, pp: string) => pe.push([pp, k, row]))
      assert.deepStrictEqual(pe, rows, `${at}: the partition's each(), in row order`)
      const ps = this.at(p).snapshot()
      assert.deepStrictEqual([...ps], rows.map((x) => [x[1], x[2]]), `${at}: the partition's snapshot()`)
      const pf = lensAt(this.at(p).first())!.path
      const pl = lensAt(this.at(p).last())!.path
      assert.deepStrictEqual([...pf], [p, rows.length === 0 ? '0' : rows[0][1]], `${at}: the partition's first()`)
      assert.deepStrictEqual([...pl], [p, rows.length === 0 ? '0' : rows.at(-1)![1]], `${at}: the partition's last()`)
      for (const r of ROWS) {
        const want = m2.at(r).get()
        assert.deepStrictEqual(this.at(p, r).get(), want, `${at}: the row ${J(p, r)}`)
        assert.deepStrictEqual(this.m1.at(J(p, r)).get(), want)
        for (const path of PATHS) assert.deepStrictEqual(this.at(p, r).at(...path).get(), m2.at(r, ...path).get(), `${at}: ${J(p, r)} at ${path}`)
      }
    }
    // the index: each partition's keys
    for (const p of PARTS) {
      const ks = this.src.keysOf(p)
      const n = pairs.filter((x) => x[0] === p).length
      if (n === 0) assert.equal(ks, undefined, `${at}: the index drops a partition with its last row`)
      else assert.equal(ks!.size, n, `${at}: the index holds each row of ${JSON.stringify(p)} once`)
    }
  }

  // the logs: the family's commits against M1's, and each partition's
  // against M2's
  checkLogs(where: string): void {
    assert.deepStrictEqual(this.famLog, this.m1Log, `${where}: every commit's diff, in pair order, against M1's`)
    for (const p of PARTS) {
      const fam = this.famLog.map((es) => es.filter((e) => e.partition === p)).filter((es, i) => i === 0 || es.length > 0)
      const m2 = this.m2Log.get(p)!.filter((es, i) => i === 0 || es.length > 0)
      assert.deepStrictEqual(fam, m2, `${where}: the partition ${JSON.stringify(p)}'s diffs against M2's`)
    }
  }
}

test('two levels, T2: a seeded run of writes at every level against M1 and M2 — after writes, inside batches and effects', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rand = new Rand(seed * 7919)
    const w = new World(rand)
    w.check(`seed ${seed}, made`)
    w.checkLogs(`seed ${seed}, made`)
    for (let step = 0; step < 50; step++) {
      const where = `seed ${seed}, step ${step}`
      const shape = rand.int(4)
      if (shape <= 1) {
        w.apply(opOf(rand))
      } else if (shape === 2) {
        w.rt.batch(() => {
          for (let i = 1 + rand.int(5); i > 0; i--) {
            w.apply(opOf(rand))
            if (rand.chance(0.5)) w.check(`${where}, inside a batch`)
          }
        })
      } else {
        const ops: Op[] = []
        for (let i = 1 + rand.int(4); i > 0; i--) ops.push(opOf(rand))
        w.effectOps = ops
        // a queued write that throws (a write below a row that is not
        // there) is kept, the queue draining on, and thrown at the flush's
        // end: the models' throws come three by three
        try {
          w.trig.at('n').set(step + 1)
        } catch (e) {
          const errs = (e as AggregateError).errors
          assert.ok(Array.isArray(errs) && errs.length % 3 === 0, `${where}: ${(e as Error).message}`)
          for (const x of errs) assert.match((x as Error).message, /^data: /)
        }
        assert.equal(w.effectOps, null, `${where}: the effect ran`)
      }
      w.check(where)
      w.checkLogs(where)
    }
  }
})

// ── by hand ──────────────────────────────────────────────────────────────────

test('two levels, T2: the join escapes, so no two pairs share a key', () => {
  const rt = new Runtime()
  const d = grouped({ 'a/b': { c: 1 }, a: { 'b/c': 2 }, 'a\0': { b: 3 } }, { runtime: rt })
  d.at('a', '\0b').set(4)
  assert.equal(d.at('a/b', 'c').get(), 1)
  assert.equal(d.at('a', 'b/c').get(), 2)
  assert.equal(d.at('a\0', 'b').get(), 3)
  assert.equal(d.at('a', '\0b').get(), 4)
  assert.equal(d.rowCount(), 4)
  assert.deepStrictEqual(d.get(), { 'a/b': { c: 1 }, a: { 'b/c': 2, '\0b': 4 }, 'a\0': { b: 3 } })
  // pair order: the partition's text first, then the row's
  const each: string[] = []
  d.each((k: string, _row: unknown, p: string) => each.push(J(p, k)))
  assert.deepStrictEqual(each, [J('a', '\0b'), J('a', 'b/c'), J('a\0', 'b'), J('a/b', 'c')])
})

test('two levels, T2: making — one walk of a plain object, rows by reference, refusals', () => {
  const row = { v: 1 }
  const d = grouped({ p: { r: row } }, { runtime: new Runtime() })
  assert.equal(d.at('p', 'r').get(), row, 'a row is held by reference')
  assert.ok(Object.isFrozen(row), 'and frozen when handed out')
  assert.throws(() => grouped([]), /takes a plain object \{ \[partition\]: \{ \[row\]: row \} \} \(got an array\)/)
  assert.throws(() => grouped(null), /\(got null\)/)
  assert.throws(() => grouped({ p: 5 }), /partition "p" is number/)
  assert.throws(() => grouped({ p: new Map() }), /partition "p" is an object of a class/)
  assert.throws(() => grouped({}, { runtime: {} as any }), /takes a Runtime/)
  // a row may be any value, a partition with no row is not there
  const e = grouped({ p: { a: 'x', b: [1], c: null }, q: {} }, { runtime: new Runtime() })
  assert.deepStrictEqual(e.get(), { p: { a: 'x', b: [1], c: null } })
  assert.equal(e.at('q').get(), undefined)
  assert.equal(e.at('q').rowCount(), 0)
})

test('two levels, T2: $() and backed() refuse { rows } until the source is given out', () => {
  assert.throws(() => $({}, { rows: 'grouped' } as any), /\$\(value, \{ rows \}\) — a source of rows in two levels is not built yet; \$\(value\) makes a source of one level/)
  assert.throws(() => $({}, { rows: undefined } as any), /not built yet/)
  assert.throws(() => backed({} as any, { rows: 'grouped' } as any), /backed\(backing, \{ rows \}\) — a source of rows in two levels is not built yet/)
})

test('two levels, T2: the writes at each level, and the ones refused', () => {
  const rt = new Runtime()
  const d = grouped({ p: { a: { v: 1 }, b: { v: 2 } } }, { runtime: rt })
  const commits: any[] = []
  d.connect((_v: unknown, c: any) => commits.push(c.diff))
  // set(rows) at a partition: its rows given, every other removed, one commit
  d.at('p').set({ b: { v: 3 }, c: { v: 4 } })
  assert.equal(commits.length, 2)
  assert.deepStrictEqual(
    commits[1].map((e: any) => [e.op, e.partition, e.key]),
    [['remove', 'p', 'a'], ['update', 'p', 'b'], ['add', 'p', 'c']],
  )
  // patch(pairs): those rows, no other removed, one commit
  d.at('p').patch([['a', 1], ['c', 5]])
  assert.equal(commits.length, 3)
  assert.deepStrictEqual(d.at('p').get(), { a: 1, b: { v: 3 }, c: 5 })
  // set({}) is remove(): one commit
  d.at('p').set({})
  assert.equal(commits.length, 4)
  assert.equal(d.at('p').get(), undefined)
  d.at('q', 'x').set(1)
  d.at('q').remove()
  assert.equal(commits.length, 6)
  assert.deepStrictEqual(d.get(), {})
  // refusals
  assert.throws(() => d.set({}), /set\(\) on the root of a source of rows in two levels — a write goes to a partition, d\.at\(p\)\.set\(rows\), or to a row, d\.at\(p, r\)\.set\(row\)/)
  assert.throws(() => d.remove(), /remove\(\) on the root/)
  assert.throws(() => d.raf(), /raf\(\) on the root/)
  assert.throws(() => d.insert({}), /insert\(\) on the root of a source of rows in two levels — patch a partition's rows/)
  assert.throws(() => d.patch([]), /patch\(\) on the root/)
  assert.throws(() => d.at('p').set([]), /set\(rows\) at a partition takes its rows as a plain object/)
  assert.throws(() => d.at('p').patch({}), /patch\(\) at a partition takes \[row key, row\] pairs/)
  assert.throws(() => d.at('p').patch([['a']]), /TUPLE pairs/)
  assert.throws(() => d.at('p').patch([[{}, 1]]), /each row key as text or a finite number/)
  assert.throws(() => d.at('p', 'r').patch([]), /patch\(\) applies to a partition/)
  assert.throws(() => d.at('p').insert({}), /insert\(\) on a source of rows in two levels — a row's key is text/)
  assert.throws(() => d.at('p').ingest([]), /ingest\(\) applies to a source root/)
  assert.throws(() => d.at('p').promote(), /promote\(\) applies to a source root/)
  assert.throws(() => d.ingest([]), /ingest\(\) and the lane over rows in two levels is not built yet/)
  assert.equal(d.promote(), undefined, 'promote() on the root does nothing: the source is made with its index')
  assert.throws(() => d.at({}), /at\(\) takes keys as text or finite numbers/)
  assert.equal(commits.length, 6, 'no refusal wrote')
  // a patch that is refused writes nothing, the pairs checked first
  d.at('p').set({ a: 1 })
  assert.throws(() => d.at('p').patch([['b', 2], [null, 3]]))
  assert.deepStrictEqual(d.at('p').get(), { a: 1 })
  // a view's lens is read-only at every level
  const f = d.filter(() => true)
  assert.throws(() => f.at('p', 'a').set(2), /derived projection/)
  assert.throws(() => f.at('p').set({}), /derived projection/)
})

test('two levels, T2: raf() at a partition and at a row write once a frame, set(rows) and set(row)', () => {
  const frames: (() => void)[] = []
  const g = globalThis as any
  const was = g.requestAnimationFrame
  g.requestAnimationFrame = (f: () => void) => frames.push(f)
  try {
    const d = grouped({ p: { a: 1 } }, { runtime: new Runtime() })
    const wp = d.at('p').raf()
    const wr = d.at('q', 'x').raf()
    wp({ b: 1 })
    wp({ c: 2 })
    wr(5)
    wr(6)
    assert.deepStrictEqual(d.get(), { p: { a: 1 } }, 'nothing written before the frame')
    for (const f of frames.splice(0)) f()
    assert.deepStrictEqual(d.get(), { p: { c: 2 }, q: { x: 6 } })
  } finally {
    g.requestAnimationFrame = was
  }
})

test('two levels, T2: versions ride each row, and each diff entry names its partition', () => {
  const rt = new Runtime()
  const d = grouped({ p: { a: 1 } }, { runtime: rt })
  const src = d[node] as GroupedSource<any>
  const got: any[] = []
  d.connect((_v: unknown, c: any) => got.push(c.diff.map((e: any) => [e.op, e.partition, e.key, e.version])))
  src.write(joinPair('p', 'a'), [] as any, 2, undefined, 7)
  // (an add inside a batch: a versioned add outside one is told before its
  // version is stored, on a source of one level too — STATUS, for the owner)
  rt.batch(() => src.write(joinPair('q', 'a'), [] as any, 3, undefined, 8))
  src.remove(joinPair('p', 'a'), undefined, 9)
  assert.deepStrictEqual(got, [[['add', 'p', 'a', undefined]], [['update', 'p', 'a', 7]], [['add', 'q', 'a', 8]], [['remove', 'p', 'a', 9]]])
  // a path link at a row: c's entry keyed by the row, its partition beside
  const pl: any[] = []
  d.at('q', 'a').connect((v: unknown, c: any) => pl.push([v, c.first, c.diff[0]?.partition, c.diff[0]?.key, c.diff[0]?.version]))
  src.write(joinPair('q', 'a'), [] as any, 4, undefined, 10)
  assert.deepStrictEqual(pl, [[3, true, 'q', 'a', 8], [4, false, 'q', 'a', 10]])
})

test('two levels, T2: a loop at the root merges its turns by pair, never two partitions\' rows of one key', async () => {
  const rt = new Runtime()
  const d = grouped({ q: { a: 1 } }, { runtime: rt })
  const loop = d.connect()
  const it = loop[Symbol.asyncIterator]()
  const first = await it.next()
  assert.equal(first.value[1].first, true)
  d.at('q', 'a').set(5)
  d.at('r', 'a').set(6)
  d.at('q', 'a').set(7)
  const turn = (await it.next()).value[1]
  assert.deepStrictEqual(
    turn.diff.map((e: any) => [e.op, e.partition, e.key, e.op === 'remove' ? e.prev : e.row]),
    [['update', 'q', 'a', 7], ['add', 'r', 'a', 6]],
  )
  loop.disconnect()
})

test('two levels, T2: the forms not built at two levels are refused, naming that', () => {
  const rt = new Runtime()
  const d = grouped({ p: { a: { v: 1 } } }, { runtime: rt })
  const nb = /over rows in two levels is not built yet/
  assert.throws(() => ingest(d, []), /ingest\(\) over rows in two levels is not built yet/)
  assert.throws(() => lane(d), /lane\(\) over rows in two levels is not built yet/)
  assert.throws(() => d.connect([]), /connect\(records\) over rows in two levels is not built yet/)
  assert.throws(() => d.connect({}, 'x'), /connect\(obj, prop\) over rows in two levels is not built yet/)
  assert.throws(() => d.at('p', 'a').connect({}, 'x'), nb)
  assert.throws(() => d.sink({ add() {}, remove() {}, update() {} }), /sink\(obj\) over rows in two levels is not built yet/)
  assert.throws(() => wireSink(d, () => {}), /wireSink\(\) over rows in two levels is not built yet/)
  assert.throws(() => rowOf(d, 'a'), /rowOf\(\) over rows in two levels is not built yet/)
  assert.throws(() => rowOf(d.filter(() => true), 'a'), /rowOf\(\) over rows in two levels is not built yet/)
  assert.throws(() => versionOf(d, 'a'), /versionOf\(\) over rows in two levels is not built yet/)
  assert.throws(() => bytesPerRow(d), /bytesPerRow\(\) over rows in two levels is not built yet/)
  assert.throws(() => bytesPerRow(d[node]), /bytesPerRow\(\) over rows in two levels is not built yet/)
  let recs: unknown = null
  d.connect((_v: unknown, c: any) => {
    try {
      c.recs()
    } catch (e) {
      recs = (e as Error).message
    }
  })
  assert.match(String(recs), /c\.recs\(\) and c\.text\(\) over rows in two levels are not built yet/)
  let txt: unknown = null
  d.connect((_v: unknown, c: any) => {
    try {
      c.text()
    } catch (e) {
      txt = (e as Error).message
    }
  })
  assert.match(String(txt), /c\.recs\(\) and c\.text\(\)/)
  const host = dom.document.createElement('host')
  assert.throws(() => render(host, text(d.at('p', 'a', 'v'))), /a DOM binding over rows in two levels is not built yet/)
  assert.throws(() => render(host, text(d)), /a DOM binding over rows in two levels is not built yet/)
})
