// conformance/value.test.ts — BACKING.md check C1: the decoder.
//
// 1. fero's hand-made value files (copied into golden/value/, see its
//    README): every good file decodes to its stated value, and data's
//    encoder gives the same bytes back; every bad file is refused with the
//    reason fero names, except exactly those BACKING.md C1 names: the three
//    that only break the canonical form (a longer varint than needed, a
//    repeated key, a whole number too big for tag 5), which data's decoder
//    trusts the backing for (BACKING.md section 4), and the float file
//    (SHAPES 4 takes tag 6). This file names each one, with why, and pins
//    what it reads as.
// 2. A seeded round trip of 10,000 values through data's encoder and
//    decoder gives back each value: its key order, -0, NaN, the infinities,
//    undefined fields, bytes, and text with any character but a lone
//    surrogate (UTF-8 has no form for one: the encoder refuses it, see
//    seam/value.test.ts).

import { test } from 'node:test'
import assert from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'
import { decodeValue, encodeValue, ValueError, MAX_DEPTH } from '../seam/value.ts'
import { Rand, sameValue, deeplyFrozen, show } from './value-kit.ts'

const DIR = new URL('./golden/value/', import.meta.url)

interface Golden {
  readonly name: string
  readonly head: { form: string; value?: unknown; refused?: string }
  readonly bytes: Uint8Array
}

// The file format, read from the files themselves: "= " and JSON on the
// first line, then hex bytes with comments after "#".
function readGolden(name: string): Golden {
  const lines = readFileSync(new URL(name, DIR), 'utf8').split('\n')
  if (!lines[0].startsWith('= ')) throw new Error(`${name}: the first line is not "= {json}"`)
  const head = JSON.parse(lines[0].slice(2))
  const hex: number[] = []
  for (const line of lines.slice(1)) {
    for (const h of line.replace(/#.*$/, '').trim().split(/\s+/)) {
      if (h === '') continue
      if (!/^[0-9a-f]{2}$/.test(h)) throw new Error(`${name}: ${JSON.stringify(h)} is not a hex byte`)
      hex.push(parseInt(h, 16))
    }
  }
  return { name, head, bytes: Uint8Array.from(hex) }
}

// A stated value, as the files write it, to a JavaScript value.
function stated(t: unknown): unknown {
  const [tag, body] = t as [string, any]
  switch (tag) {
    case 'null': return null
    case 'undefined': return undefined
    case 'bool': return body as boolean
    case 'int': return Number(body)
    case 'text': return body as string
    case 'bytes': return Uint8Array.from((body as string).match(/../g) ?? [], (h) => parseInt(h, 16))
    case 'array': return (body as unknown[]).map(stated)
    case 'object': {
      const o: Record<string, unknown> = {}
      for (const [k, v] of body as [string, unknown][]) o[k] = stated(v)
      return o
    }
  }
  throw new Error(`a stated value with an unknown form ${JSON.stringify(tag)}`)
}

const files = readdirSync(DIR).filter((f) => f.endsWith('.txt')).sort()
const good = files.filter((f) => f.startsWith('value-')).map(readGolden)
const bad = files.filter((f) => f.startsWith('bad-value-')).map(readGolden)

// The bad files the decoder refuses, by fero's own name for the reason.
const REFUSED = new Set([
  'bad-value-deep-61.txt', 'bad-value-past-end.txt', 'bad-value-tag-0.txt', 'bad-value-tag-11.txt', 'bad-value-key-not-utf8.txt',
])

// The bad files the decoder does NOT refuse, one by one, with why and what
// it reads them as. fero's strict read refuses each before a record is
// logged, so a backing never hands data these bytes.
const TRUSTED: Record<string, { why: string; reads: unknown }> = {
  'bad-value-int-long.txt': {
    why: 'canonical form: a varint in its shortest form (SHAPES 1). 81 00 is 1 in two bytes; zigzag 1 is -1',
    reads: -1,
  },
  'bad-value-duplicate-key.txt': {
    why: 'canonical form: an object names each key once. Read as a JavaScript object would take it: the later field wins',
    reads: { a: 2 },
  },
  'bad-value-int-big.txt': {
    why: 'canonical form: a number past i32 is a float (tag 6), never an int. The varint is read for the number it says',
    reads: 2147483648,
  },
  'bad-value-float.txt': {
    why: "not a form error: SHAPES 4 gives tag 6 to a float. fero's kernel refuses floats only until its own build step B11",
    reads: 1.5,
  },
}

test('C1: the copied files are the 17 good and 9 bad ones, each bad one accounted for', () => {
  assert.strictEqual(good.length, 17)
  assert.strictEqual(bad.length, 9)
  // the trusted files are exactly the four BACKING.md C1 names
  assert.deepStrictEqual(Object.keys(TRUSTED).sort(), [
    'bad-value-duplicate-key.txt', 'bad-value-float.txt', 'bad-value-int-big.txt', 'bad-value-int-long.txt',
  ])
  for (const g of good) assert.strictEqual(g.head.form, 'value', g.name)
  for (const b of bad) {
    assert.strictEqual(b.head.form, 'value', b.name)
    assert.ok(typeof b.head.refused === 'string', b.name)
    assert.ok(REFUSED.has(b.name) !== b.name in TRUSTED, `${b.name}: refused or trusted, exactly one`)
  }
})

for (const g of good) {
  test(`C1: ${g.name} decodes to its stated value, and encodes back to its bytes`, () => {
    const want = stated(g.head.value)
    const got = decodeValue(g.bytes, 0, g.bytes.length)
    assert.ok(sameValue(got, want), `${g.name}: got ${show(got)}, want ${show(want)}`)
    assert.ok(deeplyFrozen(got), `${g.name}: not frozen`)
    assert.deepStrictEqual(encodeValue(want), g.bytes, `${g.name}: data's encoder writes other bytes`)
  })
}

for (const b of bad) {
  if (REFUSED.has(b.name)) {
    test(`C1: ${b.name} is refused (${b.head.refused})`, () => {
      assert.throws(
        () => decodeValue(b.bytes, 0, b.bytes.length),
        (e: unknown) => e instanceof ValueError && e.code === b.head.refused,
      )
    })
  } else {
    const t = TRUSTED[b.name]
    test(`C1: ${b.name} (${b.head.refused}) is trusted, not refused: ${t.why}`, () => {
      const got = decodeValue(b.bytes, 0, b.bytes.length)
      assert.ok(sameValue(got, t.reads), `${b.name}: got ${show(got)}`)
    })
  }
}

// ── the seeded round trip ────────────────────────────────────────────────────

const INTS = [0, 1, -1, 63, 64, -64, -65, 127, 128, 300, -300, 16383, 16384, 2147483647, -2147483648, 1 << 20]
const FLOATS = [-0, NaN, Infinity, -Infinity, 0.5, -1.25, 1e-310, Number.MIN_VALUE, Number.MAX_VALUE, 2147483648, -2147483649,
  Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, 2 ** 53 + 2, 1e21, Math.PI]
const KEYS = ['a', 'b', 'id', 'name', '', '0', '1', '10', '__proto__', 'é', '日本', 'k\u0000z', '﻿bom', '😀', 'long-key-name-past-24-bytes!']

function text(r: Rand): string {
  switch (r.int(7)) {
    case 0: return ''
    case 1: return r.pick(KEYS)
    case 2: { // ASCII, any length
      let s = ''
      const n = r.int(r.chance(0.2) ? 300 : 14)
      for (let i = 0; i < n; i++) s += String.fromCharCode(32 + r.int(95))
      return s
    }
    case 3: { // any BMP character but a lone surrogate
      let s = ''
      const n = r.int(10)
      for (let i = 0; i < n; i++) {
        let c = r.int(0x10000)
        if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd
        s += String.fromCharCode(c)
      }
      return s
    }
    case 4: { // astral characters: a surrogate pair each
      let s = ''
      const n = 1 + r.int(4)
      for (let i = 0; i < n; i++) s += String.fromCodePoint(0x10000 + r.int(0x100000))
      return s
    }
    case 5: return '﻿' + r.pick(KEYS)
    default: return String.fromCharCode(r.int(0x80)) + 'x\u0000'
  }
}

function number(r: Rand): number {
  switch (r.int(4)) {
    case 0: return r.pick(INTS)
    case 1: return r.pick(FLOATS)
    case 2: return r.int(2 ** 32) - 2 ** 31 // an i32, mostly
    default: return (r.next() - 0.5) * 10 ** r.int(20)
  }
}

function value(r: Rand, depth: number): unknown {
  const leafOnly = depth >= 6 && !r.chance(0.02)
  switch (r.int(leafOnly ? 8 : 11)) {
    case 0: return null
    case 1: return undefined
    case 2: return r.chance(0.5)
    case 3: case 4: return number(r)
    case 5: case 6: return text(r)
    case 7: return Uint8Array.from({ length: r.int(r.chance(0.1) ? 200 : 8) }, () => r.int(256))
    case 8: case 9: { // an object: keys in the order they are set, some fields undefined
      const o: Record<string, unknown> = {}
      const n = r.int(7)
      for (let i = 0; i < n; i++) {
        const k = r.chance(0.6) ? r.pick(KEYS) : text(r)
        if (k === '__proto__') Object.defineProperty(o, k, { value: value(r, depth + 1), writable: true, enumerable: true, configurable: true })
        else o[k] = r.chance(0.1) ? undefined : value(r, depth + 1)
      }
      return o
    }
    default: {
      const n = r.int(6)
      const a: unknown[] = []
      for (let i = 0; i < n; i++) a.push(value(r, depth + 1))
      return a
    }
  }
}

// A value nested exactly n deep, objects and arrays in turn.
function nested(n: number, leaf: unknown): unknown {
  let v = leaf
  for (let i = 0; i < n; i++) v = i % 2 === 0 ? [v] : { [`d${i}`]: v, after: i }
  return v
}

test('C1: a seeded round trip of 10,000 values gives back each value, its key order, -0, NaN, undefined and bytes', () => {
  const r = new Rand(0xc1)
  let objects = 0, negZero = 0, nans = 0, undefFields = 0, byteValues = 0, astral = 0
  for (let i = 0; i < 10_000; i++) {
    const v = i % 500 === 499 ? nested(1 + r.int(MAX_DEPTH), value(r, 4)) : value(r, 0)
    const b = encodeValue(v)
    const back = decodeValue(b, 0, b.length)
    if (!sameValue(back, v)) assert.fail(`value ${i}: ${show(v)} came back as ${show(back)}`)
    if (!deeplyFrozen(back)) assert.fail(`value ${i}: not frozen`)
    // the form is canonical: the value read back encodes to the same bytes
    assert.deepStrictEqual(encodeValue(back), b, `value ${i}: a second encode differs`)
    // count what the run covered, so a generator that stops making a case shows here
    const walk = (x: unknown): void => {
      if (Object.is(x, -0)) negZero++
      else if (Number.isNaN(x)) nans++
      else if (typeof x === 'string' && /[\ud800-\udbff][\udc00-\udfff]/.test(x)) astral++
      else if (x instanceof Uint8Array) byteValues++
      else if (x !== null && typeof x === 'object') {
        if (!Array.isArray(x)) objects++
        for (const k of Object.keys(x)) {
          if (!Array.isArray(x) && (x as any)[k] === undefined) undefFields++
          walk((x as any)[k])
        }
      }
    }
    walk(v)
  }
  for (const [what, n] of Object.entries({ objects, negZero, nans, undefFields, byteValues, astral }))
    assert.ok(n > 50, `the round trip met too few ${what}: ${n}`)
})
