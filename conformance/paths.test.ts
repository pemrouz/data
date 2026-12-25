// conformance/paths.test.ts — path subscriptions found by key (data 5,
// fero's data-paths.1, D1; STATUS.md, "fero's slice 4, part 2: decided
// before the code").
//
// A path subscription (connect on a child of a source, at any depth below
// the row) must tell exactly what it told when each one was its own effect
// on the source and walked every row of every batch for its key: the same
// records, in the same order among the source's other subscribers, at the
// same moment of the commit. Two worlds run the same seeded steps: the
// world under test makes its path readers through the public connect (and,
// from D1, the kernel's own entry), the model world through a copy of the
// old walk, kept below as `oldConnectPath`. Each world writes one log of
// every delivery and every other subscriber's call, in order, and of every
// error a step threw; after every step the two logs must be equal, entry
// for entry.
//
// The steps: writes, batches, writes with an origin, the lane with
// versions, takes of a backed source over the reference backing (places
// given again, so a key comes back at another number), removes, readers on
// keys with no row, readers added inside a batch, inside a take and inside
// a delivery, readers disposed inside a delivery (themselves, one told
// before, one told after), readers that throw, mirrors moved, a source
// disposed, a backed source broken.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { $, backed, node, value, lane, HOT, Runtime } from '../api/index.ts'
import { attachSettled, leafAt } from '../kernel/node.ts'
import type { SubscriptionHandle } from '../kernel/node.ts'
import { outward } from '../kernel/textkeys.ts'
import { connectKey } from '../kernel/paths.ts'
import type { ChangeRecordV2 } from '../contract/index.ts'
import type { Path, RowKey } from '../contract/delta.ts'
import { RefBacking } from './backing-ref.ts'
import type { RowBacking, Teller } from '../seam/backing.ts'
import { Rand, sameValue } from './value-kit.ts'
import { into } from './model/records.ts'

// ── the old walk, kept as the model ──────────────────────────────────────────
//
// api/index.ts's connectPath as it was before D1 (data-5 at 089fbe0), word
// for word but for its inputs: the source node, the path, and a read of the
// path's value (the handle's [value], which is readAt).

interface SinkOpts {
  readonly origin?: symbol | null
  readonly clone?: boolean
  readonly initial?: boolean
}

function oldConnectPath(
  src: any,
  path: Path,
  read: () => unknown,
  out: (r: ChangeRecordV2) => void,
  opts: SinkOpts,
): SubscriptionHandle {
  src.assertUsable() // a broken backed source throws now, not at a deferred attach
  const key = path[0] as RowKey
  const rest = path.slice(1)
  const clone = opts.clone === false ? <V>(v: V) => v : <V>(v: V) => (v === undefined ? v : (structuredClone(v) as V))
  return attachSettled(src.runtime, () => {
    if (opts.initial !== false) out({ type: 'update', key: [], value: clone(read()) })
    return outward(src).connect({
      wantsOrder: false,
      origin: opts.origin ?? null,
      apply(batch: any) {
        for (const d of batch.rows) {
          if (d.key !== key) continue
          if (d.op === 'remove') {
            const prevLeaf = leafAt(d.prev, rest)
            if (rest.length === 0 || prevLeaf !== undefined) out({ type: 'remove', key: [], value: clone(prevLeaf) })
            continue
          }
          if (d.op === 'add') {
            const leaf = leafAt(d.row, rest)
            out({ type: 'update', key: [], value: clone(leaf) })
            continue
          }
          const p = d.path
          let i = 0
          while (i < p.length && i < rest.length && String(p[i]) === String(rest[i])) i++
          if (i === rest.length) {
            const rel = p.slice(rest.length).map(String)
            if (d.deleted === true) out({ type: 'remove', key: rel, value: clone(leafAt(d.prev, p)) })
            else out({ type: 'update', key: rel, value: clone(leafAt(d.row, p)) })
          } else if (i === p.length) {
            const oldLeaf = leafAt(d.prev, rest)
            const newLeaf = leafAt(d.row, rest)
            if (Object.is(oldLeaf, newLeaf)) continue
            if (newLeaf === undefined) out({ type: 'remove', key: [], value: clone(oldLeaf) })
            else out({ type: 'update', key: [], value: clone(newLeaf) })
          }
        }
      },
    })
  })
}

// The api's connect forms on a child handle, as they were: records into an
// array, records to a function, and connect(obj, prop). Since the lens (D2)
// the world under test takes the records to a function through an array
// whose push is the function (conformance/model/records.ts into(fn)), and
// its connect(obj, prop) at a path is a path link, called by data's rule
// (the owner's L5; V5-15 pick 1): obj[prop] is set when the value at the
// path is not the one it last set (Object.is), where the handle set it at
// every record of its key, and its first set is at the attach, as every
// link's first call is (clause 7: at the batch's commit inside a batch),
// where the handle set it at the call. The model sets it so too.
function oldConnect(src: any, path: Path, h: any, a: unknown, b?: unknown, c?: unknown): SubscriptionHandle {
  const read = () => h[value]
  if (Array.isArray(a)) return oldConnectPath(src, path, read, (r) => (a as ChangeRecordV2[]).push(r), (b as SinkOpts) ?? {})
  if (typeof b === 'function') return oldConnectPath(src, path, read, b as (r: ChangeRecordV2) => void, (c as SinkOpts) ?? {})
  const obj = a as Record<string, unknown>
  let first = true
  let last: unknown
  return oldConnectPath(src, path, read, () => {
    const v = read()
    if (!first && Object.is(v, last)) return
    first = false
    last = v
    obj[b as string] = v
  }, { clone: false, initial: true })
}

// The kernel entry's reader as the old walk made it: an effect on the source
// (through its translator on a backed source) given each delta of its key.
function oldConnectKey(src: any, key: RowKey, origin: symbol | null, apply: (d: any) => void): SubscriptionHandle {
  return outward(src).connect({
    wantsOrder: false,
    origin,
    apply(batch: any) {
      for (const d of batch.rows) if (d.key === key) apply(d)
    },
  })
}

// ── the steps, made once a seed and run in both worlds ──────────────────────

type Src = 'P' | 'Q' | 'A' | 'B' // P, Q: plain, keyed; A: plain, array-born; B: backed
type Form = 'array' | 'fn' | 'prop' | 'kernel' // kernel: connectKey itself
type Act =
  | { readonly kind: 'dispose'; readonly target: number } // a reader, by id
  | { readonly kind: 'add'; readonly reader: ReaderDesc }
  | { readonly kind: 'unsink' } // the sink attached last
  | { readonly kind: 'throw' }
interface ReaderDesc {
  readonly id: number
  readonly src: Src
  readonly path: readonly (string | number)[]
  readonly form: Form
  readonly origin: boolean
  readonly clone: boolean
  readonly initial: boolean
  // what its function does on its n-th call (1-based): fn and kernel readers only
  readonly at: number
  readonly act: Act | null
}

type Step =
  | { readonly k: 'writeP'; readonly src: 'P' | 'Q'; readonly ws: readonly PW[]; readonly batch: boolean; readonly origin: boolean; readonly add: ReaderDesc | null }
  | { readonly k: 'lane'; readonly ws: readonly { key: string; field: boolean; v: number; ver: number; remove: boolean }[]; readonly origin: boolean }
  | { readonly k: 'writeA'; readonly ws: readonly AW[] }
  | { readonly k: 'take'; readonly ws: readonly BW[]; readonly add: ReaderDesc | null }
  | { readonly k: 'reader'; readonly r: ReaderDesc }
  | { readonly k: 'dispose'; readonly id: number }
  | { readonly k: 'sink'; readonly on: 'P' | 'Pf' | 'B' | 'Bf' | 'M' | 'Pfn' }
  | { readonly k: 'unsink' }
  | { readonly k: 'move'; readonly to: 'P' | 'Pf' | 'Q' }
  | { readonly k: 'disposeQ' }
  | { readonly k: 'breakB' }

type PW =
  | { readonly op: 'set'; readonly key: string; readonly row: unknown }
  | { readonly op: 'field'; readonly key: string; readonly path: readonly string[]; readonly v: unknown }
  | { readonly op: 'unfield'; readonly key: string; readonly path: readonly string[] }
  | { readonly op: 'remove'; readonly key: string }
type AW = { readonly op: 'insert'; readonly row: unknown } | { readonly op: 'field'; readonly i: number; readonly v: number } | { readonly op: 'remove'; readonly i: number }
type BW = PW

const KEYS = ['a', 'b', 'c', 'd', 'e', 'é', 'k1', 'k10', 'nope']
const PATHS: readonly (readonly string[])[] = [[], [], ['n'], ['deep'], ['deep', 'x'], ['deep', 'y'], ['s']]

function rowOf(r: Rand): unknown {
  const x = r.next()
  if (x < 0.8) {
    const row: Record<string, unknown> = { n: r.int(5), deep: { x: r.int(4), y: r.int(3) } }
    if (r.chance(0.5)) row.s = r.pick(['p', 'q', ''])
    return row
  }
  if (x < 0.9) return r.pick(['', 'text', 'é'])
  return r.int(10)
}

function makeScript(seed: number, steps: number): Step[] {
  const r = new Rand(seed)
  const out: Step[] = []
  let nextId = 1
  const readers: { id: number; src: Src; key: string | number }[] = []
  const bLive = new Set<string>(['a', 'd']) // the backed rows, as the reference backing will hold them
  // the plain sources' rows as the steps leave them (near enough: a field
  // write to a key with no row is made a whole-row write)
  const live = { P: new Set<string>(['a', 'b', 'k1']), Q: new Set<string>(['a', 'c']) }
  let aRows = 2 // the array-born source's minted keys so far
  // most keys come from a few, so readers share keys and writes meet them
  const hotKey = (): string => (r.chance(0.6) ? r.pick(['a', 'b', 'é', 'd']) : r.pick(KEYS))
  const desc = (src?: Src, key0?: string | number): ReaderDesc => {
    const s: Src = src ?? r.pick(['P', 'P', 'Q', 'A', 'B', 'B'] as const)
    const id = nextId++
    const key = key0 ?? (s === 'A' ? r.int(aRows + 1) : hotKey())
    const path = [key, ...r.pick(PATHS)]
    const form: Form = r.pick(['array', 'fn', 'fn', 'prop', 'kernel', 'kernel'] as const)
    let act: Act | null = null
    if ((form === 'fn' || form === 'kernel') && r.chance(0.35)) {
      const x = r.next()
      if (x < 0.4 && readers.length > 0) {
        // most often one on the same key, told before this one (pair, below,
        // makes one told after it)
        const same = readers.filter((o) => o.src === s && o.key === key)
        const t = same.length > 0 && r.chance(0.7) ? r.pick(same) : r.pick(readers)
        act = { kind: 'dispose', target: r.chance(0.15) ? id : t.id }
      } else if (x < 0.5) act = { kind: 'unsink' }
      else if (x < 0.8) act = { kind: 'throw' }
      else act = { kind: 'add', reader: desc(s) }
    }
    readers.push({ id, src: s, key })
    return { id, src: s, path, form, origin: r.chance(0.3), clone: r.chance(0.5), initial: r.chance(0.7), at: 1 + r.int(3), act }
  }
  // Two readers on one key, the first disposing the second as it is told:
  // the second is told after it in the same commit, so it must be told
  // nothing then.
  const pair = (): Step[] => {
    const a0 = desc()
    const b = desc(a0.src, a0.path[0])
    const a: ReaderDesc = { ...a0, form: r.chance(0.5) ? 'fn' : 'kernel', origin: false, initial: false, at: 1 + r.int(2), act: { kind: 'dispose', target: b.id } }
    return [{ k: 'reader', r: a }, { k: 'reader', r: b }]
  }
  const pw = (src: 'P' | 'Q'): PW => {
    const key = hotKey()
    const x = r.next()
    if (!live[src].has(key) || x < 0.3) {
      live[src].add(key)
      return { op: 'set', key, row: rowOf(r) }
    }
    if (x < 0.65) return { op: 'field', key, path: r.pick([['n'], ['deep', 'x'], ['s'], ['deep']]), v: r.chance(0.8) ? r.int(6) : { x: r.int(3) } }
    if (x < 0.8) return { op: 'unfield', key, path: r.pick([['deep', 'y'], ['s'], ['n']]) }
    live[src].delete(key)
    return { op: 'remove', key }
  }
  const bw = (): BW => {
    const key = hotKey()
    const x = r.next()
    if (!bLive.has(key) || x < 0.3) {
      bLive.add(key)
      return { op: 'set', key, row: rowOf(r) }
    }
    if (x < 0.65) return { op: 'field', key, path: r.pick([['n'], ['deep', 'x'], ['s']]), v: r.int(6) }
    if (x < 0.8) return { op: 'unfield', key, path: r.pick([['deep', 'y'], ['s']]) }
    bLive.delete(key)
    return { op: 'remove', key }
  }
  // readers first, so the writes meet some
  for (let i = 0; i < 10; i++) out.push({ k: 'reader', r: desc() })
  for (let i = 0; i < steps; i++) {
    const x = r.next()
    if (x < 0.22) {
      const n = 1 + r.int(3)
      const src = r.chance(0.8) ? 'P' : 'Q'
      out.push({ k: 'writeP', src, ws: Array.from({ length: n }, () => pw(src)), batch: n > 1 || r.chance(0.3), origin: r.chance(0.2), add: r.chance(0.15) ? desc(r.pick(['P', 'Q'] as const)) : null })
    } else if (x < 0.3) {
      const n = 1 + r.int(3)
      const ws = Array.from({ length: n }, () => {
        const key = hotKey()
        const remove = live.P.has(key) && r.chance(0.2)
        const field = !remove && live.P.has(key) && r.chance(0.6)
        if (remove) live.P.delete(key)
        else live.P.add(key)
        return { key, field, v: r.int(9), ver: 100 + r.int(900), remove }
      })
      out.push({ k: 'lane', ws, origin: r.chance(0.3) })
    } else if (x < 0.36) {
      const n = 1 + r.int(2)
      const ws: AW[] = []
      for (let j = 0; j < n; j++) {
        const y = r.next()
        if (y < 0.4) {
          ws.push({ op: 'insert', row: rowOf(r) })
          aRows++
        } else if (y < 0.8) ws.push({ op: 'field', i: r.int(aRows), v: r.int(7) })
        else ws.push({ op: 'remove', i: r.int(aRows) })
      }
      out.push({ k: 'writeA', ws })
    } else if (x < 0.54) {
      const n = r.int(4)
      out.push({ k: 'take', ws: Array.from({ length: n }, bw), add: r.chance(0.12) ? desc('B') : null })
    } else if (x < 0.74) {
      if (r.chance(0.3)) out.push(...pair())
      else out.push({ k: 'reader', r: desc() })
    }
    else if (x < 0.82) {
      if (readers.length > 0) out.push({ k: 'dispose', id: r.pick(readers).id })
    } else if (x < 0.88) out.push({ k: 'sink', on: r.pick(['P', 'Pf', 'B', 'Bf', 'M', 'Pfn'] as const) })
    else if (x < 0.92) out.push({ k: 'unsink' })
    else if (x < 0.97) out.push({ k: 'move', to: r.pick(['P', 'Pf', 'Q'] as const) })
    else if (x < 0.985) out.push({ k: 'disposeQ' })
    // the backed source breaks late in a run, if at all, so most takes meet a live one
    else if (i > steps * 0.8) out.push({ k: 'breakB' })
  }
  return out
}

// ── a world ──────────────────────────────────────────────────────────────────

// A reference backing whose takes run `inside` after their first notice or
// read-again item (a reader added from inside a take), with the Teller data
// gave at bind kept (a test breaks the source with it).
function wrapped(ref: RefBacking): { backing: RowBacking; inside: { fn: (() => void) | null }; teller: () => Teller } {
  const inside: { fn: (() => void) | null } = { fn: null }
  let teller: Teller | null = null
  const once = (): void => {
    const f = inside.fn
    inside.fn = null
    f?.()
  }
  const backing: RowBacking = {
    bind: (t: Teller) => {
      teller = t
      ref.bind({
        begin: (bytes) => t.begin(bytes),
        notice: (...a) => {
          t.notice(...a)
          once()
        },
        again: (...a) => {
          t.again(...a)
          once()
        },
        end: () => t.end(),
        abort: (why) => t.abort(why),
      })
    },
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  return { backing, inside, teller: () => teller as Teller }
}

const J = (v: unknown): string => {
  try {
    return JSON.stringify(v) ?? String(v)
  } catch {
    return String(v)
  }
}

function describe(e: unknown): string {
  if (e instanceof AggregateError) return `AggregateError(${e.message}: ${e.errors.map(describe).join(' | ')})`
  if (e instanceof Error) return e.message + (e.cause !== undefined ? ` [cause: ${describe(e.cause)}]` : '')
  return String(e)
}

class World {
  readonly rt = new Runtime()
  readonly log: unknown[] = []
  readonly mine = Symbol('mine')
  readonly P: any
  readonly Q: any
  readonly A: any
  readonly B: any
  readonly Pf: any
  readonly Bf: any
  readonly M: any
  readonly ref: RefBacking
  readonly tap: ReturnType<typeof wrapped>
  readonly lanes: { plain: any; mine: any }
  readonly subs = new Map<number, SubscriptionHandle>()
  readonly calls = new Map<number, number>()
  readonly keyOf = new Map<number, string>() // a reader's source and key, for the tallies
  readonly kernel = new Set<number>() // the readers of the kernel entry, for the tallies
  readonly lastNum = new Map<string, number>() // the backed rows' numbers, for the tallies
  renumbered = 0 // a key with a reader back at another number
  readonly sinks: SubscriptionHandle[] = []
  unsunk = 0
  readonly model: boolean
  constructor(model: boolean, seed: number) {
    this.model = model
    const rt = this.rt
    this.P = $({ a: { n: 1, deep: { x: 1, y: 1 } }, b: { n: 2, deep: { x: 2, y: 2 }, s: 'q' }, k1: 5 }, { runtime: rt, name: 'P' })
    this.Q = $({ a: { n: 9, deep: { x: 9, y: 9 } }, c: 'text' }, { runtime: rt, name: 'Q' })
    this.A = $([{ n: 0, deep: { x: 0, y: 0 } }, { n: 1, deep: { x: 1, y: 1 } }], { runtime: rt, name: 'A' })
    // every other seed tells each take's rows in their numbers' order, so a
    // key back at another number can come before the row now at its old one
    this.ref = new RefBacking({ reuse: true, numbering: { seed }, tell: seed % 2 === 0 ? 'number' : undefined, rows: { a: { n: 3, deep: { x: 3, y: 3 } }, d: { n: 4, deep: { x: 4, y: 4 } } } })
    this.tap = wrapped(this.ref)
    this.B = backed(this.tap.backing, { runtime: rt, name: 'B' })
    this.Pf = this.P.filter((row: any) => typeof row !== 'object' || row === null || (row.n ?? 0) % 2 === 0)
    this.Bf = this.B.filter((row: any) => typeof row !== 'object' || row === null || (row.n ?? 0) % 2 === 1)
    this.M = this.P.mirror()
    this.lanes = { plain: lane(this.P), mine: lane(this.P, { origin: this.mine }) }
    // the other subscribers' first: one sink on the source, attached before any reader
    this.sinkOn('P')
  }

  handle(src: Src): any {
    return src === 'P' ? this.P : src === 'Q' ? this.Q : src === 'A' ? this.A : this.B
  }

  // a summary of a delta, for the log (keys as they left data: text on B)
  static rows(b: any): unknown {
    return b.rows.map((d: any) => [d.op, d.key, d.op === 'remove' ? d.prev : d.row, d.path ?? null])
  }

  sinkOn(on: 'P' | 'Pf' | 'B' | 'Bf' | 'M' | 'Pfn'): void {
    const id = this.sinks.length
    if (on === 'Pfn') {
      this.sinks.push(this.P.connect((_v: unknown, c: any) => this.log.push(['fsink', id, c.first, c.diff.map((e: any) => [e.op, e.key, e.version])])))
      return
    }
    const h = on === 'P' ? this.P : on === 'Pf' ? this.Pf : on === 'B' ? this.B : on === 'Bf' ? this.Bf : this.M
    this.sinks.push(h.sink({ apply: (b: any) => this.log.push(['sink', id, on, World.rows(b)]) }))
  }

  // the version a reader reads as it is told: the source's, after the commit
  version(src: Src, key: string | number): unknown {
    const n = this.handle(src)[node]
    if (src === 'B') {
      const num = n.numOfText(String(key))
      return num === -1 ? undefined : n.versionAt(num)
    }
    return n.versionAt(src === 'A' ? Number(key) : key)
  }

  addReader(d: ReaderDesc): void {
    const h0 = this.handle(d.src)
    let h = h0.at(d.path[0])
    for (let i = 1; i < d.path.length; i++) h = h.at(d.path[i])
    const opts = { origin: d.origin ? this.mine : null, clone: d.clone, initial: d.initial }
    const src = h0[node]
    const path: Path = [h0[node].currentOrder() !== null ? Number(d.path[0]) : d.path[0], ...d.path.slice(1)]
    this.keyOf.set(d.id, d.src + ':' + String(d.path[0]))
    if (d.form === 'kernel') this.kernel.add(d.id)
    const say = (what: unknown) => this.log.push(['told', d.id, what, J(this.version(d.src, d.path[0]))])
    // a lens's link ends with disconnect(); both sides are kept as { dispose }
    const connect = (...args: unknown[]): SubscriptionHandle => {
      if (this.model) return oldConnect(src, path, h, args[0], args[1], args[2])
      const l = h.connect(...args)
      return { dispose: () => l.disconnect() }
    }
    let sub: SubscriptionHandle
    const fnCall = (what: unknown): void => {
      const n = (this.calls.get(d.id) ?? 0) + 1
      this.calls.set(d.id, n)
      say(what)
      if (d.act !== null && n === d.at) this.act(d.act, d.id)
    }
    if (d.form === 'kernel') {
      // the delta as given: its key (the text key on the backed source), its rows
      const told = (x: any) => fnCall(['delta', x.op, x.key, x.op === 'remove' ? x.prev : x.row, x.op === 'update' ? x.prev : null, x.path ?? null, x.deleted ?? null])
      const key = path[0] as RowKey
      const origin = opts.origin
      sub = attachSettled(this.rt, () => (this.model ? oldConnectKey(src, key, origin, told) : connectKey(src, key, { origin, apply: told })))
    } else if (d.form === 'array') {
      const arr: any = []
      arr.push = (rec: unknown) => say(rec)
      sub = connect(arr, opts)
    } else if (d.form === 'prop') {
      const obj = {}
      Object.defineProperty(obj, 'v', { set: (x: unknown) => say(['v', x]), get: () => undefined })
      sub = connect(obj, 'v')
    } else {
      sub = connect(into(fnCall), opts)
    }
    this.subs.set(d.id, sub)
  }

  act(a: Act, self: number): void {
    if (a.kind === 'dispose') {
      this.log.push(['disposes', a.target, a.target > self]) // true: one made after it, told after it
      this.subs.get(a.target)?.dispose()
    } else if (a.kind === 'add') this.tryAdd(a.reader)
    else if (a.kind === 'unsink') {
      this.log.push(['unsinks', this.sinks.length - 1])
      this.sinks[this.sinks.length - 1]?.dispose()
    } else throw new Error('a reader threw')
  }

  tryAdd(d: ReaderDesc): void {
    try {
      this.addReader(d)
    } catch (e) {
      this.log.push(['add threw', d.id, describe(e)])
    }
  }

  writeP(src: any, w: PW): void {
    if (w.op === 'set') src.at(w.key).set(w.row)
    else if (w.op === 'field') {
      let h = src.at(w.key)
      for (let i = 0; i < w.path.length - 1; i++) h = h.at(w.path[i])
      h.at(w.path[w.path.length - 1]).set(w.v)
    } else if (w.op === 'unfield') {
      let h = src.at(w.key)
      for (const p of w.path) h = h.at(p)
      h.remove()
    } else src.at(w.key).remove()
  }

  // a key a reader holds that came back at another number than it had
  countNumbers(): void {
    const held = new Set<string>()
    for (const [id, k] of this.keyOf) if (k.startsWith('B:') && this.subs.has(id)) held.add(k.slice(2))
    for (const key of KEYS) {
      const num = this.ref.numOf(key) as number
      if (num === -1) continue
      const was = this.lastNum.get(key)
      if (was !== undefined && was !== num && held.has(key)) this.renumbered++
      this.lastNum.set(key, num)
    }
  }

  writeB(w: BW): void {
    const ref = this.ref
    if (w.op === 'set') ref.set(w.key, w.row)
    else if (w.op === 'field') ref.write(w.key, w.path, w.v)
    else if (w.op === 'unfield') ref.remove(w.key, w.path)
    else ref.remove(w.key)
  }

  run(s: Step): void {
    try {
      this.step(s)
    } catch (e) {
      this.log.push(['threw', describe(e)])
    }
  }

  step(s: Step): void {
    const rt = this.rt
    switch (s.k) {
      case 'writeP': {
        const src = s.src === 'P' ? this.P : this.Q
        const go = () => {
          for (let i = 0; i < s.ws.length; i++) {
            this.writeP(src, s.ws[i])
            if (i === 0 && s.add !== null) this.tryAdd(s.add) // a reader added inside the batch
          }
        }
        if (s.batch || s.origin) rt.batch(go, s.origin ? this.mine : undefined)
        else go()
        return
      }
      case 'lane': {
        const recs = s.ws.map((w) =>
          w.remove ? { type: HOT.remove, key: [w.key] } : w.field ? { type: HOT.update, key: [w.key, 'n'], value: w.v } : { type: HOT.insert, key: [w.key], value: { n: w.v, deep: { x: w.v, y: 0 } } },
        )
        const rep = (s.origin ? this.lanes.mine : this.lanes.plain)(recs, s.ws.map((w) => w.ver))
        this.log.push(['lane', rep.applied, rep.rejected])
        return
      }
      case 'writeA': {
        rt.batch(() => {
          for (const w of s.ws) {
            if (w.op === 'insert') this.A.insert(w.row)
            else if (w.op === 'field') this.A.at(w.i).at('n').set(w.v)
            else this.A.at(w.i).remove()
          }
        })
        return
      }
      case 'take': {
        for (const w of s.ws) this.writeB(w)
        if (s.add !== null) {
          const d = s.add
          this.tap.inside.fn = () => this.tryAdd(d) // from inside the take: waits for its commit
        }
        try {
          const rep = this.ref.take()
          this.log.push(['take', rep.kind])
          if (!this.model) this.countNumbers()
        } finally {
          if (this.tap.inside.fn !== null) {
            // the take told no item: the reader comes after it
            this.tap.inside.fn = null
            if (s.add !== null) this.tryAdd(s.add)
          }
        }
        return
      }
      case 'reader':
        this.tryAdd(s.r)
        return
      case 'dispose':
        this.subs.get(s.id)?.dispose()
        return
      case 'sink':
        this.sinkOn(s.on)
        return
      case 'unsink': {
        // the oldest sink still attached goes
        if (this.unsunk < this.sinks.length) this.sinks[this.unsunk++].dispose()
        return
      }
      case 'move':
        this.M.set(s.to === 'P' ? this.P : s.to === 'Pf' ? this.Pf : this.Q)
        return
      case 'disposeQ':
        this.Q.dispose()
        return
      case 'breakB': {
        const t = this.tap.teller()
        t.begin(new Uint8Array(8))
        t.abort('the test breaks the source')
        return
      }
    }
  }
}

function firstDiff(a: unknown[], b: unknown[]): number {
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) if (i >= a.length || i >= b.length || !sameValue(a[i], b[i])) return i
  return -1
}

const SEEDS = 50
const STEPS = 100

test('paths: every path reader is told what the old walk told, in the same order, at the same moment (seeded, plain and backed)', () => {
  const tally = { disposedAfter: 0, unsunk: 0, renumbered: 0, told: 0, toldB: 0, kernel: 0, kernelB: 0, shared: 0, sharedB: 0, disposedInDelivery: 0, addedInDelivery: 0, threw: 0, takes: 0, origin: 0 }
  for (let seed = 1; seed <= SEEDS; seed++) {
    const script = makeScript(seed, STEPS)
    const R = new World(false, seed)
    const Mw = new World(true, seed)
    for (let i = 0; i < script.length; i++) {
      const from = R.log.length
      R.run(script[i])
      Mw.run(script[i])
      const at = firstDiff(R.log, Mw.log)
      if (at !== -1)
        assert.fail(
          `seed ${seed}, step ${i} (${J(script[i])}): the logs part at entry ${at}:\n  under test: ${J(R.log[at])}\n  the old walk: ${J(Mw.log[at])}`,
        )
      // a step in which two readers on one key were told
      const ids = new Map<string, Set<number>>()
      for (let j = from; j < R.log.length; j++) {
        const e = R.log[j] as any[]
        if (e[0] !== 'told') continue
        const k = R.keyOf.get(e[1]) as string
        let set = ids.get(k)
        if (set === undefined) ids.set(k, (set = new Set()))
        set.add(e[1])
      }
      for (const [k, set] of ids) {
        if (set.size < 2) continue
        tally.shared++
        if (k.startsWith('B:')) tally.sharedB++
      }
    }
    tally.renumbered += R.renumbered
    for (const e of R.log as any[]) {
      if (e[0] === 'told') tally.told++
      if (e[0] === 'told' && (R.keyOf.get(e[1]) as string).startsWith('B:')) tally.toldB++
      if (e[0] === 'told' && R.kernel.has(e[1])) {
        tally.kernel++
        if ((R.keyOf.get(e[1]) as string).startsWith('B:')) tally.kernelB++
      }
      if (e[0] === 'disposes') tally.disposedInDelivery++
      if (e[0] === 'disposes' && e[2] === true) tally.disposedAfter++
      if (e[0] === 'unsinks') tally.unsunk++
      if (e[0] === 'threw' && String(e[1]).includes('a reader threw')) tally.threw++
      if (e[0] === 'take') tally.takes++
    }
    for (const s of script) {
      if (s.k === 'reader' && s.r.act?.kind === 'add') tally.addedInDelivery++
      if ((s.k === 'writeP' && s.origin) || (s.k === 'lane' && s.origin)) tally.origin++
    }
  }
  if (process.env.PATHS_TALLY) console.log(J(tally))
  // the runs met each case they are for (floors about half of what they give)
  assert.ok(tally.told > 2000, `told ${tally.told}`)
  assert.ok(tally.toldB > 650, `told on the backed source ${tally.toldB}`)
  assert.ok(tally.kernel > 500, `told through the kernel entry ${tally.kernel}`)
  assert.ok(tally.kernelB > 170, `the same on the backed source ${tally.kernelB}`)
  assert.ok(tally.shared > 320, `steps with two readers on one key told ${tally.shared}`)
  assert.ok(tally.sharedB > 120, `the same on the backed source ${tally.sharedB}`)
  assert.ok(tally.renumbered > 12, `a key with a reader back at another number ${tally.renumbered}`)
  assert.ok(tally.disposedInDelivery > 38, `disposed in a delivery ${tally.disposedInDelivery}`)
  assert.ok(tally.disposedAfter > 55, `disposed in a delivery, a reader made after the one told ${tally.disposedAfter}`)
  assert.ok(tally.unsunk > 7, `a sink disposed in a delivery ${tally.unsunk}`)
  assert.ok(tally.addedInDelivery > 17, `added in a delivery ${tally.addedInDelivery}`)
  assert.ok(tally.threw > 20, `threw ${tally.threw}`)
  assert.ok(tally.takes > 450, `takes ${tally.takes}`)
  assert.ok(tally.origin > 160, `origin ${tally.origin}`)
})

// The filter in front of the index (kernel/paths.ts keyBit): thousands of
// keys filed and taken off, so it is made again as the keys outgrow it and
// as the bits of keys gone outnumber the keys; every write tells exactly the
// readers of its key, text keys and an array-born source's number keys.
test('paths: the index filter, grown and made again, never hides a reader', () => {
  for (const born of [false, true]) {
    const r = new Rand(born ? 7 : 3)
    const n = 3000
    const rows: unknown = born ? Array.from({ length: n }, (_, i) => ({ n: i })) : Object.fromEntries(Array.from({ length: n }, (_, i) => ['r' + i, { n: i }]))
    const rt = new Runtime()
    const s = $(rows, { runtime: rt })
    const key = (i: number): RowKey => (born ? i : 'r' + i)
    const held = new Map<number, SubscriptionHandle[]>()
    const told = new Map<number, number>()
    let v = 0
    const writeAll = () => {
      told.clear()
      for (let i = 0; i < n; i++) s.at(key(i)).at('n').set(++v)
      for (let i = 0; i < n; i++) {
        const want = held.get(i)?.length ?? 0
        assert.equal(told.get(i) ?? 0, want, `${born ? 'array-born' : 'keyed'}: row ${i} told ${told.get(i) ?? 0} times, ${want} readers hold it`)
      }
    }
    for (let round = 0; round < 6; round++) {
      // add readers on about a third of the rows, two now and then
      for (let i = 0; i < n; i++) {
        if (!r.chance(0.35)) continue
        const add = r.chance(0.2) ? 2 : 1
        for (let a = 0; a < add; a++) {
          const h = connectKey(s[node], key(i), { origin: null, apply: () => told.set(i, (told.get(i) ?? 0) + 1) })
          const list = held.get(i) ?? []
          list.push(h)
          held.set(i, list)
        }
      }
      writeAll()
      // take most of them off again
      for (const [i, list] of [...held]) {
        while (list.length > 0 && r.chance(0.8)) list.pop()!.dispose()
        if (list.length === 0) held.delete(i)
      }
      writeAll()
    }
  }
})

// ── single cases the seeded run does not draw (D1's review) ─────────────────

// A reference backing with faults to arm: the bytes of a take's row for a
// key in badIn refused by the decoder (tag 0xEE, as seam/backed.test.ts's
// faultable does); find() throwing for a key in findThrows; numOf()
// counted, and throwing once numOfThrows is set; hook run once after the
// next notice (a call from inside a take).
function rigged(rows: Record<string, unknown>) {
  const ref = new RefBacking({ rows })
  const rig = { badIn: new Set<string>(), findThrows: new Set<string>(), numOfThrows: false, numOfCalls: 0, hook: null as (() => void) | null }
  let bytes: Uint8Array | null = null
  const backing: RowBacking = {
    bind: (t: Teller) =>
      ref.bind({
        begin: (b) => {
          bytes = b
          t.begin(b)
        },
        notice: (flags, num, ver, at, len, pat, plen) => {
          if (at >= 0 && rig.badIn.has(ref.keyOf(num) as string)) (bytes as Uint8Array)[at] = 0xee
          t.notice(flags, num, ver, at, len, pat, plen)
          const f = rig.hook
          rig.hook = null
          f?.()
        },
        again: (...a) => t.again(...a),
        end: () => t.end(),
        abort: (r) => t.abort(r),
      }),
    size: () => ref.size(),
    find: (k, o) => {
      if (rig.findThrows.has(k)) throw new Error(`find(${k}) refused by the test`)
      return ref.find(k, o)
    },
    read: (n, o) => ref.read(n, o),
    numOf: (k) => {
      rig.numOfCalls++
      if (rig.numOfThrows) throw new Error(`numOf(${k}) refused by the test`)
      return ref.numOf(k)
    },
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  return { ref, backing, rig }
}

const NOT_A_VALUE = /the backing gave a row whose bytes are not a value \(BACKING\.md section 4\)/

// X. A source disposed by its own reader: the readers and sinks after it in
// that commit are told nothing, as when each reader was an effect (the
// source's dispose marked them all dead). Plant: PathIndex.dropAll leaves
// its readers alive (r2 and r3 told).
test('paths: a source disposed by its own reader tells no reader or sink after it, in that commit or later', () => {
  for (const form of ['public', 'kernel'] as const) {
    const rt = new Runtime()
    const s = $({ a: { n: 1 }, b: { n: 1 } }, { runtime: rt })
    const log: string[] = []
    const on = (key: string, name: string, then?: () => void): void => {
      const fn = () => {
        log.push(name)
        then?.()
      }
      if (form === 'public') s.at(key).connect(into(fn), { initial: false })
      else connectKey(s[node], key, { origin: null, apply: fn })
    }
    on('a', 'r1', () => s.dispose())
    on('a', 'r2')
    on('b', 'r3')
    s.sink({ apply: () => log.push('sink') })
    rt.batch(() => {
      s.at('a').at('n').set(2)
      s.at('b').at('n').set(2)
    })
    assert.deepEqual(log, ['r1'], `${form}: no one after the reader that disposed the source`)
    s.at('a').at('n').set(3) // a disposed plain source still takes writes, and tells no one
    s.at('b').at('n').set(3)
    assert.deepEqual(log, ['r1'], `${form}: nor later`)
    assert.equal(s[node].paths, null)
  }
})

// Y. A backed source broken in the middle of its effect phase, by a read in
// a reader's delivery: the readers and the sink after it are told nothing,
// and the flush names the fault. Plant: no broke check before a reader in
// Runtime.withPaths's merge (r2 and r3 told).
test('paths: a backed source broken by a read inside a reader\'s delivery tells no reader or sink after it', () => {
  const rt = new Runtime()
  const { ref, backing, rig } = rigged({ a: { n: 1 }, b: { n: 1 }, z: { n: 0 } })
  const B = backed(backing, { runtime: rt })
  const log: string[] = []
  B.at('a').connect(into(() => {
    log.push('r1')
    rig.findThrows.add('z')
    try {
      void B.at('z')[value]
    } catch {
      log.push('r1: the read threw')
    }
  }), { initial: false })
  B.at('a').connect(into(() => log.push('r2')), { initial: false })
  B.sink({ apply: () => log.push('sink') })
  B.at('b').connect(into(() => log.push('r3')), { initial: false })
  ref.write('z', ['n'], 1)
  ref.take() // a priming take, of a row no reader holds
  log.push('primed')
  ref.write('a', ['n'], 2)
  ref.write('b', ['n'], 2)
  let threw: unknown = null
  try {
    ref.take()
  } catch (e) {
    threw = e
  }
  assert.deepEqual(log, ['sink', 'primed', 'r1', 'r1: the read threw'])
  assert.ok(threw instanceof AggregateError, 'the flush throws')
  assert.ok(threw.errors.some((e: any) => /find\(\) threw/.test(e.message) && e === B[node].fault), 'naming the fault')
  assert.equal(B[node].broken, true)
})

// Z. The early pass: a reader's delta, its rows made, is made before any
// attach of the commit runs, so bad bytes in its row break the source
// before the attaches deferred into the take run, and both are refused.
// Plant: no collect in Runtime.commitOnce's early pass (both attach).
test('paths: bad bytes in a held row break a backed source before the attaches deferred into its take run', () => {
  const rt = new Runtime()
  const { ref, backing, rig } = rigged({ a: { n: 1 }, b: { n: 1 } })
  const B = backed(backing, { runtime: rt })
  const log: string[] = []
  B.at('a').connect(into(() => log.push('r1')), { initial: false })
  ref.write('b', ['n'], 2)
  ref.take() // a priming take (the first after listening turns on is read again, with no notice)
  let sinkMade = false
  let readerMade = false
  rig.hook = () => {
    // from inside the take: both wait for its commit (clause 7)
    B.sink({ apply: () => log.push('sink') })
    sinkMade = true
    B.at('b').connect(into(() => log.push('r2')), { initial: false })
    readerMade = true
  }
  ref.write('a', ['n'], 2)
  rig.badIn.add('a')
  let threw: unknown = null
  try {
    ref.take()
  } catch (e) {
    threw = e
  }
  assert.ok(sinkMade && readerMade, 'both were asked for inside the take')
  assert.deepEqual(log, [])
  assert.equal(B[node].broken, true)
  assert.ok(threw instanceof AggregateError, 'the flush throws')
  assert.ok(threw.errors.some((e: any) => e === B[node].fault && NOT_A_VALUE.test(e.message)), 'the fault, named')
  assert.equal(B[node].effects.length, 0, 'the sink was refused')
  assert.equal(B[node].paths?.readers, 1, 'the reader on b was refused')
  // each refusal throws the fault itself in the commit it broke in, so the
  // flush names it once (BACKING.md section 4)
  assert.deepEqual(threw.errors, [B[node].fault], 'the fault, once')
})

// A slot whose last reader went is taken out of the index. Plant: a plain
// node's slot left filed after its last reader (9,999 slots).
test('paths: 10,000 readers on distinct keys, all but one disposed, leave one slot filed', () => {
  const rt = new Runtime()
  const rows: Record<string, { n: number }> = {}
  for (let i = 0; i < 10_000; i++) rows['k' + i] = { n: i }
  const s = $(rows, { runtime: rt })
  const subs: SubscriptionHandle[] = []
  for (let i = 0; i < 10_000; i++) subs.push(s.at('k' + i).connect(into(() => {}), { initial: false }))
  assert.deepEqual([s[node].paths.readers, s[node].paths.slots], [10_000, 10_000])
  for (let i = 0; i < 10_000; i++) if (i !== 4321) subs[i].disconnect()
  assert.deepEqual([s[node].paths.readers, s[node].paths.slots], [1, 1])
  let told = 0
  connectKey(s[node], 'k4321', { origin: null, apply: () => told++ })
  assert.deepEqual([s[node].paths.readers, s[node].paths.slots], [2, 1], 'a second reader of the key shares its slot')
  for (let i = 0; i < 10_000; i++) s.at('k' + i).at('n').set(-i)
  assert.equal(told, 1)
  subs[4321].disconnect()
  assert.deepEqual([s[node].paths.readers, s[node].paths.slots], [1, 1])
})

// One change in what is met (STATUS.md, D1's "What landed", decided before
// the code in the frame's item 5, as BACKING.md section 4 says a fault is
// met "wherever data meets" it): a backed source whose only listeners are
// path readers makes the rows of the keys they hold, and no other, so bad
// bytes in a row no reader holds are not met. A source with an effect
// beside them makes every row of the batch, and breaks, as before. Plant:
// the index makes every row of the batch (the source breaks).
test('paths: bad bytes in a row no reader holds are not met while only path readers listen; with a sink beside them the source breaks', () => {
  for (const withSink of [false, true]) {
    const rt = new Runtime()
    const { ref, backing, rig } = rigged({ a: { n: 1 }, c: { n: 1 } })
    const B = backed(backing, { runtime: rt })
    const log: string[] = []
    B.at('a').connect(into((r: any) => log.push('a ' + JSON.stringify(r))), { initial: false })
    if (withSink) B.sink({ apply: (b: any) => log.push('sink ' + b.rows.map((d: any) => d.key).join()) })
    ref.write('a', ['n'], 2) // a priming take
    ref.write('c', ['n'], 2)
    ref.take()
    const primed = withSink ? ['a {"type":"update","key":[],"value":{"n":2}}', 'sink a,c'] : ['a {"type":"update","key":[],"value":{"n":2}}']
    assert.deepEqual(log, primed)
    ref.write('c', ['n'], 3)
    rig.badIn.add('c')
    let threw: unknown = null
    try {
      ref.take()
    } catch (e) {
      threw = e
    }
    assert.deepEqual(log, primed, 'nothing told')
    if (!withSink) {
      assert.equal(threw, null)
      assert.equal(B[node].broken, false, 'the source stays usable')
      rig.badIn.clear()
      assert.deepEqual(B.at('c')[value], { n: 3 }, 'its row, read from the backing')
      ref.write('a', ['n'], 4)
      ref.take()
      assert.deepEqual(log.slice(primed.length), ['a {"type":"update","key":[],"value":{"n":4}}'])
    } else {
      assert.ok(threw instanceof AggregateError)
      assert.ok(threw.errors.some((e: any) => e === B[node].fault && NOT_A_VALUE.test(e.message)))
      assert.equal(B[node].broken, true)
    }
  }
})

// A path reader on a backed source costs one numOf() for each new key as it
// attaches, with initial: false too (BACKING.md section 5 item 2: a text
// key coming in is turned into a row number through the backing); a second
// reader of a key costs none. numOf() that throws there breaks the source,
// and the connect throws. Plants: numOf for every reader (the count); its
// throw swallowed, the key left waiting (no throw, the source not broken).
test('paths: a path reader on a backed source costs one numOf() a new key at its attach; one that throws breaks the source', () => {
  const rt = new Runtime()
  const { ref, backing, rig } = rigged({ a: { n: 1 }, b: { n: 1 } })
  const B = backed(backing, { runtime: rt })
  const n0 = rig.numOfCalls
  const told: string[] = []
  B.at('a').connect(into(() => told.push('a1')), { initial: false })
  assert.equal(rig.numOfCalls - n0, 1, 'one numOf() for a new key')
  B.at('a').connect(into(() => told.push('a2')), { initial: false })
  assert.equal(rig.numOfCalls - n0, 1, 'none for a second reader of it')
  B.at('nope').connect(into(() => told.push('nope')), { initial: false })
  assert.equal(rig.numOfCalls - n0, 2, 'one for a key with no row')
  ref.write('a', ['n'], 2)
  ref.set('nope', { n: 0 })
  ref.take()
  assert.deepEqual(told, ['a1', 'a2', 'nope'])
  rig.numOfThrows = true
  assert.throws(() => B.at('b').connect(into(() => told.push('b')), { initial: false }), /numOf\(\) threw .*numOf\(b\) refused by the test/)
  assert.equal(B[node].broken, true)
  assert.throws(() => B.at('a')[value], /is broken, since/)
})

// The readers one commit tells, over many keys, in the order they attached
// (as when each was an effect), whatever the batch's order: a few (sorted
// in place) and many (sorted by index), with effects between them.
test('paths: a batch over many keys tells their readers and the source\'s effects in attach order', () => {
  for (const n of [3, 5, 32, 33, 100]) {
    const rt = new Runtime()
    const rows: Record<string, { n: number }> = {}
    for (let i = 0; i < n; i++) rows['k' + i] = { n: 0 }
    const s = $(rows, { runtime: rt })
    const log: string[] = []
    const want: string[] = []
    // attached from the last key to the first, a sink after every seventh
    for (let i = n - 1; i >= 0; i--) {
      s.at('k' + i).connect(into(() => log.push('k' + i)), { initial: false })
      want.push('k' + i)
      if (i % 7 === 0) {
        const name = 'sink ' + i
        s.sink({ apply: () => log.push(name) })
        want.push(name)
      }
    }
    rt.batch(() => {
      for (let i = 0; i < n; i++) s.at('k' + i).at('n').set(1)
    })
    assert.deepEqual(log, want, `${n} keys`)
  }
})
