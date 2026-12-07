// seam/value.test.ts — the value codec (fero's SHAPES section 4), by hand.
// The golden files and the seeded round trip (BACKING.md C1) are in
// conformance/value.test.ts.

import { test } from 'node:test'
import assert from 'node:assert'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { decodeValue, decodeFields, countMade, encodeValue, ValueError, MAX_DEPTH } from './value.ts'
import { Rand, sameValue, show } from '../conformance/value-kit.ts'

const dec = (b: Uint8Array): unknown => decodeValue(b, 0, b.length)
const bytes = (...xs: number[]): Uint8Array => Uint8Array.from(xs)
const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ')

function refused(code: string, fn: () => unknown): void {
  assert.throws(fn, (e: unknown) => e instanceof ValueError && e.code === code && /^data: /.test(e.message))
}

function deeplyFrozen(v: unknown): boolean {
  if (v === null || typeof v !== 'object' || v instanceof Uint8Array) return true
  if (!Object.isFrozen(v)) return false
  for (const k of Object.keys(v)) if (!deeplyFrozen((v as any)[k])) return false
  return true
}

test('value: each tag decodes to its value', () => {
  assert.strictEqual(dec(bytes(1)), null)
  assert.strictEqual(dec(bytes(2)), undefined)
  assert.strictEqual(dec(bytes(3)), false)
  assert.strictEqual(dec(bytes(4)), true)
  assert.strictEqual(dec(bytes(5, 0xd8, 0x04)), 300)
  assert.strictEqual(dec(bytes(5, 0x01)), -1)
  assert.strictEqual(dec(bytes(6, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f)), 1.5)
  assert.strictEqual(dec(bytes(7, 4, 0x66, 0x65, 0x72, 0x6f)), 'fero')
  assert.deepStrictEqual(dec(bytes(8, 1, 1, 0x61, 1)), { a: null })
  assert.deepStrictEqual(dec(bytes(9, 2, 3, 4)), [false, true])
  assert.deepStrictEqual(dec(bytes(10, 2, 0xff, 0x00)), bytes(0xff, 0x00))
})

test('value: the encoder picks int for a whole i32 that is not -0, float for every other number', () => {
  const cases: [number, string][] = [
    [0, '05 00'],
    [-1, '05 01'],
    [2147483647, '05 fe ff ff ff 0f'],
    [-2147483648, '05 ff ff ff ff 0f'],
    [2147483648, '06 00 00 00 00 00 00 e0 41'],
    [-2147483649, '06 00 00 20 00 00 00 e0 c1'],
    [-0, '06 00 00 00 00 00 00 00 80'],
    [1.5, '06 00 00 00 00 00 00 f8 3f'],
    [Infinity, '06 00 00 00 00 00 00 f0 7f'],
    [-Infinity, '06 00 00 00 00 00 00 f0 ff'],
    [NaN, '06 00 00 00 00 00 00 f8 7f'],
  ]
  for (const [n, want] of cases) {
    const b = encodeValue(n)
    assert.strictEqual(hex(b), want, `encode ${n}`)
    assert.ok(Object.is(dec(b), n), `round trip ${n}`)
  }
})

test('value: keys come back in the order JavaScript gives them; undefined fields are kept', () => {
  const v = { b: 1, a: undefined, 10: 'x', 2: 'y', z: { y: undefined } }
  const out = dec(encodeValue(v)) as Record<string, unknown>
  assert.deepStrictEqual(Object.keys(out), ['2', '10', 'b', 'a', 'z'])
  assert.ok(Object.hasOwn(out, 'a') && out.a === undefined)
  assert.ok(Object.hasOwn(out.z as object, 'y'))
})

test('value: every object and array is frozen as it is made; bytes are a fresh copy each decode', () => {
  const b = encodeValue({ a: [1, { b: [2, [3]] }], c: { d: new Uint8Array([9, 8]) } })
  const one = dec(b) as any
  const two = dec(b) as any
  assert.ok(deeplyFrozen(one) && deeplyFrozen(two))
  assert.notStrictEqual(one, two)
  assert.notStrictEqual(one.a, two.a)
  assert.notStrictEqual(one.c.d, two.c.d)
  one.c.d[0] = 0 // a copy: changing it changes no later decode, and not the bytes
  assert.deepStrictEqual(two.c.d, bytes(9, 8))
  assert.deepStrictEqual((dec(b) as any).c.d, bytes(9, 8))
  assert.throws(() => {
    'use strict'
    one.a.push(4)
  }, TypeError)
})

test('value: bytes read from a Node Buffer are a plain Uint8Array of their own', () => {
  // a Buffer's slice() is a view that shares memory with the Buffer
  const b = Buffer.from(encodeValue({ bin: new Uint8Array([1, 2, 3]) }))
  const v = dec(b) as any
  assert.strictEqual(Object.getPrototypeOf(v.bin), Uint8Array.prototype)
  assert.notStrictEqual(v.bin.buffer, b.buffer)
  v.bin[0] = 99
  assert.deepStrictEqual([...b.subarray(b.length - 3)], [1, 2, 3]) // the Buffer is unchanged
  assert.deepStrictEqual((dec(b) as any).bin, bytes(1, 2, 3))
})

test('value: a decode keeps no buffer alive, after a throw too', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const refs: WeakRef<Uint8Array>[] = []
  ;(() => {
    const good = new Uint8Array(1 << 16)
    good.set([7, 1, 0x61])
    refs.push(new WeakRef(good))
    assert.strictEqual(decodeValue(good, 0, 3), 'a')
    // each throws; the last decode of all is one that throws
    for (const bad of [[7, 1, 0xff], [1, 1], [11], [9, 3, 1]]) {
      const b = new Uint8Array(1 << 16)
      b.set(bad)
      refs.push(new WeakRef(b))
      assert.throws(() => decodeValue(b, 0, bad.length), ValueError)
    }
  })()
  await new Promise((r) => setTimeout(r, 0)) // a WeakRef holds its target until the job ends
  gc()
  assert.deepStrictEqual(refs.map((r) => r.deref() === undefined), [true, true, true, true, true])
})

test('value: a value is read at [at, at + len) and never past it', () => {
  const v = encodeValue({ a: 'text', b: [1, 2] })
  const buf = new Uint8Array(v.length + 6).fill(0x07)
  buf.set(v, 3)
  assert.deepStrictEqual(decodeValue(buf, 3, v.length), { a: 'text', b: [1, 2] })
  // one byte short: the bytes after it in the buffer must not be read
  for (let cut = 1; cut < v.length; cut++) refused('PastEnd', () => decodeValue(buf, 3, cut))
  refused('PastEnd', () => decodeValue(buf, 3, 0)) // a value is never zero bytes
  refused('PastEnd', () => decodeValue(buf, buf.length - 2, 5)) // a range outside the buffer
  refused('PastEnd', () => decodeValue(buf, -1, 2))
})

test('value: past its end, for each part that has a length', () => {
  refused('PastEnd', () => dec(bytes(5, 0x80))) // varint wants more
  refused('PastEnd', () => dec(bytes(6, 0, 0, 0)))
  refused('PastEnd', () => dec(bytes(7, 5, 0x61)))
  refused('PastEnd', () => dec(bytes(10, 3, 1, 2)))
  refused('PastEnd', () => dec(bytes(8, 2, 1, 0x61, 5, 2))) // the bad-value-past-end shape
  refused('PastEnd', () => dec(bytes(8, 1, 3, 0x61))) // a key past the end
  refused('PastEnd', () => dec(bytes(9, 2, 1)))
  // a count far past the bytes is refused at once, before any work
  refused('PastEnd', () => dec(bytes(9, 0xff, 0xff, 0xff, 0xff, 0x0f, 1)))
  refused('PastEnd', () => dec(bytes(8, 0xff, 0xff, 0xff, 0xff, 0x0f, 1, 0x61, 1)))
})

test('value: an unknown tag is refused', () => {
  refused('BadTag', () => dec(bytes(0)))
  refused('BadTag', () => dec(bytes(11, 0)))
  refused('BadTag', () => dec(bytes(255)))
  refused('BadTag', () => dec(bytes(9, 1, 12)))
})

test('value: nesting past 60 is refused; 60 is read', () => {
  const nest = (n: number, inner: unknown): unknown => {
    let v = inner
    for (let i = 0; i < n; i++) v = i % 2 === 0 ? [v] : { k: v }
    return v
  }
  assert.strictEqual(MAX_DEPTH, 60)
  const ok = encodeValue(nest(60, 1))
  assert.deepStrictEqual(dec(ok), nest(60, 1))
  // hand-build 61 (the encoder refuses it): array of one, 61 times, then null
  const deep: number[] = []
  for (let i = 0; i < 61; i++) deep.push(9, 1)
  deep.push(1)
  refused('TooDeep', () => dec(Uint8Array.from(deep)))
  refused('Unencodable', () => encodeValue(nest(61, 1)))
})

test('value: bytes left over after the value are refused', () => {
  refused('Trailing', () => dec(bytes(1, 1)))
  refused('Trailing', () => dec(bytes(9, 0, 4)))
})

test('value: text keeps a leading U+FEFF, NUL and astral characters; text that is not UTF-8 is refused', () => {
  for (const s of ['﻿', '﻿é', 'a\u0000b', '😀x', 'é'.repeat(40), 'k'.repeat(300), '']) {
    assert.strictEqual(dec(encodeValue(s)), s)
    assert.deepStrictEqual(dec(encodeValue({ [s]: s })), { [s]: s })
  }
  // BACKING section 4: not UTF-8 is refused, never read as U+FFFD
  refused('NotUtf8', () => dec(bytes(7, 1, 0xff)))
  refused('NotUtf8', () => dec(bytes(8, 1, 1, 0xff, 1))) // a key
  refused('NotUtf8', () => dec(bytes(7, 2, 0xc3, 0x28))) // a lead byte without its follower
  refused('NotUtf8', () => dec(bytes(7, 3, 0xed, 0xa0, 0x80))) // a lone surrogate, as UTF-8 would spell it
  refused('NotUtf8', () => dec(bytes(7, 2, 0xc0, 0x80))) // an overlong form
  const long = [...encodeValue('é'.repeat(20))]
  long[long.length - 1] = 0x41 // the last follower byte broken, past the short-text path
  refused('NotUtf8', () => dec(Uint8Array.from(long)))
  assert.strictEqual(dec(bytes(7, 2, 0xc3, 0xa9)), 'é')
})

test('value: a varint is at most 10 bytes', () => {
  const v = (n: number, last: number): number[] => [...Array(n - 1).fill(0x80), last]
  assert.strictEqual(dec(Uint8Array.from([5, ...v(10, 0)])), 0) // ten bytes: read (not in its shortest form, trusted)
  assert.strictEqual(dec(Uint8Array.from([7, ...v(10, 0)])), '')
  refused('BadVarint', () => dec(Uint8Array.from([5, ...v(11, 0)])))
  refused('BadVarint', () => dec(Uint8Array.from([9, ...v(11, 0)])))
  refused('BadVarint', () => dec(Uint8Array.from([7, ...v(150, 0)])))
  refused('BadVarint', () => dec(Uint8Array.from([5, ...Array(11).fill(0xff)]))) // runs past 10 bytes before the end
  refused('PastEnd', () => dec(Uint8Array.from([5, ...Array(9).fill(0xff)]))) // ends inside its tenth byte
})

test('value: a lone surrogate is refused by the encoder (UTF-8 has no form for it)', () => {
  // TextEncoder would write U+FFFD in its place, so the text would not come
  // back unchanged: refuse it, as fero refuses a value that would not.
  refused('Unencodable', () => encodeValue('\ud800'))
  refused('Unencodable', () => encodeValue('x\udc00'))
  refused('Unencodable', () => encodeValue({ ['\ud83d']: 1 }))
  assert.strictEqual(hex(new TextEncoder().encode('\ud800')), 'ef bf bd')
})

test('value: a "__proto__" key is an own field, never the prototype', () => {
  const v = JSON.parse('{"__proto__": {"x": 1}, "a": 2}')
  const out = dec(encodeValue(v)) as any
  assert.ok(Object.hasOwn(out, '__proto__'))
  assert.strictEqual(Object.getPrototypeOf(out), Object.prototype)
  assert.deepStrictEqual(Object.keys(out), ['__proto__', 'a'])
  assert.strictEqual(out.x, undefined)
})

test('value: the encoder refuses what would not come back unchanged', () => {
  class Point {
    x = 1
  }
  for (const v of [10n, Symbol('s'), () => 1, new Date(0), new Map(), new Set(), new Point(), new Int16Array(2), new Uint8ClampedArray(1), [1, 2n]])
    refused('Unencodable', () => encodeValue(v))
  // a Buffer is a Uint8Array: bytes
  assert.deepStrictEqual(dec(encodeValue(Buffer.from([1, 2]))), bytes(1, 2))
  // an object with no prototype is plain
  const bare = Object.assign(Object.create(null), { a: 1 })
  assert.deepStrictEqual({ ...(dec(encodeValue(bare)) as object) }, { a: 1 })
})

test('value: many short keys in a row read back right (the key table never mixes two keys)', () => {
  const keys: string[] = []
  for (let i = 0; i < 3000; i++) keys.push(i.toString(36), 'k' + i, 'é' + (i % 50), 'ab'.repeat(1 + (i % 12)))
  for (let i = 0; i < keys.length; i += 7) {
    const o: Record<string, number> = {}
    for (let j = i; j < Math.min(i + 7, keys.length); j++) o[keys[j]] = j
    assert.deepStrictEqual(dec(encodeValue(o)), o)
  }
})

// ── a row cut to some fields (decodeFields, BACKING.md section 6) ───────────

const cut = (v: unknown, fields: readonly string[]): unknown => {
  const b = encodeValue(v)
  return decodeFields(b, 0, b.length, fields)
}

test('value: a row cut to some fields keeps only those own fields, in their order in the bytes, frozen', () => {
  const row = { z: 1, price: { cents: [1, 2], cur: 'é' }, a: 'x', name: 'n', bin: new Uint8Array([3]) }
  const c = cut(row, ['name', 'price', 'missing']) as Record<string, unknown>
  assert.deepStrictEqual(Object.keys(c), ['price', 'name']) // the bytes' order, not the list's
  assert.deepStrictEqual(c, { price: { cents: [1, 2], cur: 'é' }, name: 'n' })
  assert.ok(deeplyFrozen(c))
  assert.strictEqual(Object.getPrototypeOf(c), Object.prototype)
  assert.deepStrictEqual(cut(row, []), {}) // no field listed: an empty object
  assert.ok(Object.isFrozen(cut(row, [])))
  assert.deepStrictEqual(cut(row, ['bin']), { bin: new Uint8Array([3]) })
  assert.deepStrictEqual(cut({}, ['a']), {})
  // a field holding undefined is a field
  assert.deepStrictEqual(Object.keys(cut({ a: undefined, b: 1 }, ['a']) as object), ['a'])
  // '__proto__' is an own field, never the prototype; an inherited name reads as on the whole row
  const proto = cut(JSON.parse('{"__proto__": {"p": 1}, "q": 2}'), ['__proto__']) as any
  assert.ok(Object.hasOwn(proto, '__proto__'))
  assert.deepStrictEqual(proto.__proto__, { p: 1 })
  assert.strictEqual(Object.getPrototypeOf(proto), Object.prototype)
  const whole = dec(encodeValue({ q: 2 })) as any
  const lacking = cut({ q: 2 }, ['constructor', 'toString']) as any
  assert.strictEqual(lacking.constructor, whole.constructor)
  assert.strictEqual(lacking.toString, whole.toString)
})

test('value: a value that is not an object is made whole by a cut', () => {
  for (const v of [null, undefined, true, false, 0, -0, 7, 2 ** 40, NaN, 'text', 'é', '', [1, { a: 2 }], [], new Uint8Array([1, 2])]) {
    const c = cut(v, ['a', 'length', '0'])
    assert.ok(Object.is(c, v) || JSON.stringify(c) === JSON.stringify(v) || (c instanceof Uint8Array && v instanceof Uint8Array), String(v))
    assert.deepStrictEqual(c, dec(encodeValue(v)))
  }
  // a field read of a text or an array reads what the whole value holds
  assert.strictEqual((cut('abc', ['length']) as string).length, 3)
  assert.strictEqual((cut([5, 6], ['0']) as number[])[0], 5)
})

test('value: a cut skips the fields it leaves out, refusing what the whole decode refuses', () => {
  const both = (b: Uint8Array, fields: readonly string[], code: string): void => {
    refused(code, () => decodeValue(b, 0, b.length))
    refused(code, () => decodeFields(b, 0, b.length, fields))
  }
  // {a: 1, s: <text>}: the text left out is not UTF-8
  both(bytes(8, 2, 1, 0x61, 5, 2, 1, 0x73, 7, 1, 0xff), ['a'], 'NotUtf8')
  both(bytes(8, 2, 1, 0x61, 5, 2, 1, 0x73, 7, 2, 0xc3, 0x28), ['a'], 'NotUtf8')
  // a key inside a field left out is not UTF-8
  both(bytes(8, 2, 1, 0x61, 5, 2, 1, 0x73, 8, 1, 1, 0xff, 1), ['a'], 'NotUtf8')
  // a field left out runs past the end; has an unknown tag; a varint past 10 bytes
  both(bytes(8, 2, 1, 0x61, 5, 2, 1, 0x73, 7, 5, 0x61), ['a'], 'PastEnd')
  both(bytes(8, 2, 1, 0x61, 5, 2, 1, 0x73, 6, 0, 0), ['a'], 'PastEnd')
  both(bytes(8, 2, 1, 0x61, 5, 2, 1, 0x73, 10, 4, 1), ['a'], 'PastEnd')
  both(bytes(8, 2, 1, 0x61, 5, 2, 1, 0x73, 12), ['a'], 'BadTag')
  both(Uint8Array.from([8, 2, 1, 0x61, 5, 2, 1, 0x73, 5, ...Array(10).fill(0x80), 0]), ['a'], 'BadVarint')
  both(bytes(8, 1, 1, 0x73, 1, 1), ['a'], 'Trailing')
  both(bytes(8, 0xff, 0xff, 0x0f, 1, 0x73, 1), ['a'], 'PastEnd')
  // nesting: a field left out may nest to 60 with the row, not past it
  const nest = (depth: number): number[] => {
    const out: number[] = []
    for (let i = 0; i < depth; i++) out.push(9, 1)
    out.push(1)
    return out
  }
  const row = (inner: number[]): Uint8Array => Uint8Array.from([8, 2, 1, 0x61, 5, 2, 1, 0x64, ...inner])
  assert.deepStrictEqual(decodeFields(row(nest(59)), 0, row(nest(59)).length, ['a']), { a: 1 })
  assert.ok(dec(row(nest(59))) !== undefined) // 60 deep with the row: read by both
  both(row(nest(60)), ['a'], 'TooDeep')
})

test('value: a seeded cut agrees with the whole decode field by field, and on every refusal (4,000 rows, some bytes broken)', () => {
  const r = new Rand(0xc07)
  const NAMES = ['a', 'b', 'price', 'é', '__proto__', 'constructor', 'k'.repeat(30), '']
  const gen = (depth: number, row = false): unknown => {
    switch (row ? 7 : r.int(depth > 3 ? 7 : 10)) {
      case 0: return null
      case 1: return r.chance(0.5)
      case 2: return r.int(1000) - 500
      case 3: return r.next() * 1e6
      case 4: return r.pick(['', 'x', 'é', '😀', 'long text '.repeat(3)])
      case 5: return Uint8Array.from({ length: r.int(5) }, () => r.int(256))
      case 6: return undefined
      case 7: case 8: {
        const o: Record<string, unknown> = {}
        for (let i = r.int(row ? 6 : 4); i > 0; i--) {
          const k = r.pick(NAMES)
          if (k === '__proto__') Object.defineProperty(o, k, { value: gen(depth + 1), writable: true, enumerable: true, configurable: true })
          else o[k] = gen(depth + 1)
        }
        return o
      }
      default: return Array.from({ length: r.int(4) }, () => gen(depth + 1))
    }
  }
  let refusedBoth = 0
  let cutRows = 0
  for (let i = 0; i < 4000; i++) {
    const v = gen(0, r.chance(0.8)) // mostly object rows
    const b = encodeValue(v)
    if (r.chance(0.3) && b.length > 1) b[1 + r.int(b.length - 1)] = r.chance(0.5) ? r.int(256) : 0xff
    const len = r.chance(0.1) ? r.int(b.length) : b.length
    const fields = NAMES.filter(() => r.chance(0.4))
    let whole: unknown, wholeErr: ValueError | null = null
    let part: unknown, partErr: ValueError | null = null
    try { whole = decodeValue(b, 0, len) } catch (e) { wholeErr = e as ValueError }
    try { part = decodeFields(b, 0, len, fields) } catch (e) { partErr = e as ValueError }
    if (wholeErr !== null) {
      assert.ok(partErr !== null, `row ${i}: the whole decode refused (${wholeErr.code}), the cut did not`)
      assert.strictEqual(partErr.code, wholeErr.code, `row ${i}`)
      refusedBoth++
      continue
    }
    assert.strictEqual(partErr, null, `row ${i}: the cut refused (${partErr?.code}), the whole decode did not`)
    assert.ok(deeplyFrozen(part), `row ${i}: not frozen`)
    if (whole !== null && typeof whole === 'object' && !Array.isArray(whole) && !(whole instanceof Uint8Array)) {
      const want: Record<string, unknown> = {}
      for (const k of Object.keys(whole)) {
        if (!fields.includes(k)) continue
        if (k === '__proto__') Object.defineProperty(want, k, { value: (whole as any)[k], writable: true, enumerable: true, configurable: true })
        else want[k] = (whole as any)[k]
      }
      assert.ok(sameValue(part, want), `row ${i}: cut to ${JSON.stringify(fields)}: ${show(part)}, want ${show(want)}`)
      cutRows++
    } else assert.ok(sameValue(part, whole), `row ${i}: not an object, so whole: ${show(part)}, want ${show(whole)}`)
  }
  assert.ok(refusedBoth > 400 && cutRows > 1500, `the run covered ${refusedBoth} refusals and ${cutRows} cut rows`)
})

test('value: countMade is told of each value a decode makes, with its number of fields', () => {
  const seen: number[] = []
  countMade((n) => seen.push(n))
  try {
    dec(encodeValue({ a: 1, b: { c: 2 }, d: 3 }))
    cut({ a: 1, b: { c: 2 }, d: 3 }, ['b'])
    dec(encodeValue([1, 2]))
    dec(encodeValue('text'))
    cut(5, ['a'])
    dec(encodeValue(new Uint8Array(2)))
  } finally {
    countMade(null)
  }
  assert.deepStrictEqual(seen, [3, 1, -1, -1, -1, -1])
  dec(encodeValue({ a: 1 }))
  assert.strictEqual(seen.length, 6, 'off once set to null')
})
