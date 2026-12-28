// conformance/backing-ref.ts — data's reference backing (BACKING.md section
// 10). Repo-internal: the checks drive it; it is never exported from api/.
//
// It holds a source's rows as encoded bytes (seam/value.ts) by text key and
// keeps every promise of BACKING.md section 3, B1 to B7, the way fero's
// shell must:
//
// - B1. Reads (find, read, numOf, keyOf, size, pass) show the rows as the
//   last take left them. Writes go into an open window and change only the
//   LIVE rows; the TAKEN rows, which reads see, change at take().
// - B2. take() tells the bound Teller: begin(bytes), then one notice per
//   row the window's records reached (or one again per row it changed),
//   then end(), or abort() if a notice threw. A row's one notice folds its
//   records as fero's kernel does since its SURFACE 5.15: the last record's
//   change type and version, bit 3 only when every record left the row as
//   it was, bit 5 when the row was there as the take before left it and is
//   not now, and no notice at all for a row there neither before nor now.
//   With { notices: 'record' } it tells one notice per record of the
//   window instead, as fero's kernel did before; data folds both the same
//   (C7). An empty window tells nothing, and so does a window whose rows
//   were all made and taken out again (its rows are no item: no notice).
// - B3. A notice's flags are fero's SHAPES 10.6 field 1: bits 0 and 1 the
//   change type (0 update, 1 insert, 2 remove), bit 2 the row before
//   follows, bit 3 the record left the row as it was, bit 5 the record took
//   the row out. Bit 4 is never set (fero's proposal, not built).
// - B4. While data listens, a row's first notice in a take carries the row
//   as the take before left it (plen 0: no row before), and its bytes as
//   the take leaves them unless bit 3 or 5 is set. With one notice a row,
//   every notice is a row's first; with { notices: 'record' } later
//   notices of the same row in the take carry no row before, and each
//   carries the row after its own record.
// - B5. listen(on, fields) switches at the next take. A take whose window
//   was open while data did not listen, at any moment since the take
//   before (the take that turns listening on, or one after listening went
//   off and on again, between two takes or inside the take before), sends
//   read-again items instead of notices: one per row its window changed,
//   with the row as of the take before. With { overflow: n }, every n-th
//   take with rows tells some of its rows as read-again items beside
//   notices (or lean notices) for the others, as fero's ROWSTORE part 5
//   hands them out when a region's window overflows: a row is told one way
//   or the other, never both. Which rows is fixed by their text keys and
//   the count of takes with rows, so two numberings given the same writes
//   in the same takes choose the same rows.
// - B6. A row number keeps its key while data may hold it: by default a
//   removed row keeps its number and key, and the same key coming back
//   gets the same number (fero's slice 1). With { reuse: true } a number
//   whose remove a take has told goes to the next new key, as places freed
//   in fero's slice 3 do, but never in the take that told the remove
//   (ROWSTORE part 6): that add's notice says there was no row before.
// - B7. While nothing listens, notices are lean: flags, number and version
//   only, no bytes and no row before. With { lean: 'unnamed' } such a take
//   is told by begin and end alone, and with { lean: 'silent' } not at all:
//   B7 allows both, and data must keep right through each.
//
// The writes follow data's own laws exactly (kernel/node.ts): a field write
// is pathCopy, a field remove pathDelete, and a write whose leaf is already
// the value written (Object.is), or a remove that finds nothing to remove,
// leaves the row as it was: its notice sets bit 3, and the version still
// moves. A whole-row set compares the whole row by Object.is, so a set over
// an equal primitive is "same" and a set of an object never is. A whole
// remove of a row not there, or any remove on a row not there, is no
// record at all (no notice, no version). A field write on a row not there
// throws, as data's does. Each record's version is the counter's next
// number (nextVersion), or the one passed with the write.
//
// Where it differs from fero's kernel as built (its step B8). It follows
// data's laws and data's asks, so a check over it shows what data does with
// a backing that keeps every promise; where the kernel differs, C2's writes
// keep out of the case or the case is data's ask of fero:
// - Floats. It encodes every number that is not a whole i32 as a float
//   (tag 6) and compares a whole-row set by Object.is. The kernel refuses
//   tag 6 until its step B11.
// - Bit 2 (the row before, B4, with plen 0 for "no row") and B5's
//   read-again take are data's asks of fero (BACKING.md section 13), not
//   built in the kernel; it sends both.
// - A field write on a row that is not there throws here, as data's own
//   write does; the kernel's judge refuses the record instead.
// - Below an array it keeps data's law (pathCopy keeps the array and sets
//   the name on its copy), where the kernel makes a clean {}. So C2 writes
//   no field below an array.
// - Inherited names: data's leafAt reads a name a row inherits (such as
//   'constructor' or 'toString') when it judges a write the same; the
//   kernel's rows inherit nothing. So C2 writes no field with such a name.
// - Change type 1: insert() sends it for any whole set, over a live row
//   too, only so that data is seen not to read add or update from the
//   change type; the kernel gives type 1 to a row it makes.
// - Versions are a counter here (or the number a write passes); the
//   kernel's is a record's place in its log. data treats both as opaque.
//
// Row numbers come from a numbering policy: 'arrival' numbers keys 0, 1, 2
// in the order they first come; { seed } gives the n-th new key the n-th
// number of a seeded permutation, so two backings can number the same rows
// in two orders (BACKING.md C4). A pass visits rows in number order. A take
// tells its rows in the order they first changed, or with { tell: 'number' }
// in their numbers' order, so the rows of one commit can come in two orders
// too (C4 gives B that).
//
// Rows in two levels (data 5, D3; { pairs: true }): a row is named by its
// pair, partition then row, each any text. The test's side names it by the
// pair joined (pairKey, kernel/pairkey.ts's join), as data's own key inside
// a plain source of two levels; data's side is RowBacking<'grouped'>:
// find(part, key, out) and numOf(part, key) by pair, read() and pass() fill
// the row's partition beside its key, partOf(num) beside keyOf(num), and
// pass(out, visit, part) visits that partition's rows only (fero's call 6,
// form 3), in number order. Numbering, B6 and every other promise are the
// same, by pair. It counts its passes and the rows each visits, whole and
// by partition (calls.pass, calls.passPart, visits, partVisits).
//
// To catch a reader that keeps bytes too long, the backing reuses its
// buffers: each read copies the row into one shared read buffer, at an
// offset that changes, and each take writes into one take buffer, cleared
// first, that the next take overwrites. With { nodeBuffers: true } both
// are Node Buffers, as a native shell's may be, to catch a reader that
// copies with slice() (a Buffer's slice shares memory).

                                                                                
import { BEFORE, SAME, OUT } from '../seam/backing.js'
import { joinPair, partOfKey, rowOfKey } from '../kernel/pairkey.js'
import { encodeValue, decodeValue } from '../seam/value.js'
import { pathCopy, pathDelete, leafAt } from '../kernel/node.js'
                                                
import { Rand } from './value-kit.js'

                                                             

// A row's name on the test's side of a backing of rows in two levels.
export const pairKey = (part        , row        )         => joinPair(part, row)

                                 
                                
                                                                           
                                               
                                                   
                                                                        
                          
                                                                           
                                                                         
                                                            
                                
                                                                       
                                                  
                          
                                                                         
                                                                          
                                                                       
                            
                                     
                                                                    
                                                                       
                                                               
                                               
                                                                         
                                                                    
                   
                            
                                                                         
                                                                         
                                                                        
                                  
                                     
 

// One record of the open window.
               
                      
                          
                        
                       
                      
                                                                              
 

// What a take told data.
                             
                                                      
                                                                         
                                                         
 

const BLOCK = 64 // a seeded permutation numbers keys in blocks of 64 numbers

// A row's one notice in a take (B2, one notice a row): its last record's
// change type, version and row after; bit 3 only if every record left the
// row as it was; bit 5 if the row was there as the take before left it and
// is not there now. null: there neither before nor now, so no notice.
                  
                          
                        
                       
                      
                                   
 

// The window's records folded into one notice a row, in the order the rows
// first changed (the window's order).
function fold(win                , before                                        )                             {
  const last = new Map             ()
  const same = new Map                 ()
  for (const r of win) {
    last.set(r.num, r)
    same.set(r.num, (same.get(r.num) ?? true) && r.same)
  }
  const out = new Map                       ()
  for (const [num, r] of last) {
    const was = before.get(num) != null
    const is = r.after !== null
    out.set(num, !was && !is ? null : { type: r.type, same: same.get(num)           , out: was && !is, ver: r.ver, after: r.after })
  }
  return out
}

// An overflowing take tells a row as a read-again item when this is true:
// by the row's text key and the count of takes with rows, so the same rows
// on every numbering, and other rows from one such take to the next.
function pickByKey(key        , take        )          {
  let h = take
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0
  return (h & 2) === 0
}

export class RefBacking                                              {
  // the counter each record takes its version from, unless one is passed
  nextVersion = 1
  // every call data makes, counted (the one-read pins and C6 read these);
  // passPart: the passes over one partition (two levels)
           calls = { bind: 0, size: 0, find: 0, read: 0, numOf: 0, keyOf: 0, partOf: 0, pass: 0, passPart: 0, listen: 0 }
  // the rows the passes visited: every pass's, and the passes over one partition's
  visits = 0
  partVisits = 0
           pairs         
  // two levels: the numbers given in each partition (a number given again
  // to another key leaves its old partition)
                   byPart = new Map                     ()
           listens                                                      = []
  // the last take's records that changed their row (no bit 3), by text key,
  // however the take told them: with one notice a row, a row's changing
  // records fold into one notice (C2's second difference reads these)
           changing = new Map                ()

          teller                = null
                   rand             
          perm           = []
          arrivals = 0
                   keyNum = new Map                ()
                   numKey                         = []
                   reuse         
                   byNumber         
                   lean                               
                   overflow        
                   each                  
          takesWithRows = 0
  // numbers whose remove a take has told, in that order: a new key takes
  // the first (reuse only)
                   freed = new Set        ()
  // the live rows (the open window applied) and the taken rows (reads)
                   live                                    = []
                   liveVer           = []
                   taken                                    = []
                   takenVer           = []
          takenSize = 0
          window        = []
  // listening: what data asked for, and what the last take used
          wantOn = false
          wantFields                           = null
          on = false
  // the open window had listening off at some moment (B5): set by
  // listen(false), and by a take made while nothing listened; cleared by a
  // take made while data listens
          offInWindow = true
          passing = 0
          telling = false
                   alloc                           
          takeBuf            
          takeUsed = 0
          readBuf            
          readFlip = 0

  constructor(opts                 = {}) {
    const n = opts.numbering ?? 'arrival'
    this.rand = n === 'arrival' ? null : new Rand(n.seed)
    this.alloc = opts.nodeBuffers === true ? (size) => Buffer.alloc(size) : (size) => new Uint8Array(size)
    this.reuse = opts.reuse === true
    this.byNumber = opts.tell === 'number'
    this.lean = opts.lean ?? 'told'
    this.overflow = opts.overflow ?? 0
    this.each = opts.notices ?? 'row'
    this.pairs = opts.pairs === true
    this.takeBuf = this.alloc(256)
    this.readBuf = this.alloc(256)
    if (opts.rows) {
      if (this.pairs)
        for (const p of Object.keys(opts.rows)) {
          const rows = opts.rows[p]                           
          for (const r of Object.keys(rows)) this.set(pairKey(p, r), rows[r])
        }
      else for (const k of Object.keys(opts.rows)) this.set(k, opts.rows[k])
      this.take()
    }
  }

  // ── the test's side: writes into the open window ──────────────────────────

  // A whole-row set (change type 0): makes the row, or replaces it.
  set(key        , value         , ver         )       {
    this.whole(key, value, ver, 0)
  }

  // The same law as set(), with change type 1 (fero's insert): data must
  // not read add or update from the change type (BACKING.md B4).
  insert(key        , value         , ver         )       {
    this.whole(key, value, ver, 1)
  }

  // A field write: path names a field inside the row (path [] is set()).
  write(key        , path      , value         , ver         )       {
    if (path.length === 0) return this.set(key, value, ver)
    const n = this.keyNum.get(key)
    const cur = n === undefined ? null : this.live[n] ?? null
    if (n === undefined || cur === null)
      throw new Error(`ref backing: a field write at [${key}.${path.join('.')}] — the row is not there`)
    const prev = decodeValue(cur, 0, cur.length)
    if (Object.is(leafAt(prev, path), value)) {
      this.record(n, 0, true, false, ver, cur)
      return
    }
    const bytes = encodeValue(pathCopy(prev, path, value)) // refuses before anything changes
    this.record(n, 0, false, false, ver, bytes)
  }

  // A whole remove (no path) or a field remove. Nothing happens on a row
  // that is not there.
  remove(key        , path       , ver         )       {
    const n = this.keyNum.get(key)
    const cur = n === undefined ? null : this.live[n] ?? null
    if (n === undefined || cur === null) return
    if (path === undefined || path.length === 0) {
      this.record(n, 2, false, true, ver, null)
      return
    }
    const next = pathDelete(decodeValue(cur, 0, cur.length), path) // throws on an array element, before any change
    if (next === null) this.record(n, 2, true, false, ver, cur)
    else this.record(n, 2, false, false, ver, encodeValue(next))
  }

  // Records written since the last take.
  get windowSize()         {
    return this.window.length
  }

  // What data asked for last, and what the last take used.
  get listening()                                                                                                     {
    return { asked: this.wantOn, fields: this.wantFields, lastTake: this.on }
  }

          whole(key        , value         , ver                    , type       )       {
    const bytes = encodeValue(value) // refuses before anything changes
    let n = this.keyNum.get(key)
    const cur = n === undefined ? null : this.live[n] ?? null
    if (n !== undefined && cur !== null && Object.is(decodeValue(cur, 0, cur.length), value)) {
      this.record(n, type, true, false, ver, cur)
      return
    }
    if (n === undefined) n = this.give(key)
    this.record(n, type, false, false, ver, bytes)
  }

          record(num        , type           , same         , out         , ver                    , after                   )       {
    const v = ver ?? this.nextVersion++
    if (after !== null) this.freed.delete(num) // its own key came back: the number stays its
    this.live[num] = after
    this.liveVer[num] = after === null ? NaN : v
    this.window.push({ num, type, same, out, ver: v, after })
  }

  // A new key's number: a freed one first (reuse), else by the numbering
  // policy.
          give(key        )         {
    let n        
    if (this.freed.size > 0) {
      n = this.freed.values().next().value          
      this.freed.delete(n)
      const old = this.numKey[n]
      if (old !== undefined) {
        this.keyNum.delete(old) // the old key, if it comes back, gets a new number
        if (this.pairs) this.byPart.get(partOfKey(old))?.delete(n)
      }
      this.keyNum.set(key, n)
      this.numKey[n] = key
      this.filePart(key, n)
      return n
    }
    if (this.rand === null) n = this.arrivals
    else {
      const i = this.arrivals % BLOCK
      if (i === 0) {
        const base = this.arrivals
        const block = Array.from({ length: BLOCK }, (_, j) => base + j)
        for (let j = BLOCK - 1; j > 0; j--) {
          const r = this.rand.int(j + 1)
          ;[block[j], block[r]] = [block[r], block[j]]
        }
        this.perm = block
      }
      n = this.perm[i]
    }
    this.arrivals++
    this.keyNum.set(key, n)
    this.numKey[n] = key
    this.filePart(key, n)
    return n
  }

  // two levels: a number into its partition's set
          filePart(key        , n        )       {
    if (!this.pairs) return
    const p = partOfKey(key)
    let set = this.byPart.get(p)
    if (set === undefined) this.byPart.set(p, (set = new Set()))
    set.add(n)
  }

  // ── the take ───────────────────────────────────────────────────────────────

  take()             {
    if (this.passing > 0) throw new Error('ref backing: a take during a pass (B1: a pass is whole and of one take)')
    if (this.telling) throw new Error('ref backing: a take while a take is being told (B2)')
    // a stable sort: one row's records keep their order
    const win = this.byNumber ? this.window.slice().sort((a, b) => a.num - b.num) : this.window
    this.window = []
    this.changing.clear()
    for (const r of win) {
      const k = this.numKey[r.num]          
      if (!r.same) this.changing.set(k, (this.changing.get(k) ?? 0) + 1)
    }
    const listenNow = this.wantOn
    const again = listenNow && this.offInWindow
    this.on = listenNow
    // the next window opens now: off from its start if nothing listens (a
    // listen(false) told while this take is told counts for it too)
    this.offInWindow = !listenNow
    // the rows the window changed, in first-change order (or number order),
    // each with the row as the last take left it (the row data was last told)
    const before = new Map                           ()
    for (const r of win) if (!before.has(r.num)) before.set(r.num, this.taken[r.num] ?? null)
    // an overflowing take: the rows it tells as read-again items
    if (win.length > 0) this.takesWithRows++
    const over = this.overflow > 0 && win.length > 0 && this.takesWithRows % this.overflow === 0
    const readAgain = (num        )          => over && pickByKey(this.numKey[num]          , this.takesWithRows)

    // the take's bytes: one buffer, cleared and reused (the shell may reuse it)
    this.takeBuf.fill(0, 0, this.takeUsed)
    this.takeUsed = 1 // offset 0 holds nothing, so no reader can count on at 0
    const items                 = []
    let kind                    
    let agains = 0
    const t = ()         => this.teller          
    // a row's read-again item, with the row as of the take before
    const againItem = (num        )       => {
      const [pat, plen] = this.put(before.get(num)                     )
      agains++
      items.push(() => t().again(num             , pat, plen))
    }
    if (win.length === 0) kind = 'none'
    else if (again) {
      kind = 'again' // B5: the window was open while data did not listen
      for (const num of before.keys()) againItem(num)
    } else if (listenNow && this.each === 'row') {
      kind = 'notices'
      for (const [num, f] of fold(win, before)) {
        if (readAgain(num)) {
          againItem(num) // an overflow: the row once, read again
          continue
        }
        if (f === null) continue // made and taken out again: no notice
        const flags = f.type | BEFORE | (f.same ? SAME : 0) | (f.out ? OUT : 0)
        const [at, len] = f.same || f.out ? [-1, 0] : this.put(f.after)
        const [pat, plen] = this.put(before.get(num)                     )
        items.push(() => t().notice(flags, num             , f.ver, at, len, pat, plen))
      }
    } else if (listenNow) {
      kind = 'notices'
      const told = new Set        ()
      for (const r of win) {
        const first = !told.has(r.num)
        told.add(r.num)
        if (readAgain(r.num)) {
          if (first) againItem(r.num) // an overflow: the row once, read again
          continue
        }
        const flags = r.type | (first ? BEFORE : 0) | (r.same ? SAME : 0) | (r.out ? OUT : 0)
        const [at, len] = r.same || r.out ? [-1, 0] : this.put(r.after)
        const [pat, plen] = first ? this.put(before.get(r.num)                     ) : [-1, 0]
        items.push(() => t().notice(flags, r.num             , r.ver, at, len, pat, plen))
      }
    } else {
      kind = 'lean' // B7: lean notices, or begin and end alone, or nothing
      if (this.lean === 'told' && this.each === 'row') {
        for (const [num, f] of fold(win, before)) {
          if (readAgain(num)) {
            againItem(num) // an overflow while nothing listens: data reads none of it
            continue
          }
          if (f === null) continue
          const flags = f.type | (f.same ? SAME : 0) | (f.out ? OUT : 0)
          items.push(() => t().notice(flags, num             , f.ver, -1, 0, -1, 0))
        }
      } else if (this.lean === 'told') {
        const told = new Set        ()
        for (const r of win) {
          const first = !told.has(r.num)
          told.add(r.num)
          if (readAgain(r.num)) {
            if (first) againItem(r.num) // an overflow while nothing listens: data reads none of it
            continue
          }
          const flags = r.type | (r.same ? SAME : 0) | (r.out ? OUT : 0)
          items.push(() => t().notice(flags, r.num             , r.ver, -1, 0, -1, 0))
        }
      }
    }

    // the taken rows switch now: reads made while the take is told show it (B1)
    for (const num of before.keys()) {
      const had = this.taken[num] != null
      const has = this.live[num] != null
      this.taken[num] = this.live[num] ?? null
      this.takenVer[num] = this.liveVer[num]
      this.takenSize += (has ? 1 : 0) - (had ? 1 : 0)
      // B6: a number freed by this take goes to another key only in a later one
      if (this.reuse && !has) this.freed.add(num)
    }

    // a take with rows but no item (each row made and taken out again, told
    // one notice a row) tells nothing, as fero's kernel gives no kind 7
    // item for it; a lean take told 'unnamed' is begin and end alone
    const told = kind !== 'none' && (items.length > 0 || (kind === 'lean' && this.lean === 'unnamed')) && !(kind === 'lean' && this.lean === 'silent')
    if (this.teller !== null && told) {
      this.telling = true
      try {
        this.teller.begin(this.takeBuf)
        // B2: every begin is closed by end or abort, on every path. A notice
        // that throws has already broken the source; the abort says so too.
        try {
          for (const tell of items) tell()
        } catch (e) {
          this.teller.abort(`a notice threw: ${(e         ).message}`)
          throw e
        }
        this.teller.end() // may throw clause 4's AggregateError after a completed commit
      } finally {
        this.telling = false
      }
    }
    return { kind, items: items.length, again: agains }
  }

  // Bytes into the take buffer: [offset, length]; null is "no row" (length 0).
          put(b                   )                   {
    const at = this.takeUsed
    if (b === null) return [at, 0]
    if (at + b.length > this.takeBuf.length) {
      let size = this.takeBuf.length * 2
      while (size < at + b.length) size *= 2
      const next = this.alloc(size)
      next.set(this.takeBuf.subarray(0, at))
      this.takeBuf = next
    }
    this.takeBuf.set(b, at)
    this.takeUsed = at + b.length
    return [at, b.length]
  }

  // ── RowBacking: what data calls ────────────────────────────────────────────

  bind(t        )       {
    this.calls.bind++
    if (this.teller !== null) throw new Error('ref backing: bind() is called once')
    this.teller = t
  }

  size()         {
    this.calls.size++
    return this.takenSize
  }

  // one level find(key, out); two levels find(part, key, out)
  find(a        , b                  , c          )          {
    this.calls.find++
    const [key, out] = this.pairs ? [pairKey(a, b          ), c           ] : [a, b           ]
    const n = this.keyNum.get(key)
    return n !== undefined && this.fill(n, out, false)
  }

  read(num           , out         )          {
    this.calls.read++
    return this.fill(num, out, true)
  }

  // one level numOf(key); two levels numOf(part, key)
  numOf(a        , b         )                 {
    this.calls.numOf++
    const key = this.pairs ? pairKey(a, b          ) : a
    const n = this.keyNum.get(key)
    return n !== undefined && this.taken[n] != null ? (n             ) : -1
  }

  keyOf(num           )                     {
    this.calls.keyOf++
    const k = this.numKey[num]
    return k === undefined || !this.pairs ? k : rowOfKey(k)
  }

  partOf(num           )                     {
    this.calls.partOf++
    const k = this.numKey[num]
    return k === undefined || !this.pairs ? undefined : partOfKey(k)
  }

  // every live row; two levels, given a partition, its rows only (in number
  // order both)
  pass(out         , visit            , part         )       {
    this.passing++
    try {
      if (part !== undefined && this.pairs) {
        this.calls.passPart++
        const set = this.byPart.get(part)
        if (set === undefined) return
        const nums = [...set].sort((x, y) => x - y)
        for (const n of nums)
          if (this.fill(n, out, true)) {
            this.partVisits++
            visit()
          }
        return
      }
      this.calls.pass++
      const last = this.numKey.length
      for (let n = 0; n < last; n++)
        if (this.fill(n, out, true)) {
          this.visits++
          visit()
        }
    } finally {
      this.passing--
    }
  }

  listen(on         , fields                          )       {
    this.calls.listen++
    this.listens.push({ on, fields })
    this.wantOn = on
    this.wantFields = fields
    if (!on) this.offInWindow = true
  }

  // A taken row into `out`, its bytes copied into the shared read buffer.
          fill(n        , out         , withKey         )          {
    const b = this.taken[n]
    if (b == null) return false
    const at = 1 + 2 * (this.readFlip ^= 1)
    if (at + b.length > this.readBuf.length) this.readBuf = this.alloc(2 * (at + b.length))
    this.readBuf.set(b, at)
    out.num = n             
    if (withKey) {
      const k = this.numKey[n]          
      if (this.pairs) {
        out.key = rowOfKey(k)
        out.part = partOfKey(k)
      } else out.key = k
    }
    out.ver = this.takenVer[n]
    out.buf = this.readBuf
    out.at = at
    out.len = b.length
    return true
  }
}
