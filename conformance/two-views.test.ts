// conformance/two-views.test.ts — a source of rows in two levels, T4: the
// views over every row (STATUS.md, "fero's slice 4, part 2: sources in two
// levels", T2 to T4).
//
// A view over every row keys each row by its pair, and what goes out is
// the pair (P2 (A)): the row's key with its partition beside it, the
// partition after the key in a user function, the first level of a nested
// value. Every order breaks a tie by the pair's texts (partition, then row,
// UTF-16 code units), and every output with no order of its own is in that
// pair order: the family has no arrival order. A seeded run makes every
// kind of view over the whole source, views over those views, views of one
// partition, and set operators over two of the family, and links on them,
// at random points (between commits, inside a batch after a write above
// them, inside an effect), against the same view over M1 (a source of one
// level keyed by the pair as JSON, on the same runtime); it writes at every
// level, disposes views (those below are cut off and keep their last
// state) and now and then the source itself. After every step, inside each
// batch and each effect, each view's outputs equal exactly, and in order:
// - an output with no order of its own (each(), get(), a link's c.diff) is
//   M1's in pair order;
// - an order by a comparator that never ties is M1's order;
// - an order by a column is the parent's rows by that column, then by
//   pair (M1 breaks ties by arrival, so its rows are sorted so, and its
//   column's values in order are checked equal);
// - limit and reverse are the parent's rows in pair order (where one level
//   uses arrival order, whatever the parent's order);
// - a value nests by partition where M1's is flat ({ [p]: { [r]: row } }):
//   get(), to(), a bucket's rows, keys() (each row's key under its
//   partition).
// Then by hand: XB-6's case (five partitions, row keys o0 to o11 in each,
// one partition key an emoji, za(s, 10)) and the order a page after a
// cursor stands on; a twin given the same rows in another order, every
// output byte-equal; the refusals and the row fault's text.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { $, node } from '../api/index.ts'
import { GroupedSource } from '../kernel/grouped.ts'
import { Runtime } from '../kernel/runtime.ts'
import { Rand } from './value-kit.ts'
import { PARTS, ROWS, J, cmp, pairCmp, put, opOf as opIn, onFamily, onM1, type Op, type Pair } from './two-kit.ts'

// Every row is unique by its content (an id a write), so a comparator over
// the whole row never ties; its column `a` ties often, across partitions.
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
// (a value written below a row is a number, so the column orders numbers
// and undefined only)
const opOf = (rand: Rand): Op => {
  const op = opIn(rand, PARTS, ROWS, rowValue)
  return op.k === 'ver' && op.path.length > 0 ? { ...op, v: rand.int(5) } : op
}

const idOf = (row: any): number => (typeof row === 'string' ? Number(row.slice(1)) : Array.isArray(row) ? row[0] : row?.id ?? -1)
const total = (x: any, y: any): number => idOf(x) - idOf(y)
const aOf = (row: any): unknown => (row !== null && typeof row === 'object' ? row.a : undefined)
// data's column order: numbers by value, undefined last in both directions
const colCmp = (dir: 1 | -1) => (x: unknown, y: unknown): number => {
  const ux = x === undefined || x === null || Number.isNaN(x)
  const uy = y === undefined || y === null || Number.isNaN(y)
  if (ux || uy) return ux && uy ? 0 : ux ? 1 : -1
  return ((x as number) - (y as number)) * dir
}

type Row = [Pair, unknown]
const byPair = (x: Row, y: Row): number => pairCmp(x[0], y[0])

// a value of rows nested by partition, in the rows' order
function nest(rows: readonly Row[]): Record<string, Record<string, unknown>> {
  const o: Record<string, Record<string, unknown>> = {}
  for (const [[p, r], v] of rows) {
    if (!Object.hasOwn(o, p)) put(o, p, {})
    put(o[p], r, v)
  }
  return o
}
// M1's flat value { [J(p, r)]: v } nested, in pair order
function nestFlat(flat: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const rows: Row[] = Object.keys(flat).map((k) => [JSON.parse(k) as Pair, flat[k]])
  return nest(rows.sort(byPair))
}
const S = (x: unknown): string => JSON.stringify(x) ?? 'undefined'

// a view's rows: the family's by (partition, key), M1's by its JSON key
function famRows(lens: any): Row[] {
  const out: Row[] = []
  lens.each((k: string, row: unknown, p: unknown) => out.push([[p as string, k], row]))
  return out
}
function m1Rows(lens: any): Row[] {
  const out: Row[] = []
  lens.each((k: string, row: unknown) => out.push([JSON.parse(k) as Pair, row]))
  return out
}

// How a view is compared with its twin over M1.
// - set: M1's rows in pair order; total: M1's order; column: its parent's
//   rows by the column, ties by pair; pair: limit and reverse (its parent's
//   rows in pair order); scalar: the value; to: the value
//   nested; group: each bucket's rows nested; distinct: the values; keys:
//   each key under its partition
type Kind = 'set' | 'total' | 'column' | 'pair' | 'scalar' | 'to' | 'group' | 'distinct' | 'keys'

// the pair of a key a user function was given: the family's (key,
// partition), M1's JSON key
type KP = (key: string, part: unknown) => Pair
const famKP: KP = (k, p) => [p as string, k]
const m1KP: KP = (k) => JSON.parse(k) as Pair

interface Maker {
  name: string
  kind: Kind
  leaf: boolean // no view is made over it (its rows follow an order M1 has not)
  spec?: { dir?: 1 | -1; n?: number; limit?: number; reverse?: boolean }
  make(base: any, kp: KP, note: (p: unknown) => void, m1: boolean, part: string | null): any
}

const MAKERS: Maker[] = [
  {
    name: 'filter',
    kind: 'set',
    leaf: false,
    make: (b, kp, note) =>
      b.filter((row: any, key: string, part: unknown) => {
        note(part)
        const [p, r] = kp(key, part)
        return (idOf(row) + p.length + r.length) % 3 !== 0
      }),
  },
  {
    name: 'map',
    kind: 'set',
    leaf: false,
    make: (b, kp, note) =>
      b.map((row: any, key: string, part: unknown) => {
        note(part)
        const [p, r] = kp(key, part)
        return { p, r, id: idOf(row), a: aOf(row) ?? null }
      }),
  },
  { name: 'az(fn)', kind: 'total', leaf: false, make: (b) => b.az(total) },
  { name: 'za(fn, 3)', kind: 'total', leaf: false, make: (b) => b.za(total, 3) },
  { name: "az('a')", kind: 'column', leaf: false, spec: { dir: 1 }, make: (b) => b.az('a') },
  { name: "za('a')", kind: 'column', leaf: false, spec: { dir: -1 }, make: (b) => b.za('a') },
  { name: "za('a', 3)", kind: 'column', leaf: true, spec: { dir: -1, n: 3 }, make: (b) => b.za('a', 3) },
  { name: 'limit(3)', kind: 'pair', leaf: true, spec: { limit: 3 }, make: (b) => b.limit(3) },
  { name: 'reverse()', kind: 'pair', leaf: true, spec: { reverse: true }, make: (b) => b.reverse() },
  { name: "between('a')", kind: 'set', leaf: false, make: (b) => b.between('a', [1, 3]) },
  { name: 'values()', kind: 'set', leaf: false, make: (b) => b.values() },
  { name: "sum('a')", kind: 'scalar', leaf: true, make: (b) => b.sum('a') },
  { name: "avg('a')", kind: 'scalar', leaf: true, make: (b) => b.avg('a') },
  { name: 'length()', kind: 'scalar', leaf: true, make: (b) => b.length() },
  { name: "max('a')", kind: 'scalar', leaf: true, make: (b) => b.max('a') },
  { name: "min('a')", kind: 'scalar', leaf: true, make: (b) => b.min('a') },
  { name: "median('a')", kind: 'scalar', leaf: true, make: (b) => b.median('a') },
  { name: 'some', kind: 'scalar', leaf: true, make: (b) => b.some((row: any) => aOf(row) === 4) },
  { name: 'every', kind: 'scalar', leaf: true, make: (b) => b.every((row: any) => typeof row === 'object') },
  {
    name: 'reduce',
    kind: 'scalar',
    leaf: true,
    make: (b, kp, note) =>
      b.reduce((acc: number, row: any, key: string, part: unknown) => {
        note(part)
        const [p, r] = kp(key, part)
        return acc + idOf(row) * (1 + p.length) + r.length
      }, 0),
  },
  {
    name: 'to',
    kind: 'to',
    leaf: true,
    // (nested over every row, flat inside one partition)
    make: (b, _kp, _note, m1, part) => (m1 ? b.to((v: any) => S(Array.isArray(v) ? v : part !== null ? flatOf(m1Pairs(v)) : nestFlat(v))) : b.to((v: unknown) => S(v))),
  },
  {
    name: 'group',
    kind: 'group',
    leaf: true,
    make: (b, kp, note) =>
      b.group((row: any, key: string, part: unknown) => {
        note(part)
        const [p] = kp(key, part)
        return 'g' + ((idOf(row) + p.length) % 3)
      }),
  },
  { name: 'distinct', kind: 'distinct', leaf: true, make: (b) => b.distinct((row: any) => aOf(row) ?? null) },
  { name: 'keys()', kind: 'keys', leaf: true, make: (b) => b.keys() },
]

const SETOPS = ['union', 'intersect', 'except'] as const

interface View {
  name: string
  kind: Kind
  fam: any
  m1: any
  over: View | null // null: made on the source's root (or at a partition)
  part: string | null // a view of one partition (made at d.at(p))
  spec: Maker['spec']
  leaf: boolean
}

interface LinkPair {
  what: string
  famCalls: unknown[]
  m1Calls: unknown[]
  fam: any
  m1: any
}

class World {
  readonly rt = new Runtime()
  readonly rand: Rand
  readonly d: any
  readonly src: GroupedSource<any>
  readonly m1: any
  readonly views: View[] = []
  readonly links: LinkPair[] = []
  readonly problems: string[] = []
  readonly trig: any
  effect: (() => void) | null = null
  sourceGone = false

  constructor(rand: Rand) {
    this.rand = rand
    const v: Record<string, Record<string, unknown>> = {}
    const flat: Record<string, unknown> = {}
    for (const p of PARTS) {
      if (rand.chance(0.3)) continue
      const rows: Record<string, unknown> = {}
      for (let i = rand.int(5); i > 0; i--) {
        const r = rand.pick(ROWS)
        const row = rowValue(rand)
        put(rows, r, row)
        put(flat, J(p, r), structuredClone(row))
      }
      put(v, p, rows)
    }
    this.d = $(v, { rows: 'grouped', runtime: this.rt })
    this.src = this.d[node]
    this.m1 = $(flat, { runtime: this.rt })
    this.trig = $({ n: 0 }, { runtime: this.rt })
    this.trig.at('n').connect(() => {
      const fn = this.effect
      this.effect = null
      if (fn !== null) fn()
    })
  }

  // a function the family calls with (…, key, partition): a partition that
  // is not text goes out wrong
  note = (p: unknown): void => {
    if (typeof p !== 'string') this.problems.push(`a function was given partition ${S(p)}`)
  }

  apply(op: Op): void {
    const a = onFamily((p, r) => (r === undefined ? this.d.at(p) : this.d.at(p, r)), this.src, op)
    const b = onM1(this.m1, this.rt, op)
    assert.equal(a, b, `the family and M1 threw apart on ${S(op)}`)
  }

  makeView(): void {
    const rand = this.rand
    const open = this.views.filter((x) => !x.leaf && (x.kind === 'set' || x.kind === 'total' || x.kind === 'column'))
    // a set operator over two views of the family (a partition's among them)
    if (open.length >= 2 && rand.chance(0.2)) {
      const [x, y] = [rand.pick(open), rand.pick(open)]
      const op = rand.pick(SETOPS)
      const part = x.part !== null && (op !== 'union' ? true : x.part === y.part) ? x.part : null
      this.views.push({ name: `${op}(${x.name}, ${y.name})`, kind: 'set', fam: x.fam[op](y.fam), m1: x.m1[op](y.m1), over: x, part, spec: undefined, leaf: false })
      return
    }
    // a view of one partition, its twin M1's rows of that partition
    if (rand.chance(0.15)) {
      const p = rand.pick(PARTS)
      const f = (row: any, r: string) => (idOf(row) + r.length) % 2 === 0
      const fam = this.d.at(p).filter((row: any, key: string, part: unknown) => {
        if (part !== p) this.problems.push(`a function at partition ${S(p)} was given ${S(part)}`)
        return f(row, key)
      })
      const m1 = this.m1.filter((row: any, key: string) => {
        const [pp, r] = JSON.parse(key) as Pair
        return pp === p && f(row, r)
      })
      this.views.push({ name: `at(${S(p)}).filter`, kind: 'set', fam, m1, over: null, part: p, spec: undefined, leaf: false })
      return
    }
    const over = open.length > 0 && rand.chance(0.4) ? rand.pick(open) : null
    let m = rand.pick(MAKERS)
    // to() over a view ordered by a column follows its ties, which M1 breaks by arrival
    if (m.name === 'to' && over?.kind === 'column') m = MAKERS[0]
    const fam = m.make(over === null ? this.d : over.fam, famKP, this.note, false, over?.part ?? null)
    const m1 = m.make(over === null ? this.m1 : over.m1, m1KP, () => {}, true, over?.part ?? null)
    this.views.push({ name: over === null ? m.name : `${over.name}.${m.name}`, kind: m.kind, fam, m1, over, part: over?.part ?? null, spec: m.spec, leaf: m.leaf })
  }

  // a link on the source, at a row, on a view, or at a row of a view
  makeLink(): void {
    const rand = this.rand
    const probs = this.problems
    const x = this.views.length > 0 && rand.chance(0.7) ? rand.pick(this.views) : null
    const lp: LinkPair = { what: '', famCalls: [], m1Calls: [], fam: null, m1: null }
    if (x === null) {
      if (rand.chance(0.5)) {
        lp.what = 'a link on the source'
        lp.fam = this.d.connect((_v: unknown, c: any) => lp.famCalls.push(famC(c, 'set', probs)))
        lp.m1 = this.m1.connect((_v: unknown, c: any) => lp.m1Calls.push(m1C(c, 'set')))
      } else {
        const p = rand.pick(PARTS)
        const r = rand.pick(ROWS)
        lp.what = `a link at ${S([p, r, 'a'])}`
        lp.fam = this.d.at(p, r, 'a').connect((v: unknown, c: any) => lp.famCalls.push([v, c.first, c.diff.length === 0 || (c.diff[0].partition === p && c.diff[0].key === r)]))
        lp.m1 = this.m1.at(J(p, r), 'a').connect((v: unknown, c: any) => lp.m1Calls.push([v, c.first, true]))
      }
    } else if (x.kind === 'scalar' || x.kind === 'to') {
      lp.what = `a link on ${x.name}`
      lp.fam = x.fam.connect((v: unknown) => lp.famCalls.push(v))
      lp.m1 = x.m1.connect((v: unknown) => lp.m1Calls.push(v))
    } else if (x.kind === 'pair' || (x.kind === 'column' && x.spec?.n !== undefined)) {
      return // its rows are not M1's twin's (M1 picks them by arrival)
    } else if ((x.kind === 'set' || x.kind === 'total' || x.kind === 'column') && rand.chance(0.3)) {
      const p = x.part ?? rand.pick(PARTS)
      const r = rand.pick(ROWS)
      lp.what = `a link at ${S([p, r])} of ${x.name}`
      lp.fam = x.fam.at(...(x.part !== null ? [r] : [p, r])).connect((v: unknown, c: any) => lp.famCalls.push([v, c.first, c.diff.length === 0 || c.diff[0].partition === p]))
      lp.m1 = x.m1.at(J(p, r)).connect((v: unknown, c: any) => lp.m1Calls.push([v, c.first, true]))
    } else {
      lp.what = `a link on ${x.name}`
      lp.fam = x.fam.connect((_v: unknown, c: any) => lp.famCalls.push(famC(c, x.kind, probs)))
      lp.m1 = x.m1.connect((_v: unknown, c: any) => lp.m1Calls.push(m1C(c, x.kind, x.part)))
    }
    this.links.push(lp)
  }

  dispose(): void {
    const rand = this.rand
    if (this.links.length > 0 && rand.chance(0.4)) {
      const l = rand.pick(this.links)
      l.fam.disconnect()
      l.m1.disconnect()
      return
    }
    if (this.views.length === 0) return
    const x = rand.pick(this.views)
    x.fam.dispose()
    x.m1.dispose()
  }

  disposeSource(): void {
    this.d.dispose()
    this.m1.dispose()
    this.sourceGone = true
  }

  check(where: string): void {
    assert.deepEqual(this.problems, [], `${where}: what went out`)
    assert.equal(S(this.d.get()), S(nestFlat(this.m1.get())), `${where}: the source's value`)
    assert.equal(S(famRows(this.d)), S(m1Rows(this.m1).sort(byPair)), `${where}: the source's each(), in pair order`)
    for (const v of this.views) {
      const at = `${where}: ${v.name}`
      assert.equal(live(v.fam), live(v.m1), `${at}: live as its twin`)
      checkView(v, at, this.m1)
    }
    for (const l of this.links) assert.equal(S(l.famCalls), S(l.m1Calls), `${where}: ${l.what}: its calls`)
  }
}

function live(lens: any): boolean {
  const n = lens[node]
  return !n.disposed && !n.held
}

// a link's c over the family: each entry's pair, its partition checked
// there; M1's entries sorted by pair (it gives them in arrival order)
function entryOf(e: any, pair: Pair, row: (x: unknown) => unknown): unknown {
  const o: Record<string, unknown> = { op: e.op, pair }
  if (e.op !== 'remove') o.row = row(e.row)
  if (e.op !== 'add') o.prev = row(e.prev)
  if (e.op === 'update') o.path = [...e.path]
  o.version = e.version
  return o
}
function famC(c: any, kind: Kind, probs: string[]): unknown {
  const own = kind === 'group' || kind === 'distinct' // keys of their own: an entry's partition is its key
  const es = c.diff.map((e: any) => {
    if (typeof e.partition !== 'string') probs.push(`an entry went out with partition ${S(e.partition)}`)
    if (own && e.partition !== e.key) probs.push(`an entry of a view keyed by its own keys whose partition is not its key`)
    return entryOf(e, own ? ['', String(e.key)] : [e.partition, e.key], (x) => x)
  })
  const order =
    kind === 'total' && c.order !== undefined
      ? c.order.map((o: any) => {
          if (typeof o.partition !== 'string') probs.push(`an order entry went out with partition ${S(o.partition)}`)
          return [o.op, [o.partition, o.key], o.index, o.from]
        })
      : undefined
  // (an ordered view's first call lists its rows in its order; every later
  // diff is in pair order)
  const ordered = kind === 'total' || kind === 'column'
  return { first: c.first, diff: own || (ordered && c.first) ? sortedEntries(es) : es, order }
}
function m1C(c: any, kind: Kind, part: string | null = null): unknown {
  const own = kind === 'group' || kind === 'distinct'
  const bucket = (x: Record<string, unknown>) => (part !== null ? flatOf(m1Pairs(x)) : nestFlat(x))
  const row = kind === 'group' ? (x: unknown) => (x === undefined ? x : bucket(x as Record<string, unknown>)) : kind === 'keys' ? (x: unknown) => (x === undefined ? x : (JSON.parse(x as string) as Pair)[1]) : (x: unknown) => x
  const es = c.diff.map((e: any) => entryOf(e, own ? ['', String(e.key)] : (JSON.parse(e.key) as Pair), row))
  const order = kind === 'total' && c.order !== undefined ? c.order.map((o: any) => [o.op, JSON.parse(o.key), o.index, o.from]) : undefined
  return { first: c.first, diff: sortedEntries(es), order }
}
function sortedEntries(es: any[]): any[] {
  return [...es].sort((x, y) => pairCmp(x.pair, y.pair))
}

// The rows a view of the family holds, in its order, as M1 says: null
// when it cannot be said (a view cut off, whose rows froze at a commit the
// check does not know)
function expected(v: View | null, m1: any): Row[] | null {
  if (v === null) return m1Rows(m1).sort(byPair)
  if (!live(v.fam)) return null
  switch (v.kind) {
    case 'set':
      return m1Rows(v.m1).sort(byPair)
    case 'total':
      return m1Rows(v.m1)
    case 'column': {
      const up = expected(v.over, m1)
      if (up === null) return null
      const rows = (v.over === null && v.part !== null ? up.filter((x) => x[0][0] === v.part) : up).slice()
      const c = colCmp(v.spec!.dir as 1 | -1)
      rows.sort((x, y) => c(aOf(x[1]), aOf(y[1])) || byPair(x, y))
      return v.spec!.n !== undefined ? rows.slice(0, v.spec!.n) : rows
    }
    case 'pair': {
      // arrival order at one level, whatever the parent's order: pair order here
      const up = expected(v.over, m1)
      if (up === null) return null
      const rows = up.slice().sort(byPair)
      return v.spec!.reverse === true ? rows.reverse() : rows.slice(0, v.spec!.limit)
    }
    default:
      return null
  }
}

function checkView(v: View, at: string, m1: any): void {
  const fam = v.fam
  const tw = v.m1
  switch (v.kind) {
    case 'scalar':
      assert.equal(S(fam.get()), S(tw.get()), at)
      return
    case 'to':
      assert.equal(fam.get(), tw.get(), `${at}: the value, nested`)
      return
    case 'group': {
      const f = famRows(fam)
      assert.deepEqual(
        f.map((x) => x[0][1]),
        [...f.map((x) => x[0][1])].sort(cmp),
        `${at}: the buckets in text order`,
      )
      const g = tw.get() as Record<string, Record<string, unknown>>
      const want: [string, unknown][] = Object.keys(g)
        .sort(cmp)
        .map((k) => [k, v.part !== null ? flatOf(m1Pairs(g[k])) : nestFlat(g[k])])
      assert.equal(S(f.map((x) => [x[0][1], x[1]])), S(want), `${at}: each bucket's rows, nested by partition (flat inside one)`)
      return
    }
    case 'distinct': {
      const f = famRows(fam).map((x) => [x[0][1], x[1]])
      const g = m1Rows2(tw)
      assert.equal(S(f), S(g), `${at}: the values, in text order`)
      return
    }
    case 'keys': {
      const want = m1Rows(tw)
        .sort(byPair)
        .map((x): Row => [x[0], x[0][1]])
      assert.equal(S(famRows(fam)), S(want), `${at}: each()`)
      assert.equal(S(fam.get()), S(v.part !== null ? flatOf(want) : nest(want)), `${at}: each key under its partition (flat inside one)`)
      return
    }
  }
  const f = famRows(fam)
  const want = expected(v, m1)
  if (want === null) {
    // cut off: its rows as its twin's, cut off at the same commit (limit
    // and reverse pick theirs by arrival at one level: as many)
    if (v.kind === 'pair' || (v.kind === 'column' && v.spec?.n !== undefined)) assert.equal(f.length, m1Rows(tw).length, `${at}: as many rows as its twin`)
    else assert.equal(S([...f].sort(byPair)), S(m1Rows(tw).sort(byPair)), `${at}: its rows, cut off`)
    return
  }
  assert.equal(S(f), S(want), `${at}: each(), in order`)
  if (v.kind === 'column' && v.spec?.n === undefined)
    assert.equal(S(m1Rows(tw).map((x) => aOf(x[1]))), S(want.map((x) => aOf(x[1]))), `${at}: M1's column in order`)
  if (v.kind === 'total') assert.equal(S(m1Rows(tw)), S(want), `${at}: M1's order`)
  // its value: nested where it has no order, its rows in order where it has
  const value = fam.get()
  const ordered = v.kind !== 'set'
  if (ordered) assert.equal(S(value), S(want.map((x) => x[1])), `${at}: its rows in order`)
  else if (v.part !== null) assert.equal(S(value), S(flatOf(want)), `${at}: a partition's value, flat`)
  else if (ordered) assert.equal(S(value), S(want.map((x) => x[1])), `${at}: its rows in order`)
  else assert.equal(S(value), S(nest(want)), `${at}: its value, nested`)
  assert.equal(fam.rowCount(), want.length, `${at}: rowCount()`)
  // its partition lens reads its rows of the partition, in its order
  if (v.part === null) {
    for (const p of PARTS.slice(0, 4)) {
      const mine = want.filter((x) => x[0][0] === p)
      const got = fam.at(p).get()
      assert.equal(S(got), mine.length === 0 ? S(undefined) : S(flatOf(mine)), `${at}: at(${S(p)})`)
    }
  }
}

// M1's flat value's rows by pair, in pair order
function m1Pairs(flat: Record<string, unknown>): Row[] {
  return Object.keys(flat)
    .map((k): Row => [JSON.parse(k) as Pair, flat[k]])
    .sort(byPair)
}

// rows of one partition as its value (flat, by row key, in their order)
function flatOf(rows: readonly Row[]): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  for (const [[, r], v] of rows) put(o, r, v)
  return o
}

// a distinct view's rows (its own keys) in text order, M1's
function m1Rows2(lens: any): [string, unknown][] {
  const out: [string, unknown][] = []
  lens.each((k: string, row: unknown) => out.push([String(k), row]))
  return out.sort((x, y) => cmp(x[0], y[0]))
}

test('two levels, T4: views over every row against M1, seeded — pairs out, ties and orders by pair, nested values, set operators', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const rand = new Rand(seed * 7919)
    const w = new World(rand)
    w.check(`seed ${seed}, made`)
    const gone = rand.chance(0.2) ? 25 + rand.int(15) : -1
    for (let step = 0; step < 40; step++) {
      const where = `seed ${seed}, step ${step}`
      if (step === gone) w.disposeSource()
      const shape = rand.int(10)
      if (shape <= 3) w.apply(opOf(rand))
      else if (shape <= 5) {
        w.makeView()
        if (rand.chance(0.5)) w.makeLink()
      } else if (shape === 6) w.dispose()
      else if (shape <= 8) {
        w.rt.batch(() => {
          for (let i = 1 + rand.int(5); i > 0; i--) {
            const k = rand.int(5)
            if (k <= 1) w.apply(opOf(rand))
            else if (k === 2) w.makeView()
            else if (k === 3) w.makeLink()
            else
              w.rt.batch(() => {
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
          // the writes an effect queues: each that throws on one side throws on the other
          const errs = (e as AggregateError).errors
          assert.ok(Array.isArray(errs) && errs.length % 2 === 0, `${where}: ${(e as Error).message}`)
        }
      }
      w.check(where)
    }
  }
})

// ── by hand ──────────────────────────────────────────────────────────────────

// XB-6's rows: five partitions (one an emoji, one past it in code points
// but before it in UTF-16 code units), row keys o0 to o11 in each, s with
// many ties
const XB6_PARTS = ['bob', 'alice', '😀', 'ｚｅｄ', 'carol']
function xb6Rows(order: 'given' | 'turned'): Record<string, Record<string, unknown>> {
  const v: Record<string, Record<string, unknown>> = {}
  const parts = order === 'given' ? XB6_PARTS : [...XB6_PARTS].reverse()
  for (const p of parts) {
    const rows: Record<string, unknown> = {}
    const idx = Array.from({ length: 12 }, (_, i) => i)
    if (order === 'turned') idx.reverse()
    for (const i of idx) rows['o' + i] = { s: (i * 7 + p.length) % 6, i }
    v[p] = rows
  }
  return v
}
function xb6Spec(): [string, string, number][] {
  const all: [string, string, number][] = []
  for (const p of XB6_PARTS) for (let i = 0; i < 12; i++) all.push([p, 'o' + i, (i * 7 + p.length) % 6])
  // s down, then the partition's text, then the row's, each in UTF-16 code units
  return all.sort((x, y) => y[2] - x[2] || cmp(x[0], y[0]) || cmp(x[1], y[1]))
}

test("two levels, T4: XB-6 — za('s', 10) over five partitions breaks its ties by the pair, in UTF-16 code units", () => {
  const d = $(xb6Rows('given'), { rows: 'grouped', runtime: new Runtime() })
  const top = d.za('s', 10)
  const got: [string, string, number][] = []
  top.each((k: string, row: any, p: string) => got.push([p, k, row.s]))
  const spec = xb6Spec()
  assert.deepEqual(got, spec.slice(0, 10))
  // the emoji (U+1F600, code units D83D DE00) sorts before the fullwidth
  // partition (U+FF5A…) by code units, after it by code points
  assert.ok(cmp('😀', 'ｚｅｄ') < 0)
  // c.diff and c.order of its first call, in the view's order, each with its partition
  let first: any
  top.connect((_v: unknown, c: any) => (first ??= c)).disconnect()
  assert.deepEqual(
    first.order.map((o: any) => [o.partition, o.key, o.index]),
    spec.slice(0, 10).map((x, i) => [x[0], x[1], i]),
  )
  assert.ok(first.diff.every((e: any) => typeof e.partition === 'string'))
  // a write that ties a row with others moves it among them by its pair
  d.at('alice', 'o11').set({ s: 5, i: 11 })
  const after: [string, string, number][] = []
  top.each((k: string, row: any, p: string) => after.push([p, k, row.s]))
  const spec2 = xb6Spec().map((x): [string, string, number] => (x[0] === 'alice' && x[1] === 'o11' ? [x[0], x[1], 5] : x))
  spec2.sort((x, y) => y[2] - x[2] || cmp(x[0], y[0]) || cmp(x[1], y[1]))
  assert.deepEqual(after, spec2.slice(0, 10))
})

test('two levels, T4: the order a page after a cursor (value, partition, row) stands on', () => {
  // pages (N4's { after }) are not built in data; the order they stand on
  // is: the rows after cursor [5, 'bob', 'o3'] in za('s') are exactly those
  // with s below 5, or s 5 and a pair after ('bob', 'o3'), in that order
  const d = $(xb6Rows('given'), { rows: 'grouped', runtime: new Runtime() })
  d.at('bob', 'o3').set({ s: 5, i: 3 })
  const all: [string, string, number][] = []
  d.za('s').each((k: string, row: any, p: string) => all.push([p, k, row.s]))
  const at = all.findIndex((x) => x[0] === 'bob' && x[1] === 'o3')
  assert.ok(at >= 0)
  const after = all.slice(at + 1)
  const want = all.filter((x) => x[2] < 5 || (x[2] === 5 && (cmp(x[0], 'bob') > 0 || (x[0] === 'bob' && cmp(x[1], 'o3') > 0))))
  assert.deepEqual(after, want)
  // and every page of 7 rows, each taken after the last row of the one
  // before by that rule, gives every row once, in order
  const pages: [string, string, number][] = []
  let cur: [number, string, string] | null = null
  for (;;) {
    const c = cur
    const rest = c === null ? all : all.filter((x) => x[2] < c[0] || (x[2] === c[0] && (cmp(x[0], c[1]) > 0 || (x[0] === c[1] && cmp(x[1], c[2]) > 0))))
    const page = rest.slice(0, 7)
    if (page.length === 0) break
    pages.push(...page)
    const last = page[page.length - 1]
    cur = [last[2], last[0], last[1]]
  }
  assert.deepEqual(pages, all)
})

test('two levels, T4: a twin given the same rows in another order gives every output byte-equal', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rand = new Rand(seed * 31337)
    const rtA = new Runtime()
    const rtB = new Runtime()
    const a = $(xb6Rows('given'), { rows: 'grouped', runtime: rtA })
    const b = $(xb6Rows('turned'), { rows: 'grouped', runtime: rtB })
    const outs: { a: () => unknown; b: () => unknown; name: string }[] = []
    const logs: { a: unknown[]; b: unknown[]; name: string }[] = []
    const both = (name: string, f: (x: any) => any) => {
      const va = f(a)
      const vb = f(b)
      outs.push({ name, a: () => outputsOf(va), b: () => outputsOf(vb) })
      {
        const la: unknown[] = []
        const lb: unknown[] = []
        va.connect((v: unknown, c: any) => la.push(c === undefined || c.diff === undefined ? v : [c.first, c.diff, c.order]))
        vb.connect((v: unknown, c: any) => lb.push(c === undefined || c.diff === undefined ? v : [c.first, c.diff, c.order]))
        logs.push({ name, a: la, b: lb })
      }
    }
    both('the source', (x) => x)
    both('filter', (x) => x.filter((r: any) => r.s % 2 === 0))
    both("za('s', 10)", (x) => x.za('s', 10))
    both("az('s')", (x) => x.az('s'))
    both('limit(5)', (x) => x.limit(5))
    both('reverse()', (x) => x.reverse())
    both('group', (x) => x.group((r: any) => 'g' + r.s))
    both('keys()', (x) => x.keys())
    both('to', (x) => x.to((v: unknown) => S(v)))
    both('reduce', (x) => x.reduce((acc: string, r: any, k: string, p: string) => acc + p + k + r.s + ';', ''))
    both('distinct', (x) => x.distinct((r: any) => r.s))
    both('union of two partitions', (x) => x.at('bob').filter(() => true).union(x.at('😀').filter((r: any) => r.s > 2)))
    both('at(alice)', (x) => x.at('alice').az('s'))
    for (let step = 0; step < 30; step++) {
      // a batch of writes to distinct rows, given to the twin in another order
      const ops: [string, string, unknown][] = []
      const seen = new Set<string>()
      for (let i = 1 + rand.int(6); i > 0; i--) {
        const p = rand.pick([...XB6_PARTS, 'dave'])
        const r = 'o' + rand.int(14)
        if (seen.has(J(p, r))) continue
        seen.add(J(p, r))
        ops.push([p, r, rand.chance(0.2) ? undefined : { s: rand.int(6), i: rand.int(100) }])
      }
      const run = (x: any, rt: Runtime, xs: [string, string, unknown][]) =>
        rt.batch(() => {
          for (const [p, r, v] of xs) {
            if (v === undefined) x.at(p, r).remove()
            else x.at(p, r).set(structuredClone(v))
          }
        })
      run(a, rtA, ops)
      run(b, rtB, [...ops].reverse())
      for (const o of outs) assert.equal(S(o.a()), S(o.b()), `seed ${seed}, step ${step}: ${o.name}`)
      for (const l of logs) assert.equal(S(l.a), S(l.b), `seed ${seed}, step ${step}: ${l.name}'s calls`)
    }
  }
})

// every output of a view: its value, each() with partitions, rowCount()
function outputsOf(v: any): unknown {
  if (v[node].kind === 'scalar') return { value: v.get() }
  const each: unknown[] = []
  v.each((k: unknown, row: unknown, p: unknown) => each.push([k, row, p]))
  return { value: v.get(), each, n: v.rowCount() }
}

test('two levels, T4: what goes out of a view over every row — keys, nested values, the arguments of user functions', () => {
  const rt = new Runtime()
  const d = $({ b: { x: { a: 2 }, y: { a: 1 } }, a: { z: { a: 2 }, w: { a: 3 } } }, { rows: 'grouped', runtime: rt })
  // keys() gives each row's key under its partition, never the joined key
  assert.deepEqual(d.keys().get(), { a: { w: 'w', z: 'z' }, b: { x: 'x', y: 'y' } })
  const ks: unknown[] = []
  d.keys().each((k: unknown, row: unknown, p: unknown) => ks.push([p, k, row]))
  assert.deepEqual(ks, [
    ['a', 'w', 'w'],
    ['a', 'z', 'z'],
    ['b', 'x', 'x'],
    ['b', 'y', 'y'],
  ])
  // to() and a bucket's rows nest by partition; inside a partition they are flat
  assert.equal(d.to((v: unknown) => S(v)).get(), S({ a: { w: { a: 3 }, z: { a: 2 } }, b: { x: { a: 2 }, y: { a: 1 } } }))
  assert.deepEqual(d.group((r: any) => String(r.a)).get(), { '1': { b: { y: { a: 1 } } }, '2': { a: { z: { a: 2 } }, b: { x: { a: 2 } } }, '3': { a: { w: { a: 3 } } } })
  assert.deepEqual(d.at('a').group((r: any) => String(r.a)).get(), { '2': { z: { a: 2 } }, '3': { w: { a: 3 } } })
  // two partitions' rows of one key do not meet in a bucket
  const e = $({ p: { r: { a: 1 } }, q: { r: { a: 1 } } }, { rows: 'grouped', runtime: rt })
  assert.deepEqual(e.group(() => 'all').get(), { all: { p: { r: { a: 1 } }, q: { r: { a: 1 } } } })
  assert.equal(e.to((v: unknown) => S(v)).get(), S({ p: { r: { a: 1 } }, q: { r: { a: 1 } } }))
  // the partition after the key, in every user function
  const args: unknown[] = []
  d.filter((_r: unknown, k: unknown, p: unknown) => (args.push(['filter', k, p]), true))
  d.map((_r: unknown, k: unknown, p: unknown) => (args.push(['map', k, p]), 0))
  d.group((_r: unknown, k: unknown, p: unknown) => (args.push(['group', k, p]), 'g'))
  d.reduce((acc: number, _r: unknown, k: unknown, p: unknown) => (args.push(['reduce', k, p]), acc), 0)
  d.each((k: unknown, _r: unknown, p: unknown) => args.push(['each', k, p]))
  for (const fn of ['filter', 'map', 'group', 'reduce', 'each'])
    assert.deepEqual(
      args.filter((x: any) => x[0] === fn).map((x: any) => [x[2], x[1]]).sort(pairCmp as any),
      [
        ['a', 'w'],
        ['a', 'z'],
        ['b', 'x'],
        ['b', 'y'],
      ],
      fn,
    )
  // a view ordered by a column: its value is its rows in order; at(p) its rows of p in that order
  const z = d.za('a')
  assert.deepEqual(z.get(), [{ a: 3 }, { a: 2 }, { a: 2 }, { a: 1 }])
  assert.deepEqual(Object.keys(z.at('b').get()), ['x', 'y'])
  assert.deepEqual(z.at('a', 'z').get(), { a: 2 })
})

test('two levels, T4: set operators take one family; a row a function threw on is named by its pair', () => {
  const rt = new Runtime()
  const d = $({ a: { x: { n: 1 } }, b: { x: { n: 2 } } }, { rows: 'grouped', runtime: rt })
  const other = $({ a: { x: { n: 1 } } }, { rows: 'grouped', runtime: rt })
  const flat = $({ x: { n: 1 } }, { runtime: rt })
  const all = d.filter(() => true)
  for (const op of ['union', 'intersect', 'except']) {
    assert.throws(() => all[op](other.filter(() => true)), /over views of two families/)
    assert.throws(() => all[op](flat.filter(() => true)), /over views of two families/)
    assert.throws(() => flat.filter(() => true)[op](all), /over views of two families/)
  }
  // two partitions' views, and a partition's with a view over every row, are one family: keyed by pair
  const u = d.at('a').filter(() => true).union(d.at('b').filter(() => true))
  assert.deepEqual(u.get(), { a: { x: { n: 1 } }, b: { x: { n: 2 } } })
  // an intersect's or an except's rows are its first operand's: of one
  // partition when that one is; a union's only when all its operands are
  assert.deepEqual(d.at('a').filter(() => true).intersect(all).get(), { x: { n: 1 } })
  assert.deepEqual(all.intersect(d.at('a').filter(() => true)).get(), { a: { x: { n: 1 } } })
  assert.deepEqual(d.at('b').filter(() => true).except(d.at('a').filter(() => true)).get(), { x: { n: 2 } })
  assert.deepEqual(d.at('a').filter(() => true).union(all).get(), { a: { x: { n: 1 } }, b: { x: { n: 2 } } })
  // a filter that throws on a row leaves it out, and the flush's error names the pair
  const f = d.filter((r: any) => {
    if (r.n === 9) throw new Error('nine')
    return true
  })
  assert.throws(
    () => d.at('b', 'x').set({ n: 9 }),
    (e: any) => e.errors.some((x: any) => x.message === 'data: filter threw on row ["b","x"] — left out of that view until the row changes'),
  )
  assert.deepEqual(f.get(), { a: { x: { n: 1 } } })
})

// (STATUS.md, "sources in two levels, the review's fixes, decided before the
// code": the family's mark) A group's, a lengthBuckets' or a distinct's keys
// are their own, yet its rows are its family's: an operand of another
// family beside it is refused in the family's words, and inside one family
// a view of rows beside one of keys of its own in words of their own.
test("two levels, the review's fixes: a set operator's operands are checked by family, then by kind of keys", () => {
  const rt = new Runtime()
  const d: any = $({ a: { x: { n: 1 } }, b: { y: { n: 2 } } }, { rows: 'grouped', runtime: rt })
  const other: any = $({ c: { z: { n: 3 } } }, { rows: 'grouped', runtime: rt })
  const flat: any = $({ x: { n: 1 } }, { runtime: rt })
  const family = (op: string) =>
    `data: ${op}() over views of two families — a source of rows in two levels keys its rows by pair, partition then row, so a set operator takes views of that one source (its partitions' views among them), never another source's or a view of one level`
  const kind = (op: string) =>
    `data: ${op}() over a view of rows and a view of keys of its own (group, lengthBuckets, distinct) of one source of rows in two levels — a view of rows keys them by pair, partition then row, a bucket view by its buckets, and a set operator joins its operands by key; take views of one kind`
  const g = (r: any) => 'g' + r.n
  const said = (f: () => unknown): string => {
    try {
      f()
    } catch (e) {
      return (e as Error).message
    }
    return 'made'
  }
  for (const op of ['union', 'intersect', 'except']) {
    const cases: [string, () => unknown, string][] = [
      ['a partition group with a group of one level', () => d.at('a').group(g)[op](flat.group(g)), family(op)],
      ['a group of one level with a partition group', () => flat.group(g)[op](d.at('a').group(g)), family(op)],
      ['a group over every row with a group of one level', () => d.group(g)[op](flat.group(g)), family(op)],
      ['a distinct over every row with a distinct of one level', () => d.distinct((r: any) => r.n)[op](flat.distinct((r: any) => r.n)), family(op)],
      ['a group with a group of another source of two levels', () => d.group(g)[op](other.group(g)), family(op)],
      ['a group over every row with a filter over every row', () => d.group(g)[op](d.filter(() => true)), kind(op)],
      ['a filter of a partition with a group of it', () => d.at('a').filter(() => true)[op](d.at('a').group(g)), kind(op)],
      ['a distinct with a filter over every row', () => d.distinct((r: any) => r.n)[op](d.filter(() => true)), kind(op)],
    ]
    assert.deepEqual(cases.map(([name, f]) => [name, said(f)]), cases.map(([name, , want]) => [name, want]))
  }
  // two bucket views of one family are of one kind: keyed by their buckets
  assert.deepEqual(d.at('a').group(g).union(d.at('b').group(g)).get(), { g1: { x: { n: 1 } }, g2: { y: { n: 2 } } })
  // and at one level a group and a filter are both keyed by text, as before
  assert.deepEqual(flat.group(g).union(flat.filter(() => true)).get(), { g1: { x: { n: 1 } }, x: { n: 1 } })
})

// (STATUS.md, "sources in two levels, the review's fixes, decided before the
// code") A source's partition lens given as an operand is the partition's
// node, as the operator's own lens is when it is a partition: made on use,
// held while the view is made, dropped with its last view. A view's
// partition lens has no node and stays refused.
test("two levels, the review's fixes: a set operator takes a source's partition lens as an operand", () => {
  const rt = new Runtime()
  const d: any = $({ a: { x: { n: 1 } }, b: { y: { n: 2 }, x: { n: 4 } } }, { rows: 'grouped', runtime: rt })
  const src = d[node] as GroupedSource<any>
  const u = d.at('a').union(d.at('b'))
  assert.deepEqual(u.get(), { a: { x: { n: 1 } }, b: { x: { n: 4 }, y: { n: 2 } } }, 'two partitions: a view over every row')
  assert.deepEqual(d.at('b').except(d.at('a')).get(), { x: { n: 4 }, y: { n: 2 } }, 'an except keeps its first operand partition')
  assert.deepEqual(d.at('a').intersect(d.at('b')).get(), {}, 'no pair is in two partitions')
  assert.deepEqual(d.filter((r: any) => r.n > 1).union(d.at('a')).get(), { a: { x: { n: 1 } }, b: { x: { n: 4 }, y: { n: 2 } } })
  assert.deepEqual(d.filter(() => true).except(d.at('a')).get(), { b: { x: { n: 4 }, y: { n: 2 } } })
  // live: a write to either partition reaches the union
  d.at('a', 'z').set({ n: 3 })
  d.at('b', 'y').remove()
  assert.deepEqual(u.get(), { a: { x: { n: 1 }, z: { n: 3 } }, b: { x: { n: 4 } } })
  // a view's partition lens: refused, as before
  assert.throws(() => d.filter(() => true).union(d.az('n').at('a')), /^Error: data: union\(\) operands must be views, got function/)
  // the partition nodes go with the last view on them
  const v = d.at('q').union(d.at('r'))
  assert.equal(src.partNodes?.has('q'), true)
  v.dispose()
  assert.equal(src.partNodes?.has('q') ?? false, false)
  assert.equal(src.partNodes?.has('r') ?? false, false)
  // a refused operand leaves no node behind
  const flat = $({ k: { n: 1 } }, { runtime: rt })
  assert.throws(() => flat.filter(() => true).union(d.at('s')), /over views of two families/)
  assert.equal(src.partNodes?.has('s') ?? false, false)
})
