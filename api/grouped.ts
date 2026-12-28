// api/grouped.ts — the maker of a source of rows in two levels (data 5, D3;
// STATUS.md, "fero's slice 4, part 2: sources in two levels").
//
// grouped(value, { runtime?, name? }) makes a source whose rows sit at two
// keys, a partition's and a row's (kernel/grouped.ts), from a plain object
// { [partition]: { [row]: row } }, and gives its root lens (api/lens.ts,
// its handler of two levels). It is not on the public entry: api/index.ts
// does not import this file, and `$(value, { rows: 'grouped' })` stays
// refused until the source is given out (step T7); data's own tests make
// the source here.

import { GroupedSource } from '../kernel/grouped.ts'
import { Runtime } from '../kernel/runtime.ts'
import { BackedSource } from '../seam/backed.ts'
import type { RowBacking } from '../seam/backing.ts'
import { runtime as defaultRuntime } from './index.ts'
import { lensOf } from './lens.ts'

export interface GroupedOpts {
  readonly name?: string // the node's name in the graph (devtools); default 'grouped'
  readonly runtime?: Runtime // default: the public entry's (runtime())
}

export function grouped(value: unknown, opts?: GroupedOpts): any {
  if (opts === undefined) return lensOf(new GroupedSource(defaultRuntime(), value))
  const proto = opts !== null && typeof opts === 'object' ? Object.getPrototypeOf(opts) : undefined
  if (proto !== Object.prototype && proto !== null)
    throw new Error('data: grouped(value, opts) takes opts as a plain object { runtime?, name? }')
  const { runtime: rt = defaultRuntime(), name } = opts as { runtime?: unknown; name?: unknown }
  if (!(rt instanceof Runtime)) throw new Error('data: grouped(value, { runtime }) takes a Runtime')
  if (name !== undefined && typeof name !== 'string')
    throw new Error('data: grouped(value, { name }) takes the name as text')
  return lensOf(new GroupedSource(rt, value, name))
}

// groupedBacked(backing, { runtime?, name? }): a backed source of rows in
// two levels (seam/backed.ts), its backing's rows named by pair
// (RowBacking<'grouped'>), and its root lens.
export function groupedBacked(backing: RowBacking<'grouped'>, opts: GroupedOpts = {}): any {
  const rt = opts.runtime ?? defaultRuntime()
  if (!(rt instanceof Runtime)) throw new Error('data: groupedBacked(backing, { runtime }) takes a Runtime')
  return lensOf(new BackedSource(rt, backing as unknown as RowBacking<any>, opts.name ?? 'backed', 'grouped'))
}

// The source behind a lens of grouped(): the tests' way to its own reads
// (its index, its version column).
export { GroupedSource }
