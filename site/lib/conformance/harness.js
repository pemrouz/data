// conformance/harness.ts — wrap any node in the conformance kit.
//
// conform(node): every emitted batch is legality-checked, folded by the
// replay sink, and asserted ≡ the node's materialized state — any protocol
// bug fails on the INTRODUCING commit. Every operator's test suite wraps its
// nodes with these; an operator that passes its tests has, by construction,
// also proven its change-stream legal and replayable. Each gives a check to
// call at any later point: the node's state now is the one its batches told
// (born.test.ts: a view cut off keeps the state its last batch told).

import { LegalityChecker } from './legality.js'
import { ReplaySink, deepEq } from './replay.js'
                                                               
                                                 

export function conform   (node             )             {
  const checker = new LegalityChecker   (node.opName)
  const replay = new ReplaySink   (node.opName)
  const order = node.currentOrder()
  checker.init(node.snapshot(), order ?? undefined)
  replay.init(node.snapshot(), order ?? undefined)
  node.connect({
    wantsOrder: true,
    origin: null,
    apply(batch                ) {
      checker.apply(batch)
      replay.apply(batch)
      replay.assertMatches(node.snapshot(), node.currentOrder() ?? undefined, batch.seq)
    },
  })
  return () => replay.assertMatches(node.snapshot(), node.currentOrder() ?? undefined)
}

// Scalar nodes: value-shaped replay (node must expose value()).
export function conformScalar(node                                        )             {
  const checker = new LegalityChecker(node.opName)
  const replay = new ReplaySink(node.opName)
  checker.init(new Map())
  replay.initScalar(node.value())
  node.connect({
    wantsOrder: false,
    origin: null,
    apply(batch                    ) {
      checker.apply(batch)
      replay.apply(batch)
      replay.assertScalar(node.value(), batch.seq)
    },
  })
  return () => replay.assertScalar(node.value())
}

// Deep-equality oracle check: assert a node's materialized state equals a
// naive plain-JS recompute (the independent per-operator oracle).
export function assertOracle   (
  node             ,
  oracle                      ,
  msg = 'oracle mismatch',
)       {
  const actual = node.snapshot()
  const expected = oracle()
  if (actual.size !== expected.size)
    throw new Error(`${msg}: size actual ${actual.size} != oracle ${expected.size}`)
  for (const [k, v] of expected) {
    if (!actual.has(k)) throw new Error(`${msg}: missing key ${String(k)}`)
    // the oracle's equality, by kind (see replay.ts): key order never counts,
    // so a keyed record whose property order is history-dependent still checks
    if (!deepEq(actual.get(k), v))
      throw new Error(`${msg}: value at ${String(k)}: ${JSON.stringify(actual.get(k))} != ${JSON.stringify(v)}`)
  }
}

// The same check for a scalar node: its value() equals a naive recompute.
// conformScalar hears only the batches a node emits, so it cannot see a node
// that should have emitted and did not (its value() then keeps the old one).
// A test calls this after each write to catch that.
export function assertScalarOracle(
  node                                        ,
  oracle               ,
  msg = 'scalar oracle mismatch',
)       {
  const actual = node.value()
  const expected = oracle()
  if (!deepEq(actual, expected)) throw new Error(`${msg}: ${show(actual)} != ${show(expected)}`)
}

// A value for a message: JSON, with a Map's entries, a Set's members and an
// array's holes and named keys shown.
function show(x         )         {
  try {
    return JSON.stringify(x, (_k, v) =>
      v instanceof Map ? { Map: [...v] }
      : v instanceof Set ? { Set: [...v] }
      : Array.isArray(v) && Object.keys(v).length !== v.length ? { ...v, length: v.length }
      : v,
    )
  } catch {
    return String(x)
  }
}
