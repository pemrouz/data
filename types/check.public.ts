// types/check.public.ts — compile-only fixture for the SHIPPED types
// (public.d.ts, the file package.json exports["."].types points at). Imports
// from the REAL specifier 'data' (mapped to ./public.d.ts by
// tsconfig.public.json's paths), so it checks exactly what an npm consumer's
// editor resolves. Positives must compile; every @ts-expect-error line must
// BITE — tsc fails both ways (a clean marked line reports TS2578 "Unused
// '@ts-expect-error' directive"), the check.ts/check.negative.ts idiom in one
// file. Never executed. Gate: `npx tsc -p v3/types/tsconfig.public.json`.

import {
  $, value, node, batch, runtime,
  render, el, text, list, bind, component, boundary, onCleanup, scope,
  HTML, SVG, normChildren,
  h, Fragment, For, ErrorBoundary, jsx, jsxs, jsxDEV,
  fromAsync, exportContract, InMemoryBacking, BUILD_ID,
  ingest, lane, HOT, mount, versionOf, backed, rowOf, bytesPerRow,
  DataNode, Runtime, handleFor, materialize, domLinks, liveLists,
} from 'data'
import type {
  ChangeRecordV2, WireRecord, RowKey,
  Data, ReadonlyData, OrderedData, Mirror, Scalar, View, Reactive,
  RowOf, ColOf, Lens, ReadonlyLens, Steps, Probe, Reserved, RafWriter, SubscriptionHandle,
  Link, Loop, Turn, PathCommit, LinkOpts,
  ScalarCommit, ScalarEntry, ScalarTurn, ScalarLoop, OrderedMirror, AbortSignalOf,
  Element, VNodeLike, BindLike, CountBucket,
  AsyncSourceHandle, ContractManifest,
  IngestReport, IngestReject, HotLane, MountHandle,
  RowBacking, RowRead, RowNumber, Teller, BackedOpts, SourceOpts,
  Commit, DiffEntry, OrderDelta, OrderEntry,
  Grouped, GroupedData, ReadonlyGroupedData, Partition, ReadonlyPartition, ViewPartition, InPartition,
  PairCommit, PairEntry, GroupedMirror,
} from 'data'

// No lib in this program declares AbortSignal (no DOM lib, no @types): one
// is declared here as the DOM lib and Node's types declare it, so a link's
// { signal } is typed by it (AbortSignalOf), as in a consumer's program.
declare global {
  interface AbortSignal { readonly aborted: boolean; readonly reason: unknown; throwIfAborted(): void }
  var AbortSignal: { readonly prototype: AbortSignal; new (): AbortSignal }
}

type Row = { region: string; val: number; nested: { deep: number } }
type Rows = Record<string, Row>
const rows: Rows = {
  a: { region: 'north', val: 10, nested: { deep: 1 } },
  b: { region: 'south', val: 20, nested: { deep: 2 } },
}

// ── $() + chained operators ──────────────────────────────────────────────────
const d = $(rows) // expect: $ infers Data<Rows>
const prices = $([10, 20, 30]) // expect: array-born source is Data<number[]>

const north = d.filter((r) => r.region === 'north') // expect: filter row param is Row
const mapped: Record<string, number> = d.map((r) => r.val)[value] // expect: map re-types rows (keyed)
const winners: Row[] = d.za('val', 2)[value] // expect: bounded za materializes an ARRAY in rank order
const controls = $({ page: 2, range: [0, 100] as [number, number] }) // 'page' is a key: a name is a key until it is called
d.za('val', controls.page) // expect: reactive window size — a path lens is a View<number>
d.reverse() // expect: reversed arrival order — an OrderedData<Row>
const _revArr: readonly Row[] = d.reverse()[value] // expect: ordered views materialize as arrays
const buckets = d.length((r) => r.region) // expect: length(fn) is the histogram (lengthBuckets)
const northCount: number = buckets[value]['north'].value // expect: buckets are { value: N } wrappers
const bucketVP: CountBucket = buckets[value]['south'] // expect: CountBucket is nameable
const total: number = d.sum('val')[value] // expect: sum('col') key-checked, Scalar<number>
const banded = d.between('val', [0, 100]) // expect: static numeric bounds
d.between('val') // expect: bounds optional (full domain)
const brushed = d.between('val', controls.range) // expect: reactive bounds LENS (the crossfilter-v3 idiom)
const both: Rows = banded.intersect(north, brushed)[value] // expect: intersect over sibling keyed views

// ── steps / set / remove / patch / batch (the lens: data 5, D2) ──────────────
const a: Lens<Row> = d.at('a') // expect: at(key) is a typed lens
const a2: Lens<Row> = d.a // expect: a property step is the same lens type
a.set({ region: 'east', val: 5, nested: { deep: 0 } }) // expect: a whole-row write row-checks
d.a.val.set(11) // expect: a leaf write takes the field's type
d.a.nested.deep.set(7) // expect: steps compose to any depth
const deepGet: number = d.at('a').nested.deep.get() // expect: get() reads the value there
d.at('c').set({ region: 'west', val: 1, nested: { deep: 3 } }) // expect: a row is written at its path
d.at('b').remove() // expect: row removal is a verb at the row's path
const lensAny: Lens<any> = d.at('a', 'nested') // expect: at(...keys) gives Lens<any>
const thenRow = $({ then: { n: 1 } }) // a key named like a probe
const thenN: number = thenRow.at('then').get().n // expect: a probe-named key takes at()
const awaitedLens: Lens<number> = await d.a.val // expect: await gives the lens back, not the value
d.patch([['a', { region: 'west', val: 1, nested: { deep: 3 } }]]) // expect: patch pairs are [key, row] tuples
prices.patch([[0, 11], [1, 21]]) // expect: array-born patch keys are numeric
const minted: RowKey = prices.insert(15, 1) // expect: insert returns the minted key
const batched: number = batch(() => {
  d.a.val.set(12)
  return d.sum('val').get()
}) // expect: batch passes the fn's return through

// ── value / node symbol reads ────────────────────────────────────────────────
const snap: Rows = d[value] // expect: [value] is the plain snapshot
const rawNode: object = d[node] // expect: [node] is the graph node (opaque object)
const leaf: number = d.a.val[value] // expect: a path lens's [value] reads are typed
const derived: Rows = north[value] // expect: derived-view [value] too

// ── connect: the links + the record vocabulary ───────────────────────────────
const recs: ChangeRecordV2[] = []
const sub: Link<Data<Rows>> = d.connect(recs) // expect: connect(records) gives a link
sub.disconnect()
for (const r of recs) { const t: 'update' | 'insert' | 'remove' | 'move' = r.type; void t }
declare const signal: AbortSignal // what the runtime takes (instanceof AbortSignal)
const lopts: LinkOpts = { signal }
const sigOf: AbortSignalOf = signal // expect: a link's signal is the AbortSignal the program's types declare
const pathLink: Link<number> = d.a.val.connect((v, c) => { // expect: a path link: the value there and its c
  const n: number = v
  const pc: PathCommit<number> = c
  const rr: readonly ChangeRecordV2[] = c.recs() // expect: the records relative to the path
  void n; void pc; void rr
}, lopts)
const nowVal: number = pathLink.value // expect: a path link's value is the value there
pathLink.disconnect()
d.sum('val').connect((v) => void v.toFixed(0)) // expect: a scalar link is handed its value
d.sum('val').connect((_v, c) => { const k: undefined = c.diff[0].key; const sc: ScalarCommit<number> = c; const se: ScalarEntry<number> | undefined = c.diff[0]; void k; void sc; void se }) // expect: a scalar's entry has no key
const sloop: ScalarLoop<number> = d.sum('val').connect() // expect: a scalar's loop
async function scalarTurns(): Promise<void> {
  for await (const [v, t] of sloop) { const n: number = v; const st: ScalarTurn<number> = t; const k: undefined = t.diff[0]?.key; void n; void st; void k; break }
}
void scalarTurns; void sigOf
// the probe names read undefined on a Record, an index-signature and an any source
declare const anyD: Data<any>
const probeR: undefined = d.then // expect: Rows is a Record: then is no step
const probeA: undefined = anyD.toJSON // expect: an any source: toJSON is no step
const probeI: undefined = $({} as { [k: string]: Row }).constructor // expect: an index signature: constructor is no step
const stepA: Lens<any> = anyD.foo // expect: any other name is a step
void probeR; void probeA; void probeI; void stepA
// an ordered view steps by the keys of the view it orders, never a position
const lit = $({ a: rows.a, b: rows.b })
const byKey: ReadonlyLens<Row> = lit.az('val').a // expect: an object-born source's ordered view steps by its keys
const byAt: ReadonlyLens<Row> = lit.za('val').at('b') // expect: at(k) by key too
const topKey: ReadonlyLens<Row> = lit.az('val').top(1).a // expect: an ordered view of an ordered view keeps them
const filtKey: ReadonlyLens<Row> = lit.az('val').filter(() => true).b // expect: a filter of one too
const om: OrderedMirror<{ a: Row; b: Row }> = lit.az('val').mirror() // expect: a mirror of an ordered view is ordered
const omRows: Row[] = om[value] // expect: its rows in rank order
om.set(lit.za('val')) // expect: moved to another view of its rows
const arrKey: ReadonlyLens<number> = prices.az((x, y) => x - y)[0] // expect: an array-born source's keys are its minted numbers
void byKey; void byAt; void topKey; void filtKey; void omRows; void arrKey
const box = { total: 0 }
d.sum('val').connect(box, 'total') // expect: connect(obj, prop) keeps box.total set
const loop: Loop<ReadonlyData<Rows>, Row> = north.connect() // expect: connect() with no function is a loop
async function turns(): Promise<void> {
  for await (const [v, t] of loop) { const r: Rows = v.get(); const tt: Turn<Row> = t; void r; void tt; break }
}
void turns; void nowVal

// ── mirror + raf (LENS VERBS, not module exports) ────────────────────────────
const m: Mirror<Rows> = d.mirror() // expect: mirror() is the re-pointable slot
m.set(north) // expect: repoint accepts a compatible view
const w: RafWriter<number> = d.a.val.raf() // expect: raf() writer typed to the leaf
w(5); w.flush(); w.cancel()

// ── render + el / text / list / bind + builders ──────────────────────────────
const host: any = {}
const ui = el(
  'section',
  { class: 'deck' },
  el('h1', null, 'totals'),
  text(d.sum('val'), (v) => v.toFixed(0)), // expect: format fn param infers number
  list(north, (r, k) => el('li', { 'data-key': String(k) }, r.region)), // expect: row/key infer
)
const rh = render(host, ui, runtime())
rh.dispose()
const card: VNodeLike = HTML.div.card('#sum: ', 42) // expect: dot sugar chains; call returns a vnode
render(host, [card, HTML.span('x'), SVG.path({ d: 'M0 0' })]) // expect: render takes a vnode array
const bp: BindLike = bind(d.length(), (n) => (n > 0 ? 'full' : 'empty')) // expect: bind fn infers number
el('button', { onClick: () => {}, disabled: bind(d.length(), (n) => n === 0) })
const normed: VNodeLike[] = normChildren(['x', 1, null, ui])

// ── components / boundaries / cleanup + h / Fragment / For direct ────────────
const Chip = (props: { label: string }) => el('span', { class: 'chip' }, props.label)
const cn: VNodeLike = component(Chip, { label: 'x' }) // expect: props type-check against the fn
const bn: VNodeLike = boundary(cn, (err, reset) => {
  void reset
  return el('div', null, String(err))
})
const Comp2 = () => {
  onCleanup(() => {}) // expect: cleanup registers on the ambient scope
  return el('div', null)
}
// data 5, D2 (B4): scope(fn) runs fn in a new scope and gives back its end
const endViews: () => void = scope(() => {
  d.filter((r) => r.val > 1) // expect: a view made in fn is the scope's
  onCleanup(() => {}) // expect: and so is a cleanup
})
scope((end) => end()) // expect: fn is handed its end
endViews()
const hv: Element = h('div', { class: 'x' }, 'static ', text(d.length())) // expect: string-tag h
const hc: Element = h(Chip, { label: 'y' }) // expect: component-tag h checks props
const fr: Element = Fragment({ children: [hv, hc] })
const fo: Element = For({
  each: north,
  children: (r, k) => h('li', null, r.region, String(k)), // expect: row type infers from each
})
const eb: Element = ErrorBoundary({
  fallback: (err, reset) => { void reset; return el('div', null, String(err)) },
  children: hv,
})
const jv: Element = jsx('div', { class: 'x', children: 'hi' }) // expect: automatic-runtime verbs
const js2: Element = jsxs('ul', { children: [h('li', null, 'a')] })
const jd: Element = jsxDEV('div', null, undefined, false, undefined, undefined)

// ── seam: fromAsync / exportContract / InMemoryBacking (loose) ───────────────
const rt: Runtime = runtime()
const ah: AsyncSourceHandle<{ id: number }> = fromAsync(rt, Promise.resolve([{ id: 1 }]), {
  key: (r) => r.id, // expect: key fn row infers, returns RowKey
  coalesce: 'microtask',
  onStatus: (s) => { const st: 'pending' | 'ready' | 'error' = s; void st },
})
const status: 'pending' | 'ready' | 'error' = ah.status()
ah.dispose()
const wire: WireRecord = { t: 'add', k: 'z', v: { region: 'west', val: 1, nested: { deep: 0 } } }
d.ingest([wire], { origin: Symbol('remote') }) // expect: ingest takes wire records + origin
const backing = new InMemoryBacking(rt, rows)
backing.apply([wire])
const loaded: { rows: Map<RowKey, Row>; order: readonly RowKey[] | null } = backing.load()
const manifest: ContractManifest = exportContract()
const reservedNames: readonly string[] = manifest.reserved

// ── devtools seam is reachable but opaque ────────────────────────────────────
const dn: DataNode<any> = d[node] as DataNode<any>
const again: any = handleFor(dn)
const anyRow: number = rowOf(handleFor(dn), 'a') // expect: rowOf on an any target is any, as at(k).get() is there
const anyRowAgain: { val: string } = rowOf(again, 0) // expect: any key, any row
const mat: unknown = materialize(new Map(), null)
void domLinks; void liveLists

// ── the public vocabulary is NAMEABLE (the export gate) ──────────────────────
const _d: Data<Rows> = d
const _rd: ReadonlyData<Rows> = north
const _od: OrderedData<Rows> = d.az('val', 10)
const _sc: Scalar<number> = d.length()
const _v: View<Rows> = north
const _re: Reactive<number> = controls.page
const _row: RowOf<Rows> = rows.a
const _col: ColOf<Rows> = 'val'
const _rc: ReadonlyLens<Row> = north.at('a')
const _st: Steps<Rows> = d
const _pr: Probe = 'toJSON'
const _rs: Reserved = 'at'

// ── negatives: every line must FAIL to compile ───────────────────────────────
// @ts-expect-error — 'amont' is not a column of Row (ColOf key-checking)
d.sum('amont')
// @ts-expect-error — 'typo' is not a column (between)
d.between('typo', [0, 1])
// @ts-expect-error — between bounds are numeric (or a View of a numeric tuple)
d.between('val', ['a', 'b'])
// @ts-expect-error — a window size is Reactive<number>, not a string
d.za('val', 'ten')
// @ts-expect-error — the predicate row is Row, not any ('bogus' does not exist)
d.filter((r) => r.bogus > 3)
// @ts-expect-error — patch takes [key, row] TUPLE pairs; v2's flat array form is gone
d.patch(['a', rows.a, 'b', rows.b])
// @ts-expect-error — a derived view is read-only: no insert (write through the source)
north.insert({ region: 'x', val: 0, nested: { deep: 0 } })
// @ts-expect-error — an operator view's rows are read-only: no set (write through the source)
north.a.set({ region: 'x', val: 0, nested: { deep: 0 } })
// @ts-expect-error — nor at a field of one
north.a.val.set(1)
// @ts-expect-error — a step is readonly: assignment is no write (d.at('a').set(row))
d.a = d.b
// @ts-expect-error — a string leaf rejects a number write
d.a.region.set(42)
// @ts-expect-error — a wrong field does not compile
d.a.regoin.set('x')
// @ts-expect-error — get(k) is gone: the key step is at(k) or d[k]
d.get('a')
// @ts-expect-error — set(k, v) is gone: d.at(k).set(v)
d.a.set('val', 1)
// @ts-expect-error — update(v) is gone: set(v)
d.a.val.update(1)
// @ts-expect-error — tap is gone: connect(fn)
d.tap(() => {})
// @ts-expect-error — connect(anchor, fn) is gone: connect(fn) and c.recs()
d.connect({}, (r: ChangeRecordV2) => void r)
// @ts-expect-error — no operator below a root
d.a.filter(() => true)
// @ts-expect-error — no view verb at a path (dispose ends a view, on its root)
d.a.dispose()
// @ts-expect-error — a lens is not iterable (the traps that read rows went)
for (const r of d) void r
// @ts-expect-error — `await lens` is the lens: read with get()
const awaitedNum: number = await d.a.val
// @ts-expect-error — a probe-named key is no step: at('then')
thenRow.then.get()
// @ts-expect-error — a link's options are { signal }
d.connect(() => {}, { until: 1 })
// @ts-expect-error — a link's signal is an AbortSignal, not any object with aborted
d.connect(() => {}, { signal: { aborted: false } })
// @ts-expect-error — a scalar's entry has no key: it is undefined, never a RowKey
d.sum('val').connect((_v, c) => { const k: RowKey = c.diff[0].key; void k })
// @ts-expect-error — a probe name is no step on a Record source either (it reads undefined)
d.then.get()
// @ts-expect-error — nor on an any source
anyD.toJSON.get()
// @ts-expect-error — an ordered view of an object-born source has no position steps: its steps are its keys
lit.az('val')[0]
// @ts-expect-error — onCleanup registers a FUNCTION
onCleanup(123)
// @ts-expect-error — scope runs a FUNCTION
scope(d)
// @ts-expect-error — scope gives back its end, not the value fn gave
const scopeValue: number = scope(() => 1)
// @ts-expect-error — ErrorBoundary REQUIRES the fallback prop
ErrorBoundary({ children: hv })
// @ts-expect-error — For requires the row-fn child
For({ each: north })

// ── the v4 W-wave surface (re-evaluation sweep pins) ─────────────────────────
// W12: some/every column overloads — the fero R=∞ facade shape.
const someCol: Scalar<boolean> = d.some('region')
const everyCol: Scalar<boolean> = d.every('val')
// @ts-expect-error — some(col) is key-checked against the row type
d.some('bogus')
// W11: promote() is SOURCE-only (Writes) — absent from operator views.
d.promote()
// @ts-expect-error — promote() on a derived view (the runtime throws too)
north.promote()
// Module-level seam ingress/egress: ingest / lane / HOT / mount.
const rep: IngestReport = ingest(d, [{ t: 'add', k: 'z', v: rows.a }], {
  onReject: (rj: IngestReject) => void rj.index,
})
void rep.applied
const hot: HotLane = lane(d)
hot([{ type: HOT.update, key: ['a', 'val'], value: 11 }])
// data 5: one version per record rides beside the records (an array or a
// Float64Array), and versionOf reads it back (number | undefined).
hot([{ type: HOT.update, key: ['a', 'val'], value: 12 }], [7])
hot([{ type: HOT.remove, key: ['a', 'nested'] }], Float64Array.of(8))
const ver: number | undefined = versionOf(d, 'a')
// @ts-expect-error — a version is a number (fero's text form is converted first)
hot([{ type: HOT.update, key: ['a', 'val'], value: 13 }], ['38S9'])
// @ts-expect-error — versionOf may be undefined (no row, or no version)
const verNum: number = versionOf(d, 'a')
// @ts-expect-error — the version rides the second argument, never the record
hot([{ type: HOT.update, key: ['a', 'val'], value: 14, version: 9 }])
const backing2 = new InMemoryBacking<Row>(new Runtime(), rows)
const mounted: MountHandle<Row> = mount(new Runtime(), backing2)
// data 5: what a link on a whole collection holds in place of its lens
new Runtime({ linked: (lens) => Object.keys(lens.get()) })
new Runtime({ linked: (lens, keys) => (keys === 'pair' ? Object.keys(lens.get()) : lens) })
// @ts-expect-error — what names a row is 1, 'part' or 'pair'
new Runtime({ linked: (lens, keys) => (keys === 2 ? null : lens) })
// @ts-expect-error — linked is a function of the lens
new Runtime({ linked: true })
mounted.apply([{ t: 'update', k: 'a', path: ['val'], v: 12 }])
mounted.dispose()
// data 5: rowOf(target, key) — one row by key, no lens made; the row type
// or undefined, from the lens's type.
const rowA: Row | undefined = rowOf(d, 'a') // expect: a source's row by its key
const priceAt: number | undefined = rowOf(prices, 0) // expect: an array-born source by its minted int key
const northA: Row | undefined = rowOf(north, 'a') // expect: a view's row
const northN: Row | undefined = rowOf(north, 0) // expect: a view takes any key (its keys may be minted ints)
const rankedA: Row | undefined = rowOf(d.az('val'), 'a') // expect: an ordered view's row
const mountedA: Row | undefined = rowOf(mounted.source, 'a') // expect: a raw node's row
const mirroredA: Row | undefined = rowOf(north.mirror(), 'a') // expect: a mirror's row
const fixed = $({ x: 1, y: 'two' })
const fixedY: string | undefined = rowOf(fixed, 'y') // expect: the member's own type
// @ts-expect-error — the row may be missing: undefined is part of the result
const rowA2: Row = rowOf(d, 'a')
// @ts-expect-error — a view's row is its row type (Row), never any
const northNum: number | undefined = rowOf(north, 'a')
// @ts-expect-error — a view's row may be missing too: undefined is part of the result
const northSure: Row = rowOf(north, 'a')
// @ts-expect-error — a raw node's row may be missing: undefined is part of the result
const mountedSure: Row = rowOf(mounted.source, 'a')
// @ts-expect-error — a raw node's row is its row type (Row), never any
const mountedNum: number | undefined = rowOf(mounted.source, 'a')
// @ts-expect-error — an array-born source's row is its element type, never any
const priceText: string | undefined = rowOf(prices, 0)
// @ts-expect-error — an array-born source's keys are numbers
rowOf(prices, 'first')
// @ts-expect-error — an object-born source's keys are text
rowOf(d, 0)
// @ts-expect-error — a key the source's type does not have
rowOf(fixed, 'z')
// @ts-expect-error — a key is text or a number
rowOf(north, true)
// @ts-expect-error — a scalar has no rows (the runtime throws too)
rowOf(d.sum('val'), 'a')
// data 5: the build id is text
const buildId: string = BUILD_ID
// @ts-expect-error — the build id is a constant: no assignment
BUILD_ID = 'sha256:0'
// @ts-expect-error — the build id is text, not a number
const buildNum: number = BUILD_ID
// data 5: connect((value, c) => …) on a root (part 1's sink(fn)) — the lens
// and one commit object a commit.
const fnSink: Link<ReadonlyData<Rows>> = north.connect((v, c: Commit<Row>) => {
  const same: ReadonlyData<Rows> = v // expect: value is the lens connect was called on
  const isFirst: boolean = c.first
  const from: symbol | null = c.origin // expect: null on the first call
  for (const e of c.diff) {
    const ev: number | undefined = e.version // expect: each entry carries its row's version
    const ek: RowKey = e.key
    if (e.op === 'add') { const r: Row = e.row; void r }
    if (e.op === 'remove') { const p: Row = e.prev; void p }
    if (e.op === 'update') { const r: Row = e.row; const path: readonly (string | number)[] = e.path; void r; void path }
    void ev; void ek
  }
  const ord: readonly OrderEntry[] | undefined = c.order // expect: each order entry with its partition
  const recs: readonly WireRecord[] = c.recs() // expect: the native wire records
  const txt: string = c.text() // expect: their JSON text
  void same; void isFirst; void from; void ord; void recs; void txt
})
d.az('val').connect((v, c) => void [v.rowCount(), c.order?.length]) // expect: an ordered view's link
const entry: DiffEntry<Row> = { op: 'add', key: 'a', row: rows.a, version: 3, partition: 'a' } // expect: an entry is a delta, its version and its partition
// @ts-expect-error — every entry carries its partition (at one level the row's own key)
const noPartition: DiffEntry<Row> = { op: 'add', key: 'a', row: rows.a, version: 3 }
void noPartition
north.connect((v, c) => {
  // @ts-expect-error — a version is a number or undefined, never text
  const verText: string = c.diff[0].version
  // @ts-expect-error — the diff is read-only: no push
  c.diff.push(entry)
  // @ts-expect-error — the commit object is read-only
  c.first = true
  // @ts-expect-error — a diff row is the view's row type, never any
  if (c.diff[0].op === 'add') { const n: number = c.diff[0].row; void n }
  // @ts-expect-error — recs is a method: it makes the records on the first ask
  const notCalled: readonly WireRecord[] = c.recs
  void v; void verText; void notCalled
})
// @ts-expect-error — the function form takes (value, c): no third argument
north.connect((v: unknown, c: Commit<Row>, extra: number) => void [v, c, extra])
// @ts-expect-error — c's rows are the view's row type (Row), not number
north.connect((v: unknown, c: Commit<number>) => void [v, c])
// @ts-expect-error — connect takes a function, an array, (obj, prop) or options, never a number
north.connect(42)
// @ts-expect-error — sink(fn) is connect(fn) now: sink takes the object form only
north.sink((v: unknown, c: Commit<Row>) => void [v, c])
// @ts-expect-error — a scalar has no sink (the runtime throws too)
d.sum('val').sink({ apply: () => {} })
void fnSink; void buildId; void buildNum
// @ts-expect-error — a path lens is an address, not a view (the runtime throws too)
rowOf(d.a, 'val')
// @ts-expect-error — the target is a view's root lens or a node
rowOf({ a: rows.a }, 'a')
// data 5: bytesPerRow(source) — the bytes a source's store keeps a row, or
// undefined with no live row; a $() source's root lens or a raw node.
const perRow: number | undefined = bytesPerRow(d) // expect: an object-born source's root lens
const perPrice: number | undefined = bytesPerRow(prices) // expect: an array-born source's root lens
const perNode: number | undefined = bytesPerRow(mounted.source) // expect: a raw node
const perAny: number | undefined = bytesPerRow(handleFor(dn)) // expect: an untyped lens
// @ts-expect-error — a source with no live row gives undefined: it is part of the result
const perSure: number = bytesPerRow(d)
// @ts-expect-error — a view keeps no rows of its own: pass its source (the runtime throws too)
bytesPerRow(north)
// @ts-expect-error — an ordered view is no source either
bytesPerRow(d.az('val'))
// @ts-expect-error — a scalar keeps no rows (the runtime throws too)
bytesPerRow(d.sum('val'))
// @ts-expect-error — the target is a source's root lens or a raw node, never a number
bytesPerRow(42)
// @ts-expect-error — a path lens is an address, not a source: pass the source's root lens (the runtime throws too)
bytesPerRow(d.a)
// @ts-expect-error — the answer is a number of bytes, never text
const perText: string | undefined = bytesPerRow(d)
void perRow; void perPrice; void perNode; void perAny

// data 5: backed(backing) — a source whose rows live in a backing. A
// backing implements RowBacking; row numbers are branded RowNumbers.
const slot: RowRead = { num: 0 as RowNumber, key: '', part: '', ver: NaN, buf: new Uint8Array(0), at: 0, len: 0 }
const told = null as Teller | null // what bind() hands a backing
const myBacking: RowBacking = {
  bind: (t: Teller) => void t,
  size: () => 0,
  find: (_k: string, out: RowRead) => void out === undefined,
  read: (_n: RowNumber, _out: RowRead) => false,
  numOf: (_k: string) => -1,
  keyOf: (_n: RowNumber) => undefined,
  pass: (_out: RowRead, _visit: () => void) => {},
  listen: (_on: boolean, _fields: readonly string[] | null) => {},
}
const bopts: BackedOpts = { name: 'orders' }
const onItsOwn = backed<Row>(myBacking, { name: 'server-2', runtime: new Runtime() }) // expect: a runtime of its own
const onDefault = backed<Row>(myBacking, { runtime: runtime() }) // expect: the module's runtime, named
// not annotated: the negatives below test backed()'s own return type
const bk = backed<Row>(myBacking, bopts)
const bkRead: ReadonlyData<Rows> = bk // expect: a read lens over Record<string, R>
const bkRow: Row = bk.a[value] // expect: a step reads a row
const bkDeep: number = bk.at('a').nested.deep.get() // expect: at(k) and deeper steps read
const bkNorth: Rows = bk.filter((r) => r.region === 'north')[value] // expect: operators over a backed source
const bkTotal: number = bk.sum('val')[value] // expect: aggregates key-check against R
bk.sink({ apply: () => {} }) // expect: sinks attach to a backed source
bk.connect((v, c) => void [v, c.diff[0]?.version]) // expect: a root link on a backed source
bk.each((k: RowKey, r: Row) => void [k, r]) // expect: each() visits rows
const bkCount: number = bk.rowCount()
const bkVer: number | undefined = versionOf(bk, 'a') // expect: versionOf reads the backing's version
const bkRowOf: Row | undefined = rowOf(bk, 'a') // expect: rowOf reads a backed row by its text key
const bkViewRowOf: Row | undefined = rowOf(bk.filter((r) => r.val > 0), 'a') // expect: and a view of it
// @ts-expect-error — a backed row is the backed() row type, never any
const bkRowNum: number | undefined = rowOf(bk, 'a')
// @ts-expect-error — a backed row may be missing: undefined is part of the result
const bkRowSure: Row = rowOf(bk, 'a')
// @ts-expect-error — a backed() source's rows live in its backing: bytesPerRow refuses it (the runtime throws too)
bytesPerRow(bk)
const bkAny = backed(myBacking) // expect: the row type defaults to unknown
const bkFirst: unknown = bkAny.first()[value]
told?.begin(new Uint8Array(1))
told?.notice(1 | 4, 0 as RowNumber, 1, 1, 1, 0, 0)
told?.abort('the kernel take failed') // expect: every begin is closed by end or abort
myBacking.read(slot.num, slot)
// @ts-expect-error — no write verb on a backed row: set()
bk.at('a').set(rows.a)
// @ts-expect-error — nor by a step
bk.a.set(rows.a)
// @ts-expect-error — no write verb on a backed row: remove()
bk.at('a').remove()
// @ts-expect-error — no write verb on a backed field: set()
bk.a.val.set(1)
// @ts-expect-error — no write verb on a backed source: insert()
bk.insert(rows.a)
// @ts-expect-error — no write verb on a backed source: patch()
bk.patch([['a', rows.a]])
// @ts-expect-error — no write verb on a backed source: ingest()
bk.ingest([wire])
// @ts-expect-error — no write verb on a backed source: promote()
bk.promote()
// @ts-expect-error — no raf() writer on a backed row
bk.a.raf()
// @ts-expect-error — a plain number is not a row number (only a backing gives one out)
myBacking.read(3, slot)
// @ts-expect-error — a notice's row number is a RowNumber too
told?.again(3, -1, 0)
// @ts-expect-error — abort() takes the reason, as text
told?.abort()
// @ts-expect-error — a backing implements every call (listen missing)
backed({ bind: () => {}, size: () => 0, find: () => false, read: () => false, numOf: () => -1, keyOf: () => undefined, pass: () => {} })
// @ts-expect-error — BackedOpts has a name and a runtime, and nothing else
backed(myBacking, { name: 'x', origin: Symbol('o') })
// @ts-expect-error — BackedOpts' runtime is a Runtime, not any object
backed(myBacking, { runtime: { seq: 0, batch: <R>(fn: () => R): R => fn() } })
// @ts-expect-error — the runtime is an option: { runtime }, not the Runtime itself
backed(myBacking, new Runtime())
// @ts-expect-error — opts is an object, or left out; never null
backed(myBacking, null)
// @ts-expect-error — the name is text
backed(myBacking, { name: 1 })

// data 5: $(value, { runtime, name }) — a plain source on a runtime of its
// own (BACKING.md section 7); batch() and runtime() stay on the module's
const serverRt = new Runtime()
const onServer: Data<Rows> = $(rows, { runtime: serverRt, name: 'server-1' }) // expect: a plain source, writes and all
const namedOnly: Data<Rows> = $(rows, { name: 'orders' }) // expect: the module's runtime, named
const sopts: SourceOpts = { runtime: runtime() }
const viaOpts: Data<number[]> = $([1, 2], sopts) // expect: array-born too
serverRt.batch(() => onServer.at('a').set(rows.a)) // expect: a batch on its own runtime is that runtime's batch()
lane(onServer)([{ type: HOT.update, key: ['a', 'val'], value: 11 }]) // expect: lane() over it
ingest(onServer, [{ t: 'add', k: 'c', v: rows.a }]) // expect: ingest() over it
// @ts-expect-error — SourceOpts' runtime is a Runtime, not any object
$(rows, { runtime: { seq: 0, batch: <R>(fn: () => R): R => fn() } })
// @ts-expect-error — nor a name
$(rows, { runtime: 'server-1' })
// @ts-expect-error — SourceOpts has a name and a runtime, and nothing else
$(rows, { name: 'x', origin: Symbol('o') })
// @ts-expect-error — the name is text
$(rows, { name: 1 })
// @ts-expect-error — the runtime is an option: { runtime }, not the Runtime itself
$(rows, serverRt)
// @ts-expect-error — opts is an object, or left out; never null
$(rows, null)

void bkRow; void bkDeep; void bkNorth; void bkTotal; void bkCount; void bkVer; void bkFirst; void bkRead
void onItsOwn; void onDefault; void namedOnly; void viaOpts
void ver; void verNum
void rowA; void priceAt; void northA; void northN; void rankedA; void mountedA; void fixedY; void rowA2
void northNum; void priceText; void bkRowOf; void bkViewRowOf; void bkRowNum; void mirroredA
void northSure; void mountedSure; void mountedNum; void bkRowSure
void mapped; void winners; void northCount; void bucketVP; void total; void both
void a; void a2; void deepGet; void lensAny; void thenN; void awaitedLens; void awaitedNum; void minted; void batched; void snap; void rawNode; void leaf; void derived
void bp; void normed; void bn; void Comp2; void scopeValue; void fr; void fo; void eb; void jv; void js2
void jd; void status; void loaded; void reservedNames; void again; void mat; void anyRow; void anyRowAgain
void _d; void _rd; void _od; void _sc; void _v; void _re; void _row; void _col; void _rc; void _st; void _pr; void _rs

// ── rows in two levels (data 5, D3): $(value, { rows: 'grouped' }) ──────────
// A chat's rooms: a partition a room, a row a message.
type Msg = { text: string; at: number }
const chat = $<Msg>({ general: { m1: { text: 'hi', at: 1 } }, random: { m2: { text: 'yo', at: 2 } } }, { rows: 'grouped' })
const chatAgain = $({ general: { m1: { text: 'hi', at: 1 } } }, { rows: 'grouped', runtime: runtime(), name: 'chat' }) // expect: R inferred, options as one level's
const chatLens: GroupedData<Msg> = chat // expect: the root lens of two levels
const rooms: Grouped<Msg> = chat.get() // expect: { [room]: { [id]: Msg } }
const roomsNow: Grouped<Msg> = chat[value]
const room: Record<string, Msg> | undefined = chat.at('general').get() // expect: a partition's rows, or undefined
const roomLens: Partition<Msg> = chat.general // expect: a step is a partition
const msg: Msg = chat.at('general', 'm1').get() // expect: a row
const msgText: string = chat.general.m1.text.get() // expect: steps below the row
const viaAt: string = chat.at('general').at('m1').text.get()
chat.at('general', 'm1').set({ text: 'hey', at: 3 }) // expect: a row's write
chat.at('general', 'm1', 'text').set('hello') // expect: a write below it
chat.at('general').set({ m1: { text: 'a', at: 1 } }) // expect: a partition's rows set, one batch
chat.at('random').remove() // expect: every row of a partition, one batch
chat.at('general').patch([['m3', { text: 'c', at: 4 }]]) // expect: rows of a partition patched
const roomRaf: RafWriter<Record<string, Msg>> = chat.at('general').raf()
const took: { readonly applied: number; readonly rejected: number } = chat.ingest([{ type: 'update', key: ['general', 'm1', 'text'], value: 'x' }])
chat.promote()
const latest: InPartition<Msg, true> = chat.at('general').za('at', 10) // expect: an operator inside one partition
const latestRows: Msg[] = latest.get()
const mine: InPartition<Msg> = chat.at('general').filter((m, key, partition) => key !== partition && m.at > 0) // expect: the key, then the partition
const mineRows: Record<string, Msg> = mine.get()
const roomCount: number = chat.at('general').length().get()
const timeline: ReadonlyGroupedData<Msg, true> = chat.az('at') // expect: an order over every row
const timelineRows: Msg[] = timeline.get()
const timelineRoom: ViewPartition<Msg> = timeline.at('general') // expect: a view's partition reads and links
const timelineRoomRows: Record<string, Msg> | undefined = timeline.at('general').get()
const loud: ReadonlyGroupedData<Msg> = chat.filter((m, key, partition) => m.text.length > key.length + partition.length)
const texts: ReadonlyGroupedData<string> = chat.map((m) => m.text)
const total2: number = chat.sum('at').get()
const ids: ReadonlyGroupedData<string> = chat.keys()
const byLength: ReadonlyData<Record<string, Grouped<Msg>>> = chat.group((m) => String(m.text.length))
const nested: Scalar<number> = chat.to((plain) => Object.keys(plain).length)
const both2: InPartition<Msg> = chat.at('general').filter(() => true).union(chat.at('general').za('at')) // expect: a union inside one partition
const chatMirror: GroupedMirror<Msg> = chat.mirror()
chatMirror.set(loud)
const chatLink: Link<GroupedData<Msg>> = chat.connect((v, c: PairCommit<Msg>) => {
  const e: PairEntry<Msg> = c.diff[0]
  const where: string = e.partition
  const id: string = e.key
  void v; void where; void id
})
const roomLink = chat.at('general').connect((v, c) => void [v.get(), c.diff[0]?.partition])
const recs2: ChangeRecordV2[] = []
chat.connect(recs2)
chat.at('general', 'm1').connect((v: Msg) => void v)
chat.each((key, row, partition) => void [key.length, row.text, partition.length])
const snap2: Map<string, Map<string, Msg>> = chat.snapshot()
const firstMsg: Msg = chat.first().get()
const rowOf2: Msg | undefined = rowOf(chat, 'general', 'm1') // expect: two keys at the root
const rowOfRoom: Msg | undefined = rowOf(chat.at('general'), 'm1') // expect: one at a partition
const rowOfIn: Msg | undefined = rowOf(latest, 'm1') // expect: one at a view inside one partition
const rowOfAll: Msg | undefined = rowOf(timeline, 'general', 'm1') // expect: two at a view over every row
const verOf2: number | undefined = versionOf(chat, 'general', 'm1')
const verOfRoom: number | undefined = versionOf(chat.at('general'), 'm1') // expect: one key at a source's partition
const rowOfViewRoom: Msg | undefined = rowOf(timeline.at('general'), 'm1') // expect: one key at a view's partition
const rowOfLoudRoom: Msg | undefined = rowOf(loud.at('general'), 'm1')
const rooms2: InPartition<Msg> = chat.at('general').union(chat.at('random')) // expect: a source's partition is a set operand (its node)
const allBut: ReadonlyGroupedData<Msg> = chat.filter(() => true).except(chat.at('general')) // expect: over every row too
const inRoom: InPartition<Msg> = chat.at('general').filter(() => true).intersect(chat.at('general'))
const msgList = list(chat.az('at'), (row, key, partition) => el('li', { id: `${partition}/${key}` }, row.text))
const msgList2 = list(latest, (row, key, partition) => el('li', null, `${partition} ${key} ${row.text}`))
// a backing of rows in two levels: a row by its pair, a number's partition, a pass over one partition
const pairBacking: RowBacking = {
  bind: (t: Teller) => void t,
  size: () => 0,
  find: (_p: string, _k: string, out: RowRead) => void out === undefined,
  read: (_n: RowNumber, _out: RowRead) => false,
  numOf: (_p: string, _k: string) => -1,
  keyOf: (_n: RowNumber) => undefined,
  partOf: (_n: RowNumber) => undefined,
  pass: (_out: RowRead, _visit: () => void, _part?: string) => {},
  listen: (_on: boolean, _fields: readonly string[] | null) => {},
}
const served = backed<Msg>(pairBacking, { rows: 'grouped', runtime: new Runtime() })
const servedLens: ReadonlyGroupedData<Msg, false, 'backed'> = served // expect: a backed source of two levels
const servedRoom: ReadonlyPartition<Msg> = served.at('general') // expect: its partition takes operators, no writes
const servedLatest: InPartition<Msg, true> = served.at('general').za('at')
const servedMsg: Msg | undefined = rowOf(served, 'general', 'm1')
const servedVer: number | undefined = versionOf(served, 'general', 'm1')
const servedRoomVer: number | undefined = versionOf(served.at('general'), 'm1') // expect: a backed source's partition too
const servedRooms: InPartition<Msg> = served.at('general').union(served.at('random')) // expect: a backed source's partition is a set operand
const chatBytes: number | undefined = bytesPerRow(chat) // expect: a source of two levels counts its store, its partition index among it
// @ts-expect-error — bytesPerRow counts a whole store: a partition's rows share their source's (the runtime refuses it too)
bytesPerRow(chat.at('general'))
// @ts-expect-error — nor a view over every row
bytesPerRow(timeline)
// @ts-expect-error — nor a view inside one partition
bytesPerRow(latest)
// @ts-expect-error — nor a backed source of two levels: its rows live in its backing
bytesPerRow(served)
// @ts-expect-error — no operator at a row of two levels (one runs on a root or a partition)
chat.at('general', 'm1').filter(() => true)
// @ts-expect-error — nor at a row reached by steps
chat.general.m1.az('at')
// @ts-expect-error — no operator at a view's partition (it reads and links)
timeline.at('general').filter(() => true)
// @ts-expect-error — no write at the root of two levels: a write goes to a partition or a row
chat.set({})
// @ts-expect-error — no insert at the root (d.at(p).patch, or d.at(p, r).set)
chat.insert({ text: '', at: 0 })
// @ts-expect-error — no patch at the root
chat.patch([['general', { text: '', at: 0 }]])
// @ts-expect-error — no remove at the root
chat.remove()
// @ts-expect-error — rowOf with one key at a root of two levels: a row takes two (the partition, then the row's)
rowOf(chat, 'general')
// @ts-expect-error — nor at a view over every row
rowOf(timeline, 'general')
// @ts-expect-error — rowOf at a partition takes one key
rowOf(chat.at('general'), 'general', 'm1')
// @ts-expect-error — nor at a view's partition
rowOf(timeline.at('general'), 'general', 'm1')
// @ts-expect-error — versionOf with one key at a root of two levels: a partition has no version (the runtime refuses it too)
versionOf(chat, 'general')
// @ts-expect-error — nor at a backed source's root
versionOf(served, 'general')
// @ts-expect-error — versionOf at a partition takes one key
versionOf(chat.at('general'), 'm1', 'x')
// @ts-expect-error — a view keeps no version: not at a view's partition (the runtime refuses it too)
versionOf(timeline.at('general'), 'm1')
// @ts-expect-error — nor at a view over every row
versionOf(loud, 'general', 'm1')
// @ts-expect-error — nor by one key at its root
versionOf(loud, 'general')
// @ts-expect-error — nor at a view inside one partition
versionOf(latest, 'm1')
// @ts-expect-error — a view's partition is no set operand (it has no node of its own; the runtime refuses it too)
chat.filter(() => true).union(timeline.at('general'))
// @ts-expect-error — nor inside one partition
chat.at('general').union(timeline.at('general'))
// @ts-expect-error — a source's partition is no set operand of a view of one level (another family)
north.union(chat.at('general'))
// @ts-expect-error — nothing names one key a row: no sink(obj) over rows in two levels
chat.sink({ apply() {} })
// @ts-expect-error — nor c.recs() (connect(records) gives records by pair)
chat.connect((_v, c) => c.recs())
// @ts-expect-error — a partition is a plain object of rows
$<Msg>({ general: 5 }, { rows: 'grouped' })
// @ts-expect-error — rows is 'grouped', or left out for one level
$({ general: {} }, { rows: 'flat' })
// @ts-expect-error — a partition's set() takes its rows, not one row
chat.at('general').set({ text: 'x', at: 1 })
// @ts-expect-error — the partition handed after the key is text
chat.filter((_m, _key, partition: number) => partition > 0)
// @ts-expect-error — a list over an unordered view of two levels (the runtime refuses it too: az or za)
list(chat.filter(() => true), (row, key, partition) => el('li', null, `${partition}${key}${row.text}`))
// @ts-expect-error — at one level a list's key stays a RowKey (the two-level forms take no view of one level)
list(d.az('val'), (row, key) => { const s: string = key; return el('li', null, row.region + s) })
// @ts-expect-error — and its row fn takes no partition
list(d.az('val'), (row, key, partition) => el('li', null, row.region + String(key) + partition))
// @ts-expect-error — a view of one level takes one key
rowOf(north, 'a', 'b')
// @ts-expect-error — a backed source of two levels takes no write at a row
served.at('general', 'm1').set({ text: '', at: 0 })
// @ts-expect-error — nor at a partition
served.at('general').set({})
void chatAgain; void chatLens; void rooms; void roomsNow; void room; void roomLens; void msg; void msgText; void viaAt; void roomRaf
void took; void latestRows; void mineRows; void roomCount; void timelineRows; void timelineRoom; void timelineRoomRows; void texts; void total2
void ids; void byLength; void nested; void both2; void chatLink; void roomLink; void snap2; void firstMsg; void rowOf2; void rowOfRoom
void verOfRoom; void rowOfViewRoom; void rowOfLoudRoom; void rooms2; void allBut; void inRoom; void servedRoomVer; void servedRooms
void chatBytes; void rowOfIn; void rowOfAll; void verOf2; void msgList; void msgList2; void servedLens; void servedRoom; void servedLatest; void servedMsg; void servedVer
