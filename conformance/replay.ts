// conformance/replay.ts — the replay sink.
//
// Folds a node's emitted batches into a fresh independent store and asserts,
// after every commit, that replay ≡ the node's materialized value — the
// table⟷change-stream duality as an executable law. The v2 C8 bug class
// (value right, stream wrong) dies on the commit that introduces it, and
// incremental fast paths become attemptable because a wrong delta fails
// replay immediately.

import type { CommitBatch, RowKey } from '../contract/delta.ts'

export class ReplayError extends Error {
  constructor(node: string, seq: number, msg: string) {
    super(`[replay] node=${node} seq=${seq}: ${msg}`)
    this.name = 'ReplayError'
  }
}

export class ReplaySink<T> {
  rows = new Map<RowKey, T>()
  order: RowKey[] | null = null
  scalar: unknown = undefined
  hasScalar = false
  readonly node: string
  constructor(node: string) {
    this.node = node
  }

  init(snapshot: ReadonlyMap<RowKey, T>, order?: readonly RowKey[]): void {
    this.rows = new Map(snapshot)
    this.order = order ? [...order] : null
  }

  initScalar(v: unknown): void {
    this.scalar = v
    this.hasScalar = true
  }

  apply(batch: CommitBatch<T>): void {
    for (const d of batch.rows) {
      switch (d.op) {
        case 'add':
          this.rows.set(d.key, d.row)
          break
        case 'update':
          this.rows.set(d.key, d.row)
          break
        case 'remove':
          this.rows.delete(d.key)
          break
      }
    }
    if (batch.order) {
      if (this.order === null) this.order = []
      for (const d of batch.order) {
        if (d.op === 'orderInsert') this.order.splice(d.index, 0, d.key)
        else if (d.op === 'orderRemove') this.order.splice(d.index, 1)
        else {
          this.order.splice(d.from!, 1)
          this.order.splice(d.index, 0, d.key)
        }
      }
    }
    if (batch.scalar) {
      this.scalar = batch.scalar.next
      this.hasScalar = true
    }
  }

  // Assert replayed state ≡ the node's actual materialized state, by the
  // oracle's equality (deepEq below: by kind, Object.is at the leaves).
  assertMatches(actualRows: ReadonlyMap<RowKey, T>, actualOrder?: readonly RowKey[], seq = -1): void {
    if (this.rows.size !== actualRows.size)
      throw new ReplayError(this.node, seq, `size: replay ${this.rows.size} != actual ${actualRows.size}`)
    for (const [k, v] of actualRows) {
      if (!this.rows.has(k)) throw new ReplayError(this.node, seq, `replay missing key ${String(k)}`)
      if (!deepEq(this.rows.get(k), v))
        throw new ReplayError(
          this.node, seq,
          `value mismatch at ${String(k)}: replay ${JSON.stringify(this.rows.get(k))} != actual ${JSON.stringify(v)}`,
        )
    }
    if (actualOrder) {
      const ro = this.order ?? []
      if (ro.length !== actualOrder.length || ro.some((k, i) => k !== actualOrder[i]))
        throw new ReplayError(
          this.node, seq,
          `order mismatch: replay [${ro.map(String).join(',')}] != actual [${actualOrder.map(String).join(',')}]`,
        )
    }
  }

  assertScalar(actual: unknown, seq = -1): void {
    if (!deepEq(this.scalar, actual))
      throw new ReplayError(this.node, seq, `scalar: replay ${String(this.scalar)} != actual ${String(actual)}`)
  }
}

// The oracle's equality: are two values the same to anyone who reads them?
//
// It is written apart from the code it checks. The 3-arg reduce's cut-off
// (ops/misc.ts) has a deep equality of its own, tuned to be fast; this one
// imports nothing from ops/ and is written the plain, slow way, so that a
// mistake in the cut-off cannot hide here too. It reads every key through
// its descriptor, so it never calls a getter a value holds, and an own
// "__proto__" key is read as a key. Beyond the keys it reads only the
// built-in parts of each kind: an array's length, a Map's entries, a Date's
// time, a RegExp's source and flags.
//
// What counts as the same, kind by kind:
// - Two primitives are the same by Object.is: NaN is NaN, and -0 is not 0.
// - Two objects must have the same prototype and be of the same kind (an
//   array, a typed array, a DataView, a Map, a Set, a Date, a RegExp, an
//   Error, an ArrayBuffer, a boxed primitive, or any other object). The kind
//   is told by Array.isArray, ArrayBuffer.isView and instanceof, which is
//   exact for plain data and for structured clones of it.
// - Every object, whatever its kind, must have the same own enumerable
//   string keys (Object.keys), in any order, with the same value at each.
//   So a missing key is not an undefined one, an own "__proto__" is a key
//   like any other, an array's items and its holes are its index keys (a
//   hole is a missing key, so it matches only a hole), and an array's named
//   keys (h.total = 3, h["01"], h["1e3"]) are compared too. Symbol keys are
//   not compared: structuredClone drops them, so no clone holds one.
// - Then each kind compares what Object.keys cannot see:
//   - an array its length (a trailing hole shows only there);
//   - a typed array its length (its items are its index keys; its offset
//     into its buffer and the bytes outside its view are not compared, as
//     util.isDeepStrictEqual does not compare them);
//   - a Map its entries and a Set its members, in any order (see below);
//   - a Date its time, by Object.is (two invalid Dates are the same);
//   - a Number, Boolean, BigInt, String or Symbol object its value, by
//     Object.is;
//   - a RegExp its source and flags (not its lastIndex: structuredClone sets
//     a clone's lastIndex to 0);
//   - an Error its name, its message and its cause, each an own property on
//     both sides or on neither (then both read the one their prototype
//     gives); not its stack, which says where it was made;
//   - an ArrayBuffer (or a SharedArrayBuffer) its length and bytes, and a
//     DataView its length and the bytes it views (not its offset);
//   - a WeakMap, a WeakSet, a WeakRef or a Promise keeps what it holds where
//     no one can read it, so two of them are the same only when they are one
//     object;
//   - any other object (a plain object, a class instance) has nothing more
//     than its keys. A host object that keeps state out of sight (a Blob) is
//     out of reach here: two with the same keys read as the same.
//
// A Map or a Set. A primitive key or member is looked up in the other side,
// where the Map or Set itself matches it (SameValueZero, which here is
// Object.is: a Map turns a -0 key into 0). Keys and members that are objects
// have no identity across two clones, so they are matched by this same
// equality: each entry of a whose key is an object is tried against each
// entry of b whose key is an object and not yet matched, in turn, and the
// first whose key and value are both the same is its match. Taking the first
// match is enough: "the same" is an equivalence (it is reflexive, symmetric
// and transitive), so if a one-to-one match exists, the first one found never
// blocks it. A try that fails leaves no trace (see the pairs below).
//
// Cycles, depth and the end. A clone can hold a cycle, and nested arrays
// thousands of levels deep. So the walk keeps no JavaScript stack of its own:
// each comparison is a generator that yields the pairs it needs compared and
// is given back each answer, and deepEq keeps the open generators on an
// array. However deep a value goes, the stack does not grow. And it keeps a
// set of the pairs (one object of a, one of b) whose comparison has begun.
// Meeting such a pair again counts as the same: it is either still being
// compared (a cycle), or it was compared and found the same, or the whole
// answer is already "not the same" (any difference makes every comparison
// above it say no at once). When a try at a Map or Set match fails, the
// pairs it added are taken out again, so a failed try never vouches for a
// later one.
//
// Why that is right: when deepEq says "the same", every pair left in the set
// was compared in full, and each of its parts is either an equal primitive or
// a pair in the set (a Map's or a Set's parts through a one-to-one match). So
// the two values read the same on every path, through any cycle. When it
// says "not the same", it has found two primitives, two kinds or two key sets
// that differ along a path from the top, or a Map or a Set with no one-to-one
// match. Against util.isDeepStrictEqual (which this file cannot import: the
// site runs it in a browser), on data with no cycle, it agrees on the pairs
// tested (8000 random plain pairs and 8000 richer ones, and the reviews'
// edge cases), and parts from it in these places. On clones too: a float
// typed array (a Float16Array, a Float32Array or a Float64Array) that holds
// NaNs of two bit patterns is the same here, since it compares items by
// Object.is, where node compares their bytes in strict mode. On data that is not a clone, also: it does not
// compare symbol keys, a RegExp's lastIndex, or an AggregateError's errors
// (which are not an own enumerable key); two WeakRefs to one object differ
// here (a WeakRef matches only itself), where node says the same; and a host
// object whose state is not an own key, such as a URL, is the same here
// whatever it holds, where node looks inside it. On a cycle it goes by
// paths, as said above: a ring of one node equals a ring of two equal nodes,
// since every path through them reads the same, where util.isDeepStrictEqual
// says they differ.
//
// Why it ends: a comparison adds its pair to the set when it begins, and
// that pair stays there while it is open (a failed try takes out only the
// pairs of comparisons that have ended). So the open comparisons are all
// different pairs, and there are finitely many pairs (objects of a times
// objects of b); each comparison asks a finite number of questions. So the
// walk ends, though a Map whose many object keys are alike can make it slow.
// It is an oracle: slow is fine.
export function deepEq(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!isObject(a) || !isObject(b)) return false
  const pairs = new Pairs()
  const open: Compare[] = [compare(a, b, pairs)]
  let answer = false
  while (open.length > 0) {
    const step = open[open.length - 1].next(answer)
    if (step.done) {
      open.pop()
      answer = step.value
    } else open.push(compare(step.value[0], step.value[1], pairs))
  }
  return answer
}

// A comparison: it yields a pair of objects to compare and is given back
// whether they are the same.
type Compare = Generator<[object, object], boolean, boolean>

// The pairs whose comparison has begun, and the order they were added in, so
// that a failed try can take its own pairs out again.
class Pairs {
  by = new Map<object, Set<object>>()
  added: [object, object][] = []
  has(a: object, b: object): boolean {
    return this.by.get(a)?.has(b) === true
  }
  add(a: object, b: object): void {
    let s = this.by.get(a)
    if (s === undefined) this.by.set(a, (s = new Set()))
    s.add(b)
    this.added.push([a, b])
  }
  mark(): number {
    return this.added.length
  }
  undo(mark: number): void {
    while (this.added.length > mark) {
      const [a, b] = this.added.pop()!
      this.by.get(a)!.delete(b)
    }
  }
}

const isObject = (x: unknown): x is object => typeof x === 'object' && x !== null

// Two objects, a of one value and b of the other.
function* compare(a: object, b: object, pairs: Pairs): Compare {
  if (pairs.has(a, b)) return true
  pairs.add(a, b)
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
  const kind = kindOf(a)
  if (kind !== kindOf(b)) return false
  if (!(yield* sameKeys(a, b))) return false
  switch (kind) {
    case 'array':
      return (a as unknown[]).length === (b as unknown[]).length
    case 'typed':
      return (a as Uint8Array).length === (b as Uint8Array).length
    case 'map':
      return yield* sameMaps(a as Map<unknown, unknown>, b as Map<unknown, unknown>, pairs)
    case 'set':
      return yield* sameSets(a as Set<unknown>, b as Set<unknown>, pairs)
    case 'date':
      return Object.is(Date.prototype.getTime.call(a), Date.prototype.getTime.call(b))
    case 'boxed': {
      const valueOf = (Object.getPrototypeOf(a) as { valueOf(): unknown }).valueOf
      return Object.is(valueOf.call(a), valueOf.call(b))
    }
    case 'regexp':
      return (a as RegExp).source === (b as RegExp).source && (a as RegExp).flags === (b as RegExp).flags
    case 'error':
      return yield* sameErrors(a, b)
    case 'buffer':
      return sameBytes(new Uint8Array(a as ArrayBuffer), new Uint8Array(b as ArrayBuffer))
    case 'dataview': {
      const x = a as DataView
      const y = b as DataView
      return sameBytes(new Uint8Array(x.buffer, x.byteOffset, x.byteLength), new Uint8Array(y.buffer, y.byteOffset, y.byteLength))
    }
    case 'opaque':
      return false
    default:
      return true
  }
}

function kindOf(x: object): string {
  if (Array.isArray(x)) return 'array'
  if (ArrayBuffer.isView(x)) return x instanceof DataView ? 'dataview' : 'typed'
  if (x instanceof Map) return 'map'
  if (x instanceof Set) return 'set'
  if (x instanceof Date) return 'date'
  if (x instanceof RegExp) return 'regexp'
  if (x instanceof Error) return 'error'
  if (x instanceof ArrayBuffer) return 'buffer'
  if (typeof SharedArrayBuffer === 'function' && x instanceof SharedArrayBuffer) return 'buffer'
  if (x instanceof Number || x instanceof String || x instanceof Boolean || x instanceof BigInt || x instanceof Symbol)
    return 'boxed'
  if (x instanceof WeakMap || x instanceof WeakSet || x instanceof Promise) return 'opaque'
  if (typeof WeakRef === 'function' && x instanceof WeakRef) return 'opaque'
  return 'object'
}

// Two values: the same primitive, or two objects the walk compares.
function* same(x: unknown, y: unknown): Compare {
  if (Object.is(x, y)) return true
  if (!isObject(x) || !isObject(y)) return false
  return yield [x, y]
}

// Two own properties, by their descriptors: two values, or the same getter
// and setter (no clone holds an accessor).
function* sameProperty(da: PropertyDescriptor, db: PropertyDescriptor): Compare {
  if ('value' in da) return 'value' in db && (yield* same(da.value, db.value))
  return !('value' in db) && da.get === db.get && da.set === db.set
}

// The same own enumerable string keys, in any order, with the same value at
// each.
function* sameKeys(a: object, b: object): Compare {
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  for (const k of ka) if (!Object.prototype.propertyIsEnumerable.call(b, k)) return false
  for (const k of ka) {
    const da = Object.getOwnPropertyDescriptor(a, k)!
    const db = Object.getOwnPropertyDescriptor(b, k)!
    // Most values are equal primitives: those need no generator.
    if ('value' in da && 'value' in db && Object.is(da.value, db.value)) continue
    if (!(yield* sameProperty(da, db))) return false
  }
  return true
}

function* sameMaps(a: Map<unknown, unknown>, b: Map<unknown, unknown>, pairs: Pairs): Compare {
  if (a.size !== b.size) return false
  const restA: [object, unknown][] = []
  const restB: [object, unknown][] = []
  for (const [k, v] of a) {
    if (isObject(k)) restA.push([k, v])
    else if (!b.has(k)) return false
    else if (!Object.is(v, b.get(k)) && !(yield* same(v, b.get(k)))) return false
  }
  for (const [k, v] of b) if (isObject(k)) restB.push([k, v])
  if (restA.length !== restB.length) return false
  const taken = restB.map(() => false)
  for (const [k, v] of restA) {
    let found = false
    for (let j = 0; j < restB.length && !found; j++) {
      if (taken[j]) continue
      const mark = pairs.mark()
      if ((yield* same(k, restB[j][0])) && (yield* same(v, restB[j][1]))) found = taken[j] = true
      else pairs.undo(mark)
    }
    if (!found) return false
  }
  return true
}

function* sameSets(a: Set<unknown>, b: Set<unknown>, pairs: Pairs): Compare {
  if (a.size !== b.size) return false
  const restA: object[] = []
  const restB: object[] = []
  for (const x of a) {
    if (isObject(x)) restA.push(x)
    else if (!b.has(x)) return false
  }
  for (const y of b) if (isObject(y)) restB.push(y)
  if (restA.length !== restB.length) return false
  const taken = restB.map(() => false)
  for (const x of restA) {
    let found = false
    for (let j = 0; j < restB.length && !found; j++) {
      if (taken[j]) continue
      const mark = pairs.mark()
      if (yield* same(x, restB[j])) found = taken[j] = true
      else pairs.undo(mark)
    }
    if (!found) return false
  }
  return true
}

// An Error's name, message and cause: each an own property on both sides, or
// on neither (then both read it from the one prototype they share).
function* sameErrors(a: object, b: object): Compare {
  for (const k of ['name', 'message', 'cause']) {
    const da = Object.getOwnPropertyDescriptor(a, k)
    const db = Object.getOwnPropertyDescriptor(b, k)
    if (da === undefined || db === undefined) {
      if (da !== db) return false
    } else if (!(yield* sameProperty(da, db))) return false
  }
  return true
}

function sameBytes(x: Uint8Array, y: Uint8Array): boolean {
  if (x.length !== y.length) return false
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  return true
}
