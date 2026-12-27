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
