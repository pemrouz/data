// conformance/bytes-kit.ts — the rows bytesPerRow is checked and timed on
// (data 5, fero's data-store.9; STATUS.md, "fero's slice 4, part 2: a
// store's bytes a row"): the six shapes of the frame's item 6, made from a
// seeded generator and decoded from their value bytes as a client receives
// them, and an object-born source written through lane() as fero's client
// writes it. Shared by conformance/bytes.test.ts (against the heap) and
// perf/bytes.bench.ts (the cost of a call).

import { $, lane, HOT, Runtime } from '../api/index.ts'
import { encodeValue, decodeValue } from '../seam/value.ts'
import { Rand } from './value-kit.ts'

// a value as a client receives it: its bytes, decoded
export function made(v: unknown): unknown {
  const b = encodeValue(v)
  return decodeValue(b, 0, b.length)
}

export const key = (i: number): string => 'k' + String(i).padStart(7, '0')

// ── the shapes ───────────────────────────────────────────────────────────────

export const LATIN = 'abcdefghijklmnopqrstuvwxyz ,.ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')
// Greek, Chinese and emoji (an emoji is two UTF-16 units): two bytes a unit
export const WIDE = [...'αβγδεζηθικλμνξοπρστυφχψω的一是不了人我在有他这为之大来以个中上们', '😀', '🚀', '🌍', '🎉']

// A text of n UTF-16 units or one more (an emoji is two), cut from a long
// seeded text of the pool's characters: made() decodes it into a new flat
// string, so a row's text is its own.
const TEXTS = new Map<readonly string[], string>()
export function text(r: Rand, n: number, pool: readonly string[]): string {
  let all = TEXTS.get(pool)
  if (all === undefined) {
    const p = new Rand(pool.length)
    const parts: string[] = []
    for (let len = 0; len < 1 << 16; len += parts[parts.length - 1].length) parts.push(pool[p.int(pool.length)])
    TEXTS.set(pool, (all = parts.join('')))
  }
  let at = r.int(all.length - n - 2)
  if (isLow(all.charCodeAt(at))) at++ // never a lone half of an emoji
  let end = at + n
  if (isLow(all.charCodeAt(end))) end++
  return all.slice(at, end)
}
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff

export type Shape = (r: Rand, i: number, n: number) => unknown

// (a) E-05's small row
export const small: Shape = (_r, i) => ({
  name: 'user-' + i,
  email: 'u' + i + '.example.com',
  region: 'r' + (i % 16),
  room: i % 100,
  n: i,
  active: (i & 1) === 0,
  tags: ['a', 'b'],
})
// (b) a Latin text of 32 to 256 characters and a two-byte one of 128 to 1,024
export const long: Shape = (r, i) => ({ n: i, latin: text(r, 32 + r.int(225), LATIN), wide: text(r, 128 + r.int(897), WIDE) })
// (c) three levels of objects and an array of 1 to 8 small objects
export const nested: Shape = (r, i) => {
  const items: unknown[] = []
  for (let j = 1 + r.int(8); j > 0; j--) items.push({ x: j, y: r.next(), z: 'p' + j })
  return { id: i, meta: { a: { b: { c: i, d: text(r, 8 + r.int(17), LATIN) } }, tag: 'x' + i }, items }
}
// (d) 16 to 1,024 bytes beside a number
export const bytes: Shape = (r, i) => {
  const b = new Uint8Array(16 + r.int(1009))
  for (let j = 0; j < b.length; j++) b[j] = r.int(256)
  return { n: i, b }
}
// (e) each row one of (a) to (d), or a text of 1 to 4,096 characters drawn log-evenly
export const mixed: Shape = (r, i, n) => {
  switch (r.int(5)) {
    case 0: return small(r, i, n)
    case 1: return long(r, i, n)
    case 2: return nested(r, i, n)
    case 3: return bytes(r, i, n)
    default: return { n: i, t: text(r, Math.max(1, Math.floor(Math.exp(r.next() * Math.log(4096)))), LATIN) }
  }
}
// (f) small first: row i's text has 8 + 4,000 (i/N)^2 characters
export const smallFirst: Shape = (r, i, n) => ({ n: i, t: text(r, 8 + Math.floor(4000 * (i / n) ** 2), LATIN) })

export const SHAPES: readonly [string, Shape][] = [
  ['small flat rows', small],
  ['long texts', long],
  ['nested rows', nested],
  ['bytes', bytes],
  ['mixed sizes', mixed],
  ['small first', smallFirst],
]

// ── a source written as fero's client writes one ────────────────────────────

// An object-born source written by lane(), 1,000 records a call, with a
// version a record unless `plain`.
export function laneSource(n: number, shape: Shape, seed: number, plain = false): any {
  const r = new Rand(seed)
  const d = $({} as Record<string, unknown>, { runtime: new Runtime() })
  const l = lane(d)
  for (let s = 0; s < n; s += 1000) {
    const recs: { type: number; key: string[]; value: unknown }[] = []
    const vers: number[] = []
    for (let i = s; i < Math.min(n, s + 1000); i++) {
      recs.push({ type: HOT.insert, key: [key(i)], value: made(shape(r, i, n)) })
      vers.push(i + 1)
    }
    if (plain) l(recs)
    else l(recs, vers)
  }
  return d
}
