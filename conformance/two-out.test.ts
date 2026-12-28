// conformance/two-out.test.ts — what goes out of a source of rows in two
// levels, and what comes in (data 5, D3's T5; STATUS.md, "fero's slice 4,
// part 2: sources in two levels, T5 to T9").
//
// A seeded run writes at every level (between commits and inside batches)
// with v2 records, objects kept set, and links made at the start and inside
// a batch, at the root of the source, of a view over every row (unordered,
// and ordered: its records by place), at partitions of both, at the root of
// a view inside one partition, at rows and below. After every step:
// - each root's records, replayed with ingest() into a fresh source of two
//   levels (an ordered view's into an array-born source of one level),
//   read as the root reads (get());
// - each partition's, and a view inside one partition's, replayed with
//   ingest() into a source of one level, read as it reads ({} for none);
// - each row's, applied as v2's relative records, read as it reads;
// - each object kept set reads as get() at its lens.
// Then: the lane and ingest() at two levels against the lens's writes on a
// twin (every read and every version equal after every step); each
// record's refusal its own; rowOf() and versionOf() by their forms;
// exportContract() as at the base; the DOM's bindings and list().

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { $, HOT, backed, el, exportContract, ingest, lane, list, node, render, rowOf, text, versionOf } from '../api/index.ts'
import { GroupedSource } from '../kernel/grouped.ts'
import { Runtime } from '../kernel/runtime.ts'
import { installMockDom } from '../render/mock-dom.ts'
import { RefBacking } from './backing-ref.ts'
import { Rand } from './value-kit.ts'
import { opOf as opIn, onFamily, put, type Op } from './two-kit.ts'

const dom = installMockDom() // must precede any render() call

const PARTS = ['a', 'a/b', '\0', '__proto__', '7']
const ROWS = ['c', 'b/c', '\0b', '__proto__', '7', '']

// rows are objects, so a column orders them (a write below a row writes a
// number at ['a'], ['b', 'c'] or ['b'])
function rowValue(rand: Rand): unknown {
  return rand.chance(0.3) ? { a: rand.int(5) } : { a: rand.int(5), b: { c: rand.int(3) } }
}
const opOf = (rand: Rand): Op => {
  const op = opIn(rand, PARTS, ROWS, rowValue)
  return op.k === 'ver' && op.path.length > 0 ? { ...op, v: rand.int(5) } : op
}

const keep = (row: any): boolean => row !== null && typeof row === 'object' && row.a !== 3

// a partition's value read twice holds the same rows: the same keys, each
// row the same object (a row written whole is a change, as at one level)
function sameRows(a: any, b: any): boolean {
  if (a === undefined || b === undefined) return a === b
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every((k) => Object.hasOwn(b, k) && Object.is(a[k], b[k]))
}

// v2's relative records (a row's, a path's) applied to a value
function setIn(v: any, key: readonly string[], x: unknown): any {
  if (key.length === 0) return x
  const o = v !== null && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {}
  Object.defineProperty(o, key[0], { value: setIn(o[key[0]], key.slice(1), x), writable: true, enumerable: true, configurable: true })
  return o
}
function delIn(v: any, key: readonly string[]): any {
  if (v === null || typeof v !== 'object') return v
  const o = { ...v }
  if (key.length === 1) delete o[key[0]]
  else if (Object.hasOwn(o, key[0])) o[key[0]] = delIn(o[key[0]], key.slice(1))
  return o
}
function applyRel(h: { v: unknown }, r: any): void {
  if (r.type === 'update') h.v = setIn(h.v, r.key, r.value)
  else if (r.type === 'remove') h.v = r.key.length === 0 ? undefined : delIn(h.v, r.key)
  else throw new Error(`a relative record of type ${r.type}`)
}

// records replayed with ingest(), every one taken
function replay(fresh: any, recs: any[], name: string): void {
  const said: string[] = []
  ingest(fresh, recs, { onReject: (r) => said.push(`record ${r.index} ${JSON.stringify(recs[r.index])}: ${(r.error as Error).message}`) })
  assert.deepEqual(said, [], `${name}: every record replays`)
}

interface Out {
  name: string
  recs: any[]
  read: () => unknown
  replay: () => unknown // the records so far, replayed
}

test('two levels, T5: records, objects kept set and links at every level, seeded, replayed against get()', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rand = new Rand(seed * 7919)
    const rt = new Runtime()
    const v: Record<string, Record<string, unknown>> = {}
    for (const p of PARTS) if (rand.chance(0.6)) for (const r of ROWS) if (rand.chance(0.5)) {
          if (!Object.hasOwn(v, p)) put(v, p, {})
          put(v[p], r, rowValue(rand))
        }
    const d = $(v, { rows: 'grouped', runtime: rt })
    const src = d[node] as GroupedSource<any>
    const at = (p: string, r?: string) => (r === undefined ? d.at(p) : d.at(p, r))
    const f = d.filter(keep)
    const o = d.az('a')
    const outs: Out[] = []
    const props: { name: string; obj: Record<string, unknown>; read: () => unknown }[] = []
    // records at a root replayed into a fresh source of two levels
    const twoRoot = (name: string, lens: any): void => {
      const recs: any[] = []
      lens.connect(recs)
      outs.push({
        name,
        recs,
        read: () => lens.get(),
        replay: () => {
          const fresh = $({}, { rows: 'grouped', runtime: new Runtime() })
          replay(fresh, recs, name)
          return fresh.get()
        },
      })
    }
    // a partition's records (or a view inside one partition's) into a source of one level
    const oneLevel = (name: string, lens: any): void => {
      const recs: any[] = []
      lens.connect(recs)
      outs.push({
        name,
        recs,
        read: () => lens.get() ?? {},
        replay: () => {
          const fresh = $({}, { runtime: new Runtime() })
          replay(fresh, recs, name)
          return fresh.get()
        },
      })
    }
    const ordered = (name: string, lens: any): void => {
      const recs: any[] = []
      lens.connect(recs)
      outs.push({
        name,
        recs,
        read: () => lens.get(),
        replay: () => {
          const fresh = $([], { runtime: new Runtime() })
          replay(fresh, recs, name)
          return fresh.get()
        },
      })
    }
    const relative = (name: string, lens: any): void => {
      const recs: any[] = []
      lens.connect(recs)
      outs.push({
        name,
        recs,
        read: () => lens.get(),
        replay: () => {
          const h = { v: undefined as unknown }
          for (const r of recs) applyRel(h, r)
          return h.v
        },
      })
    }
    // a link at a partition: called at once, then exactly in each commit
    // that changes the value at its lens (a move alone does not)
    const counted: { name: string; lens: any; calls: number; seen: number; last: unknown; started: boolean; firsts: boolean[] }[] = []
    const count = (name: string, lens: any): void => {
      const x = { name, lens, calls: 0, seen: 0, last: undefined as unknown, started: false, firsts: [] as boolean[] }
      lens.connect((v: unknown, c: any) => {
        x.calls++
        x.firsts.push(c.first)
        assert.equal(v, lens, `${name}: the value handed is the lens`)
        assert.equal(c.order, undefined, `${name}: a partition's link has no order`)
        for (const e of c.diff) x.firsts.length > 0 && assert.equal(typeof e.partition, 'string')
      })
      counted.push(x)
    }
    const kept = (name: string, lens: any): void => {
      const obj: Record<string, unknown> = {}
      lens.connect(obj, 'x')
      props.push({ name, obj, read: () => lens.get() })
    }
    const make = (tag: string): void => {
      twoRoot(`${tag} source`, d)
      twoRoot(`${tag} filter`, f)
      ordered(`${tag} az('a')`, o)
      for (const p of PARTS) {
        oneLevel(`${tag} d.at(${JSON.stringify(p)})`, d.at(p))
        oneLevel(`${tag} f.at(${JSON.stringify(p)})`, f.at(p))
      }
      for (const p of PARTS) oneLevel(`${tag} o.at(${JSON.stringify(p)})`, o.at(p))
      for (const p of PARTS) for (const [w, v] of [['d', d], ['f', f], ['o', o]] as const) count(`${tag} ${w}.at(${JSON.stringify(p)})`, v.at(p))
      const p = rand.pick(PARTS)
      oneLevel(`${tag} d.at(${JSON.stringify(p)}).filter`, d.at(p).filter(keep))
      ordered(`${tag} d.at(${JSON.stringify(p)}).az('a')`, d.at(p).az('a'))
      for (let i = 0; i < 3; i++) {
        const pp = rand.pick(PARTS)
        const r = rand.pick(ROWS)
        relative(`${tag} d.at(${JSON.stringify(pp)}, ${JSON.stringify(r)})`, d.at(pp, r))
        relative(`${tag} d.at(${JSON.stringify(pp)}, ${JSON.stringify(r)}, 'b')`, d.at(pp, r, 'b'))
        relative(`${tag} f.at(${JSON.stringify(pp)}, ${JSON.stringify(r)})`, f.at(pp, r))
        relative(`${tag} d.at(${JSON.stringify(pp)}).filter.at(${JSON.stringify(r)})`, d.at(pp).filter(keep).at(r))
        kept(`${tag} prop d.at(${JSON.stringify(pp)})`, d.at(pp))
        kept(`${tag} prop f.at(${JSON.stringify(pp)})`, f.at(pp))
        kept(`${tag} prop o.at(${JSON.stringify(pp)})`, o.at(pp))
        kept(`${tag} prop d.at(${JSON.stringify(pp)}, ${JSON.stringify(r)}, 'a')`, d.at(pp, r, 'a'))
      }
      kept(`${tag} prop source`, d)
      kept(`${tag} prop filter`, f)
    }
    make('first')
    const check = (where: string): void => {
      for (const x of outs) assert.deepEqual(x.replay(), x.read(), `seed ${seed}, ${where}: ${x.name}'s records`)
      for (const x of props) assert.deepEqual(x.obj.x, x.read(), `seed ${seed}, ${where}: ${x.name}`)
      for (const x of counted) {
        const now = x.lens.get()
        if (!x.started) {
          assert.equal(x.calls, 1, `seed ${seed}, ${where}: ${x.name} called once as it is made`)
          assert.deepEqual(x.firsts, [true])
          x.started = true
        } else {
          const same = sameRows(now, x.last)
          assert.equal(x.calls - x.seen, same ? 0 : 1, `seed ${seed}, ${where}: ${x.name} called exactly when its value changed`)
        }
        x.seen = x.calls
        x.last = now
      }
    }
    check('at the start')
    for (let step = 0; step < 30; step++) {
      if (step === 12)
        rt.batch(() => {
          onFamily(at, src, opOf(rand))
          make('in a batch') // their first state is the batch's commit
          onFamily(at, src, opOf(rand))
        })
      else if (rand.chance(0.3))
        rt.batch(() => {
          for (let i = 1 + rand.int(4); i > 0; i--) onFamily(at, src, opOf(rand))
        })
      else onFamily(at, src, opOf(rand))
      check(`step ${step}`)
    }
  }
})

test('two levels, T5: an unordered root opens with get() and gives one record a delta, one step down', () => {
  const d = $({ p: { a: { v: 1 }, b: { v: 2 } } }, { rows: 'grouped', runtime: new Runtime() })
  const recs: any[] = []
  d.connect(recs)
  const part: any[] = []
  d.at('q').connect(part)
  const rt = d[node].runtime as Runtime
  rt.batch(() => {
    d.at('q', 'x').set({ v: 3 })
    d.at('p', 'a', 'v').set(9)
    d.at('p', 'b').remove()
  })
  d.at('q', 'x', 'v').remove()
  assert.deepEqual(recs, [
    { type: 'update', key: [], value: { p: { a: { v: 1 }, b: { v: 2 } } } },
    { type: 'update', key: ['p', 'a', 'v'], value: 9 },
    { type: 'remove', key: ['p', 'b'], value: { v: 2 } },
    { type: 'insert', key: ['q'], value: { v: 3 }, at: 'x' },
    { type: 'remove', key: ['q', 'x', 'v'], value: 3 },
  ])
  assert.deepEqual(part, [
    { type: 'update', key: [], value: undefined },
    { type: 'insert', key: [], value: { v: 3 }, at: 'x' },
    { type: 'remove', key: ['x', 'v'], value: 3 },
  ])
  // { initial: false } leaves the first record out
  const later: any[] = []
  d.connect(later, { initial: false })
  d.at('p', 'a').remove()
  assert.deepEqual(later, [{ type: 'remove', key: ['p', 'a'], value: { v: 9 } }])
})

// ── the lane and ingest() at two levels ─────────────────────────────────────

type Rec = { type: any; key: (string | number)[]; value?: unknown; at?: string | number }

// a lens write as records: the lane's tags (hot) or v2's types
function recordsOf(op: Op, hot: boolean, rand: Rand): { recs: Rec[]; ver?: number } {
  const U = hot ? HOT.update : 'update'
  const I = hot ? HOT.insert : 'insert'
  const R = hot ? HOT.remove : 'remove'
  // a step that is digits goes as a number now and then: its text is the key
  const s = (x: string): string | number => (/^[1-9]\d*$/.test(x) && rand.chance(0.5) ? Number(x) : x)
  switch (op.k) {
    case 'row':
      return { recs: [rand.chance(0.5) ? { type: U, key: [s(op.p), s(op.r)], value: op.v } : { type: I, key: [s(op.p)], value: op.v, at: s(op.r) }] }
    case 'path':
      return { recs: [{ type: U, key: [s(op.p), s(op.r), ...op.path], value: op.v }] }
    case 'rmrow':
      return { recs: [{ type: R, key: [s(op.p), s(op.r)] }] }
    case 'rmpath':
      return { recs: [{ type: R, key: [s(op.p), s(op.r), ...op.path] }] }
    case 'setpart':
      return { recs: [{ type: R, key: [s(op.p)] }, ...Object.keys(op.rows).map((r) => ({ type: I, key: [s(op.p), s(r)], value: op.rows[r] }))] }
    case 'rmpart':
      return { recs: [{ type: R, key: [s(op.p)] }] }
    case 'patch':
      return { recs: op.pairs.map(([r, v]) => ({ type: I, key: [s(op.p)], value: v, at: s(r) })) }
    case 'ver':
      return { recs: [{ type: U, key: [s(op.p), s(op.r), ...op.path], value: op.v }], ver: op.ver }
    case 'verrm':
      return { recs: [{ type: R, key: [s(op.p), s(op.r)] }], ver: op.ver }
  }
}

test('two levels, T5: the lane and ingest() write as the lens does, versions beside the lane, seeded twins', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rand = new Rand(seed * 104729)
    const rt = new Runtime()
    const A = $({}, { rows: 'grouped', runtime: rt }) // the lens's writes
    const B = $({}, { rows: 'grouped', runtime: rt }) // the lane's
    const C = $({}, { rows: 'grouped', runtime: rt }) // ingest()'s
    const srcA = A[node] as GroupedSource<any>
    const said: unknown[] = []
    const go = lane(B, { onReject: (r) => said.push(r.error) })
    const at = (p: string, r?: string) => (r === undefined ? A.at(p) : A.at(p, r))
    const out: { a: any[]; b: any[]; c: any[] } = { a: [], b: [], c: [] }
    A.connect((_v: unknown, c: any) => out.a.push(...c.diff.map((e: any) => [e.partition, e.key, e.op, e.version])))
    B.connect((_v: unknown, c: any) => out.b.push(...c.diff.map((e: any) => [e.partition, e.key, e.op, e.version])))
    for (let step = 0; step < 60; step++) {
      const op = opOf(rand)
      // a partition's remove with a version: each of its rows removed with it
      // (on the lens's twin through the source, in one batch)
      const partVer = op.k === 'rmpart' && rand.chance(0.5) ? 10_000 + step : undefined
      if (partVer !== undefined) rt.batch(() => {
        for (const k of [...(srcA.keysOf(op.p) ?? [])]) srcA.remove(k, undefined, partVer)
      })
      // a write the lens refuses (a path under a value that is not an
      // object) is left out of the twins: the lane's refusal is its record's
      else if (onFamily(at, srcA, op)) continue
      const made = recordsOf(op, true, rand)
      const recs = made.recs
      const ver = partVer ?? made.ver
      const versions = ver === undefined ? undefined : recs.map(() => ver)
      // a version rides only a write at a row (the lens writes it through the
      // source); a whole partition's records carry none
      const rep = go(recs as any, versions)
      assert.equal(rep.rejected, 0, `seed ${seed}, step ${step}: the lane took ${JSON.stringify(recs)}: ${said.map(String)}`)
      const rep2 = ingest(C, recordsOf(op, false, rand).recs as any)
      assert.equal(rep2.rejected, 0, `seed ${seed}, step ${step}: ingest() took the v2 records`)
      assert.deepEqual(B.get(), A.get(), `seed ${seed}, step ${step}: the lane's twin reads as the lens's`)
      assert.deepEqual(C.get(), A.get(), `seed ${seed}, step ${step}: ingest()'s twin reads as the lens's`)
      for (const p of PARTS)
        for (const r of ROWS) {
          assert.equal(versionOf(B, p, r), versionOf(A, p, r), `seed ${seed}, step ${step}: the version of [${JSON.stringify(p)}, ${JSON.stringify(r)}]`)
          assert.equal(versionOf(B.at(p), r), versionOf(A, p, r))
        }
    }
    // the versions each commit's diff gave are the same
    const vers = (xs: any[]) => xs.filter((x) => x[3] !== undefined).map((x) => JSON.stringify(x))
    assert.deepEqual(new Set(vers(out.b)), new Set(vers(out.a)), `seed ${seed}: the versions the diffs gave`)
  }
})

test("two levels, T5: ingest() and the lane refuse a record that does not name a row's place, that record alone", () => {
  const rt = new Runtime()
  const d = $({ p: { a: { v: 1 } } }, { rows: 'grouped', runtime: rt })
  const rejects: { index: number; error: unknown }[] = []
  const onReject = (r: { index: number; error: unknown }) => rejects.push(r)
  const rep = ingest(
    d,
    [
      { type: 'update', key: ['p'], value: { a: 2 } },
      { type: 'remove', key: [] },
      { type: 'move', from: 0, to: 1 },
      { t: 'add', k: 'x', v: 1 },
      { type: 'update', key: ['p', {}], value: 1 },
      { type: 'insert', key: ['p'], value: 1 },
      { type: 'insert', key: ['p', 'b', 'c'], value: 1 },
      { type: 'update', key: ['p', 'b'], value: { v: 2 } }, // a good one between
      { type: 'update', key: [], value: [] },
    ] as any,
    { onReject },
  )
  assert.deepEqual(rep, { applied: 1, rejected: 8 })
  const said = rejects.map((r) => (r.error as Error).message)
  assert.match(said[0], /ingest\(\) update at a partition \[p\] over rows in two levels — write its rows as row records/)
  assert.match(said[1], /ingest\(\) remove at \[\] over rows in two levels — remove a partition \(\[p\]\) or a row \(\[p, r\]\)/)
  assert.match(said[2], /ingest\(\) move over rows in two levels — it has no order of its own/)
  assert.match(said[3], /ingest\(\) of a native wire record over rows in two levels — a wire record names one key a row, and a row here has two \(its partition and its key\): write v2 records \(\{ type, key: \[p, r, \.\.\.path\], value \}\) or use lane\(\)/)
  assert.match(said[4], /ingest\(\) over rows in two levels takes each step of a key as text or a finite number \(got object\)/)
  assert.match(said[5], /ingest\(\) insert at a partition \[p\] over rows in two levels names its row's key in at/)
  assert.match(said[6], /ingest\(\) insert over rows in two levels names a partition with the row's key in at/)
  assert.match(said[7], /ingest\(\) whole-value update over rows in two levels carries \{ \[partition\]: \{ \[row\]: row \} \}/)
  assert.deepEqual(d.get(), { p: { a: { v: 1 }, b: { v: 2 } } })
  const go = lane(d, { onReject })
  rejects.length = 0
  const r2 = go([
    { type: HOT.update, key: ['p'], value: 1 },
    { type: HOT.update, key: [], value: 1 },
    { type: HOT.insert, key: ['p', 'b', 'c'], value: 1 },
    { type: HOT.update, key: ['p', NaN], value: 1 },
    { type: HOT.remove, key: ['p'] },
  ] as any)
  assert.deepEqual(r2, { applied: 1, rejected: 4 })
  assert.match((rejects[0].error as Error).message, /lane\(\) update at a partition \[p\] over rows in two levels — an update names a row/)
  assert.match((rejects[1].error as Error).message, /lane\(\) whole-source update \(key \[\]\)/)
  assert.match((rejects[2].error as Error).message, /lane\(\) insert over rows in two levels names a partition/)
  assert.match((rejects[3].error as Error).message, /lane\(\) over rows in two levels takes each step of a key as text or a finite number \(got number\)/)
  assert.deepEqual(d.get(), {}, 'a remove of [p] removes every row of p')
  // the lens's ingest() at the root is the same
  assert.deepEqual(d.ingest([{ type: 'insert', key: ['q'], value: 1, at: 'r' }]), { applied: 1, rejected: 0 })
  assert.deepEqual(d.get(), { q: { r: 1 } })
  // an update at [] is the whole value, applied as a diff: a row it does not
  // hold goes, a row it holds as before sends nothing
  const told: any[] = []
  d.connect((_v: unknown, c: any) => c.first || told.push(...c.diff.map((e: any) => [e.op, e.partition, e.key])))
  assert.deepEqual(ingest(d, [{ type: 'update', key: [], value: { q: { r: 1 }, x: { y: 2 } } }]), { applied: 1, rejected: 0 })
  assert.deepEqual(d.get(), { q: { r: 1 }, x: { y: 2 } })
  assert.deepEqual(ingest(d, [{ type: 'update', key: [], value: { x: { y: 3 } } }]), { applied: 1, rejected: 0 })
  assert.deepEqual(d.get(), { x: { y: 3 } })
  assert.deepEqual(told, [['add', 'x', 'y'], ['remove', 'q', 'r'], ['update', 'x', 'y']])
})

// ── rowOf() and versionOf() by their forms (P4 (a)) ─────────────────────────

test('two levels, T5: rowOf() and versionOf() take the pair at the root, the row key at a partition', () => {
  const rt = new Runtime()
  const d = $({ p: { a: { v: 1 }, b: { v: 2 } }, q: { a: { v: 3 } } }, { rows: 'grouped', runtime: rt })
  const src = d[node] as GroupedSource<any>
  const ver = lane(d)
  ver([{ type: HOT.update, key: ['p', 'a'], value: { v: 1 } }], [5])
  ver([{ type: HOT.update, key: ['q', 'a'], value: { v: 3 } }], [6])
  // the pair: a row of p is not q's of the same key
  assert.equal(rowOf(d, 'p', 'a'), d.at('p', 'a').get())
  assert.deepEqual(rowOf(d, 'p', 'a'), { v: 1 })
  assert.deepEqual(rowOf(d, 'q', 'a'), { v: 3 })
  assert.equal(rowOf(d, 'q', 'b'), undefined)
  assert.deepEqual(rowOf(d.at('q'), 'a'), { v: 3 })
  assert.deepEqual(rowOf(d[node], 'q', 'a'), { v: 3 })
  assert.ok(Object.isFrozen(rowOf(d, 'p', 'b')), 'handed out')
  const f = d.filter(() => true)
  assert.deepEqual(rowOf(f, 'q', 'a'), { v: 3 })
  assert.deepEqual(rowOf(f.at('p'), 'b'), { v: 2 })
  const inside = d.at('q').filter(() => true)
  assert.deepEqual(rowOf(inside, 'a'), { v: 3 })
  assert.equal(rowOf(inside, 'b'), undefined)
  assert.equal(rowOf(d, 7, 'a'), undefined, 'a finite number is its text')
  const forms = /rowOf\(d, p, r\) at the root of the source or of a view over every row, rowOf\(d\.at\(p\), r\) at a partition or at the root of a view inside one partition/
  assert.throws(() => rowOf(d, 'p'), forms)
  assert.throws(() => rowOf(d.at('p'), 'a', 'b'), forms)
  assert.throws(() => rowOf(d.at('p', 'a'), 'v'), forms)
  assert.throws(() => rowOf(inside, 'q', 'a'), forms)
  assert.throws(() => rowOf(d, 'p', {} as any), /rowOf\(\) over rows in two levels takes each key as text or a finite number \(got object\)/)
  assert.equal(versionOf(d, 'p', 'a'), 5)
  assert.equal(versionOf(d.at('q'), 'a'), 6)
  assert.equal(versionOf(d[node], 'q', 'a'), 6)
  assert.equal(versionOf(d, 'p', 'b'), undefined)
  const vforms = /versionOf\(d, p, r\) at the root of the source, or versionOf\(d\.at\(p\), r\) at a partition/
  assert.throws(() => versionOf(d, 'p'), /one key names a partition, which has none/)
  assert.throws(() => versionOf(d, 'p'), vforms)
  assert.throws(() => versionOf(d.at('p'), 'a', 'b'), vforms)
  assert.throws(() => versionOf(d.at('p', 'a'), 'v'), vforms)
  assert.throws(() => versionOf(f, 'p', 'a'), /an operator view keeps no version of its own/)
  assert.throws(() => src.versionOf('x'), /reads a row's version by its pair/)
})

test("two levels, the review's fixes: versionOf() at any lens of a view of two levels is refused in a view's words", () => {
  const rt = new Runtime()
  const d = $({ p: { a: { v: 1 } } }, { rows: 'grouped', runtime: rt })
  const b = backed(new RefBacking({ pairs: true, rows: { p: { a: { v: 1 } } } }), { rows: 'grouped', runtime: rt })
  const view = /^Error: data: versionOf\(\) target must be a source — pass the root lens of a \$\(\) or backed\(\) source, or a raw SourceNode \(an operator view keeps no version of its own\)$/
  for (const src of [d, b] as any[]) {
    const f = src.filter(() => true)
    const inside = src.at('p').filter(() => true)
    const g = src.group((r: any) => String(r.v))
    for (const [name, call] of [
      ['a view over every row, its root', () => versionOf(f, 'p', 'a')],
      ['a view over every row, its partition', () => versionOf(f.at('p'), 'a')],
      ['a view over every row, its row', () => versionOf(f.at('p', 'a'), 'v')],
      ['a view inside one partition, its root', () => versionOf(inside, 'a')],
      ['a view inside one partition, its row', () => versionOf(inside.at('a'), 'v')],
      ['a bucket view, its root', () => versionOf(g, '1')],
      ['a bucket view, its bucket', () => versionOf(g.at('1'), 'a')],
    ] as [string, () => unknown][])
      assert.throws(call, view, name)
  }
})

// ── exportContract() ────────────────────────────────────────────────────────

test('two levels, T5: exportContract() is the base\'s, with a source of two levels made before the read', () => {
  $({ p: { r: { v: 1 } } }, { rows: 'grouped' })
  const t = JSON.stringify(exportContract())
  // the text of its JSON at 91e0759, by its SHA-256 (2,150 characters)
  assert.equal(t.length, 2150)
  assert.equal(createHash('sha256').update(t).digest('hex'), '20711510350c3b4d63af8d632d5c22add8b0234bf23145a08d113286dfdb9000')
})

// ── the DOM ─────────────────────────────────────────────────────────────────

test("two levels, T5: a binding reads as get() at its lens; list() gives each row's partition", () => {
  const rt = new Runtime()
  const d = $({ p: { a: { v: 1, n: 'x' } }, q: { a: { v: 2, n: 'y' } } }, { rows: 'grouped', runtime: rt })
  const host = dom.document.createElement('host')
  const parts: unknown[] = []
  const h = render(host, [
    el('i', { id: 'row' }, text(d.at('p', 'a', 'v'))),
    el('i', { id: 'part' }, text(d.at('q'), (x: any) => JSON.stringify(x ?? null))),
    el('i', { id: 'root' }, text(d, (x: any) => Object.keys(x).join(','))),
    el(
      'ul',
      null,
      list(d.az('v'), (row: any, key: unknown, p?: string) => {
        parts.push(p)
        return el('li', null, `${p}/${key}:${row.v}`)
      }),
    ),
    el(
      'ol',
      null,
      list(d.at('q').az('v'), (row: any, key: unknown, p?: string) => el('li', null, `${p}/${key}:${row.v}`)),
    ),
  ])
  const byId = (id: string): any => findId(host, id)
  const li = (tag: string): string[] => findTag(host, tag).flatMap((x: any) => x.children.filter((c: any) => c.tag === 'li').map((c: any) => c.text))
  assert.equal(byId('row').text, '1')
  assert.equal(byId('part').text, '{"a":{"v":2,"n":"y"}}')
  assert.equal(byId('root').text, 'p,q')
  assert.deepEqual(li('ul'), ['p/a:1', 'q/a:2'], 'the same row key in two partitions: two rows')
  assert.deepEqual(li('ol'), ['q/a:2'])
  d.at('p', 'a', 'v').set(5)
  assert.equal(byId('row').text, '5')
  assert.equal(byId('part').text, '{"a":{"v":2,"n":"y"}}')
  assert.deepEqual(li('ul'), ['q/a:2', 'p/a:5'], 'moved by its order')
  d.at('q', 'b').set({ v: 0, n: 'z' })
  assert.equal(byId('part').text, '{"a":{"v":2,"n":"y"},"b":{"v":0,"n":"z"}}')
  assert.deepEqual(li('ul'), ['q/b:0', 'q/a:2', 'p/a:5'])
  assert.deepEqual(li('ol'), ['q/b:0', 'q/a:2'])
  d.at('q').remove()
  assert.equal(byId('part').text, 'null')
  assert.equal(byId('root').text, 'p')
  assert.deepEqual(li('ul'), ['p/a:5'])
  assert.deepEqual(li('ol'), [])
  assert.ok(parts.every((p) => p === 'p' || p === 'q'), 'rowFn is given each row partition')
  h.dispose()
  const unordered = /list\(\) over an unordered view of rows in two levels — it has no order of its own to show its rows in; order the view \(az or za, after any filter\)/
  assert.throws(() => render(host, list(d, () => el('li', null, ''))), unordered)
  assert.throws(() => render(host, list(d.filter(() => true), () => el('li', null, ''))), unordered)
  assert.throws(() => render(host, list(d.at('p').filter(() => true), () => el('li', null, ''))), unordered)
})

function findId(n: any, id: string): any {
  if (n.attrs?.id === id) return n
  for (const c of n.children ?? []) {
    const x = findId(c, id)
    if (x !== null) return x
  }
  return null
}

function findTag(n: any, tag: string): any[] {
  const out: any[] = []
  if (n.tag === tag) out.push(n)
  for (const c of n.children ?? []) out.push(...findTag(c, tag))
  return out
}

test("two levels, the review's fixes: a kept lens at or below a row writes its row and path each time, its keys escaped", () => {
  const rt = new Runtime()
  const p = 'a\u0000b'
  const r = '\u0000'
  const d: any = $({ [p]: { [r]: { n: 1, deep: { x: 1 } } }, a: { ['\u0000b\u0000']: { n: 9 } } }, { rows: 'grouped', runtime: rt })
  const leaf = d.at(p, r, 'n')
  const deep = d.at(p, r, 'deep', 'x')
  const whole = d.at(p, r)
  const seen: unknown[] = []
  d.connect((_v: unknown, c: any) => seen.push(c.diff.map((e: any) => [e.op, e.partition, e.key, e.path])))
  for (let i = 2; i < 5; i++) {
    leaf.set(i)
    deep.set(i * 10)
  }
  assert.deepEqual(d.get(), { [p]: { [r]: { n: 4, deep: { x: 40 } } }, a: { ['\u0000b\u0000']: { n: 9 } } }, 'the other pair, whose joined key would be the same unescaped, is untouched')
  whole.set({ n: 0 })
  assert.deepEqual(d.at(p, r).get(), { n: 0 })
  deep.set(1)
  assert.deepEqual(d.at(p, r).get(), { n: 0, deep: { x: 1 } }, 'the path below made again, as at a first write (clause 10)')
  assert.throws(() => leaf.set(1, 2), /set\(v\) takes one value \(got 2 arguments\)/)
  whole.remove()
  assert.throws(() => leaf.set(5), /is not live/)
  assert.deepEqual(seen.slice(1, 3), [[['update', p, r, ['n']]], [['update', p, r, ['deep', 'x']]]])
  // a view's kept lens is refused each time, in the same words
  const v = d.filter(() => true).at('a', '\u0000b\u0000', 'n')
  for (let i = 0; i < 2; i++) assert.throws(() => v.set(1), /operator views are read-only/)
})
