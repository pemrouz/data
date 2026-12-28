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
//
// data 5, D3: a node of a family of rows in two levels (kernel/grouped.ts)
// over every row also files readers of one partition (connectPart: a link
// at a partition lens, `d.at(p)` or a view's `v.at(p)`, that has no
// operator on it), by the partition's id (PairKeys.partId: a plain family's
// escaped text, found in a joined key with no unescape). A commit finds
// each delta's partition once (on a plain family's source by the row's tag,
// below; else by its id) and tells each such reader one batch, its
// partition's deltas of the node's batch in their order (the node's own
// batch when they are all of it), when it tells the readers of keys, by the
// same rules (when, who; one stamp order with them and the node's effects).
// No partition node is made for them (the runtime's partition nodes are for
// operators and mirrors).

                                                                                      
                                                                                  
                                       
import { backedOf, nextStamp } from './node.js'
import { currentScope } from './scope.js'

// What a reader gives: its origin (clause 6: null, told every commit) and
// what it is told, the one delta of its key in a commit, with the commit's
// origin (data 5, D2: a lens's path link hands it on as c.origin).
                              
                                     
                                                  
 

// One reader of one key, and its handle (connectKey gives the reader
// itself, so a reader is one object besides its entry). Its origin is kept
// on it, so choosing whom to tell reads this one object.
export class KeyReader                                  {
           entry             
           origin                    
           at         // its attach stamp: its place among the node's effects
           bornSeq         // the commit it was made in (Runtime.connectSeq)
           slot         
           index               // the index it was filed in
  dead = false
  next                      = null // the next reader of its key
  constructor(entry             , at        , bornSeq        , slot         , index              ) {
    this.entry = entry
    this.origin = entry.origin
    this.at = at
    this.bornSeq = bornSeq
    this.slot = slot
    this.index = index
  }

  // told nothing more (PathIndex.leave)
  dispose()       {
    this.index.leave(this)
  }

  // its turn in a commit: its key's delta
  tell(d             , origin             )       {
    this.entry.apply(d, origin)
  }
}

// A reader of one partition, and its handle (data 5, D3): as a KeyReader,
// filed in its partition's slot, and its own entry: the api's reader is a
// subclass with tell(), so a commit reaches one object for it. It is told
// its partition's deltas of a commit as one batch, with the commit's
// origin (its slot's memo is where the api keeps one commit object for
// every reader of the partition in that commit).
export          class PartReader                                  {
           origin                    
           at        
           bornSeq        
           slot             
           index              
  dead = false
  next                       = null
  constructor(origin                    , at        , bornSeq        , slot             , index              ) {
    this.origin = origin
    this.at = at
    this.bornSeq = bornSeq
    this.slot = slot
    this.index = index
  }

  dispose()       {
    this.index.leavePart(this)
  }

                                                             
}

// How the api makes its partition reader, given its place
                                                                                                                

// The readers of one partition, in the order they attached, and the commit
// in flight: its deltas of the partition, and the batch made of them.
export class PartSlot    {
           id         // the partition's id (PairKeys.partId)
           part         // its text
           index               // the index it is filed in
  gone = false // out of its index (its last reader left, or the index went)
  first                       = null
  last                       = null
  rows                       = null
  // for the api: one commit object a commit, for every reader of the slot
  memoFor          = null
  memo          = null
  constructor(id        , part        , index              ) {
    this.id = id
    this.part = part
    this.index = index
  }
}

// A plain family's rows are each tagged (Store.tags, by slot) with the slot
// of their partition's readers, found once by the partition's id, so a
// commit finds a row's partition readers from its store slot (which the
// write just found: no cold Map of partitions, no id cut from the key).
// A tag is a PartSlot, good while it is not gone and is this index's, or a
// number: no slot, as of that epoch. A new PartSlot takes a new epoch from
// one counter for every index, so no tag of none outlives a slot made.
let epochs = 0

// Whom the runtime tells in a node's effect phase: a key's reader (its
// delta) or a partition's (its batch).
                                           

// The readers of one key, in the order they attached: a list through each
// reader's next, so a key with one reader is one object to reach.
class Slot    {
  // the key inside: a plain node's own key, a numbered node's row number
  // (-1 while the key has no row)
  key        
           text         // a numbered node's text key ('' on a plain node)
  first                      = null
  last                      = null
  constructor(key        , text        ) {
    this.key = key
    this.text = text
  }
}

export class PathIndex    {
           node             
           dom                  
                   byKey = new Map                 ()
  // a numbered node's: every slot by its text key, and the slots of keys
  // with no row, by text
                   byText                             
                   waiting                             
          size = 0 // readers, of keys and of partitions
  // data 5, D3: a family's partition readers, by the partition's id, and
  // the id of a key's partition (null on a node whose keys are not pairs)
          byPart                                  = null
                   pair                 
  // a plain family's store (its rows tagged, above), else null
                   store                 
          epoch = 0
  // A filter in front of byKey (speed only; never decides who is told): a
  // bit for each key filed, by a cheap hash of the key (keyBit). Most row
  // deltas name a key no reader holds, and a miss in a big Map costs cache
  // misses on a big heap (STATUS.md, D1's readings); a clear bit answers
  // from a small array instead. A bit is never cleared when its key's slot
  // goes (another key may share it): stale bits only send a lookup to the
  // Map. The filter is made again, with 32 bits a key, when the stale bits
  // outnumber the keys, or when the keys pass one in 16 bits.
          bits = new Int32Array(32) // 1,024 bits
          mask = 1023
          filed = 0 // keys filed under a bit now
          stale = 0 // bits set for keys no longer filed (at most)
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
  // The first count entries are the commit's; the rest hold NOBODY.
  told            = []
  deltas                                   = []
  count = 0
          for                        = null

  constructor(node             ) {
    this.node = node
    // a plain family of rows in two levels files its joined keys as they are
    // (data 5, D3): only a numbered node's keys are row numbers
    this.dom = node.numbered ? node.domain : null
    this.byText = this.dom === null ? null : new Map()
    this.waiting = this.dom === null ? null : new Map()
    this.pair = node.domain?.pair ?? null
    const st = (node                                   ).store
    this.store = this.pair !== null && st !== undefined && st.parts instanceof Map ? st : null
  }

  // Its readers, and the keys they hold (slots filed), for the tests; and
  // the partitions its partition readers hold.
  get readers()         {
    return this.size
  }
  get slots()         {
    return (this.byText ?? this.byKey).size
  }
  get partSlots()         {
    return this.byPart?.size ?? 0
  }
  // the live readers of partition part (for the tests)
  partReaders(part        )         {
    const s = this.byPart?.get((this.pair            ).partId(part))
    let n = 0
    if (s !== undefined) for (let r = s.first; r !== null; r = r.next) if (!r.dead) n++
    return n
  }

  // ── readers coming and going ───────────────────────────────────────────────

  // The slot of a key a reader names, or undefined.
  slotOf(key        )                      {
    return this.byText === null ? this.byKey.get(key) : this.byText.get(String(key))
  }

  // A slot for a key with no reader yet: num is a numbered node's row
  // number for it (-1: no row), else the key itself.
  file(key        , num             )          {
    if (this.byText === null) {
      const s = new Slot   (key, '')
      this.put(key, s)
      return s
    }
    const s = new Slot   (num, String(key))
    this.byText.set(s.text, s)
    if (num === -1) this.waiting .set(s.text, s)
    else {
      const was = this.byKey.get(num)
      if (was !== undefined) this.wait(was) // its key left the number unseen
      this.put(num, s)
    }
    return s
  }

  add(r              )       {
    const s = r.slot
    if (s.last === null) s.first = r
    else s.last.next = r
    s.last = r
    this.size++
  }

  // A reader's dispose: it is told nothing more (dead is checked again as
  // its turn comes, in this commit too). The last reader of a key takes its
  // slot out; the last reader of the node drops the index.
  leave(r              )       {
    if (r.dead) return
    r.dead = true
    if (this.node.paths !== this) return // dropped with its node
    const s = r.slot
    let prev                      = null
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

  // A reader of partition part (data 5, D3), filed at the end of its
  // partition's list.
  filePart(part        , make             , at        , bornSeq        )                {
    const id = (this.pair            ).partId(part)
    const by = (this.byPart ??= new Map())
    let s = by.get(id)
    if (s === undefined) {
      by.set(id, (s = new PartSlot   (id, part, this)))
      this.epoch = ++epochs
    }
    const r = make(at, bornSeq, s, this)
    if (s.last === null) s.first = r
    else s.last.next = r
    s.last = r
    this.size++
    return r
  }

  // A partition reader's dispose, as leave() for a key's.
  leavePart(r               )       {
    if (r.dead) return
    r.dead = true
    if (this.node.paths !== this) return // dropped with its node
    const s = r.slot
    let prev                       = null
    let x = s.first
    while (x !== null && x !== r) {
      prev = x
      x = x.next
    }
    if (x !== null) {
      if (prev === null) s.first = r.next
      else prev.next = r.next
      if (s.last === r) s.last = prev
    }
    if (s.first === null) {
      const by = this.byPart                            
      if (by.get(s.id) === s) by.delete(s.id)
      s.gone = true
      if (by.size === 0) this.byPart = null
    }
    if (--this.size > 0) return
    this.node.paths = null
    this.drop()
    backedOf(this.node)?.effectsMoved() // data 5: a backed source's listener left
  }

  // The node's dispose: every reader is told nothing more.
  dropAll()       {
    const all = this.byText !== null ? this.byText : this.byKey
    for (const s of all.values()) for (let r = s.first; r !== null; r = r.next) r.dead = true
    if (this.byPart !== null)
      for (const s of this.byPart.values()) for (let r = s.first; r !== null; r = r.next) r.dead = true
    this.size = 0
    this.drop()
  }

          drop()       {
    this.byKey.clear()
    this.filed = 0
    this.stale = 0
    this.byText?.clear()
    this.waiting?.clear()
    if (this.byPart !== null) for (const s of this.byPart.values()) s.gone = true
    this.byPart = null
    this.told = []
    this.deltas = []
    this.count = 0
    this.for = null
  }

          unfile(s         )       {
    if (this.byText === null) {
      this.take(s)
      return
    }
    this.byText.delete(s.text)
    if (s.key === -1) this.waiting .delete(s.text)
    else this.take(s)
  }

  // byKey's changes, with the filter's (above): a slot filed under a key,
  // a slot taken off its key.
          put(key        , s         )       {
    this.byKey.set(key, s)
    if (++this.filed * 16 > this.mask + 1) this.refilter()
    else {
      const b = keyBit(key) & this.mask
      this.bits[b >>> 5] |= 1 << (b & 31)
    }
  }

          take(s         )       {
    if (this.byKey.get(s.key) !== s) return
    this.byKey.delete(s.key)
    this.filed--
    if (++this.stale > this.filed + 64) this.refilter()
  }

  // Made again from the keys filed, at 32 bits a key (1,024 at least).
          refilter()       {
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
          wait(s         )       {
    if (s.key === -1) return
    this.take(s)
    s.key = -1
    this.waiting .set(s.text, s)
  }

  // ── a commit ───────────────────────────────────────────────────────────────

  // The filter alone: false when no reader holds key (never false for a
  // key filed). The runtime asks it for a plain node's one-row batch with no
  // effect, the most common commit, before it calls withPaths at all.
  mayHold(key        )          {
    if (this.byPart !== null) return true // a partition's reader may hold it
    const b = keyBit(key) & this.mask
    return (this.bits[b >>> 5] & (1 << (b & 31))) !== 0
  }

  // The readers batch b tells, and the delta each is given, into told and
  // deltas (stamp order); their count. Made once for a batch: a numbered
  // node's in the runtime's early pass, before any attach or effect, and
  // then read again at its turn (for: a plain node's is made at its turn
  // only, so it keeps no note of the batch).
  collect(b                , seq        )         {
    if (this.for === b) return this.count
    if (this.count > 0) this.done()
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
    if (this.byPart !== null) hits += this.parts(b, seq, origin)
    if (hits > 1) this.inStampOrder()
    if (this.byText !== null) this.for = b
    return this.count
  }

  // A numbered node's rows against its slots (above): a hit checked against
  // the key cache, a waiting key filed by the add that brings it, a remove's
  // slot back to waiting.
          numbered(rows                        , seq        , origin             )         {
    const dom = this.dom 
    const byKey = this.byKey
    const waiting = this.waiting 
    // data 5, D3: a numbered family files a row by its pair joined
    // (kernel/pairkey.ts), its pair order's text
    const pair = this.pair
    let hits = 0
    for (let i = 0; i < rows.length; i++) {
      const d = rows[i]
      const b = keyBit(d.key) & this.mask
      let s                      = undefined
      if ((this.bits[b >>> 5] & (1 << (b & 31))) !== 0) {
        this.lookups++
        s = byKey.get(d.key)
      }
      // a guard only (above): under B6, with every remove told, a hit's
      // number still names its key
      if (s !== undefined && (pair === null ? dom.textOf(d.key) : pair.orderOf(d.key)) !== s.text) {
        this.wait(s)
        s = undefined
      }
      if (s === undefined) {
        if (waiting.size === 0 || d.op === 'remove') continue
        const t = pair === null ? dom.textOf(d.key) : pair.orderOf(d.key)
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

  // A family's partition readers (data 5, D3): each delta's partition
  // looked up once; each slot touched told one batch of its partition's
  // deltas, in their order (the node's own batch when they are all of it).
  // The number of readers told.
          parts(b                , seq        , origin             )         {
    const by = this.byPart                            
    const pair = this.pair            
    const rows = b.rows
    let hits = 0
    if (rows.length === 1) {
      const s = this.partOf(rows[0], by, pair)
      return s === undefined ? 0 : this.pickPart(s, b, seq, origin)
    }
    let touched                       = null
    for (let i = 0; i < rows.length; i++) {
      const s = this.partOf(rows[i], by, pair)
      if (s === undefined) continue
      if (s.rows === null) {
        s.rows = [rows[i]]
        ;(touched ??= []).push(s)
      } else s.rows.push(rows[i])
    }
    if (touched === null) return 0
    for (let i = 0; i < touched.length; i++) {
      const s = touched[i]
      const rs = s.rows                 
      s.rows = null
      hits += this.pickPart(s, rs.length === rows.length ? b : { seq: b.seq, origin: b.origin, rows: rs, order: undefined, scalar: undefined }, seq, origin)
    }
    return hits
  }

  // The slot of delta d's partition, if it has readers: by the row's tag
  // when the row is in a plain family's store (a remove's is not), else
  // by the partition's id (a lookup counted).
          partOf(d             , by                          , pair          )                          {
    const st = this.store
    if (st !== null && d.op !== 'remove') {
      const at = d.key === st.hot ? st.hotSlot : st.slotOf(d.key) // the row the source just wrote, found once
      if (at !== undefined) {
        const tags = st.tags ?? st.tagsOn()
        const t = tags[at]
        if (typeof t === 'number') {
          if (t === this.epoch) return undefined
        } else if (t !== undefined) {
          const s = t               
          if (!s.gone && s.index === this) return s
        }
        this.lookups++
        const s = by.get(pair.partIdOf(d.key))
        tags[at] = s ?? this.epoch
        return s
      }
    }
    this.lookups++
    return by.get(pair.partIdOf(d.key))
  }

  // (1 when a reader of s is told, as pick() counts a key's slot)
          pickPart(s             , cut                , seq        , origin             )         {
    let hits = 0
    let seen = 0
    for (let r = s.first; r !== null; r = r.next) {
      seen++
      if (r.dead || r.bornSeq === seq) continue
      const o = r.origin
      if (o !== null && o === origin) continue // echo suppression (clause 6)
      this.told[this.count] = r
      this.deltas[this.count++] = cut
      hits = 1
    }
    this.visited += seen
    return hits
  }

  // The readers of slot s that delta d tells, onto told; true if any. A
  // numbered node's readers share one delta made with the text key, made
  // only if one is told.
          pick(s         , d             , seq        , origin             , text         )          {
    let given                     = null
    let seen = 0
    for (let r = s.first; r !== null; r = r.next) {
      seen++
      if (r.dead || r.bornSeq === seq) continue
      const o = r.origin
      if (o !== null && o === origin) continue // echo suppression (clause 6)
      if (given === null) given = text ? (this.pair === null ? textDelta(d, s.text) : pairText(d, this.dom , this.pair)) : d
      this.told[this.count] = r
      this.deltas[this.count++] = given
    }
    this.visited += seen
    return given !== null
  }

  // Readers of more than one key: by stamp (stable, so a reader's deltas
  // keep their order). A few (the usual case: a commit of a few rows) by an
  // insertion sort in place over the two lists, which makes nothing; more
  // by an index sort, so a big batch is not quadratic.
          inStampOrder()       {
    const told = this.told
    const deltas = this.deltas
    const n = this.count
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
    const ix = new Array        (n)
    for (let i = 0; i < n; i++) ix[i] = i
    ix.sort((a, b) => told[a].at - told[b].at || a - b)
    const t = told.slice(0, n)
    const d = deltas.slice(0, n)
    for (let i = 0; i < n; i++) {
      told[i] = t[ix[i]]
      deltas[i] = d[ix[i]]
    }
  }

  // The commit's readers are told: let go of them and their deltas (the
  // lists keep their length, so a commit makes no new ones).
  done()       {
    const n = this.count
    if (n > 0) {
      const told = this.told
      const deltas = this.deltas
      for (let i = 0; i < n; i++) {
        told[i] = NOBODY           
        deltas[i] = NOBODY               
      }
      this.count = 0
    }
    if (this.for !== null) this.for = null
  }
}

// what a told list holds past its commit's entries: no reader, no delta
const NOBODY          = Object.freeze({})

// The filter's hash of a key: an int key's own bits, mixed; a text key's
// length and up to seven of its characters (its last four, its first two,
// its middle one), so it costs the same for any length. Two keys may share
// a bit: the Map decides.
function keyBit(k        )         {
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
// data 5, D3: a numbered family's delta as its readers get it: the row's
// text where its key goes, its partition beside it.
function pairText   (d             , dom           , pair          )              {
  const key = dom.textOf(d.key)
  const partition = pair.partOf(d.key)
  return (d.op === 'add'
    ? { op: 'add', key, row: d.row, partition }
    : d.op === 'remove'
      ? { op: 'remove', key, prev: d.prev, partition }
      : d.deleted === true
        ? { op: 'update', key, row: d.row, prev: d.prev, path: d.path, deleted: true, partition }
        : { op: 'update', key, row: d.row, prev: d.prev, path: d.path, partition })                          
}

function textDelta   (d             , key        )              {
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
// A reader of every row of partition part of n, a node of a family of
// rows in two levels over every row (data 5, D3): told, from the next
// commit (or this one, made outside one), its partition's deltas of each
// commit of n as one batch, by the rules above. The handle is owned by the
// scope it is made in, as connectKey's is.
export function connectPart   (n             , part        , make             )                     {
  n.assertUsable()
  let idx = n.paths
  const made = idx === null
  if (idx === null) idx = n.paths = new PathIndex   (n)
  const r = idx.filePart(part, make, nextStamp(), n.runtime.connectSeq())
  currentScope()?.add(r)
  if (made && !r.dead) backedOf(n)?.effectsMoved()
  return r
}

export function connectKey   (n             , key        , entry             )                     {
  n.assertUsable()
  let idx = n.paths
  const made = idx === null
  let slot = idx === null ? undefined : idx.slotOf(key)
  // a numbered node's new key: its row number now, before anything is made
  // (the backing's numOf() may throw)
  const num = slot === undefined && n.domain !== null && n.numbered ? n.domain.numOfText(String(key)) : key
  if (idx === null) idx = n.paths = new PathIndex   (n)
  if (slot === undefined) slot = idx.file(key, num)
  const r = new KeyReader   (entry, nextStamp(), n.runtime.connectSeq(), slot, idx)
  idx.add(r)
  currentScope()?.add(r)
  // data 5: a backed source's first listener of this kind came (unless a
  // scope that had ended disposed it just above)
  if (made && !r.dead) backedOf(n)?.effectsMoved()
  return r
}
