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
// Inside, rows are keyed by their ROW NUMBER (step 2, BACKING.md section
// 5): the take's batch, every view's state and every order over it. The
// source is its views' key domain (kernel/node.ts RowDomain): a row
// number's text key comes from a key cache, an array by number, read from
// the backing at most once per number (keyOf, or the key a pass or a read
// by number fills), and only for a row a take makes a delta for (at the
// take's end, so B6 is checked before the commit) or a read needs; a notice
// that brings a row that was not there drops the number's entry first, so a
// reused place never shows an old key. Keys
// leave data only as text keys: reads translate as they read, and every
// subscription goes through the node's translator (kernel/textkeys.ts). A
// read by text key is one find(); a text key coming in to a view becomes a
// number through numOf().
//
// Listening (step 3, BACKING.md section 6). The source listens while it
// has a child node, an effect or a path reader (kernel/paths.ts): the
// kernel tells it when one comes or goes (RowDomain.nodeCame, nodeLeft,
// effectsMoved, the last for the first path reader and the last), and it
// calls the backing's listen(true, fields) at the first, listen(false,
// null) at the last, and listen(true, fields) again when the fields change,
// each at once. The fields are the union of what its child nodes declare (a
// field aggregate over a field given as text: sum('price'), length() with
// none); one other child, or any effect or path reader, makes it the whole
// row (null). Nothing listens at bind. A broken source calls nothing more.
//
// What data asked before a take's begin decides the take (the backing
// switches at the next take). A take that began while data listened must
// bring full notices: a notice without bytes, or a row's first notice
// without the row before, breaks a promise and throws, naming it (B4); its
// read-again items (B5, or a window that overflowed) are read again, each
// row as it is now. A take that began while data did not listen is lean:
// each notice and item is checked (B3) and skipped, no row is made and
// nothing read, and at its end the key cache is dropped, since a place may
// have gone to another key unseen; it is dropped again when listening turns
// on, since a backing may tell such a window by begin and end alone, or not
// at all (B7). Each notice's flags, lengths and offsets
// are checked before anything of it is kept (B3): bits 6 and 7 are 0, bit 4
// is refused unless data asked for a list of fields, and a row's bytes are
// at least one byte inside the take's.
//
// Rows cut to the fields: while the source's fields are a list, a change
// record's row and row before are made with only those fields (decodeFields:
// an object row's own fields in the list; any other row whole), decided
// when the record is first read. Reads and first states stay whole.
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
// first time an operator or the translator reads them, then keeps them, so every
// listener of the commit shares one value; a make that fails keeps its
// fault, and every later read of the record throws that same error.
// Reading one after the take's end() throws, loudly: the backing may reuse
// the bytes. No public consumer meets a change record: the translator makes
// the rows it passes out.
//
// A broken promise (B2 to B6), or the shell's abort(), drops the take and
// breaks the source (BACKING.md section 4): from then on every read, take,
// view and sink made on it throws, naming the first fault. A begin from
// inside a data call, or while another backed source's take is open on the
// same runtime, is refused and breaks the source too: the backing's reads
// may already show the take that data refused. A call from inside the
// take's own commit leaves that commit to complete. Every backing call and
// every row made from bytes is the backing's promise too (section 3): a
// call that throws, a key that is not text or bytes the decoder refuses
// break the source where data meets them, and the error is thrown on,
// marked as the backing's (backingFault). In a commit (the take's, or
// another source's whose view reads this one) it never unwinds the commit
// (Runtime.sourceBroke): the flush names the fault once; no view of this
// source is settled further and no sink of its family is told any of the
// commit, and a view of it that had settled in that commit is not read; a
// view of another source that met it in its function leaves the row out
// (a filter, map or compare filter) or is stopped, its error the fault
// itself; everything else commits. end() then throws clause 4's
// AggregateError holding the fault. end() may also throw clause 4's
// AggregateError after a commit that completed with the source unbroken:
// a user function that threw as the take's commit settled (SCHEDULE
// clause 4, VERSION 5: a filter, map or compare filter leaves the row
// out, any other operator is stopped) or a sink that threw. A commit that
// does not complete does break it: one that unwinds, which only a throw
// from data's own commit code outside a view's settle can do (BACKING.md
// B2).

import { DataNode, PartNode, cutOff, backingFault, isBackingFault,                               } from '../kernel/node.js'
import { joinPair, partOfKey, rowOfKey } from '../kernel/pairkey.js'
import { runInScope } from '../kernel/scope.js'
                                                   
                                                                                            
import { decodeValue, decodeFields } from './value.js'
                                                                          
import { BEFORE, SAME, FIELDS, OUT } from './backing.js'

const EMPTY_PATH       = Object.freeze([])                   
const NO_BYTES = new Uint8Array(0)
const UNSET          = Symbol('unset')

class ReadSlot                    {
  num = -1             
  key = ''
  part = ''
  ver = NaN
  buf             = NO_BYTES
  at = 0
  len = 0
}

// One take, while it is told. `ending` turns true when end() starts its
// commit; `open` turns false when that commit is done: change records
// refuse reads from then on. `listened` and `cut`: what data asked before
// its begin (the backing switches at the next take).
class Take {
  open = true
  ending = false
           bytes            
           dead          // the source was disposed: the take is ignored
           src                   
           listened          // false: a lean take, skipped (B7)
           cut                           // the fields data asked for; null: whole rows
  constructor(bytes            , dead         , src                   ) {
    this.bytes = bytes
    this.dead = dead
    this.src = src
    this.listened = src.on
    this.cut = src.on ? src.fields : null
  }

  // A change record's row from bytes: cut to the source's fields while they
  // are a list (BACKING.md section 6), decided as the record is first read.
  // Bytes the decoder refuses break the source (badRow), wherever the
  // record is read: as a view settles, or as the translator reads it.
  make(b            , at        , len        )          {
    const f = this.src.fields
    try {
      return f === null ? decodeValue(b, at, len) : decodeFields(b, at, len, f)
    } catch (e) {
      throw this.src.badRow(e)
    }
  }
}

function broken(promise        , what        )        {
  return new Error(`data: the backing broke ${promise} (BACKING.md section 3): ${what}`)
}

function refused(verb        )        {
  return new Error(
    `data: ${verb}() on a backed source — its rows change only in its backing, and reach data through the backing's takes`,
  )
}

// One row's change in a take: its batch entry, and the take's state for
// that row (is it there now; the row before, from its first notice).
class BackedChange {
  op                                     = null // null: no delta (yet)
           key            // inside data a backed row is keyed by its number
           path       = EMPTY_PATH // whole-row: a notice does not say which field changed
  live = false
  again = false
  ver = NaN // the row's version after the take, as told; NaN: none
  // the row after the last record: bytes at [ra, ra + rl) of rb; null: none
  rb                    = null
  ra = 0
  rl = 0
  // the row before the take (the first notice's row before): null: none
  pb                    = null
  pa = 0
  pl = 0
          r          = UNSET
          p          = UNSET
  // the fault a make of this record's rows met (bytes the decoder refused,
  // which broke the source): every later read of the record throws that
  // same error, so the flush names it once (BACKING.md section 4)
          bad          = UNSET
                   take      

  constructor(key           , take      ) {
    this.key = key
    this.take = take
  }

  get row()          {
    if (!this.take.open) throw stale('row')
    if (this.r === UNSET) this.r = this.op === 'remove' || this.rb === null ? undefined : this.made(this.rb, this.ra, this.rl)
    return this.r
  }

  get prev()          {
    if (!this.take.open) throw stale('prev')
    if (this.p === UNSET) this.p = this.op === 'add' || this.pb === null ? undefined : this.made(this.pb, this.pa, this.pl)
    return this.p
  }

          made(b            , at        , len        )          {
    if (this.bad !== UNSET) throw this.bad
    try {
      return this.take.make(b, at, len)
    } catch (e) {
      this.bad = e
      throw e
    }
  }

  toJSON()         {
    return this.op === 'add'
      ? { op: this.op, key: this.key, row: this.row }
      : this.op === 'remove'
        ? { op: this.op, key: this.key, prev: this.prev }
        : { op: this.op, key: this.key, row: this.row, prev: this.prev, path: this.path }
  }
}

function stale(what        )        {
  return new Error(
    `data: a backed source's change record was read for its ${what} after its take ended — the backing may reuse the bytes; read rows while the commit runs`,
  )
}

// Is the value at a the same as the one at b by Object.is? Only a null,
// undefined, boolean, number or text can be: an object, array or bytes read
// from bytes is a new value each time. The bytes are canonical, so two
// equal texts or ints have equal bytes; a float is compared as a number
// (two NaNs may differ in bits).
function sameByValue(a                   , ai        , al        , b                   , bi        , bl        )          {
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
function inside(at        , len        , size        )          {
  return Number.isInteger(at) && Number.isInteger(len) && at >= 0 && len >= 1 && at + len <= size
}

// A row after a record: at -1 is "no bytes", and comes with length 0;
// otherwise a row's bytes inside the take (B3).
function rowInside(at        , len        , size        )          {
  return at === -1 ? len === 0 : inside(at, len, size)
}

// A row before: pat -1 is "not given", and comes with length 0, as at -1
// does; length 0 at an offset in the take is "no row"; otherwise a row's
// bytes inside the take (B3, B4).
function beforeInside(pat        , plen        , size        )          {
  if (pat === -1) return plen === 0
  if (plen === 0) return Number.isInteger(pat) && pat >= 0 && pat <= size
  return inside(pat, plen, size)
}

// Two field lists, each in order: the same? (null: the whole row)
function sameFields(a                          , b                          )          {
  if (a === null || b === null) return a === b
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

// The Teller the backing gets at bind(): each call lands on the source.
class BackedTeller                   {
                   src                   
  constructor(src                   ) {
    this.src = src
  }
  begin(bytes            )       {
    this.src.takeBegin(bytes)
  }
  notice(flags        , num           , ver        , at        , len        , pat        , plen        )       {
    this.src.takeNotice(flags, num, ver, at, len, pat, plen)
  }
  again(num           , pat        , plen        )       {
    this.src.takeAgain(num, pat, plen)
  }
  end()       {
    this.src.takeEnd()
  }
  abort(reason        )       {
    this.src.takeAbort(reason)
  }
}

// data 5, D3 (P6 (a)): the keys of a backed source of rows in two levels.
// Inside, a row is keyed by its number, as at one level; the key cache
// holds its row text and its partition's (each partition's text kept
// once). Pair order is the pair's texts joined (kernel/pairkey.ts), the
// partition's first; a partition is filed by its text.
class BackedPairs                     {
           src                   
  constructor(src                   ) {
    this.src = src
  }
  partOf(num        )         {
    return this.src.partText(num             )
  }
  orderOf(num        )         {
    return joinPair(this.src.partText(num             ), this.src.textOf(num))
  }
  keyOf(part        , row        )              {
    return this.src.numOfPair(part, row)
  }
  partIdOf(num        )         {
    return this.src.partText(num             )
  }
  partId(part        )         {
    return part
  }
}

// The calls a backing of rows in two levels gives (seam/backing.ts,
// RowBacking's two-level forms): a row by its pair, a number's partition, a pass
// over one partition.
                     
                                                        
                                                  
                                            
                                                            
 

export class BackedSource              extends DataNode                         {
                                      
                           // the runtime's dirty-list flag (Runtime.written)
                       // reused by find() and read(): the bytes are read before the next call
                                       // the key cache: the text key of each row number seen
                           
                                                // the take's rows, by row number
                      // what data last asked: listening (BACKING.md section 6)
                                           // what data last asked: the fields, in order; null: whole rows (or not listening)
                                                              // each child node, and the fields it reads (null: whole)
                              // the first fault: once set, the source is broken (BACKING.md section 4)
  // data 5, D3: rows in two levels (rows: 'grouped'): the family's keys, the
  // key cache's partition texts by number (each text kept once: texts),
  // and the partition nodes, by partition text (kernel/node.ts PartNode).
  // At one level pair is absent and the rest unused.
                                    
                                       
                                           
                                                    
                                     

  constructor(runtime         , backing            , name = 'backed', rows            ) {
    if (rows === 'grouped') {
      const b = backing                                      
      const lacks = ['find', 'numOf', 'partOf', 'pass', 'read', 'keyOf', 'size', 'listen', 'bind'].filter((m) => typeof b[m] !== 'function')
      if (lacks.length > 0)
        throw new Error(
          `data: backed(backing, { rows: 'grouped' }) takes a backing of rows in two levels — find(part, key, out), numOf(part, key), partOf(num) and pass(out, visit, part) beside read(), keyOf(), size(), listen() and bind() (it lacks ${lacks.join(', ')})`,
        )
    }
    super(runtime, 'source', name, [])
    this.backing = backing              
    this.inDirty = false
    this.rr = new ReadSlot()
    this.keys = []
    this.take = null
    this.changes = new Map()
    this.on = false
    this.fields = null
    this.heard = new Map()
    this.fault = null
    this.parts = []
    this.texts = null
    this.partNodes = null
    this.pairCalls = null
    if (rows === 'grouped') {
      this.pair = new BackedPairs(this)
      this.texts = new Map()
      this.pairCalls = backing                        
      this.family = this // data 5, D3: its views' family, theirs of their own keys too
    }
    this.domain = this // its keys, and its views' keys, are this backing's row numbers
    this.noArrival = true // its pass order is its row numbers' order: never given out
    this.numbered = true // its keys are row numbers: a disposed view's read throws, no copy kept
    backing.bind(new BackedTeller(this)) // nothing listens yet: no listen() call (B7)
  }

  // ── listening (BACKING.md section 6) ──────────────────────────────────────

  nodeCame(n               , reads                          )       {
    this.heard.set(n, reads)
    this.relisten()
  }

  nodeLeft(n               )       {
    this.heard.delete(n)
    this.relisten()
  }

  effectsMoved()       {
    this.relisten()
  }

  // Tell the backing, at once, when whether the source listens or to which
  // fields has changed. A broken source calls nothing more; a disposed one
  // said listen(false, null) as it went.
          relisten()       {
    if (this.fault !== null || this.disposed) return
    const kids = this.children
    // an effect, and a path reader (kernel/paths.ts), listens to the whole
    // row; so does a partition node (data 5, D3), which is not a child
    const whole = this.effects.length > 0 || this.paths !== null || this.partNodes !== null
    const on = kids.length > 0 || whole
    let fields                           = null
    if (on && !whole) {
      // the union of the child nodes' fields; one whole-row child (or one
      // this source was not told of) makes it the whole row
      let union                     = new Set()
      for (let i = 0; i < kids.length; i++) {
        const r = this.heard.get(kids[i])
        if (r === undefined || r === null) {
          union = null
          break
        }
        for (let j = 0; j < r.length; j++) union.add(r[j])
      }
      if (union !== null) fields = Object.freeze([...union].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    }
    if (on === this.on && (!on || sameFields(fields, this.fields))) return
    // Listening turns on: drop the key cache (BACKING.md B7). While nothing
    // listened no view was keyed by row numbers, and the backing need not
    // have told the window at all (no take, or begin and end alone), so a
    // place may have gone to another key unseen. Every key after this comes
    // from a pass, a read or keyOf.
    if (on && !this.on) this.dropKeys()
    this.on = on
    this.fields = fields
    this.tellListen(on, fields)
  }

  // The backing's listen(). One that throws breaks the source, naming its
  // error, as a broken promise does (BACKING.md B7): from then on every
  // read, take, view and sink on it throws. It is not thrown from here: the
  // call that made it (a view made, an effect connected or disposed, a
  // dispose) is not left half done. A take open at that moment is dropped
  // at its next call (brokenInTake).
          tellListen(on         , fields                          )       {
    try {
      this.backing.listen(on, fields)
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e)
      this.fail(new Error(`data: the backing's listen(${on}, ${JSON.stringify(fields)}) threw (BACKING.md B7): ${why}`, { cause: e }))
    }
  }

  dispose()       {
    const was = this.on && this.fault === null && !this.disposed
    super.dispose()
    this.heard.clear()
    if (was) {
      this.on = false
      this.fields = null
      this.tellListen(false, null)
    }
  }

  // ── the key domain (BACKING.md section 5) ─────────────────────────────────

  // A row number's text key, from the key cache: read from the backing at
  // most once per number (a notice that brings a row that was not there
  // drops the number's entry first, so a reused place never shows an old
  // key). Reads check the fault first (assertUsable), the commit in flight
  // does not: a fault one of its effects causes leaves it to complete.
  textOf(num        )         {
    const k = this.keys[num          ]
    return k !== undefined ? k : this.readKey(num             )
  }

  // The rows a take told, by text key (over rows in two levels a pair
  // joined), while its commit runs: a sink's commit object asks for each
  // row's number, and the backing's answer may be a trip to another thread.
          told                                = null

  // A row's number as the take in its commit told it, or -1 when the take
  // took the row out; undefined: ask the backing.
          numTold(key        )                             {
    const num = this.told?.get(key)
    return num === undefined || this.changes.get(num)?.live ? num : -1
  }

  // A live row's number, from its text key (B1: as of the last take). Over
  // rows in two levels the text is the pair joined (kernel/pairkey.ts), as
  // a path reader of a row is filed (kernel/paths.ts).
  numOfText(key        )              {
    if (this.pair !== undefined) return key.indexOf('\0\0') === -1 ? -1 : this.numOfPair(partOfKey(key), rowOfKey(key))
    if (this.fault !== null) throw this.brokenNow()
    const num = this.numTold(key)
    if (num !== undefined) return num
    try {
      return this.backing.numOf(key)
    } catch (e) {
      throw this.threw('numOf()', e)
    }
  }

  // data 5, D3: a live row's number by its pair (B1: as of the last take).
  numOfPair(part        , row        )                 {
    if (this.fault !== null) throw this.brokenNow()
    const num = this.told === null ? undefined : this.numTold(joinPair(part, row))
    if (num !== undefined) return num
    try {
      return (this.pairCalls             ).numOf(part, row)
    } catch (e) {
      throw this.threw('numOf()', e)
    }
  }

  // data 5, D3: a row number's partition text, from the key cache, read
  // with its row text (readKey) at most once a number.
  partText(num           )         {
    const p = this.parts[num]
    if (p !== undefined) return p
    this.readKey(num)
    return this.parts[num]          
  }

  // The key cache dropped (B7): every row text and partition text.
          dropKeys()       {
    this.keys = []
    if (this.pair !== undefined) this.parts = []
  }

  // A partition's text, kept once (one string a partition).
          partOf(p        )         {
    const m = this.texts                       
    const had = m.get(p)
    if (had !== undefined) return had
    m.set(p, p)
    return p
  }

  // B6: a number data holds keeps its key; one with none breaks the source.
          readKey(num           )         {
    let k         
    try {
      k = this.backing.keyOf(num)
    } catch (e) {
      throw this.threw('keyOf()', e)
    }
    if (typeof k !== 'string') throw this.fail(broken('B6', `row number ${num} has no key (keyOf gave ${String(k)})`))
    if (this.pair !== undefined) {
      let p         
      try {
        p = (this.pairCalls             ).partOf(num)
      } catch (e) {
        throw this.threw('partOf()', e)
      }
      if (typeof p !== 'string') throw this.fail(broken('B6', `row number ${num} has no partition (partOf gave ${String(p)})`))
      this.parts[num] = this.partOf(p)
    }
    this.keys[num] = k
    return k
  }

  // A read's or a pass's row into the key cache: its key, and over rows in
  // two levels its partition, each text, or the source breaks (section 3).
          cache(r          , from        )       {
    const num = r.num
    this.keys[num] = this.textKey(r.key, num, from)
    if (this.pair !== undefined) {
      if (typeof r.part !== 'string')
        throw this.fail(broken('B6', `${from} gave row number ${num} the partition ${String(r.part)} (${typeof r.part}): every key the backing gives is text`))
      this.parts[num] = this.partOf(r.part)
    }
  }

  // A key the backing filled in a RowRead (read(), pass()): text, or the
  // source breaks (section 3): any other key would leave data as a key.
          textKey(k         , num        , from        )         {
    if (typeof k !== 'string')
      throw this.fail(broken('B6', `${from} gave row number ${num} the key ${String(k)} (${typeof k}): every key the backing gives is text`))
    return k
  }

  // ── reads: each one goes to the backing and makes a new value ─────────────
  //
  // Every backing call and every row made from bytes is the backing's
  // promise (BACKING.md section 3): a call that throws, a key that is not
  // text, or bytes the decoder refuses break the source where data meets
  // them, inside a take, as a commit runs, or in a read inside or outside a
  // batch, and the error is thrown on (threw, badRow).

  // A row by text key: one find(), one value made (a handle's read; a text
  // key is how a key comes in). Any other key is not a row here.
  get(key        )                {
    if (this.fault !== null) throw this.brokenNow()
    if (typeof key !== 'string') return undefined
    // over rows in two levels a text key alone names no row: a pair joined
    // (kernel/pairkey.ts) does
    if (this.pair !== undefined) return key.indexOf('\0\0') === -1 ? undefined : this.rowOfPair(partOfKey(key), rowOfKey(key))
    const r = this.rr
    r.key = key // find() leaves the key it is given: never a stale one
    try {
      if (!this.backing.find(key, r)) return undefined
    } catch (e) {
      throw this.threw('find()', e)
    }
    return this.rowOf(r)
  }

  // The node protocol (operators, and the reads a subscription's first
  // state makes): rows by row number. One read() each, as of the last take
  // (B1). It leaves the key cache alone: a number data holds has its key
  // there already (a pass, the take that brought the row, or a read-again
  // item filled it), and the same key.
  rowAt(num        )                {
    if (this.fault !== null) throw this.brokenNow()
    if (typeof num !== 'number') return undefined
    const r = this.rr
    try {
      if (!this.backing.read(num             , r)) return undefined
    } catch (e) {
      throw this.threw('read()', e)
    }
    return this.rowOf(r)
  }

  hasRow(num        )          {
    if (this.fault !== null) throw this.brokenNow()
    if (typeof num !== 'number') return false
    const r = this.rr
    try {
      if (!this.backing.read(num             , r)) return false
    } catch (e) {
      throw this.threw('read()', e)
    }
    this.cache(r, 'read()')
    return true
  }

  // ── rows in two levels (data 5, D3): reads by pair and by partition ──────

  // A row by its pair: one find(), one value made.
  rowOfPair(part        , row        )                {
    if (this.fault !== null) throw this.brokenNow()
    const r = this.rr
    r.key = row // find() leaves the key and partition it is given
    r.part = part
    try {
      if (!(this.pairCalls             ).find(part, row, r)) return undefined
    } catch (e) {
      throw this.threw('find()', e)
    }
    return this.rowOf(r)
  }

  // A row's version by its pair: one find(); undefined when the row is not
  // there or has none.
  versionOfPair(part        , row        )                     {
    if (this.fault !== null) throw this.brokenNow()
    const r = this.rr
    r.key = row
    r.part = part
    try {
      if (!(this.pairCalls             ).find(part, row, r)) return undefined
    } catch (e) {
      throw this.threw('find()', e)
    }
    const v = r.ver
    return v === v ? v : undefined
  }

  // One pass over partition part (fero's call 6, form 3): each row's
  // number, and its row made when make is true, in the backing's order.
  // The pass fills the key cache as it goes. fn's own throw is passed back
  // as each() passes it.
  eachIn(part        , make         , fn                                              )       {
    if (this.fault !== null) throw this.brokenNow()
    const r = new ReadSlot()
    let mine                        = null
    try {
      ;(this.pairCalls             ).pass(
        r,
        () => {
          this.cache(r, 'pass()')
          if (r.part !== part)
            throw this.fail(new Error(`data: the backing's pass() over partition ${JSON.stringify(part)} visited a row of partition ${JSON.stringify(r.part)} (BACKING.md section 3)`))
          const row = make ? this.rowOf(r) : undefined
          try {
            fn(r.num, row)
          } catch (e) {
            mine = { e }
            throw e
          }
        },
        part,
      )
    } catch (e) {
      if (mine !== null && (mine                  ).e === e) throw e
      throw this.threw('pass()', e)
    }
  }

  // The node of partition p (kernel/node.ts PartNode), made on first use by
  // an operator or a mirror at a partition lens, outside every scope. Its
  // first state is one pass over its partition; while it lives the source
  // listens to the whole row.
  partNode(part        )              {
    const had = this.partNodes?.get(part)                           
    if (had !== undefined && !had.held) return had
    return runInScope(null, () => new PartNode   (this, part, part))
  }

  // A partition node came (filed before its first pass, so the backing is
  // told to listen before data reads, as a view's attach comes before its
  // seed) or went (its last reader, or a dispose): the source may start or
  // stop listening.
  partCame(n             )       {
    ;(this.partNodes ??= new Map()).set(n.ep, n)
    this.relisten()
  }

  partLeft()       {
    if (this.partNodes !== null && this.partNodes.size === 0) this.partNodes = null
    this.relisten()
  }

  // data 5 (data-sink.4): the version of the row at a row number, as a
  // sink's commit object reads it (DataNode.versionAt); undefined when the
  // row is not there (a remove carries none: the backing keeps no row for
  // it) or has none (NaN). A backing's call may be a trip to another
  // thread, so none is made for what data holds: in a take's commit a row
  // the take told has the version it was told with, and a first call's
  // come from one pass (versionsAhead). Any other row is one read(), as
  // hasRow reads.
  versionAt(num        )                     {
    if (this.fault !== null) throw this.brokenNow()
    if (typeof num !== 'number') return undefined
    if (this.ahead !== null) return this.ahead.get(num             )
    const c = this.take?.ending === true ? this.changes.get(num             ) : undefined
    if (c !== undefined) return c.live && c.ver === c.ver ? c.ver : undefined
    const r = this.rr
    try {
      if (!this.backing.read(num             , r)) return undefined
    } catch (e) {
      throw this.threw('read()', e)
    }
    const v = r.ver
    return v === v ? v : undefined
  }

  // data 5: `rows` rows' versions are read next, one after another with
  // nothing between (a first call's commit object). When they are a good
  // part of the source one pass finds them all: a row passed over costs a
  // small part of a read of its own. 0: they are read.
          ahead                                = null
  versionsAhead(rows        )       {
    this.ahead = null
    if (rows < 3 || this.fault !== null || rows * 4 < this.rowCount()) return
    const found = new Map                   ()
    const r = new ReadSlot()
    try {
      this.backing.pass(r, () => {
        if (r.ver === r.ver) found.set(r.num, r.ver)
      })
    } catch (e) {
      throw this.threw('pass()', e)
    }
    this.ahead = found
  }

  // The row's version, from the backing; undefined when the row is not
  // there or has none (NaN).
  versionOf(key        )                     {
    if (this.fault !== null) throw this.brokenNow()
    if (typeof key !== 'string') return undefined
    if (this.pair !== undefined)
      throw new Error(
        "data: versionOf() over rows in two levels reads a row's version by its pair — versionOf(d, p, r) at the root of the source, or versionOf(d.at(p), r) at a partition",
      )
    const r = this.rr
    r.key = key
    try {
      if (!this.backing.find(key, r)) return undefined
    } catch (e) {
      throw this.threw('find()', e)
    }
    const v = r.ver
    return v === v ? v : undefined
  }

  rowCount()         {
    if (this.fault !== null) throw this.brokenNow()
    try {
      return this.backing.size()
    } catch (e) {
      throw this.threw('size()', e)
    }
  }

  // One pass, a new frozen row per visit, keyed by row number, in the
  // backing's order (a backed source has no order to give: BACKING.md
  // section 5 item 6). The pass fills the key cache as it goes. fn's own
  // throw (a view's function as it is made, say) is passed back through
  // the backing's pass() as it was: it breaks nothing.
  each(fn                               )       {
    if (this.fault !== null) throw this.brokenNow()
    const r = new ReadSlot() // its own: fn may read rows by key while the pass runs
    let mine                        = null // fn's throw
    try {
      this.backing.pass(r, () => {
        this.cache(r, 'pass()')
        const row = this.rowOf(r)
        try {
          fn(r.num, row)
        } catch (e) {
          mine = { e }
          throw e
        }
      })
    } catch (e) {
      if (mine !== null && (mine                  ).e === e) throw e
      throw this.threw('pass()', e)
    }
  }

  // A row made from the bytes a read filled in: refused bytes break the
  // source (badRow).
          rowOf(r          )    {
    try {
      return decodeValue(r.buf, r.at, r.len)     
    } catch (e) {
      throw this.badRow(e)
    }
  }

  snapshot()                 {
    const m = new Map           ()
    this.each((k, row) => m.set(k, row))
    return m
  }

  // The smallest (first) or largest text key, compared in UTF-16 code units
  // as JavaScript's < does: a backed source has no arrival order to give,
  // and its row numbers' order must not leave data (BACKING.md section 5
  // item 5). One pass; no row is made.
  edgeKey(first         )                     {
    if (this.fault !== null) throw this.brokenNow()
    let best                    
    const r = new ReadSlot()
    try {
      this.backing.pass(r, () => {
        const k = this.textKey(r.key, r.num, 'pass()')
        if (best === undefined || (first ? k < best : k > best)) best = k
      })
    } catch (e) {
      throw this.threw('pass()', e)
    }
    return best
  }

  // ── a broken source (BACKING.md section 4) ────────────────────────────────
  //
  // When the backing breaks a promise (B2 to B6) or the shell aborts a take,
  // data drops the take and closes its batch. The backing's reads may
  // already show that take, so this source's views could no longer be kept
  // right: from then on every read, every take, and every view or sink made
  // on it throws, naming the first fault. Other sources go on.

  // The first fault is kept, marked (backingFault) so no view takes it for
  // its own throw, and given back; a later one is not kept: the first is
  // given back in its place (it names the same break), so one source is
  // named by one error. At the first, the views over the source are cut
  // off (cutOff): told nothing more from any parent, so a plain source that
  // feeds one commits; and in a commit, the runtime names the fault once
  // in the flush's errors and stops the source's family there
  // (Runtime.sourceBroke): the commit is never unwound for it.
          fail(e       )        {
    if (this.fault !== null) return this.fault
    backingFault(e)
    this.fault = e
    this.runtime.sourceBroke(this, cutOff(this), e)
    return e
  }

  // A backing call threw (BACKING.md section 3): the source breaks, naming
  // it. An error the source broke with already (a key or bytes refused
  // inside a pass) is thrown on as it is.
          threw(call        , e         )        {
    if (isBackingFault(e)) return e         
    const why = e instanceof Error ? e.message : String(e)
    return this.fail(new Error(`data: the backing's ${call} threw (BACKING.md section 3): ${why}`, { cause: e }))
  }

  // Bytes the decoder refused (BACKING.md section 4: a row is fero's SHAPES
  // 4 value): the source breaks, naming it. Change records call this too
  // (Take.make).
  badRow(e         )        {
    if (isBackingFault(e)) return e         
    const why = e instanceof Error ? e.message.replace(/^data: /, '') : String(e)
    return this.fail(new Error(`data: the backing gave a row whose bytes are not a value (BACKING.md section 4): ${why}`, { cause: e }))
  }

  // In the commit where the source broke, a read of it, or of a view of it,
  // throws the fault itself, so the flush names it once however many views
  // and sinks met it (BACKING.md section 4); after that commit, an error
  // that names it.
          brokenNow()        {
    if (this.runtime.brokeHere(this)) return this.fault         
    const first = (this.fault         ).message.replace(/^data: /, '')
    return new Error(
      `data: the backed source ${JSON.stringify(this.opName)} is broken, since: ${first} — every read, take, view and sink on it throws; make a new backed source`,
      { cause: this.fault },
    )
  }

  // A call of the take after the source broke while that take was open (a
  // read or a listen() made inside the take found the fault): the take is
  // dropped and data's batch closed, so the runtime is not left mid-batch,
  // and the call throws, naming the fault. From inside the take's own
  // commit the commit in flight is left to complete.
          brokenInTake()        {
    const e = this.brokenNow()
    const take = this.take
    if (take !== null && !take.ending) {
      try {
        this.drop(take)
      } catch (late) {
        return new AggregateError([e, late], e.message, { cause: this.fault })
      }
    }
    return e
  }

  get broken()          {
    return this.fault !== null
  }

  // DataNode: no view or subscription is made on a broken source.
  assertUsable()       {
    if (this.fault !== null) throw this.brokenNow()
  }

  // ── writes: refused (BACKING.md section 8) ────────────────────────────────

  write()        {
    throw refused('write')
  }
  remove()        {
    throw refused('remove')
  }
  insert()        {
    throw refused('insert')
  }
  move()        {
    throw refused('move')
  }
  promote()        {
    throw refused('promote')
  }

  // ── the take, as the Teller tells it ──────────────────────────────────────
  //
  // Every broken promise marks the source broken (fail) and drops the take.
  // A call made from inside the take's own commit (a sink of this commit
  // calling begin, notice, end or abort) never touches the take in flight:
  // that commit completes, and the source is broken after it.

  takeBegin(bytes            )       {
    if (this.fault !== null) throw this.brokenNow()
    const open = this.take
    if (open !== null) {
      if (open.ending)
        throw this.fail(broken('B2', 'a take was told from inside a data call: begin() came from inside the commit of the take before (a sink or effect of its end())'))
      throw this.failTake(open, broken('B2', 'begin() came while the take before had not ended'))
    }
    if (!(bytes instanceof Uint8Array)) throw this.fail(broken('B2', 'begin() takes the take\'s bytes, a Uint8Array'))
    if (this.disposed) {
      this.take = new Take(bytes, true, this)
      return
    }
    const rt = this.runtime
    const other = rt.spanOwner
    if (other !== null && other !== this)
      throw this.fail(
        broken('B2', `begin() came while another backed source's take (${JSON.stringify((other                ).opName)}) was open on this runtime: one take at a time on a runtime, each one commit of its own (give each server its own runtime)`),
      )
    try {
      rt.openBatch(this)
    } catch (e) {
      throw this.fail(broken('B2', `a take was told from inside a data call (a batch or an effect): ${(e         ).message}`))
    }
    this.take = new Take(bytes, false, this)
  }

  takeNotice(flags        , num           , ver        , at        , len        , pat        , plen        )       {
    if (this.fault !== null) throw this.brokenInTake()
    const take = this.take
    if (take === null) throw this.fail(broken('B2', 'a notice came outside a take (no begin())'))
    if (take.ending) throw this.fail(broken('B2', 'a notice came from inside its take\'s commit (after end())'))
    if (take.dead) return
    try {
      this.notice(take, flags, num, ver, at, len, pat, plen)
    } catch (e) {
      throw this.failTake(take, e         )
    }
  }

  takeAgain(num           , pat        , plen        )       {
    if (this.fault !== null) throw this.brokenInTake()
    const take = this.take
    if (take === null) throw this.fail(broken('B2', 'a read-again item came outside a take (no begin())'))
    if (take.ending) throw this.fail(broken('B2', 'a read-again item came from inside its take\'s commit (after end())'))
    if (take.dead) return
    try {
      this.readAgain(take, num, pat, plen)
    } catch (e) {
      throw this.failTake(take, e         )
    }
  }

  // The take's commit. It may throw clause 4's AggregateError when a sink
  // or a view threw: the commit has then completed, and the source is not
  // broken (B2; SCHEDULE clause 4, VERSION 5), unless the AggregateError
  // holds the source's own fault (BACKING.md section 4: met as the commit
  // ran, which completed without this source's family). When the commit
  // unwinds (data's own commit code), it does not complete and the views
  // after the throw lose the take for good: the source is broken, naming
  // that error, and the error is thrown (B2).
  takeEnd()       {
    if (this.fault !== null) throw this.brokenInTake()
    const take = this.take
    if (take === null) throw this.fail(broken('B2', 'end() came outside a take (no begin())'))
    if (take.ending) throw this.fail(broken('B2', 'end() came from inside its take\'s commit (end() twice)'))
    if (take.dead) {
      this.take = null
      take.open = false
      return
    }
    // A take that began while data did not listen made no change record.
    // Its window need not have named a row whose place went to another key
    // (B7), so the key cache is dropped, before the commit: no view is keyed
    // by these numbers, and the next listener's pass, or a read, fills it.
    if (!take.listened) this.dropKeys()
    // A key is read only for a row the take makes a delta for, when the
    // cache does not hold it: here, before the commit, so a number with no
    // key (B6) drops the take whole. B6's converse is checked here too: a
    // key keeps one number within a take, else one text key would have two
    // deltas in one batch (contract/delta.ts allows one).
    const told = new Map                   ()
    try {
      for (const c of this.changes.values()) {
        if (c.op === null) continue
        const row = this.keys[c.key] ?? this.readKey(c.key)
        // over rows in two levels a row's key is its pair (data 5, D3)
        const k = this.pair === undefined ? row : joinPair(this.partText(c.key), row)
        const other = told.get(k)
        if (other !== undefined)
          throw this.fail(
            broken(
              'B6',
              this.pair === undefined
                ? `the key ${JSON.stringify(k)} came at two row numbers in one take (${other} and ${c.key}): within a take a key keeps its number`
                : `the pair ${JSON.stringify([partOfKey(k), row])} came at two row numbers in one take (${other} and ${c.key}): within a take a pair keeps its number`,
            ),
          )
        told.set(k, c.key)
      }
    } catch (e) {
      throw this.failTake(take, e         )
    }
    take.ending = true
    const dirty = told.size > 0
    if (dirty) this.told = told
    const rt = this.runtime
    this.commitSeq = 0 // the take's commit: the one this source settles in (settle)
    try {
      if (dirty) rt.written(this       ) // the runtime's dirty list takes any node with inDirty + settle
      // the commit runs here: operators and sinks read the change records;
      // if it is dropped, the fault is recorded at once (commitDropped)
      rt.closeBatch(dirty ? this.commitDropped : null)
    } finally {
      take.open = false
      this.take = null
      this.told = null
      this.changes.clear()
    }
  }

  // The take's commit did not complete: it unwound as it settled (a throw
  // from data's own commit code; a view's throw and a backing's fault never
  // unwind it), so the views after the throw lost the take for good. The
  // source breaks as the runtime drops the commit, before the attaches
  // deferred into the take run: a sink asked for inside the take is
  // refused, naming this fault, like one asked for after (section 4). end()
  // then throws the commit's error (with the refusals, clause 4's
  // AggregateError). The take's commit is the one this source settled in
  // (settle sets commitSeq): the first of the flush, unless a commit
  // unwound before this source's turn to settle, which leaves the take's
  // change pending for the next commit (Runtime.dropCommit); that one does
  // not break the source.
          commitSeq = 0
                   commitDropped = (seq        , error         )       => {
    if (seq !== this.commitSeq) return // not the commit this source settled in (a queued write's, or one before its turn)
    const why = error instanceof Error ? error.message : String(error)
    this.fail(new Error(`data: the take's commit did not complete, it unwound as it settled (BACKING.md B2): ${why}`, { cause: error }))
  }

  // The shell could not finish the take (B2): drop it, close data's batch,
  // and mark the source broken. Called again, or after a broken promise
  // already dropped the take, it does nothing more. From inside the take's
  // own commit it leaves the commit in flight alone.
  takeAbort(reason        )       {
    const take = this.take
    const e = new Error(`data: the shell aborted a take (BACKING.md B2): ${String(reason)}`)
    if (take === null || take.ending) {
      this.fail(e)
      return
    }
    this.fail(e)
    this.drop(take) // may throw: attaches deferred into the take that failed
  }

  // A broken promise inside a take: the source is broken, and the take is
  // dropped so the runtime is not left mid-batch. If closing the batch
  // throws too (an attach deferred into the take failed), that error is the
  // cause of the one thrown.
          failTake(take      , e       )        {
    this.fail(e)
    try {
      this.drop(take)
    } catch (late) {
      if (e.cause === undefined) (e                       ).cause = late
    }
    return e
  }

  // Nothing of the take is committed; the runtime's batch is closed, so
  // writes to other sources made during the take still commit.
          drop(take      )       {
    take.open = false
    this.take = null
    this.changes.clear()
    if (!take.dead) this.runtime.closeBatch()
  }

  // A row of a notice or read-again item, for the messages: its text key
  // if the cache holds it, else its number (a message never asks the
  // backing).
          label(num           )         {
    const k = this.keys[num]
    return k === undefined ? `number ${num}` : JSON.stringify(k)
  }

          notice(take      , flags        , num           , ver        , at        , len        , pat        , plen        )       {
    const bytes = take.bytes
    // B3, checked before anything of the notice is kept: the flags, and
    // every length and offset (a row's bytes are at least one byte, and
    // inside the take's bytes)
    if (flags !== (flags & 0x3f))
      throw broken('B3', `a notice's flags are ${String(flags)}: bits 6 and 7 are 0, and nothing above them is set`)
    if ((flags & FIELDS) !== 0 && take.cut === null)
      throw broken('B3', `a notice has flag bit 4 (only the listeners' fields) while data asked for ${take.listened ? 'whole rows' : 'nothing (it did not listen)'}`)
    if (!rowInside(at, len, bytes.length))
      throw broken('B3', `a notice's row is at [${String(at)}, +${String(len)}): it must be at least one byte, inside the take's ${bytes.length} bytes, or at -1 with length 0 (no bytes)`)
    if (!beforeInside(pat, plen, bytes.length))
      throw broken('B3', `a notice's row before is at [${String(pat)}, +${String(plen)}): it must be no row (length 0) or at least one byte inside the take's ${bytes.length} bytes, or at -1 with length 0 (not given)`)
    // a lean take (B7): nothing more is read of it
    if (!take.listened) return
    const before = (flags & BEFORE) !== 0
    // A row that was not there: its number may be another key's now (a
    // place given again, B6), so the cache drops the number's entry, and a
    // place given to another key can never show the old key (BACKING.md
    // section 5). No key is read here: takeEnd reads it if the take makes a
    // delta for the row.
    if (before && plen === 0) {
      this.keys[num] = undefined
      if (this.pair !== undefined) this.parts[num] = undefined
    }
    let c = this.changes.get(num)
    if (c === undefined) {
      // B4: while data listens, a row's first notice in a take carries the
      // row as data was last told it; length 0 is "no row before"
      if (!before) throw broken('B4', `row ${this.label(num)}'s first notice in a take came without the row before (flag bit 2)`)
      c = new BackedChange(num, take)
      if (plen > 0) {
        c.live = true
        c.pb = bytes
        c.pa = pat
        c.pl = plen
      }
      this.changes.set(num, c)
    } else if (c.again) {
      throw broken('B5', `row ${this.label(num)} came both as a read-again item and as a notice in one take`)
    }
    c.ver = ver
    if ((flags & SAME) !== 0) {
      if (!c.live) throw broken('B3', `row ${this.label(num)}: a notice says a record left the row as it was, but the row is not there`)
      return
    }
    if ((flags & OUT) !== 0) {
      if (!c.live)
        throw broken('B3', `row ${this.label(num)}: a notice says a record took the row out, but the row is not there (a remove of nothing makes no notice)`)
      c.live = false
      c.rb = null
      c.op = c.op === 'add' ? null : 'remove' // add then remove: nothing; else a remove with the first row before
      return
    }
    // the row is there after the record: its bytes must come while data listens
    if (at === -1) throw broken('B4', `row ${this.label(num)}: a notice came without the row's bytes while data listens`)
    c.rb = bytes
    c.ra = at
    c.rl = len
    if (!c.live) {
      c.live = true
      c.op = c.op === 'remove' ? 'update' : 'add' // remove then add: an update with the first row before
    } else if (c.op !== 'add') {
      c.op = 'update' // add then update stays an add
    }
    if (c.op === 'update' && this.sameRow(c.pb, c.pa, c.pl, c.rb, c.ra, c.rl)) c.op = null // clause 8: no phantom
  }

  // sameByValue, whose float compare makes the two values: refused bytes
  // break the source (badRow), as any row made from bytes does.
          sameRow(a                   , ai        , al        , b                   , bi        , bl        )          {
    try {
      return sameByValue(a, ai, al, b, bi, bl)
    } catch (e) {
      throw this.badRow(e)
    }
  }

          readAgain(take      , num           , pat        , plen        )       {
    const bytes = take.bytes
    if (!beforeInside(pat, plen, bytes.length))
      throw broken('B3', `a read-again item's row before is at [${String(pat)}, +${String(plen)}): it must be no row (length 0) or at least one byte inside the take's ${bytes.length} bytes, or at -1 with length 0`)
    // a lean take (B7): the row is not read
    if (!take.listened) return
    const r = this.rr
    let now         
    try {
      now = this.backing.read(num, r) // the row as it is now, as of this take
    } catch (e) {
      throw this.threw("a read-again item's read()", e)
    }
    if (now) this.cache(r, "a read-again item's read()") // the read gives the key; a row not there now needs none here
    if (this.changes.has(num)) throw broken('B5', `row ${this.label(num)} came more than once in a take that reads again`)
    const c = new BackedChange(num, take)
    c.again = true
    if (plen > 0) {
      c.pb = bytes
      c.pa = pat
      c.pl = plen
    }
    c.live = now
    if (now) {
      c.ver = r.ver
      // the read's buffer is the backing's to reuse: copy the row into a
      // plain Uint8Array of its own (a Node Buffer's slice() is a view)
      const own = new Uint8Array(r.len)
      own.set(r.buf.subarray(r.at, r.at + r.len))
      c.rb = own
      c.ra = 0
      c.rl = r.len
      c.op = plen > 0 ? 'update' : 'add'
      if (c.op === 'update' && this.sameRow(c.pb, c.pa, c.pl, c.rb, 0, c.rl)) c.op = null
    } else {
      c.op = plen > 0 ? 'remove' : null
    }
    this.changes.set(num, c)
  }

  // ── the commit ─────────────────────────────────────────────────────────────

  settle(seq        , origin             )                        {
    this.commitSeq = seq // the take's commit (commitDropped)
    let rows                        = null
    for (const c of this.changes.values()) if (c.op !== null) (rows ??= []).push(c)
    if (rows === null) return null
    return { seq, origin, rows: rows                            , order: undefined, scalar: undefined }
  }
}
