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
