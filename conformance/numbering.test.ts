// conformance/numbering.test.ts — C4 (BACKING.md section 10): two
// numberings. Two reference backings hold the same rows and get the same
// writes in the same takes, but number the rows in two different orders
// (A and B). A plain source P gets the same writes. Every operator in the
// registry (a field form where it has one, a function form that reads the
// key), every read of section 5 item 2 and every subscription of item 1 is
// built on each, and after the first state and after every take:
//
// - A against B: byte-equal, every output exactly, in the order it is
//   given: every read (an unordered view's keys too, so its JSON), every
//   subscription's first state, the rows of each commit as each consumer is
//   given them, records and wire records. Over a backing every output has
//   one order (BACKING.md section 5 item 6): an ordered view's, else the
//   text keys'. B's takes tell their rows in number order and A's in the
//   order they changed, so the rows of one commit come to data in two
//   orders. A DOM list over an unordered view is refused on A and B (the
//   refusal is checked); on P it is made.
// - Every side: what each subscription's consumer holds, folded from what it
//   was given, is what the view reads.
// - A against P: the state of each output, as sets, leaving out rows that
//   tie in an ordered view (in limit and reverse, every row), first() and
//   last() of an unordered view or where the end row ties, a fold whose
//   steps do not commute (on a plain source it folds in arrival order), and
//   a distinct whose holders of one value differ (a plain source shows the
//   first to arrive).
// - Every output runs under conform() (A and B: the view itself, inside, and
//   what its subscriptions are given, through its translator, outside).
// - The reads are made three times: after each take (and the first state),
//   inside an open batch on the same runtime that writes a plain control
//   source (the reads a server's own writes meet: every view recomputes
//   from its parents, SCHEDULE clause 2b), and from inside each take, after
//   its first item (as C3's clause 2 test reads). A against B each time;
//   the batch's reads against P too, as above.
// - One seed in four runs with overflow on (BACKING.md B5): every take with
//   rows, or every second, tells some of its rows as read-again items beside
//   notices for the others, the same rows on A and B, so every operator
//   meets read-again takes across two numberings.
//
// The outputs include views over bucket views (group and distinct: limit,
// reverse, ties, both reduce forms) and a union of a plain group view and a
// backed one on one runtime, the plain one first, so the union's want of an
// arrival order comes from its second operand (BACKING.md section 5 item
// 5). The subscriptions include connect(obj, prop) and a DOM text binding.
//
// Every key a subscription on A or B gives out is checked to be text.
// SEEDS runs below; each starts from its own seeded rows and writes.

import { test } from 'node:test'
import assert from 'node:assert'
import { installMockDom, type El } from '../render/mock-dom.ts'

const dom = installMockDom() // before any render() call

import { $, backed, batch, node, value, wireSink, handleFor, render, list, el, text, Runtime } from '../api/index.ts'
import type { RowBacking, Teller } from '../seam/backing.ts'
import { SourceNode } from '../kernel/node.ts'
import { outward } from '../kernel/textkeys.ts'
import { registry } from '../ops/registry.ts'
import { inspect } from '../devtools/index.ts'
import { RefBacking } from './backing-ref.ts'
import { conform, conformScalar } from './harness.ts'
import { Rand } from './value-kit.ts'

const SEEDS = 8 // C4's seed count: runs of TAKES takes each
const TAKES = 12

// Text keys that sort differently by UTF-16 code units, by code point, by
// locale and by number: '\u{1F600}' is two code units starting 0xD83D, so it
// sorts before '～' in JavaScript though its code point is larger.
const KEYS = [
  'a', 'b', 'B', 'aa', 'ab', 'Z', 'z', 'é', 'é', 'Ω', '～', '\u{1F600}', 'k1', 'k10', 'k2',
  '10', '9', 'x y', 'id-7', 'id-07', '_', 'ä', 'A', 'mm', 'm', 'q', 'r', 's',
]
const PROBES = ['a', '\u{1F600}', 'k10', 'never']

// ── the writes ───────────────────────────────────────────────────────────────

type Row = { n: number; g: string; s: string; f: boolean; o?: { v: number } }
type Write =
  | { op: 'set'; k: string; row: Row }
  | { op: 'field'; k: string; path: string[]; v: unknown }
  | { op: 'unfield'; k: string; path: string[] }
  | { op: 'remove'; k: string }
type Ctl = { t: number; lim: number; lo: [number, number] }
type Step = { ctl: [keyof Ctl, unknown] | null; writes: Write[]; repoint: boolean }

function newRow(r: Rand): Row {
  const row: Row = { n: r.int(10), g: r.pick(['x', 'y', 'z']), s: r.pick(['p', 'q', 'pq', 'Q', '']), f: r.chance(0.6) }
  if (r.chance(0.3)) row.o = { v: r.int(5) }
  return row
}

function plan(seed: number): { init: Record<string, Row>; steps: Step[] } {
  const r = new Rand(seed * 7919 + 13)
  const init: Record<string, Row> = {}
  for (const k of KEYS) if (r.chance(0.6)) init[k] = newRow(r)
  const model = new Map<string, Row>(Object.entries(init))
  const steps: Step[] = []
  for (let i = 0; i < TAKES; i++) {
    let ctl: Step['ctl'] = null
    if (r.chance(0.4)) {
      const which = r.pick(['t', 'lim', 'lo'] as const)
      const lo = r.int(10)
      ctl = [which, which === 't' ? r.int(10) : which === 'lim' ? r.int(7) : [lo, lo + r.int(6)]]
    }
    const writes: Write[] = []
    const count = 1 + r.int(6)
    for (let j = 0; j < count; j++) {
      const live = [...model.keys()]
      const x = r.next()
      if (x < 0.25 || live.length === 0) {
        const free = KEYS.filter((k) => !model.has(k))
        if (free.length === 0) continue
        const k = r.pick(free)
        const row = newRow(r)
        model.set(k, row)
        writes.push({ op: 'set', k, row })
      } else if (x < 0.4) {
        const k = r.pick(live)
        const row = newRow(r)
        model.set(k, row)
        writes.push({ op: 'set', k, row })
      } else if (x < 0.65) {
        const k = r.pick(live)
        const f = r.pick(['n', 'n', 'g', 's', 'f'] as const)
        const v = f === 'n' ? r.int(10) : f === 'g' ? r.pick(['x', 'y', 'z']) : f === 's' ? r.pick(['p', 'q', 'pq']) : r.chance(0.5)
        model.set(k, { ...(model.get(k) as Row), [f]: v })
        writes.push({ op: 'field', k, path: [f], v })
      } else if (x < 0.75) {
        const k = r.pick(live)
        const v = r.int(5)
        const was = model.get(k) as Row
        model.set(k, { ...was, o: { ...(was.o ?? {}), v } })
        writes.push({ op: 'field', k, path: ['o', 'v'], v })
      } else if (x < 0.83) {
        const k = r.pick(live)
        const { o: _o, ...rest } = model.get(k) as Row
        model.set(k, rest)
        writes.push({ op: 'unfield', k, path: ['o'] })
      } else {
        const k = r.pick(live)
        model.delete(k)
        writes.push({ op: 'remove', k })
      }
    }
    steps.push({ ctl, writes, repoint: i === TAKES >> 1 })
  }
  return { init, steps }
}

// ── one side: a source, its control source, its outputs ──────────────────────

type Kind = 'rows' | 'ordered' | 'scalar'
interface Out {
  name: string
  h: any
  ops: string[] // the registry operators it makes (for the coverage check)
  kind?: Kind // set once built (an ordered view says so through its order)
  parent?: any // ordered: the view whose rows its ties are counted among
  tie?: (row: any) => unknown // ordered: what two rows compare equal by
  plain?: false // left out of the comparison with P
  set?: true // a scalar whose value is an object with no order
}

const ALL_TIE = (): number => 0

const bracket = (k: string): string => '[' + k + ']'

function outputs(X: any, ctl: any, other: any, taps: { rows: any[]; ordered: any[]; group: any[] }): Out[] {
  const kf = (r: Row, k: string): boolean => (k.length + r.n) % 3 !== 0
  const gt2 = X.gt('n', 2)
  const azn = X.az('n')
  const mapped = X.map((r: Row) => r.n)
  // bucket views, and views over them: keys of their own, rows from X
  const G = X.group((r: Row) => r.s)
  const D = X.distinct((r: Row) => r.n % 5)
  // a plain group view first, a group view of X second: one runtime
  const U = other.group((r: { g: string }) => r.g).union(X.group((r: Row) => r.g))
  const size = (b: object): number => Object.keys(b).length
  const outs: Out[] = [
    { name: 'source', h: X, ops: [] },
    // row operators: a function form reading the key, field forms
    { name: 'filter(fn)', h: X.filter(kf), ops: ['filter'] },
    { name: 'filter(fn, dep)', h: X.filter((r: Row, k: string) => k < 'm' || r.n >= ctl.t[value], ctl), ops: ['filter'] },
    { name: 'map(fn)', h: X.map((r: Row, k: string) => ({ k, n: r.n, g: r.g })), ops: ['map'] },
    { name: 'gt', h: X.gt('n', 4), ops: ['gt'] },
    { name: 'lt', h: X.lt('n', 3), ops: ['lt'] },
    { name: 'gte(reactive)', h: X.gte('n', ctl.get('t')), ops: ['gte'] },
    { name: 'lte', h: X.lte('n', 6), ops: ['lte'] },
    { name: 'between', h: X.between('n', [2, 6]), ops: ['between'] },
    { name: 'between(reactive)', h: X.between('n', ctl.get('lo')), ops: ['between'] },
    // set operators, over views of the one domain
    { name: 'union', h: X.gt('n', 6).union(X.lt('n', 2)), ops: ['union', 'gt', 'lt'] },
    { name: 'intersect', h: X.filter(kf).intersect(X.gte('n', 3)), ops: ['intersect'] },
    { name: 'except', h: X.except(X.gt('n', 6)), ops: ['except'] },
    // bucket operators: their keys are their own, their members text keys
    { name: 'group(fn)', h: X.group((r: Row, k: string) => r.g + (k.length % 2)), ops: ['group'] },
    { name: 'group over lte', h: X.lte('n', 6).group((r: Row) => r.g), ops: ['group'] },
    // a control write moves many rows in one commit, in the parent's order
    { name: 'group over gte(reactive)', h: X.gte('n', ctl.get('t')).group((r: Row) => r.s), ops: ['group'] },
    { name: 'distinct over gte(reactive)', h: X.gte('n', ctl.get('t')).distinct((r: Row) => r.s), ops: ['distinct'] },
    { name: 'length(fn)', h: X.length((r: Row, k: string) => r.g + (k < 'm' ? '<' : '>')), ops: ['lengthBuckets'] },
    { name: 'distinct', h: X.distinct((r: Row) => r.g), ops: ['distinct'] },
    { name: 'distinct(n % 4)', h: X.distinct((r: Row) => r.n % 4), ops: ['distinct'] },
    // holders of one distinct key whose values differ (1 and '1'): the value
    // shown is the representative's, the smallest text key's (on P, the
    // first to arrive)
    { name: 'distinct (1 or "1")', h: X.distinct((r: Row) => (r.f ? r.n % 3 : String(r.n % 3))), ops: ['distinct'], plain: false },
    { name: 'keys', h: X.keys(), ops: ['keys'] },
    { name: 'values', h: X.values(), ops: ['values'] },
    { name: 'tap', h: X.tap((c: unknown) => taps.rows.push(c)), ops: ['tap'] },
    { name: 'mirror', h: X.filter(kf).mirror(), ops: [] },
    // ordered views
    { name: 'az', h: azn, ops: ['az'], parent: X, tie: (r) => r.n },
    { name: 'za(n, 3)', h: X.za('n', 3), ops: ['za'], parent: X, tie: (r) => r.n },
    { name: 'az(s, reactive n)', h: X.az('s', ctl.get('lim')), ops: ['az'], parent: X, tie: (r) => r.s },
    { name: 'az(cmp)', h: X.az((a: Row, b: Row) => (a.g < b.g ? -1 : a.g > b.g ? 1 : 0)), ops: ['az'], parent: X, tie: (r) => r.g },
    { name: 'za(cmp, 4)', h: X.za((a: Row, b: Row) => a.n - b.n, 4), ops: ['za'], parent: X, tie: (r) => r.n },
    { name: 'top', h: mapped.top(4), ops: ['top', 'map'], parent: mapped, tie: (r) => r },
    { name: 'limit', h: X.limit(5), ops: ['limit'], parent: X, tie: ALL_TIE },
    { name: 'limit(reactive)', h: X.limit(ctl.get('lim')), ops: ['limit'], parent: X, tie: ALL_TIE },
    { name: 'reverse', h: X.reverse(), ops: ['reverse'], parent: X, tie: ALL_TIE },
    { name: 'za over gt', h: gt2.za('n', 5), ops: ['za'], parent: gt2, tie: (r) => r.n },
    { name: 'reverse of az', h: azn.reverse(), ops: ['reverse'], parent: X, tie: ALL_TIE },
    { name: 'limit of az', h: azn.limit(4), ops: ['limit'], parent: X, tie: ALL_TIE },
    { name: 'tap of az', h: azn.tap((c: unknown) => taps.ordered.push(c)), ops: ['tap'], parent: X, tie: (r) => r.n },
    // scalars
    { name: 'sum', h: X.sum('n'), ops: ['sum'] },
    { name: 'avg', h: X.avg('n'), ops: ['avg'] },
    { name: 'length', h: X.length(), ops: ['length'] },
    { name: 'max', h: X.max('n'), ops: ['max'] },
    { name: 'min', h: X.min('n'), ops: ['min'] },
    { name: 'some(field)', h: X.some('f'), ops: ['some'] },
    { name: 'every(field)', h: X.every('f'), ops: ['every'] },
    { name: 'some(fn)', h: X.some((r: Row) => r.n > 8), ops: ['some'] },
    { name: 'every(fn)', h: X.every((r: Row) => r.n < 9), ops: ['every'] },
    { name: 'median', h: X.median('n'), ops: ['median'] },
    { name: 'percentile', h: X.percentile('n', 90), ops: ['percentile'] },
    { name: 'quantile', h: X.quantile('n', 0.25), ops: ['quantile'] },
    { name: 'reduce (commutes)', h: X.reduce((acc: number, r: Row, k: string) => acc + r.n * (k.length + 1), 0), ops: ['reduce'] },
    { name: 'reduce (text order)', h: X.reduce((acc: string, r: Row, k: string) => acc + k + ':' + r.n + ',', ''), ops: ['reduce'], plain: false },
    { name: 'reduce over az', h: azn.reduce((acc: string, _r: Row, k: string) => acc + k + ',', ''), ops: ['reduce'], plain: false },
    {
      name: 'reduce(add, remove)',
      h: X.reduce((a: number, r: Row, k: string) => a + r.n + k.length, (a: number, r: Row, k: string) => a - r.n - k.length, 0),
      ops: ['reduce'],
    },
    {
      name: 'reduce(add, remove) to an object',
      h: X.reduce(
        (a: Record<string, number>, r: Row, k: string) => ({ ...a, [k]: r.n }),
        (a: Record<string, number>, _r: Row, k: string) => {
          const o = { ...a }
          delete o[k]
          return o
        },
        () => ({}),
      ),
      ops: ['reduce'],
      set: true,
    },
    { name: 'to', h: X.to((o: object) => ({ ...o })), ops: ['to'], set: true },
    { name: 'to over az', h: azn.to((a: Row[]) => a.map((r) => r.n)), ops: ['to'] },
    // over a group view
    { name: 'group(s)', h: G, ops: ['group'] },
    { name: 'limit over group', h: G.limit(3), ops: ['limit'], parent: G, tie: ALL_TIE },
    { name: 'tap over group', h: G.tap((c: unknown) => taps.group.push(c)), ops: ['tap'] },
    { name: 'reverse over group', h: G.reverse(), ops: ['reverse'], parent: G, tie: ALL_TIE },
    { name: 'az over group (ties)', h: G.az((a: object, b: object) => size(a) - size(b)), ops: ['az'], parent: G, tie: size },
    { name: 'reduce over group', h: G.reduce((acc: string, b: object, k: string) => acc + k + ':' + Object.keys(b).join('|') + ',', ''), ops: ['reduce'], plain: false },
    {
      name: 'reduce(add, remove) over group',
      h: G.reduce((acc: string, _b: object, k: string) => acc + bracket(k), (acc: string, _b: object, k: string) => acc.replace(bracket(k), ''), ''),
      ops: ['reduce'],
      plain: false,
    },
    // over a distinct view
    { name: 'distinct(n % 5)', h: D, ops: ['distinct'] },
    { name: 'limit over distinct', h: D.limit(2), ops: ['limit'], parent: D, tie: ALL_TIE },
    { name: 'reverse over distinct', h: D.reverse(), ops: ['reverse'], parent: D, tie: ALL_TIE },
    { name: 'za over distinct (ties)', h: D.za((a: number, b: number) => (a % 2) - (b % 2)), ops: ['za'], parent: D, tie: (v) => v % 2 },
    { name: 'reduce over distinct', h: D.reduce((acc: string, v: number, k: string) => acc + k + '=' + v + ',', ''), ops: ['reduce'], plain: false },
    {
      name: 'reduce(add, remove) over distinct',
      h: D.reduce((acc: string, _v: number, k: string) => acc + bracket(k), (acc: string, _v: number, k: string) => acc.replace(bracket(k), ''), ''),
      ops: ['reduce'],
      plain: false,
    },
    // a union of a plain bucket view and a backed one
    { name: 'union of a plain group and a backed group', h: U, ops: ['union', 'group'] },
    { name: 'limit over that union', h: U.limit(3), ops: ['limit'], parent: U, tie: ALL_TIE },
    { name: 'reverse over that union', h: U.reverse(), ops: ['reverse'], parent: U, tie: ALL_TIE },
  ]
  return outs
}

interface Side {
  name: 'A' | 'B' | 'P'
  X: any
  ctl: any
  outs: Out[]
  taps: { rows: any[]; ordered: any[]; group: any[] }
  subs: Sub[] // every subscription, in the order made
  run(step: Step, after: () => void): void // the step's actions, after() past each one
  inBatch(t: number, read: () => void): void // read() inside an open batch that writes ctl's t
  inTake: Shown | null // A and B: what show() read from inside the last take (after its first item)
  told: { again: number; mixed: number } // A and B: read-again items told, and takes that mixed them with notices
}

// ── canonical forms ──────────────────────────────────────────────────────────

const J = (v: unknown): string => JSON.stringify(v) ?? 'undefined'
// a value with no order: its top-level entries as a sorted set
function asSet(v: unknown): string {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return J(v)
  return J(Object.entries(v as object).map(([k, x]) => J([k, x])).sort())
}
const sorted = (xs: string[]): string => J(xs.slice().sort())

// ── subscriptions: what they give, what their consumer holds ─────────────────

interface Sub {
  name: string
  form: 'pairs' | 'value' | 'list' // what the consumer holds: rows by key, a value, a list's rows
  out: Out
  log: string[] // A against B: the first state, then each commit's canonical form
  cut(): void // close the commit in flight (records and wire records come flat)
  held(): string // what the consumer holds, canonical, to compare with the read
  keys: unknown[] // every key it gave out (A and B: each must be text)
}

function setLeaf(v: any, path: readonly (string | number)[], leaf: unknown): any {
  if (path.length === 0) return leaf
  const c = Array.isArray(v) ? v.slice() : { ...(v ?? {}) }
  c[path[0]] = setLeaf(c[path[0]], path.slice(1), leaf)
  return c
}
function delLeaf(v: any, path: readonly (string | number)[]): any {
  if (v === null || typeof v !== 'object') return v
  const c = Array.isArray(v) ? v.slice() : { ...v }
  if (path.length === 1) delete c[path[0]]
  else c[path[0]] = delLeaf(c[path[0]], path.slice(1))
  return c
}

// The read a subscription's consumer must end up holding.
function readPairs(h: any): [string, unknown][] {
  const out: [string, unknown][] = []
  h.each((k: string, row: unknown) => out.push([k, row]))
  return out
}
const pairsCanon = (ps: [string, unknown][], ordered: boolean): string =>
  ordered ? J(ps) : sorted(ps.map((p) => J(p)))

function sinkSub(o: Out): Sub {
  const log: string[] = []
  const keys: unknown[] = []
  const rows = new Map<string, unknown>()
  let order: string[] | null = null
  o.h.sink({
    wantsOrder: true,
    init(snap: Map<string, unknown>, ord?: string[]) {
      for (const [k, v] of snap) {
        keys.push(k)
        rows.set(k, v)
      }
      order = ord ? ord.slice() : null
      log.push('init ' + J(ord ? ord.map((k) => [k, snap.get(k)]) : [...snap]))
    },
    apply(b: any) {
      const ds: string[] = []
      for (const d of b.rows) {
        keys.push(d.key)
        ds.push(J(d))
        if (d.op === 'remove') rows.delete(d.key)
        else rows.set(d.key, d.row)
      }
      if (b.order !== undefined) {
        order ??= []
        for (const od of b.order) {
          keys.push(od.key)
          if (od.op === 'orderRemove') order.splice(order.indexOf(od.key), 1)
          else if (od.op === 'orderInsert') order.splice(od.index, 0, od.key)
          else {
            order.splice(order.indexOf(od.key), 1)
            order.splice(od.index, 0, od.key)
          }
        }
      }
      log.push(`seq ${b.seq} rows ${J(ds)} order ${J(b.order ?? null)}`)
    },
  })
  return {
    name: o.name + ' sink',
    form: 'pairs',
    out: o,
    log,
    cut() {},
    keys,
    held: () => (order !== null ? J(order.map((k) => [k, rows.get(k)])) : sorted([...rows].map((p) => J(p)))),
  }
}

// v2 records (connect([]), and tap's): positional on an ordered view
function recordsSub(name: string, o: Out, recs: any[], ordered: () => boolean): Sub {
  const log: string[] = []
  const keys: unknown[] = []
  let seen = 0
  let held: any = undefined
  const fold = (r: any): void => {
    if (r.type === 'move') {
      const [x] = held.splice(r.from, 1)
      held.splice(r.to, 0, x)
    } else if (r.type === 'insert') {
      if (Array.isArray(held)) held.splice(r.at, 0, r.value)
      else held = { ...held, [r.at]: r.value }
    } else if (r.type === 'remove') {
      if (r.key.length === 0) held = undefined
      else if (r.key.length === 1 && Array.isArray(held)) held.splice(Number(r.key[0]), 1)
      else if (r.key.length === 1) {
        held = { ...held }
        delete held[r.key[0]]
      } else held = delLeaf(held, Array.isArray(held) ? [Number(r.key[0]), ...r.key.slice(1)] : r.key)
    } else {
      // update
      if (r.key.length === 0) held = r.value
      else held = setLeaf(held, Array.isArray(held) ? [Number(r.key[0]), ...r.key.slice(1)] : r.key, r.value)
    }
  }
  const sub: Sub = {
    name,
    form: 'value',
    out: o,
    log,
    keys,
    cut() {
      if (recs.length === seen) return
      const part = recs.slice(seen)
      seen = recs.length
      for (const r of part) {
        if (r.type === 'insert' && !ordered()) keys.push(r.at)
        else if (r.type !== 'move' && r.key.length > 0 && !ordered()) keys.push(r.key[0])
        fold(r)
      }
      log.push(J(part)) // exactly: the records' order and every value's key order
    },
    held: () => (o.kind === 'scalar' ? (o.set ? asSet(held) : J(held)) : ordered() ? J(held) : asSet(held)),
  }
  return sub
}

function wireSub(o: Out): Sub {
  const log: string[] = []
  const keys: unknown[] = []
  const rows = new Map<string, unknown>()
  let order: string[] | null = null
  wireSink(o.h, (w: any) => {
    for (const r of w.records) {
      keys.push(r.k)
      if (r.t === 'add') {
        rows.set(r.k, r.v)
        if (r.at !== undefined) (order ??= []).splice(r.at, 0, r.k)
      } else if (r.t === 'remove' && r.path === undefined) {
        rows.delete(r.k)
        if (order !== null && order.includes(r.k)) order.splice(order.indexOf(r.k), 1)
      } else if (r.t === 'remove') rows.set(r.k, delLeaf(rows.get(r.k), r.path))
      else if (r.t === 'update') rows.set(r.k, setLeaf(rows.get(r.k), r.path, r.v))
      else if (r.t === 'move') {
        order!.splice(r.from, 1)
        order!.splice(r.to, 0, r.k)
      }
    }
    log.push(`${w.keyDomain} seq ${w.seq} ${J(w.records)}`)
  })
  return {
    name: o.name + ' wireSink',
    form: 'pairs',
    out: o,
    log,
    cut() {},
    keys,
    held: () => (order !== null ? J(order.map((k) => [k, rows.get(k)])) : sorted([...rows].map((p) => J(p)))),
  }
}

// A list over an unordered view on A or B is refused when made, and leaves
// nothing in its host (BACKING.md section 5 item 6): null, no subscription.
function listSub(o: Out, backedSide: boolean): Sub | null {
  const host = dom.document.createElement('ul') as El
  const keys: unknown[] = []
  const make = (): void => {
    render(host, list(o.h, (row: unknown, key: string) => (keys.push(key), el('li', null, J([key, row])))))
  }
  if (backedSide && o.kind !== 'ordered') {
    assert.throws(make, /list\(\) over an unordered view whose rows came from a backed source .* order the view last \(az or za after any filter\)/, `${o.name}: a list over it is refused`)
    assert.strictEqual(host.children.length, 0, `${o.name}: a refused list leaves nothing`)
    return null
  }
  make()
  const texts = (): string[] => host.children.filter((c) => c.tag === 'li').map((c) => c.text)
  const log: string[] = []
  return {
    name: o.name + ' list',
    form: 'list',
    out: o,
    log,
    cut() {
      log.push(J(texts()))
    },
    keys,
    held: () => (o.kind === 'ordered' ? `[${texts().join(',')}]` : sorted(texts())),
  }
}

// A value with no order compared as a set, an ordered one exactly: what a
// consumer of the whole value holds, canonical.
function valueCanon(o: Out, v: unknown): string {
  if (o.kind === 'scalar') return o.set ? asSet(v) : J(v)
  return o.kind === 'ordered' ? J(v) : asSet(v)
}

// connect(obj, prop): the whole value, read again at each commit
function objSub(o: Out): Sub {
  const log: string[] = []
  let cur: unknown
  const obj = {}
  Object.defineProperty(obj, 'v', {
    enumerable: true,
    get: () => cur,
    set: (x: unknown) => {
      cur = x
      log.push(J(x))
    },
  })
  o.h.connect(obj, 'v')
  return { name: o.name + ' connect(obj, prop)', form: 'value', out: o, log, cut() {}, keys: [], held: () => valueCanon(o, cur) }
}

// a DOM text binding of the value's JSON (it reads the value as
// connect(obj, prop) does: a few outputs of each kind are enough)
const TEXT_BOUND = new Set(['source', 'filter(fn)', 'group(fn)', 'keys', 'az', 'limit over group', 'sum', 'to', 'union of a plain group and a backed group'])
function textSub(o: Out): Sub {
  const host = dom.document.createElement('p') as El
  render(host, text(o.h, (v: unknown) => J(v)))
  const now = (): unknown => (host.text === 'undefined' ? undefined : JSON.parse(host.text))
  const log: string[] = []
  return {
    name: o.name + ' text binding',
    form: 'value',
    out: o,
    log,
    cut() {
      log.push(J(now()))
    },
    keys: [],
    held: () => valueCanon(o, now()),
  }
}

// connectPath on a source's row: records relative to the row
function pathSub(X: any, k: string): Sub {
  const recs: any[] = []
  X.get(k).connect(recs)
  const o: Out = { name: `source.get(${J(k)})`, h: X.get(k), ops: [], kind: 'scalar' }
  return recordsSub(o.name + ' connect', o, recs, () => false)
}

// The rows of the plain source beside X on its runtime (a plain group view
// of it is the union's first operand).
const OTHER = { o1: { g: 'x' }, o2: { g: 'w' }, o3: { g: 'v' }, o4: { g: 'x' } }

// A reference backing as data meets it, with `hook` run (once) after the
// next item data is told, a notice or a read-again item: a read from inside
// a take.
function hooked(ref: RefBacking, hook: { after: (() => void) | null }): RowBacking {
  const after = (): void => {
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
          after()
        },
        again: (...a) => {
          t.again(...a)
          after()
        },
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
}

function build(name: Side['name'], init: Record<string, Row>, seed: number): Side & { backing?: RefBacking } {
  const ctlInit: Ctl = { t: 3, lim: 4, lo: [2, 6] }
  let X: any
  let ctl: any
  let other: any
  let backing: RefBacking | undefined
  let inBatch: Side['inBatch']
  const hook: { after: (() => void) | null } = { after: null }
  if (name === 'P') {
    X = $(structuredClone(init))
    ctl = $(structuredClone(ctlInit))
    other = $(structuredClone(OTHER))
    inBatch = (t, read) => batch(() => {
      ctl.set('t', t)
      read()
    })
  } else {
    // A and B: two numberings of the same rows; half the runs give freed
    // places to new keys (B6), half hand out Node Buffers, and one in four
    // tells some rows of its takes as read-again items beside notices for
    // the others (B5's overflow)
    backing = new RefBacking({
      rows: structuredClone(init),
      numbering: name === 'A' ? { seed: seed * 2 + 1 } : seed % 3 === 0 ? 'arrival' : { seed: seed * 2 + 2 },
      reuse: seed % 2 === 1,
      nodeBuffers: seed % 4 >= 2,
      // B's takes tell their rows in number order, A's in the order they
      // changed: the rows of one commit come in two orders
      tell: name === 'B' ? 'number' : 'change',
      overflow: seed % 4 === 3 ? 1 + ((seed >> 2) & 1) : 0, // 3: every take, 7: every second
    })
    const rt = new Runtime()
    X = backed(hooked(backing, hook), { runtime: rt })
    ctl = handleFor(new SourceNode(rt, structuredClone(ctlInit)))
    other = handleFor(new SourceNode(rt, structuredClone(OTHER)))
    inBatch = (t, read) => rt.batch(() => {
      ctl.set('t', t)
      read()
    })
  }
  const taps = { rows: [] as any[], ordered: [] as any[], group: [] as any[] }
  const outs = outputs(X, ctl, other, taps)
  const subs: Sub[] = []
  for (const o of outs) {
    o.kind = o.h[node].kind === 'scalar' ? 'scalar' : o.h[node].currentOrder() !== null ? 'ordered' : 'rows'
    if (o.kind === 'ordered') assert.ok(o.tie !== undefined && o.parent !== undefined, `${o.name}: an ordered output names its ties`)
    // conform() everything: the view itself, and on A and B its edge too
    if (o.kind === 'scalar') conformScalar(o.h[node])
    else {
      conform(o.h[node])
      if (name !== 'P') conform(outward(o.h[node]) as any)
    }
    subs.push(objSub(o))
    if (TEXT_BOUND.has(o.name)) subs.push(textSub(o))
    if (o.kind === 'scalar') {
      const recs: any[] = []
      o.h.connect(recs)
      subs.push(recordsSub(o.name + ' connect', o, recs, () => false))
      continue
    }
    subs.push(sinkSub(o))
    const recs: any[] = []
    o.h.connect(recs)
    subs.push(recordsSub(o.name + ' connect([])', o, recs, () => o.kind === 'ordered'))
    const fnRecs: any[] = []
    o.h.connect({}, (r: unknown) => fnRecs.push(r))
    subs.push(recordsSub(o.name + ' connect(anchor, fn)', o, fnRecs, () => o.kind === 'ordered'))
    subs.push(wireSub(o))
    const l = listSub(o, name !== 'P')
    if (l !== null) subs.push(l)
  }
  const tapOut = outs.find((o) => o.name === 'tap') as Out
  const tapAz = outs.find((o) => o.name === 'tap of az') as Out
  subs.push(recordsSub('tap records', tapOut, taps.rows, () => false))
  subs.push(recordsSub('tap of az records', tapAz, taps.ordered, () => true))
  subs.push(recordsSub('tap over group records', outs.find((o) => o.name === 'tap over group') as Out, taps.group, () => false))
  for (const k of PROBES) subs.push(pathSub(X, k))
  const mirror = (outs.find((o) => o.name === 'mirror') as Out).h
  // the views above are the first listeners; this empty take turns
  // listening on (B5), so every take below is told in full
  backing?.take()

  const apply = (w: Write): void => {
    if (backing !== undefined) {
      if (w.op === 'set') backing.set(w.k, structuredClone(w.row))
      else if (w.op === 'field') backing.write(w.k, w.path, w.v)
      else if (w.op === 'unfield') backing.remove(w.k, w.path)
      else backing.remove(w.k)
      return
    }
    if (w.op === 'set') X.set(w.k, structuredClone(w.row))
    else if (w.op === 'field') {
      let h = X.get(w.k)
      for (const p of w.path.slice(0, -1)) h = h.get(p)
      h.set(w.path[w.path.length - 1], w.v)
    } else if (w.op === 'unfield') {
      let h = X.get(w.k)
      for (const p of w.path) h = h.get(p)
      h.remove()
    } else X.get(w.k).remove()
  }
  const side: Side & { backing?: RefBacking } = {
    name,
    X,
    ctl,
    outs,
    taps,
    subs,
    backing,
    inBatch,
    inTake: null,
    told: { again: 0, mixed: 0 },
    run(step, after) {
      if (step.ctl !== null) {
        ctl.set(step.ctl[0], structuredClone(step.ctl[1]))
        after()
      }
      side.inTake = null
      if (backing !== undefined) {
        for (const w of step.writes) apply(w)
        hook.after = () => {
          side.inTake = show(side)
        }
        const r = backing.take()
        hook.after = null
        side.told.again += r.again
        if (r.again > 0 && r.again < r.items) side.told.mixed++
      } else batch(() => step.writes.forEach(apply))
      after()
      if (step.repoint) {
        mirror.set(X.gt('n', 4))
        after()
      }
    },
  }
  return side
}

// ── what each side shows, after the first state and after each take ──────────

interface Shown {
  reads: Map<string, string> // A against B: exact strings
  plain: Map<string, string> // A against P: sets, ties left out
}

function tied(o: Out): Set<string> {
  const counts = new Map<string, string[]>()
  o.parent.each((k: string, row: unknown) => {
    const t = J(o.tie!(row))
    counts.set(t, [...(counts.get(t) ?? []), k])
  })
  const out = new Set<string>()
  for (const ks of counts.values()) if (ks.length > 1) for (const k of ks) out.add(k)
  return out
}

function show(side: Side): Shown {
  const reads = new Map<string, string>()
  const plain = new Map<string, string>()
  for (const o of side.outs) {
    const h = o.h
    const at = (what: string, v: string, p: string | null = v): void => {
      reads.set(`${o.name} ${what}`, v)
      if (p !== null && o.plain !== false) plain.set(`${o.name} ${what}`, p)
    }
    if (o.kind === 'scalar') {
      // A against B exactly; against P, a value with no order as a set
      const c = J(h[value])
      const i = J(inspect(h).value)
      at('[value]', c, o.set ? asSet(h[value]) : c)
      at('inspect', i, o.set ? asSet(inspect(h).value) : i)
      continue
    }
    const ordered = o.kind === 'ordered'
    const pairs = readPairs(h)
    const out = ordered ? tied(o) : new Set<string>()
    const fair = (ps: [string, unknown][]): string => sorted(ps.filter(([k]) => !out.has(k)).map((p) => J(p)))
    const v = h[value]
    at('[value]', J(v), ordered ? null : asSet(v))
    at('snapshot()', J(h.snapshot()), null)
    at('each', J(pairs), fair(pairs))
    at('rowCount', String(h.rowCount()))
    at('inspect', J(inspect(h).value), null)
    // first() and last(): an ordered view's ends; an unordered view's
    // smallest and largest text key (left out against P, as is an end that
    // ties). Each read once: over a backed source every read is a backing
    // call and a decode, with no memo.
    const ends = ordered ? [pairs[0], pairs[pairs.length - 1]] : [undefined, undefined]
    const first = J(h.first()[value])
    const last = J(h.last()[value])
    at('first()', first, ordered && (ends[0] === undefined || !out.has(ends[0][0])) ? first : null)
    at('last()', last, ordered && (ends[1] === undefined || !out.has(ends[1][0])) ? last : null)
    // child reads: a text key coming in
    for (const k of PROBES) {
      const leave = ordered && out.has(k)
      const row = J(h.get(k)[value])
      const n = J(h.get(k).get('n')[value])
      at(`get(${J(k)})`, row, leave ? null : row)
      at(`get(${J(k)}).get('n')`, n, leave ? null : n)
    }
  }
  return { reads, plain }
}

// Every subscription's consumer holds what the view reads. An output has
// several subscriptions; it is read once (its rows once, its value once).
function heldIsRead(side: Side, where: string): void {
  const reads = new Map<Out, { pairs?: [string, unknown][]; v?: { v: unknown } }>()
  const of = (o: Out) => reads.get(o) ?? (reads.set(o, {}), reads.get(o)!)
  const pairsOf = (o: Out): [string, unknown][] => (of(o).pairs ??= readPairs(o.h))
  const valueOf = (o: Out): unknown => (of(o).v ??= { v: o.h[value] }).v
  for (const s of side.subs) {
    const o = s.out
    let read: string
    if (o.kind === 'scalar') read = o.set ? asSet(valueOf(o)) : J(valueOf(o))
    else if (s.form === 'list') {
      const ps = pairsOf(o).map((p) => J(p))
      read = o.kind === 'ordered' ? `[${ps.join(',')}]` : sorted(ps)
    } else if (s.form === 'value') read = o.kind === 'ordered' ? J(valueOf(o)) : asSet(valueOf(o))
    else read = pairsCanon(pairsOf(o), o.kind === 'ordered')
    assert.strictEqual(s.held(), read, `${where}: side ${side.name}: ${s.name} holds what the view does not read`)
  }
}

function compare(a: Map<string, string>, b: Map<string, string>, where: string, an: string, bn: string): void {
  assert.deepStrictEqual([...b.keys()], [...a.keys()])
  for (const [k, v] of a) assert.strictEqual(b.get(k), v, `${where}: ${k}: ${an} and ${bn} differ`)
}

function textKeysOnly(side: Side, where: string): void {
  for (const s of side.subs)
    for (const k of s.keys) assert.strictEqual(typeof k, 'string', `${where}: side ${side.name}: ${s.name} gave out the key ${String(k)} (${typeof k})`)
}

test(`C4: two numberings give the same outputs, and agree with a plain source (${SEEDS} seeded runs of ${TAKES} takes)`, () => {
  const covered = new Set<string>()
  let inTakes = 0 // takes read from inside, after their first item
  let agains = 0 // read-again items told on A in overflow's seeds
  for (let seed = 1; seed <= SEEDS; seed++) {
    const { init, steps } = plan(seed)
    const sides = (['A', 'B', 'P'] as const).map((n) => build(n, init, seed))
    const [A, B, P] = sides
    for (const o of A.outs) for (const op of o.ops) covered.add(op)
    let reads = 0
    const check = (where: string): void => {
      // inside an open batch that writes the control source: every view
      // recomputes from its parents (clause 2b); then its commit runs
      const t = (seed * 3 + reads++) % 10
      const mid = sides.map((s) => {
        let shown: Shown | null = null
        s.inBatch(t, () => {
          shown = show(s)
        })
        return shown as unknown as Shown
      })
      compare(mid[0].reads, mid[1].reads, `${where}, inside a batch`, 'A', 'B')
      compare(mid[0].plain, mid[2].plain, `${where}, inside a batch`, 'A', 'P')
      for (const s of sides) s.subs.forEach((x) => x.cut())
      const [sa, sb, sp] = sides.map(show)
      compare(sa.reads, sb.reads, where, 'A', 'B')
      compare(sa.plain, sp.plain, where, 'A', 'P')
      for (let i = 0; i < A.subs.length; i++)
        assert.deepStrictEqual(B.subs[i].log, A.subs[i].log, `${where}: ${A.subs[i].name}: A and B were given different streams`)
      for (const s of sides) heldIsRead(s, where)
      textKeysOnly(A, where)
      textKeysOnly(B, where)
      // the numberings differ (else the run proves nothing)
    }
    check(`seed ${seed}, first state`)
    const nums = (s: typeof A): number[] => KEYS.map((k) => (s.backing as RefBacking).numOf(k))
    let differ = false
    steps.forEach((step, i) => {
      for (const s of sides) s.run(step, () => s.subs.forEach((x) => x.cut()))
      // from inside the take, after its first item: A and B alike
      assert.strictEqual(A.inTake === null, B.inTake === null, `seed ${seed}, take ${i + 1}: one side read inside its take, the other did not`)
      if (A.inTake !== null) {
        compare(A.inTake.reads, (B.inTake as Shown).reads, `seed ${seed}, take ${i + 1}, inside the take`, 'A', 'B')
        inTakes++
      }
      check(`seed ${seed}, take ${i + 1}`)
      if (J(nums(A)) !== J(nums(B))) differ = true
    })
    assert.ok(differ, `seed ${seed}: A and B numbered the rows alike`)
    // overflow's seeds: read-again items came, beside notices in one take
    // (the same on A and B: the same rows are picked by text key)
    assert.deepStrictEqual(B.told, A.told, `seed ${seed}: A and B were told different read-again items`)
    if (seed % 4 === 3) {
      assert.ok(A.told.mixed >= 2, `seed ${seed}: overflow mixed read-again items with notices in only ${A.told.mixed} takes`)
      agains += A.told.again
    } else assert.strictEqual(A.told.again, 0, `seed ${seed}: a read-again item came without overflow`)
  }
  assert.ok(agains >= 20, `only ${agains} read-again items across overflow's seeds`)
  assert.strictEqual(inTakes, SEEDS * TAKES, 'every take was read from inside')
  const missing = [...registry.keys()].filter((n) => !covered.has(n))
  assert.deepStrictEqual(missing, [], 'every registry operator is built')
})
