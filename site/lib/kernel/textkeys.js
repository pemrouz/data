// kernel/textkeys.ts — where a numbered node's keys become text keys (data 5,
// BACKING.md section 5).
//
// A backed source keys its rows by its backing's row numbers inside, and so
// does every view that keeps its keys (the node's `domain`). A row number
// differs from server to server, so it never leaves data: every key that
// goes out is the row's text key.
//
// - Subscriptions (sink, connect, records, connectPath, wireSink, a DOM list,
//   tap's records) on a numbered node attach to its TextKeys edge: a node
//   made for it on first use and dropped with its last consumer. The edge
//   turns each batch's keys and order into text keys and makes the rows it
//   passes out (a backed source's change record makes its row from the
//   take's bytes when read; the edge reads it while the commit runs, so a
//   consumer that keeps a delta never meets bytes the backing reused). Its
//   first state (clause 7) is the node's, with text keys.
// - Reads (the helpers below) turn keys into text keys as they read and make
//   no listener. A text key coming in goes through the domain's numOfText.
//
// On a node with no domain (every data 4 node) outward() is the node itself
// and the helpers are the plain reads: one branch per subscription or read,
// nothing per delta.

                                                                                                  
import { DataNode,                                                           } from './node.js'
import { runInScope } from './scope.js'

const edges = new WeakMap                              ()

export class TextKeys    extends DataNode    {
                                 

  constructor(parent             ) {
    super(parent.runtime, 'operator', 'textKeys', [parent])
    ;(this                      ).dom = parent.domain             
    this.domain = null // its keys are text keys
  }

  // ── reads: the parent's, with text keys (midBatch-correct as the parent's) ──

  each(fn                               )       {
    const dom = this.dom
    this.parents[0].each((k, row) => fn(dom.textOf(k), row     ))
  }

  snapshot()                 {
    const m = new Map           ()
    this.each((k, row) => m.set(k, row))
    return m
  }

  currentOrder()                           {
    const o = this.parents[0].currentOrder()
    return o === null ? null : textOrder(this.dom, o)
  }

  rowCount()         {
    return this.parents[0].rowCount()
  }

  hasRow(key        )          {
    const n = typeof key === 'string' ? this.dom.numOfText(key) : -1
    return n !== -1 && this.parents[0].hasRow(n)
  }

  rowAt(key        )                {
    const n = typeof key === 'string' ? this.dom.numOfText(key) : -1
    return n === -1 ? undefined : (this.parents[0].rowAt(n)                 )
  }

  // ── the batch, with text keys and made rows ───────────────────────────────

  settle(seq        , origin             )                        {
    const input = this.in0
    if (input === null) return null
    if (this.effects.length === 0 && this.children.length === 0) return null // idle: nothing reads it
    const dom = this.dom
    const rows = input.rows                          
    const out                = new Array(rows.length)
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
    let order                          
    if (input.order !== undefined) {
      order = new Array(input.order.length)
      for (let i = 0; i < input.order.length; i++) {
        const o = input.order[i]
        const key = dom.textOf(o.key)
        order[i] = o.from === undefined ? { op: o.op, key, index: o.index } : { op: o.op, key, index: o.index, from: o.from }
      }
    }
    if (out.length === 0 && order === undefined) return null
    return { seq, origin, rows: out, order, scalar: undefined }
  }

  // Dropped with its last consumer: a subscription's dispose (by hand or by
  // its scope) drops the edge once nothing listens to it.
  connect(entry                )                     {
    const handle = super.connect(entry)
    const inner = handle.dispose
    const self = this
    handle.dispose = function () {
      inner.call(handle)
      self.dropIfIdle()
    }
    if (entry.dead === true) this.dropIfIdle() // made in a scope already ended: disposed at once
    return handle
  }

  dropIfIdle()       {
    if (this.disposed || this.effects.length > 0 || this.children.length > 0) return
    const p = this.parents[0]
    if (edges.get(p) === this) edges.delete(p)
    this.dispose()
  }
}

function textOrder(dom           , o                   )           {
  const out = new Array        (o.length)
  for (let i = 0; i < o.length; i++) out[i] = dom.textOf(o[i])
  return out
}

// The node a subscription attaches to: the node itself when its keys are
// its own, else its TextKeys edge (made on first use, outside any scope:
// the edge belongs to its consumers, not to the scope that happened to make
// it). A consumer that made the edge and then failed before connecting
// calls release().
export function outward   (n             )              {
  if (n.domain === null) return n
  let e = edges.get(n)
  if (e === undefined || e.disposed) {
    e = runInScope(null, () => new TextKeys   (n))
    edges.set(n, e)
  }
  return e
}

export function release(n               )       {
  if (n instanceof TextKeys) n.dropIfIdle()
}

// ── reads with text keys ────────────────────────────────────────────────────

// A key of n as it goes out.
export function keyOut(n               , k        )         {
  const d = n.domain
  return d === null ? k : d.textOf(k)
}

// A key coming in to n: a text key becomes a row number (or -1: no row).
export function keyIn(n               , k        )              {
  const d = n.domain
  if (d === null) return k
  return typeof k === 'string' ? d.numOfText(k) : -1
}

export function eachOut   (n             , fn                               )       {
  const d = n.domain
  if (d === null) n.each(fn)
  else n.each((k, row) => fn(d.textOf(k), row))
}

export function orderOut(n               )                           {
  const o = n.currentOrder()
  const d = n.domain
  return o === null || d === null ? o : textOrder(d, o)
}

// The plain value of a collection node (compat's materialize, with text
// keys): an ordered node's rows in order (no keys show), an unordered
// node's rows as an object by key.
export function materializeOut(n               )          {
  const order = n.currentOrder()
  if (order !== null) {
    const snap = n.snapshot()
    return order.map((k) => snap.get(k))
  }
  const o                          = {}
  eachOut(n, (k, v) => {
    o[String(k)] = v
  })
  return o
}

// The smallest (first) or largest key, as text, of an unordered node with no
// arrival order (a numbered node: its text keys), compared in UTF-16 code
// units as JavaScript's < does (BACKING.md section 5 item 5).
export function edgeKeyOut(n               , first         )                     {
  const text = keyText(n)
  let best                    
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
export function textKeyed                                       (n               , fn   )    {
  const d = n.domain
  if (d === null || typeof fn !== 'function') return fn
  return ((a     , k        ) => fn(a, d.textOf(k)))     
}

export function textKeyed3                                                  (n               , fn   )    {
  const d = n.domain
  if (d === null || typeof fn !== 'function') return fn
  return ((acc     , row     , k        ) => fn(acc, row, d.textOf(k)))     
}

// A key as a value (keys(), to()'s object, a group bucket's member names):
// String(k) on a node with no domain, the text key on a numbered one.
export function keyText(n               )                        {
  const d = n.domain
  return d === null ? String : (k) => d.textOf(k)
}

// The order a node with no arrival order uses instead (BACKING.md section 5
// item 5): its keys as text — a numbered node's text keys, or the own keys
// of a view whose rows came from one (a bucket view over a backed source).
// null: the node has an arrival order (every data 4 node).
export function keyOrderOf(n               )                                 {
  if (!n.noArrival) return null
  const d = n.domain
  return d === null ? String : (k) => d.textOf(k)
}

// Rows in the order of their keys as text (UTF-16 code units, JavaScript's
// <), keyed as they were (a numbered node's stay row numbers).
export function inTextOrder   (text                       , rows                                )                {
  const xs                                   = []
  for (const [k, r] of rows) xs.push({ t: text(k), k, r })
  xs.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
  const out = new Array             (xs.length)
  for (let i = 0; i < xs.length; i++) out[i] = [xs[i].k, xs[i].r]
  return out
}

// compat's materialize, with text keys for a numbered node's snapshot: an
// ordered snapshot's rows in order, else an object by (text) key.
export function plainOf(n               , snap                      , order                          )          {
  if (order) return order.map((k) => snap.get(k))
  const str = keyText(n)
  const o                          = {}
  for (const [k, v] of snap) o[str(k)] = v
  return o
}
