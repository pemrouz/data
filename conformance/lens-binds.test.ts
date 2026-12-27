// conformance/lens-binds.test.ts — DOM bindings on a path (data 5, D2's B7;
// STATUS.md, "fero's slice 4, part 2: the lens, B7", under the owner's pick
// L10 (a), fero's V5-86): text(), bind(), an element's props and children,
// and the forms of the builders and JSX that reach them, given a lens at a
// path, read through the path's link (LensAt.follow, a reader of its row in
// the node's path index), so the binding's function runs at the mount and
// then only in a commit that changes the value at its path, by the rule a
// path link follows (B3): a write at or below it when the value there
// moved (Object.is), above it only when the value changed, beside it never.
//
// The model is D1's old walk: beside each binding, inside the scope that
// holds it, an effect on its node that walks every commit's batch for the
// binding's key and states the rule outright over the delta it finds (the
// value at the path, the one held, the write's path beside the path or
// not), with the batch's commit read again for a binding mounted inside a
// batch (clause 7). After every step, each counted binding's function has
// been given exactly the values the model gives (the same objects, frozen),
// and the DOM shows the model's value: the text, or the attribute.
//
// The seeded run: an object-born or an array-born source, a filter, a map,
// a map below the filter (cut off when the filter goes), a mirror moved
// between the source, the filter and the map, a map below the mirror, and
// a filter made in a scope(fn) that ends; writes at random paths one to
// four deep (at, beside, above and below every binding's path), removes,
// patches and inserts, batches; bindings made between commits, inside a
// batch and inside an effect, in a render() of their own or as a list row,
// ended (the mount's dispose, the row's remove) at the same moments; views
// disposed and the mirror moved at those moments too. Rows that are a
// string or a number make the writes beside a path that change its value
// (a write below such a row makes it an object, clause 10c), where the
// rule gives no run.
//
// The plants (each put in a scratch copy of the tree alone and seen red,
// STATUS.md "the lens, B7"): the binding told in every commit (a path lens
// bound as before, an effect on its whole node); told on a write beside it
// (the beside rule taken out; and told on every delta of its row); not told
// when its row is removed; not told when its row comes back.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installMockDom, type El } from '../render/mock-dom.ts'

const dom = installMockDom() // must precede any render() call

import { $, node, backed, scope, onCleanup, Runtime, render, el, text, list, bind, component, HTML, h, jsx } from '../api/index.ts'
import { runInScope } from '../kernel/scope.ts'
import { Rand, sameValue, show } from './value-kit.ts'
import { RefBacking } from './backing-ref.ts'

// ── paths, rows and writes (lens-links.test.ts' shapes) ───────────────────────

const PROBES = ['then', 'toJSON', 'constructor', '$$typeof', 'asymmetricMatch', 'nodeType', 'subscribe']
const OBJ_KEYS = ['a', 'b', 'c', '0', '1', 'k7', 'set', 'then']
const ARR_KEYS = ['0', '1', '2', '3', '4', '5']
// 'length' and '0' read a string row's own length and first character: a
// write below the string makes the row an object, and the value there moves
// with no write at, above or below it
const FIELDS = ['n', 'v', 'sub', 'x', 'tags', 'set', 'then', '0', 'length']

function rowOf(rand: Rand, depth = 0): unknown {
  const r: Record<string, unknown> = {}
  if (rand.chance(0.8)) r.n = rand.int(5)
  if (rand.chance(0.5)) r.v = rand.chance(0.5) ? rand.int(4) : rand.pick(['x', 'y'])
  if (rand.chance(0.4)) r.tags = [rand.int(3), rand.int(3)]
  if (depth < 2 && rand.chance(0.5)) r.sub = rowOf(rand, depth + 1)
  if (rand.chance(0.2)) r.x = rand.int(3)
  return r
}

function valueOf(rand: Rand): unknown {
  switch (rand.int(8)) {
    case 0:
    case 1:
    case 2:
      return rand.int(5)
    case 3:
      return rand.pick(['x', 'yz'])
    case 4:
      return rowOf(rand, 1)
    case 5:
      return rowOf(rand)
    case 6:
      return rand.pick(['ab', 'xyz', 7]) // a row (or a field) that is no object
    default:
      return rand.chance(0.5) ? null : undefined
  }
}

type Style = readonly (readonly ['p' | 'a', number, boolean])[]
interface At {
  readonly p: string[]
  readonly style: Style
}

function pathOf(rand: Rand, keys: readonly string[], max = 4): At {
  const depth = 1 + rand.int(max)
  const p = [rand.pick(keys)]
  for (let i = 1; i < depth; i++) p.push(rand.pick(FIELDS))
  const style: ['p' | 'a', number, boolean][] = []
  let i = 0
  while (i < p.length) {
    const take = 1 + rand.int(p.length - i)
    const anyProbe = p.slice(i, i + take).some((k) => PROBES.includes(k))
    style.push([anyProbe || rand.chance(0.5) ? 'a' : 'p', take, rand.chance(0.5)])
    i += take
  }
  return { p, style }
}

function lensAtPath(root: any, at: At): any {
  let l = root
  let i = 0
  for (const [mode, count, num] of at.style) {
    const ks = at.p.slice(i, i + count)
    if (mode === 'p') for (const k of ks) l = l[k]
    else l = l.at(...ks.map((k) => (num && /^\d+$/.test(k) ? Number(k) : k)))
    i += count
  }
  return l
}

type Op =
  | { readonly k: 'set'; readonly at: At; readonly v: unknown }
  | { readonly k: 'remove'; readonly at: At }
  | { readonly k: 'patch'; readonly pairs: [string, unknown][] }
  | { readonly k: 'insert'; readonly v: unknown }

function opOf(rand: Rand, keys: readonly string[], arrayBorn: boolean): Op {
  const x = rand.int(100)
  if (x < 45) return { k: 'set', at: pathOf(rand, keys), v: valueOf(rand) }
  if (x < 55) return { k: 'set', at: { p: [rand.pick(keys)], style: [['a', 1, false]] }, v: rand.chance(0.5) ? rowOf(rand) : valueOf(rand) }
  if (x < 72) return { k: 'remove', at: pathOf(rand, keys, rand.chance(0.5) ? 1 : 3) }
  if (x < 82) {
    const pairs: [string, unknown][] = []
    for (let i = 1 + rand.int(2); i > 0; i--) pairs.push([rand.pick(keys), rowOf(rand)])
    return { k: 'patch', pairs }
  }
  if (x < 88 && arrayBorn) return { k: 'insert', v: rowOf(rand) }
  // a row that is a string: a write below it later, beside a binding that
  // reads the string's own length or first character, moves that value
  if (x < 94) return { k: 'set', at: { p: [rand.pick(keys)], style: [['a', 1, false]] }, v: rand.pick(['ab', 'xyz']) }
  const k = rand.pick(keys)
  return { k: 'set', at: { p: [k, 'n'], style: [['a', 2, false]] }, v: rand.int(5) }
}

function applyOp(w: World, op: Op): void {
  try {
    switch (op.k) {
      case 'set':
        lensAtPath(w.src, op.at).set(structuredClone(op.v))
        return
      case 'remove':
        lensAtPath(w.src, op.at).remove()
        return
      case 'patch':
        w.src.patch(structuredClone(op.pairs))
        return
      case 'insert':
        w.src.insert(structuredClone(op.v))
        return
    }
  } catch {
    // a write the source refuses (an array's field removed, say) writes nothing
  }
}

function read(fn: () => unknown): unknown {
  try {
    return fn()
  } catch (e) {
    return 'throws ' + (e as Error).message
  }
}

// Frozen as every read of data freezes what it hands out (kernel handOut),
// an array's named field aside (lens-links.test.ts).
function frozenAsRead(v: unknown): boolean {
  if (v === null || typeof v !== 'object' || v instanceof Uint8Array) return true
  if (!Object.isFrozen(v)) return false
  if (Array.isArray(v)) return v.every(frozenAsRead)
  return Object.keys(v).every((k) => frozenAsRead((v as Record<string, unknown>)[k]))
}

// ── the forms a binding takes ─────────────────────────────────────────────────

// F: the text a counted function makes of a value (undefined shows as ~)
const F = (v: unknown): string => (v === undefined ? '~' : show(v))
const toText = (v: unknown): string => (v == null ? '' : String(v))
const normAttr = (v: unknown): string | null => (v == null || v === false ? null : v === true ? '' : String(v))

type Form = 'text' | 'text-bare' | 'attr' | 'attr-bare' | 'builder' | 'jsx-text' | 'jsx-attr'
const FORMS: readonly Form[] = ['text', 'text-bare', 'attr', 'attr-bare', 'builder', 'jsx-text', 'jsx-attr']
const counted = (f: Form) => f !== 'text-bare' && f !== 'attr-bare'

interface Bind {
  readonly id: number
  readonly on: string // the view it reads, by name
  readonly at: At
  readonly form: Form
  readonly row: boolean // a list row (else a render() of its own)
  readonly host: El | null
  mount: { dispose(): void } | null
  readonly calls: unknown[] // the values its function was given
  seen: number
  // the model
  held: unknown
  readonly want: unknown[]
  wantSeen: number
  shown: unknown // the value the DOM shows, by the model
  live: boolean // its scope has not ended
  started: boolean // its mount has run (a render(), or its row's write)
  made: string // when it was made, for the messages
}

// The binding's vnode: its function counts its calls (a counted form).
function vnodeOf(b: Bind, lens: unknown): unknown {
  const tag = { 'data-b': String(b.id) }
  const fmt = (v: unknown) => {
    b.calls.push(v)
    return F(v)
  }
  const afn = (v: unknown) => {
    b.calls.push(v)
    return v === undefined ? null : F(v)
  }
  switch (b.form) {
    case 'text':
      return el('i', tag, text(lens, fmt))
    case 'text-bare':
      return el('i', tag, text(lens))
    case 'attr':
      return el('i', { ...tag, title: bind(lens, afn) })
    case 'attr-bare':
      return el('i', { ...tag, title: lens })
    case 'builder':
      return HTML.i(tag, bind(lens, fmt))
    case 'jsx-text':
      return h('i', tag, bind(lens, fmt))
    case 'jsx-attr':
      return jsx('i', { ...tag, class: bind(lens, afn) })
  }
}

// What the DOM must show for the value v.
function expectOf(b: Bind, v: unknown): { text: string } | { attr: string; value: string | null } {
  switch (b.form) {
    case 'text':
    case 'builder':
    case 'jsx-text':
      return { text: F(v) }
    case 'text-bare':
      return { text: toText(v) }
    case 'attr':
      return { attr: 'title', value: v === undefined ? null : F(v) }
    case 'attr-bare':
      return { attr: 'title', value: normAttr(v) }
    case 'jsx-attr':
      return { attr: 'class', value: v === undefined ? null : F(v) }
  }
}

// ── the world ─────────────────────────────────────────────────────────────────

const big = (r: any) => r !== null && typeof r === 'object' && typeof r.n === 'number' && r.n > 1
const small = (r: any) => r !== null && typeof r === 'object' && typeof r.n === 'number' && r.n < 3
const shape = (r: any) => (r !== null && typeof r === 'object' ? { n: r.n ?? null, sub: r.sub ?? null } : { n: null, sub: null })
const shape2 = (r: any) => (r !== null && typeof r === 'object' ? { n: r.n ?? null, v: r.v ?? null, sub: r.sub ?? null } : { n: null, v: null, sub: null })

interface World {
  readonly rand: Rand
  readonly rt: Runtime
  readonly arrayBorn: boolean
  readonly keys: readonly string[]
  readonly src: any
  readonly views: Record<string, any>
  readonly gone: Set<string> // views disposed (or cut off with one)
  readonly targets: string[] // the views a mirror may move to
  scopedEnd: (() => void) | null
  readonly rows: any // the list's own source: a row a list-row binding
  readonly ul: El
  readonly tr: any // the trigger: its link runs the queue in its effect
  queue: (() => void)[]
  trN: number
  readonly binds: Bind[]
  readonly byId: Map<number, Bind>
  readonly bad: string[]
  readonly tally: Record<string, number>
}

function makeWorld(seed: number, arrayBorn: boolean): World {
  const rand = new Rand(seed)
  const rt = new Runtime()
  let init: unknown
  if (arrayBorn) {
    const a: unknown[] = []
    for (let i = 0; i < 4; i++) a.push(rand.chance(0.15) ? valueOf(rand) : rowOf(rand))
    init = a
  } else {
    const o: Record<string, unknown> = {}
    for (const k of OBJ_KEYS) if (rand.chance(0.6)) o[k] = rand.chance(0.15) ? valueOf(rand) : rowOf(rand)
    init = o
  }
  const src = $(init as any, { runtime: rt })
  const filter = src.filter(big)
  const map = src.map(shape)
  const fmap = filter.map(shape2)
  const mirror = src.mirror()
  const mmap = mirror.map(shape2)
  let scoped: any = null
  const scopedEnd = scope(() => {
    scoped = src.filter(small)
  })
  const rows = $({}, { runtime: rt })
  const ul = dom.document.createElement('host')
  const w: World = {
    rand,
    rt,
    arrayBorn,
    keys: arrayBorn ? ARR_KEYS : OBJ_KEYS,
    src,
    views: { src, filter, map, fmap, mirror, mmap, scoped },
    gone: new Set(),
    targets: ['src', 'filter', 'map'],
    scopedEnd,
    rows,
    ul,
    tr: $({ t: { n: 0 } }, { runtime: rt }),
    queue: [],
    trN: 0,
    binds: [],
    byId: new Map(),
    bad: [],
    tally: { made: 0, ended: 0, calls: 0, moves: 0, disposes: 0, steps: 0, rows: 0, inBatch: 0, inEffect: 0, beside: 0, removed: 0, back: 0 },
  }
  // the list's rows: one binding each, mounted and ended in the list's
  // effect (a row's add and remove)
  render(ul, list(rows, (r: any) => component(() => body(w, w.byId.get(r.id)!))))
  // the trigger's link: the queue runs inside its effect
  w.tr.t.n.connect(() => {
    const q = w.queue
    w.queue = []
    for (const f of q) f()
  })
  return w
}

// Inside the binding's scope (a component of its mount, or of its list row):
// the model, then the binding's vnode.
function body(w: World, b: Bind): unknown {
  const view = w.views[b.on]
  const lens = lensAtPath(view, b.at)
  const n = view[node]
  const rest = b.at.p.slice(1)
  b.held = read(() => lens.get())
  b.shown = b.held
  if (counted(b.form)) b.want.push(b.held) // the mount's call
  let sub: { dispose(): void } | null = null
  let ended = false
  const effect = {
    wantsOrder: false,
    origin: null,
    apply(batch: any) {
      for (const d of batch.rows) {
        if (String(d.key) !== b.at.p[0]) continue
        let v: any = d.op === 'remove' ? undefined : d.row
        for (const k of rest) {
          // own fields only, as every walk of a row reads
          if (v == null || !Object.hasOwn(v, k)) {
            v = undefined
            break
          }
          v = v[k]
        }
        if (Object.is(v, b.held)) continue
        const was = b.held
        b.held = v
        // beside: the write's path and the binding's part before either ends
        if (d.op === 'update') {
          const p = d.path as readonly unknown[]
          let beside = false
          for (let i = 0; i < p.length && i < rest.length; i++) if (String(p[i]) !== rest[i]) beside = true
          if (beside) {
            w.tally.beside++ // the value moved beside the path: a row that was no object
            continue
          }
        }
        if (d.op === 'remove') w.tally.removed++
        else if (d.op === 'add' && was === undefined) w.tally.back++
        b.shown = v
        if (counted(b.form)) b.want.push(v)
      }
    },
  }
  const connect = () => runInScope(null, () => n.connect(effect))
  onCleanup(() => {
    ended = true
    b.live = false
    if (sub !== null) sub.dispose()
  })
  if (!w.rt.midBatch) sub = connect()
  else
    w.rt.attachWhenSettled(() => {
      // a binding mounted inside a batch: read again at its commit
      if (ended) return
      sub = connect()
      const v = read(() => lens.get())
      if (Object.is(v, b.held)) return
      b.held = v
      b.shown = v
      if (counted(b.form)) b.want.push(v)
    })
  return vnodeOf(b, lens)
}

function makeBind(w: World, made: string): Bind | null {
  const rand = w.rand
  const live = Object.keys(w.views).filter((k) => !w.gone.has(k) || rand.chance(0.2))
  const on = rand.pick(live)
  const row = rand.chance(0.3)
  const b: Bind = {
    id: w.binds.length,
    on,
    // now and then a path that reads a string row's own length or first
    // character (see opOf)
    at: rand.chance(0.2) ? { p: [rand.pick(w.keys), rand.pick(['length', '0'])], style: [['a', 2, false]] } : pathOf(rand, w.keys),
    form: rand.pick(FORMS),
    row,
    host: row ? null : dom.document.createElement('host'),
    mount: null,
    calls: [],
    seen: 0,
    held: undefined,
    want: [],
    wantSeen: 0,
    shown: undefined,
    live: true,
    started: false,
    made,
  }
  w.binds.push(b)
  w.byId.set(b.id, b)
  w.tally.made++
  return b
}

// Mount b now: a render() of its own, or its list row (a write of the list's
// source: the row mounts in that commit's effect phase).
function mountBind(w: World, b: Bind): void {
  b.started = true
  if (b.row) {
    w.rows.at('r' + b.id).set({ id: b.id })
    w.tally.rows++
  } else b.mount = render(b.host, component(() => body(w, b)))
}

function endBind(w: World, b: Bind): void {
  if (!b.live) return
  if (b.row) w.rows.at('r' + b.id).remove()
  else b.mount!.dispose()
  w.tally.ended++
}

function moveMirror(w: World): void {
  const to = w.rand.pick(w.targets.filter((k) => !w.gone.has(k)))
  try {
    w.views.mirror.set(w.views[to])
    w.tally.moves++
  } catch (e) {
    w.bad.push(`the mirror's move to ${to} threw: ${(e as Error).message}`)
  }
}

function disposeView(w: World): void {
  const which = w.rand.pick(['filter', 'map', 'scoped', 'mmap'])
  if (w.gone.has(which)) return
  if (which === 'scoped') w.scopedEnd!()
  else w.views[which].dispose()
  w.gone.add(which)
  if (which === 'filter') w.gone.add('fmap') // cut off with it
  w.tally.disposes++
}

// One action, at a moment: now, or inside the trigger's effect (queued).
type Moment = 'now' | 'effect'

function action(w: World, moment: Moment, made: string): void {
  const rand = w.rand
  const x = rand.int(10)
  let run: () => void
  if (x < 5) {
    const b = makeBind(w, `${made}${moment === 'effect' ? ', inside an effect' : ''}`)!
    run = () => mountBind(w, b)
  } else if (x < 7) {
    const live = w.binds.filter((b) => b.live && b.started)
    if (live.length === 0) return
    const b = rand.pick(live)
    run = () => endBind(w, b)
  } else if (x < 9) run = () => moveMirror(w)
  else run = () => disposeView(w)
  if (moment === 'now') run()
  else {
    w.queue.push(run)
    w.tally.inEffect++
  }
}

function pull(w: World): void {
  w.tr.t.n.set(++w.trN) // the trigger's effect runs the queue
}

// ── the check ─────────────────────────────────────────────────────────────────

function elOf(w: World, b: Bind): El | null {
  if (b.host !== null) return b.host.children.find((c) => c.tag === 'i') ?? null
  return w.ul.children.find((c) => c.attrs['data-b'] === String(b.id)) ?? null
}

function check(w: World, at: string): void {
  for (const b of w.binds) {
    const say = (what: string) => w.bad.push(`${at}: binding ${b.id} (${b.form} on ${b.on} at ${show(b.at.p)}${b.row ? ', a list row' : ''}, made ${b.made}): ${what}`)
    const from = b.seen
    const calls = b.calls.slice(b.seen)
    const want = b.want.slice(b.wantSeen)
    b.seen = b.calls.length
    b.wantSeen = b.want.length
    w.tally.calls += calls.length
    if (counted(b.form)) {
      if (calls.length !== want.length) say(`${calls.length} calls where the rule gives ${want.length}: ${show(calls)} against ${show(want)}`)
      else
        for (let i = 0; i < calls.length; i++) {
          // the mount's call is the binding's own read, the model's another:
          // inside a batch a derived view's read is made again (clause 2b),
          // so the two are equal values, not one object
          const same = from + i === 0 ? sameValue(calls[i], want[i]) : Object.is(calls[i], want[i])
          if (!same) say(`call ${from + i} given ${show(calls[i])} where the rule gives ${show(want[i])}`)
        }
      for (const v of calls) if (!frozenAsRead(v)) say(`given ${show(v)}, not frozen`)
    }
    const e = elOf(w, b)
    if (!b.live) {
      if (e !== null && b.row) say('its row is still in the DOM after its end')
      continue
    }
    if (b.mount === null && !b.row) continue // not mounted yet (queued)
    if (e === null) {
      if (b.row && w.rows.at('r' + b.id).get() === undefined) continue // its row not added yet
      say('no element')
      continue
    }
    const x = expectOf(b, b.shown)
    if ('text' in x) {
      if (e.text !== x.text) say(`the DOM shows ${JSON.stringify(e.text)} where the model's value ${show(b.shown)} shows ${JSON.stringify(x.text)}`)
    } else {
      const got = Object.hasOwn(e.attrs, x.attr) ? e.attrs[x.attr] : null
      if (got !== x.value) say(`its ${x.attr} is ${JSON.stringify(got)} where the model's value ${show(b.shown)} gives ${JSON.stringify(x.value)}`)
    }
  }
}

function run(seed: number, arrayBorn: boolean, steps: number): World {
  const w = makeWorld(seed, arrayBorn)
  const rand = w.rand
  for (let i = 0; i < 10; i++) mountBind(w, makeBind(w, 'at the start')!)
  check(w, `seed ${seed} at the start`)
  for (let s = 0; s < steps && w.bad.length === 0; s++) {
    w.tally.steps++
    const x = rand.int(10)
    const at = `seed ${seed}${arrayBorn ? ' (array-born)' : ''} step ${s}`
    if (x < 4) applyOp(w, opOf(rand, w.keys, arrayBorn))
    else if (x < 7) {
      // a batch: writes, and now and then an action inside it (a binding
      // made or ended, the mirror moved, a view disposed) or a write of the
      // trigger, whose effect runs actions queued inside the batch's commit
      w.rt.batch(() => {
        for (let i = 2 + rand.int(4); i > 0; i--) {
          const y = rand.int(10)
          if (y < 7) applyOp(w, opOf(rand, w.keys, arrayBorn))
          else if (y < 9) {
            w.tally.inBatch++
            action(w, 'now', 'inside a batch')
          } else {
            action(w, 'effect', 'in a batch')
            pull(w)
          }
        }
      })
    } else if (x < 9) action(w, 'now', 'between commits')
    else {
      action(w, 'effect', 'between commits')
      if (rand.chance(0.5)) applyOp(w, opOf(rand, w.keys, arrayBorn))
      pull(w)
    }
    check(w, at)
  }
  return w
}

test('a DOM binding on a path runs only in a commit that changes the value there (data\'s rule), seeded: text, attributes, bind(), the builders and JSX, over writes at, beside, above and below it, batches, rows that go and come back, mirrors moved, views disposed and scopes ended', () => {
  const bad: string[] = []
  const tally: Record<string, number> = {}
  for (let seed = 1; seed <= 100 && bad.length === 0; seed++) {
    for (const arrayBorn of [false, true]) {
      const w = run(seed, arrayBorn, 80)
      bad.push(...w.bad)
      for (const k of Object.keys(w.tally)) tally[k] = (tally[k] ?? 0) + w.tally[k]
      if (bad.length > 0) break
    }
  }
  assert.deepEqual(bad.slice(0, 5), [])
  // the run reaches what it is for: about 7,000 bindings, 9,900 calls, 110
  // values moved beside a path, 1,150 removes and as many rows back
  for (const k of ['made', 'ended', 'moves', 'disposes', 'rows', 'inBatch', 'inEffect', 'beside']) assert.ok(tally[k] > 50, `${k}: ${tally[k]}`)
  for (const k of ['removed', 'back']) assert.ok(tally[k] > 500, `${k}: ${tally[k]}`)
  assert.ok(tally.calls > 5000, `calls: ${tally.calls}`)
})

// ── over a backed source ──────────────────────────────────────────────────────

// A backed source's take is one commit, each changed row a whole-row update
// made from bytes (a new object): a binding there is told exactly when a
// path link at its address is (B3's rule, which lens-links.test.ts checks
// there against the handle), given the same objects, and the DOM shows what
// the lens reads.
test('a DOM binding on a path of a backed source (and of a filter and a map over it) is told exactly when a path link at its address is, seeded over takes', () => {
  const bad: string[] = []
  const keys = ['a', 'b', 'c', 'd']
  let told = 0
  for (let seed = 1; seed <= 20 && bad.length === 0; seed++) {
    const rand = new Rand(seed)
    const rows: Record<string, unknown> = {}
    for (const k of keys) if (rand.chance(0.7)) rows[k] = rowOf(rand)
    const ref = new RefBacking({ rows, numbering: rand.chance(0.5) ? 'arrival' : { seed: seed * 3 + 1 }, reuse: rand.chance(0.5) })
    const B = backed(ref, { runtime: new Runtime() })
    const views: Record<string, any> = { B, F: B.filter(big), M: B.map(shape2) }
    const live = new Set(Object.keys(rows))
    const binds: { on: string; at: At; host: El; calls: unknown[]; link: unknown[]; mount: { dispose(): void }; ln: { disconnect(): void }; live: boolean }[] = []
    const make = () => {
      const on = rand.pick(Object.keys(views))
      const at = pathOf(rand, keys, 3)
      const lens = lensAtPath(views[on], at)
      const b = { on, at, host: dom.document.createElement('host'), calls: [] as unknown[], link: [] as unknown[], mount: null as any, ln: null as any, live: true }
      b.ln = lens.connect((v: unknown) => b.link.push(v))
      b.mount = render(b.host, el('i', null, text(lens, (v: unknown) => (b.calls.push(v), F(v)))))
      binds.push(b)
    }
    for (let i = 0; i < 6; i++) make()
    for (let s = 0; s < 30 && bad.length === 0; s++) {
      for (let i = 1 + rand.int(3); i > 0; i--) {
        const k = rand.pick(keys)
        const x = rand.int(10)
        if (x < 5 || !live.has(k)) {
          ref.set(k, rowOf(rand))
          live.add(k)
        } else if (x < 8) ref.write(k, ['n'], rand.int(5))
        else {
          ref.remove(k)
          live.delete(k)
        }
      }
      ref.take()
      if (rand.chance(0.2)) make()
      if (rand.chance(0.1)) {
        const b = rand.pick(binds.filter((b) => b.live))
        if (b !== undefined) {
          // the binding's end and its link's: neither is told after
          b.mount.dispose()
          b.ln.disconnect()
          b.live = false
        }
      }
      for (const b of binds) {
        const at = `backed seed ${seed} step ${s}, ${b.on} at ${show(b.at.p)}`
        if (b.calls.length !== b.link.length) bad.push(`${at}: ${b.calls.length} calls where the link has ${b.link.length}: ${show(b.calls)} against ${show(b.link)}`)
        else
          for (let i = 0; i < b.calls.length; i++) {
            // the mount's read and the link's first are two reads: a backed
            // row is made again at each, so they are equal values
            if (!(i === 0 ? sameValue(b.calls[i], b.link[i]) : Object.is(b.calls[i], b.link[i]))) bad.push(`${at}: call ${i} given ${show(b.calls[i])} where the link has ${show(b.link[i])}`)
          }
        if (!b.live) continue
        const e = b.host.children.find((c) => c.tag === 'i')!
        const want = F(read(() => lensAtPath(views[b.on], b.at).get()))
        if (e.text !== want) bad.push(`${at}: the DOM shows ${JSON.stringify(e.text)} where the lens reads ${JSON.stringify(want)}`)
      }
    }
    for (const b of binds) told += b.calls.length - 1
  }
  assert.deepEqual(bad.slice(0, 5), [])
  assert.ok(told > 300, `told: ${told}`)
})

// ── by hand ───────────────────────────────────────────────────────────────────

function counter(lens: unknown): { calls: unknown[]; host: El; mount: { dispose(): void } } {
  const calls: unknown[] = []
  const host = dom.document.createElement('host')
  const mount = render(host, el('i', null, text(lens, (v: unknown) => (calls.push(v), F(v)))))
  return { calls, host, mount }
}
const shown = (c: { host: El }) => c.host.children[0].text

test('by hand: the rule over one binding (at, below, above, beside, a row removed and back, a batch that ends where it began, a write clause 8 drops)', () => {
  const rt = new Runtime()
  const s = $({ a: { n: 1, m: 1, sub: { x: 1 } }, b: { n: 1 } } as any, { runtime: rt })
  const at = counter(s.a.sub)
  const n = counter(s.a.n)
  assert.deepEqual(at.calls.length, 1)
  s.a.sub.x.set(2) // below sub: a new object at sub
  assert.equal(at.calls.length, 2)
  assert.deepEqual(at.calls[1], { x: 2 })
  assert.ok(Object.isFrozen(at.calls[1]))
  assert.equal(n.calls.length, 1) // beside n
  s.a.m.set(5) // beside both
  s.b.n.set(5) // another row
  assert.equal(at.calls.length, 2)
  assert.equal(n.calls.length, 1)
  s.a.set({ n: 1, sub: { x: 2 } }) // above both: n is the same number, sub a new object
  assert.equal(n.calls.length, 1)
  assert.equal(at.calls.length, 3)
  s.a.n.set(1) // the value it holds: clause 8 sends nothing
  assert.equal(n.calls.length, 1)
  s.a.remove() // the row goes: undefined, the text empties
  assert.deepEqual(n.calls.slice(1), [undefined])
  assert.equal(shown(n), '~')
  s.a.set({ n: 4 }) // the row comes back
  assert.deepEqual(n.calls.slice(1), [undefined, 4])
  assert.equal(shown(n), '4')
  rt.batch(() => {
    s.a.n.set(9)
    s.a.n.set(4)
  })
  assert.equal(n.calls.length, 3) // a batch that ends where it began
  rt.batch(() => {
    s.a.remove()
    s.a.set({ n: 6 })
  })
  assert.deepEqual(n.calls.slice(3), [6]) // a remove and an add in one batch: one update
  // a root lens binds as before: an effect on its node, every commit
  const root = counter(s)
  s.b.n.set(7)
  assert.equal(root.calls.length, 2)
  assert.equal(n.calls.length, 4)
})

test('by hand: a path below a scalar view is refused at the mount, as get() refuses it', () => {
  const s = $({ a: { n: 1 } } as any, { runtime: new Runtime() })
  const t = s.length() as any
  const host = dom.document.createElement('host')
  assert.throws(() => render(host, text(t.x)), /^Error: data: scalar views have no children \(reading \.x\)$/)
  assert.throws(() => render(host, el('i', { title: t.x })), /scalar views have no children \(reading \.x\)/)
  assert.throws(() => t.x.get(), /scalar views have no children \(reading \.x\)/)
})

test('by hand: mounted inside a batch, a binding shows the batch so far, runs at the commit if the value moved, and stays live when that run throws', () => {
  const rt = new Runtime()
  const s = $({ a: { n: 1 } } as any, { runtime: rt })
  const calls: unknown[] = []
  let bomb = false
  const host = dom.document.createElement('host')
  assert.throws(
    () =>
      rt.batch(() => {
        s.a.n.set(2)
        render(host, el('i', null, text(s.a.n, (v: unknown) => {
          calls.push(v)
          if (bomb) throw new Error('boom')
          return F(v)
        })))
        assert.equal(host.children[0].text, '2')
        s.a.n.set(3)
        bomb = true
      }),
    (e: any) => e instanceof AggregateError && e.errors.some((x: Error) => x.message === 'boom'),
  )
  assert.deepEqual(calls, [2, 3])
  bomb = false
  s.a.n.set(4)
  assert.deepEqual(calls, [2, 3, 4])
  assert.equal(host.children[0].text, '4')
  // mounted inside a batch whose commit leaves the value as read: no run
  const c2: unknown[] = []
  const h2 = dom.document.createElement('host')
  rt.batch(() => {
    s.a.n.set(5)
    render(h2, el('i', null, text(s.a.n, (v: unknown) => (c2.push(v), F(v)))))
  })
  assert.deepEqual(c2, [5])
  s.a.n.set(6)
  assert.deepEqual(c2, [5, 6])
})

test('by hand: beside a path below a string row, the value moves with no run and the DOM keeps its text (the owner\'s)', () => {
  const s = $({ a: 'ab' } as any, { runtime: new Runtime() })
  const c = counter(s.a.length)
  assert.deepEqual(c.calls, [2])
  s.a.n.set(1) // beside: the row becomes { n: 1 } (clause 10c)
  assert.deepEqual(c.calls, [2])
  assert.equal(shown(c), '2')
  assert.equal(s.a.length.get(), undefined) // get() reads the new row
  s.a.set({ length: 5 }) // above: the value it holds (undefined) moved
  assert.deepEqual(c.calls, [2, 5])
  assert.equal(shown(c), '5')
})

test('by hand: a disposed view tells nothing more and shows its last state; a disposed source tells only what was mounted after its dispose', () => {
  const rt = new Runtime()
  const s = $({ a: { n: 2 } } as any, { runtime: rt })
  const f = s.filter((r: any) => r.n > 1)
  const c = counter(f.a.n)
  s.a.n.set(3)
  f.dispose()
  s.a.n.set(5)
  s.a.remove()
  assert.deepEqual(c.calls, [2, 3])
  assert.equal(shown(c), '3')
  assert.equal(f.a.n.get(), 3) // what get() reads there (clause 2b)
  const late = counter(f.a.n) // mounted on a disposed view: its last state, never told
  s.a.set({ n: 9 })
  assert.deepEqual(late.calls, [3])
  // a scope's end ends the view: the same
  let m: any
  const end = scope(() => {
    m = s.map((r: any) => ({ n: r.n * 10 }))
  })
  const cm = counter(m.a.n)
  s.a.n.set(4)
  end()
  s.a.n.set(8)
  assert.deepEqual(cm.calls, [90, 40])
  // a source: a binding made before its dispose goes with it (as an effect
  // on it does), one mounted after is told as on any source (data 4: a
  // disposed source still takes writes)
  const before = counter(s.a.n)
  s.dispose()
  const after = counter(s.a.n)
  s.a.n.set(7)
  assert.deepEqual(before.calls, [8])
  assert.deepEqual(after.calls, [8, 7])
  assert.equal(shown(after), '7')
})

test('by hand: the other forms (a bare lens child through h() and jsx(), a lens prop, bind() with no function) read through the path\'s link', () => {
  const s = $({ a: { n: 2, m: 1 } } as any, { runtime: new Runtime() })
  const host = dom.document.createElement('host')
  render(host, [h('i', null, s.a.n), jsx('b', { children: s.a.n, title: s.a.n }), HTML.u({ class: bind(s.a.m) }, text(s.a.m))])
  const look = () => host.children.filter((c) => c.tag !== '#text').map((c) => `${c.tag}:${c.text}:${c.attrs.title ?? c.attrs.class ?? ''}`).join(' ')
  assert.equal(look(), 'i:2: b:2:2 u:1:1')
  s.a.n.set(3)
  assert.equal(look(), 'i:3: b:3:3 u:1:1')
  s.a.remove()
  assert.equal(look(), 'i:: b:: u::')
  s.a.set({ n: 4, m: 5 })
  assert.equal(look(), 'i:4: b:4:4 u:5:5')
})
