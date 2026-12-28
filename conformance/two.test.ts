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
// The tests make the source as the app does, with $(value, { rows:
// 'grouped' }).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { $, backed, bytesPerRow, node, wireSink } from '../api/index.ts'
import { GroupedSource } from '../kernel/grouped.ts'
import { Runtime } from '../kernel/runtime.ts'
import { lensAt } from '../kernel/node.ts'
import { joinPair } from '../kernel/pairkey.ts'
import { Rand } from './value-kit.ts'
import { PARTS, ROWS, PATHS, J, cmp, pairCmp, put, opOf as opIn, onFamily, onM1, onM2, type Op, type Pair } from './two-kit.ts'

const opOf = (rand: Rand): Op => opIn(rand, PARTS, ROWS, rowValue)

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
    this.d = $(structuredClone(v), { rows: 'grouped', runtime: rt })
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

  // one op on the family and on each model, each its own call (a write a
  // commit outside a batch, one queued write a call inside an effect); what
  // threw must agree
  apply(op: Op): void {
    const threw = [onFamily((p, r) => this.at(p, r), this.src, op), onM1(this.m1, this.rt, op), onM2(this.m2.get(op.p), this.rt, op)]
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
  const d = $({ 'a/b': { c: 1 }, a: { 'b/c': 2 }, 'a\0': { b: 3 } }, { rows: 'grouped', runtime: rt })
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
  const d = $({ p: { r: row } }, { rows: 'grouped', runtime: new Runtime() })
  assert.equal(d.at('p', 'r').get(), row, 'a row is held by reference')
  assert.ok(Object.isFrozen(row), 'and frozen when handed out')
  assert.throws(() => $([], { rows: 'grouped' }), /takes a plain object \{ \[partition\]: \{ \[row\]: row \} \} \(got an array\)/)
  assert.throws(() => $(null, { rows: 'grouped' }), /\(got null\)/)
  assert.throws(() => $({ p: 5 }, { rows: 'grouped' }), /partition "p" is number/)
  assert.throws(() => $({ p: new Map() }, { rows: 'grouped' }), /partition "p" is an object of a class/)
  assert.throws(() => $({}, { rows: 'grouped', runtime: {} as any }), /takes a Runtime/)
  // a row may be any value, a partition with no row is not there
  const e = $({ p: { a: 'x', b: [1], c: null }, q: {} }, { rows: 'grouped', runtime: new Runtime() })
  assert.deepStrictEqual(e.get(), { p: { a: 'x', b: [1], c: null } })
  assert.equal(e.at('q').get(), undefined)
  assert.equal(e.at('q').rowCount(), 0)
})

test("two levels, T7: $() and backed() take rows: 'grouped'; any other value of rows is refused, naming both forms", () => {
  const rt = new Runtime()
  const d = $({ p: { a: 1 } }, { rows: 'grouped', runtime: rt, name: 'chat' })
  assert.ok(d[node] instanceof GroupedSource)
  assert.equal(d[node].opName, 'chat')
  assert.equal(d[node].runtime, rt)
  assert.deepEqual(d.at('p').get(), { a: 1 })
  assert.equal(($({ p: { a: 1 } }, { rows: 'grouped' })[node] as GroupedSource<any>).opName, 'grouped', "its name in the graph when none is given")
  // rows left out, or undefined: one level
  for (const o of [{}, { rows: undefined }]) {
    const one = $({ p: { a: 1 } }, o as any)
    assert.ok(!(one[node] instanceof GroupedSource))
    assert.deepEqual(one.at('p').get(), { a: 1 })
  }
  const words = /takes 'grouped', for rows in two levels: \$\(value, \{ rows: 'grouped' \}\) or backed\(backing, \{ rows: 'grouped' \}\); leave rows out for one level/
  for (const [rows, got] of [['two', '"two"'], [2, 'number'], [null, 'null'], [true, 'boolean'], ['Grouped', '"Grouped"']] as const) {
    assert.throws(() => $({}, { rows } as any), new RegExp(`data: \\$\\(value, \\{ rows \\}\\) ${words.source} \\(got ${got.replace(/"/g, '"')}\\)`))
    assert.throws(() => backed({} as any, { rows } as any), new RegExp(`data: backed\\(backing, \\{ rows \\}\\) ${words.source}`))
  }
  // a backing of one level given rows: 'grouped' is refused, naming what it lacks
  assert.throws(() => backed({ bind() {}, size: () => 0, find: () => false, read: () => false, numOf: () => -1, keyOf: () => undefined, pass() {}, listen() {} } as any, { rows: 'grouped' }), /\(it lacks partOf\)/)
})

test('two levels, T2: the writes at each level, and the ones refused', () => {
  const rt = new Runtime()
  const d = $({ p: { a: { v: 1 }, b: { v: 2 } } }, { rows: 'grouped', runtime: rt })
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
  assert.deepEqual(d.ingest([]), { applied: 0, rejected: 0 }, 'ingest() on the root takes records (T5)')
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
    const d = $({ p: { a: 1 } }, { rows: 'grouped', runtime: new Runtime() })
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
  const d = $({ p: { a: 1 } }, { rows: 'grouped', runtime: rt })
  const src = d[node] as GroupedSource<any>
  const got: any[] = []
  d.connect((_v: unknown, c: any) => got.push(c.diff.map((e: any) => [e.op, e.partition, e.key, e.version])))
  src.write(joinPair('p', 'a'), [] as any, 2, undefined, 7)
  // a versioned add outside a batch (written() commits at once: the
  // version is stored before it), and one inside a batch
  src.write(joinPair('q', 'a'), [] as any, 3, undefined, 8)
  rt.batch(() => src.write(joinPair('q', 'b'), [] as any, 1, undefined, 11))
  src.remove(joinPair('p', 'a'), undefined, 9)
  assert.deepStrictEqual(got, [
    [['add', 'p', 'a', undefined]],
    [['update', 'p', 'a', 7]],
    [['add', 'q', 'a', 8]],
    [['add', 'q', 'b', 11]],
    [['remove', 'p', 'a', 9]],
  ])
  // at a partition's link too (its node asks the source)
  const pv: unknown[][] = []
  d.at('r').connect((_v: unknown, c: any) => {
    if (!c.first) pv.push(c.diff.map((e: any) => [e.op, e.partition, e.key, e.version]))
  })
  src.write(joinPair('r', 'z'), [] as any, 1, undefined, 12)
  assert.deepStrictEqual(pv, [[['add', 'r', 'z', 12]]])
  src.remove(joinPair('r', 'z'))
  // a path link at a row: c's entry keyed by the row, its partition beside
  const pl: any[] = []
  d.at('q', 'a').connect((v: unknown, c: any) => pl.push([v, c.first, c.diff[0]?.partition, c.diff[0]?.key, c.diff[0]?.version]))
  src.write(joinPair('q', 'a'), [] as any, 4, undefined, 10)
  assert.deepStrictEqual(pl, [[3, true, 'q', 'a', 8], [4, false, 'q', 'a', 10]])
})

test('two levels, T2: a loop at the root merges its turns by pair, never two partitions\' rows of one key', async () => {
  const rt = new Runtime()
  const d = $({ q: { a: 1 } }, { rows: 'grouped', runtime: rt })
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

test('two levels, T2 and T5: what names one key a row is refused, naming connect(records) and c.diff; bytesPerRow is not built yet', () => {
  const rt = new Runtime()
  const d = $({ p: { a: { v: 1 } } }, { rows: 'grouped', runtime: rt })
  const oneKey = /over rows in two levels — a wire record names one key a row, and a row here has two \(its partition and its key\): read each change from c\.diff in connect\(fn\), which gives each row's partition beside its key, or take v2 records with connect\(records\)/
  assert.throws(() => d.sink({ apply() {} }), oneKey)
  assert.throws(() => d.at('p').filter(() => true).sink({ apply() {} }), oneKey)
  assert.throws(() => d.filter(() => true).sink({ apply() {} }), oneKey)
  assert.throws(() => wireSink(d, () => {}), oneKey)
  assert.throws(() => wireSink(d.at('p').filter(() => true), () => {}), oneKey)
  assert.throws(() => bytesPerRow(d), /bytesPerRow\(\) over rows in two levels is not built yet/)
  assert.throws(() => bytesPerRow(d[node]), /bytesPerRow\(\) over rows in two levels is not built yet/)
  // c.recs() and c.text() on every node of the family: the source, a view
  // over every row, a view at a partition, a link at a partition
  const said: string[] = []
  const tryRecs = (_v: unknown, c: any) => {
    for (const f of [() => c.recs(), () => c.text()])
      try {
        f()
        said.push('given')
      } catch (e) {
        said.push((e as Error).message)
      }
  }
  d.connect(tryRecs)
  d.filter(() => true).connect(tryRecs)
  d.at('p').filter(() => true).connect(tryRecs)
  d.at('p').connect(tryRecs)
  assert.equal(said.length, 8)
  for (const m of said) assert.match(m, oneKey)
  // a link's c at a row keeps them: its records are relative to the lens
  let recs: unknown = null
  d.at('p', 'a').connect((_v: unknown, c: any) => {
    recs = c.recs()
  })
  assert.deepEqual(recs, [{ type: 'update', key: [], value: { v: 1 } }])
})
