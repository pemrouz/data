// api — the public surface (data 5, D2's switch): $(value) gives a lens
// (api/lens.ts), an address that keeps nothing: a property step or at(k)
// gives a lens one key down; get() reads the value at the lens now, and
// [value] and snapshot() read the same; writes are set(v) and remove() at a
// path, insert/patch/ingest/promote on a source's root; operators on a
// root lens make the view and give its root lens (generated from the
// registry: one source of truth); connect() follows a lens. A name is a
// key until it is called. backed(), handleFor() and every operator give
// lenses too. The handle the lens replaced is the tests' model now
// (conformance/model/handle.ts, outside this entry's cone).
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

import { Runtime } from '../kernel/runtime.js'
import { DataNode, SourceNode, handOut, lensAt } from '../kernel/node.js'
                                                  
import { Scope, currentScope, runInScope } from '../kernel/scope.js'
import { versionOf as sourceVersionOf,                   } from '../seam/index.js'
import { BackedSource } from '../seam/backed.js'
import { keyIn, readable } from '../kernel/textkeys.js'
import { bytesPerRow as storeBytesPerRow } from '../kernel/bytes.js'
                                                    
import { lensOf, ROOT_NODE } from './lens.js'
import { GroupedSource } from '../kernel/grouped.js'
                                                  
// data 5: the backing's calls, for a shell that implements them (fero
// imports this one entry from source); their shipped twins are in
// types/public.d.ts
                                                                                
// data 5 (data-sink.1 to .4): what a function sink is handed
                                                          
// data 5 (data-contract.1): the exact id of this build, a digest that moves
// whenever the fold could change (contract/build-id.mjs writes it)
export { BUILD_ID } from '../contract/build.js'

// reactive value-slot args on gt/lt/gte/lte/za/az/top/limit/sum/avg: the
// lens module installs them (ops/reactive.ts); a path lens given as one is
// a reader of its row in the source's path index (bindParam)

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

// ── $ ────────────────────────────────────────────────────────────────────────

// $(value, { runtime, name }) (data 5, BACKING.md section 7): a plain source
// that commits on the Runtime the caller passes, as backed() does, with that
// name in the graph. So one process can hold several servers and their
// clients, each on a runtime of its own (fero's simulator); lane() and
// ingest() on such a source commit on its runtime, and a view over sources
// on two runtimes throws when it is made. With no second argument, $() is
// data 4's, path and cost. It gives the source's root lens.
//
// data 5, D3: $(value, { rows: 'grouped' }) makes a source of rows in two
// levels, partition then row (kernel/grouped.ts), from a plain object
// { [partition]: { [row]: row } }; its root lens steps to a partition,
// d.at(p), and to a row, d.at(p, r) (api/lens.ts, its handler of two
// levels). Its default name is 'grouped'.
                             
                                                                                     
                                                                  
                                                                      
 

export function $                  (v               , opts             )      {
  // $(lens) fail-fast: a lens is a function with no keys of its own, so a
  // source made of one would be empty, and nothing would say so; an object
  // with a node of data's under [node] (a handle of the tests' model)
  // would be walked through its live proxy. Point at the two things the
  // caller could have meant.
  if (lensAt(v) !== null || (v !== null && typeof v === 'object' && (v       )[node] instanceof DataNode))
    throw new Error(
      'data: $(lens) would copy through the live lens — use lens.mirror() for a re-pointable slot, or $(structuredClone(lens.get())) to fork a plain snapshot',
    )
  let src                 
  if (opts === undefined) src = new SourceNode(defaultRuntime, v       )
  else {
    const o = optsOf('$(value', opts)
    src = o.rows === 'grouped' ? new GroupedSource(o.runtime, v, o.name) : new SourceNode(o.runtime, v       , o.name)
  }
  return lensOf(src)
}

// The options of $(value, opts) and backed(backing, opts) (BACKING.md
// section 7), checked, since a caller that is not type-checked would
// otherwise get a source on the wrong runtime and nothing would say so:
// opts is a plain object (a Runtime given in its place is named), its
// runtime a Runtime (the module's when left out), its name text, its rows
// 'grouped' or left out (undefined is left out).
function optsOf(call        , opts         )                                                                              {
  if (opts instanceof Runtime)
    throw new Error(`data: ${call}, opts) takes the runtime as an option — pass { runtime }, not the Runtime itself`)
  const proto = opts !== null && typeof opts === 'object' ? Object.getPrototypeOf(opts) : undefined
  if (proto !== Object.prototype && proto !== null)
    throw new Error(
      `data: ${call}, opts) takes opts as a plain object { runtime?, name? } (got ${opts === null ? 'null' : Array.isArray(opts) ? 'an array' : typeof opts === 'object' ? 'an object of a class' : typeof opts})`,
    )
  const { runtime: rt = defaultRuntime, name, rows } = opts                                                         
  if (!(rt instanceof Runtime)) throw new Error(`data: ${call}, { runtime }) takes a Runtime`)
  if (name !== undefined && typeof name !== 'string')
    throw new Error(`data: ${call}, { name }) takes the name as text (got ${name === null ? 'null' : typeof name})`)
  // data 5, D3: rows in two levels, partition then row
  if (rows !== undefined && rows !== 'grouped')
    throw new Error(
      `data: ${call}, { rows }) takes 'grouped', for rows in two levels: $(value, { rows: 'grouped' }) or backed(backing, { rows: 'grouped' }); leave rows out for one level (got ${typeof rows === 'string' ? JSON.stringify(rows) : rows === null ? 'null' : typeof rows})`,
    )
  return { runtime: rt, name, rows }
}

// The root lens of a raw node: a source's or a view's (devtools, the tests,
// fero's server, which keeps a backed source's node).
export function handleFor(n               )      {
  if (!(n instanceof DataNode)) throw new Error('data: handleFor() takes a node (a DataNode) and gives its root lens')
  return lensOf(n)
}

// ── rowOf (data 5): one row by key, no lens kept ─────────────────────────────
//
// rowOf(target, key) gives the row at key, as target.at(key).get() gives
// it at that moment: by reference on a plain source and on a view, one
// backing call and a new frozen value on a backed source, undefined when
// there is no such row. It makes no lens, no node, subscribes nothing and
// changes no listening, so a reader of many keys (fero's client reads its
// rows by key on every delta) holds nothing for them. Target: the root lens
// of a $() or backed() source or of any collection view, or a raw node; a
// lens at a path is refused (its node is its root's). Key: as at() takes it
// there, or a whole number on an array-born source. A free function, not a
// verb: no name is reserved for it.
//
// data 5, D3 (P4 (a)): over rows in two levels it takes two keys, the
// partition's and the row's, at the root of the source or of a view over
// every row (rowOf(d, p, r)), and one at a partition lens (rowOf(d.at(p),
// r)) or at the root of a view inside one partition; any other count is
// refused, naming the forms. Each key is text or a finite number (its
// text). At one level the third argument is not read.
export function rowOf(target         , key        , row         )          {
  // The hot path first, kept small so that it inlines: a plain source's
  // root lens, one read of the lens and one store probe (d[node].get(key)'s
  // cost). A lens's root node is a DataNode; of kind 'source' it is a
  // SourceNode or a backed source, which is its own domain. Two field reads
  // tell them apart, a few ns a read cheaper here than instanceof.
  // The row is handed out, so it is frozen (data-sink.3; a row frozen
  // before costs one check).
  const n = typeof target === 'function' ? ((target       )[ROOT_NODE]                                    ) : undefined
  if (n != null && n.kind === 'source' && n.domain === null) return handOut(plainRow(n                   , key))
  return handOut(rowOfOther(target, key, row))
}

// versionOf(target, key) (seam/index.ts), on the public entry: a lens at a
// path is refused, as rowOf() refuses one. Its node is its source's, so it
// would answer for the source's row `key`, whatever the lens's path. The
// plain source's root lens stays the hot path: one read of the lens (a
// guard's per-write cost).
//
// data 5, D3 (P4 (a)): over rows in two levels, versionOf(d, p, r) at the
// root of the source, versionOf(d.at(p), r) at a partition lens; one key at
// the root names a partition, which has no version, so it is refused,
// naming the row's forms; a view is refused as at one level.
export function versionOf(target              , key        , row         )                     {
  if (target instanceof SourceNode) return target.domain === null ? target.versionOf(key) : twoVersion(target                      , [], key, row) // a raw SourceNode
  const n = typeof target === 'function' ? ((target       )[ROOT_NODE]                                    ) : undefined
  if (n instanceof SourceNode && n.domain === null) return n.versionOf(key)
  if (target instanceof BackedSource && target.pair !== undefined) return twoVersion(target, [], key, row) // a raw backed source of two levels
  const lens = lensAt(target)
  if (lens !== null && (lens.node instanceof GroupedSource || (lens.node instanceof BackedSource && lens.node.pair !== undefined)))
    return twoVersion(lens.node, lens.path, key, row)
  // a view of two levels keeps no version, at any lens of it: refused there
  // in a view's words (the words for a path below a source name a form
  // refused at two levels)
  if (lens !== null && lens.node.family !== null) return sourceVersionOf(lens.node                , key)
  return sourceVersionOf(lensNode(target, 'versionOf')                , key) // a backed source, or refused there
}

// ── rows in two levels (data 5, D3) ──────────────────────────────────────────

const TWO_ROW_FORMS = 'rowOf(d, p, r) at the root of the source or of a view over every row, rowOf(d.at(p), r) at a partition or at the root of a view inside one partition'
const TWO_VERSION_FORMS = 'versionOf(d, p, r) at the root of the source, or versionOf(d.at(p), r) at a partition'

function stepText(call        , k         )         {
  if (typeof k === 'string') return k
  if (typeof k === 'number' && Number.isFinite(k)) return String(k)
  throw new Error(`data: ${call}() over rows in two levels takes each key as text or a finite number (got ${k === null ? 'null' : typeof k})`)
}

// A row of a node of the family: path is the lens's (empty at a root);
// the keys given are one, or two when row is not undefined.
function twoRow(n               , path                    , key         , row         )          {
  const given = row === undefined ? 1 : 2
  if (n.inPart !== null) {
    // a view inside one partition: one key, its row's
    if (path.length > 0 || given !== 1) throw new Error(`data: rowOf() over a view inside one partition takes one key, the row's — ${TWO_ROW_FORMS}`)
    return viewRow(n, stepText('rowOf', key))
  }
  let p        
  let r        
  if (path.length === 0 && given === 2) {
    p = stepText('rowOf', key)
    r = stepText('rowOf', row)
  } else if (path.length === 1 && given === 1) {
    p = String(path[0])
    r = stepText('rowOf', key)
  } else if (path.length > 1) throw new Error(`data: rowOf() reads a row of a view, not of a path below it — a lens at a row reads with get() (${TWO_ROW_FORMS})`)
  else throw new Error(`data: rowOf() over rows in two levels takes ${path.length === 0 ? 'two keys at the root' : 'one key at a partition'} (got ${given}) — ${TWO_ROW_FORMS}`)
  if (n instanceof GroupedSource) return n.rowOf(p, r)
  if (n instanceof BackedSource) return n.rowOfPair(p, r) // one find()
  readable(n)
  const k = (n.domain             ).pair .keyOf(p, r)
  return k === -1 ? undefined : n.rowAt(k)
}

function twoVersion(src                                        , path                    , key         , row         )                     {
  const given = row === undefined ? 1 : 2
  let p        
  let r        
  if (path.length === 0 && given === 2) {
    p = stepText('versionOf', key)
    r = stepText('versionOf', row)
  } else if (path.length === 1 && given === 1) {
    p = String(path[0])
    r = stepText('versionOf', key)
  } else if (path.length === 0 && given === 1)
    throw new Error(`data: versionOf() over rows in two levels reads a row's version, and one key names a partition, which has none — ${TWO_VERSION_FORMS}`)
  else if (path.length > 1)
    throw new Error(`data: versionOf() reads the version of a source's row, not of a path below it — ${TWO_VERSION_FORMS}`)
  else throw new Error(`data: versionOf() over rows in two levels takes two keys at the root, one at a partition (got ${given}) — ${TWO_VERSION_FORMS}`)
  return src.versionOfPair(p, r) // a backed source's: one find()
}

// ── bytesPerRow (data 5, fero's data-store.9) ────────────────────────────────
//
// bytesPerRow(source) is what a plain source's store keeps a row, in bytes
// (kernel/bytes.ts): its rows as held, their keys and the store's tables,
// divided by its live rows, rounded up; undefined while it has no row.
// fero's memory guard asks it at a hold's open, times the rows the hold will
// bring. Target: a $() source's root lens or a raw SourceNode; data 5, D3: a
// source of rows in two levels too, its partition index among the tables.
// A view keeps no rows of its own (on a client its rows are its source's
// objects), and a backed() source keeps none in JavaScript (its backing
// holds them), so both are refused, as are a lens at a path and anything
// else; at two levels a partition's lens too, since its rows share their
// source's store. A free function, so no name is reserved for it.
export function bytesPerRow(target         )                     {
  if (target instanceof SourceNode) return storeBytesPerRow(target) // a raw SourceNode (a GroupedSource is one)
  const lens = lensAt(target)
  if (lens === null) return bytesRefused(target)
  if (lens.path.length > 0) {
    const two = lens.node.domain?.pair !== undefined
    const at = (two && lens.path.length > 1 ? lens.path.slice(0, 2) : lens.path.slice(0, 1)).map((k) => JSON.stringify(String(k))).join(', ')
    throw new Error(
      two && lens.path.length === 1
        ? `data: bytesPerRow() counts a whole source's store, and a partition's rows share their source's — pass the source's root lens (bytesPerRow(d), not bytesPerRow(d.at(${at})))`
        : `data: bytesPerRow() counts a whole source's store, not a path below it — pass the source's root lens (bytesPerRow(d), not bytesPerRow(d.at(${at})))`,
    )
  }
  return lens.node instanceof SourceNode ? storeBytesPerRow(lens.node) : bytesRefused(lens.node)
}

function bytesRefused(n         )        {
  if (n instanceof BackedSource)
    throw new Error(
      "data: bytesPerRow() counts the rows a plain source keeps in JavaScript — a backed() source keeps none: its rows live in its backing",
    )
  if (n instanceof DataNode)
    throw new Error(
      `data: bytesPerRow() counts a source's store — a view (${n.opName}) keeps no rows of its own, its rows are its source's: pass the source's root lens`,
    )
  throw new Error(
    `data: bytesPerRow() target must be a source — pass the root lens of a $() source, or a raw SourceNode (got ${n === null ? 'null' : Array.isArray(n) ? 'an array' : typeof n === 'object' ? 'an object that is not a node' : typeof n})`,
  )
}

function rowOfOther(target         , key        , row         )          {
  if (target instanceof DataNode && target.domain?.pair !== undefined) return twoRow(target, [], key, row)
  if (target instanceof SourceNode) return plainRow(target, key) // a raw SourceNode
  // a backed source: one find() and a new frozen value; a broken one throws
  if (target instanceof BackedSource) return target.get(typeof key === 'string' ? key : String(key))
  if (target instanceof DataNode) {
    if (target.kind === 'scalar') throw new Error('data: rowOf() reads a row of a collection view — a scalar view has no rows; read it with get()')
    return viewRow(target, typeof key === 'string' ? key : String(key))
  }
  // a lens that is not a plain source's root: its root's node, or refused
  // at a path (over rows in two levels, a partition's lens reads its row)
  const lens = lensAt(target)
  if (lens !== null && lens.node.domain?.pair !== undefined) return twoRow(lens.node, lens.path, key, row)
  if (lens !== null) return rowOfOther(lensNode(target, 'rowOf'), key)
  throw new Error(
    `data: rowOf() target must be a view — pass the root lens of a $() or backed() source or of any collection view, or a raw node (got ${target === null ? 'null' : Array.isArray(target) ? 'an array' : typeof target === 'object' ? 'an object that is not a node' : typeof target})`,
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

// rowOf's and versionOf's target when it is a lens: a root lens is its
// node; a lens at a path is refused (its node is its root's, so it would
// answer for the root's row, whatever its path); any other target goes on
// as it is.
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

// A key as at() takes it on a plain source (its text, then the lens's
// rowKey): text on an object-born source; on an array-born one, digits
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

// A view's row by key (k is text, as a lens's key is), as the lens reads
// it (api/lens.ts rowIn): a view with no arrival order is checked first (readable); a
// numbered view turns the text key into a row number and reads that row;
// any other view reads the row at the key, or else at the key as a number
// (a minted int key given as text). Inside a batch it reads the snapshot
// the lens reads. Outside one, a view with per-key reads of its own (a
// filter, a map, an ordered or bucket view, a set operator, a mirror) is
// read through them, which give the same rows without copying a
// materialized view; a view with none (distinct, keys, values: its
// rowAt is DataNode's, a snapshot a call) is read from one snapshot, as
// the lens reads it, not from the up to three a rowAt, hasRow and number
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
// Its root lens reads and builds views like any source's; every read makes
// a new frozen value from the row's bytes; every change comes from a take
// the backing tells; every write verb throws.

                             
                                                                                     
                                                                            
                                                                            
                           
                                                                           
                                                                            
                                                                       
                            
 

export function backed(backing            , opts             )      {
  const o = opts === undefined ? null : optsOf('backed(backing', opts)
  return lensOf(new BackedSource(o === null ? defaultRuntime : o.runtime, backing, o === null ? undefined : o.name, o === null ? undefined : o.rows))
}
