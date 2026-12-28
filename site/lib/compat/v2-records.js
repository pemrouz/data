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
                                                                     
import { joinPair } from '../kernel/pairkey.js'
import { eachOut, outward,              } from '../kernel/textkeys.js'
                                                  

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

// A path reader's records (W14, api/index.ts connectPath; data 5, D1): the
// v2 records of a subtree, RELATIVE to it, told by the source's path index
// (kernel/paths.ts KeyEntry). What it keeps, as fields, and its delivery,
// one method for all of them, so a reader holds no closure of its own
// (D1's review: the heap a reader holds). data 5, D2: a lens's path link
// makes its c.recs() with it too (api/lens.ts).
export class PathRecords                          {
           out                             
           rest       // the reader's path below the row
           clone                
           origin                    
  constructor(out                             , rest      , clone                , origin                    ) {
    this.out = out
    this.rest = rest
    this.clone = clone
    this.origin = origin
  }

  apply(d               )       {
    const out = this.out
    const rest = this.rest
    const clone = this.clone
    if (d.op === 'remove') {
      const prevLeaf = leafAt(d.prev, rest)
      if (rest.length === 0 || prevLeaf !== undefined) out({ type: 'remove', key: [], value: clone(prevLeaf) })
      return
    }
    if (d.op === 'add') {
      const leaf = leafAt(d.row, rest)
      out({ type: 'update', key: [], value: clone(leaf) })
      return
    }
    // update: relate d.path to our subtree path (rest); a step that is
    // the same value needs no String() of either
    const p = d.path
    let i = 0
    while (i < p.length && i < rest.length && (p[i] === rest[i] || String(p[i]) === String(rest[i]))) i++
    if (i === rest.length) {
      // edit AT or BELOW the subtree — relative key path
      const rel           = []
      for (let j = rest.length; j < p.length; j++) rel.push(String(p[j]))
      if (d.deleted === true) out({ type: 'remove', key: rel, value: clone(leafAt(d.prev, p)) })
      else out({ type: 'update', key: rel, value: clone(leafAt(d.row, p)) })
    } else if (i === p.length) {
      // write ABOVE the subtree (incl. whole-row path []) — diff our leaf
      const oldLeaf = leafAt(d.prev, rest)
      const newLeaf = leafAt(d.row, rest)
      if (Object.is(oldLeaf, newLeaf)) return
      if (newLeaf === undefined) out({ type: 'remove', key: [], value: clone(oldLeaf) })
      else out({ type: 'update', key: [], value: clone(newLeaf) })
    } // else: disjoint sibling path — not ours
  }
}

// data 5, D3: the records of a node of a family of rows in two levels over
// every row (the source, or a view of all of its rows), read through its
// outward (each delta's row text where its key goes, its partition beside
// it, in pair order). It opens with the value get() gives (first, from the
// api), as one update at []. Unordered, each delta one level's record one
// step down: an add an insert at [p] with the row's key in at, a remove at
// [p, r], an update at [p, r, ...path] (a field's remove a remove there).
// Ordered (an az/za over every row, whose value is its rows in order), one
// level's records by place, as for any array value: each row known by its
// pair (joined, kernel/pairkey.ts), since two partitions may hold one row
// key.
export class PairRecords    {
           wantsOrder = true
           origin                    
           out                             
                   c                         
                   order                  // ordered: each row's pair, in order

  constructor(node             , first         , out                             , opts             = {}) {
    this.out = out
    this.origin = opts.origin ?? null
    this.c = opts.clone === false ? ident : sclone
    if (node.currentOrder() !== null) {
      const order           = []
      eachOut(node, (k, _row, p) => order.push(joinPair(p          , String(k))))
      this.order = order
    } else this.order = null
    if (opts.initial !== false) out({ type: 'update', key: [], value: this.c(first) })
  }

  apply(batch                )       {
    const out = this.out
    const c = this.c
    const order = this.order
    if (order === null) {
      for (const d of batch.rows) {
        const p = (d                          ).partition          
        const r = String(d.key)
        if (d.op === 'add') out({ type: 'insert', key: [p], value: c(d.row), at: r })
        else if (d.op === 'remove') {
          if (d.prev !== undefined) out({ type: 'remove', key: [p, r], value: c(d.prev) })
        } else if (d.deleted === true && d.path.length > 0)
          out({ type: 'remove', key: [p, r, ...d.path.map(String)], value: c(leafAt(d.prev, d.path)) })
        else out({ type: 'update', key: [p, r, ...d.path.map(String)], value: c(d.path.length > 0 ? leafAt(d.row, d.path) : d.row) })
      }
      return
    }
    // by place, as V2RecordSink: the order deltas make the inserts, removes
    // and moves at their indices; the updates left go at their row's index
    const pairOf = (d                          )         => joinPair((d                          ).partition          , String(d.key))
    const rows = new Map                     ()
    for (const d of batch.rows) rows.set(pairOf(d), d)
    if (batch.order)
      for (const od of batch.order) {
        const id = pairOf(od)
        const d = rows.get(id)
        if (od.op === 'orderRemove') {
          order.splice(od.index, 1)
          if (d && d.op === 'remove') {
            rows.delete(id)
            if (d.prev !== undefined) out({ type: 'remove', key: [String(od.index)], value: c(d.prev) })
          }
        } else if (od.op === 'orderInsert') {
          order.splice(od.index, 0, id)
          if (d && d.op === 'add') {
            rows.delete(id)
            out({ type: 'insert', key: [], value: c(d.row), at: od.index })
          }
        } else {
          out({ type: 'move', from: od.from , to: od.index })
          order.splice(od.from , 1)
          order.splice(od.index, 0, id)
        }
      }
    for (const [id, d] of rows) {
      if (d.op !== 'update') continue // (an add or a remove comes with its order delta)
      const at = String(order.indexOf(id))
      if (d.deleted === true && d.path.length > 0) out({ type: 'remove', key: [at, ...d.path.map(String)], value: c(leafAt(d.prev, d.path)) })
      else out({ type: 'update', key: [at, ...d.path.map(String)], value: c(d.path.length > 0 ? leafAt(d.row, d.path) : d.row) })
    }
  }
}

// The records of one partition's rows (data 5, D3: a link at a partition
// lens, and the root of a view inside one partition, keyed by row text):
// an add an insert at [] with the row's key in at, a remove at [r], an
// update at [r, ...path] (a field's remove a remove there). (A view inside
// one partition goes through V2RecordSink: its outward gives row texts.)
export function partRecords(diff                              , out                             , c                         )       {
  for (const d of diff) {
    const r = String(d.key)
    if (d.op === 'add') out({ type: 'insert', key: [], value: c(d.row), at: r })
    else if (d.op === 'remove') {
      if (d.prev !== undefined) out({ type: 'remove', key: [r], value: c(d.prev) })
    } else if (d.deleted === true && d.path.length > 0) out({ type: 'remove', key: [r, ...d.path.map(String)], value: c(leafAt(d.prev, d.path)) })
    else out({ type: 'update', key: [r, ...d.path.map(String)], value: c(d.path.length > 0 ? leafAt(d.row, d.path) : d.row) })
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
