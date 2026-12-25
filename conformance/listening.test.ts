// conformance/listening.test.ts — C6 (BACKING.md section 10): listening.
//
// A backed source tells its backing listen(true, fields) when its first
// listener comes, listen(false, null) when its last goes, and listen(true,
// fields) again when the fields change, each at once (BACKING.md section
// 6). Its listeners are its child nodes and its effects; the fields are the
// union of what its field aggregates declare, or the whole row (null).
//
// - Counted calls: the reference backing logs every listen() call, and each
//   test states the whole list it must see, through every way a listener
//   comes and goes: every effect form (the DOM's text and attribute
//   bindings, connectRecords and connect(fn) among them), a dedup hit, a scope's
//   end (a scope of nodes only too), a mirror, a mid-batch attach.
// - The seeded run, as C4 runs: two reference backings with two numberings
//   (places freed and given again in half the runs) and a plain source get
//   the same writes in the same takes. Between takes, views and
//   subscriptions are made and disposed at random; inside takes,
//   subscriptions attach (clause 7 defers them to the take's commit) and
//   views and subscriptions are disposed. Now and then a second of a kind
//   is made: a field aggregate's is a dedup hit (no node; the dispose of
//   either disposes both), an effect's a second effect. Listening goes off
//   and on, the fields go from a list to the whole row and back, and B5's
//   read-again takes come with rows; half the runs overflow (read-again
//   items beside notices, in lean takes too), and a take made while nothing
//   listens is told in each of B7's three ways. In the runs that do not
//   overflow, views are made inside takes too: from inside the take (after
//   its first item: between two notices, or after a read-again item, in
//   lean takes too) and from the take's commit hook (Runtime.onCommit, as
//   the commit ends), each compared as the others are; the plain source
//   makes them inside its batch and from its commit. After every take: A and B
//   exactly (every live output's reads and streams), A against the plain
//   source as sets, every subscription's consumer holding what its view
//   reads, and the listen() calls exactly what the live listeners call for.
// - Counted rows: a hook in the decoder counts each row made, by its number
//   of fields, and the backing counts every call. While nothing listens a
//   take makes no row and calls nothing; while only field aggregates
//   listen, no row of more fields than they asked for is made.
// - Section 11's pin: a read by key makes exactly one row and one backing
//   call.

import { test, afterEach } from 'node:test'
import assert from 'node:assert'
import { installMockDom } from '../render/mock-dom.ts'

const dom = installMockDom() // before any render() call

import { $, backed, batch, node, value, wireSink, Runtime, render, el, text, bind } from '../api/index.ts'
import { connectRecords } from '../compat/v2-records.ts'
import type { RowBacking, Teller } from '../seam/backing.ts'
import { Scope, runInScope } from '../kernel/scope.ts'
import { countMade } from '../seam/value.ts'
import { RefBacking, type TakeReport } from './backing-ref.ts'
import { Rand } from './value-kit.ts'
import { into } from './model/records.ts'

type Asked = { on: boolean; fields: readonly string[] | null }
const ON = (fields: readonly string[] | null): Asked => ({ on: true, fields })
const OFF: Asked = { on: false, fields: null }

const J = (v: unknown): string => JSON.stringify(v) ?? 'undefined'
// a value with no order: its top-level entries as a sorted set
function asSet(v: unknown): string {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return J(v)
  return J(Object.entries(v as object).map(([k, x]) => J([k, x])).sort())
}

// Every call data makes of a backing but bind() and listen().
function asked(b: RefBacking): number {
  const c = b.calls
  return c.size + c.find + c.read + c.numOf + c.keyOf + c.pass
}

function listens(b: RefBacking, want: Asked[], why?: string): void {
  assert.deepStrictEqual(b.listens, want, why)
}

// A reference backing as data meets it: `inside.fn` runs once, after the
// first notice or read-again item data is told (from inside a take), and
// the Teller data gave at bind is kept (a test breaks a promise with it).
function tapped(ref: RefBacking): { backing: RowBacking; inside: { fn: (() => void) | null }; teller: () => Teller } {
  const inside: { fn: (() => void) | null } = { fn: null }
  let teller: Teller | null = null
  const once = (): void => {
    const f = inside.fn
    inside.fn = null
    f?.()
  }
  const backing: RowBacking = {
    bind: (t: Teller) => {
      teller = t
      ref.bind({
        begin: (bytes) => t.begin(bytes),
        notice: (...a) => {
          t.notice(...a)
          once()
        },
        again: (...a) => {
          t.again(...a)
          once()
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
  return { backing, inside, teller: () => teller as Teller }
}

// A sink on h that keeps its first state and each commit's deltas.
function record(h: any): { init: unknown[]; batches: unknown[][]; s: { dispose(): void } } {
  const init: unknown[] = []
  const batches: unknown[][] = []
  const s = h.sink({
    init(snap: Map<string, unknown>) {
      init.push(Object.fromEntries(snap))
    },
    apply(b: any) {
      batches.push(b.rows.map((d: any) => (d.op === 'remove' ? { op: d.op, key: d.key, prev: d.prev } : { op: d.op, key: d.key, row: d.row })))
    },
  })
  return { init, batches, s }
}

// The decoder's hook: each row made, by its number of fields (-1: not an
// object). The reference backing decodes rows for its own field writes, so
// a test counts only around what data does: a take, a read.
afterEach(() => countMade(null))
function counted<T>(sizes: number[], f: () => T): T {
  countMade((n) => sizes.push(n))
  try {
    return f()
  } finally {
    countMade(null)
  }
}

const ROW = (price: number, qty: number, name: string): object => ({ price, qty, name })

// ── counted calls ────────────────────────────────────────────────────────────

test('C6: nothing listens at bind; a view is the first listener, its dispose the last leave', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  listens(b, [])
  void h[value] // a read is no listener
  void h.a[value]
  listens(b, [])
  const f = h.filter((r: any) => r.qty > 0)
  listens(b, [ON(null)]) // a view runs the user's code on rows: the whole row
  const g = h.map((r: any) => r.price)
  listens(b, [ON(null)]) // a second listener: no call
  f.dispose()
  listens(b, [ON(null)])
  g.dispose()
  listens(b, [ON(null), OFF])
  g.dispose() // again: nothing
  listens(b, [ON(null), OFF])
  const f2 = h.filter(() => true)
  listens(b, [ON(null), OFF, ON(null)])
  f2.dispose()
  listens(b, [ON(null), OFF, ON(null), OFF])
})

test('C6: every effect form on the source, and a filter, listens to the whole row, from its attach to its dispose', () => {
  const host = (): any => dom.document.createElement('div')
  // a link's end is disconnect(), the others' dispose()
  const link = (l: { disconnect(): void }) => ({ dispose: () => l.disconnect() })
  const forms: [string, (h: any) => { dispose(): void }][] = [
    ['sink', (h) => h.sink({ apply: () => {} })],
    ['sink with init', (h) => h.sink({ init: () => {}, apply: () => {} })],
    ['connect([])', (h) => link(h.connect([]))],
    ['connect(fn)', (h) => link(h.connect(() => {}))],
    ['connect(), a loop', (h) => link(h.connect())],
    ['connect(obj, prop)', (h) => link(h.connect({}, 'v'))],
    ['a path subscription', (h) => link(h.a.connect([]))],
    ['a path link, connect(fn)', (h) => link(h.a.connect(() => {}))],
    ['a path subscription, connect(obj, prop)', (h) => link(h.a.connect({}, 'v'))],
    ['wireSink', (h) => wireSink(h, () => {})],
    ['connectRecords (the v2-record profile)', (h) => connectRecords(h[node], [])],
    ['a DOM text binding on a path', (h) => render(host(), el('p', null, text(h.a.at('price'))))],
    ['a DOM attribute binding', (h) => render(host(), el('p', { title: bind(h.a, (v: any) => String(v?.qty)) }))],
    // a view, not an effect, but it runs the user's code on every row
    ['a filter', (h) => h.filter(() => true)],
  ]
  for (const [name, make] of forms) {
    const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
    const h = backed(b)
    const s = make(h)
    listens(b, [ON(null)], `${name}: its attach`)
    const t = make(h)
    listens(b, [ON(null)], `${name}: a second: no call`)
    s.dispose()
    listens(b, [ON(null)], `${name}: one left`)
    t.dispose()
    listens(b, [ON(null), OFF], `${name}: the last leave`)
    // with a field aggregate beside it: the effect widens the list, and its
    // leave narrows it again
    const sum = h.sum('price')
    listens(b, [ON(null), OFF, ON(['price'])], `${name}: a field aggregate`)
    const u = make(h)
    listens(b, [ON(null), OFF, ON(['price']), ON(null)], `${name}: beside a field aggregate`)
    u.dispose()
    listens(b, [ON(null), OFF, ON(['price']), ON(null), ON(['price'])], `${name}: its leave`)
    sum.dispose()
    listens(b, [ON(null), OFF, ON(['price']), ON(null), ON(['price']), OFF], name)
  }
})

test('C6: fields: each field aggregate declares its field; the list is the union, each once, in UTF-16 order; one whole-row listener makes it whole', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  const want: Asked[] = []
  const step = (why: string, next?: Asked): void => {
    if (next !== undefined) want.push(next)
    listens(b, want, why)
  }
  const sum = h.sum('price')
  step('sum(price)', ON(['price']))
  const max = h.max('qty')
  step('max(qty)', ON(['price', 'qty']))
  const len = h.length()
  step('length(): no field, the set is the same') // no call
  const med = h.median('price')
  step('median(price): a field already listed') // no call
  const pct = h.percentile('qty', 90)
  step('percentile(qty, 90): listed')
  const some = h.some('\u{1F600}')
  step('some(emoji)', ON(['price', 'qty', '\u{1F600}']))
  const every = h.every('～')
  // UTF-16 code units: the emoji's first unit 0xD83D is below '～' 0xFF5E,
  // though its code point is above
  step('every(fullwidth tilde)', ON(['price', 'qty', '\u{1F600}', '～']))
  const avg = h.avg('Z')
  step('avg(Z)', ON(['Z', 'price', 'qty', '\u{1F600}', '～']))
  const min = h.min('é')
  step('min(é)', ON(['Z', 'price', 'qty', 'é', '\u{1F600}', '～']))
  const q = h.quantile('Z', 0.5)
  step('quantile(Z): listed')
  const list = ['Z', 'price', 'qty', 'é', '\u{1F600}', '～']
  // forms with no field, or a field that can change: the whole row
  const whole: [string, () => any][] = [
    ['sum()', () => h.sum()],
    ['max()', () => h.max()],
    ['some(fn)', () => h.some((r: any) => r.qty > 1)],
    ['every(fn)', () => h.every((r: any) => r.qty > 1)],
    ['sum(a reactive column)', () => h.sum($({ c: 'price' }).at('c'))],
    ['avg(a reactive column)', () => h.avg($({ c: 'qty' }).at('c'))],
    ['max(a reactive column)', () => h.max($({ c: 'qty' }).at('c'))],
    ['min(a reactive column)', () => h.min($({ c: 'qty' }).at('c'))],
    ['filter', () => h.filter(() => true)],
    ['length(fn)', () => h.length((r: any) => r.name)],
    ['reduce', () => h.reduce((a: number) => a + 1, 0)],
    ['reduce(add, remove, init)', () => h.reduce((a: number) => a + 1, (a: number) => a - 1, 0)],
    ['a mirror', () => h.mirror()],
  ]
  for (const [name, make] of whole) {
    const w = make()
    step(name, ON(null))
    w.dispose()
    step(`${name} left`, ON(list))
  }
  // each leave that changes the set: a call; one that does not: none
  q.dispose()
  step('quantile left: avg still reads Z')
  avg.dispose()
  step('avg left', ON(['price', 'qty', 'é', '\u{1F600}', '～']))
  min.dispose()
  step('min left', ON(['price', 'qty', '\u{1F600}', '～']))
  sum.dispose()
  step('sum left: median still reads price')
  med.dispose()
  step('median left', ON(['qty', '\u{1F600}', '～']))
  some.dispose()
  step('some left', ON(['qty', '～']))
  every.dispose()
  step('every left', ON(['qty']))
  max.dispose()
  step('max left: percentile still reads qty')
  pct.dispose()
  step('percentile left: only length()', ON([]))
  len.dispose()
  step('the last leave', OFF)
})

test('C6: fields: the exact list as aggregates leave one at a time', () => {
  // the test above checks two leaves together; here each one alone
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  const some = h.some('\u{1F600}')
  const every = h.every('～')
  const qty = h.max('qty')
  listens(b, [ON(['\u{1F600}']), ON(['\u{1F600}', '～']), ON(['qty', '\u{1F600}', '～'])])
  some.dispose()
  listens(b, [ON(['\u{1F600}']), ON(['\u{1F600}', '～']), ON(['qty', '\u{1F600}', '～']), ON(['qty', '～'])])
  every.dispose()
  listens(b, [ON(['\u{1F600}']), ON(['\u{1F600}', '～']), ON(['qty', '\u{1F600}', '～']), ON(['qty', '～']), ON(['qty'])])
  qty.dispose()
  assert.deepStrictEqual(b.listens.at(-1), OFF)
  assert.strictEqual(b.listens.length, 6)
})

test('C6: only direct listeners declare fields: a field aggregate over a view reads through a whole-row listener', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  const s = h.filter(() => true).sum('price')
  listens(b, [ON(null)])
  s.dispose() // the filter stays: it is the source's listener
  listens(b, [ON(null)])
  const t = h.sum('price')
  listens(b, [ON(null)]) // beside the filter: still whole
  void t
})

test('C6: a dedup cache hit makes no node and no call', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  const s1 = h.sum('price')
  const s2 = h.sum('price')
  assert.strictEqual(s1[node], s2[node])
  const k1 = h.keys()
  const k2 = h.keys()
  assert.strictEqual(k1[node], k2[node])
  listens(b, [ON(['price']), ON(null)])
  k1.dispose()
  listens(b, [ON(['price']), ON(null), ON(['price'])])
  s1.dispose()
  listens(b, [ON(['price']), ON(null), ON(['price']), OFF])
  // the disposed node is not given again: a new one, a new call
  const s3 = h.sum('price')
  assert.notStrictEqual(s3[node], s1[node])
  listens(b, [ON(['price']), ON(null), ON(['price']), OFF, ON(['price'])])
})

test('C6: a mid-batch attach inside batch() tells the backing at the commit; a view made there tells it at once', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  const sum = h.sum('price')
  listens(b, [ON(['price'])])
  const plain = $({ x: 1 })
  let s: { dispose(): void } | null = null
  batch(() => {
    plain.at('x').set(2)
    s = h.sink({ apply: () => {} })
    const r = h.connect([])
    listens(b, [ON(['price'])], 'deferred to the commit (clause 7)')
    void r
  })
  listens(b, [ON(['price']), ON(null)])
  ;(s as unknown as { dispose(): void }).dispose()
  listens(b, [ON(['price']), ON(null)], 'the connect is left')
  // a view is made at once, inside a batch too (with no write to its source)
  const b2 = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h2 = backed(b2)
  batch(() => {
    plain.at('x').set(3)
    h2.filter(() => true)
    listens(b2, [ON(null)])
  })
  listens(b2, [ON(null)])
  void sum
})

test('C6: a mid-batch attach inside a take tells the backing at the take\'s commit; the next take reads again and loses no change (B5)', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 1, 'a'), b: ROW(2, 2, 'b'), c: ROW(3, 3, 'c') } })
  const t = tapped(b)
  const h = backed(t.backing)
  // nothing listens: a lean take; a sink attaches from inside it
  b.write('a', ['price'], 5)
  b.set('d', ROW(4, 4, 'd'))
  let seen: ReturnType<typeof record> | null = null
  t.inside.fn = () => {
    seen = record(h)
    listens(b, [], 'deferred to the take\'s commit')
    assert.deepStrictEqual((seen as any).init, [])
  }
  assert.strictEqual(b.take().kind, 'lean')
  listens(b, [ON(null)])
  const r = seen as unknown as ReturnType<typeof record>
  // its first state is the take's: the settled state
  assert.deepStrictEqual(r.init, [{ a: ROW(5, 1, 'a'), b: ROW(2, 2, 'b'), c: ROW(3, 3, 'c'), d: ROW(4, 4, 'd') }])
  assert.deepStrictEqual(r.batches, [])
  // the next take turns listening on: read-again items, every change told
  b.write('b', ['qty'], 9)
  b.remove('c')
  b.set('e', ROW(6, 6, 'e'))
  b.write('a', ['price'], 5) // a record that leaves the row as it was
  assert.strictEqual(b.take().kind, 'again')
  assert.deepStrictEqual(r.batches, [
    [
      // a read-again item whose records left the row as it was: an update of
      // equal content (BACKING.md section 4: data cannot tell an object row
      // is the same without making it)
      { op: 'update', key: 'a', row: ROW(5, 1, 'a') },
      { op: 'update', key: 'b', row: ROW(2, 9, 'b') },
      { op: 'remove', key: 'c', prev: ROW(3, 3, 'c') },
      { op: 'add', key: 'e', row: ROW(6, 6, 'e') },
    ],
  ])
  // with only a field aggregate listening, a sink attached inside a take
  // widens the list at the commit; one disposed inside a take narrows it
  // at once
  const b2 = new RefBacking({ rows: { a: ROW(1, 1, 'a') } })
  const t2 = tapped(b2)
  const h2 = backed(t2.backing)
  const sum = h2.sum('price')
  b2.take() // the switch (its window is empty)
  b2.write('a', ['price'], 2)
  let s2: ReturnType<typeof record> | null = null
  t2.inside.fn = () => {
    s2 = record(h2)
    listens(b2, [ON(['price'])])
  }
  assert.strictEqual(b2.take().kind, 'notices')
  listens(b2, [ON(['price']), ON(null)])
  assert.strictEqual(sum[value], 2)
  b2.write('a', ['qty'], 7)
  t2.inside.fn = () => {
    ;(s2 as any).s.dispose()
    listens(b2, [ON(['price']), ON(null), ON(['price'])], 'a dispose inside a take: at once')
  }
  assert.strictEqual(b2.take().kind, 'notices')
  listens(b2, [ON(['price']), ON(null), ON(['price'])])
  assert.deepStrictEqual((s2 as any).batches, [])
})

test('C6: a scope\'s end is each of its listeners\' leave; a node or an effect made in a scope that has ended makes no call', () => {
  // a scope of nodes only, and one whose last member is a node: its end
  // tells each node's leave, the last one's too
  for (const [name, members, made, ended] of [
    ['a view, then a field aggregate', (h: any) => (h.filter(() => true), h.sum('price')), [ON(null)], [ON(['price']), OFF]],
    ['two field aggregates', (h: any) => (h.sum('price'), h.max('qty')), [ON(['price']), ON(['price', 'qty'])], [ON(['qty']), OFF]],
    ['an effect, then a field aggregate', (h: any) => (h.sink({ apply: () => {} }), h.sum('price')), [ON(null)], [ON(['price']), OFF]],
  ] as const) {
    const b0 = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
    const h0 = backed(b0)
    const sc0 = new Scope(null)
    runInScope(sc0, () => members(h0))
    listens(b0, [...made], `${name}: made`)
    sc0.dispose()
    listens(b0, [...made, ...ended], `${name}: the scope's end`)
  }

  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  const sc = new Scope(null)
  runInScope(sc, () => {
    h.sum('price')
    h.sink({ apply: () => {} })
    h.a.connect([])
  })
  listens(b, [ON(['price']), ON(null)])
  sc.dispose()
  listens(b, [ON(['price']), ON(null), OFF])
  // an ended scope disposes what is made in it as it is made
  runInScope(sc, () => {
    h.filter(() => true)
    h.sum('qty')
    h.sink({ apply: () => {} })
    h.connect([])
    h.a.connect({}, 'v')
    wireSink(h, () => {})
  })
  listens(b, [ON(['price']), ON(null), OFF])
  // the same beside a live listener: still no call
  const live = h.max('qty')
  listens(b, [ON(['price']), ON(null), OFF, ON(['qty'])])
  runInScope(sc, () => {
    h.filter(() => true)
    h.sink({ apply: () => {} })
  })
  listens(b, [ON(['price']), ON(null), OFF, ON(['qty'])])
  live.dispose()
  listens(b, [ON(['price']), ON(null), OFF, ON(['qty']), OFF])
})

test('C6: a mirror\'s move to the source is a listener\'s coming; its dispose the leave', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  const f = h.filter(() => true)
  const m = f.mirror()
  listens(b, [ON(null)])
  f.dispose() // the filter leaves; the mirror still points at it
  listens(b, [ON(null), OFF])
  m.set(h) // the mirror comes to the source
  listens(b, [ON(null), OFF, ON(null)])
  const g = h.filter(() => true)
  m.set(g) // it leaves the source for a view of it: still listening
  listens(b, [ON(null), OFF, ON(null)])
  g.dispose()
  listens(b, [ON(null), OFF, ON(null), OFF])
  m.dispose()
  listens(b, [ON(null), OFF, ON(null), OFF])
})

// A view made over a held node whose rows come from it is cut off as it is
// made, and is no listener: it tells a backed source among its parents
// neither its coming nor its leave. (It told both, at once; before views
// were cut off, it stayed a listener.)
test('C6: a view cut off as it is made is no listener: no call as it is made or disposed', () => {
  // a view of a plain source, disposed; a view made over it with the backed
  // source as its dependency
  {
    const rt = new Runtime()
    const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
    const X = backed(b, { runtime: rt })
    const S = $({ a: { n: 1 } }, { runtime: rt })
    const P = S.filter(() => true)
    P.dispose()
    const V = P.filter(() => true, X)
    assert.strictEqual(V[node].held, true)
    listens(b, [], 'made')
    V.dispose()
    listens(b, [], 'disposed')
    const live = X.max('qty')
    const V2 = P.filter(() => true, X)
    listens(b, [ON(['qty'])], 'made beside a live listener')
    V2.dispose()
    live.dispose()
    listens(b, [ON(['qty']), OFF])
  }
  // a union of the backed source and a disposed view of it
  {
    const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
    const h = backed(b)
    const f = h.filter(() => true)
    const live = h.max('qty')
    f.dispose()
    listens(b, [ON(null), ON(['qty'])])
    const U = f.union(h)
    assert.strictEqual(U[node].held, true)
    listens(b, [ON(null), ON(['qty'])], 'made')
    U.dispose()
    live.dispose()
    listens(b, [ON(null), ON(['qty']), OFF])
  }
})

test('C6: the source disposed while it listens says listen(false, null); a broken source calls nothing more', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const h = backed(b)
  const s = h.sum('price')
  h.dispose()
  listens(b, [ON(['price']), OFF])
  s.dispose()
  listens(b, [ON(['price']), OFF])
  // disposed while nothing listens: no call
  const b2 = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  backed(b2).dispose()
  listens(b2, [])
  // broken: a take aborted by the shell
  const b3 = new RefBacking({ rows: { a: ROW(1, 2, 'a') } })
  const t3 = tapped(b3)
  const h3 = backed(t3.backing)
  const view = h3.filter(() => true)
  const sum = h3.sum('price')
  const sink = h3.sink({ apply: () => {} })
  listens(b3, [ON(null)])
  const calls = asked(b3)
  t3.teller().begin(new Uint8Array(8))
  t3.teller().abort('the test breaks the source')
  assert.throws(() => h3[value], /aborted/)
  sink.dispose()
  view.dispose()
  sum.dispose()
  h3.dispose()
  listens(b3, [ON(null)], 'a broken source calls nothing')
  assert.strictEqual(asked(b3), calls, 'and reads nothing')
})

// ── counted rows ─────────────────────────────────────────────────────────────

test('C6: while nothing listens, a take makes no row and calls nothing of the backing', () => {
  for (const reuse of [false, true]) {
    const b = new RefBacking({ rows: { a: ROW(1, 1, 'a'), b: ROW(2, 2, 'b'), c: ROW(3, 3, 'c') }, reuse })
    const h = backed(b)
    // a listener that came and went: data holds keys
    const s = h.sink({ apply: () => {} })
    b.take()
    b.write('a', ['qty'], 4)
    b.take()
    s.dispose()
    const sizes: number[] = []
    const takes: TakeReport[] = []
    for (let i = 0; i < 4; i++) {
      b.set(`n${i}`, ROW(i, i, 'n'))
      b.write('b', ['price'], 10 + i)
      if (i === 1) b.remove('c')
      if (i === 2) b.remove('n0')
      b.remove('a', ['name'])
      const calls = asked(b)
      takes.push(counted(sizes, () => b.take()))
      assert.strictEqual(asked(b), calls, 'no backing call')
    }
    assert.deepStrictEqual(takes.map((t) => t.kind), ['lean', 'lean', 'lean', 'lean'])
    assert.ok(takes.every((t) => t.items > 0))
    assert.deepStrictEqual(sizes, [], 'no row made')
    // a listener now: what it reads is right
    const r = record(h)
    assert.deepStrictEqual(r.init, [{ a: { price: 1, qty: 4 }, b: ROW(13, 2, 'b'), n1: ROW(1, 1, 'n'), n2: ROW(2, 2, 'n'), n3: ROW(3, 3, 'n') }])
    b.remove('n1')
    assert.strictEqual(b.take().kind, 'again')
    assert.deepStrictEqual(r.batches, [[{ op: 'remove', key: 'n1', prev: ROW(1, 1, 'n') }]])
  }
})

test('C6: with only sum(\'price\') and length() listening, over rows of three fields or more, no row of more than one field is made', () => {
  const rows: Record<string, unknown> = {}
  for (let i = 0; i < 9; i++) rows[`k${i}`] = { price: i, qty: i * 2, name: `n${i}`, tag: i % 2 === 0 ? 'x' : 'y' }
  const b = new RefBacking({ rows })
  const P = $(structuredClone(rows))
  const h = backed(b)
  const sum = h.sum('price')
  const len = h.length()
  const psum = P.sum('price')
  listens(b, [ON(['price'])])
  const sizes: number[] = []
  const write = (f: (x: { set(k: string, v: unknown): void; write(k: string, p: string[], v: unknown): void; remove(k: string): void }) => void): void => {
    f({ set: (k, v) => b.set(k, structuredClone(v)), write: (k, p, v) => b.write(k, p, v), remove: (k) => b.remove(k) })
    batch(() =>
      f({
        set: (k, v) => P.at(k).set(structuredClone(v)),
        write: (k, p, v) => P.at(k).at(p[0]).set(v),
        remove: (k) => P.at(k).remove(),
      }),
    )
  }
  const kinds: string[] = []
  // the switch take, with rows: read-again items
  write((x) => {
    x.write('k1', ['price'], 11)
    x.write('k2', ['qty'], 99) // a field no one reads: the cut rows are equal, nothing
    x.set('k9', { price: 9, qty: 1, name: 'n9', tag: 'z' })
    x.remove('k8')
  })
  kinds.push(counted(sizes, () => b.take()).kind)
  for (let i = 0; i < 12; i++) {
    write((x) => {
      x.write(`k${i % 8}`, ['price'], 20 + i)
      x.write(`k${(i + 4) % 8}`, ['name'], `m${i}`)
      x.set(`j${i}`, { price: i, qty: 0, name: 'j', tag: 'w', more: [1, 2, 3] })
      if (i % 2 === 1) x.remove(`j${i - 1}`)
    })
    kinds.push(counted(sizes, () => b.take()).kind)
    assert.strictEqual(sum[value], psum[value])
    assert.strictEqual(len[value], P.rowCount())
  }
  assert.deepStrictEqual(kinds, ['again', ...Array(12).fill('notices')])
  assert.ok(sizes.length >= 30, `rows were made (${sizes.length})`)
  assert.deepStrictEqual(sizes.filter((n) => n > 1), [], 'no row of more than one field')
  assert.ok(sizes.every((n) => n === 1), 'each row cut to price')
})

test('C6: rows cut to the fields go only to the aggregates that asked; a sink beside them, or a view, gets whole rows', () => {
  const rows = { a: ROW(1, 1, 'a'), b: ROW(2, 2, 'b'), s: 'text', l: [1, 2] }
  const b = new RefBacking({ rows })
  const t = tapped(b)
  const h = backed(t.backing)
  const sum = h.sum('price')
  const lens = h.sum('length') // a field read of a text or an array reads the whole value
  b.take() // the switch
  listens(b, [ON(['price']), ON(['length', 'price'])])
  const seen = record(h) // a whole-row listener: the list widens
  const f = h.filter((r: any) => objRow(r))
  const v = f.map((r: any) => Object.keys(r).length)
  b.write('a', ['qty'], 5)
  b.set('s', 'longer text')
  b.set('l', [1, 2, 3])
  assert.strictEqual(b.take().kind, 'notices')
  assert.deepStrictEqual(seen.batches, [
    [
      { op: 'update', key: 'a', row: ROW(1, 5, 'a') },
      { op: 'update', key: 'l', row: [1, 2, 3] },
      { op: 'update', key: 's', row: 'longer text' },
    ],
  ])
  assert.deepStrictEqual(v[value], { a: 3, b: 3 })
  assert.strictEqual(lens[value], 'longer text'.length + 3)
  // the sink and the view leave: the list narrows at once, and the next
  // take's rows are made cut
  seen.s.dispose()
  v.dispose()
  f.dispose()
  listens(b, [ON(['price']), ON(['length', 'price']), ON(null), ON(['length', 'price'])])
  const sizes: number[] = []
  b.write('b', ['price'], 7)
  b.write('a', ['name'], 'z')
  b.set('s', 'x')
  assert.strictEqual(counted(sizes, () => b.take()).kind, 'notices')
  assert.strictEqual(sum[value], 8)
  assert.strictEqual(lens[value], 1 + 3)
  // each record's row made once, shared by both aggregates (they keep what
  // they read of the row before): the objects cut to price (no length
  // field), the text whole
  assert.deepStrictEqual(sizes.slice().sort(), [-1, 1, 1])
  // a sink that attaches inside a take while the list holds: its rows are
  // whole from its first commit on
  let late: ReturnType<typeof record> | null = null
  b.write('a', ['price'], 3)
  t.inside.fn = () => {
    late = record(h)
  }
  assert.strictEqual(b.take().kind, 'notices')
  b.write('b', ['qty'], 8)
  assert.strictEqual(b.take().kind, 'notices')
  assert.deepStrictEqual((late as any).batches, [[{ op: 'update', key: 'b', row: ROW(7, 8, 'b') }]])
  assert.strictEqual(sum[value], 10)
})

test('C6 and section 11: a read by key makes exactly one row and one backing call, and is whole while fields are listed', () => {
  const b = new RefBacking({ rows: { a: ROW(1, 2, 'a'), b: ROW(3, 4, 'b') } })
  const h = backed(b)
  const sum = h.sum('price')
  b.take()
  listens(b, [ON(['price'])])
  const sizes: number[] = []
  let calls = asked(b)
  const reads: [string, () => unknown, unknown, number][] = [
    ['h.a[value]', () => h.a[value], ROW(1, 2, 'a'), 1],
    ["h.get('b')[value]", () => h.at('b')[value], ROW(3, 4, 'b'), 1],
    ["h.a.get('qty')[value]", () => h.a.at('qty')[value], 2, 1],
    ['a key not there', () => h.nope[value], undefined, 0],
  ]
  for (const [name, read, want, rowsMade] of reads) {
    sizes.length = 0
    assert.deepStrictEqual(counted(sizes, read), want, name)
    assert.strictEqual(sizes.length, rowsMade, `${name}: rows made`)
    if (rowsMade === 1) assert.strictEqual(sizes[0], 3, `${name}: the row is whole`)
    assert.strictEqual(asked(b) - calls, 1, `${name}: backing calls`)
    calls = asked(b)
  }
  void sum
})

test('C6: the key cache does not outlive a lean take: a place given to another key unseen shows the new key once a listener comes', () => {
  // rows taken out and their places given to new keys over lean takes, then
  // a path subscription on a new key, then a take that takes that row out:
  // the subscription must be told, under its own key; under each way a
  // backing may tell a lean take (B7): its lean notices, begin and end
  // alone, or nothing at all
  for (const lean of ['told', 'unnamed', 'silent'] as const)
  for (const form of ['records', 'connect(obj, prop)'] as const) {
    for (const switchFirst of [false, true]) {
      const b = new RefBacking({ reuse: true, lean, rows: { a: ROW(1, 1, 'a'), b: ROW(2, 2, 'b'), c: ROW(3, 3, 'c') } })
      const h = backed(b)
      void h[value] // a pass: data holds every number, with its key
      const s = h.sink({ apply: () => {} })
      b.remove('a')
      b.remove('b')
      b.take() // listening: the removes are told, the places freed
      s.dispose()
      b.set('x', ROW(4, 4, 'x')) // a's place and b's, given to new keys over lean takes
      assert.strictEqual(b.take().kind, 'lean')
      b.set('y', ROW(5, 5, 'y'))
      assert.strictEqual(b.take().kind, 'lean')
      assert.deepStrictEqual([b.keyOf(0 as never), b.keyOf(1 as never)], ['x', 'y'])
      const got: unknown[] = []
      const obj: { v?: unknown } = {}
      if (form === 'records') h.y.connect(into((r: unknown) => got.push(r)))
      else h.y.connect(obj, 'v')
      if (switchFirst) assert.strictEqual(b.take().kind, 'none')
      b.remove('y')
      b.write('x', ['qty'], 6)
      assert.strictEqual(b.take().kind, switchFirst ? 'notices' : 'again')
      const why = `${lean}, ${form}, ${switchFirst ? 'told in full' : 'read again'}`
      if (form === 'records')
        assert.deepStrictEqual(got, [{ type: 'update', key: [], value: ROW(5, 5, 'y') }, { type: 'remove', key: [], value: ROW(5, 5, 'y') }], why)
      else assert.strictEqual(obj.v, undefined, why)
      assert.deepStrictEqual(h[value], { c: ROW(3, 3, 'c'), x: ROW(4, 6, 'x') }, why)
    }
  }
})

// ── the seeded run ───────────────────────────────────────────────────────────

const SEEDS = 40
const TAKES = 30
const KEYS = ['a', 'b', 'B', 'Z', 'é', '\u{1F600}', '～', 'k1', 'k10', 'k2', 'm', 'q']

type Write =
  | { op: 'set'; k: string; row: unknown }
  | { op: 'field'; k: string; f: string; v: unknown }
  | { op: 'unfield'; k: string }
  | { op: 'remove'; k: string }

function newRow(r: Rand): unknown {
  const x = r.next()
  if (x < 0.8) {
    const row: Record<string, unknown> = { price: r.int(10), qty: r.int(6), name: r.pick(['p', 'q', 'pq', '']) }
    if (r.chance(0.5)) row.tag = r.pick(['x', 'y', ''])
    return row
  }
  if (x < 0.87) return r.pick(['', 'ab', 'text', 'é\u{1F600}'])
  if (x < 0.94) return Array.from({ length: r.int(4) }, () => r.int(5))
  return r.chance(0.5) ? r.int(100) : r.chance(0.5)
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

// Each listener kind: how it is made on a side, what it declares to the
// source (its fields; null: the whole row), and whether it may attach from
// inside a take (an effect on the source).
interface Live {
  kind: string
  log: string[] // A against B: its stream and reads, exactly
  state(): string // A against P: what it holds, as a set
  truth(): string // what its consumer must hold: the view's read, as a set
  after(): void // after a take: read what it reads
  dispose(): void
}
interface Kind {
  name: string
  fields: readonly string[] | null
  inTake: boolean
  make(X: any, backedSide: boolean): Live
}

function viewLive(kind: string, h: any, set: boolean): Live {
  const log: string[] = []
  const canon = (v: unknown): string => (set ? asSet(v) : J(v))
  const live: Live = {
    kind,
    log,
    state: () => canon(h[value]),
    truth: () => canon(h[value]),
    after: () => log.push(J(h[value])),
    dispose: () => h.dispose(),
  }
  return live
}

function setLeaf(v: any, path: readonly string[], leaf: unknown): any {
  if (path.length === 0) return leaf
  const c = Array.isArray(v) ? v.slice() : { ...(v ?? {}) }
  c[path[0]] = setLeaf(c[path[0]], path.slice(1), leaf)
  return c
}
function delLeaf(v: any, path: readonly string[]): any {
  if (v === null || typeof v !== 'object') return v
  const c = Array.isArray(v) ? v.slice() : { ...v }
  if (path.length === 1) delete c[path[0]]
  else c[path[0]] = delLeaf(c[path[0]], path.slice(1))
  return c
}

// v2 records on an unordered target, folded
function recordsLive(kind: string, recs: any[], target: () => unknown, handle: { dispose(): void }, backedSide: boolean): Live {
  const log: string[] = []
  let seen = 0
  let held: any = undefined
  return {
    kind,
    log,
    state: () => asSet(held),
    truth: () => asSet(target()),
    after() {
      const part = recs.slice(seen)
      seen = recs.length
      for (const r of part) {
        if (backedSide && r.key.length > 0) assert.strictEqual(typeof r.key[0], 'string', `${kind}: a key given out is text`)
        if (r.type === 'insert') {
          // a row added to an unordered view: at is its key
          if (backedSide) assert.strictEqual(typeof r.at, 'string', `${kind}: a key given out is text`)
          held = { ...held, [r.at]: r.value }
        } else if (r.type === 'remove') held = r.key.length === 0 ? undefined : r.key.length === 1 ? (({ [r.key[0]]: _x, ...rest }) => rest)(held) : delLeaf(held, r.key)
        else held = setLeaf(held, r.key, r.value)
      }
      log.push(J(part))
    },
    dispose: () => handle.dispose(),
  }
}

function sinkLive(kind: string, h: any, backedSide: boolean, own: { dispose(): void } | null): Live {
  const log: string[] = []
  const rows = new Map<string, unknown>()
  const s = h.sink({
    init(snap: Map<string, unknown>) {
      for (const [k, v] of snap) rows.set(k, v)
      log.push('init ' + J([...snap]))
    },
    apply(b: any) {
      for (const d of b.rows) {
        if (backedSide) assert.strictEqual(typeof d.key, 'string', `${kind}: a key given out is text`)
        if (d.op === 'remove') rows.delete(d.key)
        else rows.set(d.key, d.row)
      }
      log.push(J(b.rows))
    },
  })
  return {
    kind,
    log,
    state: () => asSet(Object.fromEntries(rows)),
    truth: () => asSet(h[value]),
    after: () => {},
    dispose: () => {
      s.dispose()
      own?.dispose()
    },
  }
}

function wireLive(kind: string, h: any, backedSide: boolean): Live {
  const log: string[] = []
  const rows = new Map<string, unknown>()
  const s = wireSink(h, (w: any) => {
    for (const r of w.records) {
      if (backedSide) assert.strictEqual(typeof r.k, 'string', `${kind}: a key given out is text`)
      if (r.t === 'add') rows.set(r.k, r.v)
      else if (r.t === 'remove' && r.path === undefined) rows.delete(r.k)
      else if (r.t === 'remove') rows.set(r.k, delLeaf(rows.get(r.k), r.path))
      else if (r.t === 'update') rows.set(r.k, setLeaf(rows.get(r.k), r.path, r.v))
    }
    log.push(J(w))
  })
  return { kind, log, state: () => asSet(Object.fromEntries(rows)), truth: () => asSet(h[value]), after: () => {}, dispose: () => s.dispose() }
}

function objLive(kind: string, h: any, target: () => unknown, set: boolean): Live {
  const log: string[] = []
  const obj: { v?: unknown } = {}
  const s = h.connect(obj, 'v')
  const canon = (v: unknown): string => (set ? asSet(v) : J(v))
  return {
    kind,
    log,
    state: () => canon(obj.v),
    truth: () => canon(target()),
    after: () => log.push(J(obj.v)),
    dispose: () => s.disconnect(),
  }
}

const objRow = (r: any): boolean => r !== null && typeof r === 'object' && !Array.isArray(r)

const KINDS: Kind[] = [
  // field aggregates: a list of fields
  { name: 'sum(price)', fields: ['price'], inTake: false, make: (X) => viewLive('sum(price)', X.sum('price'), false) },
  { name: 'max(qty)', fields: ['qty'], inTake: false, make: (X) => viewLive('max(qty)', X.max('qty'), false) },
  { name: 'length()', fields: [], inTake: false, make: (X) => viewLive('length()', X.length(), false) },
  { name: 'some(tag)', fields: ['tag'], inTake: false, make: (X) => viewLive('some(tag)', X.some('tag'), false) },
  { name: 'median(price)', fields: ['price'], inTake: false, make: (X) => viewLive('median(price)', X.median('price'), false) },
  { name: 'sum(length)', fields: ['length'], inTake: false, make: (X) => viewLive('sum(length)', X.sum('length'), false) },
  { name: 'avg(qty)', fields: ['qty'], inTake: false, make: (X) => viewLive('avg(qty)', X.avg('qty'), false) },
  { name: 'min(name)', fields: ['name'], inTake: false, make: (X) => viewLive('min(name)', X.min('name'), false) },
  {
    name: 'sum(qty) with connect',
    fields: ['qty'],
    inTake: false,
    make: (X, bs) => {
      const s = X.sum('qty')
      const recs: any[] = []
      const c = s.connect(recs)
      return recordsLive('sum(qty) connect', recs, () => s[value], { dispose: () => (c.disconnect(), s.dispose()) }, bs)
    },
  },
  // whole-row listeners: views
  { name: 'filter(fn)', fields: null, inTake: false, make: (X) => viewLive('filter(fn)', X.filter((r: any) => objRow(r) && r.qty > 2), true) },
  { name: 'map(fn)', fields: null, inTake: false, make: (X) => viewLive('map(fn)', X.map((r: any) => (objRow(r) ? r.name + r.price : typeof r)), true) },
  {
    name: 'filter with a sink',
    fields: null,
    inTake: false,
    make: (X, bs) => {
      const f = X.filter((r: any) => !objRow(r) || r.price % 2 === 0)
      return sinkLive('filter sink', f, bs, f)
    },
  },
  // whole-row listeners: effects on the source (these attach inside takes too)
  { name: 'sink', fields: null, inTake: true, make: (X, bs) => sinkLive('sink', X, bs, null) },
  {
    name: 'connect([])',
    fields: null,
    inTake: true,
    make: (X, bs) => {
      const recs: any[] = []
      const c = X.connect(recs)
      return recordsLive('connect([])', recs, () => X[value], { dispose: () => c.disconnect() }, bs)
    },
  },
  { name: 'connect(obj, prop)', fields: null, inTake: true, make: (X) => objLive('connect(obj, prop)', X, () => X[value], true) },
  {
    name: 'path(k1)',
    fields: null,
    inTake: true,
    make: (X, bs) => {
      const recs: any[] = []
      const c = X.k1.connect(recs)
      return recordsLive('path(k1)', recs, () => X.k1[value], { dispose: () => c.disconnect() }, bs)
    },
  },
  { name: 'wireSink', fields: null, inTake: true, make: (X, bs) => wireLive('wireSink', X, bs) },
]

// The writes of one take, and the model of the rows they leave.
function writes(r: Rand, model: Map<string, unknown>): Write[] {
  const out: Write[] = []
  const count = r.int(6) // 0 to 5: an empty window now and then
  for (let j = 0; j < count; j++) {
    const live = [...model.keys()]
    const objs = live.filter((k) => isObj(model.get(k)))
    const x = r.next()
    if (x < 0.3 || live.length === 0) {
      const free = KEYS.filter((k) => !model.has(k))
      if (free.length === 0) continue
      const k = r.pick(free)
      const row = newRow(r)
      model.set(k, row)
      out.push({ op: 'set', k, row })
    } else if (x < 0.45) {
      const k = r.pick(live)
      const row = newRow(r)
      model.set(k, row)
      out.push({ op: 'set', k, row })
    } else if (x < 0.75) {
      if (objs.length === 0) continue
      const k = r.pick(objs)
      const f = r.pick(['price', 'price', 'qty', 'name', 'tag'])
      const v = f === 'price' ? r.int(10) : f === 'qty' ? r.int(6) : r.pick(['p', 'q', 'x', ''])
      model.set(k, { ...(model.get(k) as object), [f]: v })
      out.push({ op: 'field', k, f, v })
    } else if (x < 0.83) {
      if (objs.length === 0) continue
      const k = r.pick(objs)
      const { tag: _t, ...rest } = model.get(k) as Record<string, unknown>
      model.set(k, rest)
      out.push({ op: 'unfield', k })
    } else {
      const k = r.pick(live)
      model.delete(k)
      out.push({ op: 'remove', k })
    }
  }
  return out
}

interface Side {
  name: 'A' | 'B' | 'P'
  X: any
  ref: RefBacking | null
  inside: { fn: (() => void) | null } | null
  lives: Map<number, Live>
  write(w: Write): void
}

function side(name: Side['name'], init: Record<string, unknown>, seed: number): Side {
  if (name === 'P') {
    const X = $(structuredClone(init))
    return {
      name,
      X,
      ref: null,
      inside: null,
      lives: new Map(),
      write(w) {
        if (w.op === 'set') X.at(w.k).set(structuredClone(w.row))
        else if (w.op === 'field') X.at(w.k).at(w.f).set(w.v)
        else if (w.op === 'unfield') X.at(w.k).at('tag').remove()
        else X.at(w.k).remove()
      },
    }
  }
  // A and B: two numberings of the same rows; half the runs give freed
  // places to new keys (B6); B tells a take's rows in number order; half
  // the runs overflow (every first, second or third take with rows tells
  // some rows as read-again items beside notices for the others, B5), with
  // places given again and without; a take made while nothing listens is
  // told in each of B7's three ways, by seed
  const ref = new RefBacking({
    rows: structuredClone(init),
    numbering: name === 'A' ? { seed: seed * 2 + 1 } : seed % 3 === 0 ? 'arrival' : { seed: seed * 2 + 2 },
    reuse: seed % 2 === 1,
    tell: name === 'B' ? 'number' : 'change',
    overflow: overflowOf(seed),
    lean: leanOf(seed),
  })
  const t = tapped(ref)
  const X = backed(t.backing, { runtime: new Runtime() })
  return {
    name,
    X,
    ref,
    inside: t.inside,
    lives: new Map(),
    write(w) {
      if (w.op === 'set') ref.set(w.k, structuredClone(w.row))
      else if (w.op === 'field') ref.write(w.k, [w.f], w.v)
      else if (w.op === 'unfield') ref.remove(w.k, ['tag'])
      else ref.remove(w.k)
    },
  }
}

// The seeded run's overflow, by seed: half the runs, with places given
// again (seed % 4 is 1) and without (2).
const overflowOf = (seed: number): number => (seed % 4 === 1 || seed % 4 === 2 ? 1 + (seed % 3) : 0)
// The seeded run's lean mode, by seed: each of the three with each overflow.
const LEAN = ['told', 'unnamed', 'silent'] as const
const leanOf = (seed: number): (typeof LEAN)[number] => LEAN[(seed >> 2) % 3]

// What the live listeners call for: off with none; else the union of
// their fields, or the whole row if one reads it.
function wantOf(active: Iterable<Kind>): Asked {
  let any = false
  let union: Set<string> | null = new Set()
  for (const k of active) {
    any = true
    if (k.fields === null) union = null
    else if (union !== null) for (const f of k.fields) union.add(f)
  }
  if (!any) return OFF
  return ON(union === null ? null : [...union].sort())
}
const sameAsked = (a: Asked, b: Asked): boolean => J(a) === J(b)

test(`C6: listeners come and go between and inside takes; two numberings agree exactly, and with a plain source (${SEEDS} seeded runs of ${TAKES} takes)`, () => {
  const tally = { again: 0, lean: 0, leanCounted: 0, listCounted: 0, listRows: 0, inTake: 0, lists: 0, wholes: 0, offs: 0, mixed: 0, leanAgain: 0, dedup: 0, twoEffects: 0, viewIn: 0, viewInLean: 0, viewInAgain: 0, viewHook: 0 }
  const leanBy = { told: 0, unnamed: 0, silent: 0 } // lean takes with rows, by B7's mode
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = new Rand(seed * 6151 + 7)
    // Views made inside takes, in the runs that do not overflow: draws of
    // their own, so that the overflowing runs, and their lean takes with
    // read-again items, stay as they were.
    const rv = overflowOf(seed) === 0 ? new Rand(seed * 7349 + 3) : null
    const init: Record<string, unknown> = {}
    for (const k of KEYS) if (r.chance(0.6)) init[k] = newRow(r)
    const model = new Map<string, unknown>(Object.entries(init))
    const sides = (['A', 'B', 'P'] as const).map((n) => side(n, init, seed))
    const [A, B, P] = sides
    const backedSides = [A, B]
    // the model of the live listeners, by id, and the listen() calls they make
    const active = new Map<number, Kind>()
    let nextId = 1
    const expected: Asked[] = []
    let last: Asked = OFF
    const note = (): void => {
      const w = wantOf(active.values())
      if (!sameAsked(w, last)) {
        expected.push(w)
        last = w
      }
    }
    const make = (id: number, kind: Kind, s: Side): void => {
      s.lives.set(id, kind.make(s.X, s.name !== 'P'))
    }
    const drop = (id: number, s: Side): void => {
      const l = s.lives.get(id) as Live
      s.lives.delete(id)
      l.dispose()
    }
    const where = (i: number): string => `seed ${seed}, take ${i}`
    // the ids that leave with id: a second field aggregate of one kind is a
    // dedup hit, the same node, so the dispose of either disposes both
    const leaving = (id: number): number[] => {
      const k = active.get(id) as Kind
      return k.fields === null ? [id] : [...active.keys()].filter((j) => active.get(j) === k)
    }
    const held = (k: Kind): number => [...active.values()].filter((x) => x === k).length

    for (let i = 1; i <= TAKES; i++) {
      // between takes: some leave (now and then all of them), some come
      // (now and then only field aggregates)
      const all = r.chance(0.15)
      for (const id of [...active.keys()]) {
        if (!active.has(id)) continue // left with a dedup hit's twin
        if (!all && !r.chance(0.25)) continue
        for (const j of leaving(id)) {
          active.delete(j)
          for (const s of sides) drop(j, s)
        }
        note()
        for (const s of backedSides) listens(s.ref as RefBacking, expected, `${where(i)}: a leave between takes, side ${s.name}`)
      }
      const comes = r.int(3)
      const fieldsOnly = r.chance(0.5)
      for (let c = 0; c < comes; c++) {
        // now and then a second of a kind held once: for a field aggregate a
        // dedup hit (no node), for an effect a second effect
        const twice = r.chance(0.2)
        const free = KINDS.filter((k) => held(k) === (twice ? 1 : 0) && (!fieldsOnly || k.fields !== null))
        if (free.length === 0) continue
        const kind = r.pick(free)
        const id = nextId++
        active.set(id, kind)
        for (const s of sides) {
          const children = s.X[node].children.length
          make(id, kind, s)
          ;(s.lives.get(id) as Live).after()
          if (twice && kind.fields !== null) assert.strictEqual(s.X[node].children.length, children, `${where(i)}: a second ${kind.name} made a node, side ${s.name}`)
        }
        if (twice) tally[kind.fields !== null ? 'dedup' : 'twoEffects']++
        note()
        for (const s of backedSides) listens(s.ref as RefBacking, expected, `${where(i)}: ${kind.name} came between takes, side ${s.name}`)
      }
      const before = last // what data asked before the take's begin
      // the take's writes, and what is done from inside it: a leave (at
      // once) and an effect attached on the source (at the commit)
      const ws = writes(r, model)
      const leave = active.size > 0 && r.chance(0.4) ? leaving(r.pick([...active.keys()])) : null
      // an effect on the source, a second of its kind now and then
      const freeIn = KINDS.filter((k) => k.inTake && held(k) < 2)
      const attach = freeIn.length > 0 && r.chance(0.4) ? r.pick(freeIn) : null
      const attachId = attach === null ? -1 : nextId++
      // the calls they make: the leave at once, the attach at the commit
      if (leave !== null) {
        for (const j of leave) active.delete(j)
        note()
      }
      // A view made from inside the take, after the leave: a listener at
      // once (a view made in a batch or a take takes it once, its first
      // state from the backing, which shows the whole take). One of a kind
      // not held, so it makes a node.
      const views = (): Kind[] => KINDS.filter((k) => !k.inTake && held(k) === 0)
      const viewIn = rv !== null && rv.chance(0.3) && views().length > 0 ? rv.pick(views()) : null
      const viewInId = viewIn === null ? -1 : nextId++
      if (viewIn !== null) {
        active.set(viewInId, viewIn)
        note()
      }
      if (attach !== null && held(attach) === 1) tally.twoEffects++ // a second of its kind
      const mid = expected.slice()
      if (attach !== null) {
        active.set(attachId, attach)
        note()
      }
      // A view made from the take's commit hook (Runtime.onCommit, as the
      // commit ends, after its attaches and effects): a listener then; made
      // after the take where the take commits nothing.
      const untilHook = expected.length // the calls made before the hook's view
      const viewHook = rv !== null && rv.chance(0.25) && views().length > 0 ? rv.pick(views()) : null
      const viewHookId = viewHook === null ? -1 : nextId++
      if (viewHook !== null) {
        active.set(viewHookId, viewHook)
        note()
      }
      const hookOn = (s: Side, armed = true): { fired: boolean; off(): void } => {
        const st = { fired: false, off: () => {} }
        if (viewHook === null || !armed) return st
        const h = (s.X[node].runtime as Runtime).onCommit(() => {
          if (st.fired) return
          st.fired = true
          make(viewHookId, viewHook, s)
          ;(s.lives.get(viewHookId) as Live).after()
        })
        st.off = () => h.dispose()
        return st
      }
      const hookOff = (s: Side, st: { fired: boolean; off(): void }): void => {
        st.off()
        if (viewHook !== null && !st.fired) {
          make(viewHookId, viewHook, s)
          ;(s.lives.get(viewHookId) as Live).after()
        }
      }
      // inTake: done from inside the take (the attach waits for its
      // commit), or after a take that told nothing (an empty window: the
      // attach is at once)
      const inside = (s: Side, inTake: boolean): void => {
        if (leave !== null) for (const j of leave) drop(j, s)
        if (viewIn !== null) {
          make(viewInId, viewIn, s)
          ;(s.lives.get(viewInId) as Live).after()
        }
        if (attach !== null) make(attachId, attach, s)
        if (s.ref !== null) listens(s.ref, inTake ? mid : expected.slice(0, untilHook), `${where(i)}: ${inTake ? 'inside the take' : 'after an empty take'}, side ${s.name}`)
      }
      const acts = leave !== null || attach !== null || viewIn !== null || viewHook !== null
      if (acts) tally.inTake++
      // A and B: the take, the actions from inside it (after its first item)
      let fired: boolean | null = null
      let kind: TakeReport['kind'] = 'none'
      for (const s of backedSides) {
        const ref = s.ref as RefBacking
        for (const w of ws) s.write(w)
        let ran = false
        ;(s.inside as { fn: (() => void) | null }).fn = () => {
          ran = true
          inside(s, true)
        }
        const sizes: number[] | null = s === A ? [] : null
        const calls = asked(ref)
        const hook = hookOn(s)
        const rep = sizes === null ? ref.take() : counted(sizes, () => ref.take())
        ;(s.inside as { fn: (() => void) | null }).fn = null
        if (fired === null) fired = ran
        assert.strictEqual(ran, fired, `${where(i)}: both sides were told from inside their takes, or neither`)
        if (!ran) inside(s, false) // an empty window: done after the take
        if (s === A && hook.fired) tally.viewHook++
        hookOff(s, hook)
        if (s === A && ran && viewIn !== null) {
          tally.viewIn++
          if (rep.kind === 'lean') tally.viewInLean++
          if (rep.kind === 'again') tally.viewInAgain++
        }
        kind = rep.kind
        if (s === A && rep.again > 0 && rep.kind === 'notices') tally.mixed++
        if (s === A && rep.again > 0 && rep.kind === 'lean') tally.leanAgain++
        // counted: a take with nothing done inside it
        if (sizes !== null && !acts) {
          if (rep.kind === 'lean') {
            assert.deepStrictEqual(sizes, [], `${where(i)}: a lean take made rows`)
            assert.strictEqual(asked(ref), calls, `${where(i)}: a lean take called the backing`)
            tally.leanCounted++
          } else if (rep.kind !== 'none' && before.on && before.fields !== null) {
            const n = (before.fields as readonly string[]).length
            assert.deepStrictEqual(sizes.filter((x) => x > n), [], `${where(i)}: a row of more fields than ${J(before.fields)} was made`)
            tally.listCounted++
            tally.listRows += sizes.length
          }
        }
      }
      assert.strictEqual(kind === 'lean', !before.on && ws.length > 0, `${where(i)}: a take is lean exactly when it began with nothing listening`)
      if (kind === 'again') tally.again++
      if (kind === 'lean') {
        tally.lean++
        leanBy[leanOf(seed)]++
      }
      // P: the same writes in one batch, the same actions inside it
      // (where A and B were told nothing, a take not told at all while
      // nothing listened (B7), the views are made after the batch, in order)
      const hookP = hookOn(P, fired === true)
      batch(() => {
        for (const w of ws) P.write(w)
        if (fired) inside(P, true)
      })
      if (!fired) inside(P, false)
      hookOff(P, hookP)
      // after the take
      for (const s of backedSides) listens(s.ref as RefBacking, expected, `${where(i)}: after the take, side ${s.name}`)
      for (const s of sides) for (const l of s.lives.values()) l.after()
      assert.deepStrictEqual([...A.lives.keys()], [...active.keys()])
      for (const s of sides) assert.deepStrictEqual([...s.lives.keys()], [...A.lives.keys()])
      for (const [id, la] of A.lives) {
        const lb = B.lives.get(id) as Live
        const lp = P.lives.get(id) as Live
        assert.deepStrictEqual(lb.log, la.log, `${where(i)}: ${la.kind}: A and B differ`)
        assert.strictEqual(lp.state(), la.state(), `${where(i)}: ${la.kind}: A and the plain source differ`)
        for (const [s, l] of [[A, la], [B, lb], [P, lp]] as const)
          assert.strictEqual(l.state(), l.truth(), `${where(i)}: ${l.kind}: side ${s.name}'s consumer holds what the view does not read`)
      }
      assert.strictEqual(J(B.X[value]), J(A.X[value]), `${where(i)}: the source reads differ, A and B`)
      assert.strictEqual(asSet(P.X[value]), asSet(A.X[value]), `${where(i)}: the source reads differ, A and P`)
    }
    for (const a of expected) {
      if (!a.on) tally.offs++
      else if (a.fields === null) tally.wholes++
      else tally.lists++
    }
  }
  // the run is not empty: each case came, many times
  assert.ok(tally.again >= SEEDS, `read-again takes with rows: ${tally.again}`)
  assert.ok(tally.lean >= SEEDS, `lean takes with rows: ${tally.lean}`)
  assert.ok(tally.leanCounted >= SEEDS / 2, `lean takes counted: ${tally.leanCounted}`)
  assert.ok(tally.listCounted >= SEEDS / 2 && tally.listRows >= SEEDS, `takes counted under a list of fields: ${tally.listCounted}, rows ${tally.listRows}`)
  assert.ok(tally.inTake >= SEEDS * 5, `takes with a leave or an attach inside: ${tally.inTake}`)
  assert.ok(tally.lists >= SEEDS && tally.wholes >= SEEDS && tally.offs >= SEEDS, `listen calls: ${J(tally)}`)
  assert.ok(tally.mixed >= 60 && tally.leanAgain >= 10, `overflowing takes, told in full and lean: ${J(tally)}`)
  assert.ok(tally.dedup >= SEEDS && tally.twoEffects >= SEEDS, `two of a kind held: ${J(tally)}`)
  assert.ok(tally.viewIn >= SEEDS * 2 && tally.viewInLean >= 5 && tally.viewInAgain >= 10 && tally.viewHook >= SEEDS, `views made inside takes: ${J(tally)}`)
  for (const m of LEAN) assert.ok(leanBy[m] >= SEEDS / 2, `lean takes with rows, told '${m}': ${J(leanBy)}`)
})
