// seam/backed.ts — a backed source: a source whose rows live in a backing
// (data 5, BACKING.md; step 1, fero's data-backing.1 and .6).
//
// BackedSource is a new kind of node beside SourceNode. It keeps NO rows:
//
// - Every read goes to the backing (seam/backing.ts) and makes a new value
//   from the row's bytes (seam/value.ts): a read by key is one find() and
//   one decode; each, snapshot and [value] are one pass(). Every object and
//   array made is frozen; two reads of an unchanged row give two objects,
//   equal by version (versionOf), never by identity. Nothing keeps a memo.
// - Every change comes from a take, told through the Teller the backing got
//   at bind(): begin opens a runtime batch, each notice adds to the batch
//   being built, end commits it. One take is one commit (B2).
// - Writes throw: the rows change only in the backing.
//
// Inside, step 1 keys rows by their TEXT key, as a plain source does. Row
// numbers are used only to talk to the backing: a notice's number becomes
// its text key through keyOf(), kept in a small array by number. (Step 2
// keys rows by number inside and turns keys into text at the edge.)
//
// Step 1 calls listen(true, null) once, at bind, and never again: data
// always listens, to the whole row. (Step 3 makes listening exact.) So
// every take after bind must bring full notices: a notice without bytes,
// or a row's first notice without the row before, breaks a promise and
// throws, naming it (B4). The take that turns listening on comes as
// read-again items (B5): data reads each named row as it is now. Each
// notice's flags, lengths and offsets are checked before anything of it is
// kept (B3): bits 6 and 7 are 0, bit 4 is refused while data asks for
// whole rows, and a row's bytes are at least one byte inside the take's.
//
// A take's change records follow data's own merge rules for two changes
// to one row in one commit (SourceNode.applyAdd/applyRemove/recordUpdate):
// add then update is an add; add then remove leaves nothing; update then
// remove is a remove with the first row before; remove then add is an
// update with the first row before. Every update is whole-row (path []),
// since a notice does not say which field changed (SCHEDULE clause 8 allows
// it). An update whose row before and row after are the same value by
// Object.is (a primitive set back to what it was) makes no delta, as
// clause 8 asks; an object read from bytes is never Object.is another, so
// a whole-row update of an object row is always a delta. A notice with
// bit 3 (the record left the row as it was) makes no delta.
//
// A change record makes its row and row before from the take's bytes the
// first time an operator or sink reads them, then keeps them, so every
// listener of the commit shares one value. Reading one after the take's
// end() throws, loudly: the backing may reuse the bytes.

import { DataNode } from '../kernel/node.ts'
import type { Runtime } from '../kernel/runtime.ts'
import type { CommitBatch, OriginToken, Path, RowDelta, RowKey } from '../contract/delta.ts'
import { decodeValue } from './value.ts'
import type { RowBacking, RowNumber, RowRead, Teller } from './backing.ts'
import { BEFORE, SAME, FIELDS, OUT } from './backing.ts'

const EMPTY_PATH: Path = Object.freeze([]) as unknown as Path
const NO_BYTES = new Uint8Array(0)
const UNSET: unknown = Symbol('unset')

class ReadSlot implements RowRead {
  num = -1 as RowNumber
  key = ''
  ver = NaN
  buf: Uint8Array = NO_BYTES
  at = 0
  len = 0
}

// One take, while it is told. `open` turns false at end(): change records
// refuse reads from then on.
class Take {
  open = true
  readonly bytes: Uint8Array
  readonly dead: boolean // the source was disposed: the take is ignored
  constructor(bytes: Uint8Array, dead: boolean) {
    this.bytes = bytes
    this.dead = dead
  }
}

function broken(promise: string, what: string): Error {
  return new Error(`data: the backing broke ${promise} (BACKING.md section 3): ${what}`)
}

function refused(verb: string): Error {
  return new Error(
    `data: ${verb}() on a backed source — its rows change only in its backing, and reach data through the backing's takes`,
  )
}

// One row's change in a take: its batch entry, and the take's state for
// that row (is it there now; the row before, from its first notice).
class BackedChange {
  op: 'add' | 'update' | 'remove' | null = null // null: no delta (yet)
  readonly key: string
  readonly path: Path = EMPTY_PATH // whole-row: a notice does not say which field changed
  live = false
  again = false
  // the row after the last record: bytes at [ra, ra + rl) of rb; null: none
  rb: Uint8Array | null = null
  ra = 0
  rl = 0
  // the row before the take (the first notice's row before): null: none
  pb: Uint8Array | null = null
  pa = 0
  pl = 0
  private r: unknown = UNSET
  private p: unknown = UNSET
  private readonly take: Take

  constructor(key: string, take: Take) {
    this.key = key
    this.take = take
  }

  get row(): unknown {
    if (!this.take.open) throw stale(this.key, 'row')
    if (this.r === UNSET) this.r = this.op === 'remove' || this.rb === null ? undefined : decodeValue(this.rb, this.ra, this.rl)
    return this.r
  }

  get prev(): unknown {
    if (!this.take.open) throw stale(this.key, 'prev')
    if (this.p === UNSET) this.p = this.op === 'add' || this.pb === null ? undefined : decodeValue(this.pb, this.pa, this.pl)
    return this.p
  }

  toJSON(): object {
    return this.op === 'add'
      ? { op: this.op, key: this.key, row: this.row }
      : this.op === 'remove'
        ? { op: this.op, key: this.key, prev: this.prev }
        : { op: this.op, key: this.key, row: this.row, prev: this.prev, path: this.path }
  }
}

function stale(key: string, what: string): Error {
  return new Error(
    `data: a backed source's change record (key ${JSON.stringify(key)}) was read for its ${what} after its take ended — the backing may reuse the bytes; read rows while the commit runs`,
  )
}

// Is the value at a the same as the one at b by Object.is? Only a null,
// undefined, boolean, number or text can be: an object, array or bytes read
// from bytes is a new value each time. The bytes are canonical, so two
// equal texts or ints have equal bytes; a float is compared as a number
// (two NaNs may differ in bits).
function sameByValue(a: Uint8Array | null, ai: number, al: number, b: Uint8Array | null, bi: number, bl: number): boolean {
  if (a === null || b === null || al !== bl || al === 0) return false
  const t = a[ai]
  if (t !== b[bi] || t >= 8) return false
  if (t === 6) return Object.is(decodeValue(a, ai, al), decodeValue(b, bi, bl))
  for (let i = 1; i < al; i++) if (a[ai + i] !== b[bi + i]) return false
  return true
}

// Is [at, at + len) a row's bytes inside a take of `size` bytes? A value is
// never zero bytes (SHAPES 4 starts each with a tag byte), and offsets are
// whole numbers (B3).
function inside(at: number, len: number, size: number): boolean {
  return Number.isInteger(at) && Number.isInteger(len) && at >= 0 && len >= 1 && at + len <= size
}

// A row before: length 0 is "no row" (pat -1, not given, or any offset in
// the take); otherwise a row's bytes inside the take (B3, B4).
function beforeInside(pat: number, plen: number, size: number): boolean {
  if (plen === 0) return pat === -1 || (Number.isInteger(pat) && pat >= 0 && pat <= size)
  return inside(pat, plen, size)
}

// The Teller the backing gets at bind(): each call lands on the source.
class BackedTeller implements Teller {
  private readonly src: BackedSource<any>
  constructor(src: BackedSource<any>) {
    this.src = src
  }
  begin(bytes: Uint8Array): void {
    this.src.takeBegin(bytes)
  }
  notice(flags: number, num: RowNumber, ver: number, at: number, len: number, pat: number, plen: number): void {
    this.src.takeNotice(flags, num, ver, at, len, pat, plen)
  }
  again(num: RowNumber, pat: number, plen: number): void {
    this.src.takeAgain(num, pat, plen)
  }
  end(): void {
    this.src.takeEnd()
  }
}

export class BackedSource<T = unknown> extends DataNode<T> {
  declare readonly backing: RowBacking
  declare inDirty: boolean // the runtime's dirty-list flag (Runtime.written)
  declare rr: ReadSlot // reused by find() and read(): the bytes are read before the next call
  declare keys: (string | undefined)[] // the text key of each row number seen
  declare take: Take | null
  declare changes: Map<string, BackedChange> // the take's rows, by text key
  declare fields: readonly string[] | null // the fields data asked for at listen(); null: whole rows

  constructor(runtime: Runtime, backing: RowBacking, name = 'backed') {
    super(runtime, 'source', name, [])
    this.backing = backing
    this.inDirty = false
    this.rr = new ReadSlot()
    this.keys = []
    this.take = null
    this.changes = new Map()
    this.fields = null
    backing.bind(new BackedTeller(this))
    backing.listen(true, this.fields) // step 1: always listening, to the whole row
  }

  // ── reads: each one goes to the backing and makes a new value ─────────────

  // A row by text key: one find(), one value made. Keys are text: any other
  // key is not a row here (as a plain object source misses a number key).
  get(key: RowKey): T | undefined {
    if (typeof key !== 'string') return undefined
    const r = this.rr
    r.key = key // find() leaves the key it is given: never a stale one
    if (!this.backing.find(key, r)) return undefined
    return decodeValue(r.buf, r.at, r.len) as T
  }

  rowAt(key: RowKey): T | undefined {
    return this.get(key)
  }

  hasRow(key: RowKey): boolean {
    return typeof key === 'string' && this.backing.numOf(key) !== -1
  }

  // The row's version, from the backing; undefined when the row is not
  // there or has none (NaN).
  versionOf(key: RowKey): number | undefined {
    if (typeof key !== 'string') return undefined
    const r = this.rr
    r.key = key
    if (!this.backing.find(key, r)) return undefined
    const v = r.ver
    return v === v ? v : undefined
  }

  rowCount(): number {
    return this.backing.size()
  }

  // One pass, a new frozen row per visit, in the backing's order (a backed
  // source has no order to give: BACKING.md section 5 item 6).
  each(fn: (key: RowKey, row: T) => void): void {
    const r = new ReadSlot() // its own: fn may read rows by key while the pass runs
    this.backing.pass(r, () => fn(r.key, decodeValue(r.buf, r.at, r.len) as T))
  }

  snapshot(): Map<RowKey, T> {
    const m = new Map<RowKey, T>()
    this.each((k, row) => m.set(k, row))
    return m
  }

  // The smallest (first) or largest text key, compared in UTF-16 code units
  // as JavaScript's < does: a backed source has no arrival order to give,
  // and its row numbers' order must not leave data (BACKING.md section 5
  // item 5). One pass; no row is made.
  edgeKey(first: boolean): string | undefined {
    let best: string | undefined
    const r = new ReadSlot()
    this.backing.pass(r, () => {
      const k = r.key
      if (best === undefined || (first ? k < best : k > best)) best = k
    })
    return best
  }

  // ── writes: refused (BACKING.md section 8) ────────────────────────────────

  write(): never {
    throw refused('write')
  }
  remove(): never {
    throw refused('remove')
  }
  insert(): never {
    throw refused('insert')
  }
  move(): never {
    throw refused('move')
  }
  promote(): never {
    throw refused('promote')
  }

  // ── the take, as the Teller tells it ──────────────────────────────────────

  takeBegin(bytes: Uint8Array): void {
    const open = this.take
    if (open !== null) {
      this.abort(open) // so the runtime is not left mid-batch
      throw broken('B2', 'begin() came while the take before had not ended')
    }
    if (!(bytes instanceof Uint8Array)) throw broken('B2', 'begin() takes the take\'s bytes, a Uint8Array')
    if (this.disposed) {
      this.take = new Take(bytes, true)
      return
    }
    try {
      this.runtime.openBatch()
    } catch (e) {
      throw broken('B2', `a take was told from inside a data call (a batch or an effect): ${(e as Error).message}`)
    }
    this.take = new Take(bytes, false)
  }

  takeNotice(flags: number, num: RowNumber, ver: number, at: number, len: number, pat: number, plen: number): void {
    const take = this.take
    if (take === null) throw broken('B2', 'a notice came outside a take (no begin())')
    if (take.dead) return
    try {
      this.notice(take, flags, num, at, len, pat, plen)
    } catch (e) {
      this.abort(take)
      throw e
    }
  }

  takeAgain(num: RowNumber, pat: number, plen: number): void {
    const take = this.take
    if (take === null) throw broken('B2', 'a read-again item came outside a take (no begin())')
    if (take.dead) return
    try {
      this.readAgain(take, num, pat, plen)
    } catch (e) {
      this.abort(take)
      throw e
    }
  }

  takeEnd(): void {
    const take = this.take
    if (take === null) throw broken('B2', 'end() came outside a take (no begin())')
    if (take.dead) {
      this.take = null
      take.open = false
      return
    }
    let dirty = false
    for (const c of this.changes.values()) {
      if (c.op !== null) {
        dirty = true
        break
      }
    }
    try {
      if (dirty) this.runtime.written(this as any) // the runtime's dirty list takes any node with inDirty + settle
      this.runtime.closeBatch() // the commit runs here: operators and sinks read the change records
    } finally {
      take.open = false
      this.take = null
      this.changes.clear()
    }
  }

  // A broken promise ends the take: nothing of it is committed, and the
  // runtime's batch is closed so later commits still run.
  private abort(take: Take): void {
    take.open = false
    this.take = null
    this.changes.clear()
    if (!take.dead) this.runtime.closeBatch()
  }

  private keyFor(num: RowNumber, fresh: boolean): string {
    let k = this.keys[num]
    // a row that was not there drops its number's entry first, so a place
    // given to another key can never show the old key (BACKING.md section 5)
    if (k === undefined || fresh) {
      k = this.backing.keyOf(num)
      if (typeof k !== 'string') throw broken('B6', `row number ${num} has no key (keyOf gave ${String(k)})`)
      this.keys[num] = k
    }
    return k
  }

  private notice(take: Take, flags: number, num: RowNumber, at: number, len: number, pat: number, plen: number): void {
    const bytes = take.bytes
    // B3, checked before anything of the notice is kept: the flags, and
    // every length and offset (a row's bytes are at least one byte, and
    // inside the take's bytes)
    if (flags !== (flags & 0x3f))
      throw broken('B3', `a notice's flags are ${String(flags)}: bits 6 and 7 are 0, and nothing above them is set`)
    if ((flags & FIELDS) !== 0 && this.fields === null)
      throw broken('B3', 'a notice has flag bit 4 (only the listeners\' fields) while data asked for whole rows')
    if (at !== -1 && !inside(at, len, bytes.length))
      throw broken('B3', `a notice's row is at [${String(at)}, +${String(len)}): it must be at least one byte, inside the take's ${bytes.length} bytes (at -1: no bytes)`)
    if (!beforeInside(pat, plen, bytes.length))
      throw broken('B3', `a notice's row before is at [${String(pat)}, +${String(plen)}): it must be no row (length 0) or at least one byte inside the take's ${bytes.length} bytes (at -1: not given)`)
    const before = (flags & BEFORE) !== 0
    const key = this.keyFor(num, before && plen === 0)
    let c = this.changes.get(key)
    if (c === undefined) {
      // B4: while data listens, a row's first notice in a take carries the
      // row as data was last told it; length 0 is "no row before"
      if (!before) throw broken('B4', `row ${JSON.stringify(key)}'s first notice in a take came without the row before (flag bit 2)`)
      c = new BackedChange(key, take)
      if (plen > 0) {
        c.live = true
        c.pb = bytes
        c.pa = pat
        c.pl = plen
      }
      this.changes.set(key, c)
    } else if (c.again) {
      throw broken('B5', `row ${JSON.stringify(key)} came both as a read-again item and as a notice in one take`)
    }
    if ((flags & SAME) !== 0) {
      if (!c.live) throw broken('B3', `row ${JSON.stringify(key)}: a notice says a record left the row as it was, but the row is not there`)
      return
    }
    if ((flags & OUT) !== 0) {
      if (!c.live)
        throw broken('B3', `row ${JSON.stringify(key)}: a notice says a record took the row out, but the row is not there (a remove of nothing makes no notice)`)
      c.live = false
      c.rb = null
      c.op = c.op === 'add' ? null : 'remove' // add then remove: nothing; else a remove with the first row before
      return
    }
    // the row is there after the record: its bytes must come while data listens
    if (at === -1) throw broken('B4', `row ${JSON.stringify(key)}: a notice came without the row's bytes while data listens`)
    c.rb = bytes
    c.ra = at
    c.rl = len
    if (!c.live) {
      c.live = true
      c.op = c.op === 'remove' ? 'update' : 'add' // remove then add: an update with the first row before
    } else if (c.op !== 'add') {
      c.op = 'update' // add then update stays an add
    }
    if (c.op === 'update' && sameByValue(c.pb, c.pa, c.pl, c.rb, c.ra, c.rl)) c.op = null // clause 8: no phantom
  }

  private readAgain(take: Take, num: RowNumber, pat: number, plen: number): void {
    const bytes = take.bytes
    if (!beforeInside(pat, plen, bytes.length))
      throw broken('B3', `a read-again item's row before is at [${String(pat)}, +${String(plen)}): it must be no row (length 0) or at least one byte inside the take's ${bytes.length} bytes`)
    const r = this.rr
    const now = this.backing.read(num, r) // the row as it is now, as of this take
    let key: string
    if (now) {
      key = r.key
      this.keys[num] = key
    } else key = this.keyFor(num, false)
    if (this.changes.has(key)) throw broken('B5', `row ${JSON.stringify(key)} came more than once in a take that reads again`)
    const c = new BackedChange(key, take)
    c.again = true
    if (plen > 0) {
      c.pb = bytes
      c.pa = pat
      c.pl = plen
    }
    c.live = now
    if (now) {
      // the read's buffer is the backing's to reuse: copy the row into a
      // plain Uint8Array of its own (a Node Buffer's slice() is a view)
      const own = new Uint8Array(r.len)
      own.set(r.buf.subarray(r.at, r.at + r.len))
      c.rb = own
      c.ra = 0
      c.rl = r.len
      c.op = plen > 0 ? 'update' : 'add'
      if (c.op === 'update' && sameByValue(c.pb, c.pa, c.pl, c.rb, 0, c.rl)) c.op = null
    } else {
      c.op = plen > 0 ? 'remove' : null
    }
    this.changes.set(key, c)
  }

  // ── the commit ─────────────────────────────────────────────────────────────

  settle(seq: number, origin: OriginToken): CommitBatch<T> | null {
    let rows: BackedChange[] | null = null
    for (const c of this.changes.values()) if (c.op !== null) (rows ??= []).push(c)
    if (rows === null) return null
    return { seq, origin, rows: rows as unknown as RowDelta<T>[], order: undefined, scalar: undefined }
  }
}
