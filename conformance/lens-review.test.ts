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

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installMockDom, type El } from '../render/mock-dom.ts'

const dom = installMockDom() // must precede any render() call

import { $, value, node, rowOf, Runtime, render, text, bind, el } from '../api/index.ts'
import { reactiveArg } from '../ops/reactive.ts'
import { signalLinks } from '../api/lens.ts'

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
