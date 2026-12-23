// conformance/backing-ref.test.ts — the reference backing keeps the promises
// of BACKING.md section 3 (B1 to B7) on its own, before any BackedSource
// reads it: a recording Teller checks what each take tells.

import { test } from 'node:test'
import assert from 'node:assert'
import { RefBacking, type RefBackingOpts } from './backing-ref.ts'
import type { RowNumber, RowRead, Teller } from '../seam/backing.ts'
import { BEFORE, SAME, OUT, TYPE_MASK } from '../seam/backing.ts'
import { decodeValue } from '../seam/value.ts'

interface Told {
  kind: 'notice' | 'again'
  type?: number
  flags?: number
  num: number
  ver?: number
  row?: unknown // the row after; 'none' when no bytes came
  prev?: unknown // the row before: 'absent' (no row before), 'none' (not given)
}

// Records each take, making the rows from the take's bytes while it is told.
class Recorder implements Teller {
  takes: Told[][] = []
  private bytes: Uint8Array | null = null
  private cur: Told[] | null = null
  begin(bytes: Uint8Array): void {
    assert.strictEqual(this.cur, null, 'begin inside a take')
    this.bytes = bytes
    this.cur = []
  }
  notice(flags: number, num: RowNumber, ver: number, at: number, len: number, pat: number, plen: number): void {
    const b = this.bytes as Uint8Array
    this.cur!.push({
      kind: 'notice', type: flags & TYPE_MASK, flags, num, ver,
      row: at < 0 ? 'none' : decodeValue(b, at, len),
      prev: flags & BEFORE ? (plen === 0 ? 'absent' : decodeValue(b, pat, plen)) : pat < 0 ? 'none' : 'given without bit 2',
    })
  }
  again(num: RowNumber, pat: number, plen: number): void {
    this.cur!.push({ kind: 'again', num, prev: plen === 0 ? 'absent' : decodeValue(this.bytes as Uint8Array, pat, plen) })
  }
  end(): void {
    this.takes.push(this.cur!)
    this.cur = null
    this.bytes = null
  }
  get last(): Told[] {
    return this.takes[this.takes.length - 1]
  }
}

const rr = (): RowRead => ({ num: -1 as RowNumber, key: '', ver: NaN, buf: new Uint8Array(0), at: 0, len: 0 })
const read = (b: RefBacking, key: string): unknown => {
  const out = rr()
  return b.find(key, out) ? decodeValue(out.buf, out.at, out.len) : 'no row'
}

function listening(opts: RefBackingOpts = {}): { b: RefBacking; t: Recorder } {
  const b = new RefBacking(opts)
  const t = new Recorder()
  b.bind(t)
  b.listen(true, null)
  b.take() // the switch take: nothing in the window, nothing told
  return { b, t }
}

test('ref backing B1: reads show the rows as the last take left them, never the open window', () => {
  const { b } = listening()
  b.set('a', { x: 1 })
  assert.strictEqual(read(b, 'a'), 'no row')
  assert.strictEqual(b.size(), 0)
  assert.strictEqual(b.numOf('a'), -1)
  b.take()
  assert.deepStrictEqual(read(b, 'a'), { x: 1 })
  b.write('a', ['x'], 2)
  b.set('b', 5)
  assert.deepStrictEqual(read(b, 'a'), { x: 1 })
  assert.strictEqual(read(b, 'b'), 'no row')
  b.take()
  assert.deepStrictEqual(read(b, 'a'), { x: 2 })
  assert.strictEqual(read(b, 'b'), 5)
  assert.strictEqual(b.size(), 2)
  const seen: [string, unknown, number][] = []
  const out = rr()
  b.pass(out, () => seen.push([out.key, decodeValue(out.buf, out.at, out.len), out.ver]))
  assert.deepStrictEqual(seen, [['a', { x: 2 }, 2], ['b', 5, 3]])
})

test('ref backing B1: a read reuses one buffer at a moving offset; a take during a pass throws', () => {
  const { b } = listening()
  b.set('a', 'one')
  b.set('b', 'two')
  b.take()
  const o1 = rr()
  const o2 = rr()
  b.find('a', o1)
  b.find('b', o2)
  assert.strictEqual(o1.buf, o2.buf)
  assert.notStrictEqual(o1.at, o2.at)
  assert.strictEqual(decodeValue(o1.buf, o2.at, o2.len), 'two') // a's bytes are gone: the backing reused the buffer
  assert.throws(() => b.pass(rr(), () => b.take()), /a take during a pass/)
})

// Two takes' writes, told one notice a row (the default, as fero's kernel
// tells a take since its SURFACE 5.15) and one notice a record (as it told
// one before).
const b34 = (b: RefBacking): void => {
  b.set('a', { x: 1, y: { z: 2 } })
  b.insert('n', 7)
  b.take()
  b.write('a', ['x'], 1) // the leaf is already 1: same
  b.write('a', ['w'], undefined) // undefined over an absent field: same (clause 10c)
  b.remove('a', ['q']) // a field remove that finds nothing: same
  b.set('n', 7) // an equal primitive over the whole row: same
  b.set('a', { x: 1, y: { z: 2 } }) // an equal object is a change: Object.is never finds a new object equal
  b.write('a', ['y', 'z'], 3)
  b.remove('a', ['x']) // a field remove: change type 2, the row stays (bit 5 clear)
  b.remove('n') // a whole remove: bit 5
  b.remove('ghost') // a row never there: no record
  b.remove('n') // a row no longer there: no record
  b.take()
}

test('ref backing B3/B4, one notice a row: a row\'s records fold into one notice, its last record\'s type and version, bit 2 on each', () => {
  const { b, t } = listening()
  b34(b)
  assert.deepStrictEqual(t.takes[0], [
    { kind: 'notice', type: 0, flags: BEFORE, num: 0, ver: 1, row: { x: 1, y: { z: 2 } }, prev: 'absent' },
    { kind: 'notice', type: 1, flags: 1 | BEFORE, num: 1, ver: 2, row: 7, prev: 'absent' },
  ])
  assert.deepStrictEqual(t.last, [
    // a: three records left it as it was, three changed it: no bit 3; the last, a field remove, gives type 2 and version 9
    { kind: 'notice', type: 2, flags: 2 | BEFORE, num: 0, ver: 9, row: { y: { z: 3 } }, prev: { x: 1, y: { z: 2 } } },
    // n: left as it was, then taken out: bit 5, no bytes
    { kind: 'notice', type: 2, flags: 2 | BEFORE | OUT, num: 1, ver: 10, row: 'none', prev: 7 },
  ])
  assert.strictEqual(b.nextVersion, 11)
})

test('ref backing B3/B4, a notice a record: flags, bytes and the row before follow data\'s laws', () => {
  const { b, t } = listening({ notices: 'record' })
  b34(b)
  assert.deepStrictEqual(t.takes[0], [
    { kind: 'notice', type: 0, flags: BEFORE, num: 0, ver: 1, row: { x: 1, y: { z: 2 } }, prev: 'absent' },
    { kind: 'notice', type: 1, flags: 1 | BEFORE, num: 1, ver: 2, row: 7, prev: 'absent' },
  ])
  assert.deepStrictEqual(t.last, [
    { kind: 'notice', type: 0, flags: BEFORE | SAME, num: 0, ver: 3, row: 'none', prev: { x: 1, y: { z: 2 } } },
    { kind: 'notice', type: 0, flags: SAME, num: 0, ver: 4, row: 'none', prev: 'none' },
    { kind: 'notice', type: 2, flags: 2 | SAME, num: 0, ver: 5, row: 'none', prev: 'none' },
    { kind: 'notice', type: 0, flags: BEFORE | SAME, num: 1, ver: 6, row: 'none', prev: 7 },
    { kind: 'notice', type: 0, flags: 0, num: 0, ver: 7, row: { x: 1, y: { z: 2 } }, prev: 'none' },
    { kind: 'notice', type: 0, flags: 0, num: 0, ver: 8, row: { x: 1, y: { z: 3 } }, prev: 'none' },
    { kind: 'notice', type: 2, flags: 2, num: 0, ver: 9, row: { y: { z: 3 } }, prev: 'none' },
    { kind: 'notice', type: 2, flags: 2 | OUT, num: 1, ver: 10, row: 'none', prev: 'none' },
  ])
  assert.strictEqual(b.nextVersion, 11) // the two removes of nothing took no version
})

test('ref backing: a version passed with a write is the record\'s; a same record still moves it', () => {
  const { b, t } = listening()
  b.set('a', 1, 100)
  b.take()
  b.set('a', 1, 205)
  b.take()
  assert.strictEqual(t.last[0].flags, BEFORE | SAME)
  assert.strictEqual(t.last[0].ver, 205)
  const out = rr()
  b.find('a', out)
  assert.strictEqual(out.ver, 205)
})

test('ref backing B6: a removed row keeps its number and key; the same key back reuses it', () => {
  const { b, t } = listening()
  b.set('a', 1)
  b.set('b', 2)
  b.take()
  b.remove('a')
  b.take()
  assert.strictEqual(b.numOf('a'), -1)
  assert.strictEqual(b.keyOf(0 as RowNumber), 'a')
  b.set('c', 3)
  b.set('a', 4)
  b.take()
  assert.deepStrictEqual(t.last.map((n) => [n.num, n.prev]), [[2, 'absent'], [0, 'absent']])
  assert.strictEqual(b.numOf('a'), 0)
  assert.strictEqual(b.numOf('c'), 2)
})

test('ref backing: a seeded numbering gives the same rows other numbers; a pass goes in number order', () => {
  const keys = Array.from({ length: 150 }, (_, i) => 'k' + i)
  const fill = (numbering: 'arrival' | { seed: number }): RefBacking => {
    const b = new RefBacking({ numbering })
    for (const k of keys) b.set(k, k.length)
    b.take()
    return b
  }
  const order = (b: RefBacking): string[] => {
    const out = rr()
    const ks: string[] = []
    b.pass(out, () => ks.push(out.key))
    return ks
  }
  const arrival = fill('arrival')
  const s1 = fill({ seed: 1 })
  const s2 = fill({ seed: 2 })
  assert.deepStrictEqual(order(arrival), keys)
  assert.notDeepStrictEqual(order(s1), keys)
  assert.notDeepStrictEqual(order(s1), order(s2))
  for (const b of [arrival, s1, s2]) {
    assert.deepStrictEqual([...order(b)].sort(), [...keys].sort())
    const nums = order(b).map((k) => b.numOf(k))
    assert.deepStrictEqual(nums, [...nums].sort((x, y) => x - y))
    for (const k of keys) assert.strictEqual(b.keyOf(b.numOf(k) as RowNumber), k)
  }
  assert.strictEqual(new Set(keys.map((k) => s1.numOf(k))).size, keys.length)
})

test('ref backing B4, one notice a row: a row written, taken out and made again is one notice; one made and taken out is none', () => {
  const { b, t } = listening()
  b.set('a', { v: 1 })
  b.take()
  b.write('a', ['v'], 2)
  b.remove('a')
  b.set('a', { v: 3 })
  b.set('m', 1)
  b.remove('m')
  assert.deepStrictEqual(b.take(), { kind: 'notices', items: 1, again: 0 })
  assert.deepStrictEqual(t.last.map((n) => [n.flags, n.row, n.prev]), [[BEFORE, { v: 3 }, { v: 1 }]])
  // a take whose rows were all made and taken out again tells nothing: no item, as fero's kernel gives none
  const told = t.takes.length
  b.set('m', 2)
  b.write('m', ['x'], 1)
  b.remove('m')
  assert.deepStrictEqual(b.take(), { kind: 'notices', items: 0, again: 0 })
  assert.strictEqual(t.takes.length, told)
  assert.strictEqual(read(b, 'm'), 'no row')
  // a row set back to its bytes before, by two changing records, still has bytes; only every record the same gives bit 3
  b.write('a', ['v'], 4)
  b.write('a', ['v'], 3)
  b.write('a', ['v'], 3)
  b.take()
  assert.deepStrictEqual(t.last.map((n) => [n.flags, n.row, n.prev]), [[BEFORE, { v: 3 }, { v: 3 }]])
  b.write('a', ['v'], 3)
  b.remove('a', ['w'])
  b.take()
  assert.deepStrictEqual(t.last.map((n) => [n.flags, n.ver, n.row, n.prev]), [[2 | BEFORE | SAME, b.nextVersion - 1, 'none', { v: 3 }]])
})

test('ref backing B4, a notice a record: two records on one row in a take — only the first carries the row before', () => {
  const { b, t } = listening({ notices: 'record' })
  b.set('a', { v: 1 })
  b.take()
  b.write('a', ['v'], 2)
  b.remove('a')
  b.set('a', { v: 3 })
  b.take()
  assert.deepStrictEqual(t.last.map((n) => [n.flags, n.row, n.prev]), [
    [BEFORE, { v: 2 }, { v: 1 }],
    [2 | OUT, 'none', 'none'],
    [0, { v: 3 }, 'none'],
  ])
})

test('ref backing B5/B7: lean notices while nothing listens; the take that turns listening on reads again', () => {
  const b = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
  const t = new Recorder()
  b.bind(t)
  b.set('a', { v: 10 })
  b.remove('b')
  b.take()
  assert.deepStrictEqual(t.last, [
    { kind: 'notice', type: 0, flags: 0, num: 0, ver: 3, row: 'none', prev: 'none' },
    { kind: 'notice', type: 2, flags: 2 | OUT, num: 1, ver: 4, row: 'none', prev: 'none' },
  ])
  // listen() switches at the next take; that take's window was made while
  // nothing listened, so it comes as read-again items with the rows as of
  // the take before
  b.listen(true, null)
  b.write('a', ['v'], 11)
  b.write('a', ['v'], 12)
  b.set('c', 'new')
  b.set('b', { v: 20 })
  assert.deepStrictEqual(b.listening, { asked: true, fields: null, lastTake: false })
  b.take()
  assert.deepStrictEqual(t.last, [
    { kind: 'again', num: 0, prev: { v: 10 } },
    { kind: 'again', num: 2, prev: 'absent' },
    { kind: 'again', num: 1, prev: 'absent' },
  ])
  assert.deepStrictEqual(read(b, 'a'), { v: 12 })
  // from then on, full notices
  b.write('a', ['v'], 13)
  assert.deepStrictEqual(b.take(), { kind: 'notices', items: 1, again: 0 })
  assert.deepStrictEqual(t.last[0].prev, { v: 12 })
  // and off again: lean
  b.listen(false, null)
  b.set('a', 0)
  assert.deepStrictEqual(b.take(), { kind: 'lean', items: 1, again: 0 })
  assert.deepStrictEqual(b.listens, [{ on: true, fields: null }, { on: false, fields: null }])
})

test('ref backing: a refused write stores nothing and takes no version', () => {
  const { b } = listening()
  b.set('a', { list: [1, 2] })
  b.take()
  const v = b.nextVersion
  assert.throws(() => b.write('ghost', ['x'], 1), /the row is not there/)
  assert.throws(() => b.remove('a', ['list', 0]), /sparse hole/)
  assert.throws(() => b.set('a', new Date(0)), /does not encode/)
  assert.throws(() => b.write('a', ['f'], () => 1), /does not encode/)
  assert.strictEqual(b.windowSize, 0)
  assert.strictEqual(b.nextVersion, v)
  assert.throws(() => b.bind(new Recorder()), /bind\(\) is called once/)
})

test('ref backing B7: a take made while nothing listens is told by its lean notices, by begin and end alone, or not at all', () => {
  const told: string[][] = []
  for (const lean of ['told', 'unnamed', 'silent'] as const) {
    const b = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } }, lean })
    const calls: string[] = []
    b.bind({
      begin: () => void calls.push('begin'),
      notice: (flags, num, _ver, at, len, pat, plen) => void calls.push(`notice ${flags} ${num} ${at} ${len} ${pat} ${plen}`),
      again: (num) => void calls.push(`again ${num}`),
      end: () => void calls.push('end'),
      abort: () => void calls.push('abort'),
    })
    b.set('a', { v: 10 })
    b.remove('b')
    assert.deepStrictEqual(b.take(), { kind: 'lean', items: lean === 'told' ? 2 : 0, again: 0 }, lean)
    // the rows change all the same: reads show the take
    assert.deepStrictEqual(read(b, 'a'), { v: 10 }, lean)
    assert.strictEqual(read(b, 'b'), 'no row', lean)
    assert.strictEqual(b.size(), 1, lean)
    // an empty window tells nothing, in every mode
    assert.deepStrictEqual(b.take(), { kind: 'none', items: 0, again: 0 }, lean)
    // listening: the next take is told in full (read again) in every mode
    b.listen(true, null)
    b.set('c', 3)
    assert.deepStrictEqual(b.take(), { kind: 'again', items: 1, again: 1 }, lean)
    told.push(calls)
  }
  assert.deepStrictEqual(told, [
    ['begin', 'notice 0 0 -1 0 -1 0', `notice ${2 | OUT} 1 -1 0 -1 0`, 'end', 'begin', 'again 2', 'end'],
    ['begin', 'end', 'begin', 'again 2', 'end'],
    ['begin', 'again 2', 'end'],
  ])
})

test('ref backing B5: a take whose window had listening off at any moment reads again, though data listens at both takes', () => {
  const b = new RefBacking({ rows: { a: { v: 1 }, b: { v: 2 } } })
  const t = new Recorder()
  b.bind(t)
  b.listen(true, null)
  b.set('a', { v: 10 })
  assert.strictEqual(b.take().kind, 'again') // the take that turns listening on
  b.set('a', { v: 11 })
  assert.strictEqual(b.take().kind, 'notices')
  // off and on again between two takes (a view disposed and made again)
  b.listen(false, null)
  b.set('b', { v: 20 })
  b.listen(true, ['v'])
  assert.deepStrictEqual(b.take(), { kind: 'again', items: 1, again: 1 })
  assert.deepStrictEqual(t.last, [{ kind: 'again', num: 1, prev: { v: 2 } }])
  b.set('b', { v: 21 })
  assert.strictEqual(b.take().kind, 'notices')
  // off and on again while a take is told: it counts for the next take,
  // whose window was open then
  const b2 = new RefBacking({ rows: { a: { v: 1 } } })
  const t2 = new Recorder()
  let once = false
  b2.bind({
    begin: (x) => t2.begin(x),
    notice: (...a) => {
      t2.notice(...a)
      if (once) return
      once = true
      b2.listen(false, null)
      b2.listen(true, null)
    },
    again: (...a) => t2.again(...a),
    end: () => t2.end(),
    abort: () => {},
  })
  b2.listen(true, null)
  assert.strictEqual(b2.take().kind, 'none')
  b2.set('a', { v: 2 })
  assert.strictEqual(b2.take().kind, 'notices') // listening went off and on while it was told
  b2.set('a', { v: 3 })
  assert.deepStrictEqual(b2.take(), { kind: 'again', items: 1, again: 1 })
  assert.deepStrictEqual(t2.last, [{ kind: 'again', num: 0, prev: { v: 2 } }])
  b2.set('a', { v: 4 })
  assert.strictEqual(b2.take().kind, 'notices')
})

test('ref backing B5: with overflow, every n-th take with rows tells some rows as read-again items beside notices for the others', () => {
  const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const run = (numbering: 'arrival' | { seed: number }, tell: 'change' | 'number', lean: boolean): { kinds: string[]; again: string[][]; notices: string[][] } => {
    const b = new RefBacking({ numbering, tell, overflow: 2 })
    const t = new Recorder()
    b.bind(t)
    for (const k of keys) b.set(k, { v: 0 })
    b.take() // nothing listens: unbound to data's listening, a lean take
    if (!lean) {
      b.listen(true, null)
      assert.strictEqual(b.take().kind, 'none') // the switch, empty
    }
    const kinds: string[] = []
    const again: string[][] = []
    const notices: string[][] = []
    for (let i = 1; i <= 6; i++) {
      for (const k of keys) b.write(k, ['v'], i)
      b.remove('h')
      b.set('h', { v: -i })
      const rep = b.take()
      kinds.push(`${rep.kind} ${rep.again > 0 ? 'mixed' : 'plain'}`)
      const told = t.last
      const ag = told.filter((x) => x.kind === 'again').map((x) => b.keyOf(x.num as RowNumber) as string)
      const no = told.filter((x) => x.kind === 'notice').map((x) => b.keyOf(x.num as RowNumber) as string)
      assert.strictEqual(rep.again, ag.length)
      // a row is told one way or the other, never both; once as read-again
      for (const k of ag) assert.ok(!no.includes(k), `${k} told both ways`)
      assert.strictEqual(new Set(ag).size, ag.length)
      // every row of the window is told
      assert.deepStrictEqual(new Set([...ag, ...no]), new Set(keys))
      if (!lean) {
        for (const x of told) if (x.kind === 'again') assert.deepStrictEqual(x.prev, b.keyOf(x.num as RowNumber) === 'h' ? { v: -(i - 1) } : { v: i - 1 })
        else assert.ok(x.row !== 'none' || (x.flags as number) & OUT, 'a full notice')
      } else for (const x of told) if (x.kind === 'notice') assert.strictEqual(x.row, 'none', 'a lean notice')
      again.push(ag.sort())
      notices.push([...new Set(no)].sort())
    }
    return { kinds, again, notices }
  }
  const a = run('arrival', 'change', false)
  // every second take with rows overflows (the first take with rows, made
  // before the loop, is one); the others are told as notices alone
  assert.deepStrictEqual(a.kinds, ['notices mixed', 'notices plain', 'notices mixed', 'notices plain', 'notices mixed', 'notices plain'])
  assert.ok(a.again.every((g, i) => i % 2 === 1 ? g.length === 0 : g.length > 0 && g.length < keys.length), JSON.stringify(a.again))
  assert.ok(new Set(a.again.filter((g) => g.length > 0).map((g) => g.join())).size > 1, 'other rows from one overflow to the next')
  // two numberings, telling in two orders, choose the same rows
  const b = run({ seed: 5 }, 'number', false)
  assert.deepStrictEqual(b, a)
  // while nothing listens: read-again items beside lean notices
  const l = run('arrival', 'change', true)
  assert.deepStrictEqual(l.kinds.map((k) => k.split(' ')[0]), Array(6).fill('lean'))
  assert.deepStrictEqual(l.again, a.again)
})
