// The backing bench (data 5): the numbers BACKING.md section 11 records,
// not judges. INFORMATIONAL: it never fails on a number. fero's slices.json
// (slice 1) asks to record them: a first read by key on a server against
// data's own read of an object row, and the cost of making a changed row
// from bytes for a listener.
//
// What it measures, at 10^3, 10^5 and 10^6 rows of fero's probe shape
// ({ name: 'user', n, tags: ['a', 'b'] }, keyed 'u' + i, as fero's
// probes/p4-perf read it), each size in a fresh Node process:
//   1. A read by key: get on a backed source over the reference backing,
//      against get on a plain source of object rows ($(object), data 4's own
//      read). ns a read.
//   2. A read by row number: the backed source's rowAt, which views and
//      change records use (a row number never leaves data, so no public verb
//      reads by number). ns a read.
//   3. A changed row made whole, and made with one field ('n'): the decoder
//      a change record calls the first time its row is read (decodeValue, or
//      decodeFields while the listeners read a list of fields), on the rows'
//      bytes as one take's buffer holds them. ns a row. The take's own
//      machinery is in item 4.
//   4. A take of 1,000 notices with sum('n') listening (rows cut to 'n'),
//      and, beside it, one while nothing listens (lean notices). ms a take.
//   5. The freeze's share of a read. The decoder freezes every object and
//      array as it makes it, and has no switch to stop. So the bench makes
//      an unfrozen twin of seam/value.ts as it runs (its three
//      `return Object.freeze(x)` become `return x`, nothing else changes)
//      and decodes the same bytes, in the same order, with both. The
//      difference is the freeze; it is given as a share of item 1's backed
//      read and of the decode.
//   6. reduce, both forms (fn, init and add, remove, init), over a plain and
//      a backed source: the first state (making the view) and one commit
//      that changes one row (STATUS: step 2 left this to step 4's bench).
//   7. [value] and each() of a filter view (7 rows in 10) over a backed
//      source against one over a plain source: the cost of giving the rows
//      in text-key order (STATUS: step 2). Beside them, each() of the backed
//      view's inner node, in row-number order with no text key (not public),
//      so the key turned into text and the sort show apart.
//
// How. Rows enter the plain source and the backing in one seeded random
// order of their keys, so a row's number says nothing of its key's text
// order (the sort of item 7 meets keys in no order). Reads go in a seeded
// random order, through the node's own get and rowAt, as fero's probe read
// (a handle's child read adds a handle). The cases of one item run in
// interleaved rounds, each round running every case once, so a slow moment
// of the box falls on all of them; a full collection (--expose-gc) runs
// before each run, and a warm-up round before the first. Each number is the
// median of its rounds (the freeze: the median of each round's difference,
// with the spread of those differences, since it is a small difference of
// two larger times). A take is timed from the Teller's begin to the return
// of its end: data's handling of the notices and its commit, not the
// reference backing's own work to make the take (a wrapper around the
// Teller adds one call a notice). Every read, take, view and fold is checked
// against what it must give, so no number is of a wrong answer; the bench
// throws only when such a check fails, never on a number.
//
// The reference backing (conformance/backing-ref.ts) is JavaScript, so these
// time data's part only, not fero's crossing into Rust. Its own part of a
// read (a Map by text key, or an array by number, and a copy of the row's
// bytes into its read buffer) is inside items 1 and 2, and is timed alone
// beside them, so data's part can be read off.
//
// Every number is provisional: it is taken on a shared cloud box (4 cores),
// under the box's lock for timed work, not on a quiet machine. STATUS.md
// records each run with its box and its commit.
//
// Run: node --experimental-strip-types --no-warnings --expose-gc perf/backing.bench.ts [rows]
//      (npm run bench:backing; with no rows it runs each size in turn)

import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'

const SIZES = [1_000, 100_000, 1_000_000]

if (process.argv[2] === undefined) {
  for (const rows of SIZES)
    execFileSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), String(rows)], { stdio: 'inherit' })
  process.exit(0)
}

const { $, backed, node, value } = await import('../api/index.ts')
const { RefBacking } = await import('../conformance/backing-ref.ts')
const { encodeValue, decodeValue, decodeFields } = await import('../seam/value.ts')
type Teller = import('../seam/backing.ts').Teller
type RowRead = import('../seam/backing.ts').RowRead
type RowNumber = import('../seam/backing.ts').RowNumber

const N = Number(process.argv[2])
if (!Number.isInteger(N) || N < 1_000) throw new Error(`backing bench: rows must be a whole number of 1,000 or more (got ${process.argv[2]})`)

declare const gc: (() => void) | undefined
const collect = typeof gc === 'function' ? gc : () => {}

function med(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}

// A seeded random order of 0 .. n-1 (xorshift, as fero's probe reads).
function order(n: number, seed: number): Uint32Array {
  const a = new Uint32Array(n)
  for (let i = 0; i < n; i++) a[i] = i
  let x = seed >>> 0 || 1
  for (let i = n - 1; i > 0; i--) {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    const j = x % (i + 1)
    const t = a[i]
    a[i] = a[j]
    a[j] = t
  }
  return a
}

function check(ok: boolean, what: string): void {
  if (!ok) throw new Error(`backing bench: ${what}`)
}

type Row = { readonly name: string; readonly n: number; readonly tags: readonly string[] }
const row0 = (n: number): Row => ({ name: 'user', n, tags: ['a', 'b'] })
const keys: string[] = new Array(N)
for (let i = 0; i < N; i++) keys[i] = 'u' + i

// ── setup: one plain source and one backed source, the same rows ─────────────

const obj: Record<string, Row> = {}
const ins = order(N, 0x5eed)
for (let j = 0; j < N; j++) obj[keys[ins[j]]] = row0(ins[j])

// The take's span, from the Teller's begin to the return of its end.
let tBegin = 0
let tSpan = NaN
function timed(t: Teller): Teller {
  return {
    begin(bytes) {
      tBegin = performance.now()
      t.begin(bytes)
    },
    notice(flags, num, ver, at, len, pat, plen) {
      t.notice(flags, num, ver, at, len, pat, plen)
    },
    again(num, pat, plen) {
      t.again(num, pat, plen)
    },
    end() {
      try {
        t.end()
      } finally {
        tSpan = performance.now() - tBegin
      }
    },
    abort(reason) {
      t.abort(reason)
    },
  }
}

const t0 = performance.now()
const ref = new RefBacking({ rows: obj }) // numbered by arrival: in the seeded order
const bind = ref.bind.bind(ref)
ref.bind = (t: Teller) => bind(timed(t))
const bsrc = backed(ref, { name: 'bench' })
const bn = bsrc[node]
const psrc = $(obj)
const pn = psrc[node]
const setupMs = performance.now() - t0

const nums: number[] = new Array(N) // row index -> its row number
for (let i = 0; i < N; i++) nums[i] = ref.numOf(keys[i])
for (const i of [0, 1, N >> 1, N - 1]) {
  const a = bn.get(keys[i]) as Row
  const b = bn.rowAt(nums[i]) as Row
  const p = pn.get(keys[i]) as Row
  check(a.n === i && a.name === 'user' && a.tags[1] === 'b' && Object.isFrozen(a) && Object.isFrozen(a.tags), `backed get(${keys[i]}) read ${JSON.stringify(a)}`)
  check(b.n === i && b !== a, `backed rowAt(${nums[i]}) read ${JSON.stringify(b)}`)
  check(p.n === i, `plain get(${keys[i]}) read ${JSON.stringify(p)}`)
}

const out: Record<string, number> = {}
const lines: string[] = []
function say(label: string, v: number, unit: string, note = ''): void {
  lines.push(`  ${label.padEnd(60)} ${v.toFixed(unit === 'ns' ? 1 : 4).padStart(11)} ${unit}${note ? '  ' + note : ''}`)
}

// ── 1, 2: reads by key and by row number ─────────────────────────────────────

const READS = Math.min(N, 200_000) // a round reads this many rows, `reps` times over
const REPS = Math.max(1, Math.floor(200_000 / READS))
const ROUNDS = 9
const readKeys: string[][] = []
const readNums: number[][] = []
for (let r = 0; r <= ROUNDS; r++) {
  const o = order(N, 0x1234 + r)
  readKeys.push(Array.from(o.subarray(0, READS), (i) => keys[i]))
  readNums.push(Array.from(o.subarray(0, READS), (i) => nums[i]))
}
let sink = 0

// Cases timed in interleaved rounds (each round runs every case once, so a
// slow moment of the box falls on all of them), after a warm-up round, with
// a full collection before each run: ns a read, each round's, by case.
function interleaved(rounds: number, cases: ((r: number) => number)[]): number[][] {
  collect()
  for (const c of cases) sink += c(rounds) // the warm-up round
  const per: number[][] = cases.map(() => [])
  for (let r = 0; r < rounds; r++)
    for (let c = 0; c < cases.length; c++) {
      collect()
      const t = performance.now()
      sink += cases[c](r)
      per[c].push(((performance.now() - t) * 1e6) / (READS * REPS))
    }
  return per
}

// the backing's own reads alone, into a slot of the class the source uses
const slot = new (bn.rr.constructor as new () => RowRead)()
{
  const [getPlain, getBacked, findRef, rowAtBacked, readRef] = interleaved(ROUNDS, [
    (r) => {
      const ks = readKeys[r]
      let s = 0
      for (let p = 0; p < REPS; p++) for (let j = 0; j < READS; j++) s += (pn.get(ks[j]) as Row).n
      return s
    },
    (r) => {
      const ks = readKeys[r]
      let s = 0
      for (let p = 0; p < REPS; p++) for (let j = 0; j < READS; j++) s += (bn.get(ks[j]) as Row).n
      return s
    },
    (r) => {
      const ks = readKeys[r]
      let s = 0
      for (let p = 0; p < REPS; p++)
        for (let j = 0; j < READS; j++) {
          slot.key = ks[j]
          if (ref.find(ks[j], slot)) s += slot.len
        }
      return s
    },
    (r) => {
      const ns = readNums[r]
      let s = 0
      for (let p = 0; p < REPS; p++) for (let j = 0; j < READS; j++) s += (bn.rowAt(ns[j]) as Row).n
      return s
    },
    (r) => {
      const ns = readNums[r]
      let s = 0
      for (let p = 0; p < REPS; p++) for (let j = 0; j < READS; j++) if (ref.read(ns[j] as RowNumber, slot)) s += slot.len
      return s
    },
  ])
  out.getPlain = med(getPlain)
  out.getBacked = med(getBacked)
  out.findRef = med(findRef)
  out.rowAtBacked = med(rowAtBacked)
  out.readRef = med(readRef)
}
say('1. read by key, plain get (object rows)', out.getPlain, 'ns')
say('1. read by key, backed get', out.getBacked, 'ns')
say("   of it, the reference backing's find alone", out.findRef, 'ns')
say('2. read by row number, backed rowAt', out.rowAtBacked, 'ns')
say("   of it, the reference backing's read alone", out.readRef, 'ns')

// ── 3, 5: a changed row made from bytes; the freeze ──────────────────────────

// The rows' bytes in one buffer, as a take that changed every row holds them.
const at = new Uint32Array(N)
const len = new Uint32Array(N)
let buf = new Uint8Array(0)
{
  const enc = Array.from({ length: N }, (_, i) => encodeValue(row0(i)))
  let total = 1
  for (const b of enc) total += b.length
  buf = new Uint8Array(total)
  let p = 1
  for (let j = 0; j < N; j++) {
    const i = ins[j]
    buf.set(enc[i], p)
    at[i] = p
    len[i] = enc[i].length
    p += enc[i].length
  }
}
const FIELDS = Object.freeze(['n'])

// The unfrozen twin: seam/value.ts with its three freezes taken out.
const valueSrc = readFileSync(new URL('../seam/value.ts', import.meta.url), 'utf8')
let thawed = 0
const twinSrc = valueSrc.replace(/return Object\.freeze\((\w+)\)/g, (_m, v: string) => {
  thawed++
  return `return ${v}`
})
check(thawed === 3, `the unfrozen twin: expected three freezes in seam/value.ts, found ${thawed} (the decoder changed: read the twin's rule again)`)
const twin = (await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(twinSrc)))) as {
  decodeValue: typeof decodeValue
}
{
  const a = decodeValue(buf, at[7], len[7]) as Row
  const b = twin.decodeValue(buf, at[7], len[7]) as Row
  const c = decodeFields(buf, at[7], len[7], FIELDS) as Row
  check(Object.isFrozen(a) && Object.isFrozen(a.tags), 'the decoder made a row that is not frozen')
  check(!Object.isFrozen(b) && !Object.isFrozen(b.tags), 'the twin made a frozen row')
  check(JSON.stringify(a) === JSON.stringify(b) && a.n === 7, 'the twin made another row')
  check(JSON.stringify(c) === '{"n":7}' && Object.isFrozen(c), `the one-field row is ${JSON.stringify(c)}`)
}
// more rounds here: the freeze is a small difference of two larger times
const MAKES = 21
const ats: Uint32Array[] = []
const lens: Uint32Array[] = []
for (let r = 0; r <= MAKES; r++) {
  const o = order(N, 0x7777 + r)
  ats.push(Uint32Array.from(o.subarray(0, READS), (i) => at[i]))
  lens.push(Uint32Array.from(o.subarray(0, READS), (i) => len[i]))
}
{
  const [whole, oneField, unfrozen] = interleaved(MAKES, [
    (r) => {
      const a = ats[r]
      const l = lens[r]
      let s = 0
      for (let p = 0; p < REPS; p++) for (let j = 0; j < READS; j++) s += (decodeValue(buf, a[j], l[j]) as Row).n
      return s
    },
    (r) => {
      const a = ats[r]
      const l = lens[r]
      let s = 0
      for (let p = 0; p < REPS; p++) for (let j = 0; j < READS; j++) s += (decodeFields(buf, a[j], l[j], FIELDS) as Row).n
      return s
    },
    (r) => {
      const a = ats[r]
      const l = lens[r]
      let s = 0
      for (let p = 0; p < REPS; p++) for (let j = 0; j < READS; j++) s += (twin.decodeValue(buf, a[j], l[j]) as Row).n
      return s
    },
  ])
  out.makeWhole = med(whole)
  out.makeOneField = med(oneField)
  out.makeUnfrozen = med(unfrozen)
  // the freeze: the median of each round's difference (adjacent runs share
  // the box's state), and the spread of those differences
  const diff = whole.map((w, r) => w - unfrozen[r])
  out.freeze = med(diff)
  out.freezeLo = Math.min(...diff)
  out.freezeHi = Math.max(...diff)
}
say('3. changed row made whole (decodeValue)', out.makeWhole, 'ns')
say("3. changed row made with one field (decodeFields ['n'])", out.makeOneField, 'ns')
say('5. the same row made by the unfrozen twin', out.makeUnfrozen, 'ns')
say(
  '5. the freeze (whole less unfrozen, median of rounds)',
  out.freeze,
  'ns',
  `rounds ${out.freezeLo.toFixed(1)} to ${out.freezeHi.toFixed(1)}; ${((100 * out.freeze) / out.getBacked).toFixed(1)} % of a backed read by key, ${((100 * out.freeze) / out.makeWhole).toFixed(1)} % of the decode`,
)

// ── 7: [value] and each() of a filter view, plain and backed ─────────────────

const keep = (r: Row): boolean => r.n % 10 < 7
const pf = psrc.filter(keep)
const bf = bsrc.filter(keep)
{
  const pv = pf[value] as Record<string, Row>
  const bv = bf[value] as Record<string, Row>
  const pk = Object.keys(pv)
  const bk = Object.keys(bv)
  check(pk.length === bk.length && pk.length > 0.69 * N && pk.length < 0.71 * N, `the filter views hold ${pk.length} and ${bk.length} rows`)
  const sorted = [...pk].sort()
  for (let j = 0; j < bk.length; j++) check(bk[j] === sorted[j], `the backed view's [value] is not in text-key order at ${j}`)
  for (const k of pk) check(bv[k] !== undefined && bv[k].n === pv[k].n, `the views differ at ${k}`)
}
// Cases timed in interleaved rounds, as above, in ms a run; a full
// collection before each round.
const SLOW_ROUNDS = N >= 1_000_000 ? 3 : N >= 100_000 ? 7 : 21
function msInterleaved(reps: number, cases: (() => number)[]): number[] {
  collect()
  for (const c of cases) sink += c() // the warm-up round
  const per: number[][] = cases.map(() => [])
  for (let r = 0; r < SLOW_ROUNDS; r++)
    for (let c = 0; c < cases.length; c++) {
      collect()
      const t = performance.now()
      for (let p = 0; p < reps; p++) sink += cases[c]()
      per[c].push((performance.now() - t) / reps)
    }
  return per.map(med)
}
const viewRows = Object.keys(pf[value] as object).length
out.viewRows = viewRows
const eachSum = (h: any) => () => {
  let s = 0
  h.each((_k: unknown, r: Row) => {
    s += r.n
  })
  return s
}
;[out.valuePlain, out.valueBacked, out.eachPlain, out.eachBacked, out.eachInner] = msInterleaved(N <= 1_000 ? 50 : 1, [
  () => Object.keys(pf[value] as object).length,
  () => Object.keys(bf[value] as object).length,
  eachSum(pf),
  eachSum(bf),
  eachSum(bf[node]),
])
say(`7. filter view [value], plain (${viewRows} rows)`, out.valuePlain, 'ms')
say('7. filter view [value], backed (text-key order)', out.valueBacked, 'ms')
say('7. filter view each(), plain', out.eachPlain, 'ms')
say('7. filter view each(), backed (text-key order)', out.eachBacked, 'ms')
say("   the backed view's inner node each() (no text key, no sort)", out.eachInner, 'ms')
pf.dispose()
bf.dispose()

// ── 4: a take of 1,000 notices ───────────────────────────────────────────────

const cur = new Float64Array(N) // each backed row's n, as written
for (let i = 0; i < N; i++) cur[i] = i
let stamp = N
let pick = order(N, 0xc0ffee)
let pickAt = 0
function change(count: number): void {
  for (let c = 0; c < count; c++) {
    if (pickAt === N) {
      pick = order(N, stamp)
      pickAt = 0
    }
    const i = pick[pickAt++]
    const v = ++stamp
    ref.write(keys[i], ['n'], v)
    cur[i] = v
  }
}
function take(kind: string, items: number): number {
  tSpan = NaN
  const rep = ref.take()
  check(rep.kind === kind && rep.items === items, `a take told ${rep.items} items as ${rep.kind}, not ${items} as ${kind}`)
  check(tSpan === tSpan, 'a take was not timed')
  return tSpan
}
function expectedSum(): number {
  let s = 0
  for (let i = 0; i < N; i++) s += cur[i]
  return s
}

const TAKES = 31
const NOTICES = 1_000
collect()
const sum = bsrc.sum('n')
check(JSON.stringify(ref.listening.fields) === '["n"]', `sum('n') asked for ${JSON.stringify(ref.listening.fields)}`)
change(NOTICES)
take('again', NOTICES) // listening came on: its first take is read again (B5)
for (let w = 0; w < 5; w++) {
  change(NOTICES)
  take('notices', NOTICES)
}
{
  const per: number[] = []
  for (let t = 0; t < TAKES; t++) {
    change(NOTICES)
    per.push(take('notices', NOTICES))
  }
  out.takeSum = med(per)
}
check(sum[value] === expectedSum(), `sum('n') is ${sum[value]}, not ${expectedSum()}`)
sum.dispose()
check(ref.listening.asked === false, 'the source still listens after its last view went')
for (let w = 0; w < 5; w++) {
  change(NOTICES)
  ref.take()
}
{
  const per: number[] = []
  for (let t = 0; t < TAKES; t++) {
    change(NOTICES)
    tSpan = NaN
    const rep = ref.take()
    check(rep.kind === 'lean' && rep.items === NOTICES, `a lean take told ${rep.items} items as ${rep.kind}`)
    per.push(tSpan)
  }
  out.takeLean = med(per)
}
say(`4. take of ${NOTICES} notices, sum('n') listening`, out.takeSum, 'ms', `${((out.takeSum * 1e6) / NOTICES).toFixed(1)} ns a notice`)
say(`4. take of ${NOTICES} notices, nothing listening (lean)`, out.takeLean, 'ms', `${((out.takeLean * 1e6) / NOTICES).toFixed(1)} ns a notice`)

// ── 6: reduce, both forms, plain and backed ──────────────────────────────────

const pcur = new Float64Array(N) // each plain row's n, as written
for (let i = 0; i < N; i++) pcur[i] = i
let ppick = order(N, 0xbeef)
let ppickAt = 0
function changePlain(): void {
  if (ppickAt === N) {
    ppick = order(N, stamp)
    ppickAt = 0
  }
  const i = ppick[ppickAt++]
  const v = ++stamp
  pn.write(keys[i], ['n'], v)
  pcur[i] = v
}
function plainSum(): number {
  let s = 0
  for (let i = 0; i < N; i++) s += pcur[i]
  return s
}
const add = (acc: number, r: Row): number => acc + r.n
const sub = (acc: number, r: Row): number => acc - r.n
const FORMS: [string, string, (h: any) => any][] = [
  ['reduce2', 'reduce(fn, init)', (h) => h.reduce(add, 0)],
  ['reduce3', 'reduce(add, remove, init)', (h) => h.reduce(add, sub, 0)],
]
for (const [k, form, make] of FORMS) {
  // The first state: the view made, timed, then checked and disposed.
  const made = (h: any, expect: () => number, side: string) => () => {
    const t = performance.now()
    const v = make(h)
    const ms = performance.now() - t
    check(v[value] === expect(), `${form} over the ${side} source made ${v[value]}, not ${expect()}`)
    v.dispose()
    return ms
  }
  {
    const cases = [made(psrc, plainSum, 'plain'), made(bsrc, expectedSum, 'backed')]
    collect()
    for (const c of cases) c() // the warm-up round
    const per: number[][] = [[], []]
    for (let r = 0; r < SLOW_ROUNDS; r++)
      for (let c = 0; c < 2; c++) {
        collect()
        per[c].push(cases[c]())
      }
    out[`${k}MakePlain`] = med(per[0])
    out[`${k}MakeBacked`] = med(per[1])
  }
  // One commit that changes one row: a write (plain), a take of one notice
  // (backed), each view alive on its own source; rounds of several commits,
  // so that a round is not too short to time.
  const commits = k === 'reduce2' ? Math.max(1, Math.floor(100_000 / N)) : 200
  const pv = make(psrc)
  const bv = make(bsrc)
  change(1)
  take('again', 1) // listening came on: its first take is read again (B5)
  for (let w = 0; w < Math.min(commits, 20); w++) {
    changePlain()
    change(1)
    take('notices', 1)
  }
  const per: number[][] = [[], []]
  for (let r = 0; r < SLOW_ROUNDS; r++) {
    collect()
    const t = performance.now()
    for (let c = 0; c < commits; c++) changePlain()
    per[0].push((performance.now() - t) / commits)
    collect()
    let ms = 0
    for (let c = 0; c < commits; c++) {
      change(1)
      ms += take('notices', 1)
    }
    per[1].push(ms / commits)
  }
  check(pv[value] === plainSum(), `${form} over the plain source is ${pv[value]}, not ${plainSum()}`)
  check(bv[value] === expectedSum(), `${form} over the backed source is ${bv[value]}, not ${expectedSum()}`)
  out[`${k}CommitPlain`] = med(per[0])
  out[`${k}CommitBacked`] = med(per[1])
  pv.dispose()
  bv.dispose()
  say(`6. ${form}, first state, plain`, out[`${k}MakePlain`], 'ms')
  say(`6. ${form}, first state, backed`, out[`${k}MakeBacked`], 'ms')
  say(`6. ${form}, a commit of one changed row, plain`, out[`${k}CommitPlain`], 'ms')
  say(`6. ${form}, a commit of one changed row, backed`, out[`${k}CommitBacked`], 'ms')
}

console.log(
  `backing bench: ${N.toLocaleString('en')} rows of fero's probe shape, Node ${process.version}, ${availableParallelism()} cores; setup ${(setupMs / 1000).toFixed(1)} s (provisional: a shared box)`,
)
for (const l of lines) console.log(l)
console.log('BENCH ' + JSON.stringify({ rows: N, ...Object.fromEntries(Object.entries(out).map(([k, v]) => [k, +v.toFixed(4)])) }))
void sink
