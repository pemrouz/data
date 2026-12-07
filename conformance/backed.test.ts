// conformance/backed.test.ts — C2 (BACKING.md section 9, step 1): a backed
// source over the reference backing (conformance/backing-ref.ts) reads and
// tells the same as a plain $() source given the same writes with the same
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
// conform()) must match the plain source's reads.
//
// Where the two may differ, and why (data's laws, BACKING.md section 4 and
// SCHEDULE clauses 8 and 10):
// - A backed update is whole-row (path []): a notice does not say which
//   field changed. So the plain source's update path is not compared.
// - A plain source drops an update whose field went back to what it was
//   (same path, leaf-equal); a backed source only knows that the row's
//   bytes changed and came back, and sends a whole-row update whose row
//   and row before are equal in content. And a plain source still sends an
//   update for a remove then add of an equal primitive (a data 4 quirk),
//   where a backed source sends nothing. So when only ONE side has an
//   update for a key, and its row and row before are equal in content, it
//   is not a difference. "Equal in content" is at the deep-write layer
//   (clause 10): key order aside, and a field holding undefined the same
//   as no field, as the plain source's same-path merge sees it.
// - A plain source can miss a real change: a field write that makes an
//   object on its way (n in n.y), then a write of undefined at the same
//   path, merge to no delta, though the row now holds the made object. Its
//   own sinks then disagree with its own reads. Where that is so, the
//   backed source's update must be the row the plain source reads (counted
//   as plainMissed). Anything else is a difference.
// - A field write or field remove on a PRIMITIVE row is not made here: a
//   plain source drops a real change there too (a field write then its
//   remove, in one batch, turns the row 5 into {} with no delta). The
//   backed source's answer, a whole-row update, is checked by hand below.
//
// The writes are made to hit the cases the merge rules care about: adds,
// whole sets of an equal primitive (bit 3), field writes of the same leaf,
// field removes of nothing, two or three records on one row in a take
// (add then remove, remove then add, update then remove, ...), and removes
// of rows that are not there.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, backed, batch, node, value, versionOf } from '../api/index.ts'
import { leafAt, pathCopy, pathDelete } from '../kernel/node.ts'
import type { Path } from '../contract/delta.ts'
import type { RowBacking, RowNumber, RowRead, Teller } from '../seam/backing.ts'
import { SAME, OUT } from '../seam/backing.ts'
import { RefBacking } from './backing-ref.ts'
import { conform, conformScalar } from './harness.ts'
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

// What the writes hit, counted as they are made (and the flags the backing
// told, counted by Counting below).
const hit = {
  add: 0, sameWhole: 0, sameField: 0, nothingRemoved: 0, absentRemove: 0,
  twoOnOneRow: 0, threeOnOneRow: 0, toldSame: 0, toldOut: 0, contentEqual: 0, plainMissed: 0,
}

// The reference backing, with the Teller it is bound to wrapped to count the
// flags it tells. Every call goes through unchanged.
class Counting implements RowBacking {
  readonly ref: RefBacking
  constructor(ref: RefBacking) {
    this.ref = ref
  }
  bind(t: Teller): void {
    this.ref.bind({
      begin: (bytes) => t.begin(bytes),
      notice: (flags, num, ver, at, len, pat, plen) => {
        if (flags & SAME) hit.toldSame++
        if (flags & OUT) hit.toldOut++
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

class World {
  readonly b: RefBacking
  readonly B: any // the backed handle
  readonly P: any // the plain handle
  readonly model = new Map<string, unknown>() // the rows as the writes so far leave them
  readonly pending: Write[] = []
  readonly told = new Map<string, unknown>() // the rows as the plain source's sink was told them
  ver = 1
  constructor(seed: number) {
    this.b = new RefBacking({ numbering: seed % 2 === 0 ? 'arrival' : { seed } })
    this.B = backed(new Counting(this.b))
    this.b.take() // the take that turns listening on (B5): nothing in its window
    this.P = $({})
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
    if (isPrimitive(this.model.get(key))) return // see "a field write on a primitive row" below
    const ver = this.ver++
    this.b.write(key, path, v, ver)
    this.pending.push({ kind: 'field', key, path, v, ver })
    if (Object.is(leafAt(this.model.get(key), path), v)) hit.sameField++ // left as it was
    else this.model.set(key, pathCopy(this.model.get(key), path, v))
  }
  remove(key: string, path?: Path): void {
    if (path !== undefined && this.model.has(key) && isPrimitive(this.model.get(key))) return
    const ver = this.ver++
    this.b.remove(key, path, ver)
    this.pending.push({ kind: 'remove', key, path, ver })
    if (!this.model.has(key)) hit.absentRemove++
    else if (path === undefined) this.model.delete(key)
    else {
      const next = pathDelete(this.model.get(key), path)
      if (next !== null) this.model.set(key, next)
      else hit.nothingRemoved++
    }
  }
  // The plain side's batch, then the backing's take.
  take(): void {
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
    this.b.take()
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
    switch (r.int(14)) {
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

const contentEqualUpdate = (s: Seen): boolean => s.op === 'update' && sameAtLaw(s.row, s.prev)

// missed(k, bs): did the plain source miss a change at k that the backed
// source told as bs? (See "the plain source's own sinks" below.)
function sameCommit(p: Seen[], b: Seen[], where: string, missed: (k: string, bs: Seen) => boolean): void {
  const pm = new Map(p.map((s) => [s.key, s]))
  const bm = new Map(b.map((s) => [s.key, s]))
  assert.strictEqual(pm.size, p.length, `${where}: the plain commit has a key twice`)
  assert.strictEqual(bm.size, b.length, `${where}: the backed commit has a key twice`)
  for (const k of new Set([...pm.keys(), ...bm.keys()])) {
    const ps = pm.get(k)
    const bs = bm.get(k)
    if (ps === undefined || bs === undefined) {
      const one = (ps ?? bs) as Seen
      if (bs !== undefined && missed(k, bs)) continue
      assert.ok(
        contentEqualUpdate(one),
        `${where}: key ${JSON.stringify(k)}: only the ${ps ? 'plain' : 'backed'} side has ${show(one)}`,
      )
      continue
    }
    const ok = ps.op === bs.op && sameValue(ps.row, bs.row) && sameValue(ps.prev, bs.prev)
    assert.ok(ok, `${where}: key ${JSON.stringify(k)}: plain ${show(ps)} but backed ${show(bs)}`)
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

function check(w: World, where: string, pc: Seen[][], bc: Seen[][], views: any[]): void {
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
  sameRows(entries(P[value]), entries(bAll), `${where}: [value]`)
  const each = new Map<string, unknown>()
  B.each((k: string, r: unknown) => {
    assert.ok(!each.has(k), `${where}: each() visited ${JSON.stringify(k)} twice`)
    each.set(k, r)
  })
  sameRows(entries(P[value]), each, `${where}: each()`)
  assert.strictEqual(B.rowCount(), P.rowCount(), `${where}: rowCount()`)
  // the take's deltas
  assert.ok(pc.length <= 1 && bc.length <= 1, `${where}: a take made more than one commit`)
  for (const d of pc[0] ?? []) {
    if (d.op === 'remove') w.told.delete(d.key)
    else w.told.set(d.key, d.row)
  }
  // The plain source's own sinks: when what they were told of a row is not
  // what the plain source reads, it missed a change (a data 4 quirk: a field
  // write that makes the row's intermediate object, then a write of
  // undefined at the same path, merge to no delta, though the row now holds
  // the made object). Then the backed source's update must be the row as
  // read, and nothing else may differ.
  const missed = (k: string, bs: Seen): boolean => {
    const read = P.get(k)[value]
    if (sameValue(w.told.get(k), read) || bs.op !== 'update' || !sameValue(bs.row, read)) return false
    hit.plainMissed++
    w.told.set(k, read)
    return true
  }
  sameCommit(pc[0] ?? [], bc[0] ?? [], where, missed)
  // operator views over the backed source, against the plain source's reads
  // (not its views: they hold what its sinks were told, see above)
  const rows = entries(P[value])
  const [filtered, keys, length] = views
  sameRows(new Map([...rows].filter(([, r]) => numericA(r))), entries(filtered[value]), `${where}: filter`)
  sameRows(new Map([...rows.keys()].map((k) => [k, k])), entries(keys[value]), `${where}: keys`)
  assert.strictEqual(length[value], rows.size, `${where}: length`)
}

const numericA = (r: any): boolean => r !== null && typeof r === 'object' && typeof r.a === 'number' && r.a > 0

test(`C2: a backed source over the reference backing reads and tells as a plain source (${SEEDS} seeds x ${TAKES} takes)`, () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = new Rand(seed * 0x9e3779b1)
    const w = new World(seed)
    let at = ''
    const where = (): string => at
    const pc = watch(w.P, false, where)
    const bc = watch(w.B, true, where)
    conform(w.B[node])
    const views = [w.B.filter(numericA), w.B.keys(), w.B.length()]
    conform(views[0][node])
    conform(views[1][node])
    conformScalar(views[2][node])
    for (let t = 0; t < TAKES; t++) {
      at = `seed ${seed} take ${t}`
      pc.length = 0
      bc.length = 0
      writes(r, w)
      w.take()
      check(w, at, pc, bc, views)
      for (const s of bc[0] ?? []) if (contentEqualUpdate(s)) hit.contentEqual++
    }
    for (const v of views) v.dispose()
    w.B.dispose()
    w.P.dispose()
  }
  // the writes hit what they are for
  // (the seeds are fixed, so the counts are too: these are about half of
  // them, so a change to the writes that stops hitting a case fails here)
  const want = {
    add: 5000, sameWhole: 1000, sameField: 900, nothingRemoved: 1300, absentRemove: 1100,
    twoOnOneRow: 2500, threeOnOneRow: 1500, toldSame: 3000, toldOut: 4000, contentEqual: 8,
  }
  for (const k of Object.keys(want) as (keyof typeof want)[])
    assert.ok(hit[k] >= want[k], `the writes hit ${k} only ${hit[k]} times (want ${want[k]}): ${JSON.stringify(hit)}`)
})

// ── by hand ─────────────────────────────────────────────────────────────────

test('C2 by hand: a field write on a primitive row, then its remove, is a whole-row update', () => {
  const b = new RefBacking({ rows: { n: 5, s: 'p' } })
  const B = backed(b)
  b.take()
  const seen: unknown[] = []
  B.sink({ apply: (bt: any) => seen.push(...bt.rows.map((d: any) => ({ op: d.op, key: d.key, row: d.row, prev: d.prev }))) })
  b.write('n', ['a'], 1) // pathCopy makes the primitive row an object
  b.remove('n', ['a'])
  b.take()
  assert.deepStrictEqual(seen, [{ op: 'update', key: 'n', row: {}, prev: 5 }])
  assert.deepStrictEqual(B.n[value], {})
  B.dispose()
})

test('C2 by hand: a read after a take shows the take; a read between takes does not show the open window', () => {
  const b = new RefBacking()
  const B = backed(b)
  b.set('a', { v: 1 })
  assert.strictEqual(B.a[value], undefined)
  b.take()
  assert.deepStrictEqual(B.a[value], { v: 1 })
  b.write('a', ['v'], 2)
  b.set('c', 3)
  assert.deepStrictEqual(B[value], { a: { v: 1 } })
  assert.strictEqual(versionOf(B, 'c'), undefined)
  b.take()
  assert.deepStrictEqual(B[value], { a: { v: 2 }, c: 3 })
  B.dispose()
})

test('C2 by hand: a change record\'s row read after end() throws', () => {
  const b = new RefBacking({ rows: { a: { v: 1 } } })
  const B = backed(b)
  b.take()
  const kept: any[] = []
  B.sink({ apply: (bt: any) => kept.push(...bt.rows) })
  b.write('a', ['v'], 2)
  b.take()
  assert.strictEqual(kept.length, 1)
  assert.throws(() => kept[0].row, /after its take ended/)
  assert.throws(() => kept[0].prev, /after its take ended/)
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
