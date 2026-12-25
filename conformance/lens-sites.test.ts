// conformance/lens-sites.test.ts — a lens told apart wherever a handle is
// taken today (data 5, D2's B5; STATUS.md, "fero's slice 4, part 2: the
// lens, decided before the code", item 7). A lens is a function, so every
// module that meets a value that may be a handle asks data's private symbol
// (kernel/node.ts' lensAt) before any `typeof … === 'function'` takes it
// for the user's: a listener, a render prop, a row function, a raf()
// commit, a histogram's bucket function.
//
// Each site is given a lens and a handle at the same address, over twin
// sources, and must do the same: the same DOM after every write (render's
// text(), its attributes and bind(), an on… key, a list row's props on an
// update, a component and a boundary that stand by node and path, the
// builders, jsx's children, For and ErrorBoundary), the same rows and
// refusals (the handle's operators, rowOf, versionOf, $), the same node
// (devtools). The handle's behaviour is unchanged (the rest of the suite).
//
// The frame's plant: the on… check put back before the brand, which binds
// a lens given to an on… key as a listener (red in the first test).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installMockDom, type El } from '../render/mock-dom.ts'

const dom = installMockDom() // must precede any render() call

import { value, node, lane, HOT, render, el, text, list, bind, component, boundary, HTML, h, For, ErrorBoundary } from '../api/index.ts'
// the handle the lens replaced: each site is given a lens and a handle at
// one address (the model's rowOf and versionOf take both)
import { $, rowOf, versionOf } from './model/handle.ts'
import { raf } from '../render/index.ts'
import { resolveNode, inspect } from '../devtools/index.ts'
import { lensOf } from '../api/lens.ts'

type Form = 'handle' | 'lens'
const FORMS: readonly Form[] = ['handle', 'lens']

// The value at a path of h, in each form: the handle's child handles, or a
// lens made now (two reads of one address are two lenses).
function at(form: Form, hd: any, ...path: string[]): any {
  if (form === 'handle') {
    let x = hd
    for (const k of path) x = x.get(k)
    return x
  }
  let x = lensOf(hd[node])
  for (const k of path) x = x[k]
  return x
}
const root = (form: Form, hd: any): any => (form === 'handle' ? hd : lensOf(hd[node]))

// Each form's run gives a trace; the lens's must be the handle's.
function same(run: (form: Form) => unknown[]): void {
  const [byHandle, byLens] = FORMS.map(run)
  assert.deepEqual(byLens, byHandle)
}

function show(e: El): string {
  if (e.tag === '#text') return JSON.stringify(e.textContent)
  const attrs = Object.keys(e.attrs)
    .sort()
    .map((k) => ` ${k}=${JSON.stringify(e.attrs[k])}`)
    .join('')
  const on = e.handlers.length > 0 ? ` on:${e.handlers.map((x) => x.type).join(',')}` : ''
  return `<${e.tag}${attrs}${on}>${e.children.map(show).join('')}</${e.tag}>`
}
const host = (): El => dom.document.createElement('host')

function thrown(fn: () => unknown): string {
  try {
    fn()
  } catch (e) {
    return (e as Error).message
  }
  return 'did not throw'
}

test('render: text(), an attribute, bind() and an on… key given a lens bind as they do given a handle (the on… check comes after the brand)', () => {
  same((form) => {
    const s = $({ a: { t: 'hi', n: 1 }, b: { t: 'yo', n: 2 } })
    const total = form === 'handle' ? s.sum('n') : lensOf(s[node]).sum('n')
    const hs = host()
    dom.reset()
    const r = render(
      hs,
      el(
        'div',
        { title: at(form, s, 'a', 't'), class: bind(at(form, s, 'b', 't'), (v: unknown) => 'c-' + v), onclick: at(form, s, 'a', 'n') },
        text(at(form, s, 'a', 't')),
        text(total),
        text(at(form, s, 'b', 'n'), (v: unknown) => `#${v}`),
      ),
    )
    const out: unknown[] = [show(hs), dom.ops.listeners]
    // a lens given to an on… key is a view, as a handle is: its attribute is
    // bound, and no listener is added
    if (form === 'lens') assert.equal(dom.ops.listeners, 0, 'a lens given to onclick was bound as a listener')
    s.get('a').get('t').update('hey')
    out.push(show(hs))
    s.get('b').get('n').update(7)
    out.push(show(hs))
    s.get('a').get('n').update(5)
    out.push(show(hs), dom.ops.listeners)
    r.dispose()
    s.get('a').get('t').update('gone')
    out.push(show(hs))
    return out
  })
})

test("render: a list row's lens props stay bound through a row update (not static), and a component and a boundary given a lens stand, compared by node and path", () => {
  same((form) => {
    const s = $({ a: { t: 'x', n: 1 }, b: { t: 'y', n: 2 } })
    const cfg = $({ title: { v: 'T' } })
    let chips = 0
    const Chip = (p: any) => {
      chips++
      return el('i', { title: p.label }, text(p.label))
    }
    const fb = () => el('b', null, 'fell')
    const hs = host()
    render(
      hs,
      list(root(form, s), (row: any, k: any) =>
        el(
          'li',
          { 'data-n': row.n, title: at(form, s, String(k), 't') },
          component(Chip, { label: at(form, cfg, 'title', 'v') }),
          boundary(el('span', null, text(at(form, cfg, 'title', 'v'))), fb),
        ),
      ),
    )
    const out: unknown[] = [show(hs), chips]
    s.get('a').get('n').update(10) // the row function runs again: the row is patched
    out.push(show(hs), chips)
    cfg.get('title').get('v').update('U')
    out.push(show(hs), chips)
    s.get('b').get('t').update('z')
    out.push(show(hs), chips)
    s.get('b').get('n').update(20)
    out.push(show(hs), chips)
    // the component stood through both row updates: made once a row
    if (form === 'lens') assert.equal(chips, 2, 'a component given a lens was made again on a row update')
    return out
  })
})

test('render: raf(lens) writes the latest value with set(v), as raf(handle) writes with update(v)', () => {
  same((form) => {
    const s = $({ k: { v: 0 }, j: { v: 0 } })
    const w = raf(at(form, s, 'k', 'v'))
    w(1)
    w(2)
    const out: unknown[] = [s[value]]
    w.flush()
    out.push(s[value])
    w(3)
    w.cancel()
    out.push(s[value])
    return out
  })
})

test('builders: a lens is a child (reactive text, never a props object) and a class value, as a handle is', () => {
  same((form) => {
    const s = $({ a: { t: 'p', c: 'on' } })
    const hs = host()
    render(hs, [
      HTML.p(at(form, s, 'a', 't')),
      HTML.div(at(form, s, 'a', 't'), ' tail'),
      HTML.span.box({ class: at(form, s, 'a', 'c') }, 'x'),
      HTML.em({ title: at(form, s, 'a', 'c') }, at(form, s, 'a', 'c')),
    ])
    const out: unknown[] = [show(hs)]
    s.get('a').get('t').update('q')
    out.push(show(hs))
    s.get('a').get('c').update('off')
    out.push(show(hs))
    return out
  })
})

test("jsx: a lens child is reactive text, under an element and a component (not a render prop); For takes a lens as each and refuses one as its row function; ErrorBoundary refuses one as its fallback", () => {
  same((form) => {
    const s = $({ a: { t: 'p', n: 1 }, b: { t: 'q', n: 2 } })
    let kids: any[] = []
    const Box = (p: any) => {
      kids = p.children
      return h('section', null, ...p.children)
    }
    const hs = host()
    render(hs, [
      h('p', null, at(form, s, 'a', 't')) as any,
      h(Box, null, at(form, s, 'b', 't'), 'end') as any,
      h(For, { each: root(form, s) }, (row: any, k: any) => h('li', null, row.t, ':', at(form, s, String(k), 'n'))) as any,
    ])
    const out: unknown[] = [show(hs), kids.map((c) => (c !== null && typeof c === 'object' ? c.kind : typeof c))]
    s.get('a').get('t').update('r')
    out.push(show(hs))
    s.get('b').get('n').update(9)
    out.push(show(hs))
    s.get('b').get('t').update('w')
    out.push(show(hs))
    out.push(thrown(() => h(For, { each: root(form, s), children: at(form, s, 'a', 't') })))
    out.push(thrown(() => h(For, { each: root(form, s.sum('n')) }, () => null))) // a scalar view
    out.push(thrown(() => h(ErrorBoundary, { fallback: at(form, s, 'a', 't') }, 'x')))
    out.push(thrown(() => component(at(form, s, 'a', 't'))).replace(/ — got (object|a lens)$/, ' — got …')) // names what it got
    out.push(thrown(() => boundary(el('p', null), at(form, s, 'a', 't'))))
    return out
  })
})

test('devtools: resolveNode and inspect take a lens, a root one and one at a path, as a handle', () => {
  const s = $({ a: { n: 1 }, b: { n: 2 } })
  const v = s.gt('n', 1)
  const d = lensOf(s[node])
  assert.equal(resolveNode(d), s[node])
  assert.equal(resolveNode(d.a.n), resolveNode(s.get('a').get('n')))
  assert.deepEqual(inspect(lensOf(v[node])), inspect(v))
  assert.deepEqual(inspect(d), inspect(s))
})

test("the handle's operators take a lens: a root lens as a view operand, a lens at a path as a reactive argument (the reader of its row, deduped by its address), and length(lens) is no histogram", () => {
  same((form) => {
    const s = $({ a: { n: 1 }, b: { n: 5 }, c: { n: 9 } })
    const cfg = $({ t: { v: 4 }, u: { v: 0 } })
    const other = $({ z: { n: 100 } })
    const col = $({ c: 'n' })
    const g = s.gt('n', at(form, cfg, 't', 'v'))
    const u = s.union(root(form, other))
    const len = s.length(at(form, cfg, 't', 'v'))
    const sm = s.sum(at(form, col, 'c'))
    const ex = s.except(root(form, g))
    const out: unknown[] = [g[value], u[value], len[value], sm[value], ex[value], cfg[node].paths?.readers ?? 0, cfg[node].effects.length]
    for (const v of [0, 6, 2, 10]) {
      cfg.get('t').get('v').update(v)
      out.push(g[value], ex[value])
    }
    cfg.get('u').get('v').update(3) // another row of cfg
    other.get('y').update({ n: 3 })
    col.get('c').update('zz')
    s.get('d').update({ n: 11 })
    out.push(g[value], u[value], len[value], sm[value], ex[value])
    out.push(s.gt('n', at(form, cfg, 't', 'v')) === g, s.gt('n', at(form, cfg, 'u', 'v')) === g)
    return out
  })
})

test('rowOf and versionOf take a root lens as its handle and refuse a lens at a path as a child handle; $(lens) is refused as $(handle) is', () => {
  const s = $({ a: { n: 1 }, b: { n: 2 } })
  lane(s)([{ type: HOT.update, key: ['a'], value: { n: 3 } }], [7])
  const d = lensOf(s[node])
  const v = s.gt('n', 1)
  assert.equal(rowOf(d, 'a'), rowOf(s, 'a'))
  assert.equal(rowOf(d, 'zz'), undefined)
  assert.equal(rowOf(lensOf(v[node]), 'a'), rowOf(v, 'a'))
  assert.equal(versionOf(d as any, 'a'), 7)
  assert.equal(versionOf(d as any, 'b'), versionOf(s, 'b'))
  assert.throws(() => rowOf(s.get('a'), 'n'), /data: rowOf\(\) reads a row of a view, not of a child path/)
  assert.throws(() => rowOf(d.a, 'n'), /^Error: data: rowOf\(\) reads a row of a view, not of a path below it — pass the view's root lens \(a lens at a path reads with get\(\)\)$/)
  assert.throws(() => versionOf(s.get('a'), 'a'), /not of a child path/)
  assert.throws(
    () => versionOf(d.a as any, 'a'),
    /^Error: data: versionOf\(\) reads the version of a source's row, not of a path below it — pass the source's root lens and the row's key \(versionOf\(d, "a"\), not versionOf\(d\.at\("a"\), key\)\)$/,
  )
  assert.throws(() => $(s), /data: \$\(handle\) would copy through the live proxy/)
  assert.throws(() => $(d), /^Error: data: \$\(lens\) would copy through the live lens — use \$\(structuredClone\(lens\.get\(\)\)\) to fork a plain snapshot$/)
  assert.throws(() => $(d.a), /data: \$\(lens\)/)
  // what the message says works
  assert.deepEqual($(structuredClone(d.get()))[value], s[value])
})
