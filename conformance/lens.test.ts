// conformance/lens.test.ts — the lens (data 5, D2; api/lens.ts) against
// today's handle, seeded, and each item of the frame's "the lens itself"
// by hand (STATUS.md, "fero's slice 4, part 2: the lens, decided before the
// code", items 2 and 7, B2).
//
// The seeded runs keep two worlds, each on a runtime of its own, made from
// the same seed: in one every read and write goes through a lens, in the
// other through today's handle. Over a plain object-born source, an
// array-born one and a backed one (the reference backing, takes told the
// ways BACKING.md allows), with views of each (a filter, a map, an order, a
// sum, a length, a union of two filters, and a threshold read from a lens at
// a path of a control source, a child handle in the other world), random
// paths one to four deep are written (set, remove, insert, patch, ingest)
// and read: each lens path is built of property steps and at() calls in a
// random mix, its number keys given to at() as numbers. After every write,
// inside batches and from inside takes, the two worlds must read the same
// (by value, key order kept, frozen alike), throw the same messages, and
// their sources must commit the same batches, record for record (keys and
// paths compared with their types: a number is not its text).
//
// The plants the frame names turn this file red (each was planted in a
// scratch copy and seen red, STATUS.md): at() keeping a number a number
// (the seeded runs: the object-born seeds read the wrong row, the
// array-born ones commit a path of a number), a symbol let through at(),
// `then` or `toJSON` as a step (the await and JSON cases), get(k) as a key
// step, an operator allowed at a path, and a write's path one step short at
// depth 2 (the seeded runs). A step that keeps its child is m7's bytes
// line's (perf/m7-lens.ts), and the identity case here.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { value, node, Runtime } from '../api/index.ts'
// the handle the lens replaced: the model each lens is checked against
import { $, backed } from './model/handle.ts'
import { lensOf } from '../api/lens.ts'
import { LENS, lensAt, DataNode } from '../kernel/node.ts'
import { Rand, sameValue, deeplyFrozen, show } from './value-kit.ts'
import { RefBacking } from './backing-ref.ts'
import type { RowBacking, Teller } from '../seam/backing.ts'

type Key = string | number

// ── the seeded runs ───────────────────────────────────────────────────────────

const PROBES = ['then', 'toJSON', 'constructor', '$$typeof', 'asymmetricMatch', 'nodeType', 'subscribe']
// row keys of an object-born source: verbs, probe names and digits among them
const OBJ_KEYS = ['a', 'b', 'c', '0', '1', '10', 'k7', 'ä', 'get', 'set', 'at', 'filter', 'then', 'toJSON', 'constructor']
const ARR_KEYS = ['0', '1', '2', '3', '4', '5', '6', '7']
const FIELDS = ['n', 'v', 'tags', 'sub', 'x', 'get', 'set', 'remove', 'then', 'toJSON', '0', '1']

function rowOf(rand: Rand, depth = 0): unknown {
  const r: Record<string, unknown> = {}
  if (rand.chance(0.8)) r.n = rand.int(6)
  if (rand.chance(0.5)) r.v = rand.chance(0.5) ? rand.int(9) : rand.pick(['x', 'y', ''])
  if (rand.chance(0.4)) r.tags = [rand.int(3), rand.int(3)]
  if (depth < 2 && rand.chance(0.4)) r.sub = rowOf(rand, depth + 1)
  if (rand.chance(0.1)) r.then = rand.int(3)
  return r
}

function valueOf(rand: Rand): unknown {
  switch (rand.int(7)) {
    case 0:
    case 1:
      return rand.int(6)
    case 2:
      return rand.pick(['x', 'y', ''])
    case 3:
      return [rand.int(3), rand.int(3)]
    case 4:
      return rowOf(rand, 1)
    case 5:
      return rowOf(rand)
    default:
      return rand.chance(0.5) ? null : undefined
  }
}

// A path one to four deep, and how the lens side builds it: a list of
// [mode, count] parts, each 'p' (property steps, one key a step) or 'a' (one
// at() call over count keys, digit keys given as numbers when `num`).
type Style = readonly (readonly ['p' | 'a', number, boolean])[]
function pathOf(rand: Rand, keys: readonly string[]): { p: string[]; style: Style } {
  const depth = 1 + rand.int(4)
  const p = [rand.pick(keys)]
  for (let i = 1; i < depth; i++) p.push(rand.pick(FIELDS))
  const style: [('p' | 'a'), number, boolean][] = []
  let i = 0
  while (i < p.length) {
    const take = 1 + rand.int(p.length - i)
    // a probe name cannot be a property step: it reads undefined
    const anyProbe = p.slice(i, i + take).some((k) => PROBES.includes(k))
    const mode = anyProbe || rand.chance(0.5) ? 'a' : 'p'
    style.push([mode, take, rand.chance(0.5)])
    i += take
  }
  return { p, style }
}

function lensAtPath(root: any, p: readonly string[], style: Style): any {
  let l = root
  let i = 0
  for (const [mode, count, num] of style) {
    const ks = p.slice(i, i + count)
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

type Op =
  | { readonly k: 'set'; readonly p: string[]; readonly style: Style; readonly v: unknown }
  | { readonly k: 'remove'; readonly p: string[]; readonly style: Style }
  | { readonly k: 'insert'; readonly v: unknown }
  | { readonly k: 'patch'; readonly pairs: [string, unknown][] }
  | { readonly k: 'ingest'; readonly recs: unknown[] }
  | { readonly k: 'cfg'; readonly v: unknown }
  | { readonly k: 'batch'; readonly ops: Op[]; readonly reads: { p: string[]; style: Style }[] }

// One world: a source made from the seed on its own runtime, its control
// source, its views, and what its source committed.
interface World {
  readonly rt: Runtime
  readonly lens: boolean
  readonly root: any // the source's lens, or its handle
  readonly cfg: any
  readonly views: [string, any][]
  readonly log: string[]
  readonly seen: string[] // reads made inside batches and takes, in order
}

const isLens = (x: unknown) => lensAt(x) !== null
const readOf = (x: any): unknown => (isLens(x) ? x.get() : x[value])

function outcome(fn: () => unknown): string {
  try {
    fn()
    return 'ok'
  } catch (e) {
    return 'throws ' + (e as Error).message
  }
}

const big = (r: any) => r !== null && typeof r === 'object' && typeof r.n === 'number' && r.n > 2
const small = (r: any) => r !== null && typeof r === 'object' && typeof r.n === 'number' && r.n < 2
const shape = (r: any) => (r !== null && typeof r === 'object' ? { n: r.n ?? null, t: Array.isArray(r.tags) } : { n: null, t: false })

function viewsOf(w: { root: any; cfg: any; lens: boolean }): [string, any][] {
  const d = w.root
  const t = w.lens ? w.cfg.t.v : w.cfg.get('t').get('v')
  return [
    ['filter', d.filter(big)],
    ['map', d.map(shape)],
    ['az', d.az('n')],
    ['sum', d.sum('n')],
    ['length', d.length()],
    ['union', d.filter(big).union(d.filter(small))],
    ['gt(reactive)', d.gt('n', t)],
  ]
}

function recordBatches(h: any, log: string[]): void {
  h.sink({
    apply: (b: any) => {
      log.push(show(b.rows.map((d: any) => [d.op, d.key, d.path ?? null, d.deleted === true, d.row, d.prev])))
    },
  })
}

function makePlain(seed: number, lens: boolean, arrayBorn: boolean): World {
  const rand = new Rand(seed)
  const rt = new Runtime()
  let rows: unknown
  if (arrayBorn) {
    const a: unknown[] = []
    for (let i = 0; i < 5; i++) a.push(rowOf(rand))
    rows = a
  } else {
    const o: Record<string, unknown> = {}
    for (const k of OBJ_KEYS) if (rand.chance(0.6)) o[k] = rowOf(rand)
    rows = o
  }
  const h = $(rows as any, { runtime: rt })
  const ch = $({ t: { v: 2 } }, { runtime: rt })
  const log: string[] = []
  recordBatches(h, log)
  const root = lens ? lensOf(h[node]) : h
  const cfg = lens ? lensOf(ch[node]) : ch
  return { rt, lens, root, cfg, views: viewsOf({ root, cfg, lens }), log, seen: [] }
}

function apply(w: World, op: Op): string {
  const d = w.root
  switch (op.k) {
    case 'set': {
      const v = structuredClone(op.v)
      return outcome(() => (w.lens ? lensAtPath(d, op.p, op.style).set(v) : handleAtPath(d, op.p).update(v)))
    }
    case 'remove':
      return outcome(() => (w.lens ? lensAtPath(d, op.p, op.style).remove() : handleAtPath(d, op.p).remove()))
    case 'insert': {
      const v = structuredClone(op.v)
      return outcome(() => d.insert(v))
    }
    case 'patch': {
      const pairs = structuredClone(op.pairs)
      return outcome(() => d.patch(pairs))
    }
    case 'ingest': {
      const recs = structuredClone(op.recs)
      return outcome(() => d.ingest(recs, { onReject: () => {} }))
    }
    case 'cfg':
      return outcome(() => (w.lens ? w.cfg.t.v.set(op.v) : w.cfg.get('t').get('v').update(op.v)))
    case 'batch':
      return outcome(() =>
        w.rt.batch(() => {
          for (const o of op.ops) {
            w.seen.push(apply(w, o))
            for (const r of op.reads) w.seen.push(readText(w, r.p, r.style))
          }
        }),
      )
  }
}

function readText(w: World, p: readonly string[], style: Style): string {
  try {
    const v = w.lens ? lensAtPath(w.root, p, style).get() : handleAtPath(w.root, p)[value]
    return show(v) + (deeplyFrozen(v) ? ' frozen' : '')
  } catch (e) {
    return 'throws ' + (e as Error).message
  }
}

function opOf(rand: Rand, keys: readonly string[], arrayBorn: boolean, inBatch = false): Op {
  const x = rand.int(100)
  if (x < 55) return { k: 'set', ...pathOf(rand, keys), v: valueOf(rand) }
  if (x < 70) return { k: 'remove', ...pathOf(rand, keys) }
  if (x < 76) return { k: 'insert', v: rowOf(rand) }
  if (x < 82) {
    const pairs: [string, unknown][] = []
    for (let i = 1 + rand.int(3); i > 0; i--) pairs.push([rand.pick(keys), rowOf(rand)])
    return { k: 'patch', pairs }
  }
  if (x < 88) {
    const p = pathOf(rand, keys).p
    return { k: 'ingest', recs: [{ type: 'update', key: arrayBorn ? p.slice(0, 2) : p.slice(0, 2), value: valueOf(rand) }] }
  }
  if (x < 93 || inBatch) return { k: 'cfg', v: rand.int(6) }
  const ops: Op[] = []
  for (let i = 1 + rand.int(4); i > 0; i--) ops.push(opOf(rand, keys, arrayBorn, true))
  const reads: { p: string[]; style: Style }[] = []
  for (let i = rand.int(3); i > 0; i--) reads.push(pathOf(rand, keys))
  return { k: 'batch', ops, reads }
}

// The two worlds read alike: the root, each view (whole and at a path),
// random paths of the source, and what each committed.
function compare(a: World, b: World, rand: Rand, keys: readonly string[], at: string, bad: string[]): void {
  const say = (what: string, x: unknown, y: unknown) => bad.push(`${at}: ${what}: lens ${show(x)}, handle ${show(y)}`)
  const ra = readOf(a.root)
  const rb = readOf(b.root)
  if (!sameValue(ra, rb)) say('the root', ra, rb)
  for (let i = 0; i < a.views.length; i++) {
    const [name, va] = a.views[i]
    const vb = b.views[i][1]
    const xa = readOf(va)
    const xb = readOf(vb)
    if (!sameValue(xa, xb)) say(`view ${name}`, xa, xb)
    if (va[node].kind !== 'scalar') {
      const k = rand.pick(keys)
      const pa = outcome(() => va.at(k).get())
      const ya = pa === 'ok' ? va.at(k).get() : pa
      const pb = outcome(() => vb.get(k)[value])
      const yb = pb === 'ok' ? vb.get(k)[value] : pb
      if (!sameValue(ya, yb)) say(`view ${name} at ${k}`, ya, yb)
    }
  }
  for (let i = 0; i < 3; i++) {
    const { p, style } = pathOf(rand, keys)
    const xa = readText(a, p, style)
    const xb = readText(b, p, style)
    if (xa !== xb) bad.push(`${at}: read ${show(p)}: lens ${xa}, handle ${xb}`)
  }
  if (a.log.length !== b.log.length || a.log.some((x, i) => x !== b.log[i]))
    bad.push(`${at}: the commits differ: lens ${a.log.slice(-2).join(' | ')}, handle ${b.log.slice(-2).join(' | ')}`)
  if (a.seen.length !== b.seen.length || a.seen.some((x, i) => x !== b.seen[i]))
    bad.push(`${at}: inside a batch or a take: lens ${a.seen.slice(-3).join(' | ')}, handle ${b.seen.slice(-3).join(' | ')}`)
}

function plainRun(seed: number, arrayBorn: boolean, steps: number, bad: string[]): void {
  const a = makePlain(seed, true, arrayBorn)
  const b = makePlain(seed, false, arrayBorn)
  const keys = arrayBorn ? ARR_KEYS : OBJ_KEYS
  const rand = new Rand(seed * 31 + (arrayBorn ? 7 : 3))
  compare(a, b, new Rand(seed), keys, `seed ${seed} at the start`, bad)
  for (let s = 0; s < steps && bad.length === 0; s++) {
    const op = opOf(rand, keys, arrayBorn)
    const oa = apply(a, op)
    const ob = apply(b, op)
    if (oa !== ob) bad.push(`seed ${seed} step ${s} (${op.k}): lens ${oa}, handle ${ob}`)
    const r = rand.int(1 << 30)
    compare(a, b, new Rand(r), keys, `seed ${seed} step ${s} (${op.k})`, bad)
  }
}

test('the lens: seeded, over an object-born and an array-born source and views of each: reads, writes at paths one to four deep, inserts, patches, ingests, batches, as today\'s handle on a twin runtime', () => {
  const bad: string[] = []
  for (let seed = 1; seed <= 40 && bad.length === 0; seed++) {
    plainRun(seed, false, 60, bad)
    plainRun(seed, true, 60, bad)
  }
  assert.deepEqual(bad.slice(0, 5), [])
})

// Over a backed source: the reference backing, the same writes and takes in
// both worlds (two backings, one seed), reads after each take and from
// inside each take (after its first notice), every write verb refused.
function backedWorld(
  seed: number,
  lens: boolean,
  keys: readonly string[],
): { w: World; ref: RefBacking; live: Set<string>; hook: { reads: { p: string[]; style: Style }[] } } {
  const rand = new Rand(seed)
  const rows: Record<string, unknown> = {}
  for (const k of keys) if (rand.chance(0.6)) rows[k] = rowOf(rand)
  const live = new Set(Object.keys(rows))
  const ref = new RefBacking({
    rows,
    numbering: rand.chance(0.5) ? 'arrival' : { seed: seed * 7 + 1 },
    reuse: rand.chance(0.5),
    tell: rand.chance(0.5) ? 'number' : 'change',
    lean: rand.pick(['told', 'unnamed', 'silent'] as const),
    overflow: rand.chance(0.3) ? 2 : 0,
  })
  const hook = { reads: [] as { p: string[]; style: Style }[] }
  let w: World | null = null
  let inside = false
  const told = (): void => {
    if (inside || w === null) return
    inside = true
    for (const r of hook.reads) w.seen.push(readText(w, r.p, r.style))
    hook.reads = []
    inside = false
  }
  const backing: RowBacking = {
    bind: (t: Teller) =>
      ref.bind({
        begin: (b) => t.begin(b),
        notice: (...a) => {
          t.notice(...a)
          told()
        },
        again: (...a) => {
          t.again(...a)
          told()
        },
        end: () => t.end(),
        abort: (r) => t.abort(r),
      }),
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  const rt = new Runtime()
  const h = backed(backing, { runtime: rt })
  const ch = $({ t: { v: 2 } }, { runtime: rt })
  const log: string[] = []
  recordBatches(h, log)
  const root = lens ? lensOf(h[node]) : h
  const cfg = lens ? lensOf(ch[node]) : ch
  w = { rt, lens, root, cfg, views: viewsOf({ root, cfg, lens }), log, seen: [] }
  return { w, ref, live, hook }
}

test('the lens: seeded, over a backed source and views of it: reads after each take and from inside it, as today\'s handle on a twin runtime; every write refused', () => {
  const bad: string[] = []
  const keys = OBJ_KEYS
  for (let seed = 1; seed <= 30 && bad.length === 0; seed++) {
    const A = backedWorld(seed, true, keys)
    const B = backedWorld(seed, false, keys)
    const rand = new Rand(seed * 17 + 5)
    compare(A.w, B.w, new Rand(seed), keys, `backed seed ${seed} at the start`, bad)
    for (let s = 0; s < 40 && bad.length === 0; s++) {
      const n = 1 + rand.int(4)
      for (let i = 0; i < n; i++) {
        const k = rand.pick(keys)
        const x = rand.int(10)
        const v = rowOf(rand)
        const has = A.live.has(k)
        for (const ref of [A.ref, B.ref]) {
          if (x < 5 || !has) ref.set(k, structuredClone(v))
          else if (x < 8) ref.write(k, ['n'], (v as any).n ?? 1)
          else ref.remove(k)
        }
        if (x < 5 || !has) A.live.add(k)
        else if (x >= 8) A.live.delete(k)
      }
      const reads: { p: string[]; style: Style }[] = []
      for (let i = rand.int(3); i > 0; i--) reads.push(pathOf(rand, keys))
      A.hook.reads = reads
      B.hook.reads = reads
      const ta = outcome(() => A.ref.take())
      const tb = outcome(() => B.ref.take())
      if (ta !== tb) bad.push(`backed seed ${seed} step ${s}: take: lens ${ta}, handle ${tb}`)
      if (rand.chance(0.2)) {
        const v = rand.int(6)
        apply(A.w, { k: 'cfg', v })
        apply(B.w, { k: 'cfg', v })
      }
      // every write verb on a backed source throws, at the root and at a path
      const { p, style } = pathOf(rand, keys)
      const l = lensAtPath(A.w.root, p, style)
      for (const [name, f] of [
        ['set', () => l.set(1)],
        ['remove', () => l.remove()],
        ['raf', () => l.raf()],
        ['insert', () => A.w.root.insert({})],
        ['patch', () => A.w.root.patch([['a', {}]])],
        ['ingest', () => A.w.root.ingest([])],
        ['promote', () => A.w.root.promote()],
      ] as const)
        if (!outcome(f).includes(`${name}() on a backed source`)) bad.push(`backed seed ${seed}: ${name}() was not refused: ${outcome(f)}`)
      compare(A.w, B.w, new Rand(rand.int(1 << 30)), keys, `backed seed ${seed} step ${s}`, bad)
    }
  }
  assert.deepEqual(bad.slice(0, 5), [])
})

// ── by hand: the lens itself (the frame's item 2) ─────────────────────────────

const pair = (rows: any = { a: { n: 1, tags: [1, 2], sub: { x: 3 } }, b: { n: 5 } }) => {
  const h = $(structuredClone(rows))
  return { h, d: lensOf(h[node]) }
}

test('a step: a new lens one key down at each read, holding its node, its source and its path, nothing else', () => {
  const { h, d } = pair()
  assert.equal(typeof d, 'function')
  assert.equal(typeof d.a, 'function')
  assert.notEqual(d.a, d.a) // made on use, kept by nothing
  assert.notEqual(d.a.n, d.a.n)
  assert.equal(String(d.a), String(d.a))
  const at = lensAt(d.a.n)!
  assert.equal(at.node, h[node])
  assert.equal(at.source, h[node])
  assert.deepEqual(at.path, ['a', 'n'])
  assert.equal(at.read(), 1)
  assert.deepEqual(Object.keys(at).sort(), ['node', 'path', 'source'])
  // the root's own state
  assert.deepEqual(lensAt(d)!.path, [])
  // a view's lens has no source
  const f = d.filter(() => true)
  assert.equal(lensAt(f)!.source, null)
  assert.equal(lensAt(f.a)!.source, null)
})

test('at(...keys): the same lens as the property steps, all keys at once; a number becomes its text; any other key throws', () => {
  const { h, d } = pair({ a: { n: 1, tags: [7, 8] }, '1': { n: 2 } })
  assert.equal(String(d.at('a', 'n')), String(d.a.n))
  assert.equal(d.at('a', 'n').get(), d.a.n.get())
  assert.equal(d.at('a').at('tags', 1).get(), 8)
  assert.equal(String(d.at()), String(d))
  // a number key is its text: d.at(1), d[1] and d['1'] are one address
  for (const l of [d.at(1), d[1], d['1']]) {
    assert.deepEqual(lensAt(l)!.path, ['1'])
    assert.equal(String(l), `[data source#${h[node].id} .1]`)
    assert.deepEqual(l.get(), { n: 2 })
  }
  assert.deepEqual(lensAt(d.at('a', 'tags', 0))!.path, ['a', 'tags', '0'])
  assert.deepEqual(lensAt(d.at('a', -0))!.path, ['a', '0'])
  assert.deepEqual(lensAt(d.at('a', 1.5))!.path, ['a', '1.5'])
  // on an array-born source that text is the minted key, a number, as the handle's
  const ah = $([{ v: 0 }, { v: 1 }])
  const ad = lensOf(ah[node])
  for (const l of [ad.at(1), ad[1], ad['1'], ad.at('1')]) {
    assert.deepEqual(lensAt(l)!.path, [1])
    assert.deepEqual(l.get(), { v: 1 })
    assert.equal(String(l), String(ah.get(1)))
  }
  assert.deepEqual(lensAt(ad.at(1, 'v'))!.path, [1, 'v'])
  assert.deepEqual(lensAt(ad.at('x'))!.path, ['x']) // not digits: text
  // any other key throws, naming it
  for (const [k, said] of [
    [Symbol('k'), 'a symbol'],
    [1n, 'a bigint'],
    [{}, 'an object'],
    [[], 'an object'],
    [NaN, 'NaN'],
    [Infinity, 'Infinity'],
    [-Infinity, '-Infinity'],
    [null, 'null'],
    [undefined, 'a undefined'],
    [true, 'a boolean'],
    [() => 1, 'a function'],
  ] as const)
    assert.throws(() => d.at('a', k), new RegExp(`data: at\\(\\) takes keys as text or finite numbers \\(key 2 is ${String(said).replace(/[()]/g, '\\$&')}\\)`))
  assert.throws(() => d.at(Symbol.iterator), /key 1 is a symbol/)
})

test('a name is a key until it is called: the call takes the last step as the verb, on the lens above', () => {
  const { h, d } = pair({ a: { n: 1 }, get: { n: 2 }, filter: { set: 3 } })
  d.a.set.set(5) // the field named set, of row a
  assert.deepEqual(h.get('a')[value], { n: 1, set: 5 })
  assert.deepEqual(d.get.get(), { n: 2 }) // the row named get
  assert.equal(d.filter.set.get(), 3)
  assert.equal(String(d.filter), `[data source#${h[node].id} .filter]`)
  assert.equal(typeof d.filter, 'function')
  assert.equal(d.at('at').get(), undefined)
  d.at.set({ n: 9 }) // .at is the key at, set is the verb
  assert.deepEqual(h.get('at')[value], { n: 9 })
  // a call on a root lens throws; an unknown verb throws, naming its key
  assert.throws(() => d(), /data: a root lens is not callable/)
  assert.throws(() => d.a.frob(), /data: frob\(\) — no verb or operator of that name on \[data source#\d+ \.a\] \(a name is a key until it is called: \.frob alone is the key "frob"\)/)
  assert.throws(() => d.a.update(1), /data: update\(v\) is not a verb of the lens — write with set\(v\)/)
  assert.throws(() => d.tap(() => {}), /data: tap\(\) is not a verb of the lens/)
  assert.throws(() => d.a.each(() => {}), /data: each\(\) applies to a view's root lens, not a path below it/)
})

test('the seven probe names read undefined, so a lens is not a promise nor has a JSON form; a key so named takes at()', async () => {
  const { h, d } = pair({ a: { n: 1 } })
  for (const k of PROBES) {
    assert.equal(d[k], undefined, k)
    assert.equal(d.a[k], undefined, k)
  }
  assert.equal(await d, d)
  const a = d.a
  assert.equal(await a, a)
  assert.equal(await Promise.resolve(d), d)
  const all = await Promise.all([d, a])
  assert.equal(all[0], d)
  assert.equal(all[1], a)
  const give = async () => d
  assert.equal(await give(), d)
  assert.equal(JSON.stringify(d), undefined)
  assert.equal(JSON.stringify({ d, x: 1 }), '{"x":1}')
  assert.equal(JSON.stringify([d.a]), '[null]')
  // keys so named, through at(): every verb works there
  for (const k of PROBES) {
    d.at(k).set({ n: k.length })
    assert.deepEqual(d.at(k).get(), { n: k.length })
    d.at(k, k).set(1)
    assert.equal(d.at(k, k).get(), 1)
    assert.deepEqual(h.get(k)[value], { n: k.length, [k]: 1 })
    d.at(k, k).remove()
    assert.deepEqual(d.at(k).get(), { n: k.length })
  }
})

test('symbols are not steps: [node], Symbol.toPrimitive and the inspector are data\'s, every other symbol reads undefined', () => {
  const { h, d } = pair()
  assert.equal(d[node], h[node])
  assert.equal(d.a.n[node], h[node])
  assert.equal(d[Symbol.iterator], undefined)
  assert.equal(d[Symbol.asyncIterator], undefined)
  assert.equal(d[Symbol.toStringTag], undefined)
  assert.equal(d[Symbol('x')], undefined)
  assert.equal(d[Symbol.for('data.v4.handle')], undefined)
  assert.throws(() => [...d], TypeError)
  assert.equal(Object.prototype.toString.call(d), '[object Function]')
  assert.equal(typeof d[Symbol.toPrimitive], 'function')
  assert.ok(lensAt(d) !== null)
  assert.equal(lensAt(h), null) // a handle is not a lens
  assert.equal(lensAt(() => 1), null) // nor is the user's function
  assert.equal(lensAt(h[node]), null)
  assert.deepEqual(lensAt(d)!.path, [])
  assert.equal((d as any)[LENS].node, h[node]) // made when asked: the lens keeps nothing of it
})

test('what a user sees: typeof is function; String and the inspector print the handle\'s text; JSON skips it; structuredClone throws', () => {
  const { h, d } = pair()
  const f = d.filter(() => true)
  const hf = h.filter(() => true)
  assert.equal(typeof d, 'function')
  assert.equal(String(d), String(h))
  assert.equal(String(d.a.sub.x), String(h.get('a').get('sub').get('x')))
  assert.equal(`${d.a}`, `[data source#${h[node].id} .a]`)
  assert.equal(d + '', String(h))
  assert.match(String(f), /^\[data filter#\d+\]$/)
  assert.equal(String(f).replace(/#\d+/, ''), String(hf).replace(/#\d+/, ''))
  assert.equal(inspect(d), String(d))
  assert.equal(inspect(d.a.n), String(d.a.n))
  assert.equal(inspect({ x: d.a }), `{ x: ${String(d.a)} }`)
  assert.equal(JSON.stringify(d), undefined)
  assert.throws(() => structuredClone(d))
})

test('get(): the value at the lens now, as the handle\'s [value]; it holds nothing, and any argument throws', () => {
  const { h, d } = pair()
  assert.deepEqual(d.get(), h[value])
  assert.deepEqual(d.a.get(), h.get('a')[value])
  assert.equal(d.a.get(), h.get('a')[value]) // the same row, by reference
  assert.ok(Object.isFrozen(d.a.get()) && Object.isFrozen(d.a.tags.get())) // handed out
  assert.equal(d.a.sub.x.get(), 3)
  assert.equal(d.zz.get(), undefined)
  assert.equal(d.zz.n.get(), undefined)
  const s = d.sum('n')
  assert.equal(s.get(), 6)
  assert.throws(() => s.k.get(), /data: scalar views have no children \(reading \.k\)/)
  const f = d.filter((r: any) => r.n > 2)
  assert.deepEqual(f.get(), { b: { n: 5 } })
  assert.deepEqual(f.b.get(), { n: 5 })
  assert.equal(f.b.n.get(), 5)
  assert.equal(f.a.get(), undefined)
  // inside a batch it reads the batch's writes (clause 2a) and a view's pull (2b)
  h[node].runtime.batch(() => {
    d.a.n.set(9)
    assert.equal(d.a.n.get(), 9)
    assert.deepEqual(f.get(), { a: { n: 9, tags: [1, 2], sub: { x: 3 } }, b: { n: 5 } })
    assert.equal(s.get(), 14)
  })
  // a disposed view gives its last state (2b)
  f[node].dispose()
  d.b.n.set(0)
  assert.deepEqual(f.get(), hf(h, f))
  // any argument throws: a get(k) slip is loud, naming at()
  assert.throws(() => d.get('a'), /data: get\(\) takes no argument — it reads the value at the lens; a key step is \.at\("a"\) or \["a"\]/)
  assert.throws(() => d.a.get(1), /\.at\(1\)/)
  assert.throws(() => d.get(undefined), /data: get\(\) takes no argument/)
})
// the handle's read of a disposed view, made on the same node
function hf(_h: any, f: any): unknown {
  const { handleFor } = api
  return handleFor(f[node])[value]
}
const api = await import('../api/index.ts')

test('writes: set(v), remove() and raf() at a path below a source\'s root; insert, patch, ingest and promote on its root; each the handle\'s write', async () => {
  const { h, d } = pair()
  d.a.n.set(2)
  d.c.set({ n: 7 })
  d.a.sub.x.set(4)
  d.at('a', 'tags', 0).set(9)
  assert.deepEqual(h[value], { a: { n: 2, tags: [9, 2], sub: { x: 4 } }, b: { n: 5 }, c: { n: 7 } })
  d.a.sub.remove()
  d.b.remove()
  assert.deepEqual(h[value], { a: { n: 2, tags: [9, 2] }, c: { n: 7 } })
  assert.throws(() => d.set({}), /data: set\(\) on a source's root — a write goes to a path below it/)
  assert.throws(() => d.remove(), /data: remove\(\) on a source's root/)
  assert.throws(() => d.raf(), /data: raf\(\) on a source's root/)
  assert.throws(() => d.a.set(), /data: set\(v\) takes one value \(got 0 arguments\)/)
  assert.throws(() => d.a.set('n', 1), /data: set\(v\) takes one value \(got 2 arguments\)/)
  assert.throws(() => d.a.remove('n'), /data: remove\(\) takes no argument/)
  // raf: one commit of the latest value, at the path
  const w = d.a.n.raf()
  w(10)
  w(11)
  assert.equal(h.get('a').get('n')[value], 2)
  w.flush()
  assert.equal(h.get('a').get('n')[value], 11)
  // the root verbs, source only
  const ah = $([{ v: 0 }])
  const ad = lensOf(ah[node])
  assert.equal(ad.insert({ v: 1 }), 1)
  ad.patch([[0, { v: 5 }], ['1', { v: 6 }]])
  assert.deepEqual(ah[value], [{ v: 5 }, { v: 6 }])
  assert.deepEqual(ad.ingest([{ type: 'update', key: ['0', 'v'], value: 7 }]), { applied: 1, rejected: 0 })
  assert.deepEqual(ad[0].get(), { v: 7 })
  ad.promote()
  assert.throws(() => ad.patch(['0', { v: 1 }]), /data: patch\(\) takes \[key, row\] TUPLE pairs/)
  for (const name of ['insert', 'patch', 'ingest', 'promote']) assert.throws(() => ad[0][name]([]), new RegExp(`data: ${name}\\(\\) applies to a source root`))
  // a view's lens is read-only, at its root and at a path
  const f = d.filter(() => true)
  for (const fn of [() => f.a.set(1), () => f.a.remove(), () => f.a.raf()])
    assert.throws(fn, /data: this view is a derived projection — write through its source/)
  for (const name of ['insert', 'patch', 'ingest', 'promote']) assert.throws(() => f[name]([]), new RegExp(`data: ${name}\\(\\) applies to a source root`))
})

test('operators on a root lens make the view as the handle does and give its root lens; the dedup cache is the node\'s; at a path an operator throws', () => {
  const { h, d } = pair()
  const s1 = d.sum('n')
  const s2 = lensOf(h[node]).sum('n') // another lens of the node: one view
  assert.equal(s1[node], s2[node])
  assert.equal(h[node].lensViews!.get('sum:n'), s1[node])
  // the node's, not the handle's: a lens's operator and the handle's make two views
  assert.notEqual(h.sum('n')[node], s1[node])
  assert.equal(d.between('n', [0, 9])[node], d.between('n', [0, 9])[node])
  const fn = () => true
  assert.notEqual(d.filter(fn)[node], d.filter(fn)[node]) // a function never dedups
  assert.deepEqual(lensAt(s1)!.path, [])
  // a disposed view is made again
  s1[node].dispose()
  const s3 = d.sum('n')
  assert.notEqual(s3[node], s1[node])
  assert.equal(s3.get(), 6)
  // operators on a view's lens; a root lens given as an operand is its node
  const big = d.filter((r: any) => r.n > 2)
  const u = d.filter((r: any) => r.n < 2).union(big)
  const hu = h.filter((r: any) => r.n < 2).union(h.filter((r: any) => r.n > 2))
  assert.deepEqual(u.get(), hu[value])
  assert.deepEqual(big.az('n').get(), h.filter((r: any) => r.n > 2).az('n')[value])
  assert.equal(big.length().get(), 1)
  // length(fn) is the histogram, as the handle's
  assert.deepEqual(d.length((r: any) => r.n).get(), h.length((r: any) => r.n)[value])
  // at a path, an operator throws, naming D3
  assert.throws(() => d.a.filter(fn), /data: filter\(\) at a path — an operator runs on a view's root lens \(a source's or a view's\), not at \[data source#\d+ \.a\]; operators on a partition come with D3/)
  assert.throws(() => d.a.n.sum(), /data: sum\(\) at a path/)
  assert.throws(() => big.b.az('n'), /data: az\(\) at a path/)
})

test('a lens at a path given to an operator is a reactive argument: the reader of its row, keyed by its address', () => {
  const rows = { a: { n: 1 }, b: { n: 5 }, c: { n: 9 } }
  const h = $(structuredClone(rows))
  const d = lensOf(h[node])
  const ch = $({ t: { v: 4 }, u: { v: 0 } })
  const cfg = lensOf(ch[node])
  const g = d.gt('n', cfg.t.v)
  // the handle's twin
  const h2 = $(structuredClone(rows))
  const ch2 = $({ t: { v: 4 }, u: { v: 0 } })
  const g2 = h2.gt('n', ch2.get('t').get('v'))
  assert.deepEqual(g.get(), g2[value])
  assert.equal(ch[node].paths!.readers, 1) // a reader of row t, not an effect on the source
  assert.equal(ch[node].effects.length, 0)
  for (const v of [0, 6, 6, 2, 10]) {
    cfg.t.v.set(v)
    ch2.get('t').get('v').update(v)
    assert.deepEqual(g.get(), g2[value])
  }
  cfg.u.v.set(3) // another row: not told
  // keyed by its address: the same address shares the view, another does not
  assert.equal(d.gt('n', cfg.t.v)[node], g[node])
  assert.equal(d.gt('n', cfg.at('t', 'v'))[node], g[node])
  assert.notEqual(d.gt('n', cfg.u.v)[node], g[node])
  // sum and between take one too; length's argument is not taken for a function
  const col = $({ c: 'n' })
  const s = d.sum(lensOf(col[node]).c)
  const col2 = $({ c: 'n' })
  const s2 = h2.sum(col2.get('c'))
  assert.equal(s.get(), 15)
  assert.equal(s.get(), s2[value])
  lensOf(col[node]).c.set('zz')
  col2.get('c').update('zz')
  assert.equal(s.get(), 0)
  assert.equal(s.get(), s2[value])
  const lo = $({ r: [2, 6] })
  const bt = d.between('n', lensOf(lo[node]).r)
  assert.deepEqual(bt.get(), { b: { n: 5 } })
  assert.equal(d.length(cfg.t.v).get(), 3)
})

test('the plants the seeded runs must see: a lens at a path is not a function to the operators, and DataNode is not a lens', () => {
  const { d } = pair()
  assert.ok(typeof d.a === 'function' && lensAt(d.a) !== null)
  assert.ok(!(d instanceof DataNode))
})

// ── B6: the switch ────────────────────────────────────────────────────────────

test('B6, the switch: $(), backed(), handleFor() and every operator give a lens; the forms L2 keeps on a view\'s root, refused at a path; the traps that read rows answer nothing; each refusal names the way', async () => {
  const api = await import('../api/index.ts')
  const { RESERVED } = await import('../contract/index.ts')
  const { registry } = await import('../ops/registry.ts')
  const d = api.$({ a: { n: 1 }, b: { n: 5 } })
  const big = d.filter((r: any) => r.n > 2)
  const bk = api.backed(new RefBacking({ seed: 3 }), { runtime: new Runtime() })
  for (const [what, l] of [['$()', d], ['an operator', big], ['handleFor()', api.handleFor(d[node])], ['backed()', bk], ['a scalar', d.sum('n')]] as const)
    assert.ok(typeof l === 'function' && lensAt(l) !== null, `${what} gives a lens`)
  assert.equal(api.handleFor(d[node])[node], d[node], 'handleFor(node) is a root lens over that node')
  assert.throws(() => api.handleFor({} as any), /data: handleFor\(\) takes a node \(a DataNode\) and gives its root lens/)
  assert.throws(() => api.$(d as any), /data: \$\(lens\) would copy through the live lens — use lens\.mirror\(\)/)

  // the traps that read rows answer nothing (L2); [node] and [value] still answer `in`
  for (const k of ['a', 'length', 'name', 'prototype']) assert.equal(k in d, false, `'${k}' in d`)
  assert.ok(node in d && value in d)
  assert.deepEqual(Object.keys(d), [])
  assert.deepEqual(Reflect.ownKeys(d), [])
  assert.equal(Object.getOwnPropertyDescriptor(d, 'a'), undefined)
  assert.throws(() => { (d as any).a = 1 }, /data: assignment \(\.a = v\) is not a write — write with set\(v\) at the path: \.at\("a"\)\.set\(v\)/)
  assert.throws(() => { (d as any)[value] = 1 }, /data: \[value\] is read-only — write at a path below the root: d\.at\(k\)\.set\(row\)/)
  assert.throws(() => { delete (d as any).a.n }, /data: delete is not a write — remove at the path: \.at\("n"\)\.remove\(\) \(\[data source#\d+ \.a\]\)/)
  assert.deepEqual(d.get(), { a: { n: 1 }, b: { n: 5 } }, 'nothing was written')

  // the forms L2 keeps, on a view's root
  const s = d.snapshot()
  assert.deepEqual(s, { a: { n: 1 }, b: { n: 5 } })
  assert.ok(!Object.isFrozen(s) && Object.isFrozen(s.a), 'snapshot(): the container is the caller\'s, its rows are frozen')
  assert.ok(Object.isFrozen(d.snapshot({ freeze: true })), 'snapshot({ freeze: true }) freezes the container too')
  const seen: unknown[] = []
  d.each((k: unknown, row: unknown) => seen.push([k, row]))
  assert.deepEqual(seen, [['a', { n: 1 }], ['b', { n: 5 }]])
  assert.throws(() => d.each(d as any), /data: each\(fn\) takes a function \(key, row\) => … — it visits the view's rows, keys as text/)
  assert.throws(() => d.each(), /data: each\(fn\) takes a function/)
  assert.equal(d.rowCount(), 2)
  assert.equal(big.rowCount(), 1)
  const az = d.az('n')
  assert.deepEqual([az.first().get(), az.last().get()], [{ n: 1 }, { n: 5 }], 'first() and last(): a lens at the edge key')
  assert.equal(String(az.first()), String(az.at('a')))
  const m = big.mirror()
  assert.deepEqual(m.get(), { b: { n: 5 } })
  m.set(d)
  assert.deepEqual(m.get(), { a: { n: 1 }, b: { n: 5 } }, 'a mirror\'s set(view) moves it')
  assert.throws(() => m.set(d, big), /data: a mirror's set\(view\) takes one view — m\.set\(view\) moves the mirror to it \(got 2 arguments\)/)
  assert.throws(() => m.set(d.a), /data: a mirror moves to a view, not to a path below one — pass the view's root lens/)
  for (const verb of ['each', 'rowCount', 'first', 'last', 'mirror', 'dispose'] as const)
    assert.throws(() => (d.a as any)[verb](() => {}), new RegExp(`data: ${verb}\\(\\) applies to a view's root lens, not a path below it — call it on the view`), `${verb}() at a path`)
  for (const verb of ['each', 'rowCount', 'first', 'last'] as const)
    assert.throws(() => (d.sum('n') as any)[verb](() => {}), new RegExp(`data: ${verb}\\(\\) applies to collection views — a scalar view has no rows; read it with get\\(\\)`), `${verb}() on a scalar`)
  const gone = d.filter((r: any) => r.n > 0)
  gone.dispose()
  assert.equal(gone[node].disposed, true, 'dispose() on a root ends the view')

  // the free functions take a root lens, and name the way from a path
  assert.throws(() => api.rowOf(d.a, 'n'), /data: rowOf\(\) reads a row of a view, not of a path below it — pass the view's root lens/)
  assert.throws(() => api.versionOf(d.a, 'n'), /data: versionOf\(\) reads the version of a source's row, not of a path below it — pass the source's root lens and the row's key \(versionOf\(d, "a"\), not versionOf\(d\.at\("a"\), key\)\)/)
  assert.throws(() => api.bytesPerRow(d.a), /data: bytesPerRow\(\) counts a whole source's store, not a path below it — pass the source's root lens \(bytesPerRow\(d\), not bytesPerRow\(d\.at\("a"\)\)\)/)
  assert.deepEqual(api.rowOf(d, 'a'), { n: 1 })

  // tap went: no operator, no reserved name, and its call names connect(fn)
  assert.equal(registry.get('tap'), undefined)
  assert.ok(!RESERVED.has('tap') && !RESERVED.has('update') && RESERVED.has('at') && RESERVED.has('sink'))
  assert.throws(() => d.tap(() => {}), /data: tap\(\) is not a verb of the lens — it is no longer a sink; connect\(fn\) takes its place/)
  assert.deepEqual(d.tap.get(), undefined, 'd.tap is the key "tap", a step like any other')
})
