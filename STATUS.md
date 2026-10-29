# v4 — status

*v4 = v3 + the fero wishlist, NOW THE REPO ROOT (promoted 2026-08-16; the v2
root surface, the frozen v3/ tree, the site, examples, and e2e layer live on
at the `v3` branch tip). Scaffolded 2026-08-01 as a full copy of `v3/` (v3
tip `ac37717`) with identities rebranded `data.v3` → `data.v4`. The wishlist
source of truth is fero-v2's DESIGN-DATA3.md (at fero's `master` branch tip
under `v3/` — retired from its v4 root, promoted the same day as ours)
(W1–W17); this file tracks their landing. Consumer: fero v4 (`../fero-v2`,
its repo root), whose substrate imports `../../data/api/index.ts`.*

Run: `npm test` / `npm run typecheck` / `npm run perf`.

## Wishlist ledger

| # | P | Item | State |
|---|---|---|---|
| W1 | P2 | Native wire egress (CommitBatch→WireRecord emitter + keyDomain batch header) | DONE — wireSink() + WireBatch; leaf-at-path settled |
| W2 | P1 | Origin-capable clone-free public subscription (connect opts / sink()) | DONE — sink() + connect opts |
| W3 | P1 | Deep-path law: (a) nested-field remove IMPL; (b) absent-remove no-op SPEC-PIN; (c) vivify-under-null/scalar SPEC-PIN; (d) per-record ingest isolation IMPL | DONE — SCHEDULE clause 10, VERSION 2 |
| W4 | P1 | Executable SCHEDULE suite (conformance/schedule.test.ts) + SCHEDULE_VERSION export | DONE — 16 tests over the 11 clauses (grown by W3/W15) |
| W5 | P3 | Backing-mounted sources ($(backing)) | DONE — mount(runtime, backing) live mirror |
| W6 | P3 | Pre-commit veto — doc-only under fero §4.1 | DONE (doc): fero owns the write trap (DESIGN-DATA3 §4.1) — every fero-side validation/auth bounce happens BEFORE data sees the write; no data-side veto hook needed. Returns as a real ask only if fero abandons §4.1. |
| W7 | P1 | Hot ingest lane (pre-declared profile, numeric type tags, lazy records) + replication corpus row + remove-floor statement | DONE — lane() + m3 gate (0.171× at frame-16) |
| W8 | P1 | Alloc + sink-cost budgets, gated, joint methodology; onCommit zero-cost-unhooked clause | DONE — m4-budgets gate (5 sections) + push-time suppression |
| W9 | P2 | Public each()/rowCount() + safe (COW/frozen-rows) snapshot | DONE — handle protocol + freeze opt |
| W10 | P3 | Re-scopable filter(fn, dep) via the reactive binder | DONE — RescopeFilterNode (dep = second parent) |
| W11 | P2 | Public promote()/adoption control | DONE — kernel + api + types |
| W12 | P2 | some(col)/every(col) overloads | DONE — col form + dedup |
| W13 | P3 | median/percentile/quantile | DONE — sorted-multiset QuantileNode, R-type-7 |
| W14 | P3 | Per-path connect() / deep-scalar emission | DONE — connectPath on source children |
| W15 | P3 | Value-domain portability clauses + NUL-key conformance | DONE — SCHEDULE clause 11 (VERSION 3) + conformance |
| W16 | P3 | Cancel "Phase 0.5 on v2" (docs) | DONE: the v2-side additive ingress (v3/STATUS.md:438 'fero Phase 0.5 items remain undone') is FORMALLY CANCELLED — fero migrates straight onto v4; nobody builds the v2-side apply()/clone:false/TIMING.md items. |
| W17 | P3 | fero-facing tracking artifact (this file IS it — keep current) | done (this file) |

## Baseline

- 2026-08-01 scaffold run: **test:v4 286/286 PASS** (byte-identical inherit
  from v3 apart from the identity rebrand). typecheck:v4 / perf:v4 verification
  pending in the log below.
- Copy caveats to watch: typecheck programs (`data/v4` importSource
  self-resolves via the tsconfig paths map).
- 2026-08-03 — the perf gates are SELF-CONTAINED: m1/m2/m3's v2-comparative
  referents were retired ahead of the v4 root promotion (final recorded A/B:
  m1 bare 0.65×/chain 0.77×, m2 brush 1.11×/batch 0.76×, m3 frame-16 0.151×
  of fero's v2 terminal apply — all under the 1.15× gates). They now gate on
  machine-calibrated absolute ceilings + the m1 chain/bare ratio + m3's
  cross-lane state equality; m4-budgets unchanged. The informational
  v2-comparison benches (corpus.bench, crossfilter-example.bench + children)
  were deleted with their referent.

## Log

- 2026-08-01 — scaffold: `cp -r v3 v4`, symbol/entry rebrand sed (0 residual
  `data.v3` refs), root scripts `test:v4`/`typecheck:v4`/`perf:v4` added;
  test:v4 286/286.
- 2026-08-03..16 — the ADVERSARIAL RE-EVALUATION (28-agent review, every
  serious finding double-verified) and its fix series, 7 data-side commits:
  wireSink application-order emission + keyDomain-from-key-identity (W1
  egress was desyncing replicas on compound array-born batches and
  mislabeling derived views); clause-7 mid-batch attach deferral
  (`attachSettled` — SCHEDULE_VERSION 3 → 4); ingest/lane reject delivery
  surviving a throwing effect sink; clause-10 edge pins (clean string-vivify,
  array-delete precedence, the four deleted-marker merges); the shipped-types
  catch-up (Reserved +7, some/every col overloads, promote → Writes,
  module-level ingest/lane/HOT/mount declared, surface.ts synced, fixtures);
  SCHEDULE.md drift repairs (header version, CI claim, clause-6 origin
  wording). Suite 330/330. fero-side: the lens write-builtin backdoor closed
  (set/update/patch/remove route through issue(); insert/ingest/raf/dispose
  throw; first()/last() wrap as lenses) and the ./internals entry repaired —
  fero 299/299 + 18/18 contract clauses.
- 2026-08-16 — THE ROOT PROMOTION: perf gates made self-contained (see
  Baseline), then the v4 tree moved to the repo root and everything else
  retired (v2 surface, v3/, site, examples, e2e, benches, dist, tsup,
  Playwright; package.json → name `data` v4.0.0, source-served exports, CI =
  test+typecheck, hook = the four-program type gate). fero re-pointed to
  `../../data/api/index.ts` + `../../data/conformance/schedule.test.ts`.
  Full battery green in both repos post-move.
- 2026-08-16 (later) — FERO'S OWN ROOT PROMOTION: fero-v2 moved its v4 tree
  to its repo root too (branch `v4`, package `fero` 4.0.0; its v2 surface +
  frozen v3 tree — incl. DESIGN-DATA3.md — live on at its `master` tip). The
  seam is now exactly one directory apart: substrate imports
  `../../data/api/index.ts`, contract ride
  `../data/conformance/schedule.test.ts`. fero battery green post-move
  (299/299 + 18/18 + perf 36/36).
- 2026-09-21..22 — THE LANDING PAGE + NPM READINESS. The page (`site/`: the
  real engine type-stripped into `lib/`, every printed digit attested, the 18
  SCHEDULE proofs run in-tab — audit 0 problems) went live at
  https://pemrouz.github.io/data/ on 2026-09-21: `main` fast-forwarded to v4
  (192 commits), `.github/workflows/pages.yml` builds it on push; INTERIM
  while the repo's Actions are locked, `site/lib` + `site/gen` +
  `site/index.html` are tracked and a root `index.html` redirects into
  `site/`. 2026-09-22, `data@4.0.0` made publishable: Node refuses to
  type-strip under node_modules, so `build.mjs` emits `dist/` — the sources
  type-stripped FILE-FOR-FILE from the exports' entries (gates: `node --check`
  per module, no `.ts`/`node:` specifier survives, 0 dependencies, a
  fresh-process consumer smoke); `exports` → dist + the CURATED types
  (`types/public.d.ts` for `.`, `types/jsx-runtime.d.ts` for `./jsx-runtime`
  + `./jsx-dev-runtime`, `types/devtools.d.ts` for `./devtools`, all gated by
  tsconfig.public.json); `files` whitelist (dist, the three type files,
  SCHEDULE.md, README, LICENSE); `prepublishOnly` = build + test + typecheck;
  `npm run pack:check`. In-repo consumers stay source-served (fero's
  `../../data/api/index.ts`, the suite, perf, the site's strip). README /
  CLAUDE.md / the site's install copy now say `npm i data` + `from 'data'`.
- 2026-10-05 — two operator fixes from fero's work plan, no SCHEDULE clause
  touched, `SCHEDULE_VERSION` stays 4. `reduce(add, remove, init)` now clones
  an object `init` per fold (`seed()` mirrors the 2-arg `seedAcc`): an
  in-place `add` no longer fills the caller's `{}` or leaks into a second view
  built from it (I-38). `distinct()` with no function buckets an object row by
  structure — JSON with sorted keys, arrays in order, primitives still
  `String(v)` so `1` and `'1'` share — instead of every object being
  `"[object Object]"`; a cyclic value falls back to that old bucket (I-37).
  `za(comparator)` reverses the tiebreak inside the comparator too: pinned by a
  test and a line on the type. Each fix has its red-then-green test in
  `ops/misc.test.ts` / `ops/ordered.test.ts`.
  Review follow-ups: a cyclic `distinct()` row is caught on its first repeat
  (the replacer keeps the path) instead of by a ~20 ms stack overflow; an
  object `reduce` init is `structuredClone`d, so it must be cloneable and a
  class instance comes back as a plain object (said on the type).
- 2026-10-11 — one throwing function no longer stops the runtime
  (`SCHEDULE_VERSION` 4 → 5). Found by the fero site's café demo: a
  filter's predicate threw on a row set to `null`, the throw escaped the
  commit half-way, and from then on EVERY later commit in the runtime — the
  same source, a brand-new source and filter, a source with no filter at
  all — rethrew it (the stale agenda re-settled the filter; the stale emit
  lists would have redelivered the failed batch). The commit itself had
  also starved its siblings: the source's sinks never saw the write, later
  sibling views never settled. Now each node's settle is exception-isolated
  like an effect (clause 4): `filter`, `map` and the compare filters leave
  the row their function throws on OUT of the view until that row changes
  (MapNode keeps membership: removing a left-out row is a no-op, updating
  one is an add); any other operator that throws mid-settle is stopped
  (disposed); every other node settles, every effect runs, and the failures
  join the flush's `AggregateError` — "data: N view(s) [and M effect(s)]
  failed during commit", one error per view per commit naming its rows,
  the original throw as `cause` (effects-only commits keep the old
  message). A commit that unwinds anyway (an internal fault) now empties
  its scratch. Two more of the same class: the cycle cap (clause 5) fired
  with the source dirty and the queue full, so the next write on ANY source
  resumed the cycle and threw again — it now fires between commits and
  drops the rest of the cascade; and a view whose function threw while it
  was being BUILT stayed attached to its parents, unheld, re-running that
  function on every later commit — `operatorCall` now disposes what it
  built. Tests: conformance clauses 4 and 5 extended (still 18 tests), plus
  rowops/api/kernel cases (suite 338 → 347); every new test is red on the
  old code, and five deliberate breakages of the fix each turn one red.
  Gates: typecheck clean; perf m1–m4 green, the same within noise run back
  to back against the old tree and in ONE process with both runtimes
  interleaved (B4's suppressed/sink-free ratio 1.23–1.28 on both); fero on
  the fixed tree 798/798 + contract 18/18, perf 50/50; the site's in-tab
  proofs 18/18, audit 0 problems. Not done: group, distinct, sort
  comparators, reduce, to() and the function forms of some/every/max/min
  still STOP on a throw rather than leaving the row out.
- 2026-10-26 — the 3-arg `reduce` sees a change inside its accumulator,
  compares a cyclic, deep or very large one as a graph, and remembers a first
  walk that gave up (fero's wave 7, on Opus; fero V4-73). No SCHEDULE clause
  touched, so `SCHEDULE_VERSION` stays 5: clause 8 asks only `!Object.is(prev,
  next)` of a scalar delta, and two clones always differ. `reduce(add, remove,
  init)` publishes a `structuredClone` of its accumulator and stays silent
  while the new clone is deep-equal to the last. That `deepEq` compared
  `Object.keys` only:
  - a Map, Set or Date accumulator never re-emitted after the view was built
    (fero's STATUS, from a probe on 2026-10-08);
  - `{}` equalled an empty Map, `{ x: undefined }` equalled `{ y: undefined
    }`, `[, 1]` equalled `[2, 1]`, and an own `"__proto__"` key equalled a
    missing one;
  - a cycle, or arrays nested 3250 to 3500 deep, overflowed the walk and
    stopped the view;
  - a typed array went through `Object.keys`.

  Now two kinds never match.
  - An array compares item by item, and a hole only matches a hole.
  - A plain object compares by its own keys in any order: a missing key is not
    an undefined one, and an own `"__proto__"` is not the prototype.
  - A typed array compares by its items, by index, and by them only (not its
    offset, the bytes outside its view or its buffer).
  - A Map compares by its entries and a Set by its members, in any order, or
    in insertion order when a key or a member is an object.
  - A Date compares by its time, a String object by its value, in one string
    compare (its characters still count as its values), and a Number, Boolean
    or BigInt object by its value, with `Object.is` (so -0 is not 0).
  - A RegExp, an ArrayBuffer, a DataView or an Error counts as changed.

  The first walk compares what every path reads, as `util.isDeepStrictEqual`
  does. It gives up past 100 levels or past 1,000,000 counted values (items,
  own keys, entries, members and a String object's characters, once per path;
  not a primitive string's characters). A second walk then pairs each object
  of one clone with one of the other, from the top, in a note. It does not
  note a small object: 16 values or fewer, at most one of them an object, and
  that one flat (16 values or fewer, none an object). Every check counts what
  the walk walks: an array's slots, own keys, a Map's entries once each, a
  Set's members, a typed array's items, a String's characters, and 0 for a
  Date, a boxed value or a DataView. `width` counts them for every kind but a
  plain object, whose own keys `deepEq` and `flatObject` list. It compares a
  small object on every path, at most 2 objects and 32 values, except the last
  small pair of each kind it compared (one that holds an object, one that is
  flat): it keeps those and counts each as equal when it meets it again.
  `deepEq` keeps or notes only a plain object, told by its constructor, or by
  its prototype when the constructor is not Object (an own `"constructor"` key
  would hide it from a test of `constructor === Object` alone); `metBefore`
  keeps or notes every other kind. So a fold with a cycle, deeper than 100
  levels or past the budget is compared as a graph: unchanged, it stays
  silent, and a ring that grows by an equal node re-emits. Each reduce
  remembers a first walk that gave up: its next 16 settles start with the
  noted walk, then it tries the first walk again, waiting twice as long after
  each retry that gives up again, up to 1024, and 16 again after a first walk
  ends. The noted walk compares the whole fold, so this never hides a change;
  it may emit a change only in which noted objects are shared. Its price: on a
  fold back under the budget the noted walk costs 1.3 to 17 times the first
  walk for the cut-off alone and up to 1.8 times a whole settle on the other
  shapes measured (about 1 on flat rows), about 2 to 2.4 on chains of 30
  one-slot arrays, for up to 16 settles after one give-up and up to 1024 after
  many, until the next retry finds the first walk ends again. A walk that
  overflows the stack, or whose note outgrows a Map (2^24 entries), counts as
  changed, so the view is never stopped.

  Not emitted:
  - a change to a named key on an array alone;
  - a new order of a Map whose keys, or a Set whose members, are all
    primitives, or of a plain object's keys (`value()` keeps the old order
    until the next real change);
  - which objects a fold compared by its paths shares (for up to 1024 settles
    after its first walk gave up, a fold is compared as a graph, and such a
    change is emitted);
  - which small objects a fold compared as a graph shares;
  - a typed array's offset or the bytes outside its view;
  - which typed arrays share a buffer;
  - the items of a typed array on a SharedArrayBuffer.

  What it costs (the cut-off alone unless a whole settle is named; one tree
  per process, with an A/A copy; the old code never looked inside a Map or a
  Set, so for those round 7's code, a217796, is the base):
  - The first walk counts at most 1,000,000 values, about 60 to 70 ms here, on
    any fold whose paths count that many, however few objects it has. A fold
    just under that never gives up and pays it on every settle (23 tasks that
    each link the two before: 785568 values, about 50 ms). A fold over it pays
    it once in 17 to 1025 settles: through fero, a write next to a Map of 28
    or 60 such tasks holds the loop 2.7 to 2.8 ms (old data 2.6 to 2.9, round
    9 50 to 56), and 48 to 75 ms on the 1st, 18th and 51st of 60 writes. A Map
    of 10000 numbers that links to itself: 47 ms when the first walk is tried,
    0.6 ms otherwise.
  - The memory's window: a fold back under the budget pays the noted walk, not
    the first walk, for up to 16 settles after one give-up and up to 1024
    after many. On folds of 0.3 to 0.9 million counted values (review 10, at
    load 5): a Map of `{ id, tags }` 1.5 to 1.7 times the first walk, flat
    rows 1.8 to 2.2, rows that hold two objects 3.2 to 3.7, `[i, [i], [i]]`
    6.0 to 6.2, chains of 5 one-slot arrays 8.3 to 10.7 and of 30 13.3 to 15.3
    (about 620 ms more a settle); a whole settle 1.3 to 1.8 times on the
    chains of 5 and rows that hold two objects, and 1.8 to 2.4 on the chains
    of 30 (review 12, six passes). The integrator kept the wait (16, doubling,
    1024): a shorter one spends the 60 to 70 ms first walk more often on a
    fold that stays past the budget (next to 28 linked tasks through fero, 6
    to 10 in a hundred of the average write at a cap of 256, 1.6 to 2.6 at
    1024).
  - The budget counts values, not a primitive string's characters. A clone
    copies a string at each place it sits, so only a string inside a shared
    object costs more than its copy: 20000 rows that share one `{ body }` of a
    million characters take 1.7 to 3.6 s a settle, the same in an array and a
    Map at one load (measured side by side), and by the same walk in a plain
    object or a Set. For rows in an array or a plain object the old code paid
    the same; for rows in a Map or a Set this cost is new, since the old code
    never looked inside one (0 ms on the same Map). A String object's
    characters do count: the same rows sharing one String object take 36 ms
    (round 10's code, which listed its keys, 2.3 to 2.6 s; with its characters
    uncounted, round 11's first fix, 2.8 to 3.2 s).
  - Many paths in a row to one small object cost it once: a million paths to
    one `{ a, kid: { b } }` take 21 to 22 ms, against 190 ms on the old code.
  - Paths that alternate between shared small objects cost what copies would:
    0.4 to 0.5 µs a path for small rows, 2.0 to 2.35 µs for the largest small
    plain objects and Maps, at most 2.3 times round 7's own worst (flat
    objects of 16 in turn); 2.5 µs where the note holds a million objects. A
    small Map whose one object is a key: 2.1 to 3.1 times round 7's worst. A
    small object that holds a String object of 16 characters or fewer: 0.4 to
    1.7 times (4 to 7 before round 11; round 7's code, which noted such a
    holder, 6 to 11 times less on the very same shape). An object that holds
    two objects or more is noted, and meeting it again costs two lookups:
    review 9's alternating small Maps, 2.2 to 3.6 s on round 9's code, cost 29
    to 39 ms, 0.90 to 1.02 times round 7's.
  - Past the budget, with nothing shared, against the same code with no
    budget: rows of flat or small objects 1.5 to 3.0 times (0.88 to 1.07 times
    round 9's code); rows that hold two objects or more 2.9 to 3.9 (round 7's
    price; up to 3.6 times round 9's, which left them small: a million `[i,
    [i], [i]]` take 0.86 s against 0.24 s); objects of 17 values and rows a
    level deeper 4.3 to 4.6; chains of one-slot arrays 12 to 16 (round 8: 17
    to 24 at four million values, 21 to 24 at eight, 8 to 10 s). On settles
    that start with the noted walk, the first walk's 60 to 70 ms come off.
  - A whole settle: review 7's four row shapes 0.62 to 0.85 times round 7's
    code, 1.03 to 1.37 times the old code.
  - Under the budget, the first walk is unchanged by round 10 (0.95 to 1.04
    times round 9's code on 13 shapes). Round 11 nested its String check with
    the typed-array check, and V8's optimized `deepEq` then called the
    `ObjectGetPrototypeOf` builtin on each Date, Map or Set held directly in
    an array and on each small Map in a Map: an array of 20000 Dates cost 1.4
    to 1.6 times round 10's, a Map of 5000 small Maps 1.1 to 1.3 (review 11).
    Round 12 puts the String check on a line of its own: `deepEq`'s optimized
    code on Dates, Maps and Sets in an array and on a Map of small Maps is
    again round 10's size with round 10's builtin calls, and the first walk
    reads 0.86 to 1.11 times round 10's code on 13 shapes, those among them
    (round 10's own two copies 0.88 to 1.12 against their mean; round 11's
    code 1.55 on the Dates, 1.34 on small Maps in an array and 1.15 on a Map
    of small Maps); a whole unchanged settle of an array of Dates, a Map of
    small Maps and a Map and a Set of Dates 0.90 to 0.99. Against the old
    code, in one process: dense arrays 0.3 to 0.4 times, flat plain objects
    0.96 to 1.02, trees and chains of small plain objects 0.98 to 1.12, sparse
    arrays 1.34 for 10000 slots, typed arrays 0.02 to 0.06. No perf gate
    reaches `reduce`; these numbers come from scratch A/Bs with an A/A copy.

  Tests: `ops/misc.test.ts` went from 30 to 76 (the suite from 347 to 393). 42
  of the lane's 46 new tests are red on the old code, and the other 4 pin
  breakages of the new code. Round 10 adds: a count test of the kept flat pair
  (1210 against round 9's 1212), a ring and a 24-level shared DAG of plain
  objects with own `"constructor"` keys (a broken budget or note fails it in
  seconds; at 40 levels it hung the suite), the one-object boundaries (two
  held objects, 16 and 17 values with one, a Map entry once, a String of 16
  and 17, a DataView), count pins of rows that hold two objects (2008 sets,
  2212 and 2216 gets), and two tests of the memory (the noted settles 3 to 17
  after a give-up on settle 1; retries on settles 1, 18, 51, 116, 245, 502,
  1015, 2040, 3065). Round 11 adds: a String object compared by its value (an
  empty one that stays empty is silent, and its keys are never listed), String
  objects that 2000 rows share counting their characters (string compares per
  settle [998, 2, 2]; [2000, 2000, 2000] with them uncounted), and the
  memory's wait starting again after a first walk that ends by finding a
  change (the first walk gives up on settles 1, 19, 36, 69: settle 18's retry
  ends at n). Round 12 adds: a Number, Boolean or BigInt object compared by
  its value (silent when unchanged, under the budget and past it; NaN stays
  NaN, -0 is not 0, and a BigInt object of 2^60 + 1 turning 2^60 + 2 re-emits,
  which a compare through Number() would miss), and the same reset from a wait
  of 64 (it gives up on settles 1, 18, 51, 117, 134, 167; a wait halved
  instead of reset gives 182) and from the cap of 1024 (1, 18, 51, 116, 245,
  502, 1015, 2041, 2058, 2091; a reset of small waits only gives 3066). On
  1cdc23a (the same code; the three commits after it add two assertions and
  comments), round 12's mut18 (28, all red), round 10's mut15 (50, 48 red),
  review 10's rev10 (19, 18 red) and review 11's rev11 (6 apply, 5 red; its
  other 10 name round 11's layout, and mut18 carries them) turn a test red but
  for the equivalent, speed-only or unobservable ones named before; round 10
  counted 213 deliberate breakages over every round's set on ff667bc, 203 red.

  Gates, on e6864c7 (the final head differs by one comment line): data's
  battery 393/393, typecheck clean, perf m1–m4 green; ops/misc.test.ts 76/76
  with review 12's three surviving mutants red (the reset kept above a small
  wait, twice; boxEq through Number()); fero's contract 18/18, its 67 perf
  pins and api/data.perf.ts green against this tree (fero v4 8cc516d).

  Not done: `conformance/replay.ts`'s `deepEq` (the oracle) still compares
  `Object.keys`, so `conformScalar` cannot catch a wrong Map-valued scalar.

- 2026-10-29 — data equality (fero's lane 17, on Opus, seven rounds; fero V4-86): the replay oracle compares by kind, apart from the code it checks; the 3-arg `reduce` sees a change to a named key on an array, and lists arrays only once a walk has found no change; its first walk compares a big shared part once; and on a fold where that costs less by count, it notes every part, measuring the two ways on one settle, the measure of the first way walking as the second does. No SCHEDULE clause touched: `SCHEDULE_VERSION` stays 5.
  - The oracle. `conformance/replay.ts`'s `deepEq` compared `Object.keys` only, so a scalar check over a wrong Map, Set or Date passed, a hole equalled an undefined, and an array's named keys went unseen. The new one imports nothing from `ops/` and is written the plain, slow way: the same prototype and kind, then every own enumerable string key through its descriptor (holes, named keys, an own `"__proto__"`), then the kind's own parts (an array's length; a Map's entries and a Set's members in any order, object keys matched by the same equality, first match wins; a Date's time; a boxed value by `Object.is`; a RegExp's source and flags; an Error's name, message and cause; a buffer's or a DataView's bytes); a WeakMap, WeakSet, WeakRef or Promise matches only itself. Each comparison is a generator on an array the driver keeps, so 100000-deep arrays never grow the stack; a set of begun pairs ends cycles, and a failed Map or Set try takes its pairs out again. `assertScalarOracle` is the scalar twin of `assertOracle`. Against `util.isDeepStrictEqual`: 0 differences on 8000 random plain pairs (the old oracle: 541 in 4000), and 0 on 8000 richer ones (the old: 907 in 4000). On data with no cycle these are the places found where the oracle parts from node: on clones, a float typed array (a Float16Array, Float32Array or Float64Array) that holds NaNs of two bit patterns (the oracle compares items by `Object.is`, node bytes in strict mode), and on data that is not a clone also symbol keys, a RegExp's `lastIndex`, an AggregateError's `errors`, two WeakRefs to one object (a WeakRef matches only itself) and a host object such as a URL (whose state is not an own key). On a cycle the oracle goes by paths, so a ring of one node equals a ring of two equal ones, where node says not.
  - Named keys. Once an array's items match, `namedEq` lists `Object.keys` of both sides; the keys after the items are the named ones, so `"01"`, `"1e3"`, `"-0"` and `"4294967295"` are named keys, and a key the other side lacks is looked up, never read. On the second walk an array with named keys is noted before they are walked (without that, a ring through them would overflow the stack and count as changed on every settle). No cheaper detection exists in JavaScript, and a refusal would need the same listing on every settle. A reduce stops listing its published clone's arrays once a settle that says the same has listed them all and found none, until its next emit.
  - The listings wait. Each walk puts the arrays it matched on a list (`later`) and lists them only once it has said the same (`listLater`): every one when both sides must be listed, else each of more than 16 items; a small array is listed in place when only the new side is. A walk that finds a change lists nothing, or only those small arrays before the change, unless the old way is on. Named keys on both sides of an array send the walk again from the top the old way, which compares them in place, and the reduce keeps to that way until a walk that says the same meets none, or until 16 updates in a row change the fold (`OLD_WAY`); without that second end, a fold whose named keys left and that then changed on every update kept the old way for good (an array of 200000 numbers before `v`: 37 to 43 ms an update, now 8.6 to 10.1 once the 16 have passed). Safe because `namedEq` does nothing but list an array with no named key, so which way a walk takes changes only its cost; the argument is the LATER note in `ops/misc.ts`. The cut-off alone, on a settle that says the same, against the code before named keys were seen (e1ccdb7): 3.6 to 5.2 times on arrays of 8 to 1000 numbers (6.0 to 9.4 when both sides are listed, as on the first such settle after an emit), 9.1 to 12.9 at 20000 to 200000 numbers (about 20 on both sides), 4.5 to 6.4 on rows of small arrays. Whole settles, three passes, one tree per process: a settle that says the same 1.19 at 8 numbers, 1.33 at 64, 1.37 at 1000, 1.47 on 100 rows `[i, i + 1]`, 1.31 on 150000 rows `[i, [i], [i]]`, 1.10 to 1.12 on 100000 rows, and 2.2 to 3.0 on arrays of 20000 to 999999 numbers on a quiet box, up to about 5 under load (V8 makes a new string for each index past about 16000); a settle that changes the fold after its arrays 0.95 to 1.11 on thirteen shapes, on either walk (round 1, which listed in place: up to 4.3, on arrays of 20000 to 999999 numbers); writes that take turns 1.09 to 2.53 a pair, and 1.55 to 1.70 on many small arrays, where the settle right after an emit puts off every array (1.08 to 1.28 times round 1's code). Past the budget, 20000 chains of 30 one-slot arrays pay the listing on top of the noted walk: 1.08 to 1.18 times.
  - The first walk's note. It notes a pair once comparing it has counted more than 256 values (`NOTE_AT`) and found them the same, and meets it again by a lookup that counts nothing; a noted object met with another partner counts as changed (an emit, never a hidden change). A primitive string longer than 64 characters counts one more value for each 64 of its characters wherever it sits, also in a Map or a Set compared side by side, from its first object key or member on (`mapOrder`, `setOrder`). So 20000 rows that share one `{ body }` of a million characters cost the cut-off 5.6 to 8.4 ms, not 1.9 to 2.3 s, and a whole settle of 20000 rows that share `Map [[{ k }, 0], ['body', that string]]` 32 to 46 ms, not about 2 s; a 24-level shared DAG 0.1 ms, not 94. A tree of 8191 small objects pays the lookups: 1.2 to 1.4 times for the cut-off alone.
  - The roads (rounds 4 to 7). With the note alone, linked tasks no longer gave up, but the first walk notes a task only once its compare has counted more than 256 values, and a lookup cuts most compares short, so it compared most tasks again on each path: on 28 and 60 tasks every settle cost 0.6 to 2.1 ms, where the cut's noted walk ran on most settles at 0.1 to 0.3, and 1100 settles cost 1.1 to 2.7 times the cut's total (lane 17's third review). Now the first walk has two roads (`BIG_PARTS`, as above, and `EVERY_PART`, which notes every pair it found the same that counted a value, so it compares each part once), and each reduce keeps the one that costs it less by count: the pairs of objects compared plus 2 (`NOTE_W`) for each pair noted (by values, a walk that saved repeats of a small array of numbers counted as cheaper while its notes made it 1.4 to 2.2 times dearer). The walk on the road kept answers every settle; when it is time, the first walk on the other road walks the same two clones after it, only to measure (`measure`): on `BIG_PARTS` after a walk that counted more than 4096 values (`TRY_FROM`) and met a noted object again, on `EVERY_PART` after any walk. The measure stops once it costs more than the walk on the road kept (a cap in `deepEq`), and the reduce takes the other road only if it ends costing less. By time it costs about one more walk on the road kept, whatever the fold's parts hold. A measure of `EVERY_PART` compares in full only pairs that `BIG_PARTS` compared in full too. A measure of `BIG_PARTS` walks as `EVERY_PART` does (round 7, `AGAIN` in `ops/misc.ts`): it notes every pair it found the same that counted a value, and for one of 256 values or fewer, which `BIG_PARTS` would compare again on each path, it keeps what comparing it counted (pairs, values, and how many levels below it the deepest object it met sits, in `firstNote.memo`), and on meeting it again adds those counts (`metAgain`), stopping where comparing it again would stop: past the cap, the budget or `DEEP`. So its count is `BIG_PARTS`'s own, and it compares in full only the pairs the walk kept compared in full. It stops at a part met with another partner, as the walk kept did, so the two roads are measured up to the same place. Walked as `BIG_PARTS`, it compared a part of 256 values or fewer again on each path, which a count of pairs does not price (lane 17's fifth review: on 2000 rows that share one plain object of 250 keys, next to 60 linked tasks, every update changing them, 87 to 99 ms every 17th update against a median of 3). Round 6's cap by values (`MEASURE_VALUES`) did not bound it either, since a value costs from about 1 ns to about 230 ns by kind (the sixth review: with 450000 numbers in front of that fold, 60 to 135 ms every 17th update again, 1.2 to 1.3 times the cut's total); that cap is gone, and with it round 6's price. And a measure lists none of the arrays it put off, since its answer is not used. Both walks read the same clones, so on a settle that changes the fold both stop at the first path that reads differently, or at the first part shared differently, and are measured up to there. The next measure waits 1024 first walks after a settle that changed nothing, 16 (`SOON`) after one that changed the fold, and none when a measure took the reduce to `BIG_PARTS` by a walk not worth it (a change early in the walk says nothing of the rest); a give-up sends the reduce back to `BIG_PARTS`. Round 4 tried the other road in place of the road kept, and the try answered its settle, so it could only be weighed against a walk on another settle that said the same: a try that landed on a settle that changed the fold kept the road for 1024 first walks, and a fold that changed on every settle never tried, so 60 linked tasks paid 3 to 10 times the cut on every settle, and for good when every 5th settle changed them (lane 17's fourth review). Safe: a road changes only which pairs the first walk notes, and the note's argument holds for any pair noted once found the same; the measure's answer is not used, and it puts the named-key state back; `EVERY_PART` also emits a change in which small parts are shared. On round 5's code (the cut, a17e57b and 1824e56, one tree per process, two passes, load 1.3 to 2): 1100 whole settles of 28 and 60 tasks that change nothing, median 0.085 to 0.17 ms against the cut's 0.081 to 0.166 (round 4's passes: 0.09 to 0.30 against 0.08 to 0.32), 121 to 236 ms in all against 507 to 627, the slowest 6.6 to 11 ms against the cut's 66 to 79; with settles that change the tasks too (every 5th, three in ten, every settle, at the last task or a random one), 60 tasks 0.13 to 0.22 ms at the median against the cut's 0.13 to 0.22 and 326 to 840 ms in all against 833 to 1379 (round 4's rule: up to 1.5 ms a settle), and on 400 tasks changed on every settle 1.06 to 1.07 against 1.1 to 1.13 (round 4: 7.3 to 7.6); 23 tasks 0.25 to 0.29 ms against 57 to 77 (round 4's passes); through fero (busy time, the view held) a write next to 28 or 60 tasks 0.53 to 0.90 ms at the median (the cut 0.54 to 0.93), with every 5th write changing them 0.45 to 0.61 on the others and 0.30 to 0.36 on those (the cut 0.46 to 0.55 and 0.28 to 0.36), at most 6 to 15 ms (the cut's retries 55 to 86). Folds that are never measured (arrays of numbers, rows, Maps of rows that share nothing, chains past the budget) measure within an A/A copy's spread, two trees in one process on the same clones, except a tree of 511 small objects: 1.00 to 1.08 against 0.96 to 1.02 (the cap's compare for each pair of objects); round 6's cap by values added nothing there (0.92 to 1.10 against round 5's code, an A/A copy 0.94 to 1.14), and round 7's measure adds nothing either (0.95 to 1.10 against round 6's code, an A/A copy 0.91 to 1.03). A settle that measures pays the measure, at most the walk on the road kept again by count and about that walk again by time, once in 1025 first walks (once in 17 after a settle that changed the fold). Round 7 (the cut, round 6's code and the final one, one tree per process, two passes, load 2 to 3.6): the measure alone costs 0.86 to 1.27 times the walk kept at the median on the fifth and sixth reviews' folds (round 6's: 1.4 to 32 times), 0.09 to 0.45 on 60 to 1000 linked tasks, and 0.5 to 0.8 on rows that share one `{ body }`; on 28 and 60 linked tasks that change nothing the first measure in a process costs 0.6 to 1.4 ms (its code's first run) and each later one 0.19 to 0.35 ms (round 6: 0.18 to 0.38), against a median settle of 0.08 to 0.24; 1.1 to 1.3 times a settle on rows that share one `{ body }`; 3.3 to 3.4 ms against 2.6 to 2.7 on a fold grown to 1000 linked tasks (round 4's try walked to the budget there: 23 to 25 ms). On the fifth review's fold: 1100 updates 4.2 to 4.5 s against the cut's 5.1 to 6.0, the median 3.4 to 3.7 ms, no update after the first above 11 to 14 ms (round 5: about 90 to 140 ms every 17th update; the cut: 117 to 220 on its retries); with 450000 numbers in front 24.8 to 31.0 s in five passes against the cut's 22.4 to 33.0 and round 6's 27.0 to 38.4, no update after the first above two to three times the median (47 to 79 ms in four passes, the median 21 to 27) (round 6: about 100 to 140 ms every 17th update), and with a typed array of them 6.8 to 7.0 s against 7.7 to 8.9; with no update changing it 4.2 to 4.8 s against the cut's 4.7 to 5.5, and past the budget (4000 rows) 8.6 to 10.9 s against 9.8 to 10.6. The fourth review's mixed workloads (60 tasks, five passes, at load 2 to 4.2: 0.146 to 0.263 ms at the median against the cut's 0.149 to 0.234, 0.82 to 1.10 times the cut's in four passes and 1.20 to 1.32 in one; totals 0.25 to 0.78 times the cut's) and 1100 silent settles of linked tasks (0.95 to 1.12 times the cut's median, the slowest 6.2 to 11.6 ms against 71 to 87) stay at or near the cut's medians. A settle that changes the fold, or shares a part differently, measures the two roads only up to there, so a fold whose parts before and after it favour different roads can keep the dearer one on the whole fold for 16 first walks, and a measure that takes a fold to `BIG_PARTS` on an early change keeps it there until a walk there meets a big part again (for good if none does, as a fold that started there would). Round 6's price fold (2000 rows that share nothing next to 100 paths to one typed array of 200 numbers, after the linked tasks that took it to `EVERY_PART` left) goes back to `BIG_PARTS` again, as on round 5's code: 1.9 to 2.0 ms a settle after, against round 6's 2.2 to 2.5 and the cut's 2.4 to 2.5.
  - Not emitted now: which objects of 256 values or fewer a fold compared by its paths shares (on `EVERY_PART`, only which objects that hold no value, such as `{}` or a Date), which small objects a fold compared as a graph shares, a new order of a plain object's keys or of a primitive-keyed Map or Set, a typed array's offset and outside bytes, which typed arrays share a buffer, and a SharedArrayBuffer's items. A named key is no longer on that list.

  Tests: the suite goes from 393 to 432 (ops/misc.test.ts 76 to 110, two of them the seventh review's ready tests added at the merge, conformance/conformance.test.ts 11 to 16). On the old code 38 of the final 124 fail (27 of round 4's 113), and on 551fdf5's code its six road tests do; on a17e57b's code 9 of the final 102 in ops/misc.test.ts fail, among them round 5's three (for example "only settle 1 walks BIG_PARTS over the whole fold", where a17e57b walks it on every settle from 3 on); on 1824e56's code and on fb8e1da's 11 of them: round 7's test of the measure of `BIG_PARTS` (the fifth review's fold with an array of 60000 numbers in front: a measuring settle lists the shared object 402 times, expected 4), its test that a measure lists none of the arrays it put off (4, expected 2), its five tests of what the measure counts, weighs, hits, where it stops by depth and where it stops at a part shared differently (on fb8e1da, two of them by the road kept: a part shared differently, and round 6's price fold), and the pins that count the measure's own work (on 60 linked tasks it now lists 18 tasks before it stops, against 330 in round 6 and 358 in round 5; on the early change 8, against 24); the oracle's say "Missing expected exception (ReplayError): a Map: a wrong value is caught", the named-key ones "by its paths: a named key changes: re-emits" (0 !== 1). Mutants in scratch copies: 8 of the named-key check, 15 of the first walk's note and the long strings, 15 of the oracle (its typed-array length check is redundant with its key check); in round 2, 3 of the side-by-side long strings, the two double walks the 24-level test now counts, the oracle's Set undo and Map missing key, the named keys' count, and 16 of the waiting listings (one of the named-key ones, N6, changes only cost); in round 3, 5 of the old way's end ("the named key leaves: the 17th change in a row: the old way has ended, nothing listed: listed 0 times", 2 !== 0, which round 2's code also gives), and since round 4 the third review's R3 too (the count compare sets when the walk the old way follows emits: "listed 2 times", 0 !== 2); in round 4, 21 of 24 of the roads, the three left (a tie that switches, the cost kept after a switch, named.saw kept after a try that gives up) changing only cost; in round 5, 15 of 17 of the measure rule (no cap, a measure only after a walk that said the same, always 1024, a wait of 16 after a walk not worth it, a tie that switches, notes that weigh nothing, ...), the two left being the named-key state not put back after a measure (cost only) and the cap's reset in `compare`'s `finally` (equivalent: every first walk sets the cap); in round 6, 5 of 6 of the cap by values (no cap by values, 2 set to 1 or 3, the values counted from `BUDGET` instead of from `budget.from`, `budget.from` never set), the one left (the old way's second walk on a measure given a whole budget) changing only cost; in round 7, 16 of 17 of the new measure (no pairs or no values added on meeting a kept part again, no depth stop, the stop at `DEEP` itself, the height never kept, one too many or one too few, a part that holds no value noted or keeping no height, a measure that lists, a part with another partner compared in full, a kept part replayed with any partner, no hit for a noted part, a memo hit counted as a hit, no `NOTE_W` for a noted part, the memo on a measure of `EVERY_PART` too), the one left (`budget.at` not reset after a walk) equivalent, and round 6's survivor gone with the walk it changed. The seventh review found four more real mutants of the measure that the suite let live (two drop the height kept below a part met again through a memo hit or a big noted part, one drops the stop at a part shared differently on a MERGE, one weighs a pair of exactly `NOTE_AT` values as noted); each changes only which road is kept, never an answer. At the merge the integrator added the review's two ready tests (the height below a hit, red under the first two; the merge, red under the third); the fourth, and a seeded differential test of the measure's count against `BIG_PARTS`'s own walk, are left to lane 17 continued. The first review's cut-off fuzz against `util.isDeepStrictEqual`, three orders, three fold kinds, two seeds, small and big arrays: no hidden change in 36 runs; the second review's long-sequence fuzz (one accumulator changed in place over 40 settles): none in 288000 settles; the third review's F1: none in 126391; round 4's road fuzz (40 linked tasks beside it, edits, relinks, shared and split tags, the tasks swapped for unlinked rows every 300 settles): none in 79200, 18710 of them on `EVERY_PART`, 188 changes of road, and its 396 emits that read the same by their paths were all changes in sharing alone; on round 5's code the road fuzz again (8 runs, 2 with acyclic relinks: 105600 settles, 28361 on `EVERY_PART`, 399 changes of road), the long-sequence fuzz (96000) and F1 (41980): no hidden change, and every spurious emit a change in sharing alone; on round 6's code the same 243580 settles: no hidden change, and run by run the same emits and changes of road; on round 7's code the same again, run by run. Tests that reached the budget with 101 paths to one array now use a typed array of 1000001 bytes (the first walk would compare that array once and never reach the second walk), and the second walk's count pins move by that array's share only. Fable, over the API, read round 1 as an adversary and found no wrong "the same"; it found four statements in the notes the change made false, now fixed; in round 4 it read the roads ($3.00), found no wrong "the same", and found the cost flaw and six stale comments, fixed; in round 7 it read the new measure as an adversary ($3.36), found no fold that breaks its count, its time or the answer, and found three wording faults, fixed; rounds 5 and 6 spent nothing over the API. Gates on aba798b (the lane's head): data's battery 430/430, typecheck clean, perf m1-m4 PASS; fero v4 17f50fd against this tree: the contract 18/18, api/data.perf.ts 7/7, the full battery 1444/1445 (one test.todo, 1004 s) and the perf tier 67/67 (125 s). At the merge, on 5574496 and fero v4 1910496: data's battery 432/432, typecheck clean, perf M1 to M4 PASS; fero's contract 18/18, its full battery 1552 (1551 pass, 1 todo), the perf tier 69/69 and the sim tier 1000 of 1000 seeds.
  Not done: a pin for a pair of exactly `NOTE_AT` values on the measure (a mutant that weighs it as noted still lives), and a seeded differential test of the measure's count against `BIG_PARTS`'s own walk (lane 17 continued).
