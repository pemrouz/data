// conformance/versions.test.ts — the version of a view's row (data 5,
// data-sink.4: each diff entry carries the version of its row).
//
// DataNode.versionAt(key) gives the version of a node's row after the commit
// in flight, read from the version column of the source the row comes from.
// A sink's commit object reads it while the commit's effects run. These
// tests read it there, from an object-form sink on each view, for every key
// of the view's batch, and compare it with what the column says:
// - a live row's version is its source's (versionOf), through every view
//   that keeps its first parent's keys, chains of them and a mirror at its
//   parent now; a union's is the first operand's that holds the row;
// - a row a whole-row remove took out in this commit carries the version
//   that remove named (none if it named none; an add or a remove after it
//   in the batch decides), and only while that commit runs;
// - a row that leaves a view but stays in its source carries the source's;
// - a view whose keys are its own (group, distinct) gives none;
// - over a backed source, the backing's version, and none for a remove.

import { test } from 'node:test'
import assert from 'node:assert'
import { $, node, lane, HOT, backed, versionOf, Runtime } from '../api/index.ts'
import { Rand } from './value-kit.ts'
import { RefBacking } from './backing-ref.ts'

type R = { v: number; g: string; s?: { d: number } }

// versionAt of every key of every batch a view gives, read inside its sink
function watch(h: any, out: (key: unknown, ver: number | undefined, op: string) => void): void {
  h.sink({
    apply(b: any) {
      for (const d of b.rows) out(d.key, h[node].versionAt(d.key), d.op)
    },
  })
}

test('versionAt: a source gives its column, and a whole-row remove the version it named, only while its commit runs', () => {
  const rt = new Runtime()
  const d: any = $({ a: { v: 1 }, b: { v: 2 }, c: { v: 3 } } as Record<string, { v: number }>, { runtime: rt })
  const other: any = $({ x: 1 } as Record<string, number>, { runtime: rt })
  const w = lane(d)
  const seen: [string, unknown, number | undefined][] = []
  watch(d, (k, v, op) => seen.push([op, k, v]))
  const take = (): [string, unknown, number | undefined][] => seen.splice(0)

  w([{ type: HOT.update, key: ['a'], value: { v: 5 } }], [10])
  assert.deepStrictEqual(take(), [['update', 'a', 10]])
  w([{ type: HOT.remove, key: ['b'] }], [11])
  assert.deepStrictEqual(take(), [['remove', 'b', 11]])
  // the commit is over: the remove's version is not read after it
  other.at('x').set(2)
  assert.strictEqual(d[node].versionAt('b'), undefined)
  assert.strictEqual(versionOf(d, 'b'), undefined) // no tombstone in the column, as before

  // a write that names no version clears it; an add with none has none
  w([{ type: HOT.update, key: ['a', 'v'], value: 6 }, { type: HOT.insert, key: ['n'], value: { v: 0 } }])
  assert.deepStrictEqual(take(), [['update', 'a', undefined], ['add', 'n', undefined]])
  // a remove that names none carries none
  w([{ type: HOT.remove, key: ['a'] }])
  assert.deepStrictEqual(take(), [['remove', 'a', undefined]])
  // a field remove keeps the row: the column's version
  w([{ type: HOT.update, key: ['c'], value: { v: 3, t: 1 } }], [12])
  take()
  w([{ type: HOT.remove, key: ['c', 't'] }], [13])
  assert.deepStrictEqual(take(), [['update', 'c', 13]])

  // in one batch: a remove with a version, then the row again with none,
  // is an update with none (the column decides for a live row)
  w([{ type: HOT.remove, key: ['c'] }, { type: HOT.update, key: ['c'], value: { v: 9 } }], [14, 20])
  assert.deepStrictEqual(take(), [['update', 'c', 20]])
  w([{ type: HOT.remove, key: ['c'] }, { type: HOT.update, key: ['c'], value: { v: 8 } }, { type: HOT.remove, key: ['c'] }], [21, 22, 23])
  assert.deepStrictEqual(take(), [['remove', 'c', 23]]) // the last remove's
  w([{ type: HOT.update, key: ['c'], value: { v: 1 } }], [24])
  take()
  // a remove with a version, the row back, then a remove that names none: none
  rt.batch(() => {
    d[node].remove('c', undefined, 25)
    d[node].write('c', [], { v: 2 })
    d[node].remove('c')
  })
  assert.deepStrictEqual(take(), [['remove', 'c', undefined]])
  // a remove of a row that is not there names nothing
  w([{ type: HOT.remove, key: ['zz'] }], [26])
  assert.deepStrictEqual(take(), [])
  assert.strictEqual(d[node].versionAt('zz'), undefined)
})

test('versionAt: a versioned add outside a batch gives its diff entry its version, on a source of one level', () => {
  // written() commits at once outside a batch: the version is stored before
  // it (it was stored after, and the entry read undefined)
  const rt = new Runtime()
  const d: any = $({ a: 1 } as Record<string, number>, { runtime: rt })
  const src = d[node]
  const got: unknown[][] = []
  d.connect((_v: unknown, c: any) => {
    if (!c.first) got.push(c.diff.map((e: any) => [e.op, e.key, e.version]))
  })
  src.write('b', [], 2, undefined, 7)
  src.write('a', [], 3, undefined, 8)
  rt.batch(() => src.write('c', [], 4, undefined, 9))
  assert.deepStrictEqual(got, [[['add', 'b', 7]], [['update', 'a', 8]], [['add', 'c', 9]]])
  assert.strictEqual(versionOf(d, 'b'), 7)
  // through a view
  const f = d.filter(() => true)
  const fv: unknown[][] = []
  f.connect((_v: unknown, c: any) => {
    if (!c.first) fv.push(c.diff.map((e: any) => [e.op, e.key, e.version]))
  })
  src.write('e', [], 5, undefined, 10)
  assert.deepStrictEqual(fv, [[['add', 'e', 10]]])
})

test('versionAt: the versions a commit\'s removes named are dropped when that commit ends, not at the source\'s next commit', () => {
  const rt = new Runtime()
  const d: any = $({} as Record<string, { v: number }>, { runtime: rt })
  const w = lane(d)
  const recs: any[] = []
  const vers: number[] = []
  for (let i = 0; i < 1000; i++) {
    recs.push({ type: HOT.update, key: ['k' + i], value: { v: i } })
    vers.push(i + 1)
  }
  w(recs, vers)
  const seen: (number | undefined)[] = []
  const sub = d.sink({ apply: (b: any) => seen.push(d[node].versionAt(b.rows[0].key)) })
  w(recs.map((r) => ({ type: HOT.remove, key: r.key })), vers.map((v) => v + 5000))
  assert.deepStrictEqual(seen, [5001]) // read while the commit's effects run
  // the commit is over, and no other commit came: nothing is kept
  assert.strictEqual(d[node].removed, null)
  assert.strictEqual(d[node].versionAt('k0'), undefined)
  // a commit whose effect throws ends too
  w([{ type: HOT.update, key: ['a'], value: { v: 1 } }])
  const bad = d.sink({ apply: () => { throw new Error('boom') } })
  assert.throws(() => w([{ type: HOT.remove, key: ['a'] }], [9]), AggregateError)
  assert.strictEqual(d[node].removed, null)
  bad.dispose()
  sub.dispose()
})

// The view kinds over one source: each keeps the source's keys and rows
// (or projects them: map), so a row's version is the source's.
const KEEPS: [string, (s: any, ctl: any) => any][] = [
  ['filter', (s) => s.filter((r: R) => r.v > 1)],
  ['filter(fn, dep)', (s, ctl) => s.filter((r: R) => r.v >= (ctl[node].get('k') as number), ctl)],
  ['map', (s) => s.map((r: R) => ({ w: r.v * 2 }))],
  ['gt', (s) => s.gt('v', 2)],
  ['gt(reactive)', (s, ctl) => s.gt('v', ctl.at('t'))],
  ['between', (s) => s.between('v', [1, 4])],
  ['az', (s) => s.az('v')],
  ['za(n)', (s) => s.za('v', 3)],
  ['top', (s) => s.top(2)],
  ['limit', (s) => s.limit(3)],
  ['reverse', (s) => s.reverse()],
  ['values', (s) => s.values()],
  ['keys', (s) => s.keys()],
  ['filter.map', (s) => s.filter((r: R) => r.g !== 'z').map((r: R) => r.v)],
  ['gt.az', (s) => s.gt('v', 0).az('v')],
]

test('versionAt: through every view that keeps its source\'s keys, a union, an intersect, an except and a mirror, seeded; none for group and distinct', () => {
  const bad: string[] = []
  let checked = 0
  let removes = 0
  for (let seed = 1; seed <= 12; seed++) {
    const rand = new Rand(seed)
    const rt = new Runtime()
    const keys = ['a', 'b', 'c', 'd', 'e', 'f', '7', '01']
    const row = (): R => ({ v: rand.int(6), g: rand.pick(['x', 'y', 'z']), ...(rand.chance(0.3) ? { s: { d: rand.int(3) } } : {}) })
    const init = (): Record<string, R> => {
      const o: Record<string, R> = {}
      for (const k of keys) if (rand.chance(0.5)) o[k] = row()
      return o
    }
    const O1: any = $(init(), { runtime: rt, name: 'O1' })
    const O2: any = $(init(), { runtime: rt, name: 'O2' })
    const A: any = $([row(), row(), row()], { runtime: rt, name: 'A' })
    const ctl: any = $({ t: 2, k: 2 } as Record<string, number>, { runtime: rt })
    // the versions this commit's whole-row removes named, per source
    const named = new Map<any, Map<unknown, number>>([[O1[node], new Map()], [O2[node], new Map()], [A[node], new Map()]])
    const exp = (src: any, k: unknown): number | undefined => (src.hasRow(k) ? src.versionOf(k) : named.get(src)!.get(k))
    const check = (label: string, h: any, want: (k: unknown) => number | undefined): void =>
      watch(h, (k, v, op) => {
        checked++
        if (op === 'remove') removes++
        const e = want(k)
        if (!Object.is(v, e)) bad.push(`seed ${seed} ${label}: key ${String(k)} (${op}) gave ${v}, the column says ${e}`)
      })
    for (const [src, tag] of [[O1, 'O1'], [A, 'A']] as [any, string][])
      for (const [name, make] of KEEPS) check(`${tag}.${name}`, make(src, ctl), (k) => exp(src[node], k))
    // a union's row is its first operand's that holds it; a row the commit
    // took out of the union is the operand's whose row it was before the
    // commit (pre: each operand's keys before the step), never that of an
    // operand whose source holds the key outside its view
    const inF1 = (k: unknown): boolean => O1[node].hasRow(k) && O1[node].get(k).g !== 'x'
    const inF2 = (k: unknown): boolean => O2[node].hasRow(k) && O2[node].get(k).v > 1
    const pre = { o1: new Set<unknown>(), o2: new Set<unknown>(), f1: new Set<unknown>(), f2: new Set<unknown>() }
    const keepPre = (): void => {
      for (const s of Object.values(pre)) s.clear()
      for (const k of keys) {
        if (O1[node].hasRow(k)) pre.o1.add(k)
        if (O2[node].hasRow(k)) pre.o2.add(k)
        if (inF1(k)) pre.f1.add(k)
        if (inF2(k)) pre.f2.add(k)
      }
    }
    check('O1.union(O2)', O1.union(O2), (k) =>
      O1[node].hasRow(k) ? exp(O1[node], k) : O2[node].hasRow(k) ? exp(O2[node], k)
        : pre.o1.has(k) ? exp(O1[node], k) : pre.o2.has(k) ? exp(O2[node], k) : undefined)
    check('O1.filter.union(O2.gt)', O1.filter((r: R) => r.g !== 'x').union(O2.gt('v', 1)), (k) =>
      inF1(k) ? exp(O1[node], k) : inF2(k) ? exp(O2[node], k)
        : pre.f1.has(k) ? exp(O1[node], k) : pre.f2.has(k) ? exp(O2[node], k) : undefined)
    check('O1.intersect(O2)', O1.intersect(O2), (k) => exp(O1[node], k))
    check('O1.except(O2)', O1.except(O2), (k) => exp(O1[node], k))
    check('O1.group', O1.group((r: R) => r.g), () => undefined)
    check('O1.distinct', O1.distinct((r: R) => r.v), () => undefined)
    check('A.group', A.group((r: R) => r.g), () => undefined)
    // a mirror, moved between a view of O1 and a view of O2; each source
    // holds keys outside its view, and the two share keys, so a row the
    // move takes out may be in the new view's source too: it carries the
    // version of the view it left (left: that view's index, in a move's step)
    const M = [
      { h: O1.filter((r: R) => r.v !== 3), src: O1, has: (k: unknown) => O1[node].hasRow(k) && O1[node].get(k).v !== 3 },
      { h: O2.gt('v', 1).az('v'), src: O2, has: (k: unknown) => O2[node].hasRow(k) && O2[node].get(k).v > 1 },
    ]
    const mir: any = M[0].h.mirror()
    let cur = 0
    let left = -1
    check('mirror', mir, (k) =>
      M[cur].has(k) || left < 0 ? exp(M[cur].src[node], k) : exp(M[left].src[node], k))

    const srcs: [any, string[] | null][] = [[O1, keys], [O2, keys], [A, null]]
    for (let step = 0; step < 60; step++) {
      for (const m of named.values()) m.clear()
      keepPre()
      left = -1
      if (rand.chance(0.1)) {
        left = cur
        cur = 1 - cur
        mir.set(M[cur].h)
        continue
      }
      if (rand.chance(0.08)) {
        ctl.at('t').set(rand.int(5))
        ctl.at('k').set(rand.int(5))
        continue
      }
      rt.batch(() => {
        const n = 1 + rand.int(4)
        for (let i = 0; i < n; i++) {
          const [h, ks] = rand.pick(srcs)
          const s = h[node]
          const live: unknown[] = []
          s.each((k: unknown) => live.push(k))
          const ver = rand.chance(0.7) ? 100 + rand.int(1000) : undefined
          const r = rand.next()
          if (r < 0.35 && live.length > 0) {
            const k = rand.pick(live)
            named.get(s)!.delete(k)
            s.write(k, [], row(), undefined, ver)
          } else if (r < 0.55 && live.length > 0) {
            const k = rand.pick(live)
            named.get(s)!.delete(k)
            s.write(k, ['v'], rand.int(6), undefined, ver)
          } else if (r < 0.8 && live.length > 0) {
            const k = rand.pick(live)
            if (ver !== undefined) named.get(s)!.set(k, ver)
            else named.get(s)!.delete(k)
            s.remove(k, undefined, ver)
          } else if (ks !== null) {
            const k = rand.pick(ks)
            if (!s.hasRow(k)) named.get(s)!.delete(k)
            s.write(k, [], row(), undefined, ver)
          } else {
            s.insert(row())
          }
        }
      })
    }
  }
  assert.deepStrictEqual(bad.slice(0, 8), [], `${bad.length} version(s) differ`)
  assert.ok(checked > 2000 && removes > 200, `enough entries checked: ${checked}, ${removes} removes`)
})

const diffs = (calls: any[]) => calls.map((c) => c.diff.map((e: any) => [e.op, e.key, e.version]))

test('versionAt: a row a union takes out carries the version of the operand whose row it was, not of another source that holds its key', () => {
  // a union: k is in O2's view at 7, and in O1's source outside its view at 5
  const O1: any = $({} as Record<string, any>)
  const O2: any = $({} as Record<string, any>)
  lane(O1)([{ type: HOT.update, key: ['k'], value: { g: 'x', v: 0 } }], [5])
  lane(O2)([{ type: HOT.update, key: ['k'], value: { g: 'y', v: 3 } }], [7])
  const u = O1.filter((r: any) => r.g !== 'x').union(O2.gt('v', 1))
  const calls: any[] = []
  u.connect((_v: unknown, c: any) => calls.push(c))
  lane(O2)([{ type: HOT.remove, key: ['k'] }], [8]) // the remove names 8
  lane(O2)([{ type: HOT.update, key: ['k'], value: { g: 'y', v: 3 } }], [9])
  lane(O2)([{ type: HOT.update, key: ['k', 'v'], value: 0 }], [10]) // leaves O2's view, stays in O2
  assert.deepStrictEqual(diffs(calls), [[['add', 'k', 7]], [['remove', 'k', 8]], [['add', 'k', 9]], [['remove', 'k', 10]]])
  // the commit is over: the union keeps nothing of its removes
  assert.strictEqual(u[node].gone, null)
})

test('versionAt: a row a mirror\'s move takes out carries the version of the view it left, not of the new view\'s source', () => {
  // the rows a move takes out are its old view's, at their version there
  const A: any = $({} as Record<string, any>)
  const B: any = $({} as Record<string, any>)
  lane(A)([{ type: HOT.update, key: ['a'], value: { v: 1 } }, { type: HOT.update, key: ['s'], value: { v: 1 } }], [5, 6])
  lane(B)([{ type: HOT.update, key: ['a'], value: { v: -1 } }, { type: HOT.update, key: ['s'], value: { v: 2 } }], [99, 98])
  const m: any = A.filter(() => true).mirror()
  const mc: any[] = []
  m.connect((_v: unknown, c: any) => mc.push(c))
  m.set(B.filter((r: any) => r.v > 0)) // B holds a outside that view, at 99
  assert.deepStrictEqual(diffs(mc.slice(1)).map((d) => d.sort()), [[['remove', 'a', 5], ['update', 's', 98]]])
  const C: any = $({} as Record<string, any>) // C holds no a at all
  lane(C)([{ type: HOT.update, key: ['c'], value: { v: 1 } }], [70])
  m.set(A.filter(() => true))
  m.set(C.filter(() => true))
  assert.deepStrictEqual(diffs(mc.slice(3)).map((d) => d.sort()), [[['add', 'c', 70], ['remove', 'a', 5], ['remove', 's', 6]]])
  // the commit is over: the mirror keeps nothing of the view it left
  assert.strictEqual(m[node].versionAt('a'), undefined)
  assert.strictEqual(m[node].left, null)
})

test('versionAt: none from a disposed union, intersect or except, whose rows are their last state', () => {
  const O1: any = $({} as Record<string, any>)
  const O2: any = $({} as Record<string, any>)
  lane(O1)([{ type: HOT.update, key: ['a'], value: { v: 1 } }, { type: HOT.update, key: ['b'], value: { v: 2 } }], [1, 2])
  lane(O2)([{ type: HOT.update, key: ['b'], value: { v: 3 } }, { type: HOT.update, key: ['c'], value: { v: 4 } }], [3, 4])
  for (const [name, h] of [['union', O1.union(O2)], ['intersect', O1.intersect(O2)], ['except', O1.except(O2)]] as [string, any][]) {
    assert.ok(h[node].versionAt(h[node].snapshot().keys().next().value) !== undefined, `${name} gives versions while live`)
    h.dispose()
    const calls: any[] = []
    h.connect((_v: unknown, c: any) => calls.push(c))
    assert.ok(calls[0].diff.length > 0)
    assert.deepStrictEqual(calls[0].diff.map((e: any) => e.version), calls[0].diff.map(() => undefined), `${name}, disposed: no version`)
  }
})

test('versionAt: none from group or distinct, even where their keys are keys of the source too', () => {
  const d: any = $({} as Record<string, any>)
  lane(d)([{ type: HOT.update, key: ['a'], value: { g: 'b' } }, { type: HOT.update, key: ['b'], value: { g: 'a' } }], [1, 2])
  const calls: any[] = []
  for (const v of [d.group((r: any) => r.g), d.distinct((r: any) => r.g)]) v.connect((_v: unknown, c: any) => calls.push(c))
  lane(d)([{ type: HOT.update, key: ['c'], value: { g: 'c' } }], [3]) // a bucket c, and a source row c
  const seen = calls.flatMap((c) => c.diff.map((e: any) => [e.key, e.version]))
  assert.deepStrictEqual(seen.map((x: any) => x[0]).sort(), ['a', 'a', 'b', 'b', 'c', 'c'])
  assert.deepStrictEqual(seen.filter((x: any) => x[1] !== undefined), [])
})

test('versionAt: over a backed source, the backing\'s version through its views; none for a remove; none on a disposed view', () => {
  const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 }, c: { v: 3 } } })
  const h: any = backed(ref)
  ref.take()
  const f = h.filter((r: any) => r.v > 0)
  const u = h.az('v')
  const seen: [string, string, unknown, number | undefined][] = []
  // a numbered view's sink is given text keys; the node reads by row number
  const sinkOn = (name: string, v: any) =>
    v.sink({
      apply(b: any) {
        for (const d of b.rows) {
          const num = v[node].domain.numOfText(d.key)
          seen.push([name, d.op, d.key, num === -1 ? undefined : v[node].versionAt(num)])
        }
      },
    })
  sinkOn('src', h)
  sinkOn('filter', f)
  sinkOn('az', u)
  ref.set('a', { v: 5 }, 40)
  ref.remove('b', undefined, 41)
  ref.set('d', { v: 1 }, 42)
  ref.take()
  const sorted = seen.map((x) => JSON.stringify(x)).sort()
  assert.deepStrictEqual(sorted, [
    ['az', 'add', 'd', 42], ['az', 'remove', 'b', undefined], ['az', 'update', 'a', 40],
    ['filter', 'add', 'd', 42], ['filter', 'remove', 'b', undefined], ['filter', 'update', 'a', 40],
    ['src', 'add', 'd', 42], ['src', 'remove', 'b', undefined], ['src', 'update', 'a', 40],
  ].map((x) => JSON.stringify(x)).sort())
  // a disposed view gives none: its rows are its last state
  const g = $({ a: { v: 1 } }) as any
  const gf = g.filter(() => true)
  lane(g)([{ type: HOT.update, key: ['a'], value: { v: 2 } }], [7])
  assert.strictEqual(gf[node].versionAt('a'), 7)
  gf.dispose()
  assert.strictEqual(gf[node].versionAt('a'), undefined)
})

// The backing's calls but listen(): on a server each may be a trip to
// another thread.
function calls(ref: RefBacking): Record<string, number> {
  const { size, find, read, numOf, keyOf, pass } = ref.calls
  return { size, find, read, numOf, keyOf, pass }
}

function since(ref: RefBacking, was: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(calls(ref)).map(([k, n]) => [k, n - was[k]]).filter((x) => x[1] !== 0))
}

test('a function sink over a backed source: a commit\'s versions are the ones its take told, with no call of the backing', () => {
  const ref = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 }, c: { v: 3 }, e: { v: 9 } } })
  const h: any = backed(ref)
  ref.take()
  const f = h.filter((r: any) => r.v > 0)
  const got: Record<string, unknown[][]> = { src: [], filter: [] }
  const into = (name: string) => (_: unknown, c: any) => {
    if (!c.first) got[name].push(...c.diff.map((e: any) => [e.op, e.key, e.version]))
  }
  h.connect(into('src'))
  f.connect(into('filter'))
  ref.take() // told that data listens
  ref.set('a', { v: 5 }, 40)
  ref.remove('b', undefined, 41)
  ref.set('c', { v: 4 }, 43)
  ref.set('c', { v: 5 }, 44) // told once, the row's last version
  ref.remove('e', undefined, 45)
  ref.set('e', { v: 8 }, 46) // out and back in one take
  const was = calls(ref)
  ref.take()
  const want = [['update', 'a', 40], ['remove', 'b', undefined], ['update', 'c', 44], ['update', 'e', 46]]
  assert.deepStrictEqual(got, { src: want, filter: want })
  assert.deepStrictEqual(since(ref, was), {}, 'a take of rows data knows the keys of')
  // a new row costs the one read of its key
  ref.set('d', { v: 1 }, 47)
  const then = calls(ref)
  ref.take()
  assert.deepStrictEqual([got.src.pop(), got.filter.pop()], [['add', 'd', 47], ['add', 'd', 47]])
  assert.deepStrictEqual(since(ref, then), { keyOf: 1 })
})

test('a first call over a backed source: one pass finds every version, unless the view has a small part of the rows', () => {
  const rows: Record<string, { v: number }> = {}
  for (let i = 0; i < 100; i++) rows[`k${i}`] = { v: i }
  const ref = new RefBacking({ rows })
  const h: any = backed(ref)
  ref.set('k7', { v: 7.5 }, 70)
  ref.take()
  const first = (d: any): { said: unknown[][]; made: Record<string, number> } => {
    let said: unknown[][] = []
    const was = calls(ref)
    d.connect((_: unknown, c: any) => {
      if (c.first) said = c.diff.map((e: any) => [e.key, e.version])
    }).disconnect()
    return { said, made: since(ref, was) }
  }
  const want = (keys: string[]): unknown[][] => keys.map((k) => [k, versionOf(h, k)])
  const all = first(h)
  assert.deepStrictEqual(all.made, { pass: 2, size: 1 }, 'the rows, then their versions')
  assert.deepStrictEqual(all.said, want(Object.keys(rows).sort()))
  assert.strictEqual(all.said.find((x) => x[0] === 'k7')?.[1], 70)
  // a view with an order, its rows held
  const top = h.az('v')
  const sorted = first(top)
  assert.strictEqual(sorted.made.pass, 1, 'its versions; it reads its rows by number')
  assert.deepStrictEqual(sorted.said, want(Object.keys(rows).sort((a, b) => rows[a].v - rows[b].v)))
  // three rows of a hundred: a read each
  const few = h.filter((r: any) => r.v < 3)
  const some = first(few)
  assert.deepStrictEqual(some.made, { read: 3, size: 1 })
  assert.deepStrictEqual(some.said, want(['k0', 'k1', 'k2']))
})
