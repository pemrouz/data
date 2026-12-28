// types/surface.ts — the TYPES-FIRST public surface (plan §3.2; STATUS
// "known gaps" item 4). DECLARATION LEVEL: this module types the EXISTING v3
// runtime — it adds one typed facade (`typedDollar`, a cast over the runtime
// `$`) and zero runtime behavior. Gate: `npx tsc -p v3/types` compiles
// check.ts (positives) + check.negative.ts (@ts-expect-error negatives)
// against these types with noCheck:false.
//
// The vocabulary mirrors api/index.ts's ACTUAL runtime dispatch:
//
// - Every handle is now a LENS (data 5, D2; the owner's L1 to L11, fero's
//   V5-86): an address. A property read is a step one key down (a new
//   lens, kept by nothing), `at(...keys)` the same steps at once, and a
//   call takes its last step as the verb, so a name is a key until it is
//   called (`d.filter` is the key 'filter'; `d.filter(fn)` the operator).
//   The steps are a mapped type over the value's keys, so a wrong field
//   does not compile; the seven probe names (`then`, `toJSON`, …) read
//   undefined on every lens and are no steps here (a key of that name
//   takes `at()`). Assignment and `delete` are no writes (every step is
//   `readonly`), and `await lens` is the lens, not its value.
// - `Data<T>` — a `$()` source's root lens: its reads, its operators, its
//   root writes (insert/patch/ingest/promote: the runtime refuses set(v)
//   and remove() at a root), and writable steps.
// - `ReadonlyData<T>` — a view's root lens (an operator's, a backed
//   source's): reads, operators and read-only steps, with no write verb,
//   so a write on a derived view fails at the method name.
// - `Lens<V>` / `ReadonlyLens<V>` — a lens at a path below a source's or a
//   view's root: `get()`, the links (`connect`), and on a source the
//   writes at a path (`set(v)`, `remove()`, `raf()`). No operator and no
//   view verb (each, rowCount, first, last, mirror, dispose) at a path:
//   the runtime refuses them there.
// - `View<out T>` — the covariant read side: anything holding a current
//   value ([value] + the [node] brand). `Reactive<T> = T | View<T>` types
//   every reactive value-slot arg (the ops/reactive.ts uniform binder:
//   gt/lt/gte/lte thresholds, za/az/top/limit window sizes, sum/avg
//   columns). Path lenses and scalars both satisfy `View` structurally,
//   so `d.za('val', controls.page)` and `d.gt('val', other.sum('x'))` bind.
// - `Scalar<V>` — an aggregate result's root lens: View + get/connect/dispose.
//   sum → number (0 on empty); avg → number|undefined; length → number;
//   max/min → column-element-typed |undefined; some/every → boolean.
// - Ordered views MATERIALIZE AS ARRAYS in rank order (STATUS decision):
//   az/za/top/limit/reverse return `OrderedData<T>`: [value] an array of
//   RowOf<T>, its steps by the keys of the view it orders.
// - Keyed materialization: row/set/bucket ops have NO order channel, so
//   over an ARRAY-born source their [value] is the keyed object
//   `Record<string, Row>` (minted integer keys, stringified) — `KeyedOf<T>`
//   encodes exactly what `materialize()` produces.
//
// NB the `Reserved` union below is a hand-mirror of contract/index.ts's
// runtime `RESERVED` Set (which has no literal types to derive from). The
// planned registry-generated surface replaces both; until then keep them in
// lockstep. Since the lens it lists the names a CALL takes as a verb or an
// operator: no name hides a key.

import type { ChangeRecordV2, WireRecord, RowKey } from '../contract/index.ts'
// The Runtime class itself, by type only (backed()'s runtime option): its
// cone, the kernel and the contract, type-checks in this program, where the
// api's does not (see the typedDollar note below).
import type { Runtime as SurfaceRuntime } from '../kernel/runtime.ts'
// The kernel's node class, by type only (rowOf()'s raw-node target); its
// module is in this program already, as the Runtime's.
import type { DataNode as SurfaceDataNode } from '../kernel/node.ts'

export type { ChangeRecordV2, WireRecord, RowKey, SurfaceRuntime, SurfaceDataNode }

// The lens's symbols. Minted via Symbol.for against the SAME global
// registry keys api/index.ts uses, so these are the identical runtime
// symbols WITHOUT importing the api module (see the typedDollar note below
// for why the api must not enter this gate's program as a static import) —
// and unlike the api's `symbol`-typed consts, these are `unique symbol`s,
// which is what lets an interface declare `readonly [value]: T`.
export const value: unique symbol = Symbol.for('data.v4.value')
export const node: unique symbol = Symbol.for('data.v4.node')

// Structural mirror of kernel/node.ts's SubscriptionHandle (declared here
// rather than imported: kernel/node.ts transitively pulls kernel/runtime.ts,
// which carries a known type error — see the typedDollar note).
export interface SubscriptionHandle {
  dispose(): void
}

// ── reserved names ───────────────────────────────────────────────────────────
// Mirror of contract/index.ts RESERVED: the names a call takes as a verb or
// an operator (d.filter(fn), d.a.set(v)). Since the lens (data 5, D2) no
// name hides a key: d.filter is the key 'filter' until it is called, so the
// steps below are NOT filtered by this union.
export type Reserved =
  // verbs
  | 'get' | 'at' | 'set' | 'insert' | 'remove' | 'patch' | 'ingest' | 'connect'
  | 'snapshot' | 'raf' | 'first' | 'last' | 'mirror' | 'dispose'
  | 'sink' // the object form, sink({ apply, … }) (the owner's L7)
  | 'promote' // v4: pre-pay the container-adoption spike (W11)
  | 'each' | 'rowCount' // v4: the no-copy read protocol (W9)
  // operators
  | 'filter' | 'between' | 'gt' | 'lt' | 'gte' | 'lte'
  | 'az' | 'za' | 'top' | 'limit' | 'page'
  | 'length' | 'sum' | 'avg' | 'max' | 'min' | 'some' | 'every'
  | 'intersect' | 'union' | 'except'
  | 'group' | 'distinct' | 'map' | 'to' | 'reduce'
  | 'median' | 'percentile' | 'quantile' // v4: the quantile family (W13)
  | 'keys' | 'values' | 'reverse' | 'join'
// NB: 'page' / 'join' are RESERVED but UNIMPLEMENTED (the runtime throws) —
// they are deliberately ABSENT from Ops<T>, so calling them is a compile
// error now (on a source with no key of that name) and gains a signature
// (not a breaking change) when they land.

// The seven names every lens reads as undefined (V5-12 pick 11; fero's
// LENS 2.1): never steps; a key of one of these names takes at().
export type Probe = 'then' | 'toJSON' | 'constructor' | '$$typeof' | 'asymmetricMatch' | 'nodeType' | 'subscribe'

// ── shape helpers ────────────────────────────────────────────────────────────

// What [value] / snapshot() materialize for a lens over T (identity today;
// named so the materialization contract has a nameable home).
export type SnapshotOf<T> = T

// The row (member) type of a collection T.
export type RowOf<T> = T extends readonly (infer R)[]
  ? R
  : T extends object
    ? T[Extract<keyof T, string>]
    : never

// Column names, key-checked against the row shape. Object rows key-check;
// scalar rows (and any row type without a static keyset) fall back to
// string — the v2 fallback rule.
export type ColOf<T> = RowOf<T> extends infer R
  ? [R] extends [object]
    ? Extract<keyof R, string>
    : string
  : never

// The element type of column C on T's rows (threshold / max / min typing).
export type ColVal<T, C extends string> = RowOf<T> extends infer R
  ? [R] extends [object]
    ? C extends keyof R
      ? R[C]
      : never
    : R
  : never

// What a KEYED (order-channel-free) derived view materializes over T:
// object sources keep their shape; array-born sources become the keyed
// object of minted keys (row/set/bucket operators do not forward order).
export type KeyedOf<T> = T extends readonly (infer R)[] ? Record<string, R> : T

// Addressable member keys of a source (set/get/patch): minted integer keys
// for array-born sources, string keys otherwise.
export type KeyOf<T> = T extends readonly unknown[] ? number : Extract<keyof T, string>

// The member value at key K.
export type MemberOf<T, K extends PropertyKey> = T extends readonly (infer R)[]
  ? R
  : K extends keyof T
    ? T[K]
    : never

// ── the covariant read side + reactive value slots ───────────────────────────

export interface View<out T> {
  readonly [value]: T
  readonly [node]: object
}

// Every reactive value-slot arg (ops/reactive.ts): a plain value or any
// live view of one — a scalar aggregate, a path lens, a view's root lens.
export type Reactive<T> = T | View<T>

// ── links (data 5, D2: connect and its handle) ───────────────────────────────

// What every connect() gives: the value the link holds now (the lens it was
// called on, at a root; the value there, at a path and on a scalar), which
// throws once the link has ended, and its end (bound, safe twice).
export interface Link<out V> {
  readonly value: V
  readonly disconnect: () => void
}

// A loop's turn (connect() with no function): the newest value, with c.diff
// merged since the last turn; no recs() or text().
export interface Turn<T = unknown> {
  readonly first: boolean
  readonly diff: readonly DiffEntry<T>[]
}
export interface Loop<out V, T = unknown> extends Link<V>, AsyncIterable<readonly [V, Turn<T>]> {}
// A scalar view's diff entry: a scalar has no rows, so its entry has no
// key (undefined, as the runtime gives it); a scalar's c, turn and loop.
export type ScalarEntry<V = unknown> = Unkeyed<DiffEntry<V>>
type Unkeyed<E> = E extends unknown ? { readonly [P in keyof E]: P extends 'key' | 'partition' ? undefined : E[P] } : never
export interface ScalarTurn<V = unknown> {
  readonly first: boolean
  readonly diff: readonly ScalarEntry<V>[]
}
export interface ScalarLoop<out V> extends Link<V>, AsyncIterable<readonly [V, ScalarTurn<V>]> {}

// An end a link takes besides disconnect() and its scope's: an AbortSignal,
// which is what the runtime takes (it checks instanceof AbortSignal). It is
// the AbortSignal the program's types declare (the DOM lib's, or Node's),
// named through globalThis so these types need no DOM lib; where no lib
// declares one, no signal can be passed (never).
export type AbortSignalOf = typeof globalThis extends { readonly AbortSignal: { readonly prototype: infer S } } ? S : never
export interface LinkOpts {
  readonly signal?: AbortSignalOf
}
// The records form's options: the signal and today's { origin, clone, initial }.
export interface RecordsOpts extends LinkOpts, SinkOpts {}

// What a link at a path and a scalar view's link hand fn as c (the owner's
// L5): one diff entry read at the lens, and the records relative to it.
export interface PathCommit<V = unknown> {
  readonly first: boolean
  readonly origin: symbol | null
  readonly diff: readonly DiffEntry<V>[]
  readonly order: undefined
  recs(): readonly ChangeRecordV2[]
  text(): string
}
// What a scalar view's link hands fn as c: a PathCommit whose one entry has
// no key (a scalar has no rows).
export interface ScalarCommit<V = unknown> {
  readonly first: boolean
  readonly origin: symbol | null
  readonly diff: readonly ScalarEntry<V>[]
  readonly order: undefined
  recs(): readonly ChangeRecordV2[]
  text(): string
}

// ── scalars (aggregate results) ──────────────────────────────────────────────

// A scalar view's root lens: its value, its links, its end.
export interface Scalar<out V> extends View<V> {
  get(): V
  snapshot(): V
  connect(fn: (value: V, c: ScalarCommit<V>) => void, opts?: LinkOpts): Link<V>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<this>
  connect(obj: object, prop: string, opts?: LinkOpts): Link<this>
  connect(opts?: LinkOpts): ScalarLoop<V>
  // NB deliberately ABSENT (runtime throws on scalars): sink() / each() /
  // rowCount() / first() / last() — collection-view surface only.
  dispose(): void
}

// ── raf writer (the coalescing writer a path lens's raf() returns) ───────────

export interface RafWriter<in V> {
  (v: V): void
  flush(): void
  cancel(): void
}

// ── path lenses (an address below a root: no operators, no view verbs) ──────

// What every lens at a path reads and links.
interface PathReads<V> {
  readonly [value]: V
  readonly [node]: object
  get(): V
  snapshot(): V
  connect(fn: (value: V, c: PathCommit<V>) => void, opts?: LinkOpts): Link<V>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<V>
  connect(obj: object, prop: string, opts?: LinkOpts): Link<V>
  connect(opts?: LinkOpts): Loop<V, V>
}

// A lens at a path below a $() source's root: the writes at a path (the
// owner's L3: set(v), remove(), raf(); clause 10's deep-path law).
export type Lens<V> = PathReads<V> & {
  set(v: V): void
  remove(): void // depth 1 removes the row; deeper DELETES the field (clause 10a; absent targets no-op)
  raf(): RafWriter<V>
  at(...keys: readonly (string | number)[]): Lens<any>
} & Steps<V>

// A lens at a path below a view's root: reads and links only.
export type ReadonlyLens<V> = PathReads<V> & {
  at(...keys: readonly (string | number)[]): ReadonlyLens<any>
} & ReadonlySteps<V>

// The steps: one key down, a lens a key (never filtered by Reserved: a
// name is a key until it is called); the probe names are not steps. An
// `any` value steps anywhere; a primitive has no steps.
export type Steps<T> = 0 extends 1 & T
  ? ProbeReads<any> & { readonly [key: string]: Lens<any> }
  : T extends readonly (infer R)[]
    ? { readonly [i: number]: Lens<R> }
    : T extends object
      ? ProbeReads<T> & { readonly [K in Exclude<Extract<keyof T, string>, Probe>]-?: Lens<T[K]> }
      : {}

export type ReadonlySteps<T> = 0 extends 1 & T
  ? ProbeReads<any> & { readonly [key: string]: ReadonlyLens<any> }
  : T extends readonly (infer R)[]
    ? { readonly [i: number]: ReadonlyLens<R> }
    : T extends object
      ? ProbeReads<T> & { readonly [K in Exclude<Extract<keyof T, string>, Probe>]-?: ReadonlyLens<T[K]> }
      : {}

// The probe names read undefined on every lens: where T's keys take one (an
// `any` value, an index signature, a Record, a key of that name), the name
// is typed undefined, never a step.
type ProbeReads<T> = { readonly [K in Probe as K extends keyof T ? K : never]?: undefined }

// ── operators (generated-from-registry is the end state; hand-mirrored) ──────

// A row comparator for az/za's function form.
export type CmpFn<T> = (a: RowOf<T>, b: RowOf<T>) => number

// A keyed-collection operand for the set operators (any view whose rows are
// R — a source's root lens, a derived view's, an ordered view's).
export type KeyedView<R> = View<Record<string, R>> | View<readonly R[]>

export interface Ops<T, O extends boolean = false, F extends Fam = 1> {
  // row ops (keyed output — no order channel)
  filter(pred: (row: RowOf<T>, ...k: FnKeys<F>) => unknown): Keyed<T, F>
  map<U>(fn: (row: RowOf<T>, ...k: FnKeys<F>) => U): Mapped<U, F>
  gt<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): Keyed<T, F>
  lt<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): Keyed<T, F>
  gte<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): Keyed<T, F>
  lte<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): Keyed<T, F>
  // between's bounds are STATIC numerics on this surface: the runtime's
  // reactive path is the node-level setBounds/hidden bounds source, which
  // the handle does not yet expose (kernel gap — see the layer notes).
  between(col: ColOf<T>, bounds?: readonly [(number | undefined)?, (number | undefined)?]): Keyed<T, F>

  // ordered views — ARRAYS in rank order; window sizes are reactive slots
  az(by: ColOf<T> | CmpFn<T>, n?: Reactive<number>): Ordered<T, F>
  za(by: ColOf<T> | CmpFn<T>, n?: Reactive<number>): Ordered<T, F>
  top(n: Reactive<number>): Ordered<T, F>
  limit(n: Reactive<number>): Ordered<T, F>

  // aggregates — precisely-typed scalars
  length(): Scalar<number> // NB no length(fn) histogram: v3's lengthBuckets is not handle-dispatchable yet
  sum(col?: Reactive<ColOf<T>>): Scalar<number>
  avg(col?: Reactive<ColOf<T>>): Scalar<number | undefined>
  max(): Scalar<RowOf<T> | undefined>
  max<C extends ColOf<T>>(col: C): Scalar<ColVal<T, C> | undefined>
  min(): Scalar<RowOf<T> | undefined>
  min<C extends ColOf<T>>(col: C): Scalar<ColVal<T, C> | undefined>
  some(fn: (row: RowOf<T>) => unknown): Scalar<boolean>
  every(fn: (row: RowOf<T>) => unknown): Scalar<boolean>
  // W12: the column overloads — some('col')/every('col') test row[col]
  // truthiness; dedup by column name.
  some<C extends ColOf<T>>(col: C): Scalar<boolean>
  every<C extends ColOf<T>>(col: C): Scalar<boolean>
  // W13: the quantile family — sorted-multiset scalars, R-type-7
  // interpolation; empty set → undefined. Column optional when rows are
  // themselves numeric.
  median(col?: string): Scalar<number | undefined>
  percentile(col: string, p: number): Scalar<number | undefined>
  percentile(p: number): Scalar<number | undefined>
  quantile(col: string, q: number): Scalar<number | undefined>
  quantile(q: number): Scalar<number | undefined>
  // reduce's init is the fold's identity ELEMENT — a plain value, never a
  // view (the runtime's assertPlainInit throws on a reactive init; here a
  // handle simply isn't assignable to A once acc pins it).
  reduce<A>(fn: (acc: A, row: RowOf<T>, ...k: FnKeys<F>) => A, init: A): Scalar<A>
  reduce<A>(
    add: (acc: A, row: RowOf<T>, ...k: FnKeys<F>) => A,
    remove: (acc: A, row: RowOf<T>, ...k: FnKeys<F>) => A,
    init: A,
  ): Scalar<A>
  to<U>(fn: (plain: Plain<T, O, F>, prev: U | undefined) => U): Scalar<U>

  // set algebra (operands are any keyed views of the same row type)
  intersect(...others: readonly SetOperand<T, F>[]): Keyed<T, F>
  union(...others: readonly SetOperand<T, F>[]): Keyed<T, F>
  except(...others: readonly SetOperand<T, F>[]): Keyed<T, F>

  // buckets
  group(fn: (row: RowOf<T>, ...k: FnKeys<F>) => unknown): ReadonlyData<Record<string, Bucket<T, F>>>
  distinct(): ReadonlyData<Record<string, RowOf<T>>>
  distinct<U>(fn: (row: RowOf<T>) => U): ReadonlyData<Record<string, U>>

  // iter (tap is gone since the lens: connect(fn) does its job)
  keys(): KeysOut<F>
  values(): Keyed<T, F>
}

// ── the sink and commit shapes ───────────────────────────────────────────────

// W2: options for the record-profile connect forms.
export interface SinkOpts {
  readonly origin?: symbol | null
  readonly clone?: boolean
  readonly initial?: boolean
}

// W2: the native batch subscription (d.sink(...)) — CommitBatch by
// reference. Batch typed loosely here (the full delta vocabulary lives in
// contract/delta.ts; public.d.ts carries the precise mirror).
export interface NativeSink<T = unknown> {
  readonly wantsOrder?: boolean
  readonly origin?: symbol | null
  init?(snapshot: Map<RowKey, T>, order?: readonly RowKey[]): void
  apply(batch: unknown): void
}

// data 5: the commit object a function sink is handed (public.d.ts carries
// the precise delta types; seam/commit.ts is the runtime).
export type DiffEntry<T = unknown> = { readonly op: 'add' | 'remove' | 'update'; readonly key: RowKey; readonly row?: T; readonly prev?: T } & { readonly version: number | undefined; readonly partition: RowKey }
export type OrderEntry = { readonly op: 'orderInsert' | 'orderRemove' | 'orderMove'; readonly key: RowKey; readonly index: number; readonly from?: number; readonly partition: RowKey }
export interface Commit<T = unknown> {
  readonly first: boolean
  readonly origin: symbol | null
  readonly diff: readonly DiffEntry<T>[]
  readonly order: readonly OrderEntry[] | undefined
  recs(): readonly WireRecord[]
  text(): string
}

// ── root lenses (a source's or a view's) ─────────────────────────────────────

// What every collection view's root lens reads and links; W: whether its
// steps write (a $() source's) or only read (a view's).
interface RootReads<T, W extends boolean, O extends boolean = false> {
  readonly [value]: SnapshotOf<Rows<T, O>>
  readonly [node]: object
  get(): SnapshotOf<Rows<T, O>>
  snapshot(): SnapshotOf<Rows<T, O>>
  snapshot(opts?: { freeze?: boolean }): unknown // rows always frozen when handed out (data 5); { freeze: true }: the container too
  // connect(fn): fn(value, c) at once (at the batch's commit inside a
  // batch) and in each commit that changes the view; value is this lens
  // (part 1's sink(fn), the owner's L4)
  connect(fn: (value: this, c: Commit<RowOf<T>>) => void, opts?: LinkOpts): Link<this>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<this> // v2 records (compat's profile)
  connect(obj: object, prop: string, opts?: LinkOpts): Link<this> // obj[prop] kept set to the view's value
  connect(opts?: LinkOpts): Loop<this, RowOf<T>> // for await (const [v, c] of d.connect())
  sink(s: NativeSink & { readonly call?: never }): SubscriptionHandle // W2's object form (L7); a function is never a NativeSink
  each(fn: (key: RowKey, row: RowOf<T>) => void): void // W9: no-copy one-pass read
  rowCount(): number // W9: live count, no snapshot
  // a lens at the first or last key now (its order's, else its first and last)
  first(): W extends true ? Lens<RowOf<T>> : ReadonlyLens<RowOf<T>>
  last(): W extends true ? Lens<RowOf<T>> : ReadonlyLens<RowOf<T>>
  // at(k): the step by a key held in a variable (or named like a probe)
  at<K extends KeyOf<T>>(key: K): W extends true ? Lens<MemberOf<T, K>> : ReadonlyLens<MemberOf<T, K>>
  at(...keys: readonly (string | number)[]): W extends true ? Lens<any> : ReadonlyLens<any>
  dispose(): void
  mirror(): O extends true ? OrderedMirror<T> : Mirror<T>
}

// The root writes of a $() source (the owner's L3: set(k, v) and update(v)
// are gone; a row is written at its path, d.at(k).set(row)).
interface Writes<T> {
  insert(v: RowOf<T>, at?: number): RowKey
  patch(pairs: readonly (readonly [KeyOf<T>, RowOf<T>])[]): void
  ingest(
    records: readonly (WireRecord | ChangeRecordV2)[],
    opts?: {
      readonly origin?: symbol
      readonly onReject?: (reject: { readonly index: number; readonly record: WireRecord | ChangeRecordV2; readonly error: unknown }) => void
    },
  ): { readonly applied: number; readonly rejected: number }
  // W11: pre-pay the container-adoption spike. SOURCE-ONLY like ingest() —
  // the runtime throws on operator views.
  promote(): void
  // NB deliberately ABSENT (the runtime THROWS on each at a source root):
  // set(v), update(v) and remove() — a row is d.at(k).set(row), its
  // removal d.at(k).remove().
}

// ── the lens types by their names (kept from the handle: Data, ReadonlyData,
// OrderedData, Mirror) ───────────────────────────────────────────────────────

// A $() source's root lens: reads + root writes + writable steps.
export type Data<T> = RootReads<T, true> & Ops<T> & Writes<T> & Steps<T>

// A view's root lens (an operator's, a backed source's): read-only.
export type ReadonlyData<T> = RootReads<T, false> & Ops<T> & ReadonlySteps<T>

// An ordered view (az/za/top/limit/reverse): [value], get() and to() give
// its rows as an ARRAY in rank order, and its steps, at() and its rows'
// keys are the keys of the view it orders (an object-born source's texts,
// an array-born one's minted numbers), never a position. Its operators and
// its mirror keep those keys.
export type OrderedData<T> = RootReads<T, false, true> & Ops<T, true> & ReadonlySteps<T>
// What an ordered view's [value] is (O): its rows in rank order; else T.
type Rows<T, O extends boolean> = O extends true ? RowOf<T>[] : T

// A mirror (the explicit $(view)-swap replacement): a read view plus the
// single repoint verb — set(view) repoints it as one consolidated diff.
export type Mirror<T> = ReadonlyData<T> & { set(view: View<T>): void }
// A mirror of an ordered view: ordered as it is, moved to any view of its rows.
export type OrderedMirror<T> = OrderedData<T> & { set(view: View<RowOf<T>[]>): void }

// ── rows in two levels (data 5, D3) ──────────────────────────────────────────
// $(value, { rows: 'grouped' }) and backed(backing, { rows: 'grouped' }): a
// source whose rows sit at two keys, a partition's and a row's, each any
// text. R is the row type, and the value { [partition]: { [row]: R } }. The
// root lens steps to a partition (d.at(p), d.p) and to a row (d.at(p, r),
// d.p.r) and below it. Every key that goes out is text: a user function
// given a key gets the row key, then its partition; each c.diff and c.order
// entry carries its partition. Nothing names one key a row: there is no
// sink(obj), and no c.recs() or c.text() at a root or a partition
// (connect(records) gives v2 records keyed [p, r, ...path]). Every output
// with no order of its own comes in pair order: the partition's text, then
// the row's.

export type Grouped<R> = Record<string, Record<string, R>>

// F, the keys a family's rows are named by: 1 one level (the row's key);
// 'part' inside one partition of rows in two levels; 'pair' over every row
// of rows in two levels. Ops<T, O, F> types each by it.
export type Fam = 1 | 'part' | 'pair'
// What a user function is handed after the row: its key, and over rows in
// two levels its partition too.
export type FnKeys<F extends Fam> = F extends 1 ? [key: RowKey] : [key: string, partition: string]
// What a row operator, a set operator and values() give: a view of the same
// rows, keyed as its parent's.
export type Keyed<T, F extends Fam> = F extends 'pair'
  ? ReadonlyGroupedData<RowOf<T>>
  : F extends 'part'
    ? InPartition<RowOf<T>>
    : ReadonlyData<KeyedOf<T>>
// What map() gives: rows U, keyed as its parent's.
export type Mapped<U, F extends Fam> = F extends 'pair' ? ReadonlyGroupedData<U> : F extends 'part' ? InPartition<U> : ReadonlyData<Record<string, U>>
// What an order gives: its rows in rank order, keyed as its parent's.
export type Ordered<T, F extends Fam> = F extends 'pair'
  ? ReadonlyGroupedData<RowOf<T>, true>
  : F extends 'part'
    ? InPartition<RowOf<T>, true>
    : OrderedData<T>
// The plain value to() is handed: over every row of two levels, nested.
export type Plain<T, O extends boolean, F extends Fam> = F extends 'pair'
  ? O extends true
    ? RowOf<T>[]
    : Grouped<RowOf<T>>
  : SnapshotOf<Rows<T, O>>
// A set operator's operand: a view of the same rows; over rows in two
// levels any view of the same source (a partition's, or one over every row)
// or a source's partition (d.at(p), its partition's node); a view's
// partition (v.at(p)) is none.
export type SetOperand<T, F extends Fam> = F extends 1
  ? KeyedView<RowOf<T>>
  : KeyedView<RowOf<T>> | View<Grouped<RowOf<T>>> | Partition<RowOf<T>> | ReadonlyPartition<RowOf<T>>
// A group's bucket: its rows by key, over every row of two levels by
// partition then key.
export type Bucket<T, F extends Fam> = F extends 'pair' ? Grouped<RowOf<T>> : Record<string, RowOf<T>>
// What keys() gives: each row's key as its value, keyed as its parent's.
export type KeysOut<F extends Fam> = F extends 'pair' ? ReadonlyGroupedData<string> : F extends 'part' ? InPartition<string> : ReadonlyData<Record<string, string>>

// A diff entry and an order entry over rows in two levels: the row's key
// as text, its partition beside it.
export type PairEntry<R = unknown> = DiffEntry<R> & { readonly key: string; readonly partition: string }
export type PairOrderEntry = OrderEntry & { readonly key: string; readonly partition: string }
// The commit a connect(fn) over rows in two levels hands fn: as Commit, its
// entries by pair, and no recs() or text() (a wire record names one key a
// row; connect(records) gives v2 records by pair).
export interface PairCommit<R = unknown> {
  readonly first: boolean
  readonly origin: Commit<R>['origin']
  readonly diff: readonly PairEntry<R>[]
  readonly order: readonly PairOrderEntry[] | undefined
}

// The root lens of a source of rows in two levels ('source' a $() one,
// 'backed' a backed() one) or of a view over every row ('view'); O: an
// ordered view.
export type GroupedKind = 'source' | 'backed' | 'view'
interface GroupedReads<R, K extends GroupedKind, O extends boolean> {
  readonly [value]: O extends true ? R[] : Grouped<R>
  readonly [node]: object
  get(): O extends true ? R[] : Grouped<R> // reads once, holds nothing; each row frozen
  snapshot(opts?: { freeze?: boolean }): Map<string, Map<string, R>> // a Map by partition of Maps by row key
  connect(fn: (value: this, c: PairCommit<R>) => void, opts?: LinkOpts): Link<this>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<this> // keyed [p, r, ...path]
  connect(obj: object, prop: string, opts?: LinkOpts): Link<this>
  connect(opts?: LinkOpts): Loop<this, R>
  each(fn: (key: string, row: R, partition: string) => void): void // in pair order
  rowCount(): number
  // a lens at the first or last row (pair order, or the view's)
  first(): K extends 'source' ? Lens<R> : ReadonlyLens<R>
  last(): K extends 'source' ? Lens<R> : ReadonlyLens<R>
  at(partition: string | number): PartitionOf<R, K>
  at(partition: string | number, key: string | number): K extends 'source' ? Lens<R> : ReadonlyLens<R>
  at(partition: string | number, key: string | number, ...path: readonly (string | number)[]): K extends 'source' ? Lens<any> : ReadonlyLens<any>
  median(col?: string): Scalar<number | undefined>
  percentile(col: string, p: number): Scalar<number | undefined>
  percentile(p: number): Scalar<number | undefined>
  quantile(col: string, q: number): Scalar<number | undefined>
  quantile(q: number): Scalar<number | undefined>
  dispose(): void
  mirror(): GroupedMirror<R, O>
  // NB deliberately ABSENT (the runtime throws on each): sink(obj), and at
  // the root set(v), remove(), raf(), insert() and patch() — a write goes
  // to a partition, d.at(p).set(rows), or to a row, d.at(p, r).set(row)
}
type GroupedSteps<R, K extends GroupedKind> = ProbeReads<any> & { readonly [partition: string]: PartitionOf<R, K> }
// The root writes a source of rows in two levels keeps: records keyed
// [p, r, ...path] (an insert names [p] with the row key in at).
interface GroupedWrites {
  ingest(
    records: readonly ChangeRecordV2[],
    opts?: {
      readonly origin?: symbol
      readonly onReject?: (reject: { readonly index: number; readonly record: WireRecord | ChangeRecordV2; readonly error: unknown }) => void
    },
  ): { readonly applied: number; readonly rejected: number }
  promote(): void // nothing to do: the partition index is made with the source
}

// A $() source of rows in two levels: its root lens.
export type GroupedData<R> = GroupedReads<R, 'source', false> & Ops<Record<string, R>, false, 'pair'> & GroupedWrites & GroupedSteps<R, 'source'>
// A view over every row of rows in two levels (O: ordered), or a backed()
// source's root lens ('backed'): reads, operators and read-only steps.
export type ReadonlyGroupedData<R, O extends boolean = false, K extends 'backed' | 'view' = 'view'> = GroupedReads<R, K, O> &
  Ops<Record<string, R>, O, 'pair'> &
  GroupedSteps<R, K>
export type GroupedMirror<R, O extends boolean = false> = ReadonlyGroupedData<R, O> & { set(view: View<O extends true ? R[] : Grouped<R>>): void }

// A partition lens, d.at(p): its rows { [row]: R } (undefined when it has
// none), its links, and on a source its operators.
interface PartitionReads<R> {
  readonly [value]: Record<string, R> | undefined
  readonly [node]: object
  get(): Record<string, R> | undefined
  snapshot(opts?: { freeze?: boolean }): Map<string, R>
  // a link at a partition: c holds only its rows
  connect(fn: (value: this, c: PairCommit<R>) => void, opts?: LinkOpts): Link<this>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<this> // keyed [r, ...path]
  connect(obj: object, prop: string, opts?: LinkOpts): Link<this>
  connect(opts?: LinkOpts): Loop<this, R>
  each(fn: (key: string, row: R, partition: string) => void): void
  rowCount(): number
}
interface PartitionOps<R, W extends boolean> {
  first(): W extends true ? Lens<R> : ReadonlyLens<R>
  last(): W extends true ? Lens<R> : ReadonlyLens<R>
  at(key: string | number): W extends true ? Lens<R> : ReadonlyLens<R>
  at(key: string | number, ...path: readonly (string | number)[]): W extends true ? Lens<any> : ReadonlyLens<any>
  median(col?: string): Scalar<number | undefined>
  percentile(col: string, p: number): Scalar<number | undefined>
  percentile(p: number): Scalar<number | undefined>
  quantile(col: string, q: number): Scalar<number | undefined>
  quantile(q: number): Scalar<number | undefined>
}
// A $() source's partition: its writes, each one batch — set(rows) sets
// each row given and removes every other, remove() removes every row,
// patch([[r, row], …]) sets the rows given.
interface PartitionWrites<R> {
  set(rows: Record<string, R>): void
  remove(): void
  raf(): RafWriter<Record<string, R>>
  patch(pairs: readonly (readonly [string | number, R])[]): void
}
export type Partition<R> = PartitionReads<R> & PartitionOps<R, true> & PartitionWrites<R> & Ops<Record<string, R>, false, 'part'> & Steps<Record<string, R>>
// A backed() source's partition: its reads, links and operators.
export type ReadonlyPartition<R> = PartitionReads<R> & PartitionOps<R, false> & Ops<Record<string, R>, false, 'part'> & ReadonlySteps<Record<string, R>>
// A view's partition (v.at(p)): its rows of the partition, in the view's
// order, and its links; no operator (one runs on the view's root, or on a
// source's partition).
export type ViewPartition<R> = PartitionReads<R> & {
  first(): ReadonlyLens<R>
  last(): ReadonlyLens<R>
  at(key: string | number): ReadonlyLens<R>
  at(key: string | number, ...path: readonly (string | number)[]): ReadonlyLens<any>
} & ReadonlySteps<Record<string, R>>
export type PartitionOf<R, K extends GroupedKind> = K extends 'source' ? Partition<R> : K extends 'backed' ? ReadonlyPartition<R> : ViewPartition<R>

// A view inside one partition (an operator's at d.at(p)): its rows by row
// key, { [row]: R } (an ordered one's an array in rank order), as at one
// level, but a user function is handed the partition after the key, each
// entry of c carries it, and nothing names one key a row (no sink(obj), no
// c.recs()). A union whose operands are in other partitions too is a view
// over every row: read it as a ReadonlyGroupedData.
interface InPartitionReads<R, O extends boolean> {
  readonly [value]: O extends true ? R[] : Record<string, R>
  readonly [node]: object
  get(): O extends true ? R[] : Record<string, R>
  snapshot(opts?: { freeze?: boolean }): O extends true ? R[] : Record<string, R>
  connect(fn: (value: this, c: PairCommit<R>) => void, opts?: LinkOpts): Link<this>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<this>
  connect(obj: object, prop: string, opts?: LinkOpts): Link<this>
  connect(opts?: LinkOpts): Loop<this, R>
  each(fn: (key: string, row: R, partition: string) => void): void
  rowCount(): number
  first(): ReadonlyLens<R>
  last(): ReadonlyLens<R>
  at(key: string | number): ReadonlyLens<R>
  at(...keys: readonly (string | number)[]): ReadonlyLens<any>
  median(col?: string): Scalar<number | undefined>
  percentile(col: string, p: number): Scalar<number | undefined>
  percentile(p: number): Scalar<number | undefined>
  quantile(col: string, q: number): Scalar<number | undefined>
  quantile(q: number): Scalar<number | undefined>
  dispose(): void
  mirror(): InPartition<R, O> & { set(view: View<O extends true ? R[] : Record<string, R>>): void }
}
export type InPartition<R, O extends boolean = false> = InPartitionReads<R, O> & Ops<Record<string, R>, O, 'part'> & ReadonlySteps<Record<string, R>>

// ── the typed facade over the runtime $ ──────────────────────────────────────
//
// WHY A NON-LITERAL DYNAMIC IMPORT: v3's implementation is strip-types-only
// (STATUS: "v3 files are outside all typecheck gates") and today carries two
// known type errors in FROZEN files (kernel/runtime.ts:95 — batch()'s
// re-entrant defer pushes a bare closure where the write queue element is
// {origin, w}; seam/index.ts:307 — fromAsync awaits a T[]|AsyncIterable
// union into the T[] arm). A static `import { $ } from '../api/index.ts'`
// would pull the whole implementation into THIS gate's program and fail it
// on frozen files. tsc only follows literal import specifiers, so the
// runtime binding is loaded through a variable — node resolves it exactly
// the same at runtime; the types above are the contract this gate checks.
// Once those two fixes land (listed in the layer's integration notes), flip
// this to the static import.
const API: string = '../api/index.ts'
const { $: runtime$, backed: runtimeBacked, rowOf: runtimeRowOf, bytesPerRow: runtimeBytesPerRow, scope: runtimeScope } = (await import(API)) as {
  $: (v: unknown, opts?: SourceOpts) => unknown
  backed: (backing: RowBacking, opts?: BackedOpts) => unknown
  rowOf: (target: unknown, key: RowKey, row?: RowKey) => unknown
  bytesPerRow: (target: unknown) => number | undefined
  scope: (fn: (end: () => void) => unknown) => () => void
}

// The twin of public.d.ts's SourceOpts: $(value, { runtime, name }), a plain
// source on the Runtime passed (the kernel's class, SurfaceRuntime), with
// that name in the graph. batch() and runtime() stay on the module's default
// runtime.
// { rows: 'grouped' }: a source of rows in two levels (above).
export interface SourceOpts {
  readonly name?: string
  readonly runtime?: SurfaceRuntime
}

export function typedDollar<R = unknown>(v: Grouped<R>, opts: SourceOpts & { readonly rows: 'grouped' }): GroupedData<R>
export function typedDollar<T extends object>(v: T, opts?: SourceOpts): Data<T>
export function typedDollar(v: object, opts?: SourceOpts & { readonly rows?: 'grouped' }): unknown {
  return runtime$(v, opts)
}

// ── backed (data 5): a source whose rows live in a backing ───────────────────
//
// The twin of public.d.ts's backed section (and of seam/backing.ts). The
// lens is a ReadonlyData: it reads and builds views like any source's root
// lens, and every write verb is absent (the runtime throws on each).

declare const rowNumberBrand: unique symbol
// The backing's own number for a row; only a backing gives one out or reads
// one, so it appears only in RowRead, RowBacking and Teller.
export type RowNumber = number & { readonly [rowNumberBrand]: true }

export interface RowRead {
  num: RowNumber
  key: string
  part: string // rows in two levels: the row's partition (one level: unread)
  ver: number // NaN: none
  buf: Uint8Array
  at: number
  len: number
}

// Rows in two levels: a row by its pair (find(part, key, out), numOf(part,
// key)), a number's partition (partOf), a pass over one partition.
export interface RowBacking {
  bind(t: Teller): void
  size(): number
  find(...a: [key: string, out: RowRead] | [part: string, key: string, out: RowRead]): boolean
  read(num: RowNumber, out: RowRead): boolean
  numOf(...a: [key: string] | [part: string, key: string]): RowNumber | -1
  keyOf(num: RowNumber): string | undefined
  partOf?(num: RowNumber): string | undefined
  pass(out: RowRead, visit: () => void, part?: string): void
  listen(on: boolean, fields: readonly string[] | null): void
}

export interface Teller {
  begin(bytes: Uint8Array): void
  notice(flags: number, num: RowNumber, ver: number, at: number, len: number, pat: number, plen: number): void
  again(num: RowNumber, pat: number, plen: number): void
  end(): void
  abort(reason: string): void
}

// The runtime is the kernel's Runtime class (SurfaceRuntime, imported above
// by type), so a plain object with a seq and a batch() is not one; public.d.ts
// names its declared Runtime class, whose private brand does the same.
export interface BackedOpts {
  readonly name?: string
  readonly runtime?: SurfaceRuntime
}

export function typedBacked<R = unknown>(backing: RowBacking, opts: BackedOpts & { readonly rows: 'grouped' }): ReadonlyGroupedData<R, false, 'backed'>
export function typedBacked<R = unknown>(backing: RowBacking, opts?: BackedOpts): ReadonlyData<Record<string, R>>
export function typedBacked(backing: RowBacking, opts?: BackedOpts & { readonly rows?: 'grouped' }): unknown {
  return runtimeBacked(backing, opts)
}

// ── rowOf (data 5): one row by key, no lens made ─────────────────────────────
//
// The twin of public.d.ts's rowOf: the row target.at(key).get() gives, or
// undefined, with no lens made. A source's key is typed as its at() takes
// it; a $() source's root lens has insert() and a view's never, so a
// source's key of the wrong kind is refused by the first form and not taken
// by the second. A raw node is one typed DataNode<T>. A scalar or a path
// lens is no target (the runtime throws too).
// An `any` target gives `any`, as at(key).get() does there: the leading
// form, which only `any` matches.
export function typedRowOf<H>(target: 0 extends 1 & H ? H : never, key: RowKey): any
export function typedRowOf<T extends object, K extends KeyOf<T>>(target: Data<T>, key: K): MemberOf<T, K> | undefined
export function typedRowOf<T>(target: ReadonlyData<T> & { readonly insert?: never }, key: RowKey): RowOf<T> | undefined
export function typedRowOf<T>(target: OrderedData<T> & { readonly insert?: never }, key: RowKey): RowOf<T> | undefined
export function typedRowOf<T>(target: SurfaceDataNode<T>, key: RowKey): T | undefined
// Over rows in two levels: two keys at a root, one at a partition (a
// source's or a view's).
export function typedRowOf<R>(target: GroupedData<R>, partition: string | number, key: string | number): R | undefined
export function typedRowOf<R>(target: ReadonlyGroupedData<R, false, 'backed'>, partition: string | number, key: string | number): R | undefined
export function typedRowOf<R>(target: ReadonlyGroupedData<R>, partition: string | number, key: string | number): R | undefined
export function typedRowOf<R>(target: ReadonlyGroupedData<R, true>, partition: string | number, key: string | number): R | undefined
export function typedRowOf<R>(target: Partition<R>, key: string | number): R | undefined
export function typedRowOf<R>(target: ReadonlyPartition<R>, key: string | number): R | undefined
export function typedRowOf<R>(target: InPartition<R>, key: string | number): R | undefined
export function typedRowOf<R>(target: InPartition<R, true>, key: string | number): R | undefined
export function typedRowOf<R>(target: ViewPartition<R>, key: string | number): R | undefined
export function typedRowOf(target: object, key: RowKey, row?: string | number): unknown {
  return row === undefined ? runtimeRowOf(target, key) : runtimeRowOf(target, key, row)
}

// ── bytesPerRow (data 5, data-store.9): a store's bytes a row ────────────────
//
// The twin of public.d.ts's bytesPerRow: a $() source's root lens (Data<T>,
// which a view's, a scalar's and a backed() source's are not) or a raw
// node, giving a whole number of bytes, or undefined with no live row. The
// runtime refuses a view's raw node and a path lens too. data 5, D3: a
// source of rows in two levels (GroupedData<R>), and none of its
// partitions or views.
export function typedBytesPerRow<T extends object>(target: Data<T> | SurfaceDataNode<T>): number | undefined
export function typedBytesPerRow<R>(target: GroupedData<R>): number | undefined
export function typedBytesPerRow(target: object): number | undefined {
  return runtimeBytesPerRow(target)
}

// ── scope (data 5, D2's B4): views owned ─────────────────────────────────────
//
// The twin of public.d.ts's scope: fn runs at once in a new scope (handed
// its end), and the end is given back; every view, link and sink made
// while fn runs ends with it.
export function typedScope(fn: (end: () => void) => unknown): () => void {
  return runtimeScope(fn)
}
