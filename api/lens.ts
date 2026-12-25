// api/lens.ts — the lens (data 5, D2; fero's data-lens.1 and its LENS 2.1),
// beside today's handle. Not exported from any entry: the switch (B6) makes
// $(), backed(), handleFor() and the operators give lenses. Until then the
// tests and perf/m7-lens.ts make one with lensOf(node).
//
// What a lens is (STATUS.md, "fero's slice 4, part 2: the lens, decided
// before the code", item 2):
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
//   at(). Symbols are not steps: [node], the inspector and
//   Symbol.toPrimitive are data's own, every other symbol reads undefined.
// - typeof is 'function'; String(d) and console.log(d) print
//   `[data <op>#<id> .<path>]`, as today's handle prints.
// - get() reads the value at the lens now, as today's [value] does, and
//   holds nothing; any argument throws (a get(k) slip is loud).
// - Writes: set(v), remove() and raf() at a path below a source's root,
//   each the write today's handle makes; insert, patch, ingest and promote
//   on a source's root. On a backed source every write throws.
// - Operators on a root lens (a source's or a view's) make the view as
//   today's handle does and give the view's root lens; the dedup cache is
//   the node's (DataNode.lensViews), so two lenses of one node share it. At
//   a path an operator throws. A path lens given as an operator's argument
//   is a reactive argument (ops/reactive.ts tells it by data's private
//   symbol, LENS).
//
// Not built here, since an open question of the owner's decides them (the
// frame's L2, L3, L7 and L11, and B3's read verbs): [value], snapshot(),
// each(), rowCount(), first(), last(), mirror() and a mirror's move,
// dispose(), the traps that read rows (in, Object.keys, spread),
// assignment and delete, set(k, v), connect(), sink(), disconnect(). A
// call of one throws, naming that it is not a verb of the lens yet; the
// traps and assignment fall to the Proxy's target (the step's own
// function), so they change nothing of data.

import '../ops/rowops.ts'
import '../ops/aggregate.ts'
import '../ops/between.ts'
import '../ops/setops.ts'
import '../ops/bucket.ts'
import '../ops/ordered.ts'
import '../ops/misc.ts'
import '../ops/quantile.ts'

import { registry, type OpDef } from '../ops/registry.ts'
import { installReactive } from '../ops/reactive.ts'
import { DataNode, SourceNode, LENS, lensAt, handOut, makeAll, type LensAt } from '../kernel/node.ts'
import { keyIn, materializeOut, readable } from '../kernel/textkeys.ts'
import type { Path, RowKey } from '../contract/delta.ts'
import { RESERVED } from '../contract/index.ts'
import { materialize } from '../compat/v2-records.ts'
import { raf as rafWriter } from '../render/index.ts'
import { ingest as seamIngest } from '../seam/index.ts'
import { BackedSource } from '../seam/backed.ts'

installReactive() // as api/index.ts does: reactive value-slot arguments (idempotent)

const NODE = Symbol.for('data.v4.node')
// Node's inspector reads this off a Proxy's target (it does not run the
// traps) and calls it with the lens as `this` (util.inspect.custom)
const INSPECT = Symbol.for('nodejs.util.inspect.custom')
const EMPTY_PATH: Path = Object.freeze([]) as unknown as Path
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
const TARGET = Symbol('data.lens.target') // a lens's target, for inspectLens
type Key = string | number
interface Target {
  (): void
  [UP]: Target | null
  [KEY]: Key | Key[] | Root
  [SUB]?: Path
  [INSPECT]: unknown
}

// A root lens's node and its source: a $() or backed() source's own node,
// or null on a view's lens.
class Root {
  readonly node: DataNode<any>
  readonly source: SourceNode<any> | BackedSource<any> | null
  constructor(node: DataNode<any>) {
    this.node = node
    this.source = node instanceof SourceNode || node instanceof BackedSource ? node : null
  }
}

function noop(): void {}

function link(up: Target | null, key: Key | Key[] | Root): Target {
  const t = noop.bind(null) as unknown as Target
  t[INSPECT] = inspectLens
  t[UP] = up
  t[KEY] = key
  return t
}

// The root lens of a node: a $() or backed() source's, or a view's.
export function lensOf(n: DataNode<any>): any {
  if (!(n instanceof DataNode)) throw new Error('data: lensOf() takes a node')
  return new Proxy(link(null, new Root(n)), HANDLER)
}

function rootOf(t: Target): Root {
  let cur = t
  for (let up = cur[UP]; up !== null; up = cur[UP]) cur = up
  return cur[KEY] as Root
}

// A key at the source's first level: on an array-born source a key of
// digits is its minted whole number, as today's handle takes it
// (coerceKey; read off `ordered`, so no order is made real).
function rowKey(root: Root, k: string): Key {
  const src = root.source
  return src !== null && (src as SourceNode<any>).ordered === true && DIGITS.test(k) ? Number(k) : k
}

// The path from the root, the row key first (made for the cold uses: a
// text, lensAt, a long write).
function pathOf(t: Target): Key[] {
  const steps: (Key | Key[])[] = []
  for (let cur = t, up = cur[UP]; up !== null; cur = up, up = cur[UP]) steps.push(cur[KEY] as Key | Key[])
  const p: Key[] = []
  for (let i = steps.length - 1; i >= 0; i--) {
    const k = steps[i]
    if (typeof k === 'object') for (let j = 0; j < k.length; j++) p.push(k[j])
    else p.push(k)
  }
  return p
}

// What lensAt(x) gives (kernel/node.ts): made when asked, so the lens keeps
// nothing of it.
class At implements LensAt {
  readonly node: DataNode<any>
  readonly source: SourceNode<any> | BackedSource<any> | null
  readonly path: Path
  readonly #t: Target
  constructor(t: Target) {
    const root = rootOf(t)
    this.node = root.node
    this.source = root.source
    this.path = pathOf(t)
    this.#t = t
  }

  // the value at the lens now (get()'s, and the read of every module that
  // meets a lens: render's bindings, a reactive argument)
  read(): unknown {
    return readOn(this.#t)
  }
}

function text(t: Target): string {
  const n = rootOf(t).node
  const p = pathOf(t)
  return `[data ${n.opName}#${n.id}${p.length > 0 ? ' .' + p.join('.') : ''}]`
}

// this: the lens (a Proxy), as ToPrimitive and Node's inspector call it
function inspectLens(this: any): string {
  return text(this[TARGET] as Target)
}

const HANDLER: ProxyHandler<Target> = {
  get(t, k) {
    if (typeof k === 'symbol') {
      if (k === NODE) return rootOf(t).node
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
    return new Proxy(link(t, t[UP] === null ? rowKey(t[KEY] as Root, k) : k), HANDLER)
  },
  apply(t, _this, args) {
    const up = t[UP]
    if (up === null)
      throw new Error(`data: a root lens is not callable — call a verb on it (${text(t)}.get(), .at(k), .filter(fn))`)
    const key = t[KEY] as Key | Key[]
    if (typeof key !== 'object') return verb(up, String(key), args)
    // a lens at() made with two keys or more: its last key is the verb, on
    // the lens at the keys before it
    return verb(key.length === 2 ? link(up, key[0]) : link(up, key.slice(0, -1)), String(key[key.length - 1]), args)
  },
}

// ── verbs ─────────────────────────────────────────────────────────────────────

// on: the target of the lens the verb runs on.
function verb(on: Target, name: string, args: unknown[]): unknown {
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
      return rafWriter((v: unknown) => src.write(key, sub, v))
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
    case 'sink':
    case 'disconnect':
    case 'snapshot':
    case 'each':
    case 'rowCount':
    case 'first':
    case 'last':
    case 'mirror':
    case 'dispose':
    case 'changes':
    case 'past':
      throw new Error(`data: ${name}() is not a verb of the lens yet (${text(on)})`)
  }
  // an operator: one of RESERVED's names (tap is gone, above)
  const def = RESERVED.has(name) ? registry.get(name) : undefined
  if (def !== undefined) {
    if (on[UP] !== null)
      throw new Error(
        `data: ${name}() at a path — an operator runs on a view's root lens (a source's or a view's), not at ${text(on)}; operators on a partition come with D3`,
      )
    return operatorCall((on[KEY] as Root).node, name, def, args)
  }
  throw new Error(`data: ${name}() — no verb or operator of that name on ${text(on)} (a name is a key until it is called: .${name} alone is the key ${JSON.stringify(name)})`)
}

function keyText(k: unknown): string {
  return typeof k === 'string' ? JSON.stringify(k) : typeof k === 'number' ? String(k) : 'k'
}

// at(...keys): the same address as the property steps, all keys at once.
// A number becomes its text (so d.at(1), d[1] and d['1'] are one address);
// any other key that is not text throws. With no key, a lens at the same
// address (over the same target: at() is no step).
function atKeys(on: Target, keys: unknown[]): unknown {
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
  if (on[UP] === null) keys[0] = rowKey(on[KEY] as Root, keys[0] as string)
  // keys is the call's own list, made for this call: the target keeps it
  return new Proxy(link(on, n === 1 ? (keys[0] as Key) : (keys as Key[])), HANDLER)
}

// ── reads ─────────────────────────────────────────────────────────────────────

// The value at a lens now, as today's handle's [value] reads it there
// (api/index.ts readAt and childRead): rows handed out (frozen) as they
// leave.
function readOn(on: Target): unknown {
  if (on[UP] === null) return readRoot((on[KEY] as Root).node)
  return handOut(leafOf(on, on))
}

function readRoot(n: DataNode<any>): unknown {
  if (n.kind === 'scalar') {
    // a scalar a backed source's fault spoiled is not read (BACKING.md section 4)
    if (n.spoiledBy !== null) n.spoiledBy.assertUsable()
    return (n as any).value()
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
  const rows = v as Record<string, unknown>
  for (const k in rows) handOut(rows[k])
  return v
}

// The value at a target below the root (leafAt's walk: undefined below a
// null or undefined). `at`: the lens read, for a scalar view's error.
function leafOf(t: Target, at: Target): unknown {
  const up = t[UP] as Target
  const key = t[KEY] as Key | Key[]
  let cur: any
  let i = 0
  if (typeof key !== 'object') {
    if (up[UP] === null) return rowIn(up[KEY] as Root, key, at)
    cur = leafOf(up, at)
    return cur == null ? undefined : cur[key]
  }
  if (up[UP] === null) {
    cur = rowIn(up[KEY] as Root, key[0], at)
    i = 1
  } else cur = leafOf(up, at)
  for (; i < key.length; i++) {
    if (cur == null) return undefined
    cur = cur[key[i]]
  }
  return cur
}

// A row of the root's node by its key.
function rowIn(root: Root, key: Key, at: Target): unknown {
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

function refusedOnBacked(name: string): Error {
  return new Error(
    `data: ${name}() on a backed source — its rows change only in its backing, and reach data through the backing's takes`,
  )
}

// A write at a path below a source's root: the source, as today's handle
// writes (writeTarget); the row key is firstKey(on), the path below the row
// subOf(on).
function writable(on: Target, name: string): SourceNode<any> {
  const src = rootOf(on).source
  // a backed source is its own key domain; a $() source has none
  if (src !== null && src.domain !== null) throw refusedOnBacked(name)
  if (src === null)
    throw new Error('data: this view is a derived projection — write through its source (operator views are read-only)')
  if (on[UP] === null)
    throw new Error(
      `data: ${name}() on a source's root — a write goes to a path below it: d.at(k).${name === 'set' ? 'set(row)' : name + '()'}, d.at(k, 'field').${name === 'set' ? 'set(v)' : name + '()'}`,
    )
  return src as SourceNode<any>
}

// the row key of a target below the root
function firstKey(t: Target): RowKey {
  let cur = t
  for (let up = cur[UP] as Target; up[UP] !== null; up = cur[UP] as Target) cur = up
  const k = cur[KEY] as Key | Key[]
  return (typeof k === 'object' ? k[0] : k) as RowKey
}

// The path below the row, frozen. One field below the row (d.k.n.set(v),
// the common write) is a path shared by every lens of that field name
// (fieldPath); a longer one is kept on the target once made.
function subOf(t: Target): Path {
  const up = t[UP] as Target
  const key = t[KEY] as Key | Key[]
  if (typeof key !== 'object') {
    const upKey = up[KEY]
    if (up[UP] === null) return EMPTY_PATH
    if ((up[UP] as Target)[UP] === null && typeof upKey !== 'object') return fieldPath(key)
  }
  const kept = t[SUB]
  if (kept !== undefined) return kept
  const p = pathOf(t)
  const sub = p.length === 1 ? EMPTY_PATH : (Object.freeze(p.slice(1)) as unknown as Path)
  t[SUB] = sub
  return sub
}

// One frozen path a field name, made once: the source keeps a write's path
// in its delta, so a new one a write was promoted with the delta. Past
// FIELD_PATHS_MAX names a path is made a write, kept by nothing here.
// The last name asked is checked first (a kept lens's writes ask one).
const FIELD_PATHS = new Map<Key, Path>()
const FIELD_PATHS_MAX = 1024
let lastField: Key | null = null
let lastFieldPath: Path = EMPTY_PATH
function fieldPath(k: Key): Path {
  if (k === lastField) return lastFieldPath
  let p = FIELD_PATHS.get(k)
  if (p === undefined) {
    p = Object.freeze([k]) as unknown as Path
    if (FIELD_PATHS.size < FIELD_PATHS_MAX) FIELD_PATHS.set(k, p)
  }
  lastField = k
  lastFieldPath = p
  return p
}

// insert, patch, ingest and promote: a source's root only, as today.
function rootWrite(on: Target, name: string, args: unknown[]): unknown {
  const root = rootOf(on)
  const n = root.node
  if (n instanceof BackedSource) throw refusedOnBacked(name)
  if (!(n instanceof SourceNode) || on[UP] !== null) throw new Error(`data: ${name}() applies to a source root`)
  switch (name) {
    case 'insert':
      return n.insert(args[0], args[1] as number | undefined)
    case 'promote':
      n.promote()
      return undefined
    case 'ingest':
      return seamIngest(n, args[0] as any, args[1] as any)
  }
  // patch: [key, row] pairs, checked before any write (today's handle's
  // rule: a flat [k1, v1, k2, v2] array would write garbage rows)
  const pairs = args[0] as readonly (readonly [string | number, unknown])[]
  for (const p of pairs)
    if (!Array.isArray(p) || p.length !== 2)
      throw new Error(
        "data: patch() takes [key, row] TUPLE pairs — patch([[k1, v1], [k2, v2]]); v2's flat [k1, v1, k2, v2] array form is gone",
      )
  n.runtime.batch(() => {
    for (const [k, v] of pairs) n.write(rowKey(root, String(k)) as RowKey, EMPTY_PATH, v)
  })
  return undefined
}

// ── operators ─────────────────────────────────────────────────────────────────

// On a root lens: the view as today's handle makes it (registry dispatch,
// dedup by the operator's dedupKey, makeAll), and its root lens. A root
// lens given as an argument is its node (a set operator's operand); a path
// lens stays a lens, a reactive argument (ops/reactive.ts).
function operatorCall(n: DataNode<any>, name: string, def: OpDef, rawArgs: unknown[]): unknown {
  // a broken backed source makes no view, not even a cached one
  n.assertUsable()
  const args = rawArgs.map((a) => {
    const l = lensAt(a)
    return l !== null && l.path.length === 0 ? l.node : a
  })
  // length(fn) routes to the histogram (v2's length(fn) contract); a path
  // lens is a function too, and is not the user's
  const fnArg = typeof args[0] === 'function' && lensAt(args[0]) === null
  const def2 = name === 'length' && fnArg ? registry.get('lengthBuckets')! : def
  const key = def2.dedupKey ? def2.dedupKey(...args) : null
  if (key !== null && n.lensViews !== null) {
    const hit = n.lensViews.get(key)
    if (hit !== undefined) {
      // a view disposed, or cut off below a disposed one (held), keeps the
      // state and the arguments of its last commit: made again
      if (hit.held) n.lensViews.delete(key)
      else return lensOf(hit)
    }
  }
  // a view whose making throws after it was linked leaves nothing behind
  const view = makeAll(() => def2.create(n, ...args))
  if (key !== null) (n.lensViews ??= new Map()).set(key, view)
  return lensOf(view)
}
