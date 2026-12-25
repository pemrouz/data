// M1 gate tests: kernel + first operators, every collection node wrapped in
// the conformance kit (legality + replay) on every commit — the inverted
// ordering the v2 audit demanded. Plus the SCHEDULE.md clauses as tests.

import { test } from 'node:test'
import assert from 'node:assert'
import v8 from 'node:v8'
import { Runtime } from './runtime.ts'
import { SourceNode, DataNode, attachSettled, pathDelete } from './node.ts'
import { scope, runInScope } from './scope.ts'
import { filter, map, compare } from '../ops/rowops.ts'
import { sum, avg, length, ScalarNode } from '../ops/aggregate.ts'
import { conform, conformScalar } from '../conformance/harness.ts'
import { connectRecords } from '../compat/v2-records.ts'
import type { CommitBatch } from '../contract/delta.ts'

const same = assert.deepStrictEqual

type Row = { region: string; val: number; nested?: { deep: number } }
const rows = (): Record<string, Row> => ({
  a: { region: 'north', val: 10 },
  b: { region: 'south', val: 20 },
  c: { region: 'north', val: 30 },
})

test('source: object writes — add, path update, remove; conformant stream', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  conform(src)
  src.write('d', [], { region: 'east', val: 5 })
  src.write('a', ['val'], 11)
  src.remove('b')
  same(src.snapshot().get('a'), { region: 'north', val: 11 })
  same(src.snapshot().has('b'), false)
  same(src.snapshot().size, 3)
})

test('source: path-copy — oldValue is the untouched previous reference, off-path shares structure', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, { a: { region: 'north', val: 1, nested: { deep: 1 } } })
  const before = src.get('a')!
  let seen: { prev: Row; row: Row } | null = null
  src.connect({
    wantsOrder: false,
    origin: null,
    apply(b: CommitBatch<Row>) {
      const d = b.rows[0]
      if (d.op === 'update') seen = { prev: d.prev, row: d.row }
    },
  })
  src.write('a', ['nested', 'deep'], 2)
  assert.ok(seen)
  assert.strictEqual(seen!.prev, before) // oldValue = old reference, zero clones
  assert.strictEqual(seen!.prev.nested!.deep, 1)
  assert.strictEqual(seen!.row.nested!.deep, 2)
  assert.notStrictEqual(seen!.row, seen!.prev)
})

test('source: no-op writes are dropped centrally (no-phantom-events)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  let batches = 0
  src.connect({ wantsOrder: false, origin: null, apply: () => batches++ })
  src.write('a', ['val'], 10) // unchanged leaf
  src.write('a', [], src.get('a')!) // identical row reference
  same(batches, 0)
})

test('batch consolidation: add+remove annihilate; remove+add → update; update+update merges', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  conform(src)
  const batches: CommitBatch<Row>[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<Row>) => batches.push(b) })

  rt.batch(() => {
    src.write('x', [], { region: 'west', val: 1 })
    src.remove('x') // annihilate
    const prevA = src.get('a')!
    src.remove('a')
    src.write('a', [], { region: 'north', val: 99 }) // remove+add → update, prev = pre-batch row
    void prevA
    src.write('b', ['val'], 21)
    src.write('b', ['val'], 22) // update+update → one update, first prev
  })
  same(batches.length, 1)
  const byKey = new Map(batches[0].rows.map((d) => [d.key, d]))
  same(byKey.size, 2)
  const a = byKey.get('a')!
  assert.ok(a.op === 'update' && a.row.val === 99 && a.prev.val === 10)
  const b = byKey.get('b')!
  assert.ok(b.op === 'update' && b.row.val === 22 && b.prev.val === 20)
})

test('array source: minted int keys, order channel, v2 positional record projection', () => {
  const rt = new Runtime()
  const src = new SourceNode<number>(rt, [10, 20, 30])
  conform(src)
  same(src.currentOrder(), [0, 1, 2])

  const recs: any[] = []
  connectRecords(src, recs)
  same(recs, [{ type: 'update', key: [], value: [10, 20, 30] }])

  const k = src.insert(15, 1) // mid-insert: NO survivor is touched
  same(k, 3) // fresh key, never reused
  same(src.currentOrder(), [0, 3, 1, 2])
  same(recs[1], { type: 'insert', key: [], value: 15, at: 1 })

  src.remove(1) // remove the row VALUED 20 (key 1, now at index 2)
  same(recs[2], { type: 'remove', key: ['2'], value: 20 })

  src.write(0, [], 11)
  same(recs[3], { type: 'update', key: ['0'], value: 11 })
})

test('filter: enter/leave/forward classification through updates; conformant', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const north = filter(src, (r) => r.region === 'north')
  conform(north)
  same([...north.snapshot().keys()], ['a', 'c'])

  src.write('b', ['region'], 'north') // enter
  same(north.snapshot().size, 3)
  src.write('a', ['region'], 'west') // leave
  same(north.snapshot().size, 2)
  src.write('c', ['val'], 31) // forward (stays in)
  same(north.snapshot().get('c')!.val, 31)
  src.remove('c')
  same(north.snapshot().size, 1)
})

test('map: prev supplied from cache; equality cut-off suppresses no-ops', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const vals = map(src, (r) => r.val)
  conform(vals)
  same([...vals.snapshot().values()].sort((x, y) => x - y), [10, 20, 30])

  let updates = 0
  vals.connect({
    wantsOrder: false,
    origin: null,
    apply(b: CommitBatch<number>) {
      for (const d of b.rows) if (d.op === 'update') updates++
    },
  })
  src.write('a', ['val'], 99)
  same(updates, 1)
  src.write('a', ['region'], 'east') // val unchanged → mapped value Object.is-equal → cut off
  same(updates, 1)
})

test('compare: gt threshold filter', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const big = compare(src, 'gt', 'val', 15)
  conform(big)
  same([...big.snapshot().keys()].sort(), ['b', 'c'])
  src.write('a', ['val'], 16)
  same(big.snapshot().size, 3)
})

test('aggregates: sum/avg/length with projection exclusion, empty-set semantics, NaN poisoning', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const s = sum(src, 'val')
  const a = avg(src, 'val')
  const n = length(src)
  conformScalar(s)
  conformScalar(a)
  conformScalar(n)
  same(s.value(), 60)
  same(a.value(), 20)
  same(n.value(), 3)

  src.write('a', ['val'], 40) // 60 - 10 + 40
  same(s.value(), 90)
  same(a.value(), 30)

  src.write('d', [], { region: 'x', val: null as any }) // null projection → excluded
  same(s.value(), 90)
  same(a.value(), 30)
  same(n.value(), 4) // length counts rows, not projections

  src.write('a', ['region'], 'east') // field edit: count inert, sum unchanged
  same(n.value(), 4)
  same(s.value(), 90)

  src.remove('b')
  src.remove('c')
  src.remove('a')
  src.remove('d')
  same(s.value(), 0) // empty → 0
  same(a.value(), undefined) // empty → undefined, never NaN
  same(n.value(), 0)

  src.write('z', [], { region: 'q', val: NaN })
  assert.ok(Number.isNaN(s.value() as number)) // NaN poisons (v2 bit-for-bit)
})

test('chain: filter → sum stays consistent through churn (replay-verified)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const north = filter(src, (r) => r.region === 'north')
  const total = sum(north, 'val')
  conform(north)
  conformScalar(total)
  same(total.value(), 40)

  src.write('b', ['region'], 'north')
  same(total.value(), 60)
  src.write('b', ['val'], 25)
  same(total.value(), 65)
  src.write('b', ['region'], 'south')
  same(total.value(), 40)
  rt.batch(() => {
    src.write('a', ['val'], 100)
    src.remove('c')
    src.write('n1', [], { region: 'north', val: 7 })
  })
  same(total.value(), 107)
})

test('SCHEDULE 2: read-your-writes — source reads mid-batch see post-write; derived reads are consistent (flush-on-read)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const north = filter(src, (r) => r.region === 'north')
  const total = sum(north, 'val')
  let effects = 0
  north.connect({ wantsOrder: false, origin: null, apply: () => effects++ })

  rt.batch(() => {
    src.write('b', ['region'], 'north')
    same(src.get('b')!.region, 'north') // (a) source read-your-writes
    same(north.snapshot().size, 3) // (b) derived read consistent mid-batch
    same(total.value(), 60)
    same(effects, 0) // ...but NO effect fires mid-batch
  })
  same(effects, 1) // exactly once per commit
})

test('SCHEDULE 4/5: effects run post-settle, exception-isolated into AggregateError; re-entrant writes are next commits FIFO', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const log: string[] = []

  src.connect({
    wantsOrder: false, origin: null,
    apply(b: CommitBatch<Row>) {
      log.push(`A@${b.seq}`)
      if (b.seq === 1) src.write('r1', [], { region: 'r', val: 1 }) // queues as commit 2
    },
  })
  src.connect({
    wantsOrder: false, origin: null,
    apply(b: CommitBatch<Row>) {
      log.push(`B@${b.seq}`)
      if (b.seq === 1) throw new Error('sink B failed')
    },
  })

  assert.throws(
    () => src.write('a', ['val'], 99),
    (e: unknown) =>
      e instanceof AggregateError && e.errors.length === 1 && /sink B failed/.test(String(e.errors[0])),
  )
  // B's throw did not rob A (or B) of commit 2, and the queued write ran FIFO.
  same(log, ['A@1', 'B@1', 'A@2', 'B@2'])
  same(src.get('r1'), { region: 'r', val: 1 })
})

test('SCHEDULE 6: origin tokens — declarative echo suppression', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const mine = Symbol('my-sink')
  let seenOwn = 0
  let seenOther = 0
  src.connect({
    wantsOrder: false, origin: mine,
    apply(b: CommitBatch<Row>) {
      if (b.origin === mine) seenOwn++
      else seenOther++
    },
  })
  src.write('a', ['val'], 1) // default origin → delivered
  rt.withOrigin(mine, () => src.write('a', ['val'], 2)) // own origin → suppressed by runtime
  same(seenOther, 1)
  same(seenOwn, 0)
})

test('scopes: disposing a scope tears down its nodes/subscriptions synchronously', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  let deliveries = 0
  const s = scope(null)
  runInScope(s, () => {
    const north = filter(src, (r) => r.region === 'north')
    north.connect({ wantsOrder: false, origin: null, apply: () => deliveries++ })
  })
  src.write('a', ['val'], 1)
  same(deliveries, 1)
  s.dispose()
  src.write('a', ['val'], 2) // no delivery, no error — deterministic detach
  same(deliveries, 1)
  same(src.children.length, 0) // the filter detached from its parent
})

test('graph reflection: nodes carry id/kind/op/parents; onCommit reports per-node deltas', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const north = filter(src, (r) => r.region === 'north')
  const total = sum(north, 'val')
  const g = rt.graph()
  const byId = new Map(g.map((n) => [n.id, n]))
  same(byId.get(north.id)!.parents, [src.id])
  same(byId.get(total.id)!.parents, [north.id])
  same(byId.get(total.id)!.kind, 'scalar')

  const commits: any[] = []
  rt.onCommit((c) => commits.push(c))
  src.write('a', ['val'], 999)
  same(commits.length, 1)
  assert.ok(commits[0].nodes.length >= 3) // source, filter, sum all emitted
})

test('v2 records: object source — insert/update/remove/nested shapes', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, { a: { region: 'north', val: 10, nested: { deep: 1 } } })
  const recs: any[] = []
  connectRecords(src, recs)
  same(recs[0], { type: 'update', key: [], value: { a: { region: 'north', val: 10, nested: { deep: 1 } } } })
  src.write('b', [], { region: 'south', val: 2 })
  same(recs[1], { type: 'insert', key: [], value: { region: 'south', val: 2 }, at: 'b' })
  src.write('a', ['nested', 'deep'], 7)
  same(recs[2], { type: 'update', key: ['a', 'nested', 'deep'], value: 7 })
  src.remove('b')
  same(recs[3], { type: 'remove', key: ['b'], value: { region: 'south', val: 2 } })
})

test('batch consolidation: a leaf flip A→B→A annihilates (no phantom update) — surfaced by the ordered-port churn', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  conform(src) // the LegalityChecker rejects the phantom if it survives
  let batches = 0
  src.connect({ wantsOrder: false, origin: null, apply: () => batches++ })
  rt.batch(() => {
    src.write('a', ['region'], 'south')
    src.write('a', ['region'], 'north') // back to the pre-batch value
  })
  same(batches, 0) // net-zero batch: nothing emitted at all
  same(src.get('a')!.region, 'north')
  // and a flip that ALSO leaves another real change still emits exactly that
  rt.batch(() => {
    src.write('a', ['region'], 'south')
    src.write('a', ['region'], 'north')
    src.write('b', ['val'], 99)
  })
  same(batches, 1)
})

test('batch(fn, origin) stamps the commit — echo suppression works at batch level (seam-agent regression)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const mine = Symbol('batch-origin')
  let suppressed = 0
  let delivered = 0
  src.connect({
    wantsOrder: false, origin: mine,
    apply(b: CommitBatch<Row>) {
      if (b.origin === mine) suppressed++
      else delivered++
    },
  })
  rt.batch(() => src.write('a', ['val'], 1), mine) // must stamp `mine` → runtime-suppressed
  same(delivered, 0)
  same(suppressed, 0)
  rt.batch(() => src.write('a', ['val'], 2)) // default origin → delivered
  same(delivered, 1)
})

test('batch() issued INSIDE an effect defers as a next commit (queue-shape regression from the types gate)', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const log: number[] = []
  let once = false
  src.connect({
    wantsOrder: false, origin: null,
    apply(b: CommitBatch<Row>) {
      log.push(b.seq)
      if (!once) {
        once = true
        rt.batch(() => {
          src.write('b', ['val'], 777)
          src.write('c', ['val'], 888)
        })
      }
    },
  })
  src.write('a', ['val'], 1)
  same(log, [1, 2]) // the deferred batch ran as ONE next commit, no crash
  same(src.get('b')!.val, 777)
  same(src.get('c')!.val, 888)
})

// ── review fixes (2026-07-12, the component-scopes adversarial review) ───────
// Effect-phase hardening the boundary machinery leaned on: snapshot iteration
// (a disposal below the cursor silently skipped the next sink) and bornSeq
// (a sink born mid-commit double-applied the commit its snapshot contained).

test('REVIEW FIX: disposing an EARLIER same-node subscription from inside an effect does not skip the next sink', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  const got: string[] = []
  const s1 = src.connect({ wantsOrder: false, origin: null, apply: () => got.push('s1') })
  src.connect({
    wantsOrder: false,
    origin: null,
    apply: () => {
      got.push('s2')
      s1.dispose() // splices below the live cursor — pre-fix, s3 was skipped
    },
  })
  src.connect({ wantsOrder: false, origin: null, apply: () => got.push('s3') })
  src.write('d', [], { region: 'east', val: 5 })
  same(got, ['s1', 's2', 's3'])
})

test('REVIEW FIX: a sink connected from inside an effect skips the commit it was born in (bornSeq — its init snapshot already contains it)', () => {
  const rt = new Runtime()
  const a = new SourceNode<Row>(rt, rows())
  const b = new SourceNode<Row>(rt, rows())
  const late: CommitBatch<Row>[] = []
  let done = false
  a.connect({
    wantsOrder: false,
    origin: null,
    apply: () => {
      if (done) return
      done = true
      // b settles in the SAME commit and its effects run AFTER a's — the new
      // sink is in b.effects before b's iteration, so only bornSeq saves it
      // from double-applying the batch its snapshot already contains.
      b.connect({ wantsOrder: false, origin: null, apply: (batch: CommitBatch<Row>) => late.push(batch) })
    },
  })
  rt.batch(() => {
    a.write('d', [], { region: 'east', val: 5 })
    b.write('e', [], { region: 'west', val: 6 })
  })
  same(late.length, 0)
  b.write('f', [], { region: 'north', val: 7 }) // the NEXT commit arrives normally
  same(late.length, 1)
  same(late[0].rows[0].key, 'f')
})

test('REVIEW FIX: Scope.dispose completes past a throwing cleanup — siblings still run, failures rethrow as one AggregateError', () => {
  const s = scope(null)
  const ran: string[] = []
  s.onDispose(() => ran.push('first'))
  s.onDispose(() => {
    throw new Error('bad-cleanup')
  })
  s.onDispose(() => ran.push('last'))
  let err: unknown
  try {
    s.dispose()
  } catch (e) {
    err = e
  }
  same(ran, ['last', 'first']) // LIFO, and the walk continued past the throw
  assert.ok(err instanceof AggregateError)
  same((err as AggregateError).errors.length, 1)
  same(((err as AggregateError).errors[0] as Error).message, 'bad-cleanup')
})

// ── SourceNode.move() (STATUS gap 5) ─────────────────────────────────────────
//
// A pure order-channel reposition: no row delta; settle emits the rotation
// as a legal orderMove script (diffOrder's survivor-rotation pass — inert
// for insert/remove-only commits, which never rotate survivors). Composes
// with data writes in one batch(); object-born sources reject loudly.
test('SourceNode.move(): order-only emission, batch composition, clamping, object-born rejects', () => {
  const rt = new Runtime()
  const src = new SourceNode<{ v: number }>(rt, [{ v: 1 }, { v: 2 }, { v: 3 }, { v: 4 }])
  conform(src)
  const batches: CommitBatch<{ v: number }>[] = []
  src.connect({ wantsOrder: true, origin: null, apply: (b) => batches.push(b) })

  src.move(0, 3)
  same(src.currentOrder(), [1, 2, 3, 0])
  same(batches.length, 1)
  same(batches[0].rows, [])
  assert.ok(batches[0].order!.length > 0)

  // move + data write in ONE batch → one commit carrying both channels
  batches.length = 0
  rt.batch(() => {
    src.move(0, 0)
    src.write(2, ['v'], 30)
  })
  same(batches.length, 1)
  same(src.currentOrder(), [0, 1, 2, 3])
  same(batches[0].rows.length, 1)
  same(batches[0].rows[0].op, 'update')
  assert.ok(batches[0].order!.length > 0)

  // clamping + no-ops: same position and missing key emit nothing
  batches.length = 0
  src.move(0, 0)
  src.move(999, 2)
  same(batches.length, 0)
  src.move(1, -5) // clamps to front
  same(src.currentOrder(), [1, 0, 2, 3])

  const osrc = new SourceNode<{ v: number }>(rt, { a: { v: 1 } })
  assert.throws(() => osrc.move('a', 0), /object-born/)
})

// ── M6 Phase 2: adopted-object store equivalence ─────────────────────────────
// The adopted lane ($(obj) keeps the caller's object; promote() exits to the
// packed lane on the first structural write) must be OBSERVABLY IDENTICAL to
// a store that was promoted from step 0: same batches (rows, ops, prev/row
// references' values, paths), same iteration order, same snapshots — with the
// promotion point swept across the script by the seeds (different seeds place
// the first insert/remove at different steps).
test('M6 P2: adopted vs force-promoted — seeded 300-step scripts, equal batches + iteration order', () => {
  const lcg = (seed: number) => {
    let s = seed >>> 0
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 4294967296)
  }
  type R = { val: number; nested: { deep: number } }
  const mkObj = (): Record<string, R> => {
    const o: Record<string, R> = {}
    for (let i = 0; i < 40; i++) o['k' + i] = { val: i, nested: { deep: i } }
    for (let i = 0; i < 10; i++) o[String(100 + i)] = { val: i, nested: { deep: i } } // numeric-LIKE string keys
    return o
  }
  const strip = (b: CommitBatch<R>) => ({
    rows: b.rows.map((d: any) => ({ op: d.op, key: d.key, row: d.row, prev: d.prev, path: d.path })),
    order: b.order ?? null,
  })

  for (const seed of [1, 7, 42]) {
    const rtA = new Runtime()
    const A = new SourceNode<R>(rtA, mkObj())
    const rtB = new Runtime()
    const B = new SourceNode<R>(rtB, mkObj())
    B.store.promote() // force-promoted twin from step 0
    conform(A)
    conform(B)
    const bA: CommitBatch<R>[] = []
    const bB: CommitBatch<R>[] = []
    A.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<R>) => bA.push(b) })
    B.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<R>) => bB.push(b) })

    const rnd = lcg(seed)
    let promoted = false
    const step = (src: SourceNode<R>, rt: Runtime, r1: number, r2: number, r3: number) => {
      const keys = [...src.store.keys()]
      const k = keys[(r1 * keys.length) | 0]
      if (r2 < 0.45) src.write(k, ['val'], (r3 * 1000) | 0)
      else if (r2 < 0.6) src.write(k, ['nested', 'deep'], (r3 * 1000) | 0)
      else if (r2 < 0.72) src.write('n' + ((r3 * 1e6) | 0), [], { val: 1, nested: { deep: 1 } })
      else if (r2 < 0.84) src.remove(k)
      else
        rt.batch(() => {
          src.write(k, ['val'], (r3 * 1000) | 0)
          src.write('m' + ((r3 * 1e6) | 0), [], { val: 2, nested: { deep: 2 } })
        })
    }
    for (let i = 0; i < 300; i++) {
      const r1 = rnd()
      const r2 = rnd()
      const r3 = rnd()
      if (!promoted && A.store.obj === null) promoted = true
      step(A, rtA, r1, r2, r3)
      step(B, rtB, r1, r2, r3)
      // Byte-equal latest batch, identical iteration order, identical state.
      same(bA.length, bB.length, `batch count @ seed ${seed} step ${i}`)
      if (bA.length > 0) same(strip(bA[bA.length - 1]), strip(bB[bB.length - 1]), `batch @ seed ${seed} step ${i}`)
      same([...A.store.keys()], [...B.store.keys()], `iteration order @ seed ${seed} step ${i}`)
    }
    same(A.snapshot(), B.snapshot())
    assert.ok(A.store.obj === null, `seed ${seed}: script contained structural writes — A must have promoted`)
    same(bA.length, bB.length)
  }

  // The pure-update script (the bounds-source shape): NEVER promotes — the
  // adopted lane is the steady state, and equivalence still holds.
  const rtA = new Runtime()
  const A = new SourceNode<R>(rtA, mkObj())
  const rtB = new Runtime()
  const B = new SourceNode<R>(rtB, mkObj())
  B.store.promote()
  conform(A)
  conform(B)
  const rnd = lcg(99)
  for (let i = 0; i < 100; i++) {
    const k = 'k' + ((rnd() * 40) | 0)
    const v = (rnd() * 1000) | 0
    A.write(k, ['val'], v)
    B.write(k, ['val'], v)
  }
  same(A.snapshot(), B.snapshot())
  assert.ok(A.store.obj !== null, 'pure-update script: the adopted lane must never promote')
  // 1-vs-'1' invariant holds in the adopted lane: numeric probe MISSES the
  // numeric-LIKE string key '100'.
  same(A.store.has(100), false)
  same(A.store.has('100'), true)
  same(A.get(100), undefined)
})

// ── M6 Phase 3: adopted-array (ident) store + virtual order channel ──────────
// $(arr) adopts the array as slots (key i ≡ slot i, no keySlot build) and the
// order channel stays VIRTUAL (identity) while only tail appends happen; the
// first remove / move / mid-insert materializes both. The transition must be
// invisible: same batches, same synthesized-vs-diffed order deltas, same
// iteration, as a twin whose keys were materialized from step 0.
test('M6 P3: adopted-array vs force-materialized — seeded churn across the ident→mapped transition', () => {
  const lcg = (seed: number) => {
    let s = seed >>> 0
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 4294967296)
  }
  type R = { val: number }
  const mkArr = (): R[] => Array.from({ length: 30 }, (_, i) => ({ val: i }))
  const strip = (b: CommitBatch<R>) => ({
    rows: b.rows.map((d: any) => ({ op: d.op, key: d.key, row: d.row, prev: d.prev, path: d.path })),
    order: b.order ?? null,
  })

  for (const seed of [3, 11, 77]) {
    const rtA = new Runtime()
    const A = new SourceNode<R>(rtA, mkArr())
    const rtB = new Runtime()
    const B = new SourceNode<R>(rtB, mkArr())
    B.store.materializeKeys()
    void B.currentOrder() // materialize B's order channel from step 0 too
    conform(A)
    conform(B)
    const bA: CommitBatch<R>[] = []
    const bB: CommitBatch<R>[] = []
    A.connect({ wantsOrder: true, origin: null, apply: (b: CommitBatch<R>) => bA.push(b) })
    B.connect({ wantsOrder: true, origin: null, apply: (b: CommitBatch<R>) => bB.push(b) })

    const rnd = lcg(seed)
    const step = (src: SourceNode<R>, rt: Runtime, r1: number, r2: number, r3: number) => {
      const keys = [...src.store.keys()]
      const k = keys[(r1 * keys.length) | 0]
      if (r2 < 0.4) src.write(k, ['val'], 1000 + ((r3 * 1e6) | 0))
      else if (r2 < 0.6) src.insert({ val: 2000 + ((r3 * 1e6) | 0) }) // tail append
      else if (r2 < 0.72) src.insert({ val: 3000 + ((r3 * 1e6) | 0) }, (r3 * keys.length) | 0) // mid-insert
      else if (r2 < 0.85) src.remove(k)
      else src.move(k, (r3 * keys.length) | 0)
    }
    for (let i = 0; i < 300; i++) {
      const r1 = rnd()
      const r2 = rnd()
      const r3 = rnd()
      step(A, rtA, r1, r2, r3)
      step(B, rtB, r1, r2, r3)
      same(bA.length, bB.length, `batch count @ seed ${seed} step ${i}`)
      if (bA.length > 0) same(strip(bA[bA.length - 1]), strip(bB[bB.length - 1]), `batch @ seed ${seed} step ${i}`)
      same([...A.store.keys()], [...B.store.keys()], `key iteration @ seed ${seed} step ${i}`)
      same(A.currentOrder(), B.currentOrder(), `order @ seed ${seed} step ${i}`)
    }
    same(A.snapshot(), B.snapshot())
    assert.ok(!A.store.ident, `seed ${seed}: churn included removes — A must have materialized`)
  }
})

test('M6 P3: virtual order — tail appends synthesize orderInserts (key ≡ index) without materializing', () => {
  const rt = new Runtime()
  const src = new SourceNode<{ v: number }>(rt, [{ v: 0 }, { v: 1 }])
  conform(src)
  const batches: CommitBatch<{ v: number }>[] = []
  src.connect({ wantsOrder: true, origin: null, apply: (b: CommitBatch<{ v: number }>) => batches.push(b) })

  // Two appends in ONE batch: synthesized ascending orderInserts, and both
  // channels stay virtual (ident store, null order).
  rt.batch(() => {
    src.insert({ v: 2 })
    src.insert({ v: 3 })
  })
  same(batches.length, 1)
  same(batches[0].order, [
    { op: 'orderInsert', key: 2, index: 2 },
    { op: 'orderInsert', key: 3, index: 3 },
  ])
  assert.ok(src.store.ident, 'tail appends keep the ident lane')
  // NB: conform()'s replay kit reads currentOrder() every commit, which
  // legitimately materializes the order channel (a read is allowed to). The
  // stays-virtual property is asserted on an UNOBSERVED twin:
  const rt2 = new Runtime()
  const bare = new SourceNode<{ v: number }>(rt2, [{ v: 0 }])
  bare.insert({ v: 1 })
  rt2.batch(() => {
    bare.insert({ v: 2 })
    bare.insert({ v: 3 })
  })
  assert.ok(bare.store.ident, 'unobserved: appends keep the ident lane')
  assert.ok((bare as any).order === null, 'unobserved: appends keep the order virtual')
  same([...bare.currentOrder()!], [0, 1, 2, 3]) // the read materializes the identity

  // A mid-batch append + remove in one batch: the remove materializes with
  // the pre-batch order correctly reconstructed (peeling the same-batch
  // append off the identity tail) — diffOrder emits remove + insert.
  rt.batch(() => {
    src.insert({ v: 4 }) // virtual append (key 4)
    src.remove(1) // materializes; preBatch must be [0,1,2,3] — NOT including 4
  })
  same(batches.length, 2)
  const od = batches[1].order ?? []
  same(od.filter((d) => d.op === 'orderRemove').length, 1)
  same(od.filter((d) => d.op === 'orderInsert').map((d) => d.key), [4])
  same([...src.currentOrder()!], [0, 2, 3, 4])
  same(src.snapshot().size, 4)

  // 231k-ingest guard: adoption is O(1) — the ctor must not walk the array.
  const big = new Array<{ v: number }>(231_000).fill({ v: 1 })
  const t0 = performance.now()
  const bigSrc = new SourceNode<{ v: number }>(rt, big)
  const dt = performance.now() - t0
  assert.ok(bigSrc.store.ident && bigSrc.rowCount() === 231_000)
  assert.ok(dt < 5, `231k array adoption took ${dt.toFixed(2)} ms — must be ~0 (O(1), no per-row walk)`)
})

// ── data 5: the row version (data-lane.1, data-store.5) ──────────────────────
// A write may name the row's version. The store keeps it in a column by slot
// (never in the row, never in a Map) and keeps it even when the write changes
// nothing: a row's version is its LAST write's.

test('data 5: write(…, ver) stores the version — even for a no-op write — with no delta and the same row object', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows()) // adopted object lane
  conform(src)
  const batches: CommitBatch<Row>[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b) => batches.push(b) })
  assert.strictEqual(src.store.vers, null, 'no column until a write names a version')
  assert.strictEqual(src.versionOf('a'), undefined)

  src.write('a', ['val'], 11, undefined, 5)
  assert.strictEqual(src.versionOf('a'), 5)
  assert.ok(src.store.obj === null, 'the first versioned write promotes (the column needs slots)')
  same(batches.length, 1)
  assert.strictEqual(src.versionOf('b'), undefined, 'rows not written yet have no version')

  // A write that changes nothing: the version moves, nothing is emitted, and
  // the row stays the very same object (data-store.5).
  const rowA = src.get('a')
  src.write('a', ['val'], 11, undefined, 6)
  assert.strictEqual(src.versionOf('a'), 6)
  same(batches.length, 1, 'a no-op write emits nothing (clause 8), versioned or not')
  assert.ok(src.get('a') === rowA && src.get('a') === src.get('a'), 'two reads of an unchanged row give the same object')
  same(Object.keys(rowA!), ['region', 'val'], 'the version is never a field of the row')

  // Another row's write leaves this one alone.
  src.write('b', [], { region: 'south', val: 21 }, undefined, 7)
  assert.ok(src.get('a') === rowA)
  assert.strictEqual(src.versionOf('a'), 6)
  assert.strictEqual(src.versionOf('b'), 7)

  // An unversioned write that CHANGES the row clears its version; one that
  // changes nothing leaves it.
  src.write('a', ['val'], 12)
  assert.strictEqual(src.versionOf('a'), undefined)
  src.write('a', ['val'], 12, undefined, 8)
  src.write('a', ['val'], 12)
  assert.strictEqual(src.versionOf('a'), 8)

  // Adds: with a version, and without (a fresh slot never shows a stale number).
  src.write('d', [], { region: 'east', val: 1 }, undefined, 9)
  src.write('e', [], { region: 'east', val: 2 })
  assert.strictEqual(src.versionOf('d'), 9)
  assert.strictEqual(src.versionOf('e'), undefined)

  // Large versions are exact up to 2^53 (an epoch in the high bits).
  src.write('d', ['val'], 1, undefined, 2 ** 53 - 1)
  assert.strictEqual(src.versionOf('d'), 2 ** 53 - 1)

  // NaN and non-numbers are refused BEFORE anything is written.
  const rowD = src.get('d')
  assert.throws(() => src.write('d', ['val'], 2, undefined, NaN), /a version is a number, not NaN/)
  assert.throws(() => src.write('d', ['val'], 2, undefined, '3' as any), /a version is a number/)
  assert.ok(src.get('d') === rowD)
  assert.strictEqual(src.versionOf('d'), 2 ** 53 - 1)

  // A deep write to a dead key still throws and stores nothing.
  assert.throws(() => src.write('ghost', ['val'], 1, undefined, 10), /not live/)
  assert.strictEqual(src.versionOf('ghost'), undefined)

  // A data 4 caller never pays: no versions, no column.
  const plain = new SourceNode<Row>(rt, rows())
  plain.write('a', ['val'], 2)
  plain.remove('b')
  plain.write('z', [], { region: 'x', val: 0 })
  assert.strictEqual(plain.store.vers, null)
  assert.ok(plain.store.obj !== null || plain.store.keySlot.size > 0)
})

test('data 5: remove(…, ver) — a field delete stores it (even a no-op), a whole-row remove drops it', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, { a: { n: 1, meta: { note: 0 } }, b: { list: [1, 2] } })
  conform(src)
  src.remove('a', ['meta', 'note'], 3)
  assert.strictEqual(src.versionOf('a'), 3)
  same(src.get('a'), { n: 1, meta: {} })
  const rowA = src.get('a')
  src.remove('a', ['meta', 'note'], 4) // absent leaf: a no-op delete, the version still moves
  assert.strictEqual(src.versionOf('a'), 4)
  assert.ok(src.get('a') === rowA)
  src.remove('a', ['n']) // unversioned and it changes the row: the version clears
  assert.strictEqual(src.versionOf('a'), undefined)

  // An array element delete is refused (clause 10a) and stores nothing.
  src.write('b', ['list'], [1, 2], undefined, 5)
  assert.throws(() => src.remove('b', ['list', 0], 6), /sparse hole/)
  assert.strictEqual(src.versionOf('b'), 5)

  // A whole-row remove drops the version with the row (no tombstone) …
  src.remove('b', undefined, 7)
  assert.strictEqual(src.versionOf('b'), undefined)
  // … a remove of a non-live key stores nothing …
  src.remove('ghost', undefined, 8)
  src.remove('ghost', ['x'], 8)
  assert.strictEqual(src.versionOf('ghost'), undefined)
  // … and the row added again starts fresh.
  src.write('b', [], { list: [] })
  assert.strictEqual(src.versionOf('b'), undefined)
  src.write('b', [], { list: [3] }, undefined, 9)
  assert.strictEqual(src.versionOf('b'), 9)
  assert.throws(() => src.remove('b', undefined, NaN), /not NaN/)
  assert.ok(src.hasRow('b'))
})

test('data 5: array-born sources keep versions in the ident lane, through materialize and compaction', () => {
  const rt = new Runtime()
  const src = new SourceNode<{ v: number }>(rt, [{ v: 0 }, { v: 1 }, { v: 2 }])
  conform(src)
  src.write(1, ['v'], 10, undefined, 100)
  src.write(3, [], { v: 3 }, undefined, 103) // a tail append: key 3 ≡ slot 3
  assert.ok(src.store.ident, 'versions do not leave the ident lane (slot ≡ key there)')
  assert.strictEqual(src.versionOf(1), 100)
  assert.strictEqual(src.versionOf(3), 103)
  assert.strictEqual(src.versionOf(0), undefined)
  src.insert({ v: 4 }) // an unversioned append
  assert.strictEqual(src.versionOf(4), undefined)
  src.remove(0) // the first remove materializes the keys
  assert.ok(!src.store.ident)
  assert.strictEqual(src.versionOf(1), 100)
  assert.strictEqual(src.versionOf(3), 103)
  for (let i = 5; i < 40; i++) src.write(i, [], { v: i }, undefined, 1000 + i)
  for (let i = 5; i < 38; i++) src.remove(i) // past half holes: the store compacts
  assert.ok(src.store.holes < 20, 'compaction ran')
  same([1, 2, 3, 4, 38, 39].map((k) => src.versionOf(k)), [100, undefined, 103, undefined, 1038, 1039])
  same(src.versionOf(5), undefined)
})

test('data 5: a versioned write issued inside an effect queues WITH its version', () => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, rows())
  let once = false
  src.connect({
    wantsOrder: false,
    origin: null,
    apply: () => {
      if (once) return
      once = true
      src.write('c', ['val'], 31, undefined, 42) // re-entrant: queued as the next commit
      src.remove('a', undefined, 43)
    },
  })
  src.write('b', ['val'], 21, undefined, 41)
  assert.strictEqual(src.versionOf('b'), 41)
  assert.strictEqual(src.versionOf('c'), 42)
  assert.strictEqual(src.get('c')!.val, 31)
  assert.strictEqual(src.hasRow('a'), false)
})

test('data 5: the version column matches a reference model through seeded churn (adds, no-ops, field deletes, removes, compaction)', () => {
  let seed = 0x5eed
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  for (const born of ['object', 'promoted'] as const) {
    const rt = new Runtime()
    const init: Record<string, any> = {}
    for (let i = 0; i < 20; i++) init['k' + i] = { n: i, f: { x: 1 } }
    const src = new SourceNode<any>(rt, init)
    if (born === 'promoted') src.promote()
    conform(src)
    const ref = new Map<string, number | undefined>() // live key → version
    for (let i = 0; i < 20; i++) ref.set('k' + i, undefined)
    let ver = 1
    for (let step = 0; step < 4000; step++) {
      const k = 'k' + rand(48)
      const v = rand(4) === 0 ? undefined : ver++
      const live = ref.has(k)
      const op = rand(10)
      const doStep = () => {
        if (op < 4) {
          // a field write: a no-op one time in three
          if (!live) return
          const row = src.get(k)
          const val = rand(3) === 0 ? row.n : row.n + 1
          const changes = !Object.is(row.n, val)
          src.write(k, ['n'], val, undefined, v)
          if (v !== undefined) ref.set(k, v)
          else if (changes) ref.set(k, undefined)
        } else if (op < 6) {
          // a whole-row write: an add or an update
          src.write(k, [], { n: step, f: { x: 1 } }, undefined, v)
          ref.set(k, v)
        } else if (op < 7) {
          // a field delete: a no-op when the field is gone
          if (!live) {
            src.remove(k, ['f', 'x'], v)
            return
          }
          const had = src.get(k).f?.x !== undefined
          src.remove(k, ['f', 'x'], v)
          if (v !== undefined) ref.set(k, v)
          else if (had) ref.set(k, undefined)
        } else {
          src.remove(k, undefined, v)
          ref.delete(k)
        }
      }
      if (rand(5) === 0) rt.batch(doStep)
      else doStep()
      for (let j = 0; j < 48; j++) {
        const kk = 'k' + j
        if (src.versionOf(kk) !== ref.get(kk))
          throw new Error(`${born} step ${step}: ${kk} version ${src.versionOf(kk)} vs model ${ref.get(kk)}`)
      }
    }
    assert.ok(src.store.vers !== null)
  }
})

// ── a batch that spans two calls (data 5: a backed source's take) ────────────

test('runtime: openBatch/closeBatch make one commit, mid-batch in between; an attach between them defers (clause 7)', () => {
  const rt = new Runtime()
  const src = new SourceNode<number>(rt, { a: 1 })
  const seen: string[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b) => seen.push(b.rows.map((d) => `${d.op}:${String(d.key)}`).join(',')) })
  const seq0 = rt.seq
  rt.openBatch()
  assert.strictEqual(rt.midBatch, true)
  src.write('a', [], 2)
  src.write('b', [], 3)
  rt.batch(() => src.write('c', [], 4)) // a nested batch() closes without committing
  const late: unknown[] = []
  // an attach between the two calls waits for the commit: init sees all three writes
  const h = attachSettled(rt, () => {
    late.push(src.snapshot().size)
    return src.connect({ wantsOrder: false, origin: null, apply: (b) => late.push(b.seq) })
  })
  assert.deepStrictEqual(late, [])
  assert.deepStrictEqual(seen, [])
  rt.closeBatch()
  assert.strictEqual(rt.midBatch, false)
  assert.strictEqual(rt.seq, seq0 + 1)
  assert.deepStrictEqual(seen, ['update:a,add:b,add:c'])
  assert.deepStrictEqual(late, [3])
  src.write('a', [], 5)
  assert.deepStrictEqual(late, [3, rt.seq])
  h.dispose()
})

test('runtime: openBatch refuses inside batch() and inside an effect; closeBatch needs its openBatch', () => {
  const rt = new Runtime()
  const src = new SourceNode<number>(rt, { a: 1 })
  assert.throws(() => rt.batch(() => rt.openBatch()), /opens only between commits/)
  assert.strictEqual(rt.midBatch, false)
  let inEffect: unknown = null
  src.connect({
    wantsOrder: false,
    origin: null,
    apply: () => {
      try {
        rt.openBatch()
      } catch (e) {
        inEffect = e
      }
    },
  })
  src.write('a', [], 2)
  assert.match(String(inEffect), /opens only between commits/)
  assert.throws(() => rt.closeBatch(), /without its openBatch/)
  rt.openBatch()
  assert.throws(() => rt.openBatch(), /opens only between commits/)
  rt.closeBatch()
  assert.strictEqual(rt.midBatch, false)
})

// ── a settle that throws inside a commit ─────────────────────────────────────
// Since SCHEDULE_VERSION 5 a view whose function throws never unwinds the
// commit (clause 4): a map leaves the row out, the commit completes, and the
// error joins the flush's AggregateError. What can still unwind a commit is a
// fault in the runtime's own work around the views, such as a node's ingest
// (a fault in data's own code): `faulty` plants one. Each test below checks
// SCHEDULE 5's rule for the map, then its first rule again for an unwind.

// A child of `parent` whose ingest throws `err` while `armed()` says so.
function faulty(parent: DataNode<any>, err: Error, armed: (b: CommitBatch<any>) => boolean): DataNode<any> {
  class Faulty extends DataNode<any> {
    ingest(from: DataNode<any>, b: CommitBatch<any>): void {
      if (armed(b)) throw err
      super.ingest(from, b)
    }
    settle() {
      return null
    }
    snapshot() {
      return new Map()
    }
  }
  return new Faulty(parent.runtime, 'operator', 'faulty', [parent])
}

test('runtime: a settle that throws inside a commit does not break later commits, of this source or another', () => {
  // A map fn that throws once. Before the fix the commit that threw stayed in
  // the runtime (its agenda, its emitted batches, the map's input), so every
  // later commit of every source met it again and threw the same error.
  // SCHEDULE 5 (clause 4): the map leaves the row out, the commit completes
  // and the source's sinks are told; the row maps again when it next changes.
  const rt = new Runtime()
  const src = new SourceNode<{ v: number }>(rt, { a: { v: 1 }, c: { v: 5 } })
  let throwOnce = true
  const mapErr = new Error('map fn threw')
  const m = map(src, (r) => {
    if (r.v === 2 && throwOnce) {
      throwOnce = false
      throw mapErr
    }
    return r.v * 10
  })
  conform(m)
  const mapSeen: string[] = []
  m.connect({ wantsOrder: false, origin: null, apply: (b) => mapSeen.push(b.rows.map((d) => `${d.op}:${String(d.key)}=${String(d.op === 'remove' ? d.prev : d.row)}`).join(',')) })
  const srcSeen: number[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b) => srcSeen.push(b.rows.length) })
  const other = new SourceNode<number>(rt, { x: 1 })
  const otherSeen: string[] = []
  other.connect({ wantsOrder: false, origin: null, apply: (b) => otherSeen.push(b.rows.map((d) => `${d.op}:${String(d.key)}=${String(d.row)}`).join(',')) })

  assert.throws(
    () => src.write('a', ['v'], 2),
    (e: any) => e instanceof AggregateError && e.message === 'data: 1 view(s) failed during commit' && e.errors.length === 1 && e.errors[0].cause === mapErr,
  )
  assert.strictEqual(rt.midBatch, false)
  assert.strictEqual(rt.dropped, null) // the commit completed
  same(mapSeen, ['remove:a=10']) // the row is left out of the map
  same(srcSeen, [1])
  // another source commits, and only its own batch reaches its sinks
  other.write('x', [], 2)
  same(otherSeen, ['update:x=2'])
  same(mapSeen, ['remove:a=10'])
  same(srcSeen, [1])
  // the same source commits again; the left-out row is mapped again
  src.write('a', ['v'], 3)
  same(mapSeen, ['remove:a=10', 'add:a=30'])
  same(srcSeen, [1, 1])
  same(m.snapshot().get('a'), 30)
  src.write('c', ['v'], 6)
  same(mapSeen, ['remove:a=10', 'add:a=30', 'update:c=60'])
  // and a batch() still commits as one
  rt.batch(() => {
    other.write('x', [], 3)
    src.write('c', ['v'], 7)
  })
  same(otherSeen, ['update:x=2', 'update:x=3'])
  same(mapSeen, ['remove:a=10', 'add:a=30', 'update:c=60', 'update:c=70'])

  // A commit that unwinds (a fault in a node's ingest): the commit is
  // dropped, and later commits, of this source or another, go on.
  const fault = new Error('fan-out fault')
  let arm = true
  faulty(src, fault, () => {
    const was = arm
    arm = false
    return was
  })
  assert.throws(() => src.write('a', ['v'], 4), (e: unknown) => e === fault)
  assert.strictEqual(rt.midBatch, false)
  same(rt.dropped?.error, fault)
  other.write('x', [], 4)
  same(otherSeen, ['update:x=2', 'update:x=3', 'update:x=4'])
  same(mapSeen, ['remove:a=10', 'add:a=30', 'update:c=60', 'update:c=70']) // the dropped commit reached no sink
  same(srcSeen, [1, 1, 1, 1])
  src.write('a', ['v'], 5)
  same(mapSeen, ['remove:a=10', 'add:a=30', 'update:c=60', 'update:c=70', 'update:a=50'])
  same(srcSeen, [1, 1, 1, 1, 1])
})

test('runtime: a settle that throws keeps the flush going — an effect error before it is thrown with it (clause 4)', () => {
  // P's sink writes Q (queued, clause 5) and then throws; Q's commit, the
  // next in the flush, throws as its map settles. Before the fix the settle
  // error left the flush at once and the effect error was lost.
  // SCHEDULE 5: the map leaves Q's row out and the commit completes; both
  // errors come out as one AggregateError, the view's naming the row.
  const rt = new Runtime()
  const P = new SourceNode<number>(rt, { x: 0 })
  const Q = new SourceNode<number>(rt, { y: 0 })
  const settleErr = new Error('settle threw')
  const effectErr = new Error('effect threw')
  map(Q, (v) => {
    if (v > 0) throw settleErr
    return v
  })
  P.connect({ wantsOrder: false, origin: null, apply: () => {
    Q.write('y', [], 1)
    throw effectErr
  } })
  assert.throws(() => P.write('x', [], 1), (e: unknown) => {
    assert.ok(e instanceof AggregateError, 'clause 4: one AggregateError of every error')
    const errs = (e as AggregateError).errors
    same(errs.length, 2)
    same(errs[0], effectErr)
    same((errs[1] as Error).cause, settleErr)
    assert.match((errs[1] as Error).message, /threw on row "y" — left out of that view until the row changes/)
    same((e as Error).message, 'data: 1 view(s) and 1 effect(s) failed during commit')
    return true
  })
  same(rt.dropped, null)
  // a row fault alone is one AggregateError too (clause 4, VERSION 5)
  assert.throws(() => Q.write('y', [], 2), (e: any) => e instanceof AggregateError && e.errors.length === 1 && e.errors[0].cause === settleErr)

  // A commit that unwinds, after an effect error: both are thrown.
  const P2 = new SourceNode<number>(rt, { x: 0 })
  const Q2 = new SourceNode<number>(rt, { y: 0 })
  const fault = new Error('fan-out fault')
  faulty(Q2, fault, (b) => (b.rows[0] as any).row > 0)
  P2.connect({ wantsOrder: false, origin: null, apply: () => {
    Q2.write('y', [], 1)
    throw effectErr
  } })
  assert.throws(() => P2.write('x', [], 1), (e: unknown) => {
    assert.ok(e instanceof AggregateError, 'clause 4: one AggregateError of every error')
    same((e as AggregateError).errors, [effectErr, fault])
    assert.match((e as Error).message, /1 commit\(s\) did not complete/)
    return true
  })
  same(rt.dropped?.error, fault)
  // a commit that threw alone is thrown as it was
  assert.throws(() => Q2.write('y', [], 2), (e: unknown) => e === fault)
})

test('runtime: after a settle throws, the write queue drains in order in the same flush (clause 5)', () => {
  // P's sink queues a write to Q and then one to R. Q's commit throws as its
  // map settles; R's write still commits next, in this flush, before any
  // later write. Before the fix R's write waited in the queue until an
  // unrelated write's own commit had run. SCHEDULE 5: the map leaves Q's row
  // out and its commit completes; then the same with a commit that unwinds.
  for (const how of ['map', 'unwind'] as const) {
    const rt = new Runtime()
    const P = new SourceNode<number>(rt, { x: 0 })
    const Q = new SourceNode<number>(rt, { y: 0 })
    const R = new SourceNode<number>(rt, { z: 0 })
    const S = new SourceNode<number>(rt, { s: 0 })
    const err = new Error('settle threw')
    if (how === 'map')
      map(Q, (v) => {
        if (v === 1) throw err
        return v
      })
    else faulty(Q, err, (b) => (b.rows[0] as any).row === 1)
    const order: string[] = []
    R.connect({ wantsOrder: false, origin: null, apply: (b) => order.push(`R${String((b.rows[0] as any).row)}`) })
    S.connect({ wantsOrder: false, origin: null, apply: () => order.push('S') })
    P.connect({ wantsOrder: false, origin: null, apply: () => {
      Q.write('y', [], 1)
      R.write('z', [], 1)
    } })
    if (how === 'map')
      assert.throws(() => P.write('x', [], 1), (e: any) => e instanceof AggregateError && e.errors.length === 1 && e.errors[0].cause === err)
    else assert.throws(() => P.write('x', [], 1), /settle threw/)
    same(order, ['R1'], how)
    same(R.get('z'), 1)
    S.write('s', [], 1)
    same(order, ['R1', 'S'], how)
  }
})

test('runtime: a commit that unwinds after a map left a row out names both, and the next commit starts clean (clauses 4 and 5)', () => {
  // The map leaves row a out (clause 4, VERSION 5) and emits b's change; a
  // fault in its child's ingest then unwinds the commit. Nothing is rolled
  // back, so the row stays out: its error is thrown with the fault's, once.
  const rt = new Runtime()
  const src = new SourceNode<number>(rt, { a: 0, b: 0 })
  const mapErr = new Error('map fn threw')
  const m = map(src, (v) => {
    if (v === 1) throw mapErr
    return v
  })
  const fault = new Error('fan-out fault')
  let arm = true
  faulty(m, fault, () => arm)
  assert.throws(
    () =>
      rt.batch(() => {
        src.write('a', [], 1)
        src.write('b', [], 2)
      }),
    (e: any) => {
      assert.ok(e instanceof AggregateError)
      same(e.errors.length, 2)
      same(e.errors[0].cause, mapErr)
      assert.match(e.errors[0].message, /threw on row "a"/)
      same(e.errors[1], fault)
      same(e.message, 'data: 2 error(s) during commit: 1 commit(s) did not complete, 1 view(s) failed')
      return true
    },
  )
  same(m.snapshot().has('a'), false) // left out, as the error says
  arm = false
  src.write('b', [], 3) // nothing of the dropped commit is named again
  same(m.snapshot().get('b'), 3)
})

test('runtime: a commit that unwinds before a second source written in the batch settles: that source commits next, in the same flush, and a view made in the batch takes it once (conform, and as views made after it on a twin runtime)', () => {
  // P and Q are written in one batch, then V is made over Q (its first
  // state has Q's write: it keeps a birth). The commit unwinds as P
  // settles (a fault in a node's ingest), before Q's turn. Before the fix
  // the runtime dropped V's birth but Q kept its pending change for its
  // next write: that commit gave V the batch again (an add for a key V
  // had), and Q's sinks waited for an unrelated write.
  const rt = new Runtime()
  const P = new SourceNode<number>(rt, { x: 0 })
  const Q = new SourceNode<number>(rt, { a: 1 })
  const fault = new Error('fan-out fault')
  let arm = false
  faulty(P, fault, () => arm)
  const W = filter(Q, () => true) // made before the batch
  conform(W)
  const qSeen: string[] = []
  Q.connect({ wantsOrder: false, origin: null, apply: (b) => qSeen.push(b.rows.map((d) => `${d.op}:${String(d.key)}`).join(',')) })
  let V: DataNode<number> | null = null
  assert.throws(
    () =>
      rt.batch(() => {
        P.write('x', [], 1) // P first in the dirty list
        Q.write('b', [], 2)
        V = filter(Q, () => true) // made after Q's write
        conform(V)
        arm = true
      }),
    (e: unknown) => e === fault, // the one error, as it was thrown
  )
  arm = false
  same(rt.dropped?.error, fault)
  same(qSeen, ['add:b']) // Q committed next, in the same flush
  same([...W.snapshot().keys()], ['a', 'b'])
  Q.write('c', [], 3) // conform: V takes c once, not the batch again
  same(qSeen, ['add:b', 'add:c'])
  const twin = new Runtime()
  const Q2 = new SourceNode<number>(twin, { a: 1, b: 2, c: 3 })
  same([...V!.snapshot()], [...filter(Q2, () => true).snapshot()])
  same([...W.snapshot()], [...filter(Q2, () => true).snapshot()])
  P.write('x', [], 2) // P goes on
  same(P.get('x'), 2)
})

test('runtime: each source the commits that unwind had not settled commits after them, in order, and goes on: none is left marked dirty off the list', () => {
  // P, Q and R are written in one batch. P's commit unwinds before Q and
  // R settle; Q's, next, unwinds before R settles; R's completes. A source
  // left marked dirty but off the runtime's list would never commit again:
  // its later writes would wait for good.
  const rt = new Runtime()
  const P = new SourceNode<number>(rt, { p: 0 })
  const Q = new SourceNode<number>(rt, { q: 0 })
  const R = new SourceNode<number>(rt, { r: 0 })
  const fp = new Error('P fault')
  const fq = new Error('Q fault')
  let armP = false
  let armQ = false
  faulty(P, fp, () => armP)
  faulty(Q, fq, () => armQ)
  const seen: string[] = []
  for (const [name, s] of [['P', P], ['Q', Q], ['R', R]] as const)
    s.connect({ wantsOrder: false, origin: null, apply: (b) => seen.push(`${name}${String((b.rows[0] as any).row)}`) })
  assert.throws(
    () =>
      rt.batch(() => {
        P.write('p', [], 1)
        Q.write('q', [], 1)
        R.write('r', [], 1)
        armP = armQ = true
      }),
    (e: any) => e instanceof AggregateError && e.errors.length === 2 && e.errors[0] === fp && e.errors[1] === fq && /2 commit\(s\) did not complete/.test(e.message),
  )
  armP = armQ = false
  same(seen, ['R1']) // R committed, after both
  same(rt.dropped?.error, fp) // the first that did not complete
  P.write('p', [], 2)
  Q.write('q', [], 2)
  R.write('r', [], 2)
  same(seen, ['R1', 'P2', 'Q2', 'R2']) // each goes on
})

test('runtime: a view made in the batch over a source that settled before the commit unwound keeps its birth while another source is left to commit: that commit gives it its source\'s writes since the making (conform, and as a view made after it on a twin runtime)', () => {
  // P, Q and R are written in one batch; V and its map W are made over P
  // between two writes to it (V keeps a birth: P's state with w). P
  // settles first, so V is on the commit's list when Q's fan-out throws;
  // R had not settled, so it commits next, in the same flush. V's birth
  // must stay for that commit: it is how V takes x, written after it was
  // made, as P will not commit it again. A birth dropped there left V
  // without x for good.
  const rt = new Runtime()
  const P = new SourceNode<number>(rt, { p: 0 })
  const Q = new SourceNode<number>(rt, { q: 0 })
  const R = new SourceNode<number>(rt, { r: 0 })
  const fault = new Error('Q fault')
  let arm = false
  faulty(Q, fault, () => arm)
  let V: DataNode<number> | null = null
  let W: DataNode<number> | null = null
  assert.throws(
    () =>
      rt.batch(() => {
        P.write('w', [], 1)
        V = filter(P, () => true) // made after P's write: a birth
        conform(V)
        W = map(V, (v) => v * 2) // over a view made in the batch
        conform(W)
        P.write('x', [], 2) // a write after the making
        Q.write('q', [], 1)
        R.write('r', [], 1)
        arm = true
      }),
    (e: unknown) => e === fault,
  )
  arm = false
  same(rt.dropped?.error, fault)
  const twin = new Runtime()
  const P2 = new SourceNode<number>(twin, { p: 0, w: 1, x: 2 })
  same([...V!.snapshot()], [...filter(P2, () => true).snapshot()])
  same([...W!.snapshot()], [...map(filter(P2, () => true), (v) => v * 2).snapshot()])
  P.write('y', [], 3) // conform: V and W take y once, and nothing again
  same([...V!.snapshot()], [['p', 0], ['w', 1], ['x', 2], ['y', 3]])
  same([...W!.snapshot()], [['p', 0], ['w', 2], ['x', 4], ['y', 6]])
})

test('runtime: a node made in a batch and disposed before its commit is not settled at that commit, whatever its class does with no inputs', () => {
  // A consumer's node class (DataNode is exported) need not give nothing
  // when it has no inputs: this one counts its settles. One made after a
  // write in the batch keeps a birth; disposed in the batch, it has none,
  // and the commit must not settle it.
  class Counting extends DataNode<number> {
    settles = 0
    settle() {
      this.settles++
      return null
    }
    snapshot() {
      return new Map<string, number>()
    }
  }
  const rt = new Runtime()
  const S = new SourceNode<number>(rt, { a: 1 })
  let kept: Counting | null = null
  let gone: Counting | null = null
  rt.batch(() => {
    S.write('b', [], 2)
    kept = new Counting(rt, 'operator', 'counting', [S]) // a birth
    gone = new Counting(rt, 'operator', 'counting', [S]) // a birth
    assert.ok(kept.birth !== null && gone.birth !== null)
    gone.dispose()
    S.write('c', [], 3) // a write after the making: the one kept has a change to take
  })
  assert.strictEqual(kept!.settles, 1, 'the one kept settles at the commit')
  assert.strictEqual(gone!.settles, 0, 'the one disposed is not settled')
})

test('runtime: births held by a commit that unwinds after every source settled go with it: later views made in a batch take their batches once (conform, and as views made after them on a twin runtime)', () => {
  const twinOf = (rows: Record<string, number>): number[][] => {
    const t = new Runtime()
    const S2 = new SourceNode<number>(t, rows)
    return [...map(filter(S2, () => true), (v) => v).snapshot()] as any
  }
  // (1) The commit unwinds after B, made in the batch, was put on the
  // commit's list and before it settled: B keeps the state it was made
  // with, and its birth must go (a birth kept would be taken by a later
  // commit that has births of its own, giving B a change it has).
  {
    const rt = new Runtime()
    const S = new SourceNode<number>(rt, { a: 1 })
    const F = filter(S, () => true)
    const fault = new Error('fan-out fault')
    let arm = false
    faulty(F, fault, () => arm)
    let B: DataNode<number> | null = null
    assert.throws(
      () =>
        rt.batch(() => {
          S.write('b', [], 2)
          B = filter(S, () => true) // made after S's write: a birth
          conform(B)
          arm = true
        }),
      (e: unknown) => e === fault,
    )
    arm = false
    same([...B!.snapshot().keys()], ['a', 'b'])
    S.write('c', [], 3) // B takes c
    rt.batch(() => {
      S.write('d', [], 4)
      map(filter(S, () => true), (v) => v) // a batch with births of its own
    })
    same([...B!.snapshot()], twinOf({ a: 1, b: 2, c: 3, d: 4 }))
  }
  // (2) The commit unwinds after B1, made in the batch, took F's change
  // since its making (F's settled rows, kept for the commit's other
  // births): what F gave at that commit must go too, or a view made over F
  // in the next batch of the flush takes its change from those rows. Both
  // batches are queued by an effect, so they commit in one flush.
  {
    const rt = new Runtime()
    const S = new SourceNode<number>(rt, { a: 1 })
    const C = new SourceNode<number>(rt, { t: 0 })
    const F = filter(S, () => true)
    const fault = new Error('fan-out fault')
    let arm = false
    let B1: DataNode<number> | null = null
    let B2: DataNode<number> | null = null
    C.connect({ wantsOrder: false, origin: null, apply: () => {
      rt.batch(() => {
        S.write('b', [], 2)
        B1 = map(F, (v) => v) // a birth: F as it is now
        faulty(B1, fault, () => {
          const was = arm
          arm = false
          return was
        })
        S.write('c', [], 3) // B1 takes c at the commit, and its child throws
        arm = true
      })
      rt.batch(() => {
        S.write('d', [], 4)
        B2 = map(F, (v) => v) // made after the write: F with d
        conform(B2)
      })
    } })
    assert.throws(() => C.write('t', [], 1), (e: unknown) => e === fault)
    arm = false
    same([...B2!.snapshot()], twinOf({ a: 1, b: 2, c: 3, d: 4 }))
    same([...F.snapshot()], twinOf({ a: 1, b: 2, c: 3, d: 4 }))
  }
})

test('runtime: a view made in a batch whose rebirth throws is stopped like any view that throws; the commit completes (clause 4, VERSION 5)', () => {
  // At the batch's commit a view made in it first takes each parent's
  // change since its making (rebirth), which reads the parent: here a
  // parent whose read throws then. The view is stopped; every other node
  // and effect takes the commit.
  const rt = new Runtime()
  const src = new SourceNode<number>(rt, { a: 1 })
  const p = filter(src, () => true)
  const readErr = new Error('the read threw')
  let armed = false
  const real = p.snapshot.bind(p)
  p.snapshot = () => {
    if (armed) throw readErr
    return real()
  }
  const sib = filter(src, (v) => v > 0)
  conform(sib)
  const told: string[] = []
  sib.connect({ wantsOrder: false, origin: null, apply: (b) => told.push(...b.rows.map((d) => `${d.op} ${String(d.key)}`)) })
  let x: DataNode<any> | null = null
  assert.throws(
    () =>
      rt.batch(() => {
        src.write('b', [], 2)
        x = map(p, (v) => v * 10) // a write above: it keeps a birth
        armed = true
      }),
    (e: any) =>
      e instanceof AggregateError &&
      e.message === 'data: 1 view(s) failed during commit' &&
      /^data: map view threw during a commit and is stopped/.test(e.errors[0].message) &&
      e.errors[0].cause === readErr,
  )
  armed = false
  assert.strictEqual((x as unknown as DataNode<any>).disposed, true)
  same(told, ['add b'])
  same(p.snapshot().get('b'), 2)
  same(rt.dropped, null)
  src.write('c', [], 3)
  same(told, ['add b', 'add c'])
})

// ── consolidation faults that data 5's check C2 found (BACKING.md C2) ────────

test('batch consolidation: a remove then an add of an Object.is-equal row annihilates (no phantom update, clause 8)', () => {
  const rt = new Runtime()
  const shared = { region: 'north', val: 1 }
  const src = new SourceNode<unknown>(rt, { p: 5, s: 'text', n: NaN, z: -0, o: shared, q: { v: 1 } })
  conform(src) // the legality checker fails a phantom update on its commit
  const batches: CommitBatch<unknown>[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b) => batches.push(b) })
  rt.batch(() => {
    src.remove('p')
    src.write('p', [], 5)
    src.remove('s')
    src.write('s', [], 'text')
    src.remove('n')
    src.write('n', [], NaN)
    src.remove('o')
    src.write('o', [], shared) // the same object back
  })
  same(batches.length, 0) // nothing changed: no commit at all
  // not Object.is: still an update with the row before (+0 is not -0; an
  // equal but new object is a new row)
  rt.batch(() => {
    src.remove('z')
    src.write('z', [], 0)
    src.remove('q')
    src.write('q', [], { v: 1 })
    src.remove('p')
    src.write('p', [], 5)
  })
  same(batches.length, 1)
  same(batches[0].rows.map((d) => `${d.op}:${String(d.key)}`).sort(), ['update:q', 'update:z'])

  // an array-born source: the row annihilates, the position change stays
  const arr = new SourceNode<number>(rt, [7, 8])
  conform(arr)
  const ab: CommitBatch<number>[] = []
  arr.connect({ wantsOrder: true, origin: null, apply: (b) => ab.push(b) })
  rt.batch(() => {
    arr.remove(0)
    arr.write(0, [], 7) // back at the end
  })
  same(ab.length, 1)
  same(ab[0].rows, [])
  same(ab[0].order, [{ op: 'orderMove', key: 1, index: 0, from: 1 }])
})

test('batch consolidation: a same-path write that made a parent never annihilates, though its leaf comes back', () => {
  // pathCopy makes a new object where the row, or an object on the way, is
  // missing or not a plain object or array. The leaf then reads the same as
  // before the batch, but the row has changed: the merge must send it.
  const rt = new Runtime()
  const bytes = new Uint8Array([1, 2])
  const src = new SourceNode<any>(rt, { e: {}, five: 5, text: 'p', nul: null, mid: { n: 5 }, bin: { b: bytes } })
  conform(src) // legality: no phantom, no deleted marker on an empty path
  const batches: CommitBatch<any>[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b) => batches.push(b) })
  // a replica kept by the sink must end equal to the source's reads
  const replica = new Map(src.snapshot())
  src.connect({
    wantsOrder: false, origin: null,
    apply: (b) => {
      for (const d of b.rows) {
        if (d.op === 'remove') replica.delete(d.key)
        else replica.set(d.key, d.row)
      }
    },
  })
  rt.batch(() => {
    src.write('e', ['n', 'y'], 1) // makes n
    src.write('e', ['n', 'y'], undefined) // the leaf reads undefined again
    src.write('five', ['a'], 1) // the row 5 becomes an object
    src.remove('five', ['a'])
    src.write('text', ['a'], 1)
    src.remove('text', ['a'])
    src.write('nul', ['a'], 1)
    src.remove('nul', ['a'])
    src.write('mid', ['n', 'y'], 1) // n: 5 becomes an object
    src.write('mid', ['n', 'y'], undefined)
    src.write('bin', ['b', 'x'], 1) // bytes are spread into an object
    src.write('bin', ['b', 'x'], undefined)
  })
  same(batches.length, 1)
  const byKey = new Map(batches[0].rows.map((d) => [d.key, d as any]))
  same([...byKey.keys()].sort(), ['bin', 'e', 'five', 'mid', 'nul', 'text'])
  for (const d of byKey.values()) {
    same(d.op, 'update')
    same(d.path, []) // a whole-row update: at the path the leaf reads the same
    same(d.deleted, undefined)
    assert.strictEqual(d.row, src.get(d.key))
  }
  same(byKey.get('e').prev, {})
  same(byKey.get('e').row, { n: { y: undefined } })
  same(byKey.get('five').prev, 5)
  same(byKey.get('five').row, {})
  same(byKey.get('text').prev, 'p')
  same(byKey.get('nul').prev, null)
  same(byKey.get('nul').row, {})
  same(byKey.get('mid').prev, { n: 5 })
  same(byKey.get('mid').row, { n: { y: undefined } })
  assert.strictEqual(byKey.get('bin').prev.b, bytes)
  same(replica, src.snapshot())

  // every parent on the way was a plain object: still net zero, as before
  // (clause 10: at the leaf, absence is undefined)
  const keep = new SourceNode<any>(rt, { k: { n: {} }, a: { list: [{ v: 1 }] } })
  const kb: CommitBatch<any>[] = []
  keep.connect({ wantsOrder: false, origin: null, apply: (b) => kb.push(b) })
  rt.batch(() => {
    keep.write('k', ['n', 'y'], 1)
    keep.write('k', ['n', 'y'], undefined)
    keep.write('a', ['list', '0', 'v'], 2)
    keep.write('a', ['list', '0', 'v'], 1)
  })
  same(kb.length, 0)
})

test('batch consolidation: a change merged to nothing keeps the row before the batch as the next change\'s prev', () => {
  // A field set and then set back to undefined in one batch merges to
  // nothing (clause 10: at the leaf, absence is undefined), but the store
  // now holds a new object with the field holding undefined. A later change
  // of the row in the same batch must still send the row before the batch
  // as its prev (delta.ts: the first prev), the row the sinks were told.
  const rt = new Runtime()
  const k0 = { b: 1 }
  const r0 = { b: 1 }
  const s0 = { b: 1 }
  const src = new SourceNode<any>(rt, { k: k0, r: r0, s: s0 })
  conform(src) // legality and replay
  const batches: CommitBatch<any>[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b) => batches.push(b) })
  rt.batch(() => {
    for (const key of ['k', 'r', 's']) {
      src.write(key, ['a'], {})
      src.write(key, ['a'], undefined)
    }
    src.write('k', ['n'], 1) // a change after
    src.remove('r') // a remove after
    src.write('s', [], s0) // the row before, written back: still nothing
  })
  same(batches.length, 1)
  const byKey = new Map(batches[0].rows.map((d) => [d.key, d as any]))
  same([...byKey.keys()].sort(), ['k', 'r'])
  same(byKey.get('k').op, 'update')
  assert.strictEqual(byKey.get('k').prev, k0)
  assert.strictEqual(byKey.get('k').row, src.get('k'))
  same(byKey.get('k').path, [])
  same(byKey.get('r').op, 'remove')
  assert.strictEqual(byKey.get('r').prev, r0)
  // the next batch starts clean: its prev is the row as the last batch left it
  const k1 = src.get('k')
  rt.batch(() => src.write('k', ['n'], 2))
  same(batches.length, 2)
  assert.strictEqual((batches[1].rows[0] as any).prev, k1)
  same((batches[1].rows[0] as any).path, ['n'])
})

test('batch consolidation: a leaf flipped twice at one path sends nothing; a later write there keeps its path and the first prev', () => {
  // A flip A→B→A nets to nothing at its path, though the store now holds a
  // new object. The rest of the batch merges with that update, which keeps
  // the row before the batch as its prev and its path (delta.ts): a second
  // flip nets to nothing again, a write at the same path keeps that path,
  // and a write at another path is whole-row (the common prefix of two
  // paths). A batch is nothing when every leaf it wrote reads as before.
  const rt = new Runtime()
  const r0 = () => ({ x: 1, y: 1 })
  const g0 = r0()
  const h0 = r0()
  const src = new SourceNode<any>(rt, { k: r0(), f: r0(), g: g0, h: h0, p: { n: 5 } })
  conform(src) // legality and replay
  const batches: CommitBatch<any>[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b) => batches.push(b) })
  rt.batch(() => {
    for (const v of [2, 1, 2, 1]) src.write('k', ['x'], v) // x flipped twice
    for (const v of [2, 1]) src.write('f', ['x'], v) // x flipped,
    for (const v of [2, 1]) src.write('f', ['y'], v) // then y flipped
    for (const v of [2, 1, 3]) src.write('g', ['x'], v) // x flipped, then a change at x
    for (const v of [2, 1]) src.write('h', ['x'], v) // x flipped,
    src.write('h', ['y'], 2) // then a change at y
    src.write('p', ['n', 'y'], 1) // makes n a parent where it was 5,
    src.write('p', ['n', 'y'], undefined)
    src.write('p', ['n'], 5) // and n is 5 again
  })
  same(batches.length, 1)
  const byKey = new Map(batches[0].rows.map((d) => [d.key, d as any]))
  same([...byKey.keys()].sort(), ['g', 'h'])
  same(byKey.get('g').op, 'update')
  assert.strictEqual(byKey.get('g').prev, g0)
  same(byKey.get('g').path, ['x'])
  same(byKey.get('g').row, { x: 3, y: 1 })
  assert.strictEqual(byKey.get('h').prev, h0)
  same(byKey.get('h').path, [])
  same(byKey.get('h').row, { x: 1, y: 2 })
  // a batch with no other change sends nothing at all
  rt.batch(() => {
    for (const v of [2, 1, 2, 1]) src.write('k', ['x'], v)
  })
  same(batches.length, 1)
})

test('batch consolidation: a field write, then the row before written back whole, sends nothing (clause 8)', () => {
  // The two writes have different paths, so the merge is a whole-row update;
  // but the last write put back the very row the batch began with
  // (Object.is), and an update whose row is its prev is a phantom.
  const rt = new Runtime()
  const o = { a: 1 }
  const src = new SourceNode<any>(rt, { p: 5, o, q: { a: 1 } })
  conform(src) // legality: no phantom
  const batches: CommitBatch<any>[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b) => batches.push(b) })
  rt.batch(() => {
    src.write('p', ['a'], 1) // 5 becomes { a: 1 }
    src.write('p', [], 5) // and 5 again
    src.write('o', ['a'], 2)
    src.write('o', [], o) // the same object as before the batch
  })
  same(batches.length, 0)
  assert.strictEqual(src.get('o'), o)
  // equal content in a new object is a real update at path [] (clause 8 asks
  // Object.is at the leaf; a new object is a new row)
  rt.batch(() => {
    src.write('q', ['a'], 2)
    src.write('q', [], { a: 1 })
  })
  same(batches.length, 1)
  same(batches[0].rows.length, 1)
  same(batches[0].rows[0].op, 'update')
  same((batches[0].rows[0] as any).path, [])
})

test('batch consolidation: clause 8\'s read of a row written twice counts a getter or a Proxy trap that throws as changed: the commit completes with a whole-row update', () => {
  // The source's settle reads the leaves along the paths written to see if
  // the row came back (clause 8); a getter or a Proxy trap on the row runs
  // there. Before the fix its throw unwound the commit: no sink was told,
  // and the error came out of the write. As sameContent does, a throw while
  // data reads counts as changed and is not kept.
  const boom = new Error('the row threw as it was read')
  for (const how of ['a getter', 'a Proxy trap'] as const) {
    let armed = false
    const once = (): void => {
      if (armed) {
        armed = false
        throw boom
      }
    }
    const row =
      how === 'a getter'
        ? {
            get g() {
              once()
              return { z: 1 }
            },
          }
        : new Proxy({ g: { z: 1 } }, {
            get(t, k) {
              once()
              return (t as any)[k]
            },
          })
    const rt = new Runtime()
    const src = new SourceNode<any>(rt, { r: row, s: 1 })
    const other = new SourceNode<number>(rt, { x: 0 })
    const f = filter(src, () => true)
    conform(f)
    const seen: string[] = []
    src.connect({ wantsOrder: false, origin: null, apply: (b) => seen.push(b.rows.map((d) => `${d.op}:${String(d.key)}:${JSON.stringify((d as any).path ?? null)}`).join(',')) })
    rt.batch(() => {
      src.write('r', ['g', 'z'], 2)
      src.write('r', ['g', 'z'], 1) // back: the settle reads the leaf
      src.write('s', [], 2)
      armed = true
    })
    same(armed, false, `${how}: the settle read the row`)
    same(rt.dropped, null, how) // the commit completed
    same(seen, ['update:r:[],update:s:[]'], how) // r counts as changed, whole-row
    same(f.snapshot().get('s'), 2, how)
    other.write('x', [], 1) // the next commit, on any source, is clean
    src.write('s', [], 3)
    same(seen.length, 2, how)
  }
})

// Views and effects are exception-isolated (SCHEDULE clause 4, VERSION 5), so only
// a fault in the runtime's own fan-out can still unwind a commit. Whatever unwinds
// it, the next commit must start clean: the stale agenda and emit lists used to
// ride into it — a filter re-processed the failed commit's batch instead of the new
// one, and the source's sinks got the failed commit delivered late, twice over.
test('a commit that unwinds mid-way leaves nothing behind for the next one', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, {})
  const seen: number[] = []
  src.connect({ wantsOrder: false, origin: null, apply: (b: CommitBatch<any>) => seen.push(b.seq) })
  const f = filter(src, () => true)
  conform(f)
  class FaultyChild extends DataNode<any> {
    armed = true
    ingest(from: DataNode<any>, b: CommitBatch<any>): void {
      if (this.armed) {
        this.armed = false
        throw new Error('fan-out fault')
      }
      super.ingest(from, b)
    }
    settle() {
      return null
    }
    snapshot() {
      return new Map()
    }
  }
  new FaultyChild(rt, 'operator', 'faulty', [src])
  assert.throws(() => src.write('a', [], 1), /fan-out fault/)
  src.write('b', [], 2)
  same(seen, [rt.seq]) // this commit, once — the failed one is not redelivered
  assert.ok(f.hasRow('b'))
})

test('a commit where a view AND an effect throw names both in the AggregateError', () => {
  const rt = new Runtime()
  const src = new SourceNode<any>(rt, {})
  filter(src, (r: any) => r.x > 0)
  src.connect({ wantsOrder: false, origin: null, apply() { throw new Error('sink boom') } })
  assert.throws(
    () => src.write('a', [], null),
    (e: any) => e instanceof AggregateError && e.message === 'data: 1 view(s) and 1 effect(s) failed during commit' && e.errors.length === 2,
  )
})

test('makeAll: a node whose dispose throws before the base dispose runs (a subclass made outside this tree) is still taken off its parents when the call that made it fails', async () => {
  const { makeAll } = await import('./node.ts')
  const rt = new Runtime()
  const src = new SourceNode<{ v: number }>(rt, { a: { v: 1 } })
  const made = new Error('the constructor threw')
  class HalfMade extends DataNode<any> {
    constructor(parent: DataNode<any>) {
      super(parent.runtime, 'operator', 'half', [parent]) // linked to its parent here
      throw made
    }
    dispose(): void {
      throw new Error('its own dispose throws first')
    }
    settle() {
      return null
    }
    snapshot() {
      return new Map()
    }
  }
  assert.throws(() => makeAll(() => new HalfMade(src)), (e) => e === made)
  assert.strictEqual(src.children.length, 0) // the base dispose finished it
})

test('makeAll: a call made inside another hands its nodes to the outer one, so they go if the outer call fails', async () => {
  const { makeAll } = await import('./node.ts')
  const rt = new Runtime()
  const src = new SourceNode<{ v: number }>(rt, { a: { v: 1 }, b: { v: 2 } })
  const other = new SourceNode<{ v: number }>(rt, { x: { v: 1 } })
  const inner: DataNode<any>[] = []
  const threw = new Error('the outer function threw')
  assert.throws(
    () =>
      makeAll(() =>
        filter(src, (r) => {
          // a view made from inside the outer view's function, as it seeds
          if (r.v === 1) inner.push(makeAll(() => sum(other, 'v')))
          if (r.v === 2) throw threw
          return true
        }),
      ),
    (e) => e === threw,
  )
  assert.strictEqual(inner.length, 1)
  assert.strictEqual(inner[0].disposed, true) // made inside, so it went with the outer call
  assert.strictEqual(other.children.length, 0)
  assert.strictEqual(src.children.length, 0)
})

test('a view stopped by a throw keeps none of the commit\'s batch it was given (clause 4)', () => {
  const rt = new Runtime()
  const src = new SourceNode<{ v: number }>(rt, { a: { v: 1 } })
  let armed = false
  const v = sum(src, 'v')
  const bad = length(src)
  // a view whose settle throws: stopped (disposed)
  const orig = bad.settle.bind(bad)
  bad.settle = (seq: number, o: any) => {
    if (armed) throw new Error('settle threw')
    return orig(seq, o)
  }
  armed = true
  assert.throws(() => src.write('b', [], { v: 2 }), (e: any) => e instanceof AggregateError && e.errors.length === 1)
  assert.strictEqual(bad.disposed, true)
  // the batch it was given is not kept: a handle kept on a stopped view
  // does not hold the commit's rows
  assert.strictEqual((bad as any).in0, null)
  assert.strictEqual((bad as any).inFrom0, null)
  assert.strictEqual(v.value(), 3)
})

test('a view made in a batch after a write and disposed before the batch closes is not settled at its commit (its function is not called, nothing is thrown)', () => {
  const rt = new Runtime()
  const src = new SourceNode<{ v: number }>(rt, { a: { v: 1 } })
  let calls = 0
  let after = false
  rt.batch(() => {
    src.write('b', [], { v: 2 }) // a write above it: the view keeps a birth
    const f = filter(src, (r) => {
      calls++
      if (after) throw new Error('called after it was disposed')
      return r.v > 0
    })
    f.dispose()
    after = true
    src.write('c', [], { v: 3 }) // a change since it was made
  })
  assert.strictEqual(calls, 2) // its first state only
  assert.strictEqual(src.snapshot().size, 3)
})

test('pathDelete makes the container that loses the field without it: what a spread and a delete gave, never a dictionary', () => {
  // data-store.9's review: `delete` on the copy left V8's object a
  // dictionary for its life. The copy is made from the other fields now;
  // the result must be what { ...o } and a delete gave: the same own keys
  // in the same order (index keys, names, enumerable symbols), the same
  // values, a field named __proto__ kept as a field, a numeric step naming
  // its text key, and the containers off the path shared.
  const sym = Symbol('s')
  const hidden = Symbol('h')
  const old = (row: any, path: (string | number)[]): any => {
    const root = Array.isArray(row) ? row.slice() : { ...row }
    let src = row
    let dst = root
    for (let i = 0; i < path.length - 1; i++) {
      const next = Array.isArray(src[path[i]]) ? src[path[i]].slice() : { ...src[path[i]] }
      dst[path[i]] = next
      src = src[path[i]]
      dst = next
    }
    delete dst[path[path.length - 1]]
    return root
  }
  const proto: any = {}
  Object.defineProperty(proto, '__proto__', { value: 7, writable: true, enumerable: true, configurable: true })
  proto.a = 1
  const withSyms: any = { a: 1, b: 2, [sym]: 3 }
  Object.defineProperty(withSyms, hidden, { value: 4, enumerable: false })
  const shared = { deep: true }
  const cases: [any, (string | number)[]][] = [
    [{ a: 1, b: 'x', c: [1, 2], d: shared }, ['b']],
    [{ a: 1, b: 'x', c: [1, 2], d: shared }, ['a']],
    [{ a: 1, b: 'x', c: [1, 2], d: shared }, ['d']],
    [{ '2': 'two', '10': 'ten', z: 1, y: 2 }, ['10']],
    [{ '2': 'two', '10': 'ten', z: 1, y: 2 }, [2]],
    [withSyms, ['a']],
    [proto, ['a']],
    [proto, ['__proto__']],
    [{ m: { a: 1, b: 2, c: 3 }, keep: shared }, ['m', 'b']],
    [{ xs: [{ a: 1, b: 2 }, { a: 3 }], keep: shared }, ['xs', 0, 'a']],
    [{ m: { n: { a: 1, b: 2 } } }, ['m', 'n', 'a']],
  ]
  // V8's own word on it (a natives call, allowed for functions made after
  // the flag is set)
  v8.setFlagsFromString('--allow-natives-syntax')
  const fast = new Function('o', 'return %HasFastProperties(o)') as (o: object) => boolean
  for (const [row, path] of cases) {
    const got = pathDelete(row, path) as any
    const want = old(row, path)
    let lost = got
    for (let i = 0; i < path.length - 1; i++) lost = lost[path[i]]
    assert.ok(fast(lost), `the container that lost ${String(path[path.length - 1])} keeps fast properties`)
    assert.deepStrictEqual(Reflect.ownKeys(got), Reflect.ownKeys(want), `keys at ${String(path)}`)
    assert.deepStrictEqual(got, want, `content at ${String(path)}`)
    let g = got
    let w = want
    for (let i = 0; i < path.length - 1; i++) {
      g = g[path[i]]
      w = w[path[i]]
      assert.deepStrictEqual(Reflect.ownKeys(g), Reflect.ownKeys(w))
    }
    assert.ok(!Object.hasOwn(g, path[path.length - 1]) || path[path.length - 1] === '__proto__' && !Object.hasOwn(g, '__proto__'))
    if (row.d === shared && path[0] !== 'd') assert.strictEqual(got.d, shared, 'a field off the path is shared')
    if (row.keep === shared) assert.strictEqual(got.keep, shared, 'a field off the path is shared')
  }
  assert.strictEqual(Object.getPrototypeOf(pathDelete(proto, ['a'])), Object.prototype)
  assert.strictEqual((pathDelete(proto, ['a']) as any).__proto__, 7, 'a field named __proto__ stays a field')
  assert.ok(!Object.hasOwn(pathDelete(proto, ['__proto__']) as object, '__proto__'))
  assert.strictEqual((pathDelete(withSyms, ['a']) as any)[sym], 3, 'an enumerable symbol is copied')
  assert.ok(!Object.hasOwn(pathDelete(withSyms, ['a']) as object, hidden), 'a symbol that is not enumerable is not')
  // the clause-10 rules come first, as before
  assert.strictEqual(pathDelete({ a: 1 }, ['b']), null)
  assert.strictEqual(pathDelete({ a: undefined }, ['a']), null)
  assert.throws(() => pathDelete({ xs: [1, 2] }, ['xs', 0]), /sparse hole/)
})
