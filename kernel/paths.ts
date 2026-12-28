// kernel/paths.ts — path subscriptions found by key (data 5, fero's
// data-paths.1, D1; STATUS.md, "fero's slice 4, part 2").
//
// A path subscription (a connect on a child of a source, at any depth below
// the row) reads one row. Each was its own effect on its source and walked
// every row of every commit's batch for its key, so K readers cost K times
// each batch. Here a node's readers are filed by key in one index
// (DataNode.paths, null until its first reader, null again after its last;
// the node's dispose drops it with its readers): a commit looks each row
// delta's key up once and tells only the readers of the keys it touched, so
// the cost of a write does not grow with the number of readers of other
// rows. connectKey is the one entry; it is not exported from the api.
//
// What a reader is told is what the old walk told (conformance/paths.test.ts
// keeps a copy of the old walk as its model):
// - When: at its node's place in the effect phase (clause 4), after every
//   view has settled, in attach order among the node's effects. Readers and
//   effects take their stamps from one counter (node.ts nextStamp) as they
//   attach, and the runtime tells a node's effects and the readers it found
//   merged by stamp (Runtime.withPaths, which commitOnce's effect phase
//   calls for a node with an index).
// - Who: a reader disposed (by itself, another reader or an effect) is told
//   nothing more, in that commit too; one made in the commit (its bornSeq;
//   clause 7's deferred attach among them) is told from the next; one with
//   an origin is not told its own commits (clause 6); one that throws is
//   isolated, its error one of the flush's (clause 4).
// - What: the one row delta of its key in the batch (delta.ts: at most one
//   a key), as the node made it.
//
// A numbered node (a backed source, BACKING.md section 5) keys its rows by
// row numbers inside, and a reader names a text key. A key's slot is filed
// under the number numOfText gives as its first reader attaches (one numOf()
// of the backing a new key), or waits by its text while the key has no row.
// In a commit a hit is checked against the key cache (textOf, filled at the
// take's end for every delta, so no backing call): the number must still
// name the slot's key, else the slot waits again. That check is a guard
// only: it cannot fire while the backing keeps B6 and the source listens
// (a key keeps its number within a take, and the remove that frees a number
// is always told, since a reader makes the source listen), so it would
// catch only a remove the index missed. A miss, while some slot
// waits, reads textOf and looks among the waiting: an add that brings a key
// with no row files it under its number. A remove sends the slot back to
// waiting, since the key may come back at another number (B6 keeps a key's
// number within a take; a place freed may go to another key in a later
// one). The source listens while it has a reader (seam/backed.ts relisten:
// a reader is a listener of the whole row), so every take tells it. No row
// number leaves data: the readers of a key are given one delta made with its
// text key and its rows made, shared by them, made before any attach or
// effect of the commit runs (the runtime's early pass, where translateEarly
// runs), so a fault in its bytes breaks the source before any sink of its
// family is told. A row no reader is told of is not made.

import type { CommitBatch, OriginToken, RowDelta, RowKey } from '../contract/delta.ts'
import type { DataNode, RowDomain, SubscriptionHandle } from './node.ts'
import { backedOf, nextStamp } from './node.ts'
import { currentScope } from './scope.ts'

// What a reader gives: its origin (clause 6: null, told every commit) and
// what it is told, the one delta of its key in a commit, with the commit's
// origin (data 5, D2: a lens's path link hands it on as c.origin).
export interface KeyEntry<T> {
  readonly origin: OriginToken | null
  apply(d: RowDelta<T>, origin: OriginToken): void
}

// One reader of one key, and its handle (connectKey gives the reader
// itself, so a reader is one object besides its entry). Its origin is kept
// on it, so choosing whom to tell reads this one object.
export class KeyReader<T> implements SubscriptionHandle {
  readonly entry: KeyEntry<T>
  readonly origin: OriginToken | null
  readonly at: number // its attach stamp: its place among the node's effects
  readonly bornSeq: number // the commit it was made in (Runtime.connectSeq)
  readonly slot: Slot<T>
  readonly index: PathIndex<T> // the index it was filed in
  dead = false
  next: KeyReader<T> | null = null // the next reader of its key
  constructor(entry: KeyEntry<T>, at: number, bornSeq: number, slot: Slot<T>, index: PathIndex<T>) {
    this.entry = entry
    this.origin = entry.origin
    this.at = at
    this.bornSeq = bornSeq
    this.slot = slot
    this.index = index
  }

  // told nothing more (PathIndex.leave)
  dispose(): void {
    this.index.leave(this)
  }
}

// The readers of one key, in the order they attached: a list through each
// reader's next, so a key with one reader is one object to reach.
class Slot<T> {
  // the key inside: a plain node's own key, a numbered node's row number
  // (-1 while the key has no row)
  key: RowKey
  readonly text: string // a numbered node's text key ('' on a plain node)
  first: KeyReader<T> | null = null
  last: KeyReader<T> | null = null
  constructor(key: RowKey, text: string) {
    this.key = key
    this.text = text
  }
}

export class PathIndex<T> {
  readonly node: DataNode<T>
  readonly dom: RowDomain | null
  private readonly byKey = new Map<RowKey, Slot<T>>()
  // a numbered node's: every slot by its text key, and the slots of keys
  // with no row, by text
  private readonly byText: Map<string, Slot<T>> | null
  private readonly waiting: Map<string, Slot<T>> | null
  private size = 0 // readers
  // A filter in front of byKey (speed only; never decides who is told): a
  // bit for each key filed, by a cheap hash of the key (keyBit). Most row
  // deltas name a key no reader holds, and a miss in a big Map costs cache
  // misses on a big heap (STATUS.md, D1's readings); a clear bit answers
  // from a small array instead. A bit is never cleared when its key's slot
  // goes (another key may share it): stale bits only send a lookup to the
  // Map. The filter is made again, with 32 bits a key, when the stale bits
  // outnumber the keys, or when the keys pass one in 16 bits.
  private bits = new Int32Array(32) // 1,024 bits
  private mask = 1023
  private filed = 0 // keys filed under a bit now
  private stale = 0 // bits set for keys no longer filed (at most)
  // The work its commits did, counted (perf/m6-paths.ts's count line, which
  // must bite on the index itself whatever the clock says): the Map
  // lookups the filter let through (byKey, and a numbered node's waiting
  // keys) and the readers visited in the slots found.
  lookups = 0
  visited = 0
  // The commit in flight: the readers to tell and the delta each is given,
  // in stamp order, made once for the batch (collect) and let go of when
  // they are told (done). An index dropped while its readers are told (its
  // node disposed by one of them) gives up these lists for new ones, and
  // the runtime tells on from the ones it holds (each reader checked dead).
  told: KeyReader<T>[] = []
  deltas: RowDelta<T>[] = []
  private for: CommitBatch<T> | null = null

  constructor(node: DataNode<T>) {
    this.node = node
    // a plain family of rows in two levels files its joined keys as they are
    // (data 5, D3): only a numbered node's keys are row numbers
    this.dom = node.numbered ? node.domain : null
    this.byText = this.dom === null ? null : new Map()
    this.waiting = this.dom === null ? null : new Map()
  }

  // Its readers, and the keys they hold (slots filed), for the tests.
  get readers(): number {
    return this.size
  }
  get slots(): number {
    return (this.byText ?? this.byKey).size
  }

  // ── readers coming and going ───────────────────────────────────────────────

  // The slot of a key a reader names, or undefined.
  slotOf(key: RowKey): Slot<T> | undefined {
    return this.byText === null ? this.byKey.get(key) : this.byText.get(String(key))
  }

  // A slot for a key with no reader yet: num is a numbered node's row
  // number for it (-1: no row), else the key itself.
  file(key: RowKey, num: RowKey | -1): Slot<T> {
    if (this.byText === null) {
      const s = new Slot<T>(key, '')
      this.put(key, s)
      return s
    }
    const s = new Slot<T>(num, String(key))
    this.byText.set(s.text, s)
    if (num === -1) this.waiting!.set(s.text, s)
    else {
      const was = this.byKey.get(num)
      if (was !== undefined) this.wait(was) // its key left the number unseen
      this.put(num, s)
    }
    return s
  }

  add(r: KeyReader<T>): void {
    const s = r.slot
    if (s.last === null) s.first = r
    else s.last.next = r
    s.last = r
    this.size++
  }

  // A reader's dispose: it is told nothing more (dead is checked again as
  // its turn comes, in this commit too). The last reader of a key takes its
  // slot out; the last reader of the node drops the index.
  leave(r: KeyReader<T>): void {
    if (r.dead) return
    r.dead = true
    if (this.node.paths !== this) return // dropped with its node
    const s = r.slot
    let prev: KeyReader<T> | null = null
    let x = s.first
    while (x !== null && x !== r) {
      prev = x
      x = x.next
    }
    if (x !== null) {
      // out of its key's list (its own next is kept: nothing walks from it)
      if (prev === null) s.first = r.next
      else prev.next = r.next
      if (s.last === r) s.last = prev
    }
    if (s.first === null) this.unfile(s)
    if (--this.size > 0) return
    this.node.paths = null
    this.drop()
    backedOf(this.node)?.effectsMoved() // data 5: a backed source's listener left
  }

  // The node's dispose: every reader is told nothing more.
  dropAll(): void {
    const all = this.byText !== null ? this.byText : this.byKey
    for (const s of all.values()) for (let r = s.first; r !== null; r = r.next) r.dead = true
    this.size = 0
    this.drop()
  }

  private drop(): void {
    this.byKey.clear()
    this.filed = 0
    this.stale = 0
    this.byText?.clear()
    this.waiting?.clear()
    this.told = []
    this.deltas = []
    this.for = null
  }

  private unfile(s: Slot<T>): void {
    if (this.byText === null) {
      this.take(s)
      return
    }
    this.byText.delete(s.text)
    if (s.key === -1) this.waiting!.delete(s.text)
    else this.take(s)
  }

  // byKey's changes, with the filter's (above): a slot filed under a key,
  // a slot taken off its key.
  private put(key: RowKey, s: Slot<T>): void {
    this.byKey.set(key, s)
    if (++this.filed * 16 > this.mask + 1) this.refilter()
    else {
      const b = keyBit(key) & this.mask
      this.bits[b >>> 5] |= 1 << (b & 31)
    }
  }

  private take(s: Slot<T>): void {
    if (this.byKey.get(s.key) !== s) return
    this.byKey.delete(s.key)
    this.filed--
    if (++this.stale > this.filed + 64) this.refilter()
  }

  // Made again from the keys filed, at 32 bits a key (1,024 at least).
  private refilter(): void {
    let size = 1024
    while (size < this.filed * 32) size *= 2
    const bits = new Int32Array(size >>> 5)
    const mask = size - 1
    for (const k of this.byKey.keys()) {
      const b = keyBit(k) & mask
      bits[b >>> 5] |= 1 << (b & 31)
    }
    this.bits = bits
    this.mask = mask
    this.stale = 0
  }

  // A numbered node's slot whose key has no row now: off its number, back
  // to waiting by its text.
  private wait(s: Slot<T>): void {
    if (s.key === -1) return
    this.take(s)
    s.key = -1
    this.waiting!.set(s.text, s)
  }

  // ── a commit ───────────────────────────────────────────────────────────────

  // The filter alone: false when no reader holds key (never false for a
  // key filed). The runtime asks it for a plain node's one-row batch with no
  // effect, the most common commit, before it calls withPaths at all.
  mayHold(key: RowKey): boolean {
    const b = keyBit(key) & this.mask
    return (this.bits[b >>> 5] & (1 << (b & 31))) !== 0
  }

  // The readers batch b tells, and the delta each is given, into told and
  // deltas (stamp order); their count. Made once for a batch: a numbered
  // node's in the runtime's early pass, before any attach or effect, and
  // then read again at its turn (for: a plain node's is made at its turn
  // only, so it keeps no note of the batch).
  collect(b: CommitBatch<T>, seq: number): number {
    if (this.for === b) return this.told.length
    const told = this.told
    const deltas = this.deltas
    if (told.length > 0) {
      told.length = 0
      deltas.length = 0
    }
    const rows = b.rows
    const origin = b.origin
    let hits = 0
    if (this.byText === null) {
      const byKey = this.byKey
      const bits = this.bits
      const mask = this.mask
      let looks = 0
      for (let i = 0; i < rows.length; i++) {
        const d = rows[i]
        const b = keyBit(d.key) & mask
        if ((bits[b >>> 5] & (1 << (b & 31))) === 0) continue // no reader holds it
        looks++
        const s = byKey.get(d.key)
        if (s !== undefined && this.pick(s, d, seq, origin, false)) hits++
      }
      this.lookups += looks
    } else hits = this.numbered(rows, seq, origin)
    if (hits > 1) this.inStampOrder()
    if (this.byText !== null) this.for = b
    return told.length
  }

  // A numbered node's rows against its slots (above): a hit checked against
  // the key cache, a waiting key filed by the add that brings it, a remove's
  // slot back to waiting.
  private numbered(rows: readonly RowDelta<T>[], seq: number, origin: OriginToken): number {
    const dom = this.dom!
    const byKey = this.byKey
    const waiting = this.waiting!
    let hits = 0
    for (let i = 0; i < rows.length; i++) {
      const d = rows[i]
      const b = keyBit(d.key) & this.mask
      let s: Slot<T> | undefined = undefined
      if ((this.bits[b >>> 5] & (1 << (b & 31))) !== 0) {
        this.lookups++
        s = byKey.get(d.key)
      }
      // a guard only (above): under B6, with every remove told, a hit's
      // number still names its key
      if (s !== undefined && dom.textOf(d.key) !== s.text) {
        this.wait(s)
        s = undefined
      }
      if (s === undefined) {
        if (waiting.size === 0 || d.op === 'remove') continue
        const t = dom.textOf(d.key)
        this.lookups++
        s = waiting.get(t)
        if (s === undefined) continue
        waiting.delete(t)
        s.key = d.key
        this.put(d.key, s)
      }
      if (d.op === 'remove') this.wait(s)
      if (this.pick(s, d, seq, origin, true)) hits++
    }
    return hits
  }

  // The readers of slot s that delta d tells, onto told; true if any. A
  // numbered node's readers share one delta made with the text key, made
  // only if one is told.
  private pick(s: Slot<T>, d: RowDelta<T>, seq: number, origin: OriginToken, text: boolean): boolean {
    let given: RowDelta<T> | null = null
    let seen = 0
    for (let r = s.first; r !== null; r = r.next) {
      seen++
      if (r.dead || r.bornSeq === seq) continue
      const o = r.origin
      if (o !== null && o === origin) continue // echo suppression (clause 6)
      if (given === null) given = text ? textDelta(d, s.text) : d
      this.told.push(r)
      this.deltas.push(given)
    }
    this.visited += seen
    return given !== null
  }

  // Readers of more than one key: by stamp (stable, so a reader's deltas
  // keep their order). A few (the usual case: a commit of a few rows) by an
  // insertion sort in place over the two lists, which makes nothing; more
  // by an index sort, so a big batch is not quadratic.
  private inStampOrder(): void {
    const told = this.told
    const deltas = this.deltas
    const n = told.length
    if (n <= 32) {
      for (let i = 1; i < n; i++) {
        const r = told[i]
        const at = r.at
        if (told[i - 1].at <= at) continue
        const d = deltas[i]
        let j = i - 1
        while (j >= 0 && told[j].at > at) {
          told[j + 1] = told[j]
          deltas[j + 1] = deltas[j]
          j--
        }
        told[j + 1] = r
        deltas[j + 1] = d
      }
      return
    }
    const ix = new Array<number>(n)
    for (let i = 0; i < n; i++) ix[i] = i
    ix.sort((a, b) => told[a].at - told[b].at || a - b)
    const t = told.slice()
    const d = deltas.slice()
    for (let i = 0; i < n; i++) {
      told[i] = t[ix[i]]
      deltas[i] = d[ix[i]]
    }
  }

  // The commit's readers are told: let go of them and their deltas.
  done(): void {
    if (this.told.length > 0) {
      this.told.length = 0
      this.deltas.length = 0
    }
    if (this.for !== null) this.for = null
  }
}

// The filter's hash of a key: an int key's own bits, mixed; a text key's
// length and up to seven of its characters (its last four, its first two,
// its middle one), so it costs the same for any length. Two keys may share
// a bit: the Map decides.
function keyBit(k: RowKey): number {
  if (typeof k === 'number') return Math.imul(k | 0, 0x9e3779b1) >>> 7
  if (typeof k !== 'string') return 0
  const n = k.length
  let h = Math.imul(n, 0x9e3779b1)
  if (n > 0) {
    h = Math.imul(h ^ k.charCodeAt(n - 1), 0x01000193)
    if (n > 1) h = Math.imul(h ^ k.charCodeAt(n - 2), 0x01000193)
    if (n > 2) h = Math.imul(h ^ k.charCodeAt(n - 3), 0x01000193)
    if (n > 3) h = Math.imul(h ^ k.charCodeAt(n - 4), 0x01000193)
    if (n > 4) h = Math.imul(h ^ k.charCodeAt(0), 0x01000193)
    if (n > 5) h = Math.imul(h ^ k.charCodeAt(1), 0x01000193)
    if (n > 6) h = Math.imul(h ^ k.charCodeAt(n >>> 1), 0x01000193)
  }
  return (h ^ (h >>> 15)) >>> 0
}

// A numbered node's delta as its readers are given it: the text key, and
// its rows made (a backed source's change record makes them from the take's
// bytes as they are read), as the translator gives a sink (textkeys.ts).
function textDelta<T>(d: RowDelta<T>, key: string): RowDelta<T> {
  return d.op === 'add'
    ? { op: 'add', key, row: d.row }
    : d.op === 'remove'
      ? { op: 'remove', key, prev: d.prev }
      : d.deleted === true
        ? { op: 'update', key, row: d.row, prev: d.prev, path: d.path, deleted: true }
        : { op: 'update', key, row: d.row, prev: d.prev, path: d.path }
}

// A path reader of node n's row at key: a plain node's own key, a numbered
// node's text key. Told, from the next commit (or this one, made outside
// one), the one delta of its key in each commit of n, as above. Throws as
// connect does on a node that cannot be built on (a broken backed source).
// The handle is owned by the scope it is made in, as connect's is. A raw
// call with a NaN key finds the row the Store holds at NaN: both Maps
// compare keys by SameValueZero (get() never makes such a key: it gives
// text, or a whole number for an array-born source).
export function connectKey<T>(n: DataNode<T>, key: RowKey, entry: KeyEntry<T>): SubscriptionHandle {
  n.assertUsable()
  let idx = n.paths
  const made = idx === null
  let slot = idx === null ? undefined : idx.slotOf(key)
  // a numbered node's new key: its row number now, before anything is made
  // (the backing's numOf() may throw)
  const num = slot === undefined && n.domain !== null && n.numbered ? n.domain.numOfText(String(key)) : key
  if (idx === null) idx = n.paths = new PathIndex<T>(n)
  if (slot === undefined) slot = idx.file(key, num)
  const r = new KeyReader<T>(entry, nextStamp(), n.runtime.connectSeq(), slot, idx)
  idx.add(r)
  currentScope()?.add(r)
  // data 5: a backed source's first listener of this kind came (unless a
  // scope that had ended disposed it just above)
  if (made && !r.dead) backedOf(n)?.effectsMoved()
  return r
}
