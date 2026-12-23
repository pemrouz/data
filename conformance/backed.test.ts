// conformance/backed.test.ts — C2 (BACKING.md section 10): a backed source
// over the reference backing (conformance/backing-ref.ts) reads and tells
// the same as a plain $() source given the same writes with the same
// versions.
//
// Each seed makes both sources and runs 50 takes. A take is a few writes:
// into the reference backing's open window, and into the plain source
// inside one batch(); then the plain batch commits and the backing takes.
// After every take the two must agree on: get() of every key, [value],
// each(), rowCount(), versionOf() of every key, and the deltas their sinks
// saw (op, key, row, prev; a commit's deltas as a set). Every read of the
// backed source must be a new object, deeply frozen, and so must every row
// its sink sees. A few operator views over the backed source (each under
// conform(), so every batch they and the source send passes
// conformance/legality.ts) must match the plain source's reads; among them
// both reduce forms, the three-argument one folding the rows themselves
// into an object, so its cut-off compares the fold of frozen backed rows,
// and none of its changes may hold a fold equal to the one before (an
// update of equal content, which a backed source may send, changes no
// fold). The plain source's own batches pass conformance/legality.ts too.
//
// The exact check from reads. Each take's batch on the backed source must
// equal, key by key, the change between the backed source's reads before
// and after the take, for exactly the keys the take's changing notices
// touched (a notice without bit 3; in a read-again take, every row it
// names; a row made and taken out in one take, told one notice a row, gets
// no notice and so no delta): absent to present, an add of the row read after; present to
// absent, a remove of the row read before; present to present, an update
// from the row read before to the row read after (nothing when the two are
// one primitive, Object.is: clause 8); absent to absent, nothing. A key no
// changing record touched has no delta. And the plain source's sinks must
// agree with its own reads after every take (at the deep-write layer).
//
// Where the two may differ, and why (BACKING.md sections 4 and 10, SCHEDULE
// clauses 8 and 10). Only these two:
// - The update's path. A backed update is whole-row (path []): a notice does
//   not say which field changed. So the plain source's path is not compared.
// - An update of equal content sent by the backed side only. A plain source
//   drops an update whose field went back to what it was in the batch
//   (same path, leaf-equal); a backed source only knows that the row's
//   bytes changed and came back, and sends a whole-row update whose row and
//   row before are equal in content. This needs two or more changing
//   records on the key in the take, or a read-again take (which names a
//   row its window touched, changing or not). Anywhere else it is a
//   difference. "Equal in content" is at the deep-write layer (clause 10):
//   key order aside, and a field holding undefined the same as no field.
//
// Run shapes, by seed: (1) backed() binds to an empty backing, and its first
// take, made after its first listeners, turns listening on (B5) with
// nothing in its window, so every take after it is told in notices; (2) the
// first take after backed() is a read-again take with rows in it; (3) the
// backing runs one to four takes before backed() binds (listening comes on
// mid-run), and the first take after it is a read-again take with rows in
// it. Some seeds hand out Node Buffers, and some give a removed row's
// number to a new key (the reference backing's options). The same seeds
// run again with the reference backing's overflow on: every first, second
// or third take with rows tells some of its rows as read-again items
// beside notices for the others (BACKING.md B5, fero's ROWSTORE part 5).
// Every run is made twice: told one notice a row a take (the reference
// backing's default, B2) and told a notice a record (its option).
// In such a take the keys touched are those of its changing notices and of
// its read-again items, and an update of equal content may come on a key a
// read-again item named.
//
// The writes are made to hit the cases the merge rules care about: adds,
// whole sets of an equal primitive (bit 3), field writes of the same leaf,
// field removes of nothing, field writes and removes on rows that are not
// objects (numbers, text, null, booleans: a write makes the row an object;
// a text row's characters become fields "0", "1", ..., as data 4's
// pathCopy does at the row, on both sides alike),
// two or three records on one row in a take (add then remove, remove then
// add, update then remove, ...), and removes of rows that are not there.
// They write no field below an array and no field with a name a row
// inherits (such as 'constructor'): there the reference backing keeps
// data's law, where fero's kernel differs (see backing-ref.ts).

import { test } from 'node:test'
import assert from 'node:assert'
import { $, backed, batch, node, value, versionOf } from '../api/index.ts'
import { leafAt, pathCopy, pathDelete } from '../kernel/node.ts'
import type { Path } from '../contract/delta.ts'
import type { RowBacking, RowNumber, RowRead, Teller } from '../seam/backing.ts'
import { SAME, OUT } from '../seam/backing.ts'
import { RefBacking, type TakeReport } from './backing-ref.ts'
import { conform, conformScalar } from './harness.ts'
import { LegalityChecker } from './legality.ts'
import { Rand, deeplyFrozen, sameValue, show } from './value-kit.ts'

const SEEDS = 200
const TAKES = 50
const KEYS = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'é', '日本', '7', '']
const FIELDS: Path[] = [['a'], ['b'], ['c'], ['n', 'x'], ['n', 'y']]
const NOTHING: Path[] = [['zz'], ['n', 'q'], ['b', 'deep', 'er']] // never written: removes of nothing

// ── values ──────────────────────────────────────────────────────────────────

function leaf(r: Rand, depth: number): unknown {
  switch (r.int(depth < 2 ? 18 : 15)) {
    case 0: return r.int(7) - 3
    case 1: return -0
    case 2: return NaN
    case 3: return r.chance(0.5) ? Infinity : -Infinity
    case 4: return 2 ** 31 + r.int(3)
    case 5: return r.int(100) / 8
    case 6: return r.pick(['', 'x', 'é', '日本', '😀', 'a\u0000b'])
    case 7: return r.chance(0.5)
    case 8: return null
    case 9: return undefined
    case 10: return Uint8Array.from({ length: r.int(4) }, () => r.int(256))
    case 11: return -(2 ** 31)
    case 12: return 'w' + r.int(1000)
    case 13: return r.int(1000)
    case 14: return 1e21 * (r.int(3) + 1)
    case 15:
    case 16: {
      const o: Record<string, unknown> = {}
      for (const k of shuffled(r, ['p', 'q', 'deep']).slice(0, r.int(4))) o[k] = leaf(r, depth + 1)
      return o
    }
    default:
      return Array.from({ length: r.int(4) }, () => leaf(r, depth + 1))
  }
}

function shuffled<T>(r: Rand, xs: readonly T[]): T[] {
  const a = xs.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = r.int(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// A whole row: mostly an object (fields in a random order; n is an object
// or a primitive, never an array, so field paths never go through one), and
// sometimes a primitive.
function row(r: Rand): unknown {
  if (r.chance(0.2)) return r.pick([0, 1, 2, -0, 'p', 'q', true, false, null, NaN])
  const o: Record<string, unknown> = {}
  for (const k of shuffled(r, ['a', 'b', 'c', 'n']).slice(0, 1 + r.int(4))) {
    if (k !== 'n') o[k] = leaf(r, 1)
    else if (r.chance(0.7)) {
      const n: Record<string, unknown> = {}
      for (const f of shuffled(r, ['x', 'y']).slice(0, r.int(3))) n[f] = leaf(r, 2)
      o.n = n
    } else o.n = r.pick([0, 'n', null, true])
  }
  return o
}

const isPrimitive = (v: unknown): boolean => v === null || typeof v !== 'object'

// ── one write, to both sides, and to the model ──────────────────────────────

type Write =
  | { kind: 'set'; key: string; v: unknown; ver: number; insert: boolean }
  | { kind: 'field'; key: string; path: Path; v: unknown; ver: number }
  | { kind: 'remove'; key: string; path: Path | undefined; ver: number }

// What the writes hit, counted as they are made (and what the backing told,
// counted by Counting below). oneSided counts the backed-only updates of
// equal content that the compare let pass; it has no minimum.
const hit = {
  add: 0, sameWhole: 0, sameField: 0, nothingRemoved: 0, absentRemove: 0, onPrimitive: 0,
  twoOnOneRow: 0, threeOnOneRow: 0, toldSame: 0, toldOut: 0, againFirst: 0, noticesEmpty: 0, againRows: 0, oneSided: 0,
  mixed: 0, mixedAgain: 0,
}

// The reference backing, with the Teller it is bound to wrapped to see what
// it tells: the flags, and which keys each take's changing records touched.
// Every call goes through unchanged.
class Counting implements RowBacking {
  readonly ref: RefBacking
  // this take: changing notices (no bit 3) by key; keys a read-again item named
  readonly changing = new Map<string, number>()
  readonly again = new Set<string>()
  constructor(ref: RefBacking) {
    this.ref = ref
  }
  bind(t: Teller): void {
    this.ref.bind({
      begin: (bytes) => t.begin(bytes),
      notice: (flags, num, ver, at, len, pat, plen) => {
        if (flags & SAME) hit.toldSame++
        else {
          const k = this.ref.keyOf(num) as string
          this.changing.set(k, (this.changing.get(k) ?? 0) + 1)
        }
        if (flags & OUT) hit.toldOut++
        t.notice(flags, num, ver, at, len, pat, plen)
      },
      again: (num, pat, plen) => {
        this.again.add(this.ref.keyOf(num) as string)
        t.again(num, pat, plen)
      },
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

type Shape = 'empty' | 'again' | 'late'

class World {
  readonly b: RefBacking
  readonly counting: Counting
  B: any = null // the backed handle, once bound
  readonly P: any // the plain handle
  readonly model = new Map<string, unknown>() // the rows as the writes so far leave them
  readonly pending: Write[] = []
  readonly told = new Map<string, unknown>() // the rows as the plain source's sink was told them
  ver = 1
  readonly shape: Shape
  constructor(seed: number, shape: Shape, overflow: number, notices: 'row' | 'record') {
    this.shape = shape
    this.b = new RefBacking({
      numbering: seed % 2 === 0 ? 'arrival' : { seed },
      reuse: seed % 4 === 3,
      nodeBuffers: seed % 5 === 0,
      overflow,
      notices,
    })
    this.counting = new Counting(this.b)
    this.P = $({})
  }
  bind(): void {
    this.B = backed(this.counting)
    for (const [k, v] of this.model) this.told.set(k, v)
  }
  set(key: string, v: unknown, insert = false): void {
    const ver = this.ver++
    if (insert) this.b.insert(key, v, ver)
    else this.b.set(key, v, ver)
    this.pending.push({ kind: 'set', key, v, ver, insert })
    if (!this.model.has(key)) hit.add++
    else if (Object.is(this.model.get(key), v)) hit.sameWhole++
    this.model.set(key, v)
  }
  field(key: string, path: Path, v: unknown): void {
    const ver = this.ver++
    this.b.write(key, path, v, ver)
    this.pending.push({ kind: 'field', key, path, v, ver })
    if (isPrimitive(this.model.get(key))) hit.onPrimitive++
    if (Object.is(leafAt(this.model.get(key), path), v)) hit.sameField++ // left as it was
    else this.model.set(key, pathCopy(this.model.get(key), path, v))
  }
  remove(key: string, path?: Path): void {
    const ver = this.ver++
    this.b.remove(key, path, ver)
    this.pending.push({ kind: 'remove', key, path, ver })
    if (!this.model.has(key)) hit.absentRemove++
    else if (path === undefined) this.model.delete(key)
    else {
      if (isPrimitive(this.model.get(key))) hit.onPrimitive++
      const next = pathDelete(this.model.get(key), path)
      if (next !== null) this.model.set(key, next)
      else hit.nothingRemoved++
    }
  }
  // The plain side's batch, then the backing's take.
  take(): TakeReport {
    const perKey = new Map<string, number>()
    for (const w of this.pending) perKey.set(w.key, (perKey.get(w.key) ?? 0) + 1)
    for (const c of perKey.values()) {
      if (c === 2) hit.twoOnOneRow++
      else if (c >= 3) hit.threeOnOneRow++
    }
    const src = this.P[node]
    batch(() => {
      for (const w of this.pending) {
        if (w.kind === 'set') src.write(w.key, [], w.v, undefined, w.ver)
        else if (w.kind === 'field') src.write(w.key, w.path, w.v, undefined, w.ver)
        else src.remove(w.key, w.path, w.ver)
      }
    })
    this.pending.length = 0
    this.counting.changing.clear()
    this.counting.again.clear()
    return this.b.take()
  }
}

// One take's writes.
function writes(r: Rand, w: World): void {
  const live = (): string[] => KEYS.filter((k) => w.model.has(k))
  const dead = (): string[] => KEYS.filter((k) => !w.model.has(k))
  const n = 1 + r.int(6)
  for (let i = 0; i < n; i++) {
    const L = live()
    const D = dead()
    const lk = L.length > 0 ? r.pick(L) : null
    const dk = D.length > 0 ? r.pick(D) : null
    switch (r.int(16)) {
      case 0: // an add
      case 1:
        if (dk !== null) w.set(dk, row(r), r.chance(0.3))
        break
      case 2: // a whole set of a live row
        if (lk !== null) w.set(lk, row(r), r.chance(0.3))
        break
      case 3: { // a whole set of an equal primitive: bit 3
        const pk = L.filter((k) => isPrimitive(w.model.get(k)))
        if (pk.length > 0) {
          const k = r.pick(pk)
          w.set(k, w.model.get(k), r.chance(0.3))
        } else if (dk !== null) w.set(dk, r.pick([1, 'p', null]))
        break
      }
      case 4: // a field write
      case 5:
        if (lk !== null) w.field(lk, r.pick(FIELDS), leaf(r, 1))
        break
      case 6: { // a field write of the same leaf: bit 3 (only a primitive leaf
        // is Object.is itself after a decode)
        if (lk === null) break
        const p = r.pick(FIELDS)
        const cur = leafAt(w.model.get(lk), p)
        if (isPrimitive(cur)) w.field(lk, p, cur)
        break
      }
      case 7: // a field remove
        if (lk !== null) w.remove(lk, r.pick(FIELDS))
        break
      case 8: // a field remove of nothing
        if (lk !== null) w.remove(lk, r.pick(NOTHING))
        break
      case 9: // a whole remove
        if (lk !== null) w.remove(lk)
        break
      case 10: // a remove of a row that is not there
        if (dk !== null) w.remove(dk, r.chance(0.5) ? undefined : r.pick(FIELDS))
        break
      case 11: // add then remove (then maybe add again)
        if (dk === null) break
        w.set(dk, row(r))
        if (r.chance(0.5)) w.field(dk, r.pick(FIELDS), leaf(r, 1))
        w.remove(dk)
        if (r.chance(0.3)) w.set(dk, row(r))
        break
      case 12: { // remove then add (an equal primitive, or a new row), then maybe change it
        if (lk === null) break
        const old = w.model.get(lk)
        w.remove(lk)
        w.set(lk, isPrimitive(old) && r.chance(0.5) ? old : row(r), r.chance(0.3))
        if (r.chance(0.3)) w.field(lk, r.pick(FIELDS), leaf(r, 1))
        break
      }
      case 13: { // a row that is not an object: a field write, then its remove
        // or a write back of the row (the row becomes an object, and back)
        const pk = L.filter((k) => isPrimitive(w.model.get(k)))
        if (pk.length === 0) break
        const k = r.pick(pk)
        const old = w.model.get(k)
        const p = r.pick(FIELDS)
        w.field(k, p, leaf(r, 1))
        if (r.chance(0.4)) w.remove(k, p)
        else if (r.chance(0.5)) w.set(k, old)
        break
      }
      default: // update then remove, or update then update
        if (lk === null) break
        if (r.chance(0.5)) w.field(lk, r.pick(FIELDS), leaf(r, 1))
        else w.set(lk, row(r))
        if (r.chance(0.6)) w.remove(lk)
        else w.field(lk, r.pick(FIELDS), leaf(r, 1))
        break
    }
  }
}

// ── the compare ─────────────────────────────────────────────────────────────

type Seen = { op: string; key: string; row: unknown; prev: unknown }

function watch(h: any, backedSide: boolean, where: () => string): Seen[][] {
  const commits: Seen[][] = []
  h.sink({
    apply(bt: any) {
      commits.push(
        bt.rows.map((d: any) => {
          const s: Seen = { op: d.op, key: d.key, row: d.op === 'remove' ? undefined : d.row, prev: d.op === 'add' ? undefined : d.prev }
          if (backedSide) {
            assert.ok(deeplyFrozen(s.row) && deeplyFrozen(s.prev), `${where()}: a backed delta's row is not frozen (${d.key})`)
            if (d.op === 'update') assert.strictEqual(d.path.length, 0, `${where()}: a backed update is whole-row`)
          }
          return s
        }),
      )
    },
  })
  return commits
}

// Are a and b the same at the deep-write layer (SCHEDULE clause 10)? Key
// order aside, and a field holding undefined the same as no field.
function sameAtLaw(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (a instanceof Uint8Array || b instanceof Uint8Array || Array.isArray(a) || Array.isArray(b)) return sameValue(a, b, false)
  const ka = Object.keys(a).filter((k) => (a as any)[k] !== undefined)
  const kb = Object.keys(b).filter((k) => (b as any)[k] !== undefined)
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameAtLaw((a as any)[k], (b as any)[k]))
}

// The plain and the backed commit of one take, key by key.
function sameCommit(p: Seen[], b: Seen[], where: string, report: TakeReport, c: Counting): void {
  const pm = new Map(p.map((s) => [s.key, s]))
  const bm = new Map(b.map((s) => [s.key, s]))
  assert.strictEqual(pm.size, p.length, `${where}: the plain commit has a key twice`)
  assert.strictEqual(bm.size, b.length, `${where}: the backed commit has a key twice`)
  for (const k of new Set([...pm.keys(), ...bm.keys()])) {
    const ps = pm.get(k)
    const bs = bm.get(k)
    if (ps === undefined || bs === undefined) {
      // only the backed side, an update of equal content, on a key two or
      // more changing records touched or in a read-again take
      // (records, not notices: one notice a row folds a row's records)
      const records = c.ref.changing.get(k) ?? 0
      const ok =
        bs !== undefined && bs.op === 'update' && sameAtLaw(bs.row, bs.prev) &&
        (records >= 2 || c.again.has(k))
      const one = (ps ?? bs) as Seen
      assert.ok(ok, `${where}: key ${JSON.stringify(k)}: only the ${ps ? 'plain' : 'backed'} side has ${show(one)} (changing records on it: ${records}; take: ${report.kind})`)
      hit.oneSided++
      continue
    }
    const ok = ps.op === bs.op && sameValue(ps.row, bs.row) && sameValue(ps.prev, bs.prev)
    assert.ok(ok, `${where}: key ${JSON.stringify(k)}: plain ${show(ps)} but backed ${show(bs)}`)
  }
}

// The backed commit of one take against the reads before and after it.
function fromReads(b: Seen[], before: Map<string, unknown>, after: Map<string, unknown>, where: string, report: TakeReport, c: Counting): void {
  const bm = new Map(b.map((s) => [s.key, s]))
  // the keys the take's changing notices touched, and those its read-again
  // items named (every row of a read-again take; some of an overflow's)
  const touched = new Set([...c.changing.keys(), ...c.again])
  assert.strictEqual(c.again.size, report.again, `${where}: the read-again items named ${c.again.size} keys, the backing told ${report.again}`)
  if (report.kind === 'again') assert.strictEqual(c.changing.size, 0, `${where}: a read-again take has no notice`)
  for (const k of bm.keys())
    assert.ok(touched.has(k), `${where}: key ${JSON.stringify(k)}: the backed side has ${show(bm.get(k))}, but no changing record touched it`)
  for (const k of touched) {
    const d = bm.get(k)
    const was = before.has(k)
    const is = after.has(k)
    const says = `${where}: key ${JSON.stringify(k)} read ${was ? show(before.get(k)) : 'absent'} before the take and ${is ? show(after.get(k)) : 'absent'} after, but the backed side has ${d ? show(d) : 'nothing'}`
    if (!was && !is) assert.ok(d === undefined, says)
    else if (!was) assert.ok(d !== undefined && d.op === 'add' && sameValue(d.row, after.get(k)), says)
    else if (!is) assert.ok(d !== undefined && d.op === 'remove' && sameValue(d.prev, before.get(k)), says)
    else if (Object.is(before.get(k), after.get(k))) assert.ok(d === undefined, says) // clause 8
    else assert.ok(d !== undefined && d.op === 'update' && sameValue(d.prev, before.get(k)) && sameValue(d.row, after.get(k)), says)
  }
}

function sameRows(p: Map<string, unknown>, b: Map<string, unknown>, what: string): void {
  assert.strictEqual(b.size, p.size, `${what}: ${b.size} rows, the plain source has ${p.size}`)
  for (const [k, v] of p) {
    assert.ok(b.has(k), `${what}: no row ${JSON.stringify(k)}`)
    assert.ok(sameValue(v, b.get(k)), `${what}: row ${JSON.stringify(k)}: plain ${show(v)} but backed ${show(b.get(k))}`)
  }
}

const entries = (o: object): Map<string, unknown> => new Map(Object.entries(o))

// After a take: every read, the deltas, the views. Gives the backed source's
// [value] read, the reads before the next take.
function check(w: World, where: string, pc: Seen[][], bc: Seen[][], views: any[], report: TakeReport, before: Map<string, unknown>): Map<string, unknown> {
  const { P, B } = w
  // get() of every key: the same value, a new object each read, frozen
  for (const k of KEYS) {
    const pv = P.get(k)[value]
    const bv = B.get(k)[value]
    assert.ok(sameValue(pv, bv), `${where}: get(${JSON.stringify(k)}): plain ${show(pv)} but backed ${show(bv)}`)
    assert.ok(sameValue(bv, w.model.get(k)), `${where}: get(${JSON.stringify(k)}) is not the model row: model ${show(w.model.get(k))} but backed ${show(bv)}`)
    assert.ok(deeplyFrozen(bv), `${where}: get(${JSON.stringify(k)}) is not deeply frozen`)
    if (bv !== null && typeof bv === 'object') assert.notStrictEqual(B.get(k)[value], bv, `${where}: two reads of ${JSON.stringify(k)} gave one object`)
    assert.strictEqual(versionOf(B, k), versionOf(P, k), `${where}: versionOf(${JSON.stringify(k)})`)
  }
  // [value], each(), rowCount()
  const bAll = B[value]
  assert.ok(Object.isFrozen(bAll) && deeplyFrozen(bAll), `${where}: [value] is not deeply frozen`)
  assert.notStrictEqual(B[value], bAll, `${where}: two [value] reads gave one object`)
  const after = entries(bAll)
  sameRows(entries(P[value]), after, `${where}: [value]`)
  const each = new Map<string, unknown>()
  B.each((k: string, r: unknown) => {
    assert.ok(!each.has(k), `${where}: each() visited ${JSON.stringify(k)} twice`)
    each.set(k, r)
  })
  sameRows(entries(P[value]), each, `${where}: each()`)
  assert.strictEqual(B.rowCount(), P.rowCount(), `${where}: rowCount()`)
  // the take's deltas
  assert.ok(pc.length <= 1 && bc.length <= 1, `${where}: a take made more than one commit`)
  // the plain source's sinks agree with its own reads
  for (const d of pc[0] ?? []) {
    if (d.op === 'remove') w.told.delete(d.key)
    else w.told.set(d.key, d.row)
  }
  const pAll = entries(P[value])
  assert.strictEqual(w.told.size, pAll.size, `${where}: the plain source's sink was told of ${w.told.size} rows, it reads ${pAll.size}`)
  for (const [k, v] of pAll)
    assert.ok(w.told.has(k) && sameAtLaw(w.told.get(k), v), `${where}: the plain source's sink was told ${show(w.told.get(k))} of ${JSON.stringify(k)}, it reads ${show(v)}`)
  sameCommit(pc[0] ?? [], bc[0] ?? [], where, report, w.counting)
  fromReads(bc[0] ?? [], before, after, where, report, w.counting)
  // operator views over the backed source, against the plain source's reads
  const [filtered, keys, length, folded, rows] = views
  sameRows(new Map([...pAll].filter(([, r]) => numericA(r))), entries(filtered[value]), `${where}: filter`)
  sameRows(new Map([...pAll.keys()].map((k) => [k, k])), entries(keys[value]), `${where}: keys`)
  assert.strictEqual(length[value], pAll.size, `${where}: length`)
  let a = 0
  for (const r of pAll.values()) if (numericA(r)) a += (r as { a: number }).a
  assert.strictEqual(folded[value], a, `${where}: reduce(fn, init)`)
  sameRows(pAll, entries(rows[value]), `${where}: reduce(add, remove, init)`)
  return after
}

// The plain source's batches must be legal too (conformance/legality.ts;
// clause 8: no phantom), so a plain-side phantom turns C2 red even where the
// backed side sends an update of equal content beside it. conform()'s replay
// is left out here: it tells a field holding undefined from no field, where
// clause 10 does not (STATUS: found in data 4); check() replays the plain
// source's sink at the deep-write layer instead (`told`).
function legal(n: any): void {
  const chk = new LegalityChecker<unknown>(n.opName)
  chk.init(n.snapshot(), n.currentOrder() ?? undefined)
  n.connect({ wantsOrder: true, origin: null, apply: (b: any) => chk.apply(b) })
}

const numericA = (r: any): boolean => r !== null && typeof r === 'object' && typeof r.a === 'number' && r.a > 0

const SHAPES: readonly Shape[] = ['empty', 'again', 'late']

function c2(overflowOf: (seed: number) => number, notices: 'row' | 'record'): void {
  for (const k of Object.keys(hit) as (keyof typeof hit)[]) hit[k] = 0
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = new Rand(seed * 0x9e3779b1)
    const shape = SHAPES[seed % 3]
    const w = new World(seed, shape, overflowOf(seed), notices)
    if (shape === 'late') {
      // the backing runs before data binds: its takes tell no one
      for (let i = 1 + r.int(4); i > 0; i--) {
        writes(r, w)
        w.take()
      }
    }
    w.bind()
    let at = `seed ${seed} at bind`
    const where = (): string => at
    let reads = entries(w.B[value])
    sameRows(entries(w.P[value]), reads, at)
    const pc = watch(w.P, false, where)
    const bc = watch(w.B, true, where)
    conform(w.B[node])
    legal(w.P[node])
    const views = [
      w.B.filter(numericA),
      w.B.keys(),
      w.B.length(),
      w.B.reduce((acc: number, r: unknown) => acc + (numericA(r) ? (r as { a: number }).a : 0), 0),
      w.B.reduce(
        (acc: Record<string, unknown>, r: unknown, k: string) => ({ ...acc, [k]: r }),
        (acc: Record<string, unknown>, _r: unknown, k: string) => {
          const o = { ...acc }
          delete o[k]
          return o
        },
        () => ({}),
      ),
    ]
    conform(views[0][node])
    conform(views[1][node])
    conformScalar(views[2][node])
    conformScalar(views[3][node])
    conformScalar(views[4][node])
    views[4][node].connect({
      wantsOrder: false,
      origin: null,
      apply: (b: any) => assert.ok(!sameValue(b.scalar.prev, b.scalar.next), `${at}: reduce(add, remove, init) sent a change of an equal fold`),
    })
    // shape (1): after the first listeners, the take that turns listening
    // on (B5), with nothing in its window
    if (shape === 'empty') assert.strictEqual(w.b.take().kind, 'none')
    for (let t = 0; t < TAKES; t++) {
      at = `seed ${seed} (${shape}) take ${t}`
      pc.length = 0
      bc.length = 0
      writes(r, w)
      const first = t === 0 && shape !== 'empty'
      if (first && w.b.windowSize === 0) {
        const dk = KEYS.find((k) => !w.model.has(k))
        w.set(dk ?? KEYS[0], row(r))
      }
      const report = w.take()
      if (first) {
        assert.ok(report.kind === 'again' && report.items > 0, `${at}: the first take after bind is a read-again take with rows (it was ${report.kind}, ${report.items} items)`)
        hit.againFirst++
      } else if (shape === 'empty' && report.kind !== 'none') {
        // shape (1) is told in notices from its first take on
        assert.strictEqual(report.kind, 'notices', `${at}: shape (1) told a take as ${report.kind}`)
        hit.noticesEmpty++
      }
      if (report.kind === 'again') hit.againRows += report.items
      else if (report.again > 0) {
        hit.mixed++
        hit.mixedAgain += report.again
      }
      reads = check(w, at, pc, bc, views, report, reads)
    }
    for (const v of views) v.dispose()
    w.B.dispose()
    w.P.dispose()
  }
}

// Each run twice: the reference backing told one notice a row a take, its
// default and fero's kernel's way since its SURFACE 5.15, and told one
// notice a record, as fero's kernel told a take before, which data still
// folds (a shell that tells two of its takes as one tells a row twice,
// B2). The floors of the runs a notice a record are the ones these checks
// held before one notice a row came, and the runs give the same counts;
// one notice a row tells fewer notices with bit 3 or bit 5 (a row's
// records fold into one, and a row made and taken out in one take gets
// none), so its runs' floors for those two are about half of what they
// give, as every floor here is.
for (const notices of ['row', 'record'] as const) {
  const form = notices === 'row' ? 'one notice a row' : 'a notice a record'
  test(`C2: a backed source over the reference backing reads and tells as a plain source, told ${form} (${SEEDS} seeds x ${TAKES} takes)`, () => {
    c2(() => 0, notices)
    // the writes hit what they are for
    // (the seeds are fixed, so the counts are too: these are about half of
    // them, so a change to the writes that stops hitting a case fails here)
    const want = {
      add: 5000, sameWhole: 500, sameField: 1100, nothingRemoved: 1600, absentRemove: 1000, onPrimitive: 1600,
      twoOnOneRow: 3200, threeOnOneRow: 2200, toldSame: 3300, toldOut: notices === 'row' ? 1900 : 4200, againRows: 96,
    }
    for (const k of Object.keys(want) as (keyof typeof want)[])
      assert.ok(hit[k] >= want[k], `the writes hit ${k} only ${hit[k]} times (want ${want[k]}): ${JSON.stringify(hit)}`)
    // every seed of the second and third shapes began with a read-again take with rows
    assert.strictEqual(hit.againFirst, SEEDS - Math.floor(SEEDS / 3)) // seed % 3 is 1 or 2
    // and every take with rows of the first shape was told in notices
    assert.ok(hit.noticesEmpty >= (Math.floor(SEEDS / 3) * TAKES) / 2, `shape (1)'s takes told in notices: ${hit.noticesEmpty}`)
    assert.strictEqual(hit.mixed, 0, 'no overflow')
  })

  test(`C2 with overflow: some rows of every first, second or third take come as read-again items beside notices, told ${form} (${SEEDS} seeds x ${TAKES} takes)`, () => {
    c2((seed) => 1 + (seed % 3), notices)
    // the overflows came, with rows read again beside notices; the floors are
    // about half of what the fixed seeds give
    const want = { mixed: 2100, mixedAgain: 3400, oneSided: 400, add: 5000, twoOnOneRow: 3200, toldOut: notices === 'row' ? 1300 : 2900 }
    for (const k of Object.keys(want) as (keyof typeof want)[])
      assert.ok(hit[k] >= want[k], `the overflow run hit ${k} only ${hit[k]} times (want ${want[k]}): ${JSON.stringify(hit)}`)
  })
}

// ── by hand ─────────────────────────────────────────────────────────────────

test('C2 by hand: a field write on a primitive row, then its remove, is a whole-row update', () => {
  const b = new RefBacking({ rows: { n: 5, s: 'p' } })
  const B = backed(b)
  const seen: unknown[] = []
  B.sink({ apply: (bt: any) => seen.push(...bt.rows.map((d: any) => ({ op: d.op, key: d.key, row: d.row, prev: d.prev }))) })
  assert.strictEqual(b.take().kind, 'none') // after the first listener: it turns listening on (B5)
  b.write('n', ['a'], 1) // pathCopy makes the primitive row an object
  b.remove('n', ['a'])
  assert.strictEqual(b.take().kind, 'notices') // two notices of one row, merged
  assert.deepStrictEqual(seen, [{ op: 'update', key: 'n', row: {}, prev: 5 }])
  assert.deepStrictEqual(B.n[value], {})
  B.dispose()
})

test('C2 by hand: a read after a take shows the take; a read between takes does not show the open window', () => {
  const b = new RefBacking()
  const B = backed(b)
  B.sink({ apply: () => {} }) // a listener: the takes are told, the first read again (B5)
  b.set('a', { v: 1 })
  assert.strictEqual(B.a[value], undefined)
  assert.strictEqual(b.take().kind, 'again')
  assert.deepStrictEqual(B.a[value], { v: 1 })
  b.write('a', ['v'], 2)
  b.set('c', 3)
  assert.deepStrictEqual(B[value], { a: { v: 1 } })
  assert.strictEqual(versionOf(B, 'c'), undefined)
  assert.strictEqual(b.take().kind, 'notices')
  assert.deepStrictEqual(B[value], { a: { v: 2 }, c: 3 })
  B.dispose()
})

test('C2 by hand: a change record\'s row read after end() throws; a public sink keeps the rows made for it', () => {
  // Inside, a node's consumers get the change records themselves, made on
  // read and dead once their take ends. A public sink goes through the
  // node's translator (BACKING.md section 5, item 1), which makes the rows
  // as it passes them out: they stay readable, and frozen, after the take.
  const b = new RefBacking({ rows: { a: { v: 1 }, b: { v: 5, w: [1] } } })
  const B = backed(b)
  const inner: any[] = []
  B[node].connect({ wantsOrder: false, origin: null, apply: (bt: any) => inner.push(...bt.rows) })
  const kept: any[] = []
  B.sink({ apply: (bt: any) => kept.push(...bt.rows) })
  assert.strictEqual(b.take().kind, 'none') // after the first listener: it turns listening on (B5)
  // one take with an update, an add and a remove; nothing reads a row or a
  // row before while the commit runs but the consumers
  b.write('a', ['v'], 2)
  b.set('c', { v: 3, w: [2] })
  b.remove('b')
  assert.strictEqual(b.take().kind, 'notices')
  assert.strictEqual(inner.length, 3)
  for (const d of inner) {
    if (d.op !== 'remove') assert.throws(() => d.row, /after its take ended/)
    if (d.op !== 'add') assert.throws(() => d.prev, /after its take ended/)
  }
  // read after the take: equal to the change, readable, and frozen deep
  const byKey = Object.fromEntries(kept.map((d) => [d.key, d]))
  assert.deepStrictEqual(byKey, {
    a: { op: 'update', key: 'a', row: { v: 2 }, prev: { v: 1 }, path: [] },
    c: { op: 'add', key: 'c', row: { v: 3, w: [2] } },
    b: { op: 'remove', key: 'b', prev: { v: 5, w: [1] } },
  })
  for (const v of [byKey.a.row, byKey.a.prev, byKey.c.row, byKey.b.prev]) assert.ok(deeplyFrozen(v), JSON.stringify(v))
  B.dispose()
})

test('C2 by hand: a write verb on a backed source throws', () => {
  const b = new RefBacking({ rows: { a: { v: 1 } } })
  const B = backed(b)
  assert.throws(() => B.set('a', 1), /set\(\) on a backed source/)
  assert.throws(() => B.a.v.update(2), /update\(\) on a backed source/)
  assert.throws(() => B.get('a').remove(), /remove\(\) on a backed source/)
  assert.deepStrictEqual(B.a[value], { v: 1 })
  B.dispose()
})
