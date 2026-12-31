// kernel/node.ts — graph nodes: the DataNode base and SourceNode.
//
// A node is simultaneously a consumer of parent batches and a producer of its
// own (the v2 Operator-extends-Value fusion, split: nodes have exactly one
// role surface — ingest/settle — and mutation entry points exist ONLY on
// SourceNode). References are strong and flow downward: parents hold
// children; scopes hold nodes. Delivery is deterministic.

             
                                                                            
                             
import { Store } from './store.js'
import { partEscOf } from './pairkey.js'
import { Scope, currentScope } from './scope.js'
                                           
                                           

                                 
                              
                                                                                    
                                    
                                                                            
                                                                            
                                                                           
                                                                          
                                                                          
                                                                           
                                                                        
                                                               
                  
                
                                                                     
                                                                          
                           
             
 

// One counter for the attach stamps of every effect and every path reader
// (data 5, D1): a node's effects and path readers are told in one order,
// the order they attached, as when each path reader was an effect.
let stamps = 0
export function nextStamp()         {
  return ++stamps
}

// data 5, D2 (fero's data-lens.1): a lens (api/lens.ts) is told apart by
// this private symbol. lens[LENS] is what the lens is: its node, its source
// (a $() or backed() source, or null on a view's lens), its path from the
// node's root (the row key first, as the source keys it), and read(), the
// value there now, as the lens's get() gives it. A lens is a function, so a
// module that meets a value that may be one asks lensAt(x) before it takes a
// function for the user's (`typeof x === 'function'`). follow(last, tell),
// at a path below the root (data 5, D2's B7): the path's link for a module
// that shows the value there (render's bindings), a reader of its row in
// the node's path index; tell(v) is called in each commit that changes the
// value, by the rule a path link follows (api/lens.ts), with last the value
// the caller read and shows. The handle joins no scope: the caller's holds
// it.
export const LENS                = Symbol('data.lens')
                         
                              
                                       
                     
                 
                                                                       
 
export function lensAt(x         )                {
  if (typeof x !== 'function') return null
  const at = (x                                                 )[LENS]
  return at === undefined ? null : at
}

                                     
                 
 

// data 5 (BACKING.md section 5): whose row numbers a node's keys are. A
// backed source keys its rows by the backing's row numbers inside, and so
// does every view that keeps its keys; a key leaves data only as the row's
// text key. The backed source is the domain (seam/backed.ts implements this).
                            
                                                                      
                             
                                                                         
                                     
                                                                     
                                                                           
                        
                      
                                                                         
                                                                         
                                                                            
                                                                         
                  
                                                                   
                                  
                      
                                                                        
                                                                            
                                   
                                                                       
                                                                            
                                                
                          
 

// data 5, D3: the keys of a family of rows in two levels, partition then
// row. A key's partition text; the text a key is ordered by (pair order:
// on a plain family the joined key itself); and the key of a pair, or -1
// when there is no such key. A partition's id is what the family files a
// partition by (a partition node, a partition's reader in the path index):
// on a plain family its escaped text, found in a joined key with no
// unescape (kernel/pairkey.ts); partIdOf gives a key's, partId a text's.
                           
                             
                              
                                               
                               
                              
 

// The backed source n is, or null: only a backed source is its own domain.
// One field check, so a data 4 node pays nothing more.
export function backedOf(n               )                   {
  return (n.domain           ) === n ? n.domain : null
}

// data 5 (BACKING.md section 4): the errors a backed source broke with. A
// backing call that threw, an answer the backing may not give, or bytes
// the decoder refused break the source where data meets them, and the
// error is thrown on, marked here. It is the backing's broken promise, not
// a view's own throw. Met in a commit it never unwinds it
// (Runtime.sourceBroke): the flush names it once, a view whose rows come
// from the source is left as it is, and a view whose function met it is
// not said to have thrown on a row (Runtime.rowThrew, commitOnce).
const backingFaults = new WeakSet        ()

export function backingFault(e       )        {
  backingFaults.add(e)
  return e
}

export function isBackingFault(e         )          {
  return typeof e === 'object' && e !== null && backingFaults.has(e)
}

let nextNodeId = 1

const NO_UPS                           = Object.freeze([])

// The nodes made while makeAll() runs, in the order made; null when no such
// call runs. A node is linked to its parents (and a backed source told it
// came) in DataNode's constructor, before the operator's own constructor
// builds its first state; when that throws (a user function on a row, a
// reactive argument refused), the half-made node would stay in its
// parents' children for good, and a backed source would listen for it.
let making                         = null

// Run make(), which makes nodes (the api's operator calls); if it throws,
// dispose every node it made, the last made first, and throw its error. A
// node whose own constructor threw may not finish its dispose: the base
// one finishes it (every subclass here calls it first, then throws on a
// field its constructor never set; one made outside this tree, as a
// DataNode subclass of a consumer's, may throw before it). A call inside
// another one (a view made from a user function as a view seeds) hands
// its nodes to the outer, so they go if the outer call fails.
export function makeAll   (make         )    {
  const outer = making
  const mine                  = []
  making = mine
  try {
    return make()
  } catch (e) {
    for (let i = mine.length - 1; i >= 0; i--) {
      const n = mine[i]
      try {
        n.dispose()
      } catch {
        DataNode.prototype.dispose.call(n)
      }
    }
    throw e
  } finally {
    making = outer
    if (outer !== null) for (let i = 0; i < mine.length; i++) outer.push(mine[i])
  }
}

// The views with no arrival order a node over these parents reads from
// (DataNode.ups): each such parent, then the ones it reads from, each once.
// A parent with an arrival order adds nothing, nor do the views above it.
function upsOf(parents                          )                           {
  let out                         = null
  let seen                            = null
  for (let i = 0; i < parents.length; i++) {
    const p = parents[i]
    if (!p.numbered) continue
    if (out === null) {
      out = [p, ...p.ups] // p's own list holds each once, and never p
      continue
    }
    if (seen === null) seen = new Set(out)
    if (!seen.has(p)) {
      seen.add(p)
      out.push(p)
    }
    for (const u of p.ups)
      if (!seen.has(u)) {
        seen.add(u)
        out.push(u)
      }
  }
  return out ?? NO_UPS
}

// A mirror moved (render/index.ts MirrorNode.set): its list, and the list
// of every view below it, made again from their parents, parents first
// (by height; reheight has run). Each view is visited once.
export function reup(n               )       {
  const below                  = []
  const seen = new Set               ([n])
  const stack                  = [n]
  while (stack.length > 0) {
    const x = stack.pop()                 
    below.push(x)
    for (const c of x.children)
      if (!seen.has(c)) {
        seen.add(c)
        stack.push(c)
      }
  }
  below.sort((a, b) => a.height - b.height)
  for (const x of below) x.ups = upsOf(x.parents)
}

// data 4 (K3): what a parent gave a node made inside an open batch, when
// it was made: its rows and order (a collection), or its value (a scalar).
                        
                              
                                            
                                          
                         
 

const EMPTY_PATH       = Object.freeze([])

// What p gives now. Nodes made over p while no write comes between share one
// copy (Runtime.sharedBirths: a write drops it), at the commit too
// (Runtime.sharedNow, once p's state is settled).
function birthOf(p               , shared                             )        {
  const had = shared.get(p)                     
  if (had !== undefined) return had
  let b       
  if (p.kind === 'scalar') b = { node: p, rows: null, order: null, value: (p       ).value() }
  else {
    const o = p.currentOrder()
    b = { node: p, rows: p.snapshot(), order: o === null ? null : o.slice(), value: undefined }
  }
  shared.set(p, b)
  return b
}

// data 4 (K3): whether two values hold the same content:
// - the same value by Object.is;
// - two arrays, or two plain objects (of prototype Object.prototype or
//   null), of one prototype, with the same own keys (Reflect.ownKeys:
//   indices, names and symbols, enumerable or not, an array's length too)
//   in the same order, and the same content under each key, read as a get
//   (a getter runs). A hole in an array is a key that is not there;
// - two byte views of one kind (a Uint8Array, a DataView, ...) with the
//   same bytes. Their bytes only: a named field set on a byte view, and
//   which buffer it views at which offset, are not compared (clause 11
//   makes binary values opaque leaf values).
// Any other object (a Date, a Map, an ArrayBuffer, a class's, a function)
// is the same only by Object.is. Not compared: a key's attributes
// (enumerable, writable, configurable, a getter in place of a value) and
// whether an object is frozen. The compare reads a row as user code would:
// it runs getters and a Proxy's traps (getPrototypeOf, ownKeys, get) and
// compares what they give at the commit. A throw while it reads (a getter or a trap that throws, a revoked Proxy, a
// strict-mode arguments object's callee, a byte view over a detached
// buffer) counts as changed, and the error is not kept: no user function
// was called, data chose to read the value. A parent whose read makes its
// rows again (a map read inside a batch, a backed source, whose every read
// makes a row from bytes) gives a row of the same content where nothing
// changed; a write that changes a value under any key of an array or a
// plain object, adds or takes out such a key, or puts the keys in another
// order gives one of other content. A row may hold any value (clause 11):
// a cycle, nesting thousands deep, or one object reached by many paths (a
// row of 40 objects, each holding the next twice, has 2^40 paths). So the
// walk goes at most SAME_DEPTH arrays and objects down, and into at most
// SAME_STEPS of them for one row or value; past either, two values that
// differ by Object.is count as changed, which gives an update (legal, and
// what a node made in a batch was given before this compare came). It
// never overflows the stack, and its work is bounded. Once one compare has
// gone into SAME_MEMO of them, it remembers each pair of objects that
// finished comparing the same, and a pair met again is the same at once,
// so a row whose objects are reached by many paths costs in proportion to
// its objects, not its paths (a pair still being compared, met again
// through a cycle, is walked again, to the depth bound). A row below
// SAME_MEMO allocates nothing.
const SAME_DEPTH = 64
const SAME_STEPS = 10_000
const SAME_MEMO = 1_000
let sameSteps = 0
// the pairs that finished comparing the same once SAME_MEMO steps were
// taken, by identity (no user code runs): a's first b, and its others;
// null below SAME_MEMO and between compares
let samePairs                             = null
let sameMore                                  = null

function sameContent(a         , b         )          {
  sameSteps = SAME_STEPS
  try {
    return same(a, b, 0)
  } catch {
    // a getter or a Proxy trap threw, or a byte view's buffer was detached:
    // no user function was called, data chose to read the value, so the
    // error is not kept; the row counts as changed (an update, legal)
    return false
  } finally {
    samePairs = null
    sameMore = null
  }
}

function same(a         , b         , depth        )          {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (samePairs !== null && (samePairs.get(a) === b || sameMore?.get(a)?.has(b) === true)) return true
  if (depth === SAME_DEPTH || --sameSteps < 0) return false
  if (!sameObject(a, b, depth)) return false
  if (sameSteps <= SAME_STEPS - SAME_MEMO) {
    const had = (samePairs ??= new Map()).get(a)
    if (had === undefined) samePairs.set(a, b)
    else if (had !== b) {
      const more = (sameMore ??= new Map()).get(a)
      if (more === undefined) sameMore.set(a, new Set([b]))
      else more.add(b)
    }
  }
  return true
}

function sameObject(a        , b        , depth        )          {
  const pa = Object.getPrototypeOf(a)
  if (pa !== Object.getPrototypeOf(b)) return false
  if (ArrayBuffer.isView(a)) {
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
    const v = b                   
    const y = new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
    if (x.length !== y.length) return false
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
    return true
  }
  if (pa === Array.prototype) {
    if ((a             ).length !== (b             ).length) return false
  } else if (pa !== Object.prototype && pa !== null) return false
  const ka = Reflect.ownKeys(a)
  const kb = Reflect.ownKeys(b)
  if (ka.length !== kb.length) return false
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i]
    if (k !== kb[i] || !same((a       )[k], (b       )[k], depth + 1)) return false
  }
  return true
}

// A parent's change since a node was made, as one batch, legal from what
// the parent gave then (clause 8): removes, then adds and updates (a row
// whose content is not the same, whole: sameContent, so a row the parent
// made again unchanged gives nothing, as it gives nothing to a node made
// after the batch), in the parent's order now; the order's change as
// diffOrder gives it. A scalar parent: its value, by the same rule. null:
// no change.
function sinceBirth(b       , seq        , origin             )                          {
  const p = b.node
  const shared = (p.runtime.sharedNow ??= new Map())
  // nodes that share a birth share its change too: one batch, as a parent's
  if (shared.has(b)) return shared.get(b)                           
  const d = changeSince(b, birthOf(p, shared), seq, origin)
  shared.set(b, d)
  return d
}

function changeSince(b       , at       , seq        , origin             )                          {
  if (b.rows === null) {
    const next = at.value
    if (sameContent(b.value, next)) return null
    return { seq, origin, rows: [], order: undefined, scalar: { prev: b.value, next } }
  }
  const was = b.rows
  const now = at.rows                        
  const rows                  = []
  for (const [k, prev] of was) if (!now.has(k)) rows.push({ op: 'remove', key: k, prev })
  for (const [k, row] of now) {
    if (!was.has(k)) rows.push({ op: 'add', key: k, row })
    else {
      const prev = was.get(k)
      if (!sameContent(prev, row)) rows.push({ op: 'update', key: k, row, prev, path: EMPTY_PATH })
    }
  }
  let order                          
  const o = at.order
  if (b.order !== null || o !== null) {
    const d = diffOrder(b.order ?? [], o ?? [])
    if (d.length > 0) order = d
  }
  if (rows.length === 0 && order === undefined) return null
  return { seq, origin, rows, order, scalar: undefined }
}

// data 4 (K3): whether a source a node reads from, through any parent or
// any reactive argument of a node above it (DataNode.args), was written in
// the open batch (it waits in the runtime's dirty list), has a write
// waiting in the runtime's queue (a reactive view's param source, written
// from an effect, while the view reads the new value already), or is a
// backed source whose take is open. Walked only for a node made inside an
// open batch.
function writtenAbove(parents                          )          {
  const seen = new Set               ()
  const stack = parents.slice()
  while (stack.length > 0) {
    const x = stack.pop()                 
    if (seen.has(x)) continue
    seen.add(x)
    if (x.kind === 'source') {
      const q = x                                          
      if (q.inDirty === true || (q.queued ?? 0) > 0 || x.runtime.spanOwner === x) return true
      continue
    }
    for (let i = 0; i < x.parents.length; i++) stack.push(x.parents[i])
    const a = x.args
    if (a !== null) for (let i = 0; i < a.length; i++) stack.push(a[i])
  }
  return false
}

export          class DataNode      {
           id        
           kind                                  
           opName        
           runtime         
           parents                          
           height        
  // children/effects are arrays, not Sets: fan-out is small, iteration is the
  // per-commit hot path (no iterator allocation), and removal is rare (dispose).
           children                  = []
           effects                     = []
  // data 5 (D1): the node's path readers, filed by key (kernel/paths.ts);
  // null while it has none. The effect phase looks each delta's key up in
  // it once, so a node with no path reader pays one field check.
  paths                        = null
  // data 5, D2 (the lens, api/lens.ts): the views made on this node through
  // a lens, by their operator's dedupKey, so the same operator with the
  // same arguments on any lens of this node gives one view (a lens keeps
  // nothing, so the cache is the node's). null until the first; a held
  // view met there is dropped and made again, as the handle's cache does.
  lensViews                                    = null
           scope              
  disposed = false
  // null: this node's keys are its own (a plain source, a bucket view, a
  // scalar). Otherwise the backed source whose row numbers its keys are: an
  // operator keeps its first parent's (BACKING.md section 5). Set once,
  // when the node is made; never read per delta.
  domain                   = null
  // true: this node has no arrival order to give — a numbered node, or a
  // view whose rows came from one (a bucket view over a backed source, and
  // the views over it). Where data 4 uses arrival, such a node uses its
  // keys' order as text (BACKING.md section 5 item 5). Set once, when made.
  noArrival = false
  // data 5, D3: true for a backed source and every node whose rows come
  // from one: its keys are row numbers a backing gives, so a read of it
  // disposed throws and a cut-off copy is never made (BACKING.md section 5
  // item 2). A plain family of rows in two levels has no arrival order but
  // is not numbered: it keeps clause 2b as a plain source does. Set once,
  // when made.
  numbered = false
  // data 5, D3: the partition every row of this node is in, when they are
  // all in one (a partition node and the views over it); null otherwise. A
  // row key coming in to such a node is joined with it (textkeys.ts keyIn).
  inPart                = null
  // data 5, D3: the family of a node whose rows come from a source of rows
  // in two levels: that source's key domain. A source of two levels holds
  // its own, every operator its first parent's, so a view whose keys are
  // its own (group, lengthBuckets, distinct: its domain is null) still
  // holds it. null on a node of one level. A mirror's move and a set
  // operator's operands check it before anything that reads domain. Set
  // once, when made.
  family                   = null
  // data 5: every view this node reads from (its parents, theirs, and so
  // on) that has no arrival order, each once, reached through such views
  // only. A read of a node with no arrival order checks that neither it nor
  // any of these was disposed (BACKING.md section 5 item 2): one check
  // each, no walk of the graph. Made once, when the node is made (and again
  // when a mirror moves); empty, and shared, for every data 4 node.
  ups                           = NO_UPS
  // data 4 (K3): a node made inside an open batch, after a write to a
  // source it reads from, makes its first state with that write in it
  // (clause 2); the batch's commit then tells it the batch from before that
  // write, which it would apply a second time. So such a node keeps here
  // what each parent gave when it was made, and at that commit takes each
  // parent's change since then in place of the parent's batch (rebirth).
  // null for every other node, and once that commit has come.
  birth                 = null
  // data 5 (BACKING.md section 4): the backed source whose fault came in a
  // commit this node had settled in (or was settling in) when it came:
  // its state may hold part of that commit's change, so every read of it,
  // and every view or sink made on it, throws, naming the fault. null for
  // every other node.
  spoiledBy                   = null
  // data 4 (K3): the nodes this node's reactive arguments are read from
  // (ops/reactive.ts bindParam). Not parents: a change to one reaches this
  // node through its hidden param source, written at the next commit. But
  // inside a batch this node reads the argument's new value at once (clause
  // 2), so a node made over it after a write to the argument's source has
  // that write in its first state: writtenAbove walks these as it walks
  // parents. null for a node with no reactive argument.
  args                         = null
  // the subscriptions on those nodes (bindParam), which write this node's
  // hidden param sources: dropped when this node is cut off (cutBelow)
  argSubs                              = null
  // true once this node is disposed, or cut off below a disposed node
  // (cutBelow): it keeps its last state, every read gives that state (in an
  // open batch too: pulls), it is told nothing more, and none of its
  // functions is called again. It never turns back.
  held = false
  // A held node whose rows are its parents' (readsThrough) while a parent
  // it reads them from is not held (a set operator's other operand) or
  // reads its own rows through one that is not: the rows (and order) it
  // held, which its reads give from then on (keptThen, keepMade). null
  // otherwise: a held node that holds its own rows gives those.
  kept              = null

  // per-commit input slots (runtime-managed): in0/inFrom0 cover the
  // single-parent common case with zero allocation; inMore is the rare
  // multi-parent overflow. settledSeq: +seq = settled this commit; -seq =
  // enqueued this commit; 0 = untouched (seq starts at 1).
  in0                          = null
  inFrom0                       = null
  inMore                                                            = null
  settledSeq = 0

  // `reads`: the row fields this node reads of its first parent, when it
  // reads named fields only and gives out no rows (a field aggregate,
  // BACKING.md section 6); null, the default: the whole row.
  constructor(
    runtime         ,
    kind                       ,
    opName        ,
    parents                          ,
    reads                           = null,
  ) {
    // One runtime a graph: a commit settles only its own runtime's nodes, so
    // a view over parents on two runtimes would miss one parent's commits
    // (BACKING.md section 2). Refused before anything is linked.
    for (let i = 0; i < parents.length; i++) {
      const p = parents[i]
      if (p.runtime !== runtime)
        throw new Error(
          `data: a ${opName} view over parents on two runtimes — every node of a view's graph commits on one Runtime`,
        )
      p.assertUsable()
    }
    this.id = nextNodeId++
    this.kind = kind
    this.opName = opName
    this.runtime = runtime
    this.parents = parents
    if (kind === 'operator' && parents.length > 0) {
      this.domain = parents[0].domain
      this.noArrival = parents[0].noArrival
      this.numbered = parents[0].numbered
      this.inPart = parents[0].inPart
      this.family = parents[0].family
    }
    if (making !== null) making.push(this) // linked next: see makeAll
    let h = 0
    for (const p of parents) {
      if (p.height + 1 > h) h = p.height + 1
      p.children.push(this)
    }
    this.height = h
    this.ups = upsOf(parents)
    this.scope = currentScope()
    this.scope?.add(this)
    runtime.register(this)
    // a view made over a node that is held (disposed, or cut off below a
    // disposed node), whose rows come from it (cutWith), is cut off as it is
    // made: its first state is that node's last state, and it is told
    // nothing more (cutBelow). A mirror is not: it can be moved. Decided
    // before a backed source hears of it: such a view never listens.
    let cut = false
    if (!this.disposed && !this.moves())
      for (let i = 0; i < parents.length; i++)
        if (parents[i].held && this.cutWith(parents[i])) {
          cut = true
          break
        }
    if (cut) holdOff(this)
    // data 5: a backed source listens while it has a child or an effect
    // (BACKING.md section 6). A node made in a scope that had ended was
    // disposed just above, and never came; nor did one cut off as it is made.
    else if (!this.disposed)
      for (let i = 0; i < parents.length; i++) {
        const b = backedOf(parents[i])
        if (b !== null) b.nodeCame(this, reads)
      }
    // data 4 (K3): made inside an open batch after a write above it: what
    // its parents give now, kept for the batch's commit (rebirth)
    if (runtime.midBatch && !this.held && parents.length > 0 && writtenAbove(parents)) {
      const shared = (runtime.sharedBirths ??= new Map())
      this.birth = parents.map((p) => birthOf(p, shared))
      runtime.bornIn(this)
    }
  }

  // data 4 (K3): at the commit of the batch this node was made in, before
  // it settles (the runtime calls this): each parent's change since the
  // node was made, in place of the parent's batch, which runs from before
  // the batch and so holds the writes the node's first state already has.
  // A parent that changed nothing since gives nothing; false when none did.
  rebirth(seq        , origin             )          {
    // (Called only while it has a birth: a node cut off or disposed since it
    // was made has none, so it is not settled; hold and dispose drop it.)
    const birth = this.birth           
    this.birth = null
    this.clearInputs()
    let changed = false
    for (let i = 0; i < birth.length; i++) {
      const b = birth[i]
      // a mirror that moved since: its control source's change moves it.
      // Every other parent gives its change from the birth to its state
      // now, a parent disposed since, or one whose state comes through a
      // node disposed since (a mirror pointed at it, a view below such a
      // mirror, an except whose excluded view went), too: such a parent
      // keeps the state of its last commit (its own rows, or its copy,
      // kept), as it gives it to a view made now, so this node ends as one
      // made after the batch over it. (A node whose rows come from a
      // disposed node is cut off, and has no birth left.)
      if (!this.parents.includes(b.node)) continue
      const d = sinceBirth(b, seq, origin)
      if (d !== null) {
        this.ingest(b.node, d)
        changed = true
      }
    }
    return changed
  }

  // Accumulate one parent's batch for this commit (runtime calls this).
  ingest(from               , batch                  )       {
    if (this.in0 === null) {
      this.in0 = batch
      this.inFrom0 = from
    } else {
      ;(this.inMore ??= []).push({ from, batch })
    }
  }

  clearInputs()       {
    this.in0 = null
    this.inFrom0 = null
    if (this.inMore !== null) this.inMore.length = 0
  }

  // Produce this node's output batch for the commit; null = nothing changed.
                                                                            

  // Materialized collection state (scalar nodes throw; see ScalarNode).
                                       
  // Current order, if this node is ordered (null otherwise).
  currentOrder()                           {
    return null
  }

  // Read-only full row pass — the NO-COPY counterpart of snapshot() for
  // one-pass consumers (construction-time seeding, settle-time rebuilds).
  // A callback visitor rather than an iterator: V8 inlines the callback and
  // elides all iterator machinery, ~5× faster than copy-then-iterate at 10k
  // rows (and generators are barely better than the copy). The base
  // delegates to snapshot(), which is midBatch-correct for every node;
  // materialized nodes override with a direct view pass behind the same
  // midBatch fallback, and SourceNode iterates its store (current even
  // mid-batch). Contract: do NOT mutate this node inside fn.
  each(fn                                 )       {
    for (const [k, v] of this.snapshot()) fn(k, v)
  }

  // Live row count — O(1) on nodes with a materialized view or store,
  // snapshot().size (O(N)) as the universal fallback.
  rowCount()         {
    return this.snapshot().size
  }

  // ── membership / row lookup protocol ────────────────────────────────────
  // Per-key access for multi-parent operators: set algebra queries its
  // parents per touched key instead of mirroring every parent's rows (the
  // mirrors were the dominant retained memory on wide graphs). Valid
  // whenever the node is settled — during a flush, height order guarantees
  // every parent settled first (and midBatch is false there: the flush runs
  // after batchDepth returns to 0). hasRow is distinct from rowAt because a
  // row's VALUE may legitimately be undefined (v3 has no sparse holes —
  // undefined rows are first-class). These base fallbacks materialize a
  // snapshot per call (O(N), correct for any node, midBatch-safe). The
  // sources and most in-tree collection views (filter, map, the ordered
  // views, between, the bucket views, the set operators, a mirror) override
  // them with O(1) materialized reads; distinct, keys and values keep
  // these (rowOf reads such a view from one snapshot: api/index.ts viewRow).
  hasRow(key        )          {
    return this.snapshot().has(key)
  }

  rowAt(key        )                  {
    return this.snapshot().get(key)
  }

  // data 5 (data-sink.4): the version of this node's row at key, read from
  // the version column of the source the row comes from; undefined when
  // the row has none. A sink's commit object reads it while the commit's
  // effects run, so it is the version after the commit. A collection view
  // keeps its first parent's keys and that parent's row at a key (a filter,
  // map, the compare filters, between, an order, values, keys, a
  // mirror at its parent now), so it asks that parent; a view whose keys
  // are its own (group, distinct) and a union override this. A disposed or
  // cut-off view gives none: its rows are its last state, not the source's
  // now. A scalar has no rows. Not called on any write or settle: data 4's
  // paths pay nothing for it.
  versionAt(key        )                     {
    if (this.held || this.kind !== 'operator' || this.parents.length === 0) return undefined
    return this.parents[0].versionAt(key)
  }

  // Whether this node's rows come from parent p, as opposed to a parent
  // that only makes it run again (a filter's dependency, the hidden source
  // of a reactive argument or of between's bounds, a mirror's control): its
  // first parent; every operand of a set operator (which overrides this).
  takesRowsFrom(p               )          {
    return this.parents[0] === p
  }

  // Whether this node is cut off when parent p is disposed (cutBelow), or
  // made over p once p is held: its rows come from p. Its first parent; a
  // union's every operand; an intersect's or an except's first operand only
  // (its other operands only decide which of the first's rows it holds, as
  // a dependency would: one disposed is read at its last state). Narrower
  // than takesRowsFrom, which a broken backed source's cut uses (cutOff).
  cutWith(p               )          {
    return this.parents[0] === p
  }

  // Whether this node's order is parent p's own (a mirror of p; since the
  // lens took tap away, only a mirror), so that p's order moving moves
  // this node's too. Most nodes: no.
  keepsOrderOf(_p               )          {
    return false
  }

  // Whether this node can be pointed at another view (a mirror): a dispose
  // above it does not cut it off (cutBelow), since it can be moved.
  moves()          {
    return false
  }

  // Whether a read makes this node's state from its parents now (inside an
  // open batch, clause 2) rather than give the state it holds. Not once it
  // is held (disposed, or cut off below a disposed node): its reads give
  // its last state, and call none of its functions.
  get pulls()          {
    return this.runtime.midBatch && !this.held
  }

  // Whether this node's rows are read from its parents as it is read, with
  // no copy of its own: between, an order, a set operator, values.
  readsThrough()          {
    return false
  }

  // This node's keys, a key's row, and its order, as it gave them at its
  // last commit (or, made inside the batch open now, as it was made): for
  // the copy a view cut off keeps (keptThen), read inside
  // Runtime.lastReads (no pull), a batch this node gave in the commit in
  // flight undone around them (keysThen, rowThen, orderThen). A node that
  // holds its rows gives its own; a source undoes its writes in the open
  // batch (SourceNode); a node whose rows are its parents' gives its
  // parents' then, for a key it held then (NONE: no row).
  lastKeys()                   {
    return this.snapshot().keys()
  }

  lastRow(key        )          {
    return this.hasRow(key) ? this.rowAt(key) : NONE
  }

  lastOrder()                           {
    return this.currentOrder()
  }

  // The end of the constructor of a node whose rows are its parents': one
  // made over a held node is held as it is made (above), and if a parent
  // it reads its rows from is not held it keeps the rows it was made with.
            keepMade()       {
    if (this.held && !this.numbered && rowsLive(this)) {
      const o = this.currentOrder()
      this.kept = { rows: this.snapshot()                        , order: o === null ? null : o.slice() }
    }
  }

  // A node that can no longer be kept right throws here, so no view (in the
  // constructor above, for each parent) and no subscription (connect) is
  // made on it: a broken backed source (data 5, BACKING.md section 4, its
  // own override), and a node that a backed source's fault spoiled
  // (spoiledBy). Every other node can always be built on.
  assertUsable()       {
    if (this.spoiledBy !== null) this.spoiledBy.assertUsable()
  }

  connect(entry                  )                     {
    this.assertUsable()
    entry.bornSeq = this.runtime.connectSeq()
    entry.at = nextStamp()
    this.effects.push(entry)
    const self = this
    const handle                     = {
      dispose() {
        entry.dead = true // tombstone: a snapshot iteration mid-phase must skip it
        const i = self.effects.indexOf(entry)
        if (i >= 0) {
          self.effects.splice(i, 1)
          backedOf(self)?.effectsMoved() // data 5: a backed source's listener left
          self.childLeft()
        }
      },
    }
    currentScope()?.add(handle                                  )
    // data 5: a backed source's listener came (unless a scope that had
    // ended disposed it just above)
    if (entry.dead !== true) backedOf(this)?.effectsMoved()
    return handle
  }

  dispose()       {
    if (this.disposed) return
    this.disposed = true
    // cut off before (cutBelow): it made its copy then, if it keeps one
    const cut = this.held
    this.held = true
    let leftFrom                         = null
    for (const p of this.parents) {
      const i = p.children.indexOf(this)
      if (i >= 0) {
        p.children.splice(i, 1)
        backedOf(p)?.nodeLeft(this) // data 5: a backed source's listener left
        ;(leftFrom ??= []).push(p)
      }
    }
    // A node whose rows are its parents' keeps them, as they were at its
    // last commit, while a parent it reads them from can still change them
    // (keepRows): its reads give that state from now on (SCHEDULE clauses
    // 2b and 7), inside a batch too, whether its owner, its scope's end or
    // data (clause 4) disposed it, and so do the views below it cut off
    // with it. One cut off before made its copy then: never two.
    if (!cut) keepRows(this)
    // every view whose rows come from this node is cut off (cutBelow), before
    // the links to it go: its functions are never called on rows that are gone
    this.runtime.cutHere(cutBelow(this))
    // disposed while it waits on the agenda of the commit in flight (from a
    // view's function): it does not settle in it
    this.runtime.cutOne(this)
    this.children.length = 0
    this.birth = null
    for (const e of this.effects) e.dead = true // see connect() — snapshot iterations
    this.effects.length = 0
    // its path readers go with its effects (they are told nothing more)
    if (this.paths !== null) {
      this.paths.dropAll()
      this.paths = null
    }
    this.scope?.delete(this)
    // a parent this node left is told so once this node is gone (a
    // partition's node then goes if nothing else reads it: PartNode.childLeft)
    if (leftFrom !== null) for (let i = 0; i < leftFrom.length; i++) leftFrom[i].childLeft()
  }

  // A child or an effect of this node left it (data 5, D3: a partition's
  // node goes with its last). Most nodes: nothing.
  childLeft()       {}
}

// ── helpers ──────────────────────────────────────────────────────────────────

// data 5: a backed source broke (BACKING.md section 4). Every view over it
// (each node whose rows come from it, or from a view over it: takesRowsFrom)
// is told nothing more, from any parent: it is taken out of each parent's
// children. So a write to a plain source that feeds such a view (a filter's
// dependency, a reactive argument's hidden source) commits as if the view
// were not there, and the view keeps its last state. A view whose rows come
// from elsewhere (a plain view with a dependency over the source) stays, and
// that dependency is told nothing more. Gives the views cut off, for the
// commit in flight (Runtime.sourceBroke).
export function cutOff(src               )                  {
  const over                  = []
  const seen = new Set               ([src])
  const stack                  = [src]
  // data 5, D3: a source's partition nodes are its children too, kept apart
  const pn = (src                   ).partNodes
  if (src.kind === 'source' && pn != null) {
    ;(src                   ).partNodes = null
    for (const c of pn.values())
      if (!seen.has(c)) {
        seen.add(c)
        over.push(c)
        stack.push(c)
      }
  }
  while (stack.length > 0) {
    const x = stack.pop()                 
    for (const c of x.children)
      if (!seen.has(c) && c.takesRowsFrom(x)) {
        seen.add(c)
        over.push(c)
        stack.push(c)
      }
  }
  for (const n of over) {
    n.birth = null // told nothing more: not even the commit it was made in
    for (const p of n.parents) {
      const i = p.children.indexOf(n)
      if (i >= 0) p.children.splice(i, 1)
    }
  }
  return over
}

// A node was disposed (by its owner, by a scope's end, or by data: SCHEDULE
// clause 4 stops a view that throws). Every view whose rows come from it,
// or from a view over it (cutWith: a union's any operand, an intersect's or
// an except's first only; narrower than the reach cutOff uses), is cut off:
// taken out of every parent's children (a backed source is told its
// listener left: nodeLeft), its births and the subscriptions of its
// reactive arguments dropped, and held: it keeps its last state, which its
// reads give, is told nothing more, and none of its functions is called
// again. Before this, such a view stayed a child of its other parents (a
// filter's dependency, the hidden source of a reactive argument or of
// between's bounds), and at their next change called its function with the
// disposed node's stale rows, rows that were gone. A mirror is not cut off,
// nor the views below it (it can be moved; until then it reads its last
// state). Gives the views cut off, for the commit in flight (Runtime.cutHere).
// A view that the scope whose end is running disposes later is cut off now
// too, and makes its copy now (if it keeps one): the scope disposes what it
// owns in the order it was made, and a child scope's cleanups run as that
// child is disposed, so a cleanup may write between this dispose and its
// own. Its own dispose makes no second copy.
export function cutBelow(gone               )                  {
  let over                         = null
  const stack                  = [gone]
  while (stack.length > 0) {
    const x = stack.pop()                 
    // (no child leaves x.children while the walk runs: unlink, below)
    const kids = x.children
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i]
      if (!c.held && !c.moves() && c.cutWith(x)) {
        hold(c) // held now: met again through another path, it is skipped
        ;(over ??= []).push(c)
        stack.push(c)
      }
    }
    // data 5, D3: a source's partition nodes are its children too, kept
    // apart (PartNode); cut off with it, they leave its map
    if (x.kind === 'source') {
      const pn = (x                   ).partNodes
      if (pn != null) {
        ;(x                   ).partNodes = null
        for (const c of pn.values())
          if (!c.held) {
            hold(c)
            ;(over ??= []).push(c)
            stack.push(c)
          }
      }
    }
  }
  if (over === null) return NO_NODES
  unlink(over, gone)
  return over
}

const NO_NODES                  = []

// Take the views just cut off (held now) out of their parents' children:
// one pass over each parent's children, however many of them were cut
// (a backed source is told each listener that left: nodeLeft). The
// disposed node's own children are all dropped by its dispose.
function unlink(over                          , gone               )       {
  const seen = new Set               ([gone])
  for (let i = 0; i < over.length; i++) {
    const ps = over[i].parents
    for (let j = 0; j < ps.length; j++) {
      const p = ps[j]
      if (seen.has(p)) continue
      seen.add(p)
      const kids = p.children
      const b = backedOf(p)
      const left                         = b === null ? null : []
      let w = 0
      for (let r = 0; r < kids.length; r++) {
        const c = kids[r]
        if (!c.held) kids[w++] = c
        else left?.push(c)
      }
      const went = kids.length > w
      kids.length = w
      // data 5: a backed source's listeners left (told once its children
      // are what they are now)
      if (left !== null) for (let r = 0; r < left.length; r++) b .nodeLeft(left[r])
      if (went) p.childLeft()
    }
  }
}

// ── the rows a view cut off keeps ────────────────────────────────────────────

// What a held node whose rows are its parents' keeps (DataNode.kept).
                       
                                     
                                          
 

// No row (DataNode.lastRow, rowThen).
export const NONE                = Symbol('data.none')

// Whether a parent n reads its rows from can still change them, or holds
// a change n has not taken: one not held; a source, disposed or not (a
// disposed source still takes writes, as in data 4, and gives them to its
// reads); one held that gave a batch in the commit whose settle runs (it
// was disposed or cut off after it settled, from a view's function: n,
// cut off before it settled, keeps what that parent gave before it,
// undone around the copy's reads); or one held while it reads its own
// rows through one of these.
function rowsLive(n               )          {
  const ps = n.parents
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i]
    if (!n.takesRowsFrom(p)) continue
    if (!p.held || p.kind === 'source' || n.runtime.gaveHere(p)) return true
    if (p.kept === null && p.readsThrough() && rowsLive(p)) return true
  }
  return false
}

// The copy n keeps as it is cut off: its keys, rows and order at its last
// commit (the state its last batch told), or, made inside the batch open
// now, as it was made. Inside an open batch a node holds its last commit's
// state (it settles at the commit), but a source holds its writes (it
// applies them as they come: SourceNode undoes them); while a commit
// settles, a node that settled in it holds the new state (its batch is
// undone: Runtime.batchHere), unless n gave a batch in it too.
function keptThen(n               )       {
  const had = thenRows
  const undid = undoThen
  thenRows = null
  try {
    return n.runtime.lastReads(n, () => {
      undoThen = n.runtime.undoingNow
      const order = orderThen(n)
      const rows = new Map                 ()
      for (const k of order ?? keysThen(n)) {
        const r = rowThen(n, k)
        rows.set(k, r === NONE ? undefined : r)
      }
      return { rows, order }
    })
  } finally {
    thenRows = had
    undoThen = undid
  }
}

// While a copy is made (keptThen): whether a batch given in the commit in
// flight is undone around its reads (Runtime.undoingNow). Read once for
// the copy: when it is false (outside a commit's settle, the usual case)
// no read of one key looks for a delta to undo.
let undoThen = false

// While a copy is made (keptThen): the rows of each node read whose read
// of one key makes a snapshot of all of them (a node that keeps the base
// hasRow and lastRow: distinct, keys), taken once for the copy, so the
// copy costs in proportion to the rows read, not to their square. Every
// other node reads one key at once. null between copies.
let thenRows                                                  = null

const baseHasRow = DataNode.prototype.hasRow
const baseLastRow = DataNode.prototype.lastRow
const baseLastKeys = DataNode.prototype.lastKeys

// n's rows as it holds them now (no node pulls inside lastReads), one
// snapshot for the copy, for a node whose read of one key makes one
// (null: it reads one key at once, or keeps its own lastRow)
function rowsOnce(n               )                              {
  if (n.hasRow !== baseHasRow || n.lastRow !== baseLastRow) return null
  const memo = (thenRows ??= new Map())
  let rows = memo.get(n)
  if (rows === undefined) memo.set(n, (rows = n.snapshot()                        ))
  return rows
}

// each delta of a batch by its key, made once per batch
const undoIndex = new WeakMap                                              ()

function deltaHere(n               , key        )                            {
  const b = n.runtime.batchHere(n)
  if (b === null || b.rows.length === 0) return undefined
  let ix = undoIndex.get(b)
  if (ix === undefined) {
    ix = new Map()
    for (const d of b.rows) ix.set(d.key, d)
    undoIndex.set(b, ix)
  }
  return ix.get(key)
}

// What n gave for key at its last commit (NONE: it had no such row). A
// held node's copy holds the batch it gave in the commit in flight, if it
// made its copy after it gave it: undone as its own rows are.
function rowThen(n               , key        )          {
  if (undoThen) {
    const d = deltaHere(n, key)
    if (d !== undefined) return d.op === 'add' ? NONE : d.prev
  }
  if (n.kept !== null) return n.kept.rows.has(key) ? n.kept.rows.get(key) : NONE
  // a node that reads one key at once (rowsOnce gives null for it)
  if (n.lastRow !== baseLastRow || n.hasRow !== baseHasRow) return n.lastRow(key)
  const rows = rowsOnce(n)                        
  return rows.has(key) ? rows.get(key) : NONE
}

function keysThen(n               )                   {
  let keys                  
  if (n.kept !== null) keys = n.kept.rows.keys()
  else {
    const once = n.lastKeys === baseLastKeys ? rowsOnce(n) : null
    keys = once !== null ? once.keys() : n.lastKeys()
  }
  const b = n.runtime.batchHere(n)
  if (b === null || b.rows.length === 0) return keys
  const out = new Set(keys)
  for (const d of b.rows) {
    if (d.op === 'add') out.delete(d.key)
    else if (d.op === 'remove') out.add(d.key)
  }
  return out
}

function orderThen(n               )                  {
  const o = n.kept !== null ? n.kept.order : n.lastOrder()
  if (o === null) return null
  const out = o.slice()
  const b = n.runtime.batchHere(n)
  const ds = b === null ? undefined : b.order
  if (ds !== undefined)
    // undo each order step, the last first
    for (let i = ds.length - 1; i >= 0; i--) {
      const d = ds[i]
      if (d.op === 'orderInsert') out.splice(d.index, 1)
      else if (d.op === 'orderRemove') out.splice(d.index, 0, d.key)
      else {
        out.splice(d.index, 1)
        out.splice(d.from          , 0, d.key)
      }
    }
  return out
}

// What n's parent i gave then: as n was made, for a node made inside the
// batch open now after a write above it (its birth); else at its last
// commit.
export function parentRowThen(n               , i        , key        )          {
  const b = n.birth
  if (b !== null) {
    const rows = b[i].rows                        
    return rows.has(key) ? rows.get(key) : NONE
  }
  return rowThen(n.parents[i], key)
}

export function parentKeysThen(n               , i        )                   {
  const b = n.birth
  return b !== null ? (b[i].rows                        ).keys() : keysThen(n.parents[i])
}

// Cut n off as it is made over a held node (DataNode's constructor): held,
// out of each parent's children, told nothing. No backed source was told it
// came (the constructor decides this first), so none is told it left. Its
// constructor keeps its
// parents' rows once it has made its first state (keepMade).
function holdOff(n               )       {
  hold(n, true)
  for (const p of n.parents) {
    const i = p.children.indexOf(n)
    if (i >= 0) p.children.splice(i, 1) // no backed source heard of it: no nodeLeft
  }
}

// A node whose rows are its parents' (readsThrough), disposed or cut off
// now: a copy of them as it gave them at its last commit (keptThen), while
// a parent it reads them from can still change them (rowsLive), or as it
// was made, made inside the batch open now after a write above it (its
// birth, which no held parent holds). Over a backed source no copy: a read
// of its rows throws (textkeys.ts readable).
function keepRows(n               )       {
  if (!n.numbered && n.readsThrough() && (n.birth !== null || rowsLive(n))) n.kept = keptThen(n)
}

// Cut n off (cutBelow, holdOff): held, told nothing more (its births and the
// subscriptions of its reactive arguments dropped). Its own children stay
// linked to it (it gives them nothing more); it leaves its parents' children
// in cutBelow's unlink, or in holdOff. A node whose rows are its parents'
// keeps a copy of them first (keepRows; one made over a held node keeps
// its first state instead: keepMade).
function hold(n               , making = false)       {
  n.held = true
  if (!making) keepRows(n)
  n.birth = null // told nothing more: not even the commit it was made in
  const subs = n.argSubs
  if (subs !== null) {
    n.argSubs = null
    for (let i = 0; i < subs.length; i++) subs[i].dispose()
  }
}

// Clause-7 wrapper for every public snapshot-then-connect site (api sink()/
// connect(), connectPath, connectRecords, wireSink). Outside a batch the
// attach runs immediately (identity). Inside an open batch() the WHOLE attach
// — init snapshot + connect — defers to the batch's own commit (after settle,
// before effects; Runtime.attachWhenSettled), so init reflects the settled
// post-commit state and the batch's own deltas are not redelivered. The
// returned handle is live immediately: dispose() before the deferred attach
// cancels it; after, it forwards. The ambient scope is captured at CALL time
// (the deferred connect may run outside the caller's scope frame). owned
// false (data 5, D2: a lens's link, which its scope holds itself, and whose
// end disposes this handle): the handle joins no scope.
export function attachSettled(runtime         , attach                          , owned = true)                     {
  if (!runtime.midBatch) return attach()
  let inner                            = null
  let dead = false
  runtime.attachWhenSettled(() => {
    if (!dead) inner = attach()
  })
  const handle                     = {
    dispose() {
      dead = true
      if (inner) inner.dispose()
    },
  }
  if (owned) currentScope()?.add(handle                                  )
  return handle
}

function shallowCopy(v     )      {
  return Array.isArray(v) ? v.slice() : { ...v }
}

// Height re-propagation after a REPARENT (today: only MirrorNode.set). A
// node's height must exceed every parent's or the flush agenda settles it
// BEFORE its input arrives: the repro is a mirror repointed at a TALLER view
// while a descendant built pre-repoint keeps its construction-time height —
// one source write then reaches the descendant along two paths, the
// descendant settles first against the mirror's stale materialized view, and
// the mirror's late batch lingers un-folded until the next re-settling
// commit (the library-v3 PROBE A staleness; STATUS gap 5). Heights only ever
// GROW: recompute from parents, and push increases through descendants.
export function reheight(n               )       {
  let h = 0
  for (const p of n.parents) if (p.height + 1 > h) h = p.height + 1
  if (h <= n.height) return
  ;(n                      ).height = h
  for (const c of n.children) reheight(c)
}

// o[k] = v, where k is a key data did not choose (a row's key, a bucket's
// name, a field name): for k '__proto__' a plain assignment sets o's
// prototype (on a plain object or an array) instead of a field, so that one
// key is defined as an own field, as every other key is. One compare for
// every other key.
export function setOwn(o        , k             , v         )       {
  if (k === '__proto__') Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true })
  else (o       )[k] = v
}

// A walk of a row reads own fields only (data 5, D2's review): a name the
// value does not hold as its own field is not there, whatever its prototype
// gives (an absent '__proto__' would give the prototype itself, which a
// read then froze; 'constructor', 'toString', an array's or a string's
// methods a function). A string's own length and characters, an array's
// length and items, bytes' items and length, and an own field named
// '__proto__' read as any field (holds()). o may be any value but null or
// undefined.
export function ownField(o     , k             )          {
  return holds(o, k) ? o[k] : undefined
}

// Whether a walk of a row finds k on v (v not null or undefined): v holds k
// as its own field, or v is bytes and k is 'length'. A byte view's length
// is its prototype's, where a text's and an array's are their own, yet it
// is the bytes' part as an array's length is: a read there gives it, and a
// write of undefined there changes the row (pathCopy spreads the bytes into
// fields), as before the own-fields walk and as fero's kernel applies it.
export function holds(v     , k             )          {
  return Object.hasOwn(v, k) || (k === 'length' && ArrayBuffer.isView(v))
}

// The value at path below v, by own fields only (ownField): undefined
// below a null or undefined, or at a name a value does not hold.
export function leafAt(v         , path      )          {
  let cur      = v
  for (let i = 0; i < path.length; i++) {
    const p = path[i]
    if (cur == null || !holds(cur, p)) return undefined
    cur = cur[p]
  }
  return cur
}

// data 5 (data-sink.3): a row is frozen, deeply, the first time data hands
// it out (to a reader, or to a sink through its commit object), and not
// before: a write freezes nothing. Safe by the path-copy law: data never
// changes a row in place (a write makes new objects along its path and
// only reads the rest), so a frozen row never stops a later write, and a
// row is never unfrozen.
//
// Only plain data is walked and frozen: an array, or an object whose
// prototype is Object.prototype or null, that is no prototype itself
// (plainData). Anything else in a row is an
// opaque leaf, handed out as it is, neither walked nor frozen: a class
// instance, a Date, a Map, a Set, bytes (a typed array, a DataView, an
// ArrayBuffer, which cannot be frozen anyway), a function, and a data
// handle (a Proxy with a null prototype, told apart by the node it
// answers for its node key). (The builder's safe default; whether such
// values stay opaque leaves is an open point for the owner: STATUS.md.)
//
// Children are frozen before their parent, so a part frozen by data is
// frozen deeply, and a part found frozen is taken as frozen deeply and not
// walked again (a row the app froze itself too); a row handed out before
// costs one check. A throw part-way (a Proxy that refuses to be frozen)
// leaves the parts above it unfrozen, so the next hand-out walks again
// rather than taking a half-frozen row as frozen. A part met again while
// it is on the path being walked is a cycle, and ends there. Returns v.
const OBJECT_PROTO = Object.prototype
const NODE_KEY = Symbol.for('data.v4.node')
// the parts on the path being walked (empty between hand-outs)
const walking           = []

export function handOut   (v   )    {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v) && plainData(v          )) {
    try {
      freezeDeep(v          )
    } finally {
      walking.length = 0
    }
  }
  return v
}

// A path link's hand-out (data 5, D2's review, m7's line 10): handOut(v)
// walks every field of every unfrozen container, and a write below a value
// handed out before makes new only the containers along its path. So a
// link that knows the value it last handed out was frozen deeply hands the
// next one out along the write's path alone (handOutAlong), and freezes
// exactly what handOut would. "Frozen deeply" is what handOut's walk would
// find frozen: every part of plain data reachable from the value through
// parts of plain data (by Object.keys, as handOut walks) is frozen. handOut
// takes a part found frozen as frozen deeply and does not look; these look,
// and only to say: never to freeze more, and a read that throws in a look
// gives false. A look reads at most `looks` parts, past which it says
// false. False only costs speed (the link's next write is handed out by the
// whole walk again), so every answer here may be false where true would be
// right, never the other way. Exact for rows of data fields: a getter or a
// Proxy in a row may give another object at each read, so handOut's walk
// and this one may meet different objects there (neither hands the app a
// frozen value there anyway). conformance/handout-along.test.ts compares
// both with handOut on seeded rows and writes.
const LOOKS_WRITE = 32 // a write's looks inside parts found frozen
export const LOOKS_ATTACH = 4096 // a link's first value, once
let looks = 0

// handOut(v), and whether v is now frozen deeply. ref, when given, is a value
// known to be frozen deeply (the link's last one): a part of v found frozen
// that is the part of ref at the same place (a row made by spreading the
// last one) is frozen deeply with no look.
export function handOutDeep(v         , ref          , budget         = LOOKS_WRITE)          {
  if (v === null || typeof v !== 'object') return true
  looks = budget
  if (Object.isFrozen(v)) return v === ref || frozenDeep(v)
  try {
    if (!plainData(v)) return true // an opaque leaf: handOut leaves it, and walks nothing below
    return freezeDeepSaying(v, ref !== null && typeof ref === 'object' && plainData(ref) ? ref : undefined)
  } finally {
    walking.length = 0
  }
}

// handOut(v) for v written at path below prev (pathCopy or pathDelete:
// each container along path[from ..] new, every other part prev's), where
// prev was frozen deeply and keptPlain(prev, path, from) holds (so each
// container the write copied was plain data, and its other fields are
// parts of prev reachable through plain data: all frozen). handOut's walk
// would meet each of those frozen and leave it, so this walks the path
// only: the containers top down while they are unfrozen, then the value at
// the end as handOut's walk takes a child, then the containers frozen
// bottom up, children before their parent as handOut freezes them. Gives
// whether v is now frozen deeply. v is the write's own container there
// (plain data a write made), so it is not asked.
export function handOutAlong(v         , path      , from = 0)          {
  const last = path.length - 1
  if (last < from) return handOutDeep(v)
  if (v === null || typeof v !== 'object') return true
  // one step below v, a value no object written (a field set): v alone
  if (last === from && !Object.isFrozen(v)) {
    const k = path[from]
    const x = Array.isArray(v) && !isItem(v, k) ? undefined : Object.hasOwn(v, k) ? (v                                )[k] : undefined
    if (x === null || typeof x !== 'object') {
      Object.freeze(v)
      return true
    }
  }
  looks = LOOKS_WRITE
  let cur         = v
  let deep = true
  let frozen = false // a container found frozen (another reader handed v out): handOut walks nothing below it
  try {
    for (let i = from; ; i++) {
      if (Object.isFrozen(cur)) frozen = true
      else if (frozen) {
        deep = false // unfrozen below a frozen container: left unfrozen, as handOut leaves it
        break
      } else walking.push(cur)
      const k = path[i]
      // handOut walks an array by its items only: a field of another name
      // (pathCopy sets one, and slice() drops it again) it never reaches
      if (Array.isArray(cur) && !isItem(cur, k)) break
      const x = Object.hasOwn(cur, k) ? (cur                                )[k] : undefined
      if (x === null || typeof x !== 'object') break
      if (i === last) {
        // the value written, as handOut's walk takes a child
        if (Object.isFrozen(x)) deep = frozenDeep(x)
        else if (!plainData(x) || walking.indexOf(x) >= 0) {
          // an opaque leaf, or a cycle onto the walk: left, as handOut leaves it
        } else if (frozen) deep = false
        else deep = freezeDeepSaying(x, undefined)
        break
      }
      if (!plainData(x) || walking.indexOf(x) >= 0) break
      cur = x
    }
    for (let j = walking.length - 1; j >= 0; j--) Object.freeze(walking[j])
    return deep
  } finally {
    walking.length = 0
  }
}

// Is k one of a's items, as handOut's walk reads them (a[0] to a[length - 1])?
function isItem(a           , k                 )          {
  const t = typeof k === 'number' ? String(k) : k
  const i = Number(t)
  return Number.isInteger(i) && i >= 0 && i < a.length && String(i) === t
}

// Would a write at path[from ..] below v copy each container it meets as
// plain data (so the copy's other fields are v's parts, reachable through
// plain data)? A container that is no object is made new and empty, and so
// is every one below it: nothing of v is copied there. One that is an
// object but no plain data (a class instance, bytes, a Date) is spread into
// the copy, its insides with it: no. top false: v is known to be plain data
// (a container a write made), so a write two or more steps below it starts
// at v's child (one step below, v is asked: one cheap check).
export function keptPlain(v         , path      , from = 0, top = true)          {
  let cur      = v
  let i = from
  if (!top && i < path.length - 1 && cur !== null && typeof cur === 'object') {
    cur = Object.hasOwn(cur, path[i]) ? cur[path[i]] : undefined
    i++
  }
  for (; i < path.length; i++) {
    if (cur === null || typeof cur !== 'object') return true
    if (!plainData(cur)) return false
    if (i < path.length - 1) cur = Object.hasOwn(cur, path[i]) ? cur[path[i]] : undefined
  }
  return true
}

// freezeDeep, in the same order, and whether every part of plain data it
// met frozen is frozen deeply (frozenDeep, or the part of ref at its place)
function freezeDeepSaying(o        , ref                    )          {
  walking.push(o)
  let deep = true
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) {
      const x = o[i]
      if (x !== null && typeof x === 'object') {
        if (!Object.isFrozen(x)) {
          if (plainData(x) && walking.indexOf(x) < 0 && !freezeDeepSaying(x, below(ref, i))) deep = false
        } else if (deep && !(ref !== undefined && Object.hasOwn(ref, i) && (ref             )[i] === x) && !frozenDeep(x)) deep = false
      }
    }
  } else {
    const ks = Object.keys(o)
    for (let i = 0; i < ks.length; i++) {
      const x = (o                           )[ks[i]]
      if (x !== null && typeof x === 'object') {
        if (!Object.isFrozen(x)) {
          if (plainData(x) && walking.indexOf(x) < 0 && !freezeDeepSaying(x, below(ref, ks[i]))) deep = false
        } else if (deep && !(ref !== undefined && Object.hasOwn(ref, ks[i]) && (ref                           )[ks[i]] === x) && !frozenDeep(x)) deep = false
      }
    }
  }
  walking.pop()
  Object.freeze(o)
  return deep
}

// the part of ref at k, when it is plain data (so frozen deeply as ref is)
function below(ref                    , k             )                     {
  if (ref === undefined || !Object.hasOwn(ref, k)) return undefined
  const r = (ref                                )[k]
  return r !== null && typeof r === 'object' && plainData(r) ? r : undefined
}

// Whether o, frozen, is no plain data or holds only frozen parts of plain
// data, deeply: a look, which reads and never freezes; a read that throws,
// or more than `looks` parts, give false. A part on the walk's path is a
// cycle, and counts as its own level does.
function frozenDeep(o        )          {
  const at = walking.length
  try {
    return !plainData(o) || frozenDeepIn(o)
  } catch {
    return false
  } finally {
    walking.length = at
  }
}

function frozenDeepIn(o        )          {
  if (walking.indexOf(o) >= 0) return true
  if (--looks < 0) return false
  walking.push(o)
  const ks = Array.isArray(o) ? null : Object.keys(o)
  const n = ks === null ? (o             ).length : ks.length
  for (let i = 0; i < n; i++) {
    const x = ks === null ? (o             )[i] : (o                           )[ks[i]]
    if (x === null || typeof x !== 'object' || !plainData(x)) continue
    if (!Object.isFrozen(x) || !frozenDeepIn(x)) return false
  }
  walking.pop()
  return true
}

// Plain data: an array, or an object whose prototype is Object.prototype or
// null, that is no prototype itself (data 5, D2's review: a row may hold
// Object.prototype, Array.prototype or a class's prototype as a value, and
// freezing one froze it for the process). A prototype object is one that is
// its constructor's prototype; it is an opaque leaf, as a class instance is.
const ARRAY_PROTO = Array.prototype
function plainData(o        )          {
  if (Array.isArray(o)) return o !== ARRAY_PROTO
  const p = Object.getPrototypeOf(o)
  if (p === OBJECT_PROTO) return !isPrototype(o)
  return p === null && (o                           )[NODE_KEY] === undefined && !isPrototype(o)
}

function isPrototype(o        )          {
  const c = (o                             ).constructor
  return typeof c === 'function' && (c                           ).prototype === o
}

function freezeDeep(o        )       {
  walking.push(o)
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) {
      const x = o[i]
      if (x !== null && typeof x === 'object' && !Object.isFrozen(x) && plainData(x) && walking.indexOf(x) < 0) freezeDeep(x)
    }
  } else {
    const ks = Object.keys(o)
    for (let i = 0; i < ks.length; i++) {
      const x = (o                           )[ks[i]]
      if (x !== null && typeof x === 'object' && !Object.isFrozen(x) && plainData(x) && walking.indexOf(x) < 0) freezeDeep(x)
    }
  }
  walking.pop()
  Object.freeze(o)
}

// Would pathCopy(row, path, ·) keep every container on the way to the leaf
// as it is: the row itself and each object along path[0 .. n-2]? Only a
// plain object or an array is copied as itself. Anything else (missing,
// null, a number, a text, bytes, a class instance) is replaced by a new
// object, so a write there changes the row even if its leaf later reads
// the same. recordUpdate's same-path annihilation asks this (clause 8).
export function keptAlong(row         , path      )          {
  let cur      = row
  for (let i = 0; i < path.length; i++) {
    if (cur === null || typeof cur !== 'object') return false
    if (!Array.isArray(cur)) {
      const proto = Object.getPrototypeOf(cur)
      if (proto !== Object.prototype && proto !== null) return false
    }
    if (i < path.length - 1) cur = Object.hasOwn(cur, path[i]) ? cur[path[i]] : undefined
  }
  return true
}

// Copy-on-write field DELETION along the path (W3a). Returns the new root
// with the leaf property removed (structural sharing off-path, like
// pathCopy), or null when the deletion is a NO-OP: any ancestor is
// missing/null/non-object, or the leaf property is not owned. The null
// return is the idempotence law (SCHEDULE clause 10) — a replicated remove
// redelivered or reordered must never throw or write. Deleting an ARRAY
// element is refused loudly: `delete arr[i]` mints a sparse hole (the exact
// value-domain shape v3 version-broke) — the caller writes a spliced array
// instead.
export function pathDelete   (row   , path      )           {
  let probe      = row
  for (let i = 0; i < path.length - 1; i++) {
    if (probe === null || typeof probe !== 'object') return null
    probe = ownField(probe, path[i])
  }
  const last = path[path.length - 1]
  if (probe === null || typeof probe !== 'object' || !Object.hasOwn(probe, last)) return null
  // The array refusal outranks the undefined-leaf no-op below: an OWNED array
  // slot holding explicit `undefined` still throws (clause 10a is a blanket —
  // only an un-owned/out-of-range index is the 10b absent-target no-op).
  if (Array.isArray(probe))
    throw new Error(
      `data: remove() of array element [${path.join('.')}] would leave a sparse hole — write the spliced array instead`,
    )
  // An owned-but-undefined leaf deletes as a no-op: at the deep-write layer
  // leaf-absent ≡ leaf-undefined (the same equivalence the Object.is no-op
  // drop applies to writes), and emitting the delete would be a phantom
  // update under clause 8 (leaf unchanged: undefined → undefined).
  if (probe[last] === undefined) return null
  if (path.length === 1) return copyWithout(row, last)     
  const root = shallowCopy(row)
  let src      = row
  let dst      = root
  for (let i = 0; i < path.length - 1; i++) {
    const p = path[i]
    const next = i === path.length - 2 ? copyWithout(src[p], last) : shallowCopy(src[p])
    setOwn(dst, p, next) // a field named __proto__ is a field
    src = src[p]
    dst = next
  }
  return root
}

// { ...o } without o's own field k, made without `delete`: deleting a field
// that is not the last one added turns V8's object into a dictionary for
// its life, which holds a small row in about twice the bytes and reads its
// fields several times slower (data-store.9's review: a row of seven fields
// with one removed held 817 B against 442). So the copy is made from o's
// other fields, in their order, symbols last, as a spread copies them.
function copyWithout(o     , k                 )      {
  const c      = {}
  const name = String(k)
  const ks = Object.keys(o)
  for (let i = 0; i < ks.length; i++) if (ks[i] !== name) setOwn(c, ks[i], o[ks[i]])
  const ss = Object.getOwnPropertySymbols(o)
  for (let i = 0; i < ss.length; i++) if (Object.prototype.propertyIsEnumerable.call(o, ss[i])) c[ss[i]] = o[ss[i]]
  return c
}

// Copy-on-write along the written path. Returns the new root; prev is the
// untouched old root (structural sharing everywhere off-path) — oldValue for
// free, zero clones.
export function pathCopy   (row   , path      , value         )    {
  if (path.length === 0) return value     
  // a row that is no object is vivified clean too (a string row spread its
  // characters into the row the write made)
  const root = row !== null && typeof row === 'object' ? shallowCopy(row) : {}
  let src      = row
  let dst      = root
  for (let i = 0; i < path.length - 1; i++) {
    const p = path[i]
    // Vivify ANY non-object intermediate to a clean {} (clause 10c): spreading
    // a scalar happens to be {} for numbers/booleans, but a STRING spreads its
    // index characters into the vivified object ({'0':'a','1':'b',...}) — junk
    // that would replicate to every peer.
    const cur = src == null ? undefined : ownField(src, p)
    const next = cur === null || typeof cur !== 'object' ? {} : shallowCopy(cur)
    setOwn(dst, p, next) // a field named __proto__ is a field, not the prototype
    src = cur
    dst = next
  }
  setOwn(dst, path[path.length - 1], value)
  return root
}

// Minimal order-delta script for a source batch (sources insert/remove but
// never reorder survivors): removes at descending pre-batch indices (each
// index is valid at application time), then inserts at ascending final
// indices. TODO(M2): OrderedView emits real orderMove for rank rotations.
// Legal order script pre → post (SCHEDULE clause 8): removes at DESCENDING
// pre indices, then orderMove per SURVIVING key whose relative rank rotated
// (against the survivor array — each move valid at application time), then
// inserts at ASCENDING final indices. The rotation pass was inert until
// SourceNode.move() existed (insert/remove splices never rotate survivors),
// so pre-move consumers see byte-identical scripts.
export function diffOrder(pre                   , post                   )               {
  const postSet = new Set(post)
  const preSet = new Set(pre)
  const out               = []
  for (let i = pre.length - 1; i >= 0; i--) {
    if (!postSet.has(pre[i])) out.push({ op: 'orderRemove', key: pre[i], index: i })
  }
  const cur           = []
  for (const k of pre) if (postSet.has(k)) cur.push(k)
  const surv           = []
  for (const k of post) if (preSet.has(k)) surv.push(k)
  for (let i = 0; i < surv.length; i++) {
    if (cur[i] === surv[i]) continue
    const j = cur.indexOf(surv[i], i)
    out.push({ op: 'orderMove', key: surv[i], index: i, from: j })
    cur.splice(j, 1)
    cur.splice(i, 0, surv[i])
  }
  for (let i = 0; i < post.length; i++) {
    if (!preSet.has(post[i])) out.push({ op: 'orderInsert', key: post[i], index: i })
  }
  return out
}

// ── SourceNode ───────────────────────────────────────────────────────────────
//
// The ONLY node with mutation entry points. Writes apply to the store
// immediately (read-your-writes); consolidated deltas accumulate per commit;
// no-op writes are dropped centrally at the single chokepoint.

// A pending update that may net to nothing at settle, with every path the
// batch wrote in its row since the row's first change (see SourceNode.merged).
                     
                   
                        
 

// Add a written path to a Merged list. A write at `path` replaces all below
// it, so a path written before at or below it says nothing more about the row
// and leaves the list (its parents may have been made and then replaced by
// the row before's own value: the row is back, though that path's
// containers were not kept).
function addPath(paths        , path      )       {
  let j = 0
  for (let i = 0; i < paths.length; i++) {
    const q = paths[i]
    let under = q.length >= path.length
    for (let k = 0; under && k < path.length; k++) under = q[k] === path[k]
    if (!under) paths[j++] = q
  }
  paths.length = j
  paths.push(path)
}

export class SourceNode    extends DataNode    {
                         
                           // array-born (has an order channel)
  // The order channel. On an array-born source it starts VIRTUAL (null while
  // `ordered`): while the store is in the ident lane and only tail appends
  // have happened, the order IS the identity 0..size-1 — nothing to
  // maintain, and settle synthesizes the tail orderInserts directly (key ≡
  // index). The first remove / move / mid-insert / order READ materializes
  // it via ensureOrder(), after which it is maintained exactly as before.
                                
                                           
                                        
  // Rows whose pending update in this batch may have merged to nothing: key →
  // that update and every path the batch wrote in the row since its first
  // change. A same-path write whose leaf came back (a flip A→B→A, a field
  // set and then set back to undefined) or a write at a second path makes
  // one. The update stays pending, so a later change of the row merges with
  // it (delta.ts: the first prev; the same path keeps its path); settle drops
  // it when every written leaf still reads as in its prev (clause 8). Null
  // when empty; dropped at settle.
                                               
                           // runtime dirty-list membership flag
  // data 4 (K3): this source's writes waiting in the runtime's queue (a
  // write from inside an effect, clause 5), not yet applied. A reactive
  // view's hidden param source gets its write so, while the view already
  // reads the argument's new value inside a batch: writtenAbove counts a
  // source with a write waiting as written.
                        
  // data 5 (data-sink.4): the versions the whole-row removes of the open
  // batch named, by key (null: none). The column keeps no version for a
  // removed row (no tombstone), but its remove entry carries the one its
  // remove named: at settle these move to `removed`, read by versionAt
  // while that commit's effects run, and dropped when the commit ends
  // (Runtime.endsWithCommit: after its effects, or as it unwinds). A
  // remove that names no version takes its key out; an add after it makes
  // the row live, so the column answers. Null on every source that never
  // removes with a version.
                                              
                                             
  // data 5, D3: a source of rows in two levels' partition nodes, by the
  // partition's escaped text (kernel/grouped.ts): not among its children;
  // the runtime hands each one its partition's deltas after the source
  // settles. null on every other source, and while it has none: one check
  // a commit.
                                                    

  constructor(runtime         , value                         , name = 'source') {
    super(runtime, 'source', name, [])
    this.pending = new Map()
    this.preBatchOrder = null
    this.merged = null
    this.inDirty = false
    this.queued = 0
    this.removing = null
    this.removed = null
    this.partNodes = null
    if (Array.isArray(value)) {
      // Adopt the caller's array as the slots (M6 P3): key i ≡ slot i, no
      // per-row mintKey/Map.set loop — a 231k-row ingest is O(1). Same
      // take-ownership contract as the object lane.
      this.ordered = true
      this.order = null // virtual identity order
      this.store = Store.adoptArray(value)
    } else {
      // Adopt the caller's object as the row table (M6 P2): O(Object.keys)
      // ingestion, no per-row Map.set loop. Take-ownership contract — out-of-
      // band mutation of the adopted object was already unsupported (v2's
      // proxy wrote through to it the same way).
      this.ordered = false
      this.order = null
      this.store = Store.adoptObject(value)
    }
  }

  // Materialize the virtual identity order. Called by the first
  // order-perturbing write of a batch (BEFORE its store mutation — the
  // reconstruction below relies on pending still holding every append of
  // this batch) and by order reads. Appends that happened earlier in the
  // SAME batch while virtual were never snapshotted, so the pre-batch order
  // is reconstructed by peeling them off the identity tail — they are
  // exactly the pending 'add' entries (removes materialize, so no
  // annihilation can have consumed one).
          ensureOrder()       {
    if (!this.ordered || this.order !== null) return
    const len = this.store.slots.length
    const order = new Array        (len)
    for (let i = 0; i < len; i++) order[i] = i
    this.order = order
    if (this.preBatchOrder === null) {
      let adds = 0
      for (const d of this.pending.values()) if (d.op === 'add') adds++
      if (adds > 0) this.preBatchOrder = order.slice(0, len - adds)
    }
  }

  currentOrder()                           {
    if (!this.ordered) return null
    if (this.order === null) this.ensureOrder()
    return this.order
  }

  snapshot()                 {
    return this.store.snapshot()
  }

  // The store applies writes inline (read-your-writes), so these are current
  // even mid-batch — no midBatch fallback needed.
  each(fn                               )       {
    this.store.each(fn)
  }

  rowCount()         {
    return this.store.size
  }

  get(key        )                {
    return this.store.get(key)
  }

  // The store applies writes inline (read-your-writes), so it is current
  // even mid-batch — no midBatch branch needed.
  hasRow(key        )          {
    return this.store.has(key)
  }

  rowAt(key        )                {
    return this.store.get(key)
  }

  // At the last commit (DataNode.lastKeys): the store holds the open
  // batch's writes, so each pending change is undone (a remove gives its
  // row back, an add takes it away, an update gives its prev).
  lastKeys()                   {
    const keys = new Set        ()
    this.store.each((k) => keys.add(k))
    for (const d of this.pending.values()) {
      if (d.op === 'add') keys.delete(d.key)
      else if (d.op === 'remove') keys.add(d.key)
    }
    return keys
  }

  lastRow(key        )          {
    const d = this.pending.get(key)
    if (d !== undefined) return d.op === 'add' ? NONE : d.prev
    return this.store.has(key) ? this.store.get(key) : NONE
  }

  lastOrder()                           {
    const o = this.currentOrder() // materializes a virtual order, and its pre-batch order with it
    return this.preBatchOrder ?? o
  }

  // The row's version: the one its last versioned write named, or undefined
  // (no such row, no version, or the last change to it named none). Current
  // even mid-batch, like every source read.
  versionOf(key        )                     {
    return this.store.verOf(key)
  }

  // data 5 (data-sink.4): the row's version after the commit in flight, as
  // a sink's commit object reads it: the column's for a live row; for a row
  // a whole-row remove took out in this commit, the version that remove
  // named (undefined if it named none). Not read on any write or settle.
  // Read on every link call and diff entry, so it looks up as little as it
  // can: with no column, nothing unless a remove of this commit named a
  // version; with one, the row's slot once (a live row has one; a store
  // with a column is never an adopted object's, keepVersions).
  versionAt(key        )                     {
    const st = this.store
    const v = st.vers
    const r = this.removed
    if (v !== null) {
      const s = st.slotOf(key)
      if (s !== undefined) {
        const x = v[s]
        return x === x ? x : undefined // NaN = no version
      }
    } else if (r === null || st.has(key)) return undefined
    return r !== null ? r.get(key) : undefined
  }

  // the commit whose removes `removed` holds has ended (Runtime.endCommit)
  commitEnded()       {
    this.removed = null
  }

  // A key as an error names it (a source of rows in two levels names its
  // pair: the joined key never leaves data).
  keyName(key        )         {
    return String(key)
  }

  // ── mutation entry points (the runtime write protocol) ────────────────────
  // Hot path allocates no closures: canWriteNow() → inline apply → written().
  // The rare re-entrant path (a write inside an effect) queues a thunk.

  // Write at key(+path). Missing key with empty path = add; missing key with
  // a path is an error (no implicit row creation through a deep write).
  //
  // `ver` (data 5, optional): the row's version after this write. It is
  // stored for the row EVEN WHEN THE WRITE CHANGES NOTHING — a row's version
  // is its last write's, and a write that changes no value still happened
  // (fero's leader judges `if: { version }` against it on every copy). It is
  // not a value: no delta carries it, so the no-op drop below still emits
  // nothing. A write that names no version and CHANGES the row clears the
  // row's version (the old one no longer describes it). A write that throws
  // stores nothing. Any number but NaN; integers are exact up to 2^53.
  write(key        , path      , value         , at         , ver         )       {
    const rt = this.runtime
    if (!rt.canWriteNow()) {
      this.queued++
      rt.queueWrite(() => {
        this.queued--
        this.write(key, path, value, at, ver)
      }, this)
      return
    }
    const st = this.store
    if (ver !== undefined) {
      if (typeof ver !== 'number' || ver !== ver)
        throw new Error(`data: write at [${this.keyName(key)}] — a version is a number, not NaN (got ${String(ver)})`)
      if (st.vers === null) st.keepVersions() // once: promotes an adopted object store
    }
    // Mode branch keeps the packed lane at ONE probe (slotOf) and the
    // adopted lane at a guarded hasOwn — a live-key overwrite never
    // promotes; only the add path below (a structural write) does. (A store
    // that keeps versions is never in the adopted object lane.)
    let prev   
    let slot = -1
    if (st.obj !== null) {
      if (typeof key !== 'string' || !Object.hasOwn(st.obj, key)) {
        this.writeAdd(key, path, value, at)
        return
      }
      prev = st.obj[key]
    } else {
      const s = st.slotOf(key)
      if (s === undefined) {
        this.writeAdd(key, path, value, at, ver)
        return
      }
      slot = s
      prev = st.rowAt(s)
      st.hot = key
      st.hotSlot = s
    }
    const before = leafAt(prev, path)
    if (Object.is(before, value)) {
      // no-phantom-events, enforced once — but the version still moves
      if (ver !== undefined) (st.vers                )[slot] = ver
      return
    }
    const next = pathCopy(prev, path, value)
    if (slot >= 0) st.writeSlot(slot, next)
    else (st.obj                     )[key          ] = next
    if (st.vers !== null) st.vers[slot] = ver === undefined ? NaN : ver
    this.recordUpdate(key, next, prev, path)
    rt.written(this)
  }

  // The write() miss path: a missing key with an empty path is an add; a
  // missing key with a path is an error (no implicit row creation through a
  // deep write). The version (a packed store's only: one that keeps
  // versions is never adopted) is stored before the runtime is told of the
  // write: outside a batch, written() commits at once, and the add's diff
  // entry reads it there.
          writeAdd(key        , path      , value         , at         , ver         )       {
    if (path.length > 0)
      throw new Error(`data: deep write at [${this.keyName(key)}.${path.join('.')}] — key ${this.keyName(key)} is not live`)
    this.applyAdd(key, value     , at)
    // the row went to the last slot (an add never compacts)
    if (ver !== undefined) (this.store.vers                )[this.store.slots.length - 1] = ver
    this.runtime.written(this)
  }

  insert(row   , at         )         {
    const rt = this.runtime
    if (!rt.canWriteNow()) {
      this.queued++
      rt.queueWrite(() => {
        this.queued--
        this.insert(row, at)
      }, this)
      return -1
    }
    const key = this.ordered ? this.store.mintKey() : this.autoObjectKey()
    this.applyAdd(key, row, at)
    rt.written(this)
    return key
  }

  // Remove a row (no path) or DELETE a nested field (path present — W3a).
  // Both directions are idempotent by law (SCHEDULE clause 10): a non-live
  // key, an absent ancestor, or an un-owned leaf is a silent no-op — fero's
  // at-least-once redelivery and cross-origin reordering land here freely.
  //
  // `ver` (data 5, optional), as on write(): a FIELD delete stores it for the
  // row, even when the delete is a no-op (the row is live, so the write
  // happened); one that names no version and changes the row clears it. A
  // whole-row remove drops the row's version with the row — no tombstone is
  // kept, so the version of a removed row reads undefined. A remove of a
  // non-live key stores nothing.
  remove(key        , path       , ver         )       {
    const rt = this.runtime
    if (!rt.canWriteNow()) {
      this.queued++
      rt.queueWrite(() => {
        this.queued--
        this.remove(key, path, ver)
      }, this)
      return
    }
    if (ver !== undefined && (typeof ver !== 'number' || ver !== ver))
      throw new Error(`data: remove at [${this.keyName(key)}] — a version is a number, not NaN (got ${String(ver)})`)
    if (!this.store.has(key)) return
    if (path !== undefined && path.length > 0) {
      const st = this.store
      if (ver !== undefined && st.vers === null) st.keepVersions() // once: promotes an adopted object store
      const prev = st.get(key)     
      const next = pathDelete(prev, path) // throws on an array element (clause 10a) — before any store write
      const slot = st.obj !== null ? -1 : st.slotOf(key) 
      if (next === null) {
        // absent ancestor/leaf — idempotent no-op; the version still moves
        if (ver !== undefined) (st.vers                )[slot] = ver
        return
      }
      if (slot >= 0) st.writeSlot(slot, next)
      else (st.obj                     )[key          ] = next
      if (st.vers !== null) st.vers[slot] = ver === undefined ? NaN : ver
      this.recordUpdate(key, next, prev, path, true)
      rt.written(this)
      return
    }
    this.applyRemove(key)
    // the version this remove named, for its remove entry (versionAt);
    // none named: an earlier remove's in this batch no longer holds
    if (ver !== undefined) (this.removing ??= new Map()).set(key, ver)
    else if (this.removing !== null) this.removing.delete(key)
    rt.written(this)
  }

  // Reposition a live key in the order channel — array-born sources only
  // (object-born sources are unordered; there is no position to move). No
  // row delta is recorded: the change is purely positional, and settle's
  // diffOrder(preBatchOrder, order) synthesizes the legal orderMove. This is
  // the ingress for the seam's 'move' wire records (previously deferred).
  move(key        , to        )       {
    const rt = this.runtime
    if (!rt.canWriteNow()) {
      this.queued++
      rt.queueWrite(() => {
        this.queued--
        this.move(key, to)
      }, this)
      return
    }
    if (!this.ordered)
      throw new Error(
        'data: move() repositions the order channel — this source is object-born (unordered); moves only apply to array-born sources',
      )
    if (!this.store.has(key)) return // idempotent, like remove
    this.ensureOrder()
    const order = this.order            
    const from = order.indexOf(key)
    if (from < 0) return
    const t = to < 0 ? 0 : to >= order.length ? order.length - 1 : to
    if (from === t) return
    this.snapPreOrder()
    order.splice(from, 1)
    order.splice(t, 0, key)
    rt.written(this)
  }

  // W11: finish the deferred adoption bookkeeping NOW, off the serving path.
  // $() adopts containers (M6) and defers keySlot/slots (object lane) or the
  // key/order materialization (ident array lane) to the FIRST structural
  // write — a <5ms-at-10k spike that lands on the first inbound remove after
  // a replica seeds from replay, i.e. exactly on the serving path. A
  // seed-then-serve flow calls promote() at boot instead. Idempotent; a
  // never-promoted source keeps the adoption fast paths.
  promote()       {
    this.store.promote()
    this.store.materializeKeys()
    if (this.ordered) this.ensureOrder()
  }

          autoObjectKey()         {
    let n = this.store.size
    while (this.store.has(String(n))) n++
    return String(n)
  }

  // ── consolidation (delta.ts rules, implemented once) ───────────────────────

          applyAdd(key        , row   , at         )       {
    // Virtual-order fast path: a tail append of the identity key onto an
    // ident store keeps both the key channel AND the order channel virtual —
    // settle synthesizes the orderInsert (key ≡ index). Anything else (a
    // mid-insert, a non-identity key, an already-materialized order)
    // materializes the order BEFORE the store mutation so the pre-batch
    // reconstruction in ensureOrder sees the pre-add length.
    let virtualAppend = false
    if (this.ordered) {
      const st = this.store
      const len = st.slots.length
      virtualAppend =
        this.order === null && st.ident && key === len && (at === undefined || at < 0 || at >= len)
      if (!virtualAppend && this.order === null) this.ensureOrder()
    }
    this.store.set(key, row)
    const prior = this.pending.get(key)
    if (prior === undefined) {
      this.pending.set(key, { op: 'add', key, row })
    } else if (prior.op === 'remove') {
      // remove + add within one batch = update (the key was live pre-batch),
      // or nothing when the row added back is the row removed (Object.is):
      // an update whose row is its row before is a phantom (clause 8). The
      // order channel is apart from this: a position that changed still
      // gives its orderMove at settle.
      if (Object.is(prior.prev, row)) this.pending.delete(key)
      else this.pending.set(key, { op: 'update', key, row, prev: prior.prev, path: [] })
    } else {
      throw new Error(`data: add for already-live key ${String(key)}`)
    }
    if (this.ordered && !virtualAppend) {
      const order = this.order            
      this.snapPreOrder()
      const i = at === undefined || at < 0 || at > order.length ? order.length : at
      order.splice(i, 0, key)
    }
  }

          applyRemove(key        )       {
    if (this.ordered && this.order === null) this.ensureOrder() // before the pending annihilation below
    const prev = this.store.del(key)     
    const prior = this.pending.get(key)
    if (prior === undefined) {
      this.pending.set(key, { op: 'remove', key, prev })
    } else if (prior.op === 'add') {
      this.pending.delete(key) // add + remove annihilate
    } else if (prior.op === 'update') {
      this.pending.set(key, { op: 'remove', key, prev: prior.prev })
    } else {
      throw new Error(`data: remove for non-live key ${String(key)}`)
    }
    if (this.order !== null) {
      this.snapPreOrder()
      const i = this.order.indexOf(key) // TODO(M2): OrderIndex rank map
      if (i >= 0) this.order.splice(i, 1)
    }
  }

          recordUpdate(key        , row   , prev   , path      , deleted          )       {
    const prior = this.pending.get(key)
    if (prior === undefined) {
      this.pending.set(
        key,
        deleted === true
          ? { op: 'update', key, row, prev, path, deleted: true }
          : { op: 'update', key, row, prev, path },
      )
    } else if (prior.op === 'add') {
      this.pending.set(key, { op: 'add', key, row })
    } else if (prior.op === 'update') {
      // The last write put back the row before the batch itself (a whole-row
      // write of the prev, Object.is): the batch's net effect is zero, and an
      // update whose row is its prev is a phantom (clause 8).
      if (Object.is(prior.prev, row)) {
        this.pending.delete(key)
        return
      }
      const samePath =
        prior.path.length === path.length && prior.path.every((p, i) => p === path[i])
      // Diverged paths: every path written may have its leaf back by settle.
      let back = !samePath
      let whole = !samePath
      if (samePath && Object.is(leafAt(prior.prev, path), leafAt(row, path))) {
        // The batch's net effect at this leaf is zero (e.g. a flip A→B→A, or
        // set-then-delete of a field the row never owned). Same-path merges
        // structurally share every other field with prev, so a leaf-equal
        // merge means the whole row is content-identical. (Clause 10 corner:
        // an explicit-undefined leaf deleted in the same batch that set it
        // nets to zero too — at the deep-write layer leaf-absent ≡
        // leaf-undefined, the documented value-domain equivalence.) The
        // update stays pending with the row before the batch as its prev and
        // this path, so a later change of the row merges with it; settle
        // drops it if it still nets to zero (see merged).
        back = true
        // Unless a write on the way made a parent: the row, or an object
        // along the path, was missing or not a plain object or array in the
        // row before (5, a text, null, bytes), and pathCopy made a new one.
        // The row changed though the leaf did not, so it is a whole-row
        // update (path []: at the path the leaf reads the same), and settle
        // keeps it (keptAlong) unless a later write above the path puts the
        // row before's own value back.
        if (!keptAlong(prior.prev, path)) whole = true
      }
      // Merged shape: same path keeps the path (and the LAST op's deletion
      // marker — set-then-delete stays a delete, delete-then-set a write);
      // diverged paths collapse to a whole-row update, where the flag is
      // meaningless (the full row already carries the truth).
      const u                 =
        !whole && deleted === true
          ? { op: 'update', key, row, prev: prior.prev, path, deleted: true }
          : { op: 'update', key, row, prev: prior.prev, path: whole ? [] : path }
      this.pending.set(key, u)
      // Keep the paths written for settle's net-zero check: extend the list
      // that belongs to the prior update, or start one from its path.
      const m = this.merged === null ? undefined : this.merged.get(key)
      if (m !== undefined && m.u === prior) {
        m.u = u
        addPath(m.paths, path)
      } else if (back) {
        const paths = [prior.path]
        addPath(paths, path)
        ;(this.merged ??= new Map()).set(key, { u, paths })
      }
    }
  }

  // Settle's net-zero check (clause 8 over a merged update): drop each
  // pending update kept in `merged` whose every written leaf reads as in its
  // prev, with every container along the way kept (see keptAlong). A list
  // that belongs to an update since replaced (a remove, a remove and an add,
  // a whole-row write of the prev) is stale and skipped. The check reads
  // the row as user code does: a getter or a Proxy trap on it runs. One
  // that throws makes the row count as changed, as sameContent does, and
  // the error is not kept (no user function was called; data chose to read
  // the row): the update is sent whole-row (path []), since data could not
  // read the leaf, and a later read of it could make a path's update look
  // like a phantom. Before, the throw unwound the commit.
          dropNetZero(merged                        )       {
    for (const [key, m] of merged) {
      const u = m.u
      if (this.pending.get(key) !== u) continue
      let zero = true
      try {
        for (const p of m.paths) {
          if (!keptAlong(u.prev, p) || !Object.is(leafAt(u.prev, p), leafAt(u.row, p))) {
            zero = false
            break
          }
        }
      } catch {
        this.pending.set(key, { op: 'update', key, row: u.row, prev: u.prev, path: [] })
        continue
      }
      if (zero) this.pending.delete(key)
    }
  }

          snapPreOrder()       {
    if (this.preBatchOrder === null && this.order !== null) this.preBatchOrder = this.order.slice()
  }

  settle(seq        , origin             )                        {
    const merged = this.merged
    if (merged !== null) {
      this.merged = null
      this.dropNetZero(merged)
    }
    // the versions this batch's removes named, read while its commit's
    // effects run and dropped when it ends
    if (this.removing !== null) {
      this.removed = this.removing
      this.removing = null
      this.runtime.endsWithCommit(this)
    }
    if (this.pending.size === 0 && this.preBatchOrder === null) return null
    // Fast path for the batch-of-one (single-row commits dominate real ticks).
    // A new Map each commit, never clear(): V8's clear() gives the Map a new
    // table and leaves the old one pointing at it, so once a full GC has
    // moved a table to the old generation, every later table, with the
    // deltas and rows it held, lived through each scavenge and was
    // promoted, until the next full GC (a write at 10^5 rows spent about a
    // fifth of its time copying them).
    let rows               
    if (this.pending.size === 1) {
      rows = [this.pending.values().next().value               ]
    } else {
      rows = [...this.pending.values()]
    }
    this.pending = new Map()
    let order                          
    if (this.preBatchOrder !== null) {
      order = diffOrder(this.preBatchOrder, this.order )
      this.preBatchOrder = null
      if (order.length === 0) order = undefined
    } else if (this.ordered && this.order === null) {
      // Virtual order (M6 P3): every structural change this batch was a tail
      // append of an identity key (anything else would have materialized),
      // so the order delta is one orderInsert per add at index ≡ key —
      // ascending, matching diffOrder's insert convention, because pending
      // preserves write order and later appends mint larger keys.
      for (const d of rows) {
        if (d.op === 'add') (order ??= []).push({ op: 'orderInsert', key: d.key, index: d.key           })
      }
    }
    if (rows.length === 0 && order === undefined) return null
    // One monomorphic batch shape (order/scalar always present as fields).
    return { seq, origin, rows, order, scalar: undefined }
  }
}

// ── a partition's node (data 5, D3) ─────────────────────────────────────────
//
// The node whose rows are one partition's of a source of rows in two levels
// (kernel/grouped.ts): what an operator or a mirror at a partition lens is
// made over (a link at a partition is a reader in its source's path
// index, kernel/paths.ts, and makes none). Made on first use, one for each
// partition of a source, outside every scope (GroupedSource.partNode); kept
// in the source's partNodes, never among its children: the runtime hands
// it only its partition's deltas, one lookup a delta (Runtime.toParts), so
// a commit settles only the touched partitions' nodes. It is a view at height 1 whose
// rows are its source's (readsThrough), read through the partition index:
// a disposed one keeps a copy as a filter does (clause 2b). Every walk that
// follows children meets it as a child of its source (cutBelow, the
// cut-off, heights, births); made inside a batch after a write above it,
// its birth is its partition's rows then, and its rebirth takes its
// partition's change since. Dropped, with no copy, when its last child or
// effect goes (left).
export class PartNode    extends DataNode    {
                                     
                                // the partition's text
                              // its escaped text, the index's key (a backed source's: its text)
                         // dropped idle: nothing reads it, so no copy
  // over a backed source (numbered): its partition's row numbers, filled by
  // one pass over its partition as it is made and kept by the deltas it is
  // handed; its rows are read by number. null over a plain source, whose
  // store keeps the partition index.
                                  
  // for the tests: partition nodes settled (a commit settles only those of
  // the partitions it touched)
  static settled = 0

  constructor(src             , part        , ep        ) {
    src.assertUsable()
    super(src.runtime, 'operator', 'partition', [])
    this.src = src                 
    this.part = part
    this.ep = ep
    this.quiet = false
    this.nums = null
    // its one parent, kept out of the parent's children
    ;(this                                         ).parents = [src]
    ;(this                      ).height = 1
    this.domain = src.domain
    this.noArrival = src.noArrival
    this.numbered = src.numbered
    this.inPart = part
    this.family = src.family
    this.ups = upsOf(this.parents)
    if (this.numbered && !src.held) {
      // a backed source's: filed first, so the source listens before the
      // pass, then one pass over its partition
      const b = src                             
      b.partCame(this)
      const nums = new Set        ()
      b.eachIn(part, false, (num) => nums.add(num))
      this.nums = nums
    }
    const rt = src.runtime
    if (src.held) {
      hold(this, true)
      this.keepMade()
    } else if (rt.midBatch && writtenAbove(this.parents)) {
      this.birth = [birthOf(this, (rt.sharedBirths ??= new Map()))]
      rt.bornIn(this)
    }
  }

          keys()                          {
    if (this.numbered) return this.nums ?? undefined
    return (this.src.store.parts                            ).get(this.ep)
  }

  // a row of its partition: from the store, or over a backed source one
  // read by number
          row(k        )                {
    return this.nums !== null ? this.src.rowAt(k) : this.src.store.get(k)
  }

  // its partition's change since it was made in the open batch (its birth
  // is its own rows then)
  rebirth(seq        , origin             )          {
    const b = (this.birth           )[0]
    this.birth = null
    this.clearInputs()
    const d = sinceBirth(b, seq, origin)
    if (d === null) return false
    this.ingest(this.src, d)
    return true
  }

  settle()                        {
    PartNode.settled++
    const b = this.in0                         
    const nums = this.nums
    if (b !== null && nums !== null)
      for (const d of b.rows) {
        if (d.op === 'add') nums.add(d.key)
        else if (d.op === 'remove') nums.delete(d.key)
      }
    return b
  }

  readsThrough()          {
    return !this.quiet
  }

  snapshot()                 {
    if (this.kept !== null) return new Map(this.kept.rows)                  
    const m = new Map           ()
    const ks = this.keys()
    if (ks === undefined) return m
    for (const k of ks) m.set(k, this.row(k)     )
    return m
  }

  each(fn                               )       {
    if (this.kept !== null) {
      for (const [k, row] of this.kept.rows) fn(k, row     )
      return
    }
    const ks = this.keys()
    if (ks === undefined) return
    for (const k of ks) fn(k, this.row(k)     )
  }

  rowCount()         {
    if (this.kept !== null) return this.kept.rows.size
    return this.keys()?.size ?? 0
  }

  hasRow(key        )          {
    if (this.kept !== null) return this.kept.rows.has(key)
    return this.keys()?.has(key) === true
  }

  rowAt(key        )                {
    if (this.kept !== null) return this.kept.rows.get(key)                 
    return this.keys()?.has(key) === true ? this.row(key) : undefined
  }

  // at its last commit: the open batch's writes to its partition undone
  // (over a backed source no copy is kept, BACKING.md section 4: its keys)
  lastKeys()                   {
    if (this.numbered) return new Set        (this.keys())
    const keys = new Set        (this.keys())
    for (const d of this.src.pending.values()) {
      if (partOf(d.key) !== this.ep) continue
      if (d.op === 'add') keys.delete(d.key)
      else if (d.op === 'remove') keys.add(d.key)
    }
    return keys
  }

  lastRow(key        )          {
    if (this.numbered) return this.keys()?.has(key) === true ? this.row(key) : NONE
    return partOf(key) === this.ep ? this.src.lastRow(key) : NONE
  }

  // its last child or effect went: nothing reads it now, so it goes, with no
  // copy, and the next operator or mirror at its partition makes another
  childLeft()       {
    if (this.disposed || this.children.length > 0 || this.effects.length > 0 || this.paths !== null) return
    this.quiet = true
    this.dispose()
  }

  dispose()       {
    if (this.disposed) return
    super.dispose()
    const m = this.src.partNodes
    if (m != null && m.get(this.ep) === this) {
      m.delete(this.ep)
      if (m.size === 0) this.src.partNodes = null
      if (this.numbered) (this.src                             ).partLeft() // a backed source may stop listening
    }
  }
}

// What a partition node asks of a backed source of rows in two levels
// (seam/backed.ts).
                          
                                
                  
                                                                                          
 

// the escaped partition of a joined key
function partOf(key        )         {
  return partEscOf(key          )
}
