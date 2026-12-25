// conformance/rowof.test.ts — rowOf(target, key) against
// target.at(String(key)).get(), seeded (data 5; since the lens, D2, what the
// handle's get(key)[value] was: get(key) took the key's text).
//
// rowOf gives the row at(key).get() gives at that moment, and keeps no
// lens. The hand tests in api/api.test.ts hold the targets and the keys
// one by one; these runs mix them, in the places a read can happen.
//
// Over plain sources (one array-born, one object-born): the source's root lens
// and raw node, and views of every collection kind over each, reactive ones
// among them (a threshold, a window and bounds read from a control source)
// and a filter with a dependency, chains, a filter and a map that throw on
// a row, and mirrors. Writes change rows and fields, add (minted keys too)
// and remove; batches hold several, and make views and move mirrors inside
// them. Reads come after each write and batch, inside an open batch after a
// write, from a view just made inside a batch, from a mirror just moved,
// after a view is disposed, inside an effect and inside a commit hook. Keys:
// each target's own, as numbers and as text, and odd ones ('', '01', ' 1',
// '1e0', -0, NaN, 2^32 + 1, '__proto__', undefined, null, true and more).
//
// Over a backed source (the reference backing, numbered and told in the
// ways BACKING.md allows): the source and views of it, reactive ones among
// them. Reads come after each take, from inside a take, from the take's
// commit hook, from an effect, inside an open batch after a control write,
// from a view just made inside a take or a batch, from a mirror moved, after
// a dispose, and once the source is broken (both throw, the same message).
//
// Each read is compared with at(String(key)).get(): the same object wherever
// it gives the same object twice, equal by value where it makes one at each
// read (a map or a bucket view inside a batch, a backed row), and the same
// message where both throw. rowOf makes no lens (every lens is a Proxy,
// counted), and over a backed source asks the backing
// only find(), numOf(), read() or pass() and changes no listening. An
// array-born source read only through rowOf keeps its order virtual.

import { test } from 'node:test'
import assert from 'node:assert'
import { isDeepStrictEqual } from 'node:util'
import { $, value, node, batch, runtime, rowOf, backed, Runtime } from '../api/index.ts'
import { Rand } from './value-kit.ts'
import { RefBacking } from './backing-ref.ts'
import { scope, runInScope } from '../kernel/scope.ts'
import type { RowBacking, Teller } from '../seam/backing.ts'

type R = { v: number; g: string; s?: { d: number } }
type Target = { name: string; h: any; raw?: boolean }

// The lenses made while rowOf runs (every lens is a Proxy).
let handles = 0
function countingHandles<X>(fn: () => X): X {
  const RealProxy = globalThis.Proxy
  globalThis.Proxy = new RealProxy(RealProxy, {
    construct(t, args) {
      handles++
      return Reflect.construct(t, args)
    },
  })
  try {
    return fn()
  } finally {
    globalThis.Proxy = RealProxy
  }
}

type Outcome = { ok: true; v: unknown } | { ok: false; e: string }
function outcome(f: () => unknown): Outcome {
  try {
    return { ok: true, v: f() }
  } catch (e) {
    return { ok: false, e: String((e as Error)?.message ?? e) }
  }
}

// rowOf(target, k) against at(String(k)).get(): a mismatch is pushed to `bad`
function compare(label: string, t: Target, k: unknown, bad: string[]): void {
  const tgt = t.raw ? t.h[node] : t.h
  const h0 = handles
  const r = countingHandles(() => outcome(() => rowOf(tgt, k as any)))
  if (handles !== h0) bad.push(`${label}: rowOf made a lens`)
  const g1 = outcome(() => t.h.at(String(k)).get())
  const g2 = outcome(() => t.h.at(String(k)).get())
  if (r.ok !== g1.ok) {
    bad.push(`${label}: rowOf ${r.ok ? 'gave ' + JSON.stringify(r.v) : 'threw ' + r.e}, at(k).get() ${g1.ok ? 'gave ' + JSON.stringify(g1.v) : 'threw ' + g1.e}`)
    return
  }
  if (!r.ok || !g1.ok) {
    if ((r as { e: string }).e !== (g1 as { e: string }).e) bad.push(`${label}: both threw, not the same message`)
    return
  }
  const stable = g2.ok && Object.is(g1.v, g2.v)
  if (stable ? !Object.is(r.v, g1.v) : !isDeepStrictEqual(r.v, g1.v))
    bad.push(`${label}: ${stable ? 'not the same object' : 'not equal'}: rowOf ${JSON.stringify(r.v)}, at(k).get() ${JSON.stringify(g1.v)}`)
}

function fail(bad: string[]): void {
  assert.deepStrictEqual(bad.slice(0, 8), [], `${bad.length} read(s) differ from at(k).get()`)
}

const tolerated = (e: unknown): boolean =>
  /threw on|boom|failed during commit|during commit/.test(String((e as Error)?.message) + String((e as AggregateError)?.errors?.map((x: Error) => x.message)))

const PLAIN_ODD: unknown[] = [
  '', 'nope', -1, '-1', 1.5, '1.5', '01', ' 1', '1e0', '0x1', NaN, 2 ** 32 + 1, -0, '-0', '__proto__', 'constructor',
  undefined, null, true, 0, '0', 1, '1', 2, '2', 7, '7', 'a', 'b',
]

function plainRun(seed: number, steps: number, bad: string[]): void {
  const rand = new Rand(seed)
  const row = (): R => ({ v: rand.int(6), g: rand.pick(['x', 'y', 'z']), ...(rand.chance(0.3) ? { s: { d: rand.int(3) } } : {}) })
  const sc = scope(null)
  const arrInit: R[] = []
  for (let i = 0; i < 6; i++) arrInit.push(row())
  const objInit: Record<string, R> = {}
  for (let i = 0; i < 6; i++) objInit[rand.pick(['a', 'b', 'c', '7', '01', '1', 'constructor', 'k' + i])] = row()
  const avInit: R[] = []
  for (let i = 0; i < 4; i++) avInit.push(row())
  const { A, O, AV, ctl } = runInScope(sc, () => ({
    A: $(arrInit) as any,
    O: $(objInit) as any,
    AV: $(avInit) as any, // read only through rowOf: its order stays virtual
    ctl: $({ t: 2, n: 3, lo: [1, 4] as [number, number], k: 2 }) as any,
  }))
  const targets: Target[] = [
    { name: 'A', h: A },
    { name: 'A', h: A, raw: true },
    { name: 'O', h: O },
    { name: 'O', h: O, raw: true },
  ]
  const views: any[] = []
  const mirrors: any[] = []
  const menu = (s: any, tag: string): [string, () => any][] => [
    [`${tag}.filter`, () => s.filter((r: R) => r.v > 1)],
    [`${tag}.filter(fn, dep)`, () => s.filter((r: R) => r.v >= (ctl[node].get('k') as number), ctl)],
    [`${tag}.map`, () => s.map((r: R) => ({ w: r.v * 2, g: r.g }))],
    [`${tag}.gt`, () => s.gt('v', 2)],
    [`${tag}.gt(reactive)`, () => s.gt('v', ctl.at('t'))],
    [`${tag}.between`, () => s.between('v', [1, 4])],
    [`${tag}.between(reactive)`, () => s.between('v', ctl.at('lo'))],
    [`${tag}.az`, () => s.az('v')],
    [`${tag}.za(reactive)`, () => s.za('v', ctl.at('n'))],
    [`${tag}.top(reactive)`, () => s.top(ctl.at('n'))],
    [`${tag}.limit`, () => s.limit(3)],
    [`${tag}.reverse`, () => s.reverse()],
    [`${tag}.union`, () => s.filter((r: R) => r.v < 2).union(s.filter((r: R) => r.v > 3))],
    [`${tag}.intersect`, () => s.filter((r: R) => r.v > 1).intersect(s.filter((r: R) => r.v < 5))],
    [`${tag}.except`, () => s.filter((r: R) => r.v > 0).except(s.filter((r: R) => r.v > 3))],
    [`${tag}.group`, () => s.group((r: R) => r.g)],
    [`${tag}.length(fn)`, () => s.length((r: R) => r.g)],
    [`${tag}.distinct`, () => s.distinct()],
    [`${tag}.keys`, () => s.keys()],
    [`${tag}.values`, () => s.values()],
    [`${tag}.mirror`, () => s.filter((r: R) => r.v > 1).mirror()],
    [`${tag}.filter.az`, () => s.filter((r: R) => r.v !== 3).az('v')],
    [`${tag}.map.filter`, () => s.map((r: R) => ({ v: r.v + 1, g: r.g })).filter((r: R) => r.v > 2)],
    [`${tag}.filter that throws`, () => s.filter((r: R) => { if (r.v === 5) throw new Error('boom'); return true })],
    [`${tag}.map that throws`, () => s.map((r: R) => { if (r.v === 5) throw new Error('boom'); return { q: r.v } })],
  ]
  const add = (name: string, f: () => any): any => {
    let h: any = null
    try {
      h = runInScope(sc, f)
    } catch {
      return null
    }
    if (h[node].kind === 'scalar') return null
    targets.push({ name, h })
    if (rand.chance(0.2)) targets.push({ name, h, raw: true })
    views.push(h)
    if (h[node].opName === 'mirror') mirrors.push(h)
    return h
  }
  for (const [name, f] of [...menu(A, 'A'), ...menu(O, 'O')]) add(name, f)
  for (const s of [A, O]) {
    const m = runInScope(sc, () => s.mirror())
    targets.push({ name: 'mirror of a source', h: m })
    mirrors.push(m)
  }
  const avViews: Target[] = [{ name: 'AV', h: AV }, { name: 'AV.filter', h: runInScope(sc, () => AV.filter((r: R) => r.v > 1)) }]

  const extra: unknown[] = []
  const check = (where: string, list: Target[], sample: number): void => {
    for (const t of list) {
      const own: unknown[] = []
      try {
        for (const k of t.h[node].snapshot().keys()) own.push(k, String(k))
      } catch {}
      for (const k of [...own, ...PLAIN_ODD, ...extra]) {
        if (sample < 1 && !rand.chance(sample)) continue
        compare(`seed ${seed}, ${where}: ${t.name}${t.raw ? ' (raw node)' : ''}${t.h[node].disposed ? ' (disposed)' : ''}, key ${typeof k === 'string' ? JSON.stringify(k) : String(k)}`, t, k, bad)
      }
    }
  }
  const avCheck = (where: string): void => {
    for (const t of avViews)
      for (const k of [0, 1, 2, 3, 4, '1', '01', '', -1, 1.5]) {
        rowOf(t.h, k as any)
        if (AV[node].order !== null) {
          bad.push(`seed ${seed}, ${where}: rowOf(${t.name}, ${String(k)}) made an array-born source's order real`)
          return
        }
      }
  }

  let effects = 0
  let hooks = 0
  const sink = A.filter((r: R) => r.v >= 0).sink({
    apply: () => {
      effects++
      check('inside an effect', targets, 0.05)
    },
  })
  const hook = runtime().onCommit(() => {
    if (rand.chance(0.3)) {
      hooks++
      check('inside a commit hook', targets, 0.05)
    }
  })

  const write = (): void => {
    const s = rand.pick([A, O])
    const keys = [...s[node].snapshot().keys()]
    const op = rand.int(10)
    try {
      if (op < 3 && keys.length) s.at(String(rand.pick(keys))).at('v').set(rand.int(7))
      else if (op < 4 && keys.length) s.at(String(rand.pick(keys))).remove()
      else if (op < 6) {
        if (s === A) A.insert(row(), rand.chance(0.5) ? rand.int(keys.length + 1) : undefined)
        else if (rand.chance(0.5)) extra.push(O.insert(row())) // a minted key on an object-born source
        else O.at(rand.pick(['a', 'b', 'c', '7', '1', 'q' + rand.int(9)])).set(row())
      } else if (op < 7 && keys.length) s.at(String(rand.pick(keys))).set(row())
      else if (op < 8) ctl.at(rand.pick(['t', 'n', 'k'])).set(rand.int(5))
      else if (op < 9) ctl.at('lo').set([rand.int(3), 2 + rand.int(4)])
      else if (keys.length) s.at(String(rand.pick(keys))).at('s').at('d').set(rand.int(5))
    } catch (e) {
      if (!tolerated(e)) throw e
    }
    // AV: appends and raw field writes only, so nothing but rowOf could make its order real
    if (rand.chance(0.5)) AV.insert(row())
    else if (AV[node].rowCount() > 0) AV[node].write(rand.int(AV[node].rowCount()), ['v'], rand.int(7))
  }

  for (let step = 0; step < steps; step++) {
    const what = rand.int(10)
    if (what < 4) {
      write()
      check(`step ${step}, after a write`, targets, 0.25)
    } else if (what < 7) {
      try {
        batch(() => {
          for (let i = 1 + rand.int(3); i > 0; i--) {
            write()
            if (rand.chance(0.4)) check(`step ${step}, inside a batch after a write`, targets, 0.15)
            if (rand.chance(0.3)) {
              const s = rand.pick([A, O])
              const [name, f] = rand.pick(menu(s, s === A ? 'A' : 'O'))
              const h = add(name + ' (made inside a batch)', f)
              if (h !== null) check(`step ${step}, a view just made inside a batch`, [{ name, h }], 1)
            }
            if (rand.chance(0.25)) {
              const m = rand.pick(mirrors)
              const to = rand.pick(targets.filter((t) => !t.raw && t.h !== m && !t.h[node].disposed)).h
              try {
                m.set(to)
                check(`step ${step}, a mirror just moved inside a batch`, [{ name: 'mirror', h: m }], 1)
              } catch {}
            }
          }
        })
      } catch (e) {
        if (!tolerated(e)) throw e
      }
      check(`step ${step}, after a batch`, targets, 0.2)
    } else if (what < 8) {
      const m = rand.pick(mirrors)
      try {
        m.set(rand.pick(targets.filter((t) => !t.raw && t.h !== m && !t.h[node].disposed)).h)
      } catch {}
      check(`step ${step}, a mirror moved`, targets, 0.2)
    } else if (what < 9) {
      const live = views.filter((v) => !v[node].disposed)
      if (live.length) rand.pick(live).dispose()
      check(`step ${step}, after a dispose`, targets, 0.2)
    } else {
      const s = rand.pick([A, O])
      const [name, f] = rand.pick(menu(s, s === A ? 'A' : 'O'))
      add(name + ' (made later)', f)
    }
    avCheck(`step ${step}`)
  }
  sink.dispose()
  hook.dispose()
  sc.dispose()
  if (effects === 0) bad.push(`seed ${seed}: no read inside an effect`)
  void hooks
}

const POOL = ['a', 'b', 'c', 'd', '0', '1', '2', '10', 'constructor', 'k7', 'ä', 'Z']
const BACKED_ODD: unknown[] = ['', 'nope', -1, 1.5, NaN, undefined, null, true, 0, 1, 2, 3, 10, '3', '01']

function backedRun(seed: number, steps: number, bad: string[]): { inTake: number; inHook: number; inEffect: number } {
  const rand = new Rand(seed)
  const rows: Record<string, { v: number; g: string }> = {}
  for (const k of POOL) if (rand.chance(0.5)) rows[k] = { v: rand.int(6), g: rand.pick(['x', 'y']) }
  const ref = new RefBacking({
    rows,
    numbering: rand.chance(0.5) ? 'arrival' : { seed: seed * 7 + 1 },
    reuse: rand.chance(0.5),
    tell: rand.chance(0.5) ? 'number' : 'change',
    lean: rand.pick(['told', 'unnamed', 'silent'] as const),
    overflow: rand.chance(0.3) ? 2 : 0,
  })
  const live = new Set(Object.keys(rows))
  let teller: Teller | null = null
  let after: (() => void) | null = null
  const told = (): void => {
    const f = after
    after = null
    f?.()
  }
  const backing: RowBacking = {
    bind: (t: Teller) => {
      teller = t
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
  const rt = new Runtime()
  const bk = backed(backing, { runtime: rt }) as any
  const ctl = $({ t: 2, n: 2, lo: [1, 4] }, { runtime: rt }) as any
  const targets: Target[] = [{ name: 'bk', h: bk }, { name: 'bk', h: bk, raw: true }]
  const views: any[] = []
  const mirrors: any[] = []
  const menu: [string, () => any][] = [
    ['filter', () => bk.filter((r: R) => r.v > 1)],
    ['map', () => bk.map((r: R) => ({ w: r.v * 2 }))],
    ['gt(reactive)', () => bk.gt('v', ctl.at('t'))],
    ['between(reactive)', () => bk.between('v', ctl.at('lo'))],
    ['az', () => bk.az('v')],
    ['za(reactive)', () => bk.za('v', ctl.at('n'))],
    ['limit', () => bk.limit(3)],
    ['union', () => bk.filter((r: R) => r.v < 2).union(bk.filter((r: R) => r.v > 3))],
    ['except', () => bk.filter((r: R) => r.v > 0).except(bk.filter((r: R) => r.v > 3))],
    ['group', () => bk.group((r: R) => r.g)],
    ['length(fn)', () => bk.length((r: R) => r.g)],
    ['distinct', () => bk.distinct()],
    ['keys', () => bk.keys()],
    ['values', () => bk.values()],
    ['mirror', () => bk.filter((r: R) => r.v > 1).mirror()],
    ['filter.az', () => bk.filter((r: R) => r.v !== 3).az('v')],
    ['filter that throws', () => bk.filter((r: R) => { if (r.v === 5) throw new Error('boom'); return true })],
  ]
  const make = (suffix: string): any => {
    const [name, f] = rand.pick(menu)
    let h: any = null
    try {
      h = f()
    } catch {
      return null
    }
    if (h[node].kind === 'scalar') return null
    targets.push({ name: name + suffix, h })
    if (rand.chance(0.2)) targets.push({ name: name + suffix, h, raw: true })
    views.push(h)
    if (h[node].opName === 'mirror') mirrors.push(h)
    return h
  }
  for (let i = 0; i < 8; i++) make('')
  const listening = (): string => JSON.stringify(ref.listens)
  const check = (where: string, sample: number): void => {
    for (const t of targets)
      for (const k of [...POOL, ...BACKED_ODD]) {
        if (!rand.chance(sample)) continue
        const l0 = listening()
        const c0 = { ...ref.calls } as Record<string, number>
        const label = `seed ${seed}, ${where}: ${t.name}${t.raw ? ' (raw node)' : ''}${t.h[node].disposed ? ' (disposed)' : ''}, key ${JSON.stringify(k)}`
        const tgt = t.raw ? t.h[node] : t.h
        try {
          rowOf(tgt, k as any)
        } catch {}
        const c1 = ref.calls as Record<string, number>
        if (listening() !== l0) bad.push(`${label}: rowOf changed listening`)
        for (const c of Object.keys(c1)) if (c1[c] !== c0[c] && !['find', 'numOf', 'read', 'pass'].includes(c)) bad.push(`${label}: rowOf called the backing's ${c}()`)
        compare(label, t, k, bad)
      }
  }
  const tolerant = (f: () => void): void => {
    try {
      f()
    } catch (e) {
      if (!tolerated(e)) throw e
    }
  }
  const seen = { inTake: 0, inHook: 0, inEffect: 0 }
  const hk = rt.onCommit(() => {
    if (rand.chance(0.4)) {
      seen.inHook++
      check("a take's commit hook", 0.1)
    }
  })
  let sub: any = null
  for (let step = 0; step < steps; step++) {
    const what = rand.int(12)
    if (what < 5) {
      for (let i = 1 + rand.int(4); i > 0; i--) {
        const k = rand.pick(POOL)
        const op = rand.int(4)
        if (op === 0 || !live.has(k)) {
          ref.set(k, { v: rand.int(7), g: rand.pick(['x', 'y']) })
          live.add(k)
        } else if (op === 1) ref.write(k, ['v'], rand.int(7))
        else {
          ref.remove(k)
          live.delete(k)
        }
      }
      if (rand.chance(0.5))
        after = () => {
          seen.inTake++
          check(`step ${step}, inside a take`, 0.3)
          if (rand.chance(0.3) && make(' (made inside a take)') !== null) check(`step ${step}, inside a take, a view just made`, 0.3)
        }
      tolerant(() => ref.take())
      after = null
      check(`step ${step}, after a take`, 0.3)
    } else if (what < 7) {
      tolerant(() =>
        rt.batch(() => {
          ctl.at(rand.pick(['t', 'n'])).set(rand.int(5))
          if (rand.chance(0.4)) ctl.at('lo').set([rand.int(3), 2 + rand.int(4)])
          check(`step ${step}, inside an open batch after a control write`, 0.2)
          if (rand.chance(0.3) && make(' (made inside a batch)') !== null) check(`step ${step}, inside a batch, a view just made`, 0.3)
          if (rand.chance(0.3) && mirrors.length) {
            const m = rand.pick(mirrors)
            const cand = targets.filter((t) => !t.raw && t.h !== m && t.h !== bk && !t.h[node].disposed)
            if (cand.length)
              try {
                m.set(rand.pick(cand).h)
                check(`step ${step}, a mirror moving in a batch`, 0.3)
              } catch {}
          }
        }),
      )
      check(`step ${step}, after a batch`, 0.2)
    } else if (what < 8 && mirrors.length) {
      const m = rand.pick(mirrors)
      const cand = targets.filter((t) => !t.raw && t.h !== m && t.h !== bk && !t.h[node].disposed)
      if (cand.length)
        try {
          m.set(rand.pick(cand).h)
        } catch {}
      check(`step ${step}, a mirror moved`, 0.2)
    } else if (what < 9) {
      const lv = views.filter((v) => !v[node].disposed)
      if (lv.length) rand.pick(lv).dispose()
      check(`step ${step}, after a dispose`, 0.2)
    } else if (what < 10) {
      if (sub === null) {
        const lv = views.filter((v) => !v[node].disposed)
        try {
          sub = (lv.length ? rand.pick(lv) : bk).sink({
            apply: () => {
              if (rand.chance(0.5)) {
                seen.inEffect++
                check('inside an effect', 0.1)
              }
            },
          })
        } catch {}
      } else {
        sub.dispose()
        sub = null
      }
    } else make(' (made later)')
  }
  // broken: every read throws, rowOf as at(k).get() does
  const t = teller as unknown as Teller
  t.begin(new Uint8Array(4))
  t.abort('the kernel take failed')
  check('broken', 0.3)
  hk.dispose()
  return seen
}

test('rowOf: seeded, over plain sources and every collection view, after writes and batches, inside a batch, an effect and a commit hook, with views made in batches, mirrors moved and views disposed: what at(k).get() gives', () => {
  const bad: string[] = []
  for (let seed = 1; seed <= 4; seed++) plainRun(seed, 24, bad)
  fail(bad)
})

test('rowOf: seeded, over a backed source and views of it, after takes, inside a take, its commit hook, an effect and an open batch, with views made in takes and batches, mirrors moved, views disposed and the source broken: what at(k).get() gives', () => {
  const bad: string[] = []
  const seen = { inTake: 0, inHook: 0, inEffect: 0 }
  for (let seed = 1; seed <= 6; seed++) {
    const s = backedRun(seed, 24, bad)
    seen.inTake += s.inTake
    seen.inHook += s.inHook
    seen.inEffect += s.inEffect
  }
  fail(bad)
  assert.ok(seen.inTake > 0 && seen.inHook > 0 && seen.inEffect > 0, `reads inside a take, a commit hook and an effect: ${JSON.stringify(seen)}`)
})
