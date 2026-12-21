// ops/misc.ts — the remaining scalar/effect/utility family:
//   max/min          — extremum scalars, projection-excluded like sum/avg
//   some/every       — boolean scalars with counter state (v2 empty-set contracts)
//   reduce           — 2-arg general fold (O(N) rebuild) + 3-arg incremental fold
//   distinct         — keyed first-seen-value view with deterministic representative
//   tap              — effect passthrough with v2 param-presence dispatch
//   toValue ('to')   — whole-value projection scalar (v2's .to())
//   keysView/valuesView ('keys'/'values') — incremental key / identity views
//
// v2 IP carried over (see operators/{aggregate,tap,reduce,distinct,to,keys}):
// projection normalization (undefined/null excluded), max/min evict-recompute,
// some/every truthy counters with vacuous-truth empty set, reduce's
// remove(prev)+add(row) inversion (v2's P3 BU2 fallback is CLOSED here — the
// v3 update delta carries prev), assertPlainInit's fail-fast on a reactive
// fold seed, distinct's first-seen representative + promotion-on-removal, and
// tapHasParam's source-inspecting arity dispatch. The v2 verb machinery
// (BR1A/BH1/BF0/positional rebuild fallbacks) has no v3 equivalent: keys are
// stable, membership changes are honest add/remove, order is its own channel.

                                                                                      
import { DataNode, parentKeysThen, parentOrderThen, parentRowThen, setOwn,                         } from '../kernel/node.js'
import { inTextOrder, keyOrderOf, keyText, outward, plainOf, textKeyed3 } from '../kernel/textkeys.js'
                                                   
import { ScalarNode, fieldOf } from './aggregate.js'
import { defineOperator } from './registry.js'
import { V2RecordSink, materialize } from '../compat/v2-records.js'

// ── shared: projection-tracked scalar base ───────────────────────────────────
//
// REPLICATED (not imported) from aggregate.ts's non-exported
// ProjectionAggregate — that file may not be modified, and the pattern is
// small: track a per-row projection in a Map, exclude undefined/null
// projections from the set entirely, and thread (old, new) through a
// subclass `delta`. Kept byte-compatible in behavior so max/min/some/every
// share the sum/avg exclusion semantics exactly.

         class TrackedScalarNode     extends ScalarNode     {
                                 
                                       
                                       

  constructor(
    runtime         ,
    parent              ,
    name        ,
    col         ,
    read                        ,
    reads                           = null, // the fields it declares (BACKING.md section 6)
  ) {
    super(runtime, parent, name, reads)
    this.col = col
    const base = read ?? (col === undefined ? (r     ) => r : (r     ) => r?.[col])
    // Projection normalization: undefined and null are both "not in the set".
    this.projFn = (row     ) => {
      const x = base(row)
      return x === undefined || x === null ? undefined : x
    }
    this.tracked = new Map()
    parent.each((k, row) => {
      const x = this.projFn(row)
      if (x !== undefined) {
        this.tracked.set(k, x)
        this.delta(undefined, x)
      }
    })
    this.cur = this.read()
  }

            applyDelta(d              )       {
    switch (d.op) {
      case 'add': {
        const x = this.projFn(d.row)
        if (x !== undefined) {
          this.tracked.set(d.key, x)
          this.delta(undefined, x)
        }
        break
      }
      case 'remove': {
        const o = this.tracked.get(d.key)
        if (o !== undefined) {
          this.tracked.delete(d.key)
          this.delta(o, undefined)
        }
        break
      }
      case 'update': {
        const o = this.tracked.get(d.key)
        const x = this.projFn(d.row)
        if (x === undefined) {
          if (o !== undefined) {
            this.tracked.delete(d.key)
            this.delta(o, undefined)
          }
        } else {
          this.tracked.set(d.key, x)
          if (!Object.is(o, x)) this.delta(o, x)
        }
        break
      }
    }
  }

  // (old, new): old/new is the row's projection before/after the change;
  // undefined means "not in the set". Called AFTER `tracked` is mutated.
                                                        
}

// ── max / min ────────────────────────────────────────────────────────────────
//
// Incremental on add / improving update (compare against the running
// extremum); evicting the current extremum (a remove or worsening update of
// a row that held it) marks the extremum stale, and the next read() rescans
// `tracked` O(n) — the v2 MaxValue/MinValue recompute-on-publish, made lazy.
// Empty set → undefined. Comparison is the generic `>` / `<` (numbers, Dates,
// strings all work); an incomparable/NaN eviction conservatively rescans.

export class MaxNode     extends TrackedScalarNode     {
                       
                        

  // reads: its column, when given as text; a reactive column passes null
  constructor(runtime         , parent              , col         , reads                           = fieldOf(col)) {
    super(runtime, parent, 'max', col, undefined, reads)
  }

            delta(o         , n         )       {
    if (o !== undefined) {
      if (this.tracked.size === 0) {
        this.best = undefined
        this.stale = false
      } else if (this.stale !== true && !((o       ) < (this.best       ))) {
        this.stale = true // the leaving value may have supplied the extremum
      }
    }
    if (n !== undefined && this.stale !== true) {
      if (this.best === undefined || (n       ) > (this.best       )) this.best = n
    }
  }

            read()          {
    if (this.stale === true) {
      this.stale = false
      let m         
      for (const v of this.tracked.values()) if (m === undefined || (v       ) > (m       )) m = v
      this.best = m
    }
    return this.best
  }

            recompute(snap                      )          {
    let m         
    for (const row of snap.values()) {
      const x = this.projFn(row)
      if (x === undefined) continue
      if (m === undefined || (x       ) > (m       )) m = x
    }
    return m
  }
}

export class MinNode     extends TrackedScalarNode     {
                       
                        

  // reads: its column, when given as text; a reactive column passes null
  constructor(runtime         , parent              , col         , reads                           = fieldOf(col)) {
    super(runtime, parent, 'min', col, undefined, reads)
  }

            delta(o         , n         )       {
    if (o !== undefined) {
      if (this.tracked.size === 0) {
        this.best = undefined
        this.stale = false
      } else if (this.stale !== true && !((o       ) > (this.best       ))) {
        this.stale = true
      }
    }
    if (n !== undefined && this.stale !== true) {
      if (this.best === undefined || (n       ) < (this.best       )) this.best = n
    }
  }

            read()          {
    if (this.stale === true) {
      this.stale = false
      let m         
      for (const v of this.tracked.values()) if (m === undefined || (v       ) < (m       )) m = v
      this.best = m
    }
    return this.best
  }

            recompute(snap                      )          {
    let m         
    for (const row of snap.values()) {
      const x = this.projFn(row)
      if (x === undefined) continue
      if (m === undefined || (x       ) < (m       )) m = x
    }
    return m
  }
}

// ── some / every ─────────────────────────────────────────────────────────────
//
// Boolean scalars with counter state: the projection is `!!fn(row)` (never
// undefined/null, so EVERY row is tracked), `trueCount` counts passing rows.
// some = trueCount > 0; every = trueCount === tracked.size. Empty-set
// semantics match Array.prototype (v2 contract): some → false, every → true
// (vacuous truth). O(1) per delta.

export class SomeNode     extends TrackedScalarNode     {
                                       

  // reads: the column of the column form (W12), which reads that field only
  constructor(runtime         , parent              , fn                      , reads                           = null) {
    super(runtime, parent, 'some', undefined, (r     ) => !!fn(r), reads)
  }

            delta(o         , n         )       {
    let c = this.trueCount ?? 0
    if (o === true) c--
    if (n === true) c++
    this.trueCount = c
  }

            read()          {
    return (this.trueCount ?? 0) > 0
  }

            recompute(snap                      )          {
    for (const row of snap.values()) if (this.projFn(row) === true) return true
    return false
  }
}

export class EveryNode     extends TrackedScalarNode     {
                                       

  // reads: the column of the column form (W12), which reads that field only
  constructor(runtime         , parent              , fn                      , reads                           = null) {
    super(runtime, parent, 'every', undefined, (r     ) => !!fn(r), reads)
  }

            delta(o         , n         )       {
    let c = this.trueCount ?? 0
    if (o === true) c--
    if (n === true) c++
    this.trueCount = c
  }

            read()          {
    return (this.trueCount ?? 0) === this.tracked.size
  }

            recompute(snap                      )          {
    for (const row of snap.values()) if (this.projFn(row) !== true) return false
    return true
  }
}

// ── reduce ───────────────────────────────────────────────────────────────────

// v2's assertPlainInit, ported in spirit: a fold seed is its identity element
// (0, '', {}), not a reactive input. A DataNode init fails fast with guidance.
function assertPlainInit(init         )       {
  if (init instanceof DataNode)
    throw new Error(
      'data: reduce(): init must be a plain value or a thunk, not a reactive node — ' +
        'a fold seed is its identity element, not a reactive input. For a reactive ' +
        'base, derive it upstream (filter/gt/between) and fold the derived view.',
    )
}

// Small NaN-aware structural equality for the incremental fold's emission
// cut-off (a fold that mutates its accumulator in place keeps the same
// reference, so Object.is alone can never legally emit — we emit a
// structuredClone and cut off on deep equality instead).
//
// Both sides are structuredClones, so every object here is a plain object, an
// array or a built-in, with this realm's own prototype for its kind (a class
// instance or an object with no prototype comes back as a plain object, a
// subclass of Array or Map as a plain Array or Map; a function or a symbol made
// the clone throw). Two objects of different kinds never match: a Map never
// equals a plain object, an Int8Array never equals a Uint8Array. Then each kind
// compares its contents:
// - an array item by item, where a hole is not an undefined. Once a hole
//   shows up, only the items are compared, by every() and forEach(): they
//   step over a hole about three times faster than an index loop does, but
//   they still step over every slot, so a sparse array costs about its
//   length, not its items (one item at index 100 million: about 11 s a
//   settle that says the same, as before lane 17; its third review). Then,
//   once the items matched, its named keys
//   (h.total = 3, h["01"]), which structuredClone keeps and value() shows,
//   by Object.keys (see namedEq): that costs more than the items do, on an
//   unchanged fold (see What it costs);
// - a plain object by its own keys, in any order, where a missing key is not
//   an undefined one, and an own "__proto__" key is not the prototype that
//   reading that name on the other side gives;
// - a String object by its value, in one string compare: a clone of one
//   keeps its characters as its own keys and no other key, so its value says
//   all. Its characters still count as its values (see BUDGET and FLAT): a
//   clone keeps a String object shared, and comparing one costs its length
//   on each path to it. Besides a String object, a clone gives own keys
//   only to a plain object, an array and a typed array, and any other kind
//   with own keys would compare by those keys;
// - a typed array by its items, by index (so two empty ones of the same kind
//   are equal), and by them only: its offset into its buffer and the bytes
//   outside its view are not compared, as util.isDeepStrictEqual does not
//   compare them, and nor is its buffer, so not even a fold compared as a
//   graph shows which typed arrays share one buffer. A typed array on a
//   SharedArrayBuffer shares its memory with every clone, so two clones of it
//   always hold the same items: a change to them is never emitted, though
//   value() shows it at once;
// - a Map by its entries and a Set by its members, in any order (so when only
//   the order moves, nothing is emitted, and value() keeps the old order until
//   the next real change). A key or a member that is an object has a new
//   identity in every clone, so a Map or a Set that holds one is walked in
//   insertion order instead: the same entries in a new order then count as
//   changed;
// - a Date by its time (two invalid Dates are equal, as NaN is to NaN here);
// - a Number, a Boolean or a BigInt object by its value, with Object.is, as
//   an item (so -0 is not 0): a clone of one keeps no own key, so its value
//   says all;
// - any other kind with no own keys (a RegExp, an ArrayBuffer, a DataView, an
//   Error) keeps its contents where Object.keys cannot see them, so it counts
//   as changed: the cut-off may emit an unchanged one, never hide a change.
//
// What "the same" means. The first walk reads the two clones by their paths:
// it says the same when every path through them reads the same, as
// util.isDeepStrictEqual does on data with no cycle. On the road most folds
// keep (BIG_PARTS, see ROADS) it notes only the pairs whose compare counted
// more than NOTE_AT values (see FIRST), so it does not see a change only in
// which small objects are shared: { l: c, r: c } and { l: c1, r: c2 }, with
// c1 and c2 equal to c, read the same on every path. When c counts more than
// NOTE_AT values, the walk notes it, and that change is emitted; on the road
// that notes every part (EVERY_PART), so it is for any c that holds a value.
//
// A clone keeps a cycle (a tree whose nodes link back to their parent), and the
// first walk would follow it until the stack overflows. A clone also keeps a
// shared object, and the first walk meets it once for each path to it: it
// compares it once and notes it when it counts more than NOTE_AT values, but
// a smaller one again on each path, so the paths through small parts can
// still grow as 2 to the power of the depth. So it gives up once it is more
// than DEEP levels down, or once it has counted more than BUDGET values (each
// item, own key, entry or member, and a long string's characters, once for
// each path to it that the note does not cut short), and sameClone walks
// again. The second walk pairs each object of either clone with the one
// object of the other clone it is first compared with, and notes the pair,
// unless the object is small: FLAT (16) values or fewer, at most one of them
// an object, and that one flat: FLAT values or fewer, none of them an object
// (see FLAT). Meeting a noted pair again counts as equal, and meeting one of
// the two with another partner counts as changed. A small object is compared in full each time the
// walk meets it, unless it is the last one of its kind that the walk began to
// compare, with the same partner (see keep). So when the second walk says the
// same, its notes match each object of one clone that is not small with
// exactly one object of the other, link for link, and each small object reads
// the same on every path to it:
// the two clones are the same graph with the same contents, except that the
// walk does not see which small objects are shared. A pair met again while
// its first comparison is still running cannot hide a difference: any
// difference anywhere makes the whole answer false, because every function
// below returns false as soon as one inner comparison does. Each object on a
// cycle holds the next one, which holds another, so none of them is small,
// and the walk ends. So an unchanged cyclic fold stays silent,
// and a ring of one node that becomes a ring of two equal nodes re-emits,
// though every path reads the same. A fold with a cycle, more than DEEP
// levels deep, or counting more than BUDGET values, is compared as a graph,
// then, and any other fold by its paths. A reduce whose first walk gave up
// starts its next settles with the noted walk, though (see sameClone), so for
// up to LAST_WAIT (1024) settles after that, a fold back under the budget is
// compared as a graph too, and pays the noted walk's price, which is more than
// the first walk's on such a fold (see sameClone).
//
// A clone can also be deeper than any walk here can follow: structuredClone
// copies a chain of 4800 nested Maps, while the walk overflows the stack
// after about 1300. Or it can hold more objects that are not small than the
// note can: a Map holds at most 2^24 entries (16777216), and the walk's note
// is two Maps, each with one entry for every pair it notes. An object that
// holds two objects is not small, so a fold of 16.8 million rows that each
// hold two objects reaches it. Then the cut-off counts the fold as changed,
// so it never stops the view. Named keys walk the fold further than items do:
// arrays whose named keys link back up the fold (a parent link) make a cycle,
// so such a fold is compared as a graph once its first walk gives up at DEEP,
// and a chain of arrays linked by named keys deeper than the stack (about 1300
// on the second walk) counts as changed on every settle.
//
// In short: the cut-off may emit an unchanged fold, and the only changes it
// does not emit are which objects of NOTE_AT values or fewer a fold compared
// by its paths shares (once its first walk notes every part, see ROADS, only
// which objects that hold no value, such as {} or a Date, it shares), which
// small objects a fold compared as a graph shares,
// a new order of a plain object's keys, or of a Map whose keys, or a Set whose
// members, are all primitives (value() keeps the old order until the next
// real change), a typed array's offset and the bytes outside its view, which
// typed arrays share one buffer, and the items of a typed array on a
// SharedArrayBuffer.
//
// What it costs. On a fold with no shared object and no cycle, under DEEP
// levels deep and BUDGET values, each item and entry is compared once. On a
// deeper or a bigger one, the second walk compares again all that the first
// walk compared before it gave up, so each is compared at most twice. The
// first walk notes a pair whose compare counted more than NOTE_AT values (see
// FIRST), so it pays again only for paths to parts of NOTE_AT values or fewer:
// a part that N paths share costs N + S counted values. A fold that links one
// object twice at each level used to cost 2 to the power of its depth (24
// levels: past BUDGET, 94 ms) and costs about twice its depth now (416
// counted values, 0.1 ms), and a Map of tasks that each link the two tasks
// before them, which cost about 1.6 to the power of their number (23 tasks:
// 785568 counted values, 48 ms), about 5 a task (4983, 1.0 ms), and once the
// reduce takes the road that notes every part (see ROADS), each task once
// (about 0.1 ms). On a cycle
// the first walk still goes round until it is DEEP
// levels down, comparing everything before the back link at each turn: a Map
// of 10000 numbers that links to itself costs about 100 times the same Map
// with no link. All the numbers below are the cut-off alone unless a whole
// settle is named, one tree per process; the old code (6b86b80) never looked
// inside a Map or a Set, so for those it is not a fair base, and round 7's
// code (a217796) is named instead.
//
// The named keys' price. Seeing an array's named keys takes Object.keys of
// the array, and no cheaper way exists in JavaScript: every listing of an
// array's keys lists its index keys first, a string for each, and V8 takes
// its fast path (the enum cache) only for an object that holds no items. A
// listing costs about 150 to 300 ns for the call and 15 ns an item, and about
// 80 ns an item past the 16000 or so index strings V8 keeps cached. So the
// cut-off alone, on a settle that says the same, costs this many times what
// it cost before named keys were seen (e1ccdb7), listing the new side alone,
// and in brackets both sides, as on the first such settle after an emit
// (lane 17's second review, three passes, one tree per process): 8 numbers
// 5.2 (9.4), 64 numbers 3.6 (6.0), 1000 numbers 3.9 (7.5); past the cached
// index strings, 20000 numbers 12.9 (20.7) and 200000 numbers 9.1 (20.3:
// 15 to 28 ms where the code before took 1.6 to 2.6, and 31 to 41 ms on both
// sides where it took 1.4 to 3.1); 100 rows [i, i + 1] 4.5 (8.1), 150000
// rows [i, [i], [i]] 6.4 (10.2), and 100000 rows { id, n }, whose rows are
// not arrays, 2.0 (2.4). Round 1 measured 3.2 to 3.7, and about 6 on both
// sides, on arrays of 8 to 1000 numbers. A walk lists only once it has said
// the same (see LATER), so the price falls on a settle that says the same,
// and on a settle that changes the fold only for the new side's arrays of
// FLAT items or fewer before the change, after a settle that said the same,
// or, while the old way is on (see LATER), for both sides of each array
// before the change, on at most 16 updates in a row. On a whole settle of a
// real reduce (the source write, the commit, the clone and the cut-off), the
// medians of three passes of the code before named keys were seen (e1ccdb7)
// against this code, one
// tree per process, with an A/A copy of this code that read within 0.15 of
// it, and within 0.4 on the writes that take turns (lane 17's second round,
// bench.ts in its scratch; the box swings two to three times):
// - a settle that says the same, which lists the new side alone: 1.19 times
//   at 8 numbers (2.8 to 4.0 us against 3.2 to 4.8), 1.33 at 64, 1.37 at
//   1000 (39 to 54 us against 54 to 74), 1.47 on 100 rows [i, i + 1], 1.10 on
//   100 rows { id, n } in an array, 1.31 on 150000 rows [i, [i], [i]] (228 to
//   238 ms against 294 to 359), 1.10 to 1.12 on 100000 rows { id, n } and on
//   a Map of 100000 rows that each hold a 2-item array; and past the cached
//   index strings, 2.58 at 20000 numbers, 2.53 at 200000 (8.3 to 10.5 ms
//   against 20.7 to 26.7) and 2.43 at 999999 (38 to 41 ms against 93 to 100).
//   Those are the medians of round 2's passes. The listing's price swings with
//   the box: across lane 17's A/Bs these three run 2.2 to 3.0 times on a
//   quiet box (load under 3), and up to about 5 times under load (the third
//   review, at load 2 to 2.4: 2.5 to 5.4 on 999999 numbers).
//   The first settle, and the first after an emit, list both sides.
// - a settle that changes the fold after its arrays: 0.95 to 1.11 on thirteen
//   shapes (the medians of the passes), on either walk: an array of 999999
//   numbers, one value past the budget, so compared by the noted walk, 0.99
//   (passes 0.97 to 1.35; 49 to 66 ms against 49 to 90); a fold past the
//   budget that holds 200000 numbers or 50000 rows [i, [i]], 1.07 to 1.09.
//   Round 1, which listed in place: 1.05 to 1.81, 1.77 on the 50000 rows past
//   the budget, and 3.7 to 4.3 on arrays of 20000 to 999999 numbers. While
//   the old way is on, such a settle pays round 1's price, for at most 16
//   updates in a row (see LATER).
// - writes that take turns between a settle that says the same and one that
//   changes the fold: the one that changes it lists nothing and publishes a
//   clone no walk listed, so the next lists both sides: a pair costs 1.36
//   times at 1000 numbers, 1.66 on 100 rows [i, i + 1], 2.53 at 200000
//   numbers (15 to 16 ms against 39 to 46) and 1.09 on 100000 rows { id, n };
//   on many small arrays, 1.55 on 150000 rows [i, [i], [i]] (482 to 651 ms
//   against 864 to 892) and 1.70 on 50000 rows [i, [i]] past the budget (109
//   to 113 ms against 185 to 188; lane 17's second review). The settle that
//   says the same right after an emit must list both sides, so it puts off
//   every array, small ones too (see LATER): that is what lets an update
//   that changes the fold right after an emit list nothing. On many small
//   arrays it makes a pair cost 1.08 to 1.28 times round 1's code, which
//   listed them in place.
// A refusal of named keys would cost the same: to refuse one, the cut-off
// must find it, on every settle, since a fold can add one on any update.
//
// The first walk's price. BUDGET bounds what it walks: it counts at most
// BUDGET values, about 60 to 70 ms of work here. With the note, a fold reaches
// that by its own size, by a cycle walked round until DEEP, or by repeats of
// parts of NOTE_AT values or fewer, not by repeats of a bigger part. A fold
// that counts just under BUDGET never gives up, so it pays that on every
// settle; that is now mostly a fold of about a million values of its own,
// which costs that much to compare anyway (an array of 999999 numbers pays
// more on a settle that says the same: its listing, about 2.2 to 3.0 times a
// whole settle on a quiet box, 93 to 100 ms against 38 to 41 in round 2's
// passes; see The named keys' price). A fold that counts more gives up,
// and the reduce remembers it (see sameClone): it pays the first walk once in
// 17 to 1025 settles, not on each, but once it is back under the budget it
// pays the noted walk until the next retry. Linked tasks no longer give up:
// on BIG_PARTS (see ROADS), 23, 28 and 60 tasks cost the cut-off 1.0, 1.0
// and 1.6 ms (before, 48, 63 and 55 ms, the last two by giving up). But that
// is on every settle, where the code before paid 0.06 to 0.1 ms on most
// settles of 28 and 60 tasks, since its noted walk ran there after a give-up:
// over 1100 settles BIG_PARTS cost 1.1 to 2.7 times as much (lane 17's third
// review). So the reduce takes the road that notes every part from their
// second settle (see ROADS): 1100 whole settles in a row of 28 and 60 tasks,
// median 0.09 to 0.30 ms against the code before's 0.08 to 0.32 (on
// BIG_PARTS alone, 0.55 to 2.6), the slowest 6 to 15 ms (before, 68 to 129,
// its retries), and 129 to 429 ms in all against 522 to 1213 (on BIG_PARTS
// alone, 688 to 3077); 23 tasks 0.25 to 0.29 ms a whole settle, against 57 to
// 77 before and 1.9 to 2.9 on BIG_PARTS alone (round 4's ab4-r4final.log,
// three passes, one tree per process, load 1.2 to 4; lane 17's round 5, on
// its rule, two passes at load 1.3 to 2: 28 tasks median 0.085 to 0.09 ms
// against 0.081 to 0.082, 121 to 127 ms in all against 507 to 515; 60 tasks
// 0.166 to 0.17 against 0.16 to 0.166, 228 to 236 against 600 to 627). And
// since round 5 the same holds when updates change the tasks too (whole
// settles, two passes, the code before in brackets): every 5th update
// changing the last task, 3075 updates, 60 tasks median 0.165 to 0.172 ms
// (0.129 to 0.163), 621 to 638 ms in all (833 to 1113), 28 tasks 0.078 to
// 0.082 (0.073 to 0.076), 300 to 336 ms (758 to 825); the same at a random
// task, 60 tasks 0.171 to 0.173 (0.152 to 0.164), 609 to 615 ms (998 to
// 1117); three updates in ten, 60 tasks 0.163 to 0.222 (0.153 to 0.2), 589
// to 840 ms (1053 to 1379); every update, 2050 of them, 60 tasks 0.134 to
// 0.157 (0.147 to 0.22), 326 to 394 ms (885 to 1210), 28 tasks 0.068 to
// 0.076 (0.069 to 0.079), 100 tasks over 300 updates 0.28 to 0.30 (0.29 to
// 0.30) and 400 tasks 1.06 to 1.07 (1.1 to 1.13). Round 4's rule paid up
// to 1.5 ms there (60 tasks, every 5th update: 1.34 to 1.51; every update:
// 1.0 to 1.2), 1.9 on 100 tasks and 7.3 to 7.6 on 400 (lane 17's fourth
// review; round 5's ab5.log). Through fero, the event
// loop's busy time for one write to
// a field the fold does not read (performance.eventLoopUtilization, which no
// timer floors, with the reduce's view held: since V4-82 fero releases a view
// nothing holds, so round 1's probe, which dropped it and timed two timer
// ticks, saw the cut-off only until the collector ran), the median of 60
// writes: 23 tasks 0.75 to 0.83 ms (the code before 45 to 53 on every write,
// BIG_PARTS alone 1.4 to 1.5), 28 and 60 tasks 0.64 to 0.90 (the code before
// 0.64 to 0.93 and 55 to 86 ms on its retries, writes 1, 18 and 51; BIG_PARTS
// alone 1.35 to 2.72); at most 7 to 15 ms on any write, and 51 to 77 ms over
// the 60 (the code before 250 to 280, BIG_PARTS alone 97 to 196; round 4's
// ft4/run2.log, three passes, load 1.1 to 1.4; round 5 on its rule, two
// passes: 0.53 to 0.77 ms on 28 and 60 tasks, against the code before's 0.54
// to 0.78; with every 5th of 300 writes changing the last task, 0.45 to 0.61
// on the others and 0.30 to 0.36 on those, against 0.46 to 0.55 and 0.28 to
// 0.36, at most 5.6 to 11.4 ms, against 58 to 71 on the retries; with every
// write changing it, 0.30 to 0.32 against 0.30 to 0.37; ft5/run5.log).
// The cyclic Map of 10000
// numbers cost 47 ms on a settle that tries the first walk and 0.6 ms on the
// others (measured before the note; the note does not change a cycle).
// What the note costs a fold that shares nothing: nothing while it notes
// nothing, and once it holds a pair, a lookup or two for each object the walk
// meets after that. A binary tree of 8191 small plain objects notes its
// subtrees of more than NOTE_AT values and then pays those lookups: 1.2 to 1.4
// times the cut-off alone before the note (1.14 to 1.58 ms). On rows of plain
// objects or Maps of rows, the container of the rows is noted only after its
// rows, so they pay nothing.
// Long strings. A primitive string longer than LONG (64) characters counts one
// more value for each LONG of its characters, on the first walk. A clone
// copies a string at each place it sits, so comparing one costs no more than
// copying it did, except a string inside a shared object, which the walk used
// to compare once for each path to that object, at its length each time,
// uncounted: 20000 rows that share one { body } of a million characters cost
// the cut-off 1.9 to 2.3 s a settle in an array or a Map (1.7 to 3.6 s in
// reviews 11 and 12; their clone 25 to 43 ms), and the first walk never gave
// up there. Now the object that holds the string counts it (15625 more
// values), the walk notes it and compares it once: 5.6 to 8.4 ms. The same for
// a string that is an array's item or named key, a Map's key or value, or a
// Set's member (a small Map that 20000 rows share, holding one such string:
// 2.0 s to 6.3 ms), also where a Map or a Set is compared side by side, from
// its first object key or member on (see mapOrder): 20000
// rows that share Map [[{ k }, 0], ['body', a string of a million
// characters]] took 1.9 to 2.0 s a whole settle while mapOrder did not count
// it (lane 17's first review), and take 32 to 46 ms (2000 rows: 300 ms to 4
// to 6 ms). The second walk does not count a string's characters:
// { body } is flat for it, so after a give-up it compares one shared { body }
// once (the kept pair, see keep), but two or more met in turn once for each
// path (2000 rows that share two in turn, of a million characters each: about
// 0.2 s for the noted walk alone). A String object's characters count on both
// walks (see deepEq): 20000 rows that share one String object of a million
// characters cost 36 ms.
//
// The noted walk's price. It goes into each object that is not small once,
// and into a small object once for each path to it from one of those or from
// the top: at most 2 objects and 2 * FLAT values for each value one of those
// holds (see FLAT), unless it is a pair it kept (see keep). For each object it
// meets, it adds two lookups in its note and the small check, which reads no
// more than comparing the object does. For each object it notes, it adds two
// writes to the note: the dearest part, and dearer as the note grows. So the
// price rises with the share of objects noted and, where that share is high,
// with the fold's size. Past BUDGET, at about a million values, against this
// code with no budget (b575268), on a settle that tries the first walk (on
// the others its 60 to 70 ms come off):
// - rows of flat or small objects that share none ({}, [], { a }, [i, i],
//   { a, kid: { b } }, [i, [i]], a Map of { id, tags }, a Set of { a }): 1.5
//   to 3.0 times, and 0.88 to 1.07 times round 9's code (d2db02d);
// - rows that hold two objects or more ({ a: { b }, c: { d } }, { id, tags,
//   meta: { t } }, 16 flat objects), which round 9's rule left small and this
//   one notes: 2.9 to 3.9 times, which is what round 7's code paid (0.96 to
//   1.15 times it), and 1.0 to 3.6 times round 9's: a million [i, [i], [i]]
//   take 0.86 s against 0.24 s (round 7: 0.76 s);
// - objects of 17 values and rows a level deeper: 4.3 to 4.6; chains of
//   one-slot arrays, nearly every object noted: 12 to 16. Round 8 measured
//   the chains at 17 to 24 times at four million values and 21 to 24 at eight
//   (8 to 10 s). Seeing named keys adds the listing of the new clone's arrays
//   on a settle that says the same (see The named keys' price): 20000 chains
//   of 30 one-slot arrays past the budget, 1.08 to 1.18 times the code before
//   named keys were seen (1.04 to 1.28 s a whole settle against 0.94 to 1.09,
//   the medians of three passes; lane 17's second review).
// A whole unchanged settle, where structuredClone takes most of the time:
// review 7's four rows 0.62 to 0.85 times round 7's code (round 9: 0.60 to
// 0.98) and 1.03 to 1.37 times the old code; rows that hold two objects 0.97
// to 0.98 times round 7's.
// Shared objects. Many paths in a row to one small object cost it once: a
// million paths to one { a, kid: { b } } take 21 to 22 ms (round 7's code,
// which noted that row, 30 ms; the old code 190 ms). Paths that alternate
// between shared small objects cost on each path what a copy would: at most
// 2 objects and 2 * FLAT values. Per path, past BUDGET: 0.4 µs for
// { a, kid: { b } }, 0.5 µs for { at: Date } or the largest small array, and
// 2.0 to 2.35 µs for the largest small plain object or Map (FLAT values, one
// of them a flat object of FLAT). Round 7's code never noted a flat object
// either, and its own worst, flat objects of FLAT values in turn, costs 0.3
// µs for arrays and 1.0 to 1.15 µs for plain objects and Maps: so the worst
// here is 1.6 to 2.3 times round 7's worst (2.5 µs against 1.1 in a fold
// whose note holds a million objects). On the very same shapes round 7's code
// noted the small object and paid 0.14 µs. A small Map whose one object is a
// key costs more: 2.1 to 3.1 times round 7's worst (review 10 and round 11, at
// load 5), the most when that key comes last, since mapEq then meets it out of
// place and walks the Map again in insertion order. A small object that holds
// a String object of FLAT characters or fewer compares it in one string
// compare: 0.4 to 1.7 times round 7's worst, a Map keyed by one the dearest
// (round 11; before, it listed the String object's keys, 4 to 7 times round
// 7's worst). Round 7's code noted such a holder, so on the very same shape
// it paid 6 to 11 times less. An object that holds two objects
// or more is noted, so meeting it again costs two lookups: 100000 paths that
// alternate between two Maps of 16 flat objects, two of 16 flat keys and
// values, or two objects of 16 flat objects take 29 to 39 ms (round 7's code
// 39 to 42 ms; round 9's, which left them small, 2.2 to 3.6 s), and 3 to 4
// ms once the first walk has given up; 16 Dates, 16 {}, or Maps of 16
// {} -> {} or Date -> Date in turn, 0.89 to 1.06 times round 7's code.
//
// The kind check is cheap on purpose (this runs on every settle, over the whole
// accumulator). `constructor` is an inherited, cached read; only when it
// differs are the prototypes read. In a clone only a plain object or an array
// can have an own `constructor` key (and an array leaves deepEq before this
// check), and its value is never a function, so the same `constructor` on both
// sides means the same kind, and `constructor` is String for a String object
// only. A typed array goes to viewEq, and a String object is compared by its
// value, before Object.keys (a plain object, whose constructor is Object,
// skips the first check, and the second is one compare; see deepEq for why
// the two are apart). A Map, a Set, a Date and a Number, Boolean or BigInt
// object have no own keys once cloned, so their kind is looked at only after
// Object.keys comes back empty.
// Before it walks into a pair of values, each loop compares them with
// Object.is, the rule deepEq starts with: most of an accumulator is numbers
// and strings, and that skips a call for each equal one.

// How many levels the first walk goes down before it gives up. A fold is
// rarely more than a few levels deep, and a stack of DEEP levels is small.
const DEEP = 100
// How many values the first walk counts before it gives up too. It counts the
// items of an array (every slot of a sparse one, since the walk steps over
// each slot) and of a typed array, the own keys of an object, the entries of
// a Map, the members of a Set and the characters of a String object, as it
// enters each one, and again on each path it meets one by, unless it noted
// the pair (see FIRST). It counts an array's named keys too, and one more
// value for each LONG characters of a primitive string longer than LONG.
// That is the walk's work, and a repeat is what makes it grow. Of the 19 folds
// the cut-off's cost was measured on, every one with no cycle counts less:
// the biggest, a Map of 300000 numbers or of 100000 { sum, n }, counts 300000.
const BUDGET = 1_000_000
// What the first walk has left of BUDGET (only the first walk counts). A field
// of one object measured a little cheaper to write than a module `let`. And
// the first walk's road (see ROADS): it notes a pair once comparing it has
// counted more than `at` values, NOTE_AT or 0 (or -1 on a measure of
// BIG_PARTS, which notes as AGAIN says); `hits` counts its lookups that met a
// noted object again, and `objects` what it cost: one for each pair of
// objects it compared, and NOTE_W for each pair it noted. A first walk that
// measures the other road (see ROADS) gives up once that passes `cap`, which
// is Infinity on every other walk.
const budget = { left: 0, at: 0, hits: 0, objects: 0, cap: Infinity }
const GIVE_UP = Symbol('deepEq: the first walk gives up')
// FIRST: the first walk's note. A clone keeps a shared object shared, and the
// first walk, which reads the two clones by their paths, used to meet it once
// for each path to it and compare it in full each time: 23 tasks that each
// link the two tasks before them counted 785568 values (50 to 100 ms) though
// they hold about 120, and 20000 rows that share one { body } of a million
// characters cost 1.7 to 3.6 s a settle, since a string's characters did not
// count and the walk never gave up. So the first walk keeps a note of the
// pairs worth noting: once comparing a pair has counted more than NOTE_AT
// values and found them the same, it notes the pair (ab maps the first
// clone's object to the second's, ba the other way), and meeting it again
// counts as the same, for a lookup, and counts nothing against BUDGET. And a
// primitive string longer than LONG characters counts one more value for
// each LONG of its characters (it costs its length to compare), so an object
// that holds a long string is noted too. On the road most folds keep
// (BIG_PARTS, see ROADS), a pair that counts NOTE_AT values or fewer is not
// noted: comparing it again costs no more than noting it (two writes to two
// Maps), and a big fold is mostly such pairs. On EVERY_PART every pair that
// counts a value is noted.
// That is safe:
// - a pair is noted only once its compare has ended and found the same.
//   The walk compares paths, and the clones do not change while it runs, so
//   comparing the pair again would find the same again: every path below it
//   reads the same (each lookup made on the way met a pair noted the same
//   way, by induction). So counting it as the same when met again hides
//   nothing;
// - the walk pairs objects along the same paths in both clones, so a fold
//   whose sharing did not change meets each noted object with its one
//   partner only. Meeting a noted object with another partner means the two
//   clones share differently there (one object on two paths in one clone,
//   two in the other): that counts as changed, so it is emitted, never
//   hidden, where comparing the two by their paths would say the same if
//   the copies are equal;
// - nothing else changes. A pair met again while its compare is still
//   running (a cycle) is not noted yet, so the walk follows it as before,
//   until DEEP. The top pair is not noted: the walk meets it once.
// What it costs and what it bounds:
// - a walk that has noted nothing reads no note: one test of firstNote.ab for
//   each object. On BIG_PARTS most folds note nothing until a part counting
//   more than NOTE_AT values has been compared, and a pair is noted after the
//   fact, so a fold made of small rows notes its rows' container at the end.
// - once the note holds a pair, each object the walk meets costs a lookup in
//   ab, and in ba when ab has no entry (a Map has no entry for an object it
//   never saw, so a miss is cheap), and each noted pair two writes.
// - a part that N paths share costs N + S counted values, not N x S: its S
//   values once, and a lookup on each other path (1000 paths to one array of
//   900 numbers: 901000 counted before, 1900 with the note). On BIG_PARTS
//   (see ROADS) a part of NOTE_AT values or fewer is compared on each path,
//   as before the note: at most NOTE_AT values a path, and BUDGET bounds all
//   of it.
// - the note holds at most BUDGET / NOTE_AT pairs at each level of the walk
//   (the pairs noted at one level count apart), and the walk goes DEEP levels.
//   On the road that notes every part (EVERY_PART, see ROADS), each noted
//   pair counted at least one value of its own (an object that holds anything
//   counts its items, keys, entries or members), so the note holds at most one
//   pair for each value counted: BUDGET in all.
// - the second walk is as before: it keeps its own note, and it notes every
//   object that is not small (see FLAT).
// On BIG_PARTS (see ROADS) the first walk notes a pair once comparing it has
// counted more than NOTE_AT values and found them the same (see FIRST).
// Smaller compares stay unnoted there.
const NOTE_AT = 256
// A primitive string longer than LONG characters counts one more value for
// each LONG of its characters, on the first walk (see FIRST).
const LONG_SHIFT = 6
const LONG = 1 << LONG_SHIFT
// The first walk's note (see FIRST): ab maps each noted object of the first
// clone to its partner in the second, ba the other way. null when the walk
// has noted nothing yet, which is most walks: then it reads no note at all.
// memo is null too, but on a measure of BIG_PARTS (see AGAIN): for each noted
// object of NOTE_AT values or fewer, which BIG_PARTS would compare again,
// what comparing it counted, in one number: its pairs of objects (from bit
// 16), its values (bits 7 to 15), and how many levels below it the deepest
// object it met sits (bits 0 to 6).
const firstNote                                                                                                       = {
  ab: null,
  ba: null,
  memo: null,
}
// On a measure of BIG_PARTS (see AGAIN), at each depth: what the walk had
// counted (objects) as it began the pair it compares at that depth, and how
// many levels below that depth the deepest object met there so far sits
// (height, -1 for none yet).
const walked = { objects: new Array        (DEEP + 2).fill(0), height: new Array        (DEEP + 2).fill(-1) }
// On the second walk, each object of either clone that is not small (see FLAT)
// and the one object of the other clone it was first compared with: ab for
// the first clone's objects, ba for the second's. Then the last pair the walk
// began to compare whose first object is small and holds an object (sa, sb),
// and the last whose first object is flat (fa, fb): see keep.
             
                         
                         
                   
                   
                   
                   
 

// What a reduce remembers of its cut-off: how many more settles start with
// the noted walk (noted), and how many the next first walk that gives up
// sets (wait), see sameClone; which road its first walk keeps to (road), and
// how many more first walks keep to it before the other road is measured
// (stay), see ROADS.
                                                                                                        
// The named keys of the published clone's arrays (see namedEq). plain: this
// settle's first clone, the one the reduce published, holds no array with a
// named key, as a whole listing of it found (the reduce's own plain, copied
// in by sameClone). saw: this walk listed an array of the first clone that
// has one. later: the first walk puts off listing the arrays it matched until
// it has said the same (see LATER); both: one of those arrays holds named
// keys on both sides, so the listings cannot answer alone.
const named = { plain: false, saw: false, later: false, both: false }
// LATER: each walk puts off listing the arrays it matched (see namedEq) until
// it has said the same: every one when both sides must be listed (the
// published clone is not known to hold no named key), and otherwise, when
// only the new side is, each of more than FLAT items. So a walk that finds a
// change lists no array then, or only the small arrays of the new side before
// the change, unless the old way is on (see the last point below). Before, it
// listed every array it matched before the change, and both sides of each on
// every settle after an emit: a fold that changes v after an array of 200000
// numbers paid about 4 times the code before named keys were seen, and so
// did one after an array of 999999 numbers, one value past the budget, which
// the noted walk compares. A small array is listed in
// place when only the new side is, as before: its listing is cheap, and
// putting them all off cost a settle that says the same 3 to 33 in a hundred
// more on 150000 rows of [i, [i], [i]] and 3 to 17 on 100 rows of [i, i + 1]
// (three passes, lane 17's second round). That is safe, and each walk's
// answer is what it was:
// - namedEq does one of two things with two arrays whose items matched. When
//   neither lists more keys than it holds items, it only lists them: the walk
//   then goes on as before, since it goes into nothing there, and it notes or
//   keeps nothing there (the noted walk notes an array only for its named
//   keys). When one does, it says changed (the two list another count), or
//   compares the named keys in place (the same count on both sides). When only
//   the new side is listed, it only lists, and says changed if that side holds
//   a named key. So a walk that puts off some listings makes the same compares,
//   counts, notes, kept pairs and lookups as the walk that lists in place
//   would make if every array it put off held no named key; where it lists in
//   place, it does what that walk does.
// - when such a walk finds a difference, the two clones differ there: in a
//   value or a kind, or a part it noted is met with another partner (they
//   share differently). Either is an emit, the allowed direction, so it may
//   say so without listing anything.
// - when it says the same, listLater lists what namedEq would have listed.
//   If no array holds a named key, that walk was the walk that lists in
//   place, and its answer stands. If one side of an array holds a named key
//   the other lacks, they list another count: changed, as namedEq says. If
//   both sides hold named keys, the walk did not compare them, and it noted
//   pairs as if they matched: its answer cannot stand, and nor can its note.
//   So compare walks the fold again from the top, the old way, which lists
//   and compares named keys in place, with a new note and, on the first walk,
//   a whole budget. Its answer is the answer. (The first walk may give up on
//   that second try where the first try did not, since it now counts the
//   named keys too: then the noted walk follows, as on any give-up.)
// - a fold that keeps named keys on its arrays would then pay two walks on
//   every settle that says the same. So once the old way has had to follow,
//   the reduce keeps to it (walks.inline) until a walk that says the same
//   meets no named key on the published clone, or until OLD_WAY (16)
//   updates in a row change the fold (see sameClone). The old way lists both
//   sides of each array before the change on an update that changes the
//   fold, and helps only an update that says the same. Without the second
//   end, a fold whose named keys left and that then changed on every update
//   never said the same, so it kept the old way for good: an array of 200000
//   numbers before v cost 73 to 84 ms an update against 12 to 16 on a fold
//   that never held one (lane 17's second review, at load 5 to 9). Now it
//   pays that on 16 updates, then 8.6 to 10.1 ms, where the code before this
//   end (e1c38bf) took 37 to 43 (7.4 to 8.7 on the fold that never held
//   one), and a fold that keeps its named key and changes on every update
//   8.2 to 9.9 ms, where that code took 32 to 43 (three passes, one tree per
//   process, at load 3). A walk that says the same and meets a named key
//   starts the count again, so writes that take turns on a fold that keeps
//   one never run it out: the same four listings a pair (0.94 to 1.25 times
//   that code, within the box's swing). When 16 updates in a row
//   end the old way, a fold that keeps its named keys pays the two walks
//   again on its next update that says the same: at most once in 17 updates.
// What it costs: three entries on a list for each array a walk puts off,
// cleared at the end of the walk. A walk that says the same lists what it
// listed before, and a fold whose arrays hold named keys pays the put-off
// walk and the old way once, on the settle that finds them, and again after
// each 16 updates in a row that change the fold.
// The list holds three entries for each array: the first clone's array, the
// second's, and how many items they hold.
const later            = []
// How many updates in a row that change the fold end the old way (see LATER).
const OLD_WAY = 16
// After a first walk gives up, the next FIRST_WAIT settles start with the
// noted walk. Each retry that gives up again doubles that, up to LAST_WAIT.
const FIRST_WAIT = 16
const LAST_WAIT = 1024

// The cut-off: are two clones of the accumulator the same value? A walk that
// overflows the stack, or whose note outgrows a Map (both a RangeError), says
// no: that may emit an unchanged value, never hide a change. deepEq runs no
// user code (a clone holds no getters), so those are the only RangeErrors it
// can meet.
//
// The first walk spends up to BUDGET counted values before it gives up (about
// 60 to 70 ms here), however few objects the fold has, and it spent them again
// on every settle: next to a Map of 28 tasks that each link the two tasks
// before them, one unrelated write through fero held the event loop 50 to 56 ms
// on round 9's code, though the noted walk takes 0.06 to 0.15 ms there. So each
// reduce remembers a first walk that gave up (walks): the next wait settles
// start with the noted walk, and the one after them tries the first walk again.
// wait is FIRST_WAIT (16) after a first give-up, doubles after each retry that
// gives up again, up to LAST_WAIT (1024), and starts again from FIRST_WAIT once
// a first walk ends. That is safe:
// - the noted walk compares the whole fold by itself: it is what compares a
//   fold once the first walk has given up, from the top;
// - when it says the same, the two clones are the same graph with the same
//   contents, except which small objects are shared (see deepEq), so every
//   path through them reads the same. So starting with the noted walk never
//   hides a change in what any path reads. The first walk can emit one change
//   it may not see: a change only in which objects are shared, among those
//   the first walk notes and the second calls small, which is an object that
//   holds a long string (see FIRST: it counts more than NOTE_AT on the first
//   walk, and may be flat on the second). That is a change only in which
//   small objects are shared, which the cut-off may miss on a fold compared as
//   a graph (see deepEq); the next retry emits it, if nothing has since. The
//   noted walk may emit what the first walk would not: a change only in
//   which objects that are not small are shared, or a RangeError where the
//   note outgrows a Map. Both are emits, the allowed direction;
// - a fold that never gave up never starts with the noted walk, and one that
//   gave up and is back under the budget goes back to the first walk within
//   wait + 1 settles.
// The price. A fold back under the budget (no cycle, under DEEP levels) whose
// first walk gave up before pays the noted walk, not the first walk, until the
// next retry finds the first walk ends again: up to 16 settles after one
// give-up, and up to 1024 after many. On such a fold the noted walk costs more
// than the first walk, the more so the more objects it notes. Review 10
// measured the cut-off alone on folds of 0.3 to 0.9 million counted values, at
// load 5: a Map of { id, tags } 1.5 to 1.7 times, flat rows { a, b } 1.8 to
// 2.2, a Map of rows that hold two objects 2.2 to 2.6, arrays of 17 numbers 2.4
// to 2.7, rows that hold two objects or a level deeper 3.2 to 3.7,
// [i, [i], [i]] 6.0 to 6.2, chains of 5 one-slot arrays 8.3 to 10.7, and chains
// of 30 13.3 to 15.3 (667 to 677 ms against 44 to 51 ms); and a whole settle
// 1.3 to 1.8 times on the chains of 5, [i, [i], [i]] and the rows that hold two
// objects, and 1.8 to 2.4 on the chains of 30, the worst measured (review 12,
// six passes; round 11's re-run: the cut-off 1.3 to 16.8 times, a whole settle
// 0.85 to 1.2 on flat rows and a Map of small rows). Then the next give-up
// waits 16 again. On the chains of 30 the price is about 620 ms more a settle
// for the cut-off, for up to 1024 settles. A shorter wait would cut it, but a
// fold that stays past the budget, which is what the memory is for, would then
// spend a whole first walk (60 to 70 ms) more often: through fero, next to 28
// linked tasks (2.7 to 2.8 ms a write, 48 to 75 ms on a retry), a retry once in
// 1025 settles adds 1.6 to 2.6 in a hundred to the average write, once in 257
// (a cap of 256) 6 to 10.
// A fold whose paths count just under BUDGET never gives up, so it pays the
// whole first walk on every settle: this does not help there.
// Since the first walk notes a big part that many paths share (see FIRST), a
// fold that gave up only because of such repeats, such as linked tasks, no
// longer does, and pays neither the retries nor the window; and ROADS keeps
// such a fold on the road where its first walk compares each part once, as
// the noted walk did (see The first walk's price). The memory still
// serves folds that give up by their size, a cycle or their depth, and the
// note changes neither what a retry costs them nor the window's price:
// re-measured on whole settles with a bulk that passes the budget (three
// passes), the window cost 1.0 to 1.7 times a settle that starts with the
// first walk on rows [i, [i], [i]], chains of 5 and of 30 one-slot arrays, a
// Map of small rows and flat rows, and 1.1 to 1.7 times before the note.
function sameClone(a         , b         , walks       )          {
  named.plain = walks.plain
  named.saw = false
  const same = walk(a, b, walks)
  // A walk that says the same has met every array of a (each pair it noted or
  // kept it compared once), so when it listed them all and none had a named
  // key, a, which stays the published clone until the next emit, has none:
  // the next settles need not list its arrays again (see namedEq). An emit
  // publishes b, which no walk listed in full: plain starts again. Such a walk
  // also ends the old way's turn (see LATER): each walk puts off its listings
  // again from the next settle. A walk that says the same and meets a named
  // key keeps the old way for OLD_WAY more updates that change the fold, and
  // each of those takes one off.
  walks.plain = same && (walks.plain || !named.saw)
  if (same) walks.inline = named.saw ? OLD_WAY : 0
  else if (walks.inline > 0) walks.inline--
  return same
}

function walk(a         , b         , walks       )          {
  try {
    if (walks.noted > 0) walks.noted--
    else {
      try {
        const same = first(a, b, walks)
        walks.wait = 0
        return same
      } catch (e) {
        if (e !== GIVE_UP) throw e
      }
      walks.noted = walks.wait = walks.wait === 0 ? FIRST_WAIT : Math.min(2 * walks.wait, LAST_WAIT)
      // A give-up starts the roads again from BIG_PARTS (see ROADS).
      walks.road = BIG_PARTS
      walks.stay = 0
      named.saw = false
    }
    return compare(a, b, false, walks, BIG_PARTS, Infinity, false)
  } catch (e) {
    if (e instanceof RangeError) return false
    throw e
  }
}

// ROADS: the first walk takes one of two roads, and each reduce keeps to the
// one that costs it less, by count, never by time.
// - BIG_PARTS, where every reduce starts: the first walk notes a pair once
//   comparing it has counted more than NOTE_AT values (see FIRST). A big fold
//   is mostly parts that one path reaches, and a note costs two writes, so
//   this road notes little.
// - EVERY_PART: the first walk notes every pair it found the same once
//   comparing it has counted any value at all, so it compares each part that
//   holds a value once, and meets it again by a lookup.
// BIG_PARTS is dear on a fold of small parts that link each other, such as
// tasks that each link the two tasks before them. Once a lookup has cut part
// of a task's compare short, that compare counts NOTE_AT values or fewer, so
// the walk does not note the task, and compares it again, in full, on each
// path to it, with each task it links that is not noted either. On 60 such
// tasks a settle that changes nothing compared about 2950 tasks where the
// noted walk compares 60: 0.6 to 2.1 ms a whole settle, against 0.1 to 0.3
// ms on the code before (e1ccdb7), whose first walk gave up there, so its
// memory ran the noted walk on most settles (lane 17's third review).
// EVERY_PART compares each task once: on 60 tasks, 182 key listings and 238
// note writes a settle, where the noted walk makes 123 and 238.
// A walk's cost is the pairs of objects it compared, plus NOTE_W (2) for each
// pair it noted. Pairs of objects, not values: a value costs anything from
// about a nanosecond (a typed array's item) to a hundred (a plain object's
// key), so with values a walk that saves repeats of a small array of numbers
// counted as cheaper while its notes made it 1.4 to 2.2 times dearer (lane 17's
// round 4, mixed2.ts). A pair of objects costs 30 to 400 ns to compare, and a
// noted pair, with the lookups that come with it, 0.3 to 2.1 times that, on
// folds that share nothing (rows { id, n }, [i, i] and [i, [i], [i]], a Map
// of 2000 rows and a tree of 8191 objects, two runs of bench-w.ts). NOTE_W is
// the top of that, so the count picks EVERY_PART only where it is cheaper even
// when notes cost their most, and misses some folds where it would be cheaper
// (such as many paths to one small array of numbers): those pay what they
// paid before this rule.
// The rule. The first walk on the road kept answers every settle. When it is
// time, the first walk on the other road then walks the same two clones, to
// measure that road; its answer is not used (see measure):
// - on BIG_PARTS, after a walk that counted more than TRY_FROM (4096) values
//   and met a noted object again (with its partner, or it would have stopped
//   there), a sign that the fold shares a big part and maybe smaller ones
//   around it. A walk that did not says nothing for EVERY_PART, so an array
//   of numbers, and rows or a Map of rows that share nothing, are never
//   measured, and pay a few more writes a walk and one compare for each pair
//   of objects: two trees in one process on the same clones, the cut-off
//   alone against round 4's code, at most 1.07 on arrays of 8 to 20000
//   numbers, 10000 rows, a Map of 2000 rows, chains past the budget and a
//   Map of 20000 rows that share one { body } (0.68 to 1.07), against an
//   A/A copy's 0.93 to 1.06, and a tree of 511 small objects 1.00 to 1.08
//   against 0.96 to 1.02 (round 5's ab5.log and pair5.log);
// - on EVERY_PART, after any walk.
// The measure stops as soon as it has cost more than the walk on the road
// kept, at BUDGET, deeper than DEEP, or on a RangeError: it has not ended, and
// the road kept stays. If it ends costing less, the reduce takes the other
// road; a tie keeps the road. Its count is the other road's own, and by time
// it costs about one more walk on the road kept, whatever the fold's parts
// hold:
// - a measure of EVERY_PART compares in full only pairs that the walk on
//   BIG_PARTS compared in full too (a pair BIG_PARTS notes holds a value of
//   its own, so EVERY_PART has noted it, or a part that holds it, by the time
//   BIG_PARTS meets it again), so it counts no more values, and where the
//   clones differ it stops no later. On top it makes a lookup for each object
//   it meets, and the notes its count weighs.
// - a measure of BIG_PARTS walks as EVERY_PART did: it compares each part
//   once, and adds, where BIG_PARTS would compare a part again, what
//   comparing it again would count (see AGAIN). Walked as BIG_PARTS, it
//   compared a part of NOTE_AT values or fewer again on each path, which a
//   count of pairs does not price (a plain object of 250 keys is one pair):
//   87 to 99 ms every 17th update on 2000 rows that share one such object next
//   to 60 linked tasks (lane 17's fifth review), and with round 6's cap by
//   values still 60 to 135 ms once the walk kept counted many cheap values
//   (the sixth review).
// Both walks read the same two clones, so they compare the same paths:
// where the clones differ, both stop at the first path that reads
// differently (a road cuts short only the paths through a part it noted, and
// it noted only parts it found the same), unless one of them first meets a
// noted object with another partner, a change in sharing alone. So on a
// settle that changes nothing the two roads are measured on the whole fold,
// and on one that changes it, up to the change. The next measure waits:
// - LAST_WAIT (1024) first walks when the walk on the road kept said the
//   same, so a fold whose shape changes finds the cheaper road again, as
//   V4-73's memory does;
// - SOON (16) first walks when it found a change: the parts after the change
//   may favour the other road, so the next measure comes soon, most likely on
//   a settle that changes nothing where such settles are common, and a fold
//   that changes on every update pays a measure once in 17 first walks;
// - no first walk at all when the measure took the reduce to BIG_PARTS by a
//   walk that did not count more than TRY_FROM values and meet a noted object
//   again: such a walk says nothing of the rest of the fold (on linked tasks a
//   change early in the walk makes BIG_PARTS cheaper up to it), so the next
//   walk on BIG_PARTS worth it measures EVERY_PART again.
// A first walk on the road kept that gives up starts V4-73's memory (see
// sameClone) and sends the reduce back to BIG_PARTS.
// Round 4's rule tried the other road in place of the road kept, and the try
// answered its settle. So a try could only be weighed against a walk on
// another settle, and only by walks that said the same, since a walk that
// finds a change stops there: a try that found a change kept the road for
// 1024 first walks, and a fold that changed on every update never tried. On
// 60 linked tasks that cost 3 to 10 times the code before this lane on
// every update, and for good when every 5th update changed the fold (5
// divides 1025; lane 17's fourth review).
// That is safe. A road changes only which pairs the first walk notes, and
// FIRST's argument holds for any pair noted once its compare has found the
// same: meeting it again with its partner hides nothing, and meeting it with
// another partner is an emit. So on either road the first walk says the same
// only when every path through the two clones reads the same: which road a
// walk takes changes its cost, and which changes in sharing alone it emits.
// The walk on the road kept answers; a measure changes only the road and when
// the next measure comes (it keeps the named-key state as the walk on the
// road kept left it), so it can change no answer.
// On EVERY_PART a change in which parts are shared is emitted for every part
// that holds a value, on BIG_PARTS only for parts of more than NOTE_AT
// values. Both are emits, which the cut-off may make; so a change of road can
// emit a change in sharing alone that an earlier settle passed over.
// What it costs, beyond the counts (a few writes a walk, and a compare for
// each pair of objects):
// - a settle that measures pays the measure, which costs at most what the
//   walk on the road kept cost, by count, and one pair more, and about that
//   walk again by time (see above): once in 1025 first walks after a measure
//   on a settle that changed nothing, once in 17 after one that changed the
//   fold. The measure alone against the walk kept, on the same two clones
//   (lane 17's round 7, mrep.ts, two passes): 0.86 to 1.27 times at the
//   median on 2000 rows that share one plain object of 250 keys next to 60
//   linked tasks, with or without 450000 numbers in front, in an array or a
//   typed array, or with an array of 250 strings in the object's place
//   (walked as BIG_PARTS, under round 6's cap by values: 1.4 to 32 times),
//   0.09 to 0.45 on 60 to 1000 linked tasks, where it stops early, and 0.5 to
//   0.8 on rows that share one { body }, kept on BIG_PARTS. Whole settles
//   (ab7.log, two passes, one tree per process, load 2 to 3.6): on that fold,
//   every update changing it, no update after the first above 11 to 14 ms
//   against a median of 3.4 to 3.7, and 4.2 to 4.5 s over 1100 updates
//   against the cut's 5.1 to 6.0; with 450000 numbers in front, no update
//   after the first above two to three times the median (47 to 79 ms in four
//   passes, the median 21 to 27), and 24.8 to 31.0 s in five passes against the
//   cut's 22.4 to 33.0 (round 6: 64 stalls of about 100
//   to 140 ms, 27.0 to 38.4 s), and with a typed array of them 6.8 to 7.0 s
//   against 7.7 to 8.9; on a fold kept on EVERY_PART that grew to 1000 linked
//   tasks, 3.3 to 3.4 ms against a median of 2.6 to 2.7; on 28 and 60 linked
//   tasks that change nothing, the first measure in a process costs 0.6 to
//   1.4 ms, its code's first run, and each later one 0.19 to 0.35 ms (round
//   6: 0.18 to 0.38);
// - a settle that changes the fold measures the roads up to the change only:
//   on a fold whose parts before the change favour one road and those after
//   it the other, the reduce can keep the road that costs more on the whole
//   fold for the next 16 first walks (250 paths to one array of 20 objects
//   after 2000 rows that share one { body }, with a change on the 101st path:
//   BIG_PARTS where EVERY_PART costs 6140 against 7260);
// - a measure that takes the reduce to BIG_PARTS on a change early in the
//   walk (a value, or a part shared differently: see AGAIN) keeps it there
//   until the next walk on BIG_PARTS worth measuring EVERY_PART against: on
//   linked tasks, that is the next one that changes nothing or changes them
//   late; a fold whose walks on BIG_PARTS are never worth it stays there, as
//   a fold that started there would;
// - a fold whose shape changes so that the road kept costs more pays it until
//   the next measure, up to 1024 first walks later: EVERY_PART on a fold that
//   no longer shares costs the cut-off 1.4 to 3.9 times BIG_PARTS (bench-w.ts),
//   and BIG_PARTS on one that has come to share what it cost before this rule;
const BIG_PARTS = 0
const EVERY_PART = 1
// What a noted pair weighs in a first walk's cost, in pairs of objects compared
// (see ROADS).
const NOTE_W = 2
// What a first walk on BIG_PARTS must count, as well as meet a noted object
// again, for the reduce to measure EVERY_PART against it (see ROADS).
const TRY_FROM = 4096
// After a measure on a settle that changed the fold, how many first walks
// keep to the road before the next measure (see ROADS).
const SOON = 16
// The last first walk's cost (the pairs of objects it compared, plus NOTE_W
// for each pair it noted), and whether it is worth measuring EVERY_PART
// against: it counted more than TRY_FROM values and met a noted object again
// (see ROADS).
const last = { cost: 0, worth: false }

// The first walk on the road the reduce keeps, which answers the settle; and
// after it, when it is time, the first walk on the other road over the same
// two clones, to measure that road (see ROADS).
function first(a         , b         , walks       )          {
  const road = walks.road === EVERY_PART ? EVERY_PART : BIG_PARTS
  const same = compare(a, b, true, walks, road, Infinity, false)
  if (walks.stay > 0) walks.stay--
  else if (road === EVERY_PART || last.worth) measure(a, b, walks, road, same)
  return same
}

// The first walk on the other road over the two clones that the walk on the
// road kept has just compared, stopped once it costs more than that walk did.
// A measure of BIG_PARTS walks as EVERY_PART does, and counts what BIG_PARTS
// would (see AGAIN). Its answer is not used, it lists none of the arrays it
// put off, and it leaves the named-key state as that walk left it (see
// sameClone): it chooses only the road, and when the next measure comes (see
// ROADS).
function measure(a         , b         , walks       , road        , same         )       {
  const kept = last.cost
  const other = road === EVERY_PART ? BIG_PARTS : EVERY_PART
  const saw = named.saw
  const inline = walks.inline
  let cheaper = false
  try {
    compare(a, b, true, walks, other, kept, true)
    cheaper = last.cost < kept
  } catch (e) {
    // Past the walk it is measured against, past BUDGET, deeper than DEEP
    // (see AGAIN) or than the stack: the other road is kept off.
    if (e !== GIVE_UP && !(e instanceof RangeError)) throw e
  }
  named.saw = saw
  walks.inline = inline
  if (cheaper) walks.road = other
  walks.stay = cheaper && other === BIG_PARTS && !last.worth ? 0 : same ? LAST_WAIT : SOON
}

// One walk, the first (first) or the noted one, with its listings put off
// unless the reduce walks the old way (see LATER); and when the listings find
// named keys on both sides of an array, the same walk again from the top, the
// old way, with a new note and, on the first walk, a whole budget. A measure
// (measuring) lists nothing it put off: its answer is not used, and the
// listing costs about 100 ns an index; so it never walks again either.
function compare(a         , b         , first         , walks       , road        , cap        , measuring         )          {
  try {
    named.later = walks.inline === 0
    named.both = false
    let same = once(a, b, first, road, cap, measuring) && (!named.later || measuring || listLater())
    if (named.both) {
      // An array holds named keys on both sides: compare them where they sit,
      // and keep to that way until a walk that says the same meets no named
      // key, or OLD_WAY updates in a row change the fold (see sameClone).
      walks.inline = OLD_WAY
      named.later = false
      same = once(a, b, first, road, cap, measuring)
    }
    if (first) {
      // What the first walk cost, and whether it is worth measuring
      // EVERY_PART against (see ROADS).
      last.cost = budget.objects
      last.worth = budget.hits > 0 && BUDGET - budget.left > TRY_FROM
    }
    return same
  } finally {
    budget.cap = Infinity
    budget.at = 0
    firstNote.ab = firstNote.ba = firstNote.memo = null
    named.later = false
    later.length = 0
  }
}

function once(a         , b         , first         , road        , cap        , measuring         )          {
  if (!first) return deepEq(a, b, DEEP + 1, { ab: new Map(), ba: new Map(), sa: null, sb: null, fa: null, fb: null })
  const again = measuring && road === BIG_PARTS
  firstNote.ab = again ? new Map() : null
  firstNote.ba = again ? new Map() : null
  firstNote.memo = again ? new Map() : null
  budget.left = BUDGET
  budget.at = road === EVERY_PART ? 0 : again ? -1 : NOTE_AT
  budget.cap = cap
  budget.hits = budget.objects = 0
  return deepEq(a, b, 0, null)
}

function deepEq(a         , b         , depth        , seen             )          {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (depth > DEEP) {
    const met = metBefore(a, b, seen)
    if (met !== undefined) return met
  } else if (firstNote.ab !== null) {
    const met = metFirst(a, b, depth)
    if (met !== undefined) return met
  }
  depth++
  // A walk that measures the other road stops once it costs more than the
  // walk it is measured against (see ROADS).
  if (++budget.objects > budget.cap) throw GIVE_UP
  // What the first walk had left to count as it began this pair: what it
  // spends here, below, says whether the pair is worth noting (see noteIf).
  const left = budget.left
  const isArray = Array.isArray(a)
  if (isArray !== Array.isArray(b)) return false
  if (isArray) {
    const aa = a             
    const bb = b             
    if (aa.length !== bb.length) return false
    if (seen === null && (budget.left -= aa.length) < 0) throw GIVE_UP
    for (let i = 0; i < aa.length; i++) {
      const x = aa[i]
      if (x === undefined) {
        // A hole reads as undefined: [, 1] is neither [2, 1] nor [undefined, 1].
        if (!(i in aa)) return holeyEq(aa, bb, i, depth, seen) && noteIf(aa, bb, left, depth)
        if (!(i in bb)) return false
      }
      const y = bb[i]
      if (Object.is(x, y)) {
        if (typeof x === 'string' && x.length > LONG && seen === null) longString(x)
      } else if (!deepEq(x, y, depth, seen)) return false
    }
    return namedEq(aa, bb, aa.length, depth, seen) && noteIf(aa, bb, left, depth)
  }
  const c = (a       ).constructor
  if (c !== (b       ).constructor && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
  // A plain object, the common case, skips the typed-array check.
  if (c !== Object && ArrayBuffer.isView(a)) return viewEq(a, b                   , seen) && noteIf(a, b, left, depth)
  // A String object's own keys are its characters: compared by them, it cost
  // a key listing and a read per character, and an empty one, with no keys,
  // counted as changed. The first walk still counts its characters: a clone
  // keeps a String object shared, and each compare costs its length, so with
  // them uncounted, 20000 rows that share one String object of a million
  // characters took 2.8 s a settle, and the first walk never gave up.
  // This check stands on its own, after the typed-array line, on purpose.
  // Nested with that line inside one `if (c !== Object) { ... }` (round 11),
  // it changed V8's optimized code for a Date, a Map or a Set held directly
  // in an array, and for a small Map in a Map: there it no longer folded
  // Object.getPrototypeOf below to a constant, and called it as a builtin on
  // each one. The first walk then cost 1.4 to 1.6 times as much on an array
  // of 20000 Dates, and 1.1 to 1.3 times on a Map of 5000 small Maps (review
  // 11). Here a plain object pays one compare more; on trees and rows of
  // plain objects V8 folds it away (deepEq's optimized code there is the
  // size of round 10's).
  if (c === String) {
    if (seen === null && (budget.left -= (a          ).length) < 0) throw GIVE_UP
    return (a          ).valueOf() === (b          ).valueOf() && noteIf(a, b, left, depth)
  }
  const ka = Object.keys(a          )
  const kb = Object.keys(b          )
  if (ka.length !== kb.length) return false
  if (seen === null) {
    if ((budget.left -= ka.length) < 0) throw GIVE_UP
  } else if (c === Object || Object.getPrototypeOf(a) === Object.prototype) {
    // The second walk notes a plain object here, once it has its keys, unless
    // it is small (see FLAT), and keeps it if it is (see keep). metBefore has
    // noted or kept every other kind (a Map, a Set, a Date, a String object,
    // ...) already, by its own size and values, so it is not kept again here
    // as if it were a plain object of no keys. `c` is Object for a plain
    // object only, but not for every one: a plain object with an own
    // "constructor" key reads that key there. Such an object would then be
    // neither noted nor kept, so a cycle through it would never end, and a
    // shared object of that kind would be walked again on every path to it.
    // So when `c` is not Object the prototype tells, as in kindNow.
    keep(a, b, ka.length > FLAT ? NOT_SMALL : heldKind(a, ka, seen), seen)
  }
  if (ka.length === 0) {
    // The first walk counts a Map's entries and a Set's members here, not in
    // the functions below. V8 inlines noKeysEq and mapEq into deepEq only while
    // they stay small (mapEq is 441 of the 460 bytes of bytecode it inlines),
    // and a count in either made each level of nested Maps pay one more call.
    // deepEq itself is too big to be inlined, so a count here costs no more.
    const proto = Object.getPrototypeOf(a)
    if (seen === null && (proto === Map.prototype || proto === Set.prototype)) {
      if ((budget.left -= (a                ).size) < 0) throw GIVE_UP
    }
    return noKeysEq(a, b, proto, depth, seen) && noteIf(a, b, left, depth)
  }
  for (const k of ka) {
    const av = (a       )[k]
    const bv = (b       )[k]
    // A key that b lacks reads there as undefined, as a function b inherits,
    // or for "__proto__" as b's prototype, Object.prototype. No cloned value is
    // a function, and none equals Object.prototype (see noKeysEq). So only two
    // values that are both undefined need b's own keys: { x: undefined } is
    // not { y: undefined }.
    if (Object.is(av, bv)) {
      if (av === undefined) {
        if (lacks(b          , k)) return false
      } else if (typeof av === 'string' && av.length > LONG && seen === null) longString(av)
    } else if (!deepEq(av, bv, depth, seen)) return false
  }
  return noteIf(a, b, left, depth)
}

// The first walk, at the end of a pair it found the same: if comparing it
// counted more than budget.at values (it began with `left` of BUDGET; at is
// NOTE_AT on BIG_PARTS and 0 on EVERY_PART, see ROADS), note it, so that
// meeting it again costs a lookup (see FIRST). Not the top pair (depth 1):
// the walk meets it once. The second walk counts nothing (budget.left does
// not move), and budget.at is never below 0, so it never notes here. Always
// true: it is the answer.
function noteIf(a        , b        , left        , depth        )          {
  if (left - budget.left > budget.at && depth > 1) noteFirst(a, b, left, depth)
  return true
}

function noteFirst(a        , b        , left        , depth        )       {
  if (firstNote.memo !== null) return noteAgain(a, b, left - budget.left, depth - 1)
  budget.objects += NOTE_W
  if (firstNote.ab === null) {
    firstNote.ab = new Map()
    firstNote.ba = new Map()
  }
  firstNote.ab.set(a, b)
  firstNote.ba .set(b, a)
}

// The first walk meets a pair, and its note holds something: true when the
// pair was noted (it was found the same), false when one of the two was noted
// with another partner (the clones share differently there), and undefined
// when neither is noted, to compare in full.
function metFirst(a        , b        , depth        )                      {
  if (firstNote.memo !== null) return metAgain(a, b, depth)
  const pa = firstNote.ab .get(a)
  if (pa !== undefined) {
    budget.hits++
    return pa === b
  }
  return firstNote.ba .has(b) ? false : undefined
}

// AGAIN: the measure of BIG_PARTS on a fold kept on EVERY_PART. Walked as
// BIG_PARTS, it compared a part of NOTE_AT values or fewer again on each path
// to it, and stopped only once its count passed the walk kept's. A pair of
// objects does not tell what comparing it costs: a plain object of 250 keys
// is one pair. So on 2000 rows that share one such object, next to 60 linked
// tasks, every update changing the fold, the measure compared it on every
// row: 87 to 99 ms every 17th update against a median of 3 (lane 17's fifth
// review). A cap by values did not bound it either: a value costs from about
// 1 ns (a number in an array) to about 230 ns (a key of a big plain object),
// so a walk kept that counts many cheap values left the measure room for as
// many dear ones (the sixth review: with an array of 450000 numbers in front,
// 60 to 135 ms every 17th update again).
// So the measure of BIG_PARTS walks as EVERY_PART does, and counts what
// BIG_PARTS would:
// - it notes every pair it found the same that counted a value, as EVERY_PART
//   does (budget.at is -1, and noteAgain skips a pair that counted none), and
//   meets it again by a lookup. A pair that counted more than NOTE_AT values
//   is one BIG_PARTS notes too: it weighs NOTE_W, and meeting it again is a
//   hit, as on BIG_PARTS. For one that counted NOTE_AT values or fewer, which
//   BIG_PARTS would compare again on each path, it keeps in memo what
//   comparing it counted: its pairs of objects, its values, and how many
//   levels below it the deepest object it met sits. Meeting it again with its
//   partner, it adds those pairs and values, and stops where comparing it
//   again would stop the walk: past the cap, past BUDGET, or with an object
//   more than DEEP levels down (deepEq gives up there).
// - that count is BIG_PARTS's own. Comparing a pair again does what its first
//   compare did: the clones do not change during the walk, every part met
//   inside it again is met the same way (by a hit if it is noted as BIG_PARTS
//   notes it, else from memo, by the same count), and nothing inside a pair
//   of NOTE_AT values or fewer is noted after its first compare (each part
//   inside it counted no more than it, and a later compare of a part counts
//   no more than its first, since the note only grows). So it counts the same
//   pairs and values, meets objects as deep below it, and notes nothing. Its
//   hits are BIG_PARTS's too where it matters (budget.hits > 0, see ROADS):
//   a noted part met inside a pair kept in memo was met inside its first
//   compare already, so a lookup that finds the memo counts no hit.
// - one place differs. A part met with another partner than before (the
//   clones share it differently there) stops it, as it stops EVERY_PART,
//   where BIG_PARTS would compare a part of NOTE_AT values or fewer there by
//   its paths. The walk kept, on EVERY_PART over the same two clones, stopped
//   at that place too, so the two roads are measured up to the same place, as
//   on any settle that changes the fold (see ROADS).
// - its work is the walk kept's: it notes exactly the pairs EVERY_PART notes
//   (a pair counts a value on either road exactly when it counts one of its
//   own as it is entered: an item, a key, an entry or a member, or a named
//   key walked the old way; an array whose only content is a named key whose
//   listing is put off counts none on either road), so it compares in full
//   exactly the pairs that walk compared in full, up to where it stops, and
//   makes the same lookups. On top: one more lookup for each that finds a
//   note, one more write for each pair of NOTE_AT values or fewer it notes,
//   and two or three array writes for each pair; and it lists none of the
//   arrays it put off (see compare; walking the old way, it lists in place
//   the arrays it compares, as the walk kept did). So by time it costs about
//   one walk on the road kept, whatever its parts hold.
// - every other walk pays a test of firstNote.memo for each lookup and each
//   note, and two more arguments for each note.
function metAgain(a        , b        , depth        )                      {
  const pa = firstNote.ab .get(a)
  if (pa === undefined) {
    if (firstNote.ba .has(b)) return false
    walked.objects[depth] = budget.objects
    walked.height[depth + 1] = -1
    return undefined
  }
  const m = firstNote.memo .get(a)
  if (m === undefined) {
    budget.hits++
    if (pa !== b) return false
    reached(depth, 0)
    return true
  }
  if (pa !== b) return false
  const h = m & 127
  if (depth + h > DEEP) throw GIVE_UP
  if ((budget.objects += m >>> 16) > budget.cap) throw GIVE_UP
  if ((budget.left -= (m >>> 7) & 511) < 0) throw GIVE_UP
  reached(depth, h)
  return true
}

function noteAgain(a        , b        , n        , depth        )       {
  const h = walked.height[depth + 1] + 1
  reached(depth, h)
  if (n === 0) return
  if (n > NOTE_AT) budget.objects += NOTE_W
  else firstNote.memo .set(a, (budget.objects - walked.objects[depth]) * 65536 + n * 128 + h)
  firstNote.ab .set(a, b)
  firstNote.ba .set(b, a)
}

function reached(depth        , h        )       {
  if (h > walked.height[depth]) walked.height[depth] = h
}

// A primitive string longer than LONG characters, which the first walk found
// the same on both sides: comparing it cost its length. It counts one more
// value for each LONG of its characters (see FIRST).
function longString(x        )       {
  if ((budget.left -= x.length >> LONG_SHIFT) < 0) throw GIVE_UP
}

// Whether b lacks the own key k. A function of its own on purpose: with
// Object.hasOwn called in deepEq's loop, though it ran only for two undefined
// values, a tree of 511 small plain objects compared 1.11 to 1.13 times as
// slowly as the old code did; with this, 1.03 to 1.05 (in one process).
function lacks(b        , k        )          {
  return !Object.hasOwn(b, k)
}

// Two arrays of the same length, the first with its first hole at `from`. A
// fold that sets h[id] from a [] seed can leave most slots empty, and a step of
// the loop above costs about three times what a hole costs every() or
// forEach(), which skip holes. So walk only the items: each item of a must sit
// at the same index of b and match, and b must hold no more items than a. The
// loop above has matched the items before `from` already, and both sides hold
// every one of them, so they are counted and not compared again: comparing
// them again would double the work at every level of a nested array.
function holeyEq(a           , b           , from        , depth        , seen             )          {
  let na = 0
  const each = a.every((x, i) => {
    na++
    if (i < from) return true
    const y = b[i]
    if (y === undefined) return x === undefined && i in b
    if (!Object.is(x, y)) return deepEq(x, y, depth, seen)
    if (typeof x === 'string' && x.length > LONG && seen === null) longString(x)
    return true
  })
  if (!each) return false
  let nb = 0
  b.forEach(() => {
    nb++
  })
  return na === nb && namedEq(a, b, na, depth, seen)
}

// The named keys of two arrays whose items matched: `items` of them on each
// side, in the same places. Each walk puts off the listing of most arrays
// unless it walks the old way (see LATER): it notes the two on its list, and
// listLater makes the same checks once the walk has said the same.
// structuredClone keeps an array's named keys
// (h.total = 3 on a [] seed), and value() shows them, so a change to one alone
// must count. Object.keys lists an array's index keys first, in order, and then
// every other own key ("total", "01", "1e3", "4294967295": none of them is an
// index), so an array has named keys exactly when it lists more keys than it
// holds items, and they are the keys after its items. A named key b lacks is
// looked up as an own key, never read: reading "__proto__" or "map" on b gives
// what b inherits (Array.prototype, which is an array and would match an empty
// one, or a function). Symbol keys are not listed: structuredClone drops them.
// It runs only once the items matched, and mostly only once the whole walk
// has said the same (see LATER), so an update that changes the fold pays
// little or nothing for it, and an unchanged fold pays
// Object.keys of its arrays (see The named keys' price, in the notes above
// deepEq). It lists both sides
// until a settle that says the same has listed every array of the published
// clone and found no named key; from then on, until the next emit, it lists
// only the new clone's arrays, which must then hold no named key either (see
// sameClone). That trusts the published clone not to change, as the cut-off
// always has: it is what the reduce handed out, and the cut-off compares the
// next clone with it. A reader that writes a named key into value() is not
// seen. The reduce changes its published clone only in settle, after an
// emit, which starts the listing again, and in its constructor. The first walk counts each
// named key against BUDGET as a value (it meets named keys only walking the
// old way, see LATER); the index keys it lists are the items
// it counted already. The second walk tells an array's kind by its items (see
// FLAT), but a named key can hold an object, even one that leads back to the
// array. So once its items matched, an array with named keys is noted, before
// its named keys are walked: it is never left small, and a cycle through it
// ends. A cycle through an array can only pass through a named key or through
// an item that is an object; an array whose item is an object that is not
// flat is noted already (see kindNow), and a flat object leads nowhere.
function namedEq(a           , b           , items        , depth        , seen             )          {
  if (named.later && (items > FLAT || !named.plain)) {
    later.push(a, b, items)
    return true
  }
  if (named.plain) return Object.keys(b).length === items
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  if (ka.length === items) return true
  named.saw = true
  if (seen === null) {
    if ((budget.left -= ka.length - items) < 0) throw GIVE_UP
  } else if (!seen.ab.has(a)) keep(a, b, NOT_SMALL, seen)
  for (let i = items; i < ka.length; i++) {
    const k = ka[i]
    if (lacks(b, k)) return false
    const av = (a       )[k]
    const bv = (b       )[k]
    if (Object.is(av, bv)) {
      if (typeof av === 'string' && av.length > LONG && seen === null) longString(av)
    } else if (!deepEq(av, bv, depth, seen)) return false
  }
  return true
}

// The listings a walk put off (see LATER), once it has said the same: for
// each array pair on the list, the same check namedEq makes. An array that
// lists exactly its items holds no named key. When the published side is
// known to hold none (named.plain), the new side must hold none either. Else
// both sides are listed: another count means a named key on one side only,
// a change. The same count past the items means named keys on both sides,
// whose values must be compared: both is set, and compare walks the fold
// again the old way.
function listLater()          {
  for (let i = 0; i < later.length; i += 3) {
    const items = later[i + 2]          
    const kb = Object.keys(later[i + 1]          ).length
    if (named.plain) {
      if (kb !== items) return false
      continue
    }
    const ka = Object.keys(later[i]          ).length
    if (ka !== kb) return false
    if (ka !== items) {
      named.saw = named.both = true
      return true
    }
  }
  return true
}

// More than DEEP levels down. On the first walk, give up: sameClone walks again
// with a note. On that walk: true when this pair was met before (it counts as
// equal), false when one of the two was met with another partner (the shape
// changed), and undefined when both are new, to compare in full. A new pair
// is noted unless a is small (see FLAT), and kept if it is (see keep): here
// when a is of any kind but a plain object (an array, a Map, a Set, a typed
// array, a String object, a Date, ...), and in deepEq when a is a plain
// object. So each pair is noted or kept once, by its own kind. The kept pairs
// and the note are looked in first, so a noted object met again costs two
// lookups, however big it is.
function metBefore(a        , b        , seen             )                      {
  if (seen === null) throw GIVE_UP
  if (a === seen.sa ? b === seen.sb : a === seen.fa && b === seen.fb) return true
  const pa = seen.ab.get(a)
  const pb = seen.ba.get(b)
  if (pa === undefined && pb === undefined) {
    const kind = kindNow(a, seen)
    if (kind !== PLAIN) keep(a, b, kind, seen)
    return undefined
  }
  // The two notes are made together, so pa === b means pb === a.
  return pa === b
}

// The most values a flat or a small object holds. Every check below counts
// an object's values as deepEq walks them: an array's slots (holes included),
// a plain object's own keys, a Map's entries (each once), a Set's members, a
// typed array's items and a String object's characters (deepEq compares them
// in one string compare, at the cost of their length), and none for any other
// kind (a Date, a Number, Boolean or BigInt object, a RegExp, an Error, an
// ArrayBuffer, a DataView), which deepEq compares in one step or counts as
// changed. width counts them for every kind but a plain object, whose own
// keys deepEq or flatObject list. The objects
// an object holds are the objects among its items, the values of its keys, a
// Map's keys and values, and a Set's members, each time one occurs there.
// - A flat object holds FLAT values or fewer, none of them an object.
// - A small object holds FLAT values or fewer, at most one of them an object,
//   and that one flat: a row { id, tags: ['x', 'y'] }, a pair [i, [i]], a Map
//   of one entry whose key is { k }. A flat object is small too. An object
//   that holds more than FLAT values, two objects, or an object that is not
//   flat, is not small.
// The second walk does not note a small object, because a note costs 10 to 20
// times what comparing a small object costs (two Maps that grow to a million
// objects each), and a big fold is mostly small objects. That is safe, and
// comparing one again stays cheap:
// - comparing a small object walks into one flat object at most, and
//   comparing a flat object into no object. So comparing a small object again
//   costs at most 2 objects and 2 * FLAT values: about twice what a flat
//   object costs, and the walk has never noted a flat object. One exception:
//   an array is told by its items, and its named keys can hold objects. The
//   first time the walk compares an array with named keys, it walks them, and
//   notes the array before it does (see namedEq), so after that it meets it
//   by a lookup: comparing a small object again then costs, at most, also a
//   lookup for each array among its 2 objects.
// - an object on a cycle holds the next object of the cycle, which holds the
//   one after it, so it is not small: the walk notes every object on a cycle,
//   and it still ends. It goes into each noted object once, and below one it
//   meets at most two levels of objects it does not note. (It steps through
//   both clones at once, so when a is small and b is not, it stops within
//   those two levels too, at a difference.)
// - an object that holds a small object that is not flat is not small
//   itself (an array with named keys aside, as above: it is noted the first
//   time it is compared). So only the top and the objects the walk notes,
//   which it goes into once each, lead to a small object that is not flat.
//   Each of their values (an item, a key's value, a Map's key or value, a
//   member) leads the walk to at most 2 objects and 2 * FLAT values, which it
//   compares again on each path to them unless it kept them (see keep).
// - when the walk says the same, each pair it compared holds the same values
//   in the same places (any difference makes the whole answer false). So two
//   objects it paired hold as many values, and an object in the same places,
//   and those are both flat or neither: the two are both flat or neither, and
//   both small or neither. So the walk asks a alone whether to note a pair.
// - the walk notes only an object that is not small, so a noted object is not
//   flat. So to tell whether a plain object that a holds is flat, the walk
//   looks in its note first, and a big plain object that many objects of a
//   few values each hold has its keys listed once, not once for each of them.
// What it gives up: on a fold compared as a graph, a change only in which
// small objects are shared is not seen, as on a fold compared by its paths.
const FLAT = 16

// The kinds of object the second walk tells apart, by what it does with a new
// pair whose first object is of that kind (see FLAT and keep): a flat object
// and a small one that holds an object, which it keeps, and one that is not
// small, which it notes. PLAIN is kindNow's answer for a plain object, which
// deepEq tells once it has its keys.
const IS_FLAT = 0
const IS_SMALL = 1
const NOT_SMALL = 2
const PLAIN = -1

// The second walk compares a small object in full on each path to it (see
// FLAT), so a fold that holds many paths to one small object, such as an
// array filled with one row, would have it compared once for each slot. So
// the walk keeps the last pair it began to compare whose first object is small
// and holds an object, and the last whose first object is flat, and meeting
// either pair again counts as equal at once (metBefore). metBefore keeps a
// pair of any kind but a plain object by kindNow, and deepEq a plain object by
// its keys, so each pair is kept or noted once, by its own kind, and a kept
// pair's first object is always of the kind it is kept as. That is safe:
// - the walk keeps a pair just before it compares it. Comparing a small
//   object meets one flat object at most, and comparing a flat one meets no
//   object, so the walk neither keeps another pair of that kind nor meets
//   this pair again before that comparison ends. And it ends by saying the
//   same, since any difference makes the whole walk say no at once;
// - comparing the pair again would say the same again. Comparing a small
//   pair writes no note (a small object is never noted, and the walk asks a
//   alone), except, the first time, for an array among its objects that has
//   named keys (see namedEq): that note pairs the array with its partner on
//   this same path, so comparing the pair again would meet it and say the
//   same. (More simply: every pair a hit counts as the same is one whose
//   comparison began in this walk, and the walk says the same only when every
//   comparison it began said the same.) It reads the note only for the two objects of the pair and the
//   flat objects they hold. The first clone's are never noted. One of the
//   second clone's is noted only with a partner that is not small, and a
//   small object never reads the same as one that is not (that one holds
//   more than FLAT values, an object where the small one holds none, two
//   objects where it holds one, or an object that is not flat where it holds
//   a flat one). Comparing those two meets only the values of the noted one,
//   never the kept pair, so the walk says no before it meets the kept pair
//   again.
// It keeps one pair of each kind only, so a small object met again after
// another of its kind is compared in full again: a fold that interleaves the
// paths to two shared small objects pays on each path what a copy would.
function keep(a        , b        , kind        , seen      )       {
  if (kind === NOT_SMALL) {
    seen.ab.set(a, b)
    seen.ba.set(b, a)
  } else if (kind === IS_SMALL) {
    seen.sa = a
    seen.sb = b
  } else {
    seen.fa = a
    seen.fb = b
  }
}

// The kind of a new pair's first object, for metBefore. A plain object is
// left to deepEq (PLAIN), since only its keys tell, and a listing of the keys
// of a big one costs as much as comparing it. An array, the commonest kind
// here, is told first and straight: through otherKind it cost 1.2 to 1.9 times
// as much past the budget on rows of [], [i, i] and [i, [i]].
function kindNow(a        , seen      )         {
  if (Array.isArray(a)) return width(a, Array.prototype) > FLAT ? NOT_SMALL : oneKind(itemsHeld(a), seen)
  const proto = Object.getPrototypeOf(a)
  return proto === Object.prototype ? PLAIN : otherKind(a, proto, seen)
}

// kindNow for any kind but a plain object, of prototype proto: apart, so that
// kindNow stays small enough for V8 to inline.
function otherKind(a        , proto               , seen      )         {
  return width(a, proto) > FLAT ? NOT_SMALL : oneKind(held(a, proto), seen)
}

// The kind of a plain object of FLAT keys or fewer, ka, by the values of
// those keys. Like held, it stops at the second object.
function heldKind(a        , ka          , seen      )         {
  let one                = null
  for (let i = 0; i < ka.length; i++) {
    const x = (a       )[ka[i]]
    if (typeof x === 'object' && x !== null) {
      if (one !== null) return NOT_SMALL
      one = x
    }
  }
  return oneKind(one, seen)
}

// The kind of an object of FLAT values or fewer, by the objects it holds
// (see held): flat when none, small when one that is flat, and not small
// when one that is not flat, or two or more.
function oneKind(one               , seen      )         {
  if (one === null) return IS_FLAT
  return one !== MANY && flatObject(one, seen) ? IS_SMALL : NOT_SMALL
}

// How many values deepEq walks in x, an object of any kind but a plain one,
// of prototype proto (see FLAT). A DataView is a view too, but deepEq does
// not walk its bytes (it counts as changed), and its length is undefined. A
// String object counts its characters: deepEq compares them in one string
// compare, but each compare costs their length, so a long one is not flat,
// and the walk notes it and its holders rather than compare it again on each
// path to it.
function width(x        , proto               )         {
  if (proto === Array.prototype) return (x             ).length
  if (proto === Map.prototype || proto === Set.prototype) return (x                ).size
  if (proto === String.prototype) return (x          ).length
  return ArrayBuffer.isView(x) && !(x instanceof DataView) ? (x                ).length : 0
}

// The objects that x, an object of any kind but a plain one, of prototype
// proto, holds (see FLAT): null when none, the object when one, and MANY at
// the second. A String object's characters and a typed array's items are
// never objects, and the cut-off does not walk into any other kind.
const MANY         = {}
function held(x        , proto               )                {
  if (proto === Array.prototype) return itemsHeld(x             )
  let one                = null
  if (proto === Map.prototype) {
    for (const [k, v] of x                         ) {
      if (typeof k === 'object' && k !== null) {
        if (one !== null) return MANY
        one = k
      }
      if (typeof v === 'object' && v !== null) {
        if (one !== null) return MANY
        one = v
      }
    }
  } else if (proto === Set.prototype) {
    for (const v of x                ) {
      if (typeof v === 'object' && v !== null) {
        if (one !== null) return MANY
        one = v
      }
    }
  }
  return one
}

// held for an array: apart, so that kindNow and flatObject call it straight.
function itemsHeld(a           )                {
  let one                = null
  for (let i = 0; i < a.length; i++) {
    const v = a[i]
    if (typeof v === 'object' && v !== null) {
      if (one !== null) return MANY
      one = v
    }
  }
  return one
}

// Whether the object x is flat (see FLAT). x is a value of the first clone. A
// noted object is not flat, so a plain object is looked up before its keys
// are listed. An array is told first, as in kindNow.
function flatObject(x        , seen      )          {
  if (Array.isArray(x)) return width(x, Array.prototype) <= FLAT && itemsHeld(x) === null
  const proto = Object.getPrototypeOf(x)
  if (proto === Object.prototype) {
    if (seen.ab.has(x)) return false
    const kx = Object.keys(x)
    return kx.length <= FLAT && !holdsObject(x, kx)
  }
  return width(x, proto) <= FLAT && held(x, proto) === null
}

// Whether a plain object holds an object among the values of its keys ka.
function holdsObject(a        , ka          )          {
  for (let i = 0; i < ka.length; i++) if (isObject((a       )[ka[i]])) return true
  return false
}

const isObject = (x         )          => typeof x === 'object' && x !== null

// Two objects of the same kind, neither with own keys, and a's prototype.
// Neither is an array, a typed array or a String object: deepEq compares
// those itself.
// Object.prototype has the constructor of a plain object and no own keys
// Object.keys lists, so an empty {} would equal it. deepEq meets it only where
// it reads an own "__proto__" key that b lacks, and no cloned value is it, so
// an empty {} never equals it. Every other kind differs from it before here:
// by its type, by Array.isArray, by its keys, or by its prototype.
function noKeysEq(a        , b        , proto               , depth        , seen             )          {
  if (proto === Object.prototype) return b !== Object.prototype
  if (proto === Map.prototype) return mapEq(a                         , b                         , depth, seen)
  if (proto === Set.prototype) return setEq(a                , b                , depth, seen)
  if (proto === Date.prototype) return Object.is((a        ).getTime(), (b        ).getTime())
  return boxEq(a, b, proto)
}

// Two Number, Boolean or BigInt objects of the same kind, by their values,
// with Object.is: a clone keeps no own key on one, so its value says all.
// Until round 12 they counted as changed, so an unchanged fold that held one
// re-emitted on every settle (the keys-only cut-off before this lane was
// silent there). Any other kind that reaches here (a RegExp, an Error, an
// ArrayBuffer; a DataView goes to viewEq) counts as changed. A function of
// its own, after the Date line, so that noKeysEq, which V8 inlines into
// deepEq, grows by one call only, and a Date, a Map or a Set never reaches
// these compares.
function boxEq(a        , b        , proto               )          {
  if (proto === Number.prototype || proto === Boolean.prototype || proto === BigInt.prototype)
    return Object.is((a          ).valueOf(), (b          ).valueOf())
  return false
}

// Two typed arrays of the same kind, item by item, by index. Object.keys would
// make a string of each index: that cost 20 to 60 times as much, on typed
// arrays of 64 to a million items. A clone of a typed array holds no named
// key, so its items are all there is to compare. A DataView keeps its bytes
// where this cannot see them, so it counts as changed.
function viewEq(a                 , b                 , seen             )          {
  if (a instanceof DataView) return false
  const x = a                
  const y = b                
  const n = x.length
  if (n !== y.length) return false
  if (seen === null && (budget.left -= n) < 0) throw GIVE_UP
  for (let i = 0; i < n; i++) if (!Object.is(x[i], y[i])) return false
  return true
}

function mapEq(a                       , b                       , depth        , seen             )          {
  if (a.size !== b.size) return false
  let n = 0
  for (const [k, v] of a) {
    if (!b.has(k)) return typeof k === 'object' && k !== null && mapOrder(a, b, n, depth, seen)
    const w = b.get(k)
    if (Object.is(v, w)) {
      if (typeof v === 'string' && v.length > LONG && seen === null) longString(v)
    } else if (!deepEq(v, w, depth, seen)) return false
    if (typeof k === 'string' && k.length > LONG && seen === null) longString(k)
    n++
  }
  return true
}

// Two Maps of the same size, side by side, where mapEq has matched the first n
// entries of a by key already. Each of those keys is a primitive (b has it),
// so the same entry sits at the same place in b exactly when the keys there
// are the same, and its value is not compared again: comparing it again would
// double the work at every level of nested Maps. The entries from n on are
// compared here for the first time, so the first walk counts a long string
// among their keys and values here, as mapEq counts it among the first n
// (see FIRST): a Map comes here at its first object key (straight away when
// that is its first key), and with its long strings uncounted, 20000 rows
// that shared one Map [[{ k }, 0], ['body', a string of a million
// characters]] cost about 2 s a settle, since the Map was never noted.
function mapOrder(
  a                       ,
  b                       ,
  n        ,
  depth        ,
  seen             ,
)          {
  const ib = b.entries()
  let i = 0
  for (const [k, v] of a) {
    const [l, w] = ib.next().value 
    if (i++ < n) {
      if (!Object.is(k, l)) return false
      continue
    }
    if (Object.is(k, l)) {
      if (typeof k === 'string' && k.length > LONG && seen === null) longString(k)
    } else if (!deepEq(k, l, depth, seen)) return false
    if (Object.is(v, w)) {
      if (typeof v === 'string' && v.length > LONG && seen === null) longString(v)
    } else if (!deepEq(v, w, depth, seen)) return false
  }
  return true
}

function setEq(a              , b              , depth        , seen             )          {
  if (a.size !== b.size) return false
  let n = 0
  for (const v of a) {
    if (!b.has(v)) return typeof v === 'object' && v !== null && setOrder(a, b, n, depth, seen)
    if (typeof v === 'string' && v.length > LONG && seen === null) longString(v)
    n++
  }
  return true
}

// Two Sets of the same size, side by side. The first n members of a, which
// setEq found in b already, are primitives, so comparing them again costs one
// Object.is each, and setEq counted their long strings. The members from n on
// are compared here for the first time, so the first walk counts a long
// string among them here (see FIRST), as mapOrder does.
function setOrder(a              , b              , n        , depth        , seen             )          {
  const ib = b.values()
  let i = 0
  for (const x of a) {
    const y = ib.next().value
    if (Object.is(x, y)) {
      if (i >= n && typeof x === 'string' && x.length > LONG && seen === null) longString(x)
    } else if (!deepEq(x, y, depth, seen)) return false
    i++
  }
  return true
}

// 2-arg general fold: non-commutative-safe, O(N) rebuild per batch over the
// parent snapshot. For an ORDERED parent (array-born) the fold walks the
// order channel so string-concatenation-style folds see display order (v2
// parity — v2's iter() walked the dense array). Object init is
// structuredClone'd per rebuild (the v2 mutable-{} accumulator fix: reusing
// one init object across rebuilds compounds contributions). Equality cut-off
// is the base ScalarNode Object.is (v2 used reference equality — same
// contract: a fresh object result re-emits, an identical primitive doesn't).
export class ReduceNode     extends ScalarNode     {
                                                     
                   

  constructor(runtime         , parent              , fn                                         , init     ) {
    super(runtime, parent, 'reduce')
    assertPlainInit(init)
    this.fn = fn
    this.init = init
    this.cur = this.fold()
  }

            applyDelta()       {}

  // Unordered parents fold via the no-copy each() pass; ordered parents need
  // keyed access in display order, so they keep the snapshot read. A parent
  // with no arrival order takes its own method: data 4's path pays one
  // field check.
          fold()          {
    const p = this.parents[0]
    if (p.noArrival) return this.foldNoArrival(p.snapshot())
    const order = p.currentOrder()
    if (order !== null) return this.foldOrdered(p.snapshot(), order)
    let acc = this.seedAcc()
    p.each((k, row) => {
      acc = this.fn(acc, row      , k)
    })
    return acc
  }

  // A parent with no arrival order (numbered): in its order if it has one,
  // else in text-key order (BACKING.md section 5 item 5).
          foldNoArrival(snap                      )          {
    const p = this.parents[0]
    const order = p.currentOrder()
    if (order !== null) return this.foldOrdered(snap, order)
    return this.foldRows(inTextOrder(keyOrderOf(p)                         , snap))
  }

          seedAcc()          {
    return this.init !== null && typeof this.init === 'object' ? structuredClone(this.init) : this.init
  }

          foldRows(rows                                         )          {
    let acc = this.seedAcc()
    for (const [k, row] of rows) acc = this.fn(acc, row      , k)
    return acc
  }

          foldOrdered(snap                      , order                   )          {
    let acc = this.seedAcc()
    for (const k of order) if (snap.has(k)) acc = this.fn(acc, snap.get(k)      , k)
    return acc
  }

            read()          {
    return this.fold()
  }

            recompute(snap                      )          {
    const p = this.parents[0]
    if (p.noArrival) return this.foldNoArrival(snap)
    const order = p.currentOrder()
    if (order !== null) return this.foldOrdered(snap, order)
    let acc = this.seedAcc()
    for (const [k, row] of snap) acc = this.fn(acc, row      , k)
    return acc
  }
}

// 3-arg incremental fold: `add` on an add delta, `remove(prev)` + `add(row)`
// on an update (v2's P3 — the BU2 nested-edit rebuild fallback — is CLOSED:
// the v3 update delta CARRIES prev, so there is no "already-mutated cache"
// problem and no rebuild path at all), `remove` on a remove delta. `init`
// may be a value or a thunk (thunk fires per fresh fold — construction and
// midBatch recompute). The emitted scalar is a structuredClone of the
// accumulator when it's an object (an in-place-mutating fold keeps one
// reference, which could never legally emit under the no-phantom-scalar
// rule), with a deep-equality cut-off so an unchanged fold stays silent.
// The `remove`-must-invert-`add` symmetry contract is unchanged from v2.
export class ReduceIncrementalNode     extends ScalarNode     {
                                                        
                                                           
                   
                  
  // a parent with no arrival order: its keys as text, for the fold's order
  // where the parent has no order of its own; null on every data 4 parent
                                              
  // The cut-off's memory of a first walk that gave up (see sameClone).
                       
                      
  // Whether the published clone holds no array with a named key (see sameClone).
                        
  // While more than 0, the next walk lists arrays the old way, in place: how
  // many more updates that change the fold it does (see LATER).
                        
  // The first walk's road, and how many first walks keep to it before the
  // other is measured (see ROADS).
                      
                      

  constructor(
    runtime         ,
    parent              ,
    addFn                                         ,
    removeFn                                         ,
    init     ,
  ) {
    super(runtime, parent, 'reduce')
    assertPlainInit(init)
    this.addFn = addFn
    this.removeFn = removeFn
    this.init = init
    this.noted = 0
    this.wait = 0
    this.plain = false
    this.inline = 0
    this.road = BIG_PARTS
    this.stay = 0
    let acc = this.seed()
    // a parent with no arrival order (numbered) folds its first state in
    // its order if it has one, as data 4 does, else in text-key order
    // (BACKING.md section 5 item 5), and so each commit's rows where it has
    // no order (settle)
    const text = (this.text = keyOrderOf(parent))
    if (text === null) parent.each((k, row) => { acc = addFn(acc, row      , k) })
    else for (const [k, row] of this.inFoldOrder(parent.snapshot())) acc = addFn(acc, row      , k)
    this.acc = acc
    this.cur = this.publishable()
  }

  // A thunk fires per fresh fold; an object init is cloned per fold (like
  // seedAcc above) so an in-place `add` never mutates the caller's object,
  // never leaks into a second view built from it, and a midBatch recompute
  // starts from a clean seed instead of compounding.
          seed()      {
    if (typeof this.init === 'function') return this.init()
    return this.init !== null && typeof this.init === 'object' ? structuredClone(this.init) : this.init
  }

          publishable()          {
    return this.acc !== null && typeof this.acc === 'object' ? structuredClone(this.acc) : this.acc
  }

            applyDelta(d              )       {
    switch (d.op) {
      case 'add':
        this.acc = this.addFn(this.acc, d.row, d.key)
        break
      case 'remove':
        this.acc = this.removeFn(this.acc, d.prev, d.key)
        break
      case 'update':
        // prev-based inversion: subtract the row AS IT WAS, add it as it is.
        this.acc = this.addFn(this.removeFn(this.acc, d.prev, d.key), d.row, d.key)
        break
    }
  }

            read()          {
    return this.acc
  }

            recompute(snap                      )          {
    let acc = this.seed()
    for (const [k, row] of this.text === null ? snap : this.inFoldOrder(snap)) acc = this.addFn(acc, row      , k)
    return acc
  }

  // A parent with no arrival order: its rows in its order, or in text-key
  // order where it has none.
          inFoldOrder(snap                      )                                 {
    const order = this.parents[0].currentOrder()
    if (order === null) return inTextOrder(this.text                         , snap)
    const out                      = []
    for (const k of order) if (snap.has(k)) out.push([k, snap.get(k)])
    return out
  }

  settle(seq        , origin             )                            {
    const input = this.in0
    if (input === null) return null
    const rows = input.rows                           
    const text = this.text
    if (text !== null && rows.length > 1 && this.parents[0].currentOrder() === null) {
      // the commit's rows in text-key order (stable: a key's deltas keep theirs)
      const xs = rows.map((d) => ({ t: text(d.key), d }))
      xs.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
      for (const x of xs) this.applyDelta(x.d)
    } else for (const d of rows) this.applyDelta(d)
    const next = this.publishable()
    if (sameClone(this.cur, next, this)) return null // deep cut-off (clone ≠ ref equality)
    const prev = this.cur
    this.cur = next
    return { seq, origin, rows: [], order: undefined, scalar: { prev, next } }
  }
}

// ── distinct ─────────────────────────────────────────────────────────────────
//
// Keyed first-seen-values view: output key = bucketKey(projected value) (below); the
// exposed row is the projected value of the distinct key's REPRESENTATIVE —
// deterministically the holder earliest in SOURCE key-insertion order (a
// monotonic per-node arrival counter; an update keeps a key's position, a
// remove + re-add moves it to the end — matching the parent snapshot Map's
// own insertion order). On removal (or projection-move) of the
// representative, the next holder in that order is promoted by rescanning
// the distinct key's holder set (O(holders), the v2 "recompute from tracked"
// discipline). Emits add/remove only on distinct-SET changes and update only
// when the exposed value actually changes (promotion between Object.is-equal
// values is silent — no phantom updates). Per-batch emission is diffed
// against the pre-batch view, so N source deltas touching one distinct key
// consolidate to ≤1 output delta per key.

// The distinct key. A primitive buckets by String(v) (so 1 and '1' share one
// bucket, as pinned since v3). A non-null object buckets by STRUCTURE: JSON
// with every object's keys sorted, arrays kept in order. So { x: 1, y: 2 } and
// { y: 2, x: 1 } are one value, [1, 2] and [2, 1] are two. The rule is JSON's,
// for JSON-safe rows: an `undefined` field is dropped ({ a: undefined } equals
// {}), a Date is its ISO string, a Map or Set is `{}` (so all of them look
// alike), NaN, Infinity and null inside an object are all `null`, and -0 is 0.
// A value JSON cannot write (a cycle, a BigInt) cannot be told apart: it falls
// back to "[object Object]", the old key, and shares that one bucket instead of
// throwing from inside settle. A STRING equal to an object's JSON text shares
// that object's bucket.
//
// A cycle is caught on its first repeat, not by a stack overflow (that costs
// about 20 ms a row). JSON.stringify cannot see the repeat for us, because the
// replacer returns a NEW object at every level. So the replacer keeps the path
// itself: `pathOut` holds what it returned for each open ancestor, `pathIn` the
// original. JSON.stringify calls it with `this` = the holder of the value, so
// popping back to `this` gives the open ancestors without any exit signal.
const pathIn            = []
const pathOut            = []
const CYCLE = Symbol('cycle')

function byKey(               _k        , x         )          {
  if (x === null || typeof x !== 'object') return x
  while (pathOut.length > 0 && pathOut[pathOut.length - 1] !== this) {
    pathOut.pop()
    pathIn.pop()
  }
  if (pathIn.includes(x)) throw CYCLE
  let out          = x
  if (!Array.isArray(x)) {
    const sorted = Object.create(null)                           
    for (const k of Object.keys(x).sort()) sorted[k] = (x                           )[k]
    out = sorted
  }
  pathIn.push(x)
  pathOut.push(out)
  return out
}

function bucketKey(v         )         {
  if (v === null || typeof v !== 'object') return String(v)
  pathIn.length = 0
  pathOut.length = 0
  try {
    return JSON.stringify(v, byKey) ?? Object.prototype.toString.call(v)
  } catch {
    return Object.prototype.toString.call(v)
  } finally {
    pathIn.length = 0
    pathOut.length = 0
  }
}

export class DistinctNode    extends DataNode          {
                                 
                                   // source key → arrival counter
                                       // source key → projected value
                                    // source key → distinct key
                                            // distinct key → holder source keys
                                     // distinct key → exposed value
                         
  // a parent with no arrival order (numbered): its keys as text, and the
  // representative is the holder with the smallest one, never the first to
  // arrive (BACKING.md section 5 item 5); null: arrival, as in data 4
                                              

  // data 5 (data-sink.4): its keys are its own (the values), not a
  // source's rows, so a row here has no version
  versionAt(_key        )                     {
    return undefined
  }

  constructor(runtime         , parent             , fn                      ) {
    super(runtime, 'operator', 'distinct', [parent])
    this.text = keyOrderOf(parent)
    this.domain = null // distinct keys are this view's own (the values, as text)
    this.fn = fn ?? ((r   ) => r           )
    this.pos = new Map()
    this.projOf = new Map()
    this.dkOf = new Map()
    this.holders = new Map()
    this.view = new Map()
    this.counter = 0
    parent.each((k, row) => this._admit(k, row))
    for (const dk of this.holders.keys()) this.view.set(dk, this._exposed(dk))
  }

          _admit(k        , row   )         {
    const v = this.fn(row)
    const dk = bucketKey(v)
    this.pos.set(k, this.counter++)
    this.projOf.set(k, v)
    this.dkOf.set(k, dk)
    let set = this.holders.get(dk)
    if (set === undefined) this.holders.set(dk, (set = new Set()))
    set.add(k)
    return dk
  }

          _expel(k        )         {
    const dk = this.dkOf.get(k) 
    const set = this.holders.get(dk) 
    set.delete(k)
    if (set.size === 0) this.holders.delete(dk)
    this.pos.delete(k)
    this.projOf.delete(k)
    this.dkOf.delete(k)
    return dk
  }

  // The representative's projected value: min arrival position wins.
          _exposed(dk        )          {
    const set = this.holders.get(dk) 
    const text = this.text
    if (text !== null) {
      let bestK                    
      let bestT                    
      for (const k of set) {
        const t = text(k)
        if (bestT === undefined || t < bestT) {
          bestT = t
          bestK = k
        }
      }
      return this.projOf.get(bestK )
    }
    let bestK                    
    let bestP = Infinity
    for (const k of set) {
      const p = this.pos.get(k) 
      if (p < bestP) {
        bestP = p
        bestK = k
      }
    }
    return this.projOf.get(bestK )
  }

  snapshot()                       {
    if (this.pulls) {
      // Pure recompute: first-seen per distinct key in parent snapshot order —
      // the parent Map's insertion order coincides with our arrival counters
      // (updates keep a key's slot; remove + re-add appends in both).
      const m = new Map                 ()
      const snap = this.parents[0].snapshot()
      const rows = this.text === null ? snap : inTextOrder(this.text, snap) // no arrival: smallest text key first
      for (const [, row] of rows) {
        const v = this.fn(row     )
        const dk = bucketKey(v)
        if (!m.has(dk)) m.set(dk, v)
      }
      return m
    }
    return new Map(this.view)
  }

  settle(seq        , origin             )                              {
    const input = this.in0
    if (input === null) return null
    // Phase 1: apply every input delta to holder state, recording which
    // distinct keys were touched. `view` stays pre-batch throughout, so the
    // emission diff below reads honest prev values.
    const touched = new Set        ()
    for (const d of input.rows                          ) {
      switch (d.op) {
        case 'add': {
          const dk = this._admit(d.key, d.row)
          // A key admitted into an ALREADY-OCCUPIED holder set carries the
          // largest arrival counter (misc.ts _admit), so it can never displace
          // the min-position representative — the exposed value can't change,
          // and phase 2's _exposed rescan is O(holders) per touched key. A
          // same-batch expel/move of a prior holder touches the dk itself.
          // (numbered: the representative is the smallest text key, so a
          // new holder may take its place: touch the distinct key)
          if (this.holders.get(dk) .size === 1 || this.text !== null) touched.add(dk)
          break
        }
        case 'remove':
          touched.add(this._expel(d.key))
          break
        case 'update': {
          const oldDk = this.dkOf.get(d.key) 
          const v = this.fn(d.row)
          const dk = bucketKey(v)
          if (dk === oldDk) {
            // Same distinct key: only mark touched when the projected value
            // itself changed — an update that leaves the projection alone
            // (the common non-projection field edit) cannot change anything
            // this view exposes, and phase 2's _exposed rescan is O(holders)
            // per touched key (the corpus distinct/batch hotspot).
            const oldV = this.projOf.get(d.key)
            this.projOf.set(d.key, v)
            if (!Object.is(oldV, v)) touched.add(oldDk)
          } else {
            touched.add(oldDk)
            // Projection moved buckets; the key KEEPS its arrival position
            // (source insertion order is a property of the key, not the value).
            touched.add(dk)
            const set = this.holders.get(oldDk) 
            set.delete(d.key)
            if (set.size === 0) this.holders.delete(oldDk)
            this.projOf.set(d.key, v)
            this.dkOf.set(d.key, dk)
            let ns = this.holders.get(dk)
            if (ns === undefined) this.holders.set(dk, (ns = new Set()))
            ns.add(d.key)
          }
          break
        }
      }
    }
    // Phase 2: diff each touched distinct key pre-batch → post-batch. This
    // guarantees ≤1 output delta per key and no phantom updates.
    const out                      = []
    for (const dk of touched) {
      const was = this.view.has(dk)
      const prev = this.view.get(dk)
      if (this.holders.has(dk)) {
        const val = this._exposed(dk)
        if (!was) {
          this.view.set(dk, val)
          out.push({ op: 'add', key: dk, row: val })
        } else if (!Object.is(prev, val)) {
          this.view.set(dk, val)
          out.push({ op: 'update', key: dk, row: val, prev, path: [] })
        }
      } else if (was) {
        this.view.delete(dk)
        out.push({ op: 'remove', key: dk, prev })
      }
    }
    return out.length ? { seq, origin, rows: out, order: undefined, scalar: undefined } : null
  }
}

// ── tap ──────────────────────────────────────────────────────────────────────

// v2's param-presence dispatch, ported verbatim from operators/tap/index.ts:
// `fn.length` excludes defaulted/destructured params, so source inspection
// catches `(c = {}) => …` / `({type}) => …` (and is robust to minification —
// a USED param is never dropped).
export function tapHasParam(fn     )          {
  if (typeof fn !== 'function') return false
  if (fn.length > 0) return true
  const s = Function.prototype.toString.call(fn)
  // bare single-identifier arrow: `x => …` / `async x => …`
  if (/^\s*(?:async\s+)?[A-Za-z_$][\w$]*\s*=>/.test(s)) return true
  // first parenthesised parameter list has any content (`(c = {})`, `({k})`, …)
  const m = s.match(/\(([^)]*)\)/)
  return !!(m && m[1].trim() !== '')
}

// Effect operator: forwards its input batch UNCHANGED (view = parent
// passthrough; snapshot/currentOrder delegate) and calls fn as an EFFECT —
// per SCHEDULE clause 4 tap fns run after all operator state settles,
// exception-isolated (the v2 inline-during-propagation timing is gone by
// contract). Dispatch:
//   fn with ANY declared parameter → per-row v2-SHAPED records
//     ({type, key, value, at?}, structuredClone'd) via the permanent
//     V2RecordSink wire profile — one call per row delta, positional keys
//     for ordered parents, plus the v2 initial whole-value update record.
//   genuinely parameterless fn → called ONCE per batch, no allocation
//     (and once at construction, matching v2 TapBareValue's XU0).
export class TapNode    extends DataNode    {
                                            // records on a view with no arrival order: through its translator

  constructor(runtime         , parent             , fn                        ) {
    super(runtime, 'operator', 'tap', [parent])
    this.recSub = null
    if (typeof fn !== 'function') throw new Error('data: tap(fn) requires a function')
    if (tapHasParam(fn)) {
      // V2RecordSink's constructor emits the initial whole-value update
      // record ({type:'update', key:[], value: snapshot}) exactly like v2.
      // A view with no arrival order gives its records through its
      // translator (text keys, in text-key order); either way the sink is
      // on this node, so it runs at its place.
      if (!this.noArrival) this.connect(new V2RecordSink   (this, (r) => fn(r)))
      else {
        const e = outward   (this)
        this.recSub = e.connect(new V2RecordSink   (e, (r) => fn(r)))
      }
    } else {
      fn() // v2 TapBareValue fired on the construction XU0
      this.connect({ wantsOrder: false, origin: null, apply: () => fn() })
    }
    this.keepMade()
  }

  // Its rows and order are its parent's (DataNode.readsThrough): cut off
  // while they can change, it keeps a copy (DataNode.kept).
  readsThrough()          {
    return true
  }

  lastKeys()                   {
    return parentKeysThen(this, 0)
  }

  lastRow(key        )          {
    return parentRowThen(this, 0, key)
  }

  lastOrder()                           {
    return parentOrderThen(this, 0)
  }

  snapshot()                 {
    if (this.kept !== null) return new Map(this.kept.rows)                  
    return this.parents[0].snapshot()
  }

  currentOrder()                           {
    if (this.kept !== null) return this.kept.order
    return this.parents[0].currentOrder()
  }

  keepsOrderOf(p               )          {
    return this.parents[0] === p
  }

  settle()                        {
    return this.in0                          // pure passthrough
  }

  dispose()       {
    super.dispose()
    if (this.recSub !== null) this.recSub.dispose()
  }
}

// ── toValue (v2's .to()) ─────────────────────────────────────────────────────
//
// Whole-value projection scalar: every parent batch collapses to
// fn(dense plain snapshot, prevResult) — object-born parents materialize as a
// plain object, array-born as a dense array in display order. The base
// ScalarNode Object.is cut-off preserves v2's reference-equality
// short-circuit contract (an fn returning the same instance every time is a
// no-op subscription).
//
// UNORDERED parents (object-born — the common .to() shape) hand fn an
// incrementally-maintained plain MIRROR instead of a per-batch
// snapshot()+materialize rebuild: applyDelta patches the mirror O(Δ), so a
// single write costs Δ + fn, not 2×O(N) copies + fn (the corpus to/* hotspot,
// STATUS gap 8). fn receives the SAME object instance every call, mutated in
// place between calls — exactly v2's exposure (v2 passed the live underlying
// value); treat it as read-only inside fn. ORDERED parents (a display order
// exists — arrays, sorts) keep the materialize path: order deltas can
// rearrange the dense array arbitrarily, so it is rebuilt per batch. The
// mirror is maintained through ordered phases too, because a mirror() parent
// can repoint between ordered and unordered views — the read path is chosen
// per read, and repoints emit honest per-row diffs so the mirror stays exact.
function hasAdd(b                             )          {
  if (b === null) return false
  for (const d of b.rows) if (d.op === 'add') return true
  return false
}

// An object's names put back in text order (UTF-16 code units), in place.
// JavaScript lists integer-like names first whatever the order they are set
// in, so only the others move.
const INDEX_NAME = /^(0|[1-9][0-9]*)$/
function inTextOrderInPlace(o                         )       {
  const names = Object.keys(o)
  let prev                = null
  let sorted = true
  for (const k of names) {
    if (INDEX_NAME.test(k) && Number(k) <= 4294967294) continue
    if (prev !== null && prev > k) {
      sorted = false
      break
    }
    prev = k
  }
  if (sorted) return
  names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const vals = names.map((k) => o[k])
  for (const k of names) delete o[k]
  for (let i = 0; i < names.length; i++) setOwn(o, names[i], vals[i])
}

export class ToValueNode     extends ScalarNode     {
                                                     
                                         
                                     // the mirror's names: String(key), or a numbered parent's text keys
  // a parent with no arrival order: the mirror's names are kept in text-key
  // order (BACKING.md section 5 item 6), so fn meets one order on every
  // server; null on every data 4 parent
                                              

  constructor(runtime         , parent              , fn                                         ) {
    super(runtime, parent, 'to')
    this.fn = fn
    const str = (this.str = keyText(parent))
    const text = (this.text = keyOrderOf(parent))
    const m                          = {}
    // a row keyed __proto__ is a field of fn's argument, not its prototype
    if (text === null) parent.each((k, v) => setOwn(m, str(k), v))
    else for (const [k, v] of inTextOrder(text, parent.snapshot())) setOwn(m, str(k), v)
    this.mirror = m
    const order = parent.currentOrder()
    this.cur = fn(order === null ? m : materialize(parent.snapshot(), order), undefined)
  }

            applyDelta(d              )       {
    if (d.op === 'remove') delete this.mirror[this.str(d.key)]
    else setOwn(this.mirror, this.str(d.key), d.row)
  }

            read()          {
    // a name added this commit went last: put the mirror back in text-key
    // order, in place (fn still gets the same object every call)
    if (this.text !== null && hasAdd(this.in0)) inTextOrderInPlace(this.mirror)
    const p = this.parents[0]
    const order = p.currentOrder()
    if (order === null) return this.fn(this.mirror, this.cur)
    return this.fn(materialize(p.snapshot(), order), this.cur)
  }

            recompute(snap                      )          {
    // midBatch flush-on-read — pure from the parent, never touches the mirror
    return this.fn(plainOf(this.parents[0], snap, this.parents[0].currentOrder()), this.cur)
  }
}

// ── keysView / valuesView ────────────────────────────────────────────────────

// Incremental keyed view of key → String(key). Adds/removes only — an update
// can't change a key, so update deltas are inert (no phantom emissions).
export class KeysNode    extends DataNode         {
                                   
                                     // String(key), or a numbered parent's text key

  constructor(runtime         , parent             ) {
    super(runtime, 'operator', 'keys', [parent])
    this.view = new Map()
    const str = (this.str = keyText(parent))
    parent.each((k) => this.view.set(k, str(k)))
  }

  snapshot()                      {
    if (this.pulls) {
      const m = new Map                ()
      for (const k of this.parents[0].snapshot().keys()) m.set(k, this.str(k))
      return m
    }
    return new Map(this.view)
  }

  settle(seq        , origin             )                             {
    const input = this.in0
    if (input === null) return null
    const out                     = []
    for (const d of input.rows                          ) {
      if (d.op === 'add') {
        const s = this.str(d.key)
        this.view.set(d.key, s)
        out.push({ op: 'add', key: d.key, row: s })
      } else if (d.op === 'remove') {
        const s = this.view.get(d.key)          
        this.view.delete(d.key)
        out.push({ op: 'remove', key: d.key, prev: s })
      }
      // update: the key is unchanged — inert by construction
    }
    return out.length ? { seq, origin, rows: out, order: undefined, scalar: undefined } : null
  }
}

// Identity map view of rows: snapshot delegates to the parent, row deltas
// forward as-is (prev is already correct under identity). Unordered — the
// order channel is not forwarded (v2's values() was a dense array; here
// order-hungry sinks should sit on the parent).
export class ValuesNode    extends DataNode    {
  constructor(runtime         , parent             ) {
    super(runtime, 'operator', 'values', [parent])
    this.keepMade()
  }

  // Its rows are its parent's (DataNode.readsThrough): cut off while they
  // can change, it keeps a copy (DataNode.kept).
  readsThrough()          {
    return true
  }

  lastKeys()                   {
    return parentKeysThen(this, 0)
  }

  lastRow(key        )          {
    return parentRowThen(this, 0, key)
  }

  // unordered (the order channel is not forwarded)
  lastOrder()                           {
    return null
  }

  snapshot()                 {
    if (this.kept !== null) return new Map(this.kept.rows)                  
    return this.parents[0].snapshot()
  }

  settle(seq        , origin             )                        {
    const input = this.in0
    if (input === null) return null
    const rows = input.rows                          
    return rows.length ? { seq, origin, rows, order: undefined, scalar: undefined } : null
  }
}

// ── factories ────────────────────────────────────────────────────────────────

export function max   (src             , col         )             {
  return new MaxNode(src.runtime, src, col)
}
export function min   (src             , col         )             {
  return new MinNode(src.runtime, src, col)
}
// W12: the COLUMN overload — some('active') ≡ some(r => !!r.active). v2
// accepted a column for sum/max/min/avg/filter but not some/every, and
// fero's R=∞ facade crashed live on exactly that asymmetry ("fn is not a
// function", fero DECISIONS Q2). A string arg is declarative (dedups by
// column; a closure never dedups).
function colPred   (fnOrCol                                )                      {
  if (typeof fnOrCol === 'string') {
    const col = fnOrCol
    return (r     ) => (r == null ? undefined : r[col])
  }
  if (typeof fnOrCol !== 'function')
    throw new Error(`data: some()/every() take a predicate fn or a column name, got ${typeof fnOrCol}`)
  return fnOrCol
}
export function some   (src             , fn                                )              {
  return new SomeNode(src.runtime, src, colPred(fn), fieldOf(fn))
}
export function every   (src             , fn                                )               {
  return new EveryNode(src.runtime, src, colPred(fn), fieldOf(fn))
}
// Dispatch mirrors v2: a function-valued second arg selects the 3-arg
// incremental form (add, remove, init); otherwise (fn, init) general fold.
export function reduce   (
  src             ,
  fnOrAdd                                        ,
  removeOrInit     ,
  init      ,
)                {
  // text keys to the user's fns (BACKING.md section 5)
  return typeof removeOrInit === 'function' && !(removeOrInit instanceof DataNode)
    ? new ReduceIncrementalNode(src.runtime, src, textKeyed3(src, fnOrAdd), textKeyed3(src, removeOrInit), init)
    : new ReduceNode(src.runtime, src, textKeyed3(src, fnOrAdd), removeOrInit)
}
export function distinct   (src             , fn                      )                  {
  return new DistinctNode(src.runtime, src, fn)
}
export function tap   (src             , fn                        )             {
  return new TapNode(src.runtime, src, fn)
}
export function toValue   (src             , fn                                         )                 {
  return new ToValueNode(src.runtime, src, fn)
}
export function keysView   (src             )              {
  return new KeysNode(src.runtime, src)
}
export function valuesView   (src             )                {
  return new ValuesNode(src.runtime, src)
}

// ── registry entries ─────────────────────────────────────────────────────────
// dedupKey per the value-identity rule: string columns dedup, fns never;
// no-arg forms have trivially well-defined identity.

defineOperator({
  name: 'max', kind: 'aggregate', category: 'holistic', declarative: true,
  create: (src, col) => max(src, col),
  dedupKey: (col) => (typeof col === 'string' || col === undefined ? `max:${col ?? ''}` : null),
})
defineOperator({
  name: 'min', kind: 'aggregate', category: 'holistic', declarative: true,
  create: (src, col) => min(src, col),
  dedupKey: (col) => (typeof col === 'string' || col === undefined ? `min:${col ?? ''}` : null),
})
defineOperator({
  name: 'some', kind: 'aggregate', category: 'aggregate-decomposable', declarative: false,
  create: (src, fn) => some(src, fn),
  dedupKey: (fn) => (typeof fn === 'string' ? `some:${fn}` : null), // W12: col form dedups
})
defineOperator({
  name: 'every', kind: 'aggregate', category: 'aggregate-decomposable', declarative: false,
  create: (src, fn) => every(src, fn),
  dedupKey: (fn) => (typeof fn === 'string' ? `every:${fn}` : null), // W12: col form dedups
})
defineOperator({
  name: 'reduce', kind: 'aggregate', category: 'holistic', declarative: false,
  create: (src, fnOrAdd, removeOrInit, init) => reduce(src, fnOrAdd, removeOrInit, init),
  dedupKey: () => null,
})
defineOperator({
  name: 'distinct', kind: 'bucket', category: 'holistic', declarative: false,
  create: (src, fn) => distinct(src, fn),
  dedupKey: (fn) => (fn === undefined ? 'distinct' : null),
})
defineOperator({
  name: 'tap', kind: 'effect', category: 'iter', declarative: false,
  create: (src, fn) => tap(src, fn),
  dedupKey: () => null,
})
defineOperator({
  name: 'to', kind: 'rebuild', category: 'holistic', declarative: false,
  create: (src, fn) => toValue(src, fn),
  dedupKey: () => null,
})
defineOperator({
  name: 'keys', kind: 'row', category: 'iter', declarative: true,
  create: (src) => keysView(src),
  dedupKey: () => 'keys',
})
defineOperator({
  name: 'values', kind: 'row', category: 'iter', declarative: true,
  create: (src) => valuesView(src),
  dedupKey: () => 'values',
})
