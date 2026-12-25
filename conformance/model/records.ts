// conformance/model/records.ts — into(fn), the tests' spelling of the
// handle's connect(anchor, fn) on the lens (data 5, D2's switch): the lens
// has no connect(anchor, fn) (the owner's L7: connect(fn) and c.recs() do
// its job), and its connect(records) gives the same v2 records, through
// the same sinks (compat's V2RecordSink on a root, PathRecords at a path),
// at the same moments and in the same order. into(fn) is an array whose
// push hands each record to fn as it comes, so connect(into(fn)) calls fn
// where connect(anchor, fn) did, and the array stays empty.

export function into<R = any>(fn: (r: R) => void): R[] {
  const a: R[] = []
  Object.defineProperty(a, 'push', {
    value: (...rs: R[]): number => {
      for (const r of rs) fn(r)
      return a.length
    },
  })
  return a
}

// heard(view, fn): what view.tap(fn) made, for the tests that used a tap
// as a view made at a moment that hears its records from then on (a view
// made inside a batch, between two notices of a take): a values() view of
// view, new (made past the dedup cache, as each tap was new), with a v2
// records sink on it at once, as the tap had (its first record the value at
// its making, then one a row delta; text keys on a numbered view, through
// its translator). values() is a view whose rows are its parent's, as a tap
// was, without its parent's order: over an unordered parent its records are
// the tap's. Gives the new view's lens.
import { valuesView } from '../../ops/misc.ts'
import { V2RecordSink } from '../../compat/v2-records.ts'
import { outward } from '../../kernel/textkeys.ts'
import { handleFor, node } from '../../api/index.ts'

export function heard(view: any, fn: (r: any) => void): any {
  const n = valuesView(view[node])
  if (!n.noArrival) n.connect(new V2RecordSink(n, fn))
  else {
    const e = outward(n)
    e.connect(new V2RecordSink(e, fn))
  }
  return handleFor(n)
}
