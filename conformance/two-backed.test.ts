// conformance/two-backed.test.ts — a backed source of rows in two levels
// (data 5, D3's T6; STATUS.md, "fero's slice 4, part 2: sources in two
// levels, T5 to T9"), over the reference backing at two levels
// (conformance/backing-ref.ts, { pairs: true }).
//
// - C2's and C4's shape, seeded: the same writes, with the same versions,
//   go into a plain source of two levels (inside one batch a take) and
//   into two reference backings that number the rows in two orders (the
//   second telling each take's rows in their numbers' order), each then
//   taken. After every take: every read at every level (the root, each
//   partition, each pair; rowOf, versionOf, rowCount, each) and every
//   listener's output (views over every row and inside partitions, a
//   partition's links on the source and on a view, row links, records)
//   are equal between the two backed sources exactly, in order, byte for
//   byte; and between each and the plain source as BACKING.md's two
//   differences allow (a backed update is whole-row, and an update of
//   equal content may come on the backed side only: both are left out of
//   the compare), the records replayed. Listeners are made at the start
//   and between takes; a partition's operators are disposed between
//   takes, their nodes counted. Seeds vary the numbering, a removed row's
//   number given again, overflow (read-again items beside notices), and
//   one notice a row against a notice a record.
// - C6's shape: listen() counted through a partition node coming and
//   going (the whole row), a partition link, a field aggregate over every
//   row (its field); a partition node's first state is one pass over its
//   partition, its rows counted.
// - C3's shape: SCHEDULE clauses 1 to 8 over the source at two levels.
// - B6 by pair; the backing's members checked at the making; every write
//   refused; rowOf and versionOf each one find().

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { $, backed, node, rowOf, versionOf, ingest } from '../api/index.ts'
import { GroupedSource } from '../kernel/grouped.ts'
import { Runtime } from '../kernel/runtime.ts'
import { PartNode } from '../kernel/node.ts'
import { joinPair, partOfKey, rowOfKey } from '../kernel/pairkey.ts'
import { BackedSource } from '../seam/backed.ts'
import type { RowBacking, RowNumber, RowRead, Teller } from '../seam/backing.ts'
import { encodeValue } from '../seam/value.ts'
import { RefBacking, pairKey } from './backing-ref.ts'
import { conform } from './harness.ts'
import { Rand } from './value-kit.ts'

const PARTS = ['a', 'a/b', '\0', '__proto__', '7', '']
const ROWS = ['c', 'b/c', '\0b', '__proto__', '7', '']

const keep = (row: any): boolean => row !== null && typeof row === 'object' && row.a !== 3

// ── the writes ──────────────────────────────────────────────────────────────

type W =
  | { k: 'set'; p: string; r: string; v: unknown; ver: number }
  | { k: 'field'; p: string; r: string; path: string[]; v: unknown; ver: number }
  | { k: 'rmfield'; p: string; r: string; path: string[]; ver: number }
  | { k: 'rm'; p: string; r: string; ver: number }

function rowValue(rand: Rand): unknown {
  const x = rand.int(10)
  if (x === 0) return rand.int(3) // a number row
  if (x === 1) return { a: rand.int(5) }
  return { a: rand.int(5), b: { c: rand.int(3) } }
}

// The model of what both sides hold, by pair joined: to write fields only
// on rows that are objects (the reference backing refuses a field write on
// a row not there; data vivifies it).
class Model {
  readonly rows = new Map<string, unknown>()
  apply(w: W): void {
    const k = joinPair(w.p, w.r)
    if (w.k === 'set') this.rows.set(k, structuredClone(w.v))
    else if (w.k === 'rm') this.rows.delete(k)
    else {
      const row = structuredClone(this.rows.get(k)) as any
      if (w.k === 'field') {
        if (w.path.length === 1) row[w.path[0]] = w.v
        else {
          if (row.b === null || typeof row.b !== 'object') row.b = {}
          row.b[w.path[1]] = w.v
        }
      } else if (w.path.length === 1) delete row[w.path[0]]
      else if (row.b !== null && typeof row.b === 'object') delete row.b[w.path[1]]
      this.rows.set(k, row)
    }
  }
}

let ver = 1
function writeOf(rand: Rand, m: Model): W[] {
  const p = rand.pick(PARTS)
  const r = rand.pick(ROWS)
  const k = joinPair(p, r)
  const cur = m.rows.get(k)
  const obj = cur !== null && typeof cur === 'object'
  const x = rand.int(10)
  if (x < 4) return [{ k: 'set', p, r, v: rand.chance(0.15) && cur !== undefined ? structuredClone(cur) : rowValue(rand), ver: ver++ }]
  if (x < 6 && obj) return [{ k: 'field', p, r, path: rand.chance(0.5) ? ['a'] : ['b', 'c'], v: rand.int(5), ver: ver++ }]
  if (x < 7 && obj) return [{ k: 'rmfield', p, r, path: rand.chance(0.5) ? ['a'] : ['b', 'c'], ver: ver++ }]
  if (x < 9) return [{ k: 'rm', p, r, ver: ver++ }]
  // a partition's rows removed, each a write of its own
  const out: W[] = []
  for (const key of m.rows.keys()) if (partOfKey(key) === p) out.push({ k: 'rm', p, r: rowOfKey(key), ver: ver++ })
  return out
}

function onBacking(b: RefBacking, w: W): void {
  const k = pairKey(w.p, w.r)
  if (w.k === 'set') b.set(k, structuredClone(w.v), w.ver)
  else if (w.k === 'field') b.write(k, w.path as any, w.v, w.ver)
  else if (w.k === 'rmfield') b.remove(k, w.path as any, w.ver)
  else b.remove(k, undefined, w.ver)
}

function onPlain(src: GroupedSource<any>, w: W): void {
  const k = joinPair(w.p, w.r)
  if (w.k === 'set') src.write(k, [] as any, structuredClone(w.v), undefined, w.ver)
  else if (w.k === 'field') src.write(k, w.path as any, w.v, undefined, w.ver)
  else if (w.k === 'rmfield') src.remove(k, w.path as any, w.ver)
  else src.remove(k, undefined, w.ver)
}

// ── a world's listeners and reads ───────────────────────────────────────────

const J = (v: unknown): string => JSON.stringify(v, (_k, x) => (x === undefined ? '\u0000undefined' : x))

interface Watch {
  logs: Record<string, unknown[][]> // by listener: one entry a call, [take, ...]
  recs: Record<string, any[]> // connect(records)
  ends: (() => void)[]
}

function watch(d: any, w: Watch, tag: string, at: { take: number }, rand: Rand): void {
  const diffOf = (c: any) => c.diff.map((e: any) => [e.op, e.partition, e.key, e.op === 'remove' ? undefined : e.row, e.op === 'add' ? undefined : e.prev, e.version])
  const log = (name: string, x: { connect: Function; dispose?: Function }, withDiff = true) => {
    const l: unknown[][] = (w.logs[`${tag} ${name}`] = [])
    const link = x.connect((v: any, c: any) => l.push([at.take, c.first, withDiff && c.diff !== undefined ? diffOf(c) : J(v)]))
    w.ends.push(() => link.disconnect())
  }
  log('root', d)
  const f = d.filter(keep)
  log('filter', f)
  const o = d.az('a')
  log('az', o)
  const s = d.sum('a')
  log('sum', s, false)
  const [p0, p1, p2] = [rand.pick(PARTS), rand.pick(PARTS), rand.pick(PARTS)]
  log(`at(${J(p0)}).filter`, d.at(p0).filter(keep))
  log(`at(${J(p0)}).az`, d.at(p0).az('a'))
  log(`at(${J(p1)}).sum`, d.at(p1).sum('a'), false)
  log(`at(${J(p1)}).length`, d.at(p1).length(), false)
  log(`link at(${J(p2)})`, d.at(p2))
  log(`filter link at(${J(p0)})`, f.at(p0))
  log(`az link at(${J(p1)})`, o.at(p1))
  for (let i = 0; i < 3; i++) {
    const p = rand.pick(PARTS)
    const r = rand.pick(ROWS)
    log(`row at(${J(p)}, ${J(r)})`, d.at(p, r), false)
    log(`row at(${J(p)}, ${J(r)}, 'a')`, d.at(p, r, 'a'), false)
  }
  const recs: any[] = (w.recs[`${tag} records`] = [])
  d.connect(recs)
  const pr: any[] = (w.recs[`${tag} records at(${J(p0)})`] = [])
  d.at(p0).connect(pr)
}

// every read at every level, as JSON
function reads(d: any, rt: Runtime): Record<string, string> {
  const out: Record<string, string> = {}
  out.get = J(d.get())
  out.rowCount = J(d.rowCount())
  const each: unknown[] = []
  d.each((k: string, row: unknown, p: string) => each.push([p, k, row]))
  out.each = J(each)
  for (const p of PARTS) {
    out[`at(${J(p)})`] = J(d.at(p).get())
    out[`at(${J(p)}).rowCount`] = J(d.at(p).rowCount())
    for (const r of ROWS) {
      out[`at(${J(p)}, ${J(r)})`] = J(d.at(p, r).get())
      out[`rowOf(${J(p)}, ${J(r)})`] = J(rowOf(d, p, r))
      out[`versionOf(${J(p)}, ${J(r)})`] = J(versionOf(d, p, r))
      out[`rowOf at(${J(p)}) ${J(r)}`] = J(rowOf(d.at(p), r))
    }
  }
  void rt
  return out
}

// a commit's diff with BACKING.md's two differences left out: no path (a
// backed update is whole-row) and no update of equal content; and a
// remove's version, which a backed source does not give, as at one level
// (the backing keeps no row for it: BackedSource.versionAt)
function plainer(entries: any[]): any[] {
  return entries.filter((e) => !(e[0] === 'update' && J(e[3]) === J(e[4]))).map((e) => (e[0] === 'remove' ? [...e.slice(0, 5), undefined] : e))
}

function lessOf(log: unknown[][]): unknown[] {
  const out: unknown[] = []
  for (const e of log) {
    const [take, first, x] = e as [number, boolean, unknown]
    if (Array.isArray(x)) {
      const xs = plainer(x)
      if (xs.length > 0 || first) out.push([take, first, xs])
    } else out.push([take, first, x])
  }
  return out
}

function replayInto(fresh: any, recs: any[], name: string): unknown {
  const said: string[] = []
  ingest(fresh, recs, { onReject: (r: any) => said.push(`record ${r.index} ${J(recs[r.index])}: ${(r.error as Error).message}`) })
  assert.deepEqual(said, [], `${name}: every record replays`)
  return fresh.get()
}
// a root's records into a fresh source of two levels; a partition's, one
// step up, into a source of one level
const replayTwo = (recs: any[], name: string): unknown => replayInto($({}, { rows: 'grouped', runtime: new Runtime() }), recs, name)
const replayOne = (recs: any[], name: string): unknown => replayInto($({}, { runtime: new Runtime() }), recs, name)

interface Side {
  d: any
  rt: Runtime
  w: Watch
  at: { take: number }
}

test('two levels, T6: a backed source against a plain one and against itself numbered again, seeded (C2 and C4 at two levels)', () => {
  let inside = 0
  for (let seed = 1; seed <= 24; seed++) {
    const rand = new Rand(seed * 7907)
    const m = new Model()
    // the first rows, on both sides
    const first: Record<string, Record<string, unknown>> = {}
    for (const p of PARTS)
      for (const r of ROWS)
        if (rand.chance(0.25)) {
          const v = rowValue(rand)
          if (!Object.hasOwn(first, p)) Object.defineProperty(first, p, { value: {}, enumerable: true, writable: true, configurable: true })
          Object.defineProperty(first[p], r, { value: v, enumerable: true, writable: true, configurable: true })
          m.rows.set(joinPair(p, r), structuredClone(v))
        }
    const opts = {
      reuse: seed % 3 === 0,
      overflow: seed % 4 === 0 ? 3 : 0,
      notices: seed % 5 === 0 ? ('record' as const) : ('row' as const),
      nodeBuffers: seed % 2 === 0,
    }
    const b1 = new RefBacking({ pairs: true, numbering: 'arrival', ...opts })
    const b2 = new RefBacking({ pairs: true, numbering: { seed: seed * 13 }, tell: 'number', ...opts })
    const P: Side = { d: $({}, { rows: 'grouped', runtime: new Runtime() }), rt: null as any, w: { logs: {}, recs: {}, ends: [] }, at: { take: 0 } }
    P.rt = P.d[node].runtime
    // the first rows, each with its version, on every side, taken before data binds
    const firstWrites: W[] = []
    for (const p of Object.keys(first)) for (const r of Object.keys(first[p])) firstWrites.push({ k: 'set', p, r, v: first[p][r], ver: ver++ })
    P.rt.batch(() => {
      for (const w of firstWrites) onPlain(P.d[node], w)
    })
    for (const b of [b1, b2]) {
      for (const w of firstWrites) onBacking(b, w)
      b.take()
    }
    const B1: Side = { d: null, rt: new Runtime(), w: { logs: {}, recs: {}, ends: [] }, at: { take: 0 } }
    const hook1: { after: (() => void) | null } = { after: null }
    const hook2: { after: (() => void) | null } = { after: null }
    B1.d = backed(wrap(b1, hook1), { rows: 'grouped', runtime: B1.rt })
    const B2: Side = { d: null, rt: new Runtime(), w: { logs: {}, recs: {}, ends: [] }, at: { take: 0 } }
    B2.d = backed(wrap(b2, hook2), { rows: 'grouped', runtime: B2.rt })
    const sides = [P, B1, B2]
    const srcP = P.d[node] as GroupedSource<any>
    const make = (tag: string): void => {
      const seedOf = rand.next()
      for (const x of sides) watch(x.d, x.w, tag, x.at, new Rand(Math.floor(seedOf * 1e9)))
    }
    make('first')
    const check = (where: string): void => {
      const rp = reads(P.d, P.rt)
      const r1 = reads(B1.d, B1.rt)
      const r2 = reads(B2.d, B2.rt)
      assert.deepEqual(r2, r1, `seed ${seed}, ${where}: the two numberings read the same`)
      assert.deepEqual(r1, rp, `seed ${seed}, ${where}: the backed source reads as the plain one`)
      for (const name of Object.keys(B1.w.logs)) {
        assert.equal(J(B2.w.logs[name]), J(B1.w.logs[name]), `seed ${seed}, ${where}: ${name}, the two numberings byte for byte`)
        assert.deepEqual(lessOf(B1.w.logs[name]), lessOf(P.w.logs[name]), `seed ${seed}, ${where}: ${name} against the plain source`)
      }
      for (const name of Object.keys(B1.w.recs)) {
        assert.equal(J(B2.w.recs[name]), J(B1.w.recs[name]), `seed ${seed}, ${where}: ${name}, the two numberings byte for byte`)
        const one = name.includes('at(')
        const rep = one ? replayOne(B1.w.recs[name], name) : replayTwo(B1.w.recs[name], name)
        const want = one ? replayOne(P.w.recs[name], name) : replayTwo(P.w.recs[name], name)
        assert.deepEqual(rep, want, `seed ${seed}, ${where}: ${name} replayed`)
      }
    }
    // the first take turns listening on (a read-again take, empty)
    b1.take()
    b2.take()
    check('at the start')
    for (let take = 1; take <= 40; take++) {
      for (const x of sides) x.at.take = take
      const ws: W[] = []
      for (let i = 1 + rand.int(4); i > 0; i--) {
        const got = writeOf(rand, m)
        for (const w of got) {
          m.apply(w)
          ws.push(w)
        }
      }
      P.rt.batch(() => {
        for (const w of ws) onPlain(srcP, w)
      })
      for (const w of ws) {
        onBacking(b1, w)
        onBacking(b2, w)
      }
      // reads from inside each take, after its first item: the take's rows
      let in1: unknown = null
      let in2: unknown = null
      hook1.after = () => (in1 = reads(B1.d, B1.rt))
      hook2.after = () => (in2 = reads(B2.d, B2.rt))
      b1.take()
      b2.take()
      check(`take ${take}`)
      if (in1 !== null || in2 !== null) {
        assert.deepEqual(in2, in1, `seed ${seed}, take ${take}: the two numberings read the same inside the take`)
        assert.deepEqual(in1, reads(B1.d, B1.rt), `seed ${seed}, take ${take}: a read inside the take shows the take`)
        inside++
      }
      if (take === 15) make('between takes')
      if (take === 25)
        // a partition's operators go: their nodes with them
        for (const x of sides) {
          const parts = (x.d[node] as any).partNodes as Map<string, any> | null
          if (parts !== null) for (const pn of [...parts.values()]) for (const c of [...pn.children]) c.dispose()
          assert.equal((x.d[node] as any).partNodes, null, `seed ${seed}: every partition node went with its last view`)
        }
    }
    for (const x of sides) for (const e of x.w.ends) e()
  }
  assert.ok(inside > 500, `reads made inside takes: ${inside}`)
})

// ── listening (C6's shape) ──────────────────────────────────────────────────

test('two levels, T6: listening comes and goes with a partition node (the whole row), a partition link and a field aggregate; a partition node\'s first state is one pass over its partition', () => {
  const rows: Record<string, Record<string, unknown>> = { p: { a: { v: 1 }, b: { v: 2 } }, q: { a: { v: 3 }, c: { v: 4 }, d: { v: 5 } }, r: { x: { v: 6 } } }
  const b = new RefBacking({ pairs: true, numbering: { seed: 5 }, rows })
  const rt = new Runtime()
  const d = backed(b, { rows: 'grouped', runtime: rt })
  const src = d[node] as BackedSource<any>
  assert.deepEqual(b.listens, [], 'nothing listens at the making')
  const passes = { ...b.calls }
  const f = d.at('q').filter(() => true)
  assert.deepEqual(b.listens, [{ on: true, fields: null }], "a partition's node listens to the whole row, told before its pass")
  assert.equal(b.calls.passPart - passes.passPart, 1, 'one pass over its partition')
  assert.equal(b.calls.pass - passes.pass, 0, 'and none over every row')
  assert.equal(b.partVisits, 3, "the pass visits the partition's 3 rows only")
  assert.ok(src.partNodes?.get('q') instanceof PartNode)
  assert.deepEqual(f.get(), { a: { v: 3 }, c: { v: 4 }, d: { v: 5 } })
  f.dispose()
  assert.equal(src.partNodes, null, 'the partition node went with its last view')
  assert.deepEqual(b.listens.at(-1), { on: false, fields: null }, 'and the source stops listening')
  const s = d.sum('v')
  assert.deepEqual(b.listens.at(-1), { on: true, fields: ['v'] }, 'a field aggregate over every row listens to its field')
  const l = d.at('r').connect(() => {})
  assert.deepEqual(b.listens.at(-1), { on: true, fields: null }, 'a partition link listens to the whole row')
  l.disconnect()
  assert.deepEqual(b.listens.at(-1), { on: true, fields: ['v'] })
  const g = d.at('p').sum('v')
  assert.deepEqual(b.listens.at(-1), { on: true, fields: null }, "a partition's node: the whole row")
  b.take()
  b.set(pairKey('p', 'z'), { v: 10 })
  b.set(pairKey('q', 'a'), { v: 30 })
  b.take()
  assert.equal(g.get(), 13)
  assert.equal(s.get(), 1 + 2 + 30 + 4 + 5 + 6 + 10)
  g.dispose()
  assert.deepEqual(b.listens.at(-1), { on: true, fields: ['v'] })
  s.dispose()
  assert.deepEqual(b.listens.at(-1), { on: false, fields: null })
  // rowOf and versionOf: one find() each, by pair
  const c0 = { ...b.calls }
  assert.deepEqual(rowOf(d, 'q', 'a'), { v: 30 })
  assert.deepEqual(rowOf(d.at('q'), 'c'), { v: 4 })
  assert.equal(typeof versionOf(d, 'q', 'a'), 'number')
  assert.equal(versionOf(d.at('p'), 'nope'), undefined)
  assert.equal(b.calls.find - c0.find, 4)
  assert.equal(b.calls.read + b.calls.numOf + b.calls.pass + b.calls.passPart - (c0.read + c0.numOf + c0.pass + c0.passPart), 0)
})

// ── B6 by pair; the backing's members; writes refused ───────────────────────

// a backing of two levels by hand, whose numbers and keys the test picks
function byHand(): { b: RowBacking; t: () => Teller; keys: Map<number, [string, string]> } {
  let teller: Teller | null = null
  const keys = new Map<number, [string, string]>()
  const b: RowBacking = {
    bind: (t) => void (teller = t),
    size: () => 0,
    find: () => false,
    read: () => false,
    numOf: () => -1,
    keyOf: (n) => keys.get(n)?.[1],
    partOf: (n) => keys.get(n)?.[0],
    pass: () => {},
    listen: () => {},
  }
  return { b, t: () => teller as Teller, keys }
}

test('two levels, T6: B6 by pair — a pair at two numbers in one take breaks the source, naming the pair; one row key in two partitions does not', () => {
  const { b, t, keys } = byHand()
  const d = backed(b, { rows: 'grouped', runtime: new Runtime() })
  const seen: unknown[] = []
  d.connect((_v: unknown, c: any) => seen.push(c.diff.map((e: any) => [e.partition, e.key])))
  const bytes = new Uint8Array([0, ...encodeValue(1)]) // the value 1 at offset 1
  // the same row key in two partitions, at two numbers: two rows
  keys.set(1, ['p', 'a'])
  keys.set(2, ['q', 'a'])
  t().begin(bytes)
  t().notice(1 | 4, 1 as RowNumber, 1, 1, 2, 0, 0)
  t().notice(1 | 4, 2 as RowNumber, 2, 1, 2, 0, 0)
  t().end()
  assert.deepEqual(seen.at(-1), [['p', 'a'], ['q', 'a']])
  // one pair at two numbers in one take
  keys.set(3, ['r', 'x'])
  keys.set(4, ['r', 'x'])
  t().begin(bytes)
  t().notice(1 | 4, 3 as RowNumber, 3, 1, 2, 0, 0)
  t().notice(1 | 4, 4 as RowNumber, 4, 1, 2, 0, 0)
  assert.throws(() => t().end(), /the backing broke B6 .*the pair \["r","x"\] came at two row numbers in one take \(3 and 4\): within a take a pair keeps its number/)
  assert.throws(() => d.get(), /is broken/)
})

test("two levels, T6: a backing that gives a number no partition, a partition that is not text, or a pass over a partition that visits another's row breaks the source", () => {
  const val = new Uint8Array([0, ...encodeValue(1)])
  const fill = (out: RowRead, num: number, key: string, part: unknown): void => {
    out.num = num as RowNumber
    out.key = key
    out.part = part as string
    out.ver = NaN
    out.buf = val
    out.at = 1
    out.len = val.length - 1
  }
  // partOf() gives a number no partition, as a take's end reads its keys
  {
    const { b, t, keys } = byHand()
    const d = backed({ ...b, partOf: () => undefined }, { rows: 'grouped', runtime: new Runtime() })
    d.connect(() => {})
    keys.set(1, ['p', 'a'])
    t().begin(val)
    t().notice(1 | 4, 1 as RowNumber, 1, 1, val.length - 1, 0, 0)
    assert.throws(() => t().end(), /the backing broke B6 .*row number 1 has no partition \(partOf gave undefined\)/)
    assert.throws(() => d.get(), /is broken/)
  }
  // a pass fills a partition that is not text
  {
    const { b } = byHand()
    const d = backed({ ...b, pass: (out: RowRead, visit: () => void) => (fill(out, 1, 'a', 7), visit()) }, { rows: 'grouped', runtime: new Runtime() })
    assert.throws(() => d.at('p').filter(() => true), /the backing broke B6 .*pass\(\) gave row number 1 the partition 7 \(number\): every key the backing gives is text/)
    assert.throws(() => d.get(), /is broken/)
  }
  // a pass over partition p visits a row of q
  {
    const { b } = byHand()
    const d = backed({ ...b, pass: (out: RowRead, visit: () => void) => (fill(out, 1, 'a', 'q'), visit()) }, { rows: 'grouped', runtime: new Runtime() })
    assert.throws(() => d.at('p').get(), /data: the backing's pass\(\) over partition "p" visited a row of partition "q" \(BACKING\.md section 3\)/)
    assert.throws(() => d.at('q').get(), /is broken/)
  }
})

test('two levels, T6: the backing is checked for its members at the making; every write is refused, naming the backing', () => {
  const one = new RefBacking()
  const half = { ...one, bind: one.bind.bind(one), size: one.size.bind(one), find: one.find.bind(one), read: one.read.bind(one), numOf: one.numOf.bind(one), keyOf: one.keyOf.bind(one), pass: one.pass.bind(one), listen: one.listen.bind(one) } as any
  delete half.partOf
  assert.throws(
    () => backed(half, { rows: 'grouped', runtime: new Runtime() }),
    /backed\(backing, \{ rows: 'grouped' \}\) takes a backing of rows in two levels — find\(part, key, out\), numOf\(part, key\), partOf\(num\) and pass\(out, visit, part\) beside read\(\), keyOf\(\), size\(\), listen\(\) and bind\(\) \(it lacks partOf\)/,
  )
  const b = new RefBacking({ pairs: true, rows: { p: { a: 1 } } })
  const d = backed(b, { rows: 'grouped', runtime: new Runtime() })
  const backingWrite = (verb: string) => new RegExp(`data: ${verb}\\(\\) on a backed source — its rows change only in its backing`)
  assert.throws(() => d.at('p', 'a').set(2), backingWrite('set'))
  assert.throws(() => d.at('p', 'a', 'x').set(2), backingWrite('set'))
  assert.throws(() => d.at('p').set({}), backingWrite('set'))
  assert.throws(() => d.set({}), backingWrite('set'))
  assert.throws(() => d.at('p').remove(), backingWrite('remove'))
  assert.throws(() => d.at('p', 'a').remove(), backingWrite('remove'))
  assert.throws(() => d.at('p').patch([['a', 1]]), backingWrite('patch'))
  assert.throws(() => d.at('p').raf(), backingWrite('raf'))
  assert.throws(() => d.ingest([]), /backed source/)
  assert.throws(() => versionOf(d, 'p'), /one key names a partition, which has none/)
  assert.throws(() => (d[node] as BackedSource<any>).versionOf('p'), /reads a row's version by its pair/)
  assert.deepEqual(d.get(), { p: { a: 1 } })
})

// ── SCHEDULE clauses 1 to 8 (C3's shape) ────────────────────────────────────

// a reference backing behind a wrapper that runs hook.after once, after
// the next notice or read-again item a take tells
function wrap(ref: RefBacking, hook: { after: (() => void) | null }): RowBacking {
  const fire = (): void => {
    const f = hook.after
    hook.after = null
    f?.()
  }
  return {
    bind: (t: Teller) =>
      ref.bind({
        begin: (bytes) => t.begin(bytes),
        notice: (...a) => {
          t.notice(...a)
          fire()
        },
        again: (...a) => {
          t.again(...a)
          fire()
        },
        end: () => t.end(),
        abort: (r) => t.abort(r),
      }),
    size: () => ref.size(),
    find: (p: string, k: string, out: RowRead) => ref.find(p, k, out),
    read: (n, out) => ref.read(n, out),
    numOf: (p: string, k: string) => ref.numOf(p, k),
    keyOf: (n) => ref.keyOf(n),
    partOf: (n) => ref.partOf(n),
    pass: (out, visit, part) => ref.pass(out, visit, part),
    listen: (on, f) => ref.listen(on, f),
  }
}

function hooked(rows: Record<string, Record<string, unknown>> = {}): { ref: RefBacking; d: any; rt: Runtime; hook: { after: (() => void) | null } } {
  const ref = new RefBacking({ pairs: true, rows })
  const hook: { after: (() => void) | null } = { after: null }
  const rt = new Runtime()
  const d = backed(wrap(ref, hook), { rows: 'grouped', runtime: rt })
  return { ref, d, rt, hook }
}

test('two levels, T6, clauses 1, 3 and 8: one take is one commit over every partition; each node settles once; every batch is legal', () => {
  const { ref, d } = hooked({ p: { a: { v: 1 } }, q: { a: { v: 2 } } })
  const stop = conform(d[node])
  const pf = d.at('p').filter(() => true)
  const stopP = conform(pf[node])
  const calls: unknown[] = []
  d.connect((_v: unknown, c: any) => calls.push(c.diff.map((e: any) => [e.op, e.partition, e.key])))
  const pc: unknown[] = []
  pf.connect((v: unknown) => pc.push(v))
  ref.take()
  ref.set(pairKey('p', 'b'), { v: 3 })
  ref.set(pairKey('q', 'a'), { v: 4 })
  ref.set(pairKey('q', 'a'), { v: 4 }) // two records, one row
  ref.remove(pairKey('p', 'a'))
  ref.set(pairKey('q', 'z'), 7)
  ref.set(pairKey('q', 'z'), 7) // the same primitive: bit 3, no delta
  ref.take()
  assert.equal(calls.length, 2, 'one call at the making, one for the take')
  assert.deepEqual(calls[1], [['remove', 'p', 'a'], ['add', 'p', 'b'], ['update', 'q', 'a'], ['add', 'q', 'z']])
  assert.equal(pc.length, 2)
  assert.deepEqual(pf.get(), { b: { v: 3 } })
  stop()
  stopP()
})

test('two levels, T6, clause 2: a read made while a take is told shows the take; no effect fires before end()', () => {
  const { ref, d, hook } = hooked({ p: { a: { v: 1 } } })
  const calls: unknown[] = []
  d.at('p').connect((v: unknown) => calls.push(v))
  ref.take()
  ref.set(pairKey('p', 'b'), { v: 2 })
  ref.set(pairKey('q', 'c'), { v: 3 })
  let seen: unknown = null
  hook.after = () => {
    seen = [d.at('p').get(), d.at('q', 'c').get(), calls.length]
  }
  ref.take()
  assert.deepEqual(seen, [{ a: { v: 1 }, b: { v: 2 } }, { v: 3 }, 1])
  assert.equal(calls.length, 2)
})

test("two levels, T6, clause 4: a partition's filter that throws on a row leaves it out and the take commits; a sort that throws is stopped and the source stays usable", () => {
  const { ref, d } = hooked({ p: { a: { v: 1 } }, q: { a: { v: 1 } } })
  const f = d.at('p').filter((row: any) => {
    if (row.v === 9) throw new Error('nine')
    return true
  })
  const o = d.at('q').az((x: any, y: any) => {
    if (x.v === 9 || y.v === 9) throw new Error('nine')
    return x.v - y.v
  })
  const told: unknown[] = []
  d.connect((_v: unknown, c: any) => told.push(c.diff.length))
  ref.take()
  ref.set(pairKey('p', 'b'), { v: 9 })
  ref.set(pairKey('p', 'c'), { v: 2 })
  assert.throws(() => ref.take(), (e: any) => e instanceof AggregateError && /nine/.test(String(e.errors[0]?.cause ?? e.errors[0])))
  assert.deepEqual(f.get(), { a: { v: 1 }, c: { v: 2 } }, 'the row it threw on is left out')
  assert.equal(told.at(-1), 2, "a sibling's sink is told")
  ref.set(pairKey('q', 'b'), { v: 9 })
  ref.set(pairKey('q', 'c'), { v: 0 })
  assert.throws(() => ref.take(), AggregateError)
  assert.ok(o[node].disposed, 'the sort is stopped')
  ref.set(pairKey('q', 'd'), { v: 5 })
  ref.take()
  assert.deepEqual(d.at('q', 'd').get(), { v: 5 }, 'the source stays usable')
})

test("two levels, T6, clauses 5 and 6: a take's effect writes a plain source in the next commit; a take carries the runtime's default origin", () => {
  const { ref, d, rt } = hooked({ p: { a: { v: 1 } } })
  const plain = $({}, { rows: 'grouped', runtime: rt })
  const order: string[] = []
  d.at('p').connect((_v: unknown, c: any) => {
    order.push(`take ${c.first}`)
    if (!c.first) plain.at('x', 'y').set(1)
  })
  plain.connect((_v: unknown, c: any) => order.push(`plain ${c.first}`))
  const origins: unknown[] = []
  d.connect((_v: unknown, c: any) => origins.push(c.origin))
  ref.take()
  ref.set(pairKey('p', 'b'), 2)
  ref.take()
  assert.deepEqual(order, ['take true', 'plain true', 'take false', 'plain false'])
  assert.equal(origins.at(-1), rt.defaultOrigin)
})

test('two levels, T6, clause 7: a link or a partition operator made inside a take starts settled, then every later commit once', () => {
  const { ref, d, hook } = hooked({ p: { a: { v: 1 } } })
  d.connect(() => {})
  ref.take()
  const got: unknown[] = []
  let made: any = null
  hook.after = () => {
    d.at('p').connect((v: unknown, c: any) => got.push([c.first, v === null ? null : c.diff.map((e: any) => e.key)]))
    made = d.at('p').filter(() => true)
  }
  ref.set(pairKey('p', 'b'), { v: 2 })
  ref.take()
  assert.deepEqual(got, [[true, ['a', 'b']]], 'its first call at the commit, from the settled rows')
  assert.deepEqual(made.get(), { a: { v: 1 }, b: { v: 2 } })
  const later: unknown[] = []
  made.connect((_v: unknown, c: any) => later.push(c.diff.map((e: any) => [e.op, e.key])))
  ref.set(pairKey('p', 'c'), { v: 3 })
  ref.take()
  assert.deepEqual(got.at(-1), [false, ['c']])
  assert.deepEqual(later.at(-1), [['add', 'c']])
})

test('two levels, T6: a partition node made from a plain source of the same rows and a backed one agree; both are dropped by their last view', () => {
  const b = new RefBacking({ pairs: true, rows: { p: { a: 1, b: 2 }, q: { a: 3 } } })
  const d = backed(b, { rows: 'grouped', runtime: new Runtime() })
  const v1 = d.at('p').map((x: number) => x * 10)
  const v2 = d.at('p').length()
  assert.deepEqual(v1.get(), { a: 10, b: 20 })
  assert.equal(v2.get(), 2)
  assert.equal((d[node] as BackedSource<any>).partNodes?.size, 1, 'one node for both')
  v1.dispose()
  v2.dispose()
  assert.equal((d[node] as BackedSource<any>).partNodes, null)
})

test("two levels, the review's fixes: a broken source keeps no partition node, and its partitions' views are taken off them", () => {
  const ref = new RefBacking({ pairs: true, rows: { p: { a: { v: 1 }, b: { v: 2 } }, q: { a: { v: 2 } } } })
  let armed = false
  // a backing whose reads fail once armed: the take's commit breaks the source
  const failing = new Proxy(ref, {
    get: (o: any, k) => {
      if (k === 'read' || k === 'find')
        return (...a: unknown[]) => {
          if (armed) throw new Error('disk gone')
          return o[k](...a)
        }
      const v = o[k]
      return typeof v === 'function' ? v.bind(o) : v
    },
  })
  const rt = new Runtime()
  const d = backed(failing, { rows: 'grouped', runtime: rt })
  const src = d[node] as BackedSource<any>
  const fp = d.at('p').filter((r: any) => r.v > 0)
  const az = d.at('p').az('v')
  const fq = d.at('q').filter((r: any) => r.v > 0)
  fp.connect(() => {})
  ref.take()
  const parts = [fp, az, fq].map((v) => v[node].parents[0] as PartNode<any>)
  for (const pn of parts) assert.ok(pn instanceof PartNode)
  assert.equal(src.partNodes?.size, 2)
  ref.set(pairKey('p', 'c'), { v: 3 })
  armed = true
  assert.throws(() => ref.take(), /backed source\(s\) broke/)
  armed = false
  assert.equal(src.partNodes ?? null, null, 'the source keeps no partition node')
  for (const pn of parts) assert.deepEqual(pn.children, [], "a partition node's views are taken off it")
  for (const v of [fp, az, fq]) assert.throws(() => v.get(), /is broken/)
  assert.throws(() => d.at('p').filter(() => true), /is broken/)
})
