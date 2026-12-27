// conformance/handout-along.test.ts — a path link's hand-out along the
// write's path (data 5, D2's review, m7's line 10; STATUS.md, "fero's slice
// 4, part 2: the lens, the review's fixes, as built").
//
// A path link on a plain source hands out the value at its path frozen. A
// write below the lens copies only the containers along its path, so when
// the value the link handed out before was frozen deeply, the link freezes
// along the path (kernel handOutAlong) instead of walking the whole value
// (handOut), and a new value it walks whole saying whether it is now
// frozen deeply (handOutDeep). The claims: each freezes exactly what
// handOut would, and a "frozen deeply" it gives is true. Checked on seeded
// rows and writes, each against a twin of the same graph (every object
// cloned with its prototype, its own fields, the parts it shares, its
// cycles and whether it is frozen) handed out by handOut, the frozen state
// of every object compared with its twin's. The rows hold what a row may:
// nested objects and arrays, objects with no prototype, parts shared at two
// places, cycles, parts the app froze itself (their children left
// unfrozen), class instances with plain data inside (opaque: handOut leaves
// them), a Date and bytes. The writes: pathCopy and pathDelete at one to
// four steps (new values, parts of the row itself, parts the app froze),
// and whole new rows made by spreading the last one. Then the same through
// the lens: links at every depth on a source and the same links on a
// filter of a twin source (a view's link walks the whole value), the same
// seeded writes on both, the frozen parts of every value each link was
// handed compared at the end.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handOut, handOutAlong, handOutDeep, keptPlain, pathCopy, pathDelete } from '../kernel/node.ts'
import { $, Runtime } from '../api/index.ts'
import { Rand } from './value-kit.ts'

class Box {
  inner: unknown
  constructor(inner: unknown) {
    this.inner = inner
  }
}

const KEYS = ['a', 'b', 'c', 'd']

// a random part of a row, at most `depth` deep; `pool` holds parts made so
// far, to share now and then; `ups` the objects above it, for a cycle
function part(R: Rand, depth: number, pool: object[], ups: object[] = []): unknown {
  const x = R.int(20)
  if (depth <= 0 || x < 6) return R.pick([1, 2, 'x', true, null, undefined, 0])
  if (x < 8 && pool.length > 0) return R.pick(pool) // a part shared at two places
  if (x === 8 && ups.length > 0 && R.chance(0.5)) return R.pick(ups) // a cycle
  if (x === 8) return new Box({ p: part(R, depth - 1, pool) }) // opaque, with plain data inside
  if (x === 9) return R.chance(0.5) ? new Date(0) : new Uint8Array([1, 2])
  let o: any
  if (x < 14) {
    o = R.chance(0.2) ? Object.create(null) : {}
    const n = R.int(4)
    for (let i = 0; i < n; i++) o[R.pick(KEYS)] = part(R, depth - 1, pool, [...ups, o])
  } else {
    o = []
    const n = R.int(3)
    for (let i = 0; i < n; i++) o.push(part(R, depth - 1, pool, [...ups, o]))
  }
  if (R.chance(0.15)) Object.freeze(o) // the app froze it, not its parts
  pool.push(o)
  return o
}

const opaque = (v: object) => v instanceof Date || ArrayBuffer.isView(v)

// every object reachable from v through every own field, inside class
// instances too (a Date's and bytes' insides are no fields)
function reach(v: unknown, out: Set<object> = new Set()): Set<object> {
  if (v === null || typeof v !== 'object' || out.has(v)) return out
  out.add(v)
  if (opaque(v)) return out
  for (const k of Reflect.ownKeys(v)) if (!(Array.isArray(v) && k === 'length')) reach((v as any)[k], out)
  return out
}

// a twin of the graph reachable from v: each object cloned once, with its
// prototype and its own fields, frozen when the original is
function twin(v: unknown): { map: Map<object, object>; root: unknown } {
  const map = new Map<object, object>()
  const clone = (x: unknown): unknown => {
    if (x === null || typeof x !== 'object') return x
    const had = map.get(x)
    if (had !== undefined) return had
    let c: any
    if (x instanceof Date) c = new Date(x.getTime())
    else if (x instanceof Uint8Array) c = x.slice()
    else if (Array.isArray(x)) c = []
    else c = Object.create(Object.getPrototypeOf(x))
    map.set(x, c)
    if (!opaque(x)) {
      for (const k of Reflect.ownKeys(x)) {
        if (Array.isArray(x) && k === 'length') continue
        const d = Object.getOwnPropertyDescriptor(x, k)!
        Object.defineProperty(c, k, { value: clone((x as any)[k]), enumerable: d.enumerable, writable: true, configurable: true })
      }
      if (Array.isArray(x)) c.length = x.length
    }
    return c
  }
  const root = clone(v)
  for (const [o, c] of map) if (Object.isFrozen(o) && !ArrayBuffer.isView(c)) Object.freeze(c)
  return { map, root }
}

// plain data as handOut walks it
const plain = (x: object): boolean => {
  if (Array.isArray(x)) return x !== Array.prototype
  const p = Object.getPrototypeOf(x)
  return p === Object.prototype || p === null
}

// frozen deeply: no unfrozen part of plain data reachable through plain data
function deeplyFrozenNow(v: unknown, seen: Set<object> = new Set()): boolean {
  if (v === null || typeof v !== 'object' || seen.has(v) || !plain(v)) return true
  seen.add(v)
  if (!Object.isFrozen(v)) return false
  const ks = Array.isArray(v) ? [...v.keys()] : Object.keys(v)
  return ks.every((k) => deeplyFrozenNow((v as any)[k], seen))
}

function diff(map: Map<object, object>, where: string): string[] {
  const bad: string[] = []
  for (const [o, c] of map) if (Object.isFrozen(o) !== Object.isFrozen(c)) bad.push(`${where}: an object frozen ${Object.isFrozen(o)}, its twin under handOut ${Object.isFrozen(c)}`)
  return bad
}

test('handOutAlong and handOutDeep freeze exactly what handOut would, and a "frozen deeply" they give is true (seeded rows and writes, against twins)', () => {
  const bad: string[] = []
  const met = { along: 0, whole: 0, spread: 0, unknown: 0, alongFalse: 0, saidFalseButDeep: 0, froze: 0 }
  for (let seed = 1; seed <= 400 && bad.length === 0; seed++) {
    const R = new Rand(seed * 7919)
    const pool: object[] = []
    let row: unknown = { a: part(R, 3, pool), b: part(R, 3, pool), c: part(R, 2, pool) }
    if (R.chance(0.1)) Object.freeze(row) // the app froze the row itself
    // the link's first value: handOut, then a look (as a link's attach does)
    handOut(row)
    let deep = handOutDeep(row, undefined, 4096)
    if (deep && !deeplyFrozenNow(row)) bad.push(`seed ${seed}: the first value said frozen deeply, and is not`)
    for (let step = 0; step < 12 && bad.length === 0; step++) {
      const depth = 1 + R.int(4)
      const path: string[] = []
      for (let i = 0; i < depth; i++) path.push(R.pick(KEYS))
      const spread = R.chance(0.15) && row !== null && typeof row === 'object' && !Array.isArray(row)
      let next: unknown
      try {
        if (spread) next = { ...(row as object), [R.pick(KEYS)]: part(R, 2, pool) }
        else if (R.chance(0.2)) next = pathDelete(row, path)
        else next = pathCopy(row, path, R.chance(0.3) && pool.length > 0 ? R.pick(pool) : part(R, 2, pool))
      } catch {
        continue // an array element removed: refused, as the source refuses it
      }
      if (next === null) continue // a remove that removes nothing: no write
      const reachable = reach(next)
      const before = [...reachable].filter((o) => Object.isFrozen(o)).length
      const t = twin(next)
      let said: boolean
      let how: string
      if (!spread && deep && keptPlain(row, path)) {
        met.along++
        how = 'along'
        said = handOutAlong(next, path)
        if (!said) met.alongFalse++
      } else if (deep || spread) {
        if (spread) met.spread++
        else met.whole++
        how = 'whole, with the last value'
        said = handOutDeep(next, deep ? row : undefined)
      } else {
        met.unknown++
        how = 'handOut'
        handOut(next)
        said = false
      }
      handOut(t.root)
      bad.push(...diff(t.map, `seed ${seed} step ${step} (${how} at ${path.join('.')})`))
      const now = deeplyFrozenNow(next)
      if (said && !now) bad.push(`seed ${seed} step ${step} (${how} at ${path.join('.')}): said frozen deeply, and is not`)
      if (!said && now && how !== 'handOut') met.saidFalseButDeep++
      met.froze += [...reachable].filter((o) => Object.isFrozen(o)).length - before
      deep = said
      row = next
    }
  }
  assert.deepEqual(bad.slice(0, 5), [])
  if (process.env.SHOW_MET) console.log(met)
  // what the run met, so it cannot pass by doing nothing
  assert.ok(met.along > 2000, `along ${met.along}`)
  assert.ok(met.alongFalse > 30, `along, and not frozen deeply after ${met.alongFalse}`)
  assert.ok(met.whole > 60, `whole ${met.whole}`)
  assert.ok(met.spread > 300, `spread ${met.spread}`)
  assert.ok(met.unknown > 100, `unknown ${met.unknown}`)
  assert.ok(met.froze > 5000, `objects frozen ${met.froze}`)
  // a false where true is right only costs speed; it stays rare
  assert.ok(met.saidFalseButDeep * 20 < met.along + met.whole + met.spread, `said not frozen deeply where it was: ${met.saidFalseButDeep}`)
})

test('handOutAlong on a value another reader froze first: freezes nothing, and says frozen deeply only when it is', () => {
  const bad: string[] = []
  let checked = 0
  for (let seed = 1; seed <= 300; seed++) {
    const R = new Rand(seed * 104729)
    const pool: object[] = []
    const row: any = { a: part(R, 3, pool), b: part(R, 2, pool) }
    handOut(row)
    if (!handOutDeep(row, undefined, 4096)) continue
    const path = [R.pick(KEYS), R.pick(KEYS)]
    if (!keptPlain(row, path)) continue
    const next = pathCopy(row, path, part(R, 2, pool))
    handOut(next) // the first reader: the whole walk
    const t = twin(next)
    const said = handOutAlong(next, path)
    bad.push(...diff(t.map, `seed ${seed}`))
    if (said && !deeplyFrozenNow(next)) bad.push(`seed ${seed}: said frozen deeply, and is not`)
    checked++
  }
  assert.deepEqual(bad.slice(0, 5), [])
  if (process.env.SHOW_MET) console.log({ checked })
  assert.ok(checked > 100, `checked ${checked}`)
})

test('a path link on a plain source hands out what the same link on a view hands out, frozen part for frozen part (seeded writes at every depth)', () => {
  const bad: string[] = []
  let calls = 0
  for (let seed = 1; seed <= 40 && bad.length === 0; seed++) {
    const seedRows = (R: Rand) => {
      const pool: object[] = []
      const o: Record<string, unknown> = {}
      for (const k of ['r0', 'r1', 'r2']) o[k] = { a: part(R, 3, pool), b: part(R, 2, pool), n: 0 }
      return o
    }
    const A: any = $(seedRows(new Rand(seed)), { runtime: new Runtime() })
    const B: any = $(seedRows(new Rand(seed)), { runtime: new Runtime() })
    const FB: any = B.filter(() => true)
    // two links at r0 on each: the second is handed a value the first froze
    const paths: string[][] = [['r0'], ['r0'], ['r1', 'a'], ['r2'], ['r0', 'b'], ['r1'], ['r2', 'a', 'b']]
    const seen: [unknown[], unknown[]][] = paths.map(() => [[], []])
    const links = paths.flatMap((p, i) => [
      A.at(...p).connect((v: unknown) => void seen[i][0].push(v)),
      FB.at(...p).connect((v: unknown) => void seen[i][1].push(v)),
    ])
    const RA = new Rand(seed * 31)
    const RB = new Rand(seed * 31)
    for (let step = 0; step < 60; step++) {
      for (const [S, R] of [
        [A, RA],
        [B, RB],
      ] as const) {
        const depth = 1 + R.int(4)
        const at: string[] = [R.pick(['r0', 'r1', 'r2'])]
        for (let i = 1; i < depth; i++) at.push(R.pick(['a', 'b', 'c', 'n']))
        try {
          const what = R.int(10)
          if (what < 2) S.at(...at).remove()
          else if (what === 2) S.at(at[0]).set({ ...S.at(at[0]).get(), n: step }) // a new row, spread from the last
          else if (what === 3) S.at(...at).set(S.at(R.pick(['r0', 'r1', 'r2'])).get()) // a value handed out before
          else S.at(...at).set(part(R, 2, []))
        } catch {
          // an array element removed, a write below what no row holds: refused
        }
      }
    }
    for (let i = 0; i < paths.length; i++) {
      const [va, vb] = seen[i]
      if (va.length !== vb.length) {
        bad.push(`seed ${seed} at ${paths[i].join('.')}: ${va.length} calls on the source, ${vb.length} on the view`)
        continue
      }
      calls += va.length
      for (let j = 0; j < va.length; j++) {
        // the same shape, so walk both together: each object frozen in one is in the other
        const walked = new Set<object>()
        const walk = (x: unknown, y: unknown, where: string): void => {
          if (x === null || typeof x !== 'object' || walked.has(x)) return
          walked.add(x)
          if (y === null || typeof y !== 'object') return void bad.push(`seed ${seed} ${where}: shapes differ`)
          if (Object.isFrozen(x) !== Object.isFrozen(y)) bad.push(`seed ${seed} ${where}: frozen ${Object.isFrozen(x)} on the source, ${Object.isFrozen(y)} on the view`)
          if (opaque(x)) return
          for (const k of Reflect.ownKeys(x)) if (!(Array.isArray(x) && k === 'length')) walk((x as any)[k], (y as any)[k], `${where}.${String(k)}`)
        }
        walk(va[j], vb[j], `${paths[i].join('.')} call ${j}`)
      }
    }
    for (const l of links) l.disconnect()
  }
  assert.deepEqual(bad.slice(0, 5), [])
  if (process.env.SHOW_MET) console.log({ calls })
  assert.ok(calls > 2000, `calls ${calls}`)
})
