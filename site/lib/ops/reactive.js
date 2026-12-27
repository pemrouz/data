// ops/reactive.ts — the UNIFORM reactive value-slot binder (v3's answer to
// v2's `bindReactive`, generalizing between's hidden-input-SourceNode pattern).
//
// The shape (see v3/ops/between.ts's header — the M2 precedent this module
// makes uniform): every reactive value-slot arg is mirrored into a hidden
// per-operator PARAM SourceNode that is a real SECOND PARENT of the operator
// node. Param changes therefore flow through the normal commit machinery —
// they get a real seq, consolidate to ≤1 delta per key, and inherit the
// re-entrancy discipline — without any kernel change.
//
// The bridge from the user's reactive arg (a v3 handle or raw DataNode) to
// the param source is an EffectEntry subscription (`bindParam`): effects run
// after all operator state is settled (SCHEDULE clause 4), and the write they
// issue is queued as the NEXT commit (clause 5), drained inside the same
// synchronous flush — so a bare write to the arg still settles the whole
// cascade before returning to the caller. Consequence (documented): an arg
// change and a data write issued in one batch() settle as two consecutive
// commits within one flush (data first, then the param re-select), each batch
// individually legal — the v2 contract was equally coarse.
//
// v2 semantics carried over:
// - construction-time seed is NOT emitted (v2's construction-connect-is-noop
//   rule): bindParam only subscribes; the initial value is returned to the
//   caller and baked into the node's constructor state.
// - compare (gt/lt/gte/lte) on a threshold move re-selects membership with an
//   O(N) re-scan emitting one consolidated batch of adds (newly-passing) +
//   removes (newly-failing) — the documented v2 coarse-recompute contract
//   (prefer between for a fast-moving bound over a large source: its walk is
//   O(Δ)).
// - ordered (za/az/top/limit) on a window-size move re-windows IN PLACE via
//   OrderedView's once-per-batch window reconcile — the emitted batch is the
//   window keyset diff (evictions + entrants + a coherent order script).
// - sum/avg on a column move re-aggregate from the parent snapshot and emit
//   ONE scalar delta (or nothing, when the new column happens to produce the
//   same value).
// - reactive n coerces through Number() (the v2 `limit($(n))` lesson — a
//   strict `=== n` cap never fires against a proxy); non-numeric → Infinity
//   (unbounded).
// - dedup: reactive args dedup by the BOUND NODE's identity (plus the
//   handle's key path, read off its toString), never by current value —
//   matching the plan's rule and v2's `arg[view]` identity dedup.
//
// installReactive() re-registers 'gt','lt','gte','lte','za','az','top',
// 'limit','sum','avg','between' by WRAPPING the existing registry defs
// (delegating to the original create/dedupKey whenever the value-slot arg is
// plain), via
// registry.set (defineOperator throws on duplicates). Function-slot args
// (filter(fn), map, group(fn), …) are deliberately NOT reactive — the v2
// "operators react only to args they explicitly subscribe to" rule.
//
// This module must not import v3/api (the api will import installReactive —
// see integration notes); the handle symbols are recovered via Symbol.for.

                                                                                      
import { DataNode, SourceNode, lensAt, setOwn } from '../kernel/node.js'
import { materializeOut } from '../kernel/textkeys.js'
import { connectKey } from '../kernel/paths.js'
                                                   
import { registry } from './registry.js'
                                          
import { FilterNode } from './rowops.js'
import { OrderedView, cmpBy } from './ordered.js'
                                                 
import { SumNode, AvgNode } from './aggregate.js'
import { MaxNode, MinNode } from './misc.js'
import { between, BetweenNode } from './between.js'

// The api's handle symbols (Symbol.for — global registry, so no api import).
const NODE = Symbol.for('data.v4.node')
const VALUE = Symbol.for('data.v4.value')

const PKEY = 'p' // the single key inside every hidden param SourceNode

// ── 1. reactiveArg — the normalizer ─────────────────────────────────────────

                              
                              
                                     
                                                                            
                                                                           
          
                                  
                    
 

function materializeNode(n               )          {
  if (n.noArrival) return materializeOut(n) // text keys, in one order (BACKING.md section 5)
  const snap = n.snapshot()
  const order = n.currentOrder()
  if (order !== null) return order.map((k) => snap.get(k))
  const out                          = {}
  for (const [k, v] of snap) setOwn(out, String(k), v) // a row keyed __proto__ is a field
  return out
}

export function reactiveArg(arg         )              {
  // data 5, D2: a lens (api/lens.ts) is a function, told apart by data's
  // private symbol before anything takes it for the user's; it reads as its
  // get() does. Its identity is its node and its path's exact steps, as JSON
  // gives them (each key with its type), so two paths are one argument only
  // when every step is the same: at('a', 'b') and at('a.b') are two (its
  // printed text joins the steps with '.', and made them one).
  const lens = lensAt(arg)
  if (lens !== null) {
    const n = lens.node
    return {
      isReactive: true,
      node: n,
      identity: `@${n.id}:${JSON.stringify(lens.path)}`,
      current: () => lens.read(),
    }
  }
  if (arg instanceof DataNode) {
    const n = arg
    return {
      isReactive: true,
      node: n,
      identity: `@${n.id}`,
      // scalar nodes read value(); collection nodes read the materialized
      // whole (a raw-node arg is an internal-composition convenience — the
      // public path is a handle, whose [value] already resolves paths).
      current: () => (n.kind === 'scalar' ? (n       ).value() : materializeNode(n)),
    }
  }
  if (arg !== null && typeof arg === 'object') {
    const n = (arg       )[NODE]
    if (n instanceof DataNode) {
      return {
        isReactive: true,
        node: n,
        identity: `@${n.id}:${String(arg)}`,
        current: () => (arg       )[VALUE],
      }
    }
  }
  return { isReactive: false, node: null, identity: null, current: () => arg }
}

// ── 2. bindParam — subscribe a reactive arg to an owner node ────────────────
//
// Subscribes the arg's node; a commit of that node re-reads the arg's
// current value and hands it to onChange when it moved (Object.is against
// the last value handed on, the one the owner holds: handing it again was a
// write of the same leaf into the param source, which sends nothing,
// SourceNode's clause 8 drop, or bounds equal to between's). A child handle
// of a source (plain or backed), or a lens at a path of one, is a reader of
// its row in the source's path index (kernel/paths.ts connectKey, data 5,
// D1's review), so only the commits that touch its row reach it, at the
// place an effect of the source would be told; any other arg is an
// EffectEntry on its node, told every commit. (Each was an effect, and each
// commit of its source queued one param write per view, moved or not: the
// cascade cap counts queued writes, so 1,000 such views made every write to
// the source throw the cap's error.) The construction-time seed is NOT
// emitted: connect only subscribes; the initial value is returned. The
// subscription is owned by the owner: disposing the owner (directly or via
// its scope chain, which disposes its nodes) detaches the subscription
// before the node's own teardown.

// The api's (set once at its load, ops importing no api): a child handle of
// a source as that source and its row key, else null.
let rowOfArg                                                                                    = () => null
export function setRowOfArg(fn                 )       {
  rowOfArg = fn
}

export function bindParam   (owner               , arg         , onChange                )    {
  const ra = reactiveArg(arg)
  if (!ra.isReactive) return arg     
  const argNode = ra.node                 
  if (argNode.runtime !== owner.runtime)
    throw new Error(
      `data: reactive arg (node #${argNode.id}) belongs to a different runtime than the operator it parameterizes`,
    )
  const current = ra.current
  // A view cut off as it is made (made over a held view: DataNode's
  // constructor) is told nothing, ever: it takes its argument's value now,
  // for its first state, and links to nothing. Subscribed, it would settle
  // at the argument's next change and tell its sinks, though its reads give
  // its making state; and the argument would keep it alive.
  if (owner.held) return current()     
  // data 4 (K3): the owner reads the argument's new value inside a batch
  // (clause 2), so a node made over it after a write to the argument's
  // source must keep its birth: writtenAbove walks these (kernel/node.ts)
  ;(owner.args ??= []).push(argNode)
  let last = current()      // the value the owner holds
  const tell = ()       => {
    const v = current()     
    if (Object.is(v, last)) return
    last = v
    onChange(v)
  }
  // a lens at a path of a source is the reader of its row, as a child
  // handle is: read off the lens itself (kernel's LENS), not the api's hook
  const lens = lensAt(arg)
  const row =
    lens === null
      ? rowOfArg(arg)
      : lens.source !== null && lens.path.length > 0
        ? { source: lens.source, key: lens.path[0]           }
        : null
  const handle =
    row !== null && row.source === argNode
      ? connectKey(argNode, row.key, { origin: null, apply: tell })
      : argNode.connect({ wantsOrder: false, origin: null, apply: tell })
  // dropped if the owner is cut off below a disposed node (DataNode.cutBelow)
  ;(owner.argSubs ??= []).push(handle)
  const ownerDispose = owner.dispose.bind(owner)
  owner.dispose = function () {
    handle.dispose()
    ownerDispose()
  }
  // data 4 (K3): bound inside an open batch, the value returned is the
  // arg's as the batch has it so far; a later write in the batch that puts
  // it back makes no commit of the arg's node, so nothing above would tell
  // the owner. Read it again at the batch's commit, once its views settle
  // (a change then is written as the next commit, as from the effect).
  if (argNode.runtime.midBatch)
    argNode.runtime.attachWhenSettled(() => {
      if (!owner.held) tell()
    })
  return last
}

// A reactive argument on another runtime is refused before anything is
// made: a node made first would be linked to its parent, and stay there.
function sameRuntime(src               , ra             )       {
  const n = ra.node
  if (n !== null && n.runtime !== src.runtime)
    throw new Error(
      `data: reactive arg (node #${n.id}) belongs to a different runtime than the operator it parameterizes`,
    )
}

// ── shared internals ─────────────────────────────────────────────────────────

// Split this commit's ingested inputs into (data-parent batch, param batch).
function splitInputs(node               )   
                               
                                
  {
  const dataParent = node.parents[0]
  let data                          = null
  let param                          = null
  if (node.in0 !== null) {
    if (node.inFrom0 === dataParent) data = node.in0
    else param = node.in0
  }
  if (node.inMore !== null) {
    for (const m of node.inMore) {
      if (m.from === dataParent) data = m.batch
      else param = m.batch
    }
  }
  return { data, param }
}

function lastParam(batch                  , fallback         )          {
  let v = fallback
  for (const d of batch.rows) if (d.op !== 'remove') v = (d       ).row
  return v
}

// Adopt the hidden param source as a real second parent (between's shape).
// paramSrc.height is 0, so the operator's height stays topologically valid.
// A node cut off as it was made (over a held view: DataNode's constructor)
// keeps it as a parent, as a cut-off view keeps its parents, but is not its
// child: it is told nothing (cutBelow).
function adoptParam(node               , paramSrc                 )       {
  ;(node.parents                   ).push(paramSrc)
  if (!node.held) paramSrc.children.push(node)
}

// Per-batch consolidation for membership re-selects (the delta.ts merge
// rules, local — same as between's pend).
function mergePend   (map                          , d             )       {
  const prior = map.get(d.key)
  if (prior === undefined) {
    map.set(d.key, d)
    return
  }
  if (prior.op === 'add') {
    if (d.op === 'update') map.set(d.key, { op: 'add', key: d.key, row: d.row })
    else if (d.op === 'remove') map.delete(d.key) // annihilate
  } else if (prior.op === 'update') {
    if (d.op === 'update') {
      const samePath = prior.path.length === d.path.length && prior.path.every((p, i) => p === d.path[i])
      map.set(d.key, { op: 'update', key: d.key, row: d.row, prev: prior.prev, path: samePath ? d.path : [] })
    } else if (d.op === 'remove') {
      map.set(d.key, { op: 'remove', key: d.key, prev: prior.prev })
    }
  } else {
    // prior remove
    if (d.op === 'add') map.set(d.key, { op: 'update', key: d.key, row: d.row, prev: prior.prev, path: [] })
  }
}

function publishScalar(node     , seq        , origin             )                            {
  const next = node.read()
  if (Object.is(node.cur, next)) return null
  const prev = node.cur
  node.cur = next
  return { seq, origin, rows: [], order: undefined, scalar: { prev, next } }
}

// Reactive window sizes coerce through Number() (the v2 limit($(n)) lesson);
// non-numeric (undefined, NaN-producing) → Infinity = unbounded.
export function normN(v         )         {
  const num = typeof v === 'number' ? v : Number(v)
  return Number.isNaN(num) ? Infinity : num
}

function normCol(v         )                     {
  return v === undefined || v === null ? undefined : typeof v === 'string' ? v : String(v)
}

// Projection normalization — identical to aggregate.ts's proj (unexported).
function projNorm(col                    , row     )          {
  const x = col === undefined ? row : row?.[col]
  return x === undefined || x === null ? undefined : x
}

// ── 3a. compareR — gt/lt/gte/lte with a reactive threshold ──────────────────

                                               
const CMP                                             = {
  gt: (a, b) => a > b,
  lt: (a, b) => a < b,
  gte: (a, b) => a >= b,
  lte: (a, b) => a <= b,
}

export class CompareRNode    extends FilterNode    {
                              // APPLIED threshold (as of the last settle)
                                        // TARGET threshold (post-write)
                                // read-your-writes source for mid-batch reads

  constructor(
    runtime         ,
    parent             ,
    paramSrc                     ,
    op       ,
    col        ,
    t0         ,
  ) {
    const box = { t: t0 }
    const cmp = CMP[op]
    super(runtime, parent, (row     ) => cmp(row?.[col], box.t), op)
    this.box = box
    this.paramSrc = paramSrc
    this.target = () => paramSrc.get(PKEY)
    adoptParam(this, paramSrc)
  }

  threshold()          {
    return this.target()
  }

  snapshot()                 {
    if (this.pulls) {
      // Flush-on-read against the post-write TARGET threshold (clause 2b).
      const saved = this.box.t
      this.box.t = this.target()
      try {
        return super.snapshot()
      } finally {
        this.box.t = saved
      }
    }
    return super.snapshot()
  }

  settle(seq        , origin             )                        {
    const { data, param } = splitInputs(this)
    if (data === null && param === null) return null
    const pending = new Map                     ()
    if (data !== null) {
      // Delegate the data phase to FilterNode (applied against the OLD
      // threshold — the pred closure still reads the pre-param box).
      this.in0 = data
      this.inFrom0 = this.parents[0]
      this.inMore = null
      const b = super.settle(seq, origin)
      if (b !== null) for (const d of b.rows) pending.set(d.key, d)
    }
    if (param !== null) {
      this.box.t = lastParam(param, this.box.t)
      // The documented v2 coarse-recompute contract for compare value-slots:
      // O(N) re-scan, one consolidated batch of adds (newly-passing) +
      // removes (newly-failing). mergePend composes with the data phase
      // (e.g. data-add + param-evict annihilates; data-remove + param-admit
      // becomes an update carrying the pre-batch prev).
      for (const [k, row] of this.parents[0].snapshot()                  ) {
        const was = this.view.has(k)
        const now = this.keep(row, k)
        if (was && !now) {
          const prev = this.view.get(k)     
          this.view.delete(k)
          mergePend(pending, { op: 'remove', key: k, prev })
        } else if (!was && now) {
          this.view.set(k, row)
          mergePend(pending, { op: 'add', key: k, row })
        }
      }
    }
    if (pending.size === 0) return null
    return { seq, origin, rows: [...pending.values()], order: undefined, scalar: undefined }
  }

  dispose()       {
    super.dispose()
    this.paramSrc.dispose()
  }
}

export function compareR   (src             , op       , col        , threshold         )                  {
  const ra = reactiveArg(threshold)
  sameRuntime(src, ra)
  const t0 = ra.current()
  const paramSrc = new SourceNode         (src.runtime, { [PKEY]: t0 }, `param:${op}`)
  const node = new CompareRNode   (src.runtime, src, paramSrc, op, col, t0)
  if (ra.isReactive) {
    node.target = ra.current // mid-batch reads see the arg's post-write value
    bindParam(node, threshold, (v) => paramSrc.write(PKEY, [], v))
  }
  return node
}

// ── 3b. orderedR — za/az/top/limit with a reactive window size ──────────────

                                                       

function cmpFor   (name             , by                                       )                   {
  if (name === 'limit') return () => 0 // all-ties → pure view-arrival order
  if (name === 'top') return cmpBy   ((r) => r, -1)
  if (typeof by === 'string') return cmpBy   ((row     ) => row?.[by], name === 'za' ? -1 : 1)
  const f = by                    
  return name === 'za' ? (a, b) => f(b, a) : f
}

export class OrderedRNode    extends OrderedView    {
                                        // TARGET n (post-write); this.n = APPLIED
                               

  constructor(
    runtime         ,
    parent             ,
    paramSrc                     ,
    name             ,
    cmp                  ,
    n0        ,
  ) {
    super(runtime, parent, name, cmp, n0 === Infinity ? undefined : n0)
    this.paramSrc = paramSrc
    this.target = () => paramSrc.get(PKEY)
    adoptParam(this, paramSrc)
  }

  windowSize()         {
    return normN(this.target())
  }

  currentOrder()                    {
    if (this.pulls) {
      const saved = this.n
      this.n = normN(this.target())
      try {
        return super.currentOrder()
      } finally {
        this.n = saved
      }
    }
    return super.currentOrder()
  }

  snapshot()                 {
    if (this.pulls) {
      const saved = this.n
      this.n = normN(this.target())
      try {
        return super.snapshot()
      } finally {
        this.n = saved
      }
    }
    return super.snapshot()
  }

  settle(seq        , origin             )                        {
    const { data, param } = splitInputs(this)
    if (data === null && param === null) return null
    // Apply the new n FIRST, then run OrderedView's single once-per-batch
    // window reconcile: a pure resize emits exactly the window keyset diff
    // (tail evictions or entrants + a coherent order script); a combined
    // data + resize commit is one legal consolidated batch.
    if (param !== null) this.n = normN(lastParam(param, this.n))
    this.in0 = data ?? { seq, origin, rows: [], order: undefined, scalar: undefined }
    this.inFrom0 = this.parents[0]
    this.inMore = null
    return super.settle(seq, origin)
  }

  dispose()       {
    super.dispose()
    this.paramSrc.dispose()
  }
}

export function orderedR   (
  src             ,
  by                                       ,
  n         ,
  name              = 'az',
)                  {
  const ra = reactiveArg(n)
  sameRuntime(src, ra)
  const n0 = ra.current()
  const paramSrc = new SourceNode         (src.runtime, { [PKEY]: n0 }, `param:${name}`)
  const node = new OrderedRNode   (src.runtime, src, paramSrc, name, cmpFor   (name, by), normN(n0))
  if (ra.isReactive) {
    node.target = ra.current
    bindParam(node, n, (v) => paramSrc.write(PKEY, [], v))
  }
  return node
}

// ── 3c. sumR / avgR — aggregates with a reactive column ─────────────────────
//
// On a column move: rebuild the tracked projection set + accumulators from
// the parent's (already-settled, post-batch) snapshot and emit ONE scalar
// delta. A data-only commit delegates to the incremental O(Δ) base path.

export class SumRNode    extends SumNode    {
                                       
                               

  constructor(runtime         , parent             , paramSrc                     , col0                    ) {
    super(runtime, parent, 'sum', col0, null) // a column that can change reads the whole row (BACKING.md section 6)
    this.paramSrc = paramSrc
    this.target = () => paramSrc.get(PKEY)
    adoptParam(this, paramSrc)
  }

  column()                     {
    return normCol(this.target())
  }

          rebuild()       {
    this.tracked = new Map()
    this.total = 0
    for (const [k, row] of this.parents[0].snapshot()                        ) {
      const x = projNorm(this.col, row)
      if (x !== undefined) {
        this.tracked.set(k, x)
        this.total += +(x       )
      }
    }
  }

  value()          {
    if (!this.pulls) return this.cur
    const saved = this.col
    this.col = normCol(this.target())
    try {
      return this.recompute(this.parents[0].snapshot()                        )
    } finally {
      this.col = saved
    }
  }

  settle(seq        , origin             )                            {
    const { data, param } = splitInputs(this)
    if (data === null && param === null) return null
    if (param !== null) {
      // The rebuild reads the parent's post-batch snapshot, which already
      // reflects any data deltas from this commit — subsumes the data batch.
      this.col = normCol(lastParam(param, this.col))
      this.rebuild()
      return publishScalar(this, seq, origin)
    }
    this.in0 = data
    this.inFrom0 = this.parents[0]
    this.inMore = null
    return super.settle(seq, origin)
  }

  dispose()       {
    super.dispose()
    this.paramSrc.dispose()
  }
}

export class AvgRNode    extends AvgNode    {
                                       
                               

  constructor(runtime         , parent             , paramSrc                     , col0                    ) {
    super(runtime, parent, 'avg', col0, null) // a column that can change reads the whole row (BACKING.md section 6)
    this.paramSrc = paramSrc
    this.target = () => paramSrc.get(PKEY)
    adoptParam(this, paramSrc)
  }

  column()                     {
    return normCol(this.target())
  }

          rebuild()       {
    this.tracked = new Map()
    this.total = 0
    this.count = 0
    for (const [k, row] of this.parents[0].snapshot()                        ) {
      const x = projNorm(this.col, row)
      if (x !== undefined) {
        this.tracked.set(k, x)
        this.total += +(x       )
        this.count++
      }
    }
  }

  value()          {
    if (!this.pulls) return this.cur
    const saved = this.col
    this.col = normCol(this.target())
    try {
      return this.recompute(this.parents[0].snapshot()                        )
    } finally {
      this.col = saved
    }
  }

  settle(seq        , origin             )                            {
    const { data, param } = splitInputs(this)
    if (data === null && param === null) return null
    if (param !== null) {
      this.col = normCol(lastParam(param, this.col))
      this.rebuild()
      return publishScalar(this, seq, origin)
    }
    this.in0 = data
    this.inFrom0 = this.parents[0]
    this.inMore = null
    return super.settle(seq, origin)
  }

  dispose()       {
    super.dispose()
    this.paramSrc.dispose()
  }
}

export function sumR   (src             , col         )              {
  const ra = reactiveArg(col)
  sameRuntime(src, ra)
  const c0 = normCol(ra.current())
  const paramSrc = new SourceNode         (src.runtime, { [PKEY]: ra.current() }, 'param:sum')
  const node = new SumRNode   (src.runtime, src, paramSrc, c0)
  if (ra.isReactive) {
    node.target = ra.current
    bindParam(node, col, (v) => paramSrc.write(PKEY, [], v))
  }
  return node
}

export function avgR   (src             , col         )              {
  const ra = reactiveArg(col)
  sameRuntime(src, ra)
  const c0 = normCol(ra.current())
  const paramSrc = new SourceNode         (src.runtime, { [PKEY]: ra.current() }, 'param:avg')
  const node = new AvgRNode   (src.runtime, src, paramSrc, c0)
  if (ra.isReactive) {
    node.target = ra.current
    bindParam(node, col, (v) => paramSrc.write(PKEY, [], v))
  }
  return node
}

// ── 3d. maxR / minR — extrema with a reactive column ─────────────────────────
//
// Same param-source shape as sumR/avgR, but TrackedScalarNode's projFn CLOSES
// OVER the construction-time column, so a column move must re-mint the
// projection before rebuilding tracked/best from the parent's post-batch
// snapshot. Was STATUS gap 3's "wrap max/min in installReactive" (a reactive
// column arg used to project every row through r?.[proxy] → undefined → a
// silently-undefined extremum).

function reprojected(node     , col                    )       {
  node.col = col
  const base = col === undefined ? (r     ) => r : (r     ) => r?.[col]
  node.projFn = (row     ) => {
    const x = base(row)
    return x === undefined || x === null ? undefined : x
  }
}

function extremumRebuild(node     )       {
  node.tracked = new Map()
  node.best = undefined
  node.stale = true // read() rescans tracked — one O(n) pass, same as an eviction
  for (const [k, row] of node.parents[0].snapshot()                        ) {
    const x = node.projFn(row)
    if (x !== undefined) node.tracked.set(k, x)
  }
}

function extremumValue(node     )          {
  if (!node.pulls) return node.cur
  const savedCol = node.col
  const savedProj = node.projFn
  reprojected(node, normCol(node.target()))
  try {
    return node.recompute(node.parents[0].snapshot()                        )
  } finally {
    node.col = savedCol
    node.projFn = savedProj
  }
}

export class MaxRNode    extends MaxNode    {
                                       
                               

  constructor(runtime         , parent             , paramSrc                     , col0                    ) {
    super(runtime, parent, col0, null) // a column that can change reads the whole row (BACKING.md section 6)
    this.paramSrc = paramSrc
    this.target = () => paramSrc.get(PKEY)
    adoptParam(this, paramSrc)
  }

  column()                     {
    return normCol(this.target())
  }

  value()          {
    return extremumValue(this)
  }

  settle(seq        , origin             )                            {
    const { data, param } = splitInputs(this)
    if (data === null && param === null) return null
    if (param !== null) {
      // The rebuild reads the parent's post-batch snapshot — subsumes any
      // data batch from the same commit (the sumR/avgR discipline).
      reprojected(this, normCol(lastParam(param, this.col)))
      extremumRebuild(this)
      return publishScalar(this, seq, origin)
    }
    this.in0 = data
    this.inFrom0 = this.parents[0]
    this.inMore = null
    return super.settle(seq, origin)
  }

  dispose()       {
    super.dispose()
    this.paramSrc.dispose()
  }
}

export class MinRNode    extends MinNode    {
                                       
                               

  constructor(runtime         , parent             , paramSrc                     , col0                    ) {
    super(runtime, parent, col0, null) // a column that can change reads the whole row (BACKING.md section 6)
    this.paramSrc = paramSrc
    this.target = () => paramSrc.get(PKEY)
    adoptParam(this, paramSrc)
  }

  column()                     {
    return normCol(this.target())
  }

  value()          {
    return extremumValue(this)
  }

  settle(seq        , origin             )                            {
    const { data, param } = splitInputs(this)
    if (data === null && param === null) return null
    if (param !== null) {
      reprojected(this, normCol(lastParam(param, this.col)))
      extremumRebuild(this)
      return publishScalar(this, seq, origin)
    }
    this.in0 = data
    this.inFrom0 = this.parents[0]
    this.inMore = null
    return super.settle(seq, origin)
  }

  dispose()       {
    super.dispose()
    this.paramSrc.dispose()
  }
}

export function maxR   (src             , col         )              {
  const ra = reactiveArg(col)
  sameRuntime(src, ra)
  const paramSrc = new SourceNode         (src.runtime, { [PKEY]: ra.current() }, 'param:max')
  const node = new MaxRNode   (src.runtime, src, paramSrc, normCol(ra.current()))
  if (ra.isReactive) {
    node.target = ra.current
    bindParam(node, col, (v) => paramSrc.write(PKEY, [], v))
  }
  return node
}

export function minR   (src             , col         )              {
  const ra = reactiveArg(col)
  sameRuntime(src, ra)
  const paramSrc = new SourceNode         (src.runtime, { [PKEY]: ra.current() }, 'param:min')
  const node = new MinRNode   (src.runtime, src, paramSrc, normCol(ra.current()))
  if (ra.isReactive) {
    node.target = ra.current
    bindParam(node, col, (v) => paramSrc.write(PKEY, [], v))
  }
  return node
}

// ── 4. installReactive — wrap the registry entries ──────────────────────────

// ── betweenR — reactive bounds on between ────────────────────────────────────
//
// The one reactive slot that needs NO hidden param source of its own:
// BetweenNode already routes bounds through an internal SourceNode (the M2
// precedent this module generalized), and setBounds is the O(Δ) brush walk —
// so a reactive bounds arg binds straight onto it. This is the crossfilter
// idiom: `flights.between('date', filters.date)` — every write to the
// filters tuple re-selects only the rows whose col value crossed a boundary.
// An empty/non-array leaf ([] = unfiltered, the v2 contract) opens to ±∞.

const normBounds = (b         )                              =>
  Array.isArray(b) ? (b                      ) : []

export function betweenR   (src             , col        , arg         )                 {
  const ra = reactiveArg(arg)
  sameRuntime(src, ra)
  const node = between(src, col, normBounds(ra.current()))
  bindParam(node, arg, (b         ) => node.setBounds(normBounds(b)))
  return node
}

function wrapDef(
  name        ,
  reactiveCreate                                                           ,
  // undefined = arg is plain, delegate to the original dedupKey;
  // string/null = the reactive key (null = never dedup).
  reactiveKey                                            ,
)       {
  const orig = registry.get(name)
  if (orig === undefined) throw new Error(`data: installReactive — operator ${name} is not registered`)
  const def        = {
    name: orig.name,
    kind: orig.kind,
    category: orig.category,
    declarative: orig.declarative,
    create: (src               , ...args       ) => reactiveCreate(src, args) ?? orig.create(src, ...args),
    dedupKey: (...args       ) => {
      const k = reactiveKey(args)
      if (k !== undefined) return k
      return orig.dedupKey ? orig.dedupKey(...args) : null
    },
  }
  registry.set(name, def) // defineOperator throws on duplicates — override directly
}

let installed = false

export function installReactive()       {
  if (installed) return
  installed = true

  for (const op of ['gt', 'lt', 'gte', 'lte']         ) {
    wrapDef(
      op,
      (src, [col, threshold]) => (reactiveArg(threshold).isReactive ? compareR(src, op, col, threshold) : null),
      ([col, threshold]) => {
        const ra = reactiveArg(threshold)
        if (!ra.isReactive) return undefined
        return typeof col === 'string' ? `${op}:${col}:${ra.identity}` : null
      },
    )
  }

  for (const name of ['az', 'za']         ) {
    wrapDef(
      name,
      (src, [by, n]) => (reactiveArg(n).isReactive ? orderedR(src, by, n, name) : null),
      ([by, n]) => {
        const ra = reactiveArg(n)
        if (!ra.isReactive) return undefined
        return typeof by === 'string' ? `${name}:${by}:${ra.identity}` : null // comparator by → never dedup
      },
    )
  }

  for (const name of ['top', 'limit']         ) {
    wrapDef(
      name,
      (src, [n]) => (reactiveArg(n).isReactive ? orderedR(src, undefined, n, name) : null),
      ([n]) => {
        const ra = reactiveArg(n)
        return ra.isReactive ? `${name}:${ra.identity}` : undefined
      },
    )
  }

  for (const name of ['sum', 'avg']         ) {
    wrapDef(
      name,
      (src, [col]) =>
        reactiveArg(col).isReactive ? (name === 'sum' ? sumR(src, col) : avgR(src, col)) : null,
      ([col]) => {
        const ra = reactiveArg(col)
        return ra.isReactive ? `${name}:${ra.identity}` : undefined
      },
    )
  }

  for (const name of ['max', 'min']         ) {
    wrapDef(
      name,
      (src, [col]) =>
        reactiveArg(col).isReactive ? (name === 'max' ? maxR(src, col) : minR(src, col)) : null,
      ([col]) => {
        const ra = reactiveArg(col)
        return ra.isReactive ? `${name}:${ra.identity}` : undefined
      },
    )
  }

  wrapDef(
    'between',
    (src, [col, bounds]) => (reactiveArg(bounds).isReactive ? betweenR(src, col, bounds) : null),
    ([col, bounds]) => {
      const ra = reactiveArg(bounds)
      if (!ra.isReactive) return undefined
      return typeof col === 'string' ? `between:${col}:${ra.identity}` : null
    },
  )
}
