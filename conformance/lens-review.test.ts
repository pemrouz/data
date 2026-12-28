// conformance/lens-review.test.ts — the lens, the review's fixes (data 5,
// D2; STATUS.md, "fero's slice 4, part 2: the lens, the review's fixes").
//
// A review of the lens through the switch found seven bugs and six tests
// missing. Each test here is red on the code before its fix, or on the
// plant it was written for (STATUS names which):
// - own fields only: an inherited name at a path (an absent __proto__,
//   constructor, toString, hasOwnProperty) reads undefined through every
//   read form, a link there is told nothing, and no read freezes a
//   prototype object; an own __proto__ is a key like any (L11 (a)).
// - a link whose first call throws makes no link, inside a batch too;
// - a link and a binding at a path of a view follow the row get() reads;
// - a lens argument's identity is its path's exact steps;
// - render's sameView reads every step of a lens prop's path (plant P21);
// - a loop's turn merges by clause 8;
// - connect(anchor, fn)'s words for any anchor;
// - the missing tests, each red on its plant: P03 (paths frozen), P04 (a
//   remove and an add of one row), P05 (a link's value at a path), P12 (a
//   turn's deleted flag), P15 (the first call's version).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installMockDom, type El } from '../render/mock-dom.ts'

const dom = installMockDom() // must precede any render() call

import { $, value, node, rowOf, lane, Runtime, render, text, bind, el, list, component } from '../api/index.ts'
import { reactiveArg } from '../ops/reactive.ts'
import { signalLinks } from '../api/lens.ts'
import { Rand, sameValue, show } from './value-kit.ts'

function host(): El {
  return dom.document.createElement('host')
}

const INHERITED = ['__proto__', 'constructor', 'toString', 'hasOwnProperty']

function protosFrozen(): string[] {
  const out: string[] = []
  for (const [name, p] of [
    ['Object.prototype', Object.prototype],
    ['Array.prototype', Array.prototype],
    ['String.prototype', String.prototype],
    ['Map.prototype', Map.prototype],
    ['Function.prototype', Function.prototype],
  ] as const)
    if (Object.isFrozen(p)) out.push(name)
  return out
}

// ── own fields only ──────────────────────────────────────────────────────────

test('own fields only: an inherited name at a path reads undefined through every read form, and a link there is told nothing', () => {
  for (const name of INHERITED) {
    const rt = new Runtime()
    const d = $({ r: { n: 1, list: [1, 2] }, s: 'abc' }, { runtime: rt })
    const f = d.filter(() => true)
    const why = `at ${name}`
    // get() and [value], by steps and by at(), one and two deep
    assert.equal(d.at('r', name).get(), undefined, why)
    assert.equal(d.r.at(name).get(), undefined, why)
    assert.equal(d.at('r', name, 'x').get(), undefined, why)
    assert.equal(d.at('r', name)[value], undefined, why)
    assert.equal(d.at('r', name).snapshot(), undefined, why)
    assert.equal(f.at('r', name).get(), undefined, why)
    assert.equal(d.at('r', 'list', name).get(), undefined, why)
    assert.equal(d.at('s', name).get(), undefined, why)
    // a reactive argument reads as get() does
    assert.equal(reactiveArg(d.at('r', name)).current(), undefined, why)
    // rowOf by that key: no such row
    assert.equal(rowOf(d, name), undefined, why)
    assert.equal(rowOf(f, name), undefined, why)
    // links: a function, a loop, the records and obj[prop], on the source
    // and on a view; their first state undefined, a write beside told nothing
    const calls: unknown[] = []
    const h1 = d.at('r', name).connect((v: unknown) => calls.push(v))
    const h2 = f.at('r', name).connect((v: unknown) => calls.push(v))
    const recs: unknown[] = []
    const h3 = d.at('r', name).connect(recs)
    const box: Record<string, unknown> = { p: 'unset' }
    const h4 = d.at('r', name).connect(box, 'p')
    const loop = d.at('r', name).connect()
    assert.deepEqual(calls, [undefined, undefined], why)
    assert.deepEqual(recs, [{ type: 'update', key: [], value: undefined }], why)
    assert.equal(box.p, undefined, why)
    assert.equal(h1.value, undefined, why)
    assert.equal(h3.value, undefined, why)
    // a DOM binding on the path
    const el1 = host()
    let runs = 0
    const fmt = (v: unknown): string => {
      runs++
      return `[${String(v)}]`
    }
    render(el1, el('b', { title: bind(d.at('r', name), fmt) }, text(d.at('r', name), fmt), text(f.at('r', name))))
    assert.equal(el1.text, '[undefined]', why)
    assert.equal(el1.children[0].attrs.title, '[undefined]', why)
    assert.equal(runs, 2, why)
    d.r.n.set(2)
    d.at('r', 'm').set(3)
    d.r.list.set([3])
    assert.deepEqual(calls, [undefined, undefined], why)
    assert.equal(recs.length, 1, why)
    assert.equal(box.p, undefined, why)
    assert.equal(el1.text, '[undefined]', why)
    assert.equal(runs, 2, why)
    for (const h of [h1, h2, h3, h4, loop]) h.disconnect()
    // a string's own length and characters still read; its methods do not
    assert.equal(d.at('s', 'length').get(), 3)
    assert.equal(d.at('s', '0').get(), 'a')
    assert.equal(d.at('s', 'toUpperCase').get(), undefined)
    assert.equal(d.at('r', 'list', 'length').get(), 1) // written [3] above
    assert.equal(d.at('r', 'list', 'map').get(), undefined)
  }
  assert.deepEqual(protosFrozen(), [], 'no read froze a prototype')
})

test('own fields only: a write of a value equal to an inherited one is a write, and no read freezes a prototype object a row holds', () => {
  const rt = new Runtime()
  const d = $({ r: { n: 1 } }, { runtime: rt })
  const seen: unknown[] = []
  d.r.connect((v: unknown) => seen.push(v))
  // the read before a write was the prototype's, so these were dropped
  d.at('r', 'toString').set(Object.prototype.toString)
  assert.equal(seen.length, 2, 'the write of toString is told')
  assert.ok(Object.hasOwn(d.r.get() as object, 'toString'))
  d.at('r', '__proto__').set(Object.prototype)
  assert.equal(seen.length, 3, 'the write of __proto__ is told')
  const row = d.r.get() as Record<string, unknown>
  assert.ok(Object.hasOwn(row, '__proto__'))
  assert.equal(Object.getPrototypeOf(row), Object.prototype, 'an own field, not the prototype')
  assert.ok(Object.isFrozen(row))
  // prototype objects held in a row are opaque leaves: handed out, never frozen
  class K {}
  d.at('p').set({ a: Array.prototype, m: Map.prototype, k: K.prototype, o: Object.prototype })
  const p = d.p.get() as Record<string, unknown>
  assert.ok(Object.isFrozen(p))
  assert.equal(p.a, Array.prototype)
  assert.deepEqual(protosFrozen(), [])
  assert.equal(Object.isFrozen(K.prototype), false)
})

test('own fields only: an own __proto__ is a key like any (L11 (a)), as a field and as a row key', () => {
  const rt = new Runtime()
  const d = $({ r: { n: 1 } }, { runtime: rt })
  const calls: unknown[] = []
  d.at('r', '__proto__').connect((v: unknown) => calls.push(v))
  d.at('r', '__proto__').set({ x: 1 })
  assert.deepEqual(d.at('r', '__proto__').get(), { x: 1 })
  assert.equal(d.at('r', '__proto__', 'x').get(), 1)
  assert.deepEqual(calls, [undefined, { x: 1 }])
  d.at('r', '__proto__', 'x').set(2)
  assert.deepEqual(calls, [undefined, { x: 1 }, { x: 2 }])
  assert.equal(Object.getPrototypeOf(d.r.get()), Object.prototype)
  // a row keyed __proto__
  d.at('__proto__').set({ n: 5 })
  assert.equal(d.at('__proto__', 'n').get(), 5)
  assert.deepEqual(rowOf(d, '__proto__'), { n: 5 })
  assert.deepEqual(Object.keys(d.get() as object).sort(), ['__proto__', 'r'])
  assert.deepEqual(protosFrozen(), [])
})

test("own fields only: bytes' length is the bytes' part, as an array's is: a read gives it, and a write of undefined there is a change", () => {
  // A byte view's length is its prototype's, not its own, yet fero's kernel
  // spreads bytes into fields at a write there whatever the value, so data
  // must too: a fold that drops it as a write that changed nothing splits
  // the client from the server (fero's codec guard found it).
  const rt = new Runtime()
  const d = $({ r: new Uint8Array([17]), s: { x: new Uint8Array([15, 1]) } }, { runtime: rt })
  assert.equal(d.at('r', 'length').get(), 1)
  assert.equal(d.at('s', 'x', 'length').get(), 2)
  assert.equal(d.at('r', '0').get(), 17)
  const calls: unknown[] = []
  d.at('r', 'length').connect((v: unknown) => calls.push(v))
  const apply = lane(d)
  apply([{ type: 0, key: ['r', 'length'], value: undefined }])
  assert.deepEqual(calls, [1, undefined])
  const r = rowOf(d, 'r') as Record<string, unknown>
  assert.ok(!(r instanceof Uint8Array), 'the bytes spread into fields')
  assert.deepEqual(Object.keys(r), ['0', 'length'])
  assert.equal(r[0], 17)
  assert.ok(Object.hasOwn(r, 'length') && r.length === undefined)
  apply([{ type: 0, key: ['s', 'x', 'length'], value: undefined }])
  const x = (rowOf(d, 's') as { x: Record<string, unknown> }).x
  assert.deepEqual(Object.keys(x), ['0', '1', 'length'])
  // a name bytes hold on their prototype but length stays not there
  assert.equal(d.at('s', 'x', 'buffer').get(), undefined)
  // a remove at bytes' length leaves the bytes, as before
  const e = $({ r: new Uint8Array([3, 4]) }, { runtime: rt })
  lane(e)([{ type: 2, key: ['r', 'length'] }])
  assert.ok(rowOf(e, 'r') instanceof Uint8Array)
  assert.deepEqual(protosFrozen(), [])
})

// ── a first call that throws makes no link, inside a batch too ──────────────

test('a first call that throws makes no link, outside a batch and inside one, for every connect form', () => {
  const boom = new Error('boom')
  type Form = { name: string; make(d: any, sig: AbortSignal, count: () => void): any }
  const thrower = (count: () => void) => () => {
    count()
    throw boom
  }
  const frozenArr = (count: () => void) =>
    new Proxy(Object.freeze([]) as unknown[], {
      get(t, k) {
        if (k === 'push') count()
        return Reflect.get(t, k)
      },
    })
  const frozenObj = (count: () => void) =>
    new Proxy(Object.freeze({}), {
      set() {
        count()
        return false // a refused assignment throws in a module
      },
    })
  const forms: Form[] = [
    { name: 'root connect(fn)', make: (d, signal, count) => d.connect(thrower(count), { signal }) },
    { name: 'path connect(fn)', make: (d, signal, count) => d.r.connect(thrower(count), { signal }) },
    { name: 'scalar connect(fn)', make: (d, signal, count) => d.sum('n').connect(thrower(count), { signal }) },
    { name: 'root connect(records)', make: (d, signal, count) => d.connect(frozenArr(count), { signal }) },
    { name: 'path connect(records)', make: (d, signal, count) => d.r.connect(frozenArr(count), { signal }) },
    { name: 'root connect(obj, prop)', make: (d, signal, count) => d.connect(frozenObj(count), 'p', { signal }) },
    { name: 'path connect(obj, prop)', make: (d, signal, count) => d.r.connect(frozenObj(count), 'p', { signal }) },
  ]
  const ended = /this link has ended/
  for (const form of forms) {
    for (const inBatch of [false, true]) {
      const why = `${form.name}${inBatch ? ' inside a batch' : ''}`
      const rt = new Runtime()
      const d = $({ r: { n: 1 } }, { runtime: rt })
      const ac = new AbortController()
      let calls = 0
      let h: any = null
      let threw: unknown = null
      try {
        if (inBatch)
          rt.batch(() => {
            d.r.n.set(2)
            h = form.make(d, ac.signal, () => calls++)
          })
        else h = form.make(d, ac.signal, () => calls++)
      } catch (e) {
        threw = e
      }
      assert.ok(threw !== null, `${why}: the throw goes on`)
      const errs = threw instanceof AggregateError ? threw.errors : [threw]
      assert.ok(errs.some((e: unknown) => e === boom || e instanceof TypeError), `${why}: its own throw`)
      assert.equal(calls, 1, `${why}: the first call ran once`)
      assert.equal(signalLinks(ac.signal), 0, `${why}: the signal is let go`)
      if (h !== null) assert.throws(() => h.value, ended, `${why}: the link has ended`)
      d.r.n.set(3)
      d.at('q').set({ n: 4 })
      assert.equal(calls, 1, `${why}: never called after`)
      if (h !== null) h.disconnect() // safe on an ended link
    }
  }
})

// ── a link and a binding at a view's path follow the row get() reads ────────

// Records relative to a path folded into the value there (connect(records)
// at a path, cloned): an update at [] is the value, below it a field set.
function fold(v: unknown, r: { type: string; key: readonly string[]; value?: unknown }): unknown {
  if (r.key.length === 0) return r.type === 'remove' ? undefined : r.value
  const root: any = v !== null && typeof v === 'object' ? structuredClone(v) : {}
  let cur = root
  for (let i = 0; i < r.key.length - 1; i++) {
    const k = r.key[i]
    if (cur[k] === null || typeof cur[k] !== 'object') cur[k] = {}
    cur = cur[k]
  }
  const last = r.key[r.key.length - 1]
  if (r.type === 'remove') delete cur[last]
  else cur[last] = r.value
  return root
}

test('a link and a DOM binding at a path of a view follow the row get() reads there, through mirror moves across key kinds and unions of both kinds (seeded)', () => {
  const KEYS = ['0', '1', '2', '3', 'a', '01', '']
  const RESTS: string[][] = [[], ['n'], ['sub'], ['sub', 'x']]
  const fmt = (v: unknown): string => JSON.stringify(v) ?? 'u'
  let checks = 0
  let moves = 0
  let mixed = 0 // checks of a key both kinds of row hold at once (a union's)
  for (let seed = 1; seed <= 40; seed++) {
    const rand = new Rand(seed)
    const rt = new Runtime()
    const row = (): unknown => (rand.chance(0.6) ? { n: rand.int(5), sub: { x: rand.int(3) } } : { n: rand.int(5) })
    const A = $([row(), row(), row()], { runtime: rt })
    const B = $({ '0': row(), '1': row(), a: row() }, { runtime: rt })
    const FA = A.filter((r: any) => r.n !== 0)
    const FB = B.filter((r: any) => r.n !== 1)
    const U = FA.union(FB)
    const UU = A.union(B)
    const M = A.mirror()
    const MM = M.map((r: any) => r)
    const targets: [string, any][] = [['A', A], ['B', B], ['FA', FA], ['FB', FB], ['U', U], ['UU', UU]]
    const views: [string, any][] = [...targets, ['M', M], ['MM', MM]]
    type Reader = { what: string; lens: any; calls: unknown[]; host: El; recs: unknown; h: any; hr: any }
    const readers: Reader[] = []
    const make = (): void => {
      const [vn, v] = rand.pick(views)
      const path = [rand.pick(KEYS), ...rand.pick(RESTS)]
      const lens = v.at(...path)
      const r: Reader = { what: `${vn} at ${JSON.stringify(path)}`, lens, calls: [], host: host(), recs: undefined, h: null, hr: null }
      r.h = lens.connect((x: unknown) => r.calls.push(x))
      const arr: any[] = []
      arr.push = (rec: any) => {
        r.recs = fold(r.recs, rec)
        return 0
      }
      r.hr = lens.connect(arr)
      render(r.host, text(lens, fmt))
      readers.push(r)
    }
    const check = (step: number): void => {
      for (const r of readers) {
        const now = r.lens.get()
        const why = `seed ${seed} step ${step}: ${r.what}`
        assert.ok(sameValue(r.calls[r.calls.length - 1], now), `${why}: the link's value ${show(r.calls[r.calls.length - 1])} against get() ${show(now)}`)
        for (let i = 1; i < r.calls.length; i++) assert.ok(!Object.is(r.calls[i], r.calls[i - 1]), `${why}: called with the value it had`)
        assert.ok(sameValue(r.recs, now, false), `${why}: the records fold to ${show(r.recs)} against get() ${show(now)}`)
        assert.equal(r.host.text, fmt(now), `${why}: the DOM`)
        checks++
      }
      for (const [, v] of [['U', U], ['UU', UU]] as const) {
        const keys = [...(v[node] as any).snapshot().keys()]
        if (keys.some((k: unknown) => typeof k === 'number' && keys.includes(String(k)))) mixed++
      }
    }
    for (let i = 0; i < 6; i++) make()
    check(0)
    const write = (): void => {
      const onA = rand.chance(0.5)
      const src = onA ? A : B
      const k = onA ? String(rand.int(5)) : rand.pick(KEYS)
      const has = (onA ? A : B)[node].hasRow(onA ? Number(k) : k)
      switch (rand.int(5)) {
        case 0:
          src.at(k).set(row())
          break
        case 1:
          if (has) src.at(k).remove()
          break
        case 2:
          if (has) src.at(k, 'n').set(rand.int(5))
          break
        case 3:
          if (has) src.at(k, 'sub', 'x').set(rand.int(3))
          break
        case 4:
          if (onA) A.insert(row())
          else B.at(rand.pick(KEYS)).set(row())
          break
      }
    }
    for (let step = 1; step <= 60; step++) {
      const what = rand.int(10)
      if (what < 2) {
        M.set(rand.pick(targets)[1])
        moves++
      } else if (what < 3) make()
      else if (what < 5)
        rt.batch(() => {
          for (let j = 0, n = 1 + rand.int(4); j < n; j++) {
            if (rand.chance(0.2)) {
              M.set(rand.pick(targets)[1])
              moves++
            } else if (rand.chance(0.15)) make() // its first call at the batch's commit (clause 7)
            else write()
          }
        })
      else write()
      check(step)
    }
    for (const r of readers) {
      r.h.disconnect()
      r.hr.disconnect()
    }
  }
  assert.ok(checks > 15000, `checks ${checks}`)
  assert.ok(moves > 400, `moves ${moves}`)
  assert.ok(mixed > 200, `mixed ${mixed}`)
})

// ── a reactive argument's identity is its path's exact steps ───────────────

test("a reactive argument's identity is its path's exact steps: at('a', 'b') and at('a.b') are two views, and steps that hold JSON's separators are too", () => {
  const rt = new Runtime()
  const S = $({ x: { n: 5 }, y: { n: 50 }, z: { n: 500 } }, { runtime: rt })
  const cfg = $({ a: { b: 10, 'b","c': 100 }, 'a.b': 0, 'a","b': 1000, '["a"': { 'b"]': 40 } }, { runtime: rt })
  const keys = (v: any): string[] => Object.keys(v.get()).sort()
  const V1 = S.gt('n', cfg.at('a', 'b'))
  const V2 = S.gt('n', cfg.at('a.b'))
  const V3 = S.gt('n', cfg.at('a","b'))
  const V4 = S.gt('n', cfg.at('a', 'b","c'))
  const V5 = S.gt('n', cfg.at('["a"', 'b"]'))
  const all = [V1, V2, V3, V4, V5]
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) assert.notEqual(all[i][node], all[j][node], `views ${i + 1} and ${j + 1}`)
  assert.deepEqual(keys(V1), ['y', 'z'])
  assert.deepEqual(keys(V2), ['x', 'y', 'z'])
  assert.deepEqual(keys(V3), [])
  assert.deepEqual(keys(V4), ['z'])
  assert.deepEqual(keys(V5), ['y', 'z'])
  // one address is one argument: the same view, by steps or by at()
  assert.equal(S.gt('n', cfg.a.b)[node], V1[node])
  assert.equal(S.gt('n', cfg.at('a.b'))[node], V2[node])
  cfg.at('a.b').set(100)
  assert.deepEqual(keys(V2), ['z'])
  assert.deepEqual(keys(V1), ['y', 'z'])
  // on an array-born source a number and its text are one address
  const L = $([{ t: 5 }, { t: 60 }], { runtime: rt })
  assert.equal(S.gt('n', L.at(1, 't'))[node], S.gt('n', L.at('1', 't'))[node])
  assert.notEqual(S.gt('n', L.at(1, 't'))[node], S.gt('n', L.at(0, 't'))[node])
})

// ── render compares lenses by node and path ──────────────────────────────────

test("a list row's component whose lens prop moves from one path to another is made again, showing the new path (render's sameView reads every step)", () => {
  const rt = new Runtime()
  const data = $({ a: { n: 'A', m: { k: 1 } }, b: { n: 'B', m: { k: 2 } } }, { runtime: rt })
  const sel = $({ r1: { which: 'a', deep: 'k' } }, { runtime: rt })
  let made = 0
  const Show = (p: { v: any }) => {
    made++
    return el('i', null, text(p.v))
  }
  const h = host()
  render(h, list(sel, (r: any) => el('li', null, component(Show, { v: data.at(r.which, 'n') }), component(Show, { v: data.at(r.which, 'm', r.deep) }))))
  assert.equal(h.text, 'A1')
  assert.equal(made, 2)
  // a write of the row that leaves both props at their addresses: the instances stand
  sel.at('r1', 'which').set('a')
  sel.at('r1', 'note').set('x')
  assert.equal(made, 2, 'the same addresses: no instance made again')
  // the first step moves
  sel.at('r1', 'which').set('b')
  assert.equal(h.text, 'B2')
  assert.equal(made, 4)
  // the last step moves, the first stays
  data.at('b', 'm', 'j').set(3)
  sel.at('r1', 'deep').set('j')
  assert.equal(h.text, 'B3')
  data.at('b', 'n').set('B!')
  assert.equal(h.text, 'B!3', 'the new instances read their own paths')
})

// ── a loop's turn merges by clause 8 ─────────────────────────────────────────

test("a loop's turn merges by clause 8: a row, a path's value or a scalar put back as the last turn gave it is no change, and the turn still comes", async () => {
  const rt = new Runtime()
  const A = { n: 1 }
  const B = { n: 2 }
  const d = $({ k: A, j: { x: { y: 1 } }, m: 5, w: { a: 1, b: 1 } }, { runtime: rt })
  const s = d.sum('n')
  const loops = { root: d.connect(), k: d.at('k').connect(), x: d.at('j', 'x').connect(), sum: s.connect() }
  const its = Object.fromEntries(Object.entries(loops).map(([name, l]) => [name, (l as any)[Symbol.asyncIterator]()]))
  const turn = async (name: string): Promise<[unknown, any]> => (await its[name].next()).value
  for (const name of Object.keys(its)) assert.equal((await turn(name))[1].first, true, name)

  // a whole row A, B, A; a leaf 1, 2, 1 at one path; a sum 1, 5, 1
  d.k.set(B)
  d.k.set(A)
  d.j.x.y.set(2)
  d.j.x.y.set(1)
  for (const name of Object.keys(its)) {
    const [v, c] = await turn(name)
    assert.equal(c.first, false, name)
    assert.deepEqual(c.diff, [], `${name}: ${show(c.diff)}`)
    if (name === 'x') assert.deepEqual(v, { y: 1 })
  }
  d.k.n.set(5)
  d.k.n.set(1)
  for (const name of ['root', 'k', 'sum']) assert.deepEqual((await turn(name))[1].diff, [], name)

  // what does not read as before stays a change: two paths, a leaf put back
  // beside another (whole row); a parent made on the way (5 to {} through
  // { a: 1 }); a field set and deleted that the row never held is none
  d.w.a.set(2)
  d.w.b.set(2)
  d.w.a.set(1)
  d.m.a.set(1)
  d.m.a.remove()
  d.j.z.set(1)
  d.j.z.remove()
  const [, c] = await turn('root')
  const by = new Map<unknown, any>(c.diff.map((e: any) => [e.key, e]))
  assert.deepEqual([...by.keys()].sort(), ['m', 'w'], show(c.diff))
  assert.deepEqual([by.get('w').op, by.get('w').path, by.get('w').row], ['update', [], { a: 1, b: 2 }])
  assert.deepEqual([by.get('m').op, by.get('m').prev, by.get('m').row], ['update', 5, {}])
  for (const l of Object.values(loops)) (l as any).disconnect()
})

// ── connect(anchor, fn)'s refusal ────────────────────────────────────────────

test('connect(anchor, fn) is refused in its words for any anchor that is not a function, on a root, a path and a scalar', () => {
  const d = $({ k: { n: 1 } }, { runtime: new Runtime() })
  const fn = (): void => {}
  for (const on of [d, d.k, d.k.n, d.sum('n')] as any[])
    for (const anchor of [[], {}, { el: 1 }, 'x', null, undefined, 5, true])
      assert.throws(
        () => on.connect(anchor, fn),
        (e: Error) =>
          e.message === "data: connect(anchor, fn) is gone from the lens — connect(fn) calls fn(value, c), and c.recs() gives the commit's records",
        show(anchor),
      )
  assert.throws(() => d.connect(d.k, fn), /connect\(\) takes a function \(value, c\) => …, not a lens/)
  // the records form and connect(obj, prop) stay as they were
  const recs: unknown[] = []
  d.connect(recs).disconnect()
  const o: Record<string, unknown> = {}
  d.k.n.connect(o, 'n').disconnect()
  assert.equal(o.n, 1)
})

// ── the missing tests (each red on its plant: STATUS names them) ─────────────

test("c.diff's path at a path and a loop turn's path are frozen, as every path data hands out (P03)", async () => {
  const rt = new Runtime()
  const d = $({ r: { a: { b: 1 }, c: 1 } }, { runtime: rt })
  const cs: any[] = []
  d.at('r').connect((_v: unknown, c: any) => cs.push(c))
  const loop = d.at('r').connect()
  const it = (loop as any)[Symbol.asyncIterator]()
  await it.next()
  d.r.a.b.set(2)
  const e = cs[1].diff[0]
  assert.deepEqual(e.path, ['a', 'b'])
  assert.ok(Object.isFrozen(e.path), 'a link at a path')
  const t = (await it.next()).value[1].diff[0]
  assert.deepEqual(t.path, ['a', 'b'])
  assert.ok(Object.isFrozen(t.path), "a loop's turn")
  // two paths in one turn: their common part, frozen too
  d.r.a.b.set(3)
  d.r.a.x.set(1)
  const t2 = (await it.next()).value[1].diff[0]
  assert.deepEqual(t2.path, ['a'])
  assert.ok(Object.isFrozen(t2.path), "a loop's turn over two paths")
  loop.disconnect()
})

test('a remove and an add of the same row in one turn is nothing; of another row, an update (P04)', async () => {
  const rt = new Runtime()
  const d = $({ k: { n: 1 }, j: { n: 1 } }, { runtime: rt })
  const loop = d.connect()
  const it = (loop as any)[Symbol.asyncIterator]()
  await it.next()
  const k = d.k.get()
  const j = d.j.get()
  d.k.remove()
  d.k.set(k) // the row removed, put back
  d.j.remove()
  d.j.set({ n: 1 }) // a row of the same content: another row
  const [, c] = (await it.next()).value
  assert.equal(c.diff.length, 1, show(c.diff))
  assert.deepEqual([c.diff[0].op, c.diff[0].key, c.diff[0].path], ['update', 'j', []])
  assert.equal(c.diff[0].prev, j)
  loop.disconnect()
})

test("a link's value at a path is the value there now, for the records form and connect(obj, prop) too (P05)", () => {
  const rt = new Runtime()
  const d = $({ r: { n: 1 } }, { runtime: rt })
  const recs: unknown[] = []
  const o: Record<string, unknown> = {}
  const links = { records: d.at('r', 'n').connect(recs), prop: d.at('r', 'n').connect(o, 'v'), fn: d.at('r', 'n').connect(() => {}) }
  for (const [name, l] of Object.entries(links)) assert.equal((l as any).value, 1, name)
  d.r.n.set(2)
  for (const [name, l] of Object.entries(links)) assert.equal((l as any).value, 2, name)
  assert.equal(o.v, 2)
  const rl = d.at('r').connect([])
  assert.deepEqual(rl.value, { n: 2 })
  for (const l of [...Object.values(links), rl]) (l as any).disconnect()
})

test("a loop turn's deleted flag: kept for one path deleted, dropped when two paths merge (P12)", async () => {
  const rt = new Runtime()
  const d = $({ r: { a: 1, b: 1, c: 1 } }, { runtime: rt })
  const loop = d.at('r').connect()
  const it = (loop as any)[Symbol.asyncIterator]()
  await it.next()
  d.r.b.remove()
  const one = (await it.next()).value[1].diff[0]
  assert.deepEqual([one.op, one.path, one.deleted], ['update', ['b'], true])
  d.r.a.set(2)
  d.r.c.remove()
  const two = (await it.next()).value[1].diff[0]
  assert.deepEqual([two.op, two.path, 'deleted' in two], ['update', [], false], show(two))
  // a set then a delete of one path stays a delete; a delete then a set, a write
  d.r.a.set(3)
  d.r.a.remove()
  const sd = (await it.next()).value[1].diff[0]
  assert.deepEqual([sd.path, sd.deleted], [['a'], true])
  loop.disconnect()
})

test("a path link's first call and a loop's first turn carry the row's version (P15)", async () => {
  const rt = new Runtime()
  const h = $({ r: { n: 1 } }, { runtime: rt })
  h[node].write('r', ['n'], 2, undefined, 41)
  const cs: any[] = []
  h.r.n.connect((_v: unknown, c: any) => cs.push(c))
  assert.deepEqual(cs[0].diff, [{ op: 'add', key: 'r', row: 2, version: 41, partition: 'r' }])
  h.at('r').connect((_v: unknown, c: any) => cs.push(c))
  assert.equal(cs[1].diff[0].version, 41)
  const loop = h.r.n.connect()
  const t = (await (loop as any)[Symbol.asyncIterator]().next()).value[1]
  assert.equal(t.diff[0].version, 41)
  loop.disconnect()
})
