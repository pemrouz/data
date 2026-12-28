// conformance/two-parts.test.ts — a source of rows in two levels, T3: the
// partition nodes (STATUS.md, "fero's slice 4, part 2: sources in two
// levels", T2 to T4).
//
// An operator or a collection link at a partition lens runs over that
// partition's node (kernel/node.ts PartNode), made on first use and dropped
// with its last child or effect, handed only its partition's deltas. A
// seeded run makes every kind of view at a partition, views over those
// views and set operators over two of one partition, and links on them, at
// random points (between commits, inside a batch after a write above them,
// inside an effect), against the same view over M2's source of that
// partition (a source of one level a partition, on the same runtime); it
// writes at every level, disposes views (those below are cut off and keep
// their last state) and now and then the source itself. After every step,
// inside each batch and each effect:
// - each view reads as its twin over M2 (an output with no order of its
//   own as a set, and in text-key order on the family; an order by a
//   comparator that never ties exactly; an order by a column by its values,
//   its ties by text key on the family; limit and reverse, which follow
//   arrival order at one level, by text-key order);
// - each link was called as often as its twin, with the same rows in its
//   c (its order too where the order never ties), each entry naming the
//   partition;
// - a partition has a node exactly while a live view or link is on it, and
//   a commit outside a batch settles only the node of the partition it
//   touched (PartNode.settled, counted).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { $, ingest, node } from '../api/index.ts'
import { GroupedSource } from '../kernel/grouped.ts'
import { Runtime } from '../kernel/runtime.ts'
import { PartNode } from '../kernel/node.ts'
import { partEsc } from '../kernel/pairkey.ts'
import { Rand } from './value-kit.ts'
import { ROWS, cmp, put, opOf as opIn, onFamily, onM2, type Op } from './two-kit.ts'

const PARTS = ['a', 'a/b', '\0', '__proto__']

// Every row is unique by its content (an id a write), so a comparator over
// the whole row never ties: an order by it is one order on both sides.
let id = 0
function rowValue(rand: Rand): unknown {
  id++
  switch (rand.int(8)) {
    case 0:
      return 'x' + id
    case 1:
      return [id]
    case 2:
      return { id }
    default:
      return { a: rand.chance(0.1) ? undefined : rand.int(5), b: { c: rand.int(3) }, id }
  }
}
// (a value written below a row is a number, so a column orders by numbers
// and undefined only: a column of objects has no order of its own)
const opOf = (rand: Rand): Op => {
  const op = opIn(rand, PARTS, ROWS, rowValue)
  return op.k === 'ver' && op.path.length > 0 ? { ...op, v: rand.int(5) } : op
}

const idOf = (row: any): number => (typeof row === 'string' ? Number(row.slice(1)) : Array.isArray(row) ? row[0] : row?.id ?? -1)
const total = (x: any, y: any): number => idOf(x) - idOf(y)
// (an array row written below at 'a' holds it as a field, as the column reads it)
const aOf = (row: any): unknown => (row !== null && typeof row === 'object' ? row.a : undefined)

// How a view is compared with its twin.
type Kind = 'set' | 'total' | 'column' | 'byText' | 'scalar' | 'list'

interface Maker {
  name: string
  kind: Kind
  over: 'part' | 'any' // made over a partition lens only, or over any collection view of one
  make(base: any, partition: string, seen: Set<string>): any
}

// a function the family calls with (…, key, partition): it notes a call
// whose partition is not the view's
function noting(partition: string, seen: Set<string>, at: number): (p: unknown) => void {
  return (p) => {
    if (p !== undefined && p !== partition) seen.add(`a function was given partition ${JSON.stringify(p)} at ${JSON.stringify(partition)}`)
    void at
  }
}

const MAKERS: Maker[] = [
  {
    name: 'filter',
    kind: 'set',
    over: 'any',
    make: (b, p, seen) => {
      const note = noting(p, seen, 0)
      return b.filter((row: any, key: string, part: unknown) => {
        note(part)
        return (idOf(row) + key.length) % 3 !== 0
      })
    },
  },
  {
    name: 'map',
    kind: 'set',
    over: 'any',
    make: (b, p, seen) => {
      const note = noting(p, seen, 1)
      return b.map((row: any, key: string, part: unknown) => {
        note(part)
        return { key, id: idOf(row), a: aOf(row) ?? null }
      })
    },
  },
  { name: 'az(fn)', kind: 'total', over: 'any', make: (b) => b.az(total) },
  { name: 'za(fn, 3)', kind: 'total', over: 'any', make: (b) => b.za(total, 3) },
  { name: "az('a')", kind: 'column', over: 'any', make: (b) => b.az('a') },
  { name: "za('a')", kind: 'column', over: 'any', make: (b) => b.za('a') },
  { name: 'limit(2)', kind: 'byText', over: 'part', make: (b) => b.limit(2) },
  { name: 'reverse()', kind: 'byText', over: 'part', make: (b) => b.reverse() },
  { name: "between('a')", kind: 'set', over: 'any', make: (b) => b.between('a', [1, 3]) },
  { name: "sum('a')", kind: 'scalar', over: 'any', make: (b) => b.sum('a') },
  { name: "avg('a')", kind: 'scalar', over: 'any', make: (b) => b.avg('a') },
  { name: 'length()', kind: 'scalar', over: 'any', make: (b) => b.length() },
  { name: "max('a')", kind: 'scalar', over: 'any', make: (b) => b.max('a') },
  { name: "min('a')", kind: 'scalar', over: 'any', make: (b) => b.min('a') },
  { name: "median('a')", kind: 'scalar', over: 'any', make: (b) => b.median('a') },
  { name: 'some', kind: 'scalar', over: 'any', make: (b) => b.some((row: any) => aOf(row) === 4) },
  { name: 'every', kind: 'scalar', over: 'any', make: (b) => b.every((row: any) => typeof row === 'object') },
  {
    name: 'reduce',
    kind: 'scalar',
    over: 'any',
    make: (b, p, seen) => {
      const note = noting(p, seen, 2)
      return b.reduce((acc: number, row: any, _key: string, part: unknown) => {
        note(part)
        return acc + idOf(row)
      }, 0)
    },
  },
  { name: 'to', kind: 'scalar', over: 'any', make: (b) => b.to((v: unknown) => v) },
  {
    name: 'group',
    kind: 'set',
    over: 'any',
    make: (b, p, seen) => {
      const note = noting(p, seen, 3)
      return b.group((row: any, _key: string, part: unknown) => {
        note(part)
        return 'g' + (idOf(row) % 3)
      })
    },
  },
  { name: 'distinct', kind: 'list', over: 'any', make: (b) => b.distinct((row: any) => aOf(row) ?? null) },
  { name: 'keys()', kind: 'list', over: 'any', make: (b) => b.keys() },
  { name: 'values()', kind: 'list', over: 'any', make: (b) => b.values() },
]

const SETOPS = ['union', 'intersect', 'except'] as const

interface View {
  p: string
  name: string
  kind: Kind
  fam: any
  m2: any
  base: boolean // made over the partition lens itself
  over: View | null
  m2src: any // M2's source of the partition
}

interface LinkPair {
  p: string
  what: string
  famCalls: unknown[]
  m2Calls: unknown[]
  fam: any
  m2: any
  live: boolean
  partLevel: boolean // a collection link on the partition lens itself
  m2view?: any // a link at a partition: the view of M2's source its twin is on
  ordered: boolean // its c.order compared
  bornGone?: boolean // made on a disposed source: no reader is filed
}

// a collection link's c, made comparable: each entry's partition checked
// against the link's partition, the entries sorted by key; the order when
// it is compared
// (a bucket view keys its rows by bucket, a level of its own: an entry's
// partition is its key there, as at one level)
function cOf(c: any, p: string, family: boolean, ordered: boolean, problems: string[], buckets = false): unknown {
  if (c.diff === undefined) return { first: c.first }
  const es = c.diff.map((e: any) => {
    if (family && buckets && e.partition !== e.key) problems.push(`a bucket's entry whose partition is not its key`)
    else if (family && !buckets && e.partition !== p) problems.push(`an entry of partition ${JSON.stringify(e.partition)} in a link at ${JSON.stringify(p)}`)
    if (!family && e.partition !== e.key) problems.push('a one-level entry whose partition is not its key')
    const o: Record<string, unknown> = { op: e.op, key: e.key }
    if (e.op !== 'remove') o.row = e.row
    if (e.op !== 'add') o.prev = e.prev
    if (e.op === 'update') o.path = [...e.path]
    o.version = e.version
    return o
  })
  es.sort((x: any, y: any) => cmp(String(x.key), String(y.key)))
  const order = ordered && c.order !== undefined ? c.order.map((o: any) => ({ ...o, partition: undefined })) : undefined
  return { first: c.first, diff: es, order }
}

class World {
  readonly rt = new Runtime()
  readonly rand: Rand
  readonly d: any
  readonly src: GroupedSource<any>
  readonly m2 = new Map<string, any>()
  readonly views: View[] = []
  readonly links: LinkPair[] = []
  readonly problems: string[] = []
  readonly seen = new Set<string>()
  readonly trig: any
  effect: (() => void) | null = null
  famCommits = 0
  sourceGone = false

  constructor(rand: Rand) {
    this.rand = rand
    const v: Record<string, Record<string, unknown>> = {}
    for (const p of PARTS) {
      const rows: Record<string, unknown> = {}
      for (let i = rand.int(5); i > 0; i--) put(rows, rand.pick(ROWS), rowValue(rand))
      put(v, p, rows)
    }
    this.d = $(structuredClone(v), { rows: 'grouped', runtime: this.rt })
    this.src = this.d[node]
    for (const p of PARTS) this.m2.set(p, $(structuredClone(v[p]), { runtime: this.rt }))
    this.d.connect(() => this.famCommits++)
    this.trig = $({ n: 0 }, { runtime: this.rt })
    this.trig.at('n').connect(() => {
      const fn = this.effect
      this.effect = null
      if (fn !== null) fn()
    })
  }

  apply(op: Op): void {
    const a = onFamily((p, r) => (r === undefined ? this.d.at(p) : this.d.at(p, r)), this.src, op)
    const b = onM2(this.m2.get(op.p), this.rt, op)
    assert.equal(a, b, `the family and M2 threw apart on ${JSON.stringify(op)}`)
  }

  // a view made at a random partition, over its lens or over a view of it
  makeView(): void {
    const rand = this.rand
    const p = rand.pick(PARTS)
    // (a bucket view's keys are its buckets, a level of its own: no view of
    // the family is made over it, and no set operator takes it with one)
    const mine = this.views.filter((x) => x.p === p && (x.kind === 'set' || x.kind === 'total' || x.kind === 'column') && !x.name.includes('group'))
    if (mine.length >= 2 && rand.chance(0.15)) {
      const [x, y] = [rand.pick(mine), rand.pick(mine)]
      const op = rand.pick(SETOPS)
      const fam = x.fam[op](y.fam)
      const m2 = x.m2[op](y.m2)
      this.views.push({ p, name: `${op}(${x.name}, ${y.name})`, kind: 'set', fam, m2, base: false, over: x, m2src: this.m2.get(p) })
      return
    }
    const over = mine.length > 0 && rand.chance(0.4) ? rand.pick(mine) : null
    const can = MAKERS.filter((m) => over === null || m.over === 'any')
    const m = rand.pick(can)
    const fam = m.make(over === null ? this.d.at(p) : over.fam, p, this.seen)
    const m2 = m.make(over === null ? this.m2.get(p) : over.m2, p, new Set())
    // to() over a view ordered by a column follows its ties: compared as a set
    const kind: Kind = m.name === 'to' && over?.kind === 'column' ? 'list' : m.kind
    this.views.push({ p, name: over === null ? m.name : `${over.name}.${m.name}`, kind, fam, m2, base: over === null, over, m2src: this.m2.get(p) })
  }

  // a link on a view, at a row of a view, or at the partition lens itself
  makeLink(): void {
    const rand = this.rand
    const x = rand.chance(0.3) ? null : this.views.length > 0 ? rand.pick(this.views) : null
    const p = x === null ? rand.pick(PARTS) : x.p
    const lp: LinkPair = { p, what: '', famCalls: [], m2Calls: [], fam: null, m2: null, live: true, partLevel: false, ordered: false }
    const probs = this.problems
    if (x === null) {
      if (rand.chance(0.5)) {
        lp.what = `a link at partition ${JSON.stringify(p)}`
        lp.partLevel = true
        lp.bornGone = this.sourceGone // made on a disposed source: called once, never filed
        lp.fam = this.d.at(p).connect((_v: unknown, c: any) => lp.famCalls.push(cOf(c, p, true, false, probs)))
        // its twin: a link on a view of M2's source that passes every row,
        // as the partition's node is a view of its partition's rows. (So a
        // link at a partition of a disposed source is a link on a view cut
        // off as it is made: called at once, with no versions, and never
        // again, where a link on a disposed source's root at one level is
        // still called, a source taking writes after its dispose.)
        lp.m2view = this.m2.get(p).filter(() => true)
        lp.m2 = lp.m2view.connect((_v: unknown, c: any) => lp.m2Calls.push(cOf(c, p, false, false, probs)))
      } else {
        const r = rand.pick(ROWS)
        lp.what = `a link at ${JSON.stringify([p, r, 'a'])}`
        lp.fam = this.d.at(p, r, 'a').connect((v: unknown, c: any) => lp.famCalls.push([v, c.first, c.diff[0]?.partition === p || c.diff.length === 0]))
        lp.m2 = this.m2.get(p).at(r, 'a').connect((v: unknown, c: any) => lp.m2Calls.push([v, c.first, true]))
      }
    } else if (x.kind === 'scalar') {
      lp.what = `a link on ${x.name}`
      lp.fam = x.fam.connect((v: unknown) => lp.famCalls.push(v))
      lp.m2 = x.m2.connect((v: unknown) => lp.m2Calls.push(v))
    } else if (x.kind === 'set' || x.kind === 'total' || x.kind === 'column') {
      const ordered = x.kind === 'total'
      if (rand.chance(0.3)) {
        const r = rand.pick(ROWS)
        lp.what = `a link at ${JSON.stringify(r)} of ${x.name}`
        lp.fam = x.fam.at(r).connect((v: unknown, c: any) => lp.famCalls.push([v, c.first, c.diff.length === 0 || c.diff[0].partition === p]))
        lp.m2 = x.m2.at(r).connect((v: unknown, c: any) => lp.m2Calls.push([v, c.first, true]))
      } else {
        lp.what = `a link on ${x.name}`
        lp.ordered = ordered
        const buckets = x.name.endsWith('group')
        lp.fam = x.fam.connect((_v: unknown, c: any) => lp.famCalls.push(cOf(c, p, true, ordered, probs, buckets)))
        lp.m2 = x.m2.connect((_v: unknown, c: any) => lp.m2Calls.push(cOf(c, p, false, ordered, probs)))
      }
    } else return
    this.links.push(lp)
  }

  dispose(): void {
    const rand = this.rand
    if (this.links.length > 0 && rand.chance(0.4)) {
      const l = rand.pick(this.links)
      l.fam.disconnect()
      l.m2.disconnect()
      l.m2view?.dispose()
      l.live = false
      return
    }
    if (this.views.length === 0) return
    const x = rand.pick(this.views)
    x.fam.dispose()
    x.m2.dispose()
  }

  disposeSource(): void {
    this.d.dispose()
    for (const m of this.m2.values()) m.dispose()
    this.sourceGone = true
  }

  // a view's node is live while its twin's is (M2's tells: disposed, or cut
  // off and held)
  static live(lens: any): boolean {
    const n = lens[node]
    return !n.disposed && !n.held
  }

  check(where: string): void {
    assert.deepEqual(this.problems, [], `${where}: the links' entries`)
    assert.deepEqual([...this.seen], [], `${where}: the functions' partition`)
    for (const v of this.views) {
      const at = `${where}: ${v.name} at ${JSON.stringify(v.p)}`
      assert.equal(World.live(v.fam), World.live(v.m2), `${at}: live as its twin`)
      checkView(v, at)
    }
    for (const l of this.links) assert.deepStrictEqual(l.famCalls, l.m2Calls, `${where}: ${l.what}: its calls`)
    // a partition has a node exactly while a live view over its lens is on
    // it; a link at the partition makes none: it is a reader in the
    // source's path index, filed while it lives (inside a batch a link made
    // there is filed at the commit, where it attaches)
    const inBatch = this.rt.midBatch
    for (const p of PARTS) {
      const want = !this.sourceGone && this.views.some((v) => v.p === p && v.base && World.live(v.m2))
      const has = this.src.partNodes?.has(partEsc(p)) === true
      assert.equal(has, want, `${where}: partition ${JSON.stringify(p)} has a node (${has}) exactly while a view reads it (${want})`)
      if (inBatch) continue
      const readers = this.links.filter((l) => l.p === p && l.partLevel && l.live && !l.bornGone).length
      const filed = this.src.paths?.partReaders(p) ?? 0
      assert.equal(filed, this.sourceGone ? 0 : readers, `${where}: partition ${JSON.stringify(p)}'s readers in the source's index`)
    }
  }
}

function rowsOf(lens: any): [string, unknown][] {
  const out: [string, unknown][] = []
  lens.each((k: string, row: unknown) => out.push([String(k), row]))
  return out
}

function checkView(v: View, at: string): void {
  const fam = v.fam
  const m2 = v.m2
  switch (v.kind) {
    case 'scalar':
      assert.deepStrictEqual(fam.get(), m2.get(), at)
      return
    case 'set': {
      assert.deepStrictEqual(fam.get(), m2.get(), at)
      const rs = rowsOf(fam)
      const keys = rs.map((x) => x[0])
      assert.deepStrictEqual(keys, [...keys].sort(cmp), `${at}: its rows in text-key order`)
      assert.equal(fam.rowCount(), m2.rowCount(), `${at}: rowCount()`)
      return
    }
    case 'total':
      assert.deepStrictEqual(fam.get(), m2.get(), at)
      assert.deepStrictEqual(rowsOf(fam), rowsOf(m2), `${at}: each()`)
      return
    case 'column': {
      const f = rowsOf(fam)
      const g = rowsOf(m2)
      assert.deepStrictEqual(f.map((x) => aOf(x[1])), g.map((x) => aOf(x[1])), `${at}: the column's values in order`)
      assert.deepStrictEqual([...f].sort((x, y) => cmp(x[0], y[0])), [...g].sort((x, y) => cmp(x[0], y[0])), `${at}: its rows`)
      for (let i = 1; i < f.length; i++)
        if (Object.is(aOf(f[i - 1][1]), aOf(f[i][1])))
          assert.ok(f[i - 1][0] < f[i][0], `${at}: a tie by text key (${JSON.stringify(f[i - 1][0])}, ${JSON.stringify(f[i][0])})`)
      return
    }
    case 'byText': {
      // limit and reverse follow arrival order at one level, and text-key
      // order on the family: against M2's rows of the partition in text-key
      // order (as its source held them at the view's last commit: the
      // twin's own rows when it is cut off)
      const live = World.live(m2)
      const all = live ? rowsOf(v.m2src).sort((x, y) => cmp(x[0], y[0])) : null
      const f = rowsOf(fam)
      if (v.name === 'reverse()') {
        if (all !== null) assert.deepStrictEqual(f, [...all].reverse(), `${at}: the rows in text-key order, reversed`)
        else assert.deepStrictEqual([...f].sort((x, y) => cmp(x[0], y[0])), rowsOf(m2).sort((x, y) => cmp(x[0], y[0])), `${at}: its rows`)
      } else if (all !== null) assert.deepStrictEqual(f, all.slice(0, 2), `${at}: the first two rows in text-key order`)
      else assert.equal(f.length, rowsOf(m2).length, `${at}: as many rows`)
      return
    }
    case 'list': {
      const norm = (x: unknown) => (Array.isArray(x) ? x.map((y) => JSON.stringify(y) ?? 'undefined').sort() : x)
      assert.deepStrictEqual(norm(fam.get()), norm(m2.get()), at)
      return
    }
  }
}

test('two levels, T3: views and links at a partition against M2, seeded — writes, batches, effects, views made inside them, disposes', () => {
  for (let seed = 1; seed <= 120; seed++) {
    const rand = new Rand(seed * 104729)
    const w = new World(rand)
    w.check(`seed ${seed}, made`)
    const gone = rand.chance(0.25) ? 20 + rand.int(20) : -1
    for (let step = 0; step < 45; step++) {
      const where = `seed ${seed}, step ${step}`
      if (step === gone) w.disposeSource()
      const shape = rand.int(10)
      if (shape <= 3) {
        // one write a commit: the nodes settled are those of the partition
        // it touched (counted)
        const op = opOf(rand)
        const pn = w.src.partNodes?.has(partEsc(op.p)) === true
        const s0 = PartNode.settled
        const c0 = w.famCommits
        const fam = onFamily((p, r) => (r === undefined ? w.d.at(p) : w.d.at(p, r)), w.src, op)
        const settled = PartNode.settled - s0
        assert.equal(settled, pn && w.famCommits > c0 ? 1 : 0, `${where}: the partition nodes one write's commit settled`)
        assert.equal(onM2(w.m2.get(op.p), w.rt, op), fam, `${where}: threw apart`)
      } else if (shape <= 5) {
        w.makeView()
        if (rand.chance(0.5)) w.makeLink()
      } else if (shape === 6) {
        w.dispose()
      } else if (shape <= 8) {
        w.rt.batch(() => {
          for (let i = 1 + rand.int(5); i > 0; i--) {
            const k = rand.int(5)
            if (k <= 1) w.apply(opOf(rand))
            else if (k === 2) w.makeView()
            else if (k === 3) w.makeLink()
            else
              w.rt.batch(() => {
                // a batch inside the batch: one commit still
                w.apply(opOf(rand))
                w.makeView()
                if (rand.chance(0.5)) w.dispose()
              })
            if (rand.chance(0.3)) w.check(`${where}, inside a batch`)
          }
        })
      } else {
        w.effect = () => {
          w.check(`${where}, inside an effect`)
          for (let i = 1 + rand.int(3); i > 0; i--) {
            if (rand.chance(0.5)) w.apply(opOf(rand))
            else if (rand.chance(0.5)) w.makeView()
            else w.makeLink()
          }
        }
        try {
          w.trig.at('n').set(step + 1)
        } catch (e) {
          const errs = (e as AggregateError).errors
          assert.ok(Array.isArray(errs) && errs.length % 2 === 0, `${where}: ${(e as Error).message}`)
        }
      }
      w.check(where)
    }
  }
})

// ── by hand ──────────────────────────────────────────────────────────────────

test('two levels, T3: a commit settles only the partition nodes it touched; a link a partition over none makes no node, one reader each', () => {
  const rt = new Runtime()
  const v: Record<string, Record<string, unknown>> = {}
  for (let i = 0; i < 10_000; i++) v['p' + i] = { r: { n: i } }
  const d = $(v, { rows: 'grouped', runtime: rt })
  const src = d[node] as GroupedSource<any>
  const calls = new Array<number>(10_000).fill(0)
  const links = []
  for (let i = 0; i < 10_000; i++) links.push(d.at('p' + i).connect(() => calls[i]++))
  assert.equal(src.partNodes?.size ?? 0, 0, 'a link makes no partition node')
  assert.equal(src.paths!.partSlots, 10_000, 'one partition reader each')
  assert.equal(calls.reduce((a, b) => a + b, 0), 10_000, 'each link called once, at once')
  d.at('p7', 'r', 'n').set(-1)
  assert.equal(calls[7], 2)
  assert.equal(calls.reduce((a, b) => a + b, 0), 10_001)
  // the operators make nodes, and a commit settles those it touched only
  const sums = []
  for (let i = 0; i < 100; i++) sums.push(d.at('p' + i).sum('n'))
  assert.equal(src.partNodes!.size, 100)
  const s0 = PartNode.settled
  d.at('p8', 'r', 'n').set(-1)
  assert.equal(PartNode.settled - s0, 1, 'one write settles one partition node')
  const s1 = PartNode.settled
  rt.batch(() => {
    d.at('p1', 'r', 'n').set(-1)
    d.at('p2', 'r', 'n').set(-1)
    d.at('p2', 'x').set(1)
    d.at('p500', 'r', 'n').set(-1) // a partition with a link and no node
    d.at('q', 'x').set(1) // a partition with neither
  })
  assert.equal(PartNode.settled - s1, 2, 'a batch settles the nodes of the partitions it touched')
  assert.deepEqual([calls[1], calls[2], calls[3], calls[500]], [2, 2, 1, 2])
  for (const l of links) l.disconnect()
  assert.ok(src.paths === null, 'the index went with its last reader') // (a boolean: the index is too big to print)
  for (const x of sums) x.dispose()
  assert.equal(src.partNodes?.size ?? 0, 0, 'every node went with its last view')
})

test("two levels, T3: a partition node is handed its partition's deltas only, one batch a touched partition", () => {
  const rt = new Runtime()
  const d = $({ a: { x: 1, y: 2 }, b: { x: 3 } }, { rows: 'grouped', runtime: rt })
  const got: unknown[] = []
  d.at('a').connect((_v: unknown, c: any) => got.push(c.diff.map((e: any) => [e.op, e.partition, e.key])))
  rt.batch(() => {
    d.at('b', 'x').set(4)
    d.at('a', 'y').set(5)
    d.at('b', 'z').set(6)
    d.at('a', 'z').set(7)
  })
  d.at('b', 'x').set(8)
  assert.deepEqual(got, [
    [['add', 'a', 'x'], ['add', 'a', 'y']],
    [['update', 'a', 'y'], ['add', 'a', 'z']],
  ])
})

test('two levels, T3: a partition node is made for a partition with no row, and goes with the last view on it', () => {
  const rt = new Runtime()
  const d = $({}, { rows: 'grouped', runtime: rt })
  const src = d[node] as GroupedSource<any>
  const f = d.at('p').filter(() => true)
  const s = d.at('p').sum('n')
  assert.equal(src.partNodes!.size, 1)
  assert.deepEqual(f.get(), {})
  d.at('p', 'r').set({ n: 2 })
  assert.deepEqual(f.get(), { r: { n: 2 } })
  assert.equal(s.get(), 2)
  f.dispose()
  assert.equal(src.partNodes!.size, 1, 'the sum still reads it')
  s.dispose()
  assert.equal(src.partNodes?.size ?? 0, 0)
  // a view that throws as it is made leaves no node
  assert.throws(() => d.at('q').az(5 as any))
  assert.equal(src.partNodes?.size ?? 0, 0)
  // a view made inside a batch after a write above it: its birth is its
  // partition's rows then, and its rebirth takes its partition's change
  let t: any = null
  rt.batch(() => {
    d.at('p', 'r').set({ n: 3 })
    d.at('o', 'r').set({ n: 100 })
    t = d.at('p').sum('n')
    assert.equal(t.get(), 3)
    d.at('p', 's').set({ n: 4 })
    d.at('o', 's').set({ n: 100 })
  })
  assert.equal(t.get(), 7)
})

test("two levels, T3: the source's dispose cuts off the views of its partition nodes, which keep their last state", () => {
  const rt = new Runtime()
  const d = $({ a: { x: { n: 1 } } }, { rows: 'grouped', runtime: rt })
  const src = d[node] as GroupedSource<any>
  const f = d.at('a').filter(() => true)
  const s = f.sum('n')
  const calls: unknown[] = []
  s.connect((v: unknown) => calls.push(v))
  d.dispose()
  assert.equal(src.partNodes?.size ?? 0, 0)
  d.at('a', 'y').set({ n: 5 }) // a disposed source still takes writes
  assert.deepEqual(f.get(), { x: { n: 1 } })
  assert.equal(s.get(), 1)
  assert.deepEqual(calls, [1])
  // a view made at a partition of the disposed source is cut off as made
  const g = d.at('a').filter(() => true)
  assert.equal(g[node].held, true)
  // so is a link made there: called at once, never again
  const lc: number[] = []
  d.at('a').connect((_v: unknown, c: any) => lc.push(c.diff.length))
  d.at('a', 'z').set({ n: 6 })
  assert.deepEqual(lc, [2])
  assert.equal(src.partNodes?.size ?? 0, 0)
  // a link at a row is the source's own reader: called, as at one level
  const rc: unknown[] = []
  d.at('a', 'z', 'n').connect((v: unknown) => rc.push(v))
  d.at('a', 'z', 'n').set(7)
  assert.deepEqual(rc, [6, 7])
})

test('two levels, T3: an operator at a partition is deduped on its node, and a node made again has a cache of its own', () => {
  const rt = new Runtime()
  const d = $({ p: { r: { n: 1 } } }, { rows: 'grouped', runtime: rt })
  const a = d.at('p').sum('n')
  const b = d.at('p').sum('n')
  assert.equal(a[node], b[node], 'one sum on one partition node')
  assert.notEqual(d.at('q').sum('n')[node], a[node], 'another partition, another node')
  const pn = a[node].parents[0]
  a.dispose()
  const c = d.at('p').sum('n')
  assert.notEqual(c[node], a[node], 'a disposed view is not given again')
  assert.notEqual(c[node].parents[0], pn, 'its partition node went with it, and another was made')
  assert.equal(c.get(), 1)
  assert.equal(c[node].height, 2, 'a view over a partition node stands at height 2')
  assert.equal(pn.height, 1)
})

test('two levels, T3: inside a batch a link at a partition attaches at the commit, as a reader, with no node', () => {
  const rt = new Runtime()
  const d = $({ p: { r: { n: 1 } } }, { rows: 'grouped', runtime: rt })
  const src = d[node] as GroupedSource<any>
  const calls: number[] = []
  rt.batch(() => {
    const f = d.at('p').filter(() => true)
    d.at('p').connect((_v: unknown, c: any) => calls.push(c.diff.length))
    f.dispose() // the node's last view goes before the link attaches
    d.at('p', 's').set({ n: 2 })
  })
  assert.equal(src.partNodes?.size ?? 0, 0, 'the link holds no node')
  assert.equal(src.paths!.partReaders('p'), 1)
  d.at('p', 't').set({ n: 3 })
  assert.deepEqual(calls, [2, 1])
  // a link made and ended inside the batch leaves no reader at its commit
  rt.batch(() => {
    const l = d.at('q').connect(() => {})
    l.disconnect()
  })
  assert.equal(src.paths!.partReaders('q'), 0)
  assert.equal(src.paths!.partSlots, 1)
})

// ── the review's fixes: the plants no test caught ──────────────────────────

test("two levels, the review's fixes: views at a partition disposed inside a batch keep the rows before it (clause 2b)", () => {
  const d: any = $({ p: { a: { v: 1 }, b: { v: 2 } }, q: { a: { v: 2 } } }, { rows: 'grouped', runtime: new Runtime() })
  const rt = d[node].runtime as Runtime
  const views = [d.at('p').values(), d.at('p').keys(), d.at('p').az('v'), d.at('p').distinct((r: any) => r.v)]
  const before = views.map((v) => v.get())
  assert.deepEqual(before, [{ a: { v: 1 }, b: { v: 2 } }, { a: 'a', b: 'b' }, [{ v: 1 }, { v: 2 }], { 1: 1, 2: 2 }])
  rt.batch(() => {
    d.at('p', 'c').set({ v: 3 })
    d.at('p', 'a').remove()
    d.at('p', 'b').set({ v: 9 })
    d.at('q', 'z').set({ v: 9 })
    for (const v of views) v.dispose()
    assert.deepEqual(views.map((v) => v.get()), before, 'inside the batch, with its writes pending')
  })
  assert.deepEqual(views.map((v) => v.get()), before, 'after its commit')
  d.at('p', 'b').set({ v: 10 })
  assert.deepEqual(views.map((v) => v.get()), before, 'after a later write')
})

test("two levels, the review's fixes: a partition node made in a batch has its partition's rows as its birth, so a view cut off in that commit keeps them", () => {
  const rt = new Runtime()
  const d: any = $({ p: { a: { v: 1 } }, q: { y: { v: 2 } } }, { rows: 'grouped', runtime: rt })
  const other: any = $({ k: { go: false } }, { runtime: rt })
  let vals: any, ks: any, az: any
  // a view of height 3 over another source, whose function disposes d in
  // the commit, after the partition's views settled
  other.filter(() => true).filter(() => true).filter((r: any) => {
    if (r.go) d.dispose()
    return true
  })
  rt.batch(() => {
    d.at('p', 'x').set({ v: 3 })
    vals = d.at('p').values()
    ks = d.at('p').keys()
    az = d.at('p').az('v')
    d.at('q', 'y').remove()
    other.at('k').set({ go: true })
  })
  for (const v of [vals, ks, az]) assert.equal(v[node].held, true, 'cut off with the source')
  assert.ok(vals[node].parents[0] instanceof PartNode)
  assert.deepEqual(vals.get(), { a: { v: 1 }, x: { v: 3 } }, "its partition's rows, the batch's write among them, and no other partition's")
  assert.deepEqual(ks.get(), { a: 'a', x: 'x' })
  assert.deepEqual(az.get(), [{ v: 1 }, { v: 3 }])
})

test("two levels, the review's fixes: clause 6 at a partition and at a pair — a records link with an origin is not told its own commits", () => {
  const rt = new Runtime()
  const mine = Symbol('mine')
  const other = Symbol('other')
  const d: any = $({ a: { x: { n: 1 } }, b: { y: { n: 2 } } }, { rows: 'grouped', runtime: rt })
  const part: unknown[] = []
  const pair: unknown[] = []
  const all: unknown[] = []
  d.at('a').connect(part, { origin: mine, initial: false })
  d.at('a', 'x').connect(pair, { origin: mine, initial: false })
  d.at('a').connect(all, { initial: false })
  rt.batch(() => d.at('a', 'x', 'n').set(2), mine)
  ingest(d, [{ type: 'update', key: ['a', 'x', 'n'], value: 3 }], { origin: mine })
  assert.deepEqual(part, [], 'the partition link is not told its own')
  assert.deepEqual(pair, [], 'the pair link is not told its own')
  assert.equal(all.length, 2, 'a link with no origin is told every commit')
  rt.batch(() => d.at('a', 'x', 'n').set(4), other)
  ingest(d, [{ type: 'update', key: ['a', 'x', 'n'], value: 5 }], { origin: other })
  d.at('a', 'x', 'n').set(6)
  const at = (key: string[], value: number) => ({ type: 'update', key, value })
  assert.deepEqual(part, [at(['x', 'n'], 4), at(['x', 'n'], 5), at(['x', 'n'], 6)], "another origin's, and the default's")
  assert.deepEqual(pair, [at(['n'], 4), at(['n'], 5), at(['n'], 6)])
  assert.equal(all.length, 5)
})
