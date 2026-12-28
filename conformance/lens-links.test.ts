// conformance/lens-links.test.ts — the lens's read verbs (data 5, D2, B3;
// api/lens.ts "links"): connect(fn) on a root, at a path and on a scalar
// view, connect() as a loop, the handle { value, disconnect }, its ends
// (disconnect(), { signal }, a loop's break, its scope's end),
// connect(records), connect(obj, prop), sink(obj), and changes() and
// past(), which throw (STATUS.md, "fero's slice 4, part 2: the lens, decided
// before the code", items 3 and 7, B3, under the owner's picks L4 to L7 and
// L9, fero's V5-86).
//
// The seeded runs keep two worlds on runtimes of their own, made from one
// seed: links through the lens in one, today's handle in the other. The
// handle's model of a link at a path of a source is its connect([], {
// clone: false }) there (records relative to the path, today's W14), and
// the rule is stated outright beside it: a link is called in a commit iff
// a write of the commit is at, below or above its path (not beside it, not
// on another row) and the value at its path is not the object it was
// (Object.is, read in the handle's world, whose writes copy the same
// paths). A link at a path of a view, where the handle has no connect, is
// held to the value read there. A root link is held to the handle's
// sink(fn) (the same code), a scalar view's link to the handle's records
// there. Links are made at random steps (inside batches too: the first
// call at the batch's commit) and disconnected at random steps.
//
// The plants the frame names turn this file red (each planted in a scratch
// copy and seen red, STATUS.md): a link told of a write beside it; one told
// of a write above that left its value the same object; disconnect() twice
// throwing, or leaving a listener; a listener a link on one signal
// (counted); a break that leaves the link live; a path link's value not
// frozen.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { value, node, Runtime } from '../api/index.ts'
// the handle the lens replaced: the model each link is checked against
import { $, backed } from './model/handle.ts'
import { lensOf, signalLinks } from '../api/lens.ts'
import { Scope, runInScope } from '../kernel/scope.ts'
import { Rand, sameValue, deeplyFrozen, show } from './value-kit.ts'
import { RefBacking } from './backing-ref.ts'

// ── paths, rows and writes ────────────────────────────────────────────────────

const PROBES = ['then', 'toJSON', 'constructor', '$$typeof', 'asymmetricMatch', 'nodeType', 'subscribe']
const OBJ_KEYS = ['a', 'b', 'c', '0', '1', 'k7', 'set', 'then']
const ARR_KEYS = ['0', '1', '2', '3', '4', '5']
const FIELDS = ['n', 'v', 'sub', 'x', 'tags', 'set', 'then', '0']

function rowOf(rand: Rand, depth = 0): unknown {
  const r: Record<string, unknown> = {}
  if (rand.chance(0.8)) r.n = rand.int(5)
  if (rand.chance(0.5)) r.v = rand.chance(0.5) ? rand.int(4) : rand.pick(['x', 'y'])
  if (rand.chance(0.4)) r.tags = [rand.int(3), rand.int(3)]
  if (depth < 2 && rand.chance(0.5)) r.sub = rowOf(rand, depth + 1)
  if (rand.chance(0.2)) r.x = rand.int(3)
  return r
}

function valueOf(rand: Rand): unknown {
  switch (rand.int(7)) {
    case 0:
    case 1:
    case 2:
      return rand.int(5)
    case 3:
      return rand.pick(['x', 'y'])
    case 4:
      return rowOf(rand, 1)
    case 5:
      return rowOf(rand)
    default:
      return rand.chance(0.5) ? null : undefined
  }
}

type Style = readonly (readonly ['p' | 'a', number, boolean])[]
interface At {
  readonly p: string[]
  readonly style: Style
}

function pathOf(rand: Rand, keys: readonly string[], max = 4): At {
  const depth = 1 + rand.int(max)
  const p = [rand.pick(keys)]
  for (let i = 1; i < depth; i++) p.push(rand.pick(FIELDS))
  const style: ['p' | 'a', number, boolean][] = []
  let i = 0
  while (i < p.length) {
    const take = 1 + rand.int(p.length - i)
    const anyProbe = p.slice(i, i + take).some((k) => PROBES.includes(k))
    style.push([anyProbe || rand.chance(0.5) ? 'a' : 'p', take, rand.chance(0.5)])
    i += take
  }
  return { p, style }
}

function lensAtPath(root: any, at: At): any {
  let l = root
  let i = 0
  for (const [mode, count, num] of at.style) {
    const ks = at.p.slice(i, i + count)
    if (mode === 'p') for (const k of ks) l = l[k]
    else l = l.at(...ks.map((k) => (num && /^\d+$/.test(k) ? Number(k) : k)))
    i += count
  }
  return l
}

function handleAtPath(root: any, p: readonly string[]): any {
  let h = root
  for (const k of p) h = h.get(k)
  return h
}

function read(fn: () => unknown): unknown {
  try {
    return fn()
  } catch (e) {
    return 'throws ' + (e as Error).message
  }
}

// A write's place against a link's path: another row, above, at, below, or
// beside it (the frame's words for data's rule).
function relation(w: readonly string[], q: readonly string[]): 'other' | 'above' | 'at' | 'below' | 'beside' {
  if (w[0] !== q[0]) return 'other'
  let i = 0
  while (i < w.length && i < q.length && w[i] === q[i]) i++
  if (i === w.length && i === q.length) return 'at'
  if (i === w.length) return 'above'
  if (i === q.length) return 'below'
  return 'beside'
}

type Op =
  | { readonly k: 'set'; readonly at: At; readonly v: unknown }
  | { readonly k: 'remove'; readonly at: At }
  | { readonly k: 'patch'; readonly pairs: [string, unknown][] }
  | { readonly k: 'insert'; readonly v: unknown }
  | { readonly k: 'batch'; readonly ops: Op[] }

function opOf(rand: Rand, keys: readonly string[], arrayBorn: boolean, inBatch = false): Op {
  const x = rand.int(100)
  if (x < 50) return { k: 'set', at: pathOf(rand, keys), v: valueOf(rand) }
  if (x < 65) return { k: 'remove', at: pathOf(rand, keys) }
  if (x < 75) {
    const pairs: [string, unknown][] = []
    for (let i = 1 + rand.int(2); i > 0; i--) pairs.push([rand.pick(keys), rowOf(rand)])
    return { k: 'patch', pairs }
  }
  if (x < 82 && arrayBorn) return { k: 'insert', v: rowOf(rand) }
  if (inBatch || x < 88) {
    const k = rand.pick(keys)
    return { k: 'set', at: { p: [k, 'n'], style: [[PROBES.includes(k) ? 'a' : 'p', 2, false]] }, v: rand.int(5) }
  }
  const ops: Op[] = []
  for (let i = 2 + rand.int(3); i > 0; i--) ops.push(opOf(rand, keys, arrayBorn, true))
  return { k: 'batch', ops }
}

// ── the worlds ────────────────────────────────────────────────────────────────

const big = (r: any) => r !== null && typeof r === 'object' && typeof r.n === 'number' && r.n > 1
const shape = (r: any) => (r !== null && typeof r === 'object' ? { n: r.n ?? null, sub: r.sub ?? null } : { n: null, sub: null })

interface World {
  readonly rt: Runtime
  readonly lens: boolean
  readonly src: any
  readonly targets: Record<string, any> // the source and its views, by name
  readonly sum: any
}

function makeWorld(seed: number, lens: boolean, arrayBorn: boolean): World {
  const rand = new Rand(seed)
  const rt = new Runtime()
  let rows: unknown
  if (arrayBorn) {
    const a: unknown[] = []
    for (let i = 0; i < 4; i++) a.push(rowOf(rand))
    rows = a
  } else {
    const o: Record<string, unknown> = {}
    for (const k of OBJ_KEYS) if (rand.chance(0.6)) o[k] = rowOf(rand)
    rows = o
  }
  const h = $(rows as any, { runtime: rt })
  const src = lens ? lensOf(h[node]) : h
  return { rt, lens, src, targets: { src, filter: src.filter(big), map: src.map(shape) }, sum: src.sum('n') }
}

// What one step wrote: the paths of the writes that did not throw (text
// keys), and its outcome.
function apply(w: World, op: Op, paths: string[][]): string {
  const d = w.src
  try {
    switch (op.k) {
      case 'set': {
        const v = structuredClone(op.v)
        if (w.lens) lensAtPath(d, op.at).set(v)
        else handleAtPath(d, op.at.p).update(v)
        paths.push(op.at.p)
        break
      }
      case 'remove':
        if (w.lens) lensAtPath(d, op.at).remove()
        else handleAtPath(d, op.at.p).remove()
        paths.push(op.at.p)
        break
      case 'patch':
        d.patch(structuredClone(op.pairs))
        for (const [k] of op.pairs) paths.push([k])
        break
      case 'insert':
        paths.push([String(d.insert(structuredClone(op.v)))])
        break
      case 'batch':
        w.rt.batch(() => {
          for (const o of op.ops) apply(w, o, paths)
        })
        break
    }
    return 'ok'
  } catch (e) {
    return 'throws ' + (e as Error).message
  }
}

// A link in both worlds, and what each side saw.
interface Pair {
  readonly id: number
  readonly kind: 'path' | 'root' | 'scalar'
  readonly on: string // the source or a view
  readonly at: At | null
  readonly calls: { v: unknown; c: any }[] // the lens's link
  readonly self: unknown // the lens a root link was called on
  readonly link: any
  readonly recs: unknown[] // the handle's records (a path of the source, a scalar view)
  readonly hcalls: any[] // the handle's sink(fn) (a root)
  readonly hsub: any
  seenCalls: number
  seenRecs: number
  seenH: number
  before: unknown // the handle's read at its path before the step
  through: boolean // that read went through a value that is no object (a string row's own length or a character)
  fresh: boolean // made in this step
  live: boolean
}

function makePair(id: number, A: World, B: World, rand: Rand, keys: readonly string[]): Pair {
  const x = rand.int(10)
  const kind: Pair['kind'] = x < 6 ? 'path' : x < 8 ? 'root' : 'scalar'
  const on = kind === 'scalar' ? 'sum' : rand.pick(['src', 'src', 'filter', 'map'])
  const at = kind === 'path' ? pathOf(rand, keys) : null
  const calls: { v: unknown; c: any }[] = []
  const recs: unknown[] = []
  const hcalls: any[] = []
  const lt = on === 'sum' ? A.sum : A.targets[on]
  const ht = on === 'sum' ? B.sum : B.targets[on]
  const self = kind === 'path' ? lensAtPath(lt, at!) : lt
  const link = self.connect((v: unknown, c: any) => {
    calls.push({ v, c })
  })
  let hsub: any = null
  if (kind === 'path' && on === 'src') hsub = handleAtPath(ht, at!.p).connect(recs, { clone: false })
  else if (kind === 'root') hsub = ht.sink((_v: unknown, c: any) => hcalls.push(c))
  else if (kind === 'scalar') hsub = ht.connect(recs, { clone: false })
  return { id, kind, on, at, calls, self, link, recs, hcalls, hsub, seenCalls: 0, seenRecs: 0, seenH: 0, before: undefined, through: false, fresh: true, live: true }
}

function handleRead(B: World, p: Pair): unknown {
  return read(() => handleAtPath(B.targets[p.on], p.at!.p)[value])
}

// Frozen as every read of data freezes what it hands out (kernel handOut):
// each object, and each array with its items. An array's named field (a
// write of a field through an array keeps the array and sets the field on
// it) is not walked, so it is not frozen: today's handle reads give the
// same, and the lens reads the rows as they do.
function frozenAsRead(v: unknown): boolean {
  if (v === null || typeof v !== 'object' || v instanceof Uint8Array) return true
  if (!Object.isFrozen(v)) return false
  if (Array.isArray(v)) return v.every(frozenAsRead)
  return Object.keys(v).every((k) => frozenAsRead((v as Record<string, unknown>)[k]))
}

const SKIP = Symbol('skip')

// The read at a link's path goes through a value that is no object: a
// string row's "sub" reads the string's method, which a write below the
// string (making the row an object) takes away with no record at the path.
function throughNoObject(B: World, p: Pair): boolean {
  const at = p.at!.p
  for (let i = 1; i < at.length; i++) {
    const v = read(() => handleAtPath(B.targets[p.on], at.slice(0, i))[value])
    if (v !== null && v !== undefined && typeof v !== 'object') return true
  }
  return false
}

// The handle's relative records, folded into a value (a copy at each step
// of a path, as a write's path copy makes).
function foldRecs(v: unknown, recs: readonly unknown[]): unknown {
  for (const r of recs as { type: string; key: string[]; value: unknown }[]) {
    if (r.key.length === 0) {
      v = r.type === 'remove' ? undefined : r.value
      continue
    }
    if (v === null || typeof v !== 'object') return SKIP // a write through a value that is no object: its record cannot say what stays
    const set = (cur: unknown, i: number): unknown => {
      const o: any = cur !== null && typeof cur === 'object' ? (Array.isArray(cur) ? [...cur] : { ...cur }) : {}
      const k = r.key[i]
      if (i === r.key.length - 1) {
        if (r.type === 'remove') delete o[k]
        else o[k] = r.value
      } else o[k] = set(o[k], i + 1)
      return o
    }
    v = set(v, 0)
  }
  return v
}

// After a step: each link against its model.
function check(p: Pair, B: World, paths: string[][], arrayBorn: boolean, at: string, bad: string[]): void {
  const calls = p.calls.slice(p.seenCalls)
  const recs = p.recs.slice(p.seenRecs)
  const hcalls = p.hcalls.slice(p.seenH)
  p.seenCalls = p.calls.length
  p.seenRecs = p.recs.length
  p.seenH = p.hcalls.length
  const say = (what: string) => bad.push(`${at}: link ${p.id} (${p.kind} on ${p.on}${p.at ? ' at ' + show(p.at.p) : ''}): ${what}`)
  if (!p.live) {
    if (calls.length > 0) say(`called ${calls.length} times after its disconnect()`)
    return
  }
  if (p.kind === 'root') {
    if (calls.length !== hcalls.length) return say(`${calls.length} calls, the handle's sink(fn) ${hcalls.length}`)
    for (let i = 0; i < calls.length; i++) {
      const { v, c } = calls[i]
      const hc = hcalls[i]
      if (v !== p.self) say('its value is not the lens it was called on')
      if (c.first !== hc.first) say(`c.first ${c.first}, the handle's ${hc.first}`)
      if (!sameValue(c.diff, hc.diff)) say(`c.diff ${show(c.diff)}, the handle's ${show(hc.diff)}`)
      if (!sameValue(c.recs(), hc.recs())) say(`c.recs() ${show(c.recs())}, the handle's ${show(hc.recs())}`)
    }
    return
  }
  if (p.kind === 'scalar') {
    const want = recs.length > 0 ? 1 : 0
    if (calls.length !== want) return say(`${calls.length} calls, the handle's records ${show(recs)}`)
    if (want === 1) {
      const { v, c } = calls[0]
      if (!sameValue(v, B.sum[value])) say(`value ${show(v)}, the handle's ${show(B.sum[value])}`)
      if (c.first !== p.fresh) say(`c.first ${c.first} in a step that ${p.fresh ? 'made' : 'did not make'} it`)
      if (!sameValue(c.recs(), recs)) say(`c.recs() ${show(c.recs())}, the handle's ${show(recs)}`)
    }
    return
  }
  const after = handleRead(B, p)
  if (p.fresh) {
    // made in this step: its first call, and the handle's opening record
    if (calls.length !== 1) return say(`made in this step, called ${calls.length} times`)
    const { v, c } = calls[0]
    if (!c.first) say('its first call has c.first false')
    if (!sameValue(v, after)) say(`first value ${show(v)}, the handle reads ${show(after)}`)
    if (!frozenAsRead(v)) say(`its first value ${show(v)} is not frozen (the object itself: ${Object.isFrozen(v)})`)
    if (p.on === 'src' && !sameValue(c.recs(), recs)) say(`first c.recs() ${show(c.recs())}, the handle's ${show(recs)}`)
    return
  }
  // data's rule, outright: a write of the step at, below or above the path,
  // and the value there not the object it was
  const touched = paths.some((w) => {
    const r = relation(w, p.at!.p)
    return r === 'above' || r === 'at' || r === 'below'
  })
  const before = p.before
  const changed = !Object.is(before, after)
  const want = p.on === 'src' ? touched && changed : changed
  if (calls.length !== (want ? 1 : 0))
    return say(
      `${calls.length} calls where the rule gives ${want ? 1 : 0} (writes ${show(paths)}, ${touched ? 'one at, below or above it' : 'none at, below or above it'}; ${changed ? 'changed' : 'the same object'}: ${show(before)} then ${show(after)})`,
    )
  if (p.on === 'src') {
    // the handle's records fold from the value before to the value after;
    // where no call is due they leave it as it was (today's handle tells a
    // row's add even when the value at its path stays undefined)
    const folded = foldRecs(before, recs)
    if (folded !== SKIP && !p.through && !sameValue(folded, after, false)) say(`the handle's records ${show(recs)} fold ${show(before)} to ${show(folded)}, not ${show(after)}`)
    if (!want && !recs.every((r: any) => r.key.length === 0 && Object.is(r.type === 'remove' ? undefined : r.value, before)))
      say(`the handle's records ${show(recs)} move the value where the rule gives no call`)
  }
  if (!want) return
  const { v, c } = calls[0]
  if (!sameValue(v, after)) say(`value ${show(v)}, the handle reads ${show(after)}`)
  if (!frozenAsRead(v)) say(`its value ${show(v)} is not frozen`)
  if (c.first) say('c.first true on a later call')
  if (p.on === 'src' && !sameValue(c.recs(), recs)) say(`c.recs() ${show(c.recs())}, the handle's ${show(recs)}`)
  const e = c.diff[0]
  const op = before === undefined ? 'add' : after === undefined ? 'remove' : 'update'
  if (c.diff.length !== 1 || e.op !== op) return say(`c.diff ${show(c.diff)}, where one ${op} is due`)
  if (e.key !== (arrayBorn ? Number(p.at!.p[0]) : p.at!.p[0])) say(`c.diff's key ${show(e.key)}`)
  if (op !== 'add' && !sameValue(e.prev, before)) say(`c.diff's prev ${show(e.prev)}, before ${show(before)}`)
  if (op !== 'remove' && e.row !== v) say("c.diff's row is not the value given")
}

function linksRun(seed: number, arrayBorn: boolean, steps: number, bad: string[]): void {
  const A = makeWorld(seed, true, arrayBorn)
  const B = makeWorld(seed, false, arrayBorn)
  const keys = arrayBorn ? ARR_KEYS : OBJ_KEYS
  const rand = new Rand(seed * 131 + (arrayBorn ? 11 : 5))
  const pairs: Pair[] = []
  for (let i = 0; i < 6; i++) pairs.push(makePair(pairs.length, A, B, rand, keys))
  for (const p of pairs) check(p, B, [], arrayBorn, `seed ${seed} at the start`, bad)
  for (const p of pairs) p.fresh = false
  for (let s = 0; s < steps && bad.length === 0; s++) {
    for (const p of pairs)
      if (p.kind === 'path' && p.live) {
        p.before = handleRead(B, p)
        p.through = throughNoObject(B, p)
      }
    const op = opOf(rand, keys, arrayBorn)
    const pa: string[][] = []
    const pb: string[][] = []
    // now and then a link made inside the step's batch (its first call at
    // the batch's commit), and one ended
    const make = rand.chance(0.15)
    let oa: string
    let ob: string
    if (make && op.k === 'batch') {
      let made: Pair | null = null
      oa = 'ok'
      ob = 'ok'
      A.rt.batch(() =>
        B.rt.batch(() => {
          const half = op.ops.length >> 1
          for (let i = 0; i < op.ops.length; i++) {
            if (i === half) made = makePair(pairs.length, A, B, rand, keys)
            const xa = apply(A, op.ops[i], pa)
            const xb = apply(B, op.ops[i], pb)
            if (xa !== xb) oa = `op ${i}: lens ${xa}, handle ${xb}`
          }
        }),
      )
      if (made !== null) pairs.push(made)
    } else {
      oa = apply(A, op, pa)
      ob = apply(B, op, pb)
      if (make) pairs.push(makePair(pairs.length, A, B, rand, keys))
    }
    if (oa !== ob) bad.push(`seed ${seed} step ${s} (${op.k}): lens ${oa}, handle ${ob}`)
    if (show(pa) !== show(pb)) bad.push(`seed ${seed} step ${s}: wrote ${show(pa)} and ${show(pb)}`)
    for (const p of pairs) check(p, B, pa, arrayBorn, `seed ${seed} step ${s} (${op.k})`, bad)
    for (const p of pairs) p.fresh = false
    if (rand.chance(0.1)) {
      const p = rand.pick(pairs)
      if (p.live) {
        p.link.disconnect()
        if (rand.chance(0.5)) p.link.disconnect() // safe twice
        p.hsub?.dispose()
        p.live = false
      }
    }
  }
}

test('connect(fn): seeded links at every depth, on a source, a filter, a map, a root and a sum, over writes at every depth, as data\'s rule says and today\'s handle gives', () => {
  const bad: string[] = []
  for (let seed = 1; seed <= 40 && bad.length === 0; seed++) {
    linksRun(seed, false, 50, bad)
    linksRun(seed, true, 50, bad)
  }
  assert.deepEqual(bad.slice(0, 5), [])
})

// Over a backed source: a path link against the handle's connect([]) there
// (the same rule: a take's change is a whole-row update, and a row made
// from bytes is a new object, so a link at an object is called whenever its
// row changes, one at a number only when the number moves).
test('connect(fn) at a path of a backed source: seeded, against the handle\'s connect([]) there, after each take', () => {
  const bad: string[] = []
  const keys = ['a', 'b', 'c', 'd']
  for (let seed = 1; seed <= 20 && bad.length === 0; seed++) {
    const rand = new Rand(seed)
    const rows: Record<string, unknown> = {}
    for (const k of keys) if (rand.chance(0.7)) rows[k] = rowOf(rand)
    const opts = { rows, numbering: rand.chance(0.5) ? ('arrival' as const) : { seed: seed * 3 + 1 }, reuse: rand.chance(0.5) }
    const ra = new RefBacking(structuredClone(opts))
    const rb = new RefBacking(structuredClone(opts))
    const A = lensOf(backed(ra, { runtime: new Runtime() })[node])
    const B = backed(rb, { runtime: new Runtime() })
    const live = new Set(Object.keys(rows))
    const links: { at: At; calls: unknown[]; recs: unknown[]; seen: number; seenR: number; none: boolean }[] = []
    for (let i = 0; i < 5; i++) {
      const at = pathOf(rand, keys, 3)
      const l = { at, calls: [] as unknown[], recs: [] as unknown[], seen: 0, seenR: 0, none: false }
      lensAtPath(A, at).connect((v: unknown) => l.calls.push(v))
      handleAtPath(B, at.p).connect(l.recs, { clone: false })
      l.seen = l.calls.length // the first call, and the handle's opening record
      l.seenR = l.recs.length
      l.none = read(() => handleAtPath(B, at.p)[value]) === undefined
      links.push(l)
    }
    for (let s = 0; s < 30 && bad.length === 0; s++) {
      for (let i = 1 + rand.int(3); i > 0; i--) {
        const k = rand.pick(keys)
        const x = rand.int(10)
        const v = rowOf(rand)
        for (const ref of [ra, rb]) {
          if (x < 5 || !live.has(k)) ref.set(k, structuredClone(v))
          else if (x < 8) ref.write(k, ['n'], (v as any).n ?? 1)
          else ref.remove(k)
        }
        if (x < 5 || !live.has(k)) live.add(k)
        else if (x >= 8) live.delete(k)
      }
      ra.take()
      rb.take()
      for (const l of links) {
        const calls = l.calls.slice(l.seen)
        const recs = l.recs.slice(l.seenR)
        l.seen = l.calls.length
        l.seenR = l.recs.length
        // today's handle tells a row's add even where the value at its path
        // stays undefined: the rule does not
        const want = recs.some((r: any) => !(l.none && r.key.length === 0 && r.type === 'update' && r.value === undefined)) ? 1 : 0
        const now = read(() => handleAtPath(B, l.at.p)[value])
        l.none = now === undefined
        if (calls.length !== want) bad.push(`backed seed ${seed} step ${s} at ${show(l.at.p)}: ${calls.length} calls, the handle's records ${show(recs)}`)
        else if (want === 1 && (!sameValue(calls[0], now) || !deeplyFrozen(calls[0])))
          bad.push(`backed seed ${seed} step ${s} at ${show(l.at.p)}: value ${show(calls[0])}, the handle reads ${show(now)}`)
      }
    }
  }
  assert.deepEqual(bad.slice(0, 5), [])
})

// ── the loop ──────────────────────────────────────────────────────────────────

// Folds a turn's diff into a model of the rows (a root) or the value (a path).
function foldRows(m: Map<unknown, unknown>, diff: readonly any[]): void {
  for (const e of diff) {
    if (e.op === 'remove') m.delete(e.key)
    else m.set(e.key, e.row)
  }
}

test('connect() is a loop: each turn the newest value, c.diff merged since the last turn (one change a row, the first prev kept), seeded with turns taken at random points', async () => {
  const bad: string[] = []
  for (let seed = 1; seed <= 30 && bad.length === 0; seed++) {
    const rand = new Rand(seed)
    const rt = new Runtime()
    const rows: Record<string, unknown> = {}
    for (const k of OBJ_KEYS) if (rand.chance(0.6)) rows[k] = rowOf(rand)
    const d = lensOf($(rows, { runtime: rt })[node])
    const at = pathOf(rand, OBJ_KEYS, 3)
    const rootLoop = d.connect()
    const pathLoop = lensAtPath(d, at).connect()
    const ri = rootLoop[Symbol.asyncIterator]()
    const pi = pathLoop[Symbol.asyncIterator]()
    const model = new Map<unknown, unknown>()
    let pathPrev: unknown = undefined
    let firstRoot = true
    let firstPath = true
    // a next() that lost its race to setImmediate still takes the next turn:
    // it is raced again, not asked again
    let rootNext: Promise<IteratorResult<[unknown, any]>> | null = null
    let pathNext: Promise<IteratorResult<[unknown, any]>> | null = null
    for (let s = 0; s < 40 && bad.length === 0; s++) {
      const paths: string[][] = []
      const op = opOf(rand, OBJ_KEYS, false)
      apply({ rt, lens: true, src: d, targets: {}, sum: null }, op, paths)
      if (rand.chance(0.4)) {
        // every turn waiting, of each loop (a loop that waited was given a
        // turn at the commit that came): the root's merged diffs fold to
        // the rows now, the path's last value is the value there now
        for (;;) {
          rootNext ??= ri.next()
          const r = await Promise.race([rootNext, new Promise((res) => setImmediate(() => res('none')))])
          if (r === 'none') break
          rootNext = null
          const t = (r as IteratorResult<[unknown, any]>).value
          if (t[0] !== rootLoop.value) bad.push(`seed ${seed} step ${s}: a root turn's value is not the lens`)
          if (t[1].first !== firstRoot) bad.push(`seed ${seed} step ${s}: root turn first ${t[1].first}`)
          firstRoot = false
          const keys = new Set<unknown>()
          for (const e of t[1].diff) {
            if (keys.has(e.key)) bad.push(`seed ${seed} step ${s}: two changes of row ${show(e.key)} in one turn`)
            keys.add(e.key)
            if (e.op !== 'add' && !sameValue(e.prev, model.get(e.key)))
              bad.push(`seed ${seed} step ${s}: row ${show(e.key)}'s prev ${show(e.prev)} is not the last turn's ${show(model.get(e.key))}`)
            if (e.op === 'add' && model.has(e.key)) bad.push(`seed ${seed} step ${s}: an add of row ${show(e.key)}, which the turns hold`)
            if (e.op === 'update' && Object.is(e.prev, e.row)) bad.push(`seed ${seed} step ${s}: an update of row ${show(e.key)} whose row is its prev (clause 8)`)
          }
          foldRows(model, t[1].diff)
          assert.throws(() => t[1].recs(), /a loop's turn merges the commits since the last turn, so it has no records/)
        }
        const now = d.get() as Record<string, unknown>
        const m: Record<string, unknown> = {}
        for (const [k, v] of model) m[k as string] = v
        if (!sameValue(m, now, false)) bad.push(`seed ${seed} step ${s}: the root turns fold to ${show(m)}, the rows are ${show(now)}`)
        let last: unknown = pathPrev
        for (;;) {
          pathNext ??= pi.next()
          const pr = await Promise.race([pathNext, new Promise((res) => setImmediate(() => res('none')))])
          if (pr === 'none') break
          pathNext = null
          const [v, c] = (pr as IteratorResult<[unknown, any]>).value
          if (!frozenAsRead(v)) bad.push(`seed ${seed} step ${s}: a path turn's value is not frozen`)
          if (c.first !== firstPath) bad.push(`seed ${seed} step ${s}: path turn first ${c.first}`)
          const e = c.diff[0]
          if (c.diff.length > 1) bad.push(`seed ${seed} step ${s}: a path turn with ${c.diff.length} changes`)
          if (e !== undefined && e.op !== 'add' && !sameValue(e.prev, last))
            bad.push(`seed ${seed} step ${s}: a path turn's prev ${show(e.prev)}, the last turn's value ${show(last)}`)
          if (e !== undefined && e.op !== 'remove' && e.row !== v) bad.push(`seed ${seed} step ${s}: a path turn's row is not its value`)
          if (e !== undefined && e.op === 'update' && Object.is(e.prev, e.row)) bad.push(`seed ${seed} step ${s}: a path turn's update whose row is its prev (clause 8)`)
          // no change: the first turn of no value, or a value put back as the
          // last turn gave it (clause 8)
          if (e === undefined && !(c.first ? v === undefined : sameValue(v, last))) bad.push(`seed ${seed} step ${s}: a path turn with no change`)
          last = v
          firstPath = false
        }
        pathPrev = last
        const want = read(() => lensAtPath(d, at).get())
        if (!firstPath && !sameValue(last, want)) bad.push(`seed ${seed} step ${s}: the path's last turn ${show(last)}, the lens reads ${show(want)}`)
      }
    }
    rootLoop.disconnect()
    pathLoop.disconnect()
    if ((d[node] as any).paths !== null) bad.push(`seed ${seed}: a reader left after the loops ended`)
  }
  assert.deepEqual(bad.slice(0, 5), [])
})

// ── lifetimes: E-56's seventeen cases, as data has them ──────────────────────
//
// E-56 (probe 4) checked 17 cases of disconnect(), signal, until, once and
// break on one link. data has disconnect(), { signal }, a loop's break and
// its scope's end, and its first call comes at once (L4): so the cases of
// until and once are data's refusals, and the first-call cases are data's
// (the handle is not set inside the first call).

const mk = () => {
  const rt = new Runtime()
  const h = $({ k1: { n: 1 }, k2: { n: 2 } }, { runtime: rt })
  return { rt, h, d: lensOf(h[node]), readers: () => (h[node] as any).paths?.readers ?? 0, effects: () => h[node].effects.length }
}
const flush = () => new Promise((r) => setImmediate(r))

test('lifetimes 1, 2, 2b: disconnect twice; a signal that aborts after disconnect (its listener gone); the two together', () => {
  {
    const r = mk()
    let b = 0
    const A = r.d.k1.connect(() => {})
    r.d.k1.connect(() => {
      b++
    })
    A.disconnect()
    A.disconnect()
    b = 0
    r.d.k1.n.set(2)
    assert.equal(b, 1)
    assert.equal(r.readers(), 1)
  }
  {
    const r = mk()
    const ac = new AbortController()
    let b = 0
    const A = r.d.k1.connect(() => {}, { signal: ac.signal })
    r.d.k1.connect(() => {
      b++
    })
    A.disconnect()
    assert.equal(getEventListeners(ac.signal, 'abort').length, 0, 'disconnect() took its listener off the signal')
    ac.abort()
    b = 0
    r.d.k1.n.set(3)
    assert.equal(b, 1)
    assert.equal(r.readers(), 1)
  }
  {
    const r = mk()
    const ac = new AbortController()
    let b = 0
    const A = r.d.k1.connect(() => {}, { signal: ac.signal })
    r.d.k1.connect(() => {
      b++
    })
    A.disconnect()
    ac.abort()
    b = 0
    r.d.k1.n.set(4)
    assert.equal(b, 1)
    assert.equal(r.readers(), 1)
  }
})

test('lifetimes 3, 4, 9, 16: until and once are not data\'s: each is refused, naming the ends data has', () => {
  const r = mk()
  for (const o of [{ until: {} }, { once: true }, { from: 'now' }, { ready: true }])
    assert.throws(() => r.d.k1.connect(() => {}, o), /data: connect\(\) has no \w+ option — a link in data ends at disconnect\(\), \{ signal \}, a loop's break or its scope's end/)
  assert.throws(() => r.d.k1.connect({ once: true }), /has no once option/)
  assert.equal(r.readers(), 0)
})

test('lifetime 5: break ends the link; a loop over a handle nobody kept leaves no link; a handle made with a function is no loop', async () => {
  const r = mk()
  let fnCalls = 0
  const h = r.d.k1.connect(() => {
    fnCalls++
  })
  assert.equal(typeof (h as any)[Symbol.asyncIterator], 'undefined')
  let loops = 0
  const L = r.d.k1.connect()
  const loop = (async () => {
    for await (const _x of L) {
      if (++loops === 2) break
    }
  })()
  await flush()
  r.d.k1.n.set(10)
  await loop
  assert.equal(loops, 2)
  assert.throws(() => L.value, /this link has ended/)
  fnCalls = 0
  r.d.k1.n.set(11)
  assert.equal(fnCalls, 1, 'the callback link is not the loop')
  assert.equal(r.readers(), 1, 'the loop left no reader')
  for await (const _x of r.d.k2.connect()) break
  assert.equal(r.readers(), 1)
  for await (const _x of r.d.connect()) break
  assert.equal(r.effects(), 0)
  // a throw out of the loop's body ends it too
  await assert.rejects(async () => {
    for await (const _x of r.d.k2.connect()) throw new Error('out')
  }, /out/)
  assert.equal(r.readers(), 1)
})

test('lifetime 6: the first call comes at once, inside connect(): the handle is not set there, so a link ends itself from a later call', () => {
  const r = mk()
  let calls = 0
  let err: unknown = null
  try {
    const h = r.d.k1.connect(() => {
      calls++
      h.disconnect()
    })
  } catch (e) {
    err = e
  }
  assert.ok(err instanceof ReferenceError, 'the first call is at once: h is not set yet')
  assert.equal(calls, 1)
  assert.equal(r.readers(), 0, 'a first call that throws leaves no link')
  r.d.k1.n.set(12) // a later write throws nothing
  calls = 0
  const h2 = r.d.k1.connect((_v: unknown, c: any) => {
    calls++
    if (!c.first) h2.disconnect()
  })
  r.d.k1.n.set(13)
  r.d.k1.n.set(14)
  assert.equal(calls, 2)
  assert.equal(r.readers(), 0)
})

test('lifetime 7: one signal for 1,000 links holds one listener; 500 closed by hand, then abort ends the rest', () => {
  const r = mk()
  const ac = new AbortController()
  const hs: any[] = []
  for (let i = 0; i < 1000; i++) hs.push(r.d.k1.connect(() => {}, { signal: ac.signal }))
  assert.equal(getEventListeners(ac.signal, 'abort').length, 1, 'one listener a signal, not one a link')
  for (let i = 0; i < 500; i++) hs[i].disconnect()
  assert.equal(signalLinks(ac.signal), 500)
  assert.equal(getEventListeners(ac.signal, 'abort').length, 1)
  ac.abort()
  assert.equal(r.readers(), 0)
  assert.equal(getEventListeners(ac.signal, 'abort').length, 0)
  assert.ok(hs.every((h) => read(() => h.value) !== 1 && String(read(() => h.value)).startsWith('throws')))
  // and the listener goes with the last link ended by hand
  const ac2 = new AbortController()
  const two = [r.d.k1.connect(() => {}, { signal: ac2.signal }), r.d.connect(() => {}, { signal: ac2.signal })]
  two[0].disconnect()
  assert.equal(getEventListeners(ac2.signal, 'abort').length, 1)
  two[1].disconnect()
  assert.equal(getEventListeners(ac2.signal, 'abort').length, 0)
})

test('lifetime 8: a link that disconnects another in the same commit: the other is not called for it', () => {
  const r = mk()
  let bCalls = 0
  let B: any = null
  const A = r.d.k1.connect((_v: unknown, c: any) => {
    if (!c.first) B.disconnect()
  })
  B = r.d.k1.connect(() => {
    bCalls++
  })
  bCalls = 0
  r.d.k1.n.set(13)
  assert.equal(bCalls, 0)
  assert.equal(r.readers(), 1)
  A.disconnect()
  // a root link and a path link on one node, ended across kinds
  let rootCalls = 0
  let P: any = null
  const R = r.d.connect((_v: unknown, c: any) => {
    if (!c.first) P.disconnect()
    rootCalls++
  })
  let pCalls = 0
  P = r.d.k2.connect(() => {
    pCalls++
  })
  pCalls = 0
  r.d.k2.n.set(5)
  assert.equal(pCalls, 0)
  assert.equal(rootCalls, 2)
  R.disconnect()
})

test('lifetimes 10, 14: two ends on one link: the first removes the other\'s hold; the callback aborts its own signal on its first call', () => {
  const r = mk()
  const ac = new AbortController()
  const s = new Scope(null)
  const h = runInScope(s, () => r.d.k1.connect(() => {}, { signal: ac.signal }))
  assert.equal((s as any).owned.size, 1)
  ac.abort()
  assert.equal((s as any).owned.size, 0, 'the abort took the link out of its scope')
  assert.equal(r.readers(), 0)
  s.dispose()
  assert.throws(() => h.value, /ended/)
  const ac2 = new AbortController()
  let calls = 0
  const h2 = r.d.k1.connect(() => {
    calls++
    ac2.abort()
  }, { signal: ac2.signal })
  r.d.k1.n.set(15)
  assert.equal(calls, 1)
  assert.throws(() => h2.value, /ended/)
  assert.equal(r.readers(), 0)
  assert.equal(getEventListeners(ac2.signal, 'abort').length, 0)
})

test('lifetime 11: a link\'s value is read only while it is live: after each end it throws; a root link\'s lens stays an address', async () => {
  const ends: [string, (h: any, ac: AbortController, s: Scope) => Promise<void> | void][] = [
    ['disconnect()', (h) => h.disconnect()],
    ['an abort', (_h, ac) => ac.abort()],
    ['its scope\'s end', (_h, _ac, s) => s.dispose()],
    [
      'a break',
      async (h) => {
        for await (const _x of h) break
      },
    ],
  ]
  for (const [name, end] of ends) {
    const r = mk()
    const ac = new AbortController()
    const s = new Scope(null)
    let lensGiven: any = null
    const path = runInScope(s, () => r.d.k1.connect({ signal: ac.signal }))
    const root = runInScope(s, () =>
      name === 'a break'
        ? r.d.connect({ signal: ac.signal })
        : r.d.connect((v: unknown) => {
            lensGiven = v
          }, { signal: ac.signal }),
    )
    assert.ok(sameValue(path.value, { n: 1 }))
    assert.equal(root.value, name === 'a break' ? root.value : lensGiven)
    await end(path, ac, s)
    await end(root, ac, s)
    assert.throws(() => path.value, /this link has ended/, name)
    assert.throws(() => root.value, /this link has ended/, name)
    if (lensGiven !== null) assert.ok(sameValue(lensGiven.k1.get(), { n: 1 }), 'the lens a root link gave is still an address')
  }
})

test('lifetimes 12, 13: a link whose signal had aborted is born ended; an end while a loop waits ends the loop; a loop over an ended handle gets nothing', async () => {
  const r = mk()
  const ac = new AbortController()
  ac.abort()
  let calls = 0
  const h = r.d.k1.connect(() => {
    calls++
  }, { signal: ac.signal })
  assert.equal(calls, 0)
  assert.equal(r.readers(), 0)
  assert.throws(() => h.value, /ended/)
  const ac2 = new AbortController()
  const L = r.d.k1.connect({ signal: ac2.signal })
  let items = 0
  const loop = (async () => {
    for await (const _x of L) items++
  })()
  await flush()
  ac2.abort()
  const ended = await Promise.race([loop.then(() => true), new Promise((res) => setTimeout(() => res(false), 100))])
  assert.ok(ended)
  assert.equal(items, 1)
  const h2 = r.d.k1.connect()
  h2.disconnect()
  let items2 = 0
  for await (const _x of h2) items2++
  assert.equal(items2, 0)
  assert.equal(r.readers(), 0)
})

test('lifetime 15: commits made after connect() returns and before the loop starts fold into its first turn', async () => {
  const r = mk()
  const L = r.d.k1.n.connect()
  r.d.k1.n.set(16)
  r.d.k1.n.set(17)
  const it = L[Symbol.asyncIterator]()
  const first = (await it.next()).value as [unknown, any]
  assert.equal(first[0], 17)
  assert.equal(first[1].first, true)
  assert.deepEqual(first[1].diff.map((e: any) => [e.op, e.row]), [['add', 17]])
  r.d.k1.n.set(18)
  const second = (await it.next()).value as [unknown, any]
  assert.deepEqual([second[0], second[1].first, second[1].diff.map((e: any) => [e.op, e.prev, e.row])], [18, false, [['update', 17, 18]]])
  L.disconnect()
})

// Every end twice, and every two ends in each order: after the first, no
// call, no listener on the signal, nothing in the scope, no reader.
test('every end twice and in each order: disconnect(), an abort, the scope\'s end, a break', async () => {
  const names = ['disconnect', 'abort', 'scope', 'break'] as const
  for (const a of names)
    for (const b of names) {
      for (const loopForm of [false, true]) {
        if (!loopForm && (a === 'break' || b === 'break')) continue
        const r = mk()
        const ac = new AbortController()
        const s = new Scope(null)
        let calls = 0
        const h: any = runInScope(s, () =>
          loopForm
            ? r.d.k1.connect({ signal: ac.signal })
            : r.d.k1.connect(() => {
                calls++
              }, { signal: ac.signal }),
        )
        const it = loopForm ? h[Symbol.asyncIterator]() : null
        const end = async (x: (typeof names)[number]) => {
          if (x === 'disconnect') h.disconnect()
          else if (x === 'abort') ac.abort()
          else if (x === 'scope') s.dispose()
          else await it.return()
        }
        await end(a)
        await end(a)
        await end(b)
        await end(b)
        calls = 0
        r.d.k1.n.set(99)
        const at = `${a} then ${b}${loopForm ? ', a loop' : ''}`
        assert.equal(calls, 0, at)
        assert.equal(r.readers(), 0, at)
        assert.equal(getEventListeners(ac.signal, 'abort').length, 0, at)
        assert.equal((s as any).owned?.size ?? 0, 0, at)
        assert.throws(() => h.value, /ended/, at)
        if (it !== null) assert.deepEqual(await it.next(), { value: undefined, done: true }, at)
      }
    }
})

// ── the first call, and links made inside a batch and an effect ──────────────

test('connect(fn): the first call at once between commits, at the batch\'s commit inside a batch (not told the batch), with the commit in flight inside an effect (clause 7)', () => {
  const r = mk()
  const seen: [string, unknown, boolean][] = []
  r.d.k1.n.connect((v: unknown, c: any) => seen.push(['now', v, c.first]))
  assert.deepEqual(seen, [['now', 1, true]])
  r.rt.batch(() => {
    r.d.k1.n.set(2)
    r.d.k1.n.connect((v: unknown, c: any) => seen.push(['batch', v, c.first]))
    assert.equal(seen.length, 1, 'not inside the batch')
    r.d.k1.n.set(3)
  })
  // the deferred attach runs after the commit settles and before its
  // effects (clause 7), so the new link's first call comes first
  assert.deepEqual(seen.slice(1), [
    ['batch', 3, true],
    ['now', 3, false],
  ])
  seen.length = 0
  let made = false
  r.d.k2.connect((_v: unknown, c: any) => {
    if (c.first || made) return
    made = true
    r.d.k2.n.connect((v: unknown, c2: any) => seen.push(['effect', v, c2.first]))
  })
  r.d.k2.n.set(7)
  assert.deepEqual(seen, [['effect', 7, true]], 'made in an effect: its first state has the commit in flight, which it is not told again')
  r.d.k2.n.set(8)
  assert.deepEqual(seen[seen.length - 1], ['effect', 8, false])
})

// ── c at a path and on a scalar view (L5) ────────────────────────────────────

test('c at a path: first, origin, one diff entry read at the lens (key, row, prev, the write\'s path below it, version), recs() and text() relative to it', () => {
  const rt = new Runtime()
  const h = $({ a: { sub: { x: 1, y: 2 }, n: 1 } }, { runtime: rt })
  const d = lensOf(h[node])
  const cs: any[] = []
  d.a.sub.connect((_v: unknown, c: any) => cs.push(c))
  const first = cs[0]
  assert.equal(first.first, true)
  assert.equal(first.origin, null)
  assert.deepEqual(first.diff, [{ op: 'add', key: 'a', row: { x: 1, y: 2 }, version: undefined, partition: 'a' }])
  assert.deepEqual(first.recs(), [{ type: 'update', key: [], value: { x: 1, y: 2 } }])
  assert.equal(first.text(), JSON.stringify(first.recs()))
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.diff) && Object.isFrozen(first.recs()[0]))
  const o = Symbol('mine')
  rt.batch(() => d.a.sub.x.set(5), o)
  const c = cs[1]
  assert.equal(c.origin, o)
  assert.deepEqual(c.diff, [{ op: 'update', key: 'a', row: { x: 5, y: 2 }, prev: { x: 1, y: 2 }, path: ['x'], version: undefined, partition: 'a' }])
  assert.deepEqual(c.recs(), [{ type: 'update', key: ['x'], value: 5 }])
  assert.equal(c.recs(), c.recs(), 'made once')
  d.a.sub.y.remove()
  assert.deepEqual(cs[2].diff[0].path, ['y'])
  assert.equal(cs[2].diff[0].deleted, true)
  assert.deepEqual(cs[2].recs(), [{ type: 'remove', key: ['y'], value: 2 }])
  d.a.set({ n: 2 }) // above: the value went
  assert.deepEqual(cs[3].diff, [{ op: 'remove', key: 'a', prev: { x: 5 }, version: undefined, partition: 'a' }])
  assert.deepEqual(cs[3].recs(), [{ type: 'remove', key: [], value: { x: 5 } }])
  d.a.set({ n: 3, sub: { z: 1 } }) // above: it came again
  assert.equal(cs[4].diff[0].op, 'add')
  // a version written through the lane rides the entry
  const v = $({ r: { n: 1 } }, { runtime: rt })
  const vl = lensOf(v[node])
  const vs: any[] = []
  vl.r.n.connect((_x: unknown, c2: any) => vs.push(c2))
  v[node].write('r', ['n'], 2, undefined, 41)
  assert.equal(vs[1].diff[0].version, 41)
  // a scalar view: no row, so no key; its value is not frozen (a scalar is no row)
  const ss: any[] = []
  const acc = d.reduce((a: any, row: any) => ({ t: a.t + (row.n ?? 0) }), { t: 0 })
  acc.connect((val: unknown, c3: any) => ss.push([val, c3]))
  assert.equal(Object.isFrozen(ss[0][0]), false)
  d.a.n.set(10)
  assert.deepEqual(ss[1][1].diff, [{ op: 'update', key: undefined, row: { t: 10 }, prev: { t: 3 }, path: [], version: undefined, partition: undefined }])
  assert.deepEqual(ss[1][1].recs(), [{ type: 'update', key: [], value: { t: 10 } }])
})

test('a path link on a view: by its rows\' keys (an array-born source\'s numbers), told only when the value there moves', () => {
  const rt = new Runtime()
  const h = $([{ n: 3, s: { q: 1 } }, { n: 0 }], { runtime: rt })
  const d = lensOf(h[node])
  const f = d.filter((r: any) => r.n > 1)
  const seen: unknown[] = []
  f[0].s.connect((v: unknown) => seen.push(v))
  d[0].n.set(4) // beside s: not told
  d[0].s.q.set(2)
  d[0].n.set(0) // the row leaves the filter
  assert.deepEqual(seen, [{ q: 1 }, { q: 2 }, undefined])
  // filed under the key's text and its number: get() reads the text's row
  // while the view holds one, else the number's (the review's fixes)
  assert.equal((f[node] as any).paths.readers, 2)
})

// ── the other forms ───────────────────────────────────────────────────────────

test('connect(records) and connect(obj, prop) on the lens give what the handle gives; connect(anchor, fn) is gone; the handle is { value, disconnect }', () => {
  const rows = () => ({ a: { n: 1, s: { x: 1 } }, b: { n: 2 } })
  const ra = new Runtime()
  const rb = new Runtime()
  const ha = $(rows(), { runtime: ra })
  const hb = $(rows(), { runtime: rb })
  const d = lensOf(ha[node])
  const la: unknown[] = []
  const lb: unknown[] = []
  const pa: unknown[] = []
  const pb: unknown[] = []
  const r1 = d.connect(la)
  hb.connect(lb)
  const r2 = d.a.s.connect(pa, { clone: false })
  hb.get('a').get('s').connect(pb, { clone: false })
  const oa: any = {}
  const ob: any = {}
  d.a.n.connect(oa, 'v')
  hb.get('a').get('n').connect(ob, 'v')
  const sa: any = {}
  const sb: any = {}
  d.sum('n').connect(sa, 'v')
  hb.sum('n').connect(sb, 'v')
  const write = (f: (x: any, lens: boolean) => void) => {
    f(d, true)
    f(hb, false)
  }
  write((x, l) => (l ? x.a.s.x.set(2) : x.get('a').get('s').get('x').update(2)))
  write((x, l) => (l ? x.b.n.set(5) : x.get('b').get('n').update(5)))
  write((x, l) => (l ? x.a.set({ n: 7 }) : x.get('a').update({ n: 7 })))
  assert.deepEqual(la, lb)
  assert.deepEqual(pa, pb)
  assert.deepEqual(oa, ob)
  assert.deepEqual(sa, sb)
  assert.ok(sameValue(r2.value, undefined))
  assert.equal(typeof r1.disconnect, 'function')
  assert.deepEqual(Object.keys(r1), ['disconnect'])
  r1.disconnect()
  r1.disconnect()
  assert.throws(() => d.connect({}, () => {}), /connect\(anchor, fn\) is gone from the lens — connect\(fn\) calls fn\(value, c\), and c\.recs\(\) gives the commit's records/)
  assert.throws(() => d.connect(d.a), /takes a function \(value, c\) => …, not a lens/)
  assert.throws(() => d.connect(5), /connect\(\) takes a function/)
  assert.throws(() => d.connect(() => {}, { signal: {} }), /takes an AbortSignal/)
})

test('sink(obj) stays on the lens (the object form); sink(fn) is connect(fn); disconnect(), changes() and past() on a lens throw, naming why', () => {
  const rt = new Runtime()
  const h = $({ a: { n: 1 } }, { runtime: rt })
  const d = lensOf(h[node])
  const got: unknown[] = []
  const s = d.sink({ apply: (b: any) => got.push(b.rows.map((r: any) => [r.op, r.key])), init: (snap: Map<unknown, unknown>) => got.push([...snap.keys()]) })
  d.b.set({ n: 2 })
  assert.deepEqual(got, [['a'], [['add', 'b']]])
  s.dispose()
  assert.throws(() => d.sink(() => {}), /sink\(fn\) is connect\(fn\) on the lens/)
  assert.throws(() => d.a.sink({ apply() {} }), /sink\(\) attaches to a view, not a child path/)
  assert.throws(() => d.disconnect(), /data: disconnect\(\) ends a link — call it on the handle connect\(\) gave/)
  assert.throws(() => d.changes(), /data: changes\(\) is not on data's lens — data keeps no log/)
  assert.throws(() => d.a.past(1), /data: past\(\) is not on data's lens — data keeps no log/)
  // a name is still a key until it is called
  assert.ok(sameValue(d.a.connect.get(), undefined))
})

test('a link joins the scope current when it is made, and its end lets the scope go; a scope that has ended ends a link made in it at once', () => {
  const r = mk()
  const s = new Scope(null)
  let calls = 0
  const h = runInScope(s, () =>
    r.d.k1.connect(() => {
      calls++
    }),
  )
  assert.equal((s as any).owned.size, 1)
  h.disconnect()
  assert.equal((s as any).owned.size, 0)
  const h2 = runInScope(s, () => r.d.k1.connect(() => calls++))
  s.dispose()
  calls = 0
  r.d.k1.n.set(5)
  assert.equal(calls, 0)
  assert.throws(() => h2.value, /ended/)
  calls = 0
  const h3 = runInScope(s, () => r.d.k1.connect(() => calls++))
  assert.equal(calls, 0, 'born ended: no first call')
  assert.throws(() => h3.value, /ended/)
  assert.equal(r.readers(), 0)
})
