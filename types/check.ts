// types/check.ts — POSITIVE consumer fixtures for the v3 typed surface.
// Compiled by `npx tsc -p v3/types` (noCheck:false): every line marked
// `// expect:` is one fixture assertion that MUST type-check. The rejection
// half lives in check.negative.ts. Never executed — compile-only, like the
// v2 types/check.ts idiom this carries over.

import { typedDollar as $, typedBacked as backed, typedRowOf as rowOf, typedBytesPerRow as bytesPerRow, typedScope as scope, value } from './surface.ts'
import { Runtime } from '../kernel/runtime.ts'
import type {
  Grouped,
  InPartition,
  Partition,
  ReadonlyGroupedData,
  ChangeRecordV2,
  ColOf,
  Commit,
  Data,
  Lens,
  Link,
  Loop,
  Mirror,
  OrderedData,
  RafWriter,
  Reactive,
  PathCommit,
  Probe,
  OrderedMirror,
  ScalarCommit,
  ScalarEntry,
  ScalarLoop,
  ScalarTurn,
  AbortSignalOf,
  ReadonlyLens,
  ReadonlyData,
  Reserved,
  RowOf,
  Scalar,
  Steps,
  Turn,
  View,
  WireRecord,
  RowBacking,
  RowNumber,
  RowRead,
  Teller,
  SurfaceRuntime,
  SurfaceDataNode,
  SourceOpts,
} from './surface.ts'

type Row = { region: string; val: number; nested: { deep: number } }
type Rows = Record<string, Row>
const rows: Rows = {
  a: { region: 'north', val: 10, nested: { deep: 1 } },
  b: { region: 'south', val: 20, nested: { deep: 2 } },
}

// ── sources ──────────────────────────────────────────────────────────────────
const d = $(rows) // expect: $ infers Data<Record<string, Row>>
const fixed = $({ a: { on: true }, b: { on: false } }) // expect: fixed-shape source infers
const prices = $([10, 20, 30]) // expect: array-born source is Data<number[]>

// ── chaining infers the row type ─────────────────────────────────────────────
const north = d.filter((r) => r.region === 'north') // expect: filter row param is Row (r.region: string)
const winners = north.za('val', 2) // expect: za('col') is key-checked via ColOf and chains off a derived view
const ordered: Row[] = winners[value] // expect: ordered view [value] is an ARRAY in rank order
const orderedGet: Row[] = winners.get() // expect: get() on a root reads what [value] reads
const rechain = winners.filter((r) => r.val > 0) // expect: RowOf survives through an ordered view
const mapped: Record<string, number> = d.map((r) => r.val)[value] // expect: map re-types rows (keyed output)
const banded = d.between('val', [0, 100]) // expect: between bounds are numeric; column key-checked
d.between('val') // expect: bounds are optional (full domain)
d.between('val', [5]) // expect: half-open bounds
const hot = d.gt('val', 15) // expect: threshold typed from the column (number)
d.lt('val', 15); d.gte('val', 15); d.lte('val', 15) // expect: whole compare family key-checked

// ── aggregates: precisely-typed scalars ──────────────────────────────────────
const count: number = d.length()[value] // expect: length() is Scalar<number>
const total: number = d.sum('val').get() // expect: sum('col') key-checked, plain number (0 on empty); get() reads it
const mean: number | undefined = d.avg('val')[value] // expect: avg may be undefined on the empty set
const hi: number | undefined = d.max('val')[value] // expect: max carries the COLUMN's element type
const loName: string | undefined = d.min('region')[value] // expect: min('region') is string-typed
const hiRow: Row | undefined = $(rows).max()[value] // expect: no-column max is row-typed
const any10: boolean = d.some((r) => r.val > 10)[value] // expect: some is Scalar<boolean>, row inferred
const all10: boolean = d.every((r) => r.val > 10)[value] // expect: every is Scalar<boolean>
const scalarSum: number = prices.sum()[value] // expect: scalar rows — column-less aggregate

// ── reduce (both arities) + to ───────────────────────────────────────────────
const folded: number = d.reduce((acc: number, r) => acc + r.val, 0)[value] // expect: 2-arg fold, row inferred
const inc: number = d.reduce((acc: number, r) => acc + r.val, (acc: number, r) => acc - r.val, 0)[value] // expect: 3-arg incremental fold
const size: number = d.to((plain) => Object.keys(plain).length)[value] // expect: to() sees the whole plain snapshot

// ── reactive value-slot args accept View<number> ─────────────────────────────
const controls = $({ page: 2, threshold: 15 }) // expect: a name is a key until it is called — 'page' is a step
d.za('val', controls.page) // expect: a path lens is a View<number> — reactive window size
d.top(controls.page); d.limit(controls.page) // expect: top/limit reactive n
d.gt('val', controls.threshold) // expect: reactive threshold
d.gt('val', d.sum('val')) // expect: a Scalar<number> is a View<number> too
d.sum(controls.threshold.get() > 0 ? 'val' : undefined) // expect: sum col stays optional
const bound: Reactive<number> = controls.page // expect: Reactive<T> is nameable and accepts a live view
const covariant: View<{ region: string }> = north.at('a') // expect: View is covariant (Row ⊆ {region})

// ── steps are typed lenses; a write at a path takes the value's type ─────────
const a = d.at('a') // expect: at(key) is Lens<Row>
const a2: Lens<Row> = d.a // expect: a property step is the same lens type
const av: number = a.val.get() // expect: a step below reads typed
a.val.set(11) // expect: a leaf write takes the field's type
a.set({ region: 'east', val: 12, nested: { deep: 0 } }) // expect: a row write takes the row
d.a.nested.deep.set(7) // expect: steps compose to any depth
const deep: number = d.a.nested.deep[value] // expect: deep reads are typed
const deep2: number = d.at('a', 'nested', 'deep').get() // expect: at(...keys) is a lens anywhere (any)
a.remove() // expect: row removal is a verb at the row's path
a.nested.deep.remove() // expect: a field removal at a deeper path
const fixedOn: boolean = fixed.a.on[value] // expect: fixed-shape steps are per-key typed
fixed.at('b').on.set(true) // expect: fixed-shape at() is key-typed
const row0: number = prices[0].get() // expect: an array-born source steps by number
const thenKey = $({ then: { n: 1 } }) // a key named like a probe
const thenN: number = thenKey.at('then').get().n // expect: a probe-named key takes at()
const sameLens: Lens<Row> = await d.a // expect: await gives the lens back (a lens is no promise)

// ── root writes of the source ────────────────────────────────────────────────
d.at('c').set({ region: 'east', val: 5, nested: { deep: 0 } }) // expect: a row is written at its path
const minted: string | number = prices.insert(15, 1) // expect: insert returns the minted RowKey
prices.patch([[0, 11], [1, 21]]) // expect: patch pairs are [key, row]-typed
d.patch([['a', { region: 'west', val: 1, nested: { deep: 3 } }]]) // expect: object-source patch
const wire: WireRecord = { t: 'add', k: 'z', v: { region: 'west', val: 1, nested: { deep: 0 } } }
d.ingest([wire]) // expect: ingest takes wire records
d.ingest([{ type: 'update', key: ['a', 'val'], value: 5 }], { origin: Symbol('remote') }) // expect: v2 profile + origin

// ── connect: the links ───────────────────────────────────────────────────────
const recs: ChangeRecordV2[] = []
const h: Link<typeof d> = d.connect(recs) // expect: connect([]) pushes v2 records, gives a link
h.disconnect()
const lr = d.connect((v, c) => { // expect: connect(fn) on a root: the lens and part 1's commit object
  const same: typeof d = v
  const c1: Commit<Row> = c
  for (const e of c.diff) { const k: string | number = e.key; void k }
  void same; void c1
})
const lrv: typeof d = lr.value // expect: a root link's value is the lens
lr.disconnect()
declare const signal: AbortSignal // Node's types declare it in this program
const sig: AbortSignalOf = signal // expect: a link's signal is the AbortSignal the program's types declare
d.a.val.connect((v, c) => { const n: number = v; const pc: PathCommit<number> = c; void n; void pc }, { signal }) // expect: a path link: the value there, frozen, and its c
const pl: Link<number> = d.a.val.connect(recs) // expect: records relative to the path
d.sum('val').connect((v) => { const n: number = v; void n }) // expect: a scalar link is handed its value
d.sum('val').connect({ total: 0 }, 'total') // expect: connect(obj, prop) mirrors a scalar
north.connect(recs) // expect: derived views connect too
north.connect({}, 'rows') // expect: connect(obj, prop) on a view
const loop: Loop<typeof north, Row> = north.connect() // expect: connect() with no function is a loop
async function turns(): Promise<void> {
  for await (const [v, t] of loop) { const r: Row[] | Rows = v[value]; const tt: Turn<Row> = t; void r; void tt; break }
  for await (const [v] of d.a.val.connect()) { const n: number = v; void n; break } // expect: a path loop gives the value
}
void turns
// a scalar's c, turn and loop: its entry has no key
d.sum('val').connect((v, c) => { const k: undefined = c.diff[0].key; const sc: ScalarCommit<number> = c; const se: ScalarEntry<number> | undefined = c.diff[0]; void k; void sc; void se }) // expect: a scalar's entry key is undefined
const sloop: ScalarLoop<number> = d.sum('val').connect() // expect: a scalar's loop
async function scalarTurns(): Promise<void> {
  for await (const [v, t] of sloop) { const n: number = v; const st: ScalarTurn<number> = t; const k: undefined = t.diff[0]?.key; void n; void st; void k; break }
}
void scalarTurns; void sig
// the probe names read undefined on an index-signature, a Record and an any source
const probeR: undefined = d.then // expect: Rows is a Record: then is no step
declare const anyD: Data<any> // a source of any type
const probeA: undefined = anyD.toJSON // expect: an any source: toJSON is no step
const probeI: undefined = $({} as { [k: string]: Row }).subscribe // expect: an index signature: subscribe is no step
const stepA: Lens<any> = anyD.foo // expect: any other name is a step
void probeR; void probeA; void probeI; void stepA
d.sink({ apply: (b) => void b }) // expect: sink(obj) stays: the object form
void pl; void lrv

// ── ordered / keyed materialization ──────────────────────────────────────────
const paged: OrderedData<Rows> = d.az('val', 10) // expect: OrderedData is nameable
const pagedRows: Row[] = paged[value] // expect: bounded az materializes an array
// an ordered view steps by the keys of the view it orders, never a position
const lit = $({ a: rows.a, b: rows.b })
const byKey: ReadonlyLens<Row> = lit.az('val').a // expect: an object-born source's ordered view steps by its keys
const byAt: ReadonlyLens<Row> = lit.za('val').at('b') // expect: at(k) by key too
const topKey: ReadonlyLens<Row> = lit.az('val').top(1).a // expect: an ordered view of an ordered view keeps the keys
const filtKey: ReadonlyLens<Row> = lit.az('val').filter(() => true).b // expect: a filter of one too
const om: OrderedMirror<typeof rows.a extends Row ? { a: Row; b: Row } : never> = lit.az('val').mirror() // expect: a mirror of an ordered view is ordered
const omRows: Row[] = om[value] // expect: its rows in rank order
om.set(lit.za('val')) // expect: moved to another view of its rows
const arrKey: ReadonlyLens<number> = prices.az((x, y) => x - y)[0] // expect: an array-born source's keys are its minted numbers
void byKey; void byAt; void topKey; void filtKey; void omRows; void arrKey
const keyedFilter: Record<string, number> = prices.filter((n) => n > 1)[value] // expect: array-born row ops materialize KEYED

// ── set algebra over keyed views ─────────────────────────────────────────────
const both = banded.intersect(north) // expect: intersect takes sibling keyed views
banded.union(north, hot) // expect: union multi-operand
d.except(north) // expect: except off the source's root lens
const bothRows: Rows = both[value] // expect: set output stays keyed

// ── buckets ──────────────────────────────────────────────────────────────────
const byRegion = d.group((r) => r.region) // expect: group(fn) infers the row
const bucket: Record<string, Row> | undefined = byRegion[value]['north'] // expect: buckets are keyed member maps
const regions: Record<string, string> = d.distinct((r) => r.region)[value] // expect: distinct(fn) keys by projection
const dedup: Record<string, Row> = $(rows).distinct()[value] // expect: identity distinct keeps rows
const ks: Record<string, string> = d.keys()[value] // expect: keys() view
const vs: Rows = d.values()[value] // expect: values() identity view

// ── the forms L2 keeps ───────────────────────────────────────────────────────
d.each((k, r) => { const rr: Row = r; void k; void rr }) // expect: each(fn) visits the rows
const n0: number = d.rowCount() // expect: rowCount()
const firstRow: Row = d.first()[value] // expect: first() is a lens at the first key
const lastRow: Row = d.last().get() // expect: last() is a lens at the last key
d.first().val.set(1) // expect: a source's first() writes
const nfirst: Row = north.first()[value] // expect: a derived view's first() is a READONLY lens
const w: RafWriter<number> = d.a.val.raf() // expect: raf() writer is typed to the leaf
w(5); w.flush(); w.cancel() // expect: writer verbs
const m: Mirror<Rows> = d.mirror() // expect: mirror() is the explicit swap lens
m.set(north) // expect: repointing accepts a compatible view
const nsnap: Rows = north.snapshot() // expect: snapshot() is typed
const na: Row = north.a[value] // expect: operator-view steps read through the view
const nav: number = north.a.val.get() // expect: ...to any depth
const ng: ReadonlyLens<Row> = north.at('a') // expect: a derived at() is a readonly lens
north.dispose() // expect: dispose() on a view's root

// ── dynamic / fallback sources ───────────────────────────────────────────────
const dyn = $({} as Record<string, number>)
dyn.az('whatever-column') // expect: scalar-row sources accept any string column (the fallback)
const dynSum: number = dyn.sum()[value] // expect: column-less sum over scalar rows
const anyLens: Lens<any> = d.at('a', 'nested') // expect: at(...keys) gives Lens<any>
anyLens.whatever.deeper.set(1) // expect: a Lens<any> steps anywhere

// ── the public vocabulary is NAMEABLE (the export gate) ──────────────────────
const _d: Data<Rows> = d // expect: Data
const _rd: ReadonlyData<Rows> = north // expect: ReadonlyData
const _row: RowOf<Rows> = { region: 'x', val: 1, nested: { deep: 0 } } // expect: RowOf
const _col: ColOf<Rows> = 'val' // expect: ColOf key-checks
const _sc: Scalar<number> = d.length() // expect: Scalar
const _st: Steps<Rows> = d // expect: Steps is nameable
const _stx: Lens<Row> = _st['anything'] // expect: Steps maps keys to typed lenses
const _rs: Reserved = 'at' // expect: at is reserved (a verb)
const _pr: Probe = 'then' // expect: Probe names the seven

// ── backed (data 5): a read lens over a backing ──────────────────────────────
const noRows: RowBacking = {
  bind: (t: Teller) => void t,
  size: () => 0,
  find: (_k: string, _out: RowRead) => false,
  read: (_n: RowNumber, _out: RowRead) => false,
  numOf: () => -1,
  keyOf: () => undefined,
  pass: () => {},
  listen: () => {},
}
const bk = backed<Row>(noRows, { name: 'orders' }) // expect: backed<R> is a ReadonlyData<Record<string, R>>
const bkRow: Row = bk.a[value] // expect: a step reads a row
const bkVal: number = bk.at('a').val.get() // expect: at(k) and deeper steps read
const bkBig: ReadonlyData<Rows> = bk.filter((r) => r.val > 10) // expect: operators over a backed source
const bkSum: number = bk.sum('val')[value] // expect: aggregates key-check against R
const ownRuntime: SurfaceRuntime = new Runtime() // expect: the kernel's Runtime class
const bkOn = backed<Row>(noRows, { name: 'orders', runtime: ownRuntime }) // expect: a runtime of its own

// ── $(value, { runtime, name }) (data 5): a plain source on its own runtime ──
const onOwn: Data<Rows> = $(rows, { runtime: ownRuntime, name: 'server-1' }) // expect: a plain source, writes and all
const sopts: SourceOpts = { name: 'orders' }
const namedOnly: Data<Rows> = $(rows, sopts)
onOwn.at('a').set(rows.a)

// ── rowOf (data 5): one row by key, no lens made ─────────────────────────────
const rowOfA: Row | undefined = rowOf(onOwn, 'a') // expect: a source's row, or undefined
const rowOfPrice: number | undefined = rowOf($([1, 2]), 0) // expect: an array-born source by its minted int key
const rowOfView: Row | undefined = rowOf(bkBig, 'a') // expect: a view's row, by any key
const rowOfBacked: Row | undefined = rowOf(bk, 'a') // expect: a backed row by its text key
const rawRows = null as unknown as SurfaceDataNode<Row> // a raw node, as lens[node] gives one
const rowOfNode: Row | undefined = rowOf(rawRows, 'a') // expect: a raw node's row
const untyped: any = d // an untyped lens, as handleFor() gives one
const rowOfAny: number = rowOf(untyped, 'a') // expect: rowOf on an any target is any, as at(k).get() is there

// ── scope (data 5, D2's B4): views owned ─────────────────────────────────────
const endViews: () => void = scope(() => d.filter((r) => r.val > 1)) // expect: fn runs now, its end comes back
scope((end) => end()) // expect: fn is handed its end
endViews()

void bkRow; void bkVal; void bkBig; void bkSum; void bkOn; void namedOnly
void rowOfA; void rowOfPrice; void rowOfView; void rowOfBacked; void rowOfNode; void rowOfAny

// ── bytesPerRow (data 5, data-store.9): a store's bytes a row ────────────────
const bytesOwn: number | undefined = bytesPerRow(onOwn) // expect: a source's root lens
const bytesPrices: number | undefined = bytesPerRow($([1, 2])) // expect: an array-born source's root lens
const bytesNode: number | undefined = bytesPerRow(rawRows) // expect: a raw node
void bytesOwn; void bytesPrices; void bytesNode
void ordered; void orderedGet; void rechain; void mapped; void count; void total; void mean; void hi; void loName
void hiRow; void any10; void all10; void scalarSum; void folded; void inc; void size; void bound
void covariant; void a2; void av; void deep; void deep2; void fixedOn; void row0; void thenN; void sameLens; void minted; void pagedRows; void keyedFilter
void bothRows; void bucket; void regions; void dedup; void ks; void vs; void n0; void firstRow
void lastRow; void nfirst; void nsnap; void na; void nav; void ng; void dynSum
void _d; void _rd; void _row; void _col; void _sc; void _stx; void _rs; void _pr

// ── rows in two levels (data 5, D3): $(value, { rows: 'grouped' }) ──────────
type Msg = { text: string; at: number }
const chat = $<Msg>({ general: { m1: { text: 'hi', at: 1 } } }, { rows: 'grouped' })
const chatRooms: Grouped<Msg> = chat.get() // expect: the nested value
const chatRoom: Record<string, Msg> | undefined = chat.at('general').get() // expect: a partition's rows
const chatMsg: Msg = chat.at('general', 'm1').get() // expect: a row
chat.at('general', 'm1').set({ text: 'hey', at: 2 }) // expect: a row's write
chat.at('general').set({ m1: { text: 'a', at: 1 } }) // expect: a partition's write
const chatLatest: InPartition<Msg, true> = chat.at('general').za('at') // expect: an operator inside one partition
const chatAll: ReadonlyGroupedData<Msg, true> = chat.az('at') // expect: an order over every row
const chatLoud: ReadonlyGroupedData<Msg> = chat.filter((m, key, partition) => m.text.length > key.length + partition.length)
const chatRow: Msg | undefined = rowOf(chat, 'general', 'm1') // expect: two keys at the root
const chatRowIn: Msg | undefined = rowOf(chat.at('general'), 'm1') // expect: one at a partition
const chatRowView: Msg | undefined = rowOf(chat.az('at').at('general'), 'm1') // expect: one at a view's partition
const chatBoth: InPartition<Msg> = chat.at('general').union(chat.at('random')) // expect: a source's partition is a set operand
const chatServed: ReadonlyGroupedData<Msg, false, 'backed'> = backed<Msg>(noRows, { rows: 'grouped' }) // expect: a backed source of two levels
const chatPart: Partition<Msg> = chat.general // expect: a step is a partition
const chatBytes: number | undefined = bytesPerRow(chat) // expect: a source of two levels counts its store, its index among it
void chatBytes
void chatRooms; void chatRoom; void chatMsg; void chatLatest; void chatAll; void chatLoud; void chatRow; void chatRowIn; void chatRowView; void chatBoth; void chatServed; void chatPart
