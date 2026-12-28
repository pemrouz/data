// kernel/grouped.ts — a source of rows in two levels (data 5, D3; fero's
// data-store.6 and .7; STATUS.md, "fero's slice 4, part 2: sources in two
// levels").
//
// A row sits at two keys, its partition's and its own, each any string.
// One store a source: its rows are keyed inside by one key a pair, the pair
// joined (kernel/pairkey.ts), and the store keeps the partition index (a
// Map from a partition's escaped text to the set of its rows' keys), kept
// in the store's own add and remove of a key. A partition is its rows: one
// with no row is not there. The source is a SourceNode whose keys are the
// joined pairs, so every clause of the commit (merges, clause 8, versions,
// births, the copies of clause 2b) runs on it as on any plain source; what
// differs is around it:
// - its family's domain (PairDomain) gives each key its two texts and pair
//   order, and every node of the family has no arrival order (noArrival),
//   so every output goes through kernel/textkeys.ts: the row's text where a
//   key goes now and its partition beside it, in pair order;
// - a partition's writes, `set(rows)`, `remove()` and `patch(pairs)`, are
//   one batch each;
// - its partition nodes (kernel/node.ts PartNode) are not among its
//   children: the runtime hands each one its partition's deltas.

import type { RowKey } from '../contract/delta.ts'
import { PartNode, SourceNode, type PairKeys, type RowDomain } from './node.ts'
import { joinPair, partEsc, partEscOf, partOfKey, rowOfKey } from './pairkey.ts'
import type { Runtime } from './runtime.ts'
import { runInScope } from './scope.ts'
import { Store } from './store.ts'

const EMPTY_PATH: readonly (string | number)[] = Object.freeze([])

function isPlain(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const p = Object.getPrototypeOf(v)
  return p === Object.prototype || p === null
}

function what(v: unknown): string {
  return v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v === 'object' ? 'an object of a class' : typeof v
}

// The keys of a plain family: the joined pair inside, its texts out. It
// listens to nothing (a plain source has no backing), and it is never its
// source, so backedOf() gives null for every node of the family.
export class PairDomain implements RowDomain, PairKeys {
  readonly source: GroupedSource<any>
  readonly pair: PairKeys
  constructor(source: GroupedSource<any>) {
    this.source = source
    this.pair = this
  }
  textOf(key: RowKey): string {
    return rowOfKey(key as string)
  }
  // a row text alone names no row of a family: keyIn joins it with the
  // partition of the node it comes in to
  numOfText(_key: string): RowKey | -1 {
    return -1
  }
  assertUsable(): void {}
  nodeCame(): void {}
  nodeLeft(): void {}
  effectsMoved(): void {}
  partOf(key: RowKey): string {
    return partOfKey(key as string)
  }
  orderOf(key: RowKey): string {
    return key as string
  }
  keyOf(part: string, row: string): RowKey {
    return joinPair(part, row)
  }
  partIdOf(key: RowKey): string {
    return partEscOf(key as string)
  }
  partId(part: string): string {
    return partEsc(part)
  }
}

export class GroupedSource<T> extends SourceNode<T> {
  declare pairs: PairDomain

  // value: { [partition]: { [row]: row } }, walked once (no adopted lane)
  constructor(runtime: Runtime, value: unknown, name = 'grouped') {
    if (!isPlain(value))
      throw new Error(
        `data: $(value, { rows: 'grouped' }) takes a plain object { [partition]: { [row]: row } } (got ${what(value)})`,
      )
    super(runtime, {}, name)
    const st = new Store<T>()
    st.parts = new Map()
    for (const p of Object.keys(value)) {
      const rows = value[p]
      if (!isPlain(rows))
        throw new Error(
          `data: $(value, { rows: 'grouped' }) takes each partition as a plain object { [row]: row } (partition ${JSON.stringify(p)} is ${what(rows)})`,
        )
      for (const r of Object.keys(rows)) st.set(joinPair(p, r), rows[r] as T)
    }
    this.store = st
    const dom = new PairDomain(this)
    this.pairs = dom
    this.domain = dom
    this.family = dom
    this.noArrival = true
  }

  keyName(key: RowKey): string {
    return JSON.stringify([partOfKey(key as string), rowOfKey(key as string)])
  }

  // made with its index: nothing to do
  promote(): void {}

  // A row's version names it by its pair (the api's versionOf(d, p, r));
  // one key names a partition, which has none (data's own reads of a
  // version go through versionAt)
  versionOf(): number | undefined {
    throw new Error(
      "data: versionOf() over rows in two levels reads a row's version by its pair — versionOf(d, p, r) at the root of the source, or versionOf(d.at(p), r) at a partition",
    )
  }

  versionOfPair(part: string, row: string): number | undefined {
    return super.versionOf(joinPair(part, row))
  }

  insert(): RowKey {
    throw new Error(
      "data: insert() on a source of rows in two levels — a row's key is text, so none is made: set the row at its pair, d.at(p, r).set(row)",
    )
  }

  move(): void {
    throw new Error('data: move() on a source of rows in two levels — it has no order of its own (pair order is given out)')
  }

  // ── a partition ────────────────────────────────────────────────────────────

  // The keys of partition p's rows now (the index's set, by reference;
  // undefined when it has none).
  keysOf(part: string): Set<RowKey> | undefined {
    return (this.store.parts as Map<string, Set<RowKey>>).get(partEsc(part))
  }

  partCount(part: string): number {
    return this.keysOf(part)?.size ?? 0
  }

  // A row by its pair.
  rowOf(part: string, row: string): T | undefined {
    return this.store.get(joinPair(part, row))
  }

  // Each row of p, in row order (pair order inside one partition), keys as
  // their row texts.
  eachIn(part: string, fn: (row: string, value: T) => void): void {
    const ks = this.keysOf(part)
    if (ks === undefined) return
    const keys = [...ks] as string[]
    keys.sort()
    const st = this.store
    for (let i = 0; i < keys.length; i++) fn(rowOfKey(keys[i]), st.get(keys[i]) as T)
  }

  // set(rows) at a partition: each row given written, every other row of
  // the partition removed, one batch (V5-15 pick 3)
  setPart(part: string, rows: unknown): void {
    if (!isPlain(rows))
      throw new Error(
        `data: set(rows) at a partition takes its rows as a plain object { [row]: row } (got ${what(rows)}) — a row is set at d.at(p, r).set(row)`,
      )
    const keep = Object.keys(rows)
    this.runtime.batch(() => {
      const ks = this.keysOf(part)
      if (ks !== undefined) {
        const has = new Set<string>()
        for (let i = 0; i < keep.length; i++) has.add(joinPair(part, keep[i]))
        for (const k of [...ks]) if (!has.has(k as string)) this.remove(k)
      }
      for (let i = 0; i < keep.length; i++) this.write(joinPair(part, keep[i]), EMPTY_PATH, rows[keep[i]])
    })
  }

  // remove() at a partition: every row of it, one batch
  removePart(part: string): void {
    this.runtime.batch(() => {
      const ks = this.keysOf(part)
      if (ks !== undefined) for (const k of [...ks]) this.remove(k)
    })
  }

  // patch(pairs) at a partition: those rows written, no other removed, one
  // batch; the pairs checked before any write
  patchPart(part: string, pairs: unknown): void {
    if (!Array.isArray(pairs))
      throw new Error(`data: patch() at a partition takes [row key, row] pairs — patch([[r1, row1], [r2, row2]]) (got ${what(pairs)})`)
    for (const p of pairs) {
      if (!Array.isArray(p) || p.length !== 2)
        throw new Error('data: patch() at a partition takes [row key, row] TUPLE pairs — patch([[r1, row1], [r2, row2]])')
      if (typeof p[0] !== 'string' && !(typeof p[0] === 'number' && Number.isFinite(p[0])))
        throw new Error(`data: patch() at a partition takes each row key as text or a finite number (got ${what(p[0])})`)
    }
    this.runtime.batch(() => {
      for (const [r, v] of pairs as [string | number, unknown][]) this.write(joinPair(part, String(r)), EMPTY_PATH, v)
    })
  }

  // ── its partition nodes ────────────────────────────────────────────────────

  // The node of partition p, made on first use (an operator or a collection
  // link at a partition lens), outside every scope: a scope's end disposes
  // the views made in it, and the partition node goes with its last one.
  partNode(part: string): PartNode<T> {
    const ep = partEsc(part)
    const had = this.partNodes?.get(ep) as PartNode<T> | undefined
    if (had !== undefined && !had.held) return had
    const made = runInScope(null, () => new PartNode<T>(this, part, ep))
    if (!made.held) (this.partNodes ??= new Map()).set(ep, made)
    return made
  }
}
