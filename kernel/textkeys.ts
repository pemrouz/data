// kernel/textkeys.ts — where a numbered node's keys become text keys (data 5,
// BACKING.md section 5).
//
// A backed source keys its rows by its backing's row numbers inside, and so
// does every view that keeps its keys (the node's `domain`). A row number
// differs from server to server, so it never leaves data: every key that
// goes out is the row's text key.
//
// - Subscriptions (sink, connect's record forms, connectRecords,
//   connectPath, wireSink, a DOM list, tap's records) on a numbered node
//   attach to the node itself, as any sink on a plain node does: the same
//   height and the same place among the node's effects, so clause 4's order
//   of effects is the one a plain source gives (BACKING.md section 5 item
//   1). Each goes through the node's Translator: made with its first such
//   subscription and dropped with its last, it turns each commit's batch
//   into text keys and made rows once, and hands the same translated batch
//   to every subscription of the node. A backed source's change record
//   makes its row from the take's bytes when read; the translator reads it
//   while the commit runs, so a consumer that keeps a delta never meets
//   bytes the backing reused. The translator is not a node: it adds nothing
//   to the node's children and nothing to the runtime's registry.
//   outward(n) is what a subscription reads its first state from (clause 7:
//   the node's, with text keys) and connects through.
// - Reads (the helpers below) turn keys into text keys as they read and make
//   no listener. A text key coming in goes through the domain's numOfText.
//
// On a node with no domain (every data 4 node) outward() is the node itself
// and the helpers are the plain reads: one branch per subscription or read,
// nothing per delta.

import type { CommitBatch, OrderDelta, RowDelta, RowKey } from '../contract/delta.ts'
import type { DataNode, EffectEntry, RowDomain, SubscriptionHandle } from './node.ts'
import type { Runtime } from './runtime.ts'

// What a subscription reads its first state from and connects through: a
// node, or a numbered node's TextView. Every DataNode is one.
export interface Outward<T> {
  readonly kind: 'source' | 'operator' | 'scalar'
  readonly opName: string
  readonly runtime: Runtime
  each(fn: (key: RowKey, row: T) => void): void
  snapshot(): Map<RowKey, T>
  currentOrder(): readonly RowKey[] | null
  connect(entry: EffectEntry<T>): SubscriptionHandle
}

// A numbered node as its subscriptions see it: its reads with text keys,
// and connect() through its translator. Keeps nothing of its own.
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
  each(fn: (key: RowKey, row: T) => void): void {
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

// One per numbered node with subscriptions: the batch of the commit in
// flight, translated once (keyed by its seq: a node gives one batch a
// commit) and handed to every subscription of the node.
const translators = new WeakMap<DataNode<any>, Translator<any>>()

class Translator<T> {
  readonly node: DataNode<T>
  readonly dom: RowDomain
  users = 0
  private seq = 0 // a commit's seq is 1 or more
  private out: CommitBatch<T> | null = null

  constructor(node: DataNode<T>) {
    this.node = node
    this.dom = node.domain as RowDomain
  }

  translate(input: CommitBatch<T>): CommitBatch<T> {
    if (input.seq === this.seq && this.out !== null) return this.out
    const dom = this.dom
    const rows = input.rows as readonly RowDelta<T>[]
    const out: RowDelta<T>[] = new Array(rows.length)
    for (let i = 0; i < rows.length; i++) {
      const d = rows[i]
      const key = dom.textOf(d.key)
      out[i] =
        d.op === 'add'
          ? { op: 'add', key, row: d.row }
          : d.op === 'remove'
            ? { op: 'remove', key, prev: d.prev }
            : d.deleted === true
              ? { op: 'update', key, row: d.row, prev: d.prev, path: d.path, deleted: true }
              : { op: 'update', key, row: d.row, prev: d.prev, path: d.path }
    }
    let order: OrderDelta[] | undefined
    if (input.order !== undefined) {
      order = new Array(input.order.length)
      for (let i = 0; i < input.order.length; i++) {
        const o = input.order[i]
        const key = dom.textOf(o.key)
        order[i] = o.from === undefined ? { op: o.op, key, index: o.index } : { op: o.op, key, index: o.index, from: o.from }
      }
    }
    const batch: CommitBatch<T> = { seq: input.seq, origin: input.origin, rows: out, order, scalar: undefined }
    this.seq = input.seq
    this.out = batch
    return batch
  }

  leave(): void {
    if (--this.users > 0) return
    this.out = null
    if (translators.get(this.node) === this) translators.delete(this.node)
  }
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

// What a subscription on n reads and connects through: n itself when its
// keys are its own, else a TextView of it.
export function outward<T>(n: DataNode<T>): Outward<T> {
  return n.domain === null ? n : new TextView<T>(n)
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

// A key of n as it goes out.
export function keyOut(n: DataNode<any>, k: RowKey): RowKey {
  const d = n.domain
  return d === null ? k : d.textOf(k)
}

// A key coming in to n: a text key becomes a row number (or -1: no row).
export function keyIn(n: DataNode<any>, k: RowKey): RowKey | -1 {
  const d = n.domain
  if (d === null) return k
  return typeof k === 'string' ? d.numOfText(k) : -1
}

export function eachOut<T>(n: DataNode<T>, fn: (key: RowKey, row: T) => void): void {
  const d = n.domain
  if (d === null) n.each(fn)
  else n.each((k, row) => fn(d.textOf(k), row))
}

export function orderOut(n: DataNode<any>): readonly RowKey[] | null {
  const o = n.currentOrder()
  const d = n.domain
  return o === null || d === null ? o : textOrder(d, o)
}

// The plain value of a collection node (compat's materialize, with text
// keys): an ordered node's rows in order (no keys show), an unordered
// node's rows as an object by key.
export function materializeOut(n: DataNode<any>): unknown {
  const order = n.currentOrder()
  if (order !== null) {
    const snap = n.snapshot()
    return order.map((k) => snap.get(k))
  }
  const o: Record<string, unknown> = {}
  eachOut(n, (k, v) => {
    o[String(k)] = v
  })
  return o
}

// The smallest (first) or largest key, as text, of an unordered node with no
// arrival order (a numbered node: its text keys), compared in UTF-16 code
// units as JavaScript's < does (BACKING.md section 5 item 5).
export function edgeKeyOut(n: DataNode<any>, first: boolean): string | undefined {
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
export function textKeyed<R, F extends (a: any, k: RowKey) => R>(n: DataNode<any>, fn: F): F {
  const d = n.domain
  if (d === null || typeof fn !== 'function') return fn
  return ((a: any, k: RowKey) => fn(a, d.textOf(k))) as F
}

export function textKeyed3<F extends (acc: any, row: any, k: RowKey) => any>(n: DataNode<any>, fn: F): F {
  const d = n.domain
  if (d === null || typeof fn !== 'function') return fn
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
  return d === null ? String : (k) => d.textOf(k)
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
// ordered snapshot's rows in order, else an object by (text) key.
export function plainOf(n: DataNode<any>, snap: Map<RowKey, unknown>, order: readonly RowKey[] | null): unknown {
  if (order) return order.map((k) => snap.get(k))
  const str = keyText(n)
  const o: Record<string, unknown> = {}
  for (const [k, v] of snap) o[str(k)] = v
  return o
}
