// types/public.d.ts — the SHIPPED type declarations for the MAIN entry.
//
// package.json `exports["."].types` points HERE: this is what a consumer's
// editor/tsc resolves for `import { $ } from 'data'` (dist/api/index.js — the
// type-stripped source; build.mjs emits no d.ts). SELF-CONTAINED on purpose:
// this file ships to npm, so it may not import ANY other file in the repo —
// the contract types (contract/delta.ts, contract/index.ts), the typed
// surface (types/surface.ts), the JSX facades (types/jsx-surface.ts) and the
// per-tag JSX surface (jsx/intrinsics.ts) are INLINED below, hand-maintained
// in LOCKSTEP with those gate files until registry-generated types land
// (STATUS.md known-gaps item 3). The two shipped SUBPATH twins —
// jsx-runtime.d.ts ('data/jsx-runtime' + 'data/jsx-dev-runtime') and
// devtools.d.ts ('data/devtools') — import THIS file by the relative
// specifier './public.js' and declare nothing this file could: every type
// they need (Element, IntrinsicElements, DataNode, Runtime, CommitInfo, …)
// lives here, once.
// Gate: `npx tsc -p types/tsconfig.public.json` compiles check.public.ts /
// check.public.tsx / check.public.classic.tsx / check.public.devtools.ts
// (positives + @ts-expect-error negatives, resolved through the REAL bare
// specifiers via paths; .classic.tsx switches itself to the classic
// transform with the @jsxRuntime/@jsx pragmas) plus check.public.lockstep.ts
// (the inlined per-tag surface ≡ jsx/intrinsics.ts) against these three
// files, noCheck:false, skipLibCheck:false.
//
// Two deliberate divergences from surface.ts — both are places where
// surface.ts LAGS THE RUNTIME, and shipped types follow the runtime:
// - `between(col, bounds)` ALSO accepts a reactive bounds LENS (any View of
//   a numeric [lo, hi] tuple/array): installReactive() wraps 'between' with
//   betweenR (ops/reactive.ts), the crossfilter-v3 idiom
//   `flights.between('date', filters.date)`. surface.ts still says
//   "STATIC numerics"; STATUS gap 3 marks the between(col, lens) fixture as
//   follow-up — this file is that follow-up's shipped half.
// - `length(fn)` — the v2 histogram: api/index.ts dispatches length(fn) to the
//   registered lengthBuckets op; buckets are `{ value: N }` wrappers
//   (Record<string, CountBucket>), never pruned (emptied buckets persist at
//   { value: 0 } — the v2 fixed-keyspace contract the swarm example rides).
//
// Everything else mirrors surface.ts / jsx-surface.ts verbatim (Data /
// ReadonlyData / OrderedData / Mirror / Scalar / Lens / ReadonlyLens /
// Steps / Link / Loop / View / Reactive / Ops / writes / RafWriter /
// SubscriptionHandle / ChangeRecordV2 / the value+node symbols).
//
// Since data 5's lens (D2; the owner's L1 to L11, fero's V5-86) every one of
// these types a LENS: an address. A property read is a step one key down,
// at(...keys) the same steps at once, and a call takes its last step as the
// verb, so a name is a key until it is called (d.filter is the key
// 'filter'; d.filter(fn) the operator). The steps are a mapped type over
// the value's keys, so a wrong field does not compile; assignment and
// delete are no writes (every step is readonly); `await lens` is the lens. Where the runtime is loose — builder args, the
// devtools-support re-exports at the bottom — these types stay loose: no
// precision the runtime doesn't check.

// ── the lens's symbols ───────────────────────────────────────────────────────
// Minted via Symbol.for against the SAME global registry keys the runtime uses
// ('data.v4.value' / 'data.v4.node'); declared `unique symbol` so interfaces
// can carry `readonly [value]: T`.

export declare const value: unique symbol
export declare const node: unique symbol

// ── the wire contract (inlined from v3/contract) ─────────────────────────────

export type RowKey = number | string
export type Path = readonly (string | number)[]

// Native profile (SCHEMA_VERSION 3): stable keys, prev, path, move-with-key.
export interface WireBatch {
  readonly keyDomain: 'int' | 'string'
  readonly seq: number
  readonly records: readonly WireRecord[]
}
export type WireRecord =
  // add.at = order position (array-born mid-inserts); update v/prev = the
  // LEAF at path ([]/absent = whole row) — the W1-settled profile.
  | { t: 'add'; k: RowKey; v: unknown; at?: number }
  | { t: 'update'; k: RowKey; v: unknown; prev?: unknown; path?: readonly (string | number)[] }
  | { t: 'remove'; k: RowKey; prev?: unknown; path?: readonly (string | number)[] } // path = nested FIELD deletion (clause 10a)
  | { t: 'move'; k: RowKey; from: number; to: number }

// v2-compat profile — PERMANENT, not a shim (byte-parity with v2's
// ChangeRecord stream; what connect([]) / connect(anchor, fn) deliver).
export type ChangeRecordV2 =
  | { type: 'update' | 'insert' | 'remove'; key: string[]; value: unknown; at?: unknown }
  | { type: 'move'; from: number; to: number }

// W2: sink() makes the delta algebra part of the SHIPPED surface — the
// self-contained mirror of contract/delta.ts (consumers get CommitBatch
// without importing engine internals).
export type OriginToken = symbol
export interface AddDelta<T = unknown> { readonly op: 'add'; readonly key: RowKey; readonly row: T }
export interface RemoveDelta<T = unknown> { readonly op: 'remove'; readonly key: RowKey; readonly prev: T }
export interface UpdateDelta<T = unknown> {
  readonly op: 'update'
  readonly key: RowKey
  readonly row: T
  readonly prev: T
  readonly path: readonly (string | number)[]
  readonly deleted?: boolean // clause 10a: the leaf at `path` was DELETED, not written
}
export type RowDelta<T = unknown> = AddDelta<T> | RemoveDelta<T> | UpdateDelta<T>
export interface OrderDelta {
  readonly op: 'orderInsert' | 'orderRemove' | 'orderMove'
  readonly key: RowKey
  readonly index: number
  readonly from?: number
}
export interface ScalarDelta { readonly prev: unknown; readonly next: unknown }
export interface CommitBatch<T = unknown> {
  readonly seq: number
  readonly origin: OriginToken
  readonly rows: readonly RowDelta<T>[]
  readonly order: readonly OrderDelta[] | undefined
  readonly scalar: ScalarDelta | undefined
}

// W2: options for the record-profile connect forms — origin-token echo
// suppression, clone-free by-ref values, initial-snapshot opt-out.
export interface SinkOpts {
  readonly origin?: symbol | null
  readonly clone?: boolean
  readonly initial?: boolean
}

// W2: the native batch subscription, the object form (d.sink({ apply, … }),
// the owner's L7) — CommitBatch by reference.
export interface NativeSink<T = unknown> {
  readonly wantsOrder?: boolean
  readonly origin?: symbol | null
  init?(snapshot: Map<RowKey, T>, order?: readonly RowKey[]): void
  apply(batch: CommitBatch<T>): void
}

// data 5: the commit object a root link is handed — d.connect((value, c) =>
// …) is called once when it attaches (c.first) and once in each commit that
// changed the view, with the lens and ONE frozen object per view per
// commit, shared by every root link of that view (part 1's sink(fn),
// renamed by the lens). A diff entry is the
// row delta and the version of its row after the commit; undefined when the
// row has none. A remove's is the version the remove named (undefined if it
// named none); a row that left the view but stays in its source carries
// the version the source holds for it. text() is JSON.stringify(recs()): it
// loses what JSON loses and throws on bytes. Each diff entry and each order
// entry carries its row's partition: at one level the row's own key.
export type DiffEntry<T = unknown> = RowDelta<T> & { readonly version: number | undefined; readonly partition: RowKey }
export type OrderEntry = OrderDelta & { readonly partition: RowKey }
export interface Commit<T = unknown> {
  readonly first: boolean
  readonly origin: OriginToken | null // null on the first call
  readonly diff: readonly DiffEntry<T>[]
  readonly order: readonly OrderEntry[] | undefined // undefined when nothing moved
  recs(): readonly WireRecord[] // made once, the same array for every sink
  text(): string // JSON.stringify(recs()), made once; throws on bytes
}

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
// deliberately ABSENT from Ops<T>, so calling them is a compile error now
// and gains a signature (not a breaking change) when they land. 'reverse'
// landed (reversed ARRIVAL order — newest first; see Ops<T>).

// The seven names every lens reads as undefined (V5-12 pick 11; fero's
// LENS 2.1): never steps; a key of one of these names takes at().
export type Probe = 'then' | 'toJSON' | 'constructor' | '$$typeof' | 'asymmetricMatch' | 'nodeType' | 'subscribe'

// ── shape helpers ────────────────────────────────────────────────────────────

export type SnapshotOf<T> = T

export type RowOf<T> = T extends readonly (infer R)[]
  ? R
  : T extends object
    ? T[Extract<keyof T, string>]
    : never

export type ColOf<T> = RowOf<T> extends infer R
  ? [R] extends [object]
    ? Extract<keyof R, string>
    : string
  : never

export type ColVal<T, C extends string> = RowOf<T> extends infer R
  ? [R] extends [object]
    ? C extends keyof R
      ? R[C]
      : never
    : R
  : never

// What a KEYED (order-channel-free) derived view materializes over T.
export type KeyedOf<T> = T extends readonly (infer R)[] ? Record<string, R> : T

export type KeyOf<T> = T extends readonly unknown[] ? number : Extract<keyof T, string>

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

// Every reactive value-slot arg: a plain value or any live view of one (a
// scalar aggregate, a path lens, a view's root lens).
export type Reactive<T> = T | View<T>

// ── links (data 5, D2: connect and its handle) ───────────────────────────────

// What every connect() gives: the value the link holds now (the lens it was
// called on, at a root; the value there, at a path and on a scalar), which
// throws once the link has ended, and its end (bound, safe twice). A link
// also ends at its { signal }, a loop's break and the end of the scope it
// was made in; the collector never ends one.
export interface Link<out V> {
  readonly value: V
  readonly disconnect: () => void
}

// A loop's turn (connect() with no function): the newest value, with c.diff
// merged since the last turn (one change a row, the first prev kept); no
// recs() or text().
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
// The records form's options: the signal and W2's { origin, clone, initial }.
export interface RecordsOpts extends LinkOpts, SinkOpts {}

// What a link at a path and a scalar view's link hand fn as c (the owner's
// L5): c.first, c.origin, one diff entry read at the lens (the row's key,
// the value there and the one before, the write's path below the lens, the
// row's version), and recs()/text(), the records relative to the lens; each
// part made only when read.
export interface PathCommit<V = unknown> {
  readonly first: boolean
  readonly origin: OriginToken | null
  readonly diff: readonly DiffEntry<V>[]
  readonly order: undefined
  recs(): readonly ChangeRecordV2[]
  text(): string
}
// What a scalar view's link hands fn as c: a PathCommit whose one entry has
// no key (a scalar has no rows).
export interface ScalarCommit<V = unknown> {
  readonly first: boolean
  readonly origin: OriginToken | null
  readonly diff: readonly ScalarEntry<V>[]
  readonly order: undefined
  recs(): readonly ChangeRecordV2[]
  text(): string
}

// ── scalars (aggregate results) ──────────────────────────────────────────────

// A scalar view's root lens: its value, its links, its end. A link on it is
// called by data's rule: when its value is not the one it last gave.
export interface Scalar<out V> extends View<V> {
  get(): V
  snapshot(): V
  connect(fn: (value: V, c: ScalarCommit<V>) => void, opts?: LinkOpts): Link<V>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<this>
  connect(obj: object, prop: string, opts?: LinkOpts): Link<this>
  connect(opts?: LinkOpts): ScalarLoop<V>
  // NB deliberately ABSENT (runtime throws on scalars): sink() / each() /
  // rowCount() / first() / last() / promote() — collection-view surface only.
  dispose(): void
}

// ── raf writer (the coalescing writer a path lens's raf() returns) ───────────

export interface RafWriter<in V> {
  (v: V): void
  flush(): void
  cancel(): void
}

// ── path lenses (an address below a root: no operators, no view verbs) ──────

// What every lens at a path reads and links. A link at a path is called by
// data's rule (V5-15 pick 1): when the value there is not the one it last
// gave (Object.is), so a write beside it never calls it.
interface PathReads<V> {
  readonly [value]: V
  readonly [node]: object
  get(): V // the value there now, frozen; holds nothing
  snapshot(): V
  connect(fn: (value: V, c: PathCommit<V>) => void, opts?: LinkOpts): Link<V>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<V> // W14: records relative to the path
  connect(obj: object, prop: string, opts?: LinkOpts): Link<V> // obj[prop] kept set to the value there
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

export type CmpFn<T> = (a: RowOf<T>, b: RowOf<T>) => number

// A keyed-collection operand for the set operators.
export type KeyedView<R> = View<Record<string, R>> | View<readonly R[]>

// between's bounds: a static numeric tuple, or (runtime divergence — see the
// header) any View of one (a path lens holding [lo, hi], a tuple-typed
// or plain-numeric-array leaf) — betweenR binds it to setBounds, the O(Δ)
// brush walk. Half-open / empty bounds open to ±Infinity.
export type BetweenBounds = readonly [(number | undefined)?, (number | undefined)?]

// A length(fn) histogram bucket: counts are wrapped so each has its own
// subscribable identity; emptied buckets persist at { value: 0 }.
export interface CountBucket {
  readonly value: number
}

export interface Ops<T, O extends boolean = false, F extends Fam = 1> {
  // row ops (keyed output — no order channel). A row the pred/fn THROWS on is
  // left out of the view until that row changes; the write that brought it
  // throws an AggregateError naming the row, after the commit (SCHEDULE clause 4).
  filter(pred: (row: RowOf<T>, ...k: FnKeys<F>) => unknown): Keyed<T, F>
  // W10: dep = the explicit re-scope subscription — its commits re-evaluate
  // the predicate over every row (O(moved) deltas, no teardown/rebuild).
  filter(pred: (row: RowOf<T>, ...k: FnKeys<F>) => unknown, dep: object): Keyed<T, F>
  map<U>(fn: (row: RowOf<T>, ...k: FnKeys<F>) => U): Mapped<U, F>
  gt<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): Keyed<T, F>
  lt<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): Keyed<T, F>
  gte<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): Keyed<T, F>
  lte<C extends ColOf<T>>(col: C, threshold: Reactive<ColVal<T, C>>): Keyed<T, F>
  between(
    col: ColOf<T>,
    bounds?: BetweenBounds | View<readonly (number | undefined)[]>,
  ): Keyed<T, F>

  // ordered views — ARRAYS in rank order; window sizes are reactive slots
  az(by: ColOf<T> | CmpFn<T>, n?: Reactive<number>): Ordered<T, F>
  // za(cmp) is az(cmp) read backwards, so a tiebreak written INSIDE cmp reverses
  // too; a tie cmp leaves open (returns 0) stays in arrival order, either way.
  za(by: ColOf<T> | CmpFn<T>, n?: Reactive<number>): Ordered<T, F>
  top(n: Reactive<number>): Ordered<T, F>
  limit(n: Reactive<number>): Ordered<T, F>
  // reversed ARRIVAL order (newest first) — an append surfaces at index 0;
  // reverse a SORTED view by using the opposite operator (az ↔ za)
  reverse(): Ordered<T, F>

  // aggregates — precisely-typed scalars
  length(): Scalar<number>
  // The v2 histogram (runtime divergence — see the header): length(fn)
  // dispatches to lengthBuckets; each bucket is a { value: N } wrapper.
  length(fn: (row: RowOf<T>, ...k: FnKeys<F>) => unknown): ReadonlyData<Record<string, CountBucket>>
  sum(col?: Reactive<ColOf<T>>): Scalar<number>
  avg(col?: Reactive<ColOf<T>>): Scalar<number | undefined>
  max(): Scalar<RowOf<T> | undefined>
  max<C extends ColOf<T>>(col: C): Scalar<ColVal<T, C> | undefined>
  min(): Scalar<RowOf<T> | undefined>
  min<C extends ColOf<T>>(col: C): Scalar<ColVal<T, C> | undefined>
  some(fn: (row: RowOf<T>) => unknown): Scalar<boolean>
  every(fn: (row: RowOf<T>) => unknown): Scalar<boolean>
  // W12: the column overloads — some('col')/every('col') test row[col]
  // truthiness (the fero R=∞ facade shape); dedup by column name.
  some<C extends ColOf<T>>(col: C): Scalar<boolean>
  every<C extends ColOf<T>>(col: C): Scalar<boolean>
  // reduce's init is the fold's identity ELEMENT — a plain value, never a view.
  // An object init is structuredClone'd for every fold, so it must be cloneable
  // (a function inside it throws), and a class instance comes back as a plain object.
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
  // distinct buckets a primitive by String(v) (so 1 and '1' share a bucket) and
  // an object by structure: two objects are one value when their JSON is equal
  // with the keys sorted (arrays keep their order). Structural equality is for
  // JSON-safe rows only: an undefined field is ignored, and a value JSON cannot
  // write (a cycle, a BigInt) falls back to one shared "[object Object]" bucket.
  // A string equal to an object's JSON text shares that object's bucket, and so
  // do a Map and a Set (both write as {}).
  distinct(): ReadonlyData<Record<string, RowOf<T>>>
  distinct<U>(fn: (row: RowOf<T>) => U): ReadonlyData<Record<string, U>>

  // iter (tap is gone since the lens: connect(fn) does its job)
  keys(): KeysOut<F>
  values(): Keyed<T, F>
}

// ── root lenses (a source's or a view's) ─────────────────────────────────────

// What every collection view's root lens reads and links; W: whether its
// steps write (a $() source's) or only read (a view's).
interface RootReads<T, W extends boolean, O extends boolean = false> {
  readonly [value]: SnapshotOf<Rows<T, O>>
  readonly [node]: object
  get(): SnapshotOf<Rows<T, O>> // reads once, holds nothing: a fresh container, each row frozen
  snapshot(): SnapshotOf<Rows<T, O>>
  snapshot(opts?: { freeze?: boolean }): unknown // its rows are always frozen when handed out (data 5); { freeze: true } freezes the container too
  // connect(fn): fn(value, c) at once (at the batch's commit inside a
  // batch) and in each commit that changes the view; value is this lens,
  // c the commit object (part 1's sink(fn), renamed; the owner's L4)
  connect(fn: (value: this, c: Commit<RowOf<T>>) => void, opts?: LinkOpts): Link<this>
  connect(records: ChangeRecordV2[], opts?: RecordsOpts): Link<this> // v2 records (compat's profile)
  connect(obj: object, prop: string, opts?: LinkOpts): Link<this> // obj[prop] kept set to the view's value
  connect(opts?: LinkOpts): Loop<this, RowOf<T>> // for await (const [v, c] of d.connect())
  // the object form stays (the owner's L7); a function is never taken as a
  // NativeSink (Function's own apply would let any function pass for one)
  sink(s: NativeSink & { readonly call?: never }): SubscriptionHandle
  each(fn: (key: RowKey, row: RowOf<T>) => void): void // W9: no-copy one-pass read
  rowCount(): number // W9: live count, no snapshot
  // a lens at the first or last key now (its order's, else its first and last)
  first(): W extends true ? Lens<RowOf<T>> : ReadonlyLens<RowOf<T>>
  last(): W extends true ? Lens<RowOf<T>> : ReadonlyLens<RowOf<T>>
  // at(k): the step by a key held in a variable (or named like a probe);
  // a number key is its text
  at<K extends KeyOf<T>>(key: K): W extends true ? Lens<MemberOf<T, K>> : ReadonlyLens<MemberOf<T, K>>
  at(...keys: readonly (string | number)[]): W extends true ? Lens<any> : ReadonlyLens<any>
  median(col?: string): Scalar<number | undefined> // W13
  percentile(col: string, p: number): Scalar<number | undefined> // W13
  percentile(p: number): Scalar<number | undefined>
  quantile(col: string, q: number): Scalar<number | undefined> // W13
  quantile(q: number): Scalar<number | undefined>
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
      // consume per-record rejects (clause 10d) — absent: one AggregateError after the batch
      readonly onReject?: (reject: { readonly index: number; readonly record: WireRecord | ChangeRecordV2; readonly error: unknown }) => void
    },
  ): { readonly applied: number; readonly rejected: number }
  // W11: pre-pay the container-adoption spike (seed-then-serve boots).
  // SOURCE-ONLY like ingest() — the runtime throws on operator views.
  promote(): void
  // NB deliberately ABSENT (the runtime THROWS on each at a source root):
  // set(v), update(v) and remove() — a row is d.at(k).set(row), its
  // removal d.at(k).remove().
}

// ── the lens types by their names (kept from the handle) ─────────────────────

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

// ── $ / batch / runtime ──────────────────────────────────────────────────────

// $(value, { runtime, name }): a plain source that commits on the Runtime
// passed (default: the module's, runtime()), with that name in the graph
// (default 'source'). lane() and ingest() on it commit on its runtime; a view
// over sources on two runtimes throws when it is made. With { rows:
// 'grouped' }, a source of rows in two levels (above) from a plain object
// { [partition]: { [row]: row } } (default name 'grouped'); any other value
// of rows is refused at run time, naming both forms.
export interface SourceOpts {
  readonly name?: string
  readonly runtime?: Runtime
}

export declare function $<R = unknown>(v: Grouped<R>, opts: SourceOpts & { readonly rows: 'grouped' }): GroupedData<R>
export declare function $<T extends object>(v: T, opts?: SourceOpts): Data<T>

// One consolidated commit: every write inside fn settles as a single batch.
// Always on the module's default runtime (runtime()), whatever runtime a
// source was given: a batch on another runtime is that runtime's batch(fn).
// When fn throws and closing the batch (its commit, or an attach asked for
// in it) throws too, both are thrown in one AggregateError, fn's first.
export declare function batch<R>(fn: () => R): R

// The module's default Runtime instance (the devtools seam's entry into the
// graph; also what fromAsync / InMemoryBacking take). A source made with
// { runtime } commits on that one instead.
export declare function runtime(): Runtime

// ── the render AST (structural stand-ins, per jsx/intrinsics.ts) ─────────────

// Any render AST record (el/text/rtext/list/component/boundary): a tagged kind.
export interface VNodeLike {
  readonly kind: string
}
// A reactive PROP value (render/index.ts BindProp, discriminated on 'bind').
export interface BindLike {
  readonly kind: 'bind'
}
// h() returns a VNode from a string tag and VNode[] from Fragment/components.
export type Element = VNodeLike | VNodeLike[]

// el()'s child vocabulary (render/index.ts Child) — el does NOT normalize
// views/arrays; those belong to the builders / JSX layer (normChildren).
export type ElChild = VNodeLike | string | number | boolean | null | undefined

// The normalized child vocabulary (normChildren / builder calls / JSX string
// tags): static text, VNodes, views (reactive text), bind() records, nested
// arrays. FUNCTIONS ARE EXCLUDED — a function child under a string tag throws
// at runtime; iteration is ONLY <For>/list().
export interface ViewLike {
  snapshot(): unknown
}
export type ChildLike =
  | string
  | number
  | boolean
  | null
  | undefined
  | VNodeLike
  | ViewLike
  | BindLike
  | readonly ChildLike[]

export declare function el(
  tag: string,
  props?: Record<string, unknown> | null,
  ...children: ElChild[]
): VNodeLike

// text — a reactive TEXT child; the format fn's param infers from the view.
export declare function text<V>(view: View<V>, fn?: (v: V) => unknown): VNodeLike

// bind — a reactive PROP value; same inference.
export declare function bind<V>(view: View<V>, fn?: (v: V) => unknown): BindLike

// list — the keyed list sink (the builder twin of <For>): the row fn's params
// infer from the bound collection view.
// Over rows in two levels (these forms come first, so that a row fn of three
// parameters is typed by them), an ordered view (over every row, or inside one
// partition): the row fn is handed the row's key and its partition, and a
// row is keyed by its pair. An unordered view of the family is refused at
// run time, naming az and za.
export declare function list<R>(view: ReadonlyGroupedData<R, true>, rowFn: (row: R, key: string, partition: string) => VNodeLike): VNodeLike
export declare function list<R>(view: InPartition<R, true>, rowFn: (row: R, key: string, partition: string) => VNodeLike): VNodeLike
export declare function list<T>(
  view: View<T>,
  rowFn: (row: RowOf<T>, key: RowKey) => VNodeLike,
): VNodeLike

// component — fn is invoked ONCE at mount under its own child Scope.
export declare function component<P extends Record<string, unknown>>(
  fn: (props: P) => unknown,
  props?: P | null,
): VNodeLike

// boundary — the error-boundary record: an error swaps in fallback(err, reset).
export declare function boundary(
  child: unknown,
  fallback: (err: unknown, reset: () => void) => unknown,
): VNodeLike

export interface RenderHandle {
  readonly scope: object // the mount Scope (opaque here)
  dispose(): void
}

export declare function render(
  host: any,
  ast: VNodeLike | readonly VNodeLike[],
  runtime?: Runtime,
): RenderHandle

// ── the HTML.*/SVG.* builder DSL ─────────────────────────────────────────────
// Dot sugar accumulates on immutable builder values: HTML.div.chart → class
// "chart", div['#x'] → id, a['href=…'] → attr. Args are (props?, ...children)
// with the normalized child vocabulary — loosely typed, as at runtime.

export interface Builder {
  (...args: unknown[]): VNodeLike
  readonly [sugar: string]: Builder
}
export type BuilderNamespace = { readonly [tag: string]: Builder }
export declare const HTML: BuilderNamespace
export declare const SVG: BuilderNamespace

// Children normalization (shared by builders + JSX; exported by the entry).
export declare function normChildren(children: readonly unknown[]): VNodeLike[]

// ── the per-tag JSX attribute surface (inlined from jsx/intrinsics.ts) ───────
// The ONE shipped definition of the intrinsic-element types: jsx-runtime.d.ts
// (what a consumer's `jsxImportSource: "data"` resolves) aliases these through
// its exported JSX namespace, and the classic factory's merged `h.JSX`
// namespace (below, next to h) aliases the same four, so BOTH transforms gate
// against exactly this surface. A VERBATIM mirror of jsx/intrinsics.ts (the internal gates'
// single source of truth) with ONE rename — its attribute widening
// `Reactive<T>` is `Attr<T>` here, because `Reactive<T>` above is the
// value-slot type (`T | View<T>`). check.public.lockstep.ts pins every
// interface below to its jsx/intrinsics.ts twin by mutual assignability under
// Required<> (so a dropped/added/retyped attribute or tag fails the gate);
// edit intrinsics.ts first, then mirror the edit here.
//
// Typed to what the renderer ACTUALLY accepts (render/index.ts prop
// dispatch), not to React's vocabulary: on* FUNCTION props →
// addEventListener; lens / bind() prop values → per-binding attr
// subscriptions; static values through normAttr (null/undefined/false REMOVE
// the attribute, true → '' presence, everything else stringifies); 'checked'
// / 'value' write the DOM PROPERTY when the element carries it. Attributes
// are LITERAL: no className / style objects / class maps / htmlFor / ref.

// Every attribute value widens with Attr<T>: a static value, a live view
// (a view's root lens / scalar / path lens / DataNode — anything with snapshot()), or
// a bind(view, fn) record.
export type Attr<T> = T | ViewLike | BindLike

// The renderer forwards on{Anything} → addEventListener, so handlers are
// loosely typed; E defaults to any because this module can't name DOM types
// (zero imports, no lib assumption).
export type EventHandler<E = any> = (event: E) => void

// ── shared attribute surface ─────────────────────────────────────────────────

export interface DOMAttributes {
  // Accepted for JSX-idiom compatibility and IGNORED by any reconciler
  // (there is none to inform: row identity comes from the DATA layer's
  // RowKey, never from markup) — a static key just passes through the
  // renderer like any other attribute.
  key?: string | number

  // The literal global attributes the v3 renderer writes as-is.
  class?: Attr<string>
  id?: Attr<string>
  for?: Attr<string>
  title?: Attr<string>
  style?: Attr<string> // a plain attr STRING — v3 has no style objects
  hidden?: Attr<boolean> // normAttr: true → present-empty, false → removed
  tabindex?: Attr<number | string>

  children?: ChildLike

  // Event handlers — enumerated only for AUTOCOMPLETE. The renderer forwards
  // any on* function prop to addEventListener(name lowercased), so the open
  // index signature below catches every event not listed here.
  onClick?: EventHandler
  onDblClick?: EventHandler
  onChange?: EventHandler
  onInput?: EventHandler
  onBlur?: EventHandler
  onFocus?: EventHandler
  onKeyDown?: EventHandler
  onKeyUp?: EventHandler
  onKeyPress?: EventHandler
  onMouseDown?: EventHandler
  onMouseUp?: EventHandler
  onMouseMove?: EventHandler
  onMouseEnter?: EventHandler
  onMouseLeave?: EventHandler
  onMouseOver?: EventHandler
  onMouseOut?: EventHandler
  onPointerDown?: EventHandler
  onPointerUp?: EventHandler
  onPointerMove?: EventHandler
  onPointerEnter?: EventHandler
  onPointerLeave?: EventHandler
  onPointerCancel?: EventHandler
  onPointerOver?: EventHandler
  onPointerOut?: EventHandler
  onSubmit?: EventHandler
  onScroll?: EventHandler
  onWheel?: EventHandler
  onContextMenu?: EventHandler
  onDrag?: EventHandler
  onDragEnd?: EventHandler
  onDragEnter?: EventHandler
  onDragLeave?: EventHandler
  onDragOver?: EventHandler
  onDragStart?: EventHandler
  onDrop?: EventHandler
  onTouchStart?: EventHandler
  onTouchMove?: EventHandler
  onTouchEnd?: EventHandler
  onTouchCancel?: EventHandler
  onLoad?: EventHandler
  onError?: EventHandler

  // Open catch-all: the renderer forwards ANY attribute (data-*, aria-*,
  // future/unknown attrs, uncommon events), so unknown names must still
  // type-check. Known names declared above stay strictly checked — declared
  // members take precedence over the index signature.
  [attr: string]: any
}

// aria-* would pass through the index signature anyway; declared here for
// autocomplete + value narrowing on the common ones (ported from v2).
export interface AriaAttributes {
  'aria-label'?: Attr<string>
  'aria-labelledby'?: Attr<string>
  'aria-describedby'?: Attr<string>
  'aria-hidden'?: Attr<boolean | 'true' | 'false'>
  'aria-live'?: Attr<'off' | 'polite' | 'assertive'>
  'aria-checked'?: Attr<boolean | 'true' | 'false' | 'mixed'>
  'aria-disabled'?: Attr<boolean | 'true' | 'false'>
  'aria-expanded'?: Attr<boolean | 'true' | 'false'>
  'aria-selected'?: Attr<boolean | 'true' | 'false'>
  'aria-pressed'?: Attr<boolean | 'true' | 'false' | 'mixed'>
  'aria-current'?: Attr<boolean | 'page' | 'step' | 'location' | 'date' | 'time'>
  'aria-controls'?: Attr<string>
  'aria-haspopup'?: Attr<boolean | 'menu' | 'listbox' | 'tree' | 'grid' | 'dialog'>
  role?: Attr<string>
}

// ── per-tag attribute interfaces (the v2 tag list, values adapted to v3) ─────

export interface HTMLAttributes extends DOMAttributes, AriaAttributes {
  accesskey?: Attr<string>
  autofocus?: Attr<boolean>
  contenteditable?: Attr<boolean | 'true' | 'false' | 'inherit'>
  contextmenu?: Attr<string>
  dir?: Attr<'ltr' | 'rtl' | 'auto'>
  draggable?: Attr<boolean | 'true' | 'false'>
  lang?: Attr<string>
  slot?: Attr<string>
  spellcheck?: Attr<boolean | 'true' | 'false'>
  translate?: Attr<'yes' | 'no'>
}

export interface AnchorHTMLAttributes extends HTMLAttributes {
  href?: Attr<string>
  target?: Attr<'_self' | '_blank' | '_parent' | '_top' | string>
  rel?: Attr<string>
  download?: Attr<string | boolean>
  hreflang?: Attr<string>
  type?: Attr<string>
  referrerpolicy?: Attr<string>
}

export interface ButtonHTMLAttributes extends HTMLAttributes {
  type?: Attr<'button' | 'submit' | 'reset'>
  disabled?: Attr<boolean>
  form?: Attr<string>
  formaction?: Attr<string>
  formmethod?: Attr<string>
  formnovalidate?: Attr<boolean>
  formtarget?: Attr<string>
  name?: Attr<string>
  value?: Attr<string | number>
}

export interface InputHTMLAttributes extends HTMLAttributes {
  type?: Attr<
    | 'button' | 'checkbox' | 'color' | 'date' | 'datetime-local' | 'email'
    | 'file' | 'hidden' | 'image' | 'month' | 'number' | 'password' | 'radio'
    | 'range' | 'reset' | 'search' | 'submit' | 'tel' | 'text' | 'time'
    | 'url' | 'week'
  >
  accept?: Attr<string>
  alt?: Attr<string>
  autocomplete?: Attr<string>
  capture?: Attr<boolean | 'user' | 'environment'>
  // Live form prop: written to the PROPERTY when the element carries it, so
  // a reactive binding keeps working after user interaction.
  checked?: Attr<boolean>
  disabled?: Attr<boolean>
  form?: Attr<string>
  list?: Attr<string>
  max?: Attr<number | string>
  maxlength?: Attr<number>
  min?: Attr<number | string>
  minlength?: Attr<number>
  multiple?: Attr<boolean>
  name?: Attr<string>
  pattern?: Attr<string>
  placeholder?: Attr<string>
  readonly?: Attr<boolean>
  required?: Attr<boolean>
  size?: Attr<number>
  src?: Attr<string>
  step?: Attr<number | string>
  // Live form prop, like checked.
  value?: Attr<string | number>
}

export interface TextareaHTMLAttributes extends HTMLAttributes {
  autocomplete?: Attr<string>
  cols?: Attr<number>
  dirname?: Attr<string>
  disabled?: Attr<boolean>
  form?: Attr<string>
  maxlength?: Attr<number>
  minlength?: Attr<number>
  name?: Attr<string>
  placeholder?: Attr<string>
  readonly?: Attr<boolean>
  required?: Attr<boolean>
  rows?: Attr<number>
  value?: Attr<string> // live form prop
  wrap?: Attr<'soft' | 'hard'>
}

export interface SelectHTMLAttributes extends HTMLAttributes {
  autocomplete?: Attr<string>
  disabled?: Attr<boolean>
  form?: Attr<string>
  multiple?: Attr<boolean>
  name?: Attr<string>
  required?: Attr<boolean>
  size?: Attr<number>
  value?: Attr<string | number> // live form prop
}

export interface OptionHTMLAttributes extends HTMLAttributes {
  disabled?: Attr<boolean>
  label?: Attr<string>
  selected?: Attr<boolean>
  value?: Attr<string | number>
}

export interface FormHTMLAttributes extends HTMLAttributes {
  action?: Attr<string>
  method?: Attr<'get' | 'post' | 'dialog'>
  enctype?: Attr<string>
  'accept-charset'?: Attr<string> // literal attr (v2 had the camel alias)
  autocomplete?: Attr<string>
  name?: Attr<string>
  novalidate?: Attr<boolean>
  target?: Attr<string>
}

export interface ImgHTMLAttributes extends HTMLAttributes {
  alt?: Attr<string>
  crossorigin?: Attr<'anonymous' | 'use-credentials' | ''>
  decoding?: Attr<'async' | 'auto' | 'sync'>
  height?: Attr<number | string>
  loading?: Attr<'eager' | 'lazy'>
  referrerpolicy?: Attr<string>
  sizes?: Attr<string>
  src?: Attr<string>
  srcset?: Attr<string>
  usemap?: Attr<string>
  width?: Attr<number | string>
}

export interface LabelHTMLAttributes extends HTMLAttributes {
  for?: Attr<string> // the literal attribute — v3 has no htmlFor alias
  form?: Attr<string>
}

export interface MetaHTMLAttributes extends HTMLAttributes {
  charset?: Attr<string>
  content?: Attr<string>
  'http-equiv'?: Attr<string> // literal attr (v2 had the camel alias)
  name?: Attr<string>
}

export interface ScriptHTMLAttributes extends HTMLAttributes {
  async?: Attr<boolean>
  crossorigin?: Attr<string>
  defer?: Attr<boolean>
  integrity?: Attr<string>
  nomodule?: Attr<boolean>
  nonce?: Attr<string>
  referrerpolicy?: Attr<string>
  src?: Attr<string>
  type?: Attr<string>
}

export interface IframeHTMLAttributes extends HTMLAttributes {
  allow?: Attr<string>
  allowfullscreen?: Attr<boolean>
  height?: Attr<number | string>
  loading?: Attr<'eager' | 'lazy'>
  name?: Attr<string>
  referrerpolicy?: Attr<string>
  sandbox?: Attr<string>
  src?: Attr<string>
  srcdoc?: Attr<string>
  width?: Attr<number | string>
}

export interface VideoHTMLAttributes extends HTMLAttributes {
  autoplay?: Attr<boolean>
  controls?: Attr<boolean>
  crossorigin?: Attr<string>
  height?: Attr<number | string>
  loop?: Attr<boolean>
  muted?: Attr<boolean>
  playsinline?: Attr<boolean>
  poster?: Attr<string>
  preload?: Attr<'none' | 'metadata' | 'auto'>
  src?: Attr<string>
  width?: Attr<number | string>
}

export interface AudioHTMLAttributes extends HTMLAttributes {
  autoplay?: Attr<boolean>
  controls?: Attr<boolean>
  crossorigin?: Attr<string>
  loop?: Attr<boolean>
  muted?: Attr<boolean>
  preload?: Attr<'none' | 'metadata' | 'auto'>
  src?: Attr<string>
}

export interface CanvasHTMLAttributes extends HTMLAttributes {
  height?: Attr<number | string>
  width?: Attr<number | string>
}

export interface SVGAttributes extends DOMAttributes, AriaAttributes {
  // Subset of the SVG presentation/geometry attribute surface (the set the
  // crossfilter charts exercise); the index signature catches the rest. The
  // renderer namespaces via the <svg> TAG (children inherit createElementNS),
  // so these are ordinary el records — no per-attr namespace handling.
  x?: Attr<number | string>
  y?: Attr<number | string>
  x1?: Attr<number | string>
  y1?: Attr<number | string>
  x2?: Attr<number | string>
  y2?: Attr<number | string>
  cx?: Attr<number | string>
  cy?: Attr<number | string>
  r?: Attr<number | string>
  rx?: Attr<number | string>
  ry?: Attr<number | string>
  width?: Attr<number | string>
  height?: Attr<number | string>
  d?: Attr<string>
  points?: Attr<string>
  fill?: Attr<string>
  stroke?: Attr<string>
  'stroke-width'?: Attr<number | string>
  'stroke-linecap'?: Attr<'butt' | 'round' | 'square'>
  'stroke-linejoin'?: Attr<'miter' | 'round' | 'bevel'>
  'stroke-dasharray'?: Attr<string>
  'stroke-dashoffset'?: Attr<number | string>
  opacity?: Attr<number | string>
  'fill-opacity'?: Attr<number | string>
  'stroke-opacity'?: Attr<number | string>
  transform?: Attr<string>
  'clip-path'?: Attr<string>
  'text-anchor'?: Attr<'start' | 'middle' | 'end'>
  dy?: Attr<number | string>
  dx?: Attr<number | string>
  viewBox?: Attr<string>
  preserveAspectRatio?: Attr<string>
  xmlns?: Attr<string>
  href?: Attr<string>
  'xlink:href'?: Attr<string>
  offset?: Attr<number | string>
  'stop-color'?: Attr<string>
  'stop-opacity'?: Attr<string>
}

// ── the JSX namespace surface (aliased by both transforms) ───────────────────

export interface ElementChildrenAttribute { children: {} }
export interface IntrinsicAttributes { key?: string | number }

export interface IntrinsicElements {
  // Document structure
  html: HTMLAttributes
  head: HTMLAttributes
  body: HTMLAttributes
  title: HTMLAttributes

  // Sections
  section: HTMLAttributes
  header: HTMLAttributes
  footer: HTMLAttributes
  main: HTMLAttributes
  nav: HTMLAttributes
  article: HTMLAttributes
  aside: HTMLAttributes
  h1: HTMLAttributes
  h2: HTMLAttributes
  h3: HTMLAttributes
  h4: HTMLAttributes
  h5: HTMLAttributes
  h6: HTMLAttributes
  hgroup: HTMLAttributes
  address: HTMLAttributes

  // Text content
  div: HTMLAttributes
  p: HTMLAttributes
  hr: HTMLAttributes
  pre: HTMLAttributes
  blockquote: HTMLAttributes
  ol: HTMLAttributes
  ul: HTMLAttributes
  li: HTMLAttributes
  dl: HTMLAttributes
  dt: HTMLAttributes
  dd: HTMLAttributes
  figure: HTMLAttributes
  figcaption: HTMLAttributes

  // Inline text
  a: AnchorHTMLAttributes
  em: HTMLAttributes
  strong: HTMLAttributes
  small: HTMLAttributes
  s: HTMLAttributes
  cite: HTMLAttributes
  q: HTMLAttributes
  dfn: HTMLAttributes
  abbr: HTMLAttributes
  time: HTMLAttributes
  code: HTMLAttributes
  var: HTMLAttributes
  samp: HTMLAttributes
  kbd: HTMLAttributes
  sub: HTMLAttributes
  sup: HTMLAttributes
  i: HTMLAttributes
  b: HTMLAttributes
  u: HTMLAttributes
  mark: HTMLAttributes
  ruby: HTMLAttributes
  rt: HTMLAttributes
  rp: HTMLAttributes
  bdi: HTMLAttributes
  bdo: HTMLAttributes
  span: HTMLAttributes
  br: HTMLAttributes
  wbr: HTMLAttributes

  // Embedded content
  img: ImgHTMLAttributes
  iframe: IframeHTMLAttributes
  embed: HTMLAttributes
  object: HTMLAttributes
  param: HTMLAttributes
  video: VideoHTMLAttributes
  audio: AudioHTMLAttributes
  source: HTMLAttributes
  track: HTMLAttributes
  map: HTMLAttributes
  area: HTMLAttributes
  picture: HTMLAttributes
  canvas: CanvasHTMLAttributes

  // Tabular data
  table: HTMLAttributes
  caption: HTMLAttributes
  colgroup: HTMLAttributes
  col: HTMLAttributes
  tbody: HTMLAttributes
  thead: HTMLAttributes
  tfoot: HTMLAttributes
  tr: HTMLAttributes
  td: HTMLAttributes
  th: HTMLAttributes

  // Forms
  form: FormHTMLAttributes
  label: LabelHTMLAttributes
  input: InputHTMLAttributes
  button: ButtonHTMLAttributes
  select: SelectHTMLAttributes
  datalist: HTMLAttributes
  optgroup: HTMLAttributes
  option: OptionHTMLAttributes
  textarea: TextareaHTMLAttributes
  output: HTMLAttributes
  progress: HTMLAttributes
  meter: HTMLAttributes
  fieldset: HTMLAttributes
  legend: HTMLAttributes

  // Interactive
  details: HTMLAttributes
  summary: HTMLAttributes
  dialog: HTMLAttributes
  menu: HTMLAttributes

  // Scripting / metadata
  script: ScriptHTMLAttributes
  noscript: HTMLAttributes
  template: HTMLAttributes
  slot: HTMLAttributes
  style: HTMLAttributes
  link: HTMLAttributes
  meta: MetaHTMLAttributes
  base: HTMLAttributes

  // SVG (namespaced by the renderer via the enclosing <svg> tag)
  svg: SVGAttributes
  g: SVGAttributes
  path: SVGAttributes
  rect: SVGAttributes
  circle: SVGAttributes
  ellipse: SVGAttributes
  line: SVGAttributes
  polyline: SVGAttributes
  polygon: SVGAttributes
  text: SVGAttributes
  tspan: SVGAttributes
  textPath: SVGAttributes
  defs: SVGAttributes
  clipPath: SVGAttributes
  mask: SVGAttributes
  pattern: SVGAttributes
  image: SVGAttributes
  use: SVGAttributes
  symbol: SVGAttributes
  marker: SVGAttributes
  linearGradient: SVGAttributes
  radialGradient: SVGAttributes
  stop: SVGAttributes
  foreignObject: SVGAttributes
  filter: SVGAttributes
  feGaussianBlur: SVGAttributes
  feOffset: SVGAttributes
  feMerge: SVGAttributes
  feMergeNode: SVGAttributes
  feColorMatrix: SVGAttributes
  feFlood: SVGAttributes
  feComposite: SVGAttributes
  desc: SVGAttributes

  // Forward-compat — unknown / custom-element tags still type-check.
  [tag: string]: any
}

// ── JSX (classic h/Fragment + automatic runtime verbs) ───────────────────────

// A function component: called as tag({ ...props, children }).
export type Component<P = any> = (props: P) => Element

// h — the classic jsxFactory. STRING tags take the normalized child
// vocabulary (functions excluded — the compile-time mirror of the runtime's
// unsupported-child throw); COMPONENT tags take children RAW (the render-prop
// protocol For relies on).
export declare function h(
  tag: string,
  props: Record<string, unknown> | null,
  ...children: ChildLike[]
): Element
export declare function h<P>(tag: Component<P>, props: P | null, ...children: unknown[]): Element

// h.JSX — the CLASSIC transform's type lookup. Under jsx "react" + jsxFactory
// "h" (or the per-file `/** @jsxRuntime classic */ /** @jsx h */` pragmas)
// tsc reads the per-tag surface from the factory's OWN `JSX` namespace before
// falling back to a global one. public.d.ts declares no global JSX (a
// consumer's React types stay untouched), so without this merged namespace a
// classic consumer got TS7026 ("no interface JSX.IntrinsicElements") on every
// tag under strict — the 4.0.0 pre-publish audit's finding. The four members
// alias the SAME surface jsx-runtime.d.ts's JSX namespace aliases, so the two
// transforms cannot drift. (Module-private aliases, because a namespace
// member cannot name the outer declaration it shadows.) Gate:
// check.public.classic.tsx.
type ClassicElement = Element
type ClassicIntrinsicElements = IntrinsicElements
type ClassicElementChildrenAttribute = ElementChildrenAttribute
type ClassicIntrinsicAttributes = IntrinsicAttributes
export declare namespace h {
  namespace JSX {
    type Element = ClassicElement
    type IntrinsicElements = ClassicIntrinsicElements
    type ElementChildrenAttribute = ClassicElementChildrenAttribute
    type IntrinsicAttributes = ClassicIntrinsicAttributes
  }
}

// Fragment — returns its children array; flattens into any parent.
export declare function Fragment(props: { children?: unknown }): Element

// For — THE iteration form: <For each={view}>{(row, key) => vnode}</For>.
// `each` is REQUIRED and the single child MUST be the row fn.
export declare function For<T>(props: {
  each: View<T>
  children: (row: RowOf<T>, key: RowKey) => Element
}): Element

// ErrorBoundary — fallback is REQUIRED (the runtime throws eagerly without it).
export declare function ErrorBoundary(props: {
  fallback: (err: unknown, reset: () => void) => unknown
  children?: unknown
}): Element

// The automatic-runtime verbs. jsx-runtime.d.ts (the 'data/jsx-runtime' +
// 'data/jsx-dev-runtime' types) RE-EXPORTS these four — same declarations as
// api/jsx-runtime.ts re-exports the runtime's, so the injected Fragment and
// `import { Fragment } from 'data'` are one symbol.
export declare function jsx(
  tag: string | Component,
  props: Record<string, unknown> | null | undefined,
  key?: unknown,
): Element
export declare function jsxs(
  tag: string | Component,
  props: Record<string, unknown> | null | undefined,
  key?: unknown,
): Element
export declare function jsxDEV(
  tag: string | Component,
  props: Record<string, unknown> | null | undefined,
  key?: unknown,
  isStaticChildren?: boolean,
  source?: unknown,
  self?: unknown,
): Element

// onCleanup — registers a cleanup on the AMBIENT scope (a component
// invocation, a render mount); throws outside one.
export declare function onCleanup(fn: () => void): void

// data 5, D2 (B4): views owned. scope(fn) runs fn at once in a new scope and
// gives back its end: every view, link and sink made while fn runs ends
// with it, and none is called after. The scope is a child of the scope
// current at the call, so it ends with that one too. end is safe twice,
// and fn is handed it as well. A view made after an await inside fn joins
// no scope. If fn throws, its scope ends and the throw goes on.
export declare function scope(fn: (end: () => void) => unknown): () => void

// ── the seam (async sources / backings / the contract manifest) ──────────────

export type IngestRecord = WireRecord | ChangeRecordV2

// W1: the native wire egress (module export) — one keyDomain-tagged
// WireBatch per commit, values by reference, origin-capable; emit → wire →
// ingest round-trips by construction (incl. clause-10a nested deletes and
// array-born positions).
export function wireSink(
  target: object,
  out: (batch: WireBatch) => void,
  opts?: { readonly origin?: symbol | null; readonly initial?: boolean },
): SubscriptionHandle

// W3d/clause 10d: the ingest vocabulary shared by the module-level ingress
// forms (ingest(), lane()) and the instance verb d.ingest().
export interface IngestReject {
  readonly index: number
  readonly record: IngestRecord
  readonly error: unknown
}
export interface IngestReport {
  readonly applied: number
  readonly rejected: number
}
export interface IngestOpts {
  readonly origin?: symbol
  // consume per-record rejects — absent: one AggregateError after the batch
  readonly onReject?: (reject: IngestReject) => void
}

// The module-level record-apply ingress: one batch() commit per call, both
// wire profiles auto-detected, per-record isolation (clause 10d). Target is
// a $() source's root lens or a raw SourceNode.
export declare function ingest(
  target: object,
  records: readonly IngestRecord[],
  opts?: IngestOpts,
): IngestReport

// W7: the hot ingest lane — fero's frame-run Rec shape applied VERBATIM
// (numeric type tags, [rowKey, ...fieldPath] key paths, lazy-record safe,
// values installed by reference). Object-born (keyed) sources only.
// data 5: an optional second argument carries one version per record
// (versions[i] for records[i]; same length, or the call throws). Each is
// stored for the row its record touches, even when the record changes
// nothing; a whole-row remove drops it with the row. A NaN version rejects
// its record alone. The record itself never carries a version.
export declare const HOT: { readonly update: 0; readonly insert: 1; readonly remove: 2 }
export interface HotRecord {
  readonly type: number // HOT.*
  readonly key: readonly (string | number)[] // PATH: [rowKey, ...fieldPath]
  readonly value?: unknown
  readonly at?: string | number // root-insert minted key when key is []
}
export type HotLane = (records: readonly HotRecord[], versions?: ArrayLike<number>) => IngestReport
export declare function lane(target: object, opts?: IngestOpts): HotLane
// data 5: the version a row's last versioned write stored — undefined when
// the row is not live, no write named one, or its last change named none.
// Never a field of the row. Target: a $() source's root lens or a raw
// SourceNode, or a backed() source's, whose rows' versions come from the
// backing (NaN there, "none", is undefined here). A path lens (d.at('a')) is
// refused at run time, naming what to pass: versionOf(d, 'a').
// Over rows in two levels: versionOf(d, p, r) on the source's root lens
// and versionOf(d.at(p), r) at its partition; a partition has no version,
// so one key at the root is refused (at run time too, naming the row's
// forms), and so is any lens of a view of two levels (its root, its
// partition, a view inside one partition): a view keeps no version.
export declare function versionOf<R>(target: GroupedData<R>, partition: string | number, key: string | number): number | undefined
export declare function versionOf<R>(target: ReadonlyGroupedData<R, false, 'backed'>, partition: string | number, key: string | number): number | undefined
export declare function versionOf<R>(target: Partition<R>, key: string | number): number | undefined
export declare function versionOf<R>(target: ReadonlyPartition<R>, key: string | number): number | undefined
export declare function versionOf<T extends object>(target: InTwoLevels<T> extends true ? never : T, key: RowKey): number | undefined
// A lens of rows in two levels (a root, a partition, a view inside one
// partition): its each() hands the partition after the row.
type InTwoLevels<T> = T extends { each(fn: infer F): void } ? (F extends (...args: infer A) => void ? (A extends readonly [unknown, unknown, unknown] ? true : false) : false) : false
// data 5: one row by key, as target.at(key).get() gives it at that moment,
// or undefined when there is no such row — and no lens made: it makes no
// node and subscribes nothing. By reference on a plain source and on a view
// (each row frozen as it is handed out). On a backed source: by text key,
// one find() and a new frozen value. On a view of a backed source: by text
// key, one numOf() for its row number, then what at(key).get() costs on
// that view (measured): a filter or a union gives the row it holds, the
// same object each read; az reads the row, one read() and a new value;
// values makes the source's rows in one whole pass, a new value. Target: a
// $() or backed() source's root lens, the root lens of any collection view,
// or a raw node, which is one typed DataNode<T> (mount().source,
// fromAsync().source; a lens's [node] is typed object, so pass the lens); a
// scalar or a path lens is refused (at run time too). A source's key is
// typed as its at() takes it (a $() source's root lens has insert(), a
// view's never: so a source's key of the wrong kind is refused by the first
// form and not taken by the second). An `any` target (handleFor()'s
// result, an untyped lens) gives `any`, as at(key).get() does there: the
// leading form, which only `any` matches.
export declare function rowOf<H>(target: 0 extends 1 & H ? H : never, key: RowKey): any
export declare function rowOf<T extends object, K extends KeyOf<T>>(target: Data<T>, key: K): MemberOf<T, K> | undefined
export declare function rowOf<T>(target: ReadonlyData<T> & { readonly insert?: never }, key: RowKey): RowOf<T> | undefined
export declare function rowOf<T>(target: OrderedData<T> & { readonly insert?: never }, key: RowKey): RowOf<T> | undefined
export declare function rowOf<T>(target: DataNode<T>, key: RowKey): T | undefined
// Over rows in two levels: two keys at the root of the source or of a view
// over every row, one at a partition (d.at(p), or a view's v.at(p)) or at
// the root of a view inside one partition; any other count is refused (at
// run time too).
export declare function rowOf<R>(target: GroupedData<R>, partition: string | number, key: string | number): R | undefined
export declare function rowOf<R>(target: ReadonlyGroupedData<R, false, 'backed'>, partition: string | number, key: string | number): R | undefined
export declare function rowOf<R>(target: ReadonlyGroupedData<R>, partition: string | number, key: string | number): R | undefined
export declare function rowOf<R>(target: ReadonlyGroupedData<R, true>, partition: string | number, key: string | number): R | undefined
export declare function rowOf<R>(target: Partition<R>, key: string | number): R | undefined
export declare function rowOf<R>(target: ReadonlyPartition<R>, key: string | number): R | undefined
export declare function rowOf<R>(target: InPartition<R>, key: string | number): R | undefined
export declare function rowOf<R>(target: InPartition<R, true>, key: string | number): R | undefined
export declare function rowOf<R>(target: ViewPartition<R>, key: string | number): R | undefined
// data 5 (fero's data-store.9): the bytes a source's store keeps a row, so
// a caller can judge a hold against its memory before it opens: each live
// row as held (texts, numbers, objects, arrays, bytes, the parts nested in
// them), its key and the store's tables (the key index, the version column,
// an array-born source's order) with their spare room, divided by the live
// rows and rounded up. Past 1,024 rows it reads 1,024 of them, drawn evenly
// through the store with a fixed seed, so it does not grow with the rows.
// The sizes are V8's on 64-bit Node, measured. undefined for a source with
// no live row. Target: a $() source's root lens or a raw SourceNode; a
// view, a scalar, a path lens and a backed() source (its rows live in its
// backing) are refused at run time, naming what to pass. A source of rows
// in two levels counts its partition index among its tables; a partition's
// lens is refused (its rows share their source's store).
export declare function bytesPerRow<T extends object>(target: Data<T> | DataNode<T>): number | undefined
export declare function bytesPerRow<R>(target: GroupedData<R>): number | undefined

// ── backed (data 5): a source whose rows live in a backing ───────────────────
// (BACKING.md; the twins of seam/backing.ts.) Its root lens reads and
// builds views like any source's, but the source keeps no rows: every read
// makes a new frozen value from the row's bytes, every change comes from a
// take the backing tells, and every write verb throws (so none is typed
// here: the lens is a ReadonlyData). The module-level ingest() and lane()
// take any object and throw on a backed source at run time, as on an
// operator view.

declare const rowNumberBrand: unique symbol
// The backing's own number for a row. Only a backing gives one out, and
// only a backing reads one: it appears in RowRead, RowBacking and Teller,
// nowhere else. Mint one in a backing with `n as RowNumber`.
export type RowNumber = number & { readonly [rowNumberBrand]: true }

// One row as a read gives it. data makes one and reuses it; the backing
// fills it. The bytes are fero's SHAPES section 4 form, at [at, at + len)
// of buf, and may be reused at the backing's next call.
export interface RowRead {
  num: RowNumber
  key: string // filled by read() and pass(); find() leaves the key it was given
  part: string // rows in two levels: the row's partition, filled as key is (one level: unread)
  ver: number // the row's version, an opaque number; NaN: none
  buf: Uint8Array
  at: number
  len: number
}

// A backing of rows in two levels (backed(backing, { rows: 'grouped' }))
// names a row by its pair, partition then row: find(part, key, out) and
// numOf(part, key), read() and pass() fill out.part beside out.key,
// partOf(num) gives a number's partition beside keyOf(num)'s row key, and
// pass(out, visit, part) visits that partition's rows only. A backing of
// one level takes the one-key forms and leaves partOf out; backed() checks
// a backing of two levels for partOf, find, numOf and pass at run time.
export interface RowBacking {
  bind(t: Teller): void // data calls it once, from backed()
  size(): number // live rows
  find(...a: [key: string, out: RowRead] | [part: string, key: string, out: RowRead]): boolean // a row by text key (two levels: by pair)
  read(num: RowNumber, out: RowRead): boolean // a row by number, with its key (and partition)
  numOf(...a: [key: string] | [part: string, key: string]): RowNumber | -1 // a live row's number, or -1
  keyOf(num: RowNumber): string | undefined // the key of a number the backing gave out
  partOf?(num: RowNumber): string | undefined // two levels: the partition of a number the backing gave out
  pass(out: RowRead, visit: () => void, part?: string): void // every live row, one visit each (two levels: given part, its rows only)
  listen(on: boolean, fields: readonly string[] | null): void // switches at the next take
}

// What the backing tells data, once per take: begin, one notice per row
// the take changed, its records folded into it (or one again per row
// changed), end. data folds several notices of one row in a take in order
// the same way: one per record, as fero's kernel told a take before its
// SURFACE 5.15, or one per take when the shell tells several takes as one
// (BACKING.md B2). One take is one commit.
// Never from inside a data call (a batch() or an effect), and one take at a
// time on a runtime. Every begin is closed, on every path, by end or by
// abort. end may throw clause 4's AggregateError when a view or a sink
// threw: the commit has then completed, and the source stays usable (a
// view that threw left its rows out, or was stopped) — unless the
// AggregateError holds the source's own fault: then the source is
// broken. The source breaks on a broken promise (B2 to B6), an abort, a
// backing call that throws (bind aside: size, find, read, numOf, keyOf,
// pass, listen), a row or change record whose bytes are not a value, or a
// take whose commit unwinds (data's own commit work; end then throws its
// error). A backing's fault never unwinds a commit: met as the take's
// commit runs, the commit completes for every other source, none of this
// source's views and sinks is told any of the take, and end throws the
// AggregateError holding the fault, once. From then on every read, take,
// view and sink made on it throws, naming the fault.
export interface Teller {
  begin(bytes: Uint8Array): void // a take starts; the offsets below are into `bytes`
  notice(
    flags: number, // fero's SHAPES 10.6 field 1: bits 0-1 the type, 2 row before, 3 same, 5 out
    num: RowNumber,
    ver: number,
    at: number, // the row after its records: [at, at + len); at -1: no bytes
    len: number,
    pat: number, // the row before: [pat, pat + plen); pat -1: not given
    plen: number, // with the row before given: 0 means "no row before"
  ): void
  again(num: RowNumber, pat: number, plen: number): void // read the row again; plen 0: no row before
  end(): void // the take ends: data commits it
  abort(reason: string): void // the shell could not finish the take: data drops it; the source is broken
}

export interface BackedOpts {
  readonly name?: string // the node's name in the graph (devtools); default 'backed'
  // the Runtime the source commits on; default: the module's (runtime()).
  // Several servers can run in one process, each on its own runtime. A view
  // over parents on two runtimes throws when it is made.
  readonly runtime?: Runtime
}

// R is the row type: rows are keyed by text key (two levels: by pair).
// backed() calls backing.bind() once; listen() is called as listeners come
// and go, with the fields they read (BACKING.md section 6), never at bind.
export declare function backed<R = unknown>(backing: RowBacking, opts: BackedOpts & { readonly rows: 'grouped' }): ReadonlyGroupedData<R, false, 'backed'>
export declare function backed<R = unknown>(backing: RowBacking, opts?: BackedOpts): ReadonlyData<Record<string, R>>

// The pluggable-source boundary (plan §3.6): load/apply/subscribe.
export interface SourceBacking<T> {
  load(): { rows: Map<RowKey, T>; order: readonly RowKey[] | null }
  apply(records: readonly IngestRecord[], origin?: symbol): void
  subscribe(sink: {
    readonly wantsOrder?: boolean
    readonly origin?: symbol | null
    init(snapshot: ReadonlyMap<RowKey, T>, order?: readonly RowKey[]): void
    apply(batch: any): void
  }): SubscriptionHandle
}

// W5: mount(backing) — a live mirror source over a SourceBacking. The
// BACKING is the write authority (route writes through handle.apply);
// the mirror follows via subscribe. source is the raw node (handleFor).
export interface MountHandle<T> {
  readonly source: DataNode<T>
  apply(records: readonly IngestRecord[], origin?: symbol): void
  dispose(): void
}
export declare function mount<T>(runtime: Runtime, backing: SourceBacking<T>): MountHandle<T>

export type AsyncStatus = 'pending' | 'ready' | 'error'

export interface FromAsyncOpts<T> {
  readonly key?: (row: T) => RowKey
  readonly coalesce?: 'sync' | 'microtask'
  readonly onStatus?: (s: AsyncStatus) => void
}

export interface AsyncSourceHandle<T> {
  readonly source: DataNode<T> // the raw SourceNode (wrap via handleFor)
  status(): AsyncStatus
  error(): unknown
  dispose(): void
}

export declare function fromAsync<T>(
  runtime: Runtime,
  input: Promise<readonly T[]> | AsyncIterable<readonly T[]>,
  opts?: FromAsyncOpts<T>,
): AsyncSourceHandle<T>

export type OpCategory = 'rowop' | 'aggregate-decomposable' | 'holistic' | 'iter'

export interface ContractManifest {
  readonly SCHEMA_VERSION: number
  readonly reserved: readonly string[]
  readonly operators: Readonly<Record<string, { category: OpCategory; declarative: boolean }>>
}

export declare function exportContract(): ContractManifest

// data 5: the exact id of this build, `sha256:` and a hex digest of every
// source file the main entry runs; it moves whenever the fold could change.
export declare const BUILD_ID: string

// The default SourceBacking: SourceNode/Store behind the pluggable-source
// boundary shape (load/apply/subscribe). Loosely typed at the sink edge.
export declare class InMemoryBacking<T> {
  readonly source: DataNode<T>
  constructor(runtime: Runtime, value: Record<string, T> | readonly T[], name?: string)
  load(): { rows: Map<RowKey, T>; order: readonly RowKey[] | null }
  apply(records: readonly IngestRecord[], origin?: symbol): void
  subscribe(sink: {
    readonly wantsOrder?: boolean
    readonly origin?: symbol | null
    init(snapshot: ReadonlyMap<RowKey, T>, order?: readonly RowKey[]): void
    apply(batch: any): void
  }): SubscriptionHandle
}

// ── devtools-support seam (NOT consumer surface) ─────────────────────────────
// dist/devtools.js is emitted with its cross-boundary imports rewritten to the
// main bundle, so everything the devtools layer touches BY VALUE must be
// reachable from this entry. Typed OPAQUELY/loosely on purpose — reach for
// these only from inspection tooling, never application code.

// The raw graph node behind every lens (`lens[node]`). Opaque.
export declare class DataNode<T = unknown> {
  private constructor()
  private __v3DataNodeBrand: T
}

// The commit scheduler. runtime() returns the default instance. Beyond
// batch(): the observability trio kernel/runtime.ts exposes and the devtools
// layer (and the landing page's live sections) read — seq (the last settled
// commit's number: +1 per commit, the cascade id CommitInfo.seq carries),
// graph() (the live registry projection, GraphNodeInfo[]), onCommit(hook)
// (one CommitInfo per settled commit, per-node ms measured only while a hook
// is subscribed; dispose() what it gives to stop — devtools.d.ts's trace() wraps
// exactly this). The write protocol (register / written / queueWrite / …) is
// kernel-internal and stays out. seq is read-only from outside: the kernel
// advances it.
// linked: what connect(fn) and a loop hold, and hand as their value, on a
// whole collection or a partition of one, in place of its lens; called once
// a link, as the link is made, with the lens and what names a row under it
// (Fam). The types still say the lens.
export declare class Runtime {
  constructor(opts?: { readonly linked?: (lens: any, keys: Fam) => unknown })
  readonly seq: number
  batch<R>(fn: () => R): R
  graph(): GraphNodeInfo[]
  onCommit(hook: (c: CommitInfo) => void): { dispose(): void }
  private __v3RuntimeBrand: unknown
}

// The kernel's two native observability records — what the devtools layer
// ('data/devtools', typed by devtools.d.ts) derives everything from. Mirrors
// kernel/runtime.ts verbatim.
//
// One settled commit as Runtime.onCommit() reports it: seq IS the cascade
// id, origin the batch's OriginToken, nodes the per-node settle stats in
// settle (topological) order — measured only while a hook is subscribed.
export interface CommitInfo {
  readonly seq: number
  readonly origin: OriginToken
  readonly nodes: readonly { id: number; deltas: number; ms: number }[]
}

// One node of Runtime.graph()'s live registry projection.
export interface GraphNodeInfo {
  readonly id: number
  readonly kind: 'source' | 'operator' | 'scalar'
  readonly op: string
  readonly parents: readonly number[]
  readonly height: number
}

// The root lens over a raw node (tests / the devtools layer).
export declare function handleFor(n: DataNode<any>): any

// Keyed-snapshot → plain value projection (compat/v2-records.ts).
export declare function materialize(snapshot: any, order?: any): unknown

// The DOM ↔ data registry the devtools fromDOM()/highlight() build on.
export declare const domLinks: WeakMap<object, { readonly view: DataNode<any>; readonly key: RowKey }>
export declare const liveLists: Set<{
  readonly view: DataNode<any>
  readonly recs: Map<RowKey, { readonly el: any }>
}>
