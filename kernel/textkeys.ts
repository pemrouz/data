// kernel/textkeys.ts — where a numbered node's keys become text keys (data 5,
// BACKING.md section 5).
//
// A backed source keys its rows by its backing's row numbers inside, and so
// does every view that keeps its keys (the node's `domain`). A row number
// differs from server to server, so it never leaves data: every key that
// goes out is the row's text key.
//
// - Subscriptions (sink, connect's forms, connectRecords, wireSink, a DOM
//   list) on a numbered node attach to the node
//   itself, as any sink on a plain node does: the same height and the same
//   place among the node's effects, so clause 4's order of effects is the
//   one a plain source gives (BACKING.md section 5 item 1). Each goes
//   through the node's Translator: made with its first such
//   subscription and dropped with its last, it turns each commit's batch
//   into text keys and made rows once, and hands the same translated batch
//   to every subscription of the node. A backed source's change record
//   makes its row from the take's bytes when read; the translator reads it
//   while the commit runs, so a consumer that keeps a delta never meets
//   bytes the backing reused. The translator is not a node: it adds nothing
//   to the node's children and nothing to the runtime's registry. (A path
//   subscription is filed by key in the node's path index instead, which
//   makes the text-keyed delta of each key it holds: kernel/paths.ts.)
//   outward(n) is what a subscription reads its first state from (clause 7:
//   the node's, with text keys) and connects through.
// - Reads (the helpers below) turn keys into text keys as they read and make
//   no listener. A text key coming in goes through the domain's numOfText.
// - One order for every output (BACKING.md section 5 item 6): over a node
//   with no arrival order (every numbered node, and a view whose rows came
//   from one), an ordered view's outputs come in its order and every other
//   output in its keys' text order (UTF-16 code units, JavaScript's <): the
//   reads below, each subscription's first state, and the rows of each
//   commit, which the translator sorts once for all of the node's
//   subscriptions (a view with no arrival order whose keys are its own has
//   a translator too). The order is made where it is given out.
//
// On a node with an arrival order (every data 4 node) outward() is the node
// itself and the helpers are the plain reads: one field check per
// subscription or read, nothing per delta.

import type { CommitBatch, OrderDelta, RowDelta, RowKey } from '../contract/delta.ts'
import type { DataNode, EffectEntry, RowDomain, SubscriptionHandle } from './node.ts'
import { setOwn } from './node.ts'
import type { Runtime } from './runtime.ts'

// What a subscription reads its first state from and connects through: a
// node, or a numbered node's TextView. Every DataNode is one.
export interface Outward<T> {
  readonly kind: 'source' | 'operator' | 'scalar'
  readonly opName: string
  readonly runtime: Runtime
  // (a node of a family of rows in two levels gives each row's partition
  // too, and a node with a key domain its own key inside: eachOut)
  each(fn: (key: RowKey, row: T, partition?: string, inside?: RowKey) => void): void
  snapshot(): Map<RowKey, T>
  currentOrder(): readonly RowKey[] | null
  connect(entry: EffectEntry<T>): SubscriptionHandle
}

// A node with no arrival order as its subscriptions see it: its reads with
// text keys in one order, and connect() through its translator. Keeps
// nothing of its own.
class TextView<T> implements Outward<T> {
  readonly node: DataNode<T>
  constructor(node: DataNode<T>) {
    this.node = node
  }
  get kind(): 'source' | 'operator' | 'scalar' {
    return this.node.kind
  }
  get opName(): string {
    return this.node.opName
  }
  get runtime(): Runtime {
    return this.node.runtime
  }
  each(fn: (key: RowKey, row: T, partition?: string, inside?: RowKey) => void): void {
    eachOut(this.node, fn)
  }
  snapshot(): Map<RowKey, T> {
    const m = new Map<RowKey, T>()
    eachOut(this.node, (k, row) => m.set(k, row))
    return m
  }
  currentOrder(): readonly RowKey[] | null {
    return orderOut(this.node)
  }
  connect(entry: EffectEntry<T>): SubscriptionHandle {
    return connectTranslated(this.node, entry)
  }
}

// One per node with no arrival order with subscriptions: the batch of the
// commit in flight, translated once and handed to every subscription of the
// node: text keys and made rows (a numbered node's), its rows in text-key
// order (stable: a key's deltas keep their order), its order deltas as they
// came. The translated batch is kept by the node's own batch object, weakly:
// every subscription of the node is given that one object in a commit, and
// the runtime lets go of it when the commit ends, so the translator holds no
// batch, and no row made for one, after its commit.
const translators = new WeakMap<DataNode<any>, Translator<any>>()

class Translator<T> {
  readonly node: DataNode<T>
  readonly dom: RowDomain | null // null: a view whose keys are its own
  users = 0
  // each batch translated. A translation that meets a backed source's fault
  // (BACKING.md section 4: bytes the decoder refuses, a key the backing
  // fails to give) throws it, and keeps nothing: the runtime makes each
  // numbered node's batch here before any effect of the commit runs
  // (translateEarly), and once the source has broken no effect of its
  // family runs in that commit.
  private readonly done = new WeakMap<CommitBatch<T>, CommitBatch<T>>()

  constructor(node: DataNode<T>) {
    this.node = node
    this.dom = node.domain
  }

  // A node with one subscription, not numbered (no early pass), is handed
  // each batch once: its batch is made and kept by nothing.
  translate(input: CommitBatch<T>): CommitBatch<T> {
    if (this.users === 1 && !this.node.numbered) return this.made(input, false)
    const hit = this.done.get(input)
    return hit !== undefined ? hit : this.made(input, true)
  }

  private made(input: CommitBatch<T>, keep: boolean): CommitBatch<T> {
    const dom = this.dom
    const rows = input.rows as readonly RowDelta<T>[]
    const out: RowDelta<T>[] = new Array(rows.length)
    if (dom === null) {
      for (let i = 0; i < rows.length; i++) out[i] = rows[i]
      if (out.length > 1) out.sort((a, b) => cmpText(String(a.key), String(b.key)))
    } else if (dom.pair !== undefined) {
      // data 5, D3: a family of rows in two levels: each delta's row text
      // where its key goes, its partition beside it, in pair order
      // (a node inside one partition, a partition node among them, knows
      // its partition; a one-row batch needs no sort)
      const pair = dom.pair
      const inPart = this.node.inPart
      if (rows.length === 1) out[0] = pairDelta(rows[0], dom.textOf(rows[0].key), inPart ?? pair.partOf(rows[0].key))
      else {
        const ts: { t: string; d: RowDelta<T> }[] = new Array(rows.length)
        for (let i = 0; i < rows.length; i++) {
          const d = rows[i]
          ts[i] = { t: pair.orderOf(d.key), d: pairDelta(d, dom.textOf(d.key), inPart ?? pair.partOf(d.key)) }
        }
        ts.sort((a, b) => cmpText(a.t, b.t))
        for (let i = 0; i < ts.length; i++) out[i] = ts[i].d
      }
    } else {
      const ts: { t: string; d: RowDelta<T> }[] = new Array(rows.length)
      for (let i = 0; i < rows.length; i++) {
        const d = rows[i]
        const key = dom.textOf(d.key)
        ts[i] = {
          t: key,
          d:
            d.op === 'add'
              ? { op: 'add', key, row: d.row }
              : d.op === 'remove'
                ? { op: 'remove', key, prev: d.prev }
                : d.deleted === true
                  ? { op: 'update', key, row: d.row, prev: d.prev, path: d.path, deleted: true }
                  : { op: 'update', key, row: d.row, prev: d.prev, path: d.path },
        }
      }
      if (ts.length > 1) ts.sort((a, b) => cmpText(a.t, b.t))
      for (let i = 0; i < ts.length; i++) out[i] = ts[i].d
    }
    let order: OrderDelta[] | undefined
    if (dom === null) order = input.order as OrderDelta[] | undefined
    else if (input.order !== undefined) {
      const pair = dom.pair
      order = new Array(input.order.length)
      for (let i = 0; i < input.order.length; i++) {
        const o = input.order[i]
        const key = dom.textOf(o.key)
        if (pair !== undefined) {
          const partition = pair.partOf(o.key)
          order[i] = (o.from === undefined
            ? { op: o.op, key, index: o.index, partition }
            : { op: o.op, key, index: o.index, from: o.from, partition }) as unknown as OrderDelta
        } else order[i] = o.from === undefined ? { op: o.op, key, index: o.index } : { op: o.op, key, index: o.index, from: o.from }
      }
    }
    const batch: CommitBatch<T> = { seq: input.seq, origin: input.origin, rows: out, order, scalar: undefined }
    if (keep) this.done.set(input, batch)
    return batch
  }

  leave(): void {
    if (--this.users > 0) return
    if (translators.get(this.node) === this) translators.delete(this.node)
  }
}

// A family's delta as its subscriptions get it: the row's text where its key
// goes, its partition beside it.
export function pairDelta<T>(d: RowDelta<T>, key: string, partition: string): RowDelta<T> {
  return (d.op === 'add'
    ? { op: 'add', key, row: d.row, partition }
    : d.op === 'remove'
      ? { op: 'remove', key, prev: d.prev, partition }
      : d.deleted === true
        ? { op: 'update', key, row: d.row, prev: d.prev, path: d.path, deleted: true, partition }
        : { op: 'update', key, row: d.row, prev: d.prev, path: d.path, partition }) as unknown as RowDelta<T>
}

// A subscription on numbered node n: the entry is attached to n itself, its
// batches translated by n's translator. Disposing it (by hand, or by the
// scope it was made in) leaves the translator; the last to leave drops it.
function connectTranslated<T>(n: DataNode<T>, entry: EffectEntry<T>): SubscriptionHandle {
  let made = translators.get(n) as Translator<T> | undefined
  if (made === undefined) {
    made = new Translator<T>(n)
    translators.set(n, made)
  }
  const tr = made
  tr.users++
  const wrapped: EffectEntry<T> = {
    wantsOrder: entry.wantsOrder,
    origin: entry.origin,
    apply: (b) => entry.apply(tr.translate(b)),
  }
  let handle: SubscriptionHandle
  try {
    handle = n.connect(wrapped)
  } catch (e) {
    tr.leave()
    throw e
  }
  let left = false
  const inner = handle.dispose
  handle.dispose = function () {
    inner.call(handle)
    if (!left) {
      left = true
      tr.leave()
    }
  }
  // made in a scope already ended: the scope disposed it at once
  if (wrapped.dead === true && !left) {
    left = true
    tr.leave()
  }
  return handle
}

// What a subscription on n reads and connects through: n itself when it has
// an arrival order (every data 4 node), else a TextView of it. (A numbered
// node never has one, so the one check covers both.)
export function outward<T>(n: DataNode<T>): Outward<T> {
  return n.noArrival ? new TextView<T>(n) : n
}

// A commit's batch of numbered node n, made for its subscriptions before
// any effect of the commit runs (Runtime.commitOnce): a backed source's
// fault met in its rows or keys is thrown here, before any sink is told
// part of the change (BACKING.md section 4). Kept, so each subscription is
// then handed the same batch.
export function translateEarly(n: DataNode<any>, b: CommitBatch<any>): void {
  const tr = translators.get(n)
  if (tr !== undefined) tr.translate(b)
}

// The translator of a numbered node, while it has subscriptions (for tests:
// how many it serves).
export function translatorOf(n: DataNode<any>): { readonly users: number } | undefined {
  return translators.get(n)
}

function textOrder(dom: RowDomain, o: readonly RowKey[]): RowKey[] {
  const out = new Array<RowKey>(o.length)
  for (let i = 0; i < o.length; i++) out[i] = dom.textOf(o[i])
  return out
}

// ── reads with text keys ────────────────────────────────────────────────────

// Whether a view with no arrival order can be read: not if its source is
// broken, or a backed source's fault spoiled it (it throws, naming the
// fault: BACKING.md section 4, DataNode.spoiledBy), nor if it, or
// a view it reads from, was disposed (section 5 item 2: its row numbers
// would be turned into text through the live key cache, and a place given
// to another key since would show the old row under the new key). The
// views it reads from are listed once, when it is made (DataNode.ups): a
// read checks each, and walks nothing.
export function readable(n: DataNode<any>): void {
  if (n.domain !== null) n.domain.assertUsable()
  if (n.spoiledBy !== null) n.spoiledBy.assertUsable()
  if (!n.numbered) return // a plain family of rows in two levels reads as a plain source's (clause 2b)
  if (n.disposed) throw disposedRead('the view itself')
  const ups = n.ups
  for (let i = 0; i < ups.length; i++)
    if (ups[i].disposed) throw disposedRead(`the ${ups[i].opName} view it reads from`)
}

function disposedRead(which: string): Error {
  return new Error(
    `data: a read of a view over a backed source that was disposed (${which}): a backing may have given its row numbers to other keys since; make the view again`,
  )
}

// A key of n as it goes out.
export function keyOut(n: DataNode<any>, k: RowKey): RowKey {
  const d = n.domain
  if (d === null) return k
  readable(n)
  return d.textOf(k)
}

// A key coming in to n: a text key becomes a row number (or -1: no row).
export function keyIn(n: DataNode<any>, k: RowKey): RowKey | -1 {
  const d = n.domain
  if (d === null) return k
  if (typeof k !== 'string') return -1
  // data 5, D3: a row text names a row of a family only inside one
  // partition: joined with it
  if (d.pair !== undefined) return n.inPart === null ? -1 : d.pair.keyOf(n.inPart, k)
  return d.numOfText(k)
}

// Every row of n, keys as they go out: in n's order when it has one, else in
// arrival order (data 4) or, with no arrival order, text-key order. A row of
// a node with a key domain comes with its key inside too, last.
export function eachOut<T>(n: DataNode<T>, fn: (key: RowKey, row: T, partition?: string, inside?: RowKey) => void): void {
  if (!n.noArrival) {
    n.each(fn)
    return
  }
  readable(n) // a broken source's views, or a disposed view, give no rows
  const d = n.domain
  const order = n.currentOrder()
  const pair = d?.pair
  if (pair !== undefined) {
    // data 5, D3: a family of rows in two levels: the row's text, then its
    // partition, in its order or pair order
    const dom = d as RowDomain
    if (order !== null) {
      const snap = n.snapshot()
      for (let i = 0; i < order.length; i++) fn(dom.textOf(order[i]), snap.get(order[i]) as T, pair.partOf(order[i]), order[i])
      return
    }
    const ps: { t: string; k: RowKey; r: T }[] = []
    n.each((k, r) => ps.push({ t: pair.orderOf(k), k, r }))
    ps.sort((a, b) => cmpText(a.t, b.t))
    for (let i = 0; i < ps.length; i++) fn(dom.textOf(ps[i].k), ps[i].r, pair.partOf(ps[i].k), ps[i].k)
    return
  }
  if (order !== null) {
    // its order (a mirror's own rows may sit in another)
    const snap = n.snapshot()
    for (let i = 0; i < order.length; i++) fn(d === null ? order[i] : d.textOf(order[i]), snap.get(order[i]) as T, undefined, order[i])
    return
  }
  const xs: { t: string; k: RowKey; r: T }[] = []
  if (d === null) n.each((k, r) => xs.push({ t: String(k), k, r }))
  else
    n.each((k, r) => {
      const t = d.textOf(k)
      xs.push({ t, k, r })
    })
  xs.sort((a, b) => cmpText(a.t, b.t))
  for (let i = 0; i < xs.length; i++) fn(d === null ? xs[i].k : xs[i].t, xs[i].r, undefined, xs[i].k)
}

// Two text keys in UTF-16 code units, as JavaScript's < does.
function cmpText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function orderOut(n: DataNode<any>): readonly RowKey[] | null {
  readable(n)
  const d = n.domain
  const o = n.currentOrder()
  return o === null || d === null ? o : textOrder(d, o)
}

// The plain value of a collection node (compat's materialize, with text
// keys): an ordered node's rows in order (no keys show), an unordered
// node's rows as an object by key, filled as eachOut gives them.
export function materializeOut(n: DataNode<any>): unknown {
  readable(n)
  const order = n.currentOrder()
  if (order !== null) {
    const snap = n.snapshot()
    return order.map((k) => snap.get(k))
  }
  const o: Record<string, unknown> = {}
  // data 5, D3: over every row of a family of rows in two levels, the
  // value nests, { [p]: { [r]: row } }; inside one partition it is flat
  if (n.domain?.pair !== undefined && n.inPart === null) {
    eachOut(n, (k, v, p) => {
      const at = p as string
      let inner = Object.hasOwn(o, at) ? (o[at] as Record<string, unknown>) : undefined
      if (inner === undefined) setOwn(o, at, (inner = {}))
      setOwn(inner, String(k), v)
    })
    return o
  }
  eachOut(n, (k, v) => setOwn(o, String(k), v)) // a row keyed __proto__ is a field
  return o
}

// The smallest (first) or largest key, as text, of an unordered node with no
// arrival order (a numbered node: its text keys), compared in UTF-16 code
// units as JavaScript's < does (BACKING.md section 5 item 5).
export function edgeKeyOut(n: DataNode<any>, first: boolean): string | undefined {
  readable(n)
  const text = keyText(n)
  let best: string | undefined
  n.each((k) => {
    const t = text(k)
    if (best === undefined || (first ? t < best : t > best)) best = t
  })
  return best
}

// ── user functions and keys-as-values ───────────────────────────────────────

// Every user function is given text keys: on a numbered node, fn wrapped to
// turn its key argument into text (made once, when the view is made); on any
// other node, fn itself.
// (data 5, D3: on a family of rows in two levels the partition comes after
// the key, P2 (A): filter((row, key, partition) => …))
export function textKeyed<R, F extends (a: any, k: RowKey) => R>(n: DataNode<any>, fn: F): F {
  const d = n.domain
  if (d === null || typeof fn !== 'function') return fn
  const pair = d.pair
  if (pair !== undefined) return ((a: any, k: RowKey) => (fn as any)(a, d.textOf(k), pair.partOf(k))) as F
  return ((a: any, k: RowKey) => fn(a, d.textOf(k))) as F
}

export function textKeyed3<F extends (acc: any, row: any, k: RowKey) => any>(n: DataNode<any>, fn: F): F {
  const d = n.domain
  if (d === null || typeof fn !== 'function') return fn
  const pair = d.pair
  if (pair !== undefined) return ((acc: any, row: any, k: RowKey) => (fn as any)(acc, row, d.textOf(k), pair.partOf(k))) as F
  return ((acc: any, row: any, k: RowKey) => fn(acc, row, d.textOf(k))) as F
}

// A key as a value (keys(), to()'s object, a group bucket's member names):
// String(k) on a node with no domain, the text key on a numbered one.
export function keyText(n: DataNode<any>): (k: RowKey) => string {
  const d = n.domain
  return d === null ? String : (k) => d.textOf(k)
}

// The order a node with no arrival order uses instead (BACKING.md section 5
// item 5): its keys as text — a numbered node's text keys, or the own keys
// of a view whose rows came from one (a bucket view over a backed source).
// null: the node has an arrival order (every data 4 node).
export function keyOrderOf(n: DataNode<any>): ((k: RowKey) => string) | null {
  if (!n.noArrival) return null
  const d = n.domain
  if (d === null) return String
  // data 5, D3: pair order, partition then row (a plain family's joined key)
  const pair = d.pair
  if (pair !== undefined) return (k) => pair.orderOf(k)
  return (k) => d.textOf(k)
}

// Rows in the order of their keys as text (UTF-16 code units, JavaScript's
// <), keyed as they were (a numbered node's stay row numbers).
export function inTextOrder<T>(text: (k: RowKey) => string, rows: Iterable<readonly [RowKey, T]>): [RowKey, T][] {
  const xs: { t: string; k: RowKey; r: T }[] = []
  for (const [k, r] of rows) xs.push({ t: text(k), k, r })
  xs.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
  const out = new Array<[RowKey, T]>(xs.length)
  for (let i = 0; i < xs.length; i++) out[i] = [xs[i].k, xs[i].r]
  return out
}

// compat's materialize, with text keys for a numbered node's snapshot: an
// ordered snapshot's rows in order, else an object by (text) key, filled in
// text-key order when n has no arrival order.
export function plainOf(n: DataNode<any>, snap: Map<RowKey, unknown>, order: readonly RowKey[] | null): unknown {
  if (order) return order.map((k) => snap.get(k))
  const str = keyText(n)
  const o: Record<string, unknown> = {}
  // data 5, D3: over every row of a family of rows in two levels, nested
  const pair = n.domain?.pair
  if (pair !== undefined) {
    for (const [k, v] of inTextOrder((k) => pair.orderOf(k), snap)) {
      if (n.inPart !== null) {
        setOwn(o, str(k), v)
        continue
      }
      const p = pair.partOf(k)
      let inner = Object.hasOwn(o, p) ? (o[p] as Record<string, unknown>) : undefined
      if (inner === undefined) setOwn(o, p, (inner = {}))
      setOwn(inner, str(k), v)
    }
    return o
  }
  for (const [k, v] of n.noArrival ? inTextOrder(str, snap) : snap) setOwn(o, str(k), v)
  return o
}
