// render — the KEYED render layer (plan §3.4, M4).
//
// What this module is:
// - a minimal ORDERED-CHILDREN element AST (el/text/rtext/list) — the ordered
//   children list kills the v2 single-static-slot trap: `el('span', null,
//   '# ', text(cur))` renders "# general", in order, because a static string
//   is just another child, not a last-wins slot on the node.
// - render(hostEl, ast) → RenderHandle: one Scope per mount; disposing the
//   handle tears every subscription/listener/row-scope down synchronously.
// - THE CENTERPIECE: the keyed list sink. A 'list' child bound to a
//   collection view maintains Map<RowKey, Element>. Per CommitBatch:
//     add    → build the row element (its own child Scope) and place it —
//              at its order position for ordered views (via the batch's
//              orderInsert), appended for unordered views
//     remove → element.remove() + dispose that row's Scope (listeners and
//              rtext subscriptions detach deterministically)
//     update → re-run ONLY the row's bindings: rowFn(newRow) is re-evaluated
//              and the row element's TEXT bindings are patched in place
//              (element identity preserved; per-binding surgical prop updates
//              come with the full builder DSL in M4.5)
//     orderMove → a REAL insertBefore of the EXISTING element — identity
//              (focus/selection/transitions) survives reorders by
//              construction; the v2 kanban/chat data-id workaround dies here.
// - mirror(view): the $(view)-swap replacement — a re-pointable view slot.
//   MirrorNode is an identity operator whose data parent can be swapped;
//   set(other) routes through a hidden control SourceNode (the between-bounds
//   pattern), so the swap is a REAL commit: one consolidated batch diffing
//   old vs new snapshot (removes, adds, updates only for keys whose row
//   reference changed) — downstream views and the DOM catch up surgically,
//   overlapping keys keep their elements.
// - raf(target): the coalescing writer — write(v) schedules ONE commit of the
//   latest value per animation frame (setTimeout(cb, 16) outside browsers);
//   flush() commits immediately and cancels the pending frame.
//
// Emission legality: MirrorNode emits per SCHEDULE.md clause 8 (≤1 delta per
// key; add only for not-live keys; no phantom updates — Object.is on the row
// reference; order script = removes at descending pre indices, then moves
// against the survivor array, then inserts at ascending final indices). Its
// tests wrap it in conform().
//
// M4.5 slice added for the crossfilter-v3 example (the first M5 migration):
// - SVG NAMESPACE: `el('svg', …)` switches to createElementNS and children
//   inherit the namespace (browser semantics), so charts are first-class.
// - REACTIVE PROPS: `bind(view, fn?)` as a prop value creates a per-binding
//   surgical attribute subscription — recompute on the view's commit, string-
//   normalized equality cutoff, setAttribute/removeAttribute only on real
//   change. A bare handle/node prop value auto-binds (fn = identity).
// - `text(view, fn?)` — rtext gained the optional format fn.
// - data 5, D2's B7 (the owner's pick L10 (a)): a binding given a lens at a
//   path (text(), bind(), a prop, a child, through the builders and JSX)
//   recomputes in a commit that changes the value at its path, not in each
//   commit of its view: it reads through the path's link (LensAt.follow, a
//   reader of its row in the node's path index), by the rule a path link
//   follows (a write at or below it when the value moved, above it when the
//   value changed, beside it never). A root lens, a node or a handle still
//   recomputes on each commit of its view.
// - STRUCTURAL ROW REBUILD: patchRow now reports whether the row's shape
//   matched; on mismatch (child count / tag / kind changed — e.g. a group
//   bucket gaining a member) the list sink rebuilds that row in place (same
//   list position, old row scope disposed, fresh element). Shape-stable rows
//   keep element identity exactly as before.
//
// M4.5b component layer (the last M4.5b slice — component scopes):
// - COMPONENTS: `component(fn, props)` — a 'component' VNode. The fn is
//   invoked ONCE, at MOUNT, under its own child Scope (owned by the enclosing
//   scope — a row's component dies with the row, a mount's with the mount).
//   onCleanup() / node creation / raf() inside the fn land on that scope; the
//   output is normalized with the full child vocabulary (arrays flatten, null
//   renders nothing, a handle is reactive text). The JSX layer routes
//   function tags here, so `<MyComp/>` defers to mount.
// - ERROR BOUNDARIES: `boundary(child, fallback)` — a slot owning its
//   subtree's scope. Mount-phase errors (a component fn / binding read
//   throwing during materialization) are caught synchronously; EFFECT-phase
//   errors (a binding or row fn throwing inside a subscription callback)
//   route to the nearest enclosing boundary via ctx.boundary, and the swap is
//   deferred ONE MICROTASK — disposing/connecting subscriptions mid-effect-
//   iteration would splice the very effects array the kernel is walking.
//   fallback(err, reset) materializes with ctx.boundary = the OUTER boundary,
//   so a broken fallback escalates outward instead of looping. With no
//   boundary the kernel contract is unchanged (effect errors collect into the
//   commit's AggregateError); bindings only take the guarded closure when a
//   boundary encloses them — zero cost otherwise.
// - Row fns are deliberately NOT a scope: the list sink re-runs them on row
//   updates (re-run-to-patch), so lifecycle registrations would accumulate.
//   They run under runInScope(null, …), so onCleanup() in a bare row fn
//   throws deterministically — wrap row content in a component instead.
//
// Deliberately still NOT here: SSR targets. The AST shape is extensible (each
// kind is a tagged record) so that lands as new kinds, not a rewrite.

import type {
  CommitBatch, OrderDelta, OriginToken, RowDelta, RowKey,
} from '../contract/delta.ts'
import { DataNode, SourceNode, backedOf, lensAt, reheight, reup } from '../kernel/node.ts'
import type { LensAt, SubscriptionHandle } from '../kernel/node.ts'
import type { Runtime } from '../kernel/runtime.ts'
import { Scope, currentScope, runInScope } from '../kernel/scope.ts'
import { eachOut, outward, type Outward } from '../kernel/textkeys.ts'
import { joinPair } from '../kernel/pairkey.ts'
// Benign module cycle: builders.ts imports el/text from here — both sides
// only use the other's exports at CALL time (function declarations, hoisted).
import { normChildren } from './builders.ts'

// The versioned handle symbols (Symbol.for — shared with api/index.ts without
// importing it, so the render layer stays kernel-only and layering is clean).
const NODE = Symbol.for('data.v4.node')
const VALUE = Symbol.for('data.v4.value')

// ── the AST ──────────────────────────────────────────────────────────────────

export interface ElNode {
  readonly kind: 'el'
  readonly tag: string
  readonly props: Readonly<Record<string, unknown>> | null
  readonly children: readonly VNode[]
}
export interface TextNode {
  readonly kind: 'text'
  readonly s: string
}
export interface RTextNode {
  readonly kind: 'rtext'
  readonly view: unknown // scalar view (DataNode with value()) or a handle
  readonly fn: ((v: any) => unknown) | null // optional format fn over the read
}
export interface ListNode {
  readonly kind: 'list'
  readonly view: unknown // collection view: DataNode or handle
  readonly rowFn: (row: any, key: RowKey, partition?: string) => VNode // (partition: over rows in two levels)
}
export interface ComponentNode {
  readonly kind: 'component'
  readonly fn: (props: any) => unknown // invoked ONCE at mount, under an owner Scope
  readonly props: Readonly<Record<string, unknown>>
}
export interface BoundaryNode {
  readonly kind: 'boundary'
  readonly child: unknown // VNode | VNode[] — normalized (normChildren) at mount
  readonly fallback: (err: unknown, reset: () => void) => unknown
}
export type VNode = ElNode | TextNode | RTextNode | ListNode | ComponentNode | BoundaryNode

// A reactive PROP value: `el('path', { d: bind(view, fn) })` — subscribes to
// the view, recomputes fn(read()) per commit, writes the attribute only when
// the normalized string actually changed. A bare handle prop value auto-binds.
export interface BindProp {
  readonly kind: 'bind'
  readonly view: unknown
  readonly fn: ((v: any) => unknown) | null
}
export function bind(view: unknown, fn?: (v: any) => unknown): BindProp {
  return { kind: 'bind', view, fn: fn ?? null }
}

export type Child = VNode | string | number | boolean | null | undefined

export function el(
  tag: string,
  props?: Record<string, unknown> | null,
  ...children: Child[]
): ElNode {
  const kids: VNode[] = []
  for (const c of children) {
    if (c == null || c === false || c === true) continue
    if (typeof c === 'string' || typeof c === 'number') kids.push({ kind: 'text', s: String(c) })
    else kids.push(c)
  }
  return { kind: 'el', tag, props: props ?? null, children: kids }
}

export function text(view: unknown, fn?: (v: any) => unknown): RTextNode {
  return { kind: 'rtext', view, fn: fn ?? null }
}

export function list(view: unknown, rowFn: (row: any, key: RowKey, partition?: string) => VNode): ListNode {
  return { kind: 'list', view, rowFn }
}

// A component: fn is deferred to MOUNT and invoked once under its own child
// Scope — the home for onCleanup(), transient views, and raf() writers whose
// lifetime is "this piece of UI". The JSX layer routes function tags here.
export function component(
  fn: (props: any) => unknown,
  props?: Record<string, unknown> | null,
): ComponentNode {
  if (lensAt(fn) !== null || typeof fn !== 'function')
    throw new Error('data/render: component(fn, props?) expects a function — got ' + (lensAt(fn) !== null ? 'a lens' : typeof fn))
  return { kind: 'component', fn, props: props ?? {} }
}

// An error boundary: child mounts under a scope this slot owns; an error from
// the subtree (mount-phase or effect-phase) tears it down and mounts
// fallback(err, reset) in its place. reset() re-mounts the try child.
export function boundary(
  child: unknown,
  fallback: (err: unknown, reset: () => void) => unknown,
): BoundaryNode {
  if (lensAt(fallback) !== null || typeof fallback !== 'function')
    throw new Error(
      'data/render: boundary(child, fallback) expects a fallback FUNCTION (err, reset) => vnode',
    )
  return { kind: 'boundary', child, fallback }
}

// ── view unwrapping ──────────────────────────────────────────────────────────

// A lens (api/lens.ts, data 5's D2) is a function: each check below asks
// lensAt() first, before anything takes a function for the user's (a
// listener, a raf() commit). Its node is its root's, as a child handle's
// is: a binding subscribes the owning node and reads at the lens's path.
function nodeOf(view: any): DataNode<any> {
  if (view instanceof DataNode) return view
  const lens = lensAt(view)
  if (lens !== null) return lens.node
  const n = view?.[NODE]
  if (n instanceof DataNode) return n
  throw new Error('data/render: expected a view — a DataNode or a lens')
}

// A read thunk for text bindings: scalar nodes read value(); handles read
// [value] (works for child-path handles too — the subscription is on the
// owning node, and the string-equality cut-off below suppresses no-op writes).
function readerOf(view: any): () => unknown {
  if (view instanceof DataNode) {
    if (view.kind === 'scalar') return () => (view as any).value()
    throw new Error(
      'data/render: text() over a raw collection node — pass a scalar view (sum/avg/…/to) or a lens',
    )
  }
  // a lens reads as its get() does (the handle's [value] at the same path)
  const lens = lensAt(view)
  if (lens !== null) return () => lens.read()
  if (view != null && view[NODE] instanceof DataNode) return () => view[VALUE]
  throw new Error('data/render: text() expects a scalar view or a lens')
}

function toText(v: unknown): string {
  return v == null ? '' : String(v)
}

// ── reactive attribute binding ───────────────────────────────────────────────

const SVG_NS = 'http://www.w3.org/2000/svg'

function isBindProp(x: unknown): x is BindProp {
  return x !== null && typeof x === 'object' && (x as any).kind === 'bind' && 'view' in (x as any)
}

function isView(x: unknown): boolean {
  if (x instanceof DataNode) return true
  if (lensAt(x) !== null) return true
  return x !== null && typeof x === 'object' && (x as any)[NODE] instanceof DataNode
}

// Attribute value normalization: null/undefined/false remove the attribute,
// true sets the empty attribute, everything else stringifies.
function normAttr(v: unknown): string | null {
  return v == null || v === false ? null : v === true ? '' : String(v)
}

// LIVE form props: for these, the DOM attribute is only the DEFAULT — once a
// user has interacted, the browser reads the PROPERTY (a checkbox that was
// clicked ignores setAttribute('checked')). When the element carries the
// property, write it directly; the attribute path remains for everything
// else (and for the test mock, whose El has no form properties).
function setProp(dom: any, name: string, v: unknown): boolean {
  if ((name === 'checked' || name === 'value') && name in dom) {
    if (name === 'checked') dom.checked = v === true || v === ''
    else dom.value = v == null ? '' : String(v)
    return true
  }
  return false
}

function applyAttr(dom: any, name: string, next: string | null): void {
  if (setProp(dom, name, next)) return
  if (next === null) dom.removeAttribute(name)
  else dom.setAttribute(name, next)
}

function bindAttr(
  dom: any,
  name: string,
  view: unknown,
  fn: ((v: any) => unknown) | null,
  scope: Scope,
  boundary: BoundarySlot | null,
): void {
  const lens = lensAt(view)
  if (lens !== null && lens.path.length > 0) return bindAttrAt(dom, name, lens, fn, scope, boundary)
  const read = readerOf(view)
  const compute = () => normAttr(fn === null ? read() : fn(read()))
  let last = compute()
  if (last !== null || name === 'checked' || name === 'value') applyAttr(dom, name, last)
  const run = () => {
    const next = compute()
    if (next === last) return // normalized-string cutoff — no redundant DOM writes
    last = next
    applyAttr(dom, name, next)
  }
  const sub = nodeOf(view).connect({
    wantsOrder: false,
    origin: null,
    // Guarded closure ONLY under a boundary — the no-boundary path is the
    // plain closure, zero added cost.
    apply: boundary === null ? run : () => guarded(run, boundary),
  })
  scope.add(sub)
}

// A binding on a lens at a path (data 5, D2's B7): read through the path's
// link (LensAt.follow, a reader of its row in the node's path index), so fn
// runs at the mount and then only in a commit that changes the value at the
// path, by the rule a path link follows (a write at or below it when the
// value moved, above it when the value changed, beside it never). A binding
// on a root lens, a node or a handle stays an effect on its node, read
// again in each of its commits (bindAttr, materialize's rtext).
function bindAttrAt(
  dom: any,
  name: string,
  lens: LensAt,
  fn: ((v: any) => unknown) | null,
  scope: Scope,
  boundary: BoundarySlot | null,
): void {
  const first = lens.read()
  let last = normAttr(fn === null ? first : fn(first))
  if (last !== null || name === 'checked' || name === 'value') applyAttr(dom, name, last)
  const run = (v: unknown): void => {
    const next = normAttr(fn === null ? v : fn(v))
    if (next === last) return // normalized-string cutoff — no redundant DOM writes
    last = next
    applyAttr(dom, name, next)
  }
  scope.add(lens.follow(first, boundary === null ? run : (v) => guardedAt(run, v, boundary)))
}

function textAt(v: RTextNode, lens: LensAt, ctx: Ctx): Mounted {
  const fmt = v.fn
  const first = lens.read()
  const tn = ctx.doc.createTextNode(toText(fmt === null ? first : fmt(first)))
  const run = (x: unknown): void => {
    const s = toText(fmt === null ? x : fmt(x))
    if (s !== tn.textContent) tn.textContent = s
  }
  const b = ctx.boundary
  ctx.scope.add(lens.follow(first, b === null ? run : (x) => guardedAt(run, x, b)))
  return { vnode: v, dom: tn, children: null }
}

// Effect-phase error routing: run fn; a throw goes to the boundary instead of
// escaping into the kernel's commit-error collection.
function guarded(fn: () => void, boundary: BoundarySlot): void {
  try {
    fn()
  } catch (e) {
    boundary.handle(e)
  }
}

function guardedAt(fn: (v: unknown) => void, v: unknown, boundary: BoundarySlot): void {
  try {
    fn(v)
  } catch (e) {
    boundary.handle(e)
  }
}

// ── materialization ──────────────────────────────────────────────────────────

interface Ctx {
  readonly doc: any
  readonly scope: Scope
  readonly ns: string | null // element namespace — children inherit (SVG)
  readonly boundary: BoundarySlot | null // nearest enclosing error boundary
}

interface Mounted {
  vnode: VNode
  dom: any
  children: Mounted[] | null
}

function materialize(v: VNode, ctx: Ctx): Mounted {
  switch (v.kind) {
    case 'text':
      return { vnode: v, dom: ctx.doc.createTextNode(v.s), children: null }
    case 'rtext': {
      const lens = lensAt(v.view)
      if (lens !== null && lens.path.length > 0) return textAt(v, lens, ctx)
      const n = nodeOf(v.view)
      const raw = readerOf(v.view)
      const fmt = v.fn
      const read = fmt === null ? raw : () => fmt(raw())
      const tn = ctx.doc.createTextNode(toText(read()))
      const run = () => {
        const s = toText(read())
        if (s !== tn.textContent) tn.textContent = s
      }
      const b = ctx.boundary
      const sub = n.connect({
        wantsOrder: false,
        origin: null,
        apply: b === null ? run : () => guarded(run, b),
      })
      ctx.scope.add(sub) // idempotent if the ambient scope already caught it
      return { vnode: v, dom: tn, children: null }
    }
    case 'el': {
      // Namespace: <svg> switches to the SVG namespace; children inherit.
      const ns = v.tag === 'svg' ? SVG_NS : ctx.ns
      const dom = ns === null ? ctx.doc.createElement(v.tag) : ctx.doc.createElementNS(ns, v.tag)
      const kidCtx =
        ns === ctx.ns ? ctx : { doc: ctx.doc, scope: ctx.scope, ns, boundary: ctx.boundary }
      if (v.props !== null) {
        for (const k of Object.keys(v.props)) {
          const pv = v.props[k]
          if (isView(pv)) {
            // checked BEFORE the listener check, since a lens is a function
            // (an on… key given a lens or a handle binds the attribute), and
            // BEFORE isBindProp: probing .kind on a handle would route
            // through its proxy (a scalar handle throws on child reads)
            bindAttr(dom, k, pv, null, ctx.scope, ctx.boundary)
          } else if (k.startsWith('on') && typeof pv === 'function') {
            const evt = k.slice(2).toLowerCase()
            dom.addEventListener(evt, pv)
            ctx.scope.onDispose(() => dom.removeEventListener(evt, pv))
          } else if (isBindProp(pv)) {
            bindAttr(dom, k, pv.view, pv.fn, ctx.scope, ctx.boundary)
          } else if (pv != null && pv !== false) {
            dom.setAttribute(k, pv === true ? '' : String(pv))
          }
        }
      }
      const kids: Mounted[] = []
      for (const c of v.children) kids.push(mountChild(dom, c, kidCtx))
      return { vnode: v, dom, children: kids }
    }
    case 'list':
    case 'component':
    case 'boundary':
      // handled by mountChild (the 'el' child loop and render() at the root)
      throw new Error('data/render: internal — ' + v.kind + ' must be mounted by its host')
  }
}

// Mount one child VNode into host. Lists, components, and boundaries own
// their placement (host-mounted); everything else materializes then appends.
function mountChild(host: any, c: VNode, ctx: Ctx): Mounted {
  if (c.kind === 'list') {
    const binding = new ListBinding(host, c, ctx)
    ctx.scope.add(binding)
    return { vnode: c, dom: binding.anchor, children: null }
  }
  if (c.kind === 'component') return mountComponent(host, c, ctx)
  if (c.kind === 'boundary') {
    const slot = new BoundarySlot(host, c, ctx)
    ctx.scope.add(slot)
    return { vnode: c, dom: slot.anchor, children: null }
  }
  const m = materialize(c, ctx)
  host.appendChild(m.dom)
  return m
}

// Invoke the component fn ONCE under its own child Scope (owned by the outer
// scope, so it disposes with its surroundings — row removal, boundary swap,
// render-handle dispose). The output is normalized with the full child
// vocabulary and mounted in place; a multi-root return (an array) expands.
// Exception-safe: a throw (from the fn or a later sibling's mount) disposes
// the component scope and removes the roots already placed in the host —
// otherwise an enclosing boundary's swap would leave ghost DOM and live
// subscriptions it cannot reach.
function mountComponent(host: any, c: ComponentNode, ctx: Ctx): Mounted {
  const compScope = new Scope(ctx.scope)
  const kids: Mounted[] = []
  try {
    const out = runInScope(compScope, () => c.fn(c.props))
    const kidCtx: Ctx = { doc: ctx.doc, scope: compScope, ns: ctx.ns, boundary: ctx.boundary }
    for (const k of normChildren([out])) kids.push(mountChild(host, k, kidCtx))
  } catch (e) {
    ctx.scope.delete(compScope)
    compScope.dispose()
    const doms: any[] = []
    for (const m of kids) collectDoms(m, doms)
    for (const d of doms) d.remove()
    throw e
  }
  return { vnode: c, dom: null, children: kids }
}

// Top-level DOM nodes of a mounted subtree (a component Mounted has dom null
// and expands through its children).
function collectDoms(m: Mounted, out: any[]): void {
  if (m.dom !== null) {
    out.push(m.dom)
    return
  }
  if (m.children !== null) for (const k of m.children) collectDoms(k, out)
}

// Row-update patching: re-run the row's TEXT bindings and STATIC props
// against the fresh rowFn output — a rowFn computing `class` from row data
// ("todo completed") patches surgically on update. rtext, nested lists, and
// bind()/handle props are self-updating (their own subscriptions) and are
// left untouched; listeners are bound ONCE at build (so a handler must read
// current row state through the source — `items.get(key)[value]` — not its
// captured row snapshot). Returns whether the shapes matched; a structural
// mismatch (kind / tag / child count changed — a rowFn whose SHAPE depends
// on the row) reports false and the list sink REBUILDS that row in place.
function staticProp(x: unknown): boolean {
  return !isView(x) && typeof x !== 'function' && !isBindProp(x)
}

function patchProps(
  dom: any,
  prev: Readonly<Record<string, unknown>> | null,
  next: Readonly<Record<string, unknown>> | null,
): void {
  if (prev === next) return
  if (next !== null) {
    for (const k of Object.keys(next)) {
      if (k.startsWith('on')) continue
      const nv = next[k]
      if (!staticProp(nv)) continue
      const pv = prev !== null && k in prev ? prev[k] : undefined
      if (pv !== undefined && !staticProp(pv)) continue // was reactive: self-updating, leave it
      const na = normAttr(nv)
      if (normAttr(pv) !== na) applyAttr(dom, k, na)
    }
  }
  if (prev !== null) {
    for (const k of Object.keys(prev)) {
      if (k.startsWith('on') || !staticProp(prev[k])) continue
      if (next === null || !(k in next)) applyAttr(dom, k, null) // prop dropped
    }
  }
}

function patchRow(m: Mounted, v: VNode): boolean {
  if (m.vnode.kind !== v.kind) return false
  if (v.kind === 'text') {
    if ((m.vnode as TextNode).s !== v.s) m.dom.textContent = v.s
    m.vnode = v
    return true
  }
  if (v.kind === 'el') {
    const prev = m.vnode as ElNode
    if (prev.tag !== v.tag) return false
    const next = v.children
    if (m.children === null || m.children.length !== next.length) return false
    patchProps(m.dom, prev.props, v.props)
    for (let i = 0; i < next.length; i++) {
      if (!patchRow(m.children[i], next[i])) return false
    }
    m.vnode = v
    return true
  }
  if (v.kind === 'component') {
    // Identical fn + STRUCTURALLY-equal props → the mounted instance stands
    // (its bindings self-update). Anything else is a structural mismatch: a
    // fresh invocation under a fresh scope (row rebuild) is the correct
    // lifecycle, not a patch. Structural (not reference) equality matters
    // because a rowFn re-mints its records every update — a component whose
    // INPUTS didn't change must not rebuild the row (`<Chip>static</Chip>`
    // survives; `<Chip>{row.t}</Chip>` rebuilds only when row.t moved). A
    // component whose props embed the row (fresh reference per update) still
    // rebuilds — the fn consumed that row. Hot rows that must patch
    // surgically stay on plain elements + bindings.
    const prev = m.vnode as ComponentNode
    return prev.fn === v.fn && propsEq(prev.props, v.props)
  }
  if (v.kind === 'boundary') {
    // Same structural rule; the fallback compares by REFERENCE — hoist it
    // out of the rowFn (a fresh closure per update would rebuild the row and
    // silently reset a displayed fallback to the try child).
    const prev = m.vnode as BoundaryNode
    return prev.fallback === v.fallback && vnodeEq(prev.child, v.child)
  }
  return true // rtext / list: self-updating
}

// Structural VNode-record equality for the component/boundary patch decision.
// Records compare by shape; functions and views/handles must be REFERENCE-
// equal (a fresh closure means fresh inputs). Handles are identity-only and
// probed via the NODE symbol FIRST — reading .kind on a handle proxy would
// route through its child-path dispatch. A lens keeps nothing, so two reads
// of one address are two lenses (d.k !== d.k): lenses compare by their node
// and path (sameView), checked before the function test.
function sameView(a: unknown, b: unknown): boolean {
  if (a === b) return true
  const la = lensAt(a)
  if (la === null) return false
  const lb = lensAt(b)
  if (lb === null || la.node !== lb.node || la.path.length !== lb.path.length) return false
  for (let i = 0; i < la.path.length; i++) if (la.path[i] !== lb.path[i]) return false
  return true
}

function vnodeEq(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (lensAt(a) !== null || lensAt(b) !== null) return sameView(a, b)
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!vnodeEq(a[i], b[i])) return false
    return true
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (a instanceof DataNode || b instanceof DataNode) return false // identity checked above
  if ((a as any)[NODE] instanceof DataNode || (b as any)[NODE] instanceof DataNode) return false
  const ka = (a as any).kind
  if (ka !== (b as any).kind) return false
  switch (ka) {
    case 'text':
      return (a as TextNode).s === (b as TextNode).s
    case 'el': {
      const ea = a as ElNode
      const eb = b as ElNode
      return ea.tag === eb.tag && propsEq(ea.props, eb.props) && vnodeEq(ea.children, eb.children)
    }
    case 'rtext':
      return sameView((a as RTextNode).view, (b as RTextNode).view) && (a as RTextNode).fn === (b as RTextNode).fn
    case 'bind':
      return sameView((a as BindProp).view, (b as BindProp).view) && (a as BindProp).fn === (b as BindProp).fn
    case 'list':
      return sameView((a as ListNode).view, (b as ListNode).view) && (a as ListNode).rowFn === (b as ListNode).rowFn
    case 'component':
      return (a as ComponentNode).fn === (b as ComponentNode).fn && propsEq((a as ComponentNode).props, (b as ComponentNode).props)
    case 'boundary':
      return (a as BoundaryNode).fallback === (b as BoundaryNode).fallback && vnodeEq((a as BoundaryNode).child, (b as BoundaryNode).child)
  }
  return false // plain objects (e.g. a row passed as a prop): identity only
}

function propsEq(
  a: Readonly<Record<string, unknown>> | null,
  b: Readonly<Record<string, unknown>> | null,
): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  for (const k of ka) {
    if (!(k in b)) return false
    if (!vnodeEq(a[k], b[k])) return false // covers children arrays + nested records
  }
  return true
}

// ── error boundary slot ──────────────────────────────────────────────────────
// Owns the current subtree's Scope + top-level DOM nodes; anchored so a swap
// lands at the boundary's position even with later siblings. handle()/reset()
// defer the swap one microtask (see the module header for why); the initial
// mount catches synchronously (its partials' subscriptions were created in
// this same tick — disposing them only trims effects-array tails, never an
// entry a mid-flight effect iteration has yet to reach).

// A host facade redirecting appendChild to insertBefore(anchor): swap-time
// content (and any descendant list/boundary anchors) lands BEFORE the
// boundary anchor rather than at the end of the host.
function hostBefore(host: any, anchor: any): any {
  return {
    appendChild: (n: any) => host.insertBefore(n, anchor),
    insertBefore: (n: any, ref: any) => host.insertBefore(n, ref ?? anchor),
  }
}

class BoundarySlot {
  declare host: any
  declare doc: any
  declare ns: string | null
  declare anchor: any
  declare vnode: BoundaryNode
  declare outer: BoundarySlot | null
  declare scope: Scope | null // the CURRENT subtree's scope (try or fallback)
  declare doms: any[] // the current subtree's top-level DOM nodes
  declare broken: boolean // a swap is queued — further errors no-op until it lands
  declare disposed: boolean

  constructor(host: any, vnode: BoundaryNode, ctx: Ctx) {
    this.host = host
    this.doc = ctx.doc
    this.ns = ctx.ns
    this.vnode = vnode
    this.outer = ctx.boundary
    this.scope = null
    this.doms = []
    this.broken = false
    this.disposed = false
    this.anchor = ctx.doc.createTextNode('')
    host.appendChild(this.anchor)
    try {
      this.mountTry()
    } catch (e) {
      // Only reachable when the TRY child threw and the fallback ALSO failed
      // with no outer boundary — the slot is stillborn; it isn't registered
      // on any scope yet, so it must self-clean its anchor.
      this.disposed = true
      this.anchor.remove()
      throw e
    }
  }

  // Materialize vs before the anchor under a fresh subtree scope. Runs the
  // whole mount inside runInScope(scope): connect()'s ambient-scope
  // registration must land on THIS scope, not on whatever scope was ambient
  // at mount time — pre-fix, the enclosing mount scope also caught every
  // subtree subscription handle and retained the torn-down subtree until
  // unmount. On a mount-phase throw the partials (scope + already-placed
  // doms) are torn down and the error rethrows to the caller.
  private mountInto(vs: VNode[], asBoundary: BoundarySlot | null): void {
    const scope = new Scope(null)
    const doms: any[] = []
    const ctx: Ctx = { doc: this.doc, scope, ns: this.ns, boundary: asBoundary }
    const facade = hostBefore(this.host, this.anchor)
    try {
      runInScope(scope, () => {
        for (const v of vs) collectDoms(mountChild(facade, v, ctx), doms)
      })
    } catch (e) {
      scope.dispose()
      for (const d of doms) d.remove()
      throw e
    }
    this.scope = scope
    this.doms = doms
  }

  private mountTry(): void {
    try {
      this.mountInto(normChildren([this.vnode.child]), this)
    } catch (e) {
      this.scope = null
      this.doms = []
      this.showFallback(e)
    }
  }

  // The fallback mounts with ctx.boundary = the OUTER boundary: its own
  // errors escalate outward. A fallback that throws while MOUNTING also
  // escalates (or rethrows at the top — an unhandled broken fallback should
  // be loud, not blank).
  private showFallback(err: unknown): void {
    try {
      const out = (0, this.vnode.fallback)(err, () => this.reset())
      this.mountInto(normChildren([out]), this.outer)
    } catch (e) {
      this.scope = null
      this.doms = []
      if (this.outer !== null) this.outer.handle(e)
      else throw e
    }
  }

  // Effect-phase entry point (guarded closures + the list sink route here).
  handle(err: unknown): void {
    if (this.broken || this.disposed) return
    this.broken = true
    this.queueSwap(() => this.showFallback(err))
  }

  // Re-mount the try child (the fallback's retry hook). Deferred like
  // handle() — reset may be invoked from inside an effect.
  reset(): void {
    if (this.broken || this.disposed) return
    this.broken = true
    this.queueSwap(() => this.mountTry())
  }

  private queueSwap(run: () => void): void {
    queueMicrotask(() => {
      if (this.disposed) return
      try {
        this.teardown()
        run()
      } finally {
        // broken resets even when the swap body rethrows (a failing cleanup,
        // a top-level fallback error) — otherwise the slot bricked while
        // callers still held a live reset handle.
        this.broken = false
      }
    })
  }

  // DOM removal proceeds even when a cleanup throws (Scope.dispose completes
  // its walk and rethrows an AggregateError at the end).
  private teardown(): void {
    const scope = this.scope
    this.scope = null
    const doms = this.doms
    this.doms = []
    try {
      scope?.dispose()
    } finally {
      for (const d of doms) d.remove()
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    try {
      this.teardown()
    } finally {
      this.anchor.remove()
    }
  }
}

// ── devtools registry (zero-cost when unobserved) ────────────────────────────
// The DOM ↔ data seam the devtools layer builds fromDOM()/highlight()/badges
// on: row ELEMENT → { view, key } (set once per row build; WeakMap, so rows
// die naturally), plus the live ListBinding set so a view's row elements are
// enumerable (WeakMaps aren't). Nothing here is read by the render path
// itself — one WeakMap.set per row creation and one Set add/delete per list
// bind/dispose is the entire cost.
export const domLinks: WeakMap<object, { view: DataNode<any>; key: RowKey }> = new WeakMap()
export const liveLists: Set<{ view: DataNode<any>; recs: Map<RowKey, { el: any }> }> = new Set()

// ── the keyed list sink ──────────────────────────────────────────────────────

// A row ROOT must resolve to ONE element — the keyed sink's unit of placement
// and identity (rec.el is inserted/moved/removed as the row). A component
// root is invoked here (own scope, owned by the row's) and must yield exactly
// one root; a boundary root can't keep rec.el stable across swaps, so it must
// be wrapped in an element.
function materializeRowRoot(v: VNode, ctx: Ctx): Mounted {
  if (v.kind === 'boundary')
    throw new Error(
      'data/render: a row fn returned boundary() as the row ROOT — the keyed list sink ' +
        'places one stable element per row and a swap would replace it. ' +
        'Wrap it in an element: el("div", null, boundary(…))',
    )
  if (v.kind === 'list')
    throw new Error(
      'data/render: a row fn returned list()/<For> as the row ROOT — the keyed list sink ' +
        'places one stable element per row. Nest it inside an element: el("div", null, list(…))',
    )
  if (v.kind === 'component') {
    const compScope = new Scope(ctx.scope)
    const out = runInScope(compScope, () => v.fn(v.props))
    const kids = normChildren([out])
    if (kids.length !== 1)
      throw new Error(
        `data/render: a component used as a row ROOT must return exactly ONE root vnode — ` +
          `got ${kids.length}. The keyed list sink places one stable element per row.`,
      )
    const inner = materializeRowRoot(kids[0], {
      doc: ctx.doc,
      scope: compScope,
      ns: ctx.ns,
      boundary: ctx.boundary,
    })
    return { vnode: v, dom: inner.dom, children: [inner] }
  }
  return materialize(v, ctx)
}

interface RowRec {
  key: RowKey // the row's key as it goes out (its text key)
  el: any
  scope: Scope
  mounted: Mounted
}

class ListBinding {
  declare host: any
  declare doc: any
  declare ns: string | null // inherited element namespace for row builds
  declare anchor: any // marker before which every row element is placed
  declare view: DataNode<any> // the user's view (domLinks, liveLists)
  declare src: Outward<any> // what the list reads: the view, or a numbered view's TextView (text keys)
  declare rowFn: (row: any, key: RowKey, partition?: string) => VNode
  // data 5, D3: a view of a family of rows in two levels over every row
  // knows each row by its pair (joined, kernel/pairkey.ts: two partitions
  // may hold one row key); recs and order are by that id. A view inside
  // one partition knows them by key, its partition given to rowFn.
  declare pairs: boolean
  declare part: string | undefined
  declare recs: Map<RowKey, RowRec>
  declare order: RowKey[] | null // mirror of the view's order channel (by id)
  declare sub: SubscriptionHandle
  declare boundary: BoundarySlot | null // nearest enclosing error boundary
  declare disposed: boolean

  constructor(host: any, vnode: ListNode, ctx: Ctx) {
    this.host = host
    this.doc = ctx.doc
    this.ns = ctx.ns
    this.rowFn = vnode.rowFn
    this.view = nodeOf(vnode.view)
    // A view with no arrival order and no order of its own (an unordered
    // view whose rows came from a backed source) would show its rows in the
    // order they came, which differs from server to server (BACKING.md
    // section 5 item 6): refused, before anything is made. A filter or map
    // of an ordered view has no order of its own (data 4), so the message
    // says to order last.
    const fam = this.view.domain?.pair !== undefined
    this.pairs = fam && this.view.inPart === null
    this.part = fam ? (this.view.inPart ?? undefined) : undefined
    // (a bucket view or a distinct of the family keys its rows as its own,
    // yet has no arrival order either: DataNode.family)
    if (this.view.family !== null && this.view.currentOrder() === null)
      throw new Error(
        'data: list() over an unordered view of rows in two levels — it has no order of its own to show its rows in; order the view (az or za, after any filter)',
      )
    if (this.view.noArrival && this.view.currentOrder() === null)
      throw new Error(
        "data: list() over an unordered view whose rows came from a backed source — it would show its rows in the order they came, which is that server's row numbers' order; order the view last (az or za after any filter)",
      )
    this.src = outward(this.view) // text keys, in the view's order
    this.recs = new Map()
    this.boundary = ctx.boundary
    this.disposed = false
    this.anchor = ctx.doc.createTextNode('')
    host.appendChild(this.anchor)

    // snapshot-then-deltas (SCHEDULE clause 7): init from the settled state
    // (+ currentOrder when the view is ordered), then apply every commit.
    let snap: Map<RowKey, any>
    let ord: readonly RowKey[] | null
    // over every row of a family: each row's id, key, row and partition, in
    // the view's order
    let all: { id: string; key: RowKey; row: unknown; p: string }[] | null = null
    try {
      if (this.pairs) {
        const got: { id: string; key: RowKey; row: unknown; p: string }[] = []
        eachOut(this.view, (k, row, p) => got.push({ id: joinPair(p as string, String(k)), key: k, row, p: p as string }))
        all = got
        snap = new Map()
        ord = got.map((x) => x.id)
      } else {
        snap = this.src.snapshot()
        ord = this.src.currentOrder()
      }
    } catch (e) {
      this.anchor.remove()
      throw e
    }
    this.order = ord === null ? null : ord.slice()
    const keys = ord ?? [...snap.keys()]
    try {
      if (all !== null)
        for (const x of all) {
          const rec = this.buildRow(x.key, x.row, x.p)
          this.recs.set(x.id, rec)
          this.host.insertBefore(rec.el, this.anchor)
        }
      else
        for (const k of keys) {
          const rec = this.buildRow(k, snap.get(k), this.part)
          this.recs.set(k, rec)
          this.host.insertBefore(rec.el, this.anchor)
        }
    } catch (e) {
      // Exception-safe construction: a mount-phase rowFn throw must leave no
      // ghosts — already-built rows (elements IN the real host, bindings in
      // the views' effects arrays) and the anchor are torn down before the
      // error reaches an enclosing boundary's catch, which cannot see them
      // (the binding was never registered on ctx.scope).
      for (const rec of this.recs.values()) {
        rec.scope.dispose()
        rec.el.remove()
      }
      this.recs.clear()
      this.anchor.remove()
      throw e
    }
    const b = this.boundary
    this.sub = this.src.connect({
      wantsOrder: true,
      origin: null,
      apply:
        b === null
          ? (batch: CommitBatch<any>) => this.apply(batch)
          : (batch: CommitBatch<any>) => {
              try {
                this.apply(batch)
              } catch (e) {
                b.handle(e)
              }
            },
    })
    ctx.scope.add(this.sub)
    liveLists.add(this)
  }

  // Each row owns a child Scope: its rtext/bind subscriptions and listeners
  // are registered there and die with the row (removeEventListener, finally).
  // The row FN runs under runInScope(null, …) — it re-runs on updates, so it
  // is not a scope; onCleanup() inside one throws (wrap in a component).
  private buildRow(key: RowKey, row: any, part: string | undefined): RowRec {
    return this.buildRowFrom(
      runInScope(null, () => (part === undefined ? this.rowFn(row, key) : this.rowFn(row, key, part))),
      key,
    )
  }

  // a delta's row as recs and order know it: its pair over every row of a
  // family, else its key; and the partition rowFn is given
  private idOf(d: { key: RowKey }): RowKey {
    return this.pairs ? joinPair((d as { partition?: string }).partition as string, String(d.key)) : d.key
  }

  private partOf(d: { key: RowKey }): string | undefined {
    return this.pairs ? (d as { partition?: string }).partition : this.part
  }

  private buildRowFrom(vnode: VNode, key: RowKey): RowRec {
    const rowScope = new Scope(null)
    let mounted: Mounted
    try {
      mounted = runInScope(rowScope, () =>
        materializeRowRoot(vnode, {
          doc: this.doc,
          scope: rowScope,
          ns: this.ns,
          boundary: this.boundary,
        }),
      )
    } catch (e) {
      // rowScope is unowned (Scope(null)) — a mid-build throw would orphan
      // the bindings already connected (they'd fire into a detached subtree
      // forever, and a guarded one could re-tear a healthy fallback). The
      // row element itself is still detached, so scope disposal suffices.
      rowScope.dispose()
      throw e
    }
    domLinks.set(mounted.dom, { view: this.view, key })
    return { key, el: mounted.dom, scope: rowScope, mounted }
  }

  apply(batch: CommitBatch<any>): void {
    if (this.disposed) return
    const placeLater: RowRec[] = []
    const ordered = this.order !== null || batch.order !== undefined

    // Row phase — membership + content.
    for (const d of batch.rows as readonly RowDelta<any>[]) {
      const id = this.idOf(d)
      switch (d.op) {
        case 'add': {
          const rec = this.buildRow(d.key, d.row, this.partOf(d))
          this.recs.set(id, rec)
          if (ordered) placeLater.push(rec) // placed by its orderInsert below
          else this.host.insertBefore(rec.el, this.anchor)
          break
        }
        case 'remove': {
          const rec = this.recs.get(id)
          if (rec === undefined) break
          this.recs.delete(id)
          rec.scope.dispose()
          rec.el.remove()
          break
        }
        case 'update': {
          const rec = this.recs.get(id)
          if (rec === undefined) break
          // Same null-scope discipline as buildRow: without it, an update
          // arriving while some scope is ambient (a write issued from inside
          // a component fn) would let a row fn's onCleanup register silently
          // on that foreign scope instead of throwing.
          const part = this.partOf(d)
          const next = runInScope(null, () => (part === undefined ? this.rowFn(d.row, d.key) : this.rowFn(d.row, d.key, part)))
          if (!patchRow(rec.mounted, next)) {
            // Structural change — rebuild the row IN PLACE (same list
            // position); the old row's scope (listeners, bindings) disposes.
            const fresh = this.buildRowFrom(next, d.key)
            this.host.insertBefore(fresh.el, rec.el)
            rec.el.remove()
            rec.scope.dispose()
            this.recs.set(id, fresh)
          }
          break
        }
      }
    }

    // Order phase — applied AFTER row deltas, in array order (the contract).
    if (batch.order !== undefined) {
      if (this.order === null) this.order = [] // view reveals itself as ordered
      const ord = this.order
      for (const od of batch.order as readonly OrderDelta[]) {
        const id = this.idOf(od)
        switch (od.op) {
          case 'orderRemove': {
            const i = ord[od.index] === id ? od.index : ord.indexOf(id)
            if (i >= 0) ord.splice(i, 1)
            break
          }
          case 'orderInsert': {
            const i = od.index < 0 ? 0 : od.index > ord.length ? ord.length : od.index
            ord.splice(i, 0, id)
            const rec = this.recs.get(id)
            if (rec !== undefined) this.host.insertBefore(rec.el, this.nextPlaced(i + 1))
            break
          }
          case 'orderMove': {
            const from =
              od.from !== undefined && ord[od.from] === id ? od.from : ord.indexOf(id)
            if (from < 0) break
            ord.splice(from, 1)
            const i = od.index < 0 ? 0 : od.index > ord.length ? ord.length : od.index
            ord.splice(i, 0, id)
            const rec = this.recs.get(id)
            // THE move: one real insertBefore of the EXISTING element.
            if (rec !== undefined) this.host.insertBefore(rec.el, this.nextPlaced(i + 1))
            break
          }
        }
      }
    }

    // Safety net: any added row the order channel didn't place (e.g. a mirror
    // that re-pointed from an ordered to an unordered parent) appends.
    for (const rec of placeLater) {
      if (rec.el.parentNode == null) this.host.insertBefore(rec.el, this.anchor)
    }
  }

  // First already-placed element at or after order position i (added-but-not-
  // yet-placed keys are skipped); the anchor closes the list.
  private nextPlaced(i: number): any {
    const ord = this.order!
    for (; i < ord.length; i++) {
      const rec = this.recs.get(ord[i])
      if (rec !== undefined && rec.el.parentNode != null) return rec.el
    }
    return this.anchor
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    liveLists.delete(this)
    this.sub.dispose()
    for (const rec of this.recs.values()) {
      rec.scope.dispose()
      rec.el.remove()
    }
    this.recs.clear()
    this.anchor.remove()
  }
}

// ── render ───────────────────────────────────────────────────────────────────

export interface RenderHandle {
  readonly scope: Scope
  dispose(): void
}

export function render(host: any, ast: VNode | readonly VNode[], _runtime?: Runtime): RenderHandle {
  const doc = (globalThis as any).document
  if (doc == null)
    throw new Error('data/render: no global document — a DOM (or the test mock) must be installed')
  const mount = new Scope(null) // one Scope per mount — owns everything below
  const tops: any[] = []
  const ctx: Ctx = { doc, scope: mount, ns: null, boundary: null }
  runInScope(mount, () => {
    const vs = Array.isArray(ast) ? (ast as readonly VNode[]) : [ast as VNode]
    try {
      for (const v of vs) collectDoms(mountChild(host, v, ctx), tops)
    } catch (e) {
      // Exception-safe mount: an unboundaried throw (a component fn, a
      // binding's initial read) must not leave live subscriptions or
      // partially-mounted DOM behind — the caller gets no handle to dispose.
      mount.dispose()
      for (const t of tops) t.remove()
      throw e
    }
  })
  return {
    scope: mount,
    dispose() {
      mount.dispose() // subscriptions, listeners, row scopes, list bindings
      // tops includes list/boundary anchors already removed by their owner's
      // dispose — .remove() on a detached node is a no-op.
      for (const t of tops) t.remove()
    },
  }
}

// ── mirror() — the re-pointable view slot (the v2 $(view)-swap, done right) ──

// Whether a live DOM list shows n's rows, or the rows of a view whose order
// is n's (DataNode.keepsOrderOf: a mirror of it, a mirror of that, and so on).
function listedUnder(n: DataNode<any>): boolean {
  if (liveLists.size === 0) return false
  const same = new Set<DataNode<any>>([n])
  const stack: DataNode<any>[] = [n]
  while (stack.length > 0) {
    const x = stack.pop() as DataNode<any>
    for (const c of x.children)
      if (!same.has(c) && c.keepsOrderOf(x)) {
        same.add(c)
        stack.push(c)
      }
  }
  for (const l of liveLists) if (same.has(l.view)) return true
  return false
}

const MKEY = 'g'

export class MirrorNode<T> extends DataNode<T> {
  declare view: Map<RowKey, T> // materialized identity copy of the current parent
  declare order: RowKey[] | null
  declare ctl: SourceNode<number> // hidden repoint-generation input (between-bounds pattern)
  declare gen: number
  // data 5 (data-sink.4): the view this mirror pointed at before the moves
  // of the commit to come (`from`, null: no move waits), and, while the
  // move's commit runs, the view it left (`left`), whose rows the move's
  // removes are: their versions are read there (versionAt), not from the
  // new parent, whose source may hold the same key outside its view.
  // `left` is dropped when that commit ends (Runtime.endsWithCommit).
  declare from: DataNode<T> | null
  declare left: DataNode<T> | null

  constructor(runtime: Runtime, parent: DataNode<T>, ctl: SourceNode<number>) {
    super(runtime, 'operator', 'mirror', [parent, ctl])
    this.ctl = ctl
    this.gen = 0
    this.from = null
    this.left = null
    this.view = parent.snapshot()
    const o = parent.currentOrder()
    this.order = o === null ? null : o.slice()
  }

  snapshot(): Map<RowKey, T> {
    if (this.pulls) return this.parents[0].snapshot() as Map<RowKey, T>
    return new Map(this.view)
  }

  hasRow(key: RowKey): boolean {
    if (this.pulls) return super.hasRow(key)
    return this.view.has(key)
  }

  rowAt(key: RowKey): T | undefined {
    if (this.pulls) return super.rowAt(key)
    return this.view.get(key)
  }

  each(fn: (key: RowKey, row: T) => void): void {
    if (this.pulls) return super.each(fn)
    for (const [k, v] of this.view) fn(k, v)
  }

  rowCount(): number {
    if (this.pulls) return super.rowCount()
    return this.view.size
  }

  currentOrder(): readonly RowKey[] | null {
    if (this.pulls) return this.parents[0].currentOrder()
    return this.order
  }

  current(): DataNode<T> {
    return this.parents[0] as DataNode<T>
  }

  keepsOrderOf(p: DataNode<any>): boolean {
    return this.parents[0] === p
  }

  // data 5 (data-sink.4): a row it holds is its parent's, at its version
  // there; in a move's commit, a row the move took out is the view's it
  // left (DataNode.versionAt asks the parent, the new one by then).
  versionAt(key: RowKey): number | undefined {
    if (this.held) return undefined
    const l = this.left
    if (l !== null && !this.view.has(key)) return l.versionAt(key)
    return this.parents[0].versionAt(key)
  }

  // the move's commit has ended (Runtime.endCommit)
  commitEnded(): void {
    this.left = null
  }

  // a dispose above it does not cut it off (DataNode.cutBelow): it reads its
  // last state until it is moved
  moves(): boolean {
    return true
  }

  // Re-point at another view. The swap re-parents this node (children/height
  // bookkeeping) and then writes the hidden control source, so the diff is
  // emitted as a REAL commit: it consolidates with data writes in the same
  // batch(), gets a seq, and inherits re-entrancy handling for free.
  set(next: any): void {
    // Called while a flush runs (from an effect, or a view's function), a
    // write queues as a next commit, in order (SCHEDULE clause 5). So does
    // the whole of set(), its checks too: the mirror moves in the commit
    // that writes its control source, after the writes queued before it.
    // (It used to move at once and write its control source later: a write
    // queued before it then committed first, and the mirror took its new
    // parent's batch over its old rows, telling a sink of a row it never
    // had.) Until then it reads the rows it has, as a source read right
    // after a write queued in an effect gives the value before the write;
    // a refusal, as it runs, joins the flush's errors, as a queued write's
    // throw does.
    if (!this.runtime.canWriteNow()) {
      this.runtime.queueWrite(() => this.set(next))
      return
    }
    // A disposed mirror reads nothing more: linking it again would make it
    // a child that no one can dispose (and a backed source would listen
    // for it for good).
    if (this.disposed) throw new Error('data: mirror.set() on a disposed mirror — make a new mirror')
    const nextNode = nodeOf(next) as DataNode<T>
    const cur = this.parents[0]
    if (nextNode === cur) return
    if (nextNode.kind === 'scalar')
      throw new Error('data: mirror.set() expects a collection view, got a scalar node')
    if (nextNode.runtime !== this.runtime)
      throw new Error('data: mirror.set() to a view on another runtime — every node of a view\'s graph commits on one Runtime')
    // data 5: a broken backed source, and every view over it, is told
    // nothing more (BACKING.md section 4): a mirror moved to one would be
    // linked below it for good. Refused, naming the fault, as a view made on
    // the source is. The views with no arrival order a node reads from
    // (ups) hold the backed source its rows come from.
    nextNode.assertUsable()
    for (const u of nextNode.ups) u.assertUsable()
    // data 5: a mirror keeps its target's keys, so it stays where its keys
    // are keyed one way, and each refusal names its own reason, checked in
    // this order (STATUS.md, "sources in two levels, the review's fixes"):
    // - data 5, D3: its family (a source of rows in two levels, whose views
    //   key their rows by pair, its bucket views and distincts among them:
    //   DataNode.family), or none for both;
    // - inside one family, its kind: a view of rows (keyed by pair) or a
    //   view of keys of its own (domain null);
    // - inside one family and kind, its partition: a mirror over a
    //   partition's rows keeps it (a row key coming in is joined with it);
    // - between two nodes of one level, the key domain (BACKING.md section
    //   5: a backed source's row numbers are its own, and the views below
    //   the mirror keep them) and the arrival order.
    // So a plain family never reaches a backed source's words, and a view
    // of one level is never named one of rows in two levels.
    if (nextNode.family !== this.family)
      throw new Error(
        'data: mirror.set() to a view of another family — a source of rows in two levels keys its rows by pair, partition then row, and the views below a mirror keep the keys of the views it points at; point it at views of the same source',
      )
    if (this.family !== null) {
      if (nextNode.domain !== this.domain)
        throw new Error(
          'data: mirror.set() between a view of rows and a view of keys of its own (group, lengthBuckets, distinct) of one source of rows in two levels — a view of rows keys them by pair, partition then row, a bucket view by its buckets, and the views below a mirror keep the keys of the views it points at; point it at views of one kind',
        )
      if (nextNode.inPart !== this.inPart)
        throw new Error(
          `data: mirror.set() to a view of ${nextNode.inPart === null ? 'every row' : `the partition ${JSON.stringify(nextNode.inPart)}`} — this mirror is over ${this.inPart === null ? 'every row' : `the partition ${JSON.stringify(this.inPart)}`} of a source of rows in two levels, whose keys its views keep; point it at views of the same rows`,
        )
    } else {
      if (nextNode.domain !== this.domain)
        throw new Error(
          'data: mirror.set() to a view of another key domain — a mirror keeps the keys of the views it points at, and a backed source keys its rows by its own row numbers; point it at views of one source kind',
        )
      if (nextNode.noArrival !== this.noArrival)
        throw new Error(
          'data: mirror.set() between a view with an arrival order and one whose rows came from a backed source (which has none) — the views below the mirror chose their order when made; point it at views of one source kind',
        )
    }
    // A DOM list over this mirror (or over a view whose order is the
    // mirror's: a mirror of it, and so on) would show its rows in the
    // order they came once the mirror points at an unordered view with no
    // arrival order: refused, as making the list over that view is
    // (BACKING.md section 5 item 6).
    if (this.noArrival && nextNode.currentOrder() === null && listedUnder(this))
      throw new Error(
        this.family !== null
          ? 'data: mirror.set() to an unordered view of rows in two levels, under a DOM list — it has no order of its own to show its rows in; order the view (az or za, after any filter)'
          : "data: mirror.set() to an unordered view whose rows came from a backed source, under a DOM list — the list would show its rows in the order they came, which is that server's row numbers' order; order the view last (az or za after any filter)",
      )
    // Cycle check: walking the new parent's ancestry must never reach this
    // mirror (a mirror pointed at a view derived from itself would loop).
    const stack: DataNode<any>[] = [nextNode]
    while (stack.length > 0) {
      const n = stack.pop()!
      if (n === this) throw new Error('data: mirror.set() would create a cyclic view')
      for (const p of n.parents) stack.push(p)
    }
    const i = cur.children.indexOf(this)
    if (i >= 0) cur.children.splice(i, 1)
    // the view its rows are, until the move's commit: the first of the
    // moves that commit takes (a second move in one batch starts from a
    // view it never held rows of)
    if (this.from === null) this.from = cur
    ;(this.parents as DataNode<any>[])[0] = nextNode
    nextNode.children.push(this)
    // data 5: a backed source's listeners are its children (BACKING.md
    // section 6): the mirror leaves the one and comes to the other, whole-row
    if (i >= 0) backedOf(cur)?.nodeLeft(this)
    backedOf(nextNode)?.nodeCame(this, null)
    // Keep topological legality for future commits: height only ever grows,
    // and the growth PROPAGATES to descendants (reheight). Pre-fix, nodes
    // created downstream BEFORE a repoint kept their construction-time height
    // — a descendant could then settle BEFORE this mirror in a flush and read
    // its stale materialized view (the library-v3 PROBE A staleness; STATUS
    // gap 5, now closed).
    reheight(this)
    // data 5: the views with no arrival order it and the views below it
    // read from (a data 4 mirror has none, before or after)
    if (this.noArrival) reup(this)
    this.ctl.write(MKEY, [], ++this.gen)
    if (i >= 0) cur.childLeft() // data 5, D3: a partition's node goes with its last view
  }

  dispose(): void {
    super.dispose()
    this.ctl.dispose()
    this.from = null
    this.left = null
  }

  // Made inside the batch (DataNode.rebirth): a parent that holds no rows
  // and turned ordered or unordered since (a mirror above moved between an
  // ordered view and an unordered one) gives no change, so this mirror
  // does not settle: it turns here, with the mirrors whose order is its own.
  rebirth(seq: number, origin: OriginToken): boolean {
    if (super.rebirth(seq, origin)) return true
    this.from = null // not settled in this commit: no move of it waits
    const po = this.parents[0].currentOrder()
    if ((this.order === null) !== (po === null)) {
      this.order = po === null ? null : po.slice()
      orderTurned(this)
    }
    return false
  }

  settle(seq: number, origin: OriginToken): CommitBatch<T> | null {
    let dataBatch: CommitBatch<T> | null = null
    let repoint = false
    if (this.in0 !== null) {
      if (this.inFrom0 === this.ctl) repoint = true
      else if (this.inFrom0 === this.parents[0]) dataBatch = this.in0 as CommitBatch<T>
    }
    if (this.inMore !== null) {
      for (const m of this.inMore) {
        if (m.from === this.ctl) repoint = true
        else if (m.from === this.parents[0]) dataBatch = m.batch as CommitBatch<T>
      }
    }
    if (repoint) return this.settleRepoint(seq, origin)
    this.from = null // (none waits when no move is in this commit)
    if (dataBatch === null) return null

    // Identity forwarding: maintain the local copy, re-emit the parent's rows
    // and order deltas under this node's identity.
    for (const d of dataBatch.rows) {
      if (d.op === 'remove') this.view.delete(d.key)
      else this.view.set(d.key, d.row)
    }
    if (dataBatch.order !== undefined) {
      if (this.order === null) this.order = []
      applyOrderDeltas(this.order, dataBatch.order)
    }
    // This node's order is its parent's own. A parent whose order is a
    // mirror's (a mirror, a mirror of one) turns ordered or unordered when that
    // mirror moves between an ordered view and an unordered one, and no
    // delta says so: the removes of every key leave an empty order, which
    // would hide every row added later. So the order turns with the
    // parent's, and the rows take the parent's order of arrival, as a mirror
    // made now over the parent holds them.
    const po = this.parents[0].currentOrder()
    if ((this.order === null) !== (po === null)) {
      if (po === null) {
        this.order = null
        this.view = this.parents[0].snapshot() as Map<RowKey, T>
      } else this.order = po.slice()
    }
    if (dataBatch.rows.length === 0 && dataBatch.order === undefined) return null
    return { seq, origin, rows: dataBatch.rows, order: dataBatch.order, scalar: undefined }
  }

  // The consolidated swap diff: old snapshot vs new snapshot — removes for
  // keys only in old, adds for keys only in new, updates ONLY for keys in
  // both whose row REFERENCE changed (Object.is — overlapping keys sharing a
  // row reference emit nothing, so downstream DOM keeps their elements).
  // A data batch from the new parent in the same commit is subsumed: the
  // parent has already settled (lower height), so its snapshot is current.
  private settleRepoint(seq: number, origin: OriginToken): CommitBatch<T> | null {
    // the view it left, for its removes' versions while this commit runs
    if (this.from !== null) {
      if (this.left === null) this.runtime.endsWithCommit(this)
      this.left = this.from
      this.from = null
    }
    const next = this.parents[0].snapshot() as Map<RowKey, T>
    const rows: RowDelta<T>[] = []
    for (const [k, v] of this.view) {
      if (!next.has(k)) rows.push({ op: 'remove', key: k, prev: v })
    }
    for (const [k, v] of next) {
      if (this.view.has(k)) {
        const old = this.view.get(k) as T
        if (!Object.is(old, v)) rows.push({ op: 'update', key: k, row: v, prev: old, path: [] })
      } else {
        rows.push({ op: 'add', key: k, row: v })
      }
    }
    const postO = this.parents[0].currentOrder()
    const postOrder = postO === null ? null : postO.slice()
    let order: OrderDelta[] | undefined
    if (this.order !== null || postOrder !== null) {
      order = orderScript(this.order ?? [], postOrder ?? [])
      if (order.length === 0) order = undefined
    }
    const turned = (this.order === null) !== (postOrder === null)
    this.view = next
    this.order = postOrder
    if (rows.length === 0 && order === undefined) {
      // moved between an ordered view and an unordered one that both hold
      // no rows: no batch goes out, so the mirrors whose order is this
      // one's turn here (settle turns them when a batch comes)
      if (turned) orderTurned(this)
      return null
    }
    return { seq, origin, rows, order, scalar: undefined }
  }
}

// A mirror with no rows turned ordered or unordered (MirrorNode.settleRepoint,
// or rebirth): it held no rows at its last commit either (a move between two
// views that differ in their rows or their order gives a batch). Every mirror
// whose order is its own (a mirror of it, of a mirror of it, and so on:
// DataNode.keepsOrderOf) holds the rows it held, none, and turns with it,
// with one exception: a mirror that still holds rows. It holds what its
// parent gave at its last commit, so such a one does not hold its parent's
// rows yet: it was moved to it in this commit (its control source was
// written: it waits on this commit's agenda, above its new parent), or made
// in the batch over it with a birth that holds those rows (it waits there
// too). Its own settle turns it: a move's diff, or its change since its
// birth, removes those rows, and the order turns with the parent's
// (settleRepoint, settle). Its batch reaches the mirrors below it, which
// turn in their own settle, so the walk does not go below it. Turned here,
// its order would be emptied under rows it still holds: its batch would
// then remove them with no order step, or insert a key its order holds.
function orderTurned(n: MirrorNode<any>): void {
  const ordered = n.order !== null
  const seen = new Set<DataNode<any>>([n])
  const stack: DataNode<any>[] = [n]
  while (stack.length > 0) {
    const x = stack.pop() as DataNode<any>
    for (const c of x.children)
      if (!seen.has(c) && c.keepsOrderOf(x)) {
        seen.add(c)
        if (c instanceof MirrorNode) {
          if (c.view.size > 0) continue
          c.order = ordered ? [] : null
        }
        stack.push(c)
      }
  }
}

function applyOrderDeltas(ord: RowKey[], deltas: readonly OrderDelta[]): void {
  for (const d of deltas) {
    if (d.op === 'orderInsert') ord.splice(d.index, 0, d.key)
    else if (d.op === 'orderRemove') ord.splice(d.index, 1)
    else {
      ord.splice(d.from as number, 1)
      ord.splice(d.index, 0, d.key)
    }
  }
}

// Legal order script pre → post (SCHEDULE clause 8): removes at DESCENDING
// pre indices (each valid at application time), orderMove per surviving key
// against the survivor array (the OrderedView reconcile algorithm), then
// inserts at ASCENDING final indices.
function orderScript(pre: readonly RowKey[], post: readonly RowKey[]): OrderDelta[] {
  const preSet = new Set(pre)
  const postSet = new Set(post)
  const out: OrderDelta[] = []
  for (let i = pre.length - 1; i >= 0; i--) {
    if (!postSet.has(pre[i])) out.push({ op: 'orderRemove', key: pre[i], index: i })
  }
  const cur: RowKey[] = []
  for (const k of pre) if (postSet.has(k)) cur.push(k)
  const surv: RowKey[] = []
  for (const k of post) if (preSet.has(k)) surv.push(k)
  for (let i = 0; i < surv.length; i++) {
    if (cur[i] === surv[i]) continue
    const j = cur.indexOf(surv[i], i)
    out.push({ op: 'orderMove', key: surv[i], index: i, from: j })
    cur.splice(j, 1)
    cur.splice(i, 0, surv[i])
  }
  for (let i = 0; i < post.length; i++) {
    if (!preSet.has(post[i])) out.push({ op: 'orderInsert', key: post[i], index: i })
  }
  return out
}

export function mirror<T>(initial: any): MirrorNode<T> {
  const parent = nodeOf(initial) as DataNode<T>
  if (parent.kind === 'scalar')
    throw new Error('data: mirror() expects a collection view, got a scalar node')
  const ctl = new SourceNode<number>(parent.runtime, { [MKEY]: 0 }, 'mirror:ctl')
  return new MirrorNode<T>(parent.runtime, parent, ctl)
}

// ── raf() — the coalescing writer ────────────────────────────────────────────

export interface RafWriter<V = unknown> {
  (v: V): void
  flush(): void
  cancel(): void
}

// target: a commit function `(v) => …`, anything with `.update(v)` (a $
// child handle), or a lens, which writes with set(v) (told apart first: a
// lens is a function too). write(v) schedules ONE commit of the LATEST value per
// animation frame; flush() commits immediately (pointerup wants the final
// position without an extra frame's latency); cancel() drops the pending
// value. Outside a browser the frame is setTimeout(cb, 16).
export function raf<V>(target: ((v: V) => void) | { update(v: V): void }): RafWriter<V> {
  const commit: (v: V) => void =
    lensAt(target) !== null
      ? (v: V) => (target as any).set(v)
      : typeof target === 'function'
        ? target
        : (v: V) => target.update(v)
  let pending = false
  let latest: V
  let handle: any = null
  const g: any = globalThis
  const hasRaf = typeof g.requestAnimationFrame === 'function'
  const fire = () => {
    pending = false
    handle = null
    commit(latest)
  }
  const write = ((v: V) => {
    latest = v
    if (pending) return
    pending = true
    handle = hasRaf ? g.requestAnimationFrame(fire) : setTimeout(fire, 16)
  }) as RafWriter<V>
  write.cancel = () => {
    if (!pending) return
    pending = false
    if (hasRaf) g.cancelAnimationFrame(handle)
    else clearTimeout(handle)
    handle = null
  }
  write.flush = () => {
    if (!pending) return
    write.cancel()
    commit(latest)
  }
  currentScope()?.onDispose(() => write.cancel())
  return write
}
