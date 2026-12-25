// api — the public surface: $(value) returns a NON-CALLABLE, NON-THENABLE
// handle. Property sugar reads children for every name outside the versioned
// RESERVED set; get(key) is the total, collision-free child read; writes are
// METHODS ONLY (update/set/insert/remove/patch — bare assignment throws with
// guidance); operator methods are generated from the registry (one source of
// truth — drift is impossible); [value] reads the dense plain snapshot.
//
// Import order note: importing this module installs the operator modules
// (static imports, no side-effect registration protocol — tree-shakers see
// real imports).

import '../ops/rowops.js'
import '../ops/aggregate.js'
import '../ops/between.js'
import '../ops/setops.js'
import '../ops/bucket.js'
import '../ops/ordered.js'
import '../ops/misc.js'
import '../ops/quantile.js'

import { registry } from '../ops/registry.js'
import { Runtime } from '../kernel/runtime.js'
import { DataNode, SourceNode, attachSettled, handOut, leafAt, lensAt, makeAll } from '../kernel/node.js'
                                                                        
import { RESERVED,                     } from '../contract/index.js'
                                                                               
import { V2RecordSink, PathRecords, materialize,                 } from '../compat/v2-records.js'
import { Scope, currentScope, runInScope } from '../kernel/scope.js'
import { installReactive, setRowOfArg } from '../ops/reactive.js'
import { mirror as makeMirror, MirrorNode, raf as rafWriter } from '../render/index.js'
import { ingest as seamIngest, versionOf as sourceVersionOf,                   } from '../seam/index.js'
import { BackedSource } from '../seam/backed.js'
import { commitSink,             } from '../seam/commit.js'
import { outward, keyIn, keyOut, eachOut, edgeKeyOut, materializeOut, readable,              } from '../kernel/textkeys.js'
import { connectKey } from '../kernel/paths.js'
import { bytesPerRow as storeBytesPerRow } from '../kernel/bytes.js'
                                                    
// data 5: the backing's calls, for a shell that implements them (fero
// imports this one entry from source); their shipped twins are in
// types/public.d.ts
                                                                                
// data 5 (data-sink.1 to .4): what a function sink is handed
                                                          
// data 5 (data-contract.1): the exact id of this build, a digest that moves
// whenever the fold could change (contract/build-id.mjs writes it)
export { BUILD_ID } from '../contract/build.js'

installReactive() // reactive value-slot args on gt/lt/gte/lte/za/az/top/limit/sum/avg
// a reactive argument given as a child handle of a source is a reader of its
// row in the source's path index (ops/reactive.ts bindParam)
setRowOfArg((arg) => {
  const st = arg !== null && typeof arg === 'object' ? ((arg       )[HANDLE]                           ) : undefined
  return st !== undefined && st.source !== null && st.path.length > 0 ? { source: st.source, key: st.path[0]           } : null
})

export { render, el, text, list, bind, component, boundary } from '../render/index.js'
export { HTML, SVG, normChildren } from '../render/builders.js'
export { h, Fragment, For, ErrorBoundary } from '../jsx/index.js'
// The component-lifecycle hook: registers a cleanup on the AMBIENT scope
// (a component invocation, a render mount) — see kernel/scope.ts.
export { onCleanup } from '../kernel/scope.js'
// The automatic-runtime verbs live on the MAIN entry too: api/jsx-runtime.ts
// (the data/jsx-runtime entry) re-exports them from the same jsx/runtime.ts
// module, so classic/automatic interop shares one module instance — and dist
// mirrors the tree file-for-file (build.mjs), so that holds on npm as well.
export { jsx, jsxs, jsxDEV } from '../jsx/runtime.js'
export { ingest, fromAsync, exportContract, InMemoryBacking, lane, HOT, wireSink, mount } from '../seam/index.js'
// Devtools-support re-exports: the devtools layer and its consumers need these
// BY VALUE (instanceof DataNode, the Runtime class), reachable from the main
// entry so nobody imports kernel paths of their own — one module instance,
// whatever path reaches it (dist is one module per source file, no bundle to
// duplicate a kernel into). Not part of the documented consumer surface.
export { DataNode } from '../kernel/node.js'
export { Runtime } from '../kernel/runtime.js'
export { materialize } from '../compat/v2-records.js'
export { domLinks, liveLists } from '../render/index.js'

export const value = Symbol.for('data.v4.value')
export const node = Symbol.for('data.v4.node')

// The module's default runtime: runtime() and batch() are always on it, a
// source given another runtime ($(value, { runtime }), backed(backing,
// { runtime })) included. A batch on another runtime is that runtime's own
// batch(fn).
const defaultRuntime = new Runtime()
export function runtime()          {
  return defaultRuntime
}

export function batch   (fn         )    {
  return defaultRuntime.batch(fn)
}

// data 5, D2 (B4; the lens frame's L8 (b)): views owned. scope(fn) runs fn
// at once in a new scope and gives back its end. Every view, link and sink
// made while fn runs belongs to that scope (a node joins the scope current
// when it is made), and end() ends them all: each view is disposed, so
// every view whose rows come from it is cut off (SCHEDULE clauses 2b, 4 and
// 7), and no sink or link of them is called after. The scope is a child of
// the scope current at the call (a component, a render mount, another
// scope(fn)), so it ends with it too. end is bound, safe twice, and lets
// its parent go of it; fn is handed end as well, so it can end its own
// scope later. A view made after an await inside fn joins no scope: the
// scope is current only while fn runs. If fn throws, its scope ends and
// the throw goes on (with the end's own, one AggregateError, fn's first).
export function scope(fn                              )             {
  if (typeof fn !== 'function' || lensAt(fn) !== null || (fn       )[node] !== undefined)
    throw new Error('data: scope(fn) takes a function: const end = scope(() => { …views and links… }) gives back their end')
  const parent = currentScope()
  const s = new Scope(parent)
  let ended = false
  const end = ()       => {
    if (ended) return
    ended = true
    parent?.delete(s)
    s.dispose()
  }
  try {
    runInScope(s, () => fn(end))
  } catch (e) {
    try {
      end()
    } catch (e2) {
      throw new AggregateError([e, e2], "data: scope(fn)'s function threw, and ending its scope threw too: both errors are here, the function's first")
    }
    throw e
  }
  return end
}

// ── handle internals ─────────────────────────────────────────────────────────

                       
                     
                                                                          
                                                                          
                                                                          
                                                                      
                                                    
            
                                                                               
                                                                         
                                                                             
                                                                           
                                                
                                                                                      
                                                                                    
                                                                                  
 

const HANDLE = Symbol('data.v4.handle')

function reserved(name        )          {
  return RESERVED.has(name)
}

// data 5 (data-sink.3): every read that gives rows to the app hands them
// out, so each is frozen deeply then (kernel handOut), and not before. The
// container a collection read makes is the reader's own, new each read,
// and stays as it is; a scalar's value is not a row and is not frozen.
function readAt(state             )          {
  if (state.path.length === 0) {
    const n = state.node
    if (n.kind === 'scalar') {
      // a scalar a backed source's fault spoiled is not read (BACKING.md section 4)
      if (n.spoiledBy !== null) n.spoiledBy.assertUsable()
      return (n       ).value()
    }
    if (!n.noArrival) {
      const snap = n.snapshot()
      for (const row of snap.values()) handOut(row)
      return materialize(snap, n.currentOrder())
    }
    // a numbered node's read has text keys, and a node with no arrival
    // order gives its keys in one order (BACKING.md section 5); a backed
    // source's read is a new frozen value (section 4): its rows come frozen
    // from their bytes, and so does the container
    const v = materializeOut(n)
    if (n instanceof BackedSource) return Object.freeze(v)
    const rows = v                           
    for (const k in rows) handOut(rows[k])
    return v
  }
  const src = state.source 
  const key = state.path[0]          
  const row = src.get(key)
  return handOut(state.path.length === 1 ? row : leafAt(row, state.path.slice(1)))
}

function childState(parent             , name        )              {
  if (parent.node.kind === 'scalar')
    throw new Error(`data: scalar views have no children (reading .${name})`)
  if (parent.source === null && parent.path.length === 0 && parent.node instanceof SourceNode) {
    // root source handle
    return { node: parent.node, source: parent.node, path: [name], children: null, dedup: null, methods: null }
  }
  if (parent.source !== null) {
    return { node: parent.node, source: parent.source, path: [...parent.path, name], children: null, dedup: null, methods: null }
  }
  // child of an operator view: readable snapshot projection, writes throw.
  // The path EXTENDS the parent's — a nested read (counts.get(tn).get('value'),
  // the length(fn)-bucket idiom) used to drop the parent segment and silently
  // read undefined; childRead already walks deep paths via leafAt.
  return {
    node: parent.node,
    source: null,
    path: [...parent.path, name],
    children: null,
    dedup: null,
    methods: null,
  }
}

function childRead(state             )          {
  if (state.source !== null) return readAt(state)
  // operator-view child: read through the materialized snapshot
  const n = state.node
  if (n.noArrival) readable(n) // a broken source's view, or a disposed one, is not read
  if (n.domain !== null) {
    // a numbered view: the text key becomes a row number (numOf), then one
    // row read; no snapshot, no listener
    const num = keyIn(n, String(state.path[0]))
    const row = num === -1 ? undefined : n.rowAt(num)
    return handOut(state.path.length === 1 ? row : leafAt(row, state.path.slice(1)))
  }
  const snap = n.snapshot()
  const key = state.path[0]          
  const row = snap.has(key) ? snap.get(key) : snap.get(String(key)) ?? snap.get(Number(key))
  return handOut(state.path.length === 1 ? row : leafAt(row, state.path.slice(1)))
}

// key coercion: array-born sources mint integer keys; property sugar always
// arrives as strings. A source with an order channel resolves numeric-looking
// names positionally? NO — positional addressing is a lens concern; the sugar
// addresses KEYS. For array-born sources a numeric-looking name addresses the
// minted integer key.
function coerceKey(state             , name        )         {
  const src = state.source
  if (src !== null && state.path.length === 0 && src.currentOrder() !== null && /^\d+$/.test(name))
    return Number(name)
  return name
}

const EMPTY_PATH       = Object.freeze([])                   

// W14: the subtree-scoped record subscription. Subscribes the ROOT source
// and projects only the deltas touching state.path, re-keyed RELATIVE to the
// subtree: an edit at/below it emits its relative path; a write ABOVE it
// (ancestor replace, whole-row update, row add) diffs the subtree leaf and
// emits a root-relative update — or a remove when the leaf vanished (at the
// leaf layer absence ≡ undefined, clause 10c). Row-level removes emit
// {type:'remove', key:[]}. opts: origin (kernel suppression), clone
// (default v2-parity true), initial (default true: one opening
// {key:[], value: current} record). data 5 (D1): the reader is filed by its
// key in the source's path index (kernel/paths.ts connectKey) and told only
// the delta of its key, at the place and in the order an effect of the
// source would be; a backed source's reader names the text key.
function connectPath(
  state             ,
  out                             ,
  opts            ,
)                     {
  const src = state.source 
  src.assertUsable() // a broken backed source throws now, not at a deferred attach
  const key = state.path[0]          
  const rest = state.path.length === 1 ? EMPTY_PATH : state.path.slice(1)
  const clone = opts.clone === false ? asIs : cloned
  const origin = opts.origin ?? null
  // attachSettled: a mid-batch attach defers initial-record + connect to the
  // batch's commit (clause 7 — no half-applied snapshot, no redelivery).
  return attachSettled(src.runtime, () => {
    if (opts.initial !== false) out({ type: 'update', key: [], value: clone(readAt(state)) })
    // a backed source's: the text key, the rows made
    return connectKey(src, key, new PathRecords(out, rest, clone, origin))
  })
}

// connectPath's records, clone-free or not (one function each, shared)
const asIs =    (v   )    => v
const cloned =    (v   )    => (v === undefined ? v : (structuredClone(v)     ))

function writeTarget(state             )                                                                       {
  if (state.source === null || state.path.length === 0)
    throw new Error(
      'data: this view is a derived projection — write through its source (operator views are read-only)',
    )
  return {
    src: state.source,
    key: state.path[0]          ,
    sub: state.path.length === 1 ? EMPTY_PATH : state.path.slice(1),
  }
}

// ── the built-in method surface (everything non-operator in RESERVED) ────────
//
// Methods are minted ONE AT A TIME on first access (the get trap caches them
// per state, so h.set === h.set and extraction keeps working) instead of as an
// eager 14-closure suite per handle — a leaf handle used once for
// get(k).remove() allocates exactly one closure.

const BUILTIN = new Set([
  'get', 'snapshot', 'update', 'set', 'insert', 'remove', 'patch', 'connect',
  'dispose', 'mirror', 'raf', 'first', 'last', 'ingest', 'sink', 'promote', 'each', 'rowCount',
])

function doUpdate(state             , v         )       {
  if (state.path.length === 0 && state.node instanceof SourceNode)
    throw new Error('data: whole-source update — write [value] semantics not yet supported; use per-key writes or batch()')
  const { src, key, sub } = writeTarget(state)
  src.write(key, sub, v)
}

// The verbs that write: on a backed source (data 5) each throws, naming the
// backing — its rows change only in the backing (BACKING.md section 8).
const WRITE_VERBS = new Set(['update', 'set', 'insert', 'remove', 'patch', 'ingest', 'promote', 'raf'])

function refusedOnBacked(name        )              {
  return () => {
    throw new Error(
      `data: ${name}() on a backed source — its rows change only in its backing, and reach data through the backing's takes`,
    )
  }
}

// self: the handle the method was read from (one handle a state), which a
// function sink is handed as its value
function makeMethod(state             , name        , self          )                          {
  if (state.node instanceof BackedSource && WRITE_VERBS.has(name)) return refusedOnBacked(name)
  switch (name) {
    case 'get':
      return (k                 ) => childHandle(state, String(k))
    case 'snapshot':
      // W9: snapshot({freeze: true}) hands out a SAFE value — the container
      // is fresh per call (as always) and every row is DEEP-FROZEN, so "give
      // the caller a value" stops costing a structuredClone of the resource.
      // Safe by the path-copy law: the kernel never mutates a row in place
      // (writes mint fresh objects along the written path and only READ
      // off-path subtrees), so freezing a store-held row can never break a
      // later write. A part already frozen is not walked again (kernel
      // handOut). Honest consequence: those row OBJECTS stay frozen for
      // every later reader (they were never legally mutable — the freeze
      // turns silent corruption into a loud strict-mode throw).
      // data 5: readAt has frozen the rows already (data-sink.3), so
      // { freeze: true } freezes the container (and a scalar's value when
      // it is plain data: handOut leaves anything else as it is).
      return (opts                       ) => {
        const v = readAt(state)
        return opts?.freeze === true ? handOut(v) : v
      }
    case 'update':
      return (v         ) => doUpdate(state, v)
    case 'set':
      return (k         , v          ) => {
        // mirror repoint: mirrorHandle.set(otherViewHandle) — single object arg
        if (state.node instanceof MirrorNode && state.path.length === 0 && v === undefined && k !== null && typeof k === 'object') {
          state.node.set((k       )[node] ?? k)
          return
        }
        if (state.source !== null && state.path.length === 0) {
          state.source.write(coerceKey(state, String(k)), [], v)
          return
        }
        const { src, key, sub } = writeTarget(state)
        src.write(key, [...sub, String(k)], v)
      }
    case 'insert':
      return (v         , at         ) => {
        if (!(state.node instanceof SourceNode) || state.path.length > 0)
          throw new Error('data: insert() applies to a source root')
        return state.node.insert(v, at)
      }
    case 'remove':
      return () => {
        // Row detach at depth 1; nested FIELD deletion deeper (W3a) — the
        // property is removed from the row (enumeration changes; an absent
        // ancestor or un-owned leaf is an idempotent no-op, clause 10).
        const { src, key, sub } = writeTarget(state)
        src.remove(key, sub.length > 0 ? sub : undefined)
      }
    case 'patch':
      return (pairs                                                  ) => {
        if (!(state.node instanceof SourceNode) || state.path.length > 0)
          throw new Error('data: patch() applies to a source root')
        // Tuple-shape fail-fast BEFORE any write. v2's flat form
        // patch(['k1', v1, 'k2', v2]) is worse than a clean throw here: strings
        // are iterable, so destructuring a string element commits a GARBAGE row
        // char-wise ({ s:'t', o:'p' }) — silently for 2-char-key shapes.
        for (const p of pairs)
          if (!Array.isArray(p) || p.length !== 2)
            throw new Error(
              "data: patch() takes [key, row] TUPLE pairs — patch([[k1, v1], [k2, v2]]); v2's flat [k1, v1, k2, v2] array form is gone",
            )
        const src = state.node                   
        src.runtime.batch(() => {
          for (const [k, v] of pairs) src.write(coerceKey(state, String(k)), [], v)
        })
      }
    case 'connect':
      return (a         , b          , c          )                     => {
        const n = state.node
        if (state.path.length > 0) {
          // W14: PER-PATH connect — a subtree-scoped record subscription on a
          // SOURCE child (depth 1 = partition-scoped: fero's per-client
          // read() projections and spoke mirrors; deeper = the deep-scalar
          // emission mode). Records are RELATIVE to the subtree root.
          if (state.source === null)
            throw new Error('data: connect() on an operator-view child is not supported — connect the view and filter records')
          if (Array.isArray(a) && (b === undefined || (typeof b === 'object' && b !== null)))
            return connectPath(state, (r) => (a                    ).push(r), (b              ) ?? {})
          if (typeof a === 'object' && a !== null && typeof b === 'function')
            return connectPath(state, b                               , (c              ) ?? {})
          if (typeof a === 'object' && a !== null && typeof b === 'string') {
            const obj = a                           
            obj[b] = readAt(state)
            return connectPath(state, () => { obj[b] = readAt(state) }, { clone: false, initial: false })
          }
          throw new Error('data: connect(fn) is not a valid sink — use connect(anchor, fn), connect([]), or connect(obj, prop)')
        }
        // W2: the record forms take trailing options {origin, clone, initial} —
        // origin-token echo suppression and the clone-free/by-ref mode on the
        // PUBLIC surface (no more Symbol.for node reach-through for fero).
        // attachSettled on every root form: the sink constructor / mirror
        // seed reads the snapshot, so a mid-batch attach defers the whole
        // thing to the batch's commit (clause 7 — no overlap, no gap).
        n.assertUsable() // a broken backed source throws now, not at a deferred attach
        // A numbered view's records come through its translator (text keys).
        if (Array.isArray(a) && (b === undefined || (typeof b === 'object' && b !== null))) {
          return attachSettled(n.runtime, () =>
            connectOut(n, (e) => new V2RecordSink(e, (r                ) => (a                    ).push(r), (b              ) ?? {})),
          )
        }
        if (typeof a === 'object' && a !== null && typeof b === 'function') {
          return attachSettled(n.runtime, () =>
            connectOut(n, (e) => new V2RecordSink(e, b                               , (c              ) ?? {})),
          )
        }
        if (typeof a === 'object' && a !== null && typeof b === 'string') {
          // reads the whole value per commit (readAt: text keys); no key of
          // the batch leaves, so it listens to the view itself
          const obj = a                           
          return attachSettled(n.runtime, () => {
            obj[b] = readAt(state)
            return n.connect({
              wantsOrder: false,
              origin: null,
              apply: () => {
                obj[b] = readAt(state)
              },
            })
          })
        }
        throw new Error(
          'data: connect(fn) is not a valid sink — use connect(anchor, fn) for records, connect([]) for an array, or connect(obj, prop) to mirror',
        )
      }
    case 'dispose':
      return () => state.node.dispose()
    case 'mirror':
      return () => {
        if (state.path.length > 0) throw new Error('data: mirror() applies to a view, not a child path')
        return handleFor(makeAll(() => makeMirror(state.node)))
      }
    case 'raf':
      return () => rafWriter((v         ) => doUpdate(state, v))
    case 'first':
      return () => {
        if (state.path.length > 0) throw new Error('data: first() applies to a view, not a child path')
        const n = state.node
        if (n instanceof BackedSource) return childHandle(state, n.edgeKey(true) ?? '0') // the smallest text key
        const order = n.currentOrder()
        // a view with no arrival order (numbered): the first of its order,
        // or its smallest key as text
        if (n.noArrival) return childHandle(state, (order ? (order.length > 0 ? String(keyOut(n, order[0])) : undefined) : edgeKeyOut(n, true)) ?? '0')
        const k = order ? order[0] : n.snapshot().keys().next().value
        return childHandle(state, String(k ?? 0))
      }
    case 'last':
      return () => {
        if (state.path.length > 0) throw new Error('data: last() applies to a view, not a child path')
        const n = state.node
        if (n instanceof BackedSource) return childHandle(state, n.edgeKey(false) ?? '0') // the largest text key
        const order = n.currentOrder()
        if (n.noArrival) return childHandle(state, (order ? (order.length > 0 ? String(keyOut(n, order[order.length - 1])) : undefined) : edgeKeyOut(n, false)) ?? '0')
        let k                    
        if (order) k = order[order.length - 1]
        else for (k of n.snapshot().keys());
        return childHandle(state, String(k ?? 0))
      }
    case 'ingest':
      return (records         , opts          ) => {
        if (!(state.node instanceof SourceNode) || state.path.length > 0)
          throw new Error('data: ingest() applies to a source root')
        return seamIngest(state.node, records       , opts       )
      }
    case 'each':
      // W9: the NO-COPY read protocol on the public handle — one-pass row
      // visitation without materializing a snapshot container (~5× the
      // copy-then-iterate cost at 10k rows; kernel node.each). Root views
      // only; contract: do NOT mutate the view inside fn.
      return (fn                                     ) => {
        if (state.path.length > 0) throw new Error('data: each() applies to a view, not a child path')
        if (state.node.kind === 'scalar') throw new Error('data: each() applies to collection views — read a scalar via [value]')
        eachOut(state.node, (k, row) => fn(k, handOut(row))) // text keys on a numbered view; each row handed out
      }
    case 'rowCount':
      // W9: live row count without a snapshot — O(1) on stores/materialized views.
      return () => {
        if (state.path.length > 0) throw new Error('data: rowCount() applies to a view, not a child path')
        if (state.node.kind === 'scalar') throw new Error('data: rowCount() applies to collection views')
        return state.node.rowCount()
      }
    case 'promote':
      // W11: pre-pay the adoption spike at boot (seed-then-serve flows).
      return () => {
        if (!(state.node instanceof SourceNode) || state.path.length > 0)
          throw new Error('data: promote() applies to a source root')
        state.node.promote()
      }
    case 'sink':
      // W2: the NATIVE batch subscription on the public surface — CommitBatch
      // by REFERENCE (zero clones; shared-immutable contract), origin-token
      // suppression, wantsOrder opt-in, optional init (snapshot-then-deltas,
      // clause 7) and synchronous dispose via the returned handle. This is
      // the hot-path shape fero's capture/serve rides — the documented
      // replacement for the Symbol.for('data.v4.node') reach-through.
      // data 5 (data-sink.1 to .4): sink(fn) — fn(value, c), value this
      // handle and c one commit object per view per commit, shared by every
      // function sink of the view (seam/commit.ts); called at attach (c.first)
      // and per commit where init and apply are.
      return (s   
                            
                              
                                                                                  
                                       
                                                        )                     => {
        const n = state.node
        if (state.path.length > 0) throw new Error('data: sink() attaches to a view, not a child path')
        if (typeof s !== 'function' && typeof s?.apply !== 'function')
          throw new Error('data: sink() takes a function (value, c) => …, or { apply(batch), wantsOrder?, origin?, init? }')
        if (n.kind === 'scalar')
          throw new Error('data: sink() attaches to collection views — subscribe a scalar via connect(anchor, fn) records')
        n.assertUsable() // a broken backed source throws now, not at a deferred attach
        if (typeof s === 'function') return attachSettled(n.runtime, () => connectOut(n, (e) => commitSink(n, e, self, s)))
        // attachSettled: a mid-batch sink() defers init+connect to the
        // batch's commit (clause 7 — init is the settled state, the batch's
        // own deltas are not redelivered).
        // A numbered view's sink comes through its translator: text keys in
        // init and in every batch, and rows made (never a backing's bytes).
        return attachSettled(n.runtime, () =>
          connectOut(n, (e) => {
            if (s.init) s.init(e.snapshot(), e.currentOrder() ?? undefined)
            // Wrap rather than hand the user object to the kernel: the effect
            // loop reads entry.origin/wantsOrder per commit (keep them plain
            // data fields), and the runtime stamps bornSeq/dead on the entry.
            return {
              wantsOrder: s.wantsOrder === true,
              origin: s.origin ?? null,
              apply: (b     ) => s.apply(b),
            }
          }),
        )
      }
  }
  throw new Error(`data: makeMethod(${name}) — not a builtin`) // unreachable: gated by BUILTIN
}

// A subscription on n: attached to n itself, through its translator when n
// is numbered (BACKING.md section 5 item 1). make builds the entry from
// what it reads (its first state included, with text keys).
function connectOut   (n             , make                                   )                     {
  const e = outward(n)
  return e.connect(make(e))
}

// ── the proxy ────────────────────────────────────────────────────────────────
//
// ONE shared handler for every handle: the traps read the HandleState off the
// proxy TARGET (stamped at wrap time), so minting a handle allocates just the
// target + Proxy — no per-handle handler object or trap closures. Behavior is
// byte-identical to the per-handle handler it replaces.

function operatorCall(state             , prop        , def     )                          {
  return (...rawArgs           ) => {
    // A broken backed source makes no view, not even a cached one.
    state.node.assertUsable()
    // Unwrap ROOT-view handle args to their nodes (set-ops take view
    // operands). CHILD handles pass through intact — a path-addressed
    // reactive param ("cfg.t") must keep its path; reactiveArg reads
    // the leaf through the handle's [value]. A lens (api/lens.ts, data 5's
    // D2) is a function, told apart first: a root lens is its node, a lens
    // at a path goes as it is (a reactive argument).
    const args = rawArgs.map((a) => {
      const lens = lensAt(a)
      if (lens !== null) return lens.path.length === 0 ? lens.node : a
      if (a === null || typeof a !== 'object') return a
      const st = (a       )[HANDLE]                           
      if (st !== undefined && st.path.length === 0 && (a       )[node] instanceof DataNode)
        return (a       )[node]
      return a
    })
    // length(fn) routes to the histogram (v2's length(fn) contract); a lens
    // at a path is a function too, and is not the user's
    const def2 =
      prop === 'length' && lensAt(args[0]) === null && typeof args[0] === 'function' ? registry.get('lengthBuckets')  : def
    const key = def2.dedupKey ? def2.dedupKey(...args) : null
    if (key !== null && state.dedup !== null) {
      const hit = state.dedup.get(key)
      if (hit !== undefined) {
        // A disposed node is detached and frozen forever — handing it
        // back would silently return stale reads (the pivot-v3
        // dispose-then-rerequest footgun). So is one cut off below a
        // disposed node (held): it keeps the state, and the arguments, of
        // its last commit, where a view made now takes its arguments now.
        // Evict lazily and mint fresh.
        if (((hit       )[node]                 ).held) state.dedup.delete(key)
        else return hit
      }
    }
    // A view whose making throws after it was linked (its first state ran a
    // user function that threw, a reactive argument was refused) fails
    // loudly and leaves nothing behind: every node made since the call
    // started is disposed (a half-made node left linked settled on every
    // later commit and ran the function that threw again).
    const out = wrap({
      node: makeAll(() => def2.create(state.node, ...args)),
      source: null,
      path: [],
      children: null,
      dedup: null,
      methods: null,
    })
    if (key !== null) (state.dedup ??= new Map()).set(key, out)
    return out
  }
}

const SHARED_HANDLER                                                 = {
  get(t, prop, _r) {
    const state = t[HANDLE]               
    if (prop === value) return state.source !== null || state.path.length > 0 ? childRead(state) : readAt(state)
    if (prop === node) return state.node
    if (prop === HANDLE) return state
    if (prop === Symbol.toPrimitive || prop === 'toString')
      return () => `[data ${state.node.opName}#${state.node.id}${state.path.length ? ' .' + state.path.join('.') : ''}]`
    if (prop === 'toJSON') return () => readAt(state)
    if (prop === Symbol.iterator) {
      const snap = readAt(state)
      if (Array.isArray(snap)) return snap[Symbol.iterator].bind(snap)
      return function* () {
        if (snap && typeof snap === 'object') yield* Object.values(snap)
      }
    }
    // NOT thenable, NOT callable — a key literally named 'then' is data.
    if (typeof prop !== 'string') return undefined
    if (reserved(prop)) {
      if (BUILTIN.has(prop)) {
        const m = (state.methods ??= Object.create(null)                       )
        return (m[prop] ??= makeMethod(state, prop, _r))
      }
      const def = registry.get(prop)
      if (def) {
        if (state.path.length > 0)
          throw new Error(
            `data: .${prop}(...) on a child path would operate on the OWNING view — chain operators off the view itself (child handles are addresses, not views)`,
          )
        return operatorCall(state, prop, def)
      }
      throw new Error(`data: reserved name ${prop} has no implementation yet`)
    }
    return childHandle(state, prop)
  },
  set(t, prop, _v) {
    if (prop === value)
      throw new Error('data: [value] whole-view assignment is a v2 idiom — use update()/set()/patch(); the pre-flip surface lives at data/v2')
    throw new Error(
      `data: bare assignment (.${String(prop)} =) is not the write surface — use .get(${JSON.stringify(String(prop))}).update(v) / .set(${JSON.stringify(String(prop))}, v) (types and runtime agree in v3)`,
    )
  },
  deleteProperty(t, prop) {
    throw new Error(`data: delete is not the write surface — use .get(${JSON.stringify(String(prop))}).remove()`)
  },
  has(t, prop) {
    const state = t[HANDLE]               
    if (typeof prop !== 'string') return prop === value || prop === node
    if (reserved(prop)) return true
    const snap = readAt(state)
    return snap != null && typeof snap === 'object' ? prop in (snap          ) : false
  },
  ownKeys(t) {
    const state = t[HANDLE]               
    const snap = readAt(state)
    return snap != null && typeof snap === 'object' ? Reflect.ownKeys(snap          ) : []
  },
  getOwnPropertyDescriptor(t, prop) {
    const state = t[HANDLE]               
    if (typeof prop !== 'string') return undefined
    const snap = readAt(state)
    if (snap != null && typeof snap === 'object' && prop in (snap          ))
      return { configurable: true, enumerable: true, value: (snap       )[prop] }
    return undefined
  },
}

function wrap(state             )      {
  const target = Object.create(null)                                    
  target[HANDLE] = state
  return new Proxy(target, SHARED_HANDLER)
}

function childHandle(state             , name        )      {
  const cache = (state.children ??= new Map())
  let child = cache.get(name)
  if (child === undefined) {
    const cs = childState(state, name)
    if (cs.source !== null && cs.path.length === 1) cs.path = [coerceKey(state, name)]
    child = wrap(cs)
    cache.set(name, child)
  }
  return child
}

// ── $ ────────────────────────────────────────────────────────────────────────

// $(value, { runtime, name }) (data 5, BACKING.md section 7): a plain source
// that commits on the Runtime the caller passes, as backed() does, with that
// name in the graph. So one process can hold several servers and their
// clients, each on a runtime of its own (fero's simulator); lane() and
// ingest() on such a source commit on its runtime, and a view over sources
// on two runtimes throws when it is made. With no second argument, $() is
// data 4's, path and cost.
                             
                                                                                     
                                                                  
 

export function $                  (v               , opts             )      {
  // $(handle) fail-fast: SourceNode's constructor would walk Object.keys(v)
  // THROUGH the live proxy, minting a source whose rows are child-handle
  // proxies — membership frozen at construction, field reads leaking through
  // to live data, operator fns receiving proxies instead of rows. Silent
  // weirdness; point at the two things the caller could have meant.
  if (v !== null && typeof v === 'object' && (v       )[node] instanceof DataNode)
    throw new Error(
      'data: $(handle) would copy through the live proxy — use handle.mirror() for a re-pointable slot, or $(structuredClone(handle[value])) to fork a plain snapshot',
    )
  // a lens (api/lens.ts) is a function with no keys of its own: a source
  // made of one would be empty, and nothing would say so
  if (lensAt(v) !== null)
    throw new Error('data: $(lens) would copy through the live lens — use $(structuredClone(lens.get())) to fork a plain snapshot')
  let src                 
  if (opts === undefined) src = new SourceNode(defaultRuntime, v       )
  else {
    const o = optsOf('$(value', opts)
    src = new SourceNode(o.runtime, v       , o.name)
  }
  void currentScope() // nodes self-register with the ambient scope in their ctor
  return wrap({ node: src, source: src, path: [], children: null, dedup: null, methods: null })
}

// The options of $(value, opts) and backed(backing, opts) (BACKING.md
// section 7), checked, since a caller that is not type-checked would
// otherwise get a source on the wrong runtime and nothing would say so:
// opts is a plain object (a Runtime given in its place is named), its
// runtime a Runtime (the module's when left out), its name text.
function optsOf(call        , opts         )                                                 {
  if (opts instanceof Runtime)
    throw new Error(`data: ${call}, opts) takes the runtime as an option — pass { runtime }, not the Runtime itself`)
  const proto = opts !== null && typeof opts === 'object' ? Object.getPrototypeOf(opts) : undefined
  if (proto !== Object.prototype && proto !== null)
    throw new Error(
      `data: ${call}, opts) takes opts as a plain object { runtime?, name? } (got ${opts === null ? 'null' : Array.isArray(opts) ? 'an array' : typeof opts === 'object' ? 'an object of a class' : typeof opts})`,
    )
  const { runtime: rt = defaultRuntime, name } = opts                                         
  if (!(rt instanceof Runtime)) throw new Error(`data: ${call}, { runtime }) takes a Runtime`)
  if (name !== undefined && typeof name !== 'string')
    throw new Error(`data: ${call}, { name }) takes the name as text (got ${name === null ? 'null' : typeof name})`)
  return { runtime: rt, name }
}

// Handles for raw nodes (used by tests / the render layer).
export function handleFor(n               )      {
  const source = n instanceof SourceNode || n instanceof BackedSource ? n : null
  return wrap({ node: n, source, path: [], children: null, dedup: null, methods: null })
}

// ── rowOf (data 5): one row by key, no handle kept ───────────────────────────
//
// rowOf(target, key) gives the row at key, as target.get(key)[value] gives
// it at that moment: by reference on a plain source and on a view, one
// backing call and a new frozen value on a backed source, undefined when
// there is no such row. get(key) makes a child handle and keeps it in the
// handle's child cache for the source's life, so a reader of many keys
// (fero's client reads its rows by key on every delta) grows without bound.
// rowOf keeps no handle, makes no node, subscribes nothing and changes no
// listening. Target: the api handle of a $() or backed() source or of any
// collection view, or a raw node. Key: as get() takes it there. A free
// function, not a method: a method's name would be reserved, and a row
// keyed by it could no longer be read by property sugar.
export function rowOf(target         , key        )          {
  const st = target !== null && typeof target === 'object' ? ((target       )[HANDLE]                           ) : undefined
  const n = st === undefined ? target : st.path.length === 0 ? st.node : childPathRefused()
  // The hot path first, kept small so that it inlines: a plain source's
  // handle, one store probe (d[node].get(key)'s cost). A handle's node is a
  // DataNode; of kind 'source' it is a SourceNode or a backed source, which
  // is its own domain. Two field reads tell them apart, a few ns a read
  // cheaper here than instanceof.
  // The row is handed out, so it is frozen (data-sink.3; a row frozen
  // before costs one check).
  if (st !== undefined && (n                 ).kind === 'source' && (n                 ).domain === null)
    return handOut(plainRow(n                   , key))
  return handOut(rowOfOther(n, key, target))
}

// versionOf(target, key) (seam/index.ts), on the public entry: a child
// handle is refused, as rowOf() refuses one. Its node is its source's, so
// it answered for the source's row `key`, whatever the child's path. The
// plain source's handle stays the hot path: one read of the handle, as
// before (a guard's per-write cost).
export function versionOf(target              , key        )                     {
  if (target instanceof SourceNode) return target.versionOf(key) // a raw SourceNode
  const st = target !== null && typeof target === 'object' ? ((target       )[HANDLE]                           ) : undefined
  if (st === undefined) {
    const n = lensNode(target, 'versionOf')
    if (n instanceof SourceNode) return n.versionOf(key)
    return sourceVersionOf(n                , key) // a raw backed source, or refused there
  }
  if (st.path.length > 0) childVersionRefused(st.path)
  const n = st.node
  if (n instanceof SourceNode) return n.versionOf(key)
  return sourceVersionOf(n                , key)
}

// ── bytesPerRow (data 5, fero's data-store.9) ────────────────────────────────
//
// bytesPerRow(source) is what a plain source's store keeps a row, in bytes
// (kernel/bytes.ts): its rows as held, their keys and the store's tables,
// divided by its live rows, rounded up; undefined while it has no row.
// fero's memory guard asks it at a hold's open, times the rows the hold will
// bring. Target: a $() source's handle or a raw SourceNode. A view keeps no
// rows of its own (on a client its rows are its source's objects), and a
// backed() source keeps none in JavaScript (its backing holds them), so
// both are refused, as are a child handle and anything else. A free
// function, so no name is reserved on the handle.
export function bytesPerRow(target         )                     {
  if (target instanceof SourceNode) return storeBytesPerRow(target) // a raw SourceNode
  const st = target !== null && typeof target === 'object' ? ((target       )[HANDLE]                           ) : undefined
  if (st === undefined) return bytesRefused(target)
  if (st.path.length > 0)
    throw new Error(
      `data: bytesPerRow() counts a whole source's store, not a child path — pass the source's handle (bytesPerRow(d), not bytesPerRow(d.get(${JSON.stringify(String(st.path[0]))})))`,
    )
  return st.node instanceof SourceNode ? storeBytesPerRow(st.node) : bytesRefused(st.node)
}

function bytesRefused(n         )        {
  if (n instanceof BackedSource)
    throw new Error(
      "data: bytesPerRow() counts the rows a plain source keeps in JavaScript — a backed() source keeps none: its rows live in its backing",
    )
  if (n instanceof DataNode)
    throw new Error(
      `data: bytesPerRow() counts a source's store — a view (${n.opName}) keeps no rows of its own, its rows are its source's: pass the source's handle`,
    )
  throw new Error(
    `data: bytesPerRow() target must be a source — pass the api handle of a $() source, or a raw SourceNode (got ${n === null ? 'null' : Array.isArray(n) ? 'an array' : typeof n === 'object' ? 'an object that is not a handle' : typeof n})`,
  )
}

function childVersionRefused(path      )        {
  throw new Error(
    `data: versionOf() reads the version of a source's row, not of a child path — pass the source's handle and the row's key (versionOf(d, ${JSON.stringify(String(path[0]))}), not versionOf(d.get(${JSON.stringify(String(path[0]))}), key))`,
  )
}

function rowOfOther(n         , key        , target         )          {
  if (n instanceof SourceNode) return plainRow(n, key) // a raw SourceNode
  // a backed source: one find() and a new frozen value; a broken one throws
  if (n instanceof BackedSource) return n.get(typeof key === 'string' ? key : String(key))
  if (n instanceof DataNode) {
    if (n.kind === 'scalar') throw new Error('data: rowOf() reads a row of a collection view — a scalar view has no rows; read it with [value]')
    return viewRow(n, typeof key === 'string' ? key : String(key))
  }
  // a lens (api/lens.ts): its root's node, or refused at a path; told after
  // the raw nodes, so their reads pay nothing for it
  if (lensAt(n) !== null) return rowOfOther(lensNode(n, 'rowOf'), key, target)
  throw new Error(
    `data: rowOf() target must be a view — pass the api handle of a $() or backed() source or of any collection view, or a raw node (got ${target === null ? 'null' : Array.isArray(target) ? 'an array' : typeof target === 'object' ? 'an object that is not a handle' : typeof target})`,
  )
}

// A plain source's row: a key already in the store's form (text on an
// object-born source, a whole number on an array-born one) is probed as it
// is; any other goes through sourceKey. The typeof comes first: `>>> 0` on
// a Symbol or a BigInt (keys the types refuse, but JavaScript can pass)
// throws a bare TypeError, where get() answers.
function plainRow(src                 , k        )          {
  return src.get((src.ordered ? typeof k === 'number' && k >>> 0 === k : typeof k === 'string') ? k : sourceKey(src, k))
}

// rowOf's and versionOf's target when it is no handle: a root lens is its
// node; a lens at a path is refused, as a child handle is (its node is its
// root's, so it would answer for the root's row, whatever its path); any
// other target goes on as it is.
function lensNode(target         , call                       )          {
  const lens = lensAt(target)
  if (lens === null) return target
  if (lens.path.length === 0) return lens.node
  const k = JSON.stringify(String(lens.path[0]))
  throw new Error(
    call === 'rowOf'
      ? `data: rowOf() reads a row of a view, not of a path below it — pass the view's root lens (a lens at a path reads with get())`
      : `data: versionOf() reads the version of a source's row, not of a path below it — pass the source's root lens and the row's key (versionOf(d, ${k}), not versionOf(d.at(${k}), key))`,
  )
}

function childPathRefused()        {
  throw new Error("data: rowOf() reads a row of a view, not of a child path — pass the view's handle (a child reads with [value])")
}

// A key as get() takes it on a plain source (childHandle's String(k), then
// coerceKey): text on an object-born source; on an array-born one, digits
// become its minted int key. Read off `ordered`, never currentOrder(), which
// would make an array-born source's order real: a read changes nothing.
const DIGITS = /^\d+$/
function sourceKey(src                 , k        )         {
  if (typeof k === 'string') return src.ordered && DIGITS.test(k) ? Number(k) : k
  if (!src.ordered) return String(k)
  if (Number.isSafeInteger(k) && k >= 0) return k // its text is its digits
  const s = String(k)
  return DIGITS.test(s) ? Number(s) : s
}

// A view's row by key (k is text, as a child handle's key is), as childRead
// reads it: a view with no arrival order is checked first (readable); a
// numbered view turns the text key into a row number and reads that row;
// any other view reads the row at the key, or else at the key as a number
// (a minted int key given as text). Inside a batch it reads the snapshot
// childRead reads. Outside one, a view with per-key reads of its own (a
// filter, a map, an ordered or bucket view, a set operator, a mirror) is
// read through them, which give the same rows without copying a
// materialized view; a view with none (distinct, keys, values, tap: its
// rowAt is DataNode's, a snapshot a call) is read from one snapshot, as
// childRead reads it, not from the up to three a rowAt, hasRow and number
// fallback would copy.
const BASE_ROW_AT = DataNode.prototype.rowAt
function viewRow(n               , k        )          {
  if (n.noArrival) readable(n)
  if (n.domain !== null) {
    const num = keyIn(n, k)
    return num === -1 ? undefined : n.rowAt(num)
  }
  if (n.runtime.midBatch || n.rowAt === BASE_ROW_AT) {
    const snap = n.snapshot()
    return snap.has(k) ? snap.get(k) : snap.get(Number(k))
  }
  const row = n.rowAt(k)
  if (row !== undefined || n.hasRow(k)) return row
  return n.rowAt(Number(k))
}

// ── backed (data 5) ──────────────────────────────────────────────────────────
//
// backed(backing) makes a source whose rows live in a backing (BACKING.md):
// on a fero server, the kernel's row store, reached through fero's shell.
// The handle reads and builds views like any source handle; every read
// makes a new frozen value from the row's bytes; every change comes from a
// take the backing tells; every write verb throws.

                             
                                                                                     
                                                                           
                                                                            
                                                                       
                            
 

export function backed(backing            , opts             )      {
  const o = opts === undefined ? null : optsOf('backed(backing', opts)
  const src = new BackedSource(o === null ? defaultRuntime : o.runtime, backing, o === null ? undefined : o.name)
  return wrap({ node: src, source: src, path: [], children: null, dedup: null, methods: null })
}
