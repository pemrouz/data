// api/lens.ts — the lens (data 5, D2; fero's data-lens.1 and its LENS 2.1).
// Since the switch (B6), $(), backed(), handleFor() and every operator give
// a lens (api/index.ts makes each with lensOf(node)); the handle it
// replaced lives on the test side as the tests' model
// (conformance/model/handle.ts).
//
// What a lens is (STATUS.md, "fero's slice 4, part 2: the lens, decided
// before the code", items 2 and 3, under the owner's picks L1 to L11):
// - An address. A property read on a lens gives a new lens one key down: a
//   Proxy over a new function, one handler shared by every lens. A lens
//   holds its node, its source and its path, and nothing else: no child
//   map, no method cache, so `d.k !== d.k`, and a reader of many keys holds
//   nothing for them. The path is held as a chain: each target holds its
//   key and the target one step up, the root's its node and source (see
//   "what a lens is" below).
// - at(...keys) gives the same lens as the property steps, all keys at
//   once; a number key becomes its text, as a property step's does; any
//   other key that is not text throws.
// - A name is a key until it is called: a call on a lens takes its last
//   step as the verb, on the lens above it. `d.a.set(5)` is set on d.a;
//   `d.a.set.set(5)` writes the field named set. A call on a root lens
//   throws.
// - The seven names that JavaScript and libraries probe read undefined
//   (then, toJSON, constructor, $$typeof, asymmetricMatch, nodeType,
//   subscribe), so `await d` gives the lens back; a key so named takes
//   at(). Symbols are not steps: [node], [value], the inspector and
//   Symbol.toPrimitive are data's own, every other symbol reads undefined.
// - typeof is 'function'; String(d) and console.log(d) print
//   `[data <op>#<id> .<path>]`, as the handle printed.
// - get() reads the value at the lens now, as [value] does, and holds
//   nothing; any argument throws (a get(k) slip is loud). snapshot() reads
//   the same, and snapshot({ freeze: true }) freezes the container too.
// - Writes: set(v), remove() and raf() at a path below a source's root,
//   each the write the handle made; insert, patch, ingest and promote on a
//   source's root. On a backed source every write throws. set(k, v) and
//   update(v) are gone (L3): set(v) at the path. Assignment and delete
//   throw, naming the write.
// - Operators on a root lens (a source's or a view's) make the view and
//   give the view's root lens; the dedup cache is the node's
//   (DataNode.lensViews) outside any scope, so two lenses of one node share
//   it, and the scope's inside one (B4: a view belongs to the scope current
//   when it is made, so two scopes never share one). At a path an operator
//   throws. A path lens given as an operator's argument is a reactive
//   argument (ops/reactive.ts tells it by data's private symbol, LENS).
// - The read verbs (B3, "links" below): connect(fn), connect() as a loop,
//   connect(records) and connect(obj, prop), each giving the handle
//   { value, disconnect }; sink(obj) on a root. connect(anchor, fn),
//   sink(fn), disconnect() on a lens, changes() and past() throw, naming
//   why. tap is gone (no longer a sink: connect(fn) does its job).
// - The forms L2 keeps, on a view's root lens: each(fn), rowCount(),
//   first() and last() (a lens at the edge key), mirror() and a mirror's
//   set(view), dispose(). The traps that read rows go (L2): `'k' in d` is
//   false, Object.keys(d) is empty, and a lens is not iterable.

import '../ops/rowops.js'
import '../ops/aggregate.js'
import '../ops/between.js'
import '../ops/setops.js'
import '../ops/bucket.js'
import '../ops/ordered.js'
import '../ops/misc.js'
import '../ops/quantile.js'

import { registry,            } from '../ops/registry.js'
import { installReactive } from '../ops/reactive.js'
import { DataNode, SourceNode, LENS, lensAt, handOut, handOutAlong, handOutDeep, keptPlain, LOOKS_ATTACH, makeAll, attachSettled, keptAlong, leafAt, holds, setOwn,                            } from '../kernel/node.js'
                                                                                             
import { joinPair } from '../kernel/pairkey.js'
import { currentScope, runInScope,                        } from '../kernel/scope.js'
import { connectKey, connectPart, PartReader,                                              } from '../kernel/paths.js'
import { eachOut, edgeKeyOut, keyIn, keyOut, materializeOut, outward, readable } from '../kernel/textkeys.js'
                                                                                                         
import { RESERVED,                     } from '../contract/index.js'
import { materialize, PairRecords, partRecords, PathRecords, V2RecordSink,                 } from '../compat/v2-records.js'
import { commitSink, noBytes, oneKeyARow, partCommitOf, partFirstOf,                             } from '../seam/commit.js'
import { raf as rafWriter, mirror as makeMirror, MirrorNode } from '../render/index.js'
import { ingest as seamIngest } from '../seam/index.js'
import { BackedSource } from '../seam/backed.js'
import { GroupedSource } from '../kernel/grouped.js'

installReactive() // as api/index.ts does: reactive value-slot arguments (idempotent)

const NODE = Symbol.for('data.v4.node')
const VALUE = Symbol.for('data.v4.value')
// Node's inspector reads this off a Proxy's target (it does not run the
// traps) and calls it with the lens as `this` (util.inspect.custom)
const INSPECT = Symbol.for('nodejs.util.inspect.custom')
const EMPTY_PATH       = Object.freeze([])                   
const DIGITS = /^\d+$/

// ── what a lens is ────────────────────────────────────────────────────────────

// A lens is a Proxy over its target, a new function a step; the target
// holds the address as a chain: UP, the target one step up (null on a
// root), and KEY, the step's key (a root's KEY is its Root). A call of
// at() with two keys or more makes one target whose KEY is the list of
// them. Three properties fill the one property block a function gets, so
// a step makes three objects (the function, its block, the Proxy) and
// nothing else. SUB, the path below the row, is kept on a target the first
// time a write two fields below the row or more needs it there, so a kept
// lens's write hands the source the same path each time (a fresh one each
// write, kept by the write's delta, was promoted with it and made the old
// generation grow); one field below the row is fieldPath's.
const UP = Symbol('data.lens.up')
const KEY = Symbol('data.lens.key')
const SUB = Symbol('data.lens.sub')
// data 5, D3: a lens at or below a row of a source of rows in two levels
// keeps the row's joined key and the path below the row once its first
// write made them, so each later write through it makes neither again
const PKEY = Symbol('data.lens.pkey')
const PSUB = Symbol('data.lens.psub')
const TARGET = Symbol('data.lens.target') // a lens's target, for inspectLens
// A root lens's node, null at a path: rowOf's and versionOf's one read
// (api/index.ts), which a path lens must not pass
export const ROOT_NODE = Symbol('data.lens.rootNode')
                          
                  
          
                     
                           
              
                 
               
                    
 

// A root lens's node and its source: a $() or backed() source's own node,
// or null on a view's lens.
class Root {
           node               
           source                                            
  constructor(node               ) {
    this.node = node
    this.source = node instanceof SourceNode || node instanceof BackedSource ? node : null
  }
}

function noop()       {}

function link(up               , key                    )         {
  const t = noop.bind(null)                     
  t[INSPECT] = inspectLens
  t[UP] = up
  t[KEY] = key
  return t
}

// The root lens of a node: a $() or backed() source's, or a view's.
export function lensOf(n               )      {
  if (!(n instanceof DataNode)) throw new Error('data: lensOf() takes a node')
  // data 5, D3: a node of a family of rows in two levels over every row
  // (the source, a view over all of it) steps by partition, then row
  return new Proxy(link(null, new Root(n)), n.domain?.pair !== undefined && n.inPart === null ? HANDLER2 : HANDLER)
}

function rootOf(t        )       {
  let cur = t
  for (let up = cur[UP]; up !== null; up = cur[UP]) cur = up
  return cur[KEY]        
}

// A key at the source's first level: on an array-born source a key of
// digits is its minted whole number, as today's handle takes it
// (coerceKey; read off `ordered`, so no order is made real).
function rowKey(root      , k        )      {
  const src = root.source
  return src !== null && (src                   ).ordered === true && DIGITS.test(k) ? Number(k) : k
}

// The path from the root, the row key first (made for the cold uses: a
// text, lensAt, a long write).
function pathOf(t        )        {
  const steps                  = []
  for (let cur = t, up = cur[UP]; up !== null; cur = up, up = cur[UP]) steps.push(cur[KEY]               )
  const p        = []
  for (let i = steps.length - 1; i >= 0; i--) {
    const k = steps[i]
    if (typeof k === 'object') for (let j = 0; j < k.length; j++) p.push(k[j])
    else p.push(k)
  }
  return p
}

// What lensAt(x) gives (kernel/node.ts): made when asked, so the lens keeps
// nothing of it.
class At                   {
           node               
           source                                            
           path      
           #t        
  constructor(t        ) {
    const root = rootOf(t)
    this.node = root.node
    this.source = root.source
    this.path = pathOf(t)
    this.#t = t
  }

  // the value at the lens now (get()'s, and the read of every module that
  // meets a lens: render's bindings, a reactive argument)
  read()          {
    return isPairs(rootOf(this.#t).node) ? readOn2(this.#t) : readOn(this.#t)
  }

  // The path's link for a module that shows the value at the lens (B7:
  // render's text(), bind() and props at a path), below the root only:
  // tell(v) in each commit that changes the value there, by the rule a path
  // link follows (PathLink, below), never at the attach; last is the value
  // the caller read now and shows. Inside an open batch the attach waits
  // for the batch's commit (clause 7): the reader is filed, the value read
  // again, and tell(v) called if it moved, so a tell that throws there (an
  // attach's error, the flush's) leaves the reader filed. The handle joins
  // no scope: the caller's holds it.
  follow(last         , tell                      )                     {
    const t = this.#t
    if (t[UP] === null) throw new Error('data: follow() reads a path below the root')
    const root = rootOf(t)
    const n = root.node
    if (n.kind === 'scalar') throw new Error(`data: scalar views have no children (reading .${pathOf(t).join('.')})`)
    let entry                   
    let file                          
    let read               
    if (n.domain?.pair !== undefined) {
      // data 5, D3: a family's lens: a partition's reader, or a reader of
      // the row's pair inside
      const steps = pathOf(t)
      if (n.inPart !== null) {
        const f = new Follow(subOf(t), last, tell)
        const inside = joinPair(n.inPart, String(steps[0]))
        entry = f
        file = () => connectKey(n, inside, f)
        read = () => readOn(t)
      } else if (steps.length === 1) {
        const p = String(steps[0])
        const f = { last }
        entry = f
        file = () => connectPart(n, p, (at, born, slot               , index                ) => new PartFollow(t, f, tell, at, born, slot, index))
        read = () => readOn2(t)
      } else {
        const f = new Follow(below(steps), last, tell)
        const key = joinPair(String(steps[0]), String(steps[1]))
        entry = f
        file = () => connectKey(n, key, f)
        read = () => readOn2(t)
      }
    } else {
      const key = firstKey(t)
      const f = new Follow(subOf(t), last, tell)
      entry = f
      file = () => fileReader(n, root, key, f)
      read = () => readOn(t)
    }
    const rt = n.runtime
    if (!rt.midBatch) return file()
    let sub                            = null
    let dead = false
    rt.attachWhenSettled(() => {
      if (dead) return
      sub = file()
      const v = read()
      if (Object.is(v, entry.last)) return
      entry.last = v
      tell(v)
    })
    return {
      dispose() {
        dead = true
        if (sub !== null) sub.dispose()
      },
    }
  }
}

function text(t        )         {
  const n = rootOf(t).node
  const p = pathOf(t)
  return `[data ${n.opName}#${n.id}${p.length > 0 ? ' .' + p.join('.') : ''}]`
}

// this: the lens (a Proxy), as ToPrimitive and Node's inspector call it
function inspectLens(         )         {
  return text(this[TARGET]          )
}

const HANDLER                       = {
  get(t, k) {
    if (typeof k === 'symbol') {
      if (k === ROOT_NODE) return t[UP] === null ? (t[KEY]        ).node : null
      if (k === NODE) return rootOf(t).node
      if (k === VALUE) return readOn(t) // get()'s read (L2: [value] stays)
      if (k === LENS) return new At(t)
      if (k === TARGET) return t
      if (k === Symbol.toPrimitive || k === INSPECT) return inspectLens
      return undefined // a symbol is not a step: not iterable, not an async iterable
    }
    switch (k) {
      // the names JavaScript and libraries probe on any object: a lens is not
      // a promise, a store, an element, a matcher, a DOM node, nor has it a
      // JSON form of its own. A key so named takes at().
      case 'then':
      case 'toJSON':
      case 'constructor':
      case '$$typeof':
      case 'asymmetricMatch':
      case 'nodeType':
      case 'subscribe':
        return undefined
    }
    return new Proxy(link(t, t[UP] === null ? rowKey(t[KEY]        , k) : k), HANDLER)
  },
  apply(t, self, args) {
    const up = t[UP]
    if (up === null)
      throw new Error(`data: a root lens is not callable — call a verb on it (${text(t)}.get(), .at(k), .filter(fn))`)
    const key = t[KEY]               
    // the two verbs every reader and writer calls, before the others: get()
    // and set(v) below the root, in a few checks and one walk up
    if (key === 'get') {
      if (args.length === 0 && up[UP] !== null) return handOut(leafOf(up, up))
    } else if (key === 'set') {
      if (args.length === 1 && up[UP] !== null) return setAt(up, args[0])
    }
    // self: the lens the verb was read from (d in d.connect(fn)), when the
    // call has one
    if (typeof key !== 'object') return verb(up, String(key), args, self)
    // a lens at() made with two keys or more: its last key is the verb, on
    // the lens at the keys before it
    return verb(key.length === 2 ? link(up, key[0]) : link(up, key.slice(0, -1)), String(key[key.length - 1]), args, undefined)
  },
  // A lens is an address (L2): it has no rows of its own to show. `'k' in
  // d` is false, Object.keys(d) and Reflect.ownKeys(d) are empty (the
  // target's own keys are data's), and no key has a descriptor. Each
  // answer is allowed of a Proxy: the target is extensible and its own
  // keys configurable. [node] and [value] are in it, as on the handle.
  has(_t, k) {
    return k === NODE || k === VALUE
  },
  ownKeys() {
    return []
  },
  getOwnPropertyDescriptor() {
    return undefined
  },
  // Assignment and delete are not writes (L3): each throws, naming the
  // write. (Let through, either would change the step's own function and
  // nothing of data.)
  set(t, k) {
    if (k === VALUE)
      throw new Error(`data: [value] is read-only — write at a path below the root: d.at(k).set(row) (${text(t)})`)
    const at = typeof k === 'symbol' ? 'k' : JSON.stringify(k)
    throw new Error(`data: assignment (.${String(k)} = v) is not a write — write with set(v) at the path: .at(${at}).set(v) (${text(t)})`)
  },
  deleteProperty(t, k) {
    const at = typeof k === 'symbol' ? 'k' : JSON.stringify(k)
    throw new Error(`data: delete is not a write — remove at the path: .at(${at}).remove() (${text(t)})`)
  },
}

// ── verbs ─────────────────────────────────────────────────────────────────────

// on: the target of the lens the verb runs on; self: the call's this.
function verb(on        , name        , args           , self         )          {
  switch (name) {
    case 'get':
      if (args.length > 0)
        throw new Error(
          `data: get() takes no argument — it reads the value at the lens; a key step is .at(${keyText(args[0])}) or [${keyText(args[0])}]`,
        )
      return readOn(on)
    case 'at':
      return atKeys(on, args)
    case 'set': {
      // a mirror's move (L2): m.set(view) on the mirror's root lens
      if (on[UP] === null && (on[KEY]        ).node instanceof MirrorNode)
        return moveMirror((on[KEY]        ).node                   , args)
      const src = writable(on, 'set')
      if (args.length !== 1)
        throw new Error(`data: set(v) takes one value (got ${args.length} arguments) — d.at(k).set(row), d.at(k, 'field').set(v)`)
      src.write(firstKey(on), subOf(on), args[0])
      return undefined
    }
    case 'remove': {
      const src = writable(on, 'remove')
      if (args.length > 0)
        throw new Error('data: remove() takes no argument — it removes the value at the lens: d.at(k).remove()')
      const sub = subOf(on)
      src.remove(firstKey(on), sub.length > 0 ? sub : undefined)
      return undefined
    }
    case 'raf': {
      const src = writable(on, 'raf')
      const key = firstKey(on)
      const sub = subOf(on)
      return rafWriter((v         ) => src.write(key, sub, v))
    }
    case 'insert':
    case 'patch':
    case 'ingest':
    case 'promote':
      return rootWrite(on, name, args)
    case 'update':
      throw new Error('data: update(v) is not a verb of the lens — write with set(v) at the path: d.at(k).set(v)')
    case 'tap':
      throw new Error('data: tap() is not a verb of the lens — it is no longer a sink; connect(fn) takes its place')
    case 'connect':
      return connectVerb(on, lensFor(on, self), args)
    case 'sink':
      return sinkVerb(on, args)
    case 'disconnect':
      throw new Error(
        `data: disconnect() ends a link — call it on the handle connect() gave (const h = ${text(on)}.connect(fn); h.disconnect())`,
      )
    case 'changes':
    case 'past':
      throw new Error(
        `data: ${name}() is not on data's lens — data keeps no log; read the value now with get(), or follow it with connect()`,
      )
    // the forms L2 keeps, as the handle had them
    case 'snapshot': {
      // get()'s read; { freeze: true } freezes the container too (its rows
      // are frozen as they are handed out), and a scalar's value when it is
      // plain data (kernel handOut)
      const v = readOn(on)
      const o = args[0]                                           
      return o != null && o.freeze === true ? handOut(v) : v
    }
    case 'each': {
      const n = rootNode(on, 'each', true)
      const fn = args[0]
      if (typeof fn !== 'function' || lensAt(fn) !== null)
        throw new Error("data: each(fn) takes a function (key, row) => … — it visits the view's rows, keys as text")
      // text keys on a numbered view; each row handed out (and on a view of
      // one partition of a family of rows in two levels, its partition
      // after the row, as over every row)
      if (n.domain?.pair !== undefined) eachOut(n, (k, row, pp) => (fn                                                 )(k, handOut(row), pp))
      else eachOut(n, (k, row) => (fn                                     )(k, handOut(row)))
      return undefined
    }
    case 'rowCount':
      return rootNode(on, 'rowCount', true).rowCount()
    case 'first':
    case 'last':
      return edgeLens(on, name === 'first')
    case 'mirror': {
      const n = rootNode(on, 'mirror', false)
      return lensOf(makeAll(() => makeMirror(n)))
    }
    case 'dispose':
      rootNode(on, 'dispose', false).dispose()
      return undefined
  }
  // an operator: one of RESERVED's names (tap is gone, above)
  const def = RESERVED.has(name) ? registry.get(name) : undefined
  if (def !== undefined) {
    if (on[UP] !== null)
      throw new Error(
        `data: ${name}() at a path — an operator runs on a view's root lens (a source's or a view's), not at ${text(on)}`,
      )
    return operatorCall((on[KEY]        ).node, name, def, args)
  }
  throw new Error(`data: ${name}() — no verb or operator of that name on ${text(on)} (a name is a key until it is called: .${name} alone is the key ${JSON.stringify(name)})`)
}

// The node of a view's root lens, for a verb that applies to a view: at a
// path it throws (the handle's dispose() at a child disposed the whole
// view), and so it does on a scalar view when the verb reads rows.
function rootNode(on        , name        , rows         )                {
  if (on[UP] !== null)
    throw new Error(`data: ${name}() applies to a view's root lens, not a path below it — call it on the view (${text(on)})`)
  const n = (on[KEY]        ).node
  if (rows && n.kind === 'scalar')
    throw new Error(`data: ${name}() applies to collection views — a scalar view has no rows; read it with get() (${text(on)})`)
  return n
}

// first() and last(): a lens at the view's first or last key now (its
// order's, or its first and last key when it has none; a numbered view's
// as text, a backed source's its smallest and largest text key), made
// when called; '0' on an empty view, as the handle gave.
function edgeLens(on        , first         )          {
  const n = rootNode(on, first ? 'first' : 'last', true)
  let k         
  if (n instanceof BackedSource) k = n.edgeKey(first)
  else {
    const order = n.currentOrder()
    if (n.noArrival) {
      if (order === null) k = edgeKeyOut(n, first)
      else if (order.length > 0) k = keyOut(n, first ? order[0] : order[order.length - 1])
    } else if (order !== null) k = first ? order[0] : order[order.length - 1]
    else if (first) k = n.snapshot().keys().next().value
    else for (k of n.snapshot().keys());
  }
  return new Proxy(link(on, rowKey(on[KEY]        , String(k ?? '0'))), HANDLER)
}

// A mirror's move: m.set(view), the view a root lens or a raw node (a
// path lens is refused: its node is its root's); the mirror's own checks
// follow (render's MirrorNode.set).
function moveMirror(m                 , args           )            {
  if (args.length !== 1)
    throw new Error(`data: a mirror's set(view) takes one view — m.set(view) moves the mirror to it (got ${args.length} arguments)`)
  const a = args[0]
  const l = lensAt(a)
  // data 5, D3: a source's partition lens is its partition's node, as
  // d.at(p).mirror() makes a mirror over it; held while the mirror moves.
  // Inside a flush the move is queued whole, the node made as it runs.
  if (l !== null && l.path.length === 1 && famSource(l.node)) {
    if (!m.runtime.canWriteNow()) {
      m.runtime.queueWrite(() => moveMirror(m, args))
      return undefined
    }
    return onPart(l.node, String(l.path[0]), (pn) => {
      m.set(pn)
      return undefined
    })
  }
  if (l !== null && l.path.length > 0)
    throw new Error(`data: a mirror moves to a view, not to a path below one — pass the view's root lens (got ${String(a)})`)
  m.set(l !== null ? l.node : a)
  return undefined
}

function keyText(k         )         {
  return typeof k === 'string' ? JSON.stringify(k) : typeof k === 'number' ? String(k) : 'k'
}

// at(...keys): the same address as the property steps, all keys at once.
// A number becomes its text (so d.at(1), d[1] and d['1'] are one address);
// any other key that is not text throws. With no key, a lens at the same
// address (over the same target: at() is no step).
function atKeys(on        , keys           )          {
  const n = keys.length
  for (let j = 0; j < n; j++) {
    const k = keys[j]
    if (typeof k === 'string') continue
    if (typeof k === 'number' && Number.isFinite(k)) keys[j] = String(k)
    else
      throw new Error(
        `data: at() takes keys as text or finite numbers (key ${j + 1} is ${k === null ? 'null' : typeof k === 'number' ? String(k) : typeof k === 'object' ? 'an object' : `a ${typeof k}`})`,
      )
  }
  if (n === 0) return new Proxy(on, HANDLER)
  if (on[UP] === null) keys[0] = rowKey(on[KEY]        , keys[0]          )
  // keys is the call's own list, made for this call: the target keeps it
  return new Proxy(link(on, n === 1 ? (keys[0]       ) : (keys         )), HANDLER)
}

// ── reads ─────────────────────────────────────────────────────────────────────

// The value at a lens now, as today's handle's [value] reads it there
// (api/index.ts readAt and childRead): rows handed out (frozen) as they
// leave.
function readOn(on        )          {
  if (on[UP] === null) return readRoot((on[KEY]        ).node)
  return handOut(leafOf(on, on))
}

function readRoot(n               )          {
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
  // a numbered node's read has text keys in one order; a backed source's
  // is a new frozen value (BACKING.md sections 4 and 5)
  const v = materializeOut(n)
  if (n instanceof BackedSource) return Object.freeze(v)
  const rows = v                           
  for (const k in rows) handOut(rows[k])
  return v
}

// The value at a target below the root (leafAt's walk, by own fields only:
// undefined below a null or undefined, or at a name a value does not hold
// as its own field, whatever its prototype gives, bytes' length aside:
// holds()). `at`: the lens read,
// for a scalar view's error.
function leafOf(t        , at        )          {
  const up = t[UP]          
  const key = t[KEY]               
  let cur     
  let i = 0
  if (typeof key !== 'object') {
    if (up[UP] === null) return rowIn(up[KEY]        , key, at)
    cur = leafOf(up, at)
    return cur == null || !holds(cur, key) ? undefined : cur[key]
  }
  if (up[UP] === null) {
    cur = rowIn(up[KEY]        , key[0], at)
    i = 1
  } else cur = leafOf(up, at)
  for (; i < key.length; i++) {
    const k = key[i]
    if (cur == null || !holds(cur, k)) return undefined
    cur = cur[k]
  }
  return cur
}

// A row of the root's node by its key.
function rowIn(root      , key     , at        )          {
  if (root.source !== null) return root.source.get(key)
  // a view's row, through its own reads
  const n = root.node
  if (n.kind === 'scalar') throw new Error(`data: scalar views have no children (reading .${pathOf(at).join('.')})`)
  if (n.noArrival) readable(n) // a broken source's view, or a disposed one, is not read
  if (n.domain !== null) {
    // a numbered view: the text key becomes a row number, then one row read
    const num = keyIn(n, String(key))
    return num === -1 ? undefined : n.rowAt(num)
  }
  const snap = n.snapshot()
  return snap.has(key) ? snap.get(key) : snap.get(String(key)) ?? snap.get(Number(key))
}

// ── writes ────────────────────────────────────────────────────────────────────

function refusedOnBacked(name        )        {
  return new Error(
    `data: ${name}() on a backed source — its rows change only in its backing, and reach data through the backing's takes`,
  )
}

// A write at a path below a source's root: the source, as today's handle
// writes (writeTarget); the row key is firstKey(on), the path below the row
// subOf(on).
function writable(on        , name        )                  {
  const src = rootOf(on).source
  // a backed source is its own key domain; a $() source has none
  if (src !== null && src.domain !== null) throw refusedOnBacked(name)
  if (src === null)
    throw new Error('data: this view is a derived projection — write through its source (operator views are read-only)')
  if (on[UP] === null)
    throw new Error(
      `data: ${name}() on a source's root — a write goes to a path below it: d.at(k).${name === 'set' ? 'set(row)' : name + '()'}, d.at(k, 'field').${name === 'set' ? 'set(v)' : name + '()'}`,
    )
  return src                   
}

// set(v) below the root: the write the verb makes (writable, firstKey and
// subOf), in one walk up for the common lens one or two steps below the
// root with a key a step.
function setAt(on        , v         )            {
  const up = on[UP]          
  const key = on[KEY]               
  if (typeof key !== 'object') {
    let root         
    let row         
    let path              = null
    if (up[UP] === null) {
      root = up[KEY]
      row = key
      path = EMPTY_PATH
    } else if ((up[UP]          )[UP] === null && typeof up[KEY] !== 'object') {
      root = (up[UP]          )[KEY]
      row = up[KEY]
      path = fieldPath(key)
    }
    if (path !== null) {
      const src = (root        ).source
      if (src !== null && src.domain === null) {
        ;(src                   ).write(row          , path, v)
        return undefined
      }
    }
  }
  writable(on, 'set').write(firstKey(on), subOf(on), v)
  return undefined
}

// the row key of a target below the root
function firstKey(t        )         {
  let cur = t
  for (let up = cur[UP]          ; up[UP] !== null; up = cur[UP]          ) cur = up
  const k = cur[KEY]               
  return (typeof k === 'object' ? k[0] : k)          
}

// The path below the row, frozen. One field below the row (d.k.n.set(v),
// the common write) is a path shared by every lens of that field name
// (fieldPath); a longer one is kept on the target once made.
function subOf(t        )       {
  const up = t[UP]          
  const key = t[KEY]               
  if (typeof key !== 'object') {
    const upKey = up[KEY]
    if (up[UP] === null) return EMPTY_PATH
    if ((up[UP]          )[UP] === null && typeof upKey !== 'object') return fieldPath(key)
  }
  const kept = t[SUB]
  if (kept !== undefined) return kept
  const p = pathOf(t)
  const sub = p.length === 1 ? EMPTY_PATH : (Object.freeze(p.slice(1))                   )
  t[SUB] = sub
  return sub
}

// One frozen path a field name, made once: the source keeps a write's path
// in its delta, so a new one a write was promoted with the delta. Past
// FIELD_PATHS_MAX names a path is made a write, kept by nothing here.
// The last name asked is checked first (a kept lens's writes ask one).
const FIELD_PATHS = new Map           ()
const FIELD_PATHS_MAX = 1024
let lastField             = null
let lastFieldPath       = EMPTY_PATH
function fieldPath(k     )       {
  if (k === lastField) return lastFieldPath
  let p = FIELD_PATHS.get(k)
  if (p === undefined) {
    p = Object.freeze([k])                   
    if (FIELD_PATHS.size < FIELD_PATHS_MAX) FIELD_PATHS.set(k, p)
  }
  lastField = k
  lastFieldPath = p
  return p
}

// insert, patch, ingest and promote: a source's root only, as today.
function rootWrite(on        , name        , args           )          {
  const root = rootOf(on)
  const n = root.node
  if (n instanceof BackedSource) throw refusedOnBacked(name)
  if (!(n instanceof SourceNode) || on[UP] !== null) throw new Error(`data: ${name}() applies to a source root`)
  switch (name) {
    case 'insert':
      return n.insert(args[0], args[1]                      )
    case 'promote':
      n.promote()
      return undefined
    case 'ingest':
      return seamIngest(n, args[0]       , args[1]       )
  }
  // patch: [key, row] pairs, checked before any write (today's handle's
  // rule: a flat [k1, v1, k2, v2] array would write garbage rows)
  const pairs = args[0]                                                    
  for (const p of pairs)
    if (!Array.isArray(p) || p.length !== 2)
      throw new Error(
        "data: patch() takes [key, row] TUPLE pairs — patch([[k1, v1], [k2, v2]]); v2's flat [k1, v1, k2, v2] array form is gone",
      )
  n.runtime.batch(() => {
    for (const [k, v] of pairs) n.write(rowKey(root, String(k))          , EMPTY_PATH, v)
  })
  return undefined
}

// ── operators ─────────────────────────────────────────────────────────────────

// On a root lens: the view as today's handle makes it (registry dispatch,
// dedup by the operator's dedupKey, makeAll), and its root lens. A root
// lens given as an argument is its node (a set operator's operand); a path
// lens stays a lens, a reactive argument (ops/reactive.ts). data 5, D3: a
// set operator's operand given as a source's partition lens (d.at(p)) is
// the partition's node, as the operator's own lens is when it is one: made
// on use, held while the view is made, dropped with its last view.
function operatorCall(n               , name        , def       , rawArgs           )          {
  // a broken backed source makes no view, not even a cached one
  n.assertUsable()
  let parts                         = null
  try {
    const args = rawArgs.map((a) => {
      const l = lensAt(a)
      if (l === null) return a
      if (l.path.length === 0) return l.node
      if (l.path.length === 1 && SET_OPS.has(name) && famSource(l.node)) {
        const pn = l.node.partNode(String(l.path[0]))
        ;(parts ??= []).push(pn)
        return pn
      }
      return a
    })
    return viewOf(n, name, def, args)
  } finally {
    if (parts !== null) for (const pn of parts                   ) pn.childLeft()
  }
}

const SET_OPS = new Set(['union', 'intersect', 'except'])

function viewOf(n               , name        , def       , args           )          {
  // length(fn) routes to the histogram (v2's length(fn) contract); a path
  // lens is a function too, and is not the user's
  const fnArg = typeof args[0] === 'function' && lensAt(args[0]) === null
  const def2 = name === 'length' && fnArg ? registry.get('lengthBuckets')  : def
  const key = def2.dedupKey ? def2.dedupKey(...args) : null
  const views = key !== null ? viewsOf(n, false) : null
  if (views !== null) {
    const hit = views.get(key )
    if (hit !== undefined) {
      // a view disposed, or cut off below a disposed one (held), keeps the
      // state and the arguments of its last commit: made again
      if (hit.held) views.delete(key )
      else return lensOf(hit)
    }
  }
  // a view whose making throws after it was linked leaves nothing behind
  const view = makeAll(() => def2.create(n, ...args))
  if (key !== null) viewsOf(n, true)?.set(key, view) // none in a scope that has ended: the view ended as it was made
  return lensOf(view)
}

// The dedup cache a lens operator asks: the node's for a view made outside
// any scope, the current scope's for one made inside it. A view belongs to
// the scope current when it is made (L8), and ends with it, so two scopes
// never share a view: one's end would end the other's. The scope's caches
// go with it.
const SCOPE_VIEWS = new WeakMap                                                       ()

function viewsOf(n               , make         )                                    {
  const sc = currentScope()
  if (sc === null) return make ? (n.lensViews ??= new Map()) : n.lensViews
  let byNode = SCOPE_VIEWS.get(sc)
  if (byNode === undefined) {
    if (!make || sc.disposed) return null
    byNode = new Map()
    SCOPE_VIEWS.set(sc, byNode)
    sc.onDispose(() => SCOPE_VIEWS.delete(sc))
  }
  let m = byNode.get(n)
  if (m === undefined) {
    if (!make) return null
    m = new Map()
    byNode.set(n, m)
  }
  return m
}

// ── links: connect() and its handle (B3) ─────────────────────────────────────
//
// The read verbs of the frame's item 3, under the owner's picks L4 to L7
// (fero's V5-86):
// - connect(fn) calls fn(value, c) at once, inside connect() (at the batch's
//   commit inside a batch; with the commit in flight inside an effect), as
//   data's sinks are told (clause 7, attachSettled), then once in each
//   commit that changes the value at the lens (L4).
//   - On a root lens (a source or a collection view) it is part 1's
//     sink(fn), the same code (seam/commit.ts commitSink): value is the lens
//     it was called on, the same object at each commit, and c part 1's
//     commit object.
//   - At a path, and on a scalar view, value is the value there (frozen at
//     a path; a scalar's value is not a row and is not frozen, as get()
//     gives it), a new object at each write. A path link is a reader of its
//     row in the node's path index (kernel/paths.ts connectKey), on a source
//     or a view, so a commit visits only the readers of the keys it
//     touches. It is called by data's rule (V5-15 pick 1; ANYPATH P1): when
//     the value at the lens is not the one it last gave (Object.is). So a
//     write at or below the lens calls it (a write clause 8 drops sends
//     nothing), a write above it only when it changed the value there (a
//     new object counts), a write beside it never (the path copy keeps the
//     value's object). c holds first, origin, one diff entry read at the
//     lens (the row's key; the value there and the one before; the write's
//     path below the lens; the row's version) and recs() and text(), the
//     records relative to the lens, as connect([], …) at a path gives them
//     (L5); each part made only when read.
// - connect() with no function gives a loop: each turn of `for await
//   (const [value, c] of lens.connect())` is the newest value, with c.diff
//   merged since the last turn (one change a row, the first prev kept;
//   delta.ts's rules), and no recs() or text(). A handle made with a
//   function is not a loop (L6).
// - Every form gives a handle { value, disconnect }: value is the value the
//   link holds now (the lens at a root), and throws once the link has
//   ended; disconnect is bound and safe twice. A link ends at the first of
//   disconnect(), { signal } (one listener a signal, for every link on it),
//   a loop's break (or a throw out of its body), and the end of the scope
//   it was made in. Every end removes the other ends' hold (V5-13 pick 2,
//   rule 1): the scope lets go of it, the signal's listener goes with its
//   last link. data has no ready, closed or until (L6), and the collector
//   never ends a link.
// - connect(records) and connect(obj, prop) stay (L7), as today's handle
//   gives them; connect(anchor, fn) goes (connect(fn) and c.recs() do its
//   job). The object form stays sink(obj) (L7); sink(fn) is connect(fn) now.
// - changes() and past() throw: data keeps no log (L9).

// a link born ended, or ended inside its own first call: no subscription
const NO_SUB                     = { dispose() {} }

// What ends a link, and what it holds: its subscription, the scope and the
// signal that hold it, the loop it feeds, and the value it holds now.
class Core                  {
  sub                            = null
  scope               = null
  signal                     = null
  turns               = null
  ended = false
  // the value the link holds: the lens on a root; at a path and on a
  // scalar view, the value it last gave
  value         
  // at a path, for a link that keeps no value of its own (the records and
  // the obj-prop forms): the lens it reads, so its handle reads it now
           on               
  constructor(value         , on               ) {
    this.value = value
    this.on = on
  }

  // Every end comes here; a second does nothing. The other ends let go.
  end()       {
    if (this.ended) return
    this.ended = true
    const sc = this.scope
    if (sc !== null) {
      this.scope = null
      sc.delete(this)
    }
    const sig = this.signal
    if (sig !== null) {
      this.signal = null
      leaveSignal(sig, this)
    }
    if (this.turns !== null) this.turns.close()
    const sub = this.sub
    this.sub = null
    if (sub !== null) sub.dispose()
  }

  // the end of the scope it was made in
  dispose()       {
    this.end()
  }
}

// A link's handle: { value, disconnect }.
class Link {
           #core      
           disconnect            
  constructor(core      ) {
    this.#core = core
    this.disconnect = () => core.end()
  }

  get value()          {
    const core = this.#core
    if (core.ended)
      throw new Error(
        'data: this link has ended — its value is read only while it is live (disconnect(), an abort, a loop\'s break or its scope\'s end ended it)',
      )
    return core.on !== null ? readOn(core.on) : core.value
  }

  get [Symbol.toStringTag]()         {
    return 'data link'
  }
}

// connect() with no function: a loop too.
class LoopLink extends Link {
           #turns       
  constructor(core      , turns       ) {
    super(core)
    this.#turns = turns
  }

  [Symbol.asyncIterator]()                                 {
    const turns = this.#turns
    return {
      next: () => turns.next(),
      return: () => {
        turns.core.end() // break (or a throw out of the loop's body) ends the link
        return Promise.resolve({ value: undefined, done: true })
      },
    }
  }
}

// One listener a signal, and the links it ends (CONNECT 2.1: a listener a
// link costs microseconds a link at a thousand links on one signal). The
// listener goes with the signal's last link.
                    
                           
                              
 
const SIGNALS = new WeakMap                       ()

function joinSignal(sig             , core      )       {
  let on = SIGNALS.get(sig)
  if (on === undefined) {
    const links = new Set      ()
    const onAbort = ()       => {
      SIGNALS.delete(sig)
      sig.removeEventListener('abort', onAbort)
      const all = [...links]
      links.clear()
      for (const c of all) {
        c.signal = null
        c.end()
      }
    }
    on = { links, onAbort }
    SIGNALS.set(sig, on)
    sig.addEventListener('abort', onAbort)
  }
  on.links.add(core)
  core.signal = sig
}

function leaveSignal(sig             , core      )       {
  const on = SIGNALS.get(sig)
  if (on === undefined) return
  on.links.delete(core)
  if (on.links.size > 0) return
  SIGNALS.delete(sig)
  sig.removeEventListener('abort', on.onAbort)
}

// How many links hold a signal (for the tests); data holds one listener on
// it while any does, and none once the last has ended.
export function signalLinks(sig             )         {
  return SIGNALS.get(sig)?.links.size ?? 0
}

// A link joins its signal and the scope current when it is made; false
// when it is born ended (its signal had aborted, or the scope had ended).
function begin(core      , sig                    )          {
  if (sig !== null) {
    if (sig.aborted) {
      core.ended = true
      return false
    }
    joinSignal(sig, core)
  }
  const sc = currentScope()
  if (sc !== null) {
    core.scope = sc
    sc.add(core) // a scope that has ended ends the link at once
  }
  return !core.ended
}

// The link's subscription, made as data's sinks are (clause 7): at once
// between commits, at the batch's commit inside a batch. The link holds it
// (its scope holds the link, not it). A first call that throws ends the link
// and throws on: out of connect() between commits, and inside a batch out of
// the deferred attach, into the flush's errors that batch() throws.
function attachLink(core      , n               , attach                          )       {
  const first = ()                     => {
    try {
      return attach()
    } catch (e) {
      core.end()
      throw e
    }
  }
  const sub = attachSettled(n.runtime, first, false)
  if (core.ended) sub.dispose()
  else core.sub = sub
}

// the kernel's subscription, which joins no scope: the link's scope holds
// the link
function unowned(fn                          )                     {
  return runInScope(null, fn)
}

// The lens a root link gives as its value: the one it was called on, else
// a new lens at the same address.
function lensFor(on        , self         )          {
  if (typeof self === 'function' && (self       )[TARGET] === on) return self
  return new Proxy(on, isPairs(rootOf(on).node) ? HANDLER2 : HANDLER)
}

// What connect(fn) and a loop hold on a whole collection, or on a partition
// of one: the lens, or what its runtime makes of it (Runtime's linked),
// told what names a row under the lens.
function heldFor(on        , self         )          {
  const lens = lensFor(on, self)
  const n = rootOf(on).node
  const linked = n.runtime.linked
  if (linked === null) return lens
  return linked(lens, n.domain?.pair === undefined ? 1 : on[UP] === null && isPairs(n) ? 'pair' : 'part')
}

                    
                                     
                                     
                         
                           
 
const NO_OPTS           = { signal: null, origin: null, clone: true, initial: true }
const GONE                         = {
  until: 'until',
  once: 'once',
  from: 'from',
  ready: 'ready',
  closed: 'closed',
}

function isPlainObject(x         )                               {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return false
  const p = Object.getPrototypeOf(x)
  return p === Object.prototype || p === null
}

// A link's options: { signal } on every form; the records form takes
// today's { origin, clone, initial } too.
function optsOf(o         , records         )           {
  if (o === undefined) return NO_OPTS
  if (!isPlainObject(o))
    throw new Error(`data: connect()'s options are a plain object { signal${records ? ', origin, clone, initial' : ''} }`)
  for (const k of Object.keys(o)) {
    if (k === 'signal' || (records && (k === 'origin' || k === 'clone' || k === 'initial'))) continue
    if (GONE[k] !== undefined)
      throw new Error(
        `data: connect() has no ${k} option — a link in data ends at disconnect(), { signal }, a loop's break or its scope's end`,
      )
    throw new Error(`data: connect() takes { signal${records ? ', origin, clone, initial' : ''} } (got ${JSON.stringify(k)})`)
  }
  const sig = o.signal
  if (sig !== undefined && !(typeof AbortSignal !== 'undefined' && sig instanceof AbortSignal))
    throw new Error('data: connect({ signal }) takes an AbortSignal')
  return {
    signal: (sig                           ) ?? null,
    origin: (o.origin                           ) ?? null,
    clone: o.clone !== false,
    initial: o.initial !== false,
  }
}

// connect(fn, opts?), connect(opts?), connect(records, opts?),
// connect(obj, prop, opts?).
function connectVerb(on        , self         , args           )          {
  const a = args[0]
  const b = args[1]
  if (args.length === 0 || (args.length === 1 && isPlainObject(a))) return connectFn(on, self, null, optsOf(a, false))
  if (typeof a === 'function') {
    if (lensAt(a) !== null) throw new Error('data: connect() takes a function (value, c) => …, not a lens')
    if (args.length > 2) throw new Error('data: connect(fn, opts?) takes a function and its options')
    return connectFn(on, self, a          , optsOf(b, false))
  }
  // any anchor that is not a function, followed by a function: an array, an
  // object, a text, null
  if (typeof b === 'function')
    throw new Error(
      "data: connect(anchor, fn) is gone from the lens — connect(fn) calls fn(value, c), and c.recs() gives the commit's records",
    )
  if (Array.isArray(a)) {
    if (args.length > 2) throw new Error('data: connect(records, opts?) takes an array and its options')
    return connectRecords(on, self, a                    , optsOf(b, true))
  }
  if (a !== null && typeof a === 'object' && typeof b === 'string')
    return connectProp(on, self, a                           , b, optsOf(args[2], false))
  throw new Error(
    'data: connect() takes a function (value, c) => …, nothing (a loop), an array for records, or (obj, prop) to keep obj[prop] set',
  )
}

                                                  

// connect(fn), and connect() with no function (fn null: a loop).
function connectFn(on        , self         , fn               , opts          )       {
  const root = rootOf(on)
  const n = root.node
  if (on[UP] === null && n.kind !== 'scalar') {
    // a root: part 1's sink(fn)
    n.assertUsable() // a broken backed source throws now, not at a deferred attach
    const value = heldFor(on, self)
    const core = new Core(value, null)
    const turns = fn === null ? (core.turns = new Turns(core, true)) : null
    if (turns !== null && n.domain?.pair !== undefined) turns.pairs = true // data 5, D3: rows merged by pair
    const h = turns === null ? new Link(core) : new LoopLink(core, turns)
    if (!begin(core, opts.signal)) return h
    const call = fn ?? ((_v         , c         ) => turns .rows(c                   ))
    attachLink(core, n, () => {
      const e = outward(n)
      const entry = commitSink(n, e, value, call) // the first call
      return core.ended ? NO_SUB : unowned(() => e.connect(entry))
    })
    return h
  }
  if (on[UP] === null) return scalarLink(n, fn, opts)
  return pathLink(on, root, fn, opts)
}

// A scalar view's link: its value, called when it changes.
function scalarLink(n               , fn               , opts          )       {
  if (n.spoiledBy !== null) n.spoiledBy.assertUsable() // a scalar a backed source's fault spoiled
  n.assertUsable()
  const core = new Core(undefined, null)
  const turns = fn === null ? (core.turns = new Turns(core, false)) : null
  const h = turns === null ? new Link(core) : new LoopLink(core, turns)
  if (!begin(core, opts.signal)) return h
  attachLink(core, n, () => {
    const v = (n       ).value()
    core.value = v
    if (fn !== null) fn(v, new PathCommit(true, null, undefined, v, undefined, null, EMPTY_PATH, undefined))
    else turns .one(undefined, undefined, v, EMPTY_PATH, false, undefined)
    if (core.ended) return NO_SUB
    const e = outward(n)
    return unowned(() => e.connect(new ScalarLink(core, fn)))
  })
  return h
}

class ScalarLink                             {
           wantsOrder = false
           origin = null
           core      
           fn               
  constructor(core      , fn               ) {
    this.core = core
    this.fn = fn
  }

  apply(b                  )       {
    const s = b.scalar
    if (s === undefined) return
    const core = this.core
    const v = s.next
    const prev = core.value
    if (Object.is(v, prev)) return
    core.value = v
    if (this.fn !== null) this.fn(v, new PathCommit(false, b.origin, undefined, v, prev, null, EMPTY_PATH, undefined))
    else core.turns .one(undefined, prev, v, EMPTY_PATH, false, undefined)
  }
}

// The keys a reader at a path files in its node's index: those of the row
// get() reads there (rowIn). A source's lens names one key, as its lens
// keys it (rowKey: an array-born source's minted number); a numbered view's
// one, its text. Any other view's rows may be keyed by text or by number
// (an array-born and an object-born source's rows meet under a union, or a
// mirror moves between them), and get() reads the row under the key's text
// while the view holds one, else the row under the number the text gives:
// such a reader is filed under both (Either). numOf gives that number, or
// null when the reader names one key.
function textKey(root      , k        )         {
  return root.source !== null ? k : String(k)
}

function numOf(root      , k        )                {
  if (root.source !== null || root.node.domain !== null) return null
  const num = Number(k)
  return Number.isNaN(num) ? null : num
}

// The key whose row get() reads now (rowIn's rule), for a first call.
function keyNow(root      , k        )         {
  const num = numOf(root, k)
  if (num === null) return textKey(root, k)
  const text = String(k)
  return root.node.hasRow(text) ? text : num
}

// A reader of the row get() reads at key k of n, filed in n's index under
// k's text and, for a view that may key it by number, its number too. Its
// handle joins no scope (the caller's holds it).
function fileReader(n               , root      , k        , entry               )                     {
  const num = numOf(root, k)
  if (num === null) return unowned(() => connectKey(n, textKey(root, k), entry))
  const either = new Either(n, String(k), num, entry)
  const a = unowned(() => connectKey(n, either.text, either))
  const b = unowned(() => connectKey(n, num, either))
  return {
    dispose() {
      a.dispose()
      b.dispose()
    },
  }
}

// A reader filed under a key's text and its number: it hands its entry the
// change of the row get() reads (the text's row while the view holds one,
// else the number's). A delta of that row that follows the row the entry
// last saw is handed on as the view made it; when get() moved to the other
// key's row (a mirror moved, a union's operand gained or lost a row), or a
// second delta in one commit, the entry is handed the change from the row
// it last saw to the row get() reads now, as a write above the path: an
// update of the whole row, an add or a remove (nothing when they are the
// same object). Told every commit, so what it last saw is kept even for a
// commit its entry's origin leaves out (clause 6).
class Either                          {
           origin = null
           node               
           text        
           num        
           entry               
  key         // the key whose row the entry last saw
  row          // that row (undefined: none)
  constructor(n               , text        , num        , entry               ) {
    this.node = n
    this.text = text
    this.num = num
    this.entry = entry
    const now = n.hasRow(text) ? text : num
    this.key = now
    this.row = n.hasRow(now) ? n.rowAt(now) : undefined
  }

  apply(d               , origin             )       {
    const n = this.node
    const now         = n.hasRow(this.text) ? this.text : this.num
    const row = d.key === now ? (d.op === 'remove' ? undefined : d.row) : n.hasRow(now) ? n.rowAt(now) : undefined
    const was = this.row
    const wasKey = this.key
    this.key = now
    this.row = row
    const mine = this.entry.origin
    if (mine !== null && mine === origin) return
    if (d.key === now && wasKey === now && (d.op === 'add' ? was === undefined : Object.is(d.prev, was))) {
      this.entry.apply(d, origin)
      return
    }
    if (Object.is(was, row)) return
    const moved                =
      was === undefined
        ? { op: 'add', key: now, row }
        : row === undefined
          ? { op: 'remove', key: wasKey, prev: was }
          : { op: 'update', key: now, row, prev: was, path: EMPTY_PATH }
    this.entry.apply(moved, origin)
  }
}

// A link at a path (fn null: a loop).
function pathLink(on        , root      , fn               , opts          )       {
  const n = root.node
  if (n.kind === 'scalar') throw new Error(`data: scalar views have no children (reading .${pathOf(on).join('.')})`)
  n.assertUsable()
  const k = firstKey(on)
  const rest = subOf(on)
  const core = new Core(undefined, null)
  const turns = fn === null ? (core.turns = new Turns(core, false)) : null
  const h = turns === null ? new Link(core) : new LoopLink(core, turns)
  if (!begin(core, opts.signal)) return h
  const entry = new PathLink(core, n, rest, fn)
  // data 5, D3: a view of one partition of a family keys its rows by the
  // pair inside: the reader is filed under the row's key joined with the
  // partition, and c names the partition beside the row's key
  const part = n.domain?.pair !== undefined ? (n.inPart ?? undefined) : undefined
  attachLink(core, n, () => {
    const v = readOn(on) // the value now, handed out (frozen), as get() gives it
    core.value = v
    if (entry.plain) entry.deep = handOutDeep(v, undefined, LOOKS_ATTACH)
    const key = keyNow(root, k) // the row get() read
    if (fn !== null) fn(v, new PathCommit(true, null, key, v, undefined, null, rest, versionOfRow(n, key), part ?? key))
    else turns .one(key, undefined, v, EMPTY_PATH, false, versionOfRow(n, key), part ?? key)
    if (core.ended) return NO_SUB
    if (part !== undefined) {
      const inside = joinPair(part, String(k))
      return unowned(() => connectKey(n, inside, entry))
    }
    return fileReader(n, root, k, entry)
  })
  return h
}

// A path link's reader in the node's index: told the one delta of its key
// in each commit (kernel/paths.ts), it calls its function when the value at
// its path is not the one it last gave (data's rule, above).
class PathLink                          {
           origin = null
           core      
           node               
           rest      
           fn               
  // on a plain source (its writes copy only the containers along their
  // path, kernel pathCopy): whether the value the link last handed out
  // (core.value) is frozen deeply, so the next write below it is handed out
  // along its path (kernel handOutAlong); false only costs speed
           plain         
  deep = false
  // whether core.value is a container a write made (an update below the
  // lens on a plain source made it), so plain data
  made = false
  // data 5, D3: a row of a family of rows in two levels, keyed by its pair
  // inside: its key and partition go out as texts
           pairs                  
  constructor(core      , node               , rest      , fn               ) {
    this.core = core
    this.node = node
    this.rest = rest
    this.fn = fn
    // (a source of rows in two levels is one: its writes are a plain source's)
    this.plain = node.kind === 'source' && (node.domain === null || node.domain.pair !== undefined)
    this.pairs = node.domain?.pair !== undefined ? node.domain : null
  }

  apply(d               , origin             )       {
    const rest = this.rest
    let v      = d.op === 'remove' ? undefined : d.row
    for (let i = 0; i < rest.length; i++) {
      const k = rest[i]
      if (v == null || !holds(v, k)) {
        v = undefined
        break
      }
      v = v[k]
    }
    const core = this.core
    const prev = core.value
    if (Object.is(v, prev)) return
    core.value = v
    // data's rule, outright: a write beside the path never calls. Its value
    // is the same object there (a write copies only the objects on its own
    // path), save when the row was no object (a write below a string or a
    // number makes the row an object, and a read through the string read its
    // own length or a character): then the value is kept, uncalled.
    if (d.op === 'update' && beside(d.path, rest)) {
      this.deep = this.made = false // core.value moved with no hand-out
      return
    }
    if (!this.plain) handOut(v)
    else {
      const below = d.op === 'update' && d.path.length > rest.length
      // a write below the lens on a plain source copies only the containers
      // along its path, the rest the value handed out before: when that was
      // frozen deeply, freezing along the path freezes what handOut would
      if (this.deep && below && leafAt(d.prev, rest) === prev && keptPlain(prev, d.path, rest.length, !this.made))
        this.deep = handOutAlong(v, d.path, rest.length)
      // a new value at or above the lens (or a row added): the whole walk,
      // and whether it leaves the value frozen deeply; a write below a value
      // not known so leaves it unknown, walked whole as handOut walks it
      else if (this.deep || !below) this.deep = handOutDeep(v, this.deep ? prev : undefined)
      else handOut(v)
      this.made = below
    }
    const pd = this.pairs
    // a numbered family's reader is handed the row's text and its partition
    // (kernel/paths.ts); a plain family's, the key inside
    const told = pd !== null && this.node.numbered
    const key = pd === null || told ? d.key : pd.textOf(d.key)
    const part = pd === null ? d.key : told ? ((d                          ).partition          ) : (pd.pair            ).partOf(d.key)
    const ver = pd === null ? versionOfRow(this.node, d.key) : told ? pairVersion(this.node, part          , key          ) : this.node.versionAt(d.key)
    if (this.fn !== null) this.fn(v, new PathCommit(false, origin, key, v, prev, d, rest, ver, part))
    else {
      const rel = relPath(d, rest)
      core.turns .one(key, prev, v, rel === null ? EMPTY_PATH : rel, rel !== null && d.op === 'update' && d.deleted === true, ver, part)
    }
  }
}

// A binding's reader (B7, At.follow): the path link's rule (PathLink.apply,
// above), with no link around it: told the one delta of its key in each
// commit, it hands tell the value at its path, frozen, when that is not
// the value it holds (Object.is), and never for a write beside the path
// (where the value can differ only through a row that was no object: it
// is held, with no call, as a link holds it).
// A DOM binding's reader of one partition (data 5, D3): told when a row of
// the partition changes, it reads the partition's value again and tells it
// when it is not the value it last told (a partition's value is a new
// object each read; undefined, with no row, is the same).
class PartFollow extends PartReader      {
           t        
           f                   
           fn                      
  constructor(t        , f                   , fn                      , at        , born        , slot               , index                ) {
    super(null, at, born, slot, index)
    this.t = t
    this.f = f
    this.fn = fn
  }
  tell()       {
    const v = readOn2(this.t)
    if (Object.is(v, this.f.last)) return
    this.f.last = v
    this.fn(v)
  }
}

class Follow                          {
           origin = null
           rest      
  last         
           tell                      
  constructor(rest      , last         , tell                      ) {
    this.rest = rest
    this.last = last
    this.tell = tell
  }

  apply(d               )       {
    const rest = this.rest
    let v      = d.op === 'remove' ? undefined : d.row
    for (let i = 0; i < rest.length; i++) {
      const k = rest[i]
      if (v == null || !holds(v, k)) {
        v = undefined
        break
      }
      v = v[k]
    }
    if (Object.is(v, this.last)) return
    this.last = v
    if (d.op === 'update' && beside(d.path, rest)) return
    this.tell(handOut(v))
  }
}

// The version of a family's row by its pair (data 5, D3): its number
// first on a numbered node.
function pairVersion(n               , p        , r        )                     {
  const k = (n.domain .pair            ).keyOf(p, r)
  return k === -1 ? undefined : n.versionAt(k)
}

// The version of a node's row at the key a reader names, read while the
// commit's effects run (a numbered node's text key read by its number).
function versionOfRow(n               , key        )                     {
  const dom = n.domain
  if (dom === null) return n.versionAt(key)
  if (dom.pair !== undefined) {
    // a family's row by its pair (none for a row key alone over every row)
    const k = keyIn(n, String(key))
    return k === -1 ? undefined : n.versionAt(k)
  }
  const num = dom.numOfText(String(key))
  return num === -1 ? undefined : n.versionAt(num)
}

// The path of an update below the lens, relative to it (frozen); null when
// the write was at the lens or above it, or the delta is no update.
// A write's path beside a link's: the two part before either ends.
function beside(p      , rest      )          {
  const n = p.length < rest.length ? p.length : rest.length
  for (let i = 0; i < n; i++) if (p[i] !== rest[i] && String(p[i]) !== String(rest[i])) return true
  return false
}

function relPath(d                      , rest      )              {
  if (d === null || d.op !== 'update') return null
  const p = d.path
  if (p.length <= rest.length) return null
  for (let i = 0; i < rest.length; i++) if (p[i] !== rest[i] && String(p[i]) !== String(rest[i])) return null
  return Object.freeze(p.slice(rest.length))                   
}

// What a path link's function and a scalar view's link are given as c:
// first, origin, one diff entry read at the lens, recs() and text(), each
// part made only when read (L5). One object a call, frozen.
const NONE                   = Object.freeze([])

class PathCommit {
           first         
           origin                    
           #key                     // undefined on a scalar view: it has no row
           #v         
           #prev         
           #d                       // the row delta; null on the first call and on a scalar view
           #rest      
           #version                    
           #part                     // the row's partition (at one level its key)
  #diff                                       = null
  #recs                                   = null
  #text                = null

  constructor(
    first         ,
    origin                    ,
    key                    ,
    v         ,
    prev         ,
    d                      ,
    rest      ,
    version                    ,
    part                     = key,
  ) {
    this.first = first
    this.origin = origin
    this.#key = key
    this.#part = part
    this.#v = v
    this.#prev = prev
    this.#d = d
    this.#rest = rest
    this.#version = version
    Object.freeze(this)
  }

  get order()            {
    return undefined
  }

  // One entry: an add when the value came (there was none: undefined), a
  // remove when it went, else an update with the write's path below the
  // lens ([] for a write at the lens or above it).
  get diff()                                {
    if (this.#diff !== null) return this.#diff
    const v = this.#v
    const prev = this.#prev
    const key = this.#key          
    const partition = this.#part          
    const version = this.#version
    let e                    
    if (prev === undefined) {
      if (v === undefined) return (this.#diff = NONE)
      e = Object.freeze({ op: 'add', key, row: v, version, partition })
    } else if (v === undefined) e = Object.freeze({ op: 'remove', key, prev, version, partition })
    else {
      const d = this.#d
      const rel = relPath(d, this.#rest)
      e = Object.freeze(
        rel !== null && (d                    ).deleted === true
          ? { op: 'update', key, row: v, prev, path: rel, deleted: true, version, partition }
          : { op: 'update', key, row: v, prev, path: rel ?? EMPTY_PATH, version, partition },
      )
    }
    return (this.#diff = Object.freeze([e]))
  }

  // The records relative to the lens, as connect([], …) at a path gives
  // them (compat's PathRecords; the first call's one whole-value record, a
  // scalar view's one update), by reference and frozen.
  recs()                            {
    if (this.#recs !== null) return this.#recs
    const out                   = []
    const d = this.#d
    if (d === null) out.push({ type: 'update', key: [], value: this.#v })
    else new PathRecords((r) => out.push(r), this.#rest, asIs, null).apply(d)
    for (let i = 0; i < out.length; i++) {
      const r = out[i]                               
      if (r.key !== undefined) Object.freeze(r.key)
      handOut((out[i]                       ).value)
      Object.freeze(out[i])
    }
    return (this.#recs = Object.freeze(out))
  }

  text()         {
    return (this.#text ??= JSON.stringify(this.recs(), noBytes))
  }
}

const asIs =    (v   )    => v

// A loop's turns (connect() with no function): what came since the last
// turn, merged, and the code waiting for the next one.
class Turns {
           core      
           keyed          // a root's: rows by key; else one value
  first = true // the next turn taken is the first
  has = false // a turn waits
  // keyed: the merged entries by key (a pair's, the two joined, on a family
  // of rows in two levels: kernel/pairkey.ts)
           byKey                                        
  pairs = false
  // one value: the first prev of the turn, its key and partition, path,
  // deleted, version
  #key                     = undefined
  #part                     = undefined
  #prev          = undefined
  #path       = EMPTY_PATH
  #deleted = false
  #version                     = undefined
  #waiting                                                   = []
  closed = false

  constructor(core      , keyed         ) {
    this.core = core
    this.keyed = keyed
    this.byKey = keyed ? new Map() : null
  }

  // A root's commit: its entries merged into the turn waiting.
  rows(c                 )       {
    const m = this.byKey 
    const diff = c.diff
    for (let i = 0; i < diff.length; i++) {
      const e = diff[i]
      const k = this.pairs ? joinPair(String(e.partition), String(e.key)) : e.key
      const was = m.get(k)
      const to = was === undefined ? e : mergeEntry(was, e)
      if (to === null) m.delete(k)
      else m.set(k, to)
    }
    this.came()
  }

  // A path's or a scalar's change: the first prev of the turn kept.
  one(key                    , prev         , v         , path      , deleted         , version                    , part                     = key)       {
    if (!this.has) {
      this.#key = key
      this.#part = part
      this.#prev = prev
      this.#path = path
      this.#deleted = deleted
    } else {
      const same = samePath(this.#path, path)
      this.#path = same ? path : commonPrefix(this.#path, path)
      this.#deleted = same && deleted
    }
    this.#version = version
    this.came()
  }

          came()       {
    this.has = true
    const w = this.#waiting
    if (w.length > 0) w.shift() ({ value: this.take(), done: false })
  }

          take()                  {
    const first = this.first
    this.first = false
    this.has = false
    const core = this.core
    let diff                               
    if (this.keyed) {
      const m = this.byKey 
      diff = m.size === 0 ? NONE : Object.freeze([...m.values()])
      m.clear()
    } else {
      const v = core.value
      const prev = this.#prev
      const key = this.#key          
      const partition = this.#part          
      const version = this.#version
      if (prev === undefined && v === undefined) diff = NONE
      else if (prev !== undefined && v !== undefined && readsAsBefore(prev, v, this.#path)) diff = NONE
      else if (prev === undefined) diff = Object.freeze([Object.freeze({ op: 'add', key, row: v, version, partition })])
      else if (v === undefined) diff = Object.freeze([Object.freeze({ op: 'remove', key, prev, version, partition })])
      else
        diff = Object.freeze([
          Object.freeze(
            this.#deleted
              ? { op: 'update', key, row: v, prev, path: this.#path, deleted: true, version, partition }
              : { op: 'update', key, row: v, prev, path: this.#path, version, partition },
          ),
        ])                                 
      this.#prev = undefined
    }
    return [core.value, new Turn(first, diff)]
  }

  next()                                           {
    if (this.has) return Promise.resolve({ value: this.take(), done: false })
    if (this.closed) return Promise.resolve({ value: undefined, done: true })
    return new Promise((res) => this.#waiting.push(res))
  }

  // the link ended: what waits is dropped, and the loops waiting end
  close()       {
    this.closed = true
    this.has = false
    this.byKey?.clear()
    const w = this.#waiting
    this.#waiting = []
    for (const res of w) res({ value: undefined, done: true })
  }
}

// What a loop's turn gives as c: first and diff; a turn merges commits, so
// it has no records of its own (CONNECT 5.3).
class Turn {
           first         
           diff                               
  constructor(first         , diff                               ) {
    this.first = first
    this.diff = diff
    Object.freeze(this)
  }

  recs()        {
    throw new Error("data: a loop's turn merges the commits since the last turn, so it has no records — connect(fn) gives each commit's c.recs()")
  }

  text()        {
    throw new Error("data: a loop's turn merges the commits since the last turn, so it has no text — connect(fn) gives each commit's c.text()")
  }
}

// Two entries of one key merged, by delta.ts's rules: the first prev and
// the last row; an add then a remove is nothing; a remove then an add is an
// update (nothing when the row is the one removed); two updates are nothing
// when the row reads as before (clause 8, readsAsBefore).
function mergeEntry(a                    , b                    )                            {
  const key = a.key
  const partition = a.partition
  const version = b.version
  if (a.op === 'add') {
    if (b.op === 'remove') return null
    return Object.freeze({ op: 'add', key, row: (b                    ).row, version, partition })
  }
  if (a.op === 'remove') {
    if (b.op !== 'add') return b
    return Object.is(a.prev, b.row) ? null : Object.freeze({ op: 'update', key, row: b.row, prev: a.prev, path: EMPTY_PATH, version, partition })
  }
  if (b.op === 'remove') return Object.freeze({ op: 'remove', key, prev: a.prev, version, partition })
  if (b.op === 'add') return b
  const same = samePath(a.path, b.path)
  const path = same ? b.path : commonPrefix(a.path, b.path)
  if (readsAsBefore(a.prev, b.row, path)) return null
  return Object.freeze(
    same && b.deleted === true
      ? { op: 'update', key, row: b.row, prev: a.prev, path, deleted: true, version, partition }
      : { op: 'update', key, row: b.row, prev: a.prev, path, version, partition },
  )
}

// Clause 8 over a turn, as a source's batch merges its updates (kernel
// recordUpdate): the value reads as before when it is the one before
// (Object.is), or when every change since was at or below path and the leaf
// there reads as before, with every container on the way kept (keptAlong:
// none was made on the way, which would change the value though the leaf
// did not). A read that throws (a getter, a Proxy trap) counts as changed.
function readsAsBefore(prev         , v         , path      )          {
  if (Object.is(prev, v)) return true
  if (path.length === 0) return false
  try {
    return keptAlong(prev, path) && Object.is(leafAt(prev, path), leafAt(v, path))
  } catch {
    return false
  }
}

function samePath(a      , b      )          {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function commonPrefix(a      , b      )       {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i === 0 ? EMPTY_PATH : (Object.freeze(a.slice(0, i))                   )
}

// connect(records, opts?): today's v2 records (compat's permanent profile),
// as the handle gives them, on a root (V2RecordSink) or at a path,
// relative to it (PathRecords, a reader in the node's index).
function connectRecords(on        , self         , arr                  , opts          )       {
  const root = rootOf(on)
  const n = root.node
  const push = (r                )       => {
    arr.push(r)
  }
  const v2             = { origin: opts.origin, clone: opts.clone, initial: opts.initial }
  if (isPairs(n)) return pairsRecords(on, n, push, v2, opts)
  if (on[UP] === null) {
    n.assertUsable()
    const core = new Core(self, null)
    const h = new Link(core)
    if (!begin(core, opts.signal)) return h
    attachLink(core, n, () => {
      const e = outward(n)
      return unowned(() => e.connect(new V2RecordSink(e, push, v2)))
    })
    return h
  }
  if (n.kind === 'scalar') throw new Error(`data: scalar views have no children (reading .${pathOf(on).join('.')})`)
  n.assertUsable()
  const key = firstKey(on)
  const rest = subOf(on)
  const clone = opts.clone ? cloned : asIs
  const core = new Core(undefined, on)
  const h = new Link(core)
  if (!begin(core, opts.signal)) return h
  // data 5, D3: a view inside one partition keys its rows by the pair
  // inside (as pathLink files its reader)
  const inPart = n.domain?.pair !== undefined
  attachLink(core, n, () => {
    if (opts.initial) push({ type: 'update', key: [], value: clone(readOn(on)) })
    const entry = new PathRecords(push, rest, clone, opts.origin)
    if (inPart) return unowned(() => connectKey(n, joinPair(n.inPart          , String(key)), entry))
    return fileReader(n, root, key, entry)
  })
  return h
}

// connect(records) on a lens of a family of rows in two levels over every
// row (data 5, D3): at the root, PairRecords (compat/v2-records.ts); at a
// partition, a partition's reader in the node's path index giving the
// partition's records one step up (keys [r, ...path]); at a row and below,
// a reader of the row's key giving records relative to the lens, as at one
// level. Each opens with the value at the lens (opts.initial). On a node
// disposed or cut off, a partition's records hold that first record only
// (no reader is filed), as its link's calls do.
function pairsRecords(on        , n               , push                             , v2            , opts          )       {
  n.assertUsable()
  const steps = pathOf(on)
  const clone = opts.clone ? cloned : asIs
  const core = new Core(undefined, on)
  const h = new Link(core)
  if (!begin(core, opts.signal)) return h
  if (steps.length === 0) {
    attachLink(core, n, () => {
      const e = outward(n)
      const sink = new PairRecords(n, readOn2(on), push, v2)
      return unowned(() => e.connect(sink))
    })
    return h
  }
  const p = String(steps[0])
  if (steps.length === 1) {
    const gone = n.disposed || n.held ? readOn2(on) : NOT_YET
    attachLink(core, n, () => {
      if (opts.initial) push({ type: 'update', key: [], value: clone(gone !== NOT_YET ? gone : readOn2(on)) })
      if (core.ended || gone !== NOT_YET || n.disposed || n.held) return NO_SUB
      return unowned(() => connectPart(n, p, (at, born, slot               , index                ) => new PartRecordsReader(n, p, push, clone, opts.origin, at, born, slot, index)))
    })
    return h
  }
  const key = joinPair(p, String(steps[1]))
  const rest = below(steps)
  attachLink(core, n, () => {
    if (opts.initial) push({ type: 'update', key: [], value: clone(readOn2(on)) })
    return unowned(() => connectKey(n, key, new PathRecords(push, rest, clone, opts.origin)))
  })
  return h
}

const NOT_YET          = Symbol('not read')

// a partition's records reader: its partition's c.diff as records
class PartRecordsReader extends PartReader      {
           n               
           p        
           push                             
           clone                
  constructor(
    n               ,
    p        ,
    push                             ,
    clone                ,
    origin                    ,
    at        ,
    born        ,
    slot               ,
    index                ,
  ) {
    super(origin, at, born, slot, index)
    this.n = n
    this.p = p
    this.push = push
    this.clone = clone
  }
  tell(b                  , origin             )       {
    partRecords(partCommitOf(this.n, this.p, b, origin, this.slot).diff, this.push, this.clone)
  }
}

const cloned =    (v   )    => (v === undefined ? v : (structuredClone(v)     ))

// connect(obj, prop, opts?): obj[prop] kept set to the value at the lens,
// as the handle keeps it: on a root, read again in each commit of the view;
// at a path, a path link (data's rule).
function connectProp(on        , self         , obj                         , prop        , opts          )       {
  if (isPairs(rootOf(on).node)) return pairsProp(on, self, obj, prop, opts)
  if (on[UP] !== null)
    return pathLink(on, rootOf(on), (v) => {
      obj[prop] = v
    }, opts)
  const n = (on[KEY]        ).node
  n.assertUsable()
  const core = new Core(self, null)
  const h = new Link(core)
  if (!begin(core, opts.signal)) return h
  attachLink(core, n, () => {
    obj[prop] = readRoot(n)
    return unowned(() =>
      n.connect({
        wantsOrder: false,
        origin: null,
        apply: () => {
          obj[prop] = readRoot(n)
        },
      }),
    )
  })
  return h
}

// connect(obj, prop) on a lens of a family over every row (data 5, D3):
// at the root obj[prop] is the value get() gives, set at once and in each
// commit of the node; at a partition, its value, set at once and in each
// commit that changes a row of it (a partition's reader); at a row and
// below, a path link.
function pairsProp(on        , self         , obj                         , prop        , opts          )       {
  const n = rootOf(on).node
  const steps = pathOf(on)
  const set = ()       => {
    obj[prop] = readOn2(on)
  }
  if (steps.length === 1) return partLink(n, String(steps[0]), self, set, opts)
  if (steps.length > 1)
    return pathLink2(on, n, String(steps[0]), String(steps[1]), below(steps), (v) => {
      obj[prop] = v
    }, opts)
  n.assertUsable()
  const core = new Core(self, null)
  const h = new Link(core)
  if (!begin(core, opts.signal)) return h
  attachLink(core, n, () => {
    set()
    return unowned(() => n.connect({ wantsOrder: false, origin: null, apply: set }))
  })
  return h
}

// sink(obj): the object form, as the handle's (L7: it stays sink(obj) until
// part 1's open point on it is answered). sink(fn) is connect(fn) now.
function sinkVerb(on        , args           )                     {
  const s = args[0]   
                                                                                                                                                               
               
  if (typeof s === 'function') throw new Error('data: sink(fn) is connect(fn) on the lens — fn(value, c), called at once and in each commit')
  if (on[UP] !== null) throw new Error('data: sink() attaches to a view, not a child path')
  if (typeof s?.apply !== 'function') throw new Error('data: sink() takes { apply(batch), wantsOrder?, origin?, init? }')
  const n = (on[KEY]        ).node
  if (n.kind === 'scalar') throw new Error('data: sink() attaches to collection views — follow a scalar with connect(fn)')
  if (n.domain?.pair !== undefined) throw oneKeyARow('sink(obj)')
  n.assertUsable()
  return attachSettled(n.runtime, () => {
    const e = outward(n)
    if (s.init) s.init(e.snapshot(), e.currentOrder() ?? undefined)
    return e.connect({ wantsOrder: s.wantsOrder === true, origin: s.origin ?? null, apply: (b     ) => s.apply(b) })
  })
}

// ── the lens at two levels (data 5, D3) ──────────────────────────────────────
//
// The root lens of a node of a family of rows in two levels over every row
// (a source made with { rows: 'grouped' }, or a view over all of its rows) has a
// handler of its own, so a lens of one level runs no new check: its first
// step is a partition, its second a row, and below that a path in the row
// (STATUS.md, "fero's slice 4, part 2: sources in two levels", item 1's
// table). A partition's operators and collection links are made over the
// partition's node (GroupedSource.partNode), whose root lens is a lens of
// one level whose keys are the partition's row keys. Every key that goes out
// is a row's text with its partition beside it, in pair order
// (kernel/textkeys.ts); the joined key inside never leaves.

function isPairs(n               )          {
  return n.domain?.pair !== undefined && n.inPart === null
}

function rootWrite2(name        )        {
  if (name === 'patch' || name === 'insert')
    return new Error(
      `data: ${name}() on the root of a source of rows in two levels — patch a partition's rows: d.at(p).patch([[r, row], …]), or set one: d.at(p, r).set(row)`,
    )
  const w = name === 'set' ? 'set(rows)' : `${name}()`
  const r = name === 'set' ? 'set(row)' : `${name}()`
  return new Error(
    `data: ${name}() on the root of a source of rows in two levels — a write goes to a partition, d.at(p).${w}, or to a row, d.at(p, r).${r}`,
  )
}

// the path below the row: steps past the partition and the row, frozen
function below(steps       )       {
  return steps.length <= 2 ? EMPTY_PATH : (Object.freeze(steps.slice(2))                   )
}

// the key inside of a pair on node n of the family, or -1
function pairKey(n               , p        , r        )              {
  return (n.domain .pair            ).keyOf(p, r)
}

// every row of n's partition p, in its order (an ordered view's) or pair
// order: [key inside, row]
function partRows(n               , p        )                      {
  readable(n)
  const out                      = []
  if (n instanceof GroupedSource) {
    const ks = n.keysOf(p)
    if (ks === undefined) return out
    const keys = [...ks]            
    keys.sort()
    for (let i = 0; i < keys.length; i++) out.push([keys[i], n.get(keys[i])])
    return out
  }
  if (n instanceof BackedSource) {
    // one pass over the partition (fero's call 6, form 3), in row order
    const ts                                           = []
    n.eachIn(p, true, (num, row) => ts.push({ t: n.textOf(num), k: num, row }))
    ts.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
    for (let i = 0; i < ts.length; i++) out.push([ts[i].k, ts[i].row])
    return out
  }
  const pair = n.domain .pair            
  const order = n.currentOrder()
  if (order !== null) {
    const snap = n.snapshot()
    for (let i = 0; i < order.length; i++) if (pair.partOf(order[i]) === p) out.push([order[i], snap.get(order[i])])
    return out
  }
  n.each((k, row) => {
    if (pair.partOf(k) === p) out.push([k, row])
  })
  out.sort((a, b) => (pair.orderOf(a[0]) < pair.orderOf(b[0]) ? -1 : pair.orderOf(a[0]) > pair.orderOf(b[0]) ? 1 : 0))
  return out
}

function readOn2(on        )          {
  const n = rootOf(on).node
  const steps = pathOf(on)
  if (steps.length === 0) {
    if (n.currentOrder() !== null) {
      const v = materializeOut(n)             
      for (let i = 0; i < v.length; i++) handOut(v[i])
      return v
    }
    const v = materializeOut(n)                                           
    for (const p in v) for (const r in v[p]) handOut(v[p][r])
    return v
  }
  const p = String(steps[0])
  if (steps.length === 1) {
    const rows = partRows(n, p)
    if (rows.length === 0) return undefined
    const dom = n.domain             
    const o                          = {}
    for (let i = 0; i < rows.length; i++) setOwn(o, dom.textOf(rows[i][0]), handOut(rows[i][1]))
    return o
  }
  let cur      = rowOf2(n, p, String(steps[1]))
  for (let i = 2; i < steps.length; i++) {
    const k = steps[i]
    if (cur == null || !holds(cur, k)) return undefined
    cur = cur[k]
  }
  return handOut(cur)
}

function rowOf2(n               , p        , r        )          {
  if (n instanceof GroupedSource) return n.rowOf(p, r)
  if (n instanceof BackedSource) return n.rowOfPair(p, r) // one find()
  readable(n)
  const k = pairKey(n, p, r)
  return k === -1 ? undefined : n.rowAt(k)
}

function atKeys2(on        , keys           )          {
  const n = keys.length
  for (let j = 0; j < n; j++) {
    const k = keys[j]
    if (typeof k === 'string') continue
    if (typeof k === 'number' && Number.isFinite(k)) keys[j] = String(k)
    else
      throw new Error(
        `data: at() takes keys as text or finite numbers (key ${j + 1} is ${k === null ? 'null' : typeof k === 'number' ? String(k) : typeof k === 'object' ? 'an object' : `a ${typeof k}`})`,
      )
  }
  if (n === 0) return new Proxy(on, HANDLER2)
  return new Proxy(link(on, n === 1 ? (keys[0]       ) : (keys         )), HANDLER2)
}

function writable2(n               , name        )                     {
  if (n instanceof BackedSource)
    throw new Error(`data: ${name}() on a backed source — its rows change only in its backing, and reach data through the backing's takes`)
  if (!(n instanceof GroupedSource))
    throw new Error('data: this view is a derived projection — write through its source (operator views are read-only)')
  return n
}

// first() and last() at the root (the first or last pair) or at a partition
// (its first or last row); the lens at '0' on none
function edgeLens2(on        , steps       , first         )          {
  const n = rootOf(on).node
  if (n.kind === 'scalar') throw new Error(`data: ${first ? 'first' : 'last'}() applies to collection views — a scalar view has no rows`)
  if (steps.length === 1) {
    const rows = partRows(n, String(steps[0]))
    const k = rows.length === 0 ? '0' : (n.domain             ).textOf(rows[first ? 0 : rows.length - 1][0])
    return new Proxy(link(on, k), HANDLER2)
  }
  let at                   = ['0', '0']
  const xs                     = []
  eachOut(n, (k, _row, p) => xs.push([p          , String(k)]))
  if (xs.length > 0) at = xs[first ? 0 : xs.length - 1]
  return new Proxy(link(on, at                    ), HANDLER2)
}

// a partition's node, for its operator or mirror: made if need be, dropped
// again if the call left nothing on it (a throw, a view ended as it was
// made). A link at a partition makes no node: it is a reader of the
// partition in its node's path index (partLink).
// A source of rows in two levels: a plain one, or a backed one (data 5, D3).
function famSource(n               )                                              {
  return n instanceof GroupedSource || (n instanceof BackedSource && n.pair !== undefined)
}

function onPart   (src                                        , p        , fn                          )    {
  const pn = src.partNode(p)
  try {
    return fn(pn)
  } finally {
    pn.childLeft()
  }
}

// ── a partition's links: readers in the node's path index ───────────────────
//
// A link at a partition of a node of the family over every row (the source,
// or a view of all of its rows: v.at(p)) is a reader of the partition in
// the node's path index (kernel/paths.ts connectPart), told its
// partition's deltas of each of the node's commits, one lookup a delta,
// when the node's readers and effects are told (clause 4, in attach
// order). Its first call holds the partition's rows now. On a node that
// is disposed or cut off it is called once, from the rows the node holds,
// and never again: no reader is filed.

// The partition's rows now, [key inside, row], in the node's order or pair
// order.
function partNow(n               , p        )                      {
  return partRows(n, p)
}

function partLink(n               , p        , value         , fn               , opts          )       {
  n.assertUsable()
  const core = new Core(value, null)
  const turns = fn === null ? (core.turns = new Turns(core, true)) : null
  const h = turns === null ? new Link(core) : new LoopLink(core, turns)
  if (!begin(core, opts.signal)) return h
  const call = fn ?? ((_v         , c         ) => turns .rows(c                   ))
  // on a node disposed or cut off, the rows it holds now, whatever is
  // written after (inside a batch too), as a view cut off as it is made
  const gone = n.disposed || n.held ? partNow(n, p) : null
  attachLink(core, n, () => {
    call(value, partFirstOf(n, p, gone ?? partNow(n, p)))
    if (core.ended || gone !== null || n.disposed || n.held) return NO_SUB
    return unowned(() =>
      connectPart(n, p, (at, born, slot               , index                ) => new PartLink(n, p, value, call, at, born, slot, index)),
    )
  })
  return h
}

class PartLink extends PartReader      {
           n               
           p        
           value         
           call        
  constructor(n               , p        , value         , call        , at        , born        , slot               , index                ) {
    super(null, at, born, slot, index)
    this.n = n
    this.p = p
    this.value = value
    this.call = call
  }
  tell(b                  , origin             )       {
    this.call(this.value, partCommitOf(this.n, this.p, b, origin, this.slot))
  }
}

function verb2(on        , name        , args           , self         )          {
  // a kept lens's write after its first: by the key and the path it kept
  if (name === 'set') {
    const sub = on[PSUB]
    if (sub !== undefined) {
      const src = writable2(rootOf(on).node, name)
      if (args.length !== 1)
        throw new Error(`data: set(v) takes one value (got ${args.length} arguments) — d.at(p).set(rows), d.at(p, r).set(row)`)
      src.write(on[PKEY]          , sub, args[0])
      return undefined
    }
  }
  const n = rootOf(on).node
  const steps = pathOf(on)
  const L = steps.length
  const p = L > 0 ? String(steps[0]) : ''
  switch (name) {
    case 'get':
      if (args.length > 0) return verb(on, name, args, self) // its refusal
      return readOn2(on)
    case 'at':
      return atKeys2(on, args)
    case 'set': {
      if (L === 0) {
        if (n instanceof MirrorNode) return moveMirror(n, args)
        if (n instanceof GroupedSource) throw rootWrite2('set')
      }
      const src = writable2(n, name)
      if (L === 0) throw rootWrite2('set')
      if (args.length !== 1)
        throw new Error(`data: set(v) takes one value (got ${args.length} arguments) — d.at(p).set(rows), d.at(p, r).set(row)`)
      if (L === 1) src.setPart(p, args[0])
      else {
        const key = joinPair(p, String(steps[1]))
        const sub = below(steps)
        on[PKEY] = key
        on[PSUB] = sub
        src.write(key, sub, args[0])
      }
      return undefined
    }
    case 'remove': {
      const src = writable2(n, name)
      if (L === 0) throw rootWrite2('remove')
      if (args.length > 0) throw new Error('data: remove() takes no argument — it removes the value at the lens: d.at(p, r).remove()')
      if (L === 1) src.removePart(p)
      else {
        const sub = below(steps)
        src.remove(joinPair(p, String(steps[1])), sub.length > 0 ? sub : undefined)
      }
      return undefined
    }
    case 'raf': {
      const src = writable2(n, name)
      if (L === 0) throw rootWrite2('raf')
      if (L === 1) return rafWriter((v         ) => src.setPart(p, v))
      const key = joinPair(p, String(steps[1]))
      const sub = below(steps)
      return rafWriter((v         ) => src.write(key, sub, v))
    }
    case 'patch': {
      const src = writable2(n, name)
      if (L === 0) throw rootWrite2('patch')
      if (L > 1) throw new Error("data: patch() applies to a partition — d.at(p).patch([[r, row], …])")
      src.patchPart(p, args[0])
      return undefined
    }
    case 'insert':
      if (L === 0) throw rootWrite2('insert')
      writable2(n, name)
      return (n                      ).insert()
    case 'ingest':
      if (L === 0 && n instanceof GroupedSource) return seamIngest(n, args[0]       , args[1]       )
      if (L === 0 && n instanceof BackedSource) return verb(on, name, args, self) // its refusal, as at one level
      throw new Error(`data: ingest() applies to a source root`)
    case 'promote':
      if (L === 0 && n instanceof GroupedSource) return undefined // made with its index
      if (L === 0 && n instanceof BackedSource) return verb(on, name, args, self) // its refusal, as at one level
      throw new Error(`data: promote() applies to a source root`)
    case 'update':
    case 'tap':
    case 'disconnect':
    case 'changes':
    case 'past':
      return verb(on, name, args, self) // their refusals, as at one level
    case 'sink':
      return verb(on, name, args, self) // sink(fn)'s words, and sink(obj)'s refusal
    case 'connect': {
      const a = args[0]
      const fnForm = args.length === 0 || typeof a === 'function' || (args.length === 1 && isPlainObject(a))
      if (!fnForm || (typeof a === 'function' && lensAt(a) !== null) || typeof args[1] === 'function')
        return connectVerb(on, lensFor(on, self), args) // its refusals and the forms not built yet
      if (args.length > 2) throw new Error('data: connect(fn, opts?) takes a function and its options')
      const fn = typeof a === 'function' ? (a          ) : null
      const opts = optsOf(typeof a === 'function' ? args[1] : a, false)
      if (L === 0) return connectFn(on, self, fn, opts)
      if (L === 1) return partLink(n, p, heldFor(on, self), fn, opts)
      return pathLink2(on, n, p, String(steps[1]), below(steps), fn, opts)
    }
    case 'snapshot': {
      let v         
      if (L === 0) {
        const m = new Map                              ()
        eachOut(n, (k, row, pp) => {
          let inner = m.get(pp          )
          if (inner === undefined) m.set(pp          , (inner = new Map()))
          inner.set(k, handOut(row))
        })
        v = m
      } else if (L === 1) {
        const m = new Map                 ()
        const dom = n.domain             
        for (const [k, row] of partRows(n, p)) m.set(dom.textOf(k), handOut(row))
        v = m
      } else v = readOn2(on)
      const o = args[0]                                           
      if (o != null && o.freeze === true && v instanceof Map) {
        if (L === 0) for (const inner of v.values()) Object.freeze(inner)
        Object.freeze(v)
      }
      return v
    }
    case 'each': {
      if (L > 1) return verb(on, name, args, self) // its refusal at a path
      const fn = args[0]
      if (typeof fn !== 'function' || lensAt(fn) !== null)
        throw new Error("data: each(fn) takes a function (key, row, partition) => … — it visits the rows, keys as text, each with its partition")
      const f = fn                                                
      if (L === 0) eachOut(n, (k, row, pp) => f(k, handOut(row), pp          ))
      else {
        const dom = n.domain             
        for (const [k, row] of partRows(n, p)) f(dom.textOf(k), handOut(row), p)
      }
      return undefined
    }
    case 'rowCount':
      if (L === 0) return rootNode(on, 'rowCount', true).rowCount()
      if (L === 1) return n instanceof GroupedSource ? n.partCount(p) : partRows(n, p).length
      return rootNode(on, 'rowCount', true) // its refusal at a path
    case 'first':
    case 'last':
      if (L > 1) return rootNode(on, name, true)
      return edgeLens2(on, steps, name === 'first')
    case 'mirror':
      if (L === 0) return lensOf(makeAll(() => makeMirror(n)))
      if (L === 1 && famSource(n)) return onPart(n, p, (pn) => lensOf(makeAll(() => makeMirror(pn))))
      return rootNode(on, 'mirror', false)
    case 'dispose':
      rootNode(on, 'dispose', false).dispose()
      return undefined
  }
  const def = RESERVED.has(name) ? registry.get(name) : undefined
  if (def !== undefined) {
    if (L === 0) return operatorCall(n, name, def, args)
    if (L === 1 && famSource(n)) return onPart(n, p, (pn) => operatorCall(pn, name, def, args))
    throw new Error(
      `data: ${name}() at ${L === 1 ? "a view's partition" : 'a row or below it'} — an operator runs on a source's or a view's root lens, or on a source's partition (${text(on)})`,
    )
  }
  return verb(on, name, args, self) // no such verb: its refusal
}

// A link at a row of the family or below it: a reader of the row's key
// inside, in the node's path index, its c keyed by the row's text with its
// partition beside.
function pathLink2(on        , n               , p        , r        , rest      , fn               , opts          )       {
  n.assertUsable()
  // the reader is filed under the pair joined: the key inside on a plain
  // family, and the text a numbered node files by (kernel/paths.ts)
  const key = joinPair(p, r)
  const core = new Core(undefined, null)
  const turns = fn === null ? (core.turns = new Turns(core, false)) : null
  const h = turns === null ? new Link(core) : new LoopLink(core, turns)
  if (!begin(core, opts.signal)) return h
  const entry = new PathLink(core, n, rest, fn)
  attachLink(core, n, () => {
    const v = readOn2(on)
    core.value = v
    if (entry.plain) entry.deep = handOutDeep(v, undefined, LOOKS_ATTACH)
    const ver = pairVersion(n, p, r)
    if (fn !== null) fn(v, new PathCommit(true, null, r, v, undefined, null, rest, ver, p))
    else turns .one(r, undefined, v, EMPTY_PATH, false, ver, p)
    return core.ended ? NO_SUB : unowned(() => connectKey(n, key, entry))
  })
  return h
}

const HANDLER2                       = {
  ...HANDLER,
  get(t, k) {
    if (typeof k === 'symbol') {
      if (k === VALUE) return readOn2(t)
      return (HANDLER.get                                          )(t, k)
    }
    switch (k) {
      case 'then':
      case 'toJSON':
      case 'constructor':
      case '$$typeof':
      case 'asymmetricMatch':
      case 'nodeType':
      case 'subscribe':
        return undefined
    }
    return new Proxy(link(t, k), HANDLER2)
  },
  apply(t, self, args) {
    const up = t[UP]
    if (up === null)
      throw new Error(`data: a root lens is not callable — call a verb on it (${text(t)}.get(), .at(p), .at(p, r), .filter(fn))`)
    const key = t[KEY]               
    if (typeof key !== 'object') return verb2(up, String(key), args, self)
    return verb2(key.length === 2 ? link(up, key[0]) : link(up, key.slice(0, -1)), String(key[key.length - 1]), args, undefined)
  },
}
