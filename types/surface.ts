// types/surface.ts — the TYPES-FIRST public surface (plan §3.2; STATUS
// "known gaps" item 4). DECLARATION LEVEL: this module types the EXISTING v3
// runtime — it adds one typed facade (`typedDollar`, a cast over the runtime
// `$`) and zero runtime behavior. Gate: `npx tsc -p v3/types` compiles
// check.ts (positives) + check.negative.ts (@ts-expect-error negatives)
// against these types with noCheck:false.
//
// The vocabulary mirrors api/index.ts's ACTUAL runtime dispatch:
//
// - `Data<T>` — a `$()` SOURCE handle: reads + METHODS-ONLY writes. Only the
//   writes the runtime actually accepts on a source root are present
//   (set/insert/patch/ingest — root `update()`/`remove()` THROW at runtime,
//   so they are absent here too). Bare assignment / `delete` are
//   structurally impossible: every child property is `readonly`.
// - `ReadonlyData<T>` — an OPERATOR-VIEW handle. DECISION (the brief's
//   either/or): operator returns are a DISTINCT read-only handle WITHOUT the
//   write methods, rather than `update(): never` — misuse then fails at the
//   METHOD NAME ("Property 'update' does not exist"), pointing at the same
//   fact the runtime error does ("derived projection — write through its
//   source"), and autocomplete never offers a write on a derived view.
// - `DataChild<V>` / `ReadonlyChild<V>` — child handles reached by property
//   sugar / `get()`. They are PATH ADDRESSES into the owning node, not
//   views: they deliberately carry NO operator methods and NO connect()
//   (the runtime dispatches reserved names against the OWNING node, so
//   `d.a.filter(...)` would filter the WHOLE source, and `connect()` on a
//   child path throws "not yet supported" — the types forbid both).
// - `View<out T>` — the covariant read side: anything holding a current
//   value ([value] + the [node] brand). `Reactive<T> = T | View<T>` types
//   every reactive value-slot arg (the ops/reactive.ts uniform binder:
//   gt/lt/gte/lte thresholds, za/az/top/limit window sizes, sum/avg
//   columns). Child handles and scalars both satisfy `View` structurally,
//   so `d.za('val', controls.page)` and `d.gt('val', other.sum('x'))` bind.
// - `Scalar<V>` — an aggregate result: View + snapshot/connect/dispose.
//   sum → number (0 on empty); avg → number|undefined; length → number;
//   max/min → column-element-typed |undefined; some/every → boolean.
// - Ordered views MATERIALIZE AS ARRAYS in rank order (STATUS decision):
//   az/za/top/limit return `OrderedData<T> = ReadonlyData<RowOf<T>[]>`.
// - Keyed materialization: row/set/bucket ops have NO order channel, so
//   over an ARRAY-born source their [value] is the keyed object
//   `Record<string, Row>` (minted integer keys, stringified) — `KeyedOf<T>`
//   encodes exactly what `materialize()` produces.
// - `Children<T>` — property sugar minus the RESERVED names (a mapped type
//   excluding the `Reserved` literal union; for array sources a numeric
//   index signature, matching the runtime's coerceKey).
//
// NB the `Reserved` union below is a hand-mirror of contract/index.ts's
// runtime `RESERVED` Set (which has no literal types to derive from). The
// planned registry-generated surface replaces both; until then keep them in
// lockstep — RESERVED is frozen for all of v3, so drift risk is one-way
// (a new major).

import type { ChangeRecordV2, WireRecord, RowKey } from '../contract/index.ts'
// The Runtime class itself, by type only (backed()'s runtime option): its
// cone, the kernel and the contract, type-checks in this program, where the
// api's does not (see the typedDollar note below).
import type { Runtime as SurfaceRuntime } from '../kernel/runtime.ts'
// The kernel's node class, by type only (rowOf()'s raw-node target); its
// module is in this program already, as the Runtime's.
import type { DataNode as SurfaceDataNode } from '../kernel/node.ts'

export type { ChangeRecordV2, WireRecord, RowKey, SurfaceRuntime, SurfaceDataNode }

// The handle's symbols. Minted via Symbol.for against the SAME global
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
// Mirror of contract/index.ts RESERVED (frozen for all of v3). Property
// access on these resolves to methods/operators, never to data children —
// so the Children mapped type excludes them and get() is the escape hatch.
export type Reserved =
  // built-ins
  | 'get' | 'set' | 'update' | 'insert' | 'remove' | 'patch' | 'ingest' | 'connect'
  | 'snapshot' | 'raf' | 'first' | 'last' | 'mirror' | 'dispose'
  | 'sink' // v4 (a major): the native batch subscription (W2)
  | 'promote' // v4: pre-pay the container-adoption spike (W11)
  | 'each' | 'rowCount' // v4: the no-copy read protocol (W9)
  // operators
  | 'filter' | 'between' | 'gt' | 'lt' | 'gte' | 'lte'
  | 'az' | 'za' | 'top' | 'limit' | 'page'
  | 'length' | 'sum' | 'avg' | 'max' | 'min' | 'some' | 'every'
  | 'intersect' | 'union' | 'except'
  | 'group' | 'distinct' | 'map' | 'to' | 'reduce' | 'tap'
  | 'median' | 'percentile' | 'quantile' // v4: the quantile family (W13)
  | 'keys' | 'values' | 'reverse' | 'join'
// NB: 'page' / 'reverse' / 'join' are RESERVED but UNIMPLEMENTED (the
// runtime throws "reserved name … has no implementation yet") — they are
// deliberately ABSENT from Ops<T>, so calling them is a compile error now
// and gains a signature (not a breaking change) when they land.

// ── shape helpers ────────────────────────────────────────────────────────────

// What [value] / snapshot() materialize for a handle over T (identity today;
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
// live view of one — a scalar aggregate, a child handle, a whole handle.
export type Reactive<T> = T | View<T>

// ── scalars (aggregate results) ──────────────────────────────────────────────

export interface Scalar<out V> extends View<V> {
  snapshot(): V
  connect(records: ChangeRecordV2[]): SubscriptionHandle
  connect(anchor: object, fn: (record: ChangeRecordV2) => void): SubscriptionHandle
  connect(anchor: object, prop: string): SubscriptionHandle
  dispose(): void
}

// ── raf writer (the coalescing writer a child handle's raf() returns) ────────

export interface RafWriter<in V> {
  (v: V): void
  flush(): void
  cancel(): void
}

// ── child handles (path addresses; no operators, no connect — see header) ────

interface ChildRead<out V> {
  readonly [value]: V
  readonly [node]: object
  snapshot(): V
}

export type ReadonlyChild<V> = ChildRead<V> &
  ([V] extends [object]
    ? {
        get<K extends Extract<keyof V, string>>(k: K): ReadonlyChild<V[K]>
      } & ReadonlyChildren<V>
    : unknown)

export type DataChild<V> = ChildRead<V> & {
  update(v: V): void
  remove(): void // depth-1 children detach the row; deeper removal is a runtime gap
  raf(): RafWriter<V>
} & ([V] extends [object]
    ? {
        get<K extends Extract<keyof V, string>>(k: K): DataChild<V[K]>
        set<K extends Extract<keyof V, string>>(k: K, v: V[K]): void
      } & Children<V>
    : unknown)

// ── property sugar (minus RESERVED) ──────────────────────────────────────────

export type Children<T> = T extends readonly (infer R)[]
  ? { readonly [i: number]: DataChild<R> }
  : { readonly [K in Exclude<Extract<keyof T, string>, Reserved>]: DataChild<T[K]> }

export type ReadonlyChildren<T> = T extends readonly (infer R)[]
  ? { readonly [i: number]: ReadonlyChild<R> }
  : { readonly [K in Exclude<Extract<keyof T, string>, Reserved>]: ReadonlyChild<T[K]> }

// ── operators (generated-from-registry is the end state; hand-mirrored) ──────

// A row comparator for az/za's function form.
export type CmpFn<T> = (a: RowOf<T>, b: RowOf<T>) => number

// A keyed-collection operand for the set operators (any view whose rows are
// R — a source handle, a derived view, an ordered view).
export type KeyedView<R> = View<Record<string, R>> | View<readonly R[]>

export interface Ops<T> {
  // row ops (keyed output — no order channel)
  filter(pred: (row: RowOf<T>, key: RowKey) => unknown): ReadonlyData<KeyedOf<T>>
  map<U>(fn: (row: RowOf<T>, key: RowKey) => U): ReadonlyData<Record<string, U>>
  gt<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): ReadonlyData<KeyedOf<T>>
  lt<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): ReadonlyData<KeyedOf<T>>
  gte<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): ReadonlyData<KeyedOf<T>>
  lte<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): ReadonlyData<KeyedOf<T>>
  // between's bounds are STATIC numerics on this surface: the runtime's
  // reactive path is the node-level setBounds/hidden bounds source, which
  // the handle does not yet expose (kernel gap — see the layer notes).
  between(col: ColOf<T>, bounds?: readonly [(number | undefined)?, (number | undefined)?]): ReadonlyData<KeyedOf<T>>

  // ordered views — ARRAYS in rank order; window sizes are reactive slots
  az(by: ColOf<T> | CmpFn<T>, n?: Reactive<number>): OrderedData<T>
  za(by: ColOf<T> | CmpFn<T>, n?: Reactive<number>): OrderedData<T>
  top(n: Reactive<number>): OrderedData<T>
  limit(n: Reactive<number>): OrderedData<T>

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
  reduce<A>(fn: (acc: A, row: RowOf<T>, key: RowKey) => A, init: A): Scalar<A>
  reduce<A>(
    add: (acc: A, row: RowOf<T>, key: RowKey) => A,
    remove: (acc: A, row: RowOf<T>, key: RowKey) => A,
    init: A,
  ): Scalar<A>
  to<U>(fn: (plain: SnapshotOf<T>, prev: U | undefined) => U): Scalar<U>

  // set algebra (operands are any keyed views of the same row type)
  intersect(...others: readonly KeyedView<RowOf<T>>[]): ReadonlyData<KeyedOf<T>>
  union(...others: readonly KeyedView<RowOf<T>>[]): ReadonlyData<KeyedOf<T>>
  except(...others: readonly KeyedView<RowOf<T>>[]): ReadonlyData<KeyedOf<T>>

  // buckets
  group(fn: (row: RowOf<T>, key: RowKey) => unknown): ReadonlyData<Record<string, Record<string, RowOf<T>>>>
  distinct(): ReadonlyData<Record<string, RowOf<T>>>
  distinct<U>(fn: (row: RowOf<T>) => U): ReadonlyData<Record<string, U>>

  // effect / iter
  tap(fn: ((change: ChangeRecordV2) => void) | (() => void)): ReadonlyData<T>
  keys(): ReadonlyData<Record<string, string>>
  values(): ReadonlyData<KeyedOf<T>>
}

// ── the read core shared by source + operator handles ────────────────────────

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
export type DiffEntry<T = unknown> = { readonly op: 'add' | 'remove' | 'update'; readonly key: RowKey; readonly row?: T; readonly prev?: T } & { readonly version: number | undefined }
export interface Commit<T = unknown> {
  readonly first: boolean
  readonly origin: symbol | null
  readonly diff: readonly DiffEntry<T>[]
  readonly order: readonly unknown[] | undefined
  recs(): readonly WireRecord[]
  text(): string
}

interface ReadCore<T> {
  readonly [value]: SnapshotOf<T>
  readonly [node]: object
  snapshot(): SnapshotOf<T>
  snapshot(opts?: { freeze?: boolean }): unknown // rows always frozen when handed out (data 5); { freeze: true }: the container too
  connect(records: ChangeRecordV2[], opts?: SinkOpts): SubscriptionHandle
  connect(anchor: object, fn: (record: ChangeRecordV2) => void, opts?: SinkOpts): SubscriptionHandle
  connect(anchor: object, prop: string): SubscriptionHandle
  sink(fn: (value: this, c: Commit<RowOf<T>>) => void): SubscriptionHandle // data 5
  sink(s: NativeSink & { readonly call?: never }): SubscriptionHandle // W2; a function is never a NativeSink (Function's own apply)
  each(fn: (key: RowKey, row: RowOf<T>) => void): void // W9: no-copy one-pass read
  rowCount(): number // W9: live count, no snapshot
  dispose(): void
  mirror(): Mirror<T>
  [Symbol.iterator](): IterableIterator<RowOf<T>>
}

// ── navigation ───────────────────────────────────────────────────────────────

interface ReadNav<T> {
  get(k: RowKey): ReadonlyChild<RowOf<T>>
  first(): ReadonlyChild<RowOf<T>>
  last(): ReadonlyChild<RowOf<T>>
}

interface Writes<T> {
  get<K extends KeyOf<T>>(k: K): DataChild<MemberOf<T, K>>
  set<K extends KeyOf<T>>(k: K, v: MemberOf<T, K>): void
  insert(v: RowOf<T>, at?: number): RowKey
  patch(pairs: readonly (readonly [KeyOf<T>, RowOf<T>])[]): void
  ingest(
    records: readonly (WireRecord | ChangeRecordV2)[],
    opts?: {
      readonly origin?: symbol
      readonly onReject?: (reject: { readonly index: number; readonly record: WireRecord | ChangeRecordV2; readonly error: unknown }) => void
    },
  ): { readonly applied: number; readonly rejected: number }
  first(): DataChild<RowOf<T>>
  last(): DataChild<RowOf<T>>
  // W11: pre-pay the container-adoption spike. SOURCE-ONLY like ingest() —
  // the runtime throws on operator views.
  promote(): void
  // NB deliberately ABSENT (the runtime THROWS on both at a source root):
  // update() ("whole-source update not yet supported") and remove()
  // (row removal is d.get(k).remove() / d.a.remove()).
}

// ── the handles ──────────────────────────────────────────────────────────────

// A $() source handle: read + methods-only writes + child sugar.
export type Data<T> = ReadCore<T> & Ops<T> & Writes<T> & Children<T>

// An operator-view handle: read-only projection (writes live on the source).
export type ReadonlyData<T> = ReadCore<T> & Ops<T> & ReadNav<T> & ReadonlyChildren<T>

// An ordered view (az/za/top/limit): rows as an ARRAY in rank order.
export type OrderedData<T> = ReadonlyData<RowOf<T>[]>

// A mirror (the explicit $(view)-swap replacement): a read view plus the
// single repoint verb — set(view) repoints it as one consolidated diff.
export type Mirror<T> = ReadonlyData<T> & { set(view: View<T>): void }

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
  rowOf: (target: unknown, key: RowKey) => unknown
  bytesPerRow: (target: unknown) => number | undefined
  scope: (fn: (end: () => void) => unknown) => () => void
}

// The twin of public.d.ts's SourceOpts: $(value, { runtime, name }), a plain
// source on the Runtime passed (the kernel's class, SurfaceRuntime), with
// that name in the graph. batch() and runtime() stay on the module's default
// runtime.
export interface SourceOpts {
  readonly name?: string
  readonly runtime?: SurfaceRuntime
}

export function typedDollar<T extends object>(v: T, opts?: SourceOpts): Data<T> {
  return runtime$(v, opts) as Data<T>
}

// ── backed (data 5): a source whose rows live in a backing ───────────────────
//
// The twin of public.d.ts's backed section (and of seam/backing.ts). The
// handle is a ReadonlyData: it reads and builds views like any source
// handle, and every write verb is absent (the runtime throws on each).

declare const rowNumberBrand: unique symbol
// The backing's own number for a row; only a backing gives one out or reads
// one, so it appears only in RowRead, RowBacking and Teller.
export type RowNumber = number & { readonly [rowNumberBrand]: true }

export interface RowRead {
  num: RowNumber
  key: string
  ver: number // NaN: none
  buf: Uint8Array
  at: number
  len: number
}

export interface RowBacking {
  bind(t: Teller): void
  size(): number
  find(key: string, out: RowRead): boolean
  read(num: RowNumber, out: RowRead): boolean
  numOf(key: string): RowNumber | -1
  keyOf(num: RowNumber): string | undefined
  pass(out: RowRead, visit: () => void): void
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

export function typedBacked<R = unknown>(backing: RowBacking, opts?: BackedOpts): ReadonlyData<Record<string, R>> {
  return runtimeBacked(backing, opts) as ReadonlyData<Record<string, R>>
}

// ── rowOf (data 5): one row by key, no handle kept ───────────────────────────
//
// The twin of public.d.ts's rowOf: the row target.get(key)[value] gives, or
// undefined, with no child handle kept. A source's key is typed as its get()
// takes it; a $() handle has insert() and a view's never, so a source's key
// of the wrong kind is refused by the first form and not taken by the
// second. A raw node is one typed DataNode<T>. A scalar or a child handle
// is no target (the runtime throws too).
// An `any` target gives `any`, as get(key)[value] does there: the leading
// form, which only `any` matches.
export function typedRowOf<H>(target: 0 extends 1 & H ? H : never, key: RowKey): any
export function typedRowOf<T extends object, K extends KeyOf<T>>(target: Data<T>, key: K): MemberOf<T, K> | undefined
export function typedRowOf<T>(target: ReadonlyData<T> & { readonly insert?: never }, key: RowKey): RowOf<T> | undefined
export function typedRowOf<T>(target: SurfaceDataNode<T>, key: RowKey): T | undefined
export function typedRowOf(target: object, key: RowKey): unknown {
  return runtimeRowOf(target, key)
}

// ── bytesPerRow (data 5, data-store.9): a store's bytes a row ────────────────
//
// The twin of public.d.ts's bytesPerRow: a $() source's handle (Data<T>,
// which a view's handle, a scalar and a backed() handle are not) or a raw
// node, giving a whole number of bytes, or undefined with no live row. The
// runtime refuses a view's raw node and a child handle too.
export function typedBytesPerRow<T extends object>(target: Data<T> | SurfaceDataNode<T>): number | undefined {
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
