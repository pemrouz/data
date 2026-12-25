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
//   compacted, whose keys' texts are kept until then.
// Left out: views, handles, closures, a batch's pending writes, and what a
// source holds whatever its size (its node, its handle, its tables while
// empty). A value reached twice is counted each time: the safe side.
//
// The costs are V8's on 64-bit Node (fields of 8 bytes), for values made as
// fero's client codec and data's decodeValue make them: an object made empty
// and filled a field at a time, an array filled by push. Each was read on
// Node 22 (V8 12.4) as heapUsed plus arrayBuffers after full collections.
// A value made otherwise may be smaller (an object literal fits its fields,
// an array literal its items) and is then overcounted; a text V8 keeps as a
// chain of pieces (`s += c` past 12 characters) is bigger than counted.
//
// The rows are not all walked: past SAMPLE live rows, SAMPLE are drawn, one
// in each of SAMPLE equal runs of the slots by a fixed-seed xorshift32, so
// every part of the store is drawn from and two calls on the same rows read
// the same rows; a draw on a removed row's slot is skipped. What a sample of
// a fixed size cannot see: rows in a run of slots no draw meets (the same
// slots at every call). The tables are worked out from their lengths; the key Map's
// room, which V8 does not tell, from the two numbers the store keeps for it
// (store.ts, room and gone). It reads; it changes nothing (an adopted
// object's key list is made once, as the first each() makes it).

import type { RowKey } from '../contract/delta.ts'
import type { SourceNode } from './node.ts'

export const SAMPLE = 1024 // rows walked at most
const DEEP = 64 // parts deeper than this are not counted (sameContent stops there too)
export const SEED = 0x2545f491 // the draws' generator, the same at every call
const WIDE = /[^\0-\xff]/ // a character V8 cannot keep in one byte
const NODE_KEY = Symbol.for('data.v4.node')
const OBJECT_PROTO = Object.prototype

export function bytesPerRow(src: SourceNode<any>): number | undefined {
  const st = src.store
  const live = st.size
  if (live === 0) return undefined
  let rows = 0 // the rows read: their bytes
  let keys = 0 // and their keys' bytes
  let read = 0
  let held = 0 // the key texts the store holds (live, and removed slots')
  let tables = 0
  if (st.ident) {
    // array-born, its array the slots: key i is slot i, no key kept
    const slots = st.slots
    const len = slots.length
    if (len <= SAMPLE) for (let s = 0; s < len; s++) rows += valueBytes(slots[s], 0)
    else {
      let x = SEED
      for (let j = 0; j < SAMPLE; j++) {
        x ^= x << 13
        x ^= x >>> 17
        x ^= x << 5
        rows += valueBytes(slots[Math.floor(((j + (x >>> 0) / 4294967296) * len) / SAMPLE)], 0)
      }
    }
    read = len <= SAMPLE ? len : SAMPLE
    tables = arrayBytes(len)
  } else if (st.obj !== null) {
    // an adopted object: the object is the table, its key list the order
    const obj = st.obj
    const okeys = st.okeysOf()
    const len = okeys.length
    if (len <= SAMPLE)
      for (let i = 0; i < len; i++) {
        rows += valueBytes(obj[okeys[i]], 0)
        keys += textBytes(okeys[i])
      }
    else {
      let x = SEED
      for (let j = 0; j < SAMPLE; j++) {
        x ^= x << 13
        x ^= x >>> 17
        x ^= x << 5
        const k = okeys[Math.floor(((j + (x >>> 0) / 4294967296) * len) / SAMPLE)]
        rows += valueBytes(obj[k], 0)
        keys += textBytes(k)
      }
    }
    read = len <= SAMPLE ? len : SAMPLE
    held = len
    tables = fieldsBytes(len) + listBytes(len)
  } else {
    // the key Map: rows by slot, keys by slot, the Map from key to slot
    const slots = st.slots
    const slotKey = st.slotKey
    const keySlot = st.keySlot
    const len = slots.length
    if (live <= SAMPLE) {
      keySlot.forEach((s, k) => {
        rows += valueBytes(slots[s], 0)
        keys += keyBytes(k)
      })
      read = live
    } else {
      let x = SEED
      for (let j = 0; j < SAMPLE; j++) {
        x ^= x << 13
        x ^= x >>> 17
        x ^= x << 5
        const s = Math.floor(((j + (x >>> 0) / 4294967296) * len) / SAMPLE)
        const row = slots[s]
        // A draw on a removed row's slot is skipped: the mean is over the
        // live draws (passing it to the next live slot gave the first row
        // after a run of removed slots every draw in the run). A removed
        // row leaves undefined in its slot (a live row may be undefined
        // too), so only such a slot is looked up in the Map: a cache miss or
        // two less a draw at 10^6 rows.
        if (row === undefined && keySlot.get(slotKey[s]) !== s) continue
        rows += valueBytes(row, 0)
        keys += keyBytes(slotKey[s])
        read++
      }
      // No draw live (the store compacts once half its slots are removed,
      // so only removes that fall on the draws themselves do this): the
      // first live rows of the key Map, as many as the sample.
      if (read === 0)
        for (const [k, s] of keySlot) {
          rows += valueBytes(slots[s], 0)
          keys += keyBytes(k)
          if (++read === SAMPLE) break
        }
    }
    held = len // every slot keeps its key until the slots are compacted
    tables = mapBytes(st.room) + 2 * arrayBytes(len)
  }
  if (st.vers !== null) tables += st.vers.byteLength
  if (src.order !== null) tables += arrayBytes(src.order.length)
  return Math.ceil((live * (rows / read) + held * (keys / read) + tables) / live)
}

// ── what V8 keeps for a value (bytes) ────────────────────────────────────────

function valueBytes(v: unknown, depth: number): number {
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
function small(v: number): boolean {
  return (v | 0) === v && (v !== 0 || 1 / v > 0)
}

// 16 + a byte a character when each is below U+0100, else two, rounded up
// to 8. '' and one character below U+0100 are shared.
function textBytes(s: string): number {
  const n = s.length
  if (n === 0 || (n === 1 && s.charCodeAt(0) < 256)) return 0
  return ceil8(16 + (WIDE.test(s) ? 2 * n : n))
}

function keyBytes(k: RowKey): number {
  return typeof k === 'string' ? textBytes(k) : typeof k === 'number' ? (small(k) ? 0 : 16) : 0
}

function partBytes(o: object, depth: number): number {
  if (depth > DEEP) return 0
  if (ArrayBuffer.isView(o)) return bufferBytes(o.byteLength)
  if (Array.isArray(o)) {
    const n = o.length
    let items = 0 // what the items reach
    let boxes = 0 // the numbers V8 boxes, unless every item is a number and the array can grow
    let numbers = true
    for (let i = 0; i < n; i++) {
      const x = o[i]
      if (typeof x === 'number') {
        if (!small(x)) boxes += 16
      } else {
        numbers = false
        items += valueBytes(x, depth)
      }
    }
    // V8 keeps an array of numbers only unboxed while it can grow: frozen,
    // sealed or not extensible (data freezes the rows it hands out, and
    // decodeValue every array it makes), each number it boxes is a box, as
    // in an array that holds anything else
    return arrayBytes(n) + items + (boxes === 0 || (numbers && Object.isExtensible(o)) ? 0 : boxes)
  }
  const p = Object.getPrototypeOf(o)
  // a class's instance, a Date, a Map, a data handle: not walked
  if (p !== OBJECT_PROTO && (p !== null || (o as Record<symbol, unknown>)[NODE_KEY] !== undefined)) return 56
  let f = 0
  let fields = 0
  for (const k in o) {
    f++
    fields += valueBytes((o as Record<string, unknown>)[k], depth)
  }
  return fieldsBytes(f) + fields
}

// An object of f fields, made empty and filled a field at a time: 4 fields
// in the object, then a property array grown 3 at a time; past 19 V8 holds
// it as a dictionary, 3 slots an entry, room for 1.5 times its fields.
function fieldsBytes(f: number): number {
  if (f <= 4) return 56
  if (f <= 19) return 72 + 24 * Math.ceil((f - 4) / 3)
  return 88 + 24 * pow2(f + (f >> 1))
}

// An array of n items, its room as push grows it.
function arrayBytes(n: number): number {
  return n === 0 ? 32 : 48 + 8 * pushRoom(n)
}

// An array made at its length (Object.keys).
function listBytes(n: number): number {
  return n === 0 ? 32 : 48 + 8 * n
}

// A Map of the given room: three fields an entry and a bucket for two.
function mapBytes(room: number): number {
  return 40 + 28 * room
}

// A typed array or a DataView: 184 for its two objects, its bytes in V8's
// heap up to 64, else in its buffer.
function bufferBytes(n: number): number {
  return 184 + (n === 0 ? 0 : n <= 64 ? ceil8(16 + n) : n)
}

// push grows a full array of n to (n + 1) * 1.5 + 16: 17, 43, 82, ...
function pushRoom(n: number): number {
  let r = 0
  while (r < n) r = r + 1 + ((r + 1) >> 1) + 16
  return r
}

function pow2(n: number): number {
  let r = 4
  while (r < n) r *= 2
  return r
}

function ceil8(n: number): number {
  return Math.ceil(n / 8) * 8
}
