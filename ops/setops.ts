// ops/setops.ts — set algebra over the KEY domain: intersect / union /
// except. Multi-parent nodes (primary = first parent).
//
// Liveness and exposure are DIRECT PARENT QUERIES per touched key (the
// hasRow/rowAt protocol on DataNode — O(1) on every in-tree node once the
// parent has settled, which height order guarantees whenever this node
// settles). The first cut instead ported v2's per-row membership BITMASK
// (operators/intersect/index.ts) plus a full per-parent row MIRROR for value
// resolution — on the crossfilter graph (5 set-op nodes over 4–5 parents
// each at 231k rows) those mirrors were ~21 Maps of 231k entries: the
// dominant retained memory in the whole app, and two Map writes per parent-
// batch row to maintain. Querying the parents keeps the same O(touched)
// settle complexity with ZERO retained per-parent state. What is
// deliberately NOT ported from v2 is everything that compensated for its
// positional value domain — the echo-ordering split (primary splices last),
// pendingShift, BH1/BF0 holes, sparse explicit-undefined arrays, the
// C12–C16 machinery. In v3 membership is BY KEY, a membership flip is an
// honest add/remove, and ordering is a separate channel this node never
// emits (set ops are unordered).
//
// Liveness per variant (mask bit i = key live in parents[i]):
//   intersect — mask === fullMask (every parent has the key)
//   union     — mask !== 0       (any parent has the key)
//   except    — in-primary AND not-in-any-other (mask & bit0, no others bit)
//
// Value exposure:
//   intersect/except — the PRIMARY parent's row (canonical row identity,
//     v2's "`this.p.value[name]` stays the canonical row identity"). A
//     secondary update that doesn't change membership emits NOTHING.
//   union — the row from the FIRST parent (in parent order) that holds the
//     key: PRIMARY WINS conflicts; when the primary loses the key the
//     exposure falls through to the next holder and an update is emitted
//     with the view's prev.
//
// KEY-DOMAIN SEMANTICS (the honest v3 answer to v2's C14): sources must
// share a key domain — object-keyed sources (adopted string keys are a
// shared domain by construction) or views derived from one source (minted
// keys flow through derivations unchanged). Two INDEPENDENT array-born
// sources each mint their own numeric keys; those keyspaces are unrelated
// even where the integers collide (both stores mint 0,1,2…), so this node
// refuses to treat cross-domain numeric equality as membership:
//   - intersect over provenance-disjoint parents is EMPTY for numeric keys
//     (v2 silently intersected by position — the wrong answer; empty is the
//     honest one),
//   - except ignores exclusion bits from provenance-disjoint others for
//     numeric keys (an unrelated store's key 3 cannot exclude yours),
//   - union keeps any-bit liveness but a numeric collision exposes the
//     primary's row and shadows the other's — documented hazard; the
//     explicit `on:` key-selector is future work.
// Provenance = the set of root (parentless) nodes reachable upward; parents
// share provenance iff the intersection of their root sets is non-empty.
// String (adopted) keys are always comparable across parents.
//
// Duplicate/self parents are deduped by identity at construction (ports the
// v2 fix where `a.intersect(a)` / `a.intersect(b, b)` keyed the sources map
// by view but OR'd `all` per argument, leaving the view permanently empty).
// After dedup: intersect(a, a) ≡ a; except(a, a) is honestly empty (the
// primary's bit is also an others bit, so no key can qualify).
//
// Emission (SCHEDULE.md clause 8): settle() folds ALL parent batches for the
// commit into per-parent row maps + masks first, then walks the touched-key
// set ONCE against the view — pre-state per key is read from the view before
// it is mutated, so the output is consolidated (≤1 delta/key), adds only for
// keys not live in THIS view, removes/updates carry the view's own prev, and
// Object.is equality on the exposed row suppresses phantom updates. A
// forwarded update keeps its path when exactly one path was seen for the key
// this commit and the leaf genuinely changed; otherwise path = [] (whole-row).

import type { CommitBatch, OriginToken, Path, RowDelta, RowKey } from '../contract/delta.ts'
import { DataNode, NONE, leafAt, parentKeysThen, parentRowThen } from '../kernel/node.ts'
import type { Runtime } from '../kernel/runtime.ts'
import { defineOperator } from './registry.ts'
import { MembershipView } from './membership.ts'

type SetVariant = 'intersect' | 'union' | 'except'

// The set of root (parentless) nodes reachable from n — key-domain provenance.
function rootsOf(n: DataNode<any>, out: Set<DataNode<any>> = new Set()): Set<DataNode<any>> {
  if (n.parents.length === 0) out.add(n)
  else for (const p of n.parents) rootsOf(p, out)
  return out
}

function domainName(n: DataNode<any>): string {
  const d = n.domain
  return d === null ? 'keys of its own' : `the row numbers of the backed source ${JSON.stringify((d as unknown as DataNode<any>).opName)}`
}

// data 5, D3: a family of rows in two levels keys its rows by pair; its
// views (its partitions' among them) are one domain, and no other view
// shares it.
function familyRefusal(variant: string): Error {
  return new Error(
    `data: ${variant}() over views of two families — a source of rows in two levels keys its rows by pair, partition then row, so a set operator takes views of that one source (its partitions' views among them), never another source's or a view of one level`,
  )
}

// data 5, D3: inside one family, a view of rows (keyed by pair) and a view
// of keys of its own (a bucket view, a distinct: its domain is null)
function kindRefusal(variant: string): Error {
  return new Error(
    `data: ${variant}() over a view of rows and a view of keys of its own (group, lengthBuckets, distinct) of one source of rows in two levels — a view of rows keys them by pair, partition then row, a bucket view by its buckets, and a set operator joins its operands by key; take views of one kind`,
  )
}

function pathEq(a: Path, b: Path): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

// Fail-fast operand validation, run INSIDE the super() argument expression —
// i.e. BEFORE DataNode's constructor attaches this node to any parent. A bad
// operand that threw mid-attach used to POISON the runtime: the primary's
// children already held a half-constructed SetOpNode (fields uninitialized),
// so every subsequent write to ANY related source crashed at settle until
// reload. The v2 object-map form (intersect({col: extentView})) is exactly
// the operand shape that hit this, so the message is a migration hint.
function validatedOperands<T>(
  variant: SetVariant,
  primary: DataNode<T>,
  others: readonly DataNode<T>[],
): DataNode<T>[] {
  const bad = (o: unknown): string =>
    o !== null && typeof o === 'object' && !Array.isArray(o)
      ? `a plain object — v2's ${variant}({col: view}) object-map form is gone; compose the dims explicitly: src.${variant}(src.between('col', bounds.get('col')), …)`
      : `${typeof o} — pass derived views or sources`
  if (!(primary instanceof DataNode))
    throw new Error(`data: ${variant}() primary operand must be a view, got ${bad(primary)}`)
  for (const o of others)
    if (!(o instanceof DataNode))
      throw new Error(`data: ${variant}() operands must be views, got ${bad(o)}`)
  // Dedup parents by identity, primary first (the v2 a.intersect(a) fix).
  const unique: DataNode<T>[] = [primary]
  for (const o of others) if (unique.indexOf(o) < 0) unique.push(o)
  // data 5: every operand's keys must be of one domain (BACKING.md section
  // 5). Two backed sources number their rows apart, and a plain source's
  // keys are its own: their keys cannot be compared. Refused before attach,
  // after a broken source's own refusal (which names its fault); operands
  // on two runtimes are left to DataNode's refusal, which names that.
  // data 5, D3: the family first (a source of rows in two levels, its
  // bucket views and distincts among them: DataNode.family), then inside
  // one the kind of keys, then between two of one level the key domain, so
  // each refusal names its own reason and a plain family never reaches a
  // backed source's words.
  for (const o of unique) o.assertUsable()
  for (let i = 1; i < unique.length; i++) {
    const o = unique[i]
    if (o.runtime !== primary.runtime) continue
    if (o.family !== primary.family) throw familyRefusal(variant)
    if (o.domain === primary.domain) continue
    if (primary.family !== null) throw kindRefusal(variant)
    throw new Error(
      `data: ${variant}() over views of two key domains (${domainName(primary)} and ${domainName(o)}) — a backed source keys its rows by its backing's row numbers, which no other source shares; set operations across two backings, or a backing and a plain source, are not supported`,
    )
  }
  return unique
}

export class SetOpNode<T> extends DataNode<T> {
  declare variant: SetVariant
  declare view: MembershipView // output MEMBERSHIP (rows resolve via exposed() — M6 P4b)
  declare othersMask: number // except only: OR of the *others* args' bits (bit i = parents[i])
  declare sharedProvenance: boolean // parents share ≥1 root source
  declare touchedScratch: Map<RowKey, Path | null> | undefined // settle scratch — reused per commit
  declare pdScratch: Map<RowKey, RowDelta<T>> | undefined // PRIMARY deltas this commit (pre-state reconstruction)
  declare udScratch: Map<RowKey, (RowDelta<T> | undefined)[]> | undefined // union only: per-parent deltas

  // every operand is a parent whose rows it takes (DataNode.takesRowsFrom)
  takesRowsFrom(p: DataNode<any>): boolean {
    return this.parents.includes(p)
  }

  // cut off with a disposed operand whose rows it gives (DataNode.cutWith):
  // a union's any operand; an intersect's or an except's first, whose rows
  // are the only ones it gives (its other operands, disposed, are read at
  // their last state, as a dependency is). Over a backed source (data 5),
  // any operand of each: a disposed operand's last rows are keyed by row
  // numbers, which a later take may give to other keys (BACKING.md section
  // 5 item 2), so they cannot decide which rows it holds. It reads opName,
  // not variant: DataNode's constructor asks it before this constructor
  // sets variant (and after it sets domain).
  cutWith(p: DataNode<any>): boolean {
    return this.opName === 'union' || this.numbered ? this.parents.includes(p) : this.parents[0] === p
  }

  // data 5 (data-sink.4): a union's removes of the commit in flight, by
  // key: the operand whose row each was before the commit (its exposer
  // then), so the remove entry carries that operand's version. Kept from
  // settle until the commit ends (Runtime.endsWithCommit); null otherwise.
  declare gone: Map<RowKey, number> | null
  // preExposed's scratch: the operand it read the row from (-1: none)
  declare preAt: number

  // data 5 (data-sink.4): the version of the row at key. A union's row is
  // the first operand's that holds the key (primary wins), so its version
  // is that operand's; a row this commit took out of the union carries the
  // version of the operand whose row it was before the commit (`gone`),
  // never that of an operand whose source holds the key outside its view.
  // An intersect's or an except's rows are its first operand's.
  versionAt(key: RowKey): number | undefined {
    if (this.held) return undefined
    const ps = this.parents
    if (this.opName !== 'union') return ps[0].versionAt(key)
    for (let i = 0; i < ps.length; i++) if (ps[i].hasRow(key)) return ps[i].versionAt(key)
    const g = this.gone
    const at = g !== null ? g.get(key) : undefined
    return at !== undefined ? ps[at].versionAt(key) : undefined
  }

  // the commit whose removes `gone` holds has ended (Runtime.endCommit)
  commitEnded(): void {
    this.gone = null
  }

  constructor(runtime: Runtime, variant: SetVariant, primary: DataNode<T>, others: readonly DataNode<T>[]) {
    // Operands validate + dedup BEFORE attach (validatedOperands throws on a
    // non-view operand without touching any parent's children — see its
    // header for the poisoning this prevents). For except the ORIGINAL others
    // list still contributes to othersMask, so except(a, a) maps the primary
    // bit into othersMask → honestly empty.
    super(runtime, 'operator', variant, validatedOperands(variant, primary, others))
    // no arrival order if any operand has none (BACKING.md section 5 item 5)
    for (const p of this.parents) {
      if (p.noArrival) this.noArrival = true
      if (p.numbered) this.numbered = true
      // data 5, D3: a union's rows are in one partition only when all its
      // operands' are; an intersect's and an except's are its first
      // operand's rows, in that one's partition (DataNode took it)
      if (variant === 'union' && p.inPart !== this.inPart) this.inPart = null
    }
    const unique = this.parents as readonly DataNode<T>[]
    this.variant = variant
    this.othersMask = 0
    this.gone = null
    this.preAt = -1
    for (const o of others) this.othersMask |= 1 << unique.indexOf(o)

    let common = [...rootsOf(unique[0])]
    for (let i = 1; i < unique.length && common.length > 0; i++) {
      const ri = rootsOf(unique[i])
      common = common.filter((r) => ri.has(r))
    }
    this.sharedProvenance = common.length > 0

    // Seed the view by DIRECT PARENT QUERIES (no retained mirrors): liveness
    // for intersect/except is a subset of the primary's keyspace; union walks
    // every parent's keys once.
    // Membership only — rows resolve through exposed() (the parents). Union
    // pins include mode: its universe spans several parents, so a single-host
    // exclude complement is not well-defined. intersect/except complement
    // against the primary; a full-overlap construction (the crossfilter
    // reset state) lands as an EMPTY exclude set.
    this.view = new MembershipView(unique[0], variant !== 'union')
    if (variant === 'union') {
      const seen = new Set<RowKey>()
      for (const p of unique) {
        p.each((k) => {
          if (seen.has(k)) return
          seen.add(k)
          if (this.live(k)) this.view.add(k)
        })
      }
    } else {
      unique[0].each((k) => {
        if (this.live(k)) this.view.add(k)
      })
      this.view.maybeFlip()
    }
    this.keepMade()
  }

  // Its rows are its operands' (DataNode.readsThrough): cut off below one
  // operand while another is not held, it keeps a copy (DataNode.kept).
  readsThrough(): boolean {
    return true
  }

  lastKeys(): Iterable<RowKey> {
    return this.view.membersThen(() => parentKeysThen(this, 0))
  }

  // as exposed(), then (DataNode.lastRow)
  lastRow(key: RowKey): unknown {
    // a member then (a key its host lacked then reads NONE from it below);
    // a key it did not hold reads NONE though its parent holds it: a union
    // over it asks each operand in turn, and must not copy that parent's row
    if (!this.view.hasSansHost(key)) return NONE
    if (this.variant !== 'union') return parentRowThen(this, 0, key)
    for (let i = 0; i < this.parents.length; i++) {
      const r = parentRowThen(this, i, key)
      if (r !== NONE) return r
    }
    return NONE
  }

  // Liveness by direct parent membership queries (hasRow is O(1) on every
  // in-tree node once the parent has settled — height order guarantees that
  // whenever WE settle). Cross-domain numeric keys (independent array-born
  // stores) never co-match: minted-int equality across unrelated stores is
  // positional coincidence, not identity — see the key-domain header note.
  private live(key: RowKey): boolean {
    const parents = this.parents as readonly DataNode<T>[]
    const numericForeign =
      typeof key === 'number' && !this.sharedProvenance && parents.length > 1
    switch (this.variant) {
      case 'intersect': {
        if (numericForeign) return false
        for (let i = 0; i < parents.length; i++) if (!parents[i].hasRow(key)) return false
        return true
      }
      case 'union': {
        for (let i = 0; i < parents.length; i++) if (parents[i].hasRow(key)) return true
        return false
      }
      case 'except': {
        if (!parents[0].hasRow(key)) return false // not in primary
        if (numericForeign) return true // unrelated others cannot exclude
        for (let i = 0; i < parents.length; i++)
          if ((this.othersMask & (1 << i)) !== 0 && parents[i].hasRow(key)) return false
        return true
      }
    }
  }

  // The exposed row for a live key. intersect/except: the primary's row.
  // union: first parent (in parent order) HOLDING the key — primary wins
  // (hasRow, not a rowAt !== undefined check: undefined rows are first-class).
  private exposed(key: RowKey): T | undefined {
    const parents = this.parents as readonly DataNode<T>[]
    if (this.variant === 'union') {
      for (let i = 0; i < parents.length; i++)
        if (parents[i].hasRow(key)) return parents[i].rowAt(key)
      return undefined
    }
    return parents[0].rowAt(key)
  }

  snapshot(): Map<RowKey, T> {
    if (this.pulls) return this.recomputePure()
    if (this.kept !== null) return new Map(this.kept.rows) as Map<RowKey, T>
    const m = new Map<RowKey, T>()
    this.view.eachKey((k) => m.set(k, this.exposed(k) as T))
    return m
  }

  hasRow(key: RowKey): boolean {
    if (this.pulls) return super.hasRow(key)
    if (this.kept !== null) return this.kept.rows.has(key)
    return this.view.has(key)
  }

  rowAt(key: RowKey): T | undefined {
    if (this.pulls) return super.rowAt(key)
    if (this.kept !== null) return this.kept.rows.get(key) as T | undefined
    return this.view.has(key) ? this.exposed(key) : undefined
  }

  each(fn: (key: RowKey, row: T) => void): void {
    if (this.pulls) return super.each(fn)
    if (this.kept !== null) {
      for (const [k, row] of this.kept.rows) fn(k, row as T)
      return
    }
    this.view.eachKey((k) => fn(k, this.exposed(k) as T))
  }

  rowCount(): number {
    if (this.pulls) return super.rowCount()
    if (this.kept !== null) return this.kept.rows.size
    return this.view.memberCount()
  }

  // Flush-on-read: recompute PURE from parents (whose snapshots are
  // themselves mid-batch-consistent), touching none of this node's state.
  private recomputePure(): Map<RowKey, T> {
    const snaps: Map<RowKey, T>[] = []
    for (const p of this.parents) snaps.push(p.snapshot() as Map<RowKey, T>)
    const fullMask = (1 << snaps.length) - 1
    const masks = new Map<RowKey, number>()
    for (let i = 0; i < snaps.length; i++)
      for (const k of snaps[i].keys()) masks.set(k, (masks.get(k) ?? 0) | (1 << i))
    const out = new Map<RowKey, T>()
    for (const [k, m] of masks) {
      const numericForeign =
        typeof k === 'number' && !this.sharedProvenance && snaps.length > 1
      let liveNow: boolean
      switch (this.variant) {
        case 'intersect':
          liveNow = numericForeign ? false : m === fullMask
          break
        case 'union':
          liveNow = m !== 0
          break
        case 'except':
          liveNow = (m & 1) !== 0 && (numericForeign || (m & this.othersMask) === 0)
          break
      }
      if (!liveNow) continue
      if (this.variant === 'union') {
        for (let i = 0; i < snaps.length; i++)
          if (snaps[i].has(k)) {
            out.set(k, snaps[i].get(k) as T)
            break
          }
      } else {
        out.set(k, snaps[0].get(k) as T)
      }
    }
    return out
  }

  settle(seq: number, origin: OriginToken): CommitBatch<T> | null {
    if (this.in0 === null) return null

    // Single-delta fast path — the bare-write churn shape (one commit per
    // write). Skips the touched-Map fold entirely; a suppressed outcome
    // (the common union-churn case) allocates NOTHING. Gate on inMore
    // LENGTH, not null: clearInputs keeps the array once allocated, so a
    // null-only gate would silently disable this path after the first
    // multi-parent commit.
    const b0 = this.in0 as CommitBatch<T>
    if ((this.inMore === null || this.inMore.length === 0) && b0.rows.length === 1) {
      const d = b0.rows[0]
      const fromPrimary = this.inFrom0 === this.parents[0]
      const ui = this.variant === 'union' ? this.parents.indexOf(this.inFrom0 as DataNode<T>) : 0
      const delta = this.settleKey(d.key, d.op === 'update' ? d.path : null, fromPrimary ? d : undefined, ui, d)
      this.view.maybeFlip()
      return delta === null ? null : { seq, origin, rows: [delta], order: undefined, scalar: undefined }
    }

    // Phase 1: collect the touched keys across every parent batch — no state
    // folding: liveness/exposure in phase 2 query the (already-settled)
    // parents directly. `touched` also carries the update-path candidate: the
    // path if every delta seen for the key this commit was an update with
    // the SAME path (two derived parents echoing one source write), else
    // null (→ whole-row path []). The Map is a persistent scratch (settle
    // runs at most once per commit and never re-enters) — cleared on exit.
    const touched = (this.touchedScratch ??= new Map<RowKey, Path | null>())
    const pds = (this.pdScratch ??= new Map<RowKey, RowDelta<T>>())
    const uds = this.variant === 'union' ? (this.udScratch ??= new Map()) : null
    this.fold(b0, this.inFrom0 as DataNode<T>, touched, pds, uds)
    if (this.inMore !== null)
      for (const { from, batch } of this.inMore)
        this.fold(batch as CommitBatch<T>, from as DataNode<T>, touched, pds, uds)

    // Phase 2: one pass over touched keys against the view. Pre-state is
    // reconstructed from the deltas (pds/uds) + the already-settled parents,
    // and read BEFORE mutation, so consolidation + prev-discipline +
    // add/remove legality hold by construction.
    const out: RowDelta<T>[] = []
    for (const [k, cand] of touched) {
      const delta = this.settleKey(k, cand, pds.get(k), -1, undefined)
      if (delta !== null) out.push(delta)
    }
    touched.clear()
    pds.clear()
    if (uds !== null && uds.size > 0) uds.clear()
    this.view.maybeFlip()
    return out.length ? { seq, origin, rows: out, order: undefined, scalar: undefined } : null
  }

  // ── pre-state reconstruction (M6 P4b) ───────────────────────────────────────
  // The view stores MEMBERSHIP only, so the pre-commit exposure is derived
  // from this commit's deltas: a parent's delta for k carries its own
  // pre-state (add → didn't hold k; remove/update → held k, prev = the old
  // row); a parent without a delta is unchanged, so its CURRENT state is
  // also its pre-state (height order: parents settled before us).

  private preHasParent(i: number, k: RowKey, di: RowDelta<T> | undefined): boolean {
    if (di !== undefined) return di.op !== 'add'
    return (this.parents[i] as DataNode<T>).hasRow(k)
  }

  private preRowParent(i: number, k: RowKey, di: RowDelta<T> | undefined): T | undefined {
    if (di !== undefined) return di.op === 'add' ? undefined : di.prev
    return (this.parents[i] as DataNode<T>).rowAt(k)
  }

  // The row this view exposed for k BEFORE this commit (valid when preLive).
  // intersect/except: the primary's pre-row. union: the first parent (in
  // parent order) that held k pre-commit — the pre-exposer.
  // (union: the operand it read from is left in preAt, -1 for none)
  private preExposed(k: RowKey, pd: RowDelta<T> | undefined, ui: number, ud: RowDelta<T> | undefined): T | undefined {
    if (this.variant !== 'union') return this.preRowParent(0, k, pd)
    const uda = this.udScratch?.get(k)
    for (let i = 0; i < this.parents.length; i++) {
      const di = uda !== undefined ? uda[i] : i === ui ? ud : undefined
      if (this.preHasParent(i, k, di)) {
        this.preAt = i
        return this.preRowParent(i, k, di)
      }
    }
    this.preAt = -1
    return undefined
  }

  // One key's view transition (shared by the single-delta fast path and the
  // phase-2 loop): returns the delta or null. `pd` = the PRIMARY's delta for
  // k this commit (if any); `ui`/`ud` = the single-delta fast path's parent
  // index + delta for union pre-exposure (the fold path reads udScratch and
  // passes ui = -1).
  private settleKey(
    k: RowKey,
    cand: Path | null,
    pd: RowDelta<T> | undefined,
    ui: number,
    ud: RowDelta<T> | undefined,
  ): RowDelta<T> | null {
    // Pre-liveness: membership polarity alone for union (include-pinned; the
    // set IS the pre-state); intersect/except must also confirm k was in the
    // pre-commit UNIVERSE — a fresh primary add is NOT previously-live even
    // though an exclude set doesn't contain it.
    const preLive =
      this.variant === 'union'
        ? this.view.hasSansHost(k)
        : this.preHasParent(0, k, pd) && this.view.hasSansHost(k)
    const postLive = this.live(k)
    if (!preLive && postLive) {
      const row = this.exposed(k) as T
      this.view.add(k)
      return { op: 'add', key: k, row }
    } else if (preLive && !postLive) {
      const prev = this.preExposed(k, pd, ui, ud) as T
      // A primary REMOVE shrank the universe (purge either polarity); an
      // eviction leaves k live in the host (record per polarity).
      if (pd !== undefined && pd.op === 'remove') this.view.hostRemoved(k)
      else this.view.removeMember(k)
      // data 5: a union keeps whose row it was, for its version (versionAt)
      if (this.variant === 'union' && this.preAt >= 0) {
        if (this.gone === null) {
          this.gone = new Map()
          this.runtime.endsWithCommit(this)
        }
        this.gone.set(k, this.preAt)
      }
      return { op: 'remove', key: k, prev }
    } else if (preLive && postLive) {
      const preRow = this.preExposed(k, pd, ui, ud) as T
      const row = this.exposed(k) as T
      if (Object.is(preRow, row)) return null // phantom-update suppression
      let path: Path = cand ?? []
      // Keep a forwarded path only if the leaf genuinely changed in OUR
      // exposure (a union exposure switch can change the row while the
      // candidate leaf stays equal — that must degrade to whole-row).
      if (path.length > 0 && Object.is(leafAt(preRow, path), leafAt(row, path))) path = []
      return { op: 'update', key: k, row, prev: preRow, path }
    }
    // !preLive && !postLive: nothing surfaced here — but the UNIVERSE may
    // have changed shape: a primary add that is not a member must be
    // recorded in an exclude set (or it would be silently admitted); a
    // primary remove of a non-member purges its stale exclude entry.
    if (pd !== undefined) {
      if (pd.op === 'add') this.view.hostAddedExcluded(k)
      else if (pd.op === 'remove') this.view.hostRemoved(k)
    }
    return null
  }

  private fold(
    batch: CommitBatch<T>,
    from: DataNode<T>,
    touched: Map<RowKey, Path | null>,
    pds: Map<RowKey, RowDelta<T>>,
    uds: Map<RowKey, (RowDelta<T> | undefined)[]> | null,
  ): void {
    const isPrimary = from === this.parents[0]
    const pi = uds !== null ? this.parents.indexOf(from) : 0
    for (const d of batch.rows) {
      if (!touched.has(d.key)) {
        touched.set(d.key, d.op === 'update' ? d.path : null)
      } else {
        const prior = touched.get(d.key)
        if (!(d.op === 'update' && prior !== null && pathEq(prior as Path, d.path)))
          touched.set(d.key, null)
      }
      if (isPrimary) pds.set(d.key, d)
      if (uds !== null) {
        let arr = uds.get(d.key)
        if (arr === undefined) {
          arr = new Array(this.parents.length)
          uds.set(d.key, arr)
        }
        arr[pi] = d
      }
    }
  }
}

// ── factories + registry entries ─────────────────────────────────────────────

export function intersect<T>(primary: DataNode<T>, ...others: DataNode<T>[]): SetOpNode<T> {
  return new SetOpNode(primary.runtime, 'intersect', primary, others)
}

export function union<T>(primary: DataNode<T>, ...others: DataNode<T>[]): SetOpNode<T> {
  return new SetOpNode(primary.runtime, 'union', primary, others)
}

export function except<T>(primary: DataNode<T>, ...others: DataNode<T>[]): SetOpNode<T> {
  return new SetOpNode(primary.runtime, 'except', primary, others)
}

defineOperator({
  name: 'intersect', kind: 'set', category: 'rowop', declarative: true,
  create: (src, ...others) => intersect(src, ...others),
  dedupKey: () => null, // dedup by source identity is an API-layer concern
})
defineOperator({
  name: 'union', kind: 'set', category: 'rowop', declarative: true,
  create: (src, ...others) => union(src, ...others),
  dedupKey: () => null,
})
defineOperator({
  name: 'except', kind: 'set', category: 'rowop', declarative: true,
  create: (src, ...others) => except(src, ...others),
  dedupKey: () => null,
})
