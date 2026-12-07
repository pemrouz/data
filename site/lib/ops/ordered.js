// ops/ordered.ts — the ORDERED view family: az/za (column or comparator,
// optionally bounded), top(n), limit(n). One node class (OrderedView) + one
// rank helper (OrderIndex); every public form is a configuration of
// { cmp, window?: n }.
//
// v2 algorithmic IP carried over (operators/sort/index.ts):
// - the full-order + windowed-materialization split (ZAValue's `sorted` vs
//   `view.value`): the index ranks EVERY live parent row, so a window
//   rotation refills from the next-ranked key in O(log N + window) — never a
//   rescan of the source
// - bisect insertion (bisect_left / bisect_right → OrderIndex.bisect over a
//   STRICT total order; ties are broken by a per-key insertion seq, so the
//   left/right distinction collapses into one exact lower_bound)
// - the batch-sound reindex discipline (v2 _batchUpdate): remove every
//   touched key from the index FIRST, then re-bisect each against the
//   monotonic remainder. Bisecting pair-by-pair reads other batch keys at
//   their stale ranks while their rows already hold new values — the
//   non-monotonic-array silent mis-order v2 hit with patch() batches.
// - the once-per-batch window reconcile (v2 _window/_batchRemove/
//   _batchInsert): old-window keyset vs new-window keyset, diffed ONCE. A
//   full-window rotation is remove(evicted) + add(entrant) + coherent order
//   deltas — never a per-row mid-window churn cascade (v2's O(Δ)
//   insert-then-re-evict problem on a brushed boundary).
// - NaN/undefined/null sort keys order LAST, deterministically, in BOTH
//   directions (v2 lesson: an inconsistent comparator scrambles Array.sort
//   for the WHOLE array, not just the bad rows).
//
// v2's known patchable flaw — the O(N) `sorted.indexOf(key)` rank lookup —
// is fixed here WITHOUT an eager rank map: the keys array is sorted under a
// STRICT total order, so a key's rank is one comparator bisect away
// (O(log N)). The first cut of this module kept a key → rank Map "repaired
// from the splice point" after every splice — an O(N) Map-write loop PER
// DELTA that went quadratic the moment an ordered view sat downstream of a
// churning source (the crossfilter-v3 example: za('date', 80) over a 231k-row
// intersect made one brush step cost seconds). Index maintenance is now
// per-settle hybrid: small batches splice per key (O(Δ·(log N + memmove)));
// batches touching > 32 keys reconcile in ONE set-filter + sorted-merge pass
// (O(N + Δ log Δ)) — the same batch discipline the window reconcile below
// already followed.
//
// Documented determinism rules:
// - Ties break by key insertion order into THIS view (initial snapshot
//   iteration order, then arrival order of adds). A re-ranked update keeps
//   its original tie seq (stable under value churn).
// - Rows whose sort projection is undefined, null, or NaN sort LAST, in both
//   az and za (they are still members of the view — v3 has no sparse holes).
// - limit(n) = the first n keys in view-arrival order (for a plain object
//   source: source key-insertion order). A key removed and re-added arrives
//   anew, i.e. moves to the end — the same history-dependence v2 documented.
// - Over a node with NO ARRIVAL ORDER (a backed source's view, or a bucket
//   view over one: data 5) arrival is the order of that server's row
//   numbers, so it is never used: ties break by key as text (a numbered
//   node's text keys), compared in UTF-16 code units (JavaScript's <), and
//   limit(n) and reverse() follow those keys (BACKING.md section 5 item 5).

             
                                                         
                             
import { DataNode, NONE, parentRowThen } from '../kernel/node.js'
import { keyOrderOf } from '../kernel/textkeys.js'
                                                   
import { defineOperator } from './registry.js'

                                                     

// ── OrderIndex ───────────────────────────────────────────────────────────────
// A rank → key array maintained under a STRICT total order (the comparator
// must never return 0 for two distinct keys — OrderedView guarantees this
// with the tie seq). No eager key → rank map: strictness makes lower_bound
// land EXACTLY on a present key, so rank lookup is a bisect (O(log N)) and a
// splice never triggers a rank-repair loop. Batch churn goes through
// reconcile() — one set-filter + sorted-merge pass, never per-key splices.
//
// Comparator contract for lookups: bisecting a PRESENT key compares it
// against members using the SAME row values it was ranked under — callers
// must remove a key from the index BEFORE updating what its comparator sees
// (OrderedView's settle defers row-cache writes accordingly).

export class OrderIndex {
                        
                                               

  constructor(cmp                                  ) {
    this.keys = []
    this.cmp = cmp
  }

  get size()         {
    return this.keys.length
  }

  build(keys                   )       {
    this.keys = keys.slice().sort(this.cmp)
  }

  // lower_bound: for an absent key, its unique legal insertion position; for
  // a present key, its exact position (strict total order).
  bisect(key        )         {
    let lo = 0
    let hi = this.keys.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.cmp(this.keys[mid], key) < 0) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  insert(key        )         {
    const at = this.bisect(key)
    this.keys.splice(at, 0, key)
    return at
  }

  remove(key        )         {
    const at = this.rankOf(key)
    if (at >= 0) this.keys.splice(at, 1)
    return at
  }

  rankOf(key        )         {
    const at = this.bisect(key)
    return at < this.keys.length && this.keys[at] === key ? at : -1
  }

  // Batch reconcile — ONE pass over the index: drop every key in `removed`
  // (no comparisons — membership only), then merge the sorted `inserts`.
  // O(N + Δ log Δ), independent of how the removals are distributed. NOTE:
  // sorts `inserts` in place; every insert's row must already be current.
  reconcile(removed                            , inserts          )       {
    let base = this.keys
    if (removed !== null && removed.size > 0) {
      const kept           = []
      for (const k of base) if (!removed.has(k)) kept.push(k)
      base = kept
    }
    if (inserts.length > 0) {
      if (inserts.length > 1) inserts.sort(this.cmp)
      const merged           = new Array(base.length + inserts.length)
      let i = 0
      let j = 0
      let o = 0
      while (i < base.length && j < inserts.length)
        merged[o++] = this.cmp(base[i], inserts[j]) < 0 ? base[i++] : inserts[j++]
      while (i < base.length) merged[o++] = base[i++]
      while (j < inserts.length) merged[o++] = inserts[j++]
      base = merged
    }
    this.keys = base
  }
}

// ── OrderedView ──────────────────────────────────────────────────────────────

export class OrderedView    extends DataNode    {
                                   
                    // window size; Infinity = unbounded
                         // tiebreak direction: 1 = arrival order, -1 = newest-first (reverse)
                               // ALL live parent rows (current references)
                                  
                                                     // prev rows of touched keys — ACTIVE only during phase-B removals // key → insertion seq (stable tiebreak)
                        
                            // full order over ALL parent rows
                           // materialized: first min(n, size) ranked keys
                              // membership of MY view (the window)

  constructor(runtime         , parent             , name        , cmp                  , n         , tieDir         = 1) {
    super(runtime, 'operator', name, [parent])
    this.userCmp = cmp
    this.n = n === undefined ? Infinity : n
    this.tieDir = tieDir
    this.tie = new Map()
    this.tieSeq = 0
    this.overlay = null
    const keys           = []
    // The construction sort makes O(N log N) comparator reads — pre-resolve
    // every row into the overlay ONCE so the sort reads a local Map instead
    // of hopping to the parent per compare, then drop it (steady-state reads
    // delegate; the overlay is otherwise only alive during phase-B removals).
    const seed = new Map                       ()
    parent.each((k, row) => {
      this.tie.set(k, this.tieSeq++)
      keys.push(k)
      seed.set(k, row)
    })
    this.overlay = seed
    // The comparator reads rows from the PARENT (M6 P5 — no local row cache),
    // through the delta-sized prev-OVERLAY during phase-B removals so a
    // removal bisect sees the row each key was RANKED UNDER even though the
    // already-settled parent holds the new one. Outside removals the overlay
    // is empty and this is a straight parent read.
    const text = keyOrderOf(this) // null: ties break by arrival (data 4)
    this.index = new OrderIndex(
      text === null
        ? (a, b) => {
            const c = this.userCmp(this.rowOf(a)     , this.rowOf(b)     )
            return c !== 0 ? c : ((this.tie.get(a)          ) - (this.tie.get(b)          )) * this.tieDir
          }
        : (a, b) => {
            // no arrival order (numbered): the tie breaks by text key
            const c = this.userCmp(this.rowOf(a)     , this.rowOf(b)     )
            if (c !== 0) return c
            const ta = text(a)
            const tb = text(b)
            return (ta < tb ? -1 : ta > tb ? 1 : 0) * this.tieDir
          },
    )
    if (cmp === ARRIVAL && text === null) {
      // Zero comparator (reverse): the order IS arrival order (tie order),
      // possibly reversed — adopt it without a comparator sort.
      if (tieDir === -1) keys.reverse()
      this.index.keys = keys
    } else {
      this.index.build(keys)
    }
    this.overlay = null // construction done — steady-state reads delegate
    this.window = this.index.keys.slice(0, this.winLen(this.index.keys.length))
    this.winSet = new Set(this.window)
    this.keepMade()
  }

  // Its rows are its parent's (DataNode.readsThrough): cut off while they
  // can change, it keeps a copy (DataNode.kept). Its order is its own.
  readsThrough()          {
    return true
  }

  lastKeys()                   {
    return this.window
  }

  lastRow(key        )          {
    return this.winSet.has(key) ? parentRowThen(this, 0, key) : NONE
  }

          rowOf(k        )                {
    const o = this.overlay
    if (o !== null && o.size > 0) {
      const r = o.get(k)
      if (r !== undefined || o.has(k)) return r
    }
    return (this.parents[0]               ).rowAt(k)
  }

          winLen(size        )         {
    return this.n === Infinity ? size : this.n < size ? (this.n < 0 ? 0 : this.n) : size
  }

  currentOrder()                    {
    if (this.pulls) return this.pureOrder().keys
    return this.window
  }

  snapshot()                 {
    if (this.pulls) {
      const { keys, rows } = this.pureOrder()
      const m = new Map           ()
      for (const k of keys) m.set(k, rows.get(k)     )
      return m
    }
    if (this.kept !== null) return new Map(this.kept.rows)                  
    const m = new Map           ()
    const p = this.parents[0]               
    for (const k of this.window) m.set(k, p.rowAt(k)     )
    return m
  }

  each(fn                               )       {
    if (this.pulls) return super.each(fn)
    if (this.kept !== null) {
      for (const [k, row] of this.kept.rows) fn(k, row     )
      return
    }
    const p = this.parents[0]               
    for (const k of this.window) fn(k, p.rowAt(k)     )
  }

  rowCount()         {
    if (this.pulls) return super.rowCount()
    return this.window.length
  }

  hasRow(key        )          {
    if (this.pulls) return super.hasRow(key)
    return this.winSet.has(key)
  }

  rowAt(key        )                {
    if (this.pulls) return super.rowAt(key)
    if (this.kept !== null) return this.kept.rows.get(key)                 
    return this.winSet.has(key) ? (this.parents[0]               ).rowAt(key) : undefined
  }

  // Pure recompute from the parent (flush-on-read, SCHEDULE clause 2b): sort
  // the parent's mid-batch snapshot with the same comparator. Keys this view
  // already knows keep their tie seq; unseen keys tie in snapshot order after
  // every known key (matching what settle will assign).
          pureOrder()                                           {
    const snap = this.parents[0].snapshot()                  
    const tmpTie = new Map                ()
    let next = this.tieSeq
    for (const k of snap.keys()) {
      const t = this.tie.get(k)
      tmpTie.set(k, t === undefined ? next++ : t)
    }
    const text = keyOrderOf(this)
    const keys = [...snap.keys()].sort((a, b) => {
      const c = this.userCmp(snap.get(a)     , snap.get(b)     )
      if (c !== 0) return c
      if (text !== null) {
        const ta = text(a)
        const tb = text(b)
        return (ta < tb ? -1 : ta > tb ? 1 : 0) * this.tieDir
      }
      return ((tmpTie.get(a)          ) - (tmpTie.get(b)          )) * this.tieDir
    })
    return { keys: keys.slice(0, this.winLen(keys.length)), rows: snap }
  }

  settle(seq        , origin             )                        {
    const input = this.in0
    if (input === null) return null
    const preWindow = this.window
    const preSet = this.winSet
    const dmap = new Map                     ()
    const toInsert           = []
    const removedIdx           = [] // keys leaving the index (removes + re-ranks)
    // The prev-OVERLAY (M6 P5): old rows (d.prev) of keys leaving the index,
    // visible to the comparator ONLY while the phase-B removals run — a
    // removal bisect must see the row each key was ranked under, and the
    // parent has already settled to the new rows. Cleared before inserts /
    // the batch reconcile, where NEW rows are the correct reading.
    const overlay = (this.overlay ??= new Map())
    const pendingDel           = [] // removes: tie cleanup deferred past index ops
    // Window-touch tracking for the early-out below: any delta on an
    // in-window key, or any index operation at a rank inside the window,
    // means the reconcile must run.
    let winTouched = false

    // Phase A — classify. Row-cache writes a lookup bisect could observe are
    // DEFERRED: a key's removal bisect must see the row it was ranked under
    // (the bisect-rank contract), and every other indexed key's row must be
    // unchanged-under-cmp (v2 _batchUpdate discipline, made structural).
    for (const d of input.rows                          ) {
      dmap.set(d.key, d)
      if (!winTouched && preSet.has(d.key)) winTouched = true
      switch (d.op) {
        case 'add':
          this.tie.set(d.key, this.tieSeq++) // not yet indexed — no bisect can see it
          toInsert.push(d.key)
          break
        case 'remove':
          removedIdx.push(d.key)
          overlay.set(d.key, d.prev)
          pendingDel.push(d.key)
          break
        case 'update': {
          if (!this.tie.has(d.key)) {
            // Defensive: an update for a key we never indexed — treat as an
            // entrance (should be unreachable off a legal parent stream).
            this.tie.set(d.key, this.tieSeq++)
            toInsert.push(d.key)
            break
          }
          // Reindex only when the comparator can see the change; a rank can't
          // move otherwise (the tie seq — preserved here — is stable). The
          // OLD row is the delta's prev (consolidation guarantees it is the
          // row this view last ranked under).
          if (this.userCmp(d.prev     , d.row) !== 0) {
            removedIdx.push(d.key)
            overlay.set(d.key, d.prev)
            toInsert.push(d.key)
          }
          // cmp-blind: position unaffected — nothing to store, the parent
          // already holds the new row.
          break
        }
      }
    }

    // Phase B — index maintenance, hybrid by batch size. Small batches splice
    // per key; larger ones reconcile in ONE set-filter + sorted-merge pass
    // (the crossfilter brush shape: thousands of membership flips per commit
    // must never pay per-key O(N) splices). The per-key path removes BEFORE
    // applying pending rows (each removal bisect sees the ranked-under row);
    // the batch path filters by membership (no comparisons), so row currency
    // only matters for the merge — where inserts carry their new rows.
    let ranksKnown = false
    let remAt = -1 // single-delta path: the removal/insert ranks phase B saw
    let insAt = -1
    if (removedIdx.length + toInsert.length > 32) {
      // The batch reconcile filters by membership and sorted-merges inserts
      // against survivors — every comparison wants NEW rows: drop the overlay.
      overlay.clear()
      this.index.reconcile(removedIdx.length > 0 ? new Set(removedIdx) : null, toInsert)
    } else {
      // Per-key path returns exact ranks — track whether any operation landed
      // inside the window prefix (a rank ≥ window length can never mutate the
      // first |window| entries; a missing key is conservatively "touched").
      ranksKnown = true
      for (const k of removedIdx) {
        remAt = this.index.remove(k) // bisects read the overlay's ranked-under rows
        if (remAt < 0 || remAt < preWindow.length) winTouched = true
      }
      overlay.clear() // inserts bisect against the parent's NEW rows
      for (const k of toInsert) {
        insAt = this.index.insert(k)
        if (insAt < preWindow.length) winTouched = true
      }
    }
    for (const k of pendingDel) this.tie.delete(k)

    // Window-untouched early-out (the single-write churn shape: removes/
    // inserts on a big source that never graze the window): no touched key
    // was in the window, every index operation landed past the prefix, and
    // the window length is unchanged — the reconcile below would provably
    // produce empty out AND orderOut, so skip its O(w) slice + Set build +
    // five window-length scans and return the same null. Unbounded views
    // (n = Infinity) fail the length check on any add/remove and the preSet
    // check on any update, so they always reconcile — behavior unchanged.
    if (ranksKnown && !winTouched && this.winLen(this.index.keys.length) === preWindow.length)
      return null

    // Single-delta fast path for UNBOUNDED views (n = Infinity ⇒ window =
    // the whole index, so the general reconcile is O(N) hashed passes per
    // commit — the reverse/insert and unbounded-sort churn shape). The exact
    // ranks phase B captured make the emission direct: a splice-copied
    // window (one O(N) array pass, no Sets, no diff scans), an incremental
    // winSet, and the single legal order delta.
    if (ranksKnown && this.n === Infinity && input.rows.length === 1 && dmap.size === 1) {
      const d = input.rows[0]               
      if (d.op === 'add' && removedIdx.length === 0 && insAt >= 0) {
        const w = preWindow.slice()
        w.splice(insAt, 0, d.key)
        this.window = w
        this.winSet.add(d.key)
        return {
          seq, origin,
          rows: [{ op: 'add', key: d.key, row: d.row }],
          order: [{ op: 'orderInsert', key: d.key, index: insAt }],
          scalar: undefined,
        }
      }
      if (d.op === 'remove' && toInsert.length === 0 && remAt >= 0) {
        const w = preWindow.slice()
        w.splice(remAt, 1)
        this.window = w
        this.winSet.delete(d.key)
        return {
          seq, origin,
          rows: [{ op: 'remove', key: d.key, prev: d.prev }],
          order: [{ op: 'orderRemove', key: d.key, index: remAt }],
          scalar: undefined,
        }
      }
      if (d.op === 'update' && removedIdx.length === 0 && toInsert.length === 0) {
        // cmp-blind: rank unchanged — forward the update, no order delta
        return { seq, origin, rows: [d], order: undefined, scalar: undefined }
      }
      if (d.op === 'update' && remAt >= 0 && insAt >= 0) {
        // re-ranked in place: one move (or none, when it lands where it was)
        if (remAt === insAt) return { seq, origin, rows: [d], order: undefined, scalar: undefined }
        const w = preWindow.slice()
        w.splice(remAt, 1)
        w.splice(insAt, 0, d.key)
        this.window = w
        return {
          seq, origin, rows: [d],
          order: [{ op: 'orderMove', key: d.key, index: insAt, from: remAt }],
          scalar: undefined,
        }
      }
      // defensive-entrance updates (toInsert without removedIdx) fall through
    }

    // The once-per-batch window reconcile (v2 _window, generalized): diff the
    // old window keyset against the new one. Evictions are honest removes
    // (prev = the row as THIS view last had it), entrances are honest adds.
    const newWindow = this.index.keys.slice(0, this.winLen(this.index.keys.length))
    const newSet = new Set(newWindow)

    const out                = []
    for (const k of preWindow) {
      if (newSet.has(k)) continue
      const d = dmap.get(k)
      // prev as my view knew it: for a touched key the delta's prev IS the
      // pre-batch row (consolidation guarantees it); an untouched rotation
      // evictee still sits unchanged in the row cache.
      // prev as my view knew it: a touched key's delta carries the pre-batch
      // row; an untouched rotation evictee is unchanged in the parent.
      const prev = d !== undefined && d.op !== 'add' ? d.prev : ((this.parents[0]               ).rowAt(k)     )
      out.push({ op: 'remove', key: k, prev })
    }
    for (const k of newWindow) {
      if (!preSet.has(k)) {
        out.push({ op: 'add', key: k, row: ((this.parents[0]               ).rowAt(k))      })
      } else {
        const d = dmap.get(k)
        if (d !== undefined && d.op === 'update') out.push(d) // forward, same prev/path
      }
    }

    // Order script pre → post, legal at application time: removes at
    // DESCENDING pre-batch indices, then orderMove per surviving key whose
    // relative rank rotated, then inserts at ASCENDING final indices.
    const orderOut               = []
    for (let i = preWindow.length - 1; i >= 0; i--) {
      if (!newSet.has(preWindow[i])) orderOut.push({ op: 'orderRemove', key: preWindow[i], index: i })
    }
    const cur           = []
    for (const k of preWindow) if (newSet.has(k)) cur.push(k)
    const newSurv           = []
    for (const k of newWindow) if (preSet.has(k)) newSurv.push(k)
    for (let i = 0; i < newSurv.length; i++) {
      if (cur[i] === newSurv[i]) continue
      const j = cur.indexOf(newSurv[i], i)
      orderOut.push({ op: 'orderMove', key: newSurv[i], index: i, from: j })
      cur.splice(j, 1)
      cur.splice(i, 0, newSurv[i])
    }
    for (let i = 0; i < newWindow.length; i++) {
      if (!preSet.has(newWindow[i])) orderOut.push({ op: 'orderInsert', key: newWindow[i], index: i })
    }

    this.window = newWindow
    this.winSet = newSet

    if (out.length === 0 && orderOut.length === 0) return null
    return { seq, origin, rows: out, order: orderOut.length > 0 ? orderOut : undefined, scalar: undefined }
  }
}

// ── comparators ──────────────────────────────────────────────────────────────

// undefined, null, and NaN sort LAST in both directions (deterministic; ties
// among them fall through to the insertion-seq tiebreak).
function isBad(x         )          {
  return x === undefined || x === null || x !== x
}

export function cmpBy   (proj                     , dir        )                   {
  return (a, b) => {
    const va = proj(a)       
    const vb = proj(b)       
    const ba = isBad(va)
    const bb = isBad(vb)
    if (ba || bb) return ba === bb ? 0 : ba ? 1 : -1
    return va < vb ? -dir : va > vb ? dir : 0
  }
}

const colProj = (col        ) => (row     ) => row?.[col]

// ── factories ────────────────────────────────────────────────────────────────

// Fail fast at construction: v2's numeric top-K form (za(5)) otherwise died
// LATE with a bare "by is not a function" at the first two-row comparison —
// and stayed SILENT over 0/1-row sources until a second row arrived.
function assertBy(name             , by         )       {
  if (typeof by === 'string' || typeof by === 'function') return
  if (typeof by === 'number')
    throw new Error(
      `data: ${name}(${by}) without a column is gone — use top(n) (descending numeric rows) / limit(n) (source order), or ${name}(col, n) for a bounded column sort`,
    )
  throw new Error(`data: ${name}() takes a column name or comparator, got ${typeof by}`)
}

export function az   (src             , by                           , n         )                 {
  assertBy('az', by)
  const cmp = typeof by === 'string' ? cmpBy   (colProj(by), 1) : by
  return new OrderedView(src.runtime, src, 'az', cmp, n)
}

export function za   (src             , by                           , n         )                 {
  assertBy('za', by)
  const cmp                   =
    typeof by === 'string' ? cmpBy   (colProj(by), -1) : (a, b) => by(b, a)
  return new OrderedView(src.runtime, src, 'za', cmp, n)
}

// top(n): descending over the row value itself (numeric rows), bounded n.
export function top   (src             , n        )                 {
  return new OrderedView(src.runtime, src, 'top', cmpBy   ((r) => r, -1), n)
}

// limit(n): NO comparator — the window over view-arrival (source
// key-insertion) order. The all-ties comparator delegates entirely to the
// stable insertion-seq tiebreak.
export function limit   (src             , n        )                 {
  return new OrderedView(src.runtime, src, 'limit', () => 0, n)
}

// reverse(): the identity view in REVERSED ARRIVAL ORDER (newest first) —
// v2's reverse, restated for the keyed model. v2 reversed the POSITIONAL
// array; v3 has no positional value domain, so what reverses is the order
// channel: key-insertion (arrival) order, inverted — a tail append surfaces
// at index 0. Positional mid-array semantics dissolved with keys (MIGRATION
// §1); a SORTED view is reversed idiomatically by the opposite operator
// (az ↔ za — dedup'd, so both directions share nothing but the index).
// Implementation: the all-ties comparator + a DESCENDING tie direction —
// the whole OrderedView machinery (maintained index, window reconcile,
// order-delta emission, midBatch pure reads) applies unchanged.
// The shared zero comparator — a SENTINEL the OrderedView ctor recognizes to
// adopt arrival order directly instead of sorting all-ties.
const ARRIVAL = () => 0

export function reverse   (src             )                 {
  return new OrderedView(src.runtime, src, 'reverse', ARRIVAL, undefined, -1)
}

// ── registry ─────────────────────────────────────────────────────────────────

const windowKey = (name        , by         , n         )                =>
  typeof by === 'string' && (n === undefined || typeof n === 'number')
    ? `${name}:${by}:${n === undefined ? '' : n}`
    : null // comparator closures never dedup

defineOperator({
  name: 'az', kind: 'ordered', category: 'holistic', declarative: true,
  create: (src, by, n) => az(src, by, n),
  dedupKey: (by, n) => windowKey('az', by, n),
})
defineOperator({
  name: 'za', kind: 'ordered', category: 'holistic', declarative: true,
  create: (src, by, n) => za(src, by, n),
  dedupKey: (by, n) => windowKey('za', by, n),
})
defineOperator({
  name: 'top', kind: 'ordered', category: 'holistic', declarative: true,
  create: (src, n) => top(src, n),
  dedupKey: (n) => (typeof n === 'number' ? `top:${n}` : null),
})
defineOperator({
  name: 'limit', kind: 'ordered', category: 'holistic', declarative: true,
  create: (src, n) => limit(src, n),
  dedupKey: (n) => (typeof n === 'number' ? `limit:${n}` : null),
})
defineOperator({
  name: 'reverse', kind: 'ordered', category: 'holistic', declarative: true,
  create: (src) => reverse(src),
  dedupKey: () => 'reverse',
})
