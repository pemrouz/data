// M3 API tests, on the lens since data 5's switch (D2, B6): chaining,
// property steps, names that are keys until they are called, writes as
// verbs at a path, connect arities, deterministic dedup (one view, a new
// lens each call), and the traps that v2's callable/thenable proxy carried
// (killed here by design).

import { test } from 'node:test'
import assert from 'node:assert'
import { $, value, node, batch, lane, ingest, HOT, versionOf, runtime, Runtime, backed, rowOf, handleFor } from './index.ts'
import { conform, conformScalar } from '../conformance/harness.ts'
import { RefBacking } from '../conformance/backing-ref.ts'
import { deeplyFrozen } from '../conformance/value-kit.ts'
import type { Teller } from '../seam/backing.ts'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { scope, runInScope, onCleanup } from '../kernel/scope.ts'
import { into, heard } from '../conformance/model/records.ts'

const same = assert.deepStrictEqual
const ok = assert.ok

type Row = { region: string; val: number; nested?: { deep: number } }
const rows = (): Record<string, Row> => ({
  a: { region: 'north', val: 10 },
  b: { region: 'south', val: 20 },
  c: { region: 'north', val: 30 },
})

test('$ + chaining: filter → za window → snapshot, conformant', () => {
  const d = $(rows())
  conform(d[node])
  const north = d.filter((r: Row) => r.region === 'north')
  conform(north[node])
  const top = north.za('val', 2)
  // ordered views materialize as ARRAYS in rank order (the v2 sort shape)
  same(top[value], [{ region: 'north', val: 30 }, { region: 'north', val: 10 }])
  d.at('b').at('region').set('north')
  d.at('b').at('val').set(99)
  same(top[value].length, 2)
  same(top[value][0].val, 99) // b entered and ranks first
})

test('child sugar: read via properties, write via methods only', () => {
  const d = $(rows())
  same(d.a[value], { region: 'north', val: 10 })
  same(d.a.val[value], 10)
  d.a.val.set(11)
  same(d.a.val[value], 11)
  d.a.at('val').set(12)
  same(d.a.val[value], 12)
  assert.throws(() => {
    d.a.val = 13 // assignment is not a write
  }, /assignment \(\.val = v\) is not a write — write with set\(v\) at the path: \.at\("val"\)\.set\(v\)/)
  assert.throws(() => {
    delete d.a // nor delete
  }, /delete is not/)
  d.a.remove()
  same(d.a[value], undefined)
})

test('nested writes compose; scalar aggregates read via [value]', () => {
  const d = $({ x: { region: 'north', val: 1, nested: { deep: 1 } } } as Record<string, Row>)
  d.x.nested.deep.set(7)
  same(d.x.nested.deep[value], 7)
  const s = d.sum('val')
  same(s[value], 1)
  d.x.val.set(5)
  same(s[value], 5)
})

test('reserved names are operators; get() is the total escape hatch', () => {
  const d = $({ filter: { region: 'north', val: 1 }, plain: { region: 'south', val: 2 } } as Record<string, Row>)
  // .filter is the OPERATOR (reserved), not the row named "filter"
  const f = d.filter((r: Row) => r.val > 0)
  same(typeof f.snapshot, 'function')
  // the row named "filter" is reachable via get()
  same(d.at('filter')[value], { region: 'north', val: 1 })
  d.at('filter').at('val').set(42)
  same(d.at('filter').val[value], 42)
})

test('NOT thenable: a key named "then" is data; await does not snapshot', async () => {
  const d = $({ then: { region: 'north', val: 1 } } as Record<string, Row>)
  same(d.at('then')[value], { region: 'north', val: 1 })
  // the handle has no callable .then → await resolves to the handle itself
  const awaited = await Promise.resolve(d)
  same(awaited[node] !== undefined, true)
})

test('connect arities: array sink (v2 records), records handed to a function, (obj, prop); (anchor, fn) throws', () => {
  const d = $(rows())
  const recs: any[] = []
  const h = d.connect(recs)
  same(recs[0].type, 'update')
  d.a.val.set(99)
  same(recs[1], { type: 'update', key: ['a', 'val'], value: 99 })
  h.disconnect()
  d.a.val.set(100)
  same(recs.length, 2) // disposed — synchronous detach

  const seen: any[] = []
  d.connect(into((r: any) => seen.push(r)))
  d.b.val.set(50)
  same(seen.length, 2) // initial snapshot record + the update

  const mirror: any = {}
  d.sum('val').connect(mirror, 'total')
  same(mirror.total, 100 + 50 + 30) // the post-dispose write still applied — dispose detaches the sink, not the data

  assert.throws(() => d.connect({}, () => {}), /connect\(anchor, fn\) is gone from the lens/)
})

test('dedup: value-identity args return the SAME view; closures never dedup', () => {
  const d = $(rows())
  const a = d.sum('val')
  const b = d.sum('val')
  assert.strictEqual(a[node], b[node]) // deterministic — never a GC coincidence (a lens each call, one view)
  const f1 = d.filter((r: Row) => r.val > 0)
  const f2 = d.filter((r: Row) => r.val > 0)
  assert.notStrictEqual(f1[node], f2[node]) // opaque closures: independent by design
  const g1 = d.gt('val', 15)
  const g2 = d.gt('val', 15)
  assert.strictEqual(g1[node], g2[node])
})

test('dedup: a DISPOSED cached view is evicted, not handed back', () => {
  // The pivot-v3 footgun: dispose a deduped aggregate, re-request it, and the
  // cache used to return the detached node — frozen at its pre-dispose value
  // forever. A cache hit whose node is disposed must mint fresh instead.
  const d = $({ a: { name: 'a', val: 1 } } as Record<string, { name: string; val: number }>)
  const s1 = d.sum('val')
  same(s1[value], 1)
  s1.dispose()
  const s2 = d.sum('val')
  assert.notStrictEqual(s2[node], s1[node]) // fresh view, not the disposed one
  d.at('b').set({ name: 'b', val: 2 })
  same(s2[value], 3) // and it is LIVE
  assert.strictEqual(d.sum('val')[node], s2[node]) // the fresh one dedups from here on
})

test('mirror repoint at a TALLER view re-heights descendants (no stale double-path settle)', () => {
  // library-v3 PROBE A (STATUS gap 5): a mirror over the source (h1) with a
  // downstream intersect built pre-repoint (h2) is repointed at a
  // filter→union chain (h2), bumping the mirror to h3. Without descendant
  // re-heighting the intersect keeps h2, settles BEFORE the mirror on the
  // next source write (one write reaches it along two paths), reads the
  // mirror's stale materialized view (same row reference → Object.is
  // suppresses the update), and the mirror's late batch lingers unfolded
  // until the next re-settling commit. reheight() pushes the growth through
  // descendants so the intersect follows the mirror in the agenda.
  const d = $({ a: { g: 'x', v: 1 }, b: { g: 'y', v: 2 } } as Record<string, { g: string; v: number }>)
  const fx = d.filter((r: { g: string }) => r.g === 'x')
  const fy = d.filter((r: { g: string }) => r.g === 'y')
  const u = fx.union(fy)
  const m = d.mirror() // h1, over the source
  const x = m.intersect(d) // h2, built BEFORE the repoint
  m.set(u) // u is h2 → mirror h3 → x must be re-heighted past it
  same((x[value] as any).a.v, 1)
  d.at('a').at('v').set(9) // ONE write, two paths into x
  same((x[value] as any).a.v, 9) // pre-fix: stale 1 until a later re-settling commit
})

test('array sources: minted keys via sugar, insert/patch, iteration', () => {
  const d = $([10, 20, 30] as unknown as object)
  same(d[value], [10, 20, 30])
  same(d.at(1)[value], 20)
  const k = d.insert(15, 1)
  same(k, 3)
  same(d[value], [10, 15, 20, 30])
  same([...d.get()], [10, 15, 20, 30]) // its value is an array
  assert.throws(() => [...d], /not iterable/) // a lens is an address, not its rows (L2)
  // NATIVE SEMANTICS: patch/sugar/get address KEYS, not positions — key 3 is
  // the row minted by the insert (at position 1). Positional addressing is a
  // lens/compat concern (v2 profile, DOM sink), not the native surface.
  d.patch([[0, 11], [1, 21]])
  same(d[value], [11, 15, 21, 30])
  same(d.at(3)[value], 15)
})

test('batch(): one commit; effects once; read-your-writes inside', () => {
  const d = $(rows())
  let events = 0
  d.connect(into(() => events++))
  events = 0 // discard the initial snapshot record
  batch(() => {
    d.a.val.set(1)
    d.b.val.set(2)
    same(d.a.val[value], 1) // read-your-writes mid-batch
  })
  same(events, 2) // one commit → the record sink saw 2 row records
})

test('operator-view children are read-only projections', () => {
  const d = $(rows())
  const north = d.filter((r: Row) => r.region === 'north')
  same(north.a[value], { region: 'north', val: 10 })
  assert.throws(() => north.a.set({ region: 'x', val: 0 }), /derived projection/)
})

test('crossfilter chain through the API reads naturally', () => {
  const d = $(rows())
  const count = d.between('val', [15, 100]).length()
  same(count[value], 2)
  d.at('a').at('val').set(50)
  same(count[value], 3)
})

test('v2-idiom fail-fasts: flat patch and $(lens) throw with migration hints', () => {
  const d = $(rows())
  // v2's flat patch form: strings are iterable, so pre-fix a string element
  // destructured char-wise and could COMMIT a garbage row before any throw.
  const snap = structuredClone(d[value])
  assert.throws(() => d.patch(['a', { region: 'x', val: 1 } as any] as any), /TUPLE pairs/)
  assert.throws(() => d.patch([['a', { region: 'x', val: 1 }], 'b' as any] as any), /TUPLE pairs/)
  same(d[value], snap) // fail-FAST: nothing partially applied
  // $(handle) minted a proxy-row source pre-fix (frozen membership, leaking
  // reads); $(lens) would make an empty one (a lens has no keys of its own)
  assert.throws(() => $(d), /data: \$\(lens\) would copy through the live lens — use lens\.mirror\(\)/)
})

test('scalar connect(): aggregates support the v2 change-stream capture forms', () => {
  // v2's documented testing pattern — capture an aggregate's changes with
  // connect([]). Pre-fix, V2RecordSink's constructor called snapshot() on the
  // scalar node and threw "read value(), not snapshot()".
  const d = $(rows())
  const s = d.sum('val')
  const recs: any[] = []
  const h = s.connect(recs)
  same(recs, [{ type: 'update', key: [], value: 60 }]) // initial whole-value record
  d.a.val.set(50)
  same(recs[1], { type: 'update', key: [], value: 100 })
  h.disconnect()
  d.b.val.set(0)
  same(recs.length, 2) // detached

  const seen: any[] = []
  d.length().connect(into((r: any) => seen.push(r)))
  d.at('e').set({ region: 'east', val: 5 })
  same(seen.map((r) => r.value), [3, 4]) // initial + the insert's delta
})

test('REVIEW FIX (flip phase 2): nested child reads on an OPERATOR VIEW extend the path — counts.get(k).get("value") reads the bucket count', () => {
  const d = $({ a: { tenor: '5Y', pnl: 10 }, b: { tenor: '5Y', pnl: -3 }, c: { tenor: '1Y', pnl: 7 } })
  const counts = d.length((r: any) => r.tenor)
  // one level: the { value: N } wrapper
  same(counts.at('5Y')[value], { value: 2 })
  // two levels: the count itself — pre-fix childState dropped the parent
  // segment (path became ['value']) and this SILENTLY read undefined
  same(counts.at('5Y').at('value')[value], 2)
  // and it tracks: a rebucketing write moves both reads
  d.at('c').at('tenor').set('5Y')
  same(counts.at('5Y').at('value')[value], 3)
})

test('nested-field remove (clause 10a/b): d.get(k).get(f).remove() deletes the property; absent targets no-op', () => {
  const d = $({ r: { a: { b: 1, c: 2 }, keep: 9 } } as any)
  d.at('r').at('a').at('b').remove()
  same(d.at('r')[value], { a: { c: 2 }, keep: 9 }) // property GONE
  ok(!Object.hasOwn((d.at('r') as any)[value].a, 'b'))
  d.at('r').at('a').at('b').remove() // redelivery — idempotent no-op
  d.at('r').at('ghost').at('x').remove() // absent ancestor — no-op
  same(d.at('r')[value], { a: { c: 2 }, keep: 9 })
})

// ── W2: origin-capable, clone-free public subscription ───────────────────────

test('W2 connect opts: clone:false delivers BY REFERENCE; initial:false skips the opening snapshot', () => {
  const d = $({} as any)
  const rowIn = { n: 1, nested: { deep: true } }

  const cloned: any[] = []
  d.connect(cloned) // default: v2 parity — opening snapshot + cloned values
  const byRef: any[] = []
  d.connect(byRef, { clone: false, initial: false })

  same(cloned.length, 1) // the v2 opening whole-value record
  same(byRef.length, 0) // initial:false — no opening record

  d.at('a').set(rowIn)
  same(byRef.length, 1)
  ok(byRef[0].value === rowIn) // IDENTITY — zero clones on the by-ref surface
  ok(cloned[1].value !== rowIn) // v2 parity still clones
  same(cloned[1].value, rowIn)
})

test('W2 connect opts: origin suppresses the subscriber\'s own echoes on the public record surface', () => {
  const d = $({} as any)
  const mine = Symbol('peer-A')
  const asMine: any[] = []
  const asOther: any[] = []
  d.connect(asMine, { origin: mine, initial: false })
  d.connect(asOther, { initial: false })

  d.ingest([{ t: 'add', k: 'a', v: { n: 1 } }], { origin: mine })
  same(asMine.length, 0) // own echo suppressed — no cell/value matching needed
  same(asOther.length, 1)

  d.at('b').set({ n: 2 }) // a local user write — not ours, must arrive
  same(asMine.length, 1)
})

test('W2 sink(): native CommitBatch by reference, optional init, origin, sync dispose', () => {
  const d = $({ a: { n: 1 } } as any)
  const mine = Symbol('peer-A')
  let initSnap: Map<any, any> | null = null
  const batches: any[] = []
  const h = d.sink({
    origin: mine,
    init: (snap: Map<any, any>) => (initSnap = snap),
    apply: (b: any) => batches.push(b),
  })

  same(initSnap!.size, 1) // clause 7: snapshot at attach
  const row = { n: 2 }
  d.at('b').set(row)
  same(batches.length, 1)
  ok(batches[0].rows[0].row === row) // the delta's row IS the written reference

  d.ingest([{ t: 'add', k: 'c', v: { n: 3 } }], { origin: mine })
  same(batches.length, 1) // own origin suppressed

  h.dispose() // synchronous detach
  d.at('d').set({ n: 4 })
  same(batches.length, 1)

  assert.throws(() => d.sink({} as any), /sink\(\) takes/)
  assert.throws(() => (d.sum('n') as any).sink({ apply: () => {} }), /scalar/)
})

test('W11: promote() pre-pays adoption — idempotent, state/emission identical, spike off the write path', () => {
  const big: Record<string, any> = {}
  for (let i = 0; i < 5000; i++) big['k' + i] = { n: i }
  const d = $(big)
  d.promote() // seed-then-serve: pay the bookkeeping at boot
  d.promote() // idempotent
  const recs: any[] = []
  d.connect(recs, { initial: false })
  const t0 = performance.now()
  d.at('k100').remove() // the first structural write — no promote spike left to pay
  const dt = performance.now() - t0
  same(recs.length, 1)
  same(recs[0].type, 'remove')
  same(d.rowCount ? undefined : undefined, undefined) // (rowCount lands with W9)
  same((d as any)[value]['k100'], undefined)
  ok(dt < 50, `structural write after promote took ${dt}ms`) // loose tripwire, not the <5ms gate
  // array-born: promote materializes keys + order
  const a = $([{ v: 1 }, { v: 2 }])
  a.promote()
  a.at('0').remove()
  same((a as any)[value].length, 1)
})

test('W9: each()/rowCount() — no-copy reads on root views; guarded elsewhere', () => {
  const d = $({ a: { n: 1 }, b: { n: 2 } } as any)
  const seen: any[] = []
  d.each((k: any, row: any) => seen.push([k, row.n]))
  same(seen, [['a', 1], ['b', 2]])
  same(d.rowCount(), 2)
  const f = d.filter((r: any) => r.n > 1)
  same(f.rowCount(), 1)
  assert.throws(() => d.at('a').each(() => {}), /each\(\) applies to a view's root lens, not a path below it/)
  assert.throws(() => (d.sum('n') as any).each(() => {}), /collection views/)
})

test('W9: snapshot({freeze:true}) — deep-frozen safe hand-out; writers unaffected', () => {
  'use strict'
  const d = $({ a: { n: 1, nested: { deep: 1 } } } as any)
  const safe: any = d.snapshot({ freeze: true })
  ok(Object.isFrozen(safe))
  ok(Object.isFrozen(safe.a))
  ok(Object.isFrozen(safe.a.nested))
  assert.throws(() => {
    safe.a.nested.deep = 999
  }, TypeError) // deep mutation is LOUD, not silent store corruption
  same((d as any)[value].a.nested.deep, 1)
  d.at('a').at('n').set(2) // path-copy writes mint fresh objects — unaffected
  same((d as any)[value].a.n, 2)
  const plain: any = d.snapshot()
  ok(!Object.isFrozen(plain)) // the default container stays plain
})

// ── W14: per-path connect ────────────────────────────────────────────────────

test('W14: depth-1 connect — partition-scoped records, relative keys, other rows invisible', () => {
  const d = $({ p1: { a: 1, deep: { x: 1 } }, p2: { b: 2 } } as any)
  const recs: any[] = []
  const h = d.at('p1').connect(recs)
  same(recs, [{ type: 'update', key: [], value: { a: 1, deep: { x: 1 } } }]) // initial, subtree-rooted

  d.at('p2').at('b').set(3) // a SIBLING partition — invisible
  same(recs.length, 1)
  d.at('p1').at('a').set(5) // field edit → relative key ['a']
  same(recs[1], { type: 'update', key: ['a'], value: 5 })
  d.at('p1').at('deep').at('x').remove() // nested delete → relative remove
  same(recs[2], { type: 'remove', key: ['deep', 'x'], value: 1 })
  d.at('p1').set({ a: 9 }) // whole-row replace from ABOVE → subtree root update
  same(recs[3], { type: 'update', key: [], value: { a: 9 } })
  d.at('p1').remove() // row removal → root remove with prev
  same(recs[4], { type: 'remove', key: [], value: { a: 9 } })
  h.disconnect()
  d.at('p1').set({ back: 1 })
  same(recs.length, 5) // disposed — silent
})

test('W14: deep-scalar mode — leaf-scoped subscription sees only its leaf; opts respected', () => {
  const d = $({ cfg: { limits: { rate: 10, burst: 5 } } } as any)
  const mine = Symbol('me')
  const leaf: any[] = []
  d.at('cfg').at('limits').at('rate').connect(into((r: any) => leaf.push(r)), { initial: false, origin: mine })

  d.at('cfg').at('limits').at('burst').set(6) // sibling leaf — invisible
  same(leaf.length, 0)
  d.at('cfg').at('limits').at('rate').set(20) // our leaf
  same(leaf[0], { type: 'update', key: [], value: 20 })
  d.at('cfg').set({ limits: { rate: 30 } }) // ancestor replace → leaf diff
  same(leaf[1], { type: 'update', key: [], value: 30 })
  d.at('cfg').set({ limits: {} }) // leaf vanished via ancestor → remove
  same(leaf[2], { type: 'remove', key: [], value: 30 })
  d.ingest([{ t: 'update', k: 'cfg', path: ['limits', 'rate'], v: 99 }], { origin: mine })
  same(leaf.length, 3) // own origin suppressed on the scoped subscription too

  // connect(obj, prop) mirrors the leaf
  const box: any = {}
  d.at('cfg').at('limits').at('rate').connect(box, 'rate')
  same(box.rate, 99)
  d.at('cfg').at('limits').at('rate').set(100)
  same(box.rate, 100)
})

test('data 5: versions through the public entry — lane(handle)(records, versions) and versionOf(handle, key)', () => {
  const d = $(rows())
  conform(d[node])
  const apply = lane(d)
  same(apply([{ type: HOT.update, key: ['a', 'val'], value: 11 }, { type: HOT.insert, key: ['z'], value: { region: 'x', val: 1 } }], [5, 6]), {
    applied: 2,
    rejected: 0,
  })
  same([versionOf(d, 'a'), versionOf(d, 'z'), versionOf(d, 'b')], [5, 6, undefined])
  // The version is not a field: the handle reads the row exactly as before.
  same(d.at('a')[value], { region: 'north', val: 11 })
  ok(d.at('a')[value] === d.at('a')[value])
  same(d[value].a, { region: 'north', val: 11 })
  // Handle writes name no version: a change clears it, as on the kernel write.
  d.at('a').at('val').set(12)
  same(versionOf(d, 'a'), undefined)
})

test('data 5: versionOf refuses a lens at a path, naming what to pass (as rowOf refuses one), on a plain and on a backed source', () => {
  // A path lens's node is its source's (as a child handle's was): before the
  // fix versionOf(d.get('a'), 'z') answered for the source's row z, whatever
  // the child's path.
  const said = (k: string) =>
    (e: Error): boolean =>
      e.message ===
      `data: versionOf() reads the version of a source's row, not of a path below it — pass the source's root lens and the row's key (versionOf(d, "${k}"), not versionOf(d.at("${k}"), key))`
  const d = $(rows())
  lane(d)([{ type: HOT.insert, key: ['z'], value: { region: 'x', val: 1 } }], [6])
  same(versionOf(d, 'z'), 6)
  assert.throws(() => versionOf(d.at('a'), 'z'), said('a'))
  assert.throws(() => versionOf(d.at('a').at('region'), 'z'), said('a'))
  same(versionOf(d[node], 'z'), 6) // a raw SourceNode, as before
  const ref = new RefBacking({ rows: { a: { v: 1 }, z: { v: 2 } } })
  const h = backed(ref)
  ref.take()
  same(typeof versionOf(h, 'z'), 'number')
  assert.throws(() => versionOf(h.at('a'), 'z'), said('a'))
  // a view is refused as before
  assert.throws(() => versionOf(d.filter(() => true), 'z'), /versionOf\(\) target must be a source/)
})

test('data 5: $(value, { runtime, name }) commits only on that runtime; lane() and ingest() on it too; batch() stays on the default', () => {
  const rt = new Runtime()
  const d = $({ a: { val: 1 }, b: { val: 2 } }, { runtime: rt, name: 'client-1' })
  const plain = $({ a: { val: 1 } })
  assert.strictEqual(d[node].runtime, rt)
  assert.strictEqual(d[node].opName, 'client-1')
  assert.notStrictEqual(rt, runtime())
  assert.strictEqual(plain[node].runtime, runtime())
  assert.strictEqual($({}, { name: 'named' })[node].runtime, runtime()) // a name alone: the default runtime
  assert.strictEqual($({}, {})[node].opName, 'source')
  // each commit lands on the source's own runtime, and only there
  const seen: string[] = []
  rt.onCommit(() => seen.push('rt'))
  const off = runtime().onCommit(() => seen.push('default'))
  const sum = d.sum('val')
  assert.strictEqual(sum[node].runtime, rt) // a view commits on its parent's runtime
  const rows: unknown[] = []
  d.sink({ apply: (b: any) => rows.push(...b.rows.map((x: any) => x.key)) })
  const seq = rt.seq
  const seqDefault = runtime().seq
  d.at('a').at('val').set(5)
  assert.deepStrictEqual(seen, ['rt'])
  assert.strictEqual(rt.seq, seq + 1)
  assert.strictEqual(runtime().seq, seqDefault)
  assert.strictEqual(sum[value], 7)
  // lane() and ingest() on it: one commit each, on its runtime
  lane(d)([{ type: HOT.update, key: ['b', 'val'], value: 10 }])
  ingest(d, [{ t: 'add', k: 'c', v: { val: 100 } }])
  assert.deepStrictEqual(seen, ['rt', 'rt', 'rt'])
  assert.strictEqual(rt.seq, seq + 3)
  assert.strictEqual(runtime().seq, seqDefault)
  assert.strictEqual(sum[value], 115)
  assert.deepStrictEqual(rows, ['a', 'b', 'c'])
  // batch() is the default runtime's: a write to d inside it commits at
  // once, on rt; a write to a default-runtime source waits for the batch's
  // end. rt.batch() is d's own: one commit at its end.
  batch(() => {
    d.at('a').at('val').set(6)
    assert.deepStrictEqual(seen, ['rt', 'rt', 'rt', 'rt'])
    assert.strictEqual(rt.seq, seq + 4)
    plain.at('a').at('val').set(2)
    assert.strictEqual(runtime().seq, seqDefault) // held to the batch's end
  })
  assert.deepStrictEqual(seen, ['rt', 'rt', 'rt', 'rt', 'default'])
  assert.strictEqual(runtime().seq, seqDefault + 1)
  assert.strictEqual(sum[value], 116)
  rt.batch(() => {
    d.at('a').at('val').set(7)
    d.at('b').at('val').set(11)
    assert.strictEqual(rt.seq, seq + 4) // held to rt's batch's end
  })
  assert.strictEqual(rt.seq, seq + 5)
  assert.strictEqual(sum[value], 118)
  assert.deepStrictEqual(seen, ['rt', 'rt', 'rt', 'rt', 'default', 'rt'])
  off.dispose()
})

test('data 5: $(value, { runtime }) refuses anything but a Runtime; a view over sources on two runtimes throws when made', () => {
  for (const bad of ['default', 1, { seq: 0, batch: (fn: () => unknown) => fn() }, null])
    assert.throws(() => $({}, { runtime: bad as never }), /\$\(value, \{ runtime \}\) takes a Runtime/, String(bad))
  const d = $({ a: { val: 1 } }, { runtime: new Runtime() })
  const plain = $({ b: { val: 2 } })
  const other = $({ c: { val: 3 } }, { runtime: new Runtime() })
  for (const [x, y] of [[plain, d], [d, plain], [d, other]] as const) {
    assert.throws(() => x.union(y), /a union view over parents on two runtimes/)
    assert.throws(() => x.except(y), /a except view over parents on two runtimes/)
    assert.throws(() => x.intersect(y), /a intersect view over parents on two runtimes/)
    assert.throws(() => x.filter((r: any) => r.val > 0, y), /view over parents on two runtimes/) // a dependency
  }
  // on one runtime: fine
  const rt = new Runtime()
  const e = $({ a: { val: 1 } }, { runtime: rt })
  const f = $({ b: { val: 2 } }, { runtime: rt })
  assert.deepStrictEqual(e.union(f)[value], { a: { val: 1 }, b: { val: 2 } })
})

test('data 5: $() and backed() refuse opts that are not a plain object, a Runtime given in place of opts, and a name that is not text', () => {
  const rt = new Runtime()
  const b = (): RefBacking => new RefBacking()
  const makers: [string, (opts: unknown) => unknown][] = [
    ['$(value', (opts) => $({ a: 1 }, opts as never)],
    ['backed(backing', (opts) => backed(b(), opts as never)],
  ]
  const esc = (x: string): string => x.replace(/[$()]/g, '\\$&')
  for (const [call, make] of makers) {
    // a Runtime in place of opts: the message says how to pass it
    assert.throws(() => make(rt), new RegExp(`^Error: data: ${esc(call)}, opts\\) takes the runtime as an option — pass \\{ runtime \\}, not the Runtime itself`), call)
    for (const [bad, got] of [[null, 'null'], [5, 'number'], ['rt', 'string'], [[rt], 'an array'], [new Map(), 'an object of a class']] as const)
      assert.throws(() => make(bad), new RegExp(`^Error: data: ${esc(call)}, opts\\) takes opts as a plain object \\{ runtime\\?, name\\? \\} \\(got ${got}\\)`), `${call}: ${got}`)
    for (const [bad, got] of [[42, 'number'], [null, 'null'], [{}, 'object'], [Symbol('n'), 'symbol']] as const)
      assert.throws(() => make({ name: bad }), new RegExp(`^Error: data: ${esc(call)}, \\{ name \\}\\) takes the name as text \\(got ${got}\\)`), `${call}: name ${got}`)
    // still taken: a plain object (one with no prototype too), each field left out
    assert.strictEqual(make({ runtime: rt, name: 'n' })[node].runtime, rt)
    assert.strictEqual(make(Object.assign(Object.create(null), { runtime: rt }))[node].runtime, rt)
    assert.strictEqual(make({})[node].runtime, runtime())
    assert.strictEqual(make(undefined)[node].runtime, runtime())
  }
  assert.strictEqual($({}, { name: 'client' })[node].opName, 'client')
  assert.strictEqual(backed(b(), {})[node].opName, 'backed')
})

// A view is linked to its parents before its first state is built; a view
// whose making throws there must leave nothing behind (data 4 left the
// half-made node in its parent's children for good).
test('a view whose making throws after it is linked leaves nothing behind: no child, no node, no subscription', () => {
  const rt = new Runtime()
  const d = $({ a: { n: 1 }, b: null }, { runtime: rt })
  const kids = (): number => d[node].children.length
  const live = (): number => rt.graph().length
  const makers: [string, () => unknown][] = [
    ['filter', () => d.filter((r: any) => r.n > 0)],
    ['map', () => d.map((r: any) => r.n)],
    ['group', () => d.group((r: any) => r.n)],
    ['length(fn)', () => d.length((r: any) => r.n)],
    ['reduce', () => d.reduce((acc: number, r: any) => acc + r.n, 0)],
    ['az(fn)', () => d.az((x: any, y: any) => x.n - y.n)],
    ['some(fn)', () => d.some((r: any) => r.n > 0)],
  ]
  for (const [name, make] of makers) {
    assert.throws(make, TypeError, name)
    assert.strictEqual(kids(), 0, `${name}: the source kept a child`)
    assert.strictEqual(live(), 1, `${name}: a node was left`)
  }
  // a reactive argument on another runtime is refused before anything is made
  const other = $({ t: 1, c: 'n', w: [0, 2] })
  const refused: [string, () => unknown][] = [
    ['gt', () => d.gt('n', other.at('t'))],
    ['az', () => d.az('n', other.at('t'))],
    ['sum', () => d.sum(other.at('c'))],
    ['max', () => d.max(other.at('c'))],
    ['between', () => d.between('n', other.at('w'))],
  ]
  for (const [name, make] of refused) {
    assert.throws(make, /belongs to a different runtime/, name)
    assert.strictEqual(kids(), 0, `${name}: the source kept a child`)
    assert.strictEqual(live(), 1, `${name}: a node was left`)
  }
  assert.strictEqual(other[node].effects.length, 0, 'the argument kept a subscription')
  // a disposed mirror: set() throws and links nothing
  const f = d.filter((r: any) => r !== null)
  const m = f.mirror()
  m.dispose()
  assert.deepStrictEqual([kids(), f[node].children.length], [1, 0])
  assert.throws(() => m.set(d), /mirror\.set\(\) on a disposed mirror/)
  assert.throws(() => m[node].set(f), /mirror\.set\(\) on a disposed mirror/)
  assert.deepStrictEqual([kids(), f[node].children.length], [1, 0])
  // and the source goes on: a view made now is right
  d.at('b').set({ n: 2 })
  assert.deepStrictEqual(d.filter((r: any) => r.n > 0)[value], { a: { n: 1 }, b: { n: 2 } })
})

test('a reactive view whose making throws after its hidden nodes are made leaves nothing behind: no node, no subscription on its argument, and a backed source is told it left; the error thrown is the function\'s own', () => {
  // az(fn, n) with a reactive n makes a hidden param source before the
  // ordered node, whose first state runs the comparator: it throws on the
  // null row. Every node the call made is disposed, the hidden one too.
  // The ordered node threw in its constructor before it held its param
  // source, so its own dispose() throws: the clean-up finishes it with the
  // base dispose and throws the comparator's error, not that one.
  const rt = new Runtime()
  const d = $({ a: { n: 1 }, b: null, c: { n: 3 } }, { runtime: rt })
  const arg = $({ k: 2 }, { runtime: rt })
  const ops = (): string[] => rt.graph().map((g) => g.op)
  const cmpErr = new Error('the comparator threw')
  const cmp = (x: any, y: any) => {
    if (x === null || y === null) throw cmpErr
    return x.n - y.n
  }
  for (const name of ['az', 'za'] as const) {
    assert.throws(() => d[name](cmp, arg.at('k')), (e: unknown) => e === cmpErr, name)
    assert.deepStrictEqual(ops(), ['source', 'source'], `${name}: a node was left`)
    assert.strictEqual(d[node].children.length, 0, `${name}: the source kept a child`)
    assert.strictEqual(arg[node].effects.length, 0, `${name}: the argument kept a subscription`)
  }
  // over a backed source: it came, whole-row, and left again at once
  const b = new RefBacking({ rows: { a: { n: 1, price: 2 }, z: null } })
  const h = backed(b, { runtime: rt })
  const s = h.sum('price')
  const before = b.listens.length
  assert.throws(() => h.az(cmp, arg.at('k')), (e: unknown) => e === cmpErr)
  assert.deepStrictEqual(b.listens.slice(before), [{ on: true, fields: null }, { on: true, fields: ['price'] }])
  assert.strictEqual(h[node].children.length, 1)
  assert.strictEqual(arg[node].effects.length, 0)
  s.dispose()
})

test('data 5: a view over a backed source whose making throws leaves its listening as it was; listen(false) comes when the last listener leaves', () => {
  const on = (fields: readonly string[] | null) => ({ on: true, fields })
  const OFF = { on: false, fields: null }
  const b = new RefBacking({ rows: { a: { n: 1, price: 2 }, z: null } })
  const h = backed(b)
  const s = h.sum('price')
  assert.deepStrictEqual(b.listens, [on(['price'])])
  const makers: [string, () => unknown][] = [
    ['filter', () => h.filter((r: any) => r.n > 0)],
    ['map', () => h.map((r: any) => r.n)],
    ['group', () => h.group((r: any) => r.n)],
    ['reduce', () => h.reduce((acc: number, r: any) => acc + r.n, 0)],
    ['az(fn)', () => h.az((x: any, y: any) => x.n - y.n)],
  ]
  for (const [name, make] of makers) {
    const before = b.listens.length
    assert.throws(make, TypeError, name)
    // it came, whole-row, and left again at once: the fields are the sum's
    assert.deepStrictEqual(b.listens.slice(before), [on(null), on(['price'])], name)
    assert.strictEqual(h[node].children.length, 1, `${name}: the source kept a child`)
  }
  s.dispose()
  assert.deepStrictEqual(b.listens.at(-1), OFF, 'the last listener left, and the source still listened')
  assert.strictEqual(b.listening.asked, false)
  // a reactive argument on another runtime: refused before anything is made, so no call
  const b2 = new RefBacking({ rows: { a: { price: 1 } } })
  const X = backed(b2, { runtime: new Runtime() })
  assert.throws(() => X.sum($({ c: 'price' }).at('c')), /belongs to a different runtime/)
  assert.throws(() => X.max($({ c: 'price' }).at('c')), /belongs to a different runtime/)
  assert.deepStrictEqual(b2.listens, [])
  assert.strictEqual(X[node].children.length, 0)
  // a disposed mirror moved back: refused, no call
  const m = h.mirror()
  m.dispose()
  const calls = b.listens.length
  assert.throws(() => m.set(h), /mirror\.set\(\) on a disposed mirror/)
  assert.strictEqual(b.listens.length, calls)
  assert.deepStrictEqual(b.listens.slice(-2), [on(null), OFF])
})

test('data 5: a view over a broken backed source is told nothing more from any parent: a plain source that feeds it commits, and the view keeps its last state', () => {
  const b = new RefBacking({ rows: { a: { n: 1, price: 2 }, c: { n: 3, price: 4 } } })
  const X = backed(b)
  const P = $({ t: 2, col: 'price', w: [0, 2], k: 2 })
  const f = X.filter((r: any) => r.n > P.t[value], P) // a filter's dependency
  const gt = X.gt('n', P.at('t')) // a reactive threshold
  const sum = X.sum(P.at('col')) // a reactive column
  const bw = X.between('n', P.at('w')) // reactive bounds
  const len = X.length()
  const pw = P.filter((_v: unknown, k: string) => k !== 'w' && k !== 'k', len) // a plain view with a dependency over the source
  // views two levels below the source, fed by P
  const lim = X.az('n').limit(P.at('k')) // a reactive window
  const agt = X.az('n').gt('n', P.at('t')) // a reactive threshold
  const commits: string[] = []
  P.sink({ apply: (bt: any) => commits.push(bt.rows.map((d: any) => d.key).join()) })
  b.take() // listening is on from here
  const was = [f.rowCount(), gt.rowCount(), sum[value], bw.rowCount(), len[value], lim.rowCount(), agt.rowCount()]
  assert.deepStrictEqual(was, [1, 1, 6, 1, 2, 2, 1])
  // the shell aborts a take: the source is broken
  const teller = (b as any).teller
  teller.begin(new Uint8Array(4))
  teller.abort('the kernel take failed')
  const named = /is broken, since: the shell aborted a take.*the kernel take failed/
  assert.throws(() => X[value], named)
  // each write to the plain source commits, as if the views were not there
  P.at('t').set(0)
  P.at('col').set('n')
  P.at('w').set([0, 9])
  P.at('k').set(1)
  assert.deepStrictEqual(commits, ['t', 'col', 'w', 'k'])
  assert.deepStrictEqual(P[value], { t: 0, col: 'n', w: [0, 9], k: 1 })
  // the views keep their last state: what is served from their own state reads as it was
  assert.deepStrictEqual(
    [f.rowCount(), gt.rowCount(), sum[value], bw.rowCount(), len[value], lim.rowCount(), agt.rowCount()],
    was,
  )
  // and what needs the source's rows or keys throws, naming the fault, as before
  for (const v of [f, gt, bw, lim, agt]) assert.throws(() => v[value], named)
  // a plain view whose dependency is over the broken source goes on with its own rows
  P.at('z').set(1)
  assert.deepStrictEqual(Object.keys(pw[value]), ['t', 'col', 'z'])
  assert.deepStrictEqual(commits, ['t', 'col', 'w', 'k', 'z'])
})

test('data 5: mirror.set() to a broken backed source, or to a view over one, throws, naming the fault, and links nothing', () => {
  const b = new RefBacking({ rows: { a: { n: 1 }, c: { n: 3 } } })
  const X = backed(b)
  const f = X.filter(() => true)
  const g = X.group((r: any) => (r.n > 2 ? 'big' : 'small'))
  const g2 = X.group((r: any) => (r.n % 2 ? 'odd' : 'even'))
  const m = X.filter((r: any) => r.n > 0).mirror() // a mirror over a view of X
  const mg = g.mirror() // a mirror over a bucket view of X (its keys are its own)
  b.take()
  const teller = (b as any).teller
  teller.begin(new Uint8Array(4))
  teller.abort('the kernel take failed')
  const named = /is broken, since: the shell aborted a take.*the kernel take failed/
  const linked = () => [X[node].children.length, f[node].children.length, g2[node].children.length]
  const was = linked()
  assert.throws(() => m.set(X), named)
  assert.throws(() => m.set(f), named)
  assert.throws(() => mg.set(g2), named)
  assert.deepStrictEqual(linked(), was)
})

// data 4 (K3): a view made inside an open batch() makes its first state with
// the batch's writes so far in it (clause 2); the batch's commit, which runs
// from before the batch, must not give it those writes a second time (clause
// 3). Each view is made in a batch with writes before and after it, and its
// own output, from its first state on, is checked for legality and replayed
// against its state (clause 8). Its read is then checked against the same
// view made over a source told the same writes in a batch, after that batch
// and after a commit more. Views are made over the source, or over a view
// made before the batch (a write to the source is a write above them, two
// levels up), and one has a scalar view as its second parent. limit() and reverse() follow the order their rows
// came in, and length(fn) keeps a bucket that empties, so these differ for a
// view made in the batch: they are checked by their output only.
type KRow = { n: number }
const kOdd = (r: KRow) => (r.n % 2 ? 'odd' : 'even')
const kViews: [string, (h: any, c: any) => any, boolean?][] = [
  ['sum', (h) => h.sum('n')],
  ['avg', (h) => h.avg('n')],
  ['length', (h) => h.length()],
  ['max', (h) => h.max('n')],
  ['min', (h) => h.min('n')],
  ['median', (h) => h.median('n')],
  ['some', (h) => h.some((r: KRow) => r.n > 6)],
  ['every', (h) => h.every((r: KRow) => r.n > 1)],
  ['reduce', (h) => h.reduce((a: number, r: KRow) => a + r.n, 0)],
  ['reduce, three arguments', (h) => h.reduce((a: number, r: KRow) => a + r.n, (a: number, r: KRow) => a - r.n, 0)],
  ['to', (h) => h.to((o: object) => Object.keys(o).length)],
  ['filter', (h) => h.filter((r: KRow) => r.n > 2)],
  ['filter with a dependency', (h, c) => h.filter((r: KRow) => r.n > 2, c)],
  [
    // a second parent that is a scalar view, its value changed by the
    // writes before and after the making
    'filter with a scalar dependency',
    (h) => {
      const tot = h.sum('n')
      return h.filter((r: KRow) => r.n * 4 > tot[value], tot)
    },
  ],
  ['map', (h) => h.map((r: KRow) => ({ m: r.n * 2 }))],
  ['az', (h) => h.az('n')],
  ['za, a window of 2', (h) => h.za('n', 2)],
  ['za, a reactive window', (h, c) => h.za('n', c.at('k'))],
  ['gt, a reactive threshold', (h, c) => h.gt('n', c.at('t'))],
  ['between', (h) => h.between('n', [2, 10])],
  ['group', (h) => h.group(kOdd)],
  ['length(fn)', (h) => h.length(kOdd), true], // keeps a bucket that empties
  ['distinct', (h) => h.distinct((r: KRow) => r.n % 3)],
  ['keys', (h) => h.keys()],
  ['values', (h) => h.values()],
  ['mirror', (h) => h.mirror()],
  ['filter, then az over it', (h) => h.filter((r: KRow) => r.n > 2).az('n')],
  ['map, then sum over it', (h) => h.map((r: KRow) => ({ n: r.n * 2 })).sum('n')],
  ['az, then limit(2)', (h) => h.az('n').limit(2), true],
  ['az, then reverse()', (h) => h.az('n').reverse(), true],
]
// A shape's fifth element, when there is one, makes the view each view is
// made over, from the source, before the batch: the writes go to the source.
const kShapes: [string, () => any, (h: any, c: any) => void, (h: any, c: any) => void, ((h: any) => any)?][] = [
  [
    'keyed rows',
    () => $({ a: { n: 1 }, b: { n: 2 }, e: { n: 5 } }),
    (h, c) => {
      h.at('a').at('n').set(10)
      h.at('c').set({ n: 3 })
      h.at('b').remove()
      c.at('k').set(3)
      c.at('t').set(4)
    },
    (h, c) => {
      h.at('d').set({ n: 4 })
      h.at('a').at('n').set(11)
      h.at('c').remove() // a row the view was made with, gone in the end
      h.at('b').set({ n: 7 }) // a row gone when the view was made, back in the end
      c.at('t').set(3)
    },
  ],
  [
    'keyed rows, every write put back after the view is made',
    () => $({ a: { n: 1 }, b: { n: 2 } }),
    (h, c) => {
      h.at('a').at('n').set(10)
      h.at('b').remove()
      c.at('t').set(9)
    },
    (h, c) => {
      h.at('a').at('n').set(1)
      h.at('b').set({ n: 2 })
      c.at('t').set(2)
    },
  ],
  [
    // the source's batch nets to nothing: no batch reaches the view at all
    'keyed rows, one write put back after the view is made',
    () => $({ a: { n: 1 }, b: { n: 2 } }),
    (h) => h.at('a').at('n').set(10),
    (h) => h.at('a').at('n').set(1),
  ],
  [
    'array rows',
    () => $([{ n: 1 }, { n: 2 }, { n: 5 }]),
    (h, c) => {
      h.insert({ n: 3 })
      h.at(0).at('n').set(10)
      h.at(1).remove()
      c.at('k').set(1)
    },
    (h, c) => {
      h.insert({ n: 4 }, 0)
      h.at(0).at('n').set(11)
      c.at('k').set(3)
    },
  ],
  ['keyed rows, the view made before any write', () => $({ a: { n: 1 }, b: { n: 2 } }), () => {}, (h) => h.at('a').at('n').set(6)],
  [
    'keyed rows, each view made over a filter made before the batch',
    () => $({ a: { n: 1 }, b: { n: 2 }, e: { n: 5 }, f: { n: 6 } }),
    (h) => {
      h.at('a').at('n').set(10)
      h.at('c').set({ n: 3 })
      h.at('b').remove()
      h.at('f').at('n').set(7) // out of the filter
    },
    (h) => {
      h.at('d').set({ n: 4 })
      h.at('a').at('n').set(11)
      h.at('c').remove()
      h.at('f').at('n').set(8) // back in
    },
    (h) => h.filter((r: KRow) => r.n !== 7),
  ],
]

test('a view made inside an open batch applies that batch once: its first state has the writes made before it, its commit the rest (a plain source)', () => {
  const plain = (v: any) => JSON.parse(JSON.stringify(v[value] ?? null))
  const bad: string[] = []
  for (const [shape, make, before, after, over] of kShapes)
    for (const [name, view, byOutputOnly] of kViews) {
      const h = make()
      const c = $({ k: 2, t: 2 })
      const base = over === undefined ? h : over(h)
      let v: any
      try {
        batch(() => {
          before(h, c)
          v = view(base, c)
          const n = v[node]
          if (n.kind === 'scalar') conformScalar(n)
          else conform(n)
          after(h, c)
        })
        if (byOutputOnly) continue
        const h2 = make()
        const c2 = $({ k: 2, t: 2 })
        batch(() => {
          before(h2, c2)
          after(h2, c2)
        })
        const w = view(over === undefined ? h2 : over(h2), c2)
        const check = (when: string) => {
          try {
            assert.deepStrictEqual(plain(v), plain(w))
          } catch {
            bad.push(`${shape}, ${name}${when}: ${JSON.stringify(plain(v))}, not ${JSON.stringify(plain(w))}`)
          }
        }
        check('')
        for (const x of [h, h2]) Array.isArray(x[value]) ? x.insert({ n: 8 }) : x.at('z').set({ n: 8 })
        check(', a commit later')
      } catch (e: any) {
        bad.push(`${shape}, ${name}: ${(e.errors?.[0] ?? e).message}`)
      }
    }
  assert.deepStrictEqual(bad, [])
})

// data 4 (K3): a view made in a batch whose parent is disposed later in
// that batch. Its rows come from the disposed parent, so it is cut off
// (cutBelow): it keeps the state it was made with and is not settled.
// Before, its commit read the disposed parent: for a set operator, an
// ordered view or a between it gave rows that were gone (undefined), the
// view's function threw, and the whole commit was dropped, views that have
// nothing to do with it included.
test('a view made in a batch over a parent disposed later in that batch: the commit completes, and a view that has nothing to do with it is told', () => {
  type P = (s: any) => any
  const kinds: [string, P][] = [
    ['intersect', (s) => s.intersect(s.filter((r: KRow) => r.n > 0))],
    ['except', (s) => s.except(s.filter((r: KRow) => r.n > 100))],
    ['union', (s) => s.union(s.filter((r: KRow) => r.n > 100))],
    ['az', (s) => s.az('n')],
    ['between', (s) => s.between('n', [0, 100])],
    ['filter', (s) => s.filter((r: KRow) => r.n > 0)],
    ['map', (s) => s.map((r: KRow) => ({ n: r.n }))],
  ]
  const bad: string[] = []
  for (const [name, make] of kinds)
    for (const before of [true, false]) {
      const rt = new Runtime()
      const s = $({ a: { n: 3 }, b: { n: 6 }, c: { n: 9 }, d: { n: 1 } }, { runtime: rt })
      const other = s.filter((r: KRow) => r.n > 0) // nothing to do with p
      let told = 0
      other.sink({ apply() { told++ } })
      let p: any = before ? make(s) : null
      let x: any
      try {
        rt.batch(() => {
          s.at('d').at('n').set(2) // a write above: x keeps a birth
          if (!before) p = make(s)
          x = p.filter((r: KRow) => r.n % 3 === 0) // reads r.n
          p.dispose()
          s.at('a').remove() // a row of p's parent goes
          s.at('b').at('n').set(12)
        })
      } catch (e: any) {
        bad.push(`${name} (made ${before ? 'before' : 'in'} the batch): ${(e.errors?.[0] ?? e).message}`)
        continue
      }
      if (told !== 1) bad.push(`${name} (made ${before ? 'before' : 'in'} the batch): the other view was told ${told} commits`)
      if (Object.keys(other[value]).join() !== 'b,c,d') bad.push(`${name}: the other view holds ${Object.keys(other[value])}`)
      x[value] // still reads
    }
  assert.deepStrictEqual(bad, [])
})

// A view made in a batch below a mirror, after a write, whose target is
// disposed later in the batch. The mirror is not cut off (it can be moved):
// it keeps the rows of its last commit, without the write. The view took
// the mirror's rows with the write as it was made, and its commit skipped
// the mirror's change since then (its state came through a disposed node),
// so it held a row the mirror did not: an order read it as null, a filter
// was told to add a row it held when the mirror moved, and later batches
// were illegal. Now it takes that change, and ends as a view made after
// the batch over the mirror.
test('a view made in a batch below a mirror whose target is disposed later in that batch ends as one made after the batch (an order, a between, a filter, one over a view below the mirror; checked by replay and against a twin runtime, through writes and the mirror moving on)', () => {
  const byN = (x: any, y: any) => x.n - y.n
  const shapes: [string, (m: any, below: any) => any][] = [
    ['az', (m) => m.az(byN)],
    ['between', (m) => m.between('n', [0, 100])],
    ['filter', (m) => m.filter(() => true)],
    ['filter then za', (m) => m.filter((r: any) => r.n > 0).za(byN)],
    ['az over a filter below the mirror made before the batch', (_m, below) => below.az(byN)],
    ['union with the mirror', (m, below) => below.union(m)],
  ]
  const fails: string[] = []
  for (const [name, make] of shapes)
    for (const write of [true, false]) {
      const run = (inBatch: boolean) => {
        const rt = new Runtime()
        const S = $({ a: { id: 'a', n: 1 }, b: { id: 'b', n: 2 } }, { runtime: rt })
        const P = S.filter((r: any) => r.n < 50)
        const M = P.mirror()
        const below = M.filter((r: any) => r.n > 0)
        let V: any
        let check: () => void = () => {}
        rt.batch(() => {
          if (write) S.at('c').set({ id: 'c', n: 3 }) // a write above: the view keeps a birth
          if (inBatch) {
            V = make(M, below)
            check = conform(V[node])
          }
          if (!write) S.at('c').set({ id: 'c', n: 3 })
          P.dispose()
        })
        if (!inBatch) {
          V = make(M, below)
          check = conform(V[node])
        }
        return { S, M, V, check }
      }
      const born = run(true)
      const twin = run(false)
      const read = (x: any) => JSON.stringify([x.V[value], x.V[node].currentOrder()])
      const step = (when: string, act: (x: ReturnType<typeof run>) => void) => {
        act(born)
        act(twin)
        born.check()
        if (read(born) !== read(twin)) throw new Error(`${when}: ${read(born)}, not ${read(twin)}`)
      }
      try {
        step('after the batch', () => {})
        step('after a write', (x) => x.S.at('d').set({ id: 'd', n: 4 }))
        step('after the mirror moves', (x) => x.M.set(x.S.filter((r: any) => r.n >= 2)))
        step('after a write', (x) => x.S.at('e').set({ id: 'e', n: 5 }))
        step('after a remove', (x) => x.S.at('c').remove())
      } catch (e: any) {
        fails.push(`${name}${write ? '' : ' (the write after the making)'}: ${(e.errors?.[0] ?? e).message.split('\n')[0]}`)
      }
    }
  // the same for a parent disposed in the batch that only makes the view
  // run again: a filter's dependency, which keeps its last commit's state
  const dep = (inBatch: boolean) => {
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 2 }, c: { n: 3 } }, { runtime: rt })
    const C = $({ t: { v: 2 } }, { runtime: rt })
    const D = C.filter(() => true)
    const make = () => S.filter((r: any) => r.n > D[value].t.v, D)
    let F: any
    rt.batch(() => {
      C.at('t').set({ v: 0 }) // a write above: the filter keeps a birth, all its rows pass
      if (inBatch) F = make()
      D.dispose()
    })
    if (!inBatch) F = make()
    return { S, F }
  }
  const born = dep(true)
  const twin = dep(false)
  same(Object.keys(born.F[value]), Object.keys(twin.F[value]), 'a filter whose dependency is disposed later in the batch')
  same(Object.keys(born.F[value]), ['c'])
  born.S.at('d').set({ n: 4 })
  twin.S.at('d').set({ n: 4 })
  same(Object.keys(born.F[value]), Object.keys(twin.F[value]))
  same(fails, [])
})

// The same one level up: the view is made over p, and a, a parent of p, is
// disposed later in the batch while p stays. Where p's rows come from a, p
// and the view are cut off, and keep their state; where a only decides
// which rows p holds (an except's or an intersect's other operand), p stays
// live and reads a at its last state, and the view takes p's change since
// it was made. Before, the view read p as it named rows that were gone, its
// function threw, and the whole commit was dropped.
test('a view made in a batch over a parent whose own parent is disposed later in that batch: the commit completes, and a view that has nothing to do with it is told', () => {
  type A = (s: any) => any
  type P = (a: any, s: any) => any
  const as: [string, A][] = [
    ['az', (s) => s.az('n')],
    ['between', (s) => s.between('n', [0, 100])],
    ['intersect', (s) => s.intersect(s.filter((r: KRow) => r.n > 0))],
    ['filter', (s) => s.filter((r: KRow) => r.n > 0)],
  ]
  const ps: [string, P][] = [
    ['a.union(s.filter(...))', (a, s) => a.union(s.filter((r: KRow) => r.n > 100))],
    ['s.filter(...).union(a)', (a, s) => s.filter((r: KRow) => r.n > 100).union(a)],
    ['a.except(s.filter(...))', (a, s) => a.except(s.filter((r: KRow) => r.n > 100))],
    ['s.except(a)', (a, s) => s.except(a)],
    ['s.intersect(a)', (a, s) => s.intersect(a)],
    ['a.az()', (a) => a.az('n')],
    ['a.between()', (a) => a.between('n', [0, 100])],
    ['a.az().limit(3)', (a) => a.az('n').limit(3)],
    ['a.filter()', (a) => a.filter((r: KRow) => r.n > 0)],
    ['a.map()', (a) => a.map((r: KRow) => ({ n: r.n }))],
  ]
  const bad: string[] = []
  for (const [an, makeA] of as)
    for (const [pn, makeP] of ps)
      for (const before of [true, false]) {
        const name = `a = ${an}, p = ${pn} (made ${before ? 'before' : 'in'} the batch)`
        const rt = new Runtime()
        const s = $({ a: { n: 3 }, b: { n: 6 }, c: { n: 9 }, d: { n: 1 } }, { runtime: rt })
        const other = s.filter((r: KRow) => r.n > 0) // nothing to do with a or p
        let told = 0
        other.sink({ apply() { told++ } })
        let a: any = before ? makeA(s) : null
        let p: any = before ? makeP(a, s) : null
        let x: any
        try {
          rt.batch(() => {
            s.at('d').at('n').set(2) // a write above: x keeps a birth
            if (!before) {
              a = makeA(s)
              p = makeP(a, s)
            }
            x = p.filter((r: KRow) => r.n % 3 === 0) // reads r.n
            a.dispose()
            s.at('a').remove() // a row of a's parent goes
            s.at('b').at('n').set(12)
          })
        } catch (e: any) {
          bad.push(`${name}: ${(e.errors?.[0] ?? e).message}`)
          continue
        }
        if (told !== 1) bad.push(`${name}: the other view was told ${told} commits`)
        if (Object.keys(other[value]).join() !== 'b,c,d') bad.push(`${name}: the other view holds ${Object.keys(other[value])}`)
        x[value] // still reads
      }
  assert.deepStrictEqual(bad, [])
})

// data 4 (K3): a reactive view made before the batch reads its argument's
// new value inside the batch (clause 2), but takes it only at the commit
// after, through its hidden param source. A view made over it after a write
// to the argument's source has that write in its first state, so it must
// not take the reactive view's change at that later commit a second time.
test('a view made inside an open batch over a reactive view made before it, after a write to the argument, applies the argument\'s change once', () => {
  const plain = (v: any) => JSON.parse(JSON.stringify(v[value] ?? null))
  const nOf = (r: number | KRow) => (typeof r === 'number' ? r : r.n) // a row, or a number under top over a map
  const kids: [string, (g: any) => any][] = [
    ['sum', (g) => g.reduce((a: number, r: number | KRow) => a + nOf(r), 0)],
    ['length', (g) => g.length()],
    ['filter', (g) => g.filter(() => true)],
    ['map', (g) => g.map(nOf)],
    ['az', (g) => g.az((a: number | KRow, b: number | KRow) => nOf(a) - nOf(b))],
    ['distinct', (g) => g.distinct(nOf)],
    ['group', (g) => g.group((r: number | KRow) => (nOf(r) % 2 ? 'odd' : 'even'))],
    ['keys', (g) => g.keys()],
    ['values', (g) => g.values()],
    ['mirror', (g) => g.mirror()],
    ['to', (g) => g.to((o: object) => Object.keys(o).length)],
  ]
  const parents: [string, (s: any, c: any) => any, (c: any) => void][] = [
    ['gt, a reactive threshold', (s, c) => s.gt('n', c.at('t')), (c) => c.at('t').set(3)],
    ['za, a reactive window', (s, c) => s.za('n', c.at('k')), (c) => c.at('k').set(1)],
    ['top over a map, a reactive window', (s, c) => s.map((r: KRow) => r.n).top(c.at('k')), (c) => c.at('k').set(1)],
    // the argument a view, not a source: the walk goes on up from it
    ['za, a window that is a view of the argument\'s source', (s, c) => s.za('n', c.length()), (c) => c.at('x').set(1)],
  ]
  const bad: string[] = []
  for (const [pn, parent, change] of parents)
    for (const [kn, kid] of kids) {
      const s = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 7 }, d: { n: 4 } })
      const c = $({ t: 0, k: 3 })
      const g = parent(s, c)
      let v: any
      try {
        batch(() => {
          change(c)
          v = kid(g)
          const n = v[node]
          if (n.kind === 'scalar') conformScalar(n)
          else conform(n)
        })
        const check = (when: string) => {
          const w = kid(g)
          try {
            assert.deepStrictEqual(plain(v), plain(w))
          } catch {
            bad.push(`${pn} > ${kn}${when}: ${JSON.stringify(plain(v))}, not ${JSON.stringify(plain(w))}`)
          }
        }
        check('')
        s.at('e').set({ n: 9 })
        change(c)
        c.at('t').set(6)
        c.at('k').set(2)
        check(', commits later')
      } catch (e: any) {
        bad.push(`${pn} > ${kn}: ${(e.errors?.[0] ?? e).message}`)
      }
    }
  assert.deepStrictEqual(bad, [])
})

// The same, in a batch that an effect opens (clause 5 queues it): the
// argument's commit has come, but the reactive view's param source has its
// write waiting in the queue behind that batch, while the view already
// reads the new value.
test('a view made in a batch queued by an effect, over a reactive view whose param write waits behind it, applies the argument\'s change once', () => {
  const plain = (v: any) => JSON.parse(JSON.stringify(v[value] ?? null))
  const kids: [string, (g: any) => any][] = [
    ['sum', (g) => g.sum('n')],
    ['filter', (g) => g.filter(() => true)],
    ['map', (g) => g.map((r: KRow) => r.n)],
    ['distinct', (g) => g.distinct((r: KRow) => r.n)],
    ['group', (g) => g.group(kOdd)],
    ['keys', (g) => g.keys()],
    ['values', (g) => g.values()],
    ['mirror', (g) => g.mirror()],
  ]
  const bad: string[] = []
  for (const [kn, kid] of kids) {
    const s = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 7 } })
    const c = $({ t: 0 })
    let v: any
    let armed = false
    // connected before the reactive view's own effect on c: its batch runs first
    c.sink({
      apply() {
        if (!armed) return
        armed = false
        batch(() => {
          v = kid(g)
          const n = v[node]
          if (n.kind === 'scalar') conformScalar(n)
          else conform(n)
        })
      },
    })
    const g = s.gt('n', c.at('t'))
    try {
      armed = true
      c.at('t').set(3)
      assert.ok(v !== undefined)
      try {
        assert.deepStrictEqual(plain(v), plain(kid(g)))
      } catch {
        bad.push(`${kn}: ${JSON.stringify(plain(v))}, not ${JSON.stringify(plain(kid(g)))}`)
      }
    } catch (e: any) {
      bad.push(`${kn}: ${(e.errors?.[0] ?? e).message}`)
    }
  }
  assert.deepStrictEqual(bad, [])
})

// A parent whose read makes its rows again (a map, inside a batch) gives
// rows of the same content but not the same object. A view made in the
// batch takes its parent's change since its making at the commit: a row
// whose content did not change is no change (clause 8's no-phantom rule, as
// a view made after the batch is given nothing for it).
test('a view made inside a batch over a map is given no update for a row whose content did not change since its making', () => {
  const rows: Record<string, KRow> = {}
  for (let i = 0; i < 1000; i++) rows['k' + i] = { n: i }
  const s = $(rows)
  const m = s.map((r: KRow) => ({ n: r.n * 10 }))
  const given: any[] = []
  const recs: any[] = []
  let f: any
  batch(() => {
    s.at('k0').at('n').set(-1) // before the making: in the first state
    f = m.filter((r: KRow) => r.n >= 0)
    conform(f[node])
    f[node].connect({ wantsOrder: true, origin: null, apply: (b: any) => given.push(...b.rows) })
    heard(m, (r: any) => recs.push(r))
    s.at('k1').at('n').set(7) // after it: the commit gives this alone
  })
  assert.deepStrictEqual(given, [{ op: 'update', key: 'k1', row: { n: 70 }, prev: { n: 10 }, path: [] }])
  assert.deepStrictEqual(recs.slice(1), [{ type: 'update', key: ['k1'], value: { n: 70 } }])
  assert.strictEqual(f.rowCount(), 999)
  // a write before the making, put back after it: the row goes back, and
  // no other row comes
  recs.length = 0
  batch(() => {
    s.at('k2').at('n').set(5)
    heard(m.filter((r: KRow) => r.n >= 0), (r: any) => recs.push(r))
    s.at('k2').at('n').set(2)
  })
  assert.deepStrictEqual(recs.slice(1), [{ type: 'update', key: ['k2'], value: { n: 20 } }])
})

// The compare's branches past flat rows: rows that hold arrays, nested
// objects, bytes, a symbol, a field that is not enumerable, an array's named
// field or holes, and rows that are arrays. Made again by a map at each read,
// such a row has the same content where nothing changed: no update.
test('a view made inside a batch over a map whose rows hold arrays, bytes, nested objects, symbols, hidden fields or holes, or are arrays, is given no update for an unchanged row', () => {
  const sym = Symbol('s')
  const shapes: [string, (r: KRow) => unknown][] = [
    ['an array field', (r) => ({ n: r.n, a: [r.n, [r.n + 1]] })],
    ['an array row', (r) => [r.n, r.n + 1]],
    ['a Uint8Array field', (r) => ({ n: r.n, b: new Uint8Array([r.n & 255, 7]) })],
    ['a DataView field', (r) => ({ n: r.n, b: new DataView(new Uint8Array([r.n & 255]).buffer) })],
    ['a nested object', (r) => ({ n: r.n, o: { x: r.n, y: { z: [r.n] } } })],
    ['a symbol-keyed field', (r) => ({ n: r.n, [sym]: r.n })],
    ['a field that is not enumerable', (r) => Object.defineProperty({ n: r.n }, 'h', { value: r.n, enumerable: false })],
    ["an array's named field", (r) => ({ n: r.n, a: Object.assign([r.n], { tag: 'x' }) })],
    ['an array with a hole', (r) => ({ n: r.n, a: [r.n, , 3] })],
  ]
  const bad: string[] = []
  for (const [name, make] of shapes) {
    const rt = new Runtime()
    const rows: Record<string, KRow> = {}
    for (let i = 0; i < 20; i++) rows['k' + i] = { n: i }
    const s = $(rows, { runtime: rt })
    const m = s.map(make)
    const given: string[] = []
    rt.batch(() => {
      s.at('k0').at('n').set(100) // before the making: in the first state
      const f = m.filter(() => true)
      conform(f[node])
      f[node].connect({ wantsOrder: true, origin: null, apply: (b: any) => given.push(...b.rows.map((d: any) => `${d.op} ${d.key}`)) })
      s.at('k1').at('n').set(50) // after it: the commit gives this alone
    })
    if (given.join() !== 'update k1') bad.push(`${name}: [${given.join(', ')}]`)
  }
  assert.deepStrictEqual(bad, [])
})

// A whole-row write that only puts the keys in another order changes the
// row: the source sends an update, and a view made in the batch takes it.
test('a view made inside a batch takes a whole-row write that only puts the keys in another order', () => {
  const s = $({ k: { a: 1, b: 2 }, z: { n: 0 } })
  const recs: string[] = []
  let v: any
  batch(() => {
    s.at('z').at('n').set(1) // a write above: the views made next keep a birth
    v = s.filter(() => true)
    conform(v[node])
    heard(s.filter(() => true), (r: any) => recs.push(`${r.type} ${r.key}`))
    s.at('k').set({ b: 2, a: 1 })
  })
  assert.strictEqual(v[node].snapshot().get('k'), s[node].snapshot().get('k'))
  assert.deepStrictEqual(Object.keys(v.at('k')[value]), ['b', 'a'])
  assert.deepStrictEqual(recs.slice(1), ['update k'])
})

test('data 5: a view made between two notices of a take, over rows that hold arrays and bytes, is given no update for an unchanged row', () => {
  const rows: Record<string, unknown> = {}
  for (let i = 0; i < 30; i++) rows['k' + i] = { v: i, a: [i, [i, 'x']], b: new Uint8Array([i, 255 - i]) }
  rows.list = [1, [2, new Uint8Array([3])]] // a row that is an array
  const b = new RefBacking({ rows })
  const X = backed(b)
  X.sink({ apply() {} }) // data listens from the first take on
  b.take()
  b.set('k0', { v: -1, a: [], b: new Uint8Array(0) }) // told before the making
  b.set('k1', { v: 50, a: [50], b: new Uint8Array([50]) }) // told after it, but the backing shows it already (B1)
  const real = (b as any).teller
  const given: string[] = []
  let made = false
  let f: any
  ;(b as any).teller = {
    begin: (bytes: Uint8Array) => real.begin(bytes),
    again: (...a: unknown[]) => real.again(...a),
    end: () => real.end(),
    abort: (why: string) => real.abort(why),
    notice: (...a: unknown[]) => {
      real.notice(...a)
      if (made) return
      made = true
      f = X.filter(() => true)
      conform(f[node])
      // the node's own batches: its keys are row numbers
      f[node].connect({ wantsOrder: true, origin: null, apply: (bt: any) => given.push(...bt.rows.map((d: any) => d.op)) })
    },
  }
  b.take()
  ;(b as any).teller = real
  assert.ok(made)
  assert.deepStrictEqual(given, []) // its first state held the whole take
  assert.strictEqual(f.rowCount(), 31)
  // a later take: only the row it changes
  b.set('k2', { v: 2, a: [2, [2, 'y']], b: new Uint8Array([2, 253]) })
  b.take()
  assert.deepStrictEqual(given, ['update'])
  assert.deepStrictEqual(f.at('k2')[value].a, [2, [2, 'y']])
})

// A scalar parent whose value is made again at each read (a to() that
// returns an object) gives a value of the same content where nothing
// changed. A view made in the batch with it as a dependency is given no
// change from it at the commit, so its function does not run again.
test('a view made inside a batch with a dependency whose value is an object made again at each read does not run its function at the commit when the value did not change (counted)', () => {
  const s = $({ a: { n: 1 }, b: { n: 2 }, c: { n: 3 } })
  const t = s.to((o: object) => ({ count: Object.keys(o).length })) // a new object at each read
  let calls = 0
  let v: any
  batch(() => {
    s.at('a').at('n').set(5) // a write above: the view made next keeps a birth
    v = s.filter((r: KRow) => {
      calls++
      return r.n > 0
    }, t)
    conform(v[node])
    calls = 0
  })
  assert.strictEqual(calls, 0)
  assert.strictEqual(v.rowCount(), 3)
})

// A row may hold any value (clause 11): a cycle, or nesting thousands
// deep. The commit's compare of such a row with the one a view made in the
// batch was given goes a bounded depth down and then counts the row as
// changed: the commit completes, and every other view is told it.
test('a view made inside a batch over rows that hold a cycle or nest 5,000 deep: the commit completes, and a view made before is told', () => {
  const cyclic = (n: number) => {
    const o: any = { n, kids: [] }
    o.kids.push({ parent: o })
    return o
  }
  const deep = (d: number) => {
    let l: any = null
    for (let i = 0; i < d; i++) l = { i, next: l }
    return l
  }
  const cases: [string, (s: any) => any][] = [
    ['a map that makes cyclic rows', (s) => s.map((r: KRow) => cyclic(r.n))],
    ['a map that makes rows 5,000 deep', (s) => s.map((r: KRow) => ({ n: r.n, l: deep(5000) }))],
    ['a filter whose second parent is a to() that holds a cycle', (s) => s.filter(() => true, s.to((o: object) => cyclic(Object.keys(o).length)))],
  ]
  const bad: string[] = []
  for (const [name, make] of cases) {
    const rt = new Runtime()
    const s = $({ k: { n: 1 }, z: { n: 0 } }, { runtime: rt })
    const before = s.filter(() => true)
    let told = 0
    before.sink({ apply() { told++ } })
    let v: any
    try {
      rt.batch(() => {
        s.at('z').at('n').set(1) // a write above: the view made next keeps a birth
        v = make(s).filter(() => true)
        s.at('k').at('n').set(2) // and one after its making
      })
    } catch (e: any) {
      bad.push(`${name}: ${(e.errors?.[0] ?? e).message}`)
      continue
    }
    if (told !== 1) bad.push(`${name}: the view made before was told ${told} commits`)
    if (v.rowCount() !== 2) bad.push(`${name}: the view made in the batch holds ${v.rowCount()} rows`)
  }
  assert.deepStrictEqual(bad, [])
  // a plain source, its row written whole after the making with a fresh
  // object of the same cyclic shape
  const rt = new Runtime()
  const s = $({ k: cyclic(1), z: { n: 0 } }, { runtime: rt })
  let told = 0
  s.filter(() => true).sink({ apply() { told++ } })
  const recs: any[] = []
  rt.batch(() => {
    s.at('z').at('n').set(1)
    heard(s.filter(() => true), (r: any) => recs.push(r.key))
    s.at('k').set(cyclic(1))
  })
  assert.strictEqual(told, 1)
  assert.deepStrictEqual(recs.slice(1), [['k']]) // counted as changed: an update
})

// The compare reads a row as user code would, so a value clause 11 allows
// can make it throw: a getter that throws, a revoked Proxy, a Proxy whose
// trap throws, a strict-mode arguments object, a byte view over a detached
// buffer. No user function threw there (data chose to read the value), so
// the throw counts as changed: the view made in the batch is given the
// update, the commit completes, and no error is kept. Before, the error
// left the settle, the whole commit was dropped, and a view made before the
// batch, which has nothing to do with the row, was told nothing.
test('a view made inside a batch over a row the compare cannot read (a getter that throws, a revoked Proxy, detached bytes): the commit completes, and a view made before is told', () => {
  const boom = () => {
    throw new Error('the getter threw')
  }
  const detached = () => {
    const u = new Uint8Array([1, 2])
    ;(u.buffer as any).transfer()
    return u
  }
  const revoked = () => {
    const r = Proxy.revocable({ n: 1 }, {})
    r.revoke()
    return r.proxy
  }
  const cases: [string, () => any][] = [
    ['a getter that is not enumerable and throws', () => Object.defineProperty({ n: 1 }, 'x', { get: boom, enumerable: false })],
    ['a revoked Proxy', revoked],
    ['a byte view over a detached buffer', () => ({ n: 1, b: detached() })],
    ['a byte view over a detached buffer, as the row', detached],
    ['a Proxy whose get trap throws', () => new Proxy({ n: 1 }, { get: boom })],
    ['a strict-mode arguments object', () => (function (_a: number) { return arguments })(1)],
  ]
  const bad: string[] = []
  for (const [name, make] of cases) {
    const rt = new Runtime()
    const s = $({ k: make(), z: { n: 0 } }, { runtime: rt })
    const before = s.filter(() => true)
    let told = 0
    before.sink({ apply() { told++ } })
    let v: any
    const recs: string[] = []
    try {
      rt.batch(() => {
        s.at('z').at('n').set(1) // a write above: the view made next keeps a birth
        v = s.filter(() => true)
        v[node].connect({ wantsOrder: false, origin: null, apply: (b: any) => recs.push(...b.rows.map((d: any) => `${d.op} ${String(d.key)}`)) })
        s.at('k').set(make()) // written whole
      })
    } catch (e: any) {
      bad.push(`${name}: ${(e.errors?.[0] ?? e).message}`)
      continue
    }
    if (told !== 1) bad.push(`${name}: the view made before was told ${told} commits`)
    if (recs.join() !== 'update k') bad.push(`${name}: the view made in the batch was told [${recs.join(', ')}]`)
    if (v[node].snapshot().get('k') !== s[node].snapshot().get('k')) bad.push(`${name}: the view made in the batch does not hold the source's row`)
  }
  assert.deepStrictEqual(bad, [])
})

// The same compare over a row that reaches one object by many paths: each
// of its 20 levels holds the next twice, so the row has 2^20 paths to its
// last object. The walk is bounded in work too (counted by a getter on
// that object): past the bound the row counts as changed.
test('a view made inside a batch over rows that reach one object by a million paths: the commit\'s compare reads a bounded part of them (counted)', () => {
  let reads = 0
  const shared = (levels: number) => {
    let x: any = {
      get v() {
        reads++
        return 1
      },
    }
    for (let i = 0; i < levels; i++) x = { a: x, b: x }
    return x
  }
  const rt = new Runtime()
  const s = $({ k: { n: 1 } }, { runtime: rt })
  const m = s.map((r: KRow) => ({ n: r.n, d: shared(20) }))
  let told = 0
  s.filter(() => true).sink({ apply() { told++ } })
  let v: any
  rt.batch(() => {
    s.at('k').at('n').set(2) // a write above: the view made next keeps a birth
    v = m.filter(() => true)
  })
  assert.strictEqual(told, 1)
  assert.strictEqual(v.rowCount(), 1)
  assert.ok(reads < 100_000, `the compare read the shared object ${reads} times`)
})

// Past 1,000 steps the compare remembers the pairs of objects that finished
// comparing the same, so a row whose objects are reached by many paths (a
// DAG) costs in proportion to its objects, not its paths: an unchanged row
// of 14 such levels (2^14 paths to its last object, past the work bound)
// is the same, and gives no update. Before, each compare walked 10,000
// steps of it and counted it as changed.
test('a view made inside a batch over a map whose rows are DAGs 14 levels deep is given no update for a row whose content did not change, and one for a row written after its making', () => {
  let reads = 0
  const dag = (levels: number) => {
    let x: any = {
      get v() {
        reads++
        return 1
      },
    }
    for (let i = 0; i < levels; i++) x = { a: x, b: x }
    return x
  }
  const rt = new Runtime()
  const s = $({ k: { n: 1 }, y: { n: 2 }, z: { n: 0 } }, { runtime: rt })
  const m = s.map((r: KRow) => ({ n: r.n, d: dag(14) }))
  let told = 0
  s.filter(() => true).sink({ apply() { told++ } })
  const recs: string[] = []
  let v: any
  rt.batch(() => {
    s.at('z').at('n').set(1) // a write to one row: the view made next keeps a birth
    v = m.filter(() => true)
    v[node].connect({ wantsOrder: false, origin: null, apply: (b: any) => recs.push(...b.rows.map((d: any) => `${d.op} ${String(d.key)}`)) })
    s.at('y').at('n').set(5) // and one after its making
    reads = 0
  })
  assert.strictEqual(told, 1)
  assert.deepStrictEqual(recs, ['update y']) // k and z did not change since the making
  assert.strictEqual(v.rowCount(), 3)
  // each unchanged row's compare reads the getter of both rows' last object
  // at each path until it has taken 1,000 steps (about 1,000 reads), then
  // remembers the pair; the work bound alone read it about 10,000 times a
  // row, and every path would be 2 x 16,384
  assert.ok(reads < 3_000, `the compare read the shared object ${reads} times`)
})

// A pair is remembered only once it finished comparing the same. A pair
// still being compared, met again through a cycle, is walked again to the
// depth bound, as below 1,000 steps: an unchanged row whose cycle comes
// after 1,000 steps counts as changed (an update), as one whose cycle
// comes first does.
test('a view made inside a batch over rows whose cycle the compare meets after 1,000 steps: the row counts as changed, as before 1,000', () => {
  const cyclic = () => {
    const o: any = { i: 0 }
    o.next = { i: 1, next: { i: 2, next: o } }
    return o
  }
  const many = () => Array.from({ length: 1_200 }, (_, i) => ({ i }))
  const shapes: [string, () => any][] = [
    ['the cycle first', () => ({ c: cyclic(), big: many() })],
    ['the cycle after 1,200 objects', () => ({ big: many(), c: cyclic() })],
  ]
  for (const [name, make] of shapes) {
    const rt = new Runtime()
    const s = $({ k: { n: 1 }, z: { n: 0 } }, { runtime: rt })
    const m = s.map((r: KRow, key: string) => (key === 'z' ? { n: r.n } : make()))
    const recs: string[] = []
    rt.batch(() => {
      s.at('z').at('n').set(1) // a write above: the view made next keeps a birth
      const v = m.filter(() => true)
      v[node].connect({ wantsOrder: false, origin: null, apply: (b: any) => recs.push(...b.rows.map((d: any) => `${d.op} ${String(d.key)}`)) })
    })
    assert.deepStrictEqual(recs, ['update k'], name)
  }
})

// The compare at the commit reads every own key of an array or a plain
// object: a symbol, a field that is not enumerable, an array's named field,
// and an array's holes (a hole is a key that is not there). A whole-row
// write that changes only one of these is a change: the source sends an
// update, and a view made in the batch must take it.
test('a view made inside a batch takes a whole-row write that changes only a symbol-keyed field, a field that is not enumerable, an array\'s named field, or a hole into undefined', () => {
  const sym = Symbol('s')
  const hidden = (h: number) => Object.defineProperty({ n: 1 }, 'h', { value: h, enumerable: false })
  const cases: [string, () => any, () => any, (r: any) => unknown][] = [
    ['a symbol-keyed field', () => ({ n: 1, [sym]: 1 }), () => ({ n: 1, [sym]: 2 }), (r) => r[sym]],
    ['a field that is not enumerable', () => hidden(1), () => hidden(2), (r) => r.h],
    ["an array's named field", () => ({ n: 1, a: Object.assign([1], { tag: 'x' }) }), () => ({ n: 1, a: Object.assign([1], { tag: 'y' }) }), (r) => r.a.tag],
    ['a hole into undefined', () => ({ n: 1, a: [1, , 3] }), () => ({ n: 1, a: [1, undefined, 3] }), (r) => 1 in r.a],
  ]
  const bad: string[] = []
  for (const [name, before, after, read] of cases) {
    const rt = new Runtime()
    const s = $({ k: before(), z: { n: 0 } }, { runtime: rt })
    const recs: string[] = []
    let v: any
    rt.batch(() => {
      s.at('z').at('n').set(1) // a write above: the views made next keep a birth
      v = s.filter(() => true)
      conform(v[node])
      heard(s.filter(() => true), (r: any) => recs.push(`${r.type} ${r.key}`))
      s.at('k').set(after())
    })
    const want = s[node].snapshot().get('k')
    const got = v[node].snapshot().get('k')
    if (got !== want) bad.push(`${name}: the view holds ${String(read(got))}, the source ${String(read(want))}`)
    if (recs.slice(1).join() !== 'update k') bad.push(`${name}: a view heard from its making in the batch was told [${recs.slice(1).join(', ')}]`)
  }
  assert.deepStrictEqual(bad, [])
})

test('data 5: a view made between two notices of a take is given no update for a row whose content did not change since its making; what it reads of the backing, counted', () => {
  const rows: Record<string, { v: number }> = {}
  for (let i = 0; i < 100; i++) rows['k' + i] = { v: i }
  const b = new RefBacking({ rows })
  const X = backed(b)
  X.sink({ apply() {} }) // data listens from the first take on
  b.take()
  b.set('k0', { v: -1 }) // told before the making
  b.set('k1', { v: 50 }) // told after it, but the backing shows it already (B1)
  const real = (b as any).teller
  const given: any[] = []
  const recs: any[] = []
  let f: any
  let made = false
  let atMaking = { pass: 0, read: 0 }
  ;(b as any).teller = {
    begin: (bytes: Uint8Array) => real.begin(bytes),
    again: (...a: unknown[]) => real.again(...a),
    end: () => real.end(),
    abort: (why: string) => real.abort(why),
    notice: (...a: unknown[]) => {
      real.notice(...a)
      if (made) return
      made = true
      atMaking = { pass: b.calls.pass, read: b.calls.read }
      f = X.filter((r: any) => r.v >= 0)
      f[node].connect({ wantsOrder: true, origin: null, apply: (bt: any) => given.push(...bt.rows) })
      heard(X, (r: any) => recs.push(r))
    },
  }
  const before = { pass: b.calls.pass, read: b.calls.read }
  b.take()
  ;(b as any).teller = real
  assert.ok(made)
  // the first states held the whole take: the commit gives nothing
  assert.deepStrictEqual(given, [])
  assert.deepStrictEqual(recs.slice(1), [])
  assert.strictEqual(f.rowCount(), 99)
  assert.deepStrictEqual(f.at('k1')[value], { v: 50 })
  // Counted: the take reads the backing by passes only. Each of the two
  // views reads the whole source once at its making (the filter's first
  // state, the values view's records); their births share one pass at the making (no write
  // came between) and one at the commit. No read by key.
  assert.deepStrictEqual(
    { pass: b.calls.pass - before.pass, read: b.calls.read - before.read },
    { pass: 4, read: 0 },
  )
  assert.deepStrictEqual({ pass: atMaking.pass - before.pass, read: atMaking.read - before.read }, { pass: 0, read: 0 })
})

// A view made inside a batch keeps what its parents gave at its making
// (its birth) until the commit. Views made over one parent while no write
// comes between their makings share one copy of its rows, and at the commit
// one copy of what it gives then and one batch of its change.
test('views made inside a batch over one parent, with no write between their makings, share one copy of its rows and one batch at the commit (counted)', () => {
  const rows: Record<string, KRow> = {}
  for (let i = 0; i < 20; i++) rows['k' + i] = { n: i }
  const s = $(rows)
  const n = s[node]
  let snaps = 0
  const snapshot = n.snapshot.bind(n)
  n.snapshot = () => {
    snaps++
    return snapshot()
  }
  const first: any[] = []
  const second: any[] = []
  let atMaking = -1
  batch(() => {
    s.at('k0').at('n').set(-1)
    snaps = 0
    for (let i = 0; i < 10; i++) first.push(s.filter((r: KRow) => r.n > i))
    s.at('k1').at('n').set(50) // a write between: the next views take another copy
    for (let i = 0; i < 5; i++) second.push(s.filter((r: KRow) => r.n > i))
    atMaking = snaps
    const births = (vs: any[]) => new Set(vs.map((v) => v[node].birth[0]))
    assert.strictEqual(births(first).size, 1)
    assert.strictEqual(births(second).size, 1)
    assert.notStrictEqual([...births(first)][0], [...births(second)][0])
    snaps = 0
  })
  // two copies at the making, one for each run of makings; one at the commit
  assert.strictEqual(atMaking, 2)
  assert.strictEqual(snaps, 1)
  for (const v of [...first, ...second]) assert.strictEqual(v[node].birth, null)
  // each took the batch once: it reads as the same view made now
  const all = [...first, ...second]
  all.forEach((v, j) => {
    const i = j < 10 ? j : j - 10
    assert.deepStrictEqual(v[value], s.filter((r: KRow) => r.n > i)[value])
  })
  // over a take: ten views made between two notices read the backing once
  // each for their first states, once for their births, once at the commit
  const b = new RefBacking({ rows })
  const X = backed(b)
  X.sink({ apply() {} })
  b.take()
  b.set('k0', { n: -1 })
  b.set('k1', { n: 50 })
  const real = (b as any).teller
  const views: any[] = []
  ;(b as any).teller = {
    begin: (bytes: Uint8Array) => real.begin(bytes),
    again: (...a: unknown[]) => real.again(...a),
    end: () => real.end(),
    abort: (why: string) => real.abort(why),
    notice: (...a: unknown[]) => {
      real.notice(...a)
      if (views.length > 0) return
      for (let i = 0; i < 10; i++) views.push(X.filter((r: KRow) => r.n > i))
    },
  }
  const passes = b.calls.pass
  b.take()
  ;(b as any).teller = real
  assert.strictEqual(views.length, 10)
  assert.strictEqual(b.calls.pass - passes, 12)
  const now = Object.values({ ...rows, k0: { n: -1 }, k1: { n: 50 } })
  assert.deepStrictEqual(
    views.map((v) => v.rowCount()),
    views.map((_v, i) => now.filter((r) => r.n > i).length),
  )
})

// A batch queued by an effect runs while a write to S waits behind it in
// the queue, so a view made in it over S keeps a birth. When the batch
// writes nothing and the waiting write changes nothing, no commit comes to
// take the birth. The flush drops it at its end, with the shared copy of
// S's rows: nothing is held until some later commit.
test('after a batch queued by an effect and a queued write that changes nothing, the runtime holds no birth and no copy of a parent\'s rows (counted)', () => {
  const rows = () => {
    const o: Record<string, KRow> = {}
    for (let i = 0; i < 50; i++) o['k' + i] = { n: i }
    return o
  }
  const held = (rt: any, vs: any[]) => ({
    sharedBirths: rt.sharedBirths === null ? 0 : rt.sharedBirths.size,
    sharedNow: rt.sharedNow === null ? 0 : rt.sharedNow.size,
    born: rt.born === null ? 0 : rt.born.length,
    births: vs.filter((v) => v[node].birth !== null).length,
  })
  const none = { sharedBirths: 0, sharedNow: 0, born: 0, births: 0 }
  const shapes: [string, (s: any) => void][] = [
    ['a write of the value already there', (s) => s.at('k1').at('n').set(1)],
    ['a remove of a key that is not there', (s) => s.at('nope').remove()],
  ]
  for (const [name, noop] of shapes) {
    const rt = new Runtime()
    const s = $(rows(), { runtime: rt })
    const c = $({ t: 0 }, { runtime: rt })
    const vs: any[] = []
    c.sink({
      apply() {
        rt.batch(() => {
          vs.push(s.filter((r: KRow) => r.n > 10), s.sum('n'))
        })
        noop(s) // queued behind the batch
      },
    })
    c.at('t').set(1)
    assert.strictEqual(vs.length, 2, name)
    assert.deepStrictEqual(held(rt, vs), none, name)
    // and a later commit gives them nothing more
    s.at('k20').at('n').set(100)
    assert.strictEqual(vs[0].rowCount(), 39, name)
    assert.strictEqual(vs[1][value], 1225 - 20 + 100, name)
  }
})

test('a view made inside a batch whose function throws at the batch\'s commit is isolated as any view: a filter leaves the row out (as one made after the batch whose function says no), a sort is stopped; the commit completes (SCHEDULE 5)', () => {
  const pred = (r: any) => r.w.v > 1 // throws on a row whose w is null
  const safe = (r: any) => {
    try {
      return pred(r)
    } catch {
      return false
    }
  }
  const rows = { x: { w: { v: 1 } }, y: { w: { v: 2 } } }
  const rt = new Runtime()
  const s = $(rows, { runtime: rt })
  const before = s.filter((r: any) => r.w !== null)
  conform(before[node])
  const told: string[] = []
  before.sink({ apply: (b: any) => void told.push(...b.rows.map((d: any) => `${d.op} ${d.key}`)) })
  let f: any = null
  let o: any = null
  assert.throws(
    () =>
      rt.batch(() => {
        s.at('z').set({ w: { v: 3 } }) // a write above: the views made next keep a birth
        f = s.filter(pred)
        o = s.az((a: any, b: any) => a.w.v - b.w.v)
        conform(f[node])
        conform(o[node])
        s.at('q').set({ w: null }) // the function throws on q at the commit
        s.at('y').set({ w: { v: 0 } })
      }),
    (e: any) =>
      e instanceof AggregateError &&
      e.message === 'data: 2 view(s) failed during commit' &&
      /^data: az view threw during a commit and is stopped/.test(e.errors[0].message) &&
      e.errors[1].message === 'data: filter threw on row "q" — left out of that view until the row changes',
  )
  assert.strictEqual(o[node].disposed, true)
  assert.strictEqual(f[node].birth, null)
  assert.deepStrictEqual(told, ['add z', 'update y']) // a view made before took the commit
  // the same filter made after the batch on a twin runtime, its function
  // saying no where this one throws: the same rows, and the same batches
  const rt2 = new Runtime()
  const s2 = $(rows, { runtime: rt2 })
  s2.at('z').set({ w: { v: 3 } })
  s2.at('q').set({ w: null })
  s2.at('y').set({ w: { v: 0 } })
  const f2 = s2.filter(safe)
  assert.deepStrictEqual(f[value], f2[value])
  const a: string[] = []
  const b: string[] = []
  f.sink({ apply: (x: any) => void a.push(...x.rows.map((d: any) => `${d.op} ${d.key}`)) })
  f2.sink({ apply: (x: any) => void b.push(...x.rows.map((d: any) => `${d.op} ${d.key}`)) })
  for (const t of [s, s2]) {
    t.at('q').set({ w: { v: 5 } }) // the left-out row is asked again, and comes in
    t.at('x').set({ w: { v: 7 } })
  }
  assert.deepStrictEqual(a, ['add q', 'add x'])
  assert.deepStrictEqual(a, b)
  assert.deepStrictEqual(f[value], f2[value])
})

test('a flush that ends at the cascade cap leaves no birth: the views made in its last batch took that batch\'s commit, and a later write tells them once (conform), as views made after it on a twin runtime (SCHEDULE 5)', () => {
  // SCHEDULE 5 (clause 5): the cap fires between commits and drops the
  // rest of the queued cascade. So the last batch that ran has committed,
  // and the views made in it took it at that commit (no birth is left);
  // the batch queued after it never runs. (Until SCHEDULE 5 the cap fired
  // with that batch's writes not yet committed, and its views kept their
  // births for the next commit.)
  const rt = new Runtime()
  const s = $({ a: { n: 0 }, b: { n: 100 } }, { runtime: rt })
  const c = $({ z: 0 }, { runtime: rt })
  let i = 0
  let f: any = null
  let v: any = null
  let stop = false
  c.sink({
    apply() {
      if (stop) return
      rt.batch(() => {
        i++
        v?.dispose() // only the last batch's views stay
        f?.dispose()
        s.at('k' + i).set({ n: i }) // a write above: the views made next keep a birth
        f = s.filter(() => true)
        conform(f[node])
        v = f.sum('n')
        c.at('z').set(i) // and so on, past the cap
      })
    },
  })
  assert.throws(() => c.at('z').set(-1), /re-entrant write cascade exceeded/)
  stop = true
  assert.strictEqual(i, 500) // the 501st batch was queued, and dropped
  assert.strictEqual(c.z[value], 500)
  assert.strictEqual(f[node].birth, null)
  assert.strictEqual(v[node].birth, null)
  // the same views made after the batch, on a twin runtime
  const rt2 = new Runtime()
  const s2 = $(s[value], { runtime: rt2 })
  const f2 = s2.filter(() => true)
  const v2 = f2.sum('n')
  assert.deepStrictEqual(f[value], f2[value])
  const told: string[] = []
  const told2: string[] = []
  f[node].connect({ wantsOrder: false, origin: null, apply: (b: any) => told.push(...b.rows.map((d: any) => `${d.op} ${String(d.key)}`)) })
  f2[node].connect({ wantsOrder: false, origin: null, apply: (b: any) => told2.push(...b.rows.map((d: any) => `${d.op} ${String(d.key)}`)) })
  s.at('b').at('n').set(101) // conform() throws here on an illegal batch
  s2.at('b').at('n').set(101)
  assert.deepStrictEqual(told, ['update b']) // k500 is in f's first state already
  assert.deepStrictEqual(told, told2)
  assert.strictEqual(v[value], 101 + (500 * 501) / 2) // 125,351
  assert.strictEqual(v[value], v2[value])
  assert.strictEqual(v[value], s.sum('n')[value])
})

test('the cascade cap drops what its dropped writes left: no birth waits for them, and their source counts none queued (SCHEDULE 5)', () => {
  // Each round an effect queues a batch that makes a view over s, then a
  // write to s, then the next round's write. `pad` writes first shift where
  // the cap falls: with 4 it falls just after a batch ran and before its
  // write to s, so the view made in that batch kept a birth for a write the
  // cap drops. Each queued write counts on its source until it runs.
  for (let pad = 0; pad < 5; pad++) {
    const rt = new Runtime()
    const s = $({ a: { n: 0 } }, { runtime: rt })
    const c = $({ z: 0 }, { runtime: rt })
    const d = $({ p: 0 }, { runtime: rt })
    let i = 0
    let f: any = null
    let stop = false
    let first = true
    c.sink({
      apply() {
        if (stop) return
        if (first) {
          first = false
          for (let j = 0; j < pad; j++) d.at('p').set(j + 1)
        }
        i++
        rt.batch(() => {
          f?.dispose()
          f = s.filter(() => true) // made while s has a write in the queue
          conform(f[node])
        })
        s.at('k' + i).set({ n: i })
        c.at('z').set(i)
      },
    })
    assert.throws(() => c.at('z').set(-1), /re-entrant write cascade exceeded/, `pad ${pad}`)
    stop = true
    assert.strictEqual(f[node].birth, null, `pad ${pad}: a view kept a birth for a write the cap dropped`)
    assert.strictEqual(s[node].queued, 0, `pad ${pad}: s counts a write the cap dropped`)
    // a view made in a batch with no write holds no birth
    let g: any = null
    rt.batch(() => {
      g = s.filter(() => true)
    })
    assert.strictEqual(g[node].birth, null, `pad ${pad}`)
    // and the views take the next write once, as ones made after it on a twin runtime
    const s2 = $(s[value], { runtime: new Runtime() })
    const f2 = s2.filter(() => true)
    assert.deepStrictEqual(f[value], f2[value], `pad ${pad}`)
    s.at('x').set({ n: -1 })
    s2.at('x').set({ n: -1 })
    assert.deepStrictEqual([f[value], g[value]], [f2[value], f2[value]], `pad ${pad}`)
  }
})

test('the cascade cap keeps the errors its flush collected before it: a view stopped and a row left out ride on the cap\'s error, which is thrown alone (clauses 4 and 5)', () => {
  // In one flush that ends at the cap, a sort whose comparator throws is
  // stopped and a filter that throws on a row leaves it out (clause 4).
  // Before the fix the cap threw its own error alone: both were lost, and
  // the sort stopped with nothing to say so.
  const rt = new Runtime()
  const c = $({ z: 0 }, { runtime: rt })
  const s = $({ a: { n: 1 }, b: { n: 2 } }, { runtime: rt })
  let bad = false
  const cmpErr = new Error('the comparator threw')
  const predErr = new Error('the predicate threw')
  const sorted = s.az((x: any, y: any) => {
    if (bad) throw cmpErr
    return x.n - y.n
  })
  const filt = s.filter((r: any) => {
    if (bad && r.n === 9) throw predErr
    return true
  })
  let stop = false
  let i = 0
  c.sink({
    apply() {
      if (stop) return
      i++
      if (i === 1) {
        bad = true
        s.at('a').set({ n: 9 }) // queued: the sort is stopped, the filter leaves a out
      }
      c.at('z').set(i) // and so on, past the cap
    },
  })
  assert.throws(
    () => c.at('z').set(-1),
    (e: any) => {
      // thrown alone, never inside an AggregateError: fero's main tells a
      // cut write loop by exactly this shape and this message's start
      assert.ok(e instanceof Error && !(e instanceof AggregateError))
      assert.match(e.message, /^data: re-entrant write cascade exceeded (\d+) commits/)
      assert.match(e.message, /^data: re-entrant write cascade exceeded 1000 commits and queued writes, counted together — cycle\?$/)
      const before = e.cause
      assert.ok(before instanceof AggregateError)
      assert.strictEqual(before.message, 'data: 2 error(s) in the flush before the cascade cap')
      assert.strictEqual(before.errors.length, 2)
      assert.strictEqual(before.errors[0].cause, cmpErr)
      assert.match(before.errors[0].message, /az view threw during a commit and is stopped/)
      assert.strictEqual(before.errors[1].cause, predErr)
      assert.match(before.errors[1].message, /filter threw on row "a"/)
      return true
    },
  )
  stop = true
  assert.strictEqual(sorted[node].disposed, true)
  assert.deepStrictEqual(filt[value], { b: { n: 2 } })
  // with no error before it, the cap's error is thrown alone, as before
  let j = 0
  const c2 = $({ z: 0 }, { runtime: rt })
  c2.sink({ apply: () => void (j < 2000 && c2.at('z').set(++j)) })
  assert.throws(
    () => c2.at('z').set(-1),
    (e: any) => !(e instanceof AggregateError) && /^data: re-entrant write cascade exceeded 1000 commits/.test(e.message) && e.cause === undefined,
  )
  assert.strictEqual(c2.z[value], 500) // it counts each commit and each queued write run
})

// data 4's own: a write-free batch queued by an effect defers its attaches
// to the next commit of the flush (clause 7); when the cascade cap came
// before that commit, they waited for a later write on the runtime, and
// their errors were never thrown. Now they run before the cap's error is
// thrown, each isolated, their errors on its `cause`, and a write one of
// them asks for is dropped with the rest of the cascade.
test('the cascade cap runs the attaches a write-free queued batch asked for just before it, each isolated, their errors on its cause, and drops the writes they ask for (clauses 4, 5 and 7)', () => {
  // Each round an effect queues a write-free batch that asks for a sink
  // whose init writes and throws, and a sink that attaches, then the next
  // round's write. `pad` writes first shift where the cap falls: with one
  // of them it falls just after such a batch ran, before any commit could
  // run its attaches.
  let hit = 0
  for (let pad = 0; pad < 5; pad++) {
    const rt = new Runtime()
    const c = $({ z: 0 }, { runtime: rt })
    const d = $({ p: 0 }, { runtime: rt })
    const s = $({ a: { n: 0 } }, { runtime: rt })
    let asked = 0
    let inits = 0
    let applies = 0
    let stop = false
    let first = true
    let lastRan = false // the last thing the cascade ran was such a batch
    c.sink({
      apply() {
        if (stop) return
        lastRan = false
        if (first) {
          first = false
          for (let j = 0; j < pad; j++) d.at('p').set(j + 1)
        }
        rt.batch(() => {
          const n = ++asked
          lastRan = true
          s.sink({
            init() {
              inits++
              s.at('w' + n).set({ n }) // queued: the cascade's
              throw new Error('init ' + n)
            },
            apply() {},
          })
          s.sink({ init: () => void inits++, apply: () => void applies++ }) // attached
        })
        c.at('z').set(asked)
      },
    })
    assert.throws(
      () => c.at('z').set(-1),
      (e: any) => {
        assert.ok(!(e instanceof AggregateError), `pad ${pad}: thrown alone`)
        assert.match(e.message, /^data: re-entrant write cascade exceeded 1000 commits/)
        const errs = (e.cause as AggregateError).errors.filter((x: any) => /^init \d+$/.test(x.message))
        assert.deepStrictEqual(errs.map((x: any) => x.message), Array.from({ length: asked }, (_, i) => 'init ' + (i + 1)), `pad ${pad}: every attach ran, once, in order`)
        return true
      },
    )
    stop = true
    if (lastRan) hit++
    assert.strictEqual(inits, 2 * asked, `pad ${pad}: no attach waits after the cap`)
    // the writes the attaches asked for after the last commit were dropped
    // with the cascade: a later write starts clean, and every sink is told it once
    const rows = Object.keys(s[value]).length
    applies = 0
    d.at('p').set(-1)
    assert.strictEqual(inits, 2 * asked)
    assert.strictEqual(Object.keys(s[value]).length, rows, `pad ${pad}: a dropped write ran later`)
    s.at('x').set({ n: -1 })
    assert.strictEqual(applies, asked, `pad ${pad}`)
  }
  assert.strictEqual(hit, 1, 'one pad puts such a batch last before the cap')
})

test('a write-free batch runs its deferred attaches each isolated: a sink whose init throws does not stop the ones after it, and its error is thrown in clause 4\'s AggregateError (clauses 4 and 7)', () => {
  // Before the fix the first attach that threw stopped the rest: the second
  // sink's handle looked live and never attached, so no later write reached it.
  const rt = new Runtime()
  const s = $({ a: 1 }, { runtime: rt })
  const initErr = new Error('the init threw')
  const inits: unknown[] = []
  let applied = 0
  assert.throws(
    () =>
      rt.batch(() => {
        s.sink({ init: () => { throw initErr }, apply: () => {} })
        s.sink({ init: (m: Map<string, unknown>) => inits.push([...m]), apply: () => void applied++ })
        s.connect([]) // a third, of another kind
      }),
    (e: any) => e instanceof AggregateError && e.errors.length === 1 && e.errors[0] === initErr && e.message === 'data: 1 attach(es) failed when the batch closed',
  )
  assert.deepStrictEqual(inits, [[['a', 1]]]) // the second attached, at the batch's close
  s.at('a').set(2)
  assert.strictEqual(applied, 1)
})

test('batch(fn): when fn throws and closing the batch throws too, both come in one AggregateError, fn\'s first, each whole; when only one throws, it is thrown as it was', () => {
  // Before the fix the close's error took the place of fn's own: the
  // throw that a caller's code made was lost.
  const both = "data: the batch's function threw, and closing the batch threw too: both errors are here, the function's first"
  const rt = new Runtime()
  // write-free: an attach asked for in fn fails as the batch closes
  {
    const s = $({ a: 1 }, { runtime: rt })
    const own = new Error('fn threw')
    const initErr = new Error('the init threw')
    assert.throws(
      () =>
        rt.batch(() => {
          s.sink({ init: () => { throw initErr }, apply: () => {} })
          throw own
        }),
      (e: any) =>
        e instanceof AggregateError &&
        e.message === both &&
        e.errors.length === 2 &&
        e.errors[0] === own &&
        e.errors[1] instanceof AggregateError &&
        e.errors[1].message === 'data: 1 attach(es) failed when the batch closed' &&
        e.errors[1].errors[0] === initErr,
    )
  }
  // a write in fn, whose sink throws as the batch commits
  {
    const s = $({ a: 1 }, { runtime: rt })
    const own = new Error('fn threw')
    const sinkErr = new Error('the sink threw')
    s.sink({ apply: () => { throw sinkErr } })
    assert.throws(
      () =>
        rt.batch(() => {
          s.at('a').set(2)
          throw own
        }),
      (e: any) =>
        e instanceof AggregateError &&
        e.message === both &&
        e.errors.length === 2 &&
        e.errors[0] === own &&
        e.errors[1] instanceof AggregateError &&
        e.errors[1].errors.length === 1 &&
        e.errors[1].errors[0] === sinkErr,
    )
    assert.strictEqual(s.a[value], 2) // the write committed
  }
  // the cascade cap's error, whole: thrown alone by the flush, it stays one
  // error inside, not flattened
  {
    const c = $({ z: 0 }, { runtime: rt })
    const own = new Error('fn threw')
    let loop = true
    c.sink({ apply: () => void (loop && c.at('z').set(c.z[value] + 1)) })
    assert.throws(
      () =>
        rt.batch(() => {
          c.at('z').set(1)
          throw own
        }),
      (e: any) =>
        e instanceof AggregateError &&
        e.message === both &&
        e.errors.length === 2 &&
        e.errors[0] === own &&
        !(e.errors[1] instanceof AggregateError) &&
        /^data: re-entrant write cascade exceeded 1000 commits/.test(e.errors[1].message),
    )
    loop = false
  }
  // only fn throws, or only the close: thrown as it was
  {
    const s = $({ a: 1 }, { runtime: rt })
    const own = new Error('fn threw')
    assert.throws(
      () =>
        rt.batch(() => {
          s.at('a').set(2)
          throw own
        }),
      (e: unknown) => e === own,
    )
    assert.strictEqual(s.a[value], 2) // the write committed
    const sinkErr = new Error('the sink threw')
    s.sink({ apply: () => { throw sinkErr } })
    assert.throws(
      () => rt.batch(() => s.at('a').set(3)),
      (e: any) => e instanceof AggregateError && e.errors.length === 1 && e.errors[0] === sinkErr && e.message !== both,
    )
  }
})

test('a write queued by an attach that runs at the end of a flush runs in that flush (clauses 5 and 7)', () => {
  // An effect queues a batch that only makes a sink: no commit is left for
  // its attach, so it runs at the end of the flush, and its init writes.
  // That write used to wait in the queue until some later write, on any
  // source, ran it; and a view made in such a batch never got made.
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 2 } } as Record<string, { n: number }>, { runtime: rt })
  const T = $({ x: 0 }, { runtime: rt })
  const C = $({ t: 0 }, { runtime: rt })
  const seen: unknown[] = []
  T.sink({ apply: (b: any) => seen.push(b.rows.map((r: any) => r.op + ' ' + r.key).join()) })
  let V: any = null
  C.sink({
    apply() {
      rt.batch(() => {
        S.sink({ init() { T.at('x').set(1) }, apply() {} })
        S.sink({ init() { rt.batch(() => { S.at('a').at('n').set(10); V = S.filter((r) => r.n > 5) }) }, apply() {} })
      })
    },
  })
  C.at('t').set(1)
  assert.strictEqual(T.x[value], 1) // written before the flush returned
  assert.deepStrictEqual(seen, ['update x']) // and committed, its sink told
  assert.strictEqual((rt as any).queue.length, 0)
  assert.strictEqual(T[node].queued, 0)
  assert.strictEqual(S.a.n[value], 10)
  assert.notStrictEqual(V, null) // the view was made
  conform(V[node])
  assert.deepStrictEqual(Object.keys(V[value]), ['a'])
})

test('a queued write that throws does not strand the queue: the writes after it run in the same flush, in order, and its error is thrown at the end (clauses 4 and 5)', () => {
  // An effect's deep write at a missing path refuses. It used to leave the
  // flush at once: the write queued after it waited for some later write,
  // and a view over it (here a between whose bounds it sets) stayed behind.
  const rt = new Runtime()
  const d = $({ a: { val: 100 }, b: { val: 500 }, c: { val: 900 } } as Record<string, { val: number }>, { runtime: rt })
  const C = $({ w: [0, 1000] as number[] }, { runtime: rt })
  const T = $({ t: { x: 1 } } as Record<string, { x: number }>, { runtime: rt })
  const B = d.between('val', C.at('w'))
  const got: string[] = []
  B.sink({ apply: (b: any) => got.push(b.rows.map((r: any) => r.op + ' ' + r.key).join()) })
  const order: string[] = []
  T.sink({ apply: () => order.push('T') })
  let step = 0
  C.sink({
    apply() {
      step++
      if (step !== 1) return
      T.at('missing').at('x').set(2) // queued; refuses when it runs
      C.at('w').set([0, 1000]) // queued after it
      T.at('t').at('x').set(3) // and one more
    },
  })
  assert.throws(
    () => C.at('w').set([0, 200]),
    (e: any) => !(e instanceof AggregateError) && /^data: deep write at \[missing\.x\]/.test(e.message),
  )
  assert.deepStrictEqual(C.w[value], [0, 1000]) // the write after the throw ran
  assert.strictEqual(T.t.x[value], 3) // and the one after that
  assert.deepStrictEqual(order, ['T'])
  assert.deepStrictEqual(got.map((g) => g.split(',').sort().join()), ['remove b,remove c', 'add b,add c'])
  assert.deepStrictEqual(Object.keys(B[value]).sort(), ['a', 'b', 'c'])
  conform(B[node])
  assert.strictEqual((rt as any).queue.length, 0)
  assert.strictEqual(C[node].queued, 0)
})

test('a queued write that throws keeps the errors of the flush with its own, in the order they came (clause 4)', () => {
  const rt = new Runtime()
  const S = $({ n: 0 }, { runtime: rt })
  const T = $({ t: { x: 1 } } as Record<string, { x: number }>, { runtime: rt })
  const fxErr = new Error('the effect threw')
  let step = 0
  S.sink({
    apply() {
      step++
      if (step !== 1) return
      T.at('missing').at('x').set(2)
      rt.batch(() => { T.at('t').at('x').set(5); throw new Error('the queued batch threw') })
      S.at('n').set(2)
    },
  })
  S.sink({ apply() { if (step === 1) throw fxErr } })
  assert.throws(
    () => S.at('n').set(1),
    (e: any) =>
      e instanceof AggregateError &&
      e.errors.length === 3 &&
      e.errors[0] === fxErr &&
      /^data: deep write at \[missing\.x\]/.test(e.errors[1].message) &&
      e.errors[2].message === 'the queued batch threw' &&
      e.message === 'data: 3 error(s) during commit: 2 queued write(s) threw, 1 effect(s) failed',
  )
  assert.strictEqual(T.t.x[value], 5) // the queued batch's write before its throw was kept and committed
  assert.strictEqual(S.n[value], 2) // the last queued write ran
  assert.strictEqual((rt as any).queue.length, 0)
})

test('data 5: a view made between two notices of a take applies that take once (it reads the backing, which shows the whole take)', () => {
  const b = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
  const X = backed(b)
  X.sink({ apply() {} }) // data listens from the first take on
  b.take()
  b.set('a', { v: 10 })
  b.set('c', { v: 30 })
  // the reference backing tells the take through a teller that makes the
  // views after the take's first notice
  const real = (b as any).teller
  const views: Record<string, any> = {}
  let made = false
  ;(b as any).teller = {
    begin: (bytes: Uint8Array) => real.begin(bytes),
    again: (...a: unknown[]) => real.again(...a),
    end: () => real.end(),
    abort: (why: string) => real.abort(why),
    notice: (...a: unknown[]) => {
      real.notice(...a)
      if (made) return
      made = true
      views.sum = X.sum('v')
      views.length = X.length()
      views.filter = X.filter((r: any) => r.v > 1)
      views.az = X.az('v')
      conformScalar(views.sum[node])
      conformScalar(views.length[node])
      conform(views.filter[node])
      conform(views.az[node])
    },
  }
  b.take()
  ;(b as any).teller = real
  assert.ok(made)
  const read = () => Object.fromEntries(Object.entries(views).map(([k, v]) => [k, JSON.parse(JSON.stringify(v[value]))]))
  const want = {
    sum: 42,
    length: 3,
    filter: { a: { v: 10 }, b: { v: 2 }, c: { v: 30 } },
    az: [{ v: 2 }, { v: 10 }, { v: 30 }],
  }
  assert.deepStrictEqual(read(), want)
  b.set('d', { v: 4 })
  b.take()
  assert.deepStrictEqual(read(), {
    sum: 46,
    length: 4,
    filter: { ...want.filter, d: { v: 4 } },
    az: [{ v: 2 }, { v: 4 }, { v: 10 }, { v: 30 }],
  })
})

// The fero site's café (2026-10-09): one cat's mood set to null made a filter's
// predicate throw, and from then on EVERY lane() call in the process rethrew it —
// later writes to the same source, a brand-new source and filter, even a source
// with no filter at all (they share the module's default runtime).
test('one throwing filter never stops later writes — the café repro (SCHEDULE clause 4, VERSION 5)', () => {
  const isHungry = (cat: any) => cat.mood === 'hungry'
  const a = $({}), la = lane(a), fa = a.filter(isHungry)
  la([{ type: 0, key: ['luna'], value: { mood: 'hungry' } }])
  assert.throws(() => la([{ type: 0, key: ['mochi'], value: null }]), (e: any) => e instanceof AggregateError && e.errors[0].cause instanceof TypeError)
  same(a[value], { luna: { mood: 'hungry' }, mochi: null }) // the write committed
  la([{ type: 0, key: ['luna'], value: { mood: 'sleepy' } }])
  same(fa[value], {})
  const b = $({}), lb = lane(b), fb = b.filter(isHungry)
  lb([{ type: 0, key: ['biscuit'], value: { mood: 'hungry' } }])
  same(fb[value], { biscuit: { mood: 'hungry' } })
  const c = $({})
  lane(c)([{ type: 0, key: ['x'], value: 1 }])
  same(c[value], { x: 1 })
  la([{ type: 0, key: ['mochi'], value: { mood: 'hungry' } }]) // the left-out row comes back
  same(fa[value], { mochi: { mood: 'hungry' } })
})

// DataNode attaches to its parents before the subclass seeds, so a view whose
// function threw while seeding stayed attached with nobody holding it: it
// settled on every later commit and re-ran the function that threw.
test('a view whose function throws while it is built fails loudly and leaves nothing attached', () => {
  const cats = $({ mochi: null, pip: null } as Record<string, any>)
  assert.throws(() => cats.filter((c: any) => c.mood === 'hungry'), TypeError)
  assert.throws(() => cats.map((c: any) => c.mood), TypeError)
  assert.throws(() => cats.za((x: any, y: any) => x.n - y.n), TypeError)
  same(cats[node].children.length, 0)
  lane(cats)([{ type: 0, key: ['nori'], value: null }]) // nothing hidden runs those functions again
  same(cats[value], { mochi: null, pip: null, nori: null })
})

// ── rowOf (data 5): one row by key, no handle kept ───────────────────────────
//
// fero's client reads its rows by key on every delta. get(key) keeps a child
// handle per key for the source's life; rowOf(target, key) gives what
// get(key)[value] gives and keeps nothing.

// Counts the handles made (every handle is a Proxy) and the writes to any
// Map (a handle's child cache is a Map, and grows only by set) while fn runs.
function counted(fn: () => void): { handles: number; mapSets: number } {
  const RealProxy = globalThis.Proxy
  const realSet = Map.prototype.set
  const n = { handles: 0, mapSets: 0 }
  globalThis.Proxy = new RealProxy(RealProxy, {
    construct(t, args) {
      n.handles++
      return Reflect.construct(t, args)
    },
  })
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    n.mapSets++
    return realSet.call(this, k, v)
  } as typeof Map.prototype.set
  try {
    fn()
  } finally {
    globalThis.Proxy = RealProxy
    Map.prototype.set = realSet
  }
  return n
}

test('data 5: rowOf(d, k) is the row d.get(k)[value] gives, by reference; a missing key gives undefined; a raw node reads the same', () => {
  const r = rows()
  const d = $(r)
  for (const k of ['a', 'b', 'c']) {
    assert.strictEqual(rowOf(d, k), d.at(k)[value])
    assert.strictEqual(rowOf(d, k), r[k]) // the row itself, never a copy
    assert.strictEqual(rowOf(d[node], k), r[k])
    assert.strictEqual(rowOf(handleFor(d[node]), k), r[k])
  }
  assert.strictEqual(rowOf(d, 'nope'), undefined)
  assert.strictEqual(rowOf(d, 'nope'), d.at('nope')[value])
  // a key named as a builtin or an operator is a row like any other
  const odd = $({ get: { n: 1 }, filter: { n: 2 }, then: { n: 3 } } as Record<string, { n: number }>)
  same([rowOf(odd, 'get'), rowOf(odd, 'filter'), rowOf(odd, 'then')], [{ n: 1 }, { n: 2 }, { n: 3 }])
  // after a write, the row the write made
  d.at('a').at('val').set(11)
  assert.strictEqual(rowOf(d, 'a'), d.at('a')[value])
  same(rowOf(d, 'a'), { region: 'north', val: 11 })
})

test('data 5: ten thousand rowOf reads of distinct keys make no lens and keep nothing; at(k) makes a lens a read and keeps none', () => {
  const init: Record<string, { n: number }> = {}
  for (let i = 0; i < 10_000; i++) init['k' + i] = { n: i }
  const d = $(init)
  const nodes = runtime().graph().length
  let sum = 0
  const byRowOf = counted(() => {
    for (let i = 0; i < 10_000; i++) sum += (rowOf(d, 'k' + i) as { n: number }).n
  })
  assert.strictEqual(sum, (9_999 * 10_000) / 2)
  same(byRowOf, { handles: 0, mapSets: 0 }) // no handle made, nothing cached
  assert.strictEqual(runtime().graph().length, nodes) // no node made
  same(d[node].children, []) // nothing subscribed
  // the instrument bites: d.at(k) makes two lenses a read (the step named
  // at, and the lens the call gives), and keeps none (the handle it replaced
  // made one a key and kept it in its child cache)
  const byAt = counted(() => {
    for (let i = 0; i < 10; i++) void d.at('k' + i)[value]
  })
  same(byAt, { handles: 20, mapSets: 0 })
  assert.notStrictEqual(d.at('k0'), d.at('k0')) // a new lens each time
})

test('data 5: rowOf gives undefined for a removed row once it is removed, and the row a batch wrote while the batch is open', () => {
  const d = $(rows())
  const north = d.filter((r: Row) => r.region === 'north')
  d.at('a').remove()
  assert.strictEqual(rowOf(d, 'a'), undefined)
  assert.strictEqual(rowOf(north, 'a'), undefined)
  const row = { region: 'north', val: 5 }
  batch(() => {
    d.at('z').set(row)
    d.at('c').remove()
    d.at('b').at('region').set('north')
    // a source reads its writes; a view gives what get(k)[value] gives in a batch
    assert.strictEqual(rowOf(d, 'z'), row)
    assert.strictEqual(rowOf(d, 'c'), undefined)
    for (const k of ['z', 'c', 'b', 'a']) assert.strictEqual(rowOf(north, k), north.at(k)[value], k)
    assert.strictEqual(rowOf(north, 'z'), row)
    assert.strictEqual(rowOf(north, 'c'), undefined)
    same(rowOf(north, 'b'), { region: 'north', val: 20 })
  })
  assert.strictEqual(rowOf(north, 'z'), row)
  same(rowOf(north, 'b'), { region: 'north', val: 20 })
})

test('data 5: rowOf takes keys as get() does: minted int keys as numbers or their text, an object-born source\'s keys as text', () => {
  const r = [{ v: 1 }, { v: 2 }, { v: 3 }]
  const arr = $(r)
  for (const k of [0, 1, 2, '0', '1', '2', 3, '3', -1, '-1', 1.5, '1.5', '', '01', 'x', NaN, 2 ** 32 + 1])
    assert.strictEqual(rowOf(arr, k as any), arr.at(String(k))[value], `array-born, key ${String(k)} (${typeof k})`)
  assert.strictEqual(rowOf(arr, 1), r[1])
  assert.strictEqual(rowOf(arr, '2'), r[2])
  assert.strictEqual(rowOf(arr, '01'), r[1]) // digits, as get() reads them
  const k = arr.insert({ v: 4 }) // a minted key
  assert.strictEqual(typeof k, 'number')
  same([rowOf(arr, k), rowOf(arr, String(k))], [{ v: 4 }, { v: 4 }])
  arr.at(0).remove() // the order is real now; keys stay
  assert.strictEqual(rowOf(arr, 0), undefined)
  assert.strictEqual(rowOf(arr, 1), r[1])
  // an object-born source: its keys are text, and a number reads as its text
  const obj = $({ '7': { v: 7 }, a: { v: 0 } } as Record<string, { v: number }>)
  const k2 = obj.insert({ v: 8 }) // text, on an object-born source
  for (const key of [7, '7', k2, Number(k2), 'a', 8, 'nope'])
    assert.strictEqual(rowOf(obj, key as any), obj.at(String(key))[value], `object-born, key ${String(key)} (${typeof key})`)
  same(rowOf(obj, 7), { v: 7 })
  // an array-born source's order stays virtual: a read makes nothing real
  const fresh = $([{ v: 1 }, { v: 2 }])
  void rowOf(fresh, 1)
  void rowOf(fresh, '1')
  assert.strictEqual(fresh[node].order, null)
})

test('data 5: rowOf with a Symbol or a BigInt key (keys the types refuse, but JavaScript can pass) answers as at(String(k)).get() does, on an array-born source too, never with a bare TypeError', () => {
  // The whole-number check of an array-born source's key ran `>>> 0` on the
  // key first, which throws on a Symbol or a BigInt ("Cannot convert a
  // Symbol value to a number"), where the handle's get(k) gave undefined or
  // the row (it read the key's text, as rowOf does; at() refuses such a key).
  const r = [{ v: 0 }, { v: 1 }, { v: 2 }]
  const arr = $(r)
  const obj = $({ '1': { v: 'one' }, a: { v: 'a' } } as Record<string, { v: unknown }>)
  const f = arr.filter(() => true)
  const keys: unknown[] = [Symbol('s'), Symbol.for('1'), 0n, 1n, 2n, 7n, -1n]
  for (const [name, h] of [['array-born', arr], ['object-born', obj], ['a filter over array-born', f]] as const)
    for (const k of keys) {
      const label = `${name}, key ${typeof k === 'bigint' ? `${k}n` : String(k)}`
      assert.strictEqual(rowOf(h, k as any), h.at(String(k))[value], label)
      assert.strictEqual(rowOf(h[node], k as any), h.at(String(k))[value], `${label} (raw node)`)
    }
  assert.strictEqual(rowOf(arr, 1n as any), r[1])
  assert.strictEqual(rowOf(arr, Symbol('s') as any), undefined)
  // and a read makes no order real (get() above made arr's real)
  const fresh = $([{ v: 0 }, { v: 1 }])
  assert.deepStrictEqual([rowOf(fresh, 1n as any), rowOf(fresh, Symbol('s') as any)], [{ v: 1 }, undefined])
  assert.strictEqual(fresh[node].order, null)
})

test('data 5: rowOf reads a raw array-born node as a source, turns a view\'s number key into text (an object-born view, a view of a backed source), and probes only whole numbers as an array-born source\'s keys', () => {
  // A raw SourceNode goes through the source's key handling, never a view's
  // number fallback: '', ' 1', '1e0', '0x1' and '-0' are no keys of an
  // array-born source (get() gives undefined), though Number() reads them
  // as 0 or 1.
  const arr = $([{ v: 0 }, { v: 1 }, { v: 2 }])
  for (const k of ['', ' 1', '1e0', '0x1', '-0', '1 ', '+1']) {
    assert.strictEqual(rowOf(arr[node], k), undefined, `raw array-born node, key ${JSON.stringify(k)}`)
    assert.strictEqual(rowOf(arr[node], k), arr.at(k)[value], `as get() reads it, key ${JSON.stringify(k)}`)
  }
  for (const k of [1, '1', '01']) same(rowOf(arr[node], k), { v: 1 })
  // A view's key is made text before it is read: a number reads a row keyed
  // by its text on an object-born view and on a view of a backed source.
  const obj = $({ '7': { v: 7 }, a: { v: 1 } } as Record<string, { v: number }>)
  const ov = obj.filter((r: { v: number }) => r.v > 0)
  same(rowOf(ov, 7), { v: 7 })
  assert.strictEqual(rowOf(ov, 7), ov.at(7)[value])
  assert.strictEqual(rowOf(ov, 7), obj.at('7')[value]) // the row itself
  const b = new RefBacking({ rows: { '1': { v: 1 }, a: { v: 2 } } })
  const bk = backed(b, { runtime: new Runtime() })
  b.take()
  const bv = bk.filter((r: any) => r.v > 0)
  same(rowOf(bv, 1), { v: 1 })
  assert.strictEqual(rowOf(bv, 1), bv.at(1)[value])
  same(rowOf(bk, 1), { v: 1 })
  // An array-born source probes a number as its key only when it is a whole
  // number: any other is its text, as get() reads it, and set() can store
  // such text keys.
  const arr2 = $([{ v: 0 }, { v: 1 }])
  arr2.at('-1').set({ v: -1 })
  arr2.at('1.5').set({ v: 1.5 })
  arr2.at('NaN').set({ v: 'nan' })
  arr2.at('4294967296').set({ v: 'big' })
  for (const [k, want] of [[-1, { v: -1 }], [1.5, { v: 1.5 }], [NaN, { v: 'nan' }], [2 ** 32, { v: 'big' }]] as const) {
    same(rowOf(arr2, k), want)
    assert.strictEqual(rowOf(arr2, k), arr2.at(String(k))[value], `array-born, key ${String(k)}`)
  }
})

test('data 5: rowOf over a filter view, and over every collection view, gives what get(k)[value] gives, outside a batch and inside one', () => {
  type V = { v: number; g: string }
  const arr = $([{ v: 1, g: 'x' }, { v: 2, g: 'y' }, { v: 3, g: 'x' }, { v: 4, g: 'y' }] as V[])
  const obj = $({ a: { v: 1, g: 'x' }, b: { v: 2, g: 'y' }, c: { v: 3, g: 'x' } } as Record<string, V>)
  const f = arr.filter((r: V) => r.v > 1)
  // a filter view: by reference, its keys as numbers or text
  assert.strictEqual(rowOf(f, 1), arr.at(1)[value])
  assert.strictEqual(rowOf(f, '1'), arr.at(1)[value])
  assert.strictEqual(rowOf(f, 0), undefined) // filtered out
  assert.strictEqual(rowOf(f[node], 2), arr.at(2)[value]) // a raw view node
  const views = (s: any): [string, any][] => [
    ['filter', s.filter((r: V) => r.v > 1)],
    ['map', s.map((r: V) => ({ w: r.v * 2 }))],
    ['gt', s.gt('v', 1)],
    ['between', s.between('v', [2, 3])],
    ['az', s.az('v')],
    ['za, 2', s.za('v', 2)],
    ['top', s.top(2)],
    ['limit', s.limit(2)],
    ['reverse', s.reverse()],
    ['union', s.filter((r: V) => r.v < 2).union(s.filter((r: V) => r.v > 3))],
    ['intersect', s.filter((r: V) => r.v > 1).intersect(s.filter((r: V) => r.v < 4))],
    ['except', s.filter((r: V) => r.v > 1).except(s.filter((r: V) => r.v > 3))],
    ['group', s.group((r: V) => r.g)],
    ['length(fn)', s.length((r: V) => r.g)],
    ['distinct', s.distinct((r: V) => r.g)],
    ['keys', s.keys()],
    ['values', s.values()],
    ['mirror', s.filter((r: V) => r.v > 1).mirror()],
  ]
  const check = (where: string, list: [string, any][]): void => {
    for (const [name, h] of list) {
      const keys: unknown[] = [...h[node].snapshot().keys()]
      for (const k of [...keys, ...keys.map(String), 'nope', 99, '', 'x', 'y']) {
        const got = rowOf(h, k as any)
        const want = h.at(k as any)[value]
        // by reference, where at(k).get() gives one row; inside a batch a
        // map or a bucket view makes its rows again at each read
        if (want === h.at(k as any)[value]) assert.strictEqual(got, want, `${where}: ${name}, key ${String(k)} (${typeof k})`)
        else assert.deepStrictEqual(got, want, `${where}: ${name}, key ${String(k)} (${typeof k})`)
      }
    }
  }
  for (const [label, s] of [['array-born', arr], ['object-born', obj]] as const) {
    const list = views(s)
    check(`${label}, outside a batch`, list)
    batch(() => {
      if (s === arr) {
        arr.at(0).at('v').set(5)
        arr.insert({ v: 2, g: 'z' })
      } else {
        obj.at('a').at('v').set(5)
        obj.at('d').set({ v: 2, g: 'z' })
      }
      check(`${label}, inside a batch after a write`, list)
    })
    check(`${label}, after the batch`, list)
  }
})

test('data 5: rowOf reads a view with no per-key read of its own (distinct, keys, values) from one snapshot a read, as at(k).get() does, and a view with its own (a filter) from none', () => {
  // Their rowAt and hasRow are DataNode's, which copy a snapshot a call:
  // read through them, a key of an array-born source (a number, made text,
  // missed as text) took three copies a read, rowAt, hasRow and rowAt again.
  const arr = $([{ v: 1, g: 'x' }, { v: 2, g: 'y' }, { v: 3, g: 'x' }])
  const obj = $({ a: { v: 1, g: 'x' }, b: { v: 2, g: 'y' } })
  for (const [label, s, k] of [['array-born', arr, 1], ['object-born', obj, 'b']] as const) {
    for (const [name, h] of [['distinct', s.distinct()], ['keys', s.keys()], ['values', s.values()], ['filter', s.filter(() => true)]] as const) {
      const n = h[node] as any
      const snapshot = n.snapshot
      let copies = 0
      n.snapshot = function (this: unknown) {
        copies++
        return snapshot.call(this)
      }
      for (const key of [k, String(k), 'nope']) {
        copies = 0
        const got = rowOf(h, key as any)
        const mine = copies
        copies = 0
        assert.strictEqual(got, h.at(key as any)[value], `${label} ${name}, key ${String(key)}`)
        assert.strictEqual(mine, name === 'filter' ? 0 : copies, `${label} ${name}, key ${String(key)}: rowOf copies as many snapshots as get(k)[value]`)
        if (name !== 'filter') assert.strictEqual(mine, 1, `${label} ${name}, key ${String(key)}: one snapshot`)
      }
      n.snapshot = snapshot
    }
  }
})

test('data 5: rowOf over a backed source and a view of it: text keys, a new frozen value, one backing call a read; nothing listens', () => {
  const b = new RefBacking({ rows: { a: { v: 1, list: [1, { y: 2 }] }, b: { v: 2 }, c: { v: 3 } } })
  const bk = backed(b)
  b.take()
  // the source: one find(), a new frozen value equal to get(k)[value]
  let before = { ...b.calls }
  const one = rowOf(bk, 'a') as any
  same(b.calls, { ...before, find: before.find + 1 })
  const two = rowOf(bk, 'a') as any
  same(one, { v: 1, list: [1, { y: 2 }] })
  same(one, bk.at('a')[value])
  assert.notStrictEqual(one, two) // a new value each read
  ok(deeplyFrozen(one))
  same(rowOf(bk[node], 'b'), { v: 2 }) // the raw node
  before = { ...b.calls }
  assert.strictEqual(rowOf(bk, 'nope'), undefined)
  assert.strictEqual(rowOf(bk, 0), undefined) // a number reads as its text: no row '0'
  same(b.calls, { ...before, find: before.find + 2 })
  same(b.listens, []) // nothing listens: rowOf on the source changes no listening
  // a view over it: its keys are text; one numOf() a read, the row the view holds
  const f = bk.filter((r: any) => r.v > 1)
  const listens = JSON.stringify(b.listens)
  before = { ...b.calls }
  const rb = rowOf(f, 'b')
  same(b.calls, { ...before, numOf: before.numOf + 1 })
  same(rb, { v: 2 })
  assert.strictEqual(rb, f.at('b')[value])
  ok(deeplyFrozen(rb))
  assert.strictEqual(rowOf(f, 'a'), undefined) // filtered out
  // never a row number: the number data holds for 'b' does not read 'b'
  const num = bk[node].numOfText('b')
  assert.strictEqual(typeof num, 'number')
  assert.strictEqual(rowOf(f, num), f.at(num)[value])
  if (num !== 2) assert.strictEqual(rowOf(f, num), undefined) // ('2' is no key here)
  assert.strictEqual(JSON.stringify(b.listens), listens, 'rowOf changes no listening')
  // a take moves them both
  b.set('b', { v: 20 })
  b.remove('c')
  b.take()
  same(rowOf(bk, 'b'), { v: 20 })
  same(rowOf(f, 'b'), { v: 20 })
  assert.strictEqual(rowOf(bk, 'c'), undefined)
  assert.strictEqual(rowOf(f, 'c'), undefined)
})

test('data 5: rowOf over a broken backed source, or a view of it, throws naming the fault and asks the backing nothing; over a disposed view of one it throws as other reads do', () => {
  const b = new RefBacking({ rows: { a: { v: 1 }, c: { v: 3 } } })
  let teller: Teller | null = null
  const bk = backed({
    bind: (t: Teller) => {
      teller = t
      b.bind(t)
    },
    size: () => b.size(),
    find: (k, o) => b.find(k, o),
    read: (n, o) => b.read(n, o),
    numOf: (k) => b.numOf(k),
    keyOf: (n) => b.keyOf(n),
    pass: (o, v) => b.pass(o, v),
    listen: (on, fl) => b.listen(on, fl),
  })
  b.take()
  const f = bk.filter((r: any) => r.v > 0)
  const gone = bk.filter((r: any) => r.v > 1)
  same(rowOf(f, 'a'), { v: 1 })
  gone.dispose()
  assert.throws(() => rowOf(gone, 'c'), /a read of a view over a backed source that was disposed \(the view itself\)/)
  assert.throws(() => gone.at('c')[value], /a read of a view over a backed source that was disposed \(the view itself\)/)
  ;(teller as unknown as Teller).begin(new Uint8Array(4))
  ;(teller as unknown as Teller).abort('the kernel take failed')
  const calls = JSON.stringify(b.calls)
  const named = (e: Error): boolean => /is broken, since: the shell aborted a take.*the kernel take failed/.test(e.message)
  assert.throws(() => rowOf(bk, 'a'), named, 'the source')
  assert.throws(() => rowOf(bk[node], 'a'), named, 'the raw source')
  assert.throws(() => rowOf(f, 'a'), named, 'a view made before the fault')
  assert.throws(() => f.at('a')[value], named) // as get(k)[value] does
  assert.strictEqual(JSON.stringify(b.calls), calls, 'no read asked the backing')
})

test('data 5: rowOf refuses a target that is not a view, a scalar, and a lens at a path, naming what to pass', () => {
  const d = $(rows())
  for (const t of [{}, null, undefined, 42, 'a', [], () => {}, Symbol('s')])
    assert.throws(() => rowOf(t as any, 'a'), /data: rowOf\(\) target must be a view — pass the root lens of a \$\(\) or backed\(\) source or of any collection view, or a raw node/)
  assert.throws(() => rowOf({}, 'a'), /\(got an object that is not a node\)/)
  assert.throws(() => rowOf(null as any, 'a'), /\(got null\)/)
  assert.throws(() => rowOf(d.sum('val'), 'a'), /data: rowOf\(\) reads a row of a collection view — a scalar view has no rows/)
  assert.throws(() => rowOf(d.sum('val')[node], 'a'), /a scalar view has no rows/)
  assert.throws(() => rowOf(d.at('a'), 'val'), /data: rowOf\(\) reads a row of a view, not of a path below it — pass the view's root lens/)
  assert.throws(() => rowOf(d.a, 'val'), /not of a path below it/)
})

// data 4's own: a mirror whose order is another mirror's (a mirror of it,
// or of a view of it) kept an empty order once the inner mirror moved from
// an ordered view to an unordered one, and so read [] (and hid every row
// added later); moved the other way between two views with no rows, it
// stayed unordered. After any move it reads what a mirror made now over
// the same target reads.
// mirror.set() from an effect: a write there queues as a next commit
// (SCHEDULE clause 5), and so does the whole move, in order. It used to
// move the mirror at once and queue only its control write, so a write
// queued before it committed first and the mirror took its new parent's
// batch over its old rows: its sink was told an update for a row it never
// had, and the flush threw a legality error under a check.
test('mirror.set() from an effect after a write queued there moves the mirror in its own queued commit, after that write: legal batches to its sinks; right after the call it reads the rows it had, as a source read right after a queued write gives the value before it', () => {
  const make = () => {
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 2 } }, { runtime: rt })
    const X = S.filter((r: any) => r.n < 2) // a
    const Y = S.filter((r: any) => r.n >= 2) // b
    const M = X.mirror()
    const T = $({ go: 0 }, { runtime: rt })
    return { rt, S, X, Y, M, T }
  }
  {
    // checked: every batch legal, and replayed they give its state
    const { S, Y, M, T } = make()
    const check = conform(M[node])
    T.sink({
      apply: () => {
        S.at('b').at('n').set(3) // queued first
        M.set(Y) // queued after it
      },
    })
    T.at('go').set(1)
    check()
    same(M[value], { b: { n: 3 } })
  }
  {
    // what a sink is told, and what the effect reads right after each call
    const { S, X, Y, M, T } = make()
    const told: string[] = []
    M.sink({ apply: (b: any) => told.push(b.rows.map((d: any) => `${d.op}:${String(d.key)}`).join(',')) })
    const seen: unknown[] = []
    T.sink({
      apply: () => {
        S.at('b').at('n').set(3)
        seen.push(S.at('b')[value]) // the value before the queued write
        M.set(Y)
        seen.push(M[value], M[node].current() === X[node]) // the rows it had: it has not moved yet
      },
    })
    T.at('go').set(1)
    same(seen, [{ n: 2 }, { a: { n: 1 } }, true])
    same(told, ['remove:a,add:b'])
    same(M[value], { b: { n: 3 } })
    same(M[node].current() === Y[node], true)
  }
  {
    // two moves in one effect, the second back to where it points now: in
    // order, so it ends where it started (a move to its own parent is
    // judged when it runs, not when it is called)
    const { S, X, Y, M, T } = make()
    const check = conform(M[node])
    T.sink({
      apply: () => {
        M.set(Y)
        S.at('a').at('n').set(0)
        M.set(X)
      },
    })
    T.at('go').set(1)
    check()
    same(M[node].current() === X[node], true)
    same(M[value], { a: { n: 0 } })
  }
  {
    // a move refused as it runs joins the flush's errors; the rest of the
    // queue drains on
    const { S, M, T } = make()
    T.sink({
      apply: () => {
        M.set(S.sum('n') as any)
        S.at('a').at('n').set(0)
      },
    })
    assert.throws(() => T.at('go').set(1), /mirror\.set\(\) expects a collection view/)
    same(S.at('a')[value], { n: 0 })
    same(M[value], { a: { n: 0 } })
  }
})

test('a mirror over a mirror, or over a values view of one, reads what a mirror made now over it reads after the inner mirror moves (ordered and unordered, in a batch and not, over a plain source and a backed one)', () => {
  const start = { a: { n: 3 }, b: { n: 1 }, c: { n: 2 } }
  const moves = [['ord', 'un'], ['un', 'ord'], ['ord', 'ord2'], ['ordEmpty', 'unEmpty'], ['unEmpty', 'ordEmpty']] as const
  let cases = 0
  const fails: string[] = []
  for (const kind of ['plain', 'backed'] as const)
    for (const outer of ['mirror', 'values'] as const)
      for (const [from, to] of moves)
        for (const inBatch of [false, true]) {
          const rt = new Runtime()
          const ref = kind === 'backed' ? new RefBacking({ rows: structuredClone(start) }) : null
          const S: any = ref !== null ? backed(ref, { runtime: rt }) : $(structuredClone(start), { runtime: rt })
          const write = (k: string, row: { n: number } | null) => {
            if (ref === null) {
              if (row === null) S.at(k).remove()
              else S.at(k).set(row)
            } else {
              if (row === null) ref.remove(k)
              else ref.set(k, row)
              ref.take()
            }
          }
          const views: Record<string, any> = {
            ord: S.az('n'),
            ord2: S.za('n'),
            un: S.filter((r: any) => r.n > 0),
            ordEmpty: S.filter((r: any) => r.n > 100).az('n'),
            unEmpty: S.filter((r: any) => r.n > 100),
          }
          const inner = views[from].mirror()
          const mid = outer === 'values' ? inner.values() : inner
          const m = mid.mirror()
          conform(m[node]) // connected before the move: every batch legal, replayed onto its state
          const told: any[] = []
          m.sink({ init() {}, apply: (b: any) => void told.push(b) })
          const name = `${kind}, over a ${outer}, ${from} to ${to}${inBatch ? ', in a batch' : ''}`
          // the keys in order too, where the mirror has an order; with none
          // (over a values view) its rows, as a set
          const shown = (h: any): string => {
            const v = h[value]
            return h[node].currentOrder() === null && !Array.isArray(v)
              ? JSON.stringify(Object.keys(v).sort().map((k) => [k, v[k]]))
              : JSON.stringify(v)
          }
          const check = (when: string) => {
            const fresh = mid.mirror()
            const got = [shown(m), JSON.stringify(m[node].currentOrder())]
            const want = [shown(fresh), JSON.stringify(fresh[node].currentOrder())]
            fresh.dispose()
            if (got[0] !== want[0] || got[1] !== want[1]) throw new Error(`${when}: ${got.join(' ')}, not ${want.join(' ')}`)
          }
          try {
            if (inBatch && ref === null)
              rt.batch(() => {
                S.at('b').at('n').set(1.5)
                inner.set(views[to])
                S.at('c').at('n').set(2.5)
              })
            else if (inBatch) rt.batch(() => inner.set(views[to]))
            else inner.set(views[to])
            check('after the move')
            write('d', { n: 200 }) // a row every view holds, the ones with no rows before too
            check('after an add')
            write('a', null)
            check('after a remove')
            write('e', { n: 300 })
            check('after a second add')
            same(told.length > 0, true)
          } catch (e: any) {
            fails.push(`${name}: ${(e.errors?.[0] ?? e).message}`)
          }
          cases++
        }
  same(fails, [])
  same(cases, 40)
})

// A mirror that moves between an ordered view and an unordered one, both
// with no rows, gives no batch: every mirror below it whose order is its
// own turns with it at once, through mirrors, however deep (and a mirror
// below a values view, which has no order, reads as one made now).
test('a mirror three or four levels below a mirror that moves between an ordered view and an unordered one, both with no rows, turns with it (through values views and mirrors, in a batch and not)', () => {
  const fails: string[] = []
  let cases = 0
  for (const shape of ['m-m-m', 'm-v-m-m', 'm-m-v-m', 'm-v-m-v-m'])
    for (const [from, to] of [['ordEmpty', 'unEmpty'], ['unEmpty', 'ordEmpty']])
      for (const inBatch of [false, true]) {
        const rt = new Runtime()
        const S: any = $({ a: { n: 3 }, b: { n: 1 } }, { runtime: rt })
        const views: Record<string, any> = {
          ordEmpty: S.filter((r: any) => r.n > 100).az('n'),
          unEmpty: S.filter((r: any) => r.n > 100),
        }
        const inner = views[from].mirror()
        const chain = [inner]
        for (const step of shape.split('-').slice(1)) {
          const h = chain[chain.length - 1]
          chain.push(step === 'v' ? h.values() : h.mirror())
        }
        const last = chain[chain.length - 1]
        const above = chain[chain.length - 2]
        conform(last[node]) // connected before the move: every batch legal, replayed onto its state
        const check = (when: string) => {
          const fresh = above.mirror()
          const got = [JSON.stringify(last[value]), JSON.stringify(last[node].currentOrder())] // the keys in order too
          const want = [JSON.stringify(fresh[value]), JSON.stringify(fresh[node].currentOrder())]
          fresh.dispose()
          if (got[0] !== want[0] || got[1] !== want[1]) throw new Error(`${when}: ${got.join(' ')}, not ${want.join(' ')}`)
        }
        try {
          if (inBatch) rt.batch(() => inner.set(views[to]))
          else inner.set(views[to])
          check('after the move')
          S.at('d').set({ n: 200 }) // a row every view holds now
          check('after an add')
          S.at('e').set({ n: 300 })
          check('after a second add')
          S.at('d').remove()
          check('after a remove')
        } catch (e: any) {
          fails.push(`${shape}, ${from} to ${to}${inBatch ? ', in a batch' : ''}: ${(e.errors?.[0] ?? e).message}`)
        }
        cases++
      }
  same(fails, [])
  same(cases, 16)
})

// A mirror made inside a batch takes, at its commit, its parent's change
// since it was made (its birth). Its parent, a mirror that moved on in the
// batch between an ordered view and an unordered one that both hold no
// rows, gives no such change: the mirror made in the batch kept the order
// it was made with (an empty order over an unordered view, or none over an
// ordered one), and so did a mirror of it.
test('a mirror made in a batch over a mirror that then moves between an ordered view and an unordered one, both with no rows, turns with it, and a mirror over it too', () => {
  const fails: string[] = []
  let cases = 0
  for (const [first, then] of [['un', 'ord'], ['ord', 'un']] as const)
    for (const start of ['map', 'un', 'ord'] as const) {
      if (start === first) continue
      const rt = new Runtime()
      const A = $([{ id: 'a', n: 1 }, { id: 'b', n: 2 }], { runtime: rt })
      const views: Record<string, any> = {
        map: A.map((r: any) => r), // unordered, with rows
        un: A.filter((r: any) => r.n > 5),
        ord: A.filter((r: any) => r.n > 5).az('n'),
      }
      const m = views[start].mirror()
      let m2: any
      let m3: any
      rt.batch(() => {
        m.set(views[first])
        m2 = m.mirror()
        m3 = m2.mirror()
        m.set(views[then])
      })
      conform(m2[node])
      const check = (when: string) => {
        const fresh = m.mirror()
        const want = JSON.stringify(fresh[value])
        fresh.dispose()
        const got = [JSON.stringify(m2[value]), JSON.stringify(m3[value])]
        if (got[0] !== want || got[1] !== want) fails.push(`from ${start}, to ${first} then ${then}, ${when}: ${got.join(' ')}, not ${want}`)
      }
      check('after the batch')
      A.insert({ id: 'c', n: 9 }) // a row both views hold
      check('after an add')
      cases++
    }
  same(fails, [])
  same(cases, 4)
})

// Two mirrors moved in one commit: the outer onto the inner (or onto a
// values view of it), while the inner moves between an unordered view and an ordered
// one that both hold no rows. The inner gives no batch, so it turned the
// mirrors whose order is its own at once, the outer too, whose order was
// then emptied (or dropped) under the rows it still held until its own move
// settled: its batch removed them with no order step, so a replay kept the
// order and the mirror read [], or a sink kept an order of rows gone.
test('a mirror moved onto a mirror in the commit that mirror moves between an unordered view and an ordered one with no rows gives legal batches and reads what a mirror made now over it reads (plain and backed, in a batch and from inside a take)', () => {
  const fails: string[] = []
  let cases = 0
  for (const how of ['plain', 'backed', 'take'] as const)
    for (const [from, to] of [['unEmpty', 'ordEmpty'], ['ordEmpty', 'unEmpty']] as const)
      for (const was of ['ord', 'un'] as const)
        for (const onto of ['mirror', 'values'] as const) {
          const rt = new Runtime()
          const start = { a: { n: 1 }, b: { n: 2 } }
          const ref = how !== 'plain' ? new RefBacking({ rows: structuredClone(start) }) : null
          const S: any = ref !== null ? backed(ref, { runtime: rt }) : $(structuredClone(start), { runtime: rt })
          const views: Record<string, any> = {
            ord: S.az('n'),
            un: S.filter((r: any) => r.n > 0),
            ordEmpty: S.filter((r: any) => r.n > 100).az('n'),
            unEmpty: S.filter((r: any) => r.n > 100),
          }
          const inner = views[from].mirror()
          const vals = inner.values()
          const outer = views[was].mirror()
          const below = outer.mirror()
          const name = `${how}, from ${from} to ${to}, the outer over ${was} onto the inner${onto === 'values' ? "'s values" : ''}`
          // each batch legal, replayed onto the state it was connected with
          const checks = [conform(outer[node]), conform(below[node])]
          // and a sink's order holds no key that is not one of its rows
          const sinkOrders: string[] = []
          for (const m of [outer, below]) {
            const rows = new Map<string, unknown>()
            let order: string[] | null = null
            m.sink({
              wantsOrder: true,
              init(snapshot: Map<string, unknown>, o?: readonly string[]) {
                for (const k of snapshot.keys()) rows.set(k, true)
                order = o === undefined ? null : o.slice()
              },
              apply(b: any) {
                for (const d of b.rows) d.op === 'remove' ? rows.delete(d.key) : rows.set(d.key, true)
                if (b.order !== undefined) {
                  order ??= []
                  for (const d of b.order) {
                    if (d.op === 'orderInsert') order.splice(d.index, 0, d.key)
                    else if (d.op === 'orderRemove') order.splice(d.index, 1)
                    else order.splice(d.index, 0, ...order.splice(d.from, 1))
                  }
                }
                if (order !== null && order.some((k) => !rows.has(k))) sinkOrders.push(JSON.stringify(order))
              },
            })
          }
          const move = () => {
            outer.set(onto === 'values' ? vals : inner)
            inner.set(views[to])
          }
          const check = (when: string) => {
            for (const [m, over] of [[outer, onto === 'values' ? vals : inner], [below, outer]]) {
              const fresh = over.mirror()
              const got = [JSON.stringify(m[value]), JSON.stringify(m[node].currentOrder())]
              const want = [JSON.stringify(fresh[value]), JSON.stringify(fresh[node].currentOrder())]
              fresh.dispose()
              if (got[0] !== want[0] || got[1] !== want[1]) throw new Error(`${when}: ${got.join(' ')}, not ${want.join(' ')}`)
            }
            for (const c of checks) c()
            if (sinkOrders.length > 0) throw new Error(`${when}: a sink kept the order ${sinkOrders[0]} over rows gone`)
          }
          const write = (k: string, row: { n: number } | null) => {
            if (ref === null) {
              if (row === null) S.at(k).remove()
              else S.at(k).set(row)
            } else {
              if (row === null) ref.remove(k)
              else ref.set(k, row)
              ref.take()
            }
          }
          try {
            if (how === 'take') {
              // the moves made from inside a take, after its first notice
              const t = ref as RefBacking
              t.take() // data listens from the first take on
              const real = (t as any).teller
              let moved = false
              ;(t as any).teller = {
                begin: (bytes: Uint8Array) => real.begin(bytes),
                again: (...a: unknown[]) => real.again(...a),
                end: () => real.end(),
                abort: (why: string) => real.abort(why),
                notice: (...a: unknown[]) => {
                  real.notice(...a)
                  if (moved) return
                  moved = true
                  move()
                },
              }
              t.set('c', { n: 3 })
              t.take()
              ;(t as any).teller = real
              same(moved, true)
            } else rt.batch(move)
            check('after the moves')
            write('d', { n: 200 }) // a row both views hold
            check('after an add')
            write('a', null)
            check('after a remove')
          } catch (e: any) {
            fails.push(`${name}: ${(e.errors?.[0] ?? e).message.split('\n')[0]}`)
          }
          cases++
        }
  same(fails, [])
  same(cases, 24)
})

// data 4's own: a view that outlived a parent its owner disposed, or one
// data stopped (clause 4), stayed a child of its other parents (a filter's
// dependency, the hidden source of a reactive argument or of between's
// bounds), and at their next change called its function with the disposed
// parent's stale rows, rows that were gone. Now every view whose rows come
// from a disposed node (through views of it too) is cut off: it keeps its
// last state, which its reads give, in a batch too, is told nothing more,
// and its functions are never called again.
test('a view whose parent is disposed is cut off: a filter with a dependency keeps its last state and its function is never called again (counted), in a batch, made over the disposed node after, and made in a batch before the dispose', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 9 } }, { runtime: rt })
  const D = $({ t: 0 }, { runtime: rt })
  const P = S.filter((r: any) => r.n > 0)
  let calls = 0
  const C = P.filter((r: any) => (calls++, r.n > D.t[value]), D)
  conform(C[node])
  const told: unknown[] = []
  C.sink({ init() {}, apply: (b: unknown) => void told.push(b) })
  // made in a batch, then its parent disposed in the same batch
  let bornCalls = 0
  let born: any = null
  rt.batch(() => {
    S.at('c').at('n').set(8)
    born = P.filter((r: any) => (bornCalls++, r.n > D.t[value] + 1), D)
    P.dispose()
    D.at('t').set(2)
  })
  const bornState = { b: { n: 5 }, c: { n: 8 } } // its first state, with the batch's write so far
  same(born[value], bornState, 'made in the batch: it keeps the state it was made with')
  const last = C[value]
  same(last, { a: { n: 1 }, b: { n: 5 }, c: { n: 9 } })
  // made over the disposed node after the dispose: its first state is the
  // node's last state, and it is cut off at once
  let lateCalls = 0
  const late = P.filter((r: any) => (lateCalls++, r.n > D.t[value] + 2), D)
  const lateState = late[value]
  const was = [calls, bornCalls, lateCalls]
  S.at('a').remove()
  D.at('t').set(4)
  rt.batch(() => {
    D.at('t').set(6)
    same(C[value], last, 'a read in a batch gives its last state')
    same(late[value], lateState)
    S.at('d').set({ n: 7 })
  })
  same([calls, bornCalls, lateCalls], was, 'no function called after the dispose')
  same(C[value], last)
  same(born[value], bornState)
  same(late[value], lateState)
  same(told, [], 'told nothing more')
  same([C[node].held, born[node].held, late[node].held, C[node].disposed], [true, true, true, false])
  same(D[node].children.filter((c: any) => [C[node], born[node], late[node]].includes(c)), [], 'off the dependency')
})

test('a view cut off below a view data stopped (a sort whose comparator throws) is not settled in that commit or any later one: its function is never called again (counted)', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const D = $({ t: 0 }, { runtime: rt })
  const Z = S.az((x: any, y: any) => {
    if (x.n === 99 || y.n === 99) throw new Error('no 99')
    return x.n - y.n
  })
  let calls = 0
  const C = Z.filter((r: any) => (calls++, r.n > D.t[value]), D)
  const two = C.map((r: any) => (calls++, { m: r.n })) // a chain below it too
  conform(C[node])
  const last = [C[value], two[value]]
  const was = calls
  // the dependency changes in the commit where the sort is stopped
  assert.throws(
    () => rt.batch(() => {
      S.at('c').set({ n: 99 })
      D.at('t').set(1)
    }),
    (e: any) => e instanceof AggregateError && e.errors.length === 1 && /az view threw during a commit and is stopped/.test(e.errors[0].message),
  )
  same(Z[node].disposed, true)
  same(calls, was, 'not settled in the commit that stopped the sort')
  S.at('a').remove()
  D.at('t').set(3) // no error: before, the filter threw on the row the sort no longer had
  same(calls, was, 'nor at a later change')
  same([C[value], two[value]], last)
})

test('a reactive between over a disposed parent keeps its last state when its bounds move, and its argument is no longer read', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 9 } }, { runtime: rt })
  const W = $({ w: [0, 6] }, { runtime: rt })
  const P = S.filter((r: any) => r.n > 0)
  const B = P.between('n', W.at('w'))
  const deep = P.filter(() => true).between('n', W.at('w')) // two deep
  conformScalar(B.length()[node])
  same(B[value], { a: { n: 1 }, b: { n: 5 } })
  // its subscriptions: a child handle given as a reactive argument is a
  // reader in its source's path index (data 5, D1's review)
  const subs = () => W[node].effects.length + (W[node].paths?.readers ?? 0)
  const fx = subs()
  P.dispose()
  S.at('a').remove()
  W.at('w').set([0, 10])
  same(B[value], { a: { n: 1 }, b: { n: 5 } }, 'not the disposed parent\'s stale rows within the new bounds')
  same(deep[value], { a: { n: 1 }, b: { n: 5 } })
  same(subs(), fx - 2, 'the reactive arguments of both are dropped')
})

test('a chain two deep below a disposed node is cut off: the dependency of the lower view, and a reactive argument, call nothing (counted)', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 9 } }, { runtime: rt })
  const D = $({ t: 0 }, { runtime: rt })
  const P = S.filter((r: any) => r.n > 0)
  let calls = 0
  const Q = P.map((r: any) => (calls++, { n: r.n * 2 }))
  const C = Q.filter((r: any) => (calls++, r.n > D.t[value]), D)
  const G = Q.gt('n', D.at('t'))
  const total = C.sum('n')
  const last = [Q[value], C[value], G[value], total[value]]
  const was = calls
  P.dispose()
  S.at('d').set({ n: 20 })
  D.at('t').set(3)
  rt.batch(() => {
    D.at('t').set(11)
    same([Q[value], C[value], G[value], total[value]], last, 'reads in a batch')
  })
  same(calls, was)
  same([Q[value], C[value], G[value], total[value]], last)
  same([Q, C, G, total].map((h) => h[node].held), [true, true, true, true])
})

// A source disposed by its owner still takes writes, as in data 4. The
// views below it are cut off, and the ones whose rows are the source's
// (an order, between, values) read them through it: they kept no copy
// (the source was taken as one that cannot change), so a write after the
// dispose showed in them, as a row gone (null) in an order.
test('views cut off below a disposed source keep their last state when the source is written after its dispose (an order, a between, values, a filter, a length; in a batch too), and the source still takes the writes', () => {
  const rt = new Runtime()
  const S = $({ a: { id: 'a', n: 1 }, b: { id: 'b', n: 2 } }, { runtime: rt })
  const views: Record<string, any> = {
    az: S.az((x: any, y: any) => x.n - y.n),
    between: S.between('n', [0, 100]),
    values: S.values(),
    filter: S.filter(() => true),
    length: S.length(),
  }
  views.below = views.az.values() // through a cut view too
  const read = () => Object.fromEntries(Object.entries(views).map(([k, h]) => [k, JSON.parse(JSON.stringify(h[value]))]))
  const was = read()
  S.dispose()
  same(Object.values(views).map((h) => h[node].held), Object.values(views).map(() => true))
  same(read(), was)
  rt.batch(() => {
    S.at('a').set({ id: 'a', n: 50 })
    S.at('b').remove()
    S.at('c').set({ id: 'c', n: 3 })
    same(read(), was, 'in the batch')
  })
  same(read(), was)
  same(S[value], { a: { id: 'a', n: 50 }, c: { id: 'c', n: 3 } }, 'the disposed source took the writes')
  S.at('d').set({ id: 'd', n: 4 })
  same(read(), was)
})

// A view asked for twice with the same arguments is made once (the dedup
// cache), and one disposed since is made again. One cut off since (held)
// was handed back: asked for over a cut view with a reactive argument that
// moved, it gave the rows of its argument before the cut.
test('a view asked for again over a cut-off view is made again, not handed back from before the cut: it takes its arguments as they are now', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 9 } }, { runtime: rt })
  const C = $({ t: 6 }, { runtime: rt })
  const X = S.filter(() => true)
  const V = X.filter(() => true)
  const G1 = V.gt('n', C.at('t'))
  const Z1 = V.za('n', 1)
  same(V.gt('n', C.at('t'))[node], G1[node], 'made once while it is live')
  same(Object.keys(G1[value]), ['c'])
  X.dispose()
  same([V[node].held, G1[node].held, Z1[node].held], [true, true, true])
  C.at('t').set(0)
  const G2 = V.gt('n', C.at('t'))
  const Z2 = V.za('n', 1)
  same(G2[node] === G1[node], false, 'a cut-off view is not handed back')
  same(Z2[node] === Z1[node], false)
  same(Object.keys(G2[value]), ['a', 'b', 'c'], 'its argument as it is now, over the cut view\'s rows')
  same(Object.keys(G1[value]), ['c'], 'the one cut off keeps its last state')
  same(Z2[value], Z1[value])
  same(G2[node].held, true)
})

// A mirror pointed at a disposed view is not cut off, and inside a batch a
// mirror reads its view (clause 2b). A disposed view whose rows are its
// parents' (values, an order, between, a set operator) gives the copy
// it keeps, so the mirror reads its last state there too, not its live
// parent's rows with the batch's writes.
test('a mirror over a disposed read-through view (values, an order, a between, a union) reads that view\'s last state inside a batch after a write, and after it', () => {
  const kinds: [string, (s: any) => any][] = [
    ['values', (s) => s.values()],
    ['az', (s) => s.az('n')],
    ['between', (s) => s.between('n', [0, 100])],
    ['union', (s) => s.union(s.filter((r: any) => r.n > 1))],
  ]
  for (const [name, make] of kinds) {
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 2 } }, { runtime: rt })
    const V = make(S)
    const M = V.mirror()
    const was = JSON.stringify(M[value])
    V.dispose()
    rt.batch(() => {
      S.at('c').set({ n: 3 })
      S.at('a').at('n').set(4)
      same(JSON.stringify(M[value]), was, `${name}: in the batch`)
    })
    same(JSON.stringify(M[value]), was, `${name}: after it`)
  }
})

// A view made over a cut-off view after the cut is cut off as it is made. A
// reactive one linked itself after that, as its constructor returned: it
// became its hidden param source's child and subscribed to its argument. At
// the argument's next change it settled and told its sinks, while its reads
// in the batch gave its making state, and the argument kept it alive.
test('a reactive view made over a cut-off view after the cut (gt, za with a reactive n, sum, avg, max and min with a reactive column, between with reactive bounds) keeps its making state when its argument moves, in a batch and after it, tells its sinks nothing, and links to nothing', () => {
  for (const inBatch of [false, true]) {
    const rt = new Runtime()
    const S = $({ a: { id: 'a', n: 1, m: 7 }, b: { id: 'b', n: 5, m: 0 }, c: { id: 'c', n: 9, m: 0 } }, { runtime: rt })
    const C = $({ t: 2, k: 1, col: 'n', w: [0, 4] }, { runtime: rt })
    const X = S.filter(() => true)
    const V = X.filter(() => true)
    X.dispose()
    same(V[node].held, true)
    let calls = 0
    const byN = (a: any, b: any) => (calls++, a.n - b.n)
    const views: Record<string, any> = {
      gt: V.gt('n', C.at('t')),
      za: V.za(byN, C.at('k')),
      sum: V.sum(C.at('col')),
      avg: V.avg(C.at('col')),
      max: V.max(C.at('col')),
      min: V.min(C.at('col')),
      between: V.between('n', C.at('w')),
    }
    const read = () => Object.fromEntries(Object.entries(views).map(([k, h]) => [k, JSON.parse(JSON.stringify(h[value]))]))
    const made = read()
    same(made, {
      gt: { b: { id: 'b', n: 5, m: 0 }, c: { id: 'c', n: 9, m: 0 } },
      za: [{ id: 'c', n: 9, m: 0 }],
      sum: 15,
      avg: 5,
      max: 9,
      min: 1,
      between: { a: { id: 'a', n: 1, m: 7 } },
    })
    let told = 0
    for (const h of Object.values(views)) {
      const n = h[node]
      same(n.held, true)
      same(n.argSubs, null, `${n.opName}: no subscription on its argument`)
      same(n.parents.filter((p: any) => p.children.includes(n)).map((p: any) => p.opName), [], `${n.opName}: a child of no parent`)
      if (n.kind === 'scalar') {
        conformScalar(n)
        n.connect({ wantsOrder: false, origin: null, apply: () => void told++ })
      } else {
        conform(n)
        h.sink({ apply: () => void told++ })
      }
    }
    same(C[node].effects.length, 0, 'the argument keeps no view alive')
    calls = 0
    const move = () => {
      C.at('t').set(0)
      C.at('k').set(3)
      C.at('col').set('m')
      C.at('w').set([0, 100])
      S.at('d').set({ id: 'd', n: 3, m: 1 })
    }
    if (inBatch)
      rt.batch(() => {
        move()
        same(read(), made, 'reads in the batch')
      })
    else move()
    same(read(), made)
    same(told, 0)
    same(calls, 0)
  }
})

// The same views, and views cut off below a disposed one with live other
// parents (a dependency, a reactive argument, between's bounds), are
// collected once no handle to them is kept: nothing live holds them.
test('views cut off below a disposed view, and reactive views made over one after the cut, are collected once no handle holds them', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const rt = new Runtime()
  const S = $({ a: { id: 'a', n: 1 }, b: { id: 'b', n: 5 } }, { runtime: rt })
  const D = $({ t: 1 }, { runtime: rt })
  const C = $({ t: 2, w: [0, 9], k: 1, col: 'n' }, { runtime: rt })
  const refs: Record<string, WeakRef<object>> = {}
  const build = (after: boolean) => {
    const X = S.filter(() => true)
    const make = (base: any, tag: string) => {
      const views: Record<string, any> = {
        dependency: base.filter((r: any) => r.n > D.at('t')[value], D),
        gt: base.gt('n', C.at('t')),
        za: base.za((a: any, b: any) => a.n - b.n, C.at('k')),
        between: base.between('n', C.at('w')),
        sum: base.sum(C.at('col')),
        max: base.max(C.at('col')),
        union: base.union(S),
        values: base.values(),
      }
      for (const [k, h] of Object.entries(views)) refs[`${tag} ${k}`] = new WeakRef(h[node])
    }
    if (!after) make(X, 'cut')
    X.dispose()
    if (after) make(X, 'made after the cut')
  }
  build(false)
  build(true)
  await new Promise((r) => setTimeout(r, 0)) // a WeakRef holds its target until the job ends
  gc()
  same(Object.entries(refs).filter(([, w]) => w.deref() !== undefined).map(([k]) => k), [])
  // the parents stay live and in use
  C.at('t').set(0)
  D.at('t').set(0)
  same([S[value], D[value].t, C[value].t], [{ a: { id: 'a', n: 1 }, b: { id: 'b', n: 5 } }, 0, 0])
})

test('a mirror pointed at a disposed node is not cut off: until it is moved it reads the rows that node held when disposed, and nothing reaches it; moved, it reads its new view', () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const P = S.filter((r: any) => r.n > 0)
  const M = P.mirror()
  const below = M.filter((r: any) => r.n > 2) // a view below the mirror stays live
  conform(M[node])
  conform(below[node])
  const told: unknown[] = []
  M.sink({ init() {}, apply: (b: unknown) => void told.push(b) })
  P.dispose()
  S.at('a').remove()
  S.at('c').set({ n: 7 })
  same(M[value], { a: { n: 1 }, b: { n: 5 } }, 'the rows the disposed node held')
  rt.batch(() => same(M[value], { a: { n: 1 }, b: { n: 5 } }, 'in a batch too'))
  same(told.length, 0)
  same([M[node].held, below[node].held], [false, false])
  M.set(S.filter((r: any) => r.n > 4))
  same(M[value], { b: { n: 5 }, c: { n: 7 } })
  same(below[value], { b: { n: 5 }, c: { n: 7 } })
  same(told.length, 1)
  S.at('d').set({ n: 9 })
  same(below[value], { b: { n: 5 }, c: { n: 7 }, d: { n: 9 } })
})

// A view cut off keeps its last state. A view whose rows are its parents'
// (between, an order, a set operator, values) holds no rows of its
// own: it read them through its parents, and so went on giving rows that
// changed after it was cut off (a set operator's other operand is live),
// or rows a source had removed (read through a disposed order to its live
// parent, where the order's keys still named them). Now such a view keeps
// a copy of the rows it had at its last commit, and a disposed one keeps
// its own while a view below it still reads it.
test("a view cut off whose rows are its parents' keeps them as they were: a set operator with one operand disposed and the other live, and an order, a between and values below a disposed order, outside a batch and in one after a write", () => {
  const fails: string[] = []
  for (const inBatch of [false, true]) {
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 9 } }, { runtime: rt })
    const L = S.map((r: any) => ({ n: r.n * 10 })) // live operand, rows of its own
    const F = S.filter((r: any) => r.n > 4) // disposed
    const U = F.union(L) // a, from L; b and c, from F
    const I = L.intersect(F) // b and c, from L: not cut off, F decides only which
    const Z = S.az('n') // disposed: its rows are S's
    const T = Z.limit(2)
    const B = Z.between('n', [0, 6])
    const V = Z.values()
    const W = S.za('n').limit(1) // live, its rows S's: c only
    const M = S.map((r: any) => ({ n: r.n * 10 })) // disposed
    const U2 = W.union(M) // c from W; a and b from M, which W does not hold
    const views: Record<string, any> = { U, T, B, V, U2 }
    const read = () => Object.fromEntries(Object.entries(views).map(([k, h]) => [k, JSON.stringify([h[value], h[node].currentOrder()])]))
    const was = read()
    const told: unknown[] = []
    for (const h of Object.values(views)) h.sink({ init() {}, apply: (b: unknown) => void told.push(b) })
    const cut = () => {
      F.dispose()
      Z.dispose()
      M.dispose()
    }
    if (inBatch)
      rt.batch(() => {
        S.at('a').at('n').set(2) // before the dispose, in the batch: not in the last state
        S.at('b').remove()
        cut()
        const now = read()
        for (const k in was) if (now[k] !== was[k]) fails.push(`in the batch, ${k}: ${now[k]}, not ${was[k]}`)
        // the intersect stays live: L as it is now, F as it was disposed
        same(JSON.stringify(I[value]), '{"c":{"n":90}}', 'the intersect, in the batch')
      })
    else cut()
    S.at('a').at('n').set(3)
    S.at('c').remove()
    S.at('d').set({ n: 0 })
    const now = read()
    for (const k in was) if (now[k] !== was[k]) fails.push(`${inBatch ? 'after the batch' : 'after the writes'}, ${k}: ${now[k]}, not ${was[k]}`)
    if (told.length !== 0) fails.push(`told ${told.length} batches`)
    if (!Object.values(views).every((h) => h[node].held)) fails.push('not every view is held')
    same(I[node].held, false, 'an intersect whose other operand is disposed is not cut off')
    same(JSON.stringify(I[value]), inBatch ? '{}' : '{"b":{"n":50}}', 'the intersect follows L, F at its last state')
  }
  same(fails, [])
})

// An except's or an intersect's other operands only decide which of its
// first operand's rows it holds, as a dependency decides a filter's: its
// rows do not come from them. Disposed, such an operand is read at its last
// state, and the set operator stays live, following its first operand, as
// it did in data 4. A union's rows come from every operand: it is cut off
// when any is disposed.
test('an except or an intersect whose other operand is disposed is not cut off: it follows its first operand, and is told so, as in data 4', () => {
  const told = (h: any) => {
    const out: string[] = []
    h.sink({ apply: (b: any) => void out.push(...b.rows.map((d: any) => `${d.op}:${d.key}`)) })
    return out
  }
  {
    const S = $({ a: { n: 1 }, b: { n: 5 } })
    const X = $({ b: { n: 5 } })
    const A = S.filter((r: any) => r.n > 0)
    const B = X.filter((r: any) => r.n > 0)
    const E = A.except(B)
    const got = told(E)
    B.dispose()
    S.at('c').set({ n: 3 })
    same(E[value], { a: { n: 1 }, c: { n: 3 } }, 'except: the kept side adds c')
    S.at('a').at('n').set(2)
    same(E[value], { a: { n: 2 }, c: { n: 3 } }, 'except: the kept side updates a')
    X.at('a').set({ n: 1 }) // the disposed operand is told nothing: it excludes nothing more
    same(E[value], { a: { n: 2 }, c: { n: 3 } })
    same(got, ['add:c', 'update:a'])
  }
  {
    const S = $({ a: { n: 1 }, b: { n: 5 } })
    const A = S.filter((r: any) => r.n > 0)
    const B = S.filter((r: any) => r.n > 2)
    const I = A.intersect(B)
    const got = told(I)
    B.dispose()
    S.at('b').at('n').set(6)
    same(I[value], { b: { n: 6 } }, 'intersect: the first operand updates b')
    S.at('c').set({ n: 9 }) // B, disposed, does not hold c
    same(I[value], { b: { n: 6 } })
    same(got, ['update:b'])
  }
})

test('an except or an intersect whose other operand is disposed reads it at its last state: a read-through operand keeps a copy for it, and one made after the dispose is live too; a union, or an except whose first operand is disposed, is cut off', () => {
  {
    // a read-through operand (an order), disposed: it keeps a copy for the
    // except, which still reads it
    const S = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 9 } })
    const Z = S.filter((r: any) => r.n > 4).az('n')
    const E = S.except(Z)
    same(Object.keys(E[value]), ['a'])
    Z.dispose()
    same(Z[node].kept !== null, true, 'the disposed order kept a copy for the except')
    S.at('c').at('n').set(0) // the order, disposed, still holds c
    S.at('d').set({ n: 7 })
    same(Object.keys(E[value]).sort(), ['a', 'd'])
    same(Object.keys(S.filter(() => true).except(Z)[value]).sort(), ['a', 'd'], 'as an except made now')
  }
  {
    const S = $({ a: { n: 1 }, b: { n: 5 } })
    const A = S.filter((r: any) => r.n > 0)
    const B = S.filter((r: any) => r.n > 2)
    const U = A.union(B)
    B.dispose()
    same(U[node].held, true, 'a union is cut off when any operand is')
    const E = B.except(A) // made after: its first operand is disposed
    same(E[node].held, true)
    const E2 = A.except(B) // its other operand is disposed: live
    same(E2[node].held, false)
    // made after, a union is cut off with a disposed operand in any place
    // (the check runs while the view is made, before its own fields are set)
    const U2 = A.union(B)
    same(U2[node].held, true, 'a union made after with its second operand disposed')
    same(B.union(A)[node].held, true, 'a union made after with its first operand disposed')
    const I2 = A.intersect(B)
    same(I2[node].held, false, 'an intersect made after with its second operand disposed')
    const u2 = JSON.stringify(U2[value])
    S.at('c').set({ n: 9 })
    same(Object.keys(E2[value]), ['a', 'c'])
    same(JSON.stringify(U2[value]), u2, 'the union made after keeps its making state')
    same(Object.keys(I2[value]), ['b'])
  }
})

// The copy a view cut off keeps is made from what each parent it reads gave
// at the last commit. A parent with no read of one key of its own (distinct,
// keys) made a whole snapshot for each key read: a union of such a view
// with a filter of it, the filter disposed, read its rows squared (seconds
// at 10^4 rows). Now the copy takes one snapshot of such a parent. Counted
// as the rows the parent's snapshots give while the copy is made.
// Over a backed source, a disposed operand's last rows are keyed by row
// numbers, which a later take may give to other keys (BACKING.md section 5
// item 2): with { reuse: true } a removed row's number goes to the next
// new key. An except or an intersect left live over such an operand took
// the new row for the old one (an except left a new row out, an intersect
// told it came), and, its reads throwing, still listened and was told. So
// over a backed source it is cut off with any operand, as a union is.
test('over a backed source, an except or an intersect is cut off when any operand is disposed: a later take that gives a gone row\'s number to a new key tells it nothing, and it no longer listens', () => {
  for (const op of ['except', 'intersect'] as const) {
    const rt = new Runtime()
    const b = new RefBacking({ rows: { a: { n: 1 }, b: { n: 5 } }, reuse: true })
    const X = backed(b, { runtime: rt })
    const B = X.filter((r: any) => r.n > 4)
    const E = op === 'except' ? X.except(B) : X.intersect(B)
    const L = E.length()
    const told: string[] = []
    E.sink({ apply: (bt: any) => told.push(bt.rows.map((d: any) => d.op + ':' + d.key).join(',')) })
    b.take()
    const last = L[value]
    same(last, 1, op)
    B.dispose()
    same([E[node].held, L[node].held], [true, true], `${op}: cut off with its other operand`)
    same(b.listening.asked, false, `${op}: nothing listens once its views are cut off`)
    const nb = b.numOf('b')
    b.remove('b')
    b.take()
    b.set('c', { n: 5 })
    b.take()
    same(b.numOf('c'), nb, 'c has the number b had')
    same(told, [], `${op}: told nothing after the dispose`)
    same(L[value], last, `${op}: the length below it keeps its last state`)
    assert.throws(() => E[value], /disposed/, `${op}: a read of its rows throws, as for any view over a backed source cut off`)
  }
})

// A union's copy asks each operand, in order, for a key's row then: an
// operand that did not hold the key must answer that it had none, though
// the parent it reads its rows through holds it (a between's row outside
// its window, an except's row it left out), or the union would copy that
// parent's row in place of the row of the operand that held it.
test('a union cut off copies, for a key an operand did not hold, the row of the operand that held it: a between\'s row outside its window and an except\'s or an intersect\'s left-out row are not taken for it', () => {
  const mk: Record<string, (S: any) => any> = {
    between: (S) => S.between('n', [0, 5]),
    except: (S) => S.except(S.filter((r: any) => r.n > 5)),
    intersect: (S) => S.intersect(S.filter((r: any) => r.n <= 5)),
  }
  for (const [k, make] of Object.entries(mk)) {
    const S = $({ a: { n: 1 }, b: { n: 9 } })
    const M = S.map((r: any) => ({ n: r.n, m: true })) // b's row here is not S's
    const U = make(S).union(M)
    const last = { a: { n: 1 }, b: { n: 9, m: true } }
    same(U[value], last, k)
    M.dispose() // U is cut off with it, and copies its rows (the first operand is live)
    same(U[node].kept !== null, true, k)
    same(U[value], last, `${k}: b is the map's row, as it was`)
    S.at('b').at('n').set(10)
    same(U[value], last, k)
  }
})

test('the copy a view cut off keeps reads each parent it reads from once: a union of a view with a disposed filter of it reads the view in one snapshot at most (distinct, keys, filter, map; rows read counted)', () => {
  const N = 400
  const start: Record<string, { n: number }> = {}
  for (let i = 0; i < N; i++) start['k' + i] = { n: i }
  for (const kind of ['distinct', 'keys', 'filter', 'map'] as const) {
    const rt = new Runtime()
    const S = $(structuredClone(start), { runtime: rt })
    const L: any =
      kind === 'distinct' ? S.distinct((r: any) => r.n) : kind === 'keys' ? S.keys() : kind === 'filter' ? S.filter(() => true) : S.map((r: any) => r)
    const F = L.filter(() => true)
    const U = L.union(F)
    const want = JSON.stringify(U[value])
    const n = L[node]
    const proto = Object.getPrototypeOf(n)
    const own = Object.prototype.hasOwnProperty.call(proto, 'snapshot')
    const snapshot = proto.snapshot
    let read = 0
    proto.snapshot = function (this: any, ...a: unknown[]) {
      const m = snapshot.apply(this, a)
      if (this === n) read += m.size
      return m
    }
    try {
      F.dispose()
    } finally {
      if (own) proto.snapshot = snapshot
      else delete proto.snapshot
    }
    same(U[node].held, true)
    same(U[node].kept.rows.size, N)
    S.at('k0').set({ n: -1 })
    same(JSON.stringify(U[value]), want, `${kind}: the copy holds the rows`)
    assert.ok(read <= N, `${kind}: the copy read ${read} rows from its parent's snapshots for ${N} rows`)
    // a second copy, after the parent changed, reads it as it is then
    S.at('added').set({ n: N })
    const F2 = L.filter(() => false) // the union's rows are all the view's
    const U2 = L.union(F2)
    const want2 = JSON.stringify(U2[value])
    F2.dispose()
    same(JSON.stringify(U2[value]), want2, `${kind}: a later copy holds the rows of then`)
    same(U2[node].kept.rows.size, L[node].rowCount())
  }
})

// Disposing a big graph. A scope's end disposes its nodes in the order they
// were made, parents first. Each view below one it disposes is cut off at
// that dispose, though the same scope disposes it later (a child scope's
// cleanup may write in between: the next test). A view whose rows are its
// parents' copies them as it goes while a parent can still change them
// (SCHEDULE clauses 2b and 7: its reads give its last state from then on),
// each once: here the az over a live source; the values view below it
// reads the az's copy. And a cut took each view cut off out of each parent's
// children with an indexOf and a splice, its parents' children squared for
// a fan.
test('a scope\'s end cuts off the views below a view it disposes at that dispose, copies a view\'s rows only while a parent can still change them, each view\'s once, keeping its order, and a cut takes the views cut off out of a parent\'s children in one pass (work counted)', () => {
  const rt = new Runtime()
  // every copy a view keeps is made inside Runtime.lastReads: count them
  const copies: string[] = []
  const lastReads = rt.lastReads.bind(rt)
  ;(rt as any).lastReads = (v: any, fn: () => unknown) => {
    copies.push(v.opName)
    return lastReads(v, fn)
  }
  const S = $({ a: { n: 1 }, b: { n: 2 } }, { runtime: rt })
  const sc = scope()
  let Z: any, F: any, T: any
  runInScope(sc, () => {
    Z = S.az('n')
    F = Z.filter(() => true)
    T = Z.values()
  })
  const outside = T.filter(() => true) // made outside the scope: it stays, cut off
  const order: string[] = []
  for (const [name, h] of [['az', Z], ['filter', F], ['values', T]] as const) {
    const n = h[node]
    const d = n.dispose.bind(n)
    n.dispose = () => {
      order.push(`${name}${n.held ? ' (cut off)' : ''}`)
      d()
    }
  }
  sc.dispose()
  same(order, ['az', 'filter (cut off)', 'values (cut off)'], 'made first, disposed first; cut off at the az\'s dispose')
  same(copies, ['az'], 'the az copied its rows, once; the values view reads them through it')
  same(T[node].kept, null)
  same(outside[node].held, true)
  S.at('c').set({ n: 0 })
  S.at('a').at('n').set(5)
  same(Z[value], [{ n: 1 }, { n: 2 }])
  same(T[value], { a: { n: 1 }, b: { n: 2 } }) // a values view has no order of its own
  same(outside[value], { a: { n: 1 }, b: { n: 2 } })
  same(copies, ['az'])
  // a fan below a filter, with a shared dependency: dispose the filter
  const N = 200
  const D = $({ t: 0 }, { runtime: rt })
  const P = S.filter(() => true)
  for (let i = 0; i < N; i++) P.filter((r: any) => r.n > D.t[value], D)
  const kids = D[node].children
  same(kids.length, N)
  let calls = 0
  for (const m of ['indexOf', 'splice']) {
    const f = (kids as any)[m]
    ;(kids as any)[m] = function (this: unknown, ...a: unknown[]) {
      calls++
      return f.apply(this, a)
    }
  }
  P.dispose()
  same(kids.length, 0)
  same(calls, 0, 'one pass over the dependency\'s children, no search and splice for each view')
})

// A scope disposes what it owns in the order it was made, and a child
// scope's cleanups run as that child is disposed. So a cleanup of a child
// scope made between P and the views below P runs after P's dispose and
// before theirs: a write it makes must not reach them. They used to be
// left uncut until their own dispose, as the scope disposed them next: a
// filter with a dependency below P had its function called again and told
// its sink a row went, and a union of P with a live view was told a row
// came.
test("a child scope's cleanup that writes between a scope's dispose of a view and of the views below it reaches none of them: they were cut off at the first dispose", () => {
  const rt = new Runtime()
  const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
  const D = $({ t: 0 }, { runtime: rt })
  const Q = S.filter((r: any) => r.n > 100) // outside the scope, live
  const X = scope()
  let P: any, C: any, U: any, Z: any
  let calls = 0
  runInScope(X, () => {
    P = S.filter((r: any) => r.n > 0)
    const Y = scope() // a child scope (a child component), made before the views below P
    runInScope(Y, () =>
      onCleanup(() => {
        D.at('t').set(3)
        S.at('q').set({ n: 200 })
        S.at('a').at('n').set(2)
      }),
    )
    C = P.filter((r: any) => (calls++, r.n > (D.t as any)[value]), D) // below P, with a dependency
    U = P.union(Q) // a union of P with a live view
    Z = S.az('n').union(P) // an order's union with P, whose rows P's dispose freezes
  })
  const told: string[] = []
  for (const [name, h] of [['C', C], ['U', U], ['Z', Z]] as const)
    h.sink({ apply: (b: any) => told.push(name + ':' + b.rows.map((d: any) => d.op + ':' + d.key).join(',')) })
  const last = { C: JSON.stringify(C[value]), U: JSON.stringify(U[value]), Z: JSON.stringify(Z[value]) }
  calls = 0
  X.dispose()
  same(calls, 0)
  same(told, [])
  same(JSON.stringify(C[value]), last.C)
  same(JSON.stringify(U[value]), last.U)
  same(JSON.stringify(Z[value]), last.Z)
  same([C[node].disposed, U[node].disposed, Z[node].disposed], [true, true, true])
})

// A view's function disposes P after P settled in the commit in flight:
// P holds that commit's change. The views below P that had not settled in
// it are cut off with their last commit's state, so a view among them whose
// rows are P's (an order, values, a union) copies what P gave
// before, even when P holds its own rows (a filter), and even when P made
// its own copy just then, with the change in it (an order, values, a union
// or a between over a live source). They used to read P's new rows under
// their last order: a removed row read as null, and was counted.
test("a view's function that disposes a view after it settled in the commit in flight leaves each view below it, cut off before it settled, the rows it had at the last commit, and nothing after", () => {
  const byN = (a: any, b: any) => a.n - b.n || (a.id < b.id ? -1 : 1)
  const fails: string[] = []
  const above: Record<string, (S: any, P0: any) => any> = {
    filter: (_S, P0) => P0.filter(() => true),
    az: (_S, P0) => P0.az(byN),
    values: (_S, P0) => P0.values(),
    union: (S, P0) => P0.union(S.filter((r: any) => r.n > 1000)),
    between: (_S, P0) => P0.between('n', [0, 40]),
  }
  const below: Record<string, (S: any, P: any) => any> = {
    az: (_S, P) => P.az(byN),
    values: (_S, P) => P.values(),
    'za 2': (_S, P) => P.za(byN, 2),
    union: (S, P) => P.union(S.filter((r: any) => r.n > 1000)),
    filter: (_S, P) => P.filter(() => true),
  }
  for (const [pk, mkP] of Object.entries(above))
    for (const [vk, mkV] of Object.entries(below)) {
      const at = `P ${pk}, below it ${vk}`
      const rt = new Runtime()
      const S = $({ a: { id: 'a', n: 1 }, b: { id: 'b', n: 5 }, c: { id: 'c', n: 9 } }, { runtime: rt })
      const P = mkP(S, S.filter((r: any) => r.n < 50))
      const V = mkV(S, P)
      const W = V.values()
      const checks = [conform(V[node]), conform(W[node])]
      let fire = false
      // as high as P, made after it: it settles after P, before V
      S.filter(() => true).filter((r: any) => {
        if (fire && r.n === 77) {
          fire = false
          P.dispose()
        }
        return true
      })
      const last = JSON.stringify(V[value])
      const count = V[node].rowCount()
      fire = true
      try {
        rt.batch(() => {
          S.at('b').at('n').set(6)
          S.at('c').remove()
          S.at('z').set({ id: 'z', n: 77 })
          S.at('y').set({ id: 'y', n: 3 })
        })
        if (!P[node].disposed || !V[node].held) fails.push(`${at}: not disposed, or not cut off`)
        if (JSON.stringify(V[value]) !== last) fails.push(`${at}: reads ${JSON.stringify(V[value])}, not ${last}`)
        if (V[node].rowCount() !== count) fails.push(`${at}: counts ${V[node].rowCount()} rows, not ${count}`)
        for (const c of checks) c() // replayed, the batches told give its state
        S.at('a').at('n').set(2)
        rt.batch(() => {
          S.at('b').remove()
          if (JSON.stringify(V[value]) !== last) fails.push(`${at}: moved in a later batch`)
        })
        if (JSON.stringify(V[value]) !== last) fails.push(`${at}: moved after a later write`)
        for (const c of checks) c()
      } catch (e: any) {
        fails.push(`${at}: ${(e.errors?.[0] ?? e).message.split('\n')[0]}`)
      }
    }
  same(fails, [])
})

// A view's function disposes P while P waits on the agenda of the commit
// in flight (it settles later, being higher). P used to settle in that
// commit after its dispose: a view holding its own rows took the change,
// and read it after, though no one was told (SCHEDULE clause 2b: a disposed
// view gives its last state).
test("a view a view's function disposes while it waits to settle in the commit in flight does not settle in it: it gives its last state after, and an attach on it gets that state", () => {
  const fails: string[] = []
  const kinds: Record<string, (F: any) => any> = {
    filter: (F) => F.filter((r: any) => r.n < 50),
    map: (F) => F.map((r: any) => ({ m: r.n })),
    gt: (F) => F.gt('n', 0),
    group: (F) => F.group((r: any) => (r.n % 2 ? 'odd' : 'even')),
    az: (F) => F.az('n'),
    sum: (F) => F.sum('n'),
  }
  for (const [k, mk] of Object.entries(kinds)) {
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
    const P = mk(S.filter(() => true)) // two levels up from the source
    let fire = false
    S.filter((r: any) => {
      // one level up: it settles first
      if (fire && r.n === 77) {
        fire = false
        P.dispose()
      }
      return true
    })
    const scalar = P[node].kind === 'scalar'
    const last = JSON.stringify(P[value])
    const lastRows = scalar ? '' : JSON.stringify(Object.fromEntries(P[node].snapshot()))
    fire = true
    rt.batch(() => {
      S.at('b').at('n').set(6)
      S.at('z').set({ n: 77 })
    })
    if (!P[node].disposed) fails.push(`${k}: not disposed`)
    if (JSON.stringify(P[value]) !== last) fails.push(`${k}: reads ${JSON.stringify(P[value])}, not ${last}`)
    if (!scalar) {
      let first = ''
      P.sink({ init: (snap: Map<unknown, unknown>) => void (first = JSON.stringify(Object.fromEntries(snap as any))), apply() {} })
      if (first !== lastRows) fails.push(`${k}: an attach got ${first}, not ${lastRows}`)
    }
  }
  same(fails, [])
})

test("a mirror moved in a batch to a view disposed in that batch reads its last state at the commit; a view made in a batch and cut off in it keeps the rows it was made with; one made over a disposed view and a live one keeps its first state; an order data stops (clause 4) leaves a view below it its last state", () => {
  const fails: string[] = []
  const part = (name: string, f: () => void) => {
    try {
      f()
    } catch (e: any) {
      fails.push(`${name}: ${(e.errors?.[0] ?? e).message.split('\n')[0]}`)
    }
  }
  part('a mirror moved to a view disposed in the batch', () => {
    // a mirror moved to an order that is disposed in the same batch, after
    // a source write the order never took: its commit reads the order's
    // last state, and a filter below it is never given a row that is gone
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
    const Z = S.az('n')
    const M = S.filter((r: any) => r.n < 100).mirror()
    const below = M.filter((r: any) => r.n > 0)
    rt.batch(() => {
      M.set(Z)
      S.at('a').remove()
      Z.dispose()
    })
    same(M[value], [{ n: 1 }, { n: 5 }])
    same(below[value], { a: { n: 1 }, b: { n: 5 } })
  })
  part('made in a batch and cut off in it', () => {
    // made in a batch after a write above it, and cut off in that batch
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
    const F = S.filter((r: any) => r.n > 0)
    let B: any
    rt.batch(() => {
      S.at('a').at('n').set(2)
      B = F.between('n', [0, 100])
      same(B[value], { a: { n: 2 }, b: { n: 5 } })
      S.at('a').at('n').set(4)
      F.dispose()
      same(B[value], { a: { n: 2 }, b: { n: 5 } }, 'in the batch: the rows it was made with')
    })
    same(B[value], { a: { n: 2 }, b: { n: 5 } }, 'after it')
    S.at('b').at('n').set(6)
    same(B[value], { a: { n: 2 }, b: { n: 5 } })
  })
  part('a values view made in a batch and cut off in it', () => {
    // its rows, as it was made (a values view has no order of its own)
    const rt = new Runtime()
    const A = $([{ n: 3 }, { n: 1 }, { n: 2 }], { runtime: rt })
    const Z = A.az('n')
    let P: any
    const made = { 0: { n: 3 }, 1: { n: 1 }, 2: { n: 2 }, 3: { n: 0 } }
    rt.batch(() => {
      A.insert({ n: 0 }, 0)
      P = Z.values()
      same([P[value], P[node].currentOrder()], [made, null])
      A.insert({ n: -1 })
      Z.dispose()
    })
    same([P[value], P[node].currentOrder()], [made, null])
  })
  part('made over a disposed view and a live one', () => {
    // made over a disposed view and a live one: held as it is made, it keeps its first state
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 5 } }, { runtime: rt })
    const F = S.filter((r: any) => r.n > 4)
    const L = S.map((r: any) => ({ n: r.n * 10 }))
    F.dispose()
    const U = F.union(L)
    same(U[value], { b: { n: 5 }, a: { n: 10 } })
    S.at('a').at('n').set(2)
    S.at('c').set({ n: 7 })
    same(U[value], { b: { n: 5 }, a: { n: 10 } })
  })
  part('below a sort data stops', () => {
    // data stops a sort whose comparator throws, in a commit that also
    // changed a row of its window: the view below it keeps the row as it
    // was before that commit, its last state
    const rt = new Runtime()
    const S = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 9 } }, { runtime: rt })
    let boom = false
    const Z = S.az((x: any, y: any) => {
      if (boom) throw new Error('boom')
      return x.n - y.n
    })
    const T = Z.limit(2)
    same(T[value], [{ n: 1 }, { n: 5 }])
    boom = true
    assert.throws(() => S.at('a').at('n').set(3), (e: any) => /az view threw/.test(e.errors[0].message))
    same(T[value], [{ n: 1 }, { n: 5 }])
    S.at('b').at('n').set(6)
    same(T[value], [{ n: 1 }, { n: 5 }])
  })
  same(fails, [])
})

test('data 5: a view over a backed source cut off below a disposed view is no longer a listener: the source listens for the fields of the views left (listen() counted), and the view\'s function is never called again', () => {
  const rt = new Runtime()
  const b = new RefBacking({ rows: { a: { n: 1, v: 1 }, b: { n: 5, v: 2 } } })
  const X = backed(b, { runtime: rt })
  const total = X.sum('v')
  const P = X.filter((r: any) => r.n > 0)
  let calls = 0
  const C = P.filter((r: any) => (calls++, r.n > 1), X) // the source itself as its dependency
  const mid = P.map((r: any) => r).filter(() => (calls++, true), X) // two deep
  b.take()
  same(b.listening.asked, true)
  same(b.listening.fields, null, 'the filters read whole rows')
  const listens = b.calls.listen
  P.dispose()
  same(b.calls.listen, listens + 1, 'told once, when the last whole-row listener left')
  same(b.listening, { asked: true, fields: ['v'], lastTake: true }, 'only sum(\'v\') listens')
  same(X[node].children.map((n: any) => n.opName), ['sum'])
  const was = calls
  b.set('c', { n: 3, v: 3 })
  b.take()
  same(calls, was)
  same(total[value], 6)
  same([C[node].held, mid[node].held], [true, true])
})

// data 4's own: data built its plain objects by assignment, o[key] = row,
// and for the key __proto__ that sets the object's prototype in place of a
// field (Object.keys() leaves it out). A row keyed __proto__ is an own
// field of every object data builds from keys, as every other key is.
test('a row keyed __proto__ is an own field of each object data builds from keys: a group bucket, group and length(fn) reads, a to() argument, a view\'s read, in a batch and not, over a plain source and a backed one', () => {
  const P = '__proto__'
  const ownIn = (o: any, where: string) => {
    ok(Object.hasOwn(o, P), `${where}: an own field`)
    same(Object.getPrototypeOf(o), Object.prototype, `${where}: its prototype stays Object.prototype`)
    ok(Object.keys(o).includes(P), `${where}: listed by Object.keys()`)
  }
  const start = () => {
    const o: any = { a: { g: 'x', n: 1 } }
    Object.defineProperty(o, P, { value: { g: 'x', n: 2 }, enumerable: true, writable: true, configurable: true })
    return o
  }
  const rt = new Runtime()
  const b = new RefBacking({ rows: { a: { g: 'x', n: 1 }, [P]: { g: 'x', n: 2 } } as any })
  for (const [kind, h] of [['plain', $(start(), { runtime: rt })], ['backed', backed(b, { runtime: rt })]] as const) {
    let arg: any = null
    const to = h.to((o: any) => ((arg = o), Object.keys(o).length))
    const g = h.group((r: any) => r.g)
    const named = h.group(() => P) // a bucket named __proto__
    const counts = h.length((r: any) => (r.n === 2 ? P : 'one'))
    const f = h.filter(() => true)
    if (kind === 'backed') b.take()
    const check = (when: string) => {
      ownIn(g[value].x, `${kind}, ${when}: a group bucket`)
      ownIn(named[value], `${kind}, ${when}: a group read with a bucket named __proto__`)
      same(named[value][P][P], { g: 'x', n: 2 })
      ownIn(counts[value], `${kind}, ${when}: a length(fn) read`)
      same(counts[value][P], { value: 1 })
      ownIn(f[value], `${kind}, ${when}: a filter's read`)
      if (kind === 'plain') ownIn(h[value], `${kind}, ${when}: the source's read`)
      ownIn(arg, `${kind}, ${when}: a to() argument`)
    }
    check('as made')
    rt.batch(() => {
      to[value] // a read in a batch makes fn's argument from the parent
      check('in a batch')
    })
    // a write: the to() argument is kept in place, and over a backed source
    // put back in text-key order (its names taken out and set again)
    if (kind === 'plain') h.at('_a').set({ g: 'x', n: 3 })
    else {
      b.set('_a', { g: 'x', n: 3 })
      b.take()
    }
    check('after a write')
    same(to[value], 3)
    // the row keyed __proto__ goes, and comes again: added to the objects
    // data keeps (the to() argument is kept in place)
    if (kind === 'plain') h.at(P).remove()
    else {
      b.remove(P)
      b.take()
    }
    same(to[value], 2)
    if (kind === 'plain') h.at(P).set({ g: 'x', n: 2 })
    else {
      b.set(P, { g: 'x', n: 2 })
      b.take()
    }
    check('after it came again')
    same(to[value], 3)
  }
})

// data 4's own: a write by path copied the row and assigned the field, and
// for a field named __proto__ that set the copy's prototype (the write
// itself was lost, and the row inherited the value's fields); a write
// below it read the prototype as the field and copied it. On the wire
// (lane, ingest) such a path comes from another replica.
test('a field named __proto__ written by path is an own field of the row: set, vivified below, by the lane and by ingest; removed below it when it is not there, nothing happens', () => {
  const P = '__proto__'
  const isRow = (row: any, want: unknown, where: string) => {
    ok(Object.hasOwn(row, P), `${where}: an own field`)
    same(Object.getPrototypeOf(row), Object.prototype, `${where}: the row's prototype stays Object.prototype`)
    same(row[P], want, where)
  }
  const d = $({ a: { n: 1 }, b: { n: 2 }, c: { n: 3 }, e: { n: 5 } })
  const told: any[] = []
  d.sink({ init() {}, apply: (b: any) => void told.push(...b.rows) })
  d.at('a').at(P).set({ evil: 1 })
  isRow(d.a[value], { evil: 1 }, 'set')
  same(told.length, 1)
  d.at('b').at(P).at('z').set(1) // vivified: the row had no such field
  isRow(d.b[value], { z: 1 }, 'vivified')
  lane(d)([{ type: HOT.update, key: ['c', P], value: 7 }])
  isRow(d.c[value], 7, 'the lane')
  d.ingest([{ t: 'update', k: 'e', path: [P, 'deep'], v: 9 }])
  isRow(d.e[value], { deep: 9 }, 'ingest')
  d.at('a').at(P).at('evil').set(2) // below an own field: copied as a field
  isRow(d.a[value], { evil: 2 }, 'written below')
  const n = told.length
  const before = d.e[value]
  d.at('c').at('x').remove() // not there: nothing
  const plainRow = $({ k: { n: 1 } })
  plainRow.at('k').at(P).at('toString').remove() // a field below a __proto__ that is not there: nothing
  same(Object.getPrototypeOf(plainRow.k[value]), Object.prototype)
  same(plainRow.k[value], { n: 1 })
  same(d.e[value], before)
  same(told.length, n)
  // an array row whose named field __proto__ holds an object: a copy of the
  // array (slice) has no such field, so the field is set on it as an own one
  const arr: any = [1, 2]
  Object.defineProperty(arr, P, { value: { x: 1, y: 2 }, enumerable: true, writable: true, configurable: true })
  const r = $({ r: arr })
  r.at('r').at(P).at('x').remove()
  same(Object.getPrototypeOf(r.r[value]), Array.prototype, 'a remove below it')
  same(r.r[value][P], { y: 2 })
  r.at('r').at(P).at('z').set(3)
  same(Object.getPrototypeOf(r.r[value]), Array.prototype, 'a write below it')
  same(r.r[value][P], { y: 2, z: 3 })
  // a row whose prototype has fields of its own: a write below __proto__
  // makes the field new, and copies nothing of the prototype
  const proto = { inherited: 1 }
  const q = $({ k: Object.assign(Object.create(proto), { n: 1 }) })
  q.at('k').at(P).at('z').set(1)
  isRow(q.k[value], { z: 1 }, 'vivified over a row with a prototype of its own')
})
