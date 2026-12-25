// conformance/notices.test.ts — C7 (BACKING.md section 10): one notice a
// row. Two reference backings get the same writes in the same takes, with
// the same numbering and the same options: A tells each take one notice a
// row (its default, the way fero's kernel tells a take since its SURFACE
// 5.15), B one notice a record (the way the kernel told a take before).
// Each has a backed source on a Runtime of its own, and the same listeners
// are made on both at the same moments. After every take, every listener's
// output on A must equal B's exactly:
//
// - each object sink's deltas (op, key, row, row before), in the order
//   given, and each function sink's commit object (c.first, c.diff with each
//   entry's version, c.order);
// - [value] of the source and of every live view, a sorted view's keys in
//   order (each()), a field aggregate and a count;
// - versionOf of every key, live or not.
//
// Listeners come and go at random between takes, so listening goes off and
// on: lean takes come (told in each of B7's three ways, by seed) and the
// take after one is a read-again take (B5). Seeds also tell rows in number
// order, number keys by a seeded permutation, give a freed number to a new
// key, and overflow (read-again items beside notices). The writes put two or
// more records on one row in most takes: sets, field writes of a new or the
// same leaf, field removes that find a field or nothing, whole removes, a
// row made and taken out again, a row taken out and made again, and a row
// written and set back to its bytes before. Floors at the end say the runs
// met each case (about half of what the fixed seeds give).

import { test } from 'node:test'
import assert from 'node:assert'
import { backed, value, versionOf, Runtime } from '../api/index.ts'
import type { RowBacking, RowNumber, RowRead, Teller } from '../seam/backing.ts'
import { SAME, OUT } from '../seam/backing.ts'
import { RefBacking, type RefBackingOpts, type TakeReport } from './backing-ref.ts'
import { Rand } from './value-kit.ts'

const SEEDS = 60
const TAKES = 40
const KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']

const J = (v: unknown): string => JSON.stringify(v) ?? 'undefined'

// What the runs met, counted on A's side (one notice a row) and from the
// writes, for the floors.
const hit = {
  folded: 0, madeAndOut: 0, outAndMade: 0, setBack: 0, toldOut: 0, toldSame: 0, notices: 0, recordsB: 0,
  lean: 0, again: 0, mixed: 0, none: 0, came: 0, went: 0,
}

// The reference backing with its Teller wrapped to count what it tells.
class Counting implements RowBacking {
  readonly ref: RefBacking
  readonly a: boolean
  constructor(ref: RefBacking, a: boolean) {
    this.ref = ref
    this.a = a
  }
  bind(t: Teller): void {
    this.ref.bind({
      begin: (bytes) => t.begin(bytes),
      notice: (flags, num, ver, at, len, pat, plen) => {
        if (this.a) {
          hit.notices++
          if (flags & SAME) hit.toldSame++
          if (flags & OUT) hit.toldOut++
        } else hit.recordsB++
        t.notice(flags, num, ver, at, len, pat, plen)
      },
      again: (num, pat, plen) => t.again(num, pat, plen),
      end: () => t.end(),
      abort: (r) => t.abort(r),
    })
  }
  size(): number { return this.ref.size() }
  find(key: string, out: RowRead): boolean { return this.ref.find(key, out) }
  read(num: RowNumber, out: RowRead): boolean { return this.ref.read(num, out) }
  numOf(key: string): RowNumber | -1 { return this.ref.numOf(key) }
  keyOf(num: RowNumber): string | undefined { return this.ref.keyOf(num) }
  pass(out: RowRead, visit: () => void): void { this.ref.pass(out, visit) }
  listen(on: boolean, fields: readonly string[] | null): void { this.ref.listen(on, fields) }
}

type Row = { n: number; s: string; o?: { v: number } }

// One listener, made on both sides: what it was told, and how to read it now.
interface Listener {
  readonly kind: string
  readonly told: [string[], string[]] // A's and B's log
  readonly read: [() => string, () => string]
  readonly dispose: () => void
}

const KINDS = ['objSink', 'fnSink', 'sorted', 'sum', 'length', 'filter', 'filterSink'] as const
const DEDUP = new Set<string>(['sorted', 'sum', 'length'])

function listener(kind: (typeof KINDS)[number], hs: [any, any]): Listener {
  const told: [string[], string[]] = [[], []]
  const made = hs.map((h, i) => {
    const log = told[i]
    switch (kind) {
      case 'objSink': {
        const s = h.sink({
          init: (rows: unknown) => log.push(`init ${J(rows)}`),
          apply: (b: any) => log.push(J(b.rows.map((d: any) => [d.op, d.key, d.row, d.prev]))),
        })
        return { read: () => J(h[value]), dispose: () => s.dispose() }
      }
      case 'fnSink': {
        const s = h.connect((_v: unknown, c: any) => log.push(J([c.first, c.diff.map((e: any) => [e.op, e.key, e.row, e.prev, e.version]), c.order])))
        return { read: () => J(h[value]), dispose: () => s.disconnect() }
      }
      case 'sorted': {
        const v = h.az('n')
        const keys = (): string[] => {
          const ks: string[] = []
          v.each((k: string) => ks.push(k))
          return ks
        }
        return { read: () => J([v[value], keys()]), dispose: () => v.dispose() }
      }
      case 'sum': {
        const v = h.sum('n')
        return { read: () => J(v[value]), dispose: () => v.dispose() }
      }
      case 'length': {
        const v = h.length()
        return { read: () => J(v[value]), dispose: () => v.dispose() }
      }
      case 'filter': {
        const v = h.filter((r: Row) => r.n % 2 === 0)
        return { read: () => J(v[value]), dispose: () => v.dispose() }
      }
      case 'filterSink': {
        const v = h.filter((r: Row) => r.n > 3)
        const s = v.sink({ apply: (b: any) => log.push(J(b.rows.map((d: any) => [d.op, d.key, d.row, d.prev]))) })
        return { read: () => J(v[value]), dispose: () => { s.dispose(); v.dispose() } }
      }
    }
  })
  return {
    kind,
    told,
    read: [made[0].read, made[1].read],
    dispose: () => { made[0].dispose(); made[1].dispose() },
  }
}

// The two sides and the model of the rows the writes leave.
class World {
  readonly a: RefBacking
  readonly b: RefBacking
  readonly A: any
  readonly B: any
  readonly model = new Map<string, Row>()
  // this take: records by key, and the keys there as the last take left them
  readonly records = new Map<string, number>()
  readonly before = new Map<string, string | undefined>()
  constructor(opts: RefBackingOpts) {
    this.a = new RefBacking({ ...opts, notices: 'row' })
    this.b = new RefBacking({ ...opts, notices: 'record' })
    this.A = backed(new Counting(this.a, true), { runtime: new Runtime() })
    this.B = backed(new Counting(this.b, false), { runtime: new Runtime() })
  }
  #record(k: string): void {
    if (!this.before.has(k)) this.before.set(k, this.model.has(k) ? J(this.model.get(k)) : undefined)
    this.records.set(k, (this.records.get(k) ?? 0) + 1)
  }
  set(k: string, row: Row): void {
    this.#record(k)
    this.model.set(k, row)
    this.a.set(k, row)
    this.b.set(k, row)
  }
  write(k: string, path: string[], v: unknown): void {
    this.#record(k)
    const row = structuredClone(this.model.get(k)) as any
    if (path.length === 1) row[path[0]] = v
    else (row[path[0]] ??= {})[path[1]] = v
    this.model.set(k, row)
    this.a.write(k, path, v)
    this.b.write(k, path, v)
  }
  // a field remove; on a field not there it finds nothing (same)
  removeField(k: string, f: string): void {
    this.#record(k)
    const row = structuredClone(this.model.get(k)) as any
    delete row[f]
    this.model.set(k, row)
    this.a.remove(k, [f])
    this.b.remove(k, [f])
  }
  remove(k: string): void {
    if (!this.model.has(k)) {
      // no record at all
      this.a.remove(k)
      this.b.remove(k)
      return
    }
    this.#record(k)
    this.model.delete(k)
    this.a.remove(k)
    this.b.remove(k)
  }
  take(listened: boolean): [TakeReport, TakeReport] {
    if (listened) {
      for (const [k, n] of this.records) {
        const was = this.before.get(k)
        const is = this.model.has(k) ? J(this.model.get(k)) : undefined
        if (n >= 2) hit.folded++
        if (n >= 2 && was === undefined && is === undefined) hit.madeAndOut++
        if (n >= 2 && was !== undefined && is === was) hit.setBack++
      }
    }
    this.records.clear()
    this.before.clear()
    const ra = this.a.take()
    const rb = this.b.take()
    return [ra, rb]
  }
}

const row = (r: Rand): Row => {
  const x: Row = { n: r.int(8), s: r.pick(['p', 'q', 'r']) }
  if (r.chance(0.3)) x.o = { v: r.int(3) }
  return x
}

// One take's writes: most of them on a few rows, so a row gets several.
function writes(r: Rand, w: World): void {
  const hot = [r.pick(KEYS), r.pick(KEYS), r.pick(KEYS)]
  const n = 1 + r.int(8)
  for (let i = 0; i < n; i++) {
    const k = r.chance(0.7) ? r.pick(hot) : r.pick(KEYS)
    const cur = w.model.get(k)
    switch (r.int(10)) {
      case 0:
      case 1:
        w.set(k, row(r))
        break
      case 2: // a row made and taken out again, or taken out and made again
        if (cur === undefined) {
          w.set(k, row(r))
          w.remove(k)
        } else {
          w.remove(k)
          w.set(k, r.chance(0.5) ? cur : row(r))
          hit.outAndMade++
        }
        break
      case 3: // written and set back to its bytes before
        if (cur !== undefined) {
          w.write(k, ['n'], cur.n + 1)
          w.write(k, ['n'], cur.n)
        }
        break
      case 4: // a leaf written the same: bit 3
        if (cur !== undefined) w.write(k, ['n'], cur.n)
        break
      case 5:
        if (cur !== undefined) w.write(k, ['n'], r.int(8))
        break
      case 6:
        if (cur !== undefined) w.write(k, ['o', 'v'], r.int(3))
        break
      case 7: // a field remove: of a field there or not (bit 3)
        if (cur !== undefined) w.removeField(k, 'o')
        break
      default:
        w.remove(k) // of a row there or not (no record)
    }
  }
}

// Every output of A against B's, exactly.
function same(w: World, live: Listener[], at: string): void {
  assert.strictEqual(J(w.A[value]), J(w.B[value]), `${at}: [value]`)
  for (const k of [...KEYS, 'never']) assert.strictEqual(versionOf(w.A, k), versionOf(w.B, k), `${at}: versionOf ${k}`)
  for (const l of live) {
    assert.deepStrictEqual(l.told[0], l.told[1], `${at}: ${l.kind}: what it was told`)
    assert.strictEqual(l.read[0](), l.read[1](), `${at}: ${l.kind}: its read`)
  }
}

const LEAN = ['told', 'unnamed', 'silent'] as const

function run(seed: number): void {
  const r = new Rand(seed * 0x2545f491)
  const opts: RefBackingOpts = {
    numbering: seed % 2 === 0 ? 'arrival' : { seed },
    tell: seed % 3 === 0 ? 'number' : 'change',
    lean: LEAN[seed % 3],
    reuse: seed % 4 === 3,
    overflow: seed % 5 === 4 ? 1 + (seed % 3) : 0,
  }
  const w = new World(opts)
  let live: Listener[] = []
  // rows there before any listener: a take told to no one
  for (let i = 0; i < 4; i++) w.set(r.pick(KEYS), row(r))
  w.take(false)
  for (let t = 0; t < TAKES; t++) {
    const at = `seed ${seed} take ${t}`
    // listeners come and go: sometimes none, so listening goes off and on
    if (live.length > 0 && r.chance(0.3)) {
      const i = r.int(live.length)
      live[i].dispose()
      live = live.filter((_, j) => j !== i)
      hit.went++
    }
    if (live.length > 0 && r.chance(0.08)) {
      for (const l of live) l.dispose()
      hit.went += live.length
      live = []
    }
    if (r.chance(0.35)) {
      const kind = r.pick(KINDS)
      // a second sorted view, sum or count is a dedup hit, one node for both,
      // which the dispose of either disposes: one of each at a time
      if (!(DEDUP.has(kind) && live.some((l) => l.kind === kind))) {
        live.push(listener(kind, [w.A, w.B]))
        hit.came++
      }
    }
    same(w, live, `${at}, before`)
    writes(r, w)
    const listened = w.a.listening.asked
    const [ra, rb] = w.take(listened && w.a.listening.lastTake)
    if (ra.kind === 'lean') hit.lean++
    else if (ra.kind === 'again') hit.again++
    else if (ra.kind === 'none') hit.none++
    else if (ra.again > 0) hit.mixed++
    assert.strictEqual(ra.kind, rb.kind, `${at}: both takes of one kind`)
    assert.strictEqual(ra.again, rb.again, `${at}: the same rows read again`)
    same(w, live, at)
  }
  for (const l of live) l.dispose()
  w.A.dispose()
  w.B.dispose()
}

test(`C7: a take told one notice a row and told a notice a record give every listener the same (${SEEDS} seeds x ${TAKES} takes)`, () => {
  for (let seed = 1; seed <= SEEDS; seed++) run(seed)
  // the runs met each case
  const want = {
    folded: 700, madeAndOut: 150, outAndMade: 250, setBack: 130, toldOut: 250, toldSame: 120, lean: 280, again: 160, mixed: 45, came: 400, went: 350,
  }
  for (const k of Object.keys(want) as (keyof typeof want)[])
    assert.ok(hit[k] >= want[k], `the runs met ${k} only ${hit[k]} times (want ${want[k]}): ${JSON.stringify(hit)}`)
  // and A told fewer notices than B: a row's records folded into one
  assert.ok(hit.notices < hit.recordsB, `A told ${hit.notices} notices, B ${hit.recordsB}`)
})
