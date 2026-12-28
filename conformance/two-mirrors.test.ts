// conformance/two-mirrors.test.ts — mirrors over a source of rows in two
// levels (STATUS.md, "fero's slice 4, part 2: sources in two levels, the
// review's fixes, decided before the code").
//
// A mirror keeps the keys of the views it points at, so it moves only
// within what keys its rows the same way: views of one family (one source
// of rows in two levels, its group, lengthBuckets and distinct views among
// them), inside it views of one kind (rows by pair, or keys of a bucket
// view's own), and, inside one partition, views of that partition; any
// other move is refused, each refusal naming its own reason. A DOM list
// over an unordered view of the family is refused in the family's words.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { $, backed, el, list, node, render } from '../api/index.ts'
import { Runtime } from '../kernel/runtime.ts'
import { installMockDom } from '../render/mock-dom.ts'
import { RefBacking, pairKey } from './backing-ref.ts'

const dom = installMockDom()

// Each refusal's words, as data gives them.
const FAMILY =
  'data: mirror.set() to a view of another family — a source of rows in two levels keys its rows by pair, partition then row, and the views below a mirror keep the keys of the views it points at; point it at views of the same source'
const KIND =
  'data: mirror.set() between a view of rows and a view of keys of its own (group, lengthBuckets, distinct) of one source of rows in two levels — a view of rows keys them by pair, partition then row, a bucket view by its buckets, and the views below a mirror keep the keys of the views it points at; point it at views of one kind'
const part = (to: string, from: string): string =>
  `data: mirror.set() to a view of ${to} — this mirror is over ${from} of a source of rows in two levels, whose keys its views keep; point it at views of the same rows`
const DOMAIN =
  'data: mirror.set() to a view of another key domain — a mirror keeps the keys of the views it points at, and a backed source keys its rows by its own row numbers; point it at views of one source kind'
const ARRIVAL =
  'data: mirror.set() between a view with an arrival order and one whose rows came from a backed source (which has none) — the views below the mirror chose their order when made; point it at views of one source kind'

function refused(f: () => unknown): string {
  try {
    f()
  } catch (e) {
    return (e as Error).message
  }
  return 'moved'
}

test("two levels, the review's fixes: a mirror's move is refused in the words of its own reason", () => {
  const rt = new Runtime()
  const chat: any = $({ general: { m1: { at: 1 } }, random: { m2: { at: 2 } } }, { rows: 'grouped', runtime: rt })
  const other: any = $({ x: { y: { at: 3 } } }, { rows: 'grouped', runtime: rt })
  const one: any = $({ q: { at: 1 } }, { runtime: rt })
  const ref = new RefBacking({ rows: { b: { at: 1 } } })
  const oneBacked: any = backed(ref, { runtime: rt })
  ref.take()
  const g = (at: string) => (r: any) => at + r.at
  const cases: [string, () => unknown, string][] = [
    // another family: a source of one level, or another source of two
    ['a partition group to a group of one level', () => chat.at('general').group(g('a')).mirror().set(one.group(g('b'))), FAMILY],
    ['a group of one level to a partition group', () => one.group(g('a')).mirror().set(chat.at('general').group(g('b'))), FAMILY],
    ['a group over every row to a group of one level', () => chat.group(g('a')).mirror().set(one.group(g('b'))), FAMILY],
    ['a distinct over every row to a distinct of one level', () => chat.distinct((r: any) => r.at).mirror().set(one.distinct((r: any) => r.at)), FAMILY],
    ['a filter of one level to a filter over every row', () => one.filter(() => true).mirror().set(chat.filter(() => true)), FAMILY],
    ['a filter of a backed source to a partition filter', () => oneBacked.filter(() => true).mirror().set(chat.at('general').filter(() => true)), FAMILY],
    ['a filter over every row to one over another source', () => chat.filter(() => true).mirror().set(other.filter(() => true)), FAMILY],
    ['a group over every row to a group of another source', () => chat.group(g('a')).mirror().set(other.group(g('b'))), FAMILY],
    // one family, two kinds of keys
    ['a group over every row to a filter over every row', () => chat.group(g('a')).mirror().set(chat.filter(() => true)), KIND],
    ['a filter over every row to a group over every row', () => chat.filter(() => true).mirror().set(chat.group(g('b'))), KIND],
    ['a partition filter to a group of that partition', () => chat.at('general').filter(() => true).mirror().set(chat.at('general').group(g('b'))), KIND],
    ['a partition distinct to a filter of that partition', () => chat.at('general').distinct((r: any) => r.at).mirror().set(chat.at('general').filter(() => true)), KIND],
    // one family, one kind, two partitions
    ['a partition filter to another partition', () => chat.at('general').filter(() => true).mirror().set(chat.at('random').filter(() => true)), part('the partition "random"', 'the partition "general"')],
    ['a partition filter to every row', () => chat.at('general').filter(() => true).mirror().set(chat.filter(() => true)), part('every row', 'the partition "general"')],
    ['a filter over every row to a partition', () => chat.filter(() => true).mirror().set(chat.at('random').filter(() => true)), part('the partition "random"', 'every row')],
    ['a partition group to a group of another partition', () => chat.at('general').group(g('a')).mirror().set(chat.at('random').group(g('b'))), part('the partition "random"', 'the partition "general"')],
    // one level: a backed source's words, as before
    ['a filter of one level to one of a backed source', () => one.filter(() => true).mirror().set(oneBacked.filter(() => true)), DOMAIN],
    ['a group of one level to a group of a backed source', () => one.group(g('a')).mirror().set(oneBacked.group(g('b'))), ARRIVAL],
  ]
  const got = cases.map(([name, f]) => [name, refused(f)])
  assert.deepEqual(got, cases.map(([name, , want]) => [name, want]))
  for (const [name, msg] of got) {
    if (name.includes('one level') || name.includes('backed')) continue
    assert.ok(!msg.includes('backed source'), `${name}: a plain family is never named a backed source (${msg})`)
  }
  // the moves inside one family, one kind and one place are taken
  const m = chat.group(g('a')).mirror()
  m.set(chat.group(g('b')))
  assert.deepEqual(m.get(), { b1: { general: { m1: { at: 1 } } }, b2: { random: { m2: { at: 2 } } } })
  const n = one.group(g('a')).mirror()
  n.set(one.filter(() => true))
  assert.deepEqual(n.get(), { q: { at: 1 } }, 'at one level a group and a filter are both keyed by text, as before')
})

test("two levels, the review's fixes: a DOM list over an unordered view of the family is refused in the family's words", () => {
  const chat: any = $({ general: { m1: { at: 1 } } }, { rows: 'grouped', runtime: new Runtime() })
  const host = dom.document.createElement('host')
  const unordered = 'data: list() over an unordered view of rows in two levels — it has no order of its own to show its rows in; order the view (az or za, after any filter)'
  for (const v of [chat.group((r: any) => 'g' + r.at), chat.at('general').group((r: any) => 'g'), chat.distinct((r: any) => r.at)])
    assert.equal(refused(() => render(host, list(v, () => el('li', null, '')))), unordered)
  // a mirror under a list, moved to an unordered view of the family
  const m = chat.az('at').mirror()
  const h = render(host, list(m, () => el('li', null, '')))
  assert.equal(
    refused(() => m.set(chat.filter(() => true))),
    'data: mirror.set() to an unordered view of rows in two levels, under a DOM list — it has no order of its own to show its rows in; order the view (az or za, after any filter)',
  )
  h.dispose()
})

test("two levels, the review's fixes: a mirror moves to a source's partition lens, its partition's node", () => {
  const rt = new Runtime()
  const d: any = $({ a: { x: { n: 1 }, y: { n: 2 } }, b: { z: { n: 3 } } }, { rows: 'grouped', runtime: rt })
  const m = d.at('a').mirror()
  const seen: unknown[] = []
  m.connect((_v: any, c: any) => seen.push(c.diff.map((e: any) => [e.op, e.partition, e.key])))
  m.set(d.at('a').filter((r: any) => r.n > 1))
  assert.deepEqual(m.get(), { y: { n: 2 } })
  m.set(d.at('a'))
  assert.deepEqual(m.get(), { x: { n: 1 }, y: { n: 2 } })
  d.at('a', 'w').set({ n: 0 })
  assert.deepEqual(m.get(), { w: { n: 0 }, x: { n: 1 }, y: { n: 2 } })
  assert.deepEqual(seen, [[['add', 'a', 'x'], ['add', 'a', 'y']], [['remove', 'a', 'x']], [['add', 'a', 'x']], [['add', 'a', 'w']]])
  assert.equal(refused(() => m.set(d.at('b'))), part('the partition "b"', 'the partition "a"'))
  assert.equal(refused(() => m.set(d.az('n').at('a'))), `data: a mirror moves to a view, not to a path below one — pass the view's root lens (got ${String(d.az('n').at('a'))})`)
  // inside a batch, and from an effect (a move queued whole)
  rt.batch(() => {
    m.set(d.at('a').filter((r: any) => r.n === 1))
    d.at('a', 'x').set({ n: 1, again: true })
    m.set(d.at('a'))
  })
  assert.deepEqual(m.get(), { w: { n: 0 }, x: { n: 1, again: true }, y: { n: 2 } })
  const ctl: any = $({ go: false }, { runtime: rt })
  ctl.at('go').connect((go: boolean) => {
    if (go) m.set(d.at('a'))
  })
  m.set(d.at('a').filter((r: any) => r.n === 2))
  ctl.at('go').set(true)
  assert.deepEqual(m.get(), { w: { n: 0 }, x: { n: 1, again: true }, y: { n: 2 } })
})

// A mirror's rows and what it told, by pair (or by bucket on a bucket view):
// what its link was told, applied entry by entry, is what each() reads, and
// each() reads what the view it points at reads.
function follow(m: any, buckets: boolean): (target: any, at: string) => void {
  const told = new Map<string, unknown>()
  const id = (k: unknown, p: unknown): string => (buckets ? String(k) : JSON.stringify([p, k]))
  m.connect((_v: unknown, c: any) => {
    for (const e of c.diff) e.op === 'remove' ? told.delete(id(e.key, e.partition)) : told.set(id(e.key, e.partition), e.row)
  })
  const rows = (v: any): [string, unknown][] => {
    const out: [string, unknown][] = []
    v.each((k: unknown, row: unknown, p: unknown) => out.push([id(k, p), row]))
    return out
  }
  return (target, at) => {
    const now = rows(m)
    assert.deepEqual(now, rows(target), `${at}: the mirror reads the rows of the view it points at, in its order`)
    assert.deepEqual([...told].sort(), [...now].sort(), `${at}: what the mirror told, applied, is what it reads`)
  }
}

test("two levels, the review's fixes: a mirror's moves inside one family give the rows of the view it points at, told as their change", () => {
  const rows = { a: { x: { n: 1 }, y: { n: 2 } }, b: { z: { n: 3 }, x: { n: 4 } } }
  for (const kind of ['plain', 'backed'] as const) {
    const rt = new Runtime()
    const ref = new RefBacking({ pairs: true, rows })
    const d: any = kind === 'plain' ? $(structuredClone(rows), { rows: 'grouped', runtime: rt }) : backed(ref, { rows: 'grouped', runtime: rt })
    if (kind === 'backed') ref.take()
    const write = (p: string, r: string, v: unknown): void => {
      if (kind === 'plain') v === undefined ? d.at(p, r).remove() : d.at(p, r).set(v)
      else v === undefined ? ref.remove(pairKey(p, r)) : ref.set(pairKey(p, r), v)
    }
    const commit = (): void => {
      if (kind === 'backed') ref.take()
    }
    const g1 = (r: any) => (r.n > 1 ? 'big' : 'small')
    const g2 = (r: any) => 'g' + (r.n % 2)
    // within a partition
    const inA = d.at('a').filter((r: any) => r.n > 1).mirror()
    const a = follow(inA, false)
    // every row to every row
    const all = d.filter((r: any) => r.n > 1).mirror()
    const e = follow(all, false)
    // bucket views over every row, and inside a partition
    const bk = d.group(g1).mirror()
    const b = follow(bk, true)
    const bkA = d.at('a').group(g1).mirror()
    const ba = follow(bkA, true)
    const at: [any, (t: any, s: string) => void, any][] = [
      [inA, a, d.at('a').filter((r: any) => r.n > 1)],
      [all, e, d.filter((r: any) => r.n > 1)],
      [bk, b, d.group(g1)],
      [bkA, ba, d.at('a').group(g1)],
    ]
    const move = (i: number, to: any): void => {
      at[i][0].set(to)
      at[i][2] = to
    }
    const check = (step: string): void => {
      for (const [, f, t] of at) f(t, `${kind}, ${step}`)
    }
    check('made')
    move(0, d.at('a').az('n'))
    move(1, d.az('n'))
    move(2, d.group(g2))
    move(3, d.at('a').group(g2))
    check('moved once')
    write('a', 'w', { n: 0 })
    write('b', 'z', undefined)
    write('a', 'y', { n: 5 })
    commit()
    check('after writes')
    move(0, d.at('a').filter((r: any) => r.n < 2))
    move(1, d.za('n'))
    move(2, d.length((r: any) => r.n))
    move(3, d.at('a').distinct((r: any) => r.n % 2))
    check('moved twice')
    // moves inside a batch, among writes
    rt.batch(() => {
      write('a', 'v', { n: 6 })
      move(0, d.at('a'))
      write('a', 'x', { n: 7 })
      move(1, d.filter(() => true))
      move(2, d.distinct((r: any) => r.n % 3))
      write('b', 'u', { n: 1 })
      move(3, d.at('a').group(g1))
    })
    commit()
    check('moved inside a batch')
    write('a', 'w', undefined)
    write('b', 'x', { n: 8 })
    commit()
    check('after the batch')
  }
})

test("two levels, the review's fixes: a partition's node goes when a mirror, the last view on it, leaves it", () => {
  const rt = new Runtime()
  const d: any = $({ a: { x: { n: 1 } }, b: { y: { n: 2 } } }, { rows: 'grouped', runtime: rt })
  const src = d[node]
  const m = d.at('a').mirror()
  const f = d.at('a').filter((r: any) => r.n > 0)
  f.dispose()
  assert.equal(src.partNodes?.has('a'), true, 'the mirror is on it')
  // a mirror moved to a disposed view of the partition reads its last state
  m.set(f)
  assert.deepEqual(m.get(), { x: { n: 1 } })
  assert.equal(src.partNodes?.has('a') ?? false, false, 'its last view left it')
  d.at('a', 'x').set({ n: 2 })
  assert.deepEqual(m.get(), { x: { n: 1 } })
  // moved back to the partition from an effect: the move runs whole as the
  // queue drains, the partition's node made then, held while the mirror
  // comes to it
  const ctl: any = $({ go: false }, { runtime: rt })
  ctl.at('go').connect((go: boolean) => {
    if (go) m.set(d.at('a'))
  })
  ctl.at('go').set(true)
  assert.equal(src.partNodes?.has('a'), true)
  assert.deepEqual(m.get(), { x: { n: 2 } })
  d.at('a', 'y').set({ n: 3 })
  assert.deepEqual(m.get(), { x: { n: 2 }, y: { n: 3 } })
})
