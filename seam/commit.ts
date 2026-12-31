// seam/commit.ts — the commit object a function sink is handed (data 5;
// fero's data-sink.1 to .4; STATUS.md, "fero's slice 4, part 1").
//
// h.sink((value, c) => …) is called once when it attaches, with the view's
// rows so far (c.first), and then once in each commit that changed the
// view, where the object form's init and apply are called (SCHEDULE clauses
// 4, 6 and 7). Both arguments are by reference: value is the handle the
// sink was called on, and c is ONE object per view per commit, frozen, the
// same for every function sink of that view in that commit (made the first
// time one is called, and kept in one slot with its batch until the next
// one is made: commitOf).
//
// - c.diff: one entry per changed row, the row delta with delta.ts's fields
//   and `version`, the version of its row after the commit
//   (DataNode.versionAt). The versions are read when c is made, while the
//   commit's effects run; the entries, and the freeze of their rows (the
//   rows' first hand-out: kernel handOut), wait for the first read of
//   c.diff. On the first call, one add a row, in the view's order or its
//   keys' order as each() gives them.
// - c.order: the commit's order deltas, undefined when it moved nothing; on
//   the first call of a view with an order, one orderInsert a row.
// - c.origin: the commit's origin (clause 6); null on the first call.
// - c.recs(), c.text(): the commit's records in the native wire profile, as
//   wireSink gives them (seam/index.ts wireRecords; on the first call, its
//   seq-0 batch's: one add a row, `at` its place in an order), and their
//   JSON text, each made at the first ask and the same for every later ask.
//   No record carries a version: it rides beside, in c.diff, as the lane's.
//   The text loses what JSON loses and refuses bytes (text() below).
//
// A numbered view's sink is given its translator's batch (text keys, rows
// made), so a version is read by the row number its text key has now; a
// row gone from the backing has none.

import type { CommitBatch, OrderDelta, OriginToken, RowDelta, RowKey } from '../contract/delta.ts'
import type { WireRecord } from '../contract/index.ts'
import { handOut, type DataNode, type EffectEntry } from '../kernel/node.ts'
import { eachOut, pairDelta, type Outward } from '../kernel/textkeys.ts'
import type { PairKeys, RowDomain } from '../kernel/node.ts'
import { wireRecords } from './index.ts'

// A diff entry: the row delta, the version of its row after the commit, and
// its partition (data 5, D3: the row's partition on a family of rows in two
// levels; at one level the row's own key).
export type DiffEntry<T> = RowDelta<T> & { readonly version: number | undefined; readonly partition: RowKey }
export type OrderEntry = OrderDelta & { readonly partition: RowKey }

const NONE: readonly never[] = Object.freeze([])
const NO_VERSION: readonly undefined[] = Object.freeze([undefined]) // one entry's, with none

export class Commit<T = unknown> {
  readonly first: boolean
  readonly origin: OriginToken | null
  // the row deltas (first call: one add a row), the order deltas, and each
  // delta's version, read when this object was made
  readonly #rows: readonly RowDelta<T>[]
  readonly #order: readonly OrderDelta[] | undefined
  readonly #vers: readonly (number | undefined)[]
  // the batch, for recs(); null on the first call, which keeps its records
  readonly #batch: CommitBatch<T> | null
  #firstRecs: WireRecord[] | null
  readonly #pairs: boolean // a family of rows in two levels' (data 5, D3)
  // a partition's link (data 5, D3): its rows are its node's deltas, keyed
  // inside; each entry's key is made from its domain, with this partition
  readonly #dom: RowDomain | null
  readonly #part: string | undefined
  #diff: readonly DiffEntry<T>[] | null = null
  #orderOut: readonly OrderEntry[] | undefined | null = null
  #recs: readonly WireRecord[] | null = null
  #text: string | null = null

  constructor(
    first: boolean,
    origin: OriginToken | null,
    rows: readonly RowDelta<T>[],
    order: readonly OrderDelta[] | undefined,
    vers: readonly (number | undefined)[],
    batch: CommitBatch<T> | null,
    firstRecs: WireRecord[] | null,
    pairs = false,
    dom: RowDomain | null = null,
    part?: string,
  ) {
    this.first = first
    this.origin = origin
    this.#rows = rows
    this.#order = order
    this.#vers = vers
    this.#batch = batch
    this.#firstRecs = firstRecs
    this.#pairs = pairs
    this.#dom = dom
    this.#part = part
    Object.freeze(this)
  }

  // made at the first read, once, and frozen with its entries and rows
  get diff(): readonly DiffEntry<T>[] {
    if (this.#diff !== null) return this.#diff
    const rows = this.#rows
    const vers = this.#vers
    const out: DiffEntry<T>[] = new Array(rows.length)
    const dom = this.#dom
    if (dom === null) for (let i = 0; i < rows.length; i++) out[i] = entry(rows[i], vers[i])
    else {
      const part = this.#part as string
      for (let i = 0; i < rows.length; i++) out[i] = entry(pairDelta(rows[i], dom.textOf(rows[i].key), part), vers[i])
    }
    return (this.#diff = rows.length === 0 ? (NONE as readonly DiffEntry<T>[]) : Object.freeze(out))
  }

  get order(): readonly OrderEntry[] | undefined {
    if (this.#orderOut !== null) return this.#orderOut
    const o = this.#order
    if (o === undefined || o.length === 0) return (this.#orderOut = undefined)
    const out: OrderEntry[] = new Array(o.length)
    for (let i = 0; i < o.length; i++) {
      const od = o[i]
      const partition = partitionOf(od)
      out[i] = Object.freeze(
        od.op === 'orderMove'
          ? { op: od.op, key: od.key, index: od.index, from: od.from, partition }
          : { op: od.op, key: od.key, index: od.index, partition },
      ) as OrderEntry
    }
    return (this.#orderOut = Object.freeze(out))
  }

  // the records are new objects (wireRecords), frozen with their rows; a
  // record's path is a frozen copy, never the delta's own array, which the
  // object form's sinks and c.diff are given too
  recs(): readonly WireRecord[] {
    if (this.#recs !== null) return this.#recs
    if (this.#pairs) throw oneKeyARow('c.recs() and c.text()')
    const rs = this.#batch !== null ? wireRecords(this.#batch) : (this.#firstRecs as WireRecord[])
    this.#firstRecs = null
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i] as { v?: unknown; prev?: unknown; path?: readonly (string | number)[] }
      if ('v' in r) handOut(r.v)
      if ('prev' in r) handOut(r.prev)
      if (r.path !== undefined && !Object.isFrozen(r.path)) r.path = Object.freeze(r.path.slice())
      Object.freeze(rs[i])
    }
    return (this.#recs = Object.freeze(rs))
  }

  // JSON.stringify(recs()), made once. It loses what JSON loses (NaN and
  // the infinities become null, a field holding undefined is left out, a
  // Date becomes its ISO text, a Map or a Set becomes {}), but it refuses
  // bytes loudly, as SCHEDULE clause 11 asks of a codec, rather than
  // write a typed array as an object of its numbers.
  text(): string {
    return (this.#text ??= JSON.stringify(this.recs(), noBytes))
  }
}

// (data 5, D2: a lens's path link writes its c.text() with it too)
export function noBytes(this: unknown, k: string, v: unknown): unknown {
  const raw = (this as Record<string, unknown>)[k] // before its toJSON (a Buffer's)
  if (raw !== null && typeof raw === 'object' && (ArrayBuffer.isView(raw) || raw instanceof ArrayBuffer))
    throw new TypeError(
      `data: c.text() cannot write bytes (a ${raw.constructor.name}) as JSON text, which would make them an object of numbers — encode c.recs() with a codec that keeps bytes (SCHEDULE clause 11)`,
    )
  return v
}

// data 5, D3 (P3 (a)): a wire record and an object sink's batch name one
// key a row, and a row of a family of rows in two levels has two; each is
// refused on every node of the family with these words.
export function oneKeyARow(what: string): Error {
  return new Error(
    `data: ${what} over rows in two levels — a wire record names one key a row, and a row here has two (its partition and its key): read each change from c.diff in connect(fn), which gives each row's partition beside its key, or take v2 records with connect(records)`,
  )
}

// A delta's partition: a family's translated delta carries it (kernel/
// textkeys.ts); any other is the row's own key.
function partitionOf(d: RowDelta<any> | OrderDelta): RowKey {
  const p = (d as { partition?: string }).partition
  return p !== undefined ? p : d.key
}

function entry<T>(d: RowDelta<T>, version: number | undefined): DiffEntry<T> {
  const partition = partitionOf(d)
  if (d.op === 'add') return Object.freeze({ op: 'add', key: d.key, row: handOut(d.row), version, partition })
  if (d.op === 'remove') return Object.freeze({ op: 'remove', key: d.key, prev: handOut(d.prev), version, partition })
  const path = Object.isFrozen(d.path) ? d.path : Object.freeze(d.path.slice())
  return Object.freeze(
    d.deleted === true
      ? { op: 'update', key: d.key, row: handOut(d.row), prev: handOut(d.prev), path, deleted: true, version, partition }
      : { op: 'update', key: d.key, row: handOut(d.row), prev: handOut(d.prev), path, version, partition },
  )
}

// The version of a node's row at a key a sink is given: a numbered node's
// sinks get text keys, and its rows are read by row number.
function versionsOf(n: DataNode<any>, keys: readonly RowKey[], parts: readonly string[] | null): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(keys.length)
  const dom = n.domain
  const pair = dom?.pair
  for (let i = 0; i < keys.length; i++) {
    let k = keys[i]
    if (pair !== undefined) {
      // data 5, D3: a family's row by its pair
      const at = pair.keyOf((parts as readonly string[])[i], String(k))
      out[i] = at === -1 ? undefined : n.versionAt(at)
      continue
    }
    if (dom !== null) {
      const num = dom.numOfText(String(k))
      if (num === -1) {
        out[i] = undefined
        continue
      }
      k = num
    }
    out[i] = n.versionAt(k)
  }
  return out
}

// The versions of a first call's rows, every row of the view, by the view's
// own keys: a backed source may find them all in one pass.
function firstVersions(n: DataNode<any>, inside: readonly RowKey[]): (number | undefined)[] {
  n.domain?.versionsAhead(inside.length)
  try {
    return inside.map((k) => n.versionAt(k))
  } finally {
    n.domain?.versionsAhead(0)
  }
}

// One commit object per batch object a view's sinks are given: the view's
// own batch (or a numbered view's translated one). The effect phase runs
// all of a view's sinks one after another with one batch object, so the
// last one made is kept in one slot, with its batch: every function sink
// of the view after the first finds it there.
let lastBatch: CommitBatch<any> | null = null
let lastMade: Commit<any> | null = null

function commitOf<T>(n: DataNode<T>, batch: CommitBatch<T>): Commit<T> {
  if (batch === lastBatch) return lastMade as Commit<T>
  const rows = batch.rows
  const keys: RowKey[] = new Array(rows.length)
  for (let i = 0; i < rows.length; i++) keys[i] = rows[i].key
  let parts: string[] | null = null
  if (n.domain?.pair !== undefined) {
    parts = new Array(rows.length)
    for (let i = 0; i < rows.length; i++) parts[i] = (rows[i] as { partition?: string }).partition as string
  }
  const c = new Commit<T>(false, batch.origin, rows, batch.order, versionsOf(n, keys, parts), batch, null, parts !== null)
  lastBatch = batch
  lastMade = c
  return c
}

// The first call's object: the view's rows so far, from what the sink
// reads its first state from (outward: a numbered view's with text keys).
function firstOf<T>(n: DataNode<T>, e: Outward<T>): Commit<T> {
  if (n.domain?.pair !== undefined) return firstOfPairs(n)
  const rows: RowDelta<T>[] = []
  const keys: RowKey[] = []
  const order = e.currentOrder()
  let od: OrderDelta[] | undefined
  if (order !== null) {
    const inside = n.domain === null ? order : (n.currentOrder() as readonly RowKey[])
    const snap = e.snapshot()
    od = new Array(order.length)
    for (let i = 0; i < order.length; i++) {
      const k = order[i]
      rows.push({ op: 'add', key: k, row: snap.get(k) as T })
      keys.push(inside[i])
      od[i] = { op: 'orderInsert', key: k, index: i }
    }
  } else {
    e.each((k, row, _p, inside) => {
      rows.push({ op: 'add', key: k, row })
      keys.push(inside ?? k)
    })
  }
  const recs: WireRecord[] = new Array(rows.length)
  for (let i = 0; i < rows.length; i++) {
    const d = rows[i] as { key: RowKey; row: unknown }
    recs[i] = order !== null ? { t: 'add', k: d.key, v: d.row, at: i } : { t: 'add', k: d.key, v: d.row }
  }
  return new Commit<T>(true, null, rows, od, firstVersions(n, keys), null, recs)
}

// The first call's object on a family of rows in two levels (data 5, D3):
// one add a row, in the view's order or pair order, each with its
// partition. Its records are T5's (c.recs() at two levels is refused).
function firstOfPairs<T>(n: DataNode<T>): Commit<T> {
  const rows: RowDelta<T>[] = []
  const keys: RowKey[] = []
  eachOut(n, (k, row, p, inside) => {
    rows.push({ op: 'add', key: k, row, partition: p } as RowDelta<T>)
    keys.push(inside as RowKey)
  })
  let od: OrderDelta[] | undefined
  if (n.currentOrder() !== null) {
    od = new Array(rows.length)
    for (let i = 0; i < rows.length; i++) od[i] = { op: 'orderInsert', key: rows[i].key, index: i, partition: (rows[i] as { partition?: string }).partition } as OrderDelta
  }
  return new Commit<T>(true, null, rows, od, firstVersions(n, keys), null, null, true)
}

// The effect entry of a function sink on node n: its first call now (the
// caller attaches through attachSettled, so inside an open batch this runs
// at the batch's commit), then one call a commit that changed n.
export function commitSink<T>(
  n: DataNode<T>,
  e: Outward<T>,
  value: unknown,
  fn: (value: unknown, c: Commit<T>) => void,
): EffectEntry<T> {
  fn(value, firstOf(n, e))
  return {
    wantsOrder: true,
    origin: null,
    apply: (batch: CommitBatch<T>) => fn(value, commitOf(n, batch)),
  }
}

// ── a partition's link (data 5, D3) ─────────────────────────────────────────
//
// A link at a partition of a node of a family of rows in two levels over
// every row is a reader of the partition in the node's path index
// (kernel/paths.ts connectPart). Its c is the commit object above, made of
// its partition's deltas of the node's batch: each delta's row text where
// its key goes and the partition beside it, in pair order (a plain family's
// joined keys compare as their pairs), each with its row's version after
// the commit; c.order is undefined (a partition's value is an object by row
// key). The readers of one partition share one c in a commit (the slot's
// memo, kept only while the partition has more than one reader).

interface PartMemo {
  first: unknown
  last: unknown
  memoFor: unknown
  memo: unknown
}

export function partCommitOf<T>(n: DataNode<T>, part: string, cut: CommitBatch<T>, origin: OriginToken, slot: PartMemo): Commit<T> {
  const shared = slot.first !== slot.last
  if (shared && slot.memoFor === cut) return slot.memo as Commit<T>
  const dom = n.domain as RowDomain
  const rows = cut.rows
  // the deltas as the node made them, keyed inside, in pair order; their
  // row texts are made when c.diff is first read
  let out: readonly RowDelta<T>[]
  let vers: readonly (number | undefined)[]
  if (rows.length === 1) {
    out = rows
    const v = n.versionAt(rows[0].key)
    vers = v === undefined ? NO_VERSION : [v]
  } else {
    const pair = dom.pair as PairKeys
    const ts: { t: string; d: RowDelta<T>; v: number | undefined }[] = new Array(rows.length)
    for (let i = 0; i < rows.length; i++) {
      const d = rows[i]
      ts[i] = { t: pair.orderOf(d.key), d, v: n.versionAt(d.key) }
    }
    ts.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
    const o: RowDelta<T>[] = new Array(ts.length)
    const vs: (number | undefined)[] = new Array(ts.length)
    for (let i = 0; i < ts.length; i++) {
      o[i] = ts[i].d
      vs[i] = ts[i].v
    }
    out = o
    vers = vs
  }
  const c = partCommit(false, origin, out, vers, n, dom, part)
  if (shared) {
    slot.memoFor = cut
    slot.memo = c
  }
  return c
}

// The first call's object of a partition's link: one add a row of the
// partition, in the order given ([key inside, row], the node's order or
// pair order), each with its partition and its version (none on a node
// disposed or cut off: its last state, as a view cut off gives it).
export function partFirstOf<T>(n: DataNode<T>, part: string, rows: readonly (readonly [RowKey, unknown])[]): Commit<T> {
  const dom = n.domain as RowDomain
  const out: RowDelta<T>[] = new Array(rows.length)
  for (let i = 0; i < rows.length; i++) out[i] = { op: 'add', key: rows[i][0], row: rows[i][1] }
  const gone = n.disposed || n.held
  const vers = gone ? rows.map(() => undefined) : firstVersions(n, rows.map((r) => r[0]))
  return partCommit(true, null, out, vers, n, dom, part)
}

// A plain family's row texts are made from its keys alone, so c.diff makes
// them when it is first read; a numbered node's come from the key cache,
// which a later take changes, so they are made now.
function partCommit<T>(
  first: boolean,
  origin: OriginToken | null,
  rows: readonly RowDelta<T>[],
  vers: readonly (number | undefined)[],
  n: DataNode<T>,
  dom: RowDomain,
  part: string,
): Commit<T> {
  if (!n.numbered) return new Commit<T>(first, origin, rows, undefined, vers, null, null, true, dom, part)
  const out: RowDelta<T>[] = new Array(rows.length)
  for (let i = 0; i < rows.length; i++) out[i] = pairDelta(rows[i], dom.textOf(rows[i].key), part)
  return new Commit<T>(first, origin, out, undefined, vers, null, null, true)
}
