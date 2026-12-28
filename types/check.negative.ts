// types/check.negative.ts — NEGATIVE fixtures: every `@ts-expect-error`
// marks a pattern that MUST NOT type-check. tsc fails the gate both ways:
// a marked line that compiles clean reports TS2578 ("Unused '@ts-expect-error'
// directive"), and an unmarked line that errors fails normally — so this file
// locks in the surface's REJECTIONS (the half a positive fixture can't guard,
// and how a type that silently widens to `any` gets caught). v2 idiom
// (types/check.negative.ts) carried over to v3; since the lens (data 5, D2)
// its lines are the lens's (fero's E-55 claim 5: a wrong field, a wrong
// value, a write on a view, an operator below a root, `await lens` used as
// a value, and each verb the switch took away).

import { typedDollar as $, typedBacked as backed, typedRowOf as rowOf, typedBytesPerRow as bytesPerRow, typedScope as scope, value } from './surface.ts'
import type { RowBacking, RowNumber, SourceOpts, SurfaceDataNode } from './surface.ts'

type Row = { region: string; val: number; nested: { deep: number } }
const d = $({
  a: { region: 'north', val: 10, nested: { deep: 1 } },
  b: { region: 'south', val: 20, nested: { deep: 2 } },
} as Record<string, Row>)
const fixed = $({ a: { on: true }, b: { on: false } })
const prices = $([10, 20, 30])
const north = d.filter((r) => r.region === 'north')

// ── bare assignment / delete are NOT writes (the owner's L3) ─────────────────
// @ts-expect-error — a step is readonly: write with d.at('a').set(row)
d.a = d.b
// @ts-expect-error — a leaf step is readonly: write with d.a.val.set(13)
d.a.val = 13
// @ts-expect-error — [value] is read-only
d[value] = {}
// @ts-expect-error — delete is not a write: d.at('a').remove()
delete d.a
// @ts-expect-error — fixed-shape steps are readonly too
fixed.a.on = true
// @ts-expect-error — operator-view steps are readonly (no bare assignment either)
north.a.val = 5

// ── a wrong field, a wrong value (E-55 claim 5's first two) ──────────────────
// @ts-expect-error — 'nme' is no field of the fixed-shape row
fixed.a.nme.set(true)
// @ts-expect-error — a string is not assignable to the number leaf 'val'
d.a.val.set('yes')
// @ts-expect-error — a partial row is not a Row (nested missing)
d.at('a').set({ region: 'x', val: 1 })
// @ts-expect-error — deep leaf writes are type-checked as well
d.a.nested.deep.set('deep')
// @ts-expect-error — raf()'s writer takes the leaf's type
d.a.val.raf()('ten')
// @ts-expect-error — insert takes the row type
d.insert(42)
// @ts-expect-error — patch pairs are [key, row]-typed
d.patch([['a', 42]])

// ── the verbs the switch took away ───────────────────────────────────────────
// @ts-expect-error — get(k) is gone: the key step is at(k) or d[k]
d.get('a')
// @ts-expect-error — set(k, v) is gone: d.at(k).set(v)
d.a.set('val', 12)
// @ts-expect-error — a root takes no set(v): a row is written at its path
d.set({ a: { region: 'x', val: 0, nested: { deep: 0 } } })
// @ts-expect-error — update(v) is gone: set(v) at the path
d.a.val.update(11)
// @ts-expect-error — remove() at a source's root: remove at a row's path
d.remove()
// @ts-expect-error — tap is gone: connect(fn) does its job
d.tap(() => {})
// @ts-expect-error — sink(fn) is connect(fn) now
d.sink((_v: unknown, _c: unknown) => {})
// @ts-expect-error — connect(anchor, fn) is gone: connect(fn) with c.recs()
d.connect({}, (r: unknown) => void r)
// @ts-expect-error — the traps that read rows went: a lens is not iterable
for (const r of d) void r
// @ts-expect-error — nor spread
const spread: number[] = [...prices]
// @ts-expect-error — `await lens` is the lens, not its value: read with get()
const awaited: number = await d.a.val
// @ts-expect-error — a probe-named key is no step (it reads undefined): at('then')
$({ then: { n: 1 } }).then.get()

// ── a root's verbs are not at a path ─────────────────────────────────────────
// (the runtime refuses each below a root)
// @ts-expect-error — no operator below a root (E-55 claim 5: a method below its place)
d.a.filter((r: Row) => true)
// @ts-expect-error — no sort below a root
d.a.az('val')
// @ts-expect-error — no each() at a path
d.a.each(() => {})
// @ts-expect-error — no rowCount() at a path
d.a.rowCount()
// @ts-expect-error — no first() at a path
d.a.first()
// @ts-expect-error — no mirror() at a path
d.a.mirror()
// @ts-expect-error — no dispose() at a path: it ends the view, on its root
d.a.dispose()
// @ts-expect-error — no sink() at a path
d.a.sink({ apply: () => {} })
// @ts-expect-error — insert is a root write
d.a.insert({ region: 'x', val: 0, nested: { deep: 0 } })
// @ts-expect-error — ingest is a root write
d.a.ingest([])

// ── wrong column names (ColOf key-checking) ──────────────────────────────────
// @ts-expect-error — 'amont' is not a column of Row
d.sum('amont')
// @ts-expect-error — 'typo' is not a column (sort)
d.az('typo')
// @ts-expect-error — 'typo' is not a column (compare)
d.gt('typo', 3)
// @ts-expect-error — 'typo' is not a column (between)
d.between('typo', [0, 1])
// @ts-expect-error — 'typo' is not a column (max)
d.max('typo')

// ── wrong value types in operator args ───────────────────────────────────────
// @ts-expect-error — between bounds are numeric
d.between('val', ['a', 'b'])
// @ts-expect-error — the threshold is typed from the column (number, not string)
d.gt('val', 'high')
// @ts-expect-error — a window size is Reactive<number>, not a string
d.za('val', 'ten')
// @ts-expect-error — a View<string> lens is not a Reactive<number> threshold
d.gt('val', $({ s: 'x' }).s)
// @ts-expect-error — the predicate row is Row, not any ('bogus' does not exist)
d.filter((r) => r.bogus > 3)
// @ts-expect-error — map's row is typed too
d.map((r) => r.bogus)
// @ts-expect-error — reduce's init is a plain identity element, never a view
d.reduce((acc: number, r) => acc + r.val, d.sum('val'))

// ── aggregate value types are precise (never `any`) ──────────────────────────
// @ts-expect-error — max('region') is string | undefined, not number
const _m1: number = d.max('region')[value]
// @ts-expect-error — avg may be undefined on the empty set
const _m2: number = d.avg('val').get()
// @ts-expect-error — some() is a boolean scalar, not a number
const _m3: number = d.some((r) => r.val > 0)[value]

// ── calling operators on scalars ─────────────────────────────────────────────
// @ts-expect-error — a Scalar<number> has no row operators
d.length().filter((r: unknown) => r)
// @ts-expect-error — a Scalar<number> has no sort
d.sum('val').za('val')
// @ts-expect-error — a Scalar<number> has no steps
d.length().val
// @ts-expect-error — a Scalar has no each()
d.length().each(() => {})

// ── operator views are read-only projections ─────────────────────────────────
// @ts-expect-error — no set on an operator view's row (write through the source)
north.a.set({ region: 'x', val: 0, nested: { deep: 0 } })
// @ts-expect-error — no set on a field of it either (E-55 claim 5: a write where none is offered)
north.a.val.set(5)
// @ts-expect-error — no remove on an operator view's row
north.at('a').remove()
// @ts-expect-error — no raf on an operator view's row
north.a.val.raf()
// @ts-expect-error — no insert on an operator view
north.insert({ region: 'x', val: 0, nested: { deep: 0 } })
// @ts-expect-error — no patch on an operator view
north.patch([['a', { region: 'x', val: 0, nested: { deep: 0 } }]])
// @ts-expect-error — a view's first() is read-only
north.first().val.set(1)

// ── addressing mistakes ──────────────────────────────────────────────────────
// @ts-expect-error — use [value] (the symbol), not .value — no key named 'value' here
fixed.value
// @ts-expect-error — at() takes text or number keys
d.at(Symbol('k'))
// @ts-expect-error — a mirror repoints only to a view of the SAME shape
d.mirror().set(prices)
// @ts-expect-error — v2's length(fn) histogram is not on the v3 surface (lengthBuckets gap)
d.length((r: Row) => r.region)
// @ts-expect-error — 'join' is RESERVED but unimplemented: no signature yet (d.join is a step, not callable)
d.join(north)
// @ts-expect-error — 'page' is RESERVED but unimplemented: no signature yet
d.page(2)
// @ts-expect-error — a link's options are { signal } (no until: data's links end at disconnect, a signal, a break or a scope)
d.connect(() => {}, { until: 1 })
// @ts-expect-error — a link's signal is an AbortSignal, not any object with aborted
d.connect(() => {}, { signal: { aborted: false } })
// @ts-expect-error — a scalar's entry has no key: it is undefined, never a RowKey
d.sum('val').connect((_v, c) => { const k: string | number = c.diff[0].key; void k })
// @ts-expect-error — a probe name is no step on a Record source either (it reads undefined)
d.then.get()
declare const anyD: import('./surface.ts').Data<any>
// @ts-expect-error — nor on an any source
anyD.toJSON.get()
// @ts-expect-error — an ordered view of an object-born source has no position steps: its steps are its keys
$({ a: { region: 'n', val: 1, nested: { deep: 1 } } }).az('val')[0]

// ── backed (data 5): every write verb is absent (the runtime throws on each) ──
const bk = backed<Row>(null as unknown as RowBacking)
// @ts-expect-error — set() on a backed row: its rows change only in its backing
bk.at('a').set({ region: 'x', val: 0, nested: { deep: 0 } })
// @ts-expect-error — set() on a backed field
bk.a.val.set(1)
// @ts-expect-error — remove() on a backed row
bk.at('a').remove()
// @ts-expect-error — insert() on a backed source
bk.insert({ region: 'x', val: 0, nested: { deep: 0 } })
// @ts-expect-error — ingest() on a backed source
bk.ingest([])
// @ts-expect-error — a plain number is not a row number (only a backing gives one out)
const rn: RowNumber = 3
// @ts-expect-error — BackedOpts' runtime is a Runtime, not a name
backed<Row>(null as unknown as RowBacking, { runtime: 'default' })
// @ts-expect-error — nor a plain object with a seq and a batch(): the Runtime class itself
backed<Row>(null as unknown as RowBacking, { runtime: { seq: 0, batch: <R>(fn: () => R): R => fn() } })

// ── $(value, { runtime, name }) (data 5) ────────────────────────────────────
// @ts-expect-error — SourceOpts' runtime is the Runtime class itself, not a plain object
$({ a: 1 }, { runtime: { seq: 0, batch: <R>(fn: () => R): R => fn() } })
// @ts-expect-error — SourceOpts has a name and a runtime, and nothing else
$({ a: 1 }, { name: 'x', origin: Symbol('o') })
// @ts-expect-error — the name is text
const badOpts: SourceOpts = { name: 1 }

// ── rowOf (data 5) ──────────────────────────────────────────────────────────
// @ts-expect-error — the row may be missing: undefined is part of the result
const rowOfSure: Row = rowOf(d, 'a')
// @ts-expect-error — an array-born source's keys are numbers
rowOf(prices, 'first')
// @ts-expect-error — an object-born source's keys are text
rowOf(d, 0)
// @ts-expect-error — a key the source's type does not have
rowOf(fixed, 'c')
// @ts-expect-error — a view's row is its row type, never any
const rowOfNum: number | undefined = rowOf(north, 'a')
// @ts-expect-error — a view's row may be missing too: undefined is part of the result
const rowOfViewSure: Row = rowOf(north, 'a')
// @ts-expect-error — a backed row may be missing: undefined is part of the result
const rowOfBackedSure: Row = rowOf(bk, 'a')
const rawNode = null as unknown as SurfaceDataNode<Row> // a raw node, as lens[node] gives one
// @ts-expect-error — a raw node's row may be missing: undefined is part of the result
const rowOfNodeSure: Row = rowOf(rawNode, 'a')
// @ts-expect-error — a raw node's row is its row type, never any
const rowOfNodeNum: number | undefined = rowOf(rawNode, 'a')
// @ts-expect-error — a scalar has no rows
rowOf(d.sum('val'), 'a')
// @ts-expect-error — a path lens is an address, not a view
rowOf(d.a, 'val')
// @ts-expect-error — the target is a view's root lens or a node
rowOf({ a: 1 }, 'a')

// ── bytesPerRow (data 5, data-store.9) ──────────────────────────────────────
// @ts-expect-error — a source with no live row gives undefined: it is part of the result
const bytesSure: number = bytesPerRow(d)
// @ts-expect-error — a view keeps no rows of its own: pass its source
bytesPerRow(north)
// @ts-expect-error — a backed() source's rows live in its backing
bytesPerRow(bk)
// @ts-expect-error — a scalar keeps no rows
bytesPerRow(d.sum('val'))
// @ts-expect-error — the target is a source's root lens or a raw node
bytesPerRow({ a: 1 })

void north; void prices; void spread; void awaited; void rn; void badOpts; void rowOfSure; void rowOfNum
void rowOfViewSure; void rowOfBackedSure; void rowOfNodeSure; void rowOfNodeNum
void bytesSure

// ── scope (data 5, D2's B4) ──────────────────────────────────────────────────
// @ts-expect-error — scope runs a FUNCTION
scope(5)
// @ts-expect-error — its end is a function, not the value fn gave
const scopeValue: number = scope(() => 1)
void scopeValue

// ── rows in two levels (data 5, D3) ──────────────────────────────────────────
type Msg = { text: string; at: number }
const chat = $<Msg>({ general: { m1: { text: 'hi', at: 1 } } }, { rows: 'grouped' })
// @ts-expect-error — no operator at a row of two levels
chat.at('general', 'm1').filter(() => true)
// @ts-expect-error — no write at the root of two levels: a write goes to a partition or a row
chat.set({})
// @ts-expect-error — nor an insert there
chat.insert({ text: '', at: 0 })
// @ts-expect-error — rowOf with one key at a root of two levels
rowOf(chat, 'general')
// @ts-expect-error — rowOf at a view's partition takes one key
rowOf(chat.az('at').at('general'), 'general', 'm1')
// @ts-expect-error — a view's partition is no set operand (it has no node of its own)
chat.filter(() => true).union(chat.az('at').at('general'))
// @ts-expect-error — bytesPerRow counts a whole store: a partition's rows share their source's
bytesPerRow(chat.at('general'))
// @ts-expect-error — nor a view over every row
bytesPerRow(chat.az('at'))
// @ts-expect-error — rows is 'grouped', or left out
$({ general: {} }, { rows: 'flat' })
