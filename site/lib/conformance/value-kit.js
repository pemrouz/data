// conformance/value-kit.ts — small helpers the value and backing checks share:
// a seeded random source, a strict value compare, and a deep-freeze check.

// mulberry32: a small seeded random source; next() is in [0, 1).
export class Rand {
  s        
  constructor(seed        ) {
    this.s = seed >>> 0
  }
  next()         {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  int(n        )         {
    return Math.floor(this.next() * n)
  }
  pick   (xs              )    {
    return xs[this.int(xs.length)]
  }
  chance(p        )          {
    return this.next() < p
  }
}

// Are a and b the same value? Numbers by Object.is (so -0 is not 0, NaN is
// NaN), bytes by their contents, arrays item by item, objects field by
// field with the same keys IN THE SAME ORDER (keyOrder: false lets the
// order differ), a field holding undefined counted as a field.
export function sameValue(a         , b         , keyOrder = true)          {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    if (!(a instanceof Uint8Array && b instanceof Uint8Array) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const bb = b             
    if (a.length !== bb.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], bb[i], keyOrder)) return false
    return true
  }
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i]
    if (keyOrder ? kb[i] !== k : !Object.hasOwn(b, k)) return false
    if (!sameValue((a       )[k], (b       )[k], keyOrder)) return false
  }
  return true
}

// Is every object and array inside v frozen? (A Uint8Array cannot be
// frozen; a decode makes a fresh copy of it instead.)
export function deeplyFrozen(v         )          {
  if (v === null || typeof v !== 'object' || v instanceof Uint8Array) return true
  if (!Object.isFrozen(v)) return false
  for (const k of Object.keys(v)) if (!deeplyFrozen((v       )[k])) return false
  return true
}

// A short printable form for failure messages (keeps -0, NaN, undefined
// and bytes visible, which JSON.stringify would hide).
export function show(v         )         {
  return JSON.stringify(v, (_k, x) => {
    if (x === undefined) return '<undefined>'
    if (typeof x === 'number' && (!Number.isFinite(x) || Object.is(x, -0))) return `<${Object.is(x, -0) ? '-0' : String(x)}>`
    if (x instanceof Uint8Array) return `<bytes ${[...x].join(',')}>`
    return x
  }) ?? '<undefined>'
}
