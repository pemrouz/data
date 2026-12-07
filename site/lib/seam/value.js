// seam/value.ts — a value as bytes: fero's SHAPES section 4 (data 5).
//
// On a fero server the rows live outside JavaScript, as bytes. data makes a
// row from its bytes when the row is read (BACKING.md section 4). This file
// holds the decoder, and an encoder for the tests, the reference backing
// (conformance/backing-ref.ts) and the timings.
//
// The form: one tag byte, then what the tag says.
//
//   tag  name       bytes after the tag
//   1    null       none
//   2    undefined  none
//   3    false      none
//   4    true       none
//   5    int        a varint through zigzag: a whole number within ±2^31
//                   (an i32) that is not -0
//   6    float      8 bytes, IEEE 754, least significant byte first: every
//                   other number, NaN, -0 and the infinities included
//   7    text       a varint length in bytes, then UTF-8
//   8    object     a varint count, then each key (as text) and its value,
//                   in the order JavaScript gives the keys
//   9    array      a varint count, then each value
//   10   bytes      a varint length, then the bytes
//
// A varint is seven bits a byte, low bits first; the top bit of a byte says
// "more". Zigzag maps 0, -1, 1, -2 ... to 0, 1, 2, 3 ...
//
// The decoder TRUSTS the canonical form: fero's kernel reads every record
// strictly before it logs it. So it does not check that a varint is in its
// shortest form, that an object names each key once, or that an int fits an
// i32. It never reads past the bytes it is given, and it refuses, with a
// ValueError:
//   - a tag it does not know (0, or 11 and up: every tag must be understood,
//     SHAPES 11.2) ........................................... code 'BadTag'
//   - a value that runs past its end ......................... code 'PastEnd'
//   - a varint longer than 10 bytes (more than 64 bits) ...... code 'BadVarint'
//   - a text, or an object key, that is not UTF-8 (SHAPES 1) . code 'NotUtf8'
//   - objects and arrays nested more than 60 deep (SHAPES 1) .. code 'TooDeep'
//   - bytes left over after the value ........................ code 'Trailing'
//     (a backing that gives a row's length gives it exactly)
//
// What it makes: every object and array is frozen as it is made, so a row
// handed out can be shared and never changes. A Uint8Array cannot be frozen
// (the platform refuses a typed array with elements), so each decode makes a
// fresh copy of the bytes instead. Nothing is kept between two decodes but a
// small table of object keys already seen (strings, which are values): two
// decodes of the same bytes give two different objects.
//
// A row cut to some fields (decodeFields, BACKING.md section 6): while a
// backed source's listeners read only some fields, a row that is an object
// is made with only those of its own fields, in their order in the bytes;
// the bytes of the others are skipped, and refused where the whole decode
// would refuse them. Any other row is made whole: a field read of a text or
// an array reads what the whole value holds.

                                                                                                                    

export class ValueError extends Error {
           code                
  constructor(code                , message        ) {
    super(message)
    this.name = 'ValueError'
    this.code = code
  }
}

// SHAPES 1: "a value nests at most 60 deep". A scalar nests 0 deep, {} and
// [1] 1 deep, { a: [] } 2 deep.
export const MAX_DEPTH = 60

const EMPTY = new Uint8Array(0)
// fatal: bytes that are not UTF-8 throw rather than read as U+FFFD. SHAPES 1:
// a leading U+FEFF is text, never dropped (ignoreBOM).
const UTF8 = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true })
const UTF8_OUT = new TextEncoder()

// Floats go through an 8-byte scratch array, so reading one makes no object.
const F64 = new Float64Array(1)
const F8 = new Uint8Array(F64.buffer)
const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1

// ── the decoder ──────────────────────────────────────────────────────────────
//
// One reader object, reused: decodeValue() sets where to read and calls
// value(). No closure is made per value. The decoder runs no user code, so
// it is never entered twice at once.

// Object keys seen before, by a small hash of their bytes. Only ASCII keys
// are kept (one byte a character), and a key is given back only when every
// byte matches, so a hit is always the right string.
const KEYS                         = new Array(1024).fill(undefined)

class Reader {
  u8             = EMPTY
  p = 0
  end = 0

  pastEnd(what        )        {
    throw new ValueError('PastEnd', `data: a value's bytes end before its ${what} does (at byte ${this.p}, end ${this.end})`)
  }

  varint()         {
    const u = this.u8
    let p = this.p
    if (p >= this.end) this.pastEnd('varint')
    let b = u[p++]
    if (b < 0x80) {
      this.p = p
      return b
    }
    const last = p + 8 // a varint is at most 10 bytes: the tenth is at p + 8
    let v = b & 0x7f
    let mul = 128
    for (;;) {
      if (p >= this.end) {
        this.p = p
        this.pastEnd('varint')
      }
      b = u[p++]
      v += (b & 0x7f) * mul
      if (b < 0x80) break
      if (p > last)
        throw new ValueError('BadVarint', `data: a varint runs past 10 bytes (more than 64 bits), at byte ${p - 10}`)
      mul *= 128
    }
    this.p = p
    return v
  }

  // A text of n bytes at p.
  text(n        )         {
    const u = this.u8
    const p = this.p
    if (n > this.end - p) this.pastEnd('text')
    this.p = p + n
    if (n <= 12) {
      let or = 0
      for (let i = 0; i < n; i++) or |= u[p + i]
      if (or < 0x80) return ascii(u, p, n)
    }
    try {
      return UTF8.decode(u.subarray(p, p + n))
    } catch {
      throw new ValueError('NotUtf8', `data: a text of ${n} bytes at byte ${p} is not UTF-8 (SHAPES 1)`)
    }
  }

  key()         {
    const n = this.varint()
    const u = this.u8
    const p = this.p
    if (n === 0 || n > 24) return this.text(n)
    if (n > this.end - p) this.pastEnd('key')
    const h = (n * 31 + u[p] * 7 + u[p + n - 1] * 3 + u[p + (n >> 1)]) & 1023
    const s = KEYS[h]
    if (s !== undefined && s.length === n) {
      let i = 0
      while (i < n && s.charCodeAt(i) === u[p + i]) i++
      if (i === n) {
        this.p = p + n
        return s
      }
    }
    const t = this.text(n)
    if (t.length === n) KEYS[h] = t
    return t
  }

  value(depth        )          {
    if (this.p >= this.end) this.pastEnd('value')
    const t = this.u8[this.p++]
    switch (t) {
      case 1:
        return null
      case 2:
        return undefined
      case 3:
        return false
      case 4:
        return true
      case 5: {
        const z = this.varint()
        // zigzag; the arithmetic form keeps a number past 2^32 whole (a
        // non-canonical int is read for what it says, not cut to 32 bits)
        return z <= 0xffffffff ? (z >>> 1) ^ -(z & 1) : z % 2 === 0 ? z / 2 : -(z + 1) / 2
      }
      case 6: {
        const u = this.u8
        const p = this.p
        if (this.end - p < 8) this.pastEnd('float')
        if (LITTLE) for (let i = 0; i < 8; i++) F8[i] = u[p + i]
        else for (let i = 0; i < 8; i++) F8[7 - i] = u[p + i]
        this.p = p + 8
        return F64[0]
      }
      case 7:
        return this.text(this.varint())
      case 8:
        return this.object(depth + 1)
      case 9:
        return this.array(depth + 1)
      case 10: {
        const n = this.varint()
        const p = this.p
        if (n > this.end - p) this.pastEnd('bytes')
        this.p = p + n
        // a fresh copy each decode, into a plain Uint8Array of its own: a
        // Node Buffer's slice() is a view on the backing's memory
        const out = new Uint8Array(n)
        out.set(this.u8.subarray(p, p + n))
        return out
      }
    }
    throw new ValueError(
      'BadTag',
      `data: value tag ${t} at byte ${this.p - 1} is not one of SHAPES section 4's tags (1 to 10)`,
    )
  }

  object(depth        )         {
    if (depth > MAX_DEPTH) tooDeep(this.p - 1)
    const n = this.varint()
    // each field takes two bytes at least (a key's length, a tag): a count
    // past that is a value past its end, refused before any work
    if (n > (this.end - this.p) >> 1) this.pastEnd('object')
    const o                          = {}
    for (let i = 0; i < n; i++) {
      const k = this.key()
      const v = this.value(depth)
      // `o.__proto__ = v` would set the prototype: make it an own field
      if (k === '__proto__') Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true })
      else o[k] = v
    }
    return Object.freeze(o)
  }

  array(depth        )                     {
    if (depth > MAX_DEPTH) tooDeep(this.p - 1)
    const n = this.varint()
    if (n > this.end - this.p) this.pastEnd('array') // each item takes one byte at least
    const a            = []
    for (let i = 0; i < n; i++) a.push(this.value(depth))
    return Object.freeze(a)
  }

  // The row object (its tag read) with only the fields named in `fields`:
  // the others' bytes are skipped, never made.
  cut(fields                   )         {
    const n = this.varint()
    if (n > (this.end - this.p) >> 1) this.pastEnd('object')
    const o                          = {}
    for (let i = 0; i < n; i++) {
      const k = this.key()
      if (!fields.includes(k)) {
        this.skip(1)
        continue
      }
      const v = this.value(1)
      if (k === '__proto__') Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true })
      else o[k] = v
    }
    return Object.freeze(o)
  }

  // Past one value at depth `depth`, making nothing: what value(depth)
  // reads, refused where it would refuse (a text's UTF-8 too).
  skip(depth        )       {
    if (this.p >= this.end) this.pastEnd('value')
    const t = this.u8[this.p++]
    switch (t) {
      case 1:
      case 2:
      case 3:
      case 4:
        return
      case 5:
        this.varint()
        return
      case 6:
        if (this.end - this.p < 8) this.pastEnd('float')
        this.p += 8
        return
      case 7:
        this.skipText(this.varint())
        return
      case 8: {
        if (depth + 1 > MAX_DEPTH) tooDeep(this.p - 1)
        const n = this.varint()
        if (n > (this.end - this.p) >> 1) this.pastEnd('object')
        for (let i = 0; i < n; i++) {
          this.skipText(this.varint()) // the key
          this.skip(depth + 1)
        }
        return
      }
      case 9: {
        if (depth + 1 > MAX_DEPTH) tooDeep(this.p - 1)
        const n = this.varint()
        if (n > this.end - this.p) this.pastEnd('array')
        for (let i = 0; i < n; i++) this.skip(depth + 1)
        return
      }
      case 10: {
        const n = this.varint()
        if (n > this.end - this.p) this.pastEnd('bytes')
        this.p += n
        return
      }
    }
    throw new ValueError(
      'BadTag',
      `data: value tag ${t} at byte ${this.p - 1} is not one of SHAPES section 4's tags (1 to 10)`,
    )
  }

  // Past a text of n bytes, checked to be UTF-8 as text() checks it.
  skipText(n        )       {
    const u = this.u8
    const p = this.p
    if (n > this.end - p) this.pastEnd('text')
    this.p = p + n
    let or = 0
    for (let i = 0; i < n; i++) or |= u[p + i]
    if (or < 0x80) return
    try {
      UTF8.decode(u.subarray(p, p + n))
    } catch {
      throw new ValueError('NotUtf8', `data: a text of ${n} bytes at byte ${p} is not UTF-8 (SHAPES 1)`)
    }
  }
}

function tooDeep(at        )        {
  throw new ValueError('TooDeep', `data: a value nests more than ${MAX_DEPTH} objects and arrays deep (at byte ${at})`)
}

// Short ASCII text as a string, with no decoder call.
function ascii(u            , p        , n        )         {
  switch (n) {
    case 0: return ''
    case 1: return String.fromCharCode(u[p])
    case 2: return String.fromCharCode(u[p], u[p + 1])
    case 3: return String.fromCharCode(u[p], u[p + 1], u[p + 2])
    case 4: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3])
    case 5: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3], u[p + 4])
    case 6: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3], u[p + 4], u[p + 5])
    case 7: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3], u[p + 4], u[p + 5], u[p + 6])
    case 8: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3], u[p + 4], u[p + 5], u[p + 6], u[p + 7])
    case 9: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3], u[p + 4], u[p + 5], u[p + 6], u[p + 7], u[p + 8])
    case 10: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3], u[p + 4], u[p + 5], u[p + 6], u[p + 7], u[p + 8], u[p + 9])
    case 11: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3], u[p + 4], u[p + 5], u[p + 6], u[p + 7], u[p + 8], u[p + 9], u[p + 10])
    case 12: return String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3], u[p + 4], u[p + 5], u[p + 6], u[p + 7], u[p + 8], u[p + 9], u[p + 10], u[p + 11])
  }
  let s = ''
  for (let i = 0; i < n; i++) s += String.fromCharCode(u[p + i])
  return s
}

const R = new Reader()

// For the checks (BACKING.md C6 and section 11): told of each value a decode
// makes, with its number of own fields (-1: not an object). Off (null) but
// in a test that counts.
let made                                    = null

export function countMade(hook                                   )       {
  made = hook
}

function tell(v         )       {
  ;(made                            )(v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Uint8Array) ? Object.keys(v).length : -1)
}

// The value in buf at [at, at + len). Throws a ValueError when the bytes are
// not one whole value (see the header); never reads outside that range.
export function decodeValue(buf            , at        , len        )          {
  if (!(at >= 0 && len >= 0 && at + len <= buf.length))
    throw new ValueError('PastEnd', `data: a value's range [${at}, ${at + len}) is outside its ${buf.length}-byte buffer`)
  const r = R
  r.u8 = buf
  r.p = at
  r.end = at + len
  try {
    const v = r.value(0)
    if (r.p !== r.end)
      throw new ValueError('Trailing', `data: ${r.end - r.p} byte(s) left over after a value (at byte ${r.p})`)
    if (made !== null) tell(v)
    return v
  } finally {
    r.u8 = EMPTY // keep no buffer alive between decodes, after a throw too
  }
}

// The value in buf at [at, at + len), cut to `fields` when it is an object
// (tag 8): only those of its own fields, in their order in the bytes. Any
// other value is made whole. Refuses what decodeValue refuses.
export function decodeFields(buf            , at        , len        , fields                   )          {
  if (!(at >= 0 && len >= 0 && at + len <= buf.length))
    throw new ValueError('PastEnd', `data: a value's range [${at}, ${at + len}) is outside its ${buf.length}-byte buffer`)
  const r = R
  r.u8 = buf
  r.p = at
  r.end = at + len
  try {
    let v         
    if (len > 0 && buf[at] === 8) {
      r.p = at + 1
      v = r.cut(fields)
    } else v = r.value(0)
    if (r.p !== r.end)
      throw new ValueError('Trailing', `data: ${r.end - r.p} byte(s) left over after a value (at byte ${r.p})`)
    if (made !== null) tell(v)
    return v
  } finally {
    r.u8 = EMPTY
  }
}

// ── the encoder ──────────────────────────────────────────────────────────────
//
// For the tests, the reference backing and the timings: fero's shell encodes
// on its own side. It writes the one canonical form:
//   - a number that is a whole i32 and not -0 is an int (tag 5); every other
//     number is a float (tag 6), so NaN, -0 and the infinities come back;
//   - an object's keys go in the order Object.keys gives them, and a field
//     that holds undefined is kept (SHAPES 4, question 2);
//   - a Uint8Array is bytes (tag 10).
// It refuses (ValueError 'Unencodable') what would not come back unchanged:
// a bigint, a symbol, a function, an object that is not plain (a Date, a Map,
// a class instance), a typed array other than Uint8Array, nesting past 60,
// and a text with a lone surrogate (UTF-8 has no form for one: TextEncoder
// would write U+FFFD in its place, so the text would come back changed).

class Writer {
  out = new Uint8Array(256)
  q = 0

  room(n        )       {
    if (this.q + n <= this.out.length) return
    let size = this.out.length * 2
    while (size < this.q + n) size *= 2
    const next = new Uint8Array(size)
    next.set(this.out.subarray(0, this.q))
    this.out = next
  }

  byte(b        )       {
    this.room(1)
    this.out[this.q++] = b
  }

  varint(v        )       {
    this.room(10)
    const out = this.out
    let q = this.q
    if (v < 0x80) out[q++] = v
    else if (v <= 0xffffffff) {
      let x = v >>> 0
      while (x >= 0x80) {
        out[q++] = (x & 0x7f) | 0x80
        x >>>= 7
      }
      out[q++] = x
    } else {
      while (v >= 0x80) {
        out[q++] = (v % 128) | 0x80
        v = Math.floor(v / 128)
      }
      out[q++] = v
    }
    this.q = q
  }

  text(s        )       {
    const n = s.length
    if (n < 0x80) {
      this.room(1 + n)
      const out = this.out
      const start = this.q + 1
      let i = 0
      for (; i < n; i++) {
        const c = s.charCodeAt(i)
        if (c >= 0x80) break
        out[start + i] = c
      }
      if (i === n) {
        out[this.q] = n
        this.q = start + n
        return
      }
    }
    if (!s.isWellFormed())
      throw new ValueError('Unencodable', `data: a text with a lone surrogate has no UTF-8 form (SHAPES 1): ${JSON.stringify(s)}`)
    const b = UTF8_OUT.encode(s)
    this.varint(b.length)
    this.room(b.length)
    this.out.set(b, this.q)
    this.q += b.length
  }

  value(v         , depth        )       {
    switch (typeof v) {
      case 'number':
        if ((v | 0) === v && !(v === 0 && 1 / v < 0)) {
          this.byte(5)
          this.varint(((v << 1) ^ (v >> 31)) >>> 0)
        } else {
          this.byte(6)
          this.room(8)
          F64[0] = v
          const out = this.out
          const q = this.q
          if (LITTLE) for (let i = 0; i < 8; i++) out[q + i] = F8[i]
          else for (let i = 0; i < 8; i++) out[q + i] = F8[7 - i]
          this.q = q + 8
        }
        return
      case 'string':
        this.byte(7)
        this.text(v)
        return
      case 'boolean':
        this.byte(v ? 4 : 3)
        return
      case 'undefined':
        this.byte(2)
        return
      case 'object': {
        if (v === null) {
          this.byte(1)
          return
        }
        if (Array.isArray(v)) {
          if (depth + 1 > MAX_DEPTH) unencodable(`nests more than ${MAX_DEPTH} deep`)
          this.byte(9)
          this.varint(v.length)
          for (let i = 0; i < v.length; i++) this.value(v[i], depth + 1)
          return
        }
        if (v instanceof Uint8Array) {
          this.byte(10)
          this.varint(v.length)
          this.room(v.length)
          this.out.set(v, this.q)
          this.q += v.length
          return
        }
        const proto = Object.getPrototypeOf(v)
        if (proto !== Object.prototype && proto !== null)
          unencodable(`is a ${(v          ).constructor?.name ?? 'non-plain object'}, not a plain object`)
        if (depth + 1 > MAX_DEPTH) unencodable(`nests more than ${MAX_DEPTH} deep`)
        const o = v                           
        const keys = Object.keys(o)
        this.byte(8)
        this.varint(keys.length)
        for (let i = 0; i < keys.length; i++) {
          this.text(keys[i])
          this.value(o[keys[i]], depth + 1)
        }
        return
      }
    }
    unencodable(`is a ${typeof v}`)
  }
}

function unencodable(why        )        {
  throw new ValueError('Unencodable', `data: a value that ${why} does not encode (fero's SHAPES section 4)`)
}

const W = new Writer()

// The bytes of v, in a new Uint8Array of exactly their length.
export function encodeValue(v         )             {
  const w = W
  w.q = 0
  w.value(v, 0)
  return w.out.slice(0, w.q)
}
