// compat/v2-records.ts — the PERMANENT v2 record profile.
//
// Projects the v3 delta algebra onto v2's ChangeRecord stream shape:
//   { type: 'update'|'insert'|'remove', key: string[], value, at? }
//   { type: 'move', from, to }
// Positional keys for ordered (array-born) nodes are projected through the
// order channel; values are structuredClone'd (v2 behavior); a connect emits
// an initial whole-value update record ({key: [], value: snapshot}) exactly
// like v2's ArrSink constructor did.
//
// This is a documented wire profile under SCHEMA_VERSION — not a shim. It is
// deliberately the ONLY module where order→index math survives. Byte-parity
// against recorded v2 streams is the M2+ gate (see plans/v3/PLAN.md §7.6).

                                                          
                                                                                      
import { attachSettled, leafAt, setOwn } from '../kernel/node.js'
                                                                     
import { outward,              } from '../kernel/textkeys.js'

const sclone = (v         ) => (v === undefined ? v : structuredClone(v))
const ident = (v         ) => v

// W2 options — the fero asks, on the PUBLIC record surface:
//   origin  — declare the subscriber's origin token: batches produced by
//             commits carrying the same origin are suppressed at the kernel
//             effect loop (SCHEDULE clause 6). Default null = never suppress.
//   clone   — false: record values arrive BY REFERENCE (shared-immutable
//             contract: the consumer must not mutate them). Default true =
//             v2 byte-parity behavior (structuredClone per value).
//   initial — false: skip the opening whole-value snapshot record. Default
//             true = v2 parity (connect emits the snapshot first).
                             
                                      
                          
                            
 

export class V2RecordSink    {
           wantsOrder = true
                                             
                                          
                                 // local mirror of the node's order channel
                           // the node, or a numbered node's TextView (text keys)
                                             // sclone (v2 parity) or identity (clone:false)

  constructor(node            , out                             , opts             = {}) {
    this.node = node
    this.out = out
    ;(this                                  ).origin = opts.origin ?? null
    this.c = opts.clone === false ? ident : sclone
    if (opts.initial === false) {
      this.order = node.kind === 'scalar' ? null : (node.currentOrder() ? [...node.currentOrder() ] : null)
      return
    }
    // Scalars (aggregates) have no snapshot()/order — their stream is the
    // initial whole-value record plus one update per scalar delta (apply()'s
    // batch.scalar branch). v2 supported change-stream capture on aggregates
    // (the documented v2 testing pattern), so connect([]) must work here too;
    // pre-fix this snapshot() read threw "read value(), not snapshot()".
    if (node.kind === 'scalar') {
      this.order = null
      this.out({ type: 'update', key: [], value: this.c((node       ).value()) })
      return
    }
    const snap = node.snapshot()
    const order = node.currentOrder()
    this.order = order ? [...order] : null
    // v2: connect emits the current snapshot as one whole-value update record.
    this.out({ type: 'update', key: [], value: this.c(materialize(snap, this.order)) })
  }

  apply(batch                )       {
    const rowsByKey = new Map                     ()
    for (const d of batch.rows) rowsByKey.set(d.key, d)

    if (this.order !== null && batch.order) {
      // Ordered node: order deltas drive insert/remove records so positional
      // indices are correct at application time (removes descend, inserts ascend).
      for (const od of batch.order) {
        if (od.op === 'orderRemove') {
          const d = rowsByKey.get(od.key)
          this.order.splice(od.index, 1)
          if (d && d.op === 'remove') {
            rowsByKey.delete(od.key)
            if (d.prev !== undefined) // v2: skip undefined-valued removes
              this.out({ type: 'remove', key: [String(od.index)], value: this.c(d.prev) })
          }
        } else if (od.op === 'orderInsert') {
          const d = rowsByKey.get(od.key)
          this.order.splice(od.index, 0, od.key)
          if (d && d.op === 'add') {
            rowsByKey.delete(od.key)
            this.out({ type: 'insert', key: [], value: this.c(d.row), at: od.index })
          }
        } else {
          this.out({ type: 'move', from: od.from , to: od.index })
          this.order.splice(od.from , 1)
          this.order.splice(od.index, 0, od.key)
        }
      }
    }

    // Remaining row deltas (all deltas for unordered nodes; updates for ordered).
    for (const d of rowsByKey.values()) {
      const name = this.order !== null ? String(this.order.indexOf(d.key)) : String(d.key)
      switch (d.op) {
        case 'add':
          this.out({ type: 'insert', key: [], value: this.c(d.row), at: this.order !== null ? Number(name) : d.key })
          break
        case 'remove':
          if (d.prev !== undefined)
            this.out({ type: 'remove', key: [name], value: this.c(d.prev) })
          break
        case 'update': {
          // Field DELETION (W3a) round-trips as v2's nested remove record —
          // an update-to-undefined would be indistinguishable from a real
          // undefined value on the wire; the deleted marker keeps them apart.
          if (d.deleted === true && d.path.length > 0) {
            this.out({
              type: 'remove',
              key: [name, ...d.path.map(String)],
              value: this.c(leafAt(d.prev, d.path)),
            })
            break
          }
          const value = d.path.length ? leafAt(d.row, d.path) : d.row
          this.out({ type: 'update', key: [name, ...d.path.map(String)], value: this.c(value) })
          break
        }
      }
    }

    if (batch.scalar) this.out({ type: 'update', key: [], value: this.c(batch.scalar.next) })
  }
}

// v2 value shape: object-born → plain object; array-born → dense array in order.
export function materialize   (snap                , order                          )          {
  if (order) return order.map((k) => snap.get(k))
  const o                          = {}
  for (const [k, v] of snap) setOwn(o, String(k), v) // a row keyed __proto__ is a field, not the prototype
  return o
}

// v2's connect([]) shape: push records into the given array; the returned
// handle disposes the subscription (the v2 WeakRef-drop idiom is replaced by
// an explicit handle — scopes own it if one is current).
export function connectRecords   (node             , arr                  , opts             = {})                     {
  // attachSettled: the sink CONSTRUCTOR emits the initial whole-value record,
  // so a mid-batch attach defers construction+connect together (clause 7).
  node.assertUsable() // a broken backed source throws now, not at a deferred attach
  // a numbered node's records come through its translator (text keys, rows made)
  return attachSettled(node.runtime, () => {
    const e = outward(node)
    return e.connect(new V2RecordSink(e, (r) => arr.push(r), opts))
  })
}
