// kernel/bytes.ts — a store's bytes a row (data 5, fero's data-store.9;
// STATUS.md, "fero's slice 4, part 2: a store's bytes a row").
//
// "A store reports how many bytes it keeps a row, so a hold can be judged
// against the memory limit before it opens." fero's memory guard asks a
// plain source's store at a hold's open and multiplies the answer by the
// rows the hold will bring. bytesPerRow(src) is what the store keeps,
// divided by its live rows:
// - each live row as held: every value it reaches, walked (texts, numbers,
//   objects and arrays with their slots, the parts nested in them, bytes);
// - its key's text, and the key Map, the two slot arrays, the version
//   column, an array-born source's order, an adopted object's own table and
//   its key list, with their spare room; the slots of removed rows not yet
//   compacted, whose keys' texts are kept until then;
// - data 5, D3: over rows in two levels (one store a source, its rows keyed
//   by the pair joined), the partition index too: each partition's Set of
//   keys and its text, a share of them a row (partShare), and the index's
//   Map, its room and each Set's as V8 grows a table that only gains keys
//   (setBytes).
// Left out: views, handles, closures, a batch's pending writes, the path
// index's tag column (its readers'), and what a source holds whatever its
// size (its node, its handle, its tables while empty). A value reached
// twice is counted each time: the safe side.
//
// The costs are V8's on 64-bit Node (fields of 8 bytes), for values made as
// fero's client codec and data's decodeValue make them: an object made empty
// and filled a field at a time, an array filled by push. Each was read on
// Node 22 (V8 12.4) as heapUsed plus arrayBuffers after full collections.
// A value made otherwise may be smaller (an object literal fits its fields,
// an array literal its items) and is then overcounted; a text V8 keeps as a
// chain of pieces (`s += c` past 12 characters) is bigger than counted.
//
// The rows are not all walked: past WHOLE live rows, DRAWS are drawn, one
// in each of DRAWS equal runs of the slots by a fixed-seed xorshift32, so
// every part of the store is drawn from and two calls on the same rows read
// the same rows; a draw on a removed row's slot is skipped. What a sample of
// a fixed size cannot see: rows in a run of slots no draw meets (the widest
// about 0.76 % of the slots, 759 at 100,000, the same slots at every call);
// a number V8 boxes in a field of too few rows to be drawn, which boxes the
// field's integers in every row of its hidden class (numberField); and
// hidden classes the whole process shares, a field boxed by other rows of
// the same shape. A call walks PARTS parts at most (a value walked or
// a key listed), each row read an equal share: a long array is walked in
// part and scaled, the rows past the parts are not walked, and the rows are
// walked in an order that spreads every prefix over the store (walk()).
// The tables are worked out from their lengths; the key Map's
// room, which V8 does not tell, from the two numbers the store keeps for it
// (store.ts, room and gone). It reads; it changes nothing (an adopted
// object's key list is made once, as the first each() makes it).

                                                  
                                           
import { partEscOf } from './pairkey.js'

export const WHOLE = 1024 // a store of this many live rows or fewer is walked whole
export const DRAWS = 256 // past them, the rows drawn
export const PARTS = 131_072 // parts a call walks at most (2^17): values walked and keys listed
const DEEP = 64 // parts deeper than this are not counted (sameContent stops there too)
export const SEED = 0x2545f491 // the draws' generator, the same at every call
const WIDE = /[^\0-\xff]/ // a character V8 cannot keep in one byte
const NODE_KEY = Symbol.for('data.v4.node')
const OBJECT_PROTO = Object.prototype

export function bytesPerRow(src                 )                     {
  const st = src.store
  const live = st.size
  if (live === 0) return undefined
  let read = 0 // the rows read, put in ROWS
  let keys = 0 // their keys' bytes
  let held = 0 // the key texts the store holds (live, and removed slots')
  let shares = 0 // the rows' shares of their partitions in the index (two levels)
  let tables = 0
  if (st.ident) {
    // array-born, its array the slots: key i is slot i, no key kept
    const slots = st.slots
    const len = slots.length
    if (len <= WHOLE) for (let s = 0; s < len; s++) ROWS[read++] = slots[s]
    else {
      let x = SEED
      for (let j = 0; j < DRAWS; j++) {
        x ^= x << 13
        x ^= x >>> 17
        x ^= x << 5
        ROWS[read++] = slots[Math.floor(((j + (x >>> 0) / 4294967296) * len) / DRAWS)]
      }
    }
    tables = arrayBytes(len)
  } else if (st.obj !== null) {
    // an adopted object: the object is the table, its key list the order
    const obj = st.obj
    const okeys = st.okeysOf()
    const len = okeys.length
    if (len <= WHOLE)
      for (let i = 0; i < len; i++) {
        ROWS[read++] = obj[okeys[i]]
        keys += textBytes(okeys[i])
      }
    else {
      let x = SEED
      for (let j = 0; j < DRAWS; j++) {
        x ^= x << 13
        x ^= x >>> 17
        x ^= x << 5
        const k = okeys[Math.floor(((j + (x >>> 0) / 4294967296) * len) / DRAWS)]
        ROWS[read++] = obj[k]
        keys += textBytes(k)
      }
    }
    held = len
    tables = fieldsBytes(len) + listBytes(len)
  } else {
    // the key Map: rows by slot, keys by slot, the Map from key to slot
    const slots = st.slots
    const slotKey = st.slotKey
    const keySlot = st.keySlot
    const parts = st.parts
    const len = slots.length
    if (live <= WHOLE)
      keySlot.forEach((s, k) => {
        ROWS[read++] = slots[s]
        keys += keyBytes(k)
        if (parts !== null) shares += partShare(parts, k          )
      })
    else {
      let x = SEED
      for (let j = 0; j < DRAWS; j++) {
        x ^= x << 13
        x ^= x >>> 17
        x ^= x << 5
        const s = Math.floor(((j + (x >>> 0) / 4294967296) * len) / DRAWS)
        const row = slots[s]
        // A draw on a removed row's slot is skipped: the mean is over the
        // live draws (passing it to the next live slot gave the first row
        // after a run of removed slots every draw in the run). A removed
        // row leaves undefined in its slot (a live row may be undefined
        // too), so only such a slot is looked up in the Map: a cache miss or
        // two less a draw at 10^6 rows.
        if (row === undefined && keySlot.get(slotKey[s]) !== s) continue
        ROWS[read++] = row
        keys += keyBytes(slotKey[s])
        if (parts !== null) shares += partShare(parts, slotKey[s]          )
      }
      // No draw live (the store compacts once half its slots are removed,
      // so only removes that fall on the draws themselves do this): the
      // first live rows of the key Map, as many as the draws.
      if (read === 0)
        for (const [k, s] of keySlot) {
          ROWS[read++] = slots[s]
          keys += keyBytes(k)
          if (parts !== null) shares += partShare(parts, k          )
          if (read === DRAWS) break
        }
    }
    held = len // every slot keeps its key until the slots are compacted
    tables = mapBytes(st.room) + 2 * arrayBytes(len)
    if (parts !== null) tables += mapBytes(pow2(parts.size)) // the partition index's Map (setBytes says its room)
  }
  let mean = 0
  try {
    mean = walk(read)
  } finally {
    ROWS.fill(undefined, 0, read)
    doubles = null
  }
  if (st.vers !== null) tables += st.vers.byteLength
  if (src.order !== null) tables += arrayBytes(src.order.length)
  return Math.ceil((live * (mean + shares / read) + held * (keys / read) + tables) / live)
}

// data 5, D3: a row's share of its partition in a source of rows in two
// levels (kernel/grouped.ts): the partition's Set of keys and its text, the
// Map's key, over the partition's rows. So the mean of the shares of rows
// drawn evenly is the index's bytes a row, however the partitions' sizes
// spread, with no walk of the partitions; a store walked whole sums them
// exactly. The keys in the Set are the key Map's own texts (counted with
// the keys), and the Map's room is a table.
function partShare(parts                          , k        )         {
  const p = partEscOf(k)
  const set = parts.get(p)
  if (set === undefined) return 0
  return (setBytes(set.size) + partTextBytes(k, p.length)) / set.size
}

// A Set of n keys made empty and added to (store.ts): its object and its
// table, 2 slots an entry and a bucket for two, its room the power of two
// at or above n (at least 4), as V8 grows one that only gains keys. A
// table that lost keys may keep more room, up to four times its keys, as
// V8 halves one only below a quarter full: up to 60 B a row more for the
// Sets, and 56 for the index's Map when a partition is a row. The 25 %
// line cannot tell that from the heap, so no counter is kept for them, as
// the store keeps one for its key Map (room and gone).
function setBytes(n        )         {
  return 72 + 20 * pow2(n)
}

// The index's key: a partition's escaped text, cut from the joined key of
// the partition's first row, as wide as that key (one or two bytes a
// character). From 13 characters V8 keeps the cut as a slice of 32 B
// pointing into the joined key, else as a text of its own; '' and one
// character below U+0100 are shared.
function partTextBytes(k        , n        )         {
  if (n === 0 || (n === 1 && k.charCodeAt(0) < 256)) return 0
  if (n >= 13) return 32
  return ceil8(16 + (WIDE.test(k) ? 2 * n : n))
}

const ROWS            = [] // the rows a call reads, emptied at its end
let doubles                     = null // the field names seen holding a number V8 boxes
let fresh = false // a name joined doubles while the row was walked
let left = 0 // the parts the row being walked may still walk
let spent = 0 // the parts the call has spent: values walked and keys listed
export const last = { rows: 0, parts: 0 } // what the last call walked: rows, parts

// The bytes of the rows in ROWS, over the rows walked (the call's mean).
// A call spends PARTS parts at most, each row an equal share; it stops
// walking rows once they are spent, so it walks the rows in an order whose
// every prefix is spread over the store: the draws' runs in bit-reversed
// order. A name that joins doubles counts every number under it boxed from
// then on, so the rows walked before the last row in which a name joined
// are walked again, every name known.
function walk(read        )         {
  const share = Math.max(1, Math.floor(PARTS / read))
  let bits = 0
  while (1 << bits < read) bits++
  doubles = null
  spent = 0
  let rows = 0
  let walked = 0
  let upTo = -1 // the place in the order of the last row in which a name joined doubles
  let before = 0 // the rows' bytes up to it
  for (let t = 0; t < 1 << bits; t++) {
    const i = reversed(t, bits)
    if (i >= read) continue
    if (walked > 0 && spent >= PARTS) break
    fresh = false
    rows += rowBytes(ROWS[i], share)
    walked++
    if (fresh) {
      upTo = t
      before = rows
    }
  }
  if (upTo >= 0) {
    let again = 0
    for (let t = 0; t <= upTo; t++) {
      const i = reversed(t, bits)
      if (i < read) again += rowBytes(ROWS[i], share)
    }
    rows += again - before
  }
  last.rows = walked
  last.parts = spent
  return rows / walked
}

function rowBytes(v         , share        )         {
  left = share - 1
  const b = valueBytes(v, 0)
  spent += share - left
  return b
}

// t's low `bits` bits in reverse order
function reversed(t        , bits        )         {
  let r = 0
  for (let b = 0; b < bits; b++) {
    r = (r << 1) | (t & 1)
    t >>= 1
  }
  return r
}

// ── what V8 keeps for a value (bytes) ────────────────────────────────────────

function valueBytes(v         , depth        )         {
  switch (typeof v) {
    case 'string':
      return textBytes(v)
    case 'number':
      return small(v) ? 0 : 16 // a heap number, where V8 boxes it
    case 'object':
      return v === null ? 0 : partBytes(v, depth + 1)
    case 'bigint':
      return 24
    case 'function':
      return 56
    default:
      return 0 // undefined, a boolean, a symbol: in the slot
  }
}

// An integer V8 keeps in the slot itself (a Smi: 32 bits on 64-bit Node).
function small(v        )          {
  return (v | 0) === v && (v !== 0 || 1 / v > 0)
}

// 16 + a byte a character when each is below U+0100, else two, rounded up
// to 8. '' and one character below U+0100 are shared.
function textBytes(s        )         {
  const n = s.length
  if (n === 0 || (n === 1 && s.charCodeAt(0) < 256)) return 0
  return ceil8(16 + (WIDE.test(s) ? 2 * n : n))
}

function keyBytes(k        )         {
  return typeof k === 'string' ? textBytes(k) : typeof k === 'number' ? (small(k) ? 0 : 16) : 0
}

function partBytes(o        , depth        )         {
  if (depth > DEEP) return 0
  if (ArrayBuffer.isView(o)) return bufferBytes(o.byteLength)
  if (Array.isArray(o)) return o.length > left ? strideBytes(o, depth) : itemsBytes(o, depth)
  const p = Object.getPrototypeOf(o)
  // a class's instance, a Date, a Map, a data handle: not walked
  if (p !== OBJECT_PROTO && (p !== null || (o                           )[NODE_KEY] !== undefined)) return 56
  let f = 0 // fields walked
  let all = 0 // keys listed
  let fields = 0
  for (const k in o) {
    if (all++ === 0) {
      const c = k.charCodeAt(0)
      if (c >= 48 && c <= 57) return indexedBytes(o                           , depth) // V8 lists index keys first
    }
    if (left <= 0 && f > 0) continue
    left--
    f++
    const v = (o                           )[k]
    fields += typeof v === 'number' ? numberField(k, v) : valueBytes(v, depth)
  }
  spent += all
  return fieldsBytes(all) + (f === all ? fields : (fields * all) / f)
}

// An array's items, every one while the row's parts last; an item that
// would walk past them, and the items after it, at the mean of those
// walked. A sparse array is counted as if dense: far over, the safe side.
function itemsBytes(a                    , depth        )         {
  const n = a.length
  let items = 0 // what the items reach
  let boxes = 0 // the numbers V8 boxes, unless every item is a number and the array can grow
  let numbers = true
  for (let i = 0; i < n; i++) {
    const x = a[i]
    left--
    if (typeof x === 'number') {
      if (!small(x)) boxes += 16
    } else {
      numbers = false
      if (left <= 0 && i > 0 && typeof x === 'object' && x !== null) {
        items = (items * n) / i
        boxes = (boxes * n) / i
        break
      }
      items += valueBytes(x, depth)
    }
  }
  return arrayBytes(n) + items + boxed(a, numbers, boxes)
}

// More items than the row's parts left: the first, then as many more as the
// parts left fit at the first one's cost, spread evenly over the rest,
// scaled to all the items.
function strideBytes(a                    , depth        )         {
  const n = a.length
  if (n === 0) return arrayBytes(0)
  let items = 0
  let boxes = 0
  let numbers = true
  const x0 = a[0]
  const had = left--
  if (typeof x0 === 'number') {
    if (!small(x0)) boxes = 16
  } else {
    numbers = false
    items = valueBytes(x0, depth)
  }
  const rest = n - 1
  const k = left > 0 ? Math.min(rest, Math.floor(left / (had - left))) : 0
  let t = 0
  for (; t < k; t++) {
    const x = a[1 + Math.floor((t * rest) / k)]
    left--
    if (typeof x === 'number') {
      if (!small(x)) boxes += 16
    } else {
      numbers = false
      if (left <= 0 && typeof x === 'object' && x !== null) break
      items += valueBytes(x, depth)
    }
  }
  return arrayBytes(n) + (items * n) / (t + 1) + boxed(a, numbers, (boxes * n) / (t + 1))
}

// V8 keeps an array of numbers only unboxed while it can grow: frozen,
// sealed or not extensible (data freezes the rows it hands out, and
// decodeValue every array it makes), each number it boxes is a box, as in
// an array that holds anything else.
function boxed(a                    , numbers         , boxes        )         {
  return boxes === 0 || (numbers && Object.isExtensible(a)) ? 0 : boxes
}

// An object whose first key starts with a digit. Its index keys ('0',
// '2021': a whole number below 2^32 - 1, written as one) live apart from
// its fields, in V8's elements store, which V8 lists first, in ascending
// order; its other keys are its fields. Every key is listed (the store's
// room needs them all); the values are walked while the row's parts last.
function indexedBytes(o                         , depth        )         {
  let f = 0 // values walked
  let all = 0 // keys listed
  let m = 0 // index keys among them, all first
  let room = 0 // the elements store's room, -1 once it is a dictionary
  let vals = 0
  let idx = true
  for (const k in o) {
    all++
    if (idx) {
      if (isIndex(k)) room = elementAt(room, +k, m++)
      else idx = false
    }
    if (left <= 0 && f > 0) continue
    left--
    f++
    const v = o[k]
    if (idx) vals += typeof v === 'number' ? (small(v) ? 0 : 16) : valueBytes(v, depth) // the store holds any value: a number boxed
    else vals += typeof v === 'number' ? numberField(k, v) : valueBytes(v, depth)
  }
  spent += all
  return fieldsBytes(all - m) + (m === 0 ? 0 : room < 0 ? dictBytes(m) : 16 + 8 * room) + (f === all ? vals : (vals * all) / f)
}

// A number in an object's field. V8 keeps a field's numbers as its hidden
// class says: once the field holds a number V8 boxes, every number in it is
// a box, a small integer too, in every object of that class (and of the
// classes made from it). So a name seen holding a boxed number counts every
// number under it boxed. A name is not a class: two classes can share a
// name, and a class can box a field because of rows not read (STATUS).
function numberField(k        , v        )         {
  if (small(v)) return doubles !== null && doubles.has(k) ? 16 : 0
  if (doubles === null) doubles = new Set()
  if (!doubles.has(k)) {
    doubles.add(k)
    fresh = true
  }
  return 16
}

// Is k an index key: a whole number below 2^32 - 1, written as one (no
// sign, no leading zero)?
function isIndex(k        )          {
  const c = k.charCodeAt(0) - 48
  if (c < 0 || c > 9) return false
  const n = k.length
  if (n === 1) return true
  if (c === 0 || n > 10) return false
  for (let i = 1; i < n; i++) {
    const d = k.charCodeAt(i) - 48
    if (d < 0 || d > 9) return false
  }
  return n < 10 || +k <= 4294967294
}

// The elements store after index i is added, the keys coming in ascending
// order (as data's and fero's codecs make an object), `had` keys in it
// before: its room, or -1 once it is a dictionary, for good. An index past
// the room grows it as push grows an array, to i + 1 + (i + 1) / 2 + 16,
// unless the index is 1,024 or more past the room, or the new room would
// pass 5,000 and a dictionary of the keys so far would take a third of it
// or less (V8's ShouldConvertToSlowElements, for an object just made).
// Read on Node 22: { '0': 1 } 208 B, { '100': 1 } 1,408, { '1000': 1 }
// 12,208, { '1100': 1 } 200 (a dictionary).
function elementAt(room        , i        , had        )         {
  if (room < 0 || i < room) return room
  if (i - room >= 1024) return -1
  const next = i + 1 + ((i + 1) >> 1) + 16
  return next > 5000 && 9 * pow2(had + (had >> 1)) <= next ? -1 : next
}

// A NumberDictionary of m keys: a FixedArray of 4 slots and 3 an entry, for
// room of the power of two at or above 1.5 m (at least 4).
function dictBytes(m        )         {
  return 16 + 8 * (4 + 3 * pow2(m + (m >> 1)))
}

// An object of f fields, made empty and filled a field at a time: 4 fields
// in the object, then a property array grown 3 at a time; past 19 V8 holds
// it as a dictionary, 3 slots an entry, room for 1.5 times its fields.
function fieldsBytes(f        )         {
  if (f <= 4) return 56
  if (f <= 19) return 72 + 24 * Math.ceil((f - 4) / 3)
  return 88 + 24 * pow2(f + (f >> 1))
}

// An array of n items, its room as push grows it.
function arrayBytes(n        )         {
  return n === 0 ? 32 : 48 + 8 * pushRoom(n)
}

// An array made at its length (Object.keys).
function listBytes(n        )         {
  return n === 0 ? 32 : 48 + 8 * n
}

// A Map of the given room: three fields an entry and a bucket for two.
function mapBytes(room        )         {
  return 40 + 28 * room
}

// A typed array or a DataView: 184 for its two objects, its bytes in V8's
// heap up to 64, else in its buffer.
function bufferBytes(n        )         {
  return 184 + (n === 0 ? 0 : n <= 64 ? ceil8(16 + n) : n)
}

// push grows a full array of n to (n + 1) * 1.5 + 16: 17, 43, 82, ...
function pushRoom(n        )         {
  let r = 0
  while (r < n) r = r + 1 + ((r + 1) >> 1) + 16
  return r
}

function pow2(n        )         {
  let r = 4
  while (r < n) r *= 2
  return r
}

function ceil8(n        )         {
  return Math.ceil(n / 8) * 8
}
