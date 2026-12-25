// ops/rowops.ts — row operators: filter, map, and the compare family
// (gt/lt/gte/lte). The v2 RowOperator's process-returns-value insight, ported:
// a subclass supplies one pure per-row function; the base derives membership
// classification from the closed algebra — no verb × source-shape matrix, no
// shift/hole bookkeeping (those concepts no longer exist).

import type { CommitBatch, OriginToken, RowDelta, RowKey } from '../contract/delta.ts'
import { DataNode, NONE, isBackingFault } from '../kernel/node.ts'
import { textKeyed } from '../kernel/textkeys.ts'
import type { Runtime } from '../kernel/runtime.ts'
import { defineOperator } from './registry.ts'

// ── filter ───────────────────────────────────────────────────────────────────

export class FilterNode<T> extends DataNode<T> {
  declare pred: (row: T, key: RowKey) => boolean
  declare view: Map<RowKey, T> // materialized, updated at settle

  constructor(
    runtime: Runtime,
    parent: DataNode<T>,
    pred: (row: T, key: RowKey) => boolean,
    name = 'filter',
    extraParents: readonly DataNode<any>[] = [], // W10: rescope deps ride as real parents
  ) {
    super(runtime, 'operator', name, [parent, ...extraParents])
    this.pred = pred
    this.view = new Map()
    parent.each((k, row) => { if (pred(row, k)) this.view.set(k, row) })
  }

  snapshot(): Map<RowKey, T> {
    if (this.pulls) {
      // A row the predicate throws on is left out here too, as settle leaves
      // it out — and settle is what reports it, when the batch commits. A
      // backed source's fault met inside it (BACKING.md section 4) is not
      // the predicate's: this is a read, not a commit (no commit runs while
      // a batch is open), and a read that meets the fault throws it.
      const m = new Map<RowKey, T>()
      this.parents[0].each((k, row) => {
        try {
          if (this.pred(row as T, k)) m.set(k, row as T)
        } catch (e) {
          if (isBackingFault(e)) throw e
        }
      })
      return m
    }
    return new Map(this.view)
  }

  each(fn: (key: RowKey, row: T) => void): void {
    if (this.pulls) return super.each(fn)
    for (const [k, v] of this.view) fn(k, v)
  }

  rowCount(): number {
    if (this.pulls) return super.rowCount()
    return this.view.size
  }

  hasRow(key: RowKey): boolean {
    if (this.pulls) return super.hasRow(key)
    return this.view.has(key)
  }

  rowAt(key: RowKey): T | undefined {
    if (this.pulls) return super.rowAt(key)
    return this.view.get(key)
  }

  // Its row at its last commit (DataNode.lastRow), in one lookup: read
  // only inside Runtime.lastReads, where it never pulls, so its own rows
  // are that state (a batch it gave in the commit in flight is undone
  // around this read: kernel/node.ts rowThen).
  lastRow(key: RowKey): unknown {
    const v = this.view
    const r = v.get(key)
    return r !== undefined || v.has(key) ? r : NONE
  }

  settle(seq: number, origin: OriginToken): CommitBatch<T> | null {
    const input = this.in0
    if (input === null) return null
    const out: RowDelta<T>[] = []
    this.applySrcBatch(input, out)
    return out.length ? { seq, origin, rows: out, order: undefined, scalar: undefined } : null
  }

  // The predicate as settle runs it (SCHEDULE clause 4, VERSION 5): a row it
  // throws on is left OUT of the view — exactly as if it returned false, so
  // the view and everything downstream stay consistent — and the runtime
  // names it in the flush's AggregateError. The next change to that row asks
  // again. Construction still calls pred bare: a view built over a row its
  // predicate throws on fails to build, loudly.
  protected keep(row: T, key: RowKey): boolean {
    try {
      return this.pred(row, key)
    } catch (e) {
      this.runtime.rowThrew(this, key, e)
      return false
    }
  }

  protected applySrcBatch(input: CommitBatch<any>, out: RowDelta<T>[]): void {
    for (const d of input.rows as readonly RowDelta<T>[]) {
      switch (d.op) {
        case 'add':
          if (this.keep(d.row, d.key)) {
            this.view.set(d.key, d.row)
            out.push(d)
          }
          break
        case 'remove':
          if (this.view.has(d.key)) {
            this.view.delete(d.key)
            out.push(d)
          }
          break
        case 'update': {
          const was = this.view.has(d.key)
          const now = this.keep(d.row, d.key)
          if (was && now) {
            this.view.set(d.key, d.row)
            out.push(d)
          } else if (was && !now) {
            this.view.delete(d.key)
            out.push({ op: 'remove', key: d.key, prev: d.prev })
          } else if (!was && now) {
            this.view.set(d.key, d.row)
            out.push({ op: 'add', key: d.key, row: d.row })
          }
          break
        }
      }
    }
  }
}

// ── the re-scopable filter (W10) ─────────────────────────────────────────────
//
// filter(fn, dep): dep is a REAL second parent whose commits re-evaluate the
// predicate over every source row — the answer to predicates over EXTERNAL
// state (fero's owner-scoping: filter((_, k) => owner(k) === me) where owner
// reads the ring; dep = the ring-epoch view). This EXTENDS the deliberate
// function-slot exclusion in ops/reactive.ts rather than reversing it: "an
// operator reacts only to args it explicitly subscribes to" — dep IS the
// explicit subscription; the closure alone still never re-runs.
//
// Emission: source-only commits take FilterNode's per-delta path unchanged.
// Any commit where dep fired takes ONE full-diff sweep (removals via
// hasRow, membership/row changes via each) — a single pass emits ≤1 delta
// per key by construction (clause 8), costs O(N) predicate calls, and emits
// O(moved) deltas. That replaces v2/v3's only alternative — transient
// teardown + rebuild of the whole chain (the ~2× setup-class cost fero paid
// per ring rebind, times every downstream operator's reconstruction).

export class RescopeFilterNode<T> extends FilterNode<T> {
  constructor(runtime: Runtime, parent: DataNode<T>, pred: (row: T, key: RowKey) => boolean, dep: DataNode<any>) {
    super(runtime, parent, pred, 'filter(rescope)', [dep])
  }

  settle(seq: number, origin: OriginToken): CommitBatch<T> | null {
    // Identify which parents contributed this commit (src is parents[0]).
    const src = this.parents[0]
    let srcBatch: CommitBatch<any> | null = null
    let depFired = false
    if (this.in0 !== null) {
      if (this.inFrom0 === src) srcBatch = this.in0
      else depFired = true
    }
    if (this.inMore !== null) {
      for (const m of this.inMore) {
        if (m.from === src) srcBatch = m.batch
        else depFired = true
      }
    }
    const out: RowDelta<T>[] = []
    if (!depFired) {
      if (srcBatch === null) return null
      this.applySrcBatch(srcBatch, out)
      return out.length ? { seq, origin, rows: out, order: undefined, scalar: undefined } : null
    }
    // dep fired (possibly alongside a src batch): ONE full-diff sweep against
    // the settled parent (height order guarantees it settled first), so a
    // row touched by both inputs still yields exactly one delta.
    for (const [k, old] of [...this.view]) {
      if (!src.hasRow(k)) {
        this.view.delete(k)
        out.push({ op: 'remove', key: k, prev: old })
      }
    }
    src.each((k, row) => {
      const was = this.view.has(k)
      const old = this.view.get(k)
      const now = this.keep(row, k)
      if (was && !now) {
        this.view.delete(k)
        out.push({ op: 'remove', key: k, prev: old as T })
      } else if (!was && now) {
        this.view.set(k, row)
        out.push({ op: 'add', key: k, row })
      } else if (was && now && !Object.is(old, row)) {
        this.view.set(k, row)
        out.push({ op: 'update', key: k, row, prev: old as T, path: [] })
      }
    })
    return out.length ? { seq, origin, rows: out, order: undefined, scalar: undefined } : null
  }
}

export function rescopeFilter<T>(
  src: DataNode<T>,
  pred: (row: T, key: RowKey) => boolean,
  dep: DataNode<any>,
): RescopeFilterNode<T> {
  if (!(dep instanceof DataNode))
    throw new Error('data: filter(fn, dep) — dep must be a view/scalar node or a view\'s root lens (the explicit re-scope subscription)')
  return new RescopeFilterNode(src.runtime, src, textKeyed(src, pred), dep) // text keys to the user's fn
}

// ── map ──────────────────────────────────────────────────────────────────────

export class MapNode<T, Out> extends DataNode<Out> {
  declare fn: (row: T, key: RowKey) => Out
  declare view: Map<RowKey, Out> // materialized mapped rows (supplies prev)

  constructor(runtime: Runtime, parent: DataNode<T>, fn: (row: T, key: RowKey) => Out) {
    super(runtime, 'operator', 'map', [parent])
    this.fn = fn
    this.view = new Map()
    parent.each((k, row) => this.view.set(k, fn(row, k)))
  }

  snapshot(): Map<RowKey, Out> {
    if (this.pulls) {
      // A row fn throws on is left out, as settle leaves it out (and reports
      // it); a backed source's fault met inside fn is thrown (as above).
      const m = new Map<RowKey, Out>()
      this.parents[0].each((k, row) => {
        try {
          m.set(k, this.fn(row as T, k))
        } catch (e) {
          if (isBackingFault(e)) throw e
        }
      })
      return m
    }
    return new Map(this.view)
  }

  each(fn: (key: RowKey, row: Out) => void): void {
    if (this.pulls) return super.each(fn)
    for (const [k, v] of this.view) fn(k, v)
  }

  rowCount(): number {
    if (this.pulls) return super.rowCount()
    return this.view.size
  }

  hasRow(key: RowKey): boolean {
    if (this.pulls) return super.hasRow(key)
    return this.view.has(key)
  }

  rowAt(key: RowKey): Out | undefined {
    if (this.pulls) return super.rowAt(key)
    return this.view.get(key)
  }

  // A row fn throws on is left OUT of the view (SCHEDULE clause 4, VERSION 5)
  // and named in the flush's AggregateError; the next change to that row maps
  // it again. So the view is the parent's rows minus the ones fn throws on: a
  // remove of a left-out row is a no-op, an update of one is an add. (The
  // `prev === undefined` guards keep the membership probe off the hot path —
  // a mapped value may legitimately BE undefined.)
  settle(seq: number, origin: OriginToken): CommitBatch<Out> | null {
    const input = this.in0
    if (input === null) return null
    const out: RowDelta<Out>[] = []
    const view = this.view
    for (const d of input.rows as readonly RowDelta<T>[]) {
      switch (d.op) {
        case 'add': {
          let mapped: Out
          try {
            mapped = this.fn(d.row, d.key)
          } catch (e) {
            this.runtime.rowThrew(this, d.key, e)
            break
          }
          view.set(d.key, mapped)
          out.push({ op: 'add', key: d.key, row: mapped })
          break
        }
        case 'remove': {
          const prev = view.get(d.key) as Out
          if (prev === undefined && !view.has(d.key)) break // left out
          view.delete(d.key)
          out.push({ op: 'remove', key: d.key, prev })
          break
        }
        case 'update': {
          const prev = view.get(d.key) as Out
          const had = prev !== undefined || view.has(d.key)
          let next: Out
          try {
            next = this.fn(d.row, d.key)
          } catch (e) {
            this.runtime.rowThrew(this, d.key, e)
            if (had) {
              view.delete(d.key)
              out.push({ op: 'remove', key: d.key, prev })
            }
            break
          }
          if (!had) {
            view.set(d.key, next)
            out.push({ op: 'add', key: d.key, row: next })
            break
          }
          if (Object.is(prev, next)) break // equality cut-off
          view.set(d.key, next)
          out.push({ op: 'update', key: d.key, row: next, prev, path: [] })
          break
        }
      }
    }
    return out.length ? { seq, origin, rows: out, order: undefined, scalar: undefined } : null
  }
}

// ── factories + registry entries ─────────────────────────────────────────────

export function filter<T>(src: DataNode<T>, pred: (row: T, key: RowKey) => boolean): FilterNode<T> {
  // Fail fast at construction, not on the first write: v2's non-predicate
  // forms otherwise died LATE with a bare "pred is not a function" — and over
  // an empty source, not until the first row arrived.
  if (typeof pred !== 'function')
    throw new Error(
      "data: filter() takes a predicate fn — v2's filter('key', value) / filter({key: value}) forms are gone: filter(r => r.key === value)",
    )
  return new FilterNode(src.runtime, src, textKeyed(src, pred)) // text keys to the user's fn
}

export function map<T, Out>(src: DataNode<T>, fn: (row: T, key: RowKey) => Out): MapNode<T, Out> {
  if (typeof fn !== 'function') throw new Error('data: map() takes a fn (row, key) => value')
  return new MapNode(src.runtime, src, textKeyed(src, fn)) // text keys to the user's fn
}

type CmpOp = 'gt' | 'lt' | 'gte' | 'lte'
const CMP: Record<CmpOp, (a: any, b: any) => boolean> = {
  gt: (a, b) => a > b,
  lt: (a, b) => a < b,
  gte: (a, b) => a >= b,
  lte: (a, b) => a <= b,
}

export function compare<T>(src: DataNode<T>, op: CmpOp, col: string, threshold: unknown): FilterNode<T> {
  // TODO(M2): reactive threshold (View<number>) via the uniform reactive-arg binder.
  const cmp = CMP[op]
  return new FilterNode(src.runtime, src, (row: any) => cmp(row?.[col], threshold), op)
}

defineOperator({
  name: 'filter', kind: 'row', category: 'rowop', declarative: false,
  // W10: filter(fn, dep) — dep (a node; root handles unwrap at the call
  // seam) is the explicit re-scope subscription.
  create: (src, pred, dep) => {
    if (typeof pred !== 'function')
      throw new Error("data: filter() takes a predicate fn — v2's filter('key', value) / filter({key: value}) forms are gone: filter(r => r.key === value)")
    return dep === undefined ? filter(src, pred) : rescopeFilter(src, pred, dep)
  },
  dedupKey: () => null, // opaque closures never dedup
})
defineOperator({
  name: 'map', kind: 'row', category: 'rowop', declarative: false,
  create: (src, fn) => map(src, fn),
  dedupKey: () => null,
})
for (const op of ['gt', 'lt', 'gte', 'lte'] as const) {
  defineOperator({
    name: op, kind: 'row', category: 'rowop', declarative: true,
    create: (src, col, threshold) => compare(src, op, col, threshold),
    dedupKey: (col, threshold) =>
      typeof threshold === 'object' && threshold !== null ? null : `${op}:${col}:${String(threshold)}`,
  })
}
