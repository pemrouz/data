// conformance/lens-scopes.test.ts — views owned (data 5, D2, B4; the lens
// frame's item 4 and L8 (b), fero's V5-85): scope(fn) runs fn in a new
// scope and gives back its end; every view, link and sink made while fn
// runs belongs to it, and none is called after its end.
//
// The seeded check is E-55 claim 26's shape on data's own engine: views
// and links made through the lens in scopes, scopes inside scopes, ended at
// random points (between commits, inside a batch, inside an effect, inside
// a take, inside the scope's own function), over a plain source and a
// backed source on one runtime. Every function data is given — a filter's,
// a map's, a link's, a sink's — counts its calls, and a call that comes
// after its scope's end is the failure. Some links are made outside every
// scope on views made inside one: they end only because their view does,
// so a view that does not join its scope (E-55's viewleak, planted in a
// scratch copy and seen red, STATUS.md "the lens, B4") calls them after the
// end, and its own functions too. While a scope lives, its sums read what
// the rows say: two scopes that each make sum('n') on one source must not
// share one view, or the first one's end would end the other's.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { $, node, backed, scope, Runtime } from '../api/index.ts'
import type { RowBacking, Teller } from '../api/index.ts'
import { lensOf } from '../api/lens.ts'
import { Scope, runInScope, currentScope } from '../kernel/scope.ts'
import { Rand } from './value-kit.ts'
import { RefBacking } from './backing-ref.ts'

const SRC_KEYS = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5']
const BK_KEYS = ['a', 'b', 'c', 'd', 'e']

type Row = { n: number; g: string }

interface Sc {
  readonly id: number
  readonly parent: Sc | null
  readonly children: Sc[]
  end: () => void
  ended: boolean
  // a scalar link on a sum of a source, made in this scope: its value is the
  // sum the rows give while the scope lives
  readonly sums: { link: { value: unknown }; of: 'src' | 'bk' }[]
  // the views made in it, to make links on from outside every scope
  readonly views: any[]
}

interface World {
  readonly rand: Rand
  readonly rt: Runtime
  readonly S: any // the plain source's root lens
  readonly B: any // the backed source's root lens
  readonly ref: RefBacking
  readonly scopes: Sc[]
  readonly bad: string[]
  calls: number // every counted call
  after: number // calls after their scope's end
  ends: Record<string, number>
  inTake: (() => void) | null
  inEffect: (() => void) | null
  // the scope whose function is making something after its end: what it
  // makes is ended as it is made, its functions called inside the making
  making: Sc | null
  tick: number // the next value a write writes
  nextId: number
  live: Set<string> // the backed source's keys
}

// A function data is given, counted, and checked against its scope's end.
function counted<A extends unknown[], R>(w: World, sc: Sc, what: string, fn: (...a: A) => R, made?: { making: boolean }): (...a: A) => R {
  return (...a: A): R => {
    w.calls++
    if (sc.ended && made?.making !== true && w.making !== sc) {
      w.after++
      if (w.bad.length < 5) w.bad.push(`${what} of scope ${sc.id} called after its end`)
    }
    return fn(...a)
  }
}

// Something made outside every scope on a view of sc: it ends only with the
// view, so it must not be called after sc's end either.
// On a view that has ended (its scope ended inside its own function) the
// link's first call comes inside connect(), as it is made, and none after.
function countedOutside<A extends unknown[]>(w: World, sc: Sc, what: string, made: { making: boolean }): (...a: A) => void {
  return counted(w, sc, `${what} (made outside every scope)`, () => {}, made)
}

function sumOf(rows: Record<string, Row>): number {
  let t = 0
  for (const k of Object.keys(rows)) t += rows[k].n
  return t
}

// What a scope makes while its function runs: views on either source, or on
// a view it made, and links and sinks on them; now and then a scope inside.
function fill(w: World, sc: Sc, depth: number): void {
  const r = w.rand
  for (let i = 1 + r.int(4); i > 0; i--) {
    const was = w.making
    w.making = sc.ended ? sc : null
    if (sc.ended) overEnded(() => item(w, sc, depth))
    else item(w, sc, depth)
    w.making = was
  }
}

// A view over the backed source that has ended refuses reads, and so a
// link or a view made on it (BACKING.md section 4: its row numbers may be
// another key's since); over the plain source it gives its last state.
function overEnded(fn: () => void): void {
  try {
    fn()
  } catch (e) {
    if (!/was disposed/.test(String((e as Error).message))) throw e
  }
}

function item(w: World, sc: Sc, depth: number): void {
  const r = w.rand
  {
    const base = sc.views.length > 0 && r.chance(0.3) ? r.pick(sc.views) : r.chance(0.6) ? w.S : w.B
    const m = 1 + r.int(3)
    switch (r.int(8)) {
      case 0: {
        const v = base.filter(counted(w, sc, 'a filter', (row: Row) => row.n % m === 0))
        sc.views.push(v)
        break
      }
      case 1: {
        const v = base.map(counted(w, sc, 'a map', (row: Row) => ({ n: row.n * m, g: row.g })))
        sc.views.push(v)
        break
      }
      case 2: {
        const of = r.chance(0.6) ? 'src' : 'bk'
        const s = (of === 'src' ? w.S : w.B).sum('n')
        sc.sums.push({ link: s.connect(counted(w, sc, 'a sum link', () => {})), of })
        break
      }
      case 3:
        base.connect(counted(w, sc, 'a root link', () => {}))
        break
      case 4: {
        const k = base === w.B ? r.pick(BK_KEYS) : r.pick(SRC_KEYS)
        ;(r.chance(0.5) ? base[k] : base[k].n).connect(counted(w, sc, 'a path link', () => {}))
        break
      }
      case 5:
        base.sink({ apply: counted(w, sc, 'a sink', () => {}) })
        break
      case 6:
        if (depth < 2) open(w, sc, depth + 1)
        break
      case 7:
        // the scope's own function ends it, and goes on making things
        if (r.chance(0.2)) {
          endScope(w, sc, 'in its own function')
          // a view made in a scope that has ended is ended as it is made:
          // its function runs while it is made, inside this call, as any
          // view's does, and never after it returns
          const made = { making: true }
          base.filter(counted(w, sc, 'a filter made after the end', (row: Row) => row.n > 0, made))
          made.making = false
          base.connect(counted(w, sc, 'a link made after the end', () => {}))
        }
        break
    }
  }
}

function open(w: World, parent: Sc | null, depth: number): Sc {
  const sc: Sc = { id: w.nextId++, parent, children: [], end: () => {}, ended: false, sums: [], views: [] }
  if (parent !== null) {
    parent.children.push(sc)
    if (parent.ended) sc.ended = true
  }
  w.scopes.push(sc)
  const end = scope((e) => {
    sc.end = e
    fill(w, sc, depth)
  })
  if (end !== sc.end) w.bad.push(`scope ${sc.id}: fn was handed another end than scope() gave back`)
  return sc
}

function markEnded(sc: Sc): void {
  sc.ended = true
  for (const c of sc.children) markEnded(c)
}

function endScope(w: World, sc: Sc, where: string): void {
  if (!sc.ended) w.ends[where] = (w.ends[where] ?? 0) + 1
  markEnded(sc) // before the end: nothing of it may be called from here on
  sc.end()
  if (w.rand.chance(0.3)) sc.end() // safe twice
}

function liveScopes(w: World): Sc[] {
  return w.scopes.filter((s) => !s.ended)
}

// Each write writes a value not written before, so it makes a commit.
function writeSrc(w: World): void {
  const k = w.rand.pick(SRC_KEYS)
  if (w.rand.chance(0.7)) w.S[k].n.set(w.tick++)
  else w.S[k].set({ n: w.tick++, g: w.rand.pick(['x', 'y']) })
}

function writeBk(w: World): void {
  for (let i = 1 + w.rand.int(3); i > 0; i--) {
    const k = w.rand.pick(BK_KEYS)
    if (!w.live.has(k) || w.rand.chance(0.3)) {
      w.ref.set(k, { n: w.rand.int(9), g: w.rand.pick(['x', 'y']) })
      w.live.add(k)
    } else if (w.rand.chance(0.8)) w.ref.write(k, ['n'], w.rand.int(9))
    else {
      w.ref.remove(k)
      w.live.delete(k)
    }
  }
}

function world(seed: number): World {
  const rand = new Rand(seed)
  const rt = new Runtime()
  const rows: Record<string, Row> = {}
  for (const k of SRC_KEYS) rows[k] = { n: rand.int(9), g: rand.pick(['x', 'y']) }
  const S = lensOf($(rows, { runtime: rt })[node])
  const bkRows: Record<string, Row> = {}
  for (const k of BK_KEYS) if (rand.chance(0.6)) bkRows[k] = { n: rand.int(9), g: rand.pick(['x', 'y']) }
  const ref = new RefBacking({ rows: bkRows, numbering: rand.chance(0.5) ? 'arrival' : { seed: seed * 5 + 3 } })
  let w: World
  const told = (): void => {
    const f = w.inTake
    w.inTake = null
    f?.()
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
        abort: (x) => t.abort(x),
      }),
    size: () => ref.size(),
    find: (k, o) => ref.find(k, o),
    read: (n, o) => ref.read(n, o),
    numOf: (k) => ref.numOf(k),
    keyOf: (n) => ref.keyOf(n),
    pass: (o, v) => ref.pass(o, v),
    listen: (on, f) => ref.listen(on, f),
  }
  const B = lensOf(backed(backing, { runtime: rt })[node])
  w = {
    rand, rt, S, B, ref, scopes: [], bad: [], calls: 0, after: 0, ends: {},
    inTake: null, inEffect: null, making: null, tick: 10, nextId: 1, live: new Set(Object.keys(bkRows)),
  }
  // the effect a scope is ended inside: a link on the plain source made
  // before any scope, so it runs first in the effect phase of its commits
  S.connect(() => {
    const f = w.inEffect
    w.inEffect = null
    f?.()
  })
  return w
}

function run(seed: number, steps: number): World {
  const w = world(seed)
  const r = w.rand
  for (let s = 0; s < steps && w.bad.length === 0; s++) {
    const live = liveScopes(w)
    const what = r.int(10)
    if (what < 2 || live.length === 0) {
      // a scope, made between commits, inside a batch, or inside an effect
      const how = r.int(3)
      if (how === 0) open(w, null, 0)
      else if (how === 1)
        w.rt.batch(() => {
          writeSrc(w)
          open(w, null, 0)
          writeSrc(w)
        })
      else {
        w.inEffect = () => void runInScope(null, () => open(w, null, 0))
        writeSrc(w)
      }
      // now and then a link made outside every scope on one of its views
      const sc = w.scopes[w.scopes.length - 1]
      if (sc.views.length > 0 && r.chance(0.6)) {
        const v = r.pick(sc.views)
        const made = { making: true }
        const link = (): void => {
          if (r.chance(0.5)) v.connect(countedOutside(w, sc, 'a root link', made))
          else v.sink({ apply: countedOutside(w, sc, 'a sink', made) })
        }
        if (sc.ended) overEnded(link)
        else link()
        made.making = false
      }
      continue
    }
    const sc = r.pick(live)
    const end = r.chance(0.35)
    switch (r.int(4)) {
      case 0:
        // between commits
        if (end) endScope(w, sc, 'between commits')
        writeSrc(w)
        break
      case 1:
        // inside a batch, between two writes
        w.rt.batch(() => {
          writeSrc(w)
          if (end) endScope(w, sc, 'inside a batch')
          writeSrc(w)
        })
        break
      case 2:
        // inside an effect of the commit a write makes
        if (end) w.inEffect = () => endScope(w, sc, 'inside an effect')
        writeSrc(w)
        w.inEffect = null
        break
      case 3:
        // inside a take of the backed source, after a notice
        writeBk(w)
        if (end) w.inTake = () => endScope(w, sc, 'inside a take')
        w.ref.take()
        w.inTake = null
        break
    }
    // while a scope lives its sums read what the rows give
    const src = sumOf(w.S.get() as Record<string, Row>)
    const bk = sumOf(w.B.get() as Record<string, Row>)
    for (const x of liveScopes(w))
      for (const { link, of } of x.sums) {
        const want = of === 'src' ? src : bk
        if (link.value !== want && w.bad.length < 5)
          w.bad.push(`seed ${seed} step ${s}: a sum of scope ${x.id}, live, reads ${String(link.value)} where the rows give ${want}`)
      }
  }
  // in the end every scope ends, and a last write of each source calls none
  for (const sc of liveScopes(w)) endScope(w, sc, 'at the end')
  writeSrc(w)
  writeBk(w)
  w.ref.take()
  return w
}

test('views owned: views, links and sinks made in scopes ended at random points (between commits, inside a batch, an effect, a take, their own function): 0 calls after the end', () => {
  const bad: string[] = []
  let calls = 0
  const ends: Record<string, number> = {}
  for (let seed = 1; seed <= 60 && bad.length === 0; seed++) {
    const w = run(seed, 120)
    for (const b of w.bad) bad.push(`seed ${seed}: ${b}`)
    calls += w.calls
    for (const k of Object.keys(w.ends)) ends[k] = (ends[k] ?? 0) + w.ends[k]
    if (w.after !== 0) bad.push(`seed ${seed}: ${w.after} calls after the end`)
  }
  assert.deepEqual(bad.slice(0, 5), [])
  // the run met every way to end, and called enough to mean something
  for (const where of ['between commits', 'inside a batch', 'inside an effect', 'inside a take', 'in its own function'])
    assert.ok((ends[where] ?? 0) >= 20, `ends ${where}: ${ends[where] ?? 0}`)
  assert.ok(calls > 5000, `${calls} calls`)
})

// ── scope(fn) by hand ─────────────────────────────────────────────────────────

function mk() {
  const rt = new Runtime()
  const h = $({ a: { n: 1 }, b: { n: 2 } }, { runtime: rt })
  return { rt, d: lensOf(h[node]) as any, n: h[node] }
}

test('scope(fn) runs fn at once in a new scope, hands it its end, and gives the end back; end is safe twice', () => {
  const { d, n } = mk()
  let inside: Scope | null = null
  let handed: (() => void) | null = null
  const before = n.children.length
  const end = scope((e) => {
    inside = currentScope()
    handed = e
    d.filter((r: Row) => r.n > 1)
  })
  assert.ok(inside instanceof Scope)
  assert.equal(currentScope(), null, 'the scope is current only while fn runs')
  assert.equal(handed, end)
  assert.equal(n.children.length, before + 1)
  end()
  assert.equal(n.children.length, before, 'its view left the source at the end')
  assert.equal((inside as unknown as Scope).disposed, true)
  end() // safe twice
})

test('a scope inside a scope ends with it, and its own end lets the parent go of it', () => {
  const { d } = mk()
  const calls: string[] = []
  let inner: (() => void) | null = null
  let outer: Scope | null = null
  const endOuter = scope(() => {
    outer = currentScope()
    inner = scope(() => d.a.n.connect(() => calls.push('inner')))
    d.b.n.connect(() => calls.push('outer'))
  })
  calls.length = 0
  inner!()
  assert.equal(((outer as any).owned as Set<unknown>).size, 1, 'the ended child is gone from its parent')
  d.a.n.set(5)
  d.b.n.set(6)
  assert.deepEqual(calls, ['outer'])
  // and a live child ends with its parent
  let inner2Scope: Scope | null = null
  const endOuter2 = scope(() => {
    scope(() => {
      inner2Scope = currentScope()
      d.a.n.connect(() => calls.push('inner2'))
    })
  })
  calls.length = 0
  endOuter2()
  assert.equal((inner2Scope as unknown as Scope).disposed, true)
  d.a.n.set(7)
  assert.deepEqual(calls, [], 'the inner link ended with its parent')
  endOuter()
  d.b.n.set(8)
  assert.deepEqual(calls, [])
})

test('a scope made inside a component, a render mount or another scope is its child: the caller\'s scope ends it too', () => {
  const { d } = mk()
  const parent = new Scope(null)
  const calls: number[] = []
  runInScope(parent, () => scope(() => d.a.n.connect((v: number) => calls.push(v))))
  calls.length = 0
  parent.dispose()
  d.a.n.set(9)
  assert.deepEqual(calls, [])
})

test('fn that throws: its scope ends and the throw goes on; with the end\'s own throw, one AggregateError, fn\'s first', () => {
  const { d, n } = mk()
  const before = n.children.length
  assert.throws(
    () =>
      scope(() => {
        d.filter((r: Row) => r.n > 0)
        throw new Error('boom')
      }),
    /boom/,
  )
  assert.equal(n.children.length, before, 'what fn made before the throw ended with its scope')
  const e = (() => {
    try {
      scope(() => {
        onCleanupThrows()
        throw new Error('fn')
      })
    } catch (x) {
      return x
    }
  })() as AggregateError
  assert.ok(e instanceof AggregateError)
  assert.equal((e.errors[0] as Error).message, 'fn')
  assert.ok(e.errors[1] instanceof AggregateError) // the scope's own: its cleanups' errors
})

function onCleanupThrows(): void {
  currentScope()!.onDispose(() => {
    throw new Error('cleanup')
  })
}

test('scope(x) for x no function, a lens or a handle throws, naming the form', () => {
  const { d } = mk()
  const h = $({ a: 1 })
  for (const x of [undefined, 5, {}, d, d.a, h])
    assert.throws(() => scope(x as any), /scope\(fn\) takes a function/)
})

test('two scopes each make sum(\'n\') on one source: two views, and one\'s end leaves the other\'s live', () => {
  const { d } = mk()
  let a: any, b: any
  const endA = scope(() => {
    a = d.sum('n')
  })
  scope(() => {
    b = d.sum('n')
  })
  assert.notEqual(a[node], b[node], 'a view belongs to the scope it was made in')
  // in one scope the dedup still holds, and outside any scope too
  scope(() => {
    assert.equal(d.sum('n')[node], d.sum('n')[node])
  })
  assert.equal(d.sum('n')[node], d.sum('n')[node])
  endA()
  d.a.n.set(10)
  assert.equal(b.get(), 12)
})

test('a view made after the scope ended (from fn, after end()) is ended as it is made; a link too, never called', () => {
  const { d, n } = mk()
  const calls: unknown[] = []
  const before = n.children.length
  scope((end) => {
    end()
    d.filter((r: Row) => r.n > 0)
    d.a.n.connect((v: unknown) => calls.push(v))
  })
  assert.equal(n.children.length, before)
  assert.deepEqual(calls, [])
  d.a.n.set(4)
  assert.deepEqual(calls, [])
})
