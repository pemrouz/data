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

## data 5

The branch `data-5` holds data 5, the next major version. It was cut from
`main` at `63fea66` on 2026-11-29. `main` stays on data 4, because fero v4
reads it. data 5 is built for fero v5, but each change also makes sense in
data alone. Marks: *(measured)* timed, *(counted)* counted, *(checked)* read
or run and seen to hold, *(reasoned)* argued, not run.

### What landed: the row version (fero v5's data-lane.1 and data-lane.2)

A **version** says which write a row came from. In fero v5 it is a record's
place in its log; data treats it as an opaque number.

- **A write can name the row's version.** `SourceNode.write(key, path,
  value, at?, ver?)` and `remove(key, path?, ver?)` take it as a last,
  optional argument. data keeps it **even when the write changes nothing**:
  a row's version is its last write's. No delta carries it, so a write that
  changes nothing still emits nothing. A write that names no version and
  changes the row clears the version, since the old one no longer describes
  the row. A whole-row remove drops the version with the row (no tombstone
  is kept). A write that throws stores nothing. Any number but NaN is a
  version; NaN is refused.
- **The lane takes the versions beside the records.** `lane(src)(records,
  versions)`: `versions[i]` is the version of `records[i]`, as a `number[]`
  or a `Float64Array`. A length mismatch throws before anything applies. A
  NaN version rejects its record alone (clause 10d). Without the second
  argument the lane is data 4's.
- **`versionOf(source, key)` reads it back** (`number | undefined`), from
  the main entry, typed in `types/public.d.ts`.
- **Where it lives.** `Store.vers` is a `Float64Array` indexed by slot (the
  row's place in the store), NaN for "no version". It is made on the first
  versioned write, so a source that never sees a version never pays for it.
  An adopted object store is promoted then, because the column needs slots;
  an array store keeps its fast lane, where key and slot are the same.
  Compaction moves each version with its row. This is already the shape
  fero's data-store.2 asks for (a column by slot, read by key, never a field
  of the row, never a separate map) *(checked against the item's text)*.
  It finishes the patch fero's E-62 timed. E-62 covered the single write
  and compaction. Added here: the lane, removes, clearing the version on a
  write that names none, NaN for "no version" in a new row, and the array
  store keeping its fast lane (E-62 left that lane instead).
- **Kept true.** The lane's record keeps its pinned form `{ type, key,
  value, at? }` (data-lane.3): versions never go inside it, and a test hands
  the lane frozen records. Two reads of an unchanged row give the same
  object (data-store.5), also after a versioned write that changes nothing
  *(checked, tests)*. No SCHEDULE clause changed: the no-op drop of clauses 1
  and 8 is about deltas, and the version is not a delta. So SCHEDULE_VERSION
  stays 4 *(checked against clauses 1, 8 and 10)*. fero v4's api tests
  give the same result on data 4 and data 5: 214 pass, and the same 65 fail
  and 2 are cancelled on both, since the fero tree at hand (`49b5cbf`) fails
  them against data 4 too *(checked)*. Its full suite was not run.
- **Tests:** 341, up 9 *(counted)*: the write and remove rules, the array
  lane through compaction, a queued write that keeps its version, and a
  seeded 4,000-step churn checked against a model, twice (kernel); the lane,
  the length check, the NaN reject and `versionOf` (seam); the public entry
  (api). The shipped types gain `versionOf` and the second lane argument,
  with fixtures and three biting negatives in `check.public.ts`.
- **Perf:** `m3` gains a fourth lane, frame-16 with versions, under the
  SAME 2.5 µs ceiling. It must end state-equal to the others and hold
  exactly the last version each live row was given. No ceiling was widened.

### Numbers

All timed on one 4-core machine, Node 22.23, with no other heavy job running
*(measured)*.

- **The four gates pass, before and after.** Three runs of each code, turn
  about: m1 bare 0.668 to 0.861 µs before, 0.756 to 0.809 after; m2 brush
  0.156 to 0.216 ms before, 0.160 to 0.162 after; m4 passed every run, both
  ways. m3 with versions: best 0.391 to 0.403 µs a record,
  0.907 to 0.963 of the plain lane in the same rounds (the ceiling is 2.5).
  That ratio is not a cost: the versioned lane always runs last in a round,
  and a later set of five runs gave 0.899 to 1.088. The probe below turns
  the order each round, so read the cost there *(measured)*.
- **What a version costs a record** (a probe, not in the repo: frame-16 lane
  calls and single writes, with and without versions, on stores of 10^3,
  10^5 and 10^6 rows; versions above 2^31; 15 interleaved rounds of 100,000
  records; three runs). The change is ns a record over the same call without
  a version, in a store of its own; "noise" is two plain stores:

  | rows | way | plain, ns | + version, ns | noise, ns |
  |---|---|---|---|---|
  | 10^3 | lane, field write | 225 to 256 | +4.6 to +7.7 | −1.0 to +7.0 |
  | 10^3 | lane, whole row | 184 to 195 | +5.3 to +7.0 | −5.8 to −0.1 |
  | 10^3 | single write, field | 671 to 727 | −12.1 to −2.5 | −23.7 to −11.1 |
  | 10^5 | lane, field write | 464 to 510 | +15.7 to +38.9 | +2.4 to +11.4 |
  | 10^5 | lane, whole row | 411 to 433 | +18.3 to +49.9 | −14.4 to +0.6 |
  | 10^5 | single write, field | 1,123 to 1,223 | −19.5 to +80 | −14.2 to +5.8 |
  | 10^6 | lane, field write | 1,046 to 1,057 | −50.8 to +18.2 | −84.2 to +9.1 |
  | 10^6 | lane, whole row | 751 to 872 | +52.3 to +79.5 | −19.7 to +66.8 |
  | 10^6 | single write, field | 1,684 to 1,977 | +121 to +245 | −56.8 to +102 |

  So a single write at 10^3 rows shows no cost, as E-62 found. A lane
  record pays a little: +5 to +8 ns at 10^3 rows in these runs, and +16 to
  +80 ns (3 to 12 %) at 10^5 rows and in the 10^6 whole-row case. The 10^6
  field case is lost in its noise. A single write at 10^6 pays up to +245
  ns, where the noise reaches +102. A later rerun (one run at 10^3 and 10^5
  rows) gave a lane record more: +16 and +26 ns at 10^3, +43 and +62 at
  10^5, with noise under 9 *(measured)*. So read E-62's "nothing measurable"
  as "about one memory touch a record" (the cause is *reasoned*).
- **What data 4 callers pay** (they never name a version, so no column is
  made). The same probe, data 5's plain way against data 4's own code in the
  same process: −7.4 to +48.6 ns a record at 10^3 rows, −13.7 to +47.3 at
  10^5, and −75.3 to +140.4 at 10^6. A control with two copies of the SAME
  data 4 code shows −62.5 to +19.5 (run at 10^3 and 10^5 only), so this is
  about what two copies of one code differ by, leaning a little positive
  *(measured)*. The old three-lane m3 file, five runs of each
  code, turn about: frame-16 best 0.396 to 0.484 µs a record on data 4 and
  0.449 to 0.482 on data 5; median 0.557 to 0.800 and 0.536 to 0.719. The
  ranges overlap: no slower data 4 path shows *(measured)*.
- **Bytes:** the column is 8 B a slot. It starts at twice the slots and
  grows by doubling, so it holds 8 to 16 B a row; 16 in the probe *(checked:
  the probe reads its length)*. It never shrinks: compaction moves the
  versions down but keeps the array, so after many removes it holds more
  than 16 B a live row *(reasoned)*.

### Left open

- **Versions above 2^53.** A version is a JS number, exact as an integer up
  to 2^53. fero v5's draft split (16 bits of epoch, 47 of sequence; SHAPES
  3.2, question 7) passes 2^53 once an epoch reaches 64. Either the split
  keeps the number under 2^53, or the column becomes a `BigUint64Array` or
  two 32-bit columns, and the argument a bigint or a pair *(reasoned)*.
- `ingest()` and the handle's write verbs (`set`, `update`, `patch`,
  `remove`) take no version yet; a handle write that changes a row clears
  its version. D2 (the handle becomes the lens) is where `get({ version:
  true })` and versioned handle writes belong.
- Diff entries carry the version since fero's slice 4, part 1
  (`data-sink.4`, below). A whole-row remove still keeps no tombstone in
  the column: the version it named is kept only until its commit ends,
  for its remove entry.
- A guard that reads a row and its version makes two probes (`get`, then
  `versionOf`). A read of both in one probe is owed if the guard's cost
  matters (E-62, reasoned).
- The lane reads `records` and `versions` when its batch runs. A lane call
  inside an effect defers its batch (clause 5), so the caller must not
  reuse either array before then. This was already true of `records`.
- The site's honesty audit was not run (it needs a browser this machine
  does not have). `site/lib` and `site/gen` were made again from the sources.

### What landed: the backing, step 1 (fero v5's data-backing.1 and .6)

BACKING.md section 9, step 1. A **backed source** keeps its rows in a
backing (on a fero server, the kernel's row store) and makes a row from its
bytes only when the row is read. Step 1 was built on 2026-12-06, read by two
reviewers, and fixed on 2026-12-07 (the review's F1 to F17); a recheck of
those fixes found more, fixed the same day (G1 to G10). What changed is in
the bullets below and in the log.

- **The value form** (`seam/value.ts`). `decodeValue(buf, at, len)` reads
  fero's SHAPES section 4 (tags 1 to 10). It trusts canonical form and
  never reads past `at + len`. It refuses an unknown tag, a value past the
  end, nesting deeper than 60, bytes left over, a varint longer than 10
  bytes (`BadVarint`) and text that is not UTF-8 (`NotUtf8`), each with a
  `ValueError` and its `code`. Objects and arrays are frozen as they are
  made; bytes are a fresh `Uint8Array` at each decode, even from a Node
  `Buffer` (whose `slice()` shares memory). A decode keeps no buffer once it
  returns or throws. `encodeValue(v)` writes a whole number within i32 that
  is not -0 as an int (tag 5) and every other number as a float (tag 6),
  keys in JavaScript's order, and keeps fields that hold `undefined`. It
  refuses a text with a lone surrogate (it has no UTF-8 form, and fero's
  texts are UTF-8), a bigint, symbol or function, a class instance, a typed
  array other than `Uint8Array`, and nesting deeper than 60.
- **fero's value files** (`conformance/golden/value/`, copied from fero's
  `crates/wire/golden` at `a42517fc`, with a README) and check C1
  (`conformance/value.test.ts`): the 17 good files decode to their stated
  value and encode back to the same bytes; 5 bad files are refused (too
  deep, past the end, tags 0 and 11, a key that is not UTF-8); exactly 4
  bad files are trusted, because they break only canonical form or are a
  float (fero's step B11), each named with why and what it reads as (an int
  with a long varint, a key twice, an int past i32, a float). A seeded
  round trip of 10,000 values (with -0, NaN, infinities, undefined fields,
  bytes and astral text) gives each value back with its key order
  *(checked, tests)*.
- **The calls** (`seam/backing.ts`, and as types from the main entry):
  `RowBacking`, `RowRead`, `Teller` (with `abort(reason)`), the branded
  `RowNumber`, and the notice flags of fero's SHAPES 10.6.
- **The reference backing** (`conformance/backing-ref.ts`): rows as bytes,
  B1 to B7, numbering in arrival order or a seeded order, a removed row
  keeping its number and key and getting them back when it returns (or,
  with `{ reuse: true }`, its number given to a new key after a later
  take), writes into an open window by data's own laws (`pathCopy`,
  `pathDelete`, `Object.is`; a write that changes nothing is told with bit 3
  and still moves the version), reads as of the last take, the switch of
  `listen` at the next take (read-again items, B5), lean notices while
  nothing listens (B7), `abort()` when a notice throws, and Node `Buffer`s
  on `{ nodeBuffers: true }`. Its header names where it differs from fero's
  kernel as built. Its own tests count its calls.
- **One take, one commit.** `Runtime.openBatch(owner)` and `closeBatch()`
  open a batch in one call and commit it in another, only between commits;
  a backed source opens one at a take's `begin()` and commits at `end()`.
  `closeBatch()` runs the attaches it deferred even if one throws, and
  throws their errors together. A settle that throws inside a commit no
  longer leaves the runtime unable to commit: the commit's lists are
  cleared, its error is kept with the flush's others, and the flush goes on,
  so the write queue drains in order (clause 5) and deferred attaches run.
  At the flush's end the error is thrown as it was when it is the only one;
  else clause 4's AggregateError holds them all. `Runtime.dropped` names the
  first commit of the latest flush that did not complete.
- **`backed(backing, opts?)`** (`seam/backed.ts`, from the main entry).
  `BackedSource` is a new kind of node. It binds the backing and calls
  `listen(true, null)` once. Each read goes to the backing and makes a new
  frozen value: a read by key (`get`, a child handle, a child's child) is
  one `find()` and one decode; `[value]`, `each` and `snapshot` are one
  `pass()`; there is no memo. Bytes data keeps past a call are copied into
  a `Uint8Array` of its own. `versionOf` reads the backing's version (NaN
  there is `undefined`). A notice's flags, lengths and offsets are checked
  before anything of it is kept (B3; an offset of -1, "no bytes" or "not
  given", comes with length 0). A take's notices are merged by data's
  own rules for two changes to one row in one commit; every update is
  whole-row (path `[]`); bit 3 and a primitive set back to its value make no
  delta. A change record makes its row on first read, shares it with the
  commit's other listeners, and throws if read after the take's end. Every
  write verb throws, naming the backing. `first()`/`last()` give the
  smallest and largest text key. `opts.runtime` puts the source on a
  runtime of its own; a view whose parents are on two runtimes throws.
- **A broken source** (BACKING.md section 4). A take that breaks a promise
  (B2 to B6), or the shell's `abort()`, drops the take, closes data's batch
  and marks the source broken: from then on every read, take, view and
  sink made on it throws, naming the first fault. The runtime and other
  sources go on. Views and sinks made on it before the fault are told
  nothing more; the shell, which has the error, must treat the source and
  all made on it as gone. *(Changed at step 2's review: this said such
  views keep their last state and read without throwing, with no check
  added to every node's read. A read of their rows or keys throws, naming
  the fault; a read served from a view's own state gives its last state,
  and since step 3's review only outside an open batch: inside a batch or
  a take on that runtime it throws too. BACKING.md section 4.)* A `begin()` told from inside a
  data call, or while another backed source's take is open on the same
  runtime (one take at a time on a runtime), is refused and breaks the
  source, since the backing's reads may already show the refused take. A call from inside the take's own commit
  is refused and leaves that commit to complete. `end()` may throw clause
  4's AggregateError after a completed commit; that does not break it. An
  operator that throws as the take's commit settles does: that commit did
  not complete, so `end()` breaks the source, naming the error, and throws
  it (B2). *(Changed at the merge, 9519f1d: since `SCHEDULE_VERSION` 5 a
  view that throws as the take's commit settles is isolated (clause 4): a
  `filter`, `map` or compare filter leaves the row out, any other operator
  is stopped, the take commits and `end()` throws clause 4's
  AggregateError. Only `data`'s own commit work, or a backing's fault met
  as the commit settles, unwinds it and breaks the source.)* `end()` and `abort()` throw clause 4's AggregateError when a sink
  or connect asked for during the take fails as it attaches at the take's
  close; the take is closed all the same.
- **Types.** `types/public.d.ts` gains `backed()`, `BackedOpts` (with
  `runtime`), `RowBacking`, `RowRead`, `Teller` and `RowNumber`, used only
  in those; the handle is a `ReadonlyData`, so no write verb type-checks on
  it, and the negatives test `backed()`'s own return type. `types/surface.ts`
  has the twin, with fixtures in `check.ts`, `check.negative.ts` and
  `check.public.ts`; its `runtime` option is the kernel's `Runtime` class,
  imported by type (that brings the kernel's cone into the first program,
  where it type-checks), so a plain object is refused there as in the
  shipped types. Still four programs, run under TypeScript 5.7.2 (the
  lockfile's, installed) *(checked)*.
- **C2** (`conformance/backed.test.ts`): 200 seeds of 50 takes, a backed
  source over the reference backing against a plain `$()` given the same
  writes and versions, in three run shapes (an empty first take; a first
  take that reads again with rows; takes before data binds). After every
  take: `get` of every key, `[value]`, `each`, `rowCount`, `versionOf`, the
  sinks' deltas as sets, three views under `conform()`, the plain source's
  batches under `conformance/legality.ts`, every backed read new and deeply
  frozen, and each backed batch exactly the change between the reads
  before and after the take, for exactly the keys its changing records
  touched. Only BACKING.md's two differences pass: the update's
  path, and an update of equal content sent by the backed side only, on a
  key two or more changing records touched or in a read-again take.
- **C3** (`conformance/backed-schedule.test.ts`): SCHEDULE clauses 1 to 8
  over a backed source, each with a test (one commit a take, reads while a
  take is told, isolated effects and end()'s AggregateError, a write from
  an effect as the next commit, a take's origin, attaches inside a batch, a
  take and an effect); clause 8 through `conform()` here and in C2. A take
  carries the runtime's default origin (a backed source has no writer
  inside data), so a sink with an origin of its own gets every take.
  Clauses 9 and 10 are about data's own writes, and clause 11's value
  domain is C1's and C2's.
- **data 4 faults fixed in `SourceNode`** (each with its regression test;
  no SCHEDULE text changed: they make data obey clause 8 and delta.ts):
  a remove then an add of an `Object.is`-equal row in one batch now sends
  nothing; a same-path merge whose write made a parent (`n` in `n.y`, or a
  row that was not an object) is now a whole-row update, though its leaf
  comes back; a field write then the row before written back whole now
  sends nothing; and a change merged to nothing (a flip, or a field set,
  then set back to undefined) keeps the row before the batch as the next
  change's prev. After the recheck (G1) such an update stays pending with
  its path, so a later write at the same path keeps that path and a second
  flip sends nothing again; for a row written at two or more paths the
  source keeps the paths, and settle drops the update when every written
  leaf reads as before (a flip at x then at y sends nothing, as in data 4).
  Two paths merge to a whole-row update, as before.
- **Tests:** 444, up 103 from 341 *(counted)*: value 17, C1 28, kernel and
  runtime 10, seam (lane and wireSink) 1, reference backing 9, backed source
  by hand 27, C2 5, C3 6.
- **Planted mistakes**, each in a scratch copy, each turned the suite red
  *(checked)*. At the build: undefined read as null; a varint that drops
  its top byte; a memo that gives one object twice; a row read unfrozen; a
  remove that loses its row before when it merges with an update. At the
  review's fixes: each fix's old code (its regression test failed), the
  review's bit-3 phantom (C2) and read-again "no row before" (C2's
  legality), and deferred attaches run before the take's commit (C3). At
  the recheck's fixes: each fix's old code (its regression test failed); a
  same-path flip sent as an update at its path (C2, through the plain
  source's legality check, green before it); a hand test failing while its
  take is open (now that test alone fails, where five did); the surface's
  old structural runtime type (the new negative goes unused).
- **Perf:** the four gates pass at the start and at the end of the review's
  fixes, no ceiling widened. At the end, three runs of each, turn about,
  against the reviewed step 1 code: m1 bare 0.825 to 1.152 µs there, 0.903
  to 1.219 here; chain 1.315 to 1.877 and 1.370 to 1.834; m2 brush 0.211 to
  0.246 ms and 0.213 to 0.309; m3 frame-16 0.500 to 0.680 µs and 0.517 to
  0.723, and in five more m3 runs, turn about, 0.476 to 0.823 and 0.499 to
  0.689. The ranges overlap *(measured)*. At the recheck's fixes, three
  runs each, turn about, against the page commit before them, on a box
  shared with another build (provisional): m1 bare 0.725 to 1.258 µs there,
  0.728 to 0.805 here; chain 1.417 to 1.713 and 1.269 to 1.574; chain/bare
  1.45 to 2.04 and 1.53 to 2.14; m2 brush 0.185 to 0.243 ms and 0.197 to
  0.275; m3 frame-16 0.459 to 0.570 µs and 0.503 to 0.536. All four gates
  passed in every run, no ceiling widened *(measured)*.
- **What a read costs** (a probe, not in the repo, one run of 7): a decode
  of a 7-field row holding an array and an object, 538 to 581 ns; a backed
  read by key over the reference backing at 10^4 rows, 664 to 682 ns; a
  plain source's read, 88 to 93 ns *(measured)*. fero's probe had 984 ns
  for a first read by key through its shell.

**Found in data 4, not changed here:**

- A field write on a primitive row: `pathCopy` spreads the row itself, so
  a text row `'p'` becomes `{ 0: 'p', ... }` and bytes become an object of
  their numbers (the clean-vivify fix covers the objects on the way, not
  the row). Both sides of C2 do the same.
- The replay harness (`conformance/replay.ts`) tells a field holding
  `undefined` from no field, where clause 10 does not: a source whose
  same-batch merge leaves `{ n: { y: undefined } }` as `{ n: {} }` at the
  law fails replay under `conform()`. C2 and the kernel tests keep that
  case out of `conform()`.

**Left open after step 1:**

- Step 2 (data-backing.2 and .5): built on 2026-12-07 (below).
- Step 3 (data-backing.3 and .4): `listen` on the fly, fields declared by
  operators, rows made with only those fields (flag bit 4 is refused while
  data asks for whole rows), read-again after a switch beyond the first
  take.
- From the review, for later steps: `az(fn)` and `top(n, fn)` fail
  `conform()` over a plain source when rows hold -0 and 0 (data 4; step 2's
  C4 will meet it); a row key `'__proto__'` (fixed in a780a2f and
  624117b, "data 4's faults left open, fixed", below); backed rows typed `R`, not
  `Readonly<R>`; an operator made between two notices of a take applies
  the take twice (data 4 too, for an operator made mid-batch; closed at
  step 3's review, its last shapes after that review's recheck); `between`,
  `limit` and `top` call `parent.rowAt` per row, a backing read each; `'k'
  in h` and `Object.keys(h)` on a backed handle decode every row; the main
  entry now loads three more modules (value, backing, backed).
- Views and sinks made on a backed source before it broke keep their last
  state and read without throwing; a view or sink made later on one of them
  is not refused either, and reads that state (BACKING.md section 4: the
  shell treats them all as gone). A notice with change type 3 is not
  refused (step 1 does not read the change type).
- After a settle throws inside a commit of a plain source, the views that
  settled before the throw hold the change and those after it do not, and
  that commit's effects do not run: nothing is rolled back. (A backed
  source is broken instead.) *(Changed at the merge, 9519f1d: this holds
  now only for a commit that unwinds, which since `SCHEDULE_VERSION` 5
  only `data`'s own commit work does (a source's settle, a node's
  ingest), or a backing's fault met as the commit settles; a view that
  throws is isolated, and every other view and effect still runs. Since
  80d5d28, a source the unwound commit had not settled yet commits next,
  in the same flush.)*
- From the recheck, for later steps: `ops/reactive.ts`'s `mergePend` and
  `between`'s own merge turn a remove and an add into an update with no
  `Object.is` check, a possible phantom on the operator side (clause 8);
  step 2's C4 runs every operator under `conform()`. m1's chain/bare ratio
  leaned higher at the end of the review's fixes (1.70 to 1.82, against
  1.54 to 1.65) within the spread; step 4 measures again.
- The module-level `ingest()` and `lane()` take any object in the types,
  so a backed handle there type-checks and throws at run time (as an
  operator view does).
- The site's honesty audit was not run (no browser); `site/lib` and
  `site/gen` were made again from the sources. fero's suite was not run
  against this branch.

### What landed: the backing, step 2 (fero v5's data-backing.2 and .5)

BACKING.md section 5, built on 2026-12-07: row numbers inside, text keys
outward. Two choices the page did not settle were written into it first,
each in its own commit: which parents count for a key domain, what has no
order and how C4 compares (before the code), and that a bucket view over a
backing has no arrival order either (after C4's first run found it).

- **Row numbers inside.** A backed source keys its rows by its backing's
  row numbers: the take's batch, every view's state and every order over
  it. Every node records, when it is made, whose row numbers its keys are
  (`domain`: null, or the backed source): an operator takes its first
  parent's; `group`, `lengthBuckets`, `distinct` and scalars have none. A
  set operator over two domains throws when it is made; a mirror moved to
  a view of another domain throws. A parent that only makes a view run
  again (`filter`'s dep, a reactive argument, `between`'s bounds) does not
  count.
- **The key cache.** An array by row number on each backed source. A
  key is read from the backing at most once per add of a row at that
  number (`keyOf`, or the key a `pass` or a read-again item's read fills),
  and only for a row a take makes a delta for (at the take's end, before
  the commit) or a read needs: never for a row that comes and goes in one
  take. A notice that brings a row that was not there drops the number's
  entry first, so a reused place never shows an old key. A number with no
  key breaks the source when its key is read (B6), and the take is
  dropped whole.
- **The translator** (`kernel/textkeys.ts`; it replaced step 2's
  `TextKeys` edge after the review, below). Every subscription on a node
  with no arrival order (a sink, `connect`'s record forms,
  `connectRecords`, `connectPath`, `wireSink`, a DOM list, `tap`'s
  records) attaches to the node itself, as on a plain node, so clause 4's
  order of effects is a plain source's. The node's translator, made with
  its first such subscription and dropped with its last, turns each
  commit's batch into text keys, made rows and text-key order once and
  hands it to all of them; it is no node, so nothing shows in the node's
  children or the runtime's registry. A subscription's first state is the
  node's with text keys (clause 7). `wireSink`'s `keyDomain` is
  `'string'`. `connect(obj, prop)` and the DOM's text and attribute
  bindings give out no key and listen to the node itself. On a data 4
  node every one of these is the data 4 path, after one field check.
- **Reads** (`[value]`, `snapshot`, `each`, `first`, `last`, child reads,
  devtools' `inspect`, a reactive argument's value) turn keys into text as
  they read and make no listener. A text key coming in is one `find` (the
  source) or one `numOf` (a view). After a fault, a read of a view made
  before it that needs the source's rows or keys throws, naming the
  fault; a read served wholly from the view's own state (a `sum`, an
  `avg`, a `group` view's buckets, a row count) gives its last state; no
  read asks the backing. A read of a disposed view over a backed source,
  or of one a disposed view feeds, throws, saying so.
- **User functions get text keys** (`filter`, with a dep too, `map`,
  `group`, `length(fn)`, both `reduce` forms, a list's row function), and
  keys as values are text (`keys()`'s rows, `group`'s member names, the
  object `to()` gets).
- **No arrival order.** A numbered node, and a view whose rows came from
  one (a bucket view over a backed source and the views over it,
  `noArrival`), gives no arrival order: ties in `az`, `za` and `top` break
  by text key (UTF-16 code units, JavaScript's `<`); `limit(n)` keeps the
  n smallest text keys and `reverse()` gives them largest first; `first()`
  and `last()` of an unordered one give the smallest and largest key;
  `distinct` shows the holder with the smallest text key. Both `reduce`
  forms fold an ordered parent in its order, as data 4 does, and an
  unordered one in text-key order (the three-argument one its first state
  and each commit's rows). A mirror moved between such a view and one with
  an arrival order throws.
- **One order for every output** (BACKING.md section 5 item 6, after the
  review). Over such a node every output comes in one order: an ordered
  view's in its order, every other in its keys' text order, also where
  data 4 gives none: `each()`, the key order of `snapshot()` and
  `[value]` (and so their JSON), a subscription's first state, the rows of
  each commit (sorted once by the translator; `wireSink` keeps its verb
  groups), `group`'s buckets, `to()`'s object (kept in order in place)
  and `keys()`. A DOM list over an unordered view with no arrival order is
  refused when made, with a message to order the view first. The cost, at
  10^5 rows of C4's shape, a filter view over a backed source (69,437 rows
  in it), median of 9: `[value]` 21 to 28 ms at d77cabb, 64 to 72 ms now;
  `each()` 1.7 to 2.0 ms then, 41 to 44 ms now, nearly all of it the sort;
  the same reads over a plain source did not move (34 to 53 ms and 1.3 to
  1.8 ms, both trees) *(measured, provisional: a shared box)*.
- **C4** (`conformance/numbering.test.ts`): 8 seeded runs of 12 takes. Two
  reference backings with two numberings (half the runs with places
  reused, half with Node Buffers; B's takes tell their rows in number
  order, A's in the order they changed) and a plain source get the same
  writes; every registry operator (the test fails if one is not built),
  reactive arguments, set operators, chains, a mirror that moves, views
  over `group` and `distinct`, and a union of a plain and a backed `group`
  view, each with every read and every subscription (`connect(obj, prop)`
  and a DOM text binding among them). After the first state and every
  take, inside an open batch and from inside each take: A and B
  byte-equal, every output exactly; each consumer holds what its view
  reads; A and the plain source agree as sets (ties, ends of unordered
  views, non-commuting folds and `distinct`'s pick left out); every key
  given out is text; a DOM list over an unordered view is refused on A
  and B; every output (and what its subscriptions are given) runs under
  `conform()`. It takes about 15 s (about 4 s before the review).
- **C5** (`conformance/public-types.test.ts`): walks each shipped `.d.ts`
  with the TypeScript compiler: `RowNumber` is named only in `RowRead`,
  `RowBacking` and `Teller`, which are used only as a declared function's
  parameter (`backed(backing: RowBacking)`); comments do not count; the
  type programs stay four; `check.public.ts` keeps `backed()`,
  `RowBacking`, `versionOf` on a backed handle and the negatives.
- **By hand** (`seam/numbered.test.ts`, 22 tests): domains, the two-domain
  and mirror refusals, the key cache counted (`keyOf`, `find`, `numOf`,
  `read`) and a reused place, the translator's life (100,000 cycles
  counted), clause 7 and scopes, user functions, reads and the wire, each
  output's order, UTF-16 order exactly, ties, both `reduce` forms,
  `distinct`, bucket views, disposed views, a reactive view argument and
  `connectRecords`.
- **Tests:** 460 after the merge with step 1's second fix round, 471
  after the review's fixes, all pass *(counted)*. C2's hand test "a change record's row read after end()
  throws" read change records through a public sink. Section 9 had said
  that would last only until step 2 brought the edge, and sections 4 and 5
  say a public consumer never meets a change record. It now reads them
  through the node itself, where they still throw after `end()`, and also
  checks that a public sink's rows stay readable and frozen after the take
  (stricter than before). seam/backed.test.ts checks the same.
- **Planted mistakes**, in a scratch copy *(checked)*: C4 turned red for
  each of the page's four (a tie broken by row number, a batch key given
  out by number, caught by the edge's `conform()`; a user function given a
  number; `first()` by row number); C5 for an exported function returning
  a `RowNumber`. The new hand tests for ties, `distinct` and bucket views
  fail on the code before their fixes.

**Step 2's review, fixed** (2026-12-07; BACKING.md changed first, each
change stricter): sinks on a backed source ran after its views, against
clause 4, and each attach left an entry in the runtime's registry (the
translator above replaced the edge node); C4 read nothing inside a batch
or a take, built no `connect(obj, prop)`, no view over a bucket view and
no union with a later backed operand; the UTF-16 order was not pinned (a
hand test now is, with astral, fullwidth, NFC and NFD keys); C2's hand
test kept no add or remove past the take; C5's line-based scan had holes;
outputs with no order followed the row numbers (now one order for every
output); the three-argument `reduce` folded an ordered view in text order;
a disposed view showed an old row under a reused place's new key; a key
was read for rows that made no delta; reads after a fault were partly
served from the key cache; four lesser plants are now caught or their
code removed (`rowAt`'s cache fill and `wireSink`'s domain line, both
shown to change nothing); the two-argument `reduce` takes its numbered fold
in a method of its own. Each fix ships a test that fails on the code
before it; each planted mistake the reviews named, and one or more per
fix, turns the suite red *(checked, in a scratch copy)*.
- **Perf after the review:** the four gates pass, no ceiling widened;
  three runs of each, turn about, against d77cabb (there, then here): m1
  bare 0.764 to 1.221 µs, 0.835 to 1.151; chain 1.609 to 1.795, 1.280 to
  1.572; ratio 1.594 to 2.182, 1.365 to 1.616; m2 brush 0.213 to 0.281
  ms, 0.225 to 0.279; batch 0.038 to 0.040, 0.039 to 0.050; m3 frame-16
  best 0.507 to 0.650 µs, 0.515 to 0.566; m4 B3 best 1.122 to 1.190, 0.918
  to 1.520; B4 best 0.721 to 0.750, 0.602 to 0.766; B5 best 0.322 to
  0.556, 0.522 to 0.608. The ranges overlap *(measured, on a shared box)*.
- **Perf at step 2:** the four gates pass, no ceiling widened; three runs
  of each, turn about, against 409d84a: m1 bare 0.879 to 1.187 µs there, 0.654 to
  0.953 here; chain 1.404 to 1.577 and 1.341 to 1.697; m2 brush 0.207 to
  0.231 ms and 0.200 to 0.217; m3 frame-16 best 0.525 to 0.628 µs and
  0.526 to 0.679, and in five more m3 runs 0.417 to 0.749 and 0.505 to
  0.691; m4 B3 best 0.829 to 1.164 and 1.165 to 1.416. The ranges overlap
  *(measured, on a shared box)*.

**Left open after step 2:**

- fero's suite was not run against this branch (its v2 checkout is not on
  this box).
- `az(fn)` and `top(n, fn)` over rows holding -0 and 0 (from step 1's
  list): C4's rows hold whole numbers, so it does not meet it.
- Set operators across two backings (section 12), and across a backed
  view and a plain one: refused when made.
- A numbered view's `rowAt` and `hasRow` are one backing read each when
  they reach the source; `between`, `limit`, `top` and the set operators
  call them per row.
- Step 3: a read-again item after a lean window that gave a freed place
  to another key (the key cache holds the old key; a review point left for
  the step that makes listening exact).
- Step 4's bench records `reduce` over a plain and a backed source (the
  two-argument form's time over a plain source moved between processes
  in the review's runs and in ours).
- An unordered view's read over a backing sorts its rows each time (the
  cost above); a sorted order kept per commit would make repeated reads
  cheap.
- A write to a plain source that feeds a view of a broken backed source
  (a reactive argument, a `filter`'s dep) throws the fault, and that
  commit is dropped for every node, as for any settle that throws (seen
  at d77cabb too).
- A mirror over views with no arrival order may move from an ordered view
  to an unordered one; a DOM list made over it while ordered is not
  refused, and then shows the rows of each commit as they come.
- Steps 3 and 4.

### What landed: the backing, step 3 (fero v5's data-backing.3 and .4)

BACKING.md section 6, built on 2026-12-07: data listens exactly while
something listens, to the fields it reads. What the page left to the code
was written into it first, in two commits before any code: B5 and B7 on
data's side (what data asked before a take's begin decides the take; a
lean take is checked, then skipped; read-again items may name any row),
the key cache across lean takes (section 5), how listeners come and go,
which forms declare a field, the list's form, how a row is cut (section
6), `$()` on a caller's runtime (section 7), and how C6 runs (section 10).

- **Listening at once.** A backed source listens while it has a child
  node or an effect. The kernel tells it when a node is made on it or
  disposed, a mirror moves to it or away, and an effect connects to it or
  is disposed (a scope's end included), through three calls on
  `RowDomain`, found by `backedOf(n)`: one field check per node made or
  disposed and per effect, nothing per delta. It calls `listen(true,
  fields)` at the first, `listen(false, null)` at the last and
  `listen(true, fields)` when the fields change, at once; a mid-batch
  attach is told at its commit (clause 7). A dedup cache hit, and a node
  or an effect made in a scope that has ended, make no call. Disposing the
  source while it listens says `listen(false, null)`; a broken source
  calls nothing. Nothing listens at bind.
- **Fields.** A field aggregate given its field as text (`sum`, `avg`,
  `max`, `min`, `some`, `every`, `median`, `percentile`, `quantile`)
  declares it; `length()` declares none. Any other child, any effect and a
  reactive column read the whole row. The list is the union, each field
  once, in UTF-16 order, and a call comes only when the set changes.
- **Rows cut to the fields.** While the fields are a list, a change
  record's row and row before are made with only those fields
  (`decodeFields`: an object row's own fields in the list, in their order
  in the bytes, frozen; any other row whole), decided when the record is
  first read. A skipped field is checked as the whole decode checks it, so
  a cut refuses what the whole decode refuses. Reads and first states stay
  whole. Only aggregates that declared the fields read such rows: a sink
  or a view beside them makes the whole row.
- **B5 and B7 on data's side.** A take that began listening must be told
  in full; its read-again items (the switch, or a window that overflowed)
  make an add, update, remove or nothing against the row before each
  gives. A take that began while nothing listened is lean: each notice and
  item is checked (B3) and skipped, no row made, no backing call. Flag bit
  4 is refused unless data asked for a list.
- **The key cache across lean takes** (left open after step 2, closed):
  dropped whole at the end of every lean take, before its commit, so a
  place given to another key unseen never shows the old key. Its test
  fails on the code before.
- **`$(value, { runtime, name })`** (section 7): a plain source on the
  caller's `Runtime`, with that name in the graph; anything else given as
  the runtime is refused, null included. `lane()` and `ingest()` on it
  commit on its runtime; a view over sources on two runtimes throws when
  made. `batch()` and `runtime()` stay on the module's default. With no
  second argument, data 4's path. The shipped types gain `SourceOpts`
  and the second argument, with the twin and fixtures (positives, and
  negatives that bite). `backed(backing, { runtime: null })` was taken as
  the default; it is refused now, with a test that fails on the code
  before.
- **Checks.** C6 (`conformance/listening.test.ts`, 17 tests): every
  `listen()` call counted, with the whole list, through each way a
  listener comes and goes; a seeded run of 40 runs of 30 takes, two
  numberings (places given again in half) and a plain source, 17 kinds of
  listener made and disposed between takes, effects attached (at the
  commit) and listeners disposed inside takes, A and B exactly, A and the
  plain source as sets, every consumer holding what its view reads, the
  calls exactly what the live listeners call for; rows counted through a
  hook in the decoder (`countMade`): a lean take makes no row and no call,
  with only `sum('price')` and `length()` no row of more than one field;
  section 11's pin, a read by key makes one row and one backing call,
  whole. C3's and C4's setup now makes its empty first take after the
  first listener (it turned listening on at bind before; nothing they
  check changed, and both pass with that order on the code before). C2
  and C5 are unchanged *(corrected at step 3's review: C2's code was, but
  not what it ran: its first shape made its empty take before any
  listener, so its first take with rows was read again, as in its second
  shape; that shape and twelve hand tests were re-pointed, below)*.
  Planted in scratch copies, each turns C6 red: no
  `listen(false)` at the last leave; a cut row given to a sink; B5's
  read-again ignored; the fields not widened when a whole-row listener
  joins; the key cache kept across a lean take *(checked)*.
- **Tests:** 471 before, 496 after, all passing; the four type programs
  pass *(checked)*.
- **Perf at step 3:** the four gates pass, no ceiling widened; three runs
  of each, turn about, against 0e87b92 (there, then here): m1 bare 0.879
  to 1.007 µs, 0.661 to 1.050; chain 1.374 to 1.449, 1.358 to 1.607;
  ratio 1.480 to 1.917, 1.665 to 2.305 (the higher ratios here come with
  the lower bare times); m2 brush 0.194 to 0.215 ms, 0.190 to 0.206;
  batch 0.041 to 0.059, 0.038 to 0.047; m3 frame-16 best 0.510 to 0.780
  µs, 0.517 to 0.655; m4 B3 best 1.200 to 1.540, 0.669 to 1.157; B4 best
  0.203 to 0.753, 0.680 to 0.786; B5 best 0.508 to 0.627, 0.504 to 0.592.
  An earlier set showed m2 brush at 0.29 to 0.31 ms here; eight more m2
  runs, turn about, gave 0.203 to 0.269 there and 0.192 to 0.282 here.
  The ranges overlap *(measured, on a shared box)*.

**Choices made in the code** (none bends a result the page fixes):

- A child node the source was not told of counts as reading the whole row.
- A node's fields are the fifth argument of DataNode's constructor
  (`reads`); `ScalarNode`, `ProjectionAggregate` and the tracked scalars
  pass theirs on; `fieldOf(col)` gives `[col]` for a text field.
- The list is sorted with JavaScript's default string order (UTF-16 code
  units) and frozen.
- When the source stops listening its fields read null again.
- A take keeps what data asked at its begin (`listened`, `cut`); bit 4 is
  judged by that, the cut by the fields when a record is first read.
- A lean take checks B3 only: a notice there needs no bytes (B4 is not
  asked).
- A mirror's move tells the old parent it left only if it was among that
  parent's children.
- `countMade` is a module hook in `seam/value.ts`, null by default (one
  null check per decode), not exported from the api.
- A cut keeps an own `__proto__` field as the whole decode does.

**Step 3's review, fixed** (2026-12-07; BACKING.md changed first, each
change stricter; with it, the points step 2's recheck had left):

- **The key cache** is dropped whenever listening turns on, as well as at
  the end of a lean take: a backing may tell a lean window with `begin`
  and `end` alone, or not at all, and then a place given to another key
  went out under its old key. The reference backing gains `lean: 'told' |
  'unnamed' | 'silent'` for B7's three ways; the B7 hand test and C6's
  key-cache test run under each.
- **Read-again items** may come in any take, beside notices for other
  rows (the reference backing's `overflow: n` tells some rows of every
  n-th take with rows so, by text key, alike on two numberings); a row
  told both ways, or twice, breaks the source; a read-again item's key
  comes from its read. C2 runs its seeds again with overflow on, C4 one
  seed in four, C6's seeded run half its runs; a lean take with read-again
  items reads none of them (by hand). The reference backing reads again
  after any moment of not listening, between two takes or inside one, not
  only at the take that turns listening on (B5).
- **Breaks:** a `listen()` that throws breaks the source, naming its
  error, and does not leave the call that made it half done; a fault
  found inside a take drops the take at its next call, so the runtime is
  not left mid-batch; a key at two row numbers in one take breaks it (B6's
  converse; before, one text key had two deltas in one batch); a key that
  is not text, from `read()` or `pass()` (or a read-again item's read),
  breaks it (before, a key 42 left data as a key); a take's dropped commit
  breaks it before the attaches deferred into the take run, through
  `closeBatch`'s on-drop callback (before, such a sink attached with the
  dropped take's rows in its first state).
- **The checks:** C6's counted calls cover the DOM's text and attribute
  bindings, `connectRecords`, `tap` and scopes of nodes only (a scope's end
  that told no node's leave passed every test); its seeded run holds two
  of a kind now and then (a field aggregate's second is a dedup hit) and
  runs each lean mode. C4 reads each output once where it read it twice
  (about 14 s alone, from about 16). C2's first shape and twelve hand
  tests make their empty take after their first listener again, and
  assert the kind of the take they are about: three of them had stopped
  catching the mistake they were written for (the clause-8 phantom, an
  attach not deferred, a second notice dropping the row before).

- **data's graph:** the translator keeps each commit's batch in a
  `WeakMap` by the batch it was given, so it holds no batch and no row
  made for one after the commit (before, a node's last batch stayed until
  its next commit); a read checks the view and each view with no arrival
  order it reads from once each, from a list made when the view is made
  (before, it walked every path to the source: exponential on stacked
  diamonds); a view whose making throws after it is linked leaves nothing
  behind (the nodes made since the call are disposed, so a backed source
  gets its `listen(false)`; a reactive argument on another runtime is
  refused before any node is made; `set()` on a disposed mirror throws);
  `$()` and `backed()` refuse opts that are not a plain object, a Runtime
  given in place of opts, and a name that is not text (five type
  negatives too); when a backed source breaks, every view whose rows come
  from it leaves every parent's children, so a write to a plain source
  that feeds one commits as if it were not there; a mirror under a DOM
  list does not move to an unordered view with no arrival order; the
  list refusal says to order the view last; `versionOf()` and `lane()`
  name themselves in their errors. Two tests pin rules that held: the
  three-argument `reduce` folds a commit of several rows over an ordered
  view in the commit's order, and one commit's rows of an ordered
  numbered view come in text key order.
- **A view made inside an open batch** after a write above it took that
  batch twice (`data` 4's own, left open since step 1: a `sum` counted the
  writes twice, a filter kept a removed row, `group` threw), and so did a
  view made between two notices of a take, since the backing shows the
  whole take (B1). Now such a node keeps each parent's state from its
  making, and at the batch's commit takes each parent's change since then
  in place of the parent's batch; a reactive argument bound inside a
  batch is read again at its commit. No SCHEDULE clause changes: this is
  clause 3 (each node processes each commit once). The test covers 31
  kinds of view in five shapes over a plain source, and one over a take
  *(each fails on the code before)*; m2's batch shape, alternated seven
  times, is unchanged (0.039 ms a commit). *(The recheck after found two
  shapes this missed, a view over a reactive view after a write to its
  argument's source and the same in a batch an effect opens, and an
  update for every row from a parent whose reads make rows again; fixed
  after it, below.)*

Each fix ships a test that fails on the code before it; each planted
mistake the reviews named turns the suite red *(checked, in a scratch
copy)*, dropping only the cache entries a lean take names by the hand
tests alone (C6's seeded run, under every lean mode, still misses it).
- **Tests:** 496 before, 520 after (509 from the seam's and the checks'
  fixes, 11 from the graph's), all passing; the four type programs pass. The suite took 18.4 to 19.2 s at db25ec9 and 17.0 to 17.3 s here,
  C4 alone 15.3 to 16.5 s and 13.6 to 13.8 s *(measured, turn about)*.
- **fero's suite** against this code: the same 29 of 1216 fail as at
  db25ec9, by name; `test:contract` 18/18 *(checked)*.
- **Perf after the review:** the four gates pass, no ceiling widened;
  three runs of each, turn about, against db25ec9 (there, then here): m1
  bare 0.672 to 0.946 µs, 0.949 to 1.026; chain 1.443 to 1.494, 1.365 to
  1.683; ratio 1.509 to 2.153, 1.397 to 1.557; m2 brush 0.254 to 0.268 ms,
  0.207 to 0.234; batch 0.036 to 0.046, 0.038 to 0.050; m3 frame-16 best
  0.463 to 0.671 µs, 0.487 to 0.553; m4 B3 best 0.914 to 1.115, 1.097 to
  1.587; B4 best 0.640 to 0.742, 0.613 to 0.718; B5 best 0.313 to 0.616,
  0.485 to 0.610. m1's bare sat higher here in those three, so m1 ran six
  more times each (bare 0.622 to 1.178 there, 0.645 to 1.112 here) and
  three times in one process with both trees loaded, in both orders: the
  tree loaded second was the faster, whichever it was, and the means of
  each tree's bare and chain were within 5 % of each other. The only
  change on m1's path is `closeBatch`'s callback, an argument the write
  path does not pass *(measured, on a shared box)*.

**Left open after step 3:**

- fero's suite (fero's main at 3e3fa799, data beside it), run at step 3's
  review: against db25ec9, 1216 tests, 29 fail; the files holding them,
  against 0e87b92, fail the same 29 by name, so none comes from step 3.
  21 are bound to this box (IPv6, containers, lease threads, the leave
  sweeps); 8 expect data messages for per-row view faults that no data
  branch here has, and fail against data 4 too. `test:contract` passes
  18/18, and `exportContract()` is the same at both commits.
- m1's chain/bare ratio sat 2 to 10 % higher at db25ec9 than at 0e87b92
  in five of six in-process runs, while each median went both ways;
  nothing step 3 added is on its path. Step 4's pins look at it once more
  *(measured, on a shared box)*.
- `keys()` makes the source listen to the whole row though it reads no
  field; it could declare none, as `length()` does (BACKING.md section
  12).
- The kernel's own cut (flag bit 4) is not built (section 12); data cuts
  from whole bytes.
- A view's first state reads whole rows, a `sum('price')` too (section
  12).
- C6's seeded run does not meet the key cache plant, under any lean mode
  (its hand tests do).
- Step 4: the pins' bench (section 11), STATUS, README, the version,
  `npm run pack:check` (done, below).

### What landed: step 4, the pins and the pre-release

BACKING.md sections 9 and 11, on 2026-12-07. No runtime code changed: a
bench, the build's smoke, the version and the docs.

- **The recorded bench** (`perf/backing.bench.ts`, `npm run
  bench:backing`; informational, it never fails on a number): at 10^3,
  10^5 and 10^6 rows of fero's probe shape (`{ name: 'user', n, tags:
  ['a', 'b'] }`, keyed `'u' + i`), each size in a fresh process, against
  the reference backing. Rows enter in one seeded random order of their
  keys; reads go through the node's own `get` and `rowAt`, as fero's probe
  read; the cases of one item run in interleaved rounds, the median of the
  rounds kept; a take is timed from the `Teller`'s `begin` to the return
  of its `end`. The reference backing is JavaScript, so there is no
  crossing into Rust; its own part of a read is timed alone beside it.
  The decoder has no switch for its freeze, so the bench makes an unfrozen
  twin of `seam/value.ts` as it runs (its three freezes taken out) and
  decodes the same bytes with both. Every read, take, view and fold is
  checked against what it must give.
- **Its numbers**: three runs at 5e6817d, one after another, on the shared
  4-core cloud box (Node 22.23), under its lock for timed work; each cell
  is the range of the three runs' medians *(measured, provisional)*:

  | | 10^3 rows | 10^5 rows | 10^6 rows |
  |---|---|---|---|
  | read by key, plain `get` (object rows), ns | 18 to 25 | 90 to 124 | 225 to 298 |
  | read by key, backed `get`, ns | 277 to 414 | 1,048 to 1,081 | 1,876 to 1,961 |
  | of it, the reference backing's `find` alone, ns | 42 to 43 | 363 to 471 | 889 to 979 |
  | read by row number, backed `rowAt`, ns | 241 to 264 | 571 to 776 | 1,053 to 1,202 |
  | of it, the reference backing's `read` alone, ns | 22 to 27 | 174 to 225 | 390 to 518 |
  | a changed row made whole, ns | 203 to 259 | 275 to 443 | 440 to 488 |
  | a changed row made with one field (`n`), ns | 121 to 148 | 216 to 231 | 285 to 316 |
  | the freeze, ns (median of each round's difference) | 38 to 63 | 42 to 52 | 40 to 64 |
  | the freeze's share of a backed read by key | 13 to 15 % | 4.0 to 4.8 % | 2.1 to 3.4 % |
  | the freeze's share of the decode | 19 to 24 % | 11 to 16 % | 9 to 13 % |
  | a take of 1,000 notices, `sum('n')` listening, ms | 0.52 to 0.79 | 1.04 to 1.34 | 1.25 to 1.34 |
  | a take of 1,000 notices, nothing listening, ms | 0.035 to 0.069 | 0.032 to 0.044 | 0.039 to 0.045 |
  | a filter view (7 rows in 10), `[value]`, plain, ms | 0.12 to 0.19 | 40 to 51 | 711 to 1,062 |
  | the same, backed (text-key order), ms | 0.29 to 0.42 | 74 to 79 | 1,390 to 1,469 |
  | its `each()`, plain, ms | 0.017 to 0.022 | 3.2 to 4.5 | 29 to 37 |
  | its `each()`, backed (text-key order), ms | 0.19 to 0.27 | 53 to 62 | 922 to 1,171 |
  | the backed view's inner node's `each()` (no text key, no sort), ms | 0.016 to 0.022 | 2.0 to 2.7 | 21 to 29 |
  | `reduce(fn, init)`, first state, plain, ms | 0.12 to 0.17 | 15 to 22 | 164 to 180 |
  | the same, backed, ms | 1.04 to 1.55 | 177 to 206 | 2,396 to 2,648 |
  | `reduce(fn, init)`, a commit of one changed row, plain, ms | 0.015 to 0.022 | 8.7 to 13.5 | 140 to 197 |
  | the same, backed, ms | 0.81 to 1.08 | 151 to 181 | 2,554 to 3,003 |
  | `reduce(add, remove, init)`, first state, plain, ms | 0.09 to 0.12 | 12.6 to 15.1 | 145 to 212 |
  | the same, backed, ms | 1.11 to 1.46 | 177 to 213 | 2,645 to 2,968 |
  | `reduce(add, remove, init)`, a commit of one changed row, plain, µs | 2.4 to 2.6 | 3.7 to 5.0 | 4.5 to 5.8 |
  | the same, backed, µs | 5.4 to 6.0 | 6.1 to 7.5 | 5.9 to 7.9 |

  What they say. A read by key on a backed source takes 6 to 17 times a
  plain one; a third to a half of it at 10^5 and 10^6 rows is the
  reference backing's own lookup (a JavaScript `Map` by text key, an array
  of byte arrays), which fero's kernel replaces. Read off by subtraction,
  data's part is 0.23 to 0.37 µs at 10^3 rows, 0.58 to 0.72 at 10^5 and
  0.90 to 1.05 at 10^6 (rough: the two parts share the caches). fero's
  probe, through the same `get` with its crossing into Rust, read 984 ns
  at 10^6 rows, and data 4's object row 333 *(measured there)*. A row made
  with one field is 1.3 to 1.9 times cheaper than a whole one here, where
  fero's probe saw 2.2 to 3.6: data's cut checks each skipped field as the
  whole decode does, and this row has three short fields *(reasoned)*.
  The freeze is small: single rounds' differences spread from −300 to
  +342 ns around a median of 38 to 64. A take while nothing listens costs
  32 to 69 ns a notice; with `sum('n')` listening, 1.25 to 1.34 µs a
  notice at 10^6 rows (each notice's row and row before made with one
  field, the key cache, the commit). Text-key order costs most where rows
  are many: a backed filter view's `each()` at 700,000 rows takes 0.92 to
  1.17 s, against 21 to 29 ms for its inner node, nearly all of it the
  keys turned into text and sorted (step 2's open point: an order kept per
  commit would make repeated reads cheap). `reduce` over a backed source
  makes every row from bytes and folds in text-key order, so its first
  state takes 8 to 21 times a plain one; the two-argument form folds
  again at each commit (2.6 to 3.0 s at 10^6 rows), and the
  three-argument one takes 5 to 8 µs a commit, a plain source's 2 to 6.
- **The judged pins**, once more: `npm run perf`, three runs of each,
  turn about, data 4's base 92b96c9 (data-5 before the backing), then the
  tip b9d9ebe, under the box's lock: the four gates pass every run, no
  ceiling widened. There, then here: m1 bare 0.771 to 1.151 µs, 0.903 to
  1.273; chain 1.291 to 1.603, 1.306 to 1.463; ratio 1.437 to 1.689,
  1.354 to 1.632; m2 brush 0.192 to 0.273 ms, 0.188 to 0.208; batch
  0.033 to 0.042, 0.048 to 0.057; m3 frame-16 best 0.441 to 0.494 µs,
  0.619 to 0.670, with versions 0.444 to 0.499, 0.506 to 0.621; m4 B1
  131.7 to 132.0 and 128.7 to 128.9 B a record, 132.3 to 132.5 and 128.7
  to 128.9; B2 below 0 both; B3 best 1.237 to 1.391, 0.551 to 1.277; B4
  best 0.612 to 0.814, 0.437 to 0.533; B5 best 0.593 to 0.608, 0.386 to
  0.607. m2's batch and m3's frame-16 sat higher here in those three, so
  both ran six more times each, turn about, the tip first: batch 0.034 to
  0.060 ms there and 0.036 to 0.050 here, frame-16 best 0.423 to 0.645
  µs and 0.439 to 0.494. The ranges overlap *(measured, on a shared box)*.
- **m1's chain/bare ratio, once more** (it leaned higher at some data 5
  commits in the reviews): m1's two cases with both trees loaded in one
  process, 21 rounds a run, 13 runs in each load order. The ratio was
  higher here in 14 of 26 runs; its mean 1.91 here and 1.86 there, its
  runs 1.33 to 2.30 and 1.17 to 2.50. It did not move. Bare and chain
  each sat a little higher here, in 17 of 26 runs, by a median of 4.3 %
  and 2.9 %, with single runs from −13 to +37 %: a lean inside the
  spread, far under the ceilings *(measured)*. Since 92b96c9 the commit
  path gained a few steps a commit (a `try` around each commit, the
  record of a dropped one, the check for views made inside a batch); no
  cause for the lean is shown *(reasoned)*.
- **The build and the tarball.** The build's consumer smoke (a fresh
  Node process, the built files) also runs data 5's surface now: a backed
  source on a runtime of its own, over a small backing written in the
  smoke with its own encoder of fero's value form, with listening on and
  off, a take told as read-again items and one as notices, reads by key,
  `versionOf`, text keys in order and a write refused; and `$(value, {
  runtime, name })` with a write and a lane call with a version. A
  backing that leaves out the row before turns it red *(checked)*.
  `npm run pack:check` lists 44 files: 37 `dist` modules (the backed
  source's `seam/backed.js`, `seam/backing.js`, `seam/value.js` and
  `kernel/textkeys.js` among them), the three `types/*.d.ts` (the
  backing's types are in `public.d.ts`), `contract/SCHEDULE.md`, README,
  LICENSE and package.json *(checked)*.
- **The version** is `5.0.0-pre.0` (package.json and its lock file).
  SCHEDULE_VERSION stays 4: against 92b96c9, contract/ differs by one
  comment in `delta.ts`'s merge notes (a remove then an add of a value
  equal by `Object.is` gives nothing: clause 8's no-phantom rule, which
  data 4's SourceNode broke and step 1 fixed), and no clause's text
  changed *(checked)*. `exportContract()` names the schema version, not
  the package's. The site and its notes still say data v4 and
  `data@4.0.0` on npm, which stays true until the owner publishes; the
  site is not made again here (no file its strip reads changed).
- **Tests:** 520, all passing; the four type programs pass *(checked)*.
  fero's suite was not run again: no runtime code changed since step 3's
  review ran it.

### The recheck of step 3's review, fixed

A recheck of the round that fixed step 3's review found one fault that
round said it had closed, three gaps in its checks and five notes. What to
do with each was decided before any code. Each fix ships a test that fails
on the code before it (4183ea1), and each mistake the recheck planted,
planted again in a scratch copy, turns the suite red *(checked)*. No
SCHEDULE clause changed: clause 3 (each node processes each commit once)
now holds for the shapes below, and clauses 2, 7 and 8 read as before.

- **A view made in a batch over a reactive view** took the argument's
  change twice. A reactive view (`gt` with a reactive threshold, `za` or
  `top` with a reactive window, `sum` or `max` with a reactive column)
  reads its argument's new value at once inside a batch (clause 2), but
  takes it only at the commit after the argument's, through its hidden
  param source. A view made over it, inside the batch and after a write to
  the argument's source, had that write in its first state, kept no birth,
  and took the change again at the param commit: legality faults, and
  `distinct` and `group` threw and dropped the commit (the same at
  db25ec9). Now a node records the nodes its reactive arguments read
  (`args`, filled by `bindParam`), and the walk for a write above a view
  made in a batch follows them as it follows parents. The seeded run below
  found the same fault through the write queue: an effect of the
  argument's commit opens a batch, which runs before the reactive view's
  param write waiting behind it in the queue. Now a source with a write
  waiting in the queue counts as written above. Two hand tests: twelve
  kinds of view over four reactive views (48 cases, 28 of them wrong
  before), and eight kinds made in a batch an effect opens *(each fails on
  the code before; the second also with the first fix alone)*.
- **A seeded run of views made inside batches**
  (`conformance/born.test.ts`): 24 seeds of 30 batches, some nested and
  some opened by an effect, write a keyed source, an array source and a
  control source, and make views of 34 kinds at random points inside them:
  over the sources, over views made before the batch (reactive ones among
  them), over views made earlier in the batch, and over mirrors that move.
  Each is checked by `conform()` from its first state on, and after each
  batch compared with the same chain of views made fresh on a twin runtime
  told the same writes. `limit`, `reverse` and `length(fn)` are checked by
  their output only, as in the hand test (the first two follow the order
  rows came in; the third keeps a bucket that empties). Two faults of data
  4's own are left out and named (below). Floors keep it from passing by
  making nothing: 1,797 views made, 437 over a reactive view, 261 in a
  queued batch, 195 in a nested one, 555 mirror moves, 31,113 comparisons.
  It takes about 1.6 s; it fails at 4183ea1 (8 of the 24 seeds) and with
  the first fix alone (2, both the queued shape); 300 seeds pass here
  *(checked)*.
- **No update for a row that did not change.** At the commit, a view made
  in a batch compared each of its parent's rows with `Object.is`, so a
  parent whose read makes its rows again (a `map`, and every backed
  source, which makes each row from bytes) gave an update for every row: a
  filter made in a batch over a map of 1,000 rows gave out 999 updates at
  the commit, and a `tap` made in a batch or in a take was told every row
  again, each equal to its first state. Now an update goes out only when
  the row's content differs, and a scalar parent's value is compared the
  same way. As the two rounds below left it: two arrays, or two plain
  objects, of one prototype, are the same when their own keys
  (`Reflect.ownKeys`: indices, names and symbols, enumerable or not) come
  in the same order with the same content under each, a hole being a key
  that is not there; two byte views of one kind when their bytes are, and
  only their bytes: a named field set on a byte view, and which buffer it
  views at which offset, are not compared (clause 11 makes binary values
  opaque leaf values); anything else (a Date, a Map, an `ArrayBuffer`, a
  class's object) only by `Object.is`. Not compared: a key's attributes
  (enumerable, writable, a getter in place of a value) and whether an
  object is frozen. The compare reads a row as user code would: it runs
  getters and a Proxy's traps, and compares what they give at the
  commit. A throw while it reads (a getter or a trap that throws, a
  revoked Proxy, a strict-mode `arguments` object, a byte view over a
  detached buffer) counts as changed, and the error is not kept: no user
  function threw, data chose to read the value. The walk goes at most 64
  arrays and objects down and into at most 10,000 of them for one row;
  past either, the row counts as changed and gives an update. Once one
  compare has gone into 1,000 of them, it remembers each pair of objects
  that compared the same, and a pair met again is the same at once (a
  pair still being compared, met again through a cycle, is walked again,
  to the depth bound). (This round's first version read `Object.keys`
  and array indices, so it missed a change to a symbol, to a field that
  is not enumerable, to an array's named field or a hole; and it had no
  bound.) A view made in the batch keeps its own object for a row whose
  content did not change: after a whole-row write of an equal object,
  the source and the views made before and after the batch hold the new
  object (the one made before was given an update), the view made in the
  batch the object it was given at its making, with no update: legal
  (clause 8), and this round's choice. Tests over a map and over a take
  *(each fails on the code before)*; counted in the take's test: 4
  passes of the backing and no read by key.
- **G11's test** makes each view over a filter made before the batch too,
  and has a filter whose second parent is a scalar view. Planted: a walk
  of direct parents only turns 35 of its cases red, a scalar parent's
  change ignored four; before, both left the suite green *(checked)*.
- **G9's test** holds `X.az('n').limit(P.k)` and `X.az('n').gt('n', P.t)`
  too, with writes to `P` after the break. Planted: `cutOff` not walking
  down turns it red; before, the suite stayed green *(checked)*.
- **`mirror.set()`** to a broken backed source, to a view of it or (from a
  mirror over a bucket view) to a bucket view of it throws, naming the
  fault, and links nothing *(the test fails on the code before, where all
  three linked the mirror)*.
- **C6's seeded run makes views inside takes.** In the runs that do not
  overflow, a take now and then makes a view from inside it, after its
  first item (between two notices, after a read-again item, or in a lean
  take), and one from the take's commit hook (`Runtime.onCommit`); the
  plain source makes them inside its batch and from its commit; each is
  compared as the other views are. Their draws are their own, so the
  overflowing runs are as before. 132 views made inside takes (6 in lean
  takes, 32 in read-again takes) and 92 from the hook. It found no fault.
  With the birth of a view made in a batch taken out (planted), it turns
  red; the run before stayed green under that plant *(checked)*. About
  0.9 s, from 0.7.
- **Views made in a batch over one parent share one copy of its rows.**
  A view made in a batch after a write keeps its parents' rows until the
  commit. Views made over one parent while no write comes between their
  makings now share one copy (`Runtime.sharedBirths`, dropped at every
  write), and at the commit the parent is read once and each shared
  birth's change worked out once (`sharedNow`). Counted: ten views share
  one copy, a write between makes a second, and the commit reads the
  source once; ten views made between two notices of a take read the
  backing 12 times, from 30 *(both counted tests fail on the code
  before)*. A write pays one more null check.
- **What making views in a batch costs.** The recheck's probe: 10,000
  rows, each case the median of 7 batches, three runs of each code, turn
  about, under the box's lock (db25ec9 had no births; 4183ea1 is the code
  before this round), ms a batch *(measured, on a shared box)*:

  | | db25ec9 | 4183ea1 | here |
  |---|---|---|---|
  | 100 filters and 100 `sum('n')`, made after a write | 148 to 192 | 551 to 571 | 155 to 166 |
  | the same, made before any write | 175 to 195 | 170 to 206 | 170 to 198 |
  | a chain of 50 filters, each over the last, made after a write | 1,791 to 2,092 | 4,066 to 4,407 | 3,937 to 4,318 |
  | 50 filters over a map, made after a write | 185 to 206 | 463 to 614 | 192 to 237 |

  The chain row is the recheck's own three runs of each, turn about (a
  first measure here, 3,760 to 3,844 against 4,047 to 4,326, read as a
  small saving): no change, as the code says, since each level is made
  over a parent of its own, so no two births share a copy.
  Views made side by side over one parent now cost about what they did
  before births. A chain still costs about twice: each level keeps its own
  birth, a read of its parent, which inside a batch is made again from the
  source (so a level costs as many steps as there are levels above it).
  What a birth holds until the commit: one copy of a parent's rows (and
  its order) for each run of makings over it with no write between; a
  chain holds one a level *(reasoned from the code; counted by the tests
  above)*.
- **Tests:** 520 before, 527 after (seven new; G9's, G11's and C6's seeded
  tests grew), all passing; the four type programs pass. The suite took
  15.6 s before and 18.5 to 22.0 s here in its last three runs
  (born.test.ts 1.6 s, C6 0.2 s more) *(measured, on a shared box)*. The recheck's probe of every operator and subscription
  over plain sources, in three modes, gives the same 9,244 lines here as
  at db25ec9 *(checked)*.
- **Perf:** the four gates pass every run, no ceiling widened; three runs
  of each, turn about, 4183ea1 then here: m1 bare 1.035 to 1.544 µs, 0.701
  to 1.016; chain 1.713 to 1.875, 1.485 to 1.533; ratio 1.326 to 2.127,
  1.617 to 2.248; m2 brush 0.296 to 0.338 ms, 0.254 to 0.312; batch 0.041
  to 0.080, 0.062 to 0.090; m3 frame-16 best 0.576 to 0.824 µs, 0.662 to
  0.754, with versions 0.630 to 0.774, 0.559 to 0.751; m4 B1 132.3 to
  132.4 and 128.8 to 128.9 B a record, 132.3 to 132.6 and 128.7 to 128.9;
  B2 below 0 both; B3 best 0.529 to 1.257, 0.476 to 1.169; B4 best 0.509
  to 0.745, 0.637 to 0.741; B5 best 0.393 to 0.517, 0.341 to 0.511. m2's
  batch sat higher here in two of three, so it ran six more times each,
  turn about (0.051 to 0.082 there, median 0.063; 0.052 to 0.094 here,
  median 0.070), and six times in one process with both trees loaded,
  three in each order (here against there 0.89 to 1.19, median 1.09). It
  may cost up to about a tenth more here, which this box's spread cannot
  tell from noise, far under its ceiling of 0.5 ms. On its path this round
  adds a null check a write, two stores a commit and one field a node
  *(measured, on a shared box)*.
- fero's suite was not run: this machine has no fero v4 checkout beside
  data. Its contract ride is `conformance/schedule.test.ts`, which passes
  in the suite.

**Left open after the recheck** (the first six each `data` 4's own,
or the same at db25ec9, the last this fix's cost; the seeded run leaves
the second and third out):

- A view made in a batch over a view disposed later in the same batch,
  or over a view below one disposed later in it, keeps the state it was
  made with, as at db25ec9: stale, and reads below a disposed node
  promise nothing. (Before the two rounds below, it read, at the commit,
  the stale state of the disposed parent, or of a parent below a disposed
  node; for a set operator, an ordered view, a between or a limit that
  named rows that were gone, the view's function threw, and the whole
  commit was dropped.) *(Fixed in 58c55b0 and 3f1cd7c, "data 4's faults
  left open, fixed", below: such a view is cut off and keeps the state it
  was made with.)*
- A mirror over a mirror (or over a tap of one) whose inner view moves
  from an ordered view to an unordered one keeps an empty order and reads
  `[]`. *(Fixed in 5a26d6e and 1b2e8d5, below.)*
- A child that outlives its disposed parent (a filter with a dependency)
  calls the user's function with undefined rows at a later commit.
  *(Fixed in 58c55b0, below: it is cut off.)*
- A few `between` and `za` replay mismatches under heavy mirror moves.
  *(None left: the seeded probe gives 0 in 2,000 seeds in every setting
  after the fixes below.)*
- `data` 4's own: a write made by an attach that runs at the end of a
  flush (a sink made in a write-free batch an effect queued, whose first
  call writes) waits in the queue until some later write on the runtime;
  waits on the throw-path work. *(Fixed in 1960271, below.)*
- `data` 4's own: a queued write that throws ends the flush, so the rest
  of the queue waits for a later write and the errors collected earlier
  in that flush are never thrown; waits on the throw-path work. *(Fixed
  in 1960271, below.)*
- A chain of views made in a batch after a write costs about twice what
  it did before births (above).

### The last recheck of views made in a batch, fixed

A recheck of the round above found one fault that drops a commit, three
gaps and four notes. What to do with each was decided before any code.
Each fix ships a test that fails on the code before it (0b0c27e), and
each mistake planted in a scratch copy turns the suite red *(checked)*.
No SCHEDULE clause changed; the shipped types did not change.

- **A row with a cycle, or nested thousands deep, dropped the commit.**
  `sameContent`, which compares a row a view made in a batch was given
  with the parent's row at the commit, walked arrays and objects with no
  limit. A row may hold any value (clause 11): a cyclic row, or one 5,000
  deep, overflowed the stack, the runtime dropped the whole commit, and a
  sink on a view made before the batch missed the write for good. Now the
  walk goes at most 64 arrays and objects down; past that the row counts
  as changed, which gives an update (legal, and what such a view was
  given before the compare came). The test makes a filter in a batch
  over a map that makes cyclic rows, over one whose rows are 5,000 deep,
  and with a `to()` parent whose value holds a cycle, and writes a plain
  source's row whole with a fresh cyclic object *(fails on the code
  before: the stack overflows in all three)*.
- **A row that reaches one object by many paths took exponential time.**
  Found here, past the recheck: the depth bound alone does not end it. A
  row of 20 small objects, each holding the next twice, has 2^20 paths to
  its last one, and the walk took each: a commit over 22 levels took
  1.8 s, over 40 it would not end; before the compare, no time at all.
  Now one compare walks into at most 10,000 arrays and objects; past
  that, changed, as past the depth. Counted through a getter on the
  shared object: about 2 million reads before (with the depth bound alone
  too), 9,984 here. This goes past the decision for the first item, which
  named a depth bound only; it is its own commit, so it can be taken out
  alone.
- **A change only to a symbol-keyed field, a field that is not
  enumerable, an array's named field, or a hole that became `undefined`**
  was missed: the source sent an update, the views made before and after
  the batch took it, and the view made in it kept the old row. Now arrays
  and plain objects are compared by `Reflect.ownKeys` of each, in order,
  with the content under each (a hole is a key that is not there). The
  comment above `sameContent` and the paragraph above say exactly what is
  compared, and what not *(the test fails on the code before in all
  four)*.
- **`sameContent`'s branches are pinned.** Tests over a map whose rows
  hold arrays, bytes (a `Uint8Array`, a `DataView`), nested objects, a
  symbol, a field that is not enumerable, an array's named field or a
  hole, or are arrays (no update for an unchanged row, one for the row
  written after the making); the same over a backed source whose rows
  hold arrays and bytes, in a take; a whole-row write that only puts the
  keys in another order; and a filter with a `to()` dependency whose
  value is an object made again at each read, whose function does not
  run at the commit (counted). Planted: arrays by `Object.is` (2 tests
  red), bytes by `Object.is` (2), key order ignored (1), the scalar value
  by `Object.is` (1: the function ran 3 times, not 0), and the two bounds
  and `Object.keys` (1 each); before, the first four left the suite green
  *(checked)*.
- **A view made in a batch over a parent disposed later in it** dropped
  the commit when the parent was a set operator, an ordered view or a
  between: at the commit it read the disposed parent's stale state, which
  named rows that were gone, and the view's function threw; views that
  had nothing to do with it were told nothing. Now the commit skips a
  disposed parent as it skips one the view no longer reads, and the view
  keeps the state it was made with, as before births *(the test, the
  five kinds made before or in the batch with a sink on an unrelated
  view, fails on the code before in all ten cases)*. The recheck's two
  seeds that met it pass *(checked)*.
- **Births held after a flush.** A batch queued by an effect, ahead of a
  queued write to a source, makes views over it with births (the write
  counts as above them). When the batch writes nothing and the write
  changes nothing, no commit comes, and the births, and a copy of the
  source's rows, were held until some later commit. Now the flush drops
  them after its loop *(counted test: 2 births, 2 born, 1 copy before,
  none here, in both shapes of no-op write)*.
- **A between could stay at stale bounds** (`data` 4's own). `setBounds`
  wrote nothing when the new bounds equalled the stored ones, though an
  earlier bounds write could still wait in the queue: when the argument
  went X, Y and back to X in one flush, the view stayed at Y. Now that
  shortcut is skipped while a bounds write waits *(the test, an effect
  that puts the bounds back and bounds from a `to()` of a reactive view,
  fails on the code before and on data 4's main, 63fea66)*.
- **The seeded run is wider** (`conformance/born.test.ts`). It now makes a
  between whose bounds come from a `to()` of a reactive view (and of the
  control source), reactive arguments that are views of reactive views
  (a threshold from the min of a reactive gt, a window from the length of
  one, a filter whose dependency is such a min, a threshold from the max
  of a reactive between), set operators over two views of one source,
  kinds that dedup (and the same kind over the same base again), array
  moves and adds at an index, mirrors moved to a view made in the same
  batch and back, and batches queued three deep. 30 seeds of 30 batches:
  2,658 views made, 1,452 with a birth, 957 over a reactive view, 354
  with a view as reactive argument, 147 set operators over two views,
  430, 239 and 138 in queued batches one, two and three deep, 232 in
  nested ones, 792 mirror moves (32 to a view made in the batch, 17
  back), 313 array moves, 62 dedup hits on a node with a birth, 249
  disposes, 46,515 comparisons; floors under each. 2.0 to 2.6 s in
  seven runs here, 1.9 s for the run before on the same box *(measured,
  on a shared box)*. It fails on the code before
  (its first seed to meet the between fault is 23; 2 of the 30 seeds
  do), and under each plant of the round above that the run before
  caught, and with births taken out; 400 seeds pass *(checked)*.
- **Tests:** 527 before, 537 after (ten new; born.test.ts grew), all
  passing; the four type programs pass. The suite took 19.2 to 20.3 s in
  three runs here, 19.6 s twice at 0b0c27e *(measured, on a shared box)*.
- **Perf:** the four gates pass every run, no ceiling widened; three runs
  of each, turn about, 0b0c27e then here: m1 bare 0.923 to 1.508 µs,
  0.655 to 0.993; chain 1.451 to 2.041, 1.514 to 1.664; ratio 1.359 to
  1.519, 1.642 to 2.468; m2 brush 0.235 to 0.325 ms, 0.240 to 0.274;
  batch 0.041 to 0.078, 0.045 to 0.060; m3 frame-16 best 0.607 to 0.742
  µs, 0.536 to 0.647, with versions 0.530 to 0.633, 0.529 to 0.582; m4 B1
  132.3 and 128.8 B a record, 132.3 to 132.4 and 128.8 to 128.9; B2 below
  0 both; B3 best 0.489 to 1.432, 1.021 to 1.165; B4 best 0.551 to 0.722,
  0.484 to 0.741; B5 best 0.444 to 0.560, 0.440 to 0.568. m1's ratio sat
  higher here because its bare write ran faster in two runs, so the
  write path was timed in one process with both trees loaded, three runs
  in turn of order (here against there, the middle run's ratios
  turned): a bare write 1.03, 0.98, 1.01;
  a bare write with a filter and `length` below 1.02, 0.97, 1.05; m2's
  batch 0.97, 1.17, 0.90. No cost seen. On that path this round adds two
  stores and a check a flush *(measured, on a shared box)*.
- **What making views in a batch costs**, the recheck's probe again
  (10,000 rows, the median of 7 batches, three runs of each, turn about,
  under the box's lock), 0b0c27e then here, ms a batch: 100 filters and
  100 `sum('n')` made after a write 152 to 154, 135 to 172; the same made
  before any write 147 to 160, 148 to 151; a chain of 50 filters 3,447 to
  3,791, 3,340 to 3,591; 50 filters over a map 148 to 171, 154 to 166.
  No change on these *(measured, on a shared box)*, but their rows are
  flat (`{ n }`), and the compare costs more on rows with more keys, most
  of all on rows that hold arrays. Measured in the round below, at
  0b0c27e, here and at that round's tip (which compares the same keys):
  one filter made in a batch after a write, over a map of 5,000 rows, the
  median of 21 batches, three runs of each, turn about, under the box's
  lock, ms a batch *(measured, on a shared box)*:

  | Rows | 0b0c27e | here | the round below |
  |---|---|---|---|
  | `{ n, v }` | 3.7 to 4.1 | 6.2 to 8.7 | 6.4 to 6.8 |
  | fero's probe shape, `{ name, n, tags: ['a', 'b'] }` | 4.2 to 4.7 | 9.7 to 13.0 | 9.1 to 13.1 |
  | `{ n, a }`, `a` an array of 5 numbers | 6.6 to 6.9 | 10.0 to 11.4 | 10.6 to 13.2 |
  | `{ n, a }`, `a` an array of 100 numbers | 15.7 to 16.1 | 80.0 to 97.0 | 62.2 to 79.0 |

  Why: `Reflect.ownKeys` makes a new array of every own key at each call,
  for an array a string for each index (100 for 100 numbers) and
  `length`; the compare before walked an array by its indices and read a
  plain object's keys with `Object.keys`, which V8 answers from a cache.
  It is kept, as decided: an index loop misses a change to an array's
  named field (the fault this round fixed), and JavaScript has no cheap
  way to list an array's keys that are not indices. Only a view made in a
  batch after a write pays it, once for each row of its parents at that
  batch's commit; a write, and a view made outside a batch, do not.
- **fero's suite** at 88ecdcd, run by the recheck after this round
  (fero's main, 3e3fa799, beside it): 1,182 pass, 29 fail, 5 cancelled,
  the same 34 names as at db25ec9; `test:contract` 18/18. 8 of the
  failing tests expect per-row view fault messages from a `data` that is
  on no branch of this repo. (A first run failed one name more, an example
  whose client drew nothing for 10 s on a loaded box; it passed alone
  three times and in the full rerun.)

### The recheck of the round above, fixed

A recheck of the round above found one fault that drops a commit, one
more shape of a fault that round fixed, and six notes. What to do with
each was decided before any code. Each fix ships a test that fails on the
code before it (88ecdcd), and each mistake planted in a scratch copy
turns the suite red *(checked)*. No SCHEDULE clause changed; the shipped
types did not change.

- **A row the compare cannot read dropped the commit.** The compare at
  the commit reads a row as user code would, so a value clause 11 allows
  could make it throw: a getter that throws (the round above made it read
  ones that are not enumerable or have a symbol key, and a strict-mode
  `arguments` object's `callee`), a revoked Proxy, a Proxy whose trap
  throws, a byte view over a detached buffer. The error left the settle,
  the whole commit was dropped, and a view made before the batch, with
  nothing to do with that row, was told nothing. Now a throw inside the
  compare counts as changed: an update, always legal, as past the bounds;
  the error is not kept, since no user function threw. *(The test, six
  such rows each written whole after a view was made in a batch after a
  write, fails on the code before in all six.)*
- **A view made in a batch over a view below one disposed later in it**
  dropped the commit. The round above skipped a parent disposed later in
  the batch, but not a parent whose own state comes through a node
  disposed above it: with a = `az`, `between` or `intersect` and p a
  union, an except, an `az`, a `between` or a `limit` over it, p named
  rows that were gone, the view's function threw on them, and views that
  had nothing to do with it were told nothing (36 of the recheck's 82
  shapes; without births all 82 commit). Now the commit skips a parent
  with a disposed node at it or anywhere above it through parents (a walk
  that visits each node once, only for a node made in a batch), and the
  view keeps the state it was made with. *(The test crosses four kinds of
  a with ten views p over it, made before the batch and in it, with a
  sink on an unrelated view; it fails on the code before in 36 of the 80
  cases. The recheck's probe: 82 of 82 commit.)*
- **A row whose objects are reached by many paths** (each level holding
  the next twice) cost 10,000 steps at every compare and then counted as
  changed, so it gave an update though nothing in it changed. Now, once
  one compare has taken 1,000 steps, it remembers each pair of objects
  that compared the same (by identity, so no user code runs), and a pair
  met again is the same at once; a pair still being compared, met again
  through a cycle, is walked again, as before. A row below 1,000 steps
  allocates nothing, and the bounds stay. One filter made in a batch
  after a write, over a map whose rows are 14 such levels deep, ms a
  batch: 100 rows 288 before, 32 here; 5,000 rows 15,432 before (5,000
  updates), 1,687 here (none). Flat rows and rows of fero's probe shape
  cost what they did (5,000 rows, the median of 21 batches, three runs
  each, turn about: flat 8.2 to 8.5 before, 6.5 to 8.0 here; fero's shape
  9.8 to 13.7, 11.4 to 12.4), and so does the compare alone (the
  recheck's microbenchmark, each version in a process of its own, six or
  ten processes turn about, medians in ns a call, 88ecdcd then here:
  fero's probe shape 814 to 850, 750 to 1,025; five flat numbers 445 to
  494, 411 to 451; nested objects 1,330 to 1,522, 1,285 to 1,422; an
  array of 10 objects 4,219 to 4,393, 3,992 to 4,223; an array of 100
  numbers 11,223 to 11,852, 11,426 to 11,843) *(measured, on a shared
  box)*. *(The test, a DAG row 14 levels deep unchanged, fails on the code
  before: it gave an update. A second test pins the cycle rule:
  remembering a pair when its compare starts, planted, turns it red.)*
- **A flush that ends at the cascade cap keeps its births.** *(Changed
  at the merge, 9519f1d, and bd0f234 after it, which reversed this: the
  cap drops what its dropped writes left, their queued counts and their
  births, so no birth is left at the cap; the test says that rule now.)*
  The flush
  drops the births no commit is left to take after its loop, not in its
  finally, but no test held it. The test runs an effect loop past the
  1,000-commit cap, each batch inserting a row and then making a filter
  and a sum over it (and disposing the last batch's): the next write
  tells the last filter that write only (`conform()`), and the sum reads
  125,351. Planted, the drop in the finally turns it red (the filter
  told the insert again, the sum 125,851) *(checked)*.
- **What the compare compares is written down**, in the comment above
  `sameContent` and in "No update for a row that did not change" two
  rounds above: byte views by their bytes only (a named field on a byte
  view, or its buffer and offset, is not compared: clause 11 makes
  binary values opaque leaves); getters and Proxy traps run; a throw
  counts as changed; pairs are remembered past 1,000 steps.
- **What the compare costs on rows with arrays** is recorded in the
  round above's cost paragraph: the round above's "no change" was
  measured on flat rows only; on rows that hold an array of 100 numbers
  the commit of one view made in a batch costs four to five times what
  it did at 0b0c27e, and on fero's probe shape two to three times. The
  exact compare is kept (the reason is there).
- **Two faults of `data` 4's own in the flush stay open** (on "Left
  open after the recheck", above): a write from an attach at the end of a flush waits for a later
  write, and a queued write that throws strands the rest of the queue and
  loses the errors collected before it. They sit in the same code as the
  unfinished work on what happens when a commit throws, and wait on it.
- **The seeded run of views made in batches**, 2,000 more seeds (31 to
  2,030; 178,339 views made, 95,929 with a birth, 17,541 disposes) and 600
  with bases drawn from reactive views, pass here *(checked)*.
- **Tests:** 537 before, 542 after (five new), all passing; the four type
  programs pass. The suite took 17.0 to 19.5 s in three runs here, 17.5
  to 18.5 s in three at 88ecdcd, turn about *(measured, on a shared
  box)*.
- **Perf:** the four gates pass every run, no ceiling widened; three runs
  of each, turn about, 88ecdcd then here: m1 bare 0.840 to 1.018 µs,
  0.814 to 0.925; chain 1.242 to 1.585, 1.202 to 1.542; ratio 1.329 to
  1.711, 1.427 to 1.846; m2 brush 0.166 to 0.188 ms, 0.166 to 0.217;
  batch 0.038 to 0.041, 0.035 to 0.040; m3 frame-16 best 0.482 to 0.549
  µs, 0.479 to 0.518, with versions 0.468 to 0.538, 0.413 to 0.484; m4 B1
  132.3 to 132.7 and 128.7 to 128.9 B a record, 132.3 to 132.6 and 128.7
  to 128.9; B2 below 0 both; B3 best 0.267 to 1.456, 0.712 to 1.455; B4
  best 0.704 to 0.737, 0.673 to 0.800; B5 best 0.556 to 0.633, 0.521 to
  0.644. No write path changed: this round's code runs only at the commit
  of a view made in a batch after a write *(measured, on a shared box)*.
- **fero's suite** here (fero's main, 3e3fa799, beside it): 1,182 pass,
  29 fail, 5 cancelled, the same 34 names as at 88ecdcd and db25ec9;
  `test:contract` 18/18, run on its own (`npm test` chains it after the
  first half, which is red) *(checked)*.

### Merging data 4's SCHEDULE_VERSION 5 work

The owner's unpushed branch of data 4 (tip `436d3ec`, 127 commits on
`63fea66`, the base this branch was cut from) holds data 4's
`SCHEDULE_VERSION` 5 work: a view whose function throws never touches
anything else (clause 4: each node's settle isolated; a `filter`, `map`
or compare filter leaves the row out and asks again when it changes; any
other operator that throws is stopped), a commit that unwinds leaves
nothing behind, the cycle cap fires between commits and clears the queue
(clause 5), a view whose function throws while it is built leaves
nothing attached; then the 3-argument `reduce`'s cut-off compare and the
replay oracle. It is merged here (2026-12-07), so data 5 carries
`SCHEDULE_VERSION` 5; data 5's own work changes no clause. What to do was
decided before the merge, and each decision is its own commit after it:

- **The page first** (21555b7): BACKING.md B2 and section 4 say
  SCHEDULE 5's rule for a throw over a backed source before any code.
- **The merge** (9519f1d), resolved by text alone: `site/` is this
  branch's; `kernel/runtime.ts` kept both ways a commit unwinds and the
  births inside the owner's per-node try; `api/index.ts` both clean-ups
  for a view call that throws; `ops/misc.ts` both sides' changes, with
  one conflict, where both added fields at one place in
  `ReduceIncrementalNode` (this branch's `text`, the owner's `noted`,
  `wait`, `plain`, `inline`, `road` and `stay`), all kept *(corrected
  after the merge's review: this said the changes did not overlap)*; the
  log both. 636 of 642 tests passed: the six were
  data 5 tests written against SCHEDULE 4 *(checked)*.
- **One way a commit unwinds** (8326db0). `flush()` catches the unwind
  and `dropCommit()` clears it, as data 5 did: the queue drains in order,
  every error is kept and thrown at the flush's end, a take's commit
  tells its backed source (closeBatch's on-drop), the births it held go
  with it. The owner's `try`/`finally` in `commitOnce` and `abandon()`
  go: `dropCommit()` covers all `abandon()` did, and ran after it, on an
  agenda `abandon()` had already emptied. One thing `abandon()` did
  differently: it dropped the rows a filter or map had left out before
  the unwind; they stay out, so `dropCommit()` names them with the other
  errors now. Since SCHEDULE 5 only `data`'s own commit work unwinds a
  commit (a source's settle, a node's ingest), so the five data 5 tests
  that made an unwind with a throwing map say SCHEDULE 5's rule for the
  map, then make their unwind with a child whose ingest throws, as the
  owner's own test does, keeping their first expectations: the three
  kernel tests of a settle that throws, and seam's two B2 tests (one
  renamed "a take's commit that unwinds breaks the source").
- **Both reduce forms over a backed source** (e159d26), no code: C2 runs
  both against the plain source's reads, the 3-argument one folding the
  frozen backed rows into an object and refusing any change of an equal
  fold; C6 counts the 3-argument one among the whole-row listeners. The
  numbered text-order test's `distinct` check relied on every object
  projecting to one bucket; the owner's `distinct` buckets an object by
  its structure, so the check projects a value every row shares (a
  symbol key, no part of the structure, carries the row) and still asks
  which row shows: the smallest text key's.
- **One clean-up for a view call that throws** (6ff129e): `makeAll()`.
  The owner's `Runtime.disposeSince()` let a node's own `dispose()`
  throw: a reactive sort whose comparator throws as it is made threw in
  its constructor before it held its param source, so its `dispose()`
  threw a TypeError, which replaced the comparator's error (on the
  owner's branch alone too) *(checked)*. `makeAll()` was already the
  mirror's, sees every node the call made on any runtime, and walks only
  those.
- **Clause 4 over data 5's nodes** (6f4ea08). A view made in a batch
  takes its parents' change since at the commit (rebirth) inside the
  per-node `try` now, so a throw there stops that view and the commit
  completes; it unwound the commit before. The error for rows left out
  names each such view and the rows it left out: the first three by text
  key, in text order over a backed source, and how many more; it named
  row numbers *(corrected after the merge's review: this said it names
  them all)*. Over a backed source a view's throw breaks nothing: the
  take commits and `end()` throws clause 4's AggregateError. C3 adds a
  filter that throws on a backed row (left out, asked again by its next
  notice or read-again item, back once the function stops throwing) and
  a sort that throws (stopped, the source usable, listening down to the
  sum's fields at once).
- **The cycle cap and births** (bd0f234). The cap cleared the queue but
  left each dropped write's count on its source (`SourceNode.queued`),
  so every view made in a batch over that source from then on kept a
  birth with no write to take, and a view made in the last batch before
  the cap kept one for a write the cap dropped. `dropQueue()` takes the
  counts off and drops the births. The data 5 test of births at the cap
  says SCHEDULE 5's rule now (no birth is left; the views match the same
  chain made after the batch on a twin runtime), every check it had
  kept.
- **Tests:** 542 on this branch before the merge, 432 on the owner's
  branch, 642 at the merge (636 passing), then 643, 643, 644, 651 and
  652, all passing from the second reconciliation on; the four type
  programs clean at every commit *(checked)*. Each reconciliation's
  checks go red on a mistake planted in a scratch copy *(checked)*.
- **Perf:** the four gates pass every run, no ceiling widened; three
  runs of each, turn about, 64518fc then bd0f234, then five more of m1
  and m2: m1 bare median 0.865 µs (0.553 to 1.341) against 0.889 (0.829
  to 1.121), chain 1.363 (1.241 to 1.928) against 1.280 (1.234 to
  1.960), ratio 1.712 against 1.562; m2 brush 0.188 ms against 0.173,
  batch 0.050 against 0.037; m3 frame-16 best 0.498 to 0.735 µs against
  0.474 to 0.589, with versions 0.483 to 0.811 against 0.479 to 0.742;
  m4 B1 132.3 to 132.5 and 128.8 to 128.9 B a record against 132.6 and
  128.8 to 128.9, B2 below 0 both. The settle isolated per node costs
  nothing these runs can see *(measured, on a shared box)*.
- **fero's suite** (fero's main, 3e3fa799, beside bd0f234): 1,190 pass,
  21 fail, 5 cancelled. The eight that expected SCHEDULE 5's per-row
  fault messages pass now, and no other name changed from 64518fc;
  `test:contract` 18/18, run on its own *(checked)*.

Left open by the merge (none of it changed here):

- **The two stranded-write faults** (above) are the same on 64518fc, on
  the owner's branch and here *(checked)*: an attach's write at the end
  of a flush waits for a later write, and a queued write that throws
  strands the rest of the queue and loses the errors before it. *(Both
  fixed after the merge's review, 1960271, below.)*
- **The cap's own throw** loses the errors collected earlier in its
  flush (an effect's), and an attach asked for in a write-free queued
  batch just before the cap waits for a later write; the same on the
  owner's branch *(checked)*. *(The lost errors fixed after the merge's
  review, e3b0205, below; the attach runs before the cap throws since
  820a7bc, below.)*
- **A getter or Proxy trap on a plain source's row** that throws while
  the source settles (a row written more than once in a batch, clause 8)
  is no view's function, so it still unwinds the commit, and a take's
  with it when that source was written inside the take (BACKING.md B2)
  *(checked)*. *(Fixed after the merge's review, 91da11a, below: such a
  throw counts as changed.)*
- **`sameContent` and the owner's `deepEq` stay apart.** What `deepEq`
  learned that `sameContent` does not do: a Map, a Set, a Date or a
  boxed value compared by content (`sameContent`: `Object.is`, so an
  equal one is an update), a cycle compared as a graph (`sameContent`:
  counted as changed), and a long string counted in the budget by its
  length (`sameContent` counts arrays and objects only, so a row of many
  long strings compares them all). `deepEq` compares structured clones;
  `sameContent` reads rows as user code does and also compares key
  order, symbol keys and keys that are not enumerable. Each answers
  "changed" when unsure, which is legal for both.
- `makeAll()`'s fallback to the base `dispose()` is held by no test:
  every operator's `dispose()` calls the base one first, so the one test
  that reaches it (a reactive sort whose comparator throws as it is made,
  whose own `dispose()` then throws) passes without it *(corrected after
  the merge's review: this said no test reaches it; since 9910079, below,
  a test holds it)*.
### The review of the merge, fixed

Two reviews read the merge: one for its answers, one for its fit with
the pages and with fero. What they found is fixed here (2026-12-07), each
in its own commit, no clause changed, the shipped types in lockstep. Each
fix's test fails on fbfc1df's code, the merge's last docs commit
*(checked, in a scratch copy)*.

- **A backing's fault is the backing's** (ce34ebe). Since the merge a
  view's throw is isolated (clause 4), and a backing's fault met inside
  a view's function as it read the source (bytes that are not a value; a
  `pass()`, `read()` or `find()` that throws as the take's commit
  settles) was taken for the function's throw: the row was left out, or
  the view stopped, and the take committed without it. Met as a sink was
  told, it did not break the source even before the merge. Now every
  backing call and every decode a backed source makes, wherever it is
  made, is the backing's promise: a throw or a refusal breaks the source,
  naming it, and is thrown on (its error is marked, so no view takes it
  for its own throw); met as a take's commit settles, it unwinds that
  commit, so no sink is told part of the take, and the flush's error
  names the break once. Tests: bad bytes under a filter with a sink,
  under `sum` alone and under a sink alone; `pass()`, `read()` and
  `find()` throwing inside the take's commit; each checks the source is
  broken, the fault named by a later read and take, a plain source still
  committing, and no sink told any of the take. The error for rows a
  view left out, when the backing fails to give one of their keys as it
  names them, says the source broke there (7dd0c69).
- **The cascade cap keeps the errors before it** (e3b0205; its shape
  changed at the next commit, below). Its error is thrown alone, never
  inside an AggregateError, since fero's main tells a cut write loop by
  that shape; the errors collected earlier in its flush ride on it as its
  `cause`, one AggregateError of them (e3b0205 first threw them all in
  one AggregateError, which cost fero's main one test). With none, it
  has no `cause`, as before. Its message says what it counts:
  "exceeded 1000 commits and queued writes, counted together — cycle?";
  it fires where it did. Test: a stopped sort and a left-out row before
  the cap, both kept.
- **Clause 8's read of a row written twice** (91da11a). A getter or a
  Proxy trap that throws as a plain source compares a row written more
  than once in a batch counts as a change, as `sameContent` does; it
  unwound the commit, and a take's with it. Tests: on a plain source, and
  inside a take (the backed source does not break).
- **A source a dropped commit had not settled** (80d5d28). When a
  commit unwinds while the sources settle, a source not yet settled
  keeps its changes and commits next, in the same flush, and the views
  made in the batch keep their births for that commit. Dropping the
  pending changes instead would lose writes that the views and sinks
  made before the batch never saw. Before, that source left the dirty
  list with its change still pending and the births were dropped, so the
  next commit gave a view made in the batch the batch again. Test: a
  second dirty source behind one whose commit unwinds (through a
  test-only node whose ingest throws); the next commit's batches pass
  `conform()` and equal the same views made after it on a twin runtime.
  The two plants that leave the births in place turn it red.
- **Pins** (e7576e2): `dropCommit()`'s reset of a source's dirty flag,
  and the backed source's check that a dropped commit is its take's
  (`commitDropped`'s seq), each red when planted out.
- **A write-free batch's deferred attaches** (303db50) each run
  isolated (clause 4); the first that threw stopped the rest, whose
  handles looked live and never attached.
- **No queued write is stranded** (1960271). A write queued by an attach
  that runs at the end of a flush runs in that flush (the end of the
  flush runs again while writes wait); a queued write that throws is
  kept as a commit's throw is, the rest of the queue drains in order, and
  every error is thrown at the end (alone, as it was thrown; with
  others, the AggregateError counts the queued writes that threw). Three
  tests.
- **Code no test needed, and code no test held** (7a0195f, 9910079).
  Three lines go, each unreachable or redundant and explained in its
  commit: `dropCommit()`'s reset of `settledSeq`, `rowThrew()`'s throw
  outside a flush, and the born loop's skip of a node with no birth.
  Four lines gain tests that go red without them: `makeAll()`'s
  fallback to the base `dispose()` (a test-only subclass whose
  `dispose()` throws first), `makeAll()`'s handing of nodes to an outer
  call, a stopped view's inputs cleared, and a disposed view's birth
  cleared. The comment on the runtime's `dropped` no longer says a
  backed source reads it.
- **Pages.** BACKING.md B2 and sections 3, 4 and 10 say the above; B2,
  STATUS and CLAUDE.md say the error names the first three rows a view
  left out and how many more; STATUS cites the merge's commits by their
  hashes on this branch and notes each sentence the merge made untrue;
  the shipped `Teller` comment lists every way a backed source breaks
  (fc5988a); README names the other data 4 changes merged in, each
  checked against data 4's main; the landing page carries the owner's
  clause-4 line again and says `SCHEDULE_VERSION` 5.
- **Tests:** 652 at fbfc1df, then 654, 657, 659, 662, 663, 664, 667, 668,
  668, 672 and 672, all passing; the four type programs clean at every
  commit *(checked)*.
- **Perf:** the four gates pass every run, no ceiling widened; three
  runs of each, turn about, fbfc1df then fc5988a (this round's code),
  then five more of m1: over the eight m1 runs, bare median 0.805 µs
  (0.576 to 1.004) against 0.755 (0.532 to 0.979), chain 1.160 (1.101 to
  1.665) against 1.127 (1.091 to 1.629), ratio 1.768 (1.273 to 2.139)
  against 1.511 (1.401 to 2.216); m2 brush 0.161 to 0.209 ms against
  0.151 to 0.177, batch 0.034 to 0.063 against 0.035 to 0.055; m3
  frame-16 best 0.393 to 0.489 µs against 0.379 to 0.458, with versions
  0.404 to 0.462 against 0.397 to 0.499; m4 B1 132.6 to 132.7 and 128.7
  to 128.9 B a record against 132.7 to 132.8 and 128.7 to 128.9, B2
  below 0 both *(measured, on a shared box)*.
- **fero's suite** (fero's main, 3e3fa799, beside fc5988a): 1,189 pass,
  22 fail, 5 cancelled; `test:contract` 18/18, run on its own
  *(checked)*. The failing names are fbfc1df's 26 and one more, "a
  served view that data stops inside a write loop still fails its live
  sub", which the cap's change makes: fero's `sayFault` looks for the
  cap's error thrown alone, never inside data's AggregateError (its
  comments say data drops the errors it collected), so its "data cut a
  write loop" line is not printed; the sub still fails, as the test
  asks. So the cap's error is thrown alone again, the earlier errors as
  its `cause` (above), and that test passes: against 70bf778 fero's
  suite gives 1,190 pass, 21 fail, 5 cancelled, the same 26 names as at
  the merge, each bound to this box (IPv6, Node's assert, child
  processes, seeded leave sweeps) *(checked)*.

Left open after this round:

- **An attach asked for in a write-free queued batch just before the
  cap** waits for a later write, as on data 4. *(Fixed in 820a7bc,
  below.)*
- **`sameContent` and the owner's `deepEq` stay apart** (above).

### What landed: rowOf, one row by key with no handle kept (fero's client)

fero's client (its DESIGN 7.2 item 17) keeps one `$({})` source per
resource and reads rows by key, by reference, many times: on every delta
and every `get()`. The public read, `d.get(key)[value]`, makes a child
handle for the key and keeps it in the handle's child cache for the
source's life, so a long-lived client that reads many keys grows without
bound. So the client read `d[node].get(key)`, which is DataNode's devtools
seam and not in data's consumer types: a release could change it and
nothing would say so.

- **`rowOf(target, key)`** (d964def), from the main entry beside
  `versionOf`, gives the row `target.get(key)[value]` gives at that
  moment, or `undefined` when there is no such row. It keeps no handle,
  makes no node, subscribes nothing and changes no listening. A free
  function, not a handle method: a method's name would be reserved, and a
  row keyed by it could no longer be read by property sugar.
- **Each target.** A plain source: one store probe, by reference; the key
  as `get()` takes it (text on an object-born source, a number read as its
  text; a minted int key as a number or its digits on an array-born one),
  read off `ordered`, so a read never makes an array-born source's order
  real. A backed source: one `find()` and a new frozen value, by text key;
  a broken one throws, naming the fault. A view: what `get(key)[value]`
  gives; one with no arrival order is checked by `readable()` first (a
  broken source, or a disposed view or ancestor, throws), and one over a
  backed source takes its text key to a row number (one `numOf()`), never a
  row number given as the key. Inside a batch a view reads the snapshot
  `get(key)[value]` reads; outside one, a view with per-key reads of its
  own (`hasRow`, `rowAt`: a filter, a map, the ordered, between and bucket
  views, the set operators, a mirror) through them, which give the same
  rows without copying a materialized view, and one with none (distinct,
  keys, values, tap) from one snapshot, as `get(key)[value]` reads it
  *(changed in the round after, below: those four were read through
  DataNode's fallbacks, up to three snapshots a read)*. A raw node reads
  the same. A scalar, a child handle, and anything that is
  not a handle or a node throw, naming what to pass. No other path changed
  *(checked: the diff adds code only)*.
- **Types.** `rowOf` in `types/public.d.ts`, its twin in
  `types/surface.ts`: over a `$()` handle the key is typed as its `get()`
  takes it and the result is the member type or `undefined`; over a view or
  a backed handle any key, and the row type or `undefined`; over a raw node
  its row type or `undefined`; since the round after, an `any` target
  (`handleFor()`'s result) gives `any`, as `get(key)[value]` does there.
  `check.public.ts` has the positives and negatives that bite (the result
  used without its `undefined`, on a `$()` source and, since the round
  after, on a view, a backed source and a raw node; a key of
  the wrong kind on an array-born and an object-born source, a key a fixed
  shape lacks, a scalar, a child handle, a plain object, and a row type
  taken for another, which catches an `any`); `check.ts` and
  `check.negative.ts` the same over the twin. `RowNumber` stays out (C5).
- **Tests:** 680, up 8 *(counted)*, in `api/api.test.ts`: identity with
  `get(k)[value]` on a plain source and through a raw node; ten thousand
  reads of distinct keys make no handle and write to no Map (the child
  cache is a Map), while `get(k)` makes and keeps one a key under the same
  counter; no node made, nothing subscribed; a missing key and a removed row
  give `undefined`, inside a batch too; keys as `get()` takes them,
  minted ones included, and no order made real; nineteen collection views
  (filter, map, gt, between, az, za with a window, top, limit, reverse,
  union, intersect, except, group, length(fn), distinct, keys, values,
  tap, mirror), made before a batch with fixed arguments, against
  `get(k)[value]`, outside a batch, inside one after writes and after it
  (no reactive form, no filter with a dependency, no mirror moved, no
  view made in a batch, no disposed plain view, and no read inside a
  take, an effect or a commit hook: the round after adds a seeded run
  with each, below); a backed source and a filter over it (text keys, frozen values,
  one `find()` or one `numOf()` a read, counted on the reference backing,
  no listening changed, a row number refused as a key); a broken backed
  source and a view of it throw naming the fault and ask the backing
  nothing, and a disposed view of one throws as `get(k)[value]` does; the
  refusals. Seven plants each turn a test red (a read through a handle, no
  digit key, no `readable()`, a row number as a view's key, the order made
  real, no number fallback on a view, a backed key not made text); an
  eighth, the batch branch dropped from the view read, changes no answer,
  only what a read inside a batch costs *(checked)*.
- **What it costs** (a probe, not in the repo: one process, the three
  reads turn about, 21 rounds at 10^5 keys and 101 at 10^3, five passes
  over every key a round, a twin of `d[node].get(k)` in a function of its
  own as the noise floor; three processes of each; d964def, Node 22.23, a
  4-core VM, under the box's perf lock). Medians, ns a read:

  | source | keys | `d[node].get(k)` | `rowOf(d, k)` | twin | `d.get(k)[value]` |
  |---|---|---|---|---|---|
  | object-born | 10^5 | 132.0, 145.3, 134.3 | 129.8, 126.7, 124.1 | 147.3, 148.5, 140.9 | 610.8, 596.8, 581.5 |
  | object-born | 10^3 | 106.0, 65.2, 64.2 | 112.3, 65.0, 65.3 | 105.8, 64.6, 65.7 | 305.6, 171.5, 168.2 |
  | array-born | 10^5 | 52.8, 50.3, 53.7 | 56.4, 51.8, 56.0 | 54.5, 47.5, 53.1 | 465.1, 444.5, 446.3 |
  | array-born | 10^3 | 39.8, 42.4, 42.3 | 42.1, 46.1, 45.4 | 39.9, 41.3, 40.9 | 142.6, 144.1, 143.0 |

  On an object-born source, the client's shape, `rowOf` costs what
  `d[node].get(k)` costs within noise: at 10^5 keys less in all three runs
  (−2.2 to −18.6 ns, where the twin differs by +3.2 to +15.3), at 10^3
  keys −0.2 to +6.3 (the twin −0.6 to +1.5). On an array-born source it
  costs 1.5 to 3.7 ns more (3 to 9 %) in every run, a little past the
  twin's −2.8 to +1.7: the fixed cost of its checks (a root handle, a
  plain source, the key's form), which `d[node].get(k)` skips and which
  shows on the cheaper read; `d[node].get('1')` misses a minted key that
  `get('1')` and `rowOf` find. A plain source's handle is told from a
  backed one by its kind and domain, two field reads: `instanceof` there
  cost about 1 to 2 ns more a read in a side probe. `d.get(k)[value]` costs
  2.6 to 8.6 times `rowOf` with its handle already made; the first read of
  a key makes the handle (1,053 to 2,208 ns) and keeps it: 381 to 398 B a
  key on an object-born source, 413 to 439 on an array-born one (38.1 and
  41.3 MB for 10^5 keys) *(measured)*.
- **Perf** (once, at the end, d964def): the four gates pass, no ceiling
  widened: m1 bare 0.935 µs, chain 1.597, ratio 1.750; m2 brush 0.164 ms,
  batch 0.040; m3 frame-16 best 0.469 µs a record, with versions 0.518; m4
  B1 132.7 and 128.9 B a record, B2 −1.25 *(measured)*. `pack:check`: 44
  files, 37 of them `dist` modules, as before *(checked)*. fero's suite was
  not run: no checkout of fero v4 was at hand. rowOf adds an export and
  changes no path fero reads.

Left open after this round:

- **`d.get(key)` keeps a child handle per key for the source's life**
  (data 4's own; not changed here): a long-lived reader of many keys
  through `get()` grows, by the bytes above. `rowOf` is the read that keeps
  nothing; D2 (below: the handle becomes the lens, no child handle kept
  for the parent's life) is where `get()` itself changes.

### The recheck of the merge's fixes, and rowOf's review, fixed

A recheck of the round above, and a review of rowOf, found what is fixed
here (2026-12-07), each in its own commit, no clause changed, the shipped
types in lockstep. Each fix's test fails on 77dbbc7's code, rowOf's docs
commit, or for rowOf's snapshot read on the commit before it *(checked, in
a scratch copy)*.

- **A backed source's fault never unwinds a commit** (5a935cc). The round
  above rethrew a backing's fault wherever a commit met it, and the commit
  unwound, whatever commit it was. So a filter over a plain source whose
  function read a backed source lost the plain write for the source's own
  sinks and for every view after it, for good, while the views before it
  kept it (a half-applied graph, against clause 4); a plain source written
  inside a take lost its write the same way; and a fault met only as the
  sinks were told (a translator makes rows as it hands them out) did not
  stop the commit: sinks on the source's `length()` and `keys()` were told
  the take, and two translators named the fault twice. Now the source
  breaks at once, as before, and in that commit no node whose rows come
  from it is settled further and no effect of it or of such a node runs
  (each numbered node's batch is made before any effect runs, so a fault
  met there comes first); a view of it that settled in that commit may
  hold part of the change, so it is marked (`spoiledBy`) and every read of
  it, and every view or sink made on it, throws, naming the fault; a view
  of another source whose function met the fault is treated by clause 4 as
  for any throw (a filter, map or compare filter leaves the row out, any
  other view is stopped), its error the fault itself; everything else
  settles and every other sink is told. The flush names the fault once
  (its errors kept once each, by identity; a source gives back its first
  fault; a change record whose make failed keeps it) and counts the
  backed sources that broke. A read inside an open batch is not a commit:
  a filter or map read there that meets the fault throws it, as before.
  Tests: refused bytes in a take's commit over eleven shapes (a filter, a
  map, a group, `sum`, `length()`, `keys()`, taps with records, a
  `length()` sink ahead of a tap's translator, a view left waiting), each
  with a plain source written in the take and told; `pass()`, `read()` and
  `find()` throwing in a take's commit; the fault met in a plain source's
  commit outside any take (sinks and sibling views told, filters leave the
  row out, a reduce stopped, a view of the backed source that did not
  settle keeps its last state), and in a dependency's commit. BACKING.md B2
  and section 4, and the shipped `Teller` comment, say this rule.
- **Pins** (765a6eb). Six earlier fixes could each be turned off with the
  suite green; each now has a test that goes red without it: a row read by
  number as a take's commit settles whose `read()` throws (a row coming
  into a `limit` window), `versionOf()` with a `find()` that throws,
  `first()` and `last()` with a `pass()` that throws, bytes the decoder
  refuses on a read by key, a map over a plain source read in a batch
  meeting the fault, and a view made in a batch over a source that settled
  before the commit unwound keeping its birth for the next. The first
  words of two fault messages a consumer's printer reads are pinned too.
- **A node made in a batch and disposed before its commit is not settled**
  (4c80b46). The round above removed that check as dead: data's own views
  give nothing with no inputs. But `DataNode` is exported, and a node class
  made outside data need not. Test: a node class that counts its settles.
- **The shared-birth reset** in a dropped commit stays as a guard, its
  comment now saying when it can matter (515bb1b).
- **`batch(fn)` keeps fn's own throw** (295e679). When fn threw and closing
  the batch threw too (its commit, an attach, the cascade cap), the close's
  error took the place of fn's. Now both come in one AggregateError, fn's
  first, neither flattened (a cap's error stays whole, its `cause` with
  it); when only one throws, it is thrown as before. Test.
- **`versionOf()` refuses a child handle** (c0e2a7c).
  `versionOf(d.get('a'), 'x')` answered for the source's row `x` (a
  child's node is its source's). Now it throws, naming `versionOf(d,
  'a')`, as `rowOf` refuses a child. Test.
- **`rowOf` on an `any` target is typed `any`** (1b65979), as
  `get(key)[value]` is there; it was typed `undefined`, which narrowed to
  `never`. A leading form only `any` matches, on the twin too; positives
  over `handleFor()`'s result.
- **Negatives for `rowOf`'s other forms** (0befaa3): a view's, a backed
  source's and a raw node's row used without `undefined`, and a raw node's
  row taken for another type, with their twins. Six changes to the shipped
  forms that left the gate clean now fail it *(checked: 25 type plants, all
  red)*.
- **`rowOf` with a Symbol or a BigInt key** (f25076a) answers as `get()`
  does. On an array-born source the key's form was checked with `>>> 0`
  first, which threw a bare TypeError. Test.
- **Three of `rowOf`'s checks pinned, and a seeded run** (2d1d129). A raw
  array-born node is read as a source (as a view, `''`, `' 1'`, `'1e0'`,
  `'0x1'` and `'-0'` gave rows 0 or 1); a view's number key is made text (7
  on an object-born view holding `'7'`, 1 on a view of a backed source
  holding `'1'`); an array-born source probes only a whole number as its
  key (`-1`, `1.5` and `NaN` read the rows `set()` stored under their
  text). Each was off with the suite green; each is red now when planted
  out. And [conformance/rowof.test.ts](conformance/rowof.test.ts) runs
  `rowOf` against `get(k)[value]`, seeded, where the hand tests do not
  reach: reactive views (a threshold, a window, bounds), a filter with a
  dependency, mirrors moved inside and outside a batch, views made inside
  a batch or a take, disposed views, and reads inside an open batch, an
  effect, a commit hook and a take, over an array-born and an object-born
  source and a backed source told in each way the reference backing
  allows, until the source breaks: about 85,000 reads in about a second,
  each the same object where `get(k)[value]` gives the same object twice,
  equal otherwise, or the same message thrown.
- **`rowOf` on distinct, keys, values and tap** (8d8744c). These four keep
  no per-key read of their own (DataNode's fallbacks copy a snapshot each
  call), and `rowOf` read them through `rowAt`, `hasRow` and `rowAt` of
  the key as a number: three snapshots a read where `get(k)[value]` copies
  one. Now one, as `get(k)[value]` reads. Over 10,000 rows, `rowOf`
  against `get(k)[value]` went from 3.11 to 3.37 times to 0.91 to 1.04 on
  values, tap and keys over an array-born source, and from 1.20 to 1.46
  to 0.96 to 1.02 on distinct over either kind (values, tap and keys over
  an object-born source: 0.92 to 1.04, before and after; two runs each,
  turn about, under the box's perf lock) *(measured)*. The comments at `viewRow` and at `DataNode.rowAt`, which
  said every view's per-key reads copy nothing, now say which views have
  them. Test: the snapshots a read copies, counted.
- **`rowOf`'s cost on an array-born source: not met at 10^3 keys.** The
  bar is `rowOf` within noise of `d[node].get(k)`. One try to close the
  gap (a whole-number key on an array-born source's handle probed first,
  before the kind, domain and key-form checks) was measured beside the
  code as it is, in the rowOf round's way (one process a shape, the
  reads turn about, 21 rounds at 10^5 keys and 101 at 10^3, five passes
  a round, a twin of `d[node].get(k)` as the noise floor; three processes
  a shape; Node 22.23, a 4-core VM, under the box's perf lock). Medians,
  ns a read, at 8d8744c:

  | source | keys | `d[node].get(k)` | `rowOf(d, k)` | the try | twin | `d.get(k)[value]` |
  |---|---|---|---|---|---|---|
  | object-born | 10^5 | 137.3, 136.7, 135.9 | 138.8, 126.3, 133.7 | 132.5, 128.5, 130.6 | 156.8, 149.9, 152.0 | 598.4, 596.9, 620.7 |
  | object-born | 10^3 | 67.2, 61.6, 62.6 | 69.9, 65.6, 65.9 | 73.5, 63.0, 65.5 | 66.7, 63.6, 62.7 | 173.0, 156.6, 165.4 |
  | array-born | 10^5 | 47.7, 50.7, 47.7 | 48.7, 50.7, 49.3 | 47.3, 48.9, 48.4 | 47.7, 52.1, 49.6 | 408.4, 401.3, 431.1 |
  | array-born | 10^3 | 40.8, 41.2, 58.2 | 45.8, 44.1, 68.9 | 43.8, 43.0, 67.2 | 42.8, 41.5, 66.7 | 136.1, 132.1, 222.5 |

  On an array-born source at 10^5 keys `rowOf` is within noise (+0.0 to
  +1.6 ns, the twin +0.0 to +1.9): met there. At 10^3 keys it costs +2.9
  to +10.7 ns, 2.2 to 3.0 ns past the twin in every run: **not met**. The
  try narrows that to 0.5 to 1.5 ns past the twin but does not close it:
  it is 0.9 to 2.0 ns faster than the code on an array-born source, about
  the noise floor's size, and −6.3 to +3.6 ns on an object-born one, so it
  is not taken (a second key path past `SourceNode.get` for that). The
  reason: `rowOf`'s fixed checks (the handle's state and a root path, a
  plain source by its kind and domain, the key's form) cost about 2 to 3
  ns a read, which shows where a read is a cache-warm probe of 40 to 70
  ns; at 10^5 keys the
  probe's cache misses hide it. `d[node].get(k)` skips those checks, and
  so misses a minted key given as text (`d[node].get('1')`). In these
  runs an object-born source at 10^3 keys was 2.0 to 3.2 ns past the twin
  too (the rowOf round measured it within noise), so at 10^3 keys the bar
  is not met on either kind of source here; at 10^5, the client's size,
  `rowOf` on an object-born source is faster than `d[node].get(k)` in two
  runs of three *(measured)*.
- **Pages.** CLAUDE.md's api, kernel, seam and conformance rows, the
  error shapes fero reads, and the throwing-operator gotcha (the cap's
  error thrown alone, the earlier errors as its `cause`; a backed source's
  fault never unwinds a commit) say the above. BACKING.md B2 and section 4
  say the new rule for a backing's fault. README's compatibility sentence
  names a write-free batch whose attach fails (an AggregateError), a write
  queued by an end-of-flush attach (it runs in that flush) and `batch(fn)`
  with both throws, and shows `rowOf` beside the plain `versionOf`
  example. The shipped `rowOf` comment says what a read over a view of a
  backed source costs, as measured: a filter or a union, one `numOf()` and
  the row the view holds; `az`, `numOf()` and one `read()`; values and
  tap, `numOf()` and a whole `pass()`; and that a raw node is one typed
  `DataNode<T>` (`mount().source`, `fromAsync().source`). STATUS's log
  line for the merge's review says fero's one failing test passes against
  70bf778.
- **Tests:** 680 at 77dbbc7, then 681, 684, 685, 685, 686, 687, 687, 687,
  688, 691 and 692, all passing; the four type programs clean at every
  commit *(checked)*. Plants, one at a time over the whole suite: of the
  round's own (the six pins, two message prefixes, twenty for the fault
  rule, one each for the born check, `batch(fn)` and `versionOf`), 30 of
  31 red; the one green is the change record's cache of a failed make,
  which only saves a second decode: the source gives back its first fault
  for any later one, so the fault is still named once. Of 24 on `rowOf`,
  18 red; the six green change only what a read costs (no fast path, no
  domain check on it, every key through the slow key path, the batch
  branch gone) or only a view holding both `'1'` and `1` (no `hasRow`, the
  number tried first) *(checked)*.
- **Perf:** the four gates pass every run, no ceiling widened; three runs
  of each, turn about, 77dbbc7 then 8d8744c (this round's code), then
  three more of m1 and m3: m1 bare 0.578 to 0.936 µs against 0.608 to
  1.115, ratio 1.456 to 2.211 against 1.452 to 2.231 (medians 1.99 and
  1.70); m2 brush 0.164 to 0.243 ms against 0.160 to 0.218, batch 0.033 to
  0.057 against 0.034 to 0.040; m3 frame-16 best 0.363 to 0.481 µs against
  0.391 to 0.689 (medians 0.464 and 0.465), with versions 0.373 to 0.515
  against 0.438 to 0.726; m4 B1 132.7 to 132.8 and 128.7 to 128.9 B a
  record against 132.8 to 133.0 and 128.7 to 128.9, B2 below 0 both
  *(measured, on a shared box)*.
- **fero's suite** (fero's main, 3e3fa799, beside 8d8744c): 1,190 pass,
  21 fail, 5 cancelled; `test:contract` 18/18, run on its own. The 26
  names that fail or are cancelled are the same 26 as at 70bf778, each
  bound to this box (IPv6, Node's assert, child processes, seeded leave
  sweeps) *(checked)*. For fero's client: a delta's key is a `RowKey`
  (text or a number), so reading a `$({})` source's row by it, with
  `rowOf` as with `get()`, takes `String(key)` to type-check.

Left open after this round:

- **A row keyed `__proto__` becomes a group bucket's prototype** (data 4's
  own; not changed here). `group` and `length(fn)`'s buckets are built by
  assigning into a `{}` (ops/bucket.ts, `build` and `buildFresh`), so a row
  keyed `__proto__` sets the bucket's prototype instead of an own key:
  `Object.keys()` leaves it out. `rowOf` and `get(k)[value]` agree on it.
  *(Fixed in a780a2f and 624117b, below, with every other object data
  builds from keys and a field of that name written by path.)*
- **`rowOf` at 10^3 keys** costs 2 to 3 ns a read past the noise floor of
  `d[node].get(k)` (above).
- **For fero, not data:** fero main's write-loop printer (its api/index.ts
  `sayFault`) still says the errors before the cap were dropped (they ride
  on the cap's error as its `cause` since 70bf778, and could be printed),
  and says "after N commits" where data counts commits and queued writes
  together. `DATA_LOOP` still matches data's message.

### data 4's faults left open, fixed

The faults of `data` 4 that the lists above left open are fixed here
(2026-12-07), each in its own commit, no clause changed *(the round below
found that the cut-off changed what clauses 2b, 4 and 7 promise, and
moved the contract to `SCHEDULE_VERSION` 6)*, no public name or type
changed. What to do with each was decided before any code. Each
fix's test fails on 46610e4's code, and each fix's parts, put back one
at a time, turn a test red *(checked, in a scratch copy)*.

- **A mirror over a mirror turns ordered or unordered with it**
  (5a26d6e). A mirror whose order is another mirror's (a mirror of it, or
  of a tap of it) applied the inner mirror's order deltas and nothing
  more. When the inner mirror moved from an ordered view to an unordered
  one, the removes of every key left the outer mirror an empty order, not
  none: it read `[]` and hid every row added later. Moved the other way
  between two views with no rows, no batch went out, so the outer mirror
  stayed unordered. No delta says that an order went away, so the outer
  mirror now reads it from its parent after each batch it forwards; turned
  unordered, its rows take the parent's order of arrival, as a mirror made
  then holds them; and a mirror moved between two views with no rows turns
  the mirrors whose order is its own itself, since no batch reaches them.
  A mirror made inside a batch over such a mirror turns at the commit too,
  when the move gives it no change since it was made (1b2e8d5, found by
  the seeded run below). Tests: every direction of move (ordered to
  unordered, unordered to ordered, ordered to ordered, and both ways
  between views with no rows), in a batch and not, over a plain source and
  a backed one, the outer mirror over the inner one and over a tap of it,
  against a mirror made after the move and after later writes, with
  `conform()` on the outer mirror from before the move; and the mirror
  made in a batch.
- **A view whose rows come from a disposed node is cut off** (58c55b0;
  3f1cd7c for the views that hold no rows of their own). When a node was
  disposed (by its owner, by a scope's end, or by `data`, which stops a
  view that throws, clause 4), a view below it stayed a child of its other
  parents: a filter's dependency, the hidden source of a reactive argument
  or of between's bounds. At their next change it ran again over the
  disposed node's stale state and called the user's function with rows
  that were gone (a filter below a sort `data` stopped called its function
  on a row with no value), and a read of it inside a batch ran its
  functions again over the disposed node's parents. Now a dispose cuts off
  every view whose rows come from the node, directly or through views of
  it (the reach that cuts off a broken backed source's views): the view
  leaves every parent's children (a backed source is told its listener
  left, so it listens only for the views left), its births and its
  reactive arguments' subscriptions go, and it keeps its last state: every
  read gives that state, in an open batch too, it is told nothing more and
  none of its functions is called again. A view made later over such a
  view is cut off as it is made; one cut off while a commit is in flight
  (below a view `data` stopped) is not settled in that commit. Some views
  hold no rows of their own and read each from their parent when read
  (between, the orders, the set operators, tap, values): cut off, such a
  view went on reading its parent, so a set operator whose other operand
  was live changed with it, and a view below a disposed order read the
  order's live parent (a row the source removed read as `undefined` while
  the order's keys still named it). Such a view now keeps a copy of the
  rows it had at its last commit, or was made with inside the open batch,
  when a parent it reads can still change; a disposed one of these kinds
  keeps its own copy while a view below it reads it. The copy is read as
  of the last commit: inside a batch nothing pulls, a source's pending
  writes are undone, and in a commit in flight each node's batch is
  undone. **A mirror pointed at the disposed node is not cut off**: until
  it is moved it reads the rows that node held when it was disposed, and
  nothing reaches it; moved, it reads its new view, and the views below it
  go on (pinned by a test). Over a backed source a read of a view below a
  disposed one throws, as before (BACKING.md section 5, item 2: its row
  numbers could not be read as text keys), so no copy is made there. Tests
  count calls to the user's functions after the dispose: a filter with a
  dependency (also made in a batch before the dispose, and made over the
  disposed node after), the same below a sort `data` stopped, a reactive
  between and one two deep, a chain two deep with a dependency and a
  reactive argument, reads in a batch, a mirror over the disposed node,
  and a backed source with its `listen()` calls and fields counted; and
  the rows kept by a set operator with one operand disposed, an order, a
  between, a tap and values below a disposed order (outside a batch and in
  one after a write), a mirror moved in a batch to a view disposed in it,
  views made in a batch and cut off in it, one made over a disposed view
  and a live one, and a view below a sort `data` stopped.
- **A row keyed `__proto__` is an own field** (a780a2f, 624117b). `data`
  built its plain objects from keys by assignment, and for `__proto__`
  that sets the object's prototype: a group bucket and its read, a
  `length(fn)` read, the object `to()` hands its function, `[value]` of
  every view and source, and a collection node's value as a reactive
  argument left that row out of `Object.keys()` and showed its fields as
  inherited. A write by path of a field named `__proto__` set the copy's
  prototype (the write was lost), and a write or remove below such a field
  walked into the prototype. Each site now sets the key through `setOwn`
  (kernel/node.ts), which defines `__proto__` as an own field, one compare
  a key; a write's walk reads such a field only when it is the object's
  own. Checked and left as they are: the adopted object store (it writes
  only a key that is already an own field), distinct's key builder (an
  object with no prototype), `exportContract` (operators' names), the
  value decoder (it already defines the field), and a read by path
  (`leafAt`), which reads a field as user code does. Tests: a group
  bucket, group and `length(fn)` reads, a `to()` argument and a view's
  read, made, in a batch, after a write and after the row goes and comes
  back, over a plain source and a backed one; a raw node as a reactive
  argument; the field written by the handle, below it, by the lane and by
  ingest, and removed below it.
- **The cascade cap runs the attaches a queued batch asked for**
  (820a7bc). A batch with no write that an effect queued, asking for
  sinks (clause 7), ran just before the cap: no commit came after it, so
  its attaches waited for a later write, the sinks looked live and were
  told nothing, and an attach's error was never thrown. Now the cap runs
  them first, each isolated, against the settled state; their errors join
  the errors before the cap on its `cause`, and a write one of them asks
  for is the cascade's and is dropped with the rest (a later write starts
  clean, clause 5). The cap's error is still thrown alone. Test: an effect
  loop past the cap whose rounds each queue such a batch, at five offsets,
  one putting the batch last before the cap.
- **The seeded runs.** A seeded probe of views made in batches, kept
  outside the suite (it compares each view with the same chain made after
  the batch on a twin runtime, and counts every error a flush throws),
  has switches for the shapes the suite's run left out: mirrors over
  mirrors, views kept below a disposed one (not compared there: the
  suite's run, below, compares them), and views made outside any batch.
  After the fixes above it ran 2,000 seeds under each of ten settings (as
  it is, each of the first two switches, both, each of those four with
  views made outside batches, and both with reactive bases, in batches
  and outside): 0 mismatches in all, and the suite's widened run gave 0
  failures in 2,000 seeds *(checked)*. At 46610e4, 60 seeds: 42
  mismatches with mirrors over mirrors (the outer mirror read `[]` where
  a mirror made then reads `{}`), 4 with views kept below a disposed one
  (a replay mismatch from a `za` below a disposed view), 42 with both. At
  58c55b0 (cut off, with no copy kept) 2 to 4 seeds failed in each
  setting that keeps views below a disposed one (2,000 seeds each, 1,600
  with reactive bases): a view cut off that reads its rows through a
  disposed order or set operator read rows that were gone, and a function
  below it threw; 3f1cd7c fixed those. Each mismatch was a fault, fixed
  with a test; none is outside what SCHEDULE promises.
- **The seeded run in the suite** (8a118ac, conformance/born.test.ts)
  makes the shapes it left out: mirrors over mirrors and over taps of
  them, mirrors moved to them, and disposes of a view alone (with each
  mirror pointed at a node they take), leaving the views below it in
  place. Each view cut off so is checked, just after the dispose, against
  the state its batches told (`conform()` now gives back that check), and
  then must read the same through every write after. Floors hold each new
  shape's count; it takes about 2 s and fails at 46610e4, and before each
  of the two fixes it found.
- **Pages.** CLAUDE.md's kernel and conformance rows and the
  throwing-operator gotcha say the cut-off, the kept copy and the cap's
  attaches. BACKING.md's coming-and-going rule names a view cut off below a
  disposed one. README's compatibility sentence names what a data 4
  program sees change.
- **Tests:** 692 at 46610e4, then 693, 699, 701, 702, 703, 704, 706 and
  706, all passing; the four type programs clean at every commit
  *(checked)*. Plants, one at a time, over api/api.test.ts with the seeded
  run or ops/reactive.test.ts: 38 of 38 red: 5 for the mirrors, 7 for the
  cut-off, 9 for the kept copy, 15 for `__proto__` (each of the ten sites
  and the five path changes put back to a plain assignment or read), 2 for
  the cap *(checked)*.
- **Perf:** the four gates pass every run, no ceiling widened; three runs
  of each, turn about, 46610e4 then 8a118ac (this round's code), then
  three more of m1 and m3: m1 bare 0.659 to 0.825 µs against 0.978 to
  1.344 in the first three, 0.890 to 1.017 against 0.796 to 1.125 in the
  next, ratio 1.374 to 1.957 against 1.338 to 1.566. The first three put
  the bare write higher here, so m1 ran at each commit of the round, and
  the commit that touches the commit path most (3f1cd7c: two stores a
  commit, a field a node) ran against the one before it, turn about,
  three times: medians 0.851 and 0.898 µs, 0.906 and 0.883, 1.084 and
  1.083 (the order turned): within noise. m2 brush 0.221 to 0.240 ms
  against 0.202 to 0.234, batch 0.047 to 0.056 against 0.040 to 0.060; m3
  frame-16 best 0.425 to 0.712 µs against 0.436 to 0.755, with versions
  0.458 to 0.736 against 0.451 to 0.802; m4 B1 132.8 to 132.9 and 128.7 to
  128.9 B a record against 132.8 and 128.7 to 128.9, B2 below 0 both
  *(measured, on a shared box)*.
- **fero's suite** (fero's main, 3e3fa799, beside 8a118ac): 1,190 pass,
  21 fail, 5 cancelled; `test:contract` 18/18, run on its own. The 26
  names that fail or are cancelled are the same 26 as at 70bf778, each
  bound to this box (IPv6, Node's assert, child processes, seeded leave
  sweeps): no name changed with the cut-off *(checked)*.

Left open after this round:

- **A view `data` stops mid-settle may hold part of that commit's
  change** (a stored view: a group, distinct, reduce, keys), as before;
  a view cut off below it that reads its rows through it (between, an
  order, tap, values) reads that part, since the stopped view keeps no
  state from before the commit *(reasoned)*.
- **Over a backed source, a read of a view cut off below a disposed one
  throws** (BACKING.md section 5, item 2), where over a plain source it
  gives the last state. *(Decided in the round below: this is the rule. A
  cut view keeps row numbers, and turning them into text through the live
  key cache could show a row under another key; BACKING.md sections 5 and
  6 now say it.)*

### The review of data 4's faults left open, fixed

Two reviews of the round above found faults in it, and one of `data`
4's own that it left; each is fixed here (2026-12-07), in its own
commit, and `data`'s contract moves to `SCHEDULE_VERSION` 6 to promise
the cut-off. No public name or type changed. What to do with each, and
the bar of each timed fix, was decided before any code and not changed
after a run. Each fix's test fails on 468f1a4's code (the round above),
and a fix of `data` 4's own fails on 46610e4's too; each fix's parts, put
back one at a time, turn a test red *(checked, in a scratch copy)*.

- **A mirror moved onto a mirror that turns in the same commit keeps its
  order until its own move** (9623187). The round above made a mirror
  moved between two views with no rows, one ordered and one not, turn
  the mirrors whose order is its own at once, since no batch reaches
  them. That walk took each such mirror to hold no rows. One moved onto
  it in the same commit still holds its old view's rows until its own
  move settles: its order was emptied under them, its batch then removed
  them with no order step (a replay kept the old order and the mirror
  read `[]`) or inserted a key its order held. The walk now leaves a
  mirror that holds rows, and those below it, to their own settle, which
  always comes in that commit: such a mirror was moved there (its
  control source waits on the commit) or made in the batch with a birth
  that holds those rows, and either way it gives a batch *(corrected
  2026-12-07, in the recheck below: one case was left out. A mirror moved
  by `set()` from an effect, after a write queued in that effect, moved
  at once and wrote its control source in a later queued commit, so its
  own settle came in that later commit, not in this one. Leaving it to
  that settle stayed safe (a seeded run of such moves found no fault),
  but the sentence did not hold. Since 1b8db5e such a move is queued
  whole, so the mirror moves in the commit that writes its control
  source, and the sentence holds)*. Test: the outer
  mirror moved onto the inner (and onto a tap of it) in one batch, and
  from inside a take over a backed source, both ways, each batch replayed,
  each sink's order checked against its rows. A seeded probe of mirrors
  three deep moved in batches gave 0 failures in 3,300 seeds, and over a
  backed source, moved from inside takes, 0 in 1,000; before, 10 in 300
  each.
- **A reactive view cut off as it is made links to nothing** (a251e20).
  A view made over a cut-off view is cut off in DataNode's constructor,
  but a view with a reactive argument linked itself again after it: it
  joined its hidden param source's children and subscribed to its
  argument. At the argument's next change it settled and told its sinks,
  while its reads in a batch gave its making state, and the argument kept
  it alive (gt, lt, gte, lte; az, za, top and limit with a reactive size;
  sum, avg, max and min with a reactive column; between with reactive
  bounds). Now neither link is made when the view is held; those are the
  only two places a view links itself after its constructor. Tests: such
  views keep their making state as their arguments move, in a batch and
  after, tell their sinks nothing and are no one's child; and views cut
  off, these among them, are collected once no handle holds them (under
  a forced collection).
- **A view made in a batch below a mirror whose target is disposed later
  in that batch ends as one made after the batch** (228437e; `data` 4's
  own). At the commit such a view takes each parent's change since its
  making (`rebirth`), but it skipped a parent whose state came through a
  node disposed since, and kept rows the mirror no longer held: an order
  read a row as `null`, a filter was told to add a row it held when the
  mirror moved, and its later batches were illegal. That skip was there
  for views whose rows come from a disposed node, which are now cut off
  and not settled at all; so every other parent now gives its change
  from the birth to its state now (a mirror over a disposed node keeps
  its last commit's state), and the view ends as one made after the
  batch. Tests: an order, a between, a filter, an order over a filter and
  over a view below the mirror, and a union with the mirror, each made in
  a batch and compared with a twin made after it, through writes and the
  mirror moving on; and a filter whose dependency is disposed later in
  the batch.
- **The copy a view cut off keeps costs in proportion to its rows**
  (79cd95e). Distinct and keys read one row by making a whole snapshot,
  so the copy of a union over one of them read its rows squared: 22 to
  23 s at 10^4 rows when a filter of it was disposed. Each such parent is
  now read from one snapshot per copy. The bar, fixed before: at most 20
  ms at 10^4 rows for each of distinct, keys and a filter; three runs at
  79cd95e: 6.1 to 6.9 ms, 6.3 to 9.2 and 9.0 to 9.5; three at the tip:
  7.0 to 9.0, 6.5 to 8.3 and 4.8 to 6.4 *(measured, under the box's perf
  lock)*. The test counts the rows the snapshots give while one copy
  is made: one snapshot's worth at most, where it was two per row.
- **Disposing a big graph costs about what it did** (d3ea819, 0504398).
  A scope's end disposes its nodes parents first, so each read-through
  view with a view below it copied its rows and cut off views the same
  scope disposed next; and a cut took each view out of each parent's
  children one search and splice at a time. Now a view its own scope is
  disposing is left alone by the cut, a disposed view copies only when a
  view below it stays, and a cut takes the views out of each parent's
  children in one pass. Then the copy itself was made to read each row
  in fewer steps (one check a copy for a batch to undo, a filter's row in
  one lookup, no closure made per row). The bars, fixed before, at 10^4
  views, three runs turn about with 46610e4, medians: no owner dispose
  above 10 ms, and every scope's end within 1.5 times its time at
  46610e4. Met, at the tip *(measured, under the box's perf lock)*: owner
  disposes of a fan, a fan with a shared dependency and a chain take 0.9
  to 1.0, 1.7 to 2.7 and 2.0 to 2.9 ms; a scope's end over a fan with a
  dependency 105 to 132 ms (middle run 120; 46610e4: 100 to 122, middle
  102), over unions with the live source 110 to 141 (134; 46610e4: 123
  to 136, 127), over orders with a filter below each 2.1 to 3.1 (2.75;
  46610e4: 2.5 to 3.0, 2.67), over betweens with a tap below each 1.9 to
  2.4 (1.95; 46610e4: 1.3 to 1.9, 1.70): 1.17, 1.05, 1.03 and 1.15
  times. The last moves with the box at 1 to 2 ms: a set of runs at
  0504398 gave it 1.9 times, six more 1.3, and the two side by side in
  one process 1.1 to 1.3. **Not met: an owner's dispose of a filter with
  2,500 unions of it with a live source (and 7,500 other read-through
  views) below it takes 35 to 44 ms** (29 to 35 in the runs at 0504398;
  80 to 104 at 468f1a4, 38 to 46 after the first fix): every union cut
  off over a live operand must keep a copy of its 100 rows to stay
  frozen, and making those 2,500 maps alone takes about 11 to 17 ms
  here; the rest is the walk that finds them and the reads that fill the
  copies (a copy made only when first read is on the open list below).
  The test counts the work: a scope's end copies nothing and cuts nothing
  off before its own dispose, and a cut searches and splices a shared
  dependency's children once.
- **A disposed source's views keep their rows when it is written**
  (dc0bdb4; `data` 4's own). A source disposed by its owner still takes
  writes, as in `data` 4 (a `data` 4 program may write one), and its
  reads give them. The views below it were cut off with no copy (a held
  source was taken as one that cannot change), so an order, a between, a
  tap and values read its new rows, and a row it removed read as `null`.
  A source now counts as one that can change, disposed or not, so they
  keep a copy. Test: each of them, and a filter and a length, unchanged
  through writes to the disposed source, in a batch and after.
- **A view cut off is not handed back when asked for again** (919501f).
  The dedup cache dropped a disposed view but handed back a cut-off one,
  made with its arguments as they were before the cut. It drops a held
  view too now. Test: a gt with a reactive argument and a za, asked for
  again after the cut and the argument's move.
- **A mirror over a disposed read-through view reads its last state in
  a batch** (37e0ced, a test only): values that gave its live parent's
  rows there passed the suite before.
- **The devtools panel shows a row keyed `__proto__`** among the first 20
  rows of a value it shows (b1c5404), building them with `setOwn`.
- **An except or an intersect is cut off only with its first operand**
  (d80fb4d, 1d2c056). The cut used the reach that cuts off a broken
  backed source's views, every operand of a set operator, so `a.except(b)`
  and `a.intersect(b)` stopped following `a` when `b` was disposed, where
  `data` 4 went on: their rows are `a`'s, and `b` only decides which, as a
  filter's dependency does. The dispose cut has its own rule now
  (`cutWith`): a union is cut off with any operand, an intersect or an
  except with its first only; their other operands are read at their last
  state (a read-through one keeps a copy for them). A broken backed
  source's cut keeps its reach. A union made after its operand's dispose
  is cut off as it is made too (the rule read a field set after the
  constructor asks it). Tests: `data` 4's except and intersect shapes
  (red at 468f1a4, as at 46610e4 after), a disposed order kept for an
  except, ones made after the dispose; the round above's test's
  intersect now stays live.
- **A view cut off as it is made never listens to a backed source**
  (03caef0). Its constructor told a backed source a listener came, then
  cut it off and told it the listener left: `listen(true)` and
  `listen(false)` at once. It decides the cut first now; the listening
  suite counts no call for such a view.
- **`SCHEDULE_VERSION` 6** (0039ffd). Since a dispose cuts off the views
  whose rows come from the disposed view, three clauses no longer said
  what the code does: clause 4 said every other node settles and every
  effect runs when a view is stopped, clause 2b that a read in a batch
  reflects every write so far, and clause 7 that an attach in a batch
  gets the batch's writes in its first state. Clause 4 now says the
  cut-off (a union's any operand, an intersect's or an except's first,
  through views too; not a mirror): the view keeps its last state,
  settles in no later commit nor in the one in flight, calls no function
  and tells its effects nothing more, whether its parent was stopped or
  disposed by its owner or a scope's end. Clause 2b says a disposed or
  cut-off view gives its last state, in a batch too; clause 7 that an
  attach on one gets that state first and nothing after. The version is
  6 in contract/index.ts, SCHEDULE.md's header and the suite's assert;
  three tests, one a sentence, each red at 46610e4. The stop message
  names the views cut off after its dash; its start, which fero matches,
  is as it was.
- **The born run follows the narrowed cut** (c13a499, a test only). Its
  model of a dispose still cut off an except or an intersect when its
  other operand went, and compared it against a state it no longer
  keeps. The suite's thirty seeds never met that shape; the seeded run
  below met it in about one seed in 16, each time a fault of the model
  *(corrected 2026-12-07, in the recheck below: it said one seed in 250.
  That run stopped each chunk of seeds at its first failure, so it
  counted too few; run past each failure, seeds 14001 to 16000 failed in
  122)*.
  Now one left live over an operand that went is compared against the
  same chain made after it, with the source's rows whose ids that
  operand held at its last state standing in for it, and a dispose most
  often picks such an operand when there is one: the thirty seeds meet
  the shape ten times. On the commit before d80fb4d the run fails at
  seed 6.
- **A mirror three or four levels below a mirror that turns turns with
  it** (64a807e, a test only). The walk that turns the mirrors below one
  that moves between two views with no rows was checked two levels down
  only: stopped there, it passed the suite. The test makes chains of
  three and four levels of mirrors and taps and checks the last against
  one made then, rows and order, through an add, another and a remove;
  with the walk stopped two levels down it fails in 12 of 16 cases.
- **The seeded runs**, at the tip, 0 failures in each *(checked)*: views
  made at random points in batches against the same views made after
  them, mirrors over mirrors moved and views kept below a dispose, made
  inside batches and outside them, over plain and reactive bases: 40
  steps, seeds 4501 to 6500, four sets of about 191,000 views and 4.1 to
  4.2 million compares each; 80 steps, seeds 1 to 1000, four sets of
  about 191,000 views and 7.1 to 7.3 million compares each. The born
  run, seeds 10001 to 14000: 357,000 views, 5.9 million compares, 15,224
  views cut off and 1,867 excepts and intersects left live over an
  operand that went (19,154 compares of them). Mirrors three deep moved
  in batches, 3,300 seeds; over a backed source, moved from inside
  takes, 1,000 seeds. The eight sets of views made in batches ran again
  at d327980, after the born run's model was fixed: the same counts, 0
  failures.
- **Tests:** 706 at 468f1a4, then 707, 709, 710, 711, 712, 713, 714, 715,
  716, 718, 718, 719, 719, 722, 722 and 723, all passing; the four type
  programs clean at every commit *(checked)*. Plants: 22 red, among them each
  fix's code put back, the two links of a reactive view cut off, the
  scope's skip, the per-child splice, the copy's memo dropped and kept
  across copies, the narrowed rule widened in the set operator and in the
  constructor, and for the version's tests a dispose that cuts nothing
  off and a held view that pulls in a batch. Two stayed green, each
  harmless: a backed source told of a view cut off as it is made after
  the cut (no output shows it), and the set operator's read of a row
  without its membership test (the copy asks only for members)
  *(checked)*. The 47 plants of the round above and of its review, rerun
  at the tip: 46 red. The other, a view cut off that keeps its birth, is
  harmless now: since 228437e a held view's rebirth gives nothing either,
  so each guard alone keeps it from settling; the two put back together
  turn the suite red *(checked)*.
- **Pages.** SCHEDULE.md (above); README's compatibility sentence says
  the narrowed reach, a disposed source, the reads in a batch, the throw
  over a backed source and the missing signal; BACKING.md's sections 5
  and 6 say a cut view's reads throw over a backed source; CLAUDE.md's
  kernel row, gotchas and fero coupling.
- **Perf:** the four gates pass every run, no ceiling widened; three runs
  of each, turn about, 46610e4 then the tip *(measured, under the box's
  perf lock)*: m1 ratio 1.290 to 1.976 against 1.334 to 1.662, the bare
  write 0.656 to 1.193 µs against 0.820 to 1.101; m2 brush 0.182 to 0.254
  ms against 0.163 to 0.172, batch 0.036 to 0.055 against 0.033 to 0.040;
  m3 frame-16 best 0.417 to 0.441 µs against 0.483 to 0.632, so m3 ran
  four times more, turn about: 0.418 to 0.743 against 0.452 to 0.728, the
  two ranges one over the other; m4 B1 132.9 and 128.6 to 128.8 B a
  record against 133.0 to 133.1 and 128.5 to 128.8, and B2 to B5 within
  their gates in every run. born.test.ts alone: 1.8 to 2.0 s.
- **fero's suite** (fero's main, 3e3fa799, beside d327980, the data tree
  clean): 1,190 pass, 21 fail, 5 cancelled; `test:contract` 21/21, run
  on its own (the version's three tests among them). The 26 names that
  fail or are cancelled are the same 26 as at 70bf778 *(checked)*. fero's
  helpers over views cut off below a stopped one (`stopped`, `derived`,
  `disposeMinted`) give what they gave at 468f1a4.

Left open after this round:

- **A view `data` stops mid-settle may hold part of that commit's
  change**, as above *(reasoned; a probe of distinct and group stopped
  mid-settle found no view below them changed in 900 runs)*.
- **An owner's dispose of thousands of read-through views over a live
  operand** costs the copies they keep (above: the bar not met). If a
  dispose of that size comes to matter, a copy made only when the
  operand first changes after the cut would meet it; the copy must stay
  eager until then.
- **A sink connected to a mirror before it moves from an ordered view to
  an unordered one keeps an order**: a native sink that asks for order
  keeps an empty order once the move's order removes arrive, and hides
  every row added later; a v2-record subscription gets no record for the
  move, then an insert at -1 against the array it was given. The mirror's
  own reads are right; `data` 4 behaves the same. Shape: `M1 = A.mirror()`
  over an ordered `A`, `M2 = M1.mirror()`, a sink on `M2`, then
  `M1.set(B)` with `B` unordered and rows added after. No delta says that
  an order went away and `contract/delta.ts` is closed, so the fix is the
  owner's: a stricter replay (fail when it holds an order the node has
  not), a whole-value root record for the v2 profile, a delta rule, or
  refusing that move while such a sink is attached.
- **A cut-off view gives no signal**: its sinks go quiet, and nothing on
  the handle says so (`held` is internal). A DOM list over one freezes
  with no error, as a single parent's child of a disposed view did in
  `data` 4.

### The recheck of data 4's faults left open, fixed

A recheck of the round above found that a disposed view whose rows are
its parents' did not keep its last state, as `SCHEDULE_VERSION` 6 says,
and four edges of the cut-off; each is fixed here (2026-12-07), in its
own commit. What to do with each, and the bars of the timed numbers,
were decided before any code and not changed after a run. Each fix's
test fails on 4c0ed42's code (the round above) *(checked, in a scratch
copy)*, and each fix, undone in a scratch copy, turns a test red
(Plants, below). `SCHEDULE_VERSION` stays 6: it has been neither pushed
nor published, so its sentences are corrected in place (ef5a7c9). No
public name or type changed.

- **A disposed view whose rows are its parents' keeps its last state**
  (4c3e2f8). An order, a between, a tap, values and the set operators
  read their rows through their parents. Disposed with no view below it
  that stayed, such a view kept no copy, so its reads went through to its
  live parents: a row written after the dispose read as written, a row
  removed read as `null` in its order, a sink attached to it got those
  live rows as its first state, in a batch too, and an except made later
  over it drifted from one made fresh. Now it copies its rows when it is
  disposed (by its owner, by its scope's end, or stopped by `data`) while
  a parent can still change them, with the one-pass copy a view cut off
  makes; one cut off before made its copy then and makes none at its
  dispose. Tests: clause 2b and clause 7 in the contract suite, an order
  and a tap over a source written after the dispose (a row removed,
  inside a batch too), an attach on each, and an except made over the
  disposed tap; both fail at 4c0ed42. A scope's end copies too: the cost
  is under the bars below.
- **The born run reads each view it disposes** (ef1afc4, a test only). It
  checked the views cut off below a view it disposed, never the disposed
  view itself, so it could not see the fault above. Now each one is
  checked against the state it had then, after each later batch and, now
  and then, right after a write inside a batch, and a sink is attached to
  each (its first state is that state; it is told nothing after). Every
  kind whose rows are its parents' must be met so in the thirty seeds (21
  kinds), with floors on the views disposed, copied, read and given a
  sink. It fails at seed 1 on 4c0ed42, and still takes about 2 s.
- **A view's function that disposes a view after it settled leaves the
  views below at the last commit** (105a2f2). The views below it were cut
  off before they settled and keep the last commit's state, but the
  disposed view held that commit's change: a view below whose rows are
  its parents' (an order, a tap, values, a union) kept no copy, since a
  held parent was taken for one that cannot change, and read the new
  rows under its old order for good (a removed row read as `null`). And a
  disposed view whose rows are its parents' copied with that change in
  it. Now a held parent that gave a batch in the commit whose settle runs
  counts as one that can change (`Runtime.gaveHere`), and the batch a
  held view gave is undone over its own copy too. Test: a filter, an
  order, a tap, a union and a between disposed from the function of a
  view that settles after them and before the views below (an order, a
  tap, values, a top two, a union, a filter), each replayed: 24 of the 30
  shapes fail at 4c0ed42. Without the undo over a copy, 20 shapes fail;
  with the undo but not the check, 20 do too *(the commit's body says 4,
  "the 4 whose P holds its own rows"; checked again, it is 20: every
  disposed view with an order, a tap, values or a top two below it)*.
- **A view disposed while it waits to settle in the commit in flight does
  not settle in it** (546229c; met while fixing the item above). A view's
  function may dispose a view higher than it that has not settled yet;
  the commit still settled it after its dispose. A view holding its own
  rows (a filter, a map, a compare filter, a group, a sum) took the
  change and gave it from then on, though no sink was told it, and an
  order that had copied its rows took it into its order but not its
  copy. Now the disposed view is kept off the agenda as the views cut
  off below it are (`Runtime.cutOne`). Test: each of those disposed so,
  read after the commit and attached to; all but the order fail at
  4c0ed42, and the order fails too without the new line.
- **A scope's end cuts off the views below a view it disposes at that
  dispose** (b057178). To keep a scope's end cheap, the cut skipped the
  views the same scope disposes later. But a child scope's cleanup runs
  as that child is disposed, between a view's dispose and theirs, and
  may write: a filter with a dependency below the disposed view had its
  function called and told its sink a row went, and a union of it with a
  live view was told a row came. Now those views are cut off at the
  first dispose too (held, out of their parents' children in the same
  one pass, their births and argument links dropped, a copy made then if
  they keep one, none at their own dispose). The scope's order, and its
  cleanups' order, do not change. Test: a child scope's cleanup writes
  between the two disposes; no function is called and no sink told; red
  at 4c0ed42. The one pass also makes a scope's end over a fan of 10^4
  filters with a shared dependency take about 2.5 ms, where it took
  about 100 (below).
- **Over a backed source, an except or an intersect is cut off when any
  operand is disposed** (5240015). Over plain sources such a view stays
  live when its other operand goes, reading that operand's last state as
  a dependency is read. Over a backed source that state is keyed by row
  numbers, and a later take may give a gone row's number to another key
  (BACKING.md section 5 item 2): with the reference backing's `reuse`
  option an except left the new row out and an intersect told its sink
  the new row came, while the view's own reads already threw. Now it is
  cut off with any operand, as a union is. Test: both, with `reuse` on,
  a row removed and one added that takes its number: cut off, nothing
  listens, nothing is told, the length below keeps its last state; red at
  4c0ed42.
- **`mirror.set()` while a flush runs moves the mirror in its own queued
  commit** (1b8db5e; `data` 4's own). A write made while a flush runs
  queues as a next commit (clause 5), but `set()` moved the mirror at once
  and only its control write queued: a write queued before it committed
  first with the mirror already below its new parent, so the mirror took
  the new parent's batch over its old rows and its sink was told an update
  for a row it never had. Now the whole of `set()` queues, its checks too,
  in order: the mirror moves in the commit that writes its control source.
  A read right after the call gives the rows it had, as a source read
  right after a write queued in an effect gives the value before it; a
  move refused as it runs joins the flush's errors, as a queued write's
  throw does. Test: a move from an effect after a queued write, two moves
  in one effect, a refused move, each replayed; red at 4c0ed42. A seeded
  run of such moves and writes, 1,000 seeds, failed on its first seeds at
  4c0ed42.
- **SCHEDULE 6's sentences say what the code does** (ef5a7c9). Corrected
  in place, with no new version, since 6 was never pushed or published:
  clause 2b (over a backed source a read of a disposed or cut-off view's
  rows or keys throws, while its reads served from its own state give its
  last state), clause 4 (the cut reaches the views below a disposed
  source too, and over a backed source any operand of an except or an
  intersect; a disposed view settles in no later commit nor in the one in
  flight; a scope's end cuts off at each dispose), clause 5 (a mirror's
  move issued inside an effect queues whole) and clause 7 (an attach on a
  disposed view over a backed source throws). Seven new contract tests
  pin the sentences no test held, each with a gist for the site's proof
  list; four fail at 4c0ed42, the other three pin what the code already
  did. The contract suite has 30 tests (21 before).
- **Two guards no plant could turn red** (593208f, 2248baf). The member
  check of a between and of a set operator (a key the view did not hold
  reads as none, though its parent holds it) looked redundant. It is not:
  a union cut off asks each operand in turn for a key's row, and without
  the check a between or an except gave its parent's row for a key it
  never held, where the union had the map's. A test now pins it, and each
  check says why it stays. rebirth's check for a held node was dead: the
  runtime calls rebirth only for a node with a birth, and every path that
  makes a node held drops its birth in the same call, with no commit
  between; it is removed, with a comment saying why none is needed.
- **A perf gate for disposal** (b38a3d7), `npm run perf`'s fifth:
  perf/m5-dispose.ts times a scope's end of 1,000 sorts of 1,000 rows with
  a filter below each (D1), the same with betweens and a tap below each
  (D2), a scope's end of 10^4 unions of a filter with its live source
  (D3), and an owner's dispose of a filter with 10^4 mixed views below it
  (D4). It counts the copies exactly (1,000, 1,000, 10,000 and 2,500), so
  a copy made twice fails whatever the clock says: with the dispose's
  copy made again for a view cut off before, D3 counts 20,000 and the
  gate fails *(checked)*. The ceilings are 2 times the worst of three
  medians read at b38a3d7's tree, under the box's perf lock, alternating
  with 46610e4 (ms): D1 149.49, 149.87 and 143.54, ceiling 299.74; D2
  99.06, 90.65 and 94.81, ceiling 198.12; D3 135.23, 143.02 and 168.46,
  ceiling 336.92; D4 34.19, 33.69 and 34.53, ceiling 69.06. A ceiling may
  only go down.
- **The bars**, fixed before the code, at 10^4, three runs each, turn
  about, 46610e4 then the tip, under the box's perf lock, medians of five
  disposes a run *(measured)*:
  - A union of a filter, a distinct or keys with a filter of it, the
    filter disposed (bar: at most 20 ms): 4.8 to 7.0, 6.0 to 6.7 and 6.1
    to 6.9 ms. Met.
  - Owner disposes (bar: at most 10 ms): a fan of filters with a shared
    dependency 1.4 to 1.9 ms, a fan 0.8 to 1.3, a chain 1.8 to 2.0. Met.
    An owner's dispose of a filter with 10^4 mixed read-through views
    below it, recorded as it is: 23.8 to 34.8 ms (not met in the round
    above either).
  - Scope's ends (bar: within 1.5 times 46610e4, middle runs): a fan with
    a shared dependency 2.3 ms against 92.9 (0.02 times; met); unions with
    the live source 92.9 against 89.9 (1.03 times; met); 1,000 sorts of
    1,000 rows with a filter below each 172.4 against 1.95 (88 times;
    **not met**); 1,000 betweens with a tap below each 126.7 against 1.26
    (101 times; **not met**). The two not met are the copy above: at
    46610e4 a scope's end copied nothing, and now each sort and each
    between copies its 1,000 rows (10^6 rows each). With that copy
    switched off in a scratch copy (no copy at a dispose, none for a view
    the ending scope disposes next) they take 2.42 and 2.71 ms; six more
    runs of each, turn about: sorts 2.96 against 2.41 (1.23 times),
    betweens 1.80 against 1.44 (1.25 times), unions 2.94 (the tip 103.6
    against 92.2, 1.12 times). So the copy is the whole of the cost; the
    unions keep their cost of the round above, now spent on the copy
    rather than on the walk.
- **The seeded runs**, at the tip, 0 failures in each, FAIL lines counted
  *(checked)*: views made at random points in batches against the same
  views made after them, mirrors over mirrors moved and views kept below a
  dispose, 80 steps, seeds 1601 to 2200, four sets (over plain and
  reactive bases, made inside batches and outside them): about 114,500
  views and 4.27 to 4.32 million compares in each set. The born run over
  the widened born.test.ts, seeds 16001 to 18000, run past any failure:
  177,575 views, 2.95 million compares; 29,760 disposed views read after
  later writes (415,003 compares, 130,357 reads inside a batch, 24,034
  sinks attached, 14,167 copies); 7,636 views cut off and 858 excepts and
  intersects left live over an operand that went. Mirrors three deep moved
  in batches, seeds 6601 to 9900; over a backed source, moved from inside
  takes, seeds 2001 to 3000; mirror moves and writes issued from effects,
  seeds 1001 to 2000, with and without batches; views kept below a dispose
  made from a view's function, every context; views over a backed source
  cut off as they are made, seeds 301 to 600.
- **Tests:** 723 at 4c0ed42, then 725, 725, 726, 727, 728, 729, 730, 737,
  738, 738 and 738, all passing; the four type programs clean at every
  commit *(checked)*. born.test.ts alone: 1.82 to 1.91 s.
- **Plants** *(checked, in a scratch copy)*: 83, each run over the api,
  born, contract, listening, devtools, reactive, kernel, set operator,
  between, rowOf, backed contract and DOM tests (and over the whole suite
  when those stayed green). This round's twelve, each fix undone, are all
  red: a disposed view that keeps no copy, or copies only when a view
  below it stays; a copy made again at the dispose of a view cut off
  before (m5 counts 20,000 copies for D3; the suite does not see it); no
  `gaveHere` check; the copy read before the undo; no undo over a copy; no
  `cutOne`; the scope's skip put back; the backed reach narrowed to the
  first operand; `set()` not queued; each member check removed. The 71 of
  the two rounds before, brought to the current code: 69 red; the other
  two plant code that is gone (rebirth's check for a held node, removed in
  2248baf, and the scope's skip, removed in b057178, whose return is this
  round's plant above). Three that stayed green before are red now: values
  reading its parent past its copy (a disposed view is read now), the
  between's member check (593208f's test), and a held view that keeps its
  birth (no second guard covers it since 2248baf).
- **Perf:** the five gates pass every run, no ceiling widened;
  three runs of each, turn about, 46610e4 then the tip *(measured, under
  the box's perf lock)*: m1 ratio 1.235 to 1.460 against 1.461 to 1.854,
  the bare write 0.766 to 0.861 µs against 0.746 to 0.825; m2 brush 0.159
  to 0.170 ms against 0.157 to 0.163, batch 0.031 to 0.041 against 0.031
  to 0.035; m3 frame-16 best 0.413 to 0.726 µs against 0.368 to 0.432
  (the 0.726 one round; four more turn about: 0.335 to 0.457 against
  0.362 to 0.431); m4 B1 132.8 to 132.9 and 128.6 to 128.8 B a record
  against 132.8 to 133.1 and 128.5 to 128.9, and B2 to B5 within their
  gates in every run; m5, at the tip only, D1 146.9 to 164.5 ms, D2 92.3
  to 98.1, D3 140.2 to 145.1, D4 36.3 to 48.6, each copy count exact.
- **fero's suite** (fero's main, 3e3fa799, beside b38a3d7, the data tree
  clean): 1,190 pass, 21 fail, 5 cancelled, as before; `test:contract`
  30/30, run on its own. The 26 names that fail or are cancelled are the
  same 26 as at 70bf778 *(checked)*. fero's helpers over views cut off
  below a stopped one give what they gave in the round above.
- **Pages.** SCHEDULE.md (above); README's compatibility paragraph says
  that a disposed view keeps its last state and what the copy costs, the
  backed reach, the scope's end and the queued mirror move; BACKING.md's
  sections 5 to 7 say where a backed source parts from clauses 2b, 4 and
  7, and its reach; CLAUDE.md's kernel row, gotchas and perf rows;
  contract/index.ts's note on version 6 names clause 5; the site is
  regenerated in the commit after, the honesty gate's proof count 30
  (it was 21). Two
  sentences of the block above are corrected in place: the reason a
  mirror moved onto a mirror that turns settles in that commit, and the
  rate at which the born run's old model failed (about one seed in 16,
  not one in 250).

Left open after this round, beside the four items above (a view `data`
stops mid-settle, the owner's dispose of thousands of read-through views
over a live operand, a sink on a mirror that turns, and the missing
signal):

- **A scope's end over thousands of read-through views over a live
  source costs their copies**: 88 and 101 times 46610e4 for 1,000 sorts
  or betweens of 1,000 rows (above; the 1.5 times bar not met), now that
  a disposed view keeps its last state. m5 watches it.

### fero's slice 4, part 1: decided before the code

fero's slice 4 ("the full API") needs one pre-release of data 5 with the
items its ledger names (fero's spec/SURFACE.md 2.15). Part 1 is the sink
and the small items: `data-sink.1` to `.4`, `data-fixes.1` to `.3` and
`data-contract.1`. Part 2 (the lens, path subscriptions, two-level
sources, views owned by their handle, the schedule version's merge) comes
after. Each choice below could change what a test shows, so it is written
here before its code.

1. **One commit object, handed to a function sink** (`data-sink.1`).
   `sink()` takes a function as well as today's object:
   `h.sink((value, c) => …)`. data calls it once when it attaches, with
   the view's rows so far (`c.first` is true), and then once in each
   commit that changed the view, exactly when the object form's `init`
   and `apply` are called (SCHEDULE clauses 4, 6 and 7, unchanged: inside
   an open batch the attach waits for the batch's commit; on a disposed
   view the first call gives its last state and no call follows). Both
   arguments are by reference. `value` is the handle `sink` was called
   on: the view itself, live, the same object at every call (part 2's
   lens may change what a collection's value reads like). `c` is one
   frozen object per view per commit, shared by every function sink of
   that view. It holds:
   - `c.first`: true on the first call only.
   - `c.diff`: one entry per changed row: the commit's row delta, with
     delta.ts's fields (`op`, `key`, `row`, `prev`, `path`, `deleted`),
     and `version` (item 2). On the first call, one `add` a row, in the
     view's order for a view with one, else in its keys' order as
     `each()` gives them.
   - `c.order`: the commit's order deltas, for a view with an order;
     undefined when the commit moved nothing (always, on a view with no
     order). On the first call of a view with an order, one
     `orderInsert` a row, at ascending places.
   - `c.origin`: the commit's origin (clause 6: a sink that writes
     checks `c.origin === mine`); null on the first call.
   - `c.recs()` and `c.text()` (`data-sink.2`): the commit's records in
     data's native wire profile (`WireRecord`, as `wireSink` gives them,
     in the order a replica applies them), and their JSON text. Each is
     made the first time a sink asks for it, and every later ask in that
     commit gets the same array or text. A record carries no version, as
     the lane's does not: the version rides beside, in `c.diff`. The text
     loses what JSON loses (clause 11).
   `c.diff` and `c.order` are made the first time a sink reads them, once,
   and frozen with their entries. The versions are read when the commit
   object is made, while the commit's effects run, so they are the
   versions after the commit even when a sink reads `c.diff` later.
   A scalar view takes no sink, as today: `connect(anchor, fn)` is its
   subscription. The object form `sink({ apply, init?, wantsOrder?,
   origin? })` stays as it is: `wireSink`, `connectRecords` and the DOM
   build on the same kernel entry, and data 4 code uses it. Whether it
   goes at 5.0.0 ("one sink shape", fero's LAYERS D4, a break) is the
   owner's.
2. **A version on each diff entry** (`data-sink.4`). An entry's `version`
   is the version of its row after the commit, read from the version
   column of the source the row comes from (`DataNode.versionAt(key)`):
   a source reads its own column; a view that keeps its first parent's
   keys (filter, map, the compare filters, between, an order, limit,
   reverse, tap, values, keys, a mirror) asks that parent; `union` asks
   the first operand that holds the row, as its row is that operand's;
   `intersect` and `except` ask their first operand; `group` and
   `distinct`, whose keys are their own, give none; a backed source gives
   its backing's version (one read by row number, the way `hasRow` reads).
   A row with no version, or whose last change named none, gives
   undefined. **A remove's version:** a whole-row remove still keeps no
   version in the column (no tombstone), but the source keeps the
   version the remove named until that commit's effects have run, so the
   remove entry carries it (fero's client gives one today). A remove
   that named none, and a row that leaves a view but stays in its source
   (a filter's remove), carry the row's version as the column holds it.
   A backed source's remove carries none. A disposed or cut-off view's
   first call carries none: its rows are its last state, not the
   source's now.
3. **A row is frozen the first time it is handed out, and not before**
   (`data-sink.3`). Rows and prevs of `c.diff`, and the rows of a first
   call, are frozen deeply when `c.diff` is first read. A read freezes
   the row it gives: `[value]` of a collection view (each row in it) and
   of a child (the row, or the part of it the path names), `rowOf`,
   `each`, `snapshot()` (its rows; `{ freeze: true }` still freezes the
   container too), and so `first()`/`last()` and `connect(obj, prop)`,
   which read through these. A write freezes nothing. A part already
   frozen is taken as frozen deeply, so a row the app froze itself is not
   walked again; bytes (a typed array, a DataView) cannot be frozen and
   stay as they are, as in fero's client. A scalar's value is not a row
   and is not frozen (a 3-argument `reduce` may change its accumulator in
   place). Not frozen, listed for the owner with the object form: the
   object form's `init` and `apply`, `wireSink`'s records, `connect`'s
   records with `clone: false`, the DOM's row functions, and the rows an
   operator's function is given (the ledger names readers and sinks).
4. **The fixes.** `data-fixes.1` and `.2` were fixed in data 4 (68170b0,
   5d593da) and this branch has them, with their red-then-green tests in
   ops/misc.test.ts: two object rows with different content are two
   values of `distinct()`, and each 3-argument `reduce` view folds its
   own copy of an object start value. `distinct()` keys an object row by
   its content, so two equal object rows are one value; the merge
   contract's SameValueZero (fero's C10) may change that, with part 2.
   `data-fixes.3`: since the npm build (7954f57) `sideEffects` lists
   `./dist/ops/*.js` only, so a bundle of the SOURCE drops the operators
   that only a bare import keeps (checked: esbuild 0.24 over
   `api/index.ts` drops all eight `ops/*.ts` and `group`, `union` and
   `median` then throw "has no implementation yet"). The fix lists the
   source modules beside their built ones; a test checks that every
   module an entry's cone imports bare is listed, in its source form and
   its built form.
5. **The build id** (`data-contract.1`). `BUILD_ID`, a text, from the
   main entry: `sha256:` and the SHA-256, in hex, of every source file
   in the main entry's static import cone (`api/index.ts` and every
   module it reaches), each as its path and its text, CRLF read as LF,
   in path order; the module that holds the id is left out. fero imports
   that one entry, so its fold (`$()`, `lane()`, the store, the kernel,
   the operators) is inside the cone. Any change to such a file moves the
   id, a comment's too: a move with no change to the fold only makes
   fero raise its fold version once more, while a missed move would let
   two builds fold differently under one version. `node
   contract/build-id.mjs` writes it into `contract/build.ts`; `npm test`
   fails while it is stale, and `npm run build` refuses to build a stale
   one. The name follows the ledger's words ("build id") and data's
   `SCHEDULE_VERSION`.
6. **No SCHEDULE clause changes.** The function sink is called where
   clauses 4, 6 and 7 call a sink; the freeze makes clause 11's
   "by-ref surfaces share IMMUTABLE references" hold by force; a version
   is not a delta (clauses 1 and 8). So `SCHEDULE_VERSION` stays 6, and
   `data-contract.2`'s order (one bump, with the merge, in both repos) is
   left as it is.
7. **What part 1 is judged by**, written before the runs: `npm test`
   (the new tests among them), `npm run typecheck`, `npm run perf` (no
   ceiling moved), `npm run build` and `npm run pack:check`. No new
   speed bar: the commit object's cost and the freeze's are recorded,
   not judged (bars are the owner's).

### What landed: fero's slice 4, part 1

Built as decided above, each in its own commit, tests first. No SCHEDULE
clause changed: `SCHEDULE_VERSION` stays 6.

- **The version of a view's row** (`data-sink.4`, f5b799a).
  `DataNode.versionAt(key)`: a source reads its column; a view that keeps
  its first parent's keys asks that parent; `union` the operand that holds
  the row; `intersect`/`except` their first operand; `group` and
  `distinct` none; a backed source its backing (one read by row number);
  a disposed or cut-off view none. A whole-row remove keeps its version
  until its commit's effects have run (no tombstone in the column), so the
  remove's entry carries it. conformance/versions.test.ts: 12 seeds of 60
  steps over 16 view kinds and a backed source, against a model; three
  plants turn it red (no remove version, a union asking its first operand,
  a held view not checked). *(Changed at the review, below: a union's
  remove asks the operand whose row it was before the commit, a mirror's
  move asks the view it left, and a remove's version is dropped when its
  commit ends, where it was dropped at its source's next settle.)*
- **`sink((value, c) => …)` and the commit object** (`data-sink.1` and
  `.2`, 095c8c7). seam/commit.ts. One frozen `Commit` per view per commit,
  kept by the view's batch object in a WeakMap (one slot since the
  review, below), so every function sink of
  the view gets the same object, `c.recs()` and `c.text()` made once for
  all of them (wireSink's record making, moved unchanged into
  `wireRecords`). Called where the object form's `init` and `apply` are,
  so clauses 4, 6 and 7 hold as they are (tests). The shipped types gain
  `Commit`, `DiffEntry` and the function overload; a function is no
  longer taken for a `NativeSink` (Function's own `apply` let any
  function pass for one). api/sink.test.ts: 9 tests; two plants turn it
  red (no sharing; versions read late). None of the four was met before:
  the object form gave the batch by reference, but no version, no shared
  records or text, and no freeze.
- **The freeze on hand-out** (`data-sink.3`, 095c8c7 for the commit
  object, 54d6f2f for reads). kernel `handOut`: deep, parent first, a
  part already frozen not walked, bytes left as they are *(changed at the
  review, below: children first, and plain data only)*. Every read that
  gives rows to the app freezes them: `[value]` of a view (its rows; the
  container is new each read and stays the reader's own) and of a child,
  `rowOf`, `each`, `snapshot()`, the iterator, `first()`/`last()`,
  `connect(obj, prop)`. A write freezes nothing. `snapshot({ freeze: true
  })` freezes the container now (its rows are frozen already) and no
  longer throws on a row that holds bytes. api/freeze.test.ts: 5 tests,
  all red on the code before.
- **`data-fixes.1` and `.2`: met before this step** (68170b0, 5d593da,
  data 4). Their tests, in ops/misc.test.ts: "distinct(): object rows
  bucket by structure — equal rows share, a differing row has its own,
  an update moves it" and "reduce 3-arg: an object init is cloned — the
  caller's {} stays {}, two views are independent, a mid-batch read
  matches the oracle". Both pass here.
- **`data-fixes.3`** (518ad05). `sideEffects` lists `./ops/*.ts` and
  `./devtools/entry.ts` beside their built files.
  conformance/side-effects.test.ts walks each export's cone with the
  TypeScript compiler; both its tests are red on the old list. By hand,
  esbuild 0.24 *(checked)*: a bundle of `api/index.ts` kept none of the
  eight operator modules before (group, union and median threw "has no
  implementation yet") and keeps all eight now; a bundle through the
  package (`dist/`) keeps them too.
- **`BUILD_ID`** (`data-contract.1`, 8170833). From the main entry:
  `sha256:` and the hex SHA-256 of every file of `api/index.ts`'s
  run-time import cone (found as build.mjs finds them), each as its path,
  its length and its text, CRLF read as LF, in path order, the holder
  `contract/build.ts` left out. **After any change to a file of that cone,
  run `node contract/build-id.mjs`**: `npm test`
  (conformance/build-id.test.ts) fails while the id is stale, and `npm
  run build` refuses to build (checked by planting a stale id). The test
  also checks the id moves with a change to each file of the cone and
  reads no other file. The tarball gains `dist/contract/build.js` and
  `dist/seam/commit.js`: 46 files, 39 of them modules.

**Not frozen** (for the owner, with the object form's fate): the object
form's `init` and `apply` (the batch by reference, as in data 4),
`wireSink`'s records, `connect`'s records with `clone: false`, `tap`'s
records, the DOM's row functions, and the rows an operator's function is
given. These hand a row out unfrozen only if no read froze it before: a
row stays frozen once any read or `c.diff` has handed it out, so all of
them, an operator's function among them, then get it frozen (the
review's item 12, below). The shipped types still type a row as mutable;
a read-only row type is a public change.

**Numbers** (Node 22.23, the 4-core box, under its perf lock; recorded,
not judged; one process a shape, best of 15 rounds):

- The five perf gates pass, no ceiling moved: M2 brush 0.192 ms, batch
  0.035 ms; M3 frame-16 0.436 µs/rec, with versions 0.438; B3 33-sink
  1.772 (best 1.247); m5 as before *(measured)*.
- A function sink, one row written on a 10^3-row source, through a
  filter, ns a commit, two runs: no sink 839 and 963; one object sink 989
  and 746; one function sink 1520 and 1258; reading `c.diff` 1997 and
  1855; reading `c.text()` 2290 and 2488; eight function sinks 1736 and
  1657 (they share one object) *(measured)*.
- **Finding: the freeze's check costs a read about 11 ns a row.**
  `Object.isFrozen` (and `Object.isExtensible`) is a runtime call in this
  V8: 12 ns against a 2 ns field read in a micro-bench; a WeakSet probe
  is 7 ns. `rowOf` over 10^3 object-born keys, warm: 52.5 and 53.6 ns a
  read at 095c8c7, 67.1 and 67.2 at 54d6f2f (+14 ns), against `d[node]
  .get(k)` hoisted at 16 to 17 ns *(measured; not the rowOf round's
  harness)*. rowOf's bar (within noise of `d[node].get(k)`, not met at
  10^3 before) moves further off. A per-slot bit in the store would make
  the check a byte read, at the cost of clearing it on every write path:
  not done; the owner's call.

**Decided by the builder:**

- The version of a remove is kept on the source until its commit's
  effects have run, not in the column (no tombstone).
- `union` asks the operand that holds the row, then the first operand
  that gives a version. *(Wrong, fixed at the review: a row gone from
  the union asks the operand whose row it was before the commit.)*
- A function is refused as a `NativeSink` in the shipped types through
  `{ readonly call?: never }` on that overload.
- `c.order` and each order entry are frozen copies, made at the first
  read; `c.diff` is frozen, empty ones share one frozen array.
- `snapshot({ freeze: true })` freezes through `handOut` (no WeakSet).
- `BUILD_ID` reads the cone from the stripped text (as build.mjs does), so
  a type-only import does not enter it; the holder is generated and
  committed.

### The review of fero's slice 4, part 1, fixed

A review of part 1 (`origin/data-5..df76ab0`) found 13 points, fixed on
2026-12-21, each fix with a test that fails on the code before it
(checked by planting the old code back). No SCHEDULE clause changed:
`SCHEDULE_VERSION` stays 6.

- **1. A union's remove carried another operand's version** (a7eb07e).
  An operand answers `versionAt` for any key its source holds, even one
  outside its view, and the union took the first operand that gave one.
  The union now keeps, at settle, the operand whose row each removed key
  was before the commit, and asks it. The seeded oracle made the same
  mistake and now keeps each operand's keys before the step.
- **2. A mirror's move asked the new view** (c1a7441). `set()` points the
  mirror at the new view before the move's commit, so its removes read
  the new source's version (99 where the row's own was 5), or none. The
  mirror now keeps the view it left for the move's commit. The oracle's
  second view held every row of its source, so it could not see this;
  it is a filter now.
- **3. The freeze walked into everything, parent first** (b22779f). A row
  holding a data handle threw on every read; a throw part-way left a row
  frozen above and mutable below for good; a class instance, a Date, a
  Map or a Set in a row was frozen in place. Now children are frozen
  before their parent, a cycle ends the walk, and only plain data is
  walked: arrays and objects whose prototype is `Object.prototype` or
  null, not a handle. Anything else is an opaque leaf (for the owner,
  below).
- **4. Seven mistakes the tests did not catch**, each planted and now red:
  `text()` made at every ask and a prev of an update or a remove not
  frozen (828a66f); recs()'s v or prev not frozen (9ced69e); no freeze in
  the numbered branches of `[value]` and a child read (ba2d044); the set
  operators' held check, and group or distinct answering their parent's
  version (b47a917); and a `cone()` that drops `render/`, whose files the
  id then did not cover (35bb4f1: the cone must be exactly the modules
  Node loads for the main entry, 30 files today).
- **5. CLAUDE.md out of date**: the pack:check row (46 files, 39 modules),
  the layout rows (seam/commit.ts, contract/build.ts and build-id.mjs,
  the new tests) and a command row for `node contract/build-id.mjs`; and
  line 141 above. This commit.
- **6. The remove's version in the docs** (b22bd4c): README and the
  shipped types said "the version the row had"; the runtime gives the
  version the remove named (none if it named none), and a row that left
  a view but stays in its source the source's. Item 2 above was right.
- **7. A remove's version outlived its commit** (9686c30): kept until its
  source's next settle (200,000 removes, then 100 commits elsewhere: all
  200,000 still held, 21.8 MB of heap against 9.6). The runtime's new
  `endsWithCommit(n)` tells a node `commitEnded()` when the commit ends,
  after its effects or as it unwinds; the source, the union (item 1) and
  the mirror (item 2) drop what they kept there.
- **8. recs()'s path was the delta's own array** (9ced69e): changing it
  changed the object sinks' batch and c.diff's path. It is a frozen copy.
- **9. `c.text()` reshaped bytes silently** (7f9ca0d): a `Uint8Array`
  came out as `{"0":1,"1":2}`, which clause 11 forbids a codec. The safe
  default: `text()` throws on bytes (a typed array, a DataView, an
  ArrayBuffer, a Node Buffer), naming the type, and the docs say what it
  loses as JSON does (NaN and the infinities become null, an undefined
  field is left out, a Date becomes text, a Map or a Set `{}`). For the
  owner, below.
- **10. Costs not recorded** (numbers below; 5960601). Tried under the
  perf lock: a one-slot cache of the last batch and its commit object in
  place of a WeakMap entry a commit, kept (it took 240 to 580 ns off a
  function sink's commit); `handOut`'s check split from its walk so it
  inlines, not kept (no change: the cost is `Object.isFrozen` itself, 18
  ns in a micro-bench against a 2.3 ns field read). `Reflect.isExtensible`
  is 9 ns, but it would take a sealed row as frozen and hand it out
  mutable; a WeakSet of rows handed out is 35 ns at 10^5 rows. A per-row
  flag needs a bit in the store cleared on every write path, or a write
  count per source; not done (the owner's, as the builder said).
- **11 and 12. Owner points** written below. Item 12: the freeze changes
  what existing callers see. After `d[value]`, `d.map(r => { r.seen =
  true; … })` throws ("Cannot add property seen"), where data 4 and data 5
  before part 1 let it; the "Not frozen" list above now says a row read
  before reaches an operator's function frozen. README says so.
- **13. Small points.** The snapshot() comments in the shipped types
  (b22bd4c). `BUILD_ID` hashes each file's path, its LENGTH and its text;
  the plan (item 5 of "decided before the code") named only path and
  text: the length keeps two files from running together into one text,
  and is said in contract/build-id.mjs and CLAUDE.md. "Then: D3 and D4"
  in Next now says what part 1 built of D4. The part 1 log entry now says
  the site's honesty audit was not run. For fero's pin move (not done
  here): fero's `tools/data.mjs --check` does not compare the built
  `dist/`'s `BUILD_ID` with the checkout's.

**Numbers** (Node 22.23, the 4-core box, under its perf lock; recorded,
not judged; at 5960601 against `origin/data-5` (base), three runs each,
turn about, best of 25 rounds):

- **Finding: `each()` costs about 25 ns a row more**: 10^5 warm rows,
  base 32.6 to 63.8 ns a row (two runs 32.6, one 63.8), here 57.9 to 70.5;
  the review measured 39.3/31.9/37.7 against 77.5/62.1/68.1. The cost is
  the `Object.isFrozen` check of each row (above).
- **`[value]`**: base 292.9 to 305.7 ns a row, here 310.5 to 325.3.
- **`rowOf`** at 10^3 keys: base 54.6 to 55.7 ns a read, here 67.3 to
  70.6 (+12 to +16 ns, the check again).
- **Finding: a function sink costs about 0.3 µs a commit over an object
  sink**, against 63 to 122 ns for a bare sink in fero's ledger evidence
  for `data-sink.1` (E-55 claim 10). One row written on a 10^3-row
  source, through a filter, ns a commit, best of 41 rounds: no sink 691
  (base) and 705 (here); one object sink 771 and 770; one function sink
  1,084 to 1,294 (1,528 to 1,746 before the one-slot cache, in the same
  processes); reading `c.diff` 1,522; reading `c.text()` 2,207; eight
  function sinks 1,269 to 1,915.
- **`c.text()`'s bytes check** (a JSON replacer) costs about twice
  `JSON.stringify` alone: 1 record 411 to 492 ns plain, 815 to 1,003
  with the check; 100 records 1.3 to 2.7 times. A walk before
  `JSON.stringify` costs the same. Made once a commit for every sink.
- The five perf gates pass, no ceiling moved (at 5960601: M1 bare 0.889
  µs, chain/bare 1.426; M2 brush 0.301 ms on a slow run, and 0.181 to
  0.202 here against 0.175 to 0.209 at df76ab0, three runs each, turn
  about; M3 frame-16 0.365 to 0.496 µs/rec here against 0.406 to 0.448,
  with versions 0.480 to 0.528 against 0.499 to 0.563; B3 33-sink 1.954;
  m5 as before) *(measured)*.

**Open for the owner** (each kept as built until the owner decides):

- **Which values are opaque leaves of the freeze** (item 3): today plain
  data is walked and frozen; bytes, class instances, a Date, a Map, a
  Set, a function and data handles are handed out as they are, so a
  sink that shares one may change it under another reader.
- **Whether clause 11 should state the freeze** (item 12): "by-ref
  surfaces share IMMUTABLE references" holds by force now, and a row
  stays frozen for every later reader. A clause change rides
  `data-contract.2`'s one bump; no bump now.
- **What `c.text()` is** (item 9): today it refuses bytes and loses what
  JSON loses. Either it refuses more (NaN, a Date, a Map), or it is named
  a display form only, or it becomes a codec that keeps these.
- **The public names part 1 chose** (item 11): the types `Commit` and
  `DiffEntry`; `c.first`, `c.origin`, `c.order` and the argument order
  `(value, c)`; the function form on `sink` and not on `tap` (fero's LENS
  1.6 sketches `c.changes` and `c.now`); LENS D4's "`tapHasParam` goes",
  left as it is (since the lens's switch, part 2's B6, the function form
  is `connect(fn)`, and `tap` and `tapHasParam` are gone); the function
  form has no declared origin, so data
  cannot drop a sink's own echoes for it as clause 6 does for the object
  form (the sink reads `c.origin` itself); `BUILD_ID`, its name and its
  form `sha256:` and 64 hex digits (it will ride fero's fold-version
  record); and whether the object form goes at 5.0.0 (item 1 above).
- **The read costs** (item 10): the freeze's check on every read, and the
  function sink's cost over the ledger's 63 to 122 ns; a per-slot bit in
  the store, or a write count per source, would make the check cheaper.
- **The name of the lens's scope call** (part 2's B4, L8 (b)): `scope(fn)`
  runs `fn` in a new scope and gives back its end. The name is the
  builder's, kept as built until the owner names it.
- **m7's bars the lens misses after B3's speed work** (part 2, "B3 and
  B4: m7's speed work"): lines 3 and 4 and line 5 at 10^5 rows, keys
  spread (a lens's read, three Proxies made, is too long for the
  processor to overlap the next read's cache misses, as the direct loop
  the lines are measured against does; the frame fixes those objects);
  line 10, a link at a path over D1's reader (the link freezes the row it
  hands out, and the next write copies a frozen row; D1's reader freezes
  nothing); line 11 and line 9 at 10^5, at their bars on this box. A
  looser bar, a line measured another way (against a read whose misses
  do not overlap, say), or a link that does not freeze, is the owner's.
  After the switch (part 2's B6) the same lines miss, line 9 now passing
  in every run.
- **The words users read that the lens's switch adds or changes**
  (part 2, "B6: the switch, as built", its own list): every text of the
  lens, new to an app at the switch, and the texts that named a handle.
- **A write after a hand-out costs more** (found by B3's line 10): V8's
  spread of a frozen object, which a write's path copy is, leaves its
  fast path (85 ns against 18 for E-05's row; a sealed or non-extensible
  one too), so every row a reader has been given is copied the slow way
  at its next write. The freeze is part 1's rule (item 3, above).
- **The same `clear()` in other long-lived Maps** (found by B3's speed
  work, which fixed a source's own): ops/between.ts' and ops/setops.ts'
  scratch maps and ops/ordered.ts' overlay (each settle), render's
  records, a backed source's changes, and the lens loop's turns
  (api/lens.ts, `Turns.take`) still `clear()` a Map that lives on, so
  after a full GC each later table and what it held is promoted. Not
  measured, left as they are.

**Decided by the builder** (the fixer):

- `Runtime.endsWithCommit(n)` / `commitEnded()`: one hook for what a node
  keeps for its commit's effects only.
- A union keeps its removed keys' operand in a map made at its first
  remove of a commit; a mirror keeps the first view it left in a commit's
  moves.
- A handle in a row is told apart by its node key, read only on an
  object with a null prototype.
- The one-slot cache keeps the last commit object until the next is
  made.
- Tests: 773, up 13 from 760 *(counted)*.

### What landed: one notice a row a take (fero's SURFACE 5.15)

fero's V5-72: a kernel take hands up one notice a row its records
reached, with the row's last version, the flags its records leave
together and, while something listens, the row as the take leaves it
beside the row as the last take left it; a row made and taken out
within the take gets none. data's fold (seam/backed.ts) does not change:
it reads no notice's version or change type, and it folds several
notices of one row in order, so both tellings give a listener the same.
No clause changed (`SCHEDULE_VERSION` 6).

- **The contract.** B2 (BACKING.md, the `Teller` comment in
  seam/backing.ts and types/public.d.ts, README) says one notice per row
  the take changed, and that data folds several notices of one row the
  same way (fero's main thread may tell two takes as one). B3 and B4 say
  what bits 3 and 5 and the row before mean then. `BUILD_ID` made again.
- **The reference backing** tells one notice a row by default
  (`notices: 'row'`), the old way as an option (`'record'`), nothing for
  a take whose rows were all made and taken out, and counts each take's
  changing records by key (`changing`).
- **C7** (conformance/notices.test.ts): two reference backings told each
  way, the same writes, listeners and takes; every listener's output
  equal exactly after every take (60 seeds of 40 takes, about 0.5 s).
  Planted, each red: bit 2 on a take's first notice alone; a made and
  removed row told as a remove; bit 3 kept past a changing record; a
  row's bytes and version from its first record.
- **C2** runs each run told both ways; told a notice a record its counts
  are exactly those at `149fc47`.

**Decided by the builder:** C2 runs both tellings, so data's fold of
several notices of one row stays checked against a plain source; the
one-notice-a-row runs get their own bit 5 floor, about half of what they
give, as every floor here is; C7's floors are about half of what its
fixed seeds give. Tests: 778, up 5 *(counted)*.

### fero's slice 4, part 2: decided before the code

Part 2 (fero's spec/SURFACE.md 2.15 and its step AD) is the lens, path
subscriptions found by key, two-level sources, views owned by their
handle and the schedule version's merge. Its first piece is D1, path
subscriptions found through an index by key (`data-paths.1`: "A change
reaches only the path subscriptions on the keys it touches, found
through an index by key, so the cost of a write does not grow with the
number of path readers"). Each later piece is framed here before its
code. Each choice below could change what a test shows, so it is written
before the code.

1. **Which subscribers move onto the index.** The path subscriptions:
   `connectPath`'s three forms on a child of a source, plain or backed,
   at any depth below the row (`get(k)….connect([], opts)`,
   `connect(anchor, fn, opts)`, `connect(obj, prop)`). Their records,
   compat's v2 profile relative to the subtree (W14), stay exactly as
   today. Today each is its own effect on the source and walks every
   row of every commit's batch for its key. The others found, and why
   each stays:
   - `tap(fn)` with a parameter is told every row of its view, as
     records; it has no per-key form (an operator on a child path
     throws).
   - compat's `connectRecords` and `V2RecordSink` take a whole view;
     compat's per-path records are `connectPath`'s, which move.
   - The DOM's `text()` and `bind()` on a child handle, and a reactive
     argument given as a child handle, walk no batch: each reads its
     value again in every commit of the node that owns it (one read and
     a compare each). On the index they would run only in a commit that
     touches their row. That changes when a binding's function runs
     (render's comment: "recompute on the view's commit"), which is a
     promise, so it is the owner's; they stay as they are, and their
     cost is written down.
   - `sink`, `wireSink` and `connect` on a view take the whole view.
2. **Where the index lives and who owns it.** A kernel piece,
   kernel/paths.ts: `PathIndex`, held by the node it serves in
   `DataNode.paths` (null until then). The first path reader on a node
   makes it; the last one to go drops it (the field is null again); the
   node's dispose drops it with its readers, as it does its effects. Any
   node could own one; today only a source gets one, from
   `connectPath`. Its entry is `connectKey(node, key, entry)`, with
   `entry` `{ origin, apply(d) }`: `apply` is given the one row delta of
   its key in a commit (delta.ts: at most one a key a batch). It returns
   a handle, owned by the scope it is made in, as `connect` does. The api
   calls it inside `attachSettled`, as `connectPath` connects today.
   D2 (the lens) routes each lens step's `connect` through the same
   entry. No public verb: the entry is not exported.
3. **How a commit's batch is walked.** Once, at the node's place in the
   effect phase (as today): each row delta's key is looked up in the
   index, and each key it finds gives its readers in the order they
   attached. A reader that is disposed, that attached in this commit
   (its `bornSeq`), or whose origin is the batch's (clause 6) is left
   out as the list is made; one disposed later in the phase, by a reader
   or an effect before it, is skipped when its turn comes. So a commit
   costs its rows (one lookup each) plus the readers of the keys it
   touched; a node with no path reader has no index and pays one field
   check.
4. **The order of delivery with other subscribers stays as today.**
   Today a path reader is an effect of its source, so in a commit the
   source's effects and path readers are told in the order they
   attached, after every view has settled (clause 4), at the source's
   place in the effect phase. Kept exactly: every effect and every path
   reader takes an attach stamp from one counter as it attaches, and the
   effect phase of a node with an index runs its effects (in their array,
   which is in stamp order) and the readers to tell (sorted by stamp)
   merged by stamp. No test pins this order today (checked: no test has a
   path subscription and another subscriber of the same source logging
   to one list); conformance/paths.test.ts pins it now.
5. **A backed source's keys in the index are row numbers**, the keys its
   nodes use inside (BACKING.md section 5). A reader names a text key,
   and meets the index so:
   - At attach, a key with no slot yet gets one, filed under the row
     number `numOfText` gives (one `numOf()` of the backing for each new
     key, none for a second reader of a key). A key with no row (-1)
     waits in a list by text.
   - In a commit, each delta's number is looked up. A hit is checked
     against the key cache (`textOf`, filled at the take's end for every
     delta, so no backing call): the number still names the slot's key,
     else the slot goes back to waiting. A miss, while some key waits,
     reads `textOf` and looks for that key among those waiting: an add
     that brings a key with no row yet files it under its number then.
   - A remove takes the slot off its number, back to waiting: the key may
     come back at another number in a later take, and the add that
     brings it files it there.
   This leans on B6 (within a take a key keeps its number) and on the
   source listening while it has a reader: a path reader is a listener of
   the whole row, as today, so what the backing is told does not change.
   No row number leaves data: readers of a numbered node are given, for
   each key touched, one delta made with the text key and the rows made,
   shared by that key's readers. The rows of the touched keys are made,
   and the list of readers to tell is made, before any attach or effect
   of the commit runs (where `translateEarly` runs), so a fault in their
   bytes breaks the source before any sink of its family is told
   (section 4). A row no reader holds is not made (today the translator
   made every row of the batch for them).
6. **The guarantees kept.** Clause 7: an attach inside an open batch
   waits for the commit (`attachSettled`), its first record is the
   settled state, and its delivery starts at the next commit. Clause 4:
   a reader that throws is isolated, its error joins the flush's
   AggregateError, and the readers after it are told. Clause 6: a reader
   with an origin is not told its own commits. A reader disposed in a
   delivery (by itself, another reader or an effect) is told nothing
   more, in that commit too; a reader added in a delivery is told from
   the next commit. A disposed source drops its readers with its index (a
   disposed plain source still takes writes, and tells no reader); a
   backed source that breaks tells no reader in that commit, and refuses
   a path subscription after (`assertUsable`). A mirror holds no path
   reader (a view's child refuses `connect`), and a mirror's move is
   told to the source's readers at the source's place. A record carries
   no version, as today; a reader that reads `versionOf` in its function
   reads it in the commit's effect phase, as today, so a remove's
   version is still there.
7. **No SCHEDULE clause changes, and no public verb.** Path readers are
   told where clause 4 tells an effect, in the same order; clauses 6 and
   7 hold as they are. `SCHEDULE_VERSION` stays 6; the shipped types do
   not change. fero's pin does not move.
8. **The tests, written first.** conformance/paths.test.ts, seeded: path
   readers on many keys of plain and backed sources (the reference
   backing, places given again), writes, batches, writes with an origin,
   takes, removes and keys that come back at another number, readers on
   keys with no row, readers added inside a batch, inside a take and
   inside a delivery, readers disposed inside a delivery (themselves, one
   told before, one told after), readers that throw, mirrors moved, a
   source disposed, a backed source broken; and readers of the kernel
   entry itself beside the public forms. Two worlds run the same steps:
   one through the index, and one through a copy of the old walk, kept
   in the test as the model (each reader its own effect on the source,
   walking every row of the batch). After every step, each world's one
   log of every delivery (which reader, the record, the key a kernel
   reader is given, the version `versionOf` reads then) and of every
   other subscriber's call, in order, and the errors each flush threw,
   must be equal, record for record. Each plant must turn it red: (a) a
   reader told a key it does not hold; (b) a reader missed when two
   readers share a key; (c) the order of two readers on one key
   swapped; (d) a reader removed during a delivery still told; (e) a row
   number given to a reader as its key.
9. **The cost: a sixth perf gate, `perf/m6-paths.ts`.** E-55 claim 8's
   shape (fero's design record): 100,000 rows of E-05's small row, K
   path subscriptions on K distinct rows
   (`get(k).connect({}, fn, { clone: false, initial: false })`, as E-55
   timed data), writes over every row in turn
   (`get(k).get('n').update(v)`, as E-55 timed data), ns a write, at K
   = 0, 10, 100, 1,000, 10,000 and 100,000, each K on a source and a
   runtime of its own. The readers sit on evenly spaced rows, so any run
   of writes meets a reader K/N of the time (E-55's 50,000 writes from
   the first row met one 2K/N of the time at K = 10,000). Each sample
   has a full GC before it; within a run the Ks take turns; a sample's
   writes are fixed once per K, at about 100 ms of writes (at least
   1,000, at most 100,000, a whole number of reader spacings). **The
   bar, E-55's, fixed now: K = 10,000 over K = 0 at most 1.3**, judged by
   E-55's one verdict rule, the median of every run's ratio against the
   bar with the lowest and the highest run given, over 9 runs in one
   process (a run is one sample of each K). Gated too, by count: each
   write to a row with a reader tells that reader once, and no write
   tells another. The other Ks are recorded, not judged. If the bar is
   missed after real speed work, it is not moved: the readings are
   written down, and a looser bar is the owner's.
10. **m3 at a million keys.** m3 gains a fifth lane: frame-16 over a
    source of 10^6 rows, the same 60/20/20 mix with its updates spread
    over all 10^6 keys (a stride), its rows checked against a model kept
    outside the timed part. Its gate is its best round against a
    ceiling of 2 times the worst of three best rounds of the old code
    (m5's form), set before the new code exists.
11. **Readings.** Base (data-5's tip, the old walk) and tip, measured
    the same way on the same box, under its perf lock: m6 with the old
    code's numbers (fewer writes a sample where a write costs
    milliseconds; E-55 read about 120 times at K = 10,000), m3's new
    lane, and the other gates. The plain paths must not slow: m1 to m5
    within their noise, base against tip.
12. **What D1 is judged by**, written before the runs: `npm test` (the new
    tests among them), `npm run typecheck`, `npm run perf` (six gates, no
    ceiling moved, m6's bar), `npm run build` and `npm run pack:check`,
    and fero's TypeScript suites against this build.

### What landed: path subscriptions found by key (D1)

Built as decided above, in this order: the frame (ae91443), the gates
read on the old walk (0441699), the test against a copy of the old walk
(0666582), m6's sampling fixed (b728977), the index (fb89d5d). No
SCHEDULE clause changed (`SCHEDULE_VERSION` stays 6), no public verb, the
shipped types did not change, fero's pin did not move.

- **The index** (kernel/paths.ts). `PathIndex` in `DataNode.paths`,
  made by the first reader, dropped by the last and by the node's
  dispose. `connectKey(node, key, { origin, apply(d) })` is its one
  entry; `connectPath`'s three forms call it inside `attachSettled`, with
  the same per-delta code, so their records did not change. A key's
  readers are a list in attach order. A commit looks each row delta's key
  up once; a bit filter in front of the Map answers most misses. The
  effect phase of a node with an index (`Runtime.withPaths`) tells its
  effects and the readers found merged by attach stamp (`nextStamp`,
  `EffectEntry.at`), so the order among a source's subscribers is the
  old one. A reader dead, born in the commit or of the batch's origin is
  left out, as an effect is.
- **A backed source** files a key under its row number at the first
  reader (`numOfText`), keeps a key with no row waiting by text, checks
  each hit against the key cache, files a waiting key at the add that
  brings it and sends a removed key back to waiting. Its readers get one
  text-keyed delta a key, its rows made, in the early pass beside
  `translateEarly`. A path reader is a whole-row listener (`relisten`).
- **Not moved**, as item 1 decided: the DOM's `text()` and `bind()` on a
  child handle (D2's, below the review); `tap`, compat's `connectRecords`
  and `V2RecordSink`, which are whole-view subscriptions, not path
  readers; `sink`, `wireSink` and `connect` on views. A reactive argument
  given as a child handle was left too; the review moved it (below).
- **One change in what is met** (item 5 said so): a numbered source's
  rows are made only for the keys a reader holds. Before, the
  translator made every row of the batch for the path readers, so a
  fault in the bytes of a row no one reads broke the source in that
  commit; now, with only path readers listening, that commit does not
  meet it. A source with an effect
  still makes every row of the batch, as before. This was decided in
  item 5 before the code, and it follows BACKING.md section 4 (a fault is
  met wherever data meets one: with only path readers listening, data
  no longer meets that row). And a path reader on a backed source costs
  one `numOf()` as it attaches, for a key no reader holds yet, with
  `initial: false` too; a `numOf` that throws there makes the connect
  throw and breaks the source. BACKING.md section 5 item 2 allows it (a
  text key coming in is turned into a row number through the backing,
  `numOf`). Both are pinned since the review (below).

**Tests.** conformance/paths.test.ts: 50 seeds of 110 steps, two worlds
(the index, and a copy of the old walk) with one log each, equal after
every step; readers of `connectKey` itself beside the public forms; pairs
of readers on one key where the first disposes the second; takes told in
number order on even seeds. A second test grows the filter over 3,000
keys, drops most readers and writes every row again. Together about
0.55 s. Each plant turned it red *(checked)*: (a) a reader told a key it
does not hold (seed 1, step 11); (b) the second reader of a key missed
(seed 1, step 19); (c) two readers of one key told in reverse order (seed
1, step 19); (d) a reader disposed in a delivery still told (seed 1, step
36); (e) a row number given as the key (seed 1, step 27). Also red:
readers told before the effects; no wait on a remove (seed 36); no born
filter (seed 2); no origin filter (seed 1, step 67); no dead check on an
effect in the merge (seed 35); a filter bit not set; a refilter that
drops a key (the second test); a backed source that does not count path
readers as listeners (listening.test.ts). Suite 780/780, up 2
*(counted)*.

**Readings** (Node 22, the 4-core box, under its perf lock, 2026-12-25;
base is data-5 at 089fbe0 with the gates of 0441699 and b728977)
*(measured)*:

- **m6, the bar (K = 10,000 over K = 0 at most 1.3, the median of 9
  runs).** Base: 196.7 (lowest 135.0, highest 234.6) and 186.7 (135.0 to
  277.4): FAIL, as it must; 166.9 (118.2 to 218.9) with the first
  sampling. The index, as committed: 1.179 (0.987 to 1.385), 1.212 (0.587
  to 2.181), 1.268 (0.713 to 1.826), and 1.105 (0.913 to 1.216) inside
  `npm run perf`: PASS each time, with little room. ns a write, one
  run: base K = 0 2,532, 10 2,683, 100 6,580, 1,000 36,889, 10,000
  490,878, 100,000 5,355,761; the index 2,095, 2,204, 2,498, 2,017,
  2,507, 3,509. Deliveries exact in every run.
- **m6's sampling was changed after the first runs of the index**
  (b728977: K = 0's samples were 100,000 writes where the others were
  about 100 ms, as item 9 says; each K's sample size came from a short
  probe taken while the other Ks were cold; and each sample now waits 200
  ms after its full GC, which item 9 did not ask for). Under the first
  sampling (0441699) the index as committed reads 1.335 (0.850 to 1.954),
  1.113 (0.944 to 2.379) and 1.361 (0.854 to 2.075): two runs of three
  over the bar. With the first two fixes and no wait after the GC: 0.997
  (0.730 to 1.485), 1.150 (0.670 to 2.035) and 1.544 (0.978 to 2.320).
  While it was built: 1.679, 1.399, 1.836 and 1.086 before the bit
  filter, 1.236 and 1.765 after it. Whether the new sampling stands was
  left to the owner here; the review answered it by the project's rule
  (below, item 1): changes 1 and 2 stand, change 3 does not decide.
- **The cost on one source** (a scratch reading, not a gate: one source
  of 100,000 rows, 15 pairs of samples, 10,000 readers attached and
  disposed between them, so the heap's layout is the same): 1.161, 1.299
  and 1.110 with the readers on every tenth row; 1.204 with them on keys
  never written (nothing told); 1.170 and 1.038 for `connectKey`'s
  readers on keys never written; 0.998 at K = 10; 1.111 at K = 1,000.
  Single samples range from 0.5 to 2.7 on this box. What the index costs
  a write was read again in the review, on a small heap (below, "The
  review of D1, fixed: as built").
- **m3's lane at 10^6 keys** (ceiling 3.162): best rounds 1.576, 1.621,
  1.569 and 1.590 µs/rec, against the base's 1.509, 1.581 and 1.566.
  frame-16 at 10^4: best 0.333, 0.380, 0.384, 0.369 (base 0.389, 0.432);
  with versions 0.476, 0.495, 0.476, 0.496 (base 0.518, 0.507).
- **m1 to m5, base against the index** (within their noise):
  m1 ratio 1.573, 1.672, 1.388 against 1.549, 1.751; m2 brush 0.193,
  0.185, 0.178 ms against 0.174, 0.190, 0.174, batch 0.041, 0.034, 0.039
  against 0.032, 0.039, 0.036; m4 B3 1.661, 1.738, 2.505 against 1.632,
  2.013, 1.536, B4 1.366, 1.301, 1.422 against 1.290, 1.463, 0.931, B5
  0.597, 0.643, 1.412 against 0.722, 1.613, 1.483 (each gated on its
  best round, all passing); m5 D1 170.0, 143.2, 153.3 ms against 165.2,
  147.7, 141.4, D2 103.1, 92.7, 91.1 against 92.1, 91.8, 90.3, D3 160.7,
  143.6, 139.2 against 155.0, 141.1, 141.0, D4 36.1, 40.8, 32.9 against
  33.5, 30.8, 31.4; copies exact.

**Judged by** (item 12): `npm test` 780/780; the four type programs
clean; `npm run perf` six gates PASS, no ceiling moved; `npm run build`
(40 modules, gates and smoke ok) and `npm run pack:check` (47 files)
*(checked)*. fero's TypeScript suites (client, server and server/derive
tests, at fero f3dae5b9, `data` linked to this tree): 794 tests, 793 pass
on the first run (one client test, batch.test.ts's "a batch's done whose
list is not one version an item closes the link", gave [2,2] for [1,2]
once), then 10/10 three times for that file alone and 794/794 on a
second full run *(counted)*. The site's honesty audit was not run (no
Playwright here); `site/lib` and `site/gen` were made again (e394247).

**Decided by the builder:** the bit filter in front of the Map (it only
sends a lookup on; a bit is never cleared, and the filter is made again
at 32 bits a key as keys grow or go); each key's readers a list, each
reader keeping its function, its `this` and its origin; a plain node's
readers given the node's own delta object, a numbered node's readers of
one key one shared text-keyed delta; `connectKey` on a disposed plain
source makes a new index, whose reader is told the writes the source
still takes, as a connect after a dispose was; a numbered index made
after the early pass is collected at its turn (its readers are all born
in the commit; the batch's adds still file its waiting keys); an index
dropped while its readers are told gives up its lists for new ones, the
runtime telling on from those it holds, each reader checked dead; every
effect takes a stamp as it connects, on any node; the test's floors at
about half of what its seeds give; m6's three sampling fixes (b728977;
the review kept the first two, and the third no longer decides);
m6 joins `npm run perf` with the index, not before.

**For the owner:**

- Whether m6's new sampling stands. With it the bar passes in every run
  so far (1.105 to 1.268); with the first sampling the index misses it
  in two runs of three (1.113 to 1.361), and without the wait after the
  GC in one of three (0.997 to 1.544). Either way the margin is thin on
  this box, so `npm run perf` may fail now and then on m6 alone. The bar
  is not moved; a looser bar is yours. *(Answered in the review, item 1
  below: changes 1 and 2 stand, change 3 does not decide.)*
- The DOM's `text()` and `bind()` on a child handle, and a reactive
  argument given as one, still read their value in every commit of their
  node (item 1): moving them changes when a binding's function runs.
  *(The review moved the reactive argument, item 3 below; the DOM's
  bindings are D2's.)*
- A fault in a numbered row no reader holds is no longer met in its
  commit when only path readers listen (above).

### The review of D1, fixed: decided before the code

A review of D1 (`089fbe0..36532f5`) judged m6's method, found a fault
from before this step (reactive arguments given as child handles) and
named tests, page fixes and speed cuts. What it changes in the frame is
written here first, before the code or the run it decides (2026-12-25).

1. **m6's method: the frame as written decides.** b728977 made three
   changes to how m6 samples, after the index's first runs. The project's
   rule is that a frame is fixed before the run and never moved after a
   result to turn a fail into a pass; a rule may get stricter after a
   run, never looser. So each change is judged against item 9's words as
   they stood before the index ran:
   - *Change 1 stands.* K = 0 has no reader spacing, so its samples were
     100,000 writes (about 250 ms) where every other K took about 100 ms.
     Item 9 says "at about 100 ms of writes" for every sample. K = 0's
     samples now come in units of one write, sized like the others.
   - *Change 2 stands.* Each K's sample size came from a 1,000-write
     probe taken right after that K's warm-up, while the other Ks were
     cold, so the size moved from run to run and missed "about 100 ms".
     Every K is now warmed (100 ms of writes) before any probe, and each
     probe runs 50 ms or more.
   - *Change 3 does not decide.* A 200 ms pause after each full GC is
     new method, chosen after the index read over the bar; item 9 asks
     for a full GC before each sample and nothing more. It is taken out
     of the judged runs. m6 may print a second reading with the pause,
     marked as not judged, so the owner can see the noise; it never
     changes the verdict.
   b728977's message and "What landed" above left whether the changes
   stand to the owner. This answers it as the rule does: the first two
   stand, the third does not decide.
2. **A count line in m6 that bites on the index itself**, beside the
   timed bar, not in its place (a stricter check, so allowed after a
   run), machine-independent as m5's copies are. One source of m6's
   100,000 rows (`k0` to `k99999`) and 100,000 path readers made by the
   same connect on keys with no row (`q0` to `q99999`: never written, so
   never told), then one write to each row in turn (100,000 writes, each
   `get(k).get('n').update(v)`). The index counts, in every commit, its
   Map lookups (`byKey`, and a numbered node's map of waiting keys) and
   the readers it visits (each reader of a slot it found). **The line:
   lookups plus readers visited, over the writes, at most 1/16
   (0.0625).** Derived from the filter in front of the Map
   (kernel/paths.ts): one bit a key filed, at the bit `keyBit` gives (a
   text key's length and up to seven of its characters: every character
   of these keys, which are at most six long), and the filter made again
   whenever its keys pass one in 16 bits, so at most 1/16 of its bits
   are set by keys filed. No reader leaves in the count, so no bit is
   stale. A written key holds no slot, so it reaches the Map only when
   another key set its bit, and then no reader is visited. For a hash
   that spreads keys evenly that is at most 1/16 of a lookup a write. At
   100,000 keys the filter is 2^22 bits (made again at 65,537 keys; 41.9
   bits a key), so about 100,000 / 2^22 = 0.024 is expected, and the
   bound leaves 2.6 times that for the hash's unevenness. Planted, it
   must go red: a filter that is off (every delta goes to the Map: 1 a
   write) and a walk of every reader (100,000 a write).
3. **A reactive argument given as a child handle of a source moves onto
   the index** (item 1 of the frame kept it off). It was an effect on the
   whole source (ops/reactive.ts `bindParam`), and every commit of the
   source called its `onChange`, which queued a write of the value into
   the view's param source, moved or not. The cascade cap counts queued
   writes, so 1,000 such views over one source (`t.gt('n',
   s.get('k' + i).get('n'))`) made every write to `s` throw the cap's
   error, a write to a row no argument reads among them, with no cycle;
   998 threw nothing. Both halves are fixed:
   - a child handle of a source (plain or backed) is a reader of its row
     in the source's path index (`connectKey` on its key), so only the
     commits that touch its row reach it. It is told where the effect
     was, at the source's place in the effect phase, in attach order
     among the source's effects;
   - the value last handed on is kept, and `onChange` is skipped when the
     new one is the same (`Object.is`). A param source given the leaf it
     holds sends nothing and makes no commit (SourceNode's clause 8 drop
     returns before the source is marked written), and `between` writes
     nothing for bounds equal to its stored ones.
   Checked before the code, one trace moves, and it is not a view's or a
   sink's: a `between` whose bounds are a child handle, its row written
   again (by an effect queued before the bounds write) while its first
   bounds write still waits in the queue. Before, that commit asked for
   the same bounds again, and since the stored bounds were not yet the
   new ones `between` wrote them once more: one more commit, which told
   no sink (its bounds did not move). Now the value did not move, so
   nothing is written. Every view and sink is told the same; the runtime
   makes one commit fewer, so `seq` (an `onCommit` hook's, a WireBatch's)
   is one lower after it. No promise covers how many commits a cascade
   takes, so this is decided here and named for the owner. On a backed
   source the reader costs one `numOf()` as it attaches (as a path reader
   does), and a take that does not touch its row no longer reads the row.
   What stays: 1,000 child-handle arguments that all move in one commit
   still queue one write each, so the cap still counts them and throws
   *(counted after the code: each counts twice, its queued write and the
   commit it makes, so 500 pass and 501 throw; open points, below)*.
   That is a limit that stays (open points, below), not a fault of the
   index.

### The review of D1, fixed: as built

Built as decided above, on 36532f5, 2026-12-25: the method and the count
line (74b5036, d4fe3e9), the reactive argument (3b2822b, debc822), the
tests (2f5c87b), the comments (e9cde46), four speed cuts (c25979c,
4fb73c1, b4dd45d, dea843e) and the site's engine (dc8dc77). No SCHEDULE
clause changed (`SCHEDULE_VERSION` stays 6), no public verb, the shipped
types did not change, fero's pin did not move.

- **m6's method** (items 1 and 2). The judged runs take a full GC before
  each sample and nothing more; changes 1 and 2 stay. `M6_SETTLED=1`
  prints a second reading of 9 more runs with the 200 ms pause, marked
  as not judged. The count line runs after the timed part. The index
  counts its Map lookups (`lookups`) and the readers it visits in the
  slots it finds (`visited`): two integer adds on the path the filter
  already let through. The line stops as soon as the count passes what
  the bound allows for all the writes (the count only grows, and a walk
  of every reader would take hours). It reads 2,482 lookups and 0
  readers visited over 100,000 writes, 0.0248 a write, in every run (the
  keys and the hash are fixed, so it does not move), against 0.024
  expected. Planted, it goes red: a filter that is off passes the bound
  after 6,251 writes; a walk of every reader at the first write (100,000
  visits) *(checked)*.
- **The reactive argument** (item 3). `bindParam` files a child handle of
  a source in the source's index (`connectKey` on its row key) and keeps
  the value last handed on, skipping `onChange` when the new one is the
  same. ops imports no api, so the api tells it which arguments are
  child handles (`setRowOfArg`, set once at the api's load). Tests in
  ops/reactive.test.ts, each seen red on 36532f5 *(checked)*: 1,000 views
  `t.gt('n', s.get('k' + i).get('n'))` over a source of 2,000 rows, a
  write to a row none reads and a write to an argument's row that leaves
  its value, alone and in batches, the views' rows checked after each
  (the cap's error before), and, white-box, the arguments readers in the
  index, not effects (red on the index alone); 1,000 views on 1,000
  fields of one row and a write to another field (the cap's error
  before; red on the skip alone, with the index kept); a backed source
  whose take does not touch the argument's row does not read it (read at
  every take before; red on the index alone, with the skip kept); a
  `between` whose bounds are asked again with the same value while its
  first write waits makes 3 commits, not 4 (the one trace that moves,
  item 3). One more pins that the param
  write is queued at the argument's place among the source's effects; it
  passes before and after. Three tests that counted a node's effects to
  see an argument's subscription come and go count its path readers too
  (`PathIndex.readers`). *Decided:* conformance/born.test.ts runs 40
  seeds, not 30. With no param write for a value that did not move,
  fewer views made in a batch keep a birth (born 1,355 to 1,186 at 30
  seeds, dedupBorn 58 to 44), so two floors (1,200 and 50) were missed;
  the floors stay and the run grows until it meets them again (born
  1,578, dedupBorn 55; about 2.6 s).
- **Tests the review found missing** (conformance/paths.test.ts), each a
  case of its own, not seeded, each seen red on its plant in a scratch
  copy, the plant put back after *(checked)*:
  - X, a source disposed by its own reader (r1 on 'a' disposes it; r2 on
    'a', r3 on 'b' and a sink after it are told nothing, then or later,
    through the public connect and `connectKey`). Plant: `dropAll` leaves
    its readers alive.
  - Y, a backed source broken mid-phase (r1's delivery reads a row whose
    `find()` throws; r2, a sink and r3 after it are told nothing, the
    take's flush names the fault). Plant: no broke check before a reader
    in `withPaths`'s merge.
  - Z, the early pass (a reader on 'a', a take whose bytes for 'a' are
    bad, a sink and a reader on 'b' asked for inside the take: both
    attaches refused, the flush's errors exactly the fault). Plant: no
    collect in the early pass.
  - A slot left filed (10,000 readers on distinct keys, all but one
    disposed: one slot). Plant: a plain slot left filed after its last
    reader.
  - A fault in a row no reader holds (a priming take, then bad bytes for
    a row no reader holds: the source stays usable and nothing is told;
    with a sink beside the readers it breaks, as before). Plant: the
    index makes every row of the batch.
  - `numOf` at a path attach (one call a new key, with `initial: false`
    too, none for a second reader of the key; one that throws makes the
    connect throw and breaks the source). Plants: `numOf` for every
    reader; its throw swallowed, the key left waiting.
  - With C3, below: readers of 3, 5, 32, 33 and 100 keys in one batch,
    attached from the last key to the first with sinks between, told in
    attach order. Plants: a wrong insertion sort (the seeded test goes
    red too); an index sort the wrong way round (only this test: the
    seeded run never tells more than 32 readers in one commit).
  A first take after listening turns on is told as read-again items with
  no notice (the reference backing reads again after any moment of not
  listening), so the cases that need a notice take a priming take first.
- **Comments** (e9cde46): the merge is in `Runtime.withPaths`, which
  commitOnce's effect phase calls; the hit check against the key cache is
  a guard only (it cannot fire while the backing keeps B6 and the source
  listens); a raw `connectKey` with a NaN key finds the Store's row at
  NaN, both Maps comparing by SameValueZero, and `get()` never makes such
  a key; textkeys.ts's long line rewrapped.

**Speed** (the 4-core box, the exclusive perf lock, each cut against the
tree just before it, the two trees in one process taking turns unless
said, both orders; other work may have run on the box beside it)
*(measured)*:

- **C2, connectPath's delivery** (c25979c): a path step that is the same
  value passes without `String()`, and the relative key is built in one
  loop, an empty array when there is none. The reader's apply alone,
  1,000,000 calls a sample, 31 rounds: a row reader told a field write
  42.4 to 40.8 ns a call, and 42.6 to 41.5 the other way round (noise); a
  reader at `['d']` told a write at `['d', 'x']` 61.4 to 48.5, and 65.4 to
  52.3 (about 13 ns, a fifth).
- **C3, a commit's readers put in stamp order** (4fb73c1): an insertion
  sort in place for 32 readers or fewer, the index sort above that (so a
  big batch is not quadratic; *Decided*). Batches of four rows over 1,000
  rows with a reader on every row, attached in reverse: 2,347 to 2,082 ns
  a batch (post over pre 0.880 and 0.913).
- **C1 with C4** (b4dd45d): the effect phase asks the filter
  (`PathIndex.mayHold`) for a plain node's one-row batch with no effect
  and skips `withPaths` when no reader holds the row; only a numbered node
  keeps `PathIndex.for`. One write a commit over 1,000 rows, post over
  pre, four pairs each: one never-told reader 0.964, 0.976, 0.940, 0.978;
  1,000 never told 0.920, 1.039, 0.959, 0.940; 10,000 never told 0.975,
  0.944, 0.941, 1.002; no reader (the control) 1.004, 1.009, 0.966, 1.036.
  Below the control in 11 of 12, about 30 ns a write, so kept (the review
  asked for it only if it reads faster).
- **The heap a reader holds** (dea843e): the reader is its own handle
  (no handle object, closure or context), keeps its entry and not the
  entry's function, and connectPath's entry is one `PathRecords` object
  with its delivery a shared method (before, a closure holding
  connectPath's whole context). heapUsed after full GCs, 100,000 readers
  on a source of 100,000 rows, the child handles made first, two runs
  each: a second reader of a key 240.0 to 120.0 bytes, a first reader
  855.0 to 462.9 (it holds its slot, its Map entry and the first
  connect's method cache on the child handle besides). Time over 1,000
  rows: 1,000 never told 0.941; a reader on every row 0.948 and 1.000; at
  a path below the row 1.071 and 1.004 (noise).
- **What a write costs with readers, read again** (in place of "about 5 to
  25 %" above). On a small heap: one source of 1,000 rows, one write a
  commit over every row, samples of 100,000 writes in pairs on that
  source, one with the readers (attached before it and disposed after it)
  and one without, a full GC before each, the pair's order taking turns; a
  reading is the median of the pairs' differences, in ns a write, over 31
  or 61 pairs (single pairs spread about ±500 ns, so a reading is good to
  some tens of ns). Before the cuts (e9cde46) and at the tip, taking
  turns: one never-told reader 39, 67, 100, 83 and 130 before, -7, 22, 51,
  52 and 35 at the tip (C4's skip: about 85 to about 35); 1,000 never-told
  readers 112, 66, 117, 97 and 112 before, 164, 183, 104, 118 and 65 at
  the tip (about 110 either way); 100 readers on every tenth row, told one
  write in ten, 162 and 136 before, 85 and 74 at the tip. A write with no
  reader is about 950 to 1,320 ns here. The review read about 45 and 130
  ns for the first two. On m6's heap (one source of 100,000 rows, 15
  pairs, K = 10,000, with over without): readers on every tenth row 1.129
  before (single pairs 0.790 to 1.991) and 1.133 at the tip (0.614 to
  2.052); readers never told 1.125 before (0.852 to 1.502) and 0.994 at
  the tip (0.679 to 1.551). So at K = 10,000 what is left is mostly the
  deliveries.

**Readings at the tip** (dc8dc77's engine, which is dea843e's) *(measured)*:

- **m6 by the frame's method, every run** (K = 10,000 over K = 0, the
  median of 9 runs, bar 1.3): 1.282 (0.861 to 2.180; runs 2.180, 2.179,
  1.159, 0.861, 1.948, 1.305, 1.194, 1.282, 1.237); 1.151 (0.861 to 1.962;
  1.151, 1.385, 0.950, 1.147, 1.296, 1.962, 0.861, 1.813, 0.966); 1.063
  (0.764 to 2.245; 0.764, 1.377, 1.063, 0.918, 0.802, 1.387, 2.245, 0.930,
  1.171); 1.164 (0.947 to 2.092; 1.522, 1.164, 1.906, 1.160, 2.092, 1.130,
  1.412, 0.947, 0.980); 0.965 (0.700 to 2.714; 0.938, 0.868, 0.965, 1.398,
  0.700, 0.917, 2.714, 2.182, 1.324); 0.805 (0.607 to 1.697; 0.921, 0.610,
  0.688, 0.805, 0.607, 0.756, 1.697, 1.059, 1.120); 0.945 inside the final
  `npm run perf` (0.745 to 1.535; 0.769, 1.535, 0.959, 0.944, 1.102,
  0.945, 0.934, 1.334, 0.745). PASS each time; one median in seven, 1.282,
  is close to the bar. The first run at d4fe3e9, before the speed cuts,
  read 0.943 (0.608 to 1.885). The 200 ms pause's line (not judged), in
  the sixth run: 1.035 (0.638 to 1.641; 0.638, 1.008, 1.451, 1.014, 1.515,
  0.969, 1.641, 1.035, 1.091). The count line 0.0248 in every run;
  deliveries exact in every run. ns a write in one run (the third): K = 0
  3,071, 10 3,722, 100 3,423, 1,000 3,249, 10,000 3,921, 100,000 6,911
  (the box read slower this afternoon than when D1 was built: K = 0 was
  2,095 then).
- **m1 to m5, base against the tip**, three rounds taking turns (base is
  089fbe0's code, run with 0441699's gates, which add only m6 and m3's
  million-key lane to it), and a second set of three rounds with D1 as
  reviewed (36532f5) as a third tree, for m1, m3, m4 and m5:
  - m1 ratio: base 1.612, 1.744, 1.521, tip 1.967, 1.890, 1.613; second
    set base 1.795, 1.847, 1.284, 36532f5 1.170, 1.281, 1.891, tip 1.627,
    1.619, 1.501 (the first set's gap is not there in the second: noise).
  - m2 brush (ms a step): base 0.186, 0.220, 0.201, tip 0.178, 0.184,
    0.186; batch (ms a commit) base 0.058, 0.046, 0.039, tip 0.037,
    0.040, 0.048.
  - m3, best rounds in µs a record: frame-16 base 0.403, 0.339, 0.341, tip
    0.394, 0.385, 0.347; with versions base 0.440, 0.344, 0.528, tip
    0.520, 0.570, 0.533; at 10^6 keys (ceiling 3.162) base 1.588, 1.421,
    1.451, tip 1.538, 1.655, 1.630. Second set, frame-16 base 0.362,
    0.331, 0.331, 36532f5 0.365, 0.361, 0.470, tip 0.372, 0.372, 0.428;
    with versions base 0.510, 0.358, 0.504, 36532f5 0.495, 0.520, 0.543,
    tip 0.479, 0.506, 0.519; at 10^6 keys base 1.588, 1.372, 1.390,
    36532f5 1.546, 1.591, 1.609, tip 1.545, 1.605, 1.648. At 10^6 keys D1
    reads up to about a tenth above the base in most rounds (D1's own
    readings, above, gave 2 to 4 %); the review did not move it (36532f5
    and the tip agree), and it is far under its ceiling.
  - m4, the median and the best round (gated on the best): B3 base
    1.730/1.104, 1.844/1.149, 1.741/1.296, tip 2.356/1.073, 2.045/0.556,
    2.011/1.480; second set base 1.613/1.269, 2.110/1.338, 2.174/1.279,
    36532f5 2.440/1.173, 2.026/1.168, 1.652/1.328, tip 2.249/1.064,
    1.781/1.049, 1.930/1.201. B4 base 0.931/0.704, 1.446/0.536,
    1.326/0.409, tip 1.403/0.288, 1.274/0.413, 1.711/0.414. B5 base
    0.730/0.531, 1.482/0.552, 1.046/0.596, tip 1.626/0.486, 1.392/0.559,
    1.528/0.600. B1 and B2 by bytes, unchanged.
  - m5, D1 to D4 in ms: base 185.2, 98.3, 173.8, 41.9; 156.5, 97.0,
    151.7, 32.2; 160.0, 99.4, 154.3, 45.3; tip 167.2, 112.5, 159.0, 39.9;
    164.6, 106.1, 164.6, 33.5; 167.1, 116.1, 167.2, 35.7. Second set:
    base 162.8, 99.9, 156.1, 39.5; 163.9, 109.2, 154.0, 42.1; 168.8, 93.2,
    155.7, 34.9; 36532f5 166.9, 100.6, 159.7, 36.3; 162.9, 113.0, 155.8,
    36.7; 174.9, 106.9, 141.4, 35.2; tip 156.1, 102.9, 171.4, 37.5; 172.1,
    98.7, 172.9, 34.7; 159.7, 92.0, 151.5, 34.4 (D2's gap in the first set
    is not there in the second: noise). Copies exact in every run.
  Every gate passed in every run; no ceiling moved.

**Judged by:** `npm test` 792/792; the four type programs clean;
`npm run perf` six gates PASS, no ceiling moved (m6 above, m1 1.721, m3
at 10^6 keys 1.388, m5 copies exact); `node contract/build-id.mjs --check`
ok; `npm run build` (40 modules, gates and smoke ok) *(checked)*. fero's
TypeScript suites (client, server and server/derive tests, at fero
f3dae5b9, `data` linked to this tree): 794/794 *(counted)*. The site's
honesty audit was not run (no browser here); `site/lib` and `site/gen`
were made again (dc8dc77).

**Left open after the review** (limits that stay, and what is not this
step's):

- **Reactive arguments that all move in one commit.** Each moved
  argument queues one write of its param source, and the queue runs one
  write a commit, so each counts twice against the cascade cap (1,000
  commits and queued writes, counted together): 500 child-handle
  arguments that all move in one commit pass, 501 throw the cap's error
  *(checked: a batch that moves every argument's row)*. Before the review
  every commit of the source queued one write a view, moved or not (a
  write that moves nothing makes no commit, so it counted once), and
  about 1,000 views made every write throw. A limit that stays; a cap
  that counts a param write apart would change SCHEDULE clause 5's cap,
  which is the owner's.
- **The DOM's `text()` and `bind()` on a child handle** still read their
  value again in every commit of their source: the reviewer read 10,000
  such bindings at about 1,950 times a bare write. Moving them changes
  when a binding's function runs. That is D2's next step: the lens's
  `connect` is called in a commit only for its path, and D2's frame says
  how render's bindings read through it.
- `tap`, compat's `connectRecords` and `V2RecordSink` are whole-view
  subscriptions, not path readers: they stay effects.

**For the owner:**

- The one trace the reactive argument's move changes (item 3): a
  `between` whose bounds are a child handle, its row written again while
  its first bounds write waits, makes one commit fewer, so `seq` (an
  `onCommit` hook's, a WireBatch's) is one lower after it. Every view and
  sink is told the same.
- m6's margin. By the frame's method the bar passed in every run here
  (0.805 to 1.282), but single runs range from 0.6 to 2.7 and one median
  in seven read 1.282 against 1.3, so `npm run perf` may fail on m6's
  timed line now and then on this box. The count line does not depend on
  the clock. The bar is not moved; a looser bar or another method is
  yours.
- Nothing is published (`5.0.0-pre.0`), as before.

### fero's slice 4, part 2: the lens, decided before the code

The lens is D2 (fero's LENS 4.5), ledger rules `data-lens.1` ("The
handle is the lens: each step down a path is a callable made on use,
with at() and get(), and a parent keeps no child handle for its life")
and `data-lens.2` ("The handle's read verbs are get, connect with
disconnect, changes and past; the older verbs here and asOf are gone,
and tap is no longer a sink"), with data's half of `data-views.1` ("A
view belongs to the handle or the handler call it was made in, and ends
when that ends; no sink of it is called after"). It stands on D1
(above): each lens step's `connect` goes through D1's `connectKey`.

The design record is fero's: its DECISIONS V5-12 to V5-16, LENS,
CONNECT, READS, LAYERS 3.7, ANYPATH, and the prototypes E-55 (the lens,
on data's engine) and E-56 (`connect` on it). Where the record decides,
the line is named. Where it does not, the choice is the owner's: it is
asked in item 6 (L1 to L11), and the frame says what is built if the
recommended pick is taken. Each choice could change what a test shows,
so it is written before the code. Nothing here is built yet.

**1. Every public verb and form, under D2.** "Kept" means the same
meaning, now on a lens where today it is on a handle.

The handle and its steps:

| Today | Under D2 | Record |
|---|---|---|
| `$(value)`, `$(array)`, `$(value, { runtime, name })`; `$(handle)` refused | kept; each gives a root lens. `$(lens)` is refused as `$(handle)` is | data-lens.1 |
| `backed(backing, { runtime, name })`, `handleFor(node)` | kept; each gives a root lens | data-lens.1 |
| a property step `d.k` | kept, as a lens made on use that keeps nothing, so `d.k !== d.k` | data-lens.1; LENS 2.1 |
| a reserved name read as a property (`d.filter`, `d.get`) gives the verb | changed: a name is a key until it is called. `d.filter` is the key `filter`; `d.filter(fn)` is the operator | LENS 2.1 |
| `get(k)`, the key step | gone: `d.at(k)` or `d[k]`. `get(k)` throws, naming `at()` | V5-13 (REJECTED: `get` as the key step); CONNECT 5.2 |
| `at(...keys)` | new | data-lens.1; LENS 2.1 |
| `get()` | new: reads once and holds nothing | data-lens.1; V5-12 pick 11; V5-13 pick 1. A value or a promise: L1 |
| `then` (a child handle today) | changed: reads `undefined` | V5-12 pick 11; LENS 2.1 |
| `toJSON` (today `JSON.stringify(d)` gives the rows) | changed: reads `undefined`, and `JSON.stringify` skips a lens | LENS 2.1 (the seven probe names) |
| `typeof d` is `'object'` | changed: `'function'` | LENS 2.1 |
| `String(d)` gives `[data <op>#<id> .<path>]` | kept, and the same text through Node's inspector | the record's `Lens(shop.r1.set)` names fero's resource; data has none (item 2) |
| `[value]`, `[node]` | the record does not say | L2 |
| `snapshot()`, `each(fn)`, `rowCount()`, `first()`, `last()`, `mirror()` and a mirror's `set(view)`, `dispose()` | the record does not say for data (fero's `dispose` and `f.snapshot` go, CONNECT 2.1) | L2 |
| `in`, `Object.keys`, spread and `for…of` read the rows | the record does not say | L2 |
| operators (RESERVED's 34 names but `tap`) on a root handle; on a child "child handles are addresses, not views" | kept on a root lens (a source or a view), each giving the view's root lens; still refused at a path | ANYPATH 3, row 14; operators at a partition wait for D3 (LENS 4.5) |

Writes:

| Today | Under D2 | Record |
|---|---|---|
| `set(k, v)` on a root or a child, `update(v)` on a child | typed code writes with `set` (V5-12 pick 6), `lens.set(v)` at a path (LENS 2.5); which other spellings stay is open | L3 |
| `remove()` at a path | kept | LENS 2.5; V5-15 pick 3 |
| `raf()` at a path; `insert(v, at)`, `patch(pairs)`, `ingest(…)`, `promote()` on a source's root | the record does not say | L3 |
| assignment and `delete` throw | the record keeps assignment for untyped code (V5-12 pick 6), for fero's lens; data never had it | L3 |

Reads and links:

| Today | Under D2 | Record |
|---|---|---|
| `sink(fn)` (part 1) | renamed `connect(fn)`: `fn(value, c)` with part 1's commit object. This answers part 1's open point "the function form on `sink` and not on `tap`" | V5-13 pick 1; CONNECT 8.4 (D4's one sink shape) |
| `tap(fn)`, both forms | gone: no longer a sink. `connect(fn)` does both jobs (`c.diff` and `c.recs()` in place of the records), and `tapHasParam` goes with it | data-lens.2; V5-13 (`here` and `tap` become `connect`); LENS 4.5 D4 |
| (none) `connect()`; `for await (const [value, c] of lens.connect())` | new | V5-13 pick 1; CONNECT 5.3 |
| (none) `disconnect()` | new: bound, safe twice | V5-13 pick 2 |
| `connect(records)`, `connect(anchor, fn)`, `connect(obj, prop)` | the record drops fero's weak `connect(target, fn \| 'prop')` (V5-13 pick 2); data's three are strong, and the record does not say | L7 |
| `sink({ apply, init, wantsOrder, origin })` | part 1's open point (whether the object form goes at 5.0.0) | L7 |
| (none) `changes()`, `past(pos)` | the ledger names them; what they are in data alone is open | data-lens.2; CONNECT 8.4; L9 |

Free functions and the other entries:

| Today | Under D2 | Record |
|---|---|---|
| `rowOf(target, key)`, `versionOf(target, key)` | kept, the target a root lens; `rowOf` reads as `target.at(key).get()` does; `versionOf` refuses a path lens as it refuses a child handle | the record does not say: L2 |
| `batch`, `runtime`, `ingest`, `lane`, `wireSink`, `mount`, `fromAsync`, `exportContract`, `InMemoryBacking`, `HOT`, `materialize`, `domLinks`, `liveLists`, `BUILD_ID`, `value`, `node`, `DataNode`, `Runtime`, `onCleanup` | kept; those that take a handle take a root lens | no line needed: no meaning changes |
| render's `text(view, fn)`, `bind(view, fn)`, `list(view, rowFn)`, `el` props and children, `component`, `boundary`, `render`, `HTML`, `SVG`, `normChildren`; JSX `h`, `Fragment`, `For`, `ErrorBoundary`, `jsx`, `jsxs`, `jsxDEV` | kept; each takes a lens where it takes a handle. When a binding on a path runs is open | L10 |
| devtools `inspect`, `graph`, `trace`, `profile`, `cascades`, `resolveNode`, `fromDOM`, `rowElements`, `highlight`, `mountPanel` | kept; each takes a lens where it takes a handle | no line needed |
| compat's v2 records (`connect(records)`, `materialize`) | kept as the permanent profile | L7 |

**2. The lens itself** (data alone, no network).

- **A step.** A property read on a lens gives a new lens one key down:
  a `Proxy` over a new function, one shared handler (E-55's
  `proto/lens.mjs`). A lens holds its node, its source and its path, and
  nothing else: no child map, no method cache (data-lens.1; E-55 claim 2:
  0 to 0.3 B kept a key on the prototype, against 318 B one step deep and
  990 to 1,333 B two deep on data's handle today). Two reads of `d.k`
  give two lenses at one address. Where data compares handles by
  identity today (render's `vnodeEq`), it compares node and path.
- **`at(...keys)`** gives the same lens as the property steps, all keys
  at once. A number key becomes its text, as a property step's does, so
  `d.at(1)`, `d[1]` and `d['1']` are one address; on an array-born
  source that text is the minted key 1, as `coerceKey` does today. Any
  other key type (a symbol, a bigint, an object, `NaN` or an infinity)
  throws (LENS 2.1; fero's SURFACE 2.5, lens.4 to .6). `__proto__` is L11.
  data has no `f`, so the record's no-`Proxy` `f.at(…)` has no twin:
  hot code keeps a lens (LENS 2.1, "keep a lens you use often") or reads
  with `rowOf`. No new free `at()` is proposed.
- **A name is a key until it is called** (LENS 2.1). A call on a lens
  takes its last step as the verb, on the lens above it: `d.a.set(5)` is
  `set` on `d.a`, and `d.a.set.set(5)` writes the field named `set`. A
  verb that is not offered where it is called throws, naming where it is
  offered (as today's texts do). A call on a root lens (`d()`) throws.
- **The seven probe names read `undefined`**: `then`, `toJSON`,
  `constructor`, `$$typeof`, `asymmetricMatch`, `nodeType`, `subscribe`
  (V5-12 pick 11; LENS 2.1). So `await d` gives the lens back, and an
  `async` helper, `Promise.all` or `Promise.resolve` never reads through
  it. A key with one of these names takes `at`: `d.at('then')` is the
  lens at the key `then`, and every verb works on it.
- **Symbols are not steps.** A symbol read is data's own: `[node]`, the
  inspector, `Symbol.toPrimitive` (for `String(d)` and template texts)
  and, by L2, `[value]`. Every other symbol reads `undefined`, so a lens
  is not iterable and not an async iterable (the loop is over
  `connect()`).
- **What a user sees.** `typeof d` is `'function'`. `String(d)` and
  `console.log(d)` give today's text, `[data <op>#<id> .<path>]`: the
  inspector is needed, since a function target would print as a
  function, and data has no resource name for the record's
  `Lens(shop.r1.set)` form. `JSON.stringify(d)` gives `undefined`, and a lens
  inside an object is dropped; `structuredClone(d)` throws, as for any
  function (LENS 2.1). Today `JSON.stringify(d)` gives the rows: code that
  did that reads `get()` first.
- **Writes on a path.** By L3's pick: `set(v)`, `remove()` and `raf()`
  at a path below a source's root, each turning into the write the
  handle makes today (`write(key, path, v)`, clause 10's deep-path law
  unchanged); `insert`, `patch`, `ingest` and `promote` on a source's
  root, source-only as today (they stay on the `Writes<T>` side of the
  types). `set(v)` on a root throws, as today's root `update` does (V5-15
  pick 3: the root stays refused). On a backed source every write verb
  throws, as today.
- **Operators on a lens.** Callable on a root lens: a source's or a
  view's. Each makes the view as today (registry dispatch, dedup by the
  operator's `dedupKey`, `makeAll`) and gives the view's root lens. At a
  path an operator throws, as today (ANYPATH 3, row 14), naming D3 for
  partitions. Since a lens keeps nothing, the dedup cache moves from the
  handle onto the node: two lenses of one node share it, so the same
  operator with the same arguments on either gives one view. A path lens
  passed as an operator's argument is a reactive argument, as a child
  handle is today, told from a user's function by data's private symbol,
  not by `typeof`.

**3. Read verbs.**

- **`get()`** reads the value at the lens now and holds nothing. On a
  source's root it gives what `[value]` gives today: a fresh container,
  each row frozen as it is handed out (part 1's `handOut`). On a view's
  root the same; on a scalar view its value; at a path the value there,
  frozen; on a backed source a new frozen value, one backing call. Inside
  a batch it reads the batch's writes (clause 2a) and a view's pull
  (clause 2b); a disposed or cut-off view gives its last state (2b). That
  is ANYPATH's data rule for a read once: the value at the path after
  every write so far, at whatever level the write was. `get()` takes no
  argument in data (fero's `fresh`, `when` and `version: true` need a
  leader, a wait or a frame's version), and any argument throws, so a
  `get(key)` slip is loud (CONNECT 5.2). A value or a promise: L1.
- **`connect(fn)`** calls `fn(value, c)` with the state and then once in
  each commit that changes it (V5-13 pick 1). On a root (a source or a
  collection view) it is part 1's `sink(fn)`, renamed: `value` is the
  lens it was called on, the same object at each commit (CONNECT 2.1,
  "one live view"), and `c` part 1's commit object (`c.first`, `c.diff`
  with each entry's `version`, `c.order`, `c.origin`, `c.recs()`,
  `c.text()`). At a path, and on a scalar view, `value` is the value
  there, frozen, a new object at each write (CONNECT 2.1); a path link
  attaches through D1's `connectKey` on the node (a source's, or a view's:
  any node can own an index), so a commit visits only the readers of the
  keys it touches. It is called by data's rule (V5-15 pick 1; ANYPATH
  P1): a write at or below the lens, when the value there is not the one
  it last gave (`Object.is`; a write clause 8 drops sends nothing); a
  write above it, only when the lens's value changed (a new object
  counts); a write beside it, never. What `c` holds there: L5. When the
  first call comes: L4. A link has no declared origin, as part 1's
  function form has none: it reads `c.origin` itself (clause 6).
- **`connect(target, fn)`.** The record's form is fero's weak one, and
  it goes (V5-13 pick 2; CONNECT 2.1's "Gone"). data's own
  `connect(anchor, fn)` is strong, and its anchor does nothing:
  recommended to go (L7), since `connect(fn)` with `c.recs()` does its
  job; `connect(obj, prop)` and `connect(records)` are L7 too.
- **`connect()`** with no function, and **`for await (const [value, c]
  of lens.connect())`**: each turn the newest state, with `c.diff` merged
  since the last turn (one change a row, the first `prev` kept), and no
  `recs()` or `text()` on a turn; `break` ends the link; a handle made
  with a function is not a loop (CONNECT 5.3; E-56 probe 2). The
  handle's words: L6.
- **`disconnect()`** is bound and safe twice; every end removes the
  other ends' listeners (V5-13 pick 2, rule 1; CONNECT 2.3). Which other
  ends data has (`signal`, `until`, a scope): L6. The count with a linger
  ends fero's subscription upstream (CONNECT 2.1, `h.disconnect`'s row);
  data has no upstream, so it has neither. No weak links, no net: the
  collector never ends a link (V5-13 pick 2), which keeps data's
  sentence "GC timing can never change observable results"
  (kernel/scope.ts) as it is. A view's rows do not go when a link ends
  (its source holds them), so the record's `ended` guard on a
  partition's value (V5-13 pick 5) has nothing to guard in the `value`
  a root link gives `fn`: it is the lens, still an address after the
  end. The handle's own `h.value` is L6.
- **`changes()` and `past(pos)`**: data keeps no log, and positions come
  from fero's frame (CONNECT 8.4; V5-12 pick 8, E-54). What they are in
  data alone: L9.
- **What replaces `tap` and `sink`**: `connect(fn)`, decided (above).
  The object form of `sink` and today's three other `connect` forms: L7.
  `[value]`, `each`, `snapshot`, `rowCount`, `first`, `last`, `mirror`,
  `raf`, `rowOf`, `versionOf`: L2 and L3 (recommended: each kept as it
  is; `first()` and `last()` give a lens at the edge key, made when
  called).

**4. Views owned** (data's half of `data-views.1`).

- **A lens owns nothing and ends nothing**: it keeps nothing
  (data-lens.1), so a view made on a lens cannot belong to the lens, nor
  to its root lens. It belongs to the scope current when it is made, as
  every node does today (`DataNode`'s constructor joins
  `currentScope()`): a render mount, a component, and by L8's pick a
  scope the app makes. A link made by `connect` joins that scope too.
  Outside any scope a view lives until its own `dispose()` or its
  source's (L2 keeps `dispose()`).
- **When it ends, and no sink after.** A scope's end disposes what it
  owns, in order, and completes past a throw (one AggregateError,
  kernel/scope.ts). Each dispose cuts off every view whose rows come
  from it (SCHEDULE clauses 2b, 4 and 7, VERSION 6): held, settled in no
  later commit nor in the one in flight if it has not settled there, its
  functions never called again, its reads its last state, and an attach
  on it told nothing after its first state. So no sink of an ended view
  is called after the end, by the clauses as they stand: the build adds
  no rule, only the tests that show it holds for every way a lens makes
  a view.
- **A handler's call** (fero's half; SURFACE 2.7's `ctx.signal`) is
  fero's: under L8's pick fero runs each call in a scope of data's and
  ends it with the call.
- **The check** is E-55 claim 26's shape on data's own engine: views and
  links made in scopes ended at random points (between commits, inside a
  batch, inside an effect, inside a take): 0 calls after the end (E-55:
  59,958 view sinks; E-56 probe 4: 59,941), with the first build's leak
  planted (E-55's `viewleak`: 22,539 calls after the end) turning it red.

**5. SCHEDULE.** Under the recommended picks the lens changes no
numbered clause, and SCHEDULE_VERSION stays 6:

- Clause 2 (reads): `get()` reads as `[value]` does today.
- Clause 4 (effects last, isolated, and the cut-off): a link is an
  effect, as a sink is. The clause's words "tap fns" name a verb that
  goes; the rule is unchanged.
- Clause 6 (origins): `connect(fn)` declares none, as part 1's function
  form; the object form keeps its own (L7).
- Clause 7 (snapshot then deltas): `connect(fn)` is attached as sinks
  are (`attachSettled`): its first call at once between commits, at the
  batch's commit inside a batch, with the current commit inside an
  effect (L4's pick (a)).
- Clauses 8, 10 and 11: `c.diff` is the batch's; writes through a lens
  are today's writes; rows handed out are frozen as part 1 does. Clause
  11's words "sink()" stay true while the object form keeps its name
  (L7).
- Clauses 1, 3, 5 and 9 are not touched.

A pick that changes a clause rides `data-contract.2` ("SCHEDULE_VERSION
5 is published first, and the merge contract then raises the schedule
version again, in both repos together"): L4's (b) changes clause 7, and
L11's (b) may touch clause 10. Clause 4's and 11's stale words, if any,
are fixed in that same bump, not before. `schedule.test.ts` changes its
spellings only (item 7): every assert stays, and fero's `test:contract`
keeps riding it.

`RESERVED` (contract/index.ts) is not a clause, but its meaning changes:
today it lists the names a property read gives as built-ins and
operators; under D2 no name hides a key, so it lists the names a call
takes as a verb or an operator. Its members follow the picks (`tap`
goes; `update` goes with L3's (a); `sink` stays while the object form
does, L7; `at` comes), and both `Reserved` unions with it.
`exportContract()`'s shape is unchanged, so `SCHEMA_VERSION` stays.

**6. Questions for the owner.** Each is asked once, with its options,
their cost and a pick. The build takes the pick unless the owner
answers otherwise.

*Answered 2026-12-25: the owner took every pick, L1 to L11 (fero's
decision V5-86; it was numbered V5-85 until it reached fero's v5). The
build goes on with B3 and B4 as the picks say.*

- **L1. What `get()` gives in data.** The record has `await
  lens.get()` (V5-12 pick 11), for fero, where a read may take a trip;
  data has none. (a) The value now, as `[value]` gives it. `await
  lens.get()` still works, so code written for fero's lens runs. Cost:
  data's type says `T` where fero's says `Promise<T>`, and an `await` on
  a row whose `then` is a function calls it. (b) A promise of the value.
  Cost: a microtask a read, and render, `rowOf` and the tests read in
  sync through something else. **Pick (a)**: a read in data is always
  here, and a promise adds a turn and gives nothing.
- **L2. The forms the record does not name**: `[value]`, `[node]`,
  `snapshot()`, `each(fn)`, `rowCount()`, `first()`, `last()`,
  `mirror()` and a mirror's `set(view)`, `dispose()`, `rowOf`,
  `versionOf`, `handleFor`; and the traps that read rows (`in`,
  `Object.keys`, spread, `for…of`). (a) Each kept as it is, on a lens
  where it is on a handle today; the traps go, since a lens is an
  address (`'k' in d` is false, `Object.keys(d)` is empty, spreading
  throws). Cost: `snapshot()`, `[value]` and `get()` are three spellings
  of one read. (b) As (a), but `snapshot()` and `[value]` go. Cost: about
  1,400 uses in tests, render, devtools and fero's world monitor change,
  and render needs a private read. (c) As (a), with the traps kept. Cost:
  a lens reads rows through `in` and `Object.keys`, which an address
  should not. **Pick (a)**: each has users (fero's client uses `each`,
  its server `[node]` and `dispose()`, its world monitor `[value]`), and
  `get()` is still the read the record names.
- **L3. Which writes stay.** LENS 2.5 keeps `lens.set(v)` and
  `remove()` at a path and drops `f.data.set(k, v)` as a third spelling.
  (a) `set(v)`, `remove()` and `raf()` at a path; `insert`, `patch`,
  `ingest`, `promote` on a source's root; `set(k, v)` and `update(v)` go
  (`d.at(k).set(v)`, `d.k.set(v)`); assignment and `delete` keep
  throwing. Cost: every `set(k, v)` and `update(v)` line changes (the
  first-app example, README, most tests). (b) As (a), with `set(k, v)`
  kept beside `set(v)`. Cost: two spellings, and `set`'s second argument
  can never be options, as it is on fero's lens (`set(v, { if })`). (c)
  As (a), and assignment writes (V5-12 pick 6's untyped spelling). Cost:
  a new way to write, which cannot be typed (LENS 2.1). **Pick (a)**: one
  spelling a write, as LENS 2.5 chose, and the second argument stays free.
- **L4. When `connect(fn)` first calls `fn`.** The record's rule is a
  microtask after `connect()` returns, so `fn` can end its own link
  (V5-13 pick 2, rule 3; E-56 probe 4: 17 of 17 lifetime cases). (a) At
  once, inside `connect()` (at the batch's commit inside a batch), as
  data's sinks are told today. No clause change. Cost: inside the first
  call a `const h = d.connect(…)` is not set yet, so code ends its link
  from a later call. (b) A microtask after `connect()` returns. Cost:
  clause 7 changes, so it rides `data-contract.2`, which waits for the
  owner to publish SCHEDULE_VERSION 5's work; commits made before the
  microtask fold into the first call. **Pick (a)** for this step: no
  clause change; a move to (b) goes with the one bump.
- **L5. What `c` holds where the lens is one value** (a path, or a
  scalar view). V5-15 pick 1 sets when a call comes, not what `c` holds.
  (a) `c.first`, `c.origin`, and `c.diff` with one entry: the row's key,
  `value` and `prev` read at the lens's path, the row's `version`;
  `c.recs()` and `c.text()` the records relative to the lens, as
  `connect([], …)` at a path gives them today. Cost: one entry made a
  call. (b) `c.first` and `c.origin` only. Cost: a reader that wants the
  value before keeps it itself. **Pick (a)**: one shape of `c`
  everywhere, and `prev` is what a field's reader wants.
- **L6. The link in data: its handle and its ends.** fero's handle has
  `value`, `ready`, `closed`, `cursor`, `disconnect` and the loop; its
  ends are `disconnect()`, `{ signal }`, `{ until }`, `break` and the
  count (CONNECT 2.1 and 2.3). (a) `connect()` gives `{ value,
  disconnect }` and is a loop; `value` throws after the end (V5-16 pick
  1); a link ends at `disconnect()`, `{ signal }` (one listener a signal,
  a set of links), `break`, or the end of the scope it was made in (as
  today). (b) As (a), plus `ready`, `closed` and `{ until }` with
  CONNECT 2.3's shape check. Cost: three more words that data alone
  barely needs: its state is always here, and only a broken backed
  source fails a link. (c) As (a), without `connect()` with no function.
  Cost: no loop in data. **Pick (a)**.
- **L7. Today's other `connect` forms, and the object form of `sink`.**
  `connect(records)` (compat's permanent v2 profile), `connect(anchor,
  fn)` (v2 records at a path; the anchor does nothing), `connect(obj,
  prop)` (fero's world monitor and its perf addon use it; LENS 4.5's own
  example for data alone); `sink({ apply, init, wantsOrder, origin })`,
  part 1's open point. (a) Keep `connect(records)` and `connect(obj,
  prop)`; drop `connect(anchor, fn)` (`connect(fn)` with `c.recs()` does
  its job); the object form stays `sink(obj)` until part 1's point is
  answered. (b) Keep all three. Cost: `connect` has six forms. (c) Drop
  all three. Cost: compat's profile and fero's monitor need another way.
  **Pick (a)**.
- **L8. What owns a view made on a lens.** Today a view joins the scope
  current when it is made (a render mount, a component) and ends with
  it; elsewhere it lives until its own `dispose()` or its source's; data
  exports no way to make a scope. (a) As today. Cost: outside render,
  app code ends each view by hand, and fero's handler run tracks the
  views it makes. (b) As today, plus one public call that runs a
  function in a new scope and gives back its end (its name is the
  owner's); fero runs a handler's call in one. Cost: one new public
  name. (c) A view ends when its last link ends. Cost: a view with no
  link has no owner, and a new rule for how long a view lives. **Pick
  (b)**: it gives data alone what `data-views.1` says, with the kernel's
  scopes as they are.
- **L9. `changes()` and `past(pos)` in data.** (a) Not on data's lens:
  a call throws, naming that data keeps no log; `data-lens.2` would read
  "get and connect with disconnect; changes and past where a log is".
  Cost: the ledger row's words change. (b) In data's types, filled only
  by a source whose backing gives a log, refused elsewhere. Cost: the
  types offer verbs that throw on every plain source. (c) A log in data.
  Cost: memory a write, and what V5-12 pick 8 kept out of data. **Pick
  (a)**: nothing calls them on data's lens (fero's lens is its own), and
  since a name is a key until it is called, adding them later breaks
  nothing.
- **L10. DOM bindings on a path lens.** Today `text()`, `bind()` and an
  element prop given a path read again in every commit of the source,
  and call their function each time (D1's review: 10,000 such bindings
  at about 1,950 times a bare write). (a) Read through the path's link:
  run only in a commit that changes the value there (data's rule).
  Cost: a binding's function is called fewer times, which changes
  render's promise "recompute on the view's commit". (b) As today. Cost:
  the bindings' cost stays. **Pick (a)**.
- **L11. A key named `__proto__`.** fero's leader refuses it, at `at()`
  too (V5-15 pick 6); data keeps it as an own field today, and ANYPATH
  lists it among data's own path holes, for data's owner. (a) As today:
  the lens passes it like any key. (b) Refused by `at()` and as a step.
  Cost: a write that works today throws, and maybe a clause 10 change
  (`data-contract.2`). **Pick (a)**: the lens changes no write; data's
  holes stay their own list.

Not asked, since a pick above settles it or no meaning changes: the
texts of the errors follow data's form (`data: …`, naming the way) and
are listed for the owner at the review; the shipped type names `Data`,
`ReadonlyData`, `OrderedData` and `Mirror` stay, now typing a lens.

**7. The plan of the build.** Each sub-step is one commit or a few, and
each is green alone: `npm test`, `npm run typecheck`, `npm run perf`
(m7 from B2), `node contract/build-id.mjs --check`, and fero's suites
against this tree for each change to the api, kernel or seam. The base
is 8e86153. A bug fix found on the way ships with the test that catches
it, red on the code before.

- **B1. Readings before any code.** Today's handle with m7's method
  (below): a step's cost, bytes kept a key one and two deep, a kept
  handle's verb, a write through steps. They are the "today" column,
  written down before the lens exists. m1 to m6 are read on the base
  beside each sub-step's tip, taking turns, not once here.
- **B2. The lens beside the handle** (api/lens.ts, not exported yet):
  steps, `at()`, the probe names, symbols, printing, `get()`, the writes
  (L3), operators on a root and the dedup cache on the node; m7 joins
  `npm run perf`. Tests:
  conformance/lens.test.ts, seeded, over a plain source, an array-born
  one and a backed one: random paths one to four deep, reads and writes
  through the lens on one runtime and through today's handle on a twin,
  equal after every write, inside batches and takes too; plus each item
  of item 2 by hand. Plants that must turn it red: a step that keeps its
  child (m7's bytes line); `at()` keeping a number a number (the
  array-born seeds); a symbol let through `at()`; `then` or `toJSON` as a
  step (the `await` and JSON cases); `get(k)` as a key step; an
  operator allowed at a path; a write's path one step short at depth 2.
- **B3. The read verbs**: `connect(fn)` on a root (part 1's sink code),
  at a path and on a scalar (D1's `connectKey`, data's rule), `connect()`
  and the loop, `disconnect`, `{ signal }`, the scope end (L4 to L7).
  Tests: seeded links at every depth over seeded writes at every depth,
  against a model that folds today's `connect([], …)` records and states
  the rule outright (above, at, below, beside); E-56's 17 lifetime cases;
  every end twice and in each order. Plants: a link told of a write
  beside it; one told of a write above that left its value the same
  object; `disconnect()` twice throwing or leaving a listener; a
  listener a link on one signal (counted); a `break` that leaves the
  link live; a path link's value not frozen.
- **B4. Views owned** (L8): the seeded check of item 4, and the scope
  call with its types if L8's (b) is taken. Plant: a view that does not
  join its scope (E-55's `viewleak`).
- **B5. A lens told apart where a handle is today**, both forms
  accepted, no behaviour change: render's `isView`, `nodeOf`,
  `readerOf`, `vnodeEq`, `staticProp`, `bindAttr`, its `raf(target)` and
  the `on…` listener check; render/builders.ts' `isViewLike` and
  `isPropsObject`; jsx's `isViewLike` and its function child (a render
  prop); devtools' `resolveNode`; ops/reactive.ts' `reactiveArg`; the
  api's `operatorCall`, `rowOf`, `setRowOfArg` and `$`'s refusal. Each
  checks data's private symbol before any `typeof … === 'function'`.
  Tests: a lens given to each. Plant: the `on…` check before the brand,
  which binds a lens as a listener.
- **B6. The switch** (breaking): `$()`, `backed()`, `handleFor()` and
  the operators give lenses; the handle goes, and its code moves to the
  test side (conformance/model/handle.ts, out of the main entry's cone)
  as B2's and B3's model; `tap`, `sink(fn)`, `get(k)` and the forms L2,
  L3 and L7 drop go. With it, in the same commit: every test moved to
  the lens's spellings (schedule.test.ts's asserts unchanged); m5's
  `tap(() => {})` below each view becomes `values()`, also a view whose
  rows are its parent's, so the copy counts stay exact, and the base is
  read again on that shape; m6 makes each reader's lens and each
  writer's leaf lens before it times, so it times the index and not the
  steps; `RESERVED` and both `Reserved` unions; the shipped types
  (public.d.ts, jsx-runtime.d.ts and devtools.d.ts where they name a
  handle, surface.ts, the `check.public.*` fixtures: a typed lens after
  E-55 claim 5's sketch, its lines that must not compile as biting
  negatives; still four programs); compat with no code change
  (`connect(records)` reaches `V2RecordSink` as today); README,
  the repo's guide, STATUS.md; the site's sections (eight of them use the
  handle), `site/lib` and
  `site/gen` made again (tracked while the repo's Actions are locked),
  the audit at 0 problems where a browser can run it; examples/first-app
  (`get(key).set`, `get(key).remove()`, `set(key, row)`, `[value]`) and
  its check ending `ok first-app`; BUILD_ID; `npm run pack:check` (one
  module more: 48 files, 41 of them `dist` modules).
- **B7. DOM bindings on a path** (L10's (a)): `text()`, `bind()` and
  element props given a path read through its link. Tests: a binding's
  function counted against a model of data's rule. Plant: the binding
  told in every commit.

**Speed lines**, fixed now from the record's numbers. Method (E-55's
`bench/step.mjs`): keys spread as row (j × 7919) mod N, 200,000 ops a
way, the median of 5 rounds, the ways interleaved, a full GC before each
round; a step's share is (two steps and a read, less the direct read) /
2. The direct read is the source node's `get(k)` and the field read,
with no handle; the direct write the node's `write` the verb turns into.
Judged in a new gate, perf/m7-lens.ts, beside the six:

| Line | Bar | From |
|---|---|---|
| bytes kept a key, 100,000 keys stepped and read, one and two deep | ≤ 16 B (prototype 0 to 0.3; today 318, and 990 to 1,333) | E-55 claim 2 |
| a step's share, one key again and again, at 10^3, 10^5, 10^6 rows | ≤ 150 ns (prototype 49 to 99) | E-55 claim 1 |
| a step's share, keys spread, at 10^3 and 10^5 | ≤ 150 ns (54 to 67; 95 to 236, median 116) | E-55 claim 1 |
| a step's share, keys spread, at 10^6 | recorded, not judged (162 to 222, median 205: the record's one missed cell) | V5-12 pick 10; its amendment |
| `d.at(k1, k2).get()` over the direct read, keys spread at 10^3 and 10^5 | ≤ 300 ns, the bar of the two steps it stands for (data's `at` passes the root's `Proxy`; the record's −79 to +33 is the no-`Proxy` `f.at`) | E-55 claim 1 |
| a kept lens's `get()` and `set(v)` over the direct call | ≤ 200 ns (−63 to +24) | E-55 claim 1 |
| a write through two steps over the direct write | ≤ +1.0 µs (+0.18 to +0.73) | E-55 claim 3 |
| a write through a kept lens over the direct write, at 10^3 and 10^5 (10^6 recorded: the record's edge) | ≤ +0.3 µs (−0.03 to +0.42) | E-55 claim 3 |
| `connect(fn)` on a root: a commit's delivery | within 1.10 times part 1's `sink(fn)`, the same code. Against no sink it is recorded: part 1 reads about 0.3 µs over an object sink (its open point on read costs), where the record's bar is 198 ns | E-55 claim 10 (92 to 198 ns; data's own delivery 63 to 122); part 1's finding |
| a link at a path: a commit that changes its row | ≤ 198 ns over D1's reader of that key, with `c` made only when read | E-55 claim 10 |
| 10,000 path links on 100,000 rows over none | ≤ 1.3 (m6's bar, on the lens form) | data-paths.1; E-55 claim 8 |
| (B7) 10,000 DOM bindings on paths of one source over none | ≤ 1.3 (today about 1,950) | D1's review |
| m1 to m6 | not slower: each passes with no ceiling moved, and base against tip, three rounds each taking turns, the tip's median within 1.10 times the base's for each judged number, a second set of three deciding any number over (both written down) | D1's readings (rounds taking turns, a second set); the 1.10 is fixed here |

A bar missed after real speed work is not moved: the readings are
written down, and a looser bar is the owner's (as D1's frame said).

**What fero changes** (in fero's own step, its pin moved after AD, as
SURFACE 6 says; data's tree is linked for the suite runs):

- client/src/data.ts: `d.sink((_v, c) => …)` becomes `d.connect((_v, c)
  => …)`; it sees the same calls under L4's (a). `d.each`, `rowOf`,
  `versionOf`, `lane(d)`, `$({}, { runtime, name })`, `Commit` and
  `HotRecord` are unchanged under L2's (a). Its own `freeze` stays.
- server/backing.ts: `backed(b, { runtime, name }) as Data` with
  `ReadonlyData` stays (the name now types a lens); `d[node].broken` and
  `.disposed` stay (`[node]` is a symbol, not a step); `dispose()` at
  close stays (L2's (a)). The data an app gets through `data(name)` is a
  lens: its `get(k)` becomes `at(k)`.
- server/test/backing.test.ts, world/outputs.ts (`connect(anchor, 'v')`,
  `[value]`, `dispose()`, the operators) and perf/addon/server.ts
  (`sum().connect(box, 'v')`, `$`, `rowOf`): unchanged under the picks,
  but for any `get(k)`.
- fero's own lens (client/src/lens.ts) is fero's, and its `test:contract`
  keeps riding conformance/schedule.test.ts.

### fero's slice 4, part 2: the lens, B1: today's handle, read before the code

B1 of the frame above: the "today" column of the speed lines, read on
today's handle by m7's method before any lens code exists. The method is
perf/m7-lens.ts (its header says it in full, and lists what it decides
where the frame leaves a choice open). In short: E-05's small row (m6's),
one object-born source a size on a runtime of its own, promoted; 200,000
operations a way; keys spread as row (j × 7919) mod N, or one key (the
middle row) every time; the median of 5 rounds, the ways taking turns, a
full GC before every sample, each way warmed first; every write a commit
of its own, of a small integer never written before. The direct read is
`src.get(k).n` on the source node, the direct write `src.write(k, ['n'],
v)`. A step's share is (two steps and a read, less the direct read) / 2.
On a tree with no api/lens.ts the gate reads the direct calls and today's
handle only, judges nothing and exits 0.

Read on the 4-core box under its perf lock, on the tree at 8e86153 (the
base; this commit only adds the gate to it), three runs; each cell gives
the three runs' medians, lowest to highest, and their median. ns unless
marked. Today's handle steps by property (`d[k].n[value]`); its key verb
is `d.get(k).get('n')[value]`; its kept verb is a kept child's `[value]`
and `update(v)`; its write through steps `d[k].n.update(v)`. Its child map
is warm after the first sample (every key met in the warm-up or the first
round), so from then on each of its steps is a map lookup.

| line | 10^3 rows | 10^5 rows | 10^6 rows |
|---|---|---|---|
| direct read, one key | 9.6 to 19.9 (10.6) | 9.1 to 13.5 (9.3) | 7.9 to 11.5 (9.4) |
| direct read, keys spread | 13.5 to 17.2 (14.7) | 124 to 157 (128) | 246 to 349 (262) |
| direct write, one key | 454 to 482 (479) | 481 to 519 (499) | 660 to 750 (719) |
| direct write, keys spread | 467 to 484 (474) | 1,290 to 1,396 (1,314) | 1,907 to 2,067 (2,032) |
| a step's share, one key (bar ≤ 150) | 76 to 82 (78) | 84 to 85 (85) | 86 to 93 (93) |
| a step's share, keys spread (bar ≤ 150 at 10^3 and 10^5) | 119 to 134 (120) | 418 to 642 (450) | 645 to 684 (662) |
| `get(k).get('n')` over the direct read, keys spread (the lens's `at(k, 'n')`: bar ≤ 300 at 10^3 and 10^5) | 255 to 295 (262) | 835 to 996 (909) | 1,286 to 1,478 (1,423) |
| a kept child's `[value]` over the direct read (the lens's kept `get()`: bar ≤ 200) | 61 to 68 (68) | 75 to 79 (77) | 81 to 92 (87) |
| a kept child's `update(v)` over the direct write (the lens's kept `set(v)`: bars ≤ 200 and ≤ 300 at 10^3 and 10^5) | 168 to 196 (183) | 807 to 985 (977) | 138 to 251 (205) |
| two steps and `update(v)` over the direct write, keys spread (bar ≤ 1,000) | 506 to 587 (559) | 1,058 to 1,344 (1,213) | 1,372 to 1,766 (1,667) |

Bytes kept a key (100,000 keys stepped and read once each, every row
frozen before, a full GC before and after; the same in all three runs):
the direct read 0.1 B; today's handle one deep (`d[k][value]`) 380.7 B,
two deep (`d[k].n[value]`) 1,052.7 B (bar ≤ 16; the record read 318 and
990 to 1,333).

What these say before the lens is built:

- With one key, a step of today's handle is a map lookup and reads 76 to
  93 ns: under the bar already, at every size. With keys spread its share
  grows with the rows (120, 450 and 662), past the bar at 10^5 and 10^6:
  the child map it keeps is the cost there (a map of 10^5 or 2 × 10^5
  children, each a Proxy with its own child map). The lens keeps none, so
  its step costs what one step makes, whatever the rows; whether that is
  under 150 ns at 10^5 is what B2 must show.
- Its write through two steps (1,058 to 1,766 over the direct write at
  10^5 and 10^6) is already past the +1.0 µs bar.
- A kept child's `update(v)` reads 807 to 985 ns over the direct write at
  10^5, against 138 to 251 at 10^3 and 10^6; the gap repeats in each run
  and was not looked into (it is the handle's, which B6 removes; the
  lens's kept `set(v)` is judged at 10^5 on its own reading).
- A trial run before these counted each write way's values up from 10^9,
  past V8's small integers, so each write turned the row's field into a
  boxed number; the gate now counts from w × 10^8 (under 2^30), and only
  the three runs after that change are given here.

### fero's slice 4, part 2: the lens, B2: the lens beside the handle, as built

B2 of the frame above. The lens lives in api/lens.ts, and no entry
imports it: `lensOf(node)` makes a root lens, and only the tests and
perf/m7-lens.ts call it. The handle is unchanged. So the main entry's
cone gains only what the lens needs the other modules to know:
kernel/node.ts' `LENS` (data's private symbol), `lensAt(x)` and the
`LensAt` it gives (a lens's node, source and path, and `read()`, the
value at it now), and `DataNode.lensViews`, the dedup cache of a node's
operators called through a lens; ops/reactive.ts tells a lens at a path
by `LENS`, as a reactive argument. The build id moves with them.

**What is built**, item 2 of the frame, each as the frame gives it:

- Steps: a property read gives a new lens one key down, a Proxy over a
  new function, one handler for every lens. A lens keeps no child map and
  no method cache, so `d.k !== d.k`, and reading many keys keeps nothing.
- `at(...keys)`: the same lens as the steps, all keys at once. A number
  becomes its text; any other key throws, naming its place.
- A name is a key until it is called: a call takes the last step as the
  verb, on the lens above it (`d.a.set.set(5)` writes the field named
  `set`). A call on a root lens throws.
- The seven probe names (`then`, `toJSON`, `constructor`, `$$typeof`,
  `asymmetricMatch`, `nodeType`, `subscribe`) read undefined, so `await
  d` gives the lens back and `JSON.stringify` skips it; a key so named
  takes `at()`.
- Symbols are not steps: `[node]`, `Symbol.toPrimitive` and Node's
  inspector are data's; every other symbol reads undefined.
- Printing: `typeof` is 'function'; `String(d)` and `console.log(d)`
  print `[data <op>#<id> .<path>]`, the handle's text.
- `get()` is the value at the lens now (L1's pick), read as the handle's
  `[value]` reads it and handed out frozen; any argument throws, naming
  the key step it may have meant.
- Writes, each the write the handle makes: `set(v)`, `remove()` and
  `raf()` at a path below a source's root; `insert`, `patch`, `ingest`
  and `promote` on a source's root. On a backed source each throws, as
  the handle's do; on a view each throws, naming it a derived projection.
  `update(v)` and `tap()` throw, naming what takes their place.
- Operators on a root lens, a source's or a view's: the view the handle
  makes, and its root lens. The dedup cache is the node's, so two lenses
  of one node share it, and a held view is made again. At a path an
  operator throws (operators on a partition come with D3).
- A lens at a path given to an operator is a reactive argument: its
  node, its row (for `bindParam`'s row reader), and an identity of its
  node and address, so two lenses of one address share one view.

**How a step is made, and why.** The first build held a lens's node,
source and path in an object on its target, a new path array a step. It
missed four lines at 10^5 rows (a step's share 173 ns, `at().get()` 428,
a kept `set(v)` 457) and one at 10^3 (a kept `set(v)` 215). Two causes,
each read before it was cut:

- Bytes. At 10^5 rows with keys spread, an object made costs about 0.8
  to 1 ns a byte (three lens-sized objects beside the direct read cost
  300 ns more at 10^5 and 60 ns at 10^3). A step made about 240 B. Now
  the target holds the address as a chain: its key, and the target one
  step up (the root's key is its node and source). A step makes three
  objects (the bound function, the property block its three symbols
  fill, the Proxy), about 120 B, and the path is walked when a verb
  needs it.
- A fresh path a write. The source keeps a write's path in its delta, so
  a new array a write is promoted with the delta; the old generation
  grows and incremental marking starts, at every write. One field below
  the row (the common write) now takes one frozen path a field name,
  made once and shared (at most 1,024 names); a longer path is kept on
  the target the first time it is written. B1's open gap (the handle's
  kept `update(v)` at 10^5, 807 to 985 ns) has the same shape: the
  handle makes a new path a write too (writeTarget's slice). That is the
  likely cause; it was not measured on the handle, which B6 removes.

Tried and left, each slower or bigger by the same readings: a target
whose prototype holds the inspector (about 50 ns a step more); a bound
function over a base with its own prototype (V8's slow path); a closure
as the target; a call with bound arguments and no `apply` trap (more
bytes a step). Two forms would make fewer bytes: a verb's name sharing
its parent's target, or one target with a handler a lens. Each changes
the frame's step ("a Proxy over a new function, one handler shared by
every lens"), so neither is built: that choice is the owner's.

Decided (the frame leaves these open):

- The address is a chain on the target: each step's key and the target
  one step up, a root's key its node and source. `lensAt(x)` makes its
  `LensAt` when asked, so the lens keeps none.
- `at()` with no keys gives a new lens over the same target (no step).
- A write's path: one field below the row, a frozen path shared by every
  lens of that field name; a longer one kept on the target once made.
- A key of digits at an array-born source's first level is its minted
  number, as the handle takes it; the source's `ordered` flag says so,
  and no order is made real.
- `get()` on a scalar view's path throws at the read, as the handle's
  `[value]` does, not at the step.
- A handle given to a lens's operator goes as it is (a set operator's
  operand); B6 makes every operand a lens.
- m7's bytes line is stricter: a lens way steps every key from one root
  lens. The first form made a root lens a key, so a step that kept its
  child on its parent showed nothing.
- m7 does not join `npm run perf`: two lines miss at 10^5 (below).

**Not built**, each waiting on an open question: `[value]`, `snapshot()`,
`each()`, `rowCount()`, `first()`, `last()`, `mirror()` and a mirror's
move, `dispose()`, and the traps that read rows (`in`, `Object.keys`,
spread) (L2); assignment and delete, and `set(k, v)` (L3); `connect()`,
`sink()`, `disconnect()` (L7, and B3's read verbs); `changes()` and
`past()` (L9); a key named `__proto__` (L11). A call of one throws,
naming that it is not a verb of the lens yet; the traps and assignment
fall to the step's own function, so they change nothing of data.

**Tests** (conformance/lens.test.ts, 13 tests, about 1 s). Two seeded
runs, each a lens world and a handle world on twin runtimes: an
object-born and an array-born source (40 seeds of 60 steps each) and a
backed one (30 seeds of 40 steps, the reference backing, read after each
take and from inside it), each with a filter, a map, an order, a sum, a
length, a union and a filter whose bound is a lens at a path. Paths one
to four deep, built of steps and `at()` calls mixed, number keys given
to `at()` as numbers; set, remove, insert, patch and ingest, in batches
too; after each, the two worlds read the same values and errors, and
their sources commit the same batches, keys and paths compared with
their types. Then each item of item 2 by hand, eleven tests. Each plant
of the frame, put in a copy of this tree, turned it red:

| plant | red in |
|---|---|
| a step keeps its child | the step test (identity), and m7's bytes line: 484.7 and 812.7 B a key against 16 |
| `at()` keeps a number a number | both seeded runs (an object-born seed reads the wrong row; an array-born one commits a number in a path), and the `at()` test |
| a symbol let through `at()` | the `at()` test |
| `then` or `toJSON` as a step | the probe names test (`await`) and what-a-user-sees (JSON) |
| `get(k)` as a key step | the `get()` test |
| an operator allowed at a path | the operators test |
| a write's path one step short at depth 2 | both seeded runs, and the name-is-a-key, `get()`, writes and reactive-argument tests |

**m7** (perf/m7-lens.ts), three runs on the tip, the box under its perf
lock. Each cell: the three runs' medians, lowest to highest (and their
median). The base is today's handle on 8e86153, B1's readings above,
each line's counterpart named there.

| line (bar) | rows | base: today's handle | first build | tip |
|---|---|---|---|---|
| 1. bytes kept a key, one deep (≤ 16 B) | 10^5 | 380.7 | 0.2 (the first form of the line) | 0, 0, 0 |
| 1. bytes kept a key, two deep (≤ 16 B) | 10^5 | 1,052.7 | 0.1 (the first form) | 0, 0, 0 |
| 2. a step's share, one key (≤ 150) | 10^3 | 76 to 82 (78) | 86.7 | 59.8 to 64.9 (62.4) |
| | 10^5 | 84 to 85 (85) | 86.2 | 62.2 to 65.2 (64.1) |
| | 10^6 | 86 to 93 (93) | 83.1 | 62.3 to 74.2 (71.9) |
| 3, 4. a step's share, keys spread (≤ 150) | 10^3 | 119 to 134 (120) | 89.4 | 58.8 to 76.2 (71.2) |
| | 10^5 | 418 to 642 (450) | 173.2 FAIL | 124.3 to 148.3 (143.4) |
| | 10^6 (recorded) | 645 to 684 (662) | 267.6 | 273.4 to 286.8 (276.0) |
| 5. `at(k, 'n').get()` over the direct read (≤ 300) | 10^3 | 255 to 295 (262) | 205.4 | 117.4 to 155.8 (148.2) |
| | 10^5 | 835 to 996 (909) | 428.4 FAIL | 344.2 to 381.1 (371.8) FAIL each run |
| | 10^6 (recorded) | 1,286 to 1,478 (1,423) | 646.8 | 676.4 to 732.8 (693.4) |
| 6. a kept lens's `get()` over the direct read (≤ 200) | 10^3 | 61 to 68 (68) | 79.5 | 46.0 to 57.8 (57.6) |
| | 10^5 | 75 to 79 (77) | 67.3 | 56.2 to 67.3 (57.9) |
| | 10^6 | 81 to 92 (87) | 99.9 | 64.1 to 81.6 (65.6) |
| 6. a kept lens's `set(v)` over the direct write (≤ 200) | 10^3 | 168 to 196 (183) | 214.8 FAIL | 86.5 to 120.9 (96.7) |
| | 10^5 | 807 to 985 (977) | 456.6 FAIL | 195.6 to 253.7 (232.4) FAIL in two runs |
| | 10^6 (recorded) | 138 to 251 (205) | 1,049.7 | 309.9 to 411.2 (313.3) |
| 8. a write through a kept lens (≤ 300) | 10^3 | as line 6 | 214.8 | 86.5 to 120.9 (96.7) |
| | 10^5 | as line 6 | 456.6 FAIL | 195.6 to 253.7 (232.4) |
| | 10^6 (recorded) | as line 6 | 1,049.7 | 309.9 to 411.2 (313.3) |
| 7. a write through two steps over the direct write (≤ 1,000) | 10^3 | 506 to 587 (559) | 412.3 | 200.2 to 257.0 (221.6) |
| | 10^5 | 1,058 to 1,344 (1,213) | 509.3 | 182.7 to 395.8 (315.6) |
| | 10^6 | 1,372 to 1,766 (1,667) | 428.2 | 270.0 to 394.0 (297.4) |

Two runs before these, on the same code, gave line 5 at 10^5 389 and 397,
and line 6's `set(v)` at 10^5 187 and 266.

Later runs, after B5, on a busier box (load 2.7 to 3.5 on its 4 cores,
another job beside): three on B5's tree, then two each on B2's and B5's
taking turns. At 10^5 rows line 5 read 344 to 413 and line 6's `set(v)`
208 to 400, over in every run, as before; two more lines sat at their
bars and missed now and then, on both trees: lines 3 and 4 137 to 183
(over 150 in four runs of seven), and line 8 208 to 400 (over 300 in two
of seven, both on B5's tree, where B5 changes nothing the lens runs).
Lines 1, 2, 6's `get()` and 7 stayed within their bars (line 7 at 10^6
read 666 once). So at 10^5 the lens is
at or past four of its bars on a loaded box, two of them every time.

**Two lines miss at 10^5, after the speed work above, and the bars
stay**: `at(k, 'n').get()` (344 to 381 against 300) and a kept lens's
`set(v)` (196 to 254 against 200). `at()` is two steps (the name `at`
and its call's keys) and a read, and its keys list is kept on the step it
makes; at 10^5 rows, keys spread, that is the bytes' cost. The kept
`set(v)` is the source's write, the shared path, and the call's step (the
name `set`). Each is the owner's: a looser bar, or one of the two forms
above that make fewer bytes. Until then m7 is not part of `npm run perf`;
it runs alone (`node --experimental-strip-types --no-warnings
--expose-gc perf/m7-lens.ts`) and exits 1 while a line misses.

**m1 to m6**, base (8e86153) against the tip, three rounds taking turns
under the perf lock; each judged number is the median of its three
rounds, and a number over 1.10 times the base had three more rounds.

| number | rounds 1 to 3: base, tip (tip/base) | rounds 4 to 6 | a third set, 6 rounds |
|---|---|---|---|
| m1 chain/bare ratio | 1.621, 1.498 (0.92) | | |
| m1 bare, µs a write | 0.689, 0.832 (1.21) | 0.689, 0.758 (1.10) | 0.708, 0.717 (1.01) |
| m1 chain, µs a write | 1.147, 1.229 (1.07) | | |
| m2 brush, ms a step | 0.177, 0.179 (1.01) | | |
| m2 batch, ms a commit | 0.032, 0.037 (1.16) | 0.036, 0.035 (0.97) | |
| m3 frame-16, best of rounds, µs a record | 0.343, 0.387 (1.13) | 0.403, 0.446 (1.11) | 0.400, 0.359 (0.90) |
| m3 frame-16 with versions, best | 0.475, 0.383 (0.81) | 0.551, 0.528 (0.96) | 0.423, 0.524 (1.24) |
| m3 frame-16 at 10^6 keys, best | 1.631, 1.637 (1.00) | | |
| m4 B1 retention, B a record, batch512 / batch16 | 132.9 / 128.7, 133.1 / 128.9 (1.00) | | |
| m4 B2 update residual, B a record | -1.00, -1.09 (both under 64) | | |
| m4 B3 33 sinks over 1, best | 1.145, 1.232 (1.08) | | |
| m4 B4 32 suppressed sinks over 0, best | 0.451, 0.410 (0.91) | | |
| m4 B5 disposed hook over never hooked, best | 0.585, 0.569 (0.97) | | |
| m5 D1 to D4, ms (copies exact in every run) | 151.8 / 87.6 / 137.8 / 32.1, 151.8 / 94.5 / 146.4 / 32.9 (1.00 / 1.08 / 1.06 / 1.02) | | |
| m6 K = 10,000 over K = 0 | 0.836, 1.236 (1.48) | 1.166, 1.187 (1.02) | |

Read: every gate passed in every run but two, both m6's bar: the base in
round 5 (1.466) and the tip in round 6 (1.675), the box's noise (D1's
review read 0.805 to 1.282 on one tree; a single run here 0.44 to 2.23).
Four numbers were over 1.10 after rounds 1 to 3 and had three more. Two
of them stayed just over (m1's bare write 1.100, m3's frame-16 best
1.11), so a third set of six rounds took turns on the base, the tip, and
the tip with the cache kept in a WeakMap by node in place of the field
(the only change B2 makes to a node's shape): m1's bare write 0.708,
0.717 and 0.702 µs; m3's frame-16 best 0.400, 0.359 and 0.359; frame-16
with versions 0.423, 0.524 and 0.447 (over, where the first two sets
read it under, 0.81 and 0.96). Across the three sets the base's medians
of m1's bare write read 0.689, 0.689 and 0.708 and the tip's 0.832,
0.758 and 0.717; single runs of one tree move 10 to 25 percent. B2
changes no write path: a node made sets one more field to null, and a
view made asks `lensAt` of each reactive argument; the WeakMap form,
which adds no field, reads as the field form does within that noise. So the field
stays, where the frame puts the cache. By the rule's letter m1's bare
write and m3's frame-16 best were over after the second set; whether
that counts against B2, after the third set, is the owner's.

### fero's slice 4, part 2: the lens, B5: a lens told apart where a handle is, as built

B5 of the frame above. A lens is a function, so every place that takes a
handle today now asks data's private symbol (`lensAt`, kernel/node.ts)
before any `typeof … === 'function'` can take a lens for the user's
function. Both forms are taken; a handle behaves as before (the rest of
the suite), and a lens does what a handle at its address does.

**What is built**, by module:

- render/index.ts: `nodeOf` (a lens's node is its root's, as a child
  handle's is); `readerOf` (a lens reads as its `get()`); `isView`;
  `staticProp`; an element's props, where the view check now comes
  before the `on…` listener check, so a lens given to an `on…` key binds
  the attribute, as a handle there does; `raf(lens)`, which writes with
  `set(v)` as `raf(handle)` writes with `update(v)`; `component()` and
  `boundary()`, which refuse a lens as their function as they refuse a
  handle; and `vnodeEq`, which compares lenses by node and path, since
  two reads of one address are two lenses (a component or a boundary
  given a lens stands through a row update, as one given a handle does).
- render/builders.ts: `isViewLike` (a lens child is reactive text, a lens
  class value is bound) and `isPropsObject`.
- jsx/index.ts: `isViewLike`, `viewNodeOf`, a component's lens child
  (reactive text, as a handle child is, not passed on as a render prop),
  `For`'s row function and `ErrorBoundary`'s fallback (a lens is neither).
- devtools/index.ts: `resolveNode`.
- ops/reactive.ts: `reactiveArg` and `bindParam` already tell a lens (B2).
- api/index.ts: a handle's operator takes a root lens as its node (a set
  operator's operand) and a lens at a path as it is (a reactive
  argument), and `length(lens)` is no histogram; `rowOf` and `versionOf`
  take a root lens as the handle of its node and refuse a lens at a path
  as they refuse a child handle; `$(lens)` is refused as `$(handle)` is.
  `setRowOfArg`'s hook is unchanged: `bindParam` asks `lensAt` before it.

Decided (the frame leaves these open):

- `vnodeEq` compares two lenses by node and path, keys by `===` (the
  frame's words); a lens and a handle are never equal there.
- `raf(lens)` writes with `set(v)`.
- `versionOf` is told a lens too, though the frame's list names only
  `rowOf`: the frame's table says it refuses a lens at a path as it
  refuses a child handle.
- render's `component()` and `boundary()`, and jsx's `For` row function
  and `ErrorBoundary` fallback, refuse a lens: they are the other
  `typeof … === 'function'` checks in render and jsx, and each refuses a
  handle at construction.
- `rowOf` tells a lens after the raw nodes, so their reads pay nothing
  for it. The first form asked first, on every target that is no handle:
  a raw node's read went from 34.2 to 34.4 ns to 36.9 to 38.4 in the
  same runs (the median of 9 rounds of 2 × 10^6 reads, 10^3 keys). Asked
  last, three runs a tree: of a handle 68.7 to 75.8 ns on B2 and 60.8 to
  82.2 after; of a raw node 34.6 to 40.6 and 29.2 to 39.5.
- Left as they are: the operators' function slots (`filter`, `map`,
  `az`/`za`'s comparator, `reduce`, `some`/`every`, `tap`) and a handle's
  `sink(fn)` take any function, a lens too; none takes a handle today, and
  B6 decides what a lens is there. seam's `ingest`, `lane` and `wireSink`
  already take a function by `[node]`, so a lens resolves to its root's
  node there, as a child handle does.

**Tests** (conformance/lens-sites.test.ts, 8 tests, under the mock DOM):
each site is given a lens and a handle at one address, over twin
sources, and must give the same DOM after every write, the same rows and
refusals, or the same node. On the code before B5 all eight are red.
Each site's check, taken out alone in a copy of this tree:

| check taken out | red in |
|---|---|
| the frame's plant: the `on…` check before the brand | the first test (a lens given to `onclick` was bound as a listener) |
| `readerOf`'s | the first, second, builders and jsx tests |
| `isView`'s | the first, second and builders tests |
| `vnodeEq`'s (identity only) | the second test (a component given a lens was made again on a row update) |
| `raf`'s | the raf test |
| builders' `isViewLike` | the builders and jsx tests |
| jsx's `isViewLike`; the component child; `For`'s row function; `ErrorBoundary`'s fallback | the jsx test, each alone |
| render's `component()` and `boundary()` | the jsx test |
| devtools' `resolveNode` | the devtools test |
| the operators' arguments; `length`'s | the operators test, each alone |
| `reactiveArg`'s and `bindParam`'s (B2's) | the operators test, each alone |
| `rowOf`'s; `versionOf`'s; `$`'s | the last test, each alone |

Four checks change nothing a test can see, since what follows them
already gives the same answer: `nodeOf` and jsx's `viewNodeOf` (a lens
answers `[node]` with its root's node, as a child handle does),
`staticProp` (a lens is a function, never static) and `isPropsObject` (a
lens is not an object). They are there so that the brand comes first.

**m1 to m6**, base (8e86153) against the B5 tip, three rounds taking
turns under the perf lock, then three more for the one number over 1.10,
then six rounds taking turns on the base, B2 and B5:

| number | rounds 1 to 3: base, tip (tip/base) | rounds 4 to 6 | six rounds: base, B2, B5 |
|---|---|---|---|
| m1 chain/bare ratio | 1.643, 1.578 (0.96) | | |
| m1 bare, µs a write | 0.785, 0.790 (1.01) | | |
| m1 chain, µs a write | 1.181, 1.253 (1.06) | | |
| m2 brush, ms a step | 0.213, 0.198 (0.93) | | |
| m2 batch, ms a commit | 0.043, 0.046 (1.07) | | |
| m3 frame-16, best of rounds, µs a record | 0.424, 0.387 (0.91) | | |
| m3 frame-16 with versions, best | 0.506, 0.490 (0.97) | | |
| m3 frame-16 at 10^6 keys, best | 1.574, 1.646 (1.05) | | |
| m4 B1 retention, batch512 / batch16 | 133.0 / 128.8, 132.9 / 128.8 (1.00) | | |
| m4 B2 update residual | -1.09, -1.09 (both under 64) | | |
| m4 B3, B4, B5, best | 1.133 / 0.449 / 0.530, 1.130 / 0.370 / 0.522 (1.00 / 0.82 / 0.98) | | |
| m5 D1, ms | 158.3, 156.7 (0.99) | 180.8, 172.0 (0.95) | 157.2, 156.6, 157.7 |
| m5 D2 | 98.4, 101.2 (1.03) | 107.1, 105.3 (0.98) | 93.8, 91.7, 94.4 |
| m5 D3 | 154.0, 160.8 (1.04) | 173.7, 171.6 (0.99) | 151.1, 141.8, 144.9 |
| m5 D4 | 33.5, 44.6 (1.33) | 38.1, 42.4 (1.12) | 35.6, 32.9, 34.5 (0.97) |
| m5 copies | exact in every run | | |
| m6 K = 10,000 over K = 0 | 1.311, 1.084 (0.83) | | |

Every gate passed in every run but m6's bar on the base tree, twice
(1.524 and 1.311 against 1.3; the tip read 1.084, 1.114 and 0.790). m5's D4 was over after two sets (1.33, 1.12); the base's
own runs there read 31.8 to 49.5 ms. D4 times an owner's dispose, a
path B5 does not touch (its build calls the handle's operators, where
B5 asks `lensAt` of each argument, but the build is not timed), and
six rounds taking turns read it 35.6 on the base, 32.9 on B2 and 34.5
on B5. So no number is over at the end.

### fero's slice 4, part 2: the lens, B3: the read verbs, as built

B3 of the frame above, by the picks L4 to L7 and L9 (V5-86). The verbs
live in api/lens.ts, which no entry imports yet. The kernel gives them
two small things, and the build id moves with them: `attachSettled`
takes `owned` (false: the attach makes no hold in the current scope,
since a link holds its own), and a path reader's `apply(d, origin)` is
handed its commit's origin (kernel/paths.ts, `Runtime.withPaths`).
`PathRecords`, the records at a path that today's `connect([], …)` at a
child handle gives, moves from api/index.ts to compat/v2-records.ts, so
a lens's path link makes its `c.recs()` with the same code; seam's
`noBytes` is exported for its `c.text()`.

**What is built**, item 3 of the frame, by the picks:

- `connect(fn)` on a root lens: part 1's `sink(fn)` code (`commitSink`),
  `fn(value, c)` with part 1's commit object. Its first call comes at
  once between commits, at the batch's commit inside a batch (not told
  the batch), and with the commit in flight inside an effect: the attach
  is `attachSettled`'s, as a sink's is (L4 (a)).
- `connect(fn)` at a path: a reader of its row in the source's path
  index (D1's `connectKey`), so a commit that does not touch the row
  costs it nothing. It is called by data's rule: a write at or below the
  path when the value there is not the one it last gave (`Object.is`); a
  write above, only when the value there changed; a write beside it,
  never. The rule is stated outright: a write beside the path whose value
  there reads otherwise after it (only a write below a string or a
  number row can do that: it makes the row an object, and a read through
  a string reads the string's own methods) keeps the new value and
  calls nothing. `value` is the value at the path, frozen as every read
  freezes. On a view, the first key is a row key as the view gives it (a
  view whose keys are numbers takes `at(0)` or `[0]`).
- `c` at a path (L5 (a)): `first`, `origin`, and `diff` with one entry,
  `{ op, key, row, prev, path, version }`: `row` and `prev` are the
  values at the path, `path` the write's path below it (`[]` for a write
  at or above it), `version` the row's, `op` an add where the value was
  `undefined`, a remove where it is now, an update otherwise. `recs()`
  gives the records relative to the path as today's `connect([], …)`
  there gives them (by reference, frozen), `text()` their JSON. Each part
  is made only when read, and `c` is frozen.
- `connect(fn)` on a scalar view: called when its value changes
  (`Object.is`); the value is not frozen, as `get()` gives it (a scalar
  is no row); `c.diff`'s entry has no key.
- `connect()` with no function (or with options only) is a loop: `for
  await (const [value, c] of lens.connect())` gives the newest value each
  turn, with `c.first` and `c.diff` merged since the last turn (one entry
  a row, the first `prev` kept); a turn has no `recs()` or `text()`, and
  each throws naming `connect(fn)`. Commits made after `connect()` and
  before the loop starts fold into its first turn. `break`, or a throw
  out of the loop's body, ends the link. A handle made with a function is
  no loop.
- The handle is `{ value, disconnect }` for every form (L6 (a)).
  `disconnect` is bound and safe twice. `value` is the link's value (a
  root link's lens, the value a path or scalar link last gave, the value
  now for the records and the `obj[prop]` forms) and throws after the
  end, naming the ends. A link ends at `disconnect()`, `{ signal }`, a
  loop's `break`, or the end of the scope current when it was made;
  every end goes through one place and lets go of the others' holds.
  data holds one `abort` listener a signal, for the set of links on it,
  and drops it with the last; a signal that had aborted gives a link born
  ended, never called. `until`, `once`, `from`, `ready` and `closed` are
  refused, naming the ends data has.
- `connect(records)` and `connect(obj, prop)` stay, at a root and at a
  path (L7 (a)). The records form gives the records the handle gives
  and keeps its `origin`, `clone` and `initial`. `connect(obj, prop)`
  sets `obj[prop]` to the view's value at the attach and in each commit
  of the view on a root; at a path it is a path link under data's rule:
  set at the attach, then only when the value there is not the one it
  last set (the owner's list has the point). `connect(anchor, fn)` is refused,
  naming `connect(fn)` and `c.recs()`. `sink(obj)` stays on a root lens,
  the object form, until part 1's open point is answered; `sink(fn)` is
  refused, naming `connect(fn)`.
- `disconnect()` on a lens throws, naming the handle's; `changes()` and
  `past()` throw: data keeps no log (L9 (a)).

Decided (the frame leaves these open):

- A root link's `value`, and the value its `fn` is given, is the lens
  `connect()` was called on, an address still after the end.
- A link's own kernel subscription joins no scope (`owned` false); the
  link joins it, and its end leaves it. So a scope's end and
  `disconnect()` are one end, and a scope never holds an ended link.
- A first call that throws makes no link: the throw goes to
  `connect()`'s caller, as a sink's does.
- `c.diff`'s `op` at a path is read from the values there, so a field
  that comes is an add and one that goes is a remove, though the row's
  delta is an update.
- A loop's merged entry keeps the write's path when two turns' paths are
  the same, the common part when they differ, `[]` when none.
- `connect(fn)` takes `{ signal }` only; the records form also its own
  three options.
- The handle's `value` for the records and the `obj[prop]` forms reads
  the lens now, since those forms keep no value of their own.

**Tests** (conformance/lens-links.test.ts, 20 tests, about 0.8 s). The
seeded test runs a lens world and a handle world over the same steps,
40 seeds, object-born and array-born sources, 50 steps each: links at a
path one to four deep (on the source, a filter and a map), on roots and
on a sum, made between steps and inside a step's batch, ended now and
then (twice, at random). A path link of the source is checked against
the handle's `connect([], …)` at the same path, folding its records
from the value before to the value after, and against the rule stated
outright (a write above, at, below or beside the path, and whether the
value there is the object it was); a root link against the handle's
`sink(fn)`; the sum against its records. Over a backed source, 20 seeds
of takes against the handle's `connect([], …)`. The loop is seeded too,
its turns taken at random points. Then E-56's 17 lifetime cases, every
end twice and in each order (`disconnect()`, an abort, the scope's end,
a `break`), the first call's three moments, `c` at a path, a path link on
a view, the records and `obj[prop]` forms against the handle's, and the
refusals. Each plant of the frame, put in a copy of this tree alone:

| plant | red in |
|---|---|
| a link told of a write beside it (the beside rule taken out) | the seeded test |
| one told of a write above that left its value the same object | the seeded test, the backed test, the loop test |
| `disconnect()` twice throwing | lifetimes 1, 2, 2b; every end twice; the seeded test; the records form |
| an end that leaves its signal's listener | lifetimes 1, 2, 2b; lifetime 7; every end twice |
| a listener a link on one signal (counted) | lifetimes 1, 2, 2b; lifetime 7; every end twice |
| a `break` that leaves the link live | lifetime 5; lifetime 11; every end twice |
| a path link's value not frozen | the seeded test |

Found on the way, the owner's: data's reads freeze an array's items but
not a field named on the array (a write of a field below an array keeps
the array and sets the name on it, clause 10's law), so such a field
comes out unfrozen from today's `[value]` as from the lens; the test
checks the lens freezes as the handle's read does. And a write below a
string row leaked the string's characters into the row it made
(`{ "0": "x", "1": "y", n: 2 }`), where clause 10c makes a clean object
below a string field: fixed in the next commit, with its test in
clause 10c's.

### fero's slice 4, part 2: the lens, B4: views owned, as built

B4 of the frame above, by the pick L8 (b) (V5-86): data exports one new
call, `scope(fn)`, which runs `fn` at once in a new scope and gives back
its end. Its name is the builder's, kept as built until the owner names
it (below, "Open for the owner").

**What is built:**

- `scope(fn)` (api/index.ts; types/public.d.ts, its twin in
  types/surface.ts, positives in check.ts and check.public.ts, two
  biting negatives each in check.negative.ts and check.public.ts): `fn`
  runs inside a new
  kernel scope, a child of the scope current at the call (a component, a
  render mount, another `scope(fn)`), so it ends with that one too.
  Everything made while `fn` runs joins it, as every node joins the scope
  current when it is made: views (the lens's and the handle's), links,
  sinks, path readers, cleanups. `end()` disposes them, in order, and
  completes past a throw (kernel/scope.ts): each view's dispose cuts off
  the views whose rows come from it (SCHEDULE clauses 2b, 4 and 7), so no
  sink or link of them is called after. `end` is bound and safe twice,
  and lets its parent go of the scope; `fn` is handed `end` too.
- A function that throws: its scope ends, and the throw goes on; when the
  end throws as well, one AggregateError of the two, the function's
  first, as `batch(fn)` gives.
- `scope(x)` for anything but a function (a lens or a handle among them)
  throws, naming the form.
- The lens's dedup cache is the scope's inside a scope: two scopes that
  each make `sum('n')` on one source get two views, so one's end leaves
  the other's live. Outside every scope it is the node's, as B2 built it;
  inside one scope, two lenses of a node still share a view. The scope's
  caches go with it.
- RESERVED and the `Reserved` unions are not touched: `scope` is a free
  function, no name on a lens or a handle.

Decided (the frame leaves these open):

- The name, `scope(fn)`: the word data's kernel and its `onCleanup` error
  already use for what it makes.
- It gives back only the end; what `fn` makes, `fn` keeps itself. `fn`
  is handed the end as well.
- The scope is current only while `fn` runs, as every scope of data's
  is: a view made after an `await` inside `fn` joins no scope.
- A view made in a scope that has ended is ended as it is made (the
  kernel's rule: a scope that has ended disposes what joins it); its
  function runs while it is made, inside that call, and never after; a
  link made there is born ended, never called.
- The lens's dedup cache is per scope (above), where B2 put it on the
  node alone: the frame's L8 says a view belongs to the scope it was made
  in, and one cache on the node let a view made in one scope be handed
  to another, which the first one's end then ended.

**Tests** (conformance/lens-scopes.test.ts, 8 tests, about 0.4 s). The
seeded check is E-55 claim 26's shape on data's own engine: 60 seeds of
120 steps, a plain source and a backed source on one runtime, scopes made
between commits, inside a batch and inside an effect, up to three deep;
each makes filters, maps, sums with links, root links, path links (on
the source and on its views) and sinks, on either source or on a view it
made, and some links are made outside every scope on its views. Scopes
end at random points: between commits, inside a batch, inside an effect,
inside a take (after a notice) and inside their own function, which then
makes more. Every function data is given counts its calls: 41,732 calls,
0 after their scope's end (ends: 452 between commits, 489 inside a
batch, 428 inside an effect, 458 inside a take, 175 inside their own
function). While a scope lives, its sums read what the rows give. Then
`scope(fn)` by hand, seven tests. Each plant, alone in a copy of this
tree:

| plant | red in |
|---|---|
| the frame's: a view that does not join its scope (E-55's `viewleak`; 85,528 calls after the end, of 127,265) | the seeded check; three tests by hand |
| one dedup cache on the node, not the scope's | the seeded check (a live scope's sum stopped); the two-scopes test |
| an end that does not let its parent go of the scope | the nested-scopes test |

Found on the way, the owner's: today's handle keeps its dedup cache on
the handle, so two scopes (two components, say) that each make
`sum('n')` on one shared handle get one view, made in the first; the
first one's end ends it, and the second reads it frozen at that end. The
lens does not (above); the handle goes at B6, so it is left as it is.

### fero's slice 4, part 2: the lens, B3 and B4: m7's speed work and its lines 9 to 11

After B4, the speed work the plan gives B3: at B2, line 5 (`at(k,
'n').get()`, bar 300) and line 6's `set(v)` (bar 200) missed at 10^5 rows
in every run, and lines 3 and 4 (bar 150) and line 8 (bar 300) sat at
their bars there. B3 also adds the frame's lines on the read verbs, 9 to
11 (perf/m7-lens.ts, its header names their method and what was decided
for it).

**Where the time went, and the cuts** (each with its before and after,
read on this box under its perf lock; the commits give each reading):

1. **The verb's dispatch** (ab81bcd): `get()` and `set(v)` went through
   the verb's switch, then `readOn()`, or `writable()`, `firstKey()` and
   `subOf()`, each walking up the chain on its own. The apply trap now
   checks for the two names first, and `set(v)` one or two steps below
   the root, with a key a step, finds the source, the row key and the
   path in one walk. With the source's write a no-op in both trees (so
   the commit does not hide the lens's part), 10^3 rows, three sets of
   9 rounds taking turns: a kept lens's `set(v)` 73.6, 70.6 and 74.0 ns, then 55.7,
   55.4 and 55.1; its `get()` 59.6 to 63.1, then 52.4 to 64.4; two steps
   and `at()` the same within the noise.
2. **The write's own commit** (713a2c6, kernel/node.ts): a source kept
   its pending deltas in one Map for its life and emptied it with
   `clear()` after a commit of one row. V8's `clear()` gives a Map a new
   table and leaves the old one pointing at it, so once a full GC had
   moved a table to the old generation, every later table, with the
   deltas and rows it held, lived through each scavenge and was promoted
   until the next full GC: about 89 B a write copied twice, and each
   sample's writes paid 105 to 177 ns a write to the collector. The
   settle now makes a new Map after every commit. A write to one row at
   10^5 rows, nothing listening: 667.0, 648.9, 451.6 and 438.3 ns, then
   324.9 to 340.1; the collector's share 14 to 15 ns; the heap's growth
   inside a sample 89 B a write, then 13. Lines 6 and 8 are differences
   of two such writes, so the copying's noise was theirs: after the cut
   they read 0 to 124 ns (below).
3. **Tried, not taken**: the inspector's function on a prototype of the
   steps' function, so a step stores two properties, not three. Every
   step got slower: a step's share one key at 10^3 159.1 to 174.4 ns
   against 58.9 to 60.2, `at()` 360 to 491 against 138 to 154. V8's
   `bind` leaves its fast path for a function whose prototype is not
   `Function.prototype`.

**Where the time goes at 10^5, keys spread (lines 3, 4 and 5): not
cut.** The direct read the lines are measured against is a tight loop
whose cache misses overlap from one read to the next. The same read with
each key depending on the value the read before gave reads 325.7 ns at
10^5 rows, against 106.5 when the reads are free to overlap (30.7 and
15.7 at 10^3). A lens's read is long enough (three Proxies made, two
traps run) that the processor cannot reach the next read's misses before
this one's are done, so it pays them in full: in m7's runs below two
steps and `get()` read 440 to 495 ns there (the direct read 118 to 146),
about the dependent read and the lens's own 140 ns at 10^3. What makes it so, tried beside a direct read at 10^5 (no trap
run, 9 rounds): three steps' objects made a read, 416 to 516 ns against
the read's 101 to 124; three Proxies alone over one shared target (96
B), 246; three plain objects of 144 B together, 152, and five of about
260 B, 153 to 198. So it is the Proxies' making, not their bytes. A step is 120 B in three objects (the bound function 48
B, its property block 40, the Proxy 32; this Node has no pointer
compression), and the frame fixes them: a Proxy over a new function a
step, one handler for every lens. At 10^3, where the rows stay in the
cache, a step's share reads 68 to 80 ns against 150.

**Line 10, a link at a path: the freeze.** A path link hands its value
out frozen, as `get()` gives it (L5, and part 1's rule that every read
that gives rows to the app freezes them), and a link at the row so
freezes the row at every write. Freezing costs about 17 ns, and the walk
before it a little more; the next write copies the frozen row, and V8's
spread of a frozen object leaves its fast path: 85 ns against 18 (a
sealed or a non-extensible one too, 84). D1's reader, `connect({}, fn, {
clone: false })`, hands its records by reference and freezes nothing. A
write to one row at 10^3, single runs of 2,000,000 writes: no listener
320 to 358 ns, D1's reader 448 to 572, the lens's link at the row 804 to
945, the same link with its freeze taken out (a test tree, not built)
503 to 578, a link at the row's field `n` (a number: nothing to freeze)
558 to 564. So the link misses its bar by the freeze; the commit object
`c` (made each call, its parts when read) is not it (taken out too, 805
to 862).

**Line 9, `connect(fn)` on a root, runs part 1's `commitSink`, the same
code as `sink(fn)`.** Alone at 10^5 rows (9 rounds taking turns): 1.022.
In m7, among four more sources of 10^5 rows, one run of five read 1.860
(its connect samples 523 to 1,520 ns, two kinds of round), the others
0.850 to 1.037.

**Line 11, 10,000 path links on 100,000 rows**, by m6's method on the
lens form: each write is through two steps (`L[k].n.set(v)`), and one in
ten meets a link at its row, which freezes it (above). Single samples on
this box move from 1,000 to 2,900 ns a write. By hand (9 rounds, 50,000
writes a sample, the direct write): 10,000 lens links at the row 1,293
ns a write, D1's readers 1,156, links at the row's field 1,131, none 993.

**m7**, five runs of the tip (b206be4) and five of the base (today's
handle, 8e86153, m7's tip file in its tree), taking turns, under the
perf lock on the 4-core box, load 2.5 to 3.5 with another job beside.
Each cell: the five runs' values, lowest to highest (their median). The
base is today's handle, each line's counterpart as B1 names it; B2's
tip is that section's three runs.

| line (bar) | rows | base: today's handle | B2's tip | B3's tip | over its bar |
|---|---|---|---|---|---|
| 1. bytes kept a key, one deep (≤ 16 B) | 10^5 | 380.7 | 0 | 0.0 to 0.1 (0.1) | 0 of 5 |
| 1. bytes kept a key, two deep (≤ 16 B) | 10^5 | 1,052.7 | 0 | 0.0 (0.0) | 0 of 5 |
| 2. a step's share, one key (≤ 150) | 10^3 | 78.0 to 81.5 (79.0) | 59.8 to 64.9 | 56.2 to 83.1 (59.9) | 0 of 5 |
| | 10^5 | 79.9 to 102.5 (88.2) | 62.2 to 65.2 | 62.2 to 68.9 (63.8) | 0 of 5 |
| | 10^6 | 83.2 to 106.6 (95.6) | 62.3 to 74.2 | 65.6 to 114.5 (71.0) | 0 of 5 |
| 3, 4. a step's share, keys spread (≤ 150) | 10^3 | 117.2 to 128.4 (123.3) | 58.8 to 76.2 | 68.0 to 79.8 (69.0) | 0 of 5 |
| | 10^5 | 403.7 to 447.6 (438.8) | 124.3 to 148.3 | 147.0 to 174.3 (165.6) | 4 of 5 |
| | 10^6 (recorded) | 639.2 to 745.4 (704.1) | 273.4 to 286.8 | 281.4 to 434.4 (313.2) | |
| 5. `at(k, 'n').get()` over the direct read (≤ 300) | 10^3 | 270.1 to 356.0 (290.6) | 117.4 to 155.8 | 141.2 to 145.1 (143.4) | 0 of 5 |
| | 10^5 | 841.3 to 947.9 (902.8) | 344.2 to 381.1 | 359.1 to 460.1 (387.3) | 5 of 5 |
| | 10^6 (recorded) | 1,468.7 to 1,696.4 (1,588.4) | 676.4 to 732.8 | 701.3 to 1,193.0 (819.5) | |
| 6. a kept lens's `get()` over the direct read (≤ 200) | 10^3 | 64.3 to 71.4 (70.5) | 46.0 to 57.8 | 51.4 to 56.5 (55.6) | 0 of 5 |
| | 10^5 | 70.1 to 112.6 (98.5) | 56.2 to 67.3 | 50.7 to 60.7 (57.9) | 0 of 5 |
| | 10^6 | 74.4 to 132.8 (79.1) | 64.1 to 81.6 | 53.9 to 97.4 (63.2) | 0 of 5 |
| 6. a kept lens's `set(v)` over the direct write (≤ 200), and 8. (≤ 300) | 10^3 | 169.7 to 245.3 (192.7) | 86.5 to 120.9 | 53.8 to 95.4 (63.4) | 0 of 5 |
| | 10^5 | 809.3 to 992.1 (984.9) | 195.6 to 253.7 | 0.0 to 124.1 (89.5) | 0 of 5 |
| | 10^6 (recorded) | 199.6 to 317.3 (225.3) | 309.9 to 411.2 | 49.4 to 118.7 (74.1) | |
| 7. a write through two steps over the direct write (≤ 1,000) | 10^3 | 461.1 to 642.3 (514.5) | 200.2 to 257.0 | 174.7 to 216.3 (208.4) | 0 of 5 |
| | 10^5 | 1,110.2 to 1,306.9 (1,137.1) | 182.7 to 395.8 | 154.8 to 428.8 (239.8) | 0 of 5 |
| | 10^6 | 1,324.5 to 1,849.9 (1,663.8) | 270.0 to 394.0 | -445.6 to 320.2 (-49.2) | 0 of 5 |
| 9. `connect(fn)` on a root over part 1's `sink(fn)` (≤ 1.10) | 10^3 | (the reference) | | 0.936 to 1.072 (1.020) | 0 of 5 |
| | 10^5 | | | 0.850 to 1.860 (1.034) | 1 of 5 |
| 9. over no listener (recorded) | 10^3 | `sink(fn)` over none 93.8 to 228.2 (133.7) | | 166.4 to 276.7 (175.0) | |
| | 10^5 | 104.2 to 251.5 (145.6) | | 77.7 to 751.0 (168.4) | |
| 10. a link at a path over D1's reader of the row (≤ 198) | 10^3 | D1's reader over none 236.0 to 343.0 (299.4) | | 155.9 to 388.6 (252.6) | 4 of 5 |
| | 10^5 | 241.8 to 366.6 (264.0) | | -265.5 to 342.5 (321.8) | 4 of 5 |
| 11. 10,000 path links on 100,000 rows over none (≤ 1.3) | 10^5 | m6, the handle's readers: 0.913 to 1.722, six runs (below) | | 1.294 to 1.446 (1.346) | 4 of 5 |

A difference below zero is the box's noise (a write's single samples at
10^6 move by more than a microsecond). Line 7 at 10^6 and lines 6 and 8
at 10^5 met it.

**So m7 does not join `npm run perf`**: lines 6's `set(v)` and 8, which
missed before, pass in every run, and so do lines 1, 2, 6's `get()`, 7
and 9 at 10^3. Five lines miss: line 5 at 10^5 in every run, lines 3
and 4 at 10^5, line 10 at both sizes and line 11 in four runs of five,
and line 9 at 10^5 in one. The bars stay; each is the owner's ("Open for
the owner" in part 1's section). m7 runs alone (`node
--experimental-strip-types --no-warnings --expose-gc perf/m7-lens.ts`)
and exits 1 while a line misses.

**m1 to m6**, base (8e86153) against the tip (b206be4, the last commit
that changes code), three rounds taking turns under the perf lock; each
judged number is the median of its three rounds. Seven numbers were
over 1.10 in the first set or the second, so the second set ran with a
third tree: the tip with its source's settle put back to `clear()` (the
second cut undone, nothing else).

| number | set 1: base, tip (tip/base) | set 2: base, tip (tip/base) | set 2: the tip with `clear()` back (over the base) |
|---|---|---|---|
| m1 chain/bare ratio | 1.670, 1.663 (1.00) | 1.609, 1.408 (0.88) | 1.463 (0.91) |
| m1 bare, µs a write | 0.655, 0.672 (1.03) | 0.738, 0.826 (1.12) | 0.737 (1.00) |
| m1 chain, µs a write | 1.181, 1.025 (0.87) | 1.229, 1.164 (0.95) | 1.152 (0.94) |
| m2 brush, ms a step | 0.177, 0.173 (0.98) | 0.178, 0.187 (1.05) | 0.173 (0.97) |
| m2 batch, ms a commit | 0.036, 0.036 (1.00) | 0.040, 0.047 (1.18) | 0.040 (1.00) |
| m3 frame-16, best of rounds, µs a record | 0.447, 0.366 (0.82) | 0.402, 0.440 (1.09) | 0.441 (1.10) |
| m3 frame-16 with versions, best | 0.447, 0.520 (1.16) | 0.557, 0.571 (1.03) | 0.460 (0.83) |
| m3 frame-16 at 10^6 keys, best | 1.628, 1.646 (1.01) | 1.662, 1.630 (0.98) | 1.649 (0.99) |
| m4 B1 retention, B a record, batch512 / batch16 | 133.1 / 128.8, 133.1 / 128.8 (1.00) | 133.0 / 128.9, 133.1 / 128.8 (1.00) | 133.0 / 128.9 (1.00) |
| m4 B2 update residual, B a record | -1.10, -1.10 (both under 64) | -1.17, -1.10 | -1.08 |
| m4 B3 33 sinks over 1, best | 1.244, 1.825 (1.47) | 1.096, 1.765 (1.61) | 1.126 (1.03) |
| m4 B4 32 suppressed sinks over 0, best | 0.401, 0.805 (2.01) | 0.568, 1.157 (2.04) | 0.731 (1.29) |
| m4 B5 disposed hook over never hooked, best | 0.522, 0.649 (1.24) | 0.507, 0.781 (1.54) | 0.548 (1.08) |
| m5 D1 / D2 / D3 / D4, ms (copies exact in every run) | 152.6 / 96.9 / 139.8 / 35.1, 157.8 / 97.2 / 142.0 / 37.4 (1.03 / 1.00 / 1.02 / 1.07) | 159.9 / 93.7 / 142.3 / 33.3, 158.5 / 100.0 / 158.8 / 37.1 (0.99 / 1.07 / 1.12 / 1.11) | 157.5 / 91.7 / 141.5 / 32.4 (0.99 / 0.98 / 0.99 / 0.97) |
| m6 K = 10,000 over K = 0 | 1.118, 0.955 (0.85) | 1.321, 1.224 (0.93) | 1.021 (0.77) |

Read: every gate passed in every run of the tip (six) and of the third
tree (three); the base failed m6's bar in two runs of six (1.321 and
1.722, the box's noise: its single samples read 0.59 to 3.56). Of the
four numbers over after the first set, the second set put m3's
frame-16 with versions under (1.03). m4's B3, B4 and B5 stayed over
(1.61, 2.04, 1.54): each is the best of a gate's rounds of a ratio over
a write with fewer sinks, and the second cut made that write cheaper
and steadier, so the ratios rose. With the cut undone they read as the
base does (1.03, 1.29, 1.08), and the base's best rounds read under 1
(32 suppressed sinks cheaper than none, B4 0.40 to 0.60), which only the
old write's swings can give. The cost a sink adds is unchanged: B3's
marginal µs a sink a commit 0.0146 to 0.0210 on the tip, 0.0140 to
0.0245 on the base. B4 now reads 0.77 to 1.21 at its best against its
1.35, where it read 0.36 to 0.60: less room, for the owner to know.
m1's bare write, m2's batch and m5's D3 and D4 were under in the first
set and over in the second (the tip's own runs move as far: m1's bare
write 0.529 to 0.854); the rule's second set decides only the numbers
over in the first, so they stand under, both written down.

### fero's slice 4, part 2: the lens, B6: the switch, as built

The switch (breaking, the frame's B6, under the owner's picks L1 to L11,
fero's V5-86): `$()`, `backed()`, `handleFor()` and every operator give
lenses, and the handle is gone from data. Its code moved to the test
side, conformance/model/handle.ts (outside the main entry's cone, so
`BUILD_ID` does not read it), where B2's and B3's checks and m7 keep it
as their model; conformance/model/records.ts holds the tests' two small
helpers for the sinks `tap` and `sink(fn)` gave (`into(fn)`, a records
array that calls `fn` with each commit's records, and `heard(view, fn)`).
No SCHEDULE clause changed (`SCHEDULE_VERSION` 6); schedule.test.ts'
asserts are as they were, only its spellings moved.

**What an app sees:**

- Every source and view is a lens (api/lens.ts): a function, which holds
  nothing. A step is `d.k` or `d.at(k, …)`; on any lens `get()`,
  `connect(…)`, and below a source's root `set(v)` and `remove()`.
- On a view's root lens, the forms L2 keeps: `[value]`, `snapshot()`,
  `each(fn)`, `rowCount()`, `first()`, `last()`, `mirror()` and a
  mirror's `set(view)`, `dispose()`, `sink(obj)`, the operators, and the
  free functions `rowOf`, `versionOf` and `bytesPerRow`; `handleFor(node)`
  gives the node's root lens.
- Gone, each throwing with a text that names its way: `tap` (the
  operator, its node and `tapHasParam`; `connect(fn)` takes its place),
  `sink(fn)` (it is `connect(fn)`), `get(k)` (`at(k)`), `set(k, v)`
  (`at(k).set(v)`), `update(v)` (`set(v)`), `connect(anchor, fn)`
  (`connect(fn)` and `c.recs()`), and the traps that read rows: `'k' in
  d` is false, `Object.keys(d)` and `Reflect.ownKeys(d)` are empty, no
  key has a descriptor (`[node]` and `[value]` still answer `in`);
  assignment and delete throw, naming the write.
- `RESERVED` has 51 names (`tap` and `update` out, `at` in), and so do
  both `Reserved` unions; the registry has 32 operators (iter: `keys`,
  `values`).
- compat changed no code: `connect(records)` reaches `V2RecordSink` as
  before.
- The texts that named a handle name a lens (all listed below).

**The rest of the frame's list**, in this same commit: every test on the
lens's spellings; m5's `tap(() => {})` below each view a `values()` view
(D2) or, in D4, the kernel's `valuesView` (2,500 of them, past the dedup
cache, as each tap was a view of its own), so each copy count is as it
was, the base read again on that shape; m6's readers and writers' leaf
lenses made before it times (its readers `connect(records)` into a
counting array, the base the same file on handles); m7's handle column,
part 1's `sink(fn)` and D1's reader from the model; the shipped types
(public.d.ts and devtools.d.ts, surface.ts, check.ts, check.negative.ts,
check.tsx, check.auto.tsx and the `check.public.*` fixtures, still four
programs: a path's `get()` and `[value]` typed by the value there, the
root's `at()` with one key typed by its row and with more `Lens<any>`,
the source verbs `insert`, `patch`, `ingest` and `promote` on
`Writes<T>`, never on a lens's reads); README, the repo's guide and this file;
the site's sections (argument, devtools, lede, operators, race, start,
wire and the contract's proofs), `site/lib` and `site/gen` made again;
examples/first-app; build.mjs' consumer smoke; `BUILD_ID`.

**Decided** (the frame left these open):

- `dispose()`, `each()`, `rowCount()`, `first()`, `last()` and `mirror()`
  refuse a path lens, naming the view (the handle's `dispose()` at a
  child disposed the whole view); `each()`, `rowCount()`, `first()` and
  `last()` refuse a scalar view, pointing at `get()`.
- The traps answer nothing (`'k' in d` false, no keys, no descriptors),
  with `[node]` and `[value]` still in a lens; assignment and delete
  throw, naming the write at the path.
- `each(fn)` checks its function at the call.
- `rowOf(d, key)` keeps `String(key)` for a Symbol or a BigInt key, as
  before, where `at()` refuses either.
- An operator's function slot (`filter`, `map`, a sort's comparator,
  `reduce`, `some`, `every`) takes a lens at a path as the function it
  is, as B5 left it: called with a row, it throws, naming the verb it
  does not have (`data: x() — no verb or operator of that name …`), at
  the call over rows, or as clause 4's row left out over none yet. A
  root lens there is its node, refused as before. Value slots (a
  reactive column or bound) take a path lens as a reactive argument.
- The tests' taps became `values()` (schedule.test.ts' two), `limit(2)`
  (its ordered one), `heard()`, `connect(fn)` or `connect(into(fn))`,
  and a mirror of a mirror in seam/numbered.test.ts; born.test.ts lost
  its tap kinds, and still meets each kind's floor in its 30 seeds.
- The model's path forms follow data's rule where the handle and the
  lens differ (conformance/paths.test.ts).
- Types: a structural signal (`{ readonly aborted: boolean }`) in
  `connect`'s options; `connect(obj, prop)` keeps `prop: string`;
  `Reserved` no longer filters the steps, and the seven probe names are
  not steps.
- The site: the `tap` chip is gone (32 chips, iter 2); the scalar
  panels follow with `connect(v => …)`; the brush lane's links are
  `connect(fn)`; a panel's subscription ends by `disconnect()` or, for
  a view, `dispose()`.
- examples/first-app reads with `get()` where it read `[value]`.
- build.mjs' consumer smoke moved to the lens's spellings.

**Tests**: 851 *(counted)*, from 855 at the merge: `tap`'s five tests
went with it, and conformance/lens.test.ts gains one, the switch's own
forms (every maker gives a lens; the forms L2 keeps on a root, each
refused at a path and on a scalar where it reads rows; the traps;
assignment and delete; `rowOf`, `versionOf` and `bytesPerRow` from a
path; `tap` gone from the registry and `RESERVED`, and its call naming
`connect(fn)`). Plants, each red: `has` answering every key; `delete`
let through; `dispose()` at a path let through.

**m7**, five runs of the tip, taking turns with nothing else of this
step, under the perf lock on the 4-core box with another job beside.
Each cell: the five runs' values, lowest to highest (their median).
B3's tip is that section's column (above).

| line (bar) | rows | the switch | B3's tip, median | over its bar |
|---|---|---|---|---|
| 1. bytes kept a key, one deep (≤ 16 B) | 10^5 | 0.0 to 0.1 (0.1) | 0.1 | 0 of 5 |
| 1. bytes kept a key, two deep (≤ 16 B) | 10^5 | 0.0 (0.0) | 0.0 | 0 of 5 |
| 2. a step's share, one key (≤ 150) | 10^3 | 56.1 to 62.4 (61.8) | 59.9 | 0 of 5 |
| | 10^5 | 63.7 to 66.8 (66.1) | 63.8 | 0 of 5 |
| | 10^6 | 68.0 to 72.0 (69.0) | 71.0 | 0 of 5 |
| 3, 4. a step's share, keys spread (≤ 150) | 10^3 | 68.7 to 74.7 (72.5) | 69.0 | 0 of 5 |
| | 10^5 | 157.8 to 176.8 (172.5) | 165.6 | 5 of 5 |
| | 10^6 (recorded) | 270.9 to 336.4 (296.5) | 313.2 | |
| 5. `at(k, 'n').get()` over the direct read (≤ 300) | 10^3 | 147.2 to 154.7 (150.1) | 143.4 | 0 of 5 |
| | 10^5 | 331.4 to 396.0 (387.4) | 387.3 | 5 of 5 |
| | 10^6 (recorded) | 687.1 to 1,008.6 (785.0) | 819.5 | |
| 6. a kept lens's `get()` over the direct read (≤ 200) | 10^3 | 47.8 to 59.3 (55.9) | 55.6 | 0 of 5 |
| | 10^5 | 57.6 to 61.2 (59.9) | 57.9 | 0 of 5 |
| | 10^6 | 56.2 to 73.7 (65.9) | 63.2 | 0 of 5 |
| 6. a kept lens's `set(v)` over the direct write (≤ 200), and 8. (≤ 300) | 10^3 | 66.6 to 88.0 (82.5) | 63.4 | 0 of 5 |
| | 10^5 | 74.4 to 96.8 (90.0) | 89.5 | 0 of 5 |
| | 10^6 (recorded) | 80.5 to 104.6 (90.9) | 74.1 | |
| 7. a write through two steps over the direct write (≤ 1,000) | 10^3 | 168.0 to 206.5 (189.5) | 208.4 | 0 of 5 |
| | 10^5 | 119.5 to 223.5 (176.0) | 239.8 | 0 of 5 |
| | 10^6 | -22.6 to 241.6 (131.5) | -49.2 | 0 of 5 |
| 9. `connect(fn)` on a root over part 1's `sink(fn)` (≤ 1.10) | 10^3 | 0.966 to 1.050 (1.012) | 1.020 | 0 of 5 |
| | 10^5 | 0.835 to 1.064 (0.998) | 1.034 | 0 of 5 |
| 9. over no listener (recorded) | 10^3 | 116.7 to 189.7 (150.1) | 175.0 | |
| | 10^5 | 154.2 to 210.5 (167.4) | 168.4 | |
| 10. a link at a path over D1's reader of the row (≤ 198) | 10^3 | 254.3 to 374.4 (291.5) | 252.6 | 5 of 5 |
| | 10^5 | 273.0 to 329.3 (318.9) | 321.8 | 5 of 5 |
| 11. 10,000 path links on 100,000 rows over none (≤ 1.3) | 10^5 | 1.230 to 1.356 (1.251) | 1.346 | 1 of 5 |

**So m7 stays out of `npm run perf`**: the lines B3 and B4 missed still
miss (3 and 4, and 5, at 10^5 in every run; 10 at both sizes in every
run; 11 in one run of five), for the reasons that section gives; line 9
passed in every run. The bars stay, the owner's (below). The switch
changed no code those lines run but the lens's texts.

**m1 to m6**, the base (0932752, data-5's tip, with this step's m5 and m6
files: m5 on its new shape, m6 the same method on handles) against the
tip (this commit's code), three rounds taking turns under the perf lock;
each judged number the median of its three rounds. Numbers over 1.10 in
the first set went to a second set of three rounds, with a third tree:
the lens before the switch (7b21965, with the same m5 and m6 files).

| number | set 1: base, tip (tip/base) | set 2: base, before the switch, tip (each over the base) |
|---|---|---|
| m1 chain/bare ratio | 1.601, 1.786 (1.12) | 1.388, 1.791, 1.717 (1.29, 1.24) |
| m1 bare, µs a write | 0.770, 0.633 (0.82) | 0.764, 0.550, 0.562 (0.72, 0.74) |
| m1 chain, µs a write | 1.211, 1.112 (0.92) | 1.187, 0.973, 0.965 (0.82, 0.81) |
| m2 brush, ms a step | 0.188, 0.177 (0.94) | |
| m2 batch, ms a commit | 0.048, 0.035 (0.73) | |
| m3 frame-16, best of rounds, µs a record | 0.376, 0.439 (1.17) | 0.405, 0.341, 0.406 (0.84, 1.00) |
| m3 frame-16 with versions, best | 0.524, 0.519 (0.99) | 0.420, 0.466, 0.469 (1.11, 1.12) |
| m3 frame-16 at 10^6 keys, best | 1.596, 1.609 (1.01) | 1.612, 1.535, 1.608 (0.95, 1.00) |
| m4 B1 retention, B a record, batch512 / batch16 | 133.2 / 128.5, 133.1 / 128.7 (1.00) | the same |
| m4 B2 update residual, B a record | -1.13, -1.23 (both under 64) | |
| m4 B3 33 sinks over 1, best | 0.750, 1.812 (2.42) | 1.253, 1.845, 1.812 (1.47, 1.45) |
| m4 B3's cost a sink, µs a commit | | 0.0191, 0.0151, 0.0156 (0.79, 0.82) |
| m4 B4 32 suppressed sinks over 0, best | 0.376, 0.874 (2.32) | 0.443, 0.767, 1.038 (1.73, 2.34) |
| m4 B5 disposed hook over never hooked, best | 0.462, 0.751 (1.63) | 0.618, 0.812, 0.759 (1.31, 1.23) |
| m5 D1 / D2 / D3 / D4, ms (copies exact in every run) | 151.2 / 94.0 / 148.5 / 32.8, 148.8 / 94.6 / 139.5 / 36.6 (0.98 / 1.01 / 0.94 / 1.11) | D4: 30.8, 31.8, 31.8 (1.03, 1.03); D1 141.2, 142.1, 148.3; D2 89.1, 90.5, 93.4 |
| m6 K = 10,000 over K = 0 | 1.173, 1.251 (1.07) | 1.083, 1.215, 1.115 (1.12, 1.03) |

Read: every gate passed in every run of the tip but one, m6 in round 3
(1.397, the box's noise: the base failed it too, 1.878 in round 1, and
the lens before the switch once, 1.304). Of the numbers over after the
first set, m3's frame-16 and m5's D4 read under in the second (1.00,
1.03). Over in both: m1's ratio and m4's B3, B4 and B5 bests. Each is
over on the lens before the switch as well (1.29, 1.47, 1.73, 1.31),
which B3's speed work explains (that section, above): a source's settle
makes a new Map after each commit, so the bare write and the write with
fewer sinks got cheaper and steadier, and the ratios over them rose;
the cost a sink adds is lower than the base's (0.82). The switch
changes no code those gates run (m1 imports the kernel and two
operators, m4 the kernel and seam; the switch changed only comments and
texts there, and took `tap`'s code out of ops/misc.ts), and
the tip over the lens before it reads 0.96, 0.98, 1.35 and 0.93 (B4's
rounds move from 0.69 to 1.05 on the tip and 0.77 to 1.14 before). m3's
frame-16 with versions was under in the first set (0.99) and over in
the second (1.12); the rule's second set decides only the numbers over
in the first, so it stands under, both written down.

**fero against the switch** (fero's tip, data linked to this tree, not
committed in fero): fero's client reads its commit with `d.connect((_v,
c) => …)` where it called `d.sink(fn)`, and two server tests move (a
throwing sink is `connect(fn)`, `connect({}, 'v')` ends with
`disconnect()`, and the lens's `typeof` is `'function'`); its server's
backing, the addon's perf server and world's outputs need no change.
Suites: client 527 of 527, derive 86 of 86, server 199 of 199, world's
outputs 4 of 4. Types: client and world clean; server, examples and the
addon's perf fail only on client/src/node.ts' `MessagePort.onmessage`,
as they do before the switch. The changes wait for the owner as two
patches (the world's empty).

**examples/first-app** moved (`tasks.at(key).set(row)`, `tasks.at(key,
'done').set(…)`, `tasks.at(key).remove()`, `get()` where it read
`[value]`); its check, installed from a packed tarball of this tree,
ends `ok first-app`, and in a browser adding, ticking and removing a
task work.

**The site**: `node site/strip.mjs && node site/build.mjs` gives 46
modules (33 in the api cone, the lens's api/lens.js one more), 11
clauses, 30 proofs, 32 operators and 51 reserved names; the audit, in a
headless Chrome, reads 256 attested elements and 0 problems with
`--proofs 30`, and every section's controls drive with no error.

**`npm run pack:check`**: 49 files, 42 of them `dist` modules (the lens's
`api/lens.js` one more, as the frame said). `BUILD_ID` made again.

**Open for the owner** (each kept as built until the owner decides):

- **The words users read that the switch adds or changes.** The lens's
  texts were in no entry before the switch, so every one is new to an
  app (api/lens.ts, each a `data: …` line, a template's parts shown as
  `…`):
  - `a root lens is not callable — call a verb on it (….get(), .at(k), .filter(fn))`
  - `[value] is read-only — write at a path below the root: d.at(k).set(row) (…)`
  - `assignment (.k = v) is not a write — write with set(v) at the path: .at("k").set(v) (…)`
  - `delete is not a write — remove at the path: .at("k").remove() (…)`
  - `get() takes no argument — it reads the value at the lens; a key step is .at(k) or [k]`
  - `set(v) takes one value (got n arguments) — d.at(k).set(row), d.at(k, 'field').set(v)`
  - `remove() takes no argument — it removes the value at the lens: d.at(k).remove()`
  - `update(v) is not a verb of the lens — write with set(v) at the path: d.at(k).set(v)`
  - `tap() is not a verb of the lens — it is no longer a sink; connect(fn) takes its place`
  - `disconnect() ends a link — call it on the handle connect() gave (const h = ….connect(fn); h.disconnect())`
    (it still says "handle", for the link connect() gives)
  - `changes() is not on data's lens — data keeps no log; read the value now with get(), or follow it with connect()`, and the same for `past()`
  - `each(fn) takes a function (key, row) => … — it visits the view's rows, keys as text`
  - `f() at a path — an operator runs on a view's root lens (a source's or a view's), not at …; operators on a partition come with D3`
  - `x() — no verb or operator of that name on … (a name is a key until it is called: .x alone is the key "x")`
  - `v() applies to a view's root lens, not a path below it — call it on the view (…)`
  - `v() applies to collection views — a scalar view has no rows; read it with get() (…)`
  - `a mirror's set(view) takes one view — m.set(view) moves the mirror to it (got n arguments)`
  - `a mirror moves to a view, not to a path below one — pass the view's root lens (got …)`
  - `at() takes keys as text or finite numbers (key n is …)`
  - `scalar views have no children (reading .path)`
  - `v() on a backed source — its rows change only in its backing, and reach data through the backing's takes`
  - `this view is a derived projection — write through its source (operator views are read-only)`
  - `v() on a source's root — a write goes to a path below it: d.at(k).set(row), d.at(k, 'field').set(v)` (and `remove()`)
  - `v() applies to a source root` (`insert`, `patch`, `ingest`, `promote` below a root)
  - `patch() takes [key, row] TUPLE pairs — patch([[k1, v1], [k2, v2]]); v2's flat [k1, v1, k2, v2] array form is gone`
  - `this link has ended — its value is read only while it is live (disconnect(), an abort, a loop's break or its scope's end ended it)`
  - `connect() takes a function (value, c) => …, not a lens`
  - `connect() takes a function (value, c) => …, nothing (a loop), an array for records, or (obj, prop) to keep obj[prop] set`
  - `connect(fn, opts?) takes a function and its options`, `connect(records, opts?) takes an array and its options`
  - `connect() has no k option — a link in data ends at disconnect(), { signal }, a loop's break or its scope's end`
  - `connect() takes { signal } (got "k")` (with `, origin, clone, initial` for records), and `connect()'s options are a plain object { signal }`
  - `connect({ signal }) takes an AbortSignal`
  - `connect(anchor, fn) is gone from the lens — connect(fn) calls fn(value, c), and c.recs() gives the commit's records`
  - `a loop's turn merges the commits since the last turn, so it has no records — connect(fn) gives each commit's c.recs()`, and the same for `text`
  - `sink(fn) is connect(fn) on the lens — fn(value, c), called at once and in each commit`
  - `sink() takes { apply(batch), wantsOrder?, origin?, init? }`
  - `sink() attaches to a view, not a child path` (it still says "child path")
  - `sink() attaches to collection views — follow a scalar with connect(fn)`

  And the texts the switch changed elsewhere (each named a handle):
  - api/index.ts: `$(lens) would copy through the live lens — use lens.mirror() for a re-pointable slot, or $(structuredClone(lens.get())) to fork a plain snapshot`;
    `handleFor() takes a node (a DataNode) and gives its root lens`;
    `bytesPerRow() counts a whole source's store, not a path below it — pass the source's root lens (bytesPerRow(d), not bytesPerRow(d.at("k")))`;
    `bytesPerRow() counts a source's store — a view (op) keeps no rows of its own, its rows are its source's: pass the source's root lens`;
    `bytesPerRow() target must be a source — pass the root lens of a $() source, or a raw SourceNode (got …)`;
    `rowOf() reads a row of a collection view — a scalar view has no rows; read it with get()`;
    `rowOf() target must be a view — pass the root lens of a $() or backed() source or of any collection view, or a raw node (got …)`;
    `rowOf() reads a row of a view, not of a path below it — pass the view's root lens (a lens at a path reads with get())`;
    `versionOf() reads the version of a source's row, not of a path below it — pass the source's root lens and the row's key (versionOf(d, "k"), not versionOf(d.at("k"), key))`.
  - seam/index.ts: `v() target must be a source — pass the root lens of a $() source or a raw SourceNode (operator views are read-only projections)` (ingest, promote);
    `wireSink() target must be a view — pass a view's root lens or a raw node`;
    `versionOf() target must be a source — pass the root lens of a $() or backed() source, or a raw SourceNode (an operator view keeps no version of its own)`.
  - ops/between.ts: `… drive both ends from ONE bounds lens, between(col, bounds.range) where range holds [lo, hi]`.
  - ops/rowops.ts: `filter(fn, dep) — dep must be a view/scalar node or a view's root lens (the explicit re-scope subscription)`.
  - render: `data/render: unsupported child — expected a VNode, string/number, view/lens, bind(), or a nested array of those`;
    `data/render: expected a view — a DataNode or a lens`;
    `data/render: text() over a raw collection node — pass a scalar view (sum/avg/…/to) or a lens`;
    `data/render: text() expects a scalar view or a lens`.
  - jsx: `data/jsx: <For> requires each={view} — a collection view's root lens or DataNode`.
  - devtools: `data devtools: expected a data lens or DataNode — got …`.
- **A lens at a path in an operator's function slot** is called as a
  function (Decided, above). Refusing it at the call, naming the
  function the slot wants, needs each operator to say which slots are
  functions; the registry does not say it today.
- **m7's bars after the switch**: lines 3 and 4 and line 5 at 10^5 rows
  and line 10 miss in every run, and line 11 in one of five, as at B3
  and B4 (part 1's list, above, gives what each would take).
- **m1's ratio and m4's B3, B4 and B5 bests read over the base by the
  rule**, as they did at B3 and B4 and on the lens before the switch;
  the cost a sink adds is lower. Whether the bars or the base's reading
  move is the owner's.
- **fero's pin move**: fero's client and two of its server tests move
  with the switch (the patches); fero moves its pin when the owner says.

### fero's slice 4, part 2: the lens, B7: DOM bindings on a path

B7 of the frame above, by the owner's pick L10 (a) (fero's V5-86): a DOM
binding on a path runs only when the value there changes. `text()`,
`bind()`, an element's props and its children, and the forms of JSX and
the builders that reach them, given a lens at a path, read through the
path's link: a reader of its row in the node's path index (D1's
`connectKey`), called by the rule a path link follows (B3). Today such a
binding is an effect on its whole node: it reads its value again and
calls its function in every commit of the source, and 10,000 of them
cost about 1,950 times a bare write (D1's review). A binding given a
view's root lens (a source's, a collection view's or a scalar view's)
stays as it is: an effect on the node, read again in each of its
commits.

The words of render's promise change with it (render/index.ts: "recompute
on the view's commit"): a binding on a path recomputes in a commit that
changes the value at its path. No SCHEDULE clause changes: a binding is
told where an effect of its node is told (clause 4), in attach order
among the node's effects and readers (D1's one stamp counter), and a
mid-batch mount defers as an attach does (clause 7).

**Decided before the code** (the frame leaves these open), each by data's
rule as a path link follows it, never looser:

- Decided: what runs. The binding's function (text()'s format, bind()'s
  function; with none, the value itself) runs at the mount with the value
  read there, as today, and after that only in a commit that changes the
  value at the path by the link's rule: a write at or below the path when
  the value there is not the one the binding holds (`Object.is`; a write
  clause 8 drops sends nothing), a write above it only when it changed the
  value there (a new object counts), a write beside it never. The value it
  is given is the value at the path, frozen, as `get()` gives it. The DOM
  is written as today: the text when its string changed, an attribute
  when its normal form changed.
- Decided: where and when it is told. At its node's place in the effect
  phase, in attach order among the node's effects and path readers (one
  stamp counter, D1), as today's binding, an effect, is told; with no
  origin, so it is told every commit (clause 6); a throw is isolated as an
  effect's is (clause 4), or goes to the boundary that encloses it.
- Decided: mounted inside an open batch (or a take), the DOM shows the
  value read at the mount, which holds the batch's writes so far (clause
  2a), as today. At the batch's commit the binding reads again and runs
  if the value there moved (`Object.is`), and is told from the next
  commit: clause 7's deferred attach, as a link's first call is. Its
  reader is filed before that run, so a function that throws there leaves
  the binding live, as a throwing effect stays. Mounted inside an effect
  (a list row built in the effect phase), its read is the commit's
  settled state, and it is told from the next commit (`bornSeq`).
- Decided: a path whose row goes and comes back. The row's remove is a
  write above the path: the binding runs when the value there was not
  `undefined`, given `undefined` (the text empties, the attribute goes).
  The row that comes back (an add, a patch, a filter's row coming in) runs
  it when its value at the path is not `undefined`. The reader stays filed
  under its key while the row is gone; over a backed source it waits by
  its text key and is filed again by the add that brings it (D1). A remove
  and an add in one batch are one update: it runs when the value moved.
- Decided: a path below a scalar view (`text(total.x)`) is refused at the
  mount, as `get()` refuses it (`data: scalar views have no children
  (reading .x)`), the text as today.
- Decided: a path below a value that is no object (a number, a string, a
  boolean, null) reads what `get()` reads there (`undefined`, or a
  string's own `length` and methods). A write below such a value makes it
  an object (clause 10c): at or below the path the binding runs when the
  value moved; beside it, never. There the value it holds becomes the new
  one with no run, and the DOM keeps what it shows, as a path link keeps
  the value it last gave with no call (B3). This is the one case where the
  DOM and `get()` differ after a commit; it is the owner's (below).
- Decided: a mirror moved under it (a binding at a path of a mirror, or of
  a view below one). The move's commit is a commit of the mirror: the
  binding runs when the value at its path differs between the view left
  and the view moved to (a row both hold as the same object makes no
  delta, so no run; a row only the old one holds is a remove, a row only
  the new one holds an add). The key it names is filed as a path link
  files it (B3: the row key as the view gives it, read when the binding
  is made), so a mirror moved between views keyed by text and views keyed
  by number (an object-born source's and an array-born source's) leaves
  it on the key it was made with, as it leaves a link: the owner's
  (below). (A bug, not the owner's, since a link and `get()` must agree:
  since the review's fixes, a binding and a link follow the row `get()`
  reads.)
- Decided: a disposed view. A view disposed (by its owner, a scope's end,
  or data, clause 4) or cut off with one is told nothing more: it settles
  in no later commit (clauses 2b, 4 and 7), a disposed one's readers going
  with its index (D1), and the DOM keeps the text of its last commit,
  which is what `get()` reads there (clause 2b). A binding mounted on a
  path of a disposed view shows its last state and is never told (over a
  backed source the read throws, as `get()` does). A disposed source
  still takes writes (data 4's rule), but its dispose drops its effects
  and its path index with its readers (D1): a binding made before the
  dispose is told nothing more, as today's binding, an effect, is not,
  and a path link is not; one mounted after it is told as on any source,
  as an effect or a link made after it is. (Corrected with the code: this
  line first said a binding made before the dispose runs on; a probe of
  today's code showed its effect goes with the dispose.)
- Decided: a scope's end. The binding belongs to the scope render gives
  it (the mount's, a list row's, a component's, a boundary's subtree), as
  today, and to no other: its reader goes at that scope's end and is told
  nothing after, in that commit too (a list row removed while a commit's
  readers are told: the index skips a dead reader). A view it reads that
  ends with a `scope(fn)` (B4) is a disposed view (above).
- Decided: only the lens form moves. The tests' model handle
  (conformance/model/handle.ts) at a path binds as before, an effect on
  its node, so the B5 checks that give a lens and a handle at one address
  to each site still compare the DOM, which is the same.

**The plan.** The binding's subscription is the lens's own: `lensAt(x)`
(kernel/node.ts) gains `follow(last, tell)`, built in api/lens.ts beside
the path link, with its key and its path below the row as the link takes
them, and render's two places that bind (an `rtext`'s text and
`bindAttr`) use it for a lens at a path. Tests
(conformance/lens-binds.test.ts, under render's mock DOM): seeded, a
binding's function counted against a model of data's rule, an effect on
the binding's node that walks each commit's batch for the binding's key
(D1's old walk), over writes at the path, beside it, above it and below
it, batches, removes and adds of the row, mirrors moved, views disposed
and scopes ended, with bindings made between commits, inside a batch and
inside an effect, as text, an attribute and `bind()`, through the
builders and JSX too; after each commit every binding's DOM text equal to
the model's. Plants that must turn it red: the binding told in every
commit; told on a write beside it (the beside rule taken out, and told on
every delta of its row); not told when the row is removed; not told when
the row comes back. Speed: m7's line 12, 10,000 DOM bindings
`text(L[k].n, fn)` on 100,000 rows over none, at most 1.3, by line 11's
method (m6's), read on today's code before the change and five times at
the tip; m7's other lines read again.

### fero's slice 4, part 2: the lens, B7: DOM bindings on a path, as built

Built 2026-12-25 (abf0d7d), as decided above, with one line corrected
(the disposed source, below). A lens's `LensAt` (kernel/node.ts) gains
`follow(last, tell)`, at a path below the root: a reader of the lens's
row in its node's path index (D1's `connectKey`), keyed as a path link
keys it (`linkKey`), its handle owned by no scope (the caller's holds
it). Its reader, `Follow` in api/lens.ts, states the rule a path link
follows: it walks the delta's row to the path, returns if the value is
the one it holds (`Object.is`), holds the new one, returns for an
update beside the path, and else calls `tell` with the value, frozen
(`handOut`). `PathLink` is left as it was, so no code that m6 and m7's
lines 9 to 11 time moved. Inside an open batch the attach waits for the
batch's commit (`attachWhenSettled`): the reader is filed, the value read
again, and `tell` called if it moved. render (render/index.ts) asks
`lensAt` at its two places that bind, an `rtext`'s text and `bindAttr`,
and for a lens at a path takes `textAt` or `bindAttrAt`: the value read
at the mount, the text or the attribute written as before (the text
when its string changed, the attribute when its normal form changed),
and `follow` added to the scope render gives the binding; a boundary
around it gets its throw (`guardedAt`). Everything that reaches the two
places (`text()`, `bind()`, a prop, a child, `HTML`/`SVG`, `h`, `jsx`)
moves with them. A root lens, a node and the tests' model handle bind
as before.

- Decided (with the code; it corrects the line above that first said a
  binding made before a source's dispose runs on): a binding made before
  its source's dispose is told nothing more, and one mounted after it is
  told as on any source. The dispose drops the source's effects and its
  path index with its readers (D1), so today's binding (an effect) and a
  path link made before it are not told either; a probe of today's code
  showed it.

**Tests**: 859 *(counted)*, from 851, all in
conformance/lens-binds.test.ts, under render's mock DOM (about 0.7 s):

- Seeded, 100 seeds of an object-born and of an array-born source, 80
  steps each (16,000 steps): a filter, a map, a map below the filter, a
  mirror moved between the source, the filter and the map, a map below
  the mirror, and a filter made in `scope(fn)` that ends. Writes at
  random paths one to four deep (at, beside, above and below every
  binding), removes, patches, inserts, string rows written below
  (bindings at a string row's `length` or first character), batches.
  Bindings made between commits, inside a batch and inside an effect, as
  a `render()` of their own or as a list row, as `text()`, `text()`
  with no function, `bind()` as a prop, a bare lens prop, `HTML.i`, `h`
  and `jsx`; ended (the mount's dispose, the row's remove) at the same
  moments as views are disposed and the mirror moved. The model is an
  effect on the binding's node in the binding's own scope that walks
  each commit's batch for its key and states the rule outright (D1's old
  walk), reading again at the commit for a binding mounted in a batch.
  After each step every counted binding has been given exactly the
  model's values (the mount's by value, every later one the same
  object, all frozen), and its DOM shows the model's value. The run
  reached 7,089 bindings, 9,877 calls, 2,013 ends, 2,244 list rows,
  1,980 moves, 560 disposes, 3,308 actions inside a batch and 3,453
  inside an effect, 110 values moved beside a path (a string row written
  below), 1,167 rows removed under a binding and 1,148 back; the test
  asserts each count's floor.
- Over a backed source (the reference backing, 20 seeds, 30 takes each,
  both numberings, `reuse` at random): bindings on the source, a filter
  and a map of it, made and ended between takes, against a path link at
  each address: the same calls, the same objects after the first, the
  DOM what the lens reads.
- By hand: the rule over one binding (at, below, above, beside, another
  row, clause 8's dropped write, the row removed and back, a batch that
  ends where it began, a remove and an add in one batch, a root lens
  still told every commit); a path below a scalar view refused at the
  mount; a mount inside a batch (the batch so far shown, a run at the
  commit only if the value moved, a run that throws there leaving the
  binding live); beside a path below a string row (no run, the DOM keeps
  `2`, `get()` reads `undefined`); a disposed view, a mount on one, a
  `scope(fn)`'s end, a disposed source; the bare forms through `h()`,
  `jsx()`, a prop and `bind()` with no function.

**Plants**, each alone in its own copy of the tree, the B7 tests run
there:

| plant | red | the seeded run's first failure |
|---|---|---|
| told in every commit (render's two lens checks off: a path lens bound as before) | seeded, backed, 3 by hand | seed 1 step 0: an attribute on the mirror at `b.sub`, a list row, 1 call where the rule gives 0 |
| told on a write beside it (the beside rule out) | seeded, 1 by hand | seed 3 (array-born) step 15: text on the source at `4.sub.length`, 1 call where the rule gives 0 |
| told on every delta of its row (no `Object.is`, no beside rule) | seeded, backed, 2 by hand | seed 1 step 1: a builder on the mirror at `a.length.tags`, 1 call where the rule gives 0 |
| not told when its row is removed | seeded, backed, 2 by hand | seed 1 step 6: a builder on the scoped filter at `0`, 0 calls where the rule gives 1 (`undefined`) |
| not told when its row comes back (an add) | seeded, backed, 2 by hand | seed 1 step 24: the same binding, 0 calls where the rule gives 1 (`{ n: 1 }`) |

**m7's line 12**, 10,000 DOM bindings `text(L[k].n, fn)` on 100,000
rows over none (bar ≤ 1.3): on today's code before the change (2c5e9f4)
1,729.172 (K = 0 1,366.5 ns a write, K = 10,000 2,333,624.7 ns; 110
million calls where 1,100 were due). At the tip, alone (`M7_ONLY=12`)
1.206, and in five full runs of m7, taking turns with nothing else of
this step: 1.139, 1.024, 1.276, 1.098, 1.175 (K = 10,000 medians 1,396
to 1,512 ns a write, K = 0 1,168 to 1,452). It passes in every run. No
cut was made on the binding's path: a told binding is about a tenth of
the writes, and line 12 reads as line 11 (10,000 path links) does in
the same runs, so what is left is D1's index, the cost the two lines
share.

**m7's other lines**, the same five runs, against B6's (min to max,
median; over its bar):

| line (bar) | rows | B7 | B6's median | over its bar |
|---|---|---|---|---|
| 1. bytes kept a key, one deep (≤ 16 B) | 10^5 | 0.0 to 0.1 (0.1) | 0.1 | 0 of 5 |
| 1. bytes kept a key, two deep (≤ 16 B) | 10^5 | 0.0 (0.0) | 0.0 | 0 of 5 |
| 2. a step's share, one key (≤ 150) | 10^3 | 59.8 to 60.6 (60.0) | 61.8 | 0 of 5 |
| | 10^5 | 62.9 to 64.9 (64.4) | 66.1 | 0 of 5 |
| | 10^6 | 68.7 to 88.9 (70.6) | 69.0 | 0 of 5 |
| 3, 4. a step's share, keys spread (≤ 150) | 10^3 | 70.0 to 72.1 (71.1) | 72.5 | 0 of 5 |
| | 10^5 | 171.2 to 187.7 (173.7) | 172.5 | 5 of 5 |
| | 10^6 (recorded) | 214.6 to 289.4 (282.0) | 296.5 | |
| 5. `at(k, 'n').get()` over the direct read (≤ 300) | 10^3 | 143.9 to 148.1 (145.9) | 150.1 | 0 of 5 |
| | 10^5 | 374.8 to 397.2 (385.6) | 387.4 | 5 of 5 |
| | 10^6 (recorded) | 609.6 to 753.4 (701.5) | 785.0 | |
| 6. a kept lens's `get()` over the direct read (≤ 200) | 10^3 | 53.8 to 57.2 (55.9) | 55.9 | 0 of 5 |
| | 10^5 | 49.0 to 61.1 (56.5) | 59.9 | 0 of 5 |
| | 10^6 | 59.0 to 65.7 (62.9) | 65.9 | 0 of 5 |
| 6. a kept lens's `set(v)` over the direct write (≤ 200), and 8. (≤ 300) | 10^3 | 72.3 to 95.0 (73.1) | 82.5 | 0 of 5 |
| | 10^5 | 18.7 to 119.7 (79.3) | 90.0 | 0 of 5 |
| | 10^6 (recorded) | 82.6 to 108.0 (89.1) | 90.9 | |
| 7. a write through two steps over the direct write (≤ 1,000) | 10^3 | 168.7 to 182.1 (174.4) | 189.5 | 0 of 5 |
| | 10^5 | 196.7 to 313.9 (225.4) | 176.0 | 0 of 5 |
| | 10^6 | 99.8 to 188.4 (170.1) | 131.5 | 0 of 5 |
| 9. `connect(fn)` on a root over part 1's `sink(fn)` (≤ 1.10) | 10^3 | 0.945 to 1.031 (0.957) | 1.012 | 0 of 5 |
| | 10^5 | 1.000 to 1.023 (1.008) | 0.998 | 0 of 5 |
| 9. over no listener (recorded) | 10^3 | 125.0 to 173.9 (153.6) | 150.1 | |
| | 10^5 | 157.4 to 179.0 (168.0) | 167.4 | |
| 10. a link at a path over D1's reader of the row (≤ 198) | 10^3 | 261.9 to 304.3 (295.9) | 291.5 | 5 of 5 |
| | 10^5 | 306.2 to 360.7 (325.5) | 318.9 | 5 of 5 |
| 11. 10,000 path links on 100,000 rows over none (≤ 1.3) | 10^5 | 1.152 to 1.322 (1.219) | 1.251 | 1 of 5 |

The lines read as at B6, as they should: this step changed no code they
run. **So m7 stays out of `npm run perf`**: lines 3 and 4, 5 and 10
miss in every run, and 11 in one, as at B6 (the owner's, above).

**m1 to m6** were not read base against tip: the frame's rule asks for
them only where a change touches code they run, and none does. m1 to m4
import the kernel, the operators and the seam, whose only change is a
member and a comment on the `LensAt` interface (no code); m5 and m6
load the api, where a new method on the lens's inspector and a class
only `follow` makes are reached by no write, read or link they time,
and render, which they do not use. `npm run perf` passes at the tip
(the gate's run, below).

**User-facing texts added**: one, an inner guard no app can reach
(`lensAt` and the `LENS` symbol are not exported): `data: follow() reads
a path below the root`. A binding below a scalar view throws at the
mount with the text it threw before, `get()`'s (`data: scalar views have
no children (reading .x)`).

**The rest**: render/index.ts's header states the new promise; README
shows no binding on a path and is unchanged; the site's argument card
binds on a path (`render(host, text(trades.t3.qty))`) and its writes are
at that path, so its words and its figures hold (the binding is no
longer told a commit of `trades` that leaves `t3.qty` as it was); `site/lib` and
`site/gen` were made again (46 modules), and the site's audit reads 0
problems (256 attested elements, 30 proofs). examples/first-app binds
only scalar views and lists, so the surface it uses did not move, and
its check was not run. BUILD_ID moved.

**Open for the owner** (each kept as built until the owner decides):

- **The DOM beside a path below a value that is no object.** A write
  below a string or a number row makes the row an object (clause 10c);
  for a binding beside that write, at the string's `length` say, the
  value there moves while the rule gives no run, so the DOM keeps the
  old text while `get()` reads the new value, as a path link keeps its
  last value with no call (B3). A run there would follow the value and
  be looser than the rule as stated (beside never); the choice is the
  owner's, for links and bindings together.

### fero's slice 4, part 2: the lens, the review's fixes, decided before the code

A review read the lens through B6 (the switch) and found seven bugs, six
tests missing, types out of step with the runtime, pages that say what is
no longer so, and speed left on the table. This section holds the rules
the fixes need that the frame and the owner's picks do not state,
written before the code; the next section says what was built. Each rule
is data's, and none is looser than the frame or a pick.

**Decided before the code.**

- Decided: a walk of a row reads own fields only. At every step of a path
  below a row, a name the value there does not hold as its own field reads
  `undefined`, whatever its prototype gives: `__proto__` (when absent),
  `constructor`, `toString`, `hasOwnProperty`, an array's methods, a
  string's methods. A string's own `length` and characters, an array's
  `length` and items, and an own field named `__proto__` read as before
  (L11 (a): `__proto__` is a key like any). Every read form follows it:
  `get()` and `[value]`, a link's first call and every call after, the
  records at a path (`connect(records)`) and `connect(obj, prop)` at one,
  a DOM binding on a path, a lens at a path given as a reactive argument,
  `rowOf`, and the read a write makes before it (clause 8's compare of the
  leaf before and after: a write of a value equal to an inherited one is
  now a write, where it was dropped). So a link at an inherited name is
  told nothing by a write beside it, as at any absent field. Where B3 and
  B7 say a read through a string gives its own `length` and methods, it
  now gives its own `length` and characters only. No numbered clause
  changes: clauses 8 and 10 speak of the row's leaf, and an inherited
  value is none.
- Decided: `handOut` (every read that gives rows to the app freezes them)
  never walks or freezes a prototype object: an object that is its
  constructor's `prototype` (`Object.prototype`, `Array.prototype`, a
  class's or a built-in's prototype) is an opaque leaf, as a class
  instance is, wherever it sits in a row.
- Decided: a first call that throws makes no link inside a batch too
  (B3's rule). The deferred attach ends the link before its throw goes on,
  to the flush's errors that `batch()` throws, for every `connect` form: a
  root's `connect(fn)` and loop, a scalar's, a path's, `connect(records)`
  and `connect(obj, prop)`, at a root or a path. A DOM binding (B7) keeps
  its own rule: its first run is at the mount, outside the deferred
  attach, and its run at the batch's commit is a later run, so a throw
  there leaves it live, as B7 decided.
- Decided: a link and a DOM binding at a path of a view follow the row
  `get()` reads there. `get()` reads a view's row by its key's text while
  the view holds a row under that text, else the row under the number the
  text gives, if it gives one (`Number(text)`; api/lens.ts `rowIn`). So a
  link at such a key is a reader of both keys in the view's path index,
  and is told the change of the row `get()` reads: that row's delta as
  the view gives it, or, when `get()` moves from one key's row to the
  other's (a mirror moved between a view keyed by text and one keyed by
  number, a union of both kinds gaining or losing a row), the change from
  the row it read to the row it reads now, as a write above the path (a
  whole-row update, an add or a remove). Data's rule then decides the
  call, as for any write above the path. `c.diff[0].key` and the version
  are the row's it reads now. A source's lens, and a numbered view's (keys
  by text), follow one key, as before.
- Decided: a reactive argument's identity, which the dedup cache keys
  views by, is its node and its path's exact steps (the path's keys, each
  with its type, as JSON gives them), so two paths are one argument only
  when every step is the same: `at('a', 'b')` and `at('a.b')` are two.
- Decided: a loop's turn merges by clause 8, as a source's batch merges
  its deltas (kernel `recordUpdate`). On a root, two updates of one row
  whose last row is the first prev (`Object.is`), or whose one path's leaf
  reads as before with every container on the way kept, merge to nothing,
  as a remove and an add of the same row do. At a path and on a scalar, a
  turn whose value is the one the last turn gave has an empty diff. A
  turn still comes for the commits that merged to nothing, with an empty
  diff, as it did for a remove and an add.
- Decided: `connect(anchor, fn)`'s refusal names the form for any first
  argument that is not a function followed by a function (an array, an
  object, a text, `null`), in its words as they are.

### fero's slice 4, part 2: the lens, the review's fixes, as built

Built as decided above, on 73fe8f2, 2026-12-27 and 28: the rules first
(a26ea60), the seven bugs (c5a8434, 38b75f8, 66879d1, 2487d97, 9ab553c,
07fc376, bf2419d), the missing tests (4366838), the types (5bd592b),
the pages (f891e83, dbd943a, b2b2966), two speed cuts (da0237c, and
49dbe6e with 331bf71's comment). No SCHEDULE clause changed
(`SCHEDULE_VERSION` stays 6). The shipped types changed (four places,
below); no verb was added. fero's patch did not change.

**The bugs**, each with its test in conformance/lens-review.test.ts,
seen red on the commit before its fix and green after *(checked)*:

1. Inherited names at a path (c5a8434). Every walk of a row asks
   `Object.hasOwn` at each step: the kernel's `leafAt`, `pathCopy`,
   `pathDelete` and `keptAlong`, and the lens's `get()`, path links and
   the bindings' reader. `plainData` refuses `Array.prototype` and any
   object that is its constructor's `prototype`. Three tests: an absent
   `__proto__`, `constructor`, `toString` and `hasOwnProperty` read
   `undefined` through every read form and links there are told
   nothing; a write of a value equal to an inherited one is a write, and
   no prototype a row holds is frozen; an own `__proto__` is a key like
   any (L11 (a)). Red before: `Object.prototype` frozen, the write
   dropped, the first call given the prototype.
2. A first call that throws inside a batch (38b75f8). `attachLink`
   wraps the attach itself, so the link ends wherever its first call
   runs, for all seven connect forms. Red before at the first form inside
   a batch (the link stayed live).
3. A path link on a view and the row `get()` reads (66879d1). The reader
   is filed under the key's text and its number (`Either`) and told the
   change of the row `get()` reads now; `linkKey` and `intKeyed` are
   gone. Seeded test (40 seeds of 60 steps, mirrors moved among six views
   of both key kinds, unions of both, links, records and DOM bindings at
   random paths; 25,507 checks). Red before at seed 1, step 14.
4. A reactive argument's identity (2487d97): its node and its path as
   JSON. Red before: `at('a', 'b')` and `at('a.b')` gave one view.
5. render's `sameView` (9ab553c): it already compared every step, so
   this was a missing test, not a bug: a list row's component whose lens
   prop moves to another path is made again. Green on the code, red
   under the plant P21.
6. A loop's turn by clause 8 (07fc376): two updates of one row whose last
   row is the first prev, or whose one path's leaf reads as before, merge
   to nothing; a path's or a scalar's turn back at the last value has an
   empty diff. Red before (a row set A, B, A in one turn came as an
   update).
7. `connect(anchor, fn)` (bf2419d): any first argument that is not a
   function, followed by a function, gets the form's own words. Red
   before (`connect([], fn)` gave the options error).

**The missing tests** (4366838), each red on its plant and green on the
code *(checked)*: P03 (the path of `c.diff` at a path and of a loop's
turn is frozen), P04 (a remove and an add of the same row in one turn is
nothing), P05 (a link's value at a path for the records form and
`connect(obj, prop)`), P12 (a loop turn's `deleted` across two paths),
P15 (a path link's first call and a loop's first turn carry the
version). P21's came with bug 5. **P19 is near-equivalent**, so it has
no test: the plant adds a lens link's deferred attach handle to the
scope as well, but the link's core is in the scope already and its end
disposes that handle; at the scope's end the handle is disposed twice,
the second time a no-op, with nothing run between the two. The only
difference is one more entry in the scope's list, which no public read
shows.

**Types** (5bd592b): the seven probe names read `undefined` wherever an
index signature, a `Record` or `any` would make them steps
(`ProbeReads`); a scalar's link gets `ScalarCommit`, `ScalarLoop` and
`ScalarTurn`, whose entries have key `undefined`; `{ signal }` is
`AbortSignalOf` (the AbortSignal the program's types declare, named
through `globalThis`; `never` where none does); an ordered view keeps
`T` for its steps (`OrderedData`, `OrderedMirror`) and gives its rows as
an array in rank order. Every fixture has positives and biting
negatives; still four programs.

**Pages**: CLAUDE.md says what is true now, with a lens's words
(b2b2966); B3's sentence on `connect(obj, prop)` at a path says what it
does; `parentOrderThen` is gone (f891e83); born.test.ts makes a mirror
over `values()` of a mirror, floors 25, 14 and 8, met 37, 21 and 12
(dbd943a). SCHEDULE.md is as it was (the owner's list has the point).

**Speed** *(measured; the 4-core box, the exclusive perf lock)*:

- `SourceNode.versionAt` (da0237c): with no version column it looks
  nothing up unless a remove of the commit named a version; with one, one
  slot lookup. 200,000 reads by keys spread, best of 7, two runs, ns:
  no column 10^3 keys 13.2, 12.8 before, 1.5, 1.6 after; 10^5 92.1,
  107.7 before, 1.5, 1.3 after; a column 10^3 27.7, 24.9 before, 16.7,
  13.7 after; 10^5 152.1, 102.0 before, 98.1, 74.2 after.
- Line 10, a path link's hand-out (49dbe6e, 331bf71): a path link on a
  plain source keeps whether its last value is frozen deeply; a write
  below it then freezes along the write's path only (kernel
  `handOutAlong`), and any other value is walked whole with the last
  value as a reference (`handOutDeep`). conformance/handout-along.test.ts
  compares the frozen state of every object with a twin handed out by
  `handOut`, on seeded rows and writes (400 seeds), a value frozen by
  another reader first, and links on a source against links on a filter
  of a twin source; four plants each turn it red. Line 10's method, the
  commit before and this one in one process taking turns, 11 rounds a
  run, three runs, ns: 10^3 rows 228.2, 256.1, 297.3 before, 91.2, 89.3,
  82.5 after; 10^5 rows 293.5, 210.7, 367.0 before, 125.4, 129.1, 50.7
  after. In the whole m7 (base da0237c and tip 49dbe6e taking turns,
  three each): 10^3 317.0, 308.9, 195.3 before, 133.7, 225.6, 183.9
  after; 10^5 363.8, 305.6, 297.7 before, 275.9, 262.6, 274.4 after. In
  the whole m7 the line reads slower than alone (the same code, run
  after lines 1 to 9); that gap was not closed. Two trims of the same
  code (one fewer check on a write one step below, fewer fields on
  `PathCommit`) read 180.8, 163.4, 217.0 at 10^3 and 234.3, 281.9,
  261.6 at 10^5 in m7: no gain, not kept.
- Lines 3 and 4 and line 5 (10^5): three tries, none kept. A lookup of
  the row at the root step, before the next step asks for it: a step's
  share 198, 204 ns against 192, 187, and `at(k, 'n').get()` 442, 462
  against 430, 412. A step held by one handler class over a shared
  target, by a bench alone: 383 to 438 ns against 431 to 447, inside the
  box's noise, so not built into the lens. The Map lookup moved before
  the steps: no gain. In m7 (base and tip taking turns, three each):
  lines 3 and 4 at 10^5 185.2, 185.8, 193.4 before the line-10 cut and
  184.9, 161.9, 180.1 after; line 5 423.0, 431.1, 429.3 and 396.8, 381.0,
  382.1.
- Line 11 (10,000 path links over none): no cut of its own was found; it
  read 1.195, 1.196, 1.202 before the line-10 cut and 1.192, 1.242,
  1.414 after, in the same m7 runs.

**m7, five runs at the tip** (331bf71, `node --expose-gc perf/m7-lens.ts`
under the exclusive lock; every line of each run, a miss marked `*`;
ns unless a ratio or bytes) *(measured)*:

| line | run 1 | run 2 | run 3 | run 4 | run 5 | bar |
|---|---|---|---|---|---|---|
| 1 bytes kept a key, lens: d[k].get(), one deep | 0.0 | 0.1 | 0.1 | 0.0 | 0.0 | ≤ 16 B |
| 1 bytes kept a key, lens: d[k].n.get(), two deep | -0.0 | -0.0 | -0.0 | -0.0 | -0.0 | ≤ 16 B |
| 2 a step's share, one key, 10^3 | 62.8 | 68.8 | 61.0 | 63.8 | 63.7 | ≤ 150 ns |
| 2 a step's share, one key, 10^5 | 65.6 | 67.1 | 64.3 | 67.8 | 67.9 | ≤ 150 ns |
| 2 a step's share, one key, 10^6 | 78.5 | 76.1 | 76.3 | 81.9 | 72.2 | ≤ 150 ns |
| 3, 4 a step's share, keys spread, 10^3 | 75.3 | 76.8 | 69.9 | 73.0 | 75.7 | ≤ 150 ns |
| 3, 4 a step's share, keys spread, 10^5 | *166.3 | *196.5 | *185.3 | *186.9 | *185.0 | ≤ 150 ns |
| 3, 4 a step's share, keys spread, 10^6 | 291.6 | 267.8 | 314.0 | 238.9 | 306.7 | recorded |
| 5 at(k, 'n').get() over the direct read, 10^3 | 159.5 | 156.9 | 152.3 | 162.4 | 157.5 | ≤ 300 ns |
| 5 at(k, 'n').get() over the direct read, 10^5 | *391.7 | *436.4 | *382.8 | *432.6 | *431.4 | ≤ 300 ns |
| 5 at(k, 'n').get() over the direct read, 10^6 | 737.6 | 670.7 | 743.5 | 709.6 | 741.1 | recorded |
| 6 a kept lens's get() over the direct read, 10^3 | 62.3 | 65.5 | 66.2 | 64.9 | 62.6 | ≤ 200 ns |
| 6 a kept lens's get() over the direct read, 10^5 | 62.9 | 65.7 | 69.7 | 67.3 | 62.8 | ≤ 200 ns |
| 6 a kept lens's get() over the direct read, 10^6 | 80.1 | 72.9 | 76.3 | 87.7 | 86.7 | ≤ 200 ns |
| 6 a kept lens's set(v) over the direct write, 10^3 | 90.9 | 78.1 | 88.3 | 69.6 | 88.2 | ≤ 200 ns |
| 8 a write through a kept lens over the direct write, 10^3 | 90.9 | 78.1 | 88.3 | 69.6 | 88.2 | ≤ 300 ns |
| 6 a kept lens's set(v) over the direct write, 10^5 | 95.8 | 77.7 | 94.9 | 74.6 | 89.6 | ≤ 200 ns |
| 8 a write through a kept lens over the direct write, 10^5 | 95.8 | 77.7 | 94.9 | 74.6 | 89.6 | ≤ 300 ns |
| 6 a kept lens's set(v) over the direct write, 10^6 | 29.3 | 44.5 | 125.9 | 127.7 | 76.5 | recorded |
| 8 a write through a kept lens over the direct write, 10^6 | 29.3 | 44.5 | 125.9 | 127.7 | 76.5 | recorded |
| 7 a write through two steps over the direct write, 10^3 | 179.6 | 176.4 | 220.0 | 179.1 | 172.0 | ≤ 1000 ns |
| 7 a write through two steps over the direct write, 10^5 | 103.6 | 327.5 | 129.2 | 254.7 | 195.7 | ≤ 1000 ns |
| 7 a write through two steps over the direct write, 10^6 | 376.8 | 106.4 | 222.6 | 333.5 | 294.6 | ≤ 1000 ns |
| 9 connect(fn) on a root over part 1's sink(fn), a ratio, 10^3 | 0.816 | 0.987 | 1.015 | 1.009 | 0.994 | ≤ 1.1 |
| 9 connect(fn) on a root over no listener, 10^3 | 160.3 | 121.5 | 127.2 | 152.2 | 136.7 | recorded |
| 9 connect(fn) on a root over part 1's sink(fn), a ratio, 10^5 | 1.072 | 1.008 | 1.016 | 0.978 | 0.985 | ≤ 1.1 |
| 9 connect(fn) on a root over no listener, 10^5 | 172.7 | 128.3 | 156.4 | 128.0 | 113.5 | recorded |
| 10 a link at a path over D1's reader of the row, 10^3 | 191.2 | 196.8 | *210.5 | *206.9 | *221.6 | ≤ 198 ns |
| 10 a link at a path over D1's reader of the row, 10^5 | *270.4 | *252.2 | *234.5 | *240.1 | *244.8 | ≤ 198 ns |
| 11 10,000 path links on 100,000 rows over none, a ratio, the median of 9 runs | 1.221 | 0.944 | 1.248 | *1.467 | 1.202 | ≤ 1.3 |
| 12 10,000 DOM bindings on paths of 100,000 rows over none, a ratio, the median of 9 runs | 1.293 | 1.279 | 1.245 | 1.181 | 1.199 | ≤ 1.3 |

So m7 stays out of `npm run perf`: lines 3 and 4, 5 and 10 at 10^5 rows
miss in every run, line 10 at 10^3 in three of five, and line 11 in one.
Line 10 moved most (B6's five runs read 254.3 to 374.4 at 10^3 and
273.0 to 329.3 at 10^5; now 191.2 to 221.6 and 234.5 to 270.4), still
over its bar in the whole run.

**m1 to m6 by the frame's rule**, base 73fe8f2 against the tip 331bf71,
three rounds taking turns, tip over base (each gate's own number, the
median of the three) *(measured)*: m1 ratio 0.826 (bare 1.080, chain 1.044); m2 brush
0.984, batch 1.061; m3 frame 16 0.935, with versions 1.038, 10^6 keys
1.074; m4 B1 1.000 and 1.000, B2 0.983, B3 best 1.068 (marginal 1.007),
B4 best 1.672, B5 best 1.015; m5 D1 1.020, D2 0.991, D3 1.001, D4 1.029;
m6 K=10,000 over K=0 0.857. The one number over 1.10, m4's B4 best (base
1.119, 0.683, 0.515; tip 1.142, 1.030, 1.149), was read again in a
second set of three rounds of m4: B4 best 1.001 (base 0.653, 1.078,
0.667; tip 1.131, 0.668, 0.663), so it is the box's noise (that best
reads near 0.66 or near 1.1 from run to run), and every other m4 number
in the second set is at or under 1.033. Every gate passed in every run
(42 runs).

**The 24 plants run again at the tip** (the review's plants, the same
faults; P24's text adapted to the new identity line, the same fault:
an identity with no path), the whole suite each, the build id's test
left out of the count *(checked)*:

| plant | tests red | one of them |
|---|---|---|
| P01 at-infinity | 1 | at(...keys): the same lens as the property steps, all keys at once; a number becomes … |
| P02 pathcommit-update-no-version | 1 | c at a path: first, origin, one diff entry read at the lens (key, row, prev, the … |
| P03 relpath-unfrozen | 1 | c.diff's path at a path and a loop turn's path are frozen, as every path data hands out … |
| P04 merge-remove-add-same | 1 | a remove and an add of the same row in one turn is nothing; of another row, an update … |
| P05 link-value-records-path | 1 | a link's value at a path is the value there now, for the records form and connect(obj, … |
| P06 records-initial-ignored | 13 | W2 connect opts: clone:false delivers BY REFERENCE; initial:false skips the opening … |
| P07 snapshot-freeze-ignored | 3 | W9: snapshot({freeze:true}) — deep-frozen safe hand-out; writers unaffected |
| P08 each-not-handed-out | 1 | a view freezes what it hands out: [value], a path, rowOf, each, the rows of get() |
| P09 aborted-signal-born-live | 1 | lifetimes 12, 13: a link whose signal had aborted is born ended; an end while a loop … |
| P10 held-dedup-hit-returned | 8 | dedup: a DISPOSED cached view is evicted, not handed back |
| P11 mirror-move-to-path | 1 | B6, the switch: $(), backed(), handleFor() and every operator give a lens; the forms L2 … |
| P12 loop-deleted-flag | 1 | a loop turn's deleted flag: kept for one path deleted, dropped when two paths merge (P12) |
| P13 root-link-value-new-lens | 3 | connect(fn) on a root: called at attach with the rows so far, then once per commit that … |
| P14 last-is-first | 2 | B6, the switch: $(), backed(), handleFor() and every operator give a lens; the forms L2 … |
| P15 path-first-call-no-version | 1 | a path link's first call and a loop's first turn carry the row's version (P15) |
| P16 scope-aggregate-order | 1 | fn that throws: its scope ends and the throw goes on; with the end's own throw, one … |
| P17 rowof-hot-no-handout | 1 | a view freezes what it hands out: [value], a path, rowOf, each, the rows of get() |
| P18 bytes-path-allowed | 2 | bytesPerRow: a view, a scalar, a lens at a path, a backed source and anything not a … |
| P19 attach-owned-ignored | 0 | none (near-equivalent: above) |
| P20 path-origin-null | 2 | c at a path: first, origin, one diff entry read at the lens (key, row, prev, the … |
| P21 sameview-keys-unchecked | 1 | a list row's component whose lens prop moves from one path to another is made again, … |
| P22 scalar-link-first-false | 1 | connect(fn): seeded links at every depth, on a source, a filter, a map, a root and a … |
| P23 patch-key-not-coerced | 5 | array sources: minted keys via sugar, insert/patch, iteration |
| P24 reactive-lens-identity-no-path | 8 | a reactive argument's identity is its path's exact steps: at('a', 'b') and at('a.b') … |

Every plant but P19 is caught; P19 is near-equivalent (above).

**fero** (origin/v5 at 5276396, a scratch checkout, data's `dist` built
from this tree and linked as its `data`, the patch applied): client
527 of 527, derive 86 of 86, server 199 of 199 (its native addon built
as the ts-server gate builds it), world 235 of 235, and the `walls`
gate `ok walls: 157 files, walls 1 to 7 hold`. The patch did not change
(three files, 4,695 bytes, `git apply --check` clean on 5276396).

**Gates at the tip** (331bf71, with this section) *(checked)*: `npm test`
876 of 876 pass; `npm run typecheck`, the four programs, pass (TypeScript
5.7.2); `npm run perf` passes, m1 to m6 (m6's K=10,000 over K=0 1.222);
`node contract/build-id.mjs --check` is `ok`; `npm run pack:check`
builds 42 `dist` modules (gates and the consumer smoke ok) and packs 49
files, as at B6; `site/lib` and `site/gen` made again are the same but
for their build times, and the site's audit, in a headless Chromium,
reads 255 attested elements and 0 problems with `--proofs 30`;
examples/first-app's check, against a tarball packed from this tree,
ends `ok first-app` (the ordered view's types moved; the app is
JavaScript, and its check runs the code).

**Decided** (each in its commit's body):

- A walk of a row reads own fields only; a string reads its own length
  and characters, not its methods; no numbered clause changes.
- Own fields are asked with `Object.hasOwn` at each step (1 to 11 ns a
  step in a bench; a check of the prototype's fields first was no faster
  on rows of mixed shapes).
- Operators' column reads (`sum('n')`, a filter's field) are not path
  walks and are left as they are.
- `handOut` treats an object that is its constructor's prototype as an
  opaque leaf.
- The deferred first call that throws ends the link for every connect
  form, and its throw still goes to the flush's errors, which `batch()`
  throws; a DOM binding's run at the batch's commit stays a later run, so
  a throw there leaves it live (B7).
- A link and a binding at a view's path read both the text key and its
  number in the path index, and are told the change of the row `get()`
  reads, a move between the two as a write above the path, keyed by the
  row it reads now (a remove by the row it left); the reader is filed
  under the text and `Number(text)` whenever the text gives a number, as
  `get()` reads it (`'01'` and `''` among them).
- A reactive argument's identity is its node and its path as JSON, which
  escapes its own separators, so no step can forge another path.
- render's `sameView` needs no change; the finding is a missing test.
- A loop's merged update whose row is its prev, or whose one path's leaf
  reads as before with every container kept, is nothing; a path or
  scalar turn back at the last turn's value has an empty diff; the turn
  still comes.
- `connect(anchor, fn)`'s refusal covers any non-function first argument
  followed by a function.
- A look inside a part found frozen reads at most 32 parts on a write
  and 4,096 at a link's first value; past them it says "not frozen
  deeply", which only costs speed.
- The hand-out along a path is for path links on a plain source only (a
  view's rows may be made by its function; a binding keeps `handOut`).
- Rows that hold getters or Proxies are outside the hand-out's claim (a
  read there may give another object each time; neither walk hands the
  app a frozen value there).

**Open for the owner**, the lens's list as it now stands (each kept as
built until the owner decides):

- **The words users read** that the switch added or changed: B6's list,
  above, as it stands; the `connect(anchor, fn)` text now comes for any
  anchor, in the same words.
- **A lens at a path in an operator's function slot** is called as a
  function (B6).
- **`connect(obj, prop)` at a path** follows data's rule like every link
  at a path (set at the attach, then only when the value there is not
  the one it last set), where the handle set it in each commit; L7 kept
  the form, and its timing is the owner's to confirm.
- **The DOM beside a path below a value that is no object** (B7), for
  links and bindings together.
- **SCHEDULE.md's clause 4 still names "tap fns"**, which the switch took
  away; a clause's words are the owner's and ride the next bump.
- **m7's bars**: lines 3 and 4, 5 and 10 at 10^5 rows miss in every run
  of five, line 10 at 10^3 in three and line 11 in one (the table above);
  the bars stay, and m7 stays outside `npm run perf`.
- **m1's ratio and m4's bests against data-5's tip before the lens**: B6's
  point stands as B6 read it. Against 73fe8f2 no number of this work
  reads over 1.10 by the rule (m4's B4 best once, 1.001 in the second
  set).
- **fero's pin move**: fero's client and two of its server tests move
  with the switch (the patch, unchanged); fero moves its pin when the
  owner says.

### fero's slice 4, part 2: sources in two levels, decided before the code

Sources in two levels are D3 (fero's LENS 4.5; TRANSFORMS 9.1: "two-level
stores and operators at a partition; whole-resource views at depth 2
keyed, tied and paged by (partition, row)"), ledger rules `data-store.6`
("A source can hold rows in two levels, partition then row, and an
operator can run inside one partition") and `data-store.7` ("A view over
a whole two-level source keys, breaks ties and pages by the pair of
partition and row, by their text keys, never by a row number"). It
stands on D1 (a row's link is a reader in the path index) and on D2
after its switch (B6): the handle is gone and every step is a lens, so
this frame speaks of lenses only.

The design record is fero's: its DECISIONS V5-12 (pick 4: `{ before }`
goes for `depth: 1 | 2`, and the first key is always the partition; pick
9: D3 comes after D1 and D2), V5-14 pick 6, V5-15 (picks 3, 5 and 7) and
V5-86 (the lens's picks, L1 to L11); LENS 1.1 and 4.5; ANYPATH;
TRANSFORMS 4 and 9.1; the prototypes E-55 (claim 19, `depth: 2` on
today's data) and E-57 (XB-6 and XB-7, ties and pages by the pair); and
fero's spec at its pin: SURFACE 7.2 item 19 and 7.3 item 22, SHAPES 5.1
and its call 6, ROWSTORE 7. Where the record decides, the line is named.
Where it does not, the choice is the owner's: it is asked in item 5 (P1
to P7), and the frame says what is built if the pick is taken. Nothing
here is built yet.

**1. A two-level source.**

*Making one.* `$(value, { depth: 2 })` and `backed(backing, { depth: 2
})` (P1; the word is the record's: LENS 1.1's `fero('chat', { server:
true, depth: 2 })`, V5-12 pick 4). The value is `{ [partition]: { [row]:
row } }`. The depth is fixed when the source is made. 1 stays the
default, and nothing at depth 1 changes but one field of the commit
object (item 3 (e)). The record's partition function (V5-12 pick 4:
built later) is not part of D3.

*Rows and keys.* A row sits at two keys, its partition's and its own.
Both are text, and every string is legal in each, NUL and `__proto__`
among them (clause 11; L11 kept `__proto__` a key). Nothing at depth 2
is array-born: an array value, or a partition that is an array or not a
plain object, is refused when the source is made, naming it, and `at()`
makes a number step text, as on an object-born source today. A
partition is its rows: one with no row is not there, so `{ p: {} }`
makes nothing, and a partition's last remove takes the partition with
it.

*Each level of the lens.* Steps are D2's: `d.p` or `d.at(p)` is a
partition, `d.p.r`, `d.at(p, r)` or `d.at(p).at(r)` a row, `d.at(p, r,
...path)` below it, and a name is a key until it is called.

| Lens | `get()` | Writes | `connect` | Operators |
|---|---|---|---|---|
| the root `d` | every row, as `{ [p]: { [r]: row } }`, frozen | `set`, `remove` and `raf` refused, as at depth 1; `ingest` and the lane with keys `[p, r, ...path]` (below); `promote()` does nothing (the index is made with the source); `insert` and `patch` refused, naming a partition's (P5) | `connect(fn)` as at depth 1, `fn(value, c)`, each `c.diff` entry with its `partition` (item 3 (e)); `connect(records)` keyed `[p, r, ...path]`; `connect(obj, prop)` the nested value; `sink(obj)` and `c.recs()` as P3 says | every operator, over every row (item 2) |
| a partition `d.at(p)` | `{ [r]: row }`, or `undefined` when it has no row | `set(rows)`: each row given set, every other row of the partition removed, one batch; `remove()`: every row of it, one batch (V5-15 pick 3); `raf()`: a writer of `set(rows)`; `patch(pairs)` (P5) | a collection link, `fn(value, c)`, its `c` holding only this partition's rows (V5-15 pick 7: "a depth-2 commit cut to the link's rows"); records keyed `[r, ...path]`, relative to the lens as D2's are | every operator, inside the partition (item 2). Today this throws "operators on a partition come with D3" |
| a row `d.at(p, r)` | the row | `set(v)`, `remove()`, `raf()`, as at depth 1 | a path link, D1's, by data's rule (V5-15 pick 1) | none, as at a depth-1 row |
| below a row | the value there | as at depth 1 (clause 10) | a path link | none |

`connect()`'s loop, `{ signal }` and `disconnect()` are D2's at every
level. The other reads L2 kept: `[value]` is `get()`; `snapshot()` is a
Map by partition of Maps by row key (at a partition, the Map by row
key); `each(fn)` calls `fn(key, row, partition)` (P2) in pair order
(item 2); `rowCount()` counts every row at the root and the partition's
at a partition; `first()` and `last()` are as at depth 1. `scope(fn)`
(B4) is unchanged: a view made at a partition joins the scope it is made
in.

*Versions.* One version a row (V5-15 pick 5): the version column by row,
as at depth 1, and `c.diff` gives each row's version as part 1 does. A
partition has no version: `versionOf` at a partition throws, naming the
row's form. A commit's position inside one partition (`c.version`, V5-13
pick 4) is fero's log, not data's.

*`rowOf` and `versionOf`* (P4): `rowOf(target, ...keys)` takes the keys
that reach a row from the target, two from a depth-2 root or a view over
every row, one from a partition lens or a depth-1 target. It reads as
`target.at(...keys).get()` does and keeps nothing. `versionOf` is the
same.

*`bytesPerRow`* (`data-store.9`, built at depth 1; T8 builds it at depth
2): at depth 2, the store's bytes, the partition index among
them, over its rows. A partition lens is refused: its rows share one
store.

*Ingest and the lane.* A record's key is a path, `[p, r, ...path]`
(fero's `record-key.1`: a row key's first step is its partition; SHAPES
5.1: fero's decoder joins the row key's steps and the field path, as it
does now). An update needs two steps at least; one step is refused for
that record (`onReject`), since fero's leader sends a partition's write
as row records (V5-15 pick 3). A remove of `[p]` removes every row of p,
of `[p, r]` the row, of a longer key a field (clause 10). An insert
names `[p]` with the row key in `at`, or `[p, r]`: depth 1's rule one
step down. Versions ride beside, one a record, as now. `ingest()`'s v2
profile takes the same paths; its native profile is P3's.

*`exportContract()`* is unchanged: no operator and no reserved name
comes (`depth` is an option, not a verb), and under P3's pick
`SCHEMA_VERSION` stays 3.

**2. Operators.**

*Inside one partition* (`data-store.6`): `d.at(p).filter(fn)`,
`d.at(p).az('at')`, `d.at(p).sum('n')`. A partition lens's operator is
made over the partition's node (item 3 (c)), a collection whose rows are
the partition's, so every operator's code runs over it as over a
depth-1 source: the row operators, the orders and between, the set
operators, the buckets, the aggregates and quantiles, reduce, distinct,
keys and values, to and mirror. It sees only its partition's rows: the
source hands a partition node no other partition's delta. Operators run
on a root and a partition only (ANYPATH 3, row 14): a row, a field and a
view's partition take none, and a view's partition lens (`v.at(p)`)
reads and links.

*Over the whole source* (`data-store.7`): `d.filter(fn)`, `d.za('at',
10)` run over every row, each row keyed by its pair. What goes out is
P2's: under its pick, the row key with its partition beside it, never
the key data keeps inside (item 3 (a)) and never a row number. A view
over every row keeps its source's two levels for reads and links
(`v.at(p)`, `v.at(p, r)`); an ordered one's value is its rows in order,
as at depth 1.

*Ties and order.* An ordered view breaks a tie by the pair's texts, the
partition's first and then the row's, each in UTF-16 code units
(JavaScript's `<`): never by a row number, by arrival, or by the row key
alone (E-57 XB-6: 400,000 checks, 0 mismatches; its plant, ties by the
row key only, failed 1,000 of 1,000). That pair order is every other
order at depth 2 too: `limit(n)`, `reverse()`, and every output with no
order of its own (`each()`, `[value]`, `to()`, a bucket's rows, the
rows of a commit). So the whole family of a depth-2 source, plain or
backed, has no arrival order (data's `noArrival`), as a backed source's
family has none now (BACKING.md section 5 item 5). Why: a client's plain
source and a server's backed one then give every output in one order,
where arrival order would differ from server to server, and today's
machinery for nodes with no arrival order carries it unchanged. Cost: an
output with no order of its own is sorted where it is given out (data
5's backing readings above: a backed filter view's `each()` at 10^5
rows, 53 to 62 ms against 3.2 to 4.5 plain), and a partition's outputs
sort only its rows. A DOM `list()` over an unordered view of the family
is refused, as over a backed source's, naming `az` and `za`; its row
function is `(row, key, partition)` under P2.

*Pages.* N4's `az/za(field, n, { after })` is not built in data. When
it is, a cursor over every row at depth 2 is (value, partition, row),
and inside a partition (value, row) (TRANSFORMS 4; XB-7: 984,927 rows,
each seen once across cuts). D3 fixes the tie order pages will stand on,
and nothing else of pages.

*Set operators* take operands of one family (views of one source, its
partitions among them): their keys are of one domain, so the union of
two partitions' views is keyed by pair. An operand of another source,
or of a depth-1 source, is refused, as two key domains are now
(ops/setops.ts).

*A backed source of depth 2* keys its rows by its backing's row
numbers, one a pair (fero's row store numbers a place, and a key
removed and added again in one take keeps its number, so one take never
names a key at two numbers: SHAPES' row number, data's B6). data's key
cache by number holds both texts, each partition's text kept once, and a
key is read only for a row a take makes a delta for, or a read needs,
as now. No number leaves data (ROWSTORE 7): every key that goes out is
the pair of texts, and every order is pair order. A partition node's
first state is one pass over its partition (fero's call 6, form 3), not
over every row. The backing's forms for pairs are P6's.

*The order of the build* (item 6): a partition's node and the operators
inside it first (T3), since they give out only row keys; then views over
every row (T4), which give out pairs.

**3. The kernel.**

*(a) One store a source.* E-55 claim 19 made each partition a data
source: a one-row partition then cost +887 to +1,196 B over flat with
PA-17's index, and the fold 1.10 to 1.53 times; partitions of 100 rows
and more passed (0.78 to 1.10 times, and less memory than the index). A
plain two-level `Map` was the cheapest store at every size, so the cost
is a data source a partition, not two levels. A store a partition would
keep most of it: a store's own Maps and arrays for each partition. So D3
makes one store a source. Its rows are keyed inside by one key a pair,
and PA-17's index sits in the store: a Map from a partition's text to
the set of its rows' keys (the record's two-level Map, as the index),
kept in the same step as the row on every write. That is flat with the
index, the bar's own base, at no more bytes a partition. The index gives
a partition's rows (a first state, `set(rows)`'s removals, a partition
node's making) with no walk of every row (claim 19: flat with no index
walks every row, 30 to 40 ms at 10^6 rows). The version column, the
slots and compaction stay as they are. A depth-2 source is filled by one
walk of its value when it is made (no adopted lane), so `promote()` has
nothing to do; the making is recorded (the speed lines).

On a plain source the key inside is the pair joined so that no two pairs
share one: each NUL in a part becomes NUL then U+0001, and the two parts
join with two NULs. So `a/b`,`c` and `a`,`b/c` are two keys, and so are
`a\0`,`b` and `a`,`\0b`. NUL is the smallest code unit, so joined keys
sort as their pairs do (partition, then row), and a tie or a sort over a
plain family compares two strings. The joined key stays inside data.
Clause 11's "no separator assumption may leak into key handling" holds:
v2's bug was a join with no escape, which made two keys one; this join
is undone exactly and never seen, its plant is that bug (T2), and the
clause's NUL case runs at depth 2. On a backed source the key inside is
the backing's row number (item 2).

Why not numbers on a plain source too: a pair number would save the
joined strings (claim 19's two-level Map keyed rows by their row key
alone), but numbers are given again to other pairs, and a disposed view
over a plain source keeps its last state readable (clause 2b), which
numbers given again would break unless every copy kept its keys' texts.
The joined key keeps every clause as it is. T1 records the bytes a row
against a source keyed by row text alone; if they matter, numbers are a
later step.

*(b) The family's keys.* Every node whose rows come from a depth-2
source keys them as its source does (`domain`, set once when the node is
made, as a numbered node's is) and has no arrival order (`noArrival`).
So today's machinery for numbered nodes carries the family: every
subscription goes through `outward()` and the node's translator, every
read through kernel/textkeys.ts's helpers, every user function that
takes a key is wrapped (`textKeyed`), and outputs with no order of their
own come in key order. What changes: a domain gives a key two texts, its
partition's and its row's (today one); the translator writes both where
it writes one; key order is pair order (on a plain family the key inside
itself, on a backed one the two texts); a key coming in is a pair.
`backedOf()` stays "only a backed source is its own domain": a plain
depth-2 source's domain is a small object beside it that listens to
nothing.

*(c) Partition nodes.* An operator or a collection link at a partition
needs a node whose rows are that partition's. It is made on first use,
one for each partition of a source (found from the source's index), and
dropped with its last child and effect. Its rows are its source's
(`readsThrough()`), so a disposed one keeps a copy as a filter does
(clause 2b). It is not among the source's children: at each commit the
source hands each delta to the node of its partition, if there is one,
by one lookup a delta (the partition of a joined key is found by a scan
to its separator; of a backed key, from the key cache). So a commit
settles only the touched partitions' nodes, and a source with no
partition node pays one check a commit. Every walk that follows children
(dispose and the cut-off, `cutBelow`, `cutWith`, `cutOff`; heights;
births, `rebirth()`; the dedup cache) meets a source's partition nodes
as it meets its children. A partition node is at height 1, its views
above it, so clause 3's order holds, and a partition's link is an effect
of its node (clause 4). This is the build's main risk, a walk that
misses a partition node, and T3 checks every walk, seeded.

*(d) D1's index.* A path link at or below a row (`connectKey`) is filed
by the row's key inside; one at a pair with no row waits by its two
texts, as a numbered node's key with no row waits by its text, and is
filed when the row comes. A partition's link is not in the path index:
it is an effect of the partition node. `bytesPerRow` counts the store,
its index among it (T8).

*(e) The commit's batch.* Inside, a batch keys its deltas by the
family's keys, and delta.ts is unchanged: one key a delta and at most
one delta a key (clause 8), so at most one a row. Outward, the commit
object's entries gain `partition`, on `c.diff` and on `c.order`, at
every depth, at depth 1 the row's own key (V5-15 pick 7, "`partition` on
every diff entry"; ANYPATH T7). A partition node's batch holds only its
partition's deltas, so its link's `c` is cut to its rows (pick 7). The
native record forms are P3's.

*(f) SCHEDULE.* No numbered clause changes, and SCHEDULE_VERSION stays
6. Clause 1: `set(rows)` and a partition's `remove()` are one batch of
row writes. Clause 2: reads as at depth 1, 2b's two cases as they are (a
plain family's disposed view keeps its last state readable, a backed
one's throws). Clause 3: a partition node is a view at height 1. Clause
4: a partition's link is an effect of its node, and an operator at a
partition that throws is isolated as any view is. Clauses 5, 6 and 9 are
not touched. Clause 7: a partition's link attaches through
`attachSettled`, as every link does. Clause 8: "per key" is per row, the
pair. Clause 10: paths below a row are as now; a write at a partition is
a partition's write (item 1), never clause 10's whole-row write. Clause
11: each part is an arbitrary string, but the clause's sentence names one
key a row (P7). A clause change, if the owner wants one, rides
`data-contract.2`.

**4. What fero changes** (in fero's own step, its pin moved after AD, as
SURFACE 6 says):

- client/src/data.ts: a resource of depth 2 gets `$({}, { runtime: rt,
  name: 'fero', depth: 2 })`. Its `Store` takes pairs: `row(p, r)` and
  `version(p, r)` through `rowOf(d, p, r)` and `versionOf(d, p, r)`
  (P4), `changed()` keyed by each entry's `partition` and `key` (P2), and
  `keys()` from `d.each((key, _row, partition) => …)`. A resource of
  depth 1 is as now.
- client/src/fold.ts: `checkKey` takes a row key of two steps at depth 2
  (it throws `Unfoldable` now), and an `Entry`'s `partition` is data's,
  at depth 1 the row's own key, as fold.ts makes it now. The lane's
  records are `[p, r, ...path]`, the decoder's two lists joined, as now.
- client/src/key.ts: `depthOf` is unchanged. What still waits on fero's
  settings record: which user resources have depth 2 (SURFACE 7.2 item
  19, 7.3 item 22). Until slice 2's settings record tells a client a
  resource's depth, only `#groups` and the tests' `DEEP` names are held
  at depth 2, and no app reaches a room; with D3 those rows are held in
  two levels in data, not at depth 1.
- server/backing.ts: a resource of depth 2 gets `backed(b, { runtime,
  name, depth: 2 })`, and its backing gives P6's pair forms:
  `rowText(steps, num)` takes two steps at depth 2 (it throws on any
  count but one now), a row is found by pair, a number gives its
  partition and its row key, and a partition's rows come from call 6's
  form 3, a pass over one partition.
- A7 and A13 wait on AD (SURFACE 6), of which D3 is a piece.

**5. Questions for the owner.** Each with its options, their cost and a
pick. The build takes the pick unless the owner answers otherwise.

- **P1. How a two-level source is made.** (a) The option `depth: 2` on
  `$()` and `backed()`, fero's word (LENS 1.1, V5-12 pick 4). Cost:
  `$()`'s and `backed()`'s types gain an overload whose lens has two key
  levels. (b) A call of its own, such as `$.two(value)`. Cost: a second
  name for one idea. (c) The depth read from the value. Cost: `{ p: { r:
  row } }` is also a depth-1 source of object rows, so it cannot be
  told. **Pick (a).**
- **P2. How a pair goes out.** (A) In two places: the row key where a
  key goes now, and its partition beside it: `partition` on every
  `c.diff` and `c.order` entry; the argument after the key in a user
  function (`filter((row, key, partition) => …)`, `map`, `reduce`,
  `group`, `each((key, row, partition) => …)`, `list`'s row function);
  the first step of a path (records, `at()`); the first level of a
  nested value (`get()`, `snapshot()`, `to()`). A key as a value
  (`keys()`) is the row key, filed under its partition. Cost: a function
  passed bare gets one more argument at depth 2 (`map(JSON.stringify)`
  would take the partition as its indent), and a whole key is read from
  two places. (B) One frozen pair `[partition, row]` in place of the
  key, the same object while the row lives. Cost: a key at depth 2 is
  no longer text, `String(key)` gives `p,r` (the joined-text bug class
  clause 11 names), and an array is kept a row. (C) data's joined key
  given out, with a call to split it. Cost: an encoding fixed for good
  that users must never build by hand, and fero's keys, lists of steps,
  turned both ways. **Pick (A)**: it is the record's own form wherever
  the record speaks: `partition` beside `key` on each diff entry (V5-15
  pick 7; ANYPATH's `d.partition, d.key`), a key as a list of steps
  (SHAPES 5.1), `chat.data[room][id]` (LENS 1.1).
- **P3. The native record forms over pairs.** The native wire records
  (`WireRecord`) and the object sink's batch (delta.ts) name one key a
  row, and a depth-2 row's key is a pair. (a) Wherever such a record or
  batch would name a depth-2 row by its key, `c.recs()`, `c.text()`,
  `wireSink` and `sink(obj)` throw, naming `connect(records)` and
  `c.diff`, until `data-contract.2` puts the partition in the contract.
  Cost: those forms wait at depth 2; fero's client reads `c.diff` only.
  (b) The partition in `WireRecord` and in delta.ts's row deltas now,
  `SCHEMA_VERSION` 4. Cost: a contract change before the merge contract,
  which `data-contract.2` makes once, in both repos. (c) Over every row, the
  partition as the record's key and the row key as its path's first
  step. Cost: no change of shape, but a row's add reads as an update at
  a path, and an ordered view's records, which name places of rows, are
  still refused. **Pick (a).**
- **P4. `rowOf` and `versionOf` at depth 2.** (a) `rowOf(target,
  ...keys)`, the keys that reach a row from the target (two from a
  depth-2 root, one from a partition lens), any other count refused;
  `versionOf` the same. Cost: overloads by depth in the types. (b) One
  key argument, the pair as an array, `rowOf(d, [p, r])`. Cost: an array
  as a key, a new form. (c) Only through a partition lens, `rowOf(d.at(p),
  r)`. Cost: a lens made for each read (a D2 step, 50 to 100 ns).
  **Pick (a)**, which takes (c)'s form too, since a partition lens is a
  target.
- **P5. The writes the record does not name at depth 2.** The record
  gives a partition `set(rows)` and `remove()` and refuses the root
  (V5-15 pick 3). (a) `patch([[row, value], …])` at a partition (those
  rows set, no other removed); `raf()` at a partition a writer of
  `set(rows)`; `insert` refused (a depth-2 row's key is text, so none is
  minted); at the root `ingest`, the lane and `promote()` only. Cost:
  rows of many partitions in one commit are written in `batch(() => …)`
  over partition lenses. (b) As (a), with `patch` at the root taking
  `[[p, r], value]`. Cost: P2's (B) pair form in one verb. **Pick (a).**
- **P6. The backing's interface at depth 2** (`RowBacking`, `RowRead`
  and `Teller` are exported types). (a) The same three for a backing
  made with `depth: 2`, with pair members: `RowRead.part` beside `key`,
  `find(part, key, out)`, `numOf(part, key)`, `partOf(num)` beside
  `keyOf(num)`, and `pass(out, visit, part)` for one partition (fero's
  call 6, form 3); the `Teller` unchanged, since a notice names a number.
  Cost: members a depth-1 backing leaves out. (b) Three more interfaces
  for depth 2. Cost: twice the surface, and C5's check (`RowNumber` in
  the three backing interfaces only) grows to six. (c) The backing gives
  fero's row-key list bytes as one key, and data reads them. Cost: data
  learns fero's key encoding. **Pick (a).**
- **P7. SCHEDULE's words at depth 2.** No clause needs a new rule (item 3
  (f)), but clause 11's "Row KEYS are arbitrary unicode strings
  (object-born) or minted ints (array-born)" names one key a row, and
  clause 8's "per key" means a row's whole key. (a) No clause text
  changes in D3; at `data-contract.2`'s bump clause 11 gains one
  sentence: a depth-2 row's key is a pair, partition then row, each an
  arbitrary string, with its NUL case at depth 2 (pinned by T2 before
  then). Cost: until that bump the clause's words fall short of depth 2.
  (b) The sentence now, SCHEDULE_VERSION 7 in both repos. Cost: a bump
  of its own, where `data-contract.2` plans one for the merge contract.
  (c) No sentence; the tests pin it. Cost: the law does not say what a
  key is. **Pick (a).**

**6. The plan of the build.** Each sub-step is one commit or a few, and
each is green alone: `npm test`, `npm run typecheck`, `npm run perf`
(the new gate from T2), `node contract/build-id.mjs --check`, and fero's
suites against this tree for each change to the api, kernel or seam.
The base is D2's tip once its switch (B6) has landed. A bug fix found on
the way ships with the test that catches it, red on the code before.

The tests' models: **M1**, a depth-1 source whose keys are the pair as
JSON text (`JSON.stringify([p, r])`: one key a pair, and no two pairs
one), every output read back to pairs and put in pair order, an ordered
view's by the model's own sort (the view's comparator, then the pair);
**M2**, one plain source a partition (claim 19's way), for everything
inside a partition. Keys are drawn from a small alphabet with `/`, NUL,
U+0001, `__proto__`, an emoji (two code units) and digits, the same row
keys in several partitions, and a partition key that is the start of
another.

- **T1. Readings before any code.** Claim 19's ways on data at the base:
  flat (one source keyed `p/r`), flat with PA-17's index (kept by the
  bench on every fold, as E-55's was), a source a partition, and a plain
  two-level `Map` as a floor; the fold, bytes a partition, a partition's
  first state and a row write, over claim 19's grid; and bytes a row of
  a source keyed by row text alone. They go into a new gate,
  perf/m8-two.ts, which the depth-2 way joins at T2.
- **T2. The store and the source** (kernel, not exported yet): making,
  the joined key and the partition index, every write at every level
  (`set(rows)` and a partition's `remove()` one batch each), reads,
  versions, the family's domain with its two texts and pair order,
  `noArrival`. Tests: conformance/two.test.ts, seeded, against M1 and M2,
  after writes and inside batches and effects: every read at every
  level, and `c.diff` of every commit (each entry's `partition`, `key`
  and version); clause 11's NUL case at depth 2. Plants that must turn it
  red: the join without its escape (two pairs one key: `a/b`,`c` and
  `a`,`b/c` joined with `/`; `a\0`,`b` and `a`,`\0b` joined with NUL);
  the index not kept on a remove (a partition's `set(rows)` leaves a
  row); `set(rows)` as two commits (a reader sees it half done: V5-15's
  REJECTED split); a partition with no row read as `{}`.
- **T3. Partition nodes, operators inside a partition, a partition's
  links.** Tests: seeded, every operator at a partition against the same
  operator over M2's source of that partition, after writes, in batches
  and in effects, with views made inside batches (born.test.ts's shapes
  at depth 2), disposed and cut off; every link's calls counted. Plants:
  a partition node handed another partition's delta, or the whole batch;
  a partition node not dropped (counted: none left once its last view
  goes); a commit that settles every partition node (counted); a
  partition link's `c` not cut to its partition; a dispose of the source
  that leaves a partition node's view live (a walk that misses partition
  nodes).
- **T4. Views over every row**: pairs going out (P2), ties and every
  order by pair, set operators over one family. Tests: seeded, every
  operator over the whole source against the same operator over M1,
  outputs equal exactly and in order; XB-6's case as a fixed test (five
  partitions, row keys `o0` to `o11` in each, one partition key an
  emoji, `za(s, 10)`); a twin given the same rows in another order,
  every output byte-equal (no arrival order is used). Plants: a tie
  broken by the row key alone (XB-6's planted failure); a tie broken by
  arrival; an entry going out without its partition; `keys()` giving the
  joined key.
- **T5. The outward forms**: `connect(records)`'s paths, P3's refusals,
  `rowOf` and `versionOf` (P4), the lane and `ingest()` at depth 2,
  `exportContract()` unchanged (asserted). Tests: every commit's records
  replayed into a fresh depth-2 source, equal; rowof.test.ts's shape at
  depth 2 against `at(...keys).get()`; the lane against the lens's
  writes on a twin. Plant: `rowOf` by row key alone (two partitions'
  rows of one key read as one).
- **T6. A backed source of depth 2**: P6's forms, the reference backing
  at depth 2 (conformance/backing-ref.ts: pairs, a seeded numbering, a
  pass over one partition), a take's deltas handed to partition nodes,
  B6 by pair. Tests: C2's shape (backed against plain at depth 2 over
  seeded takes), C4's (two numberings, byte-equal in every output
  exactly), C6's (listening through partition nodes), C3's clauses 1 to
  8 at depth 2. Plants: a row number going out as a key; a tie broken by
  row number; the key cache by row key alone; a partition node's first
  state from a pass over every row (calls counted).
- **T7. The lens at depth 2 and the shipped types**: item 1's table and
  every refusal; public.d.ts (P1's overloads, a lens of two key levels),
  surface.ts, check.public.ts with biting negatives (an operator at a
  depth-2 row; a write at the root; `rowOf` with one key at a depth-2
  root), still four programs; README, the repo's guide, BUILD_ID, `npm
  run pack:check`.
- **T8. `bytesPerRow` at depth 2**, checked by the bytes step's own heap
  method.
- **T9. Speed work and readings**: the lines below, m1 to m7 base
  against tip, fero's suites, and the docs: STATUS as built, with every
  new text a user reads listed for the owner (the refusals, and depth
  1's "operators on a partition come with D3", which goes).

**Speed lines**, fixed now from the record's numbers. Method (E-55's
bench/depth2.mjs): E-54's mix (45 % field writes, 45 % row writes, 5 %
adds, 5 % removes), 1,000,000 records at 10^6 rows (200,000 below), one
commit each; bytes a partition, the store's heap after a full collection
less flat with the index's, over the partitions; the median of every run
against the bar, with the lowest and the highest run given (E-55's one
verdict rule). Judged in perf/m8-two.ts, beside the seven:

| Line | Bar | From |
|---|---|---|
| the fold, ns a record, depth 2 over flat with the index, at each cell of claim 19's grid (10^3 rows: 1 and 100 a partition; 10^5 and 10^6: 1, 100 and 10,000) | ≤ 1.10 (a source a partition: 1.10 to 1.53 at one-row partitions, 0.78 to 1.10 at 100 and more) | E-55 claim 19; LENS's bar for it |
| bytes a partition, depth 2 less flat with the index, at each cell | ≤ 300 B (a source a partition: +887 to +1,196 at one-row partitions) | the same |
| a 100-row partition's first state (`get()`, and a link's first call) at 10^6 rows | ≤ 0.74 ms (0.012 to 0.017 with a source a partition) | the same |
| a row write, depth 2 over flat, at each cell | ≤ 1.2, the record's 100-row cells (0.9 to 1.2; one-row cells 1.4 to 1.9). The absolute 0.9 to 2.0 µs is recorded, not judged: no store met it on the record's box, flat included | the same |
| a record's key in JSON (the lane's, `connect(records)`'s) over flat's `p/r` | ≤ 8 B more (the record: +2 B), counted | the same |
| 10,000 partitions each with a link, writes spread over 10^5 rows, over none | ≤ 1.3; and by count, a write tells its partition's links once and no other partition's | m6's bar (`data-paths.1`, E-55 claim 8), applied to partitions here |
| the partition nodes a commit settles | by count: exactly those of the partitions it touched | item 3 (c) |
| an operator at a partition over the same operator on a depth-1 source of its rows; a whole view's `each()` over 10^5 rows in 1,000 partitions, over flat's; a depth-2 source made of 10^6 rows; bytes a watched partition; bytes a row over a source keyed by row text alone | recorded, not judged | none in the record |
| m1 to m7 | not slower: each passes with no ceiling moved, and base against tip, three rounds taking turns, the tip's median within 1.10 times the base's for each judged number, a second set of three deciding any number over | the lens frame's rule |

A bar missed after real speed work is not moved: the readings are
written down, and a looser bar is the owner's.

**What D3 is judged by**, written before the runs: `npm test` (the new
tests among them), `npm run typecheck`, `npm run perf` (the gates, m8
among them, no ceiling moved), `npm run build` and `npm run
pack:check`, and fero's suites against this build.

### fero's slice 4, part 2: the owner's answers to D3's questions and the lens's last points

The owner answered on 2026-12-27 (fero's V5-88). Every pick of D3's
item 5 is taken, and so is every pick on the lens's last points, with
one change: the option that makes a source of two levels is named for
what it builds, not for a depth.

- **P1.** (a), named `rows: 'grouped'`: `$(value, { rows: 'grouped' })`
  and `backed(backing, { rows: 'grouped' })`. With no option a source
  is one level, as now; any other value of `rows` is refused, naming
  the two forms. Two levels and no more: there is no deeper form, since
  a row's own value nests as deep as it likes, and a third level would
  make every key, view and page handle any length. fero's open takes
  the same word beside its `rows: false` (a stream), so one option
  says what a log builds. Where the frame above writes `depth: 2`, the
  option reads `rows: 'grouped'`; "depth 2" stays the frame's name for
  the shape.
- **P2 to P7.** The picks as written: (A), (a), (a), (a), (a), (a).
- **m7's lines that miss** (lines 3 and 4, 5 and 10 at 10^5, line 11
  now and then): the bars stay, and m7 joins `npm run perf` only once
  every line passes. The fix round's try is in the section above.
- **A ratio over a plain write that got faster** (m1's chain over bare,
  m4's B3 to B5 bests): when the plain write itself got faster, such a
  line is judged by its own time, with the ratio recorded beside it.
- **`scope(fn)`** keeps its name.
- **The texts users read** stay as built; all of data's texts are read
  in one pass before 5.0.0.
- **The bytes step's write line** and its method stay; the line is
  read again on the laptop at its next sitting, with the other timed
  bars.

### fero's slice 4, part 2: sources in two levels, T1 to T4, decided before the code

This run builds D3's T1 to T4 (the frame and the owner's answers above).
T5 to T9 come after, so nothing is exported yet: `$(value, { rows:
'grouped' })` is not built into `$()` until T7.

**T1. The readings before any code** (perf/m8-two.ts; its header gives
the method, the ways and what it decided). E-55's method (claim 19's
bench/depth2.mjs), E-54's mix, on data at the base (bf876bc), each way
and cell in a fresh process, three runs, the cells taking turns; this
box: 4 cores, 15 GB, Node 22.23 (V8 12.4). The median of the three runs; the
lowest and the highest are in the gate's output.

The fold, ns a record (1,000,000 records at 10^6 rows, 200,000 below):

| rows / a partition | flat | flat with the index | a source a partition | two-level Map |
|---|---|---|---|---|
| 10^3 / 1 | 556.0 | 624.8 | 845.2 | 171.3 |
| 10^3 / 100 | 538.3 | 602.0 | 588.6 | 154.7 |
| 10^5 / 1 | 1,596.3 | 1,772.7 | 3,108.8 | 746.8 |
| 10^5 / 100 | 1,371.1 | 1,583.9 | 1,586.5 | 556.5 |
| 10^5 / 10^4 | 1,388.2 | 1,411.3 | 1,396.0 | 581.2 |
| 10^6 / 1 | 2,437.2 | 2,665.0 | 4,647.9 | 1,537.8 |
| 10^6 / 100 | 2,274.8 | 2,470.3 | 2,600.8 | 1,230.0 |
| 10^6 / 10^4 | 2,102.1 | 2,209.4 | 2,029.8 | 1,064.6 |

A row write, ns (100,000 whole rows, the median of 5):

| rows / a partition | flat | flat with the index | a source a partition | two-level Map |
|---|---|---|---|---|
| 10^3 / 1 | 453.8 | 464.9 | 513.6 | 190.8 |
| 10^3 / 100 | 414.9 | 453.8 | 474.3 | 174.4 |
| 10^5 / 1 | 1,599.4 | 1,729.8 | 3,495.4 | 1,097.8 |
| 10^5 / 100 | 1,442.0 | 1,501.7 | 1,719.8 | 746.5 |
| 10^5 / 10^4 | 1,470.6 | 1,475.4 | 1,472.7 | 566.0 |
| 10^6 / 1 | 2,321.2 | 2,384.4 | 5,591.4 | 2,089.9 |
| 10^6 / 100 | 2,435.7 | 2,450.3 | 2,984.1 | 1,681.1 |
| 10^6 / 10^4 | 2,227.0 | 2,150.6 | 2,128.8 | 1,478.6 |

The store's bytes a row over the rows alone (the rows: 184 B each at
10^6), and a source keyed by the row's text alone:

| rows / a partition | flat | flat with the index | a source a partition | two-level Map | row text alone |
|---|---|---|---|---|---|
| 10^3 / 1 | 179.7 | 408.5 | 1,757.7 | 296.8 | 172.3 |
| 10^3 / 100 | 172.4 | 223.6 | 223.6 | 97.4 | 172.3 |
| 10^5 / 1 | 142.5 | 379.2 | 1,410.4 | 261.1 | 134.5 |
| 10^5 / 100 | 142.5 | 193.3 | 147.6 | 53.5 | 134.5 |
| 10^5 / 10^4 | 141.7 | 198.5 | 118.1 | 62.4 | 134.5 |
| 10^6 / 1 | 124.6 | 354.0 | 1,391.4 | 253.4 | 116.6 |
| 10^6 / 100 | 124.6 | 175.6 | 84.7 | 53.3 | 116.6 |
| 10^6 / 10^4 | 124.5 | 181.3 | 117.4 | 61.9 | 116.6 |

A partition's first state, ms (21 partitions drawn, the median): flat
walks every row, 0.020 to 0.022 at 10^3, 2.1 to 2.2 at 10^5 and 16.2 to 17.6 at
10^6; flat with the index 0.001 to 0.074 at 1 and 100 rows a partition,
1.8 and 4.9 at 10^4; a source a partition walks its own, 0.001 to 0.014
at 1 and 100, 0.19 and 0.20 at 10^4, and its lens's `get()` 0.005 to
0.138 at 1 and 100 rows a partition (0.138 at 10^6 rows, 100 a
partition: the bar's cell, bar 0.74), 5.6 and 6.4 at 10^4.

A source a partition over flat with the index, the record's ratios read
again: the fold 1.38 to 1.81 at one-row partitions, 0.90 to 1.07 at 100
and 10^4; bytes a partition +1,031 to +1,349 at one-row partitions, and at 100
and more no more than flat with the index (whose index costs 51 to 57 B
a row); a row write over flat 1.14 to 2.30 at one-row partitions, 0.96 to
1.25 at 100 and 10^4. A record's key in JSON over flat's `p/r`: +2 B.
Flat keyed `p/r` over row text alone: 7.2 to 8.0 B a row (0.1 at 10^3
rows, 100 a partition). The build: flat 2.1 to 2.3 s at 10^6 rows, with
the index 2.3 to 3.1, a source a partition 1.1 to 5.9.

So at the base, E-55's picture holds on this box: a source a partition
costs at one-row partitions, and two levels cost nothing in themselves
(the plain Map is the cheapest store at every cell).

**Decided before the code** (the calls the frame leaves open; each is
held to the frame, and none is looser):

T2, the store and the source:

- Decided: the maker is `grouped(value, { runtime?, name? })` in
  api/grouped.ts, which api/index.ts does not import; it gives the
  source's root lens. The tests reach a source of two levels only
  through it. `$()` and `backed()` refuse the option `rows` with any
  value until T7 (today an unknown option is let through, so
  `$(value, { rows: 'grouped' })` would make a source of one level).
- Decided: the kernel's part is kernel/grouped.ts (the joined key, the
  source, its partition nodes and its key domain); the lens at two
  levels is a second Proxy handler in api/lens.ts, given to the root
  lens of a node of the family whose keys are pairs, so a lens of one
  level runs no new check.
- Decided: the index is kept by the store itself, in its own add and
  remove of a key (Store.set of a new key, Store.del), so no write path
  can miss it: a Map from the partition's escaped text (the joined key
  up to its separator) to the Set of its rows' joined keys, an entry
  dropped with its partition's last row.
- Decided: making walks the value once, in its key order, into the
  store's packed lane (no adopted object). The value and each partition
  must be plain objects (of prototype `Object.prototype` or null); an
  array or any other value is refused, naming the partition. A row may
  be any value, kept by reference, as at one level.
- Decided: the writes. A row and below it: `set`, `remove` and `raf` as
  at one level, the row's key the joined pair. A partition: `set(rows)`
  takes a plain object (anything else refused), and `set({})` is its
  `remove()`; `patch(pairs)` takes `[row key, row]` tuples, all checked
  before any write; `raf()` is a writer of `set(rows)`; `insert`,
  `ingest` and `promote` are refused there, naming the row's `set` and
  the root. The root: `set`, `remove` and `raf` refused, naming a
  partition's `set(rows)` and a row's `set(row)`; `insert` and `patch`
  refused, naming a partition's `patch`; `promote()` does nothing;
  `ingest` and the lane are T5's, refused until then as not built yet.
  The lens's writes carry no version, as at one level; until T5's lane,
  the tests write versions through the source's own write.
- Decided: the reads. `get()` at the root gives `{ [p]: { [r]: row } }`
  and at a partition `{ [r]: row }` (or undefined): the rows frozen as
  they are handed out, the containers not (as at one level;
  `snapshot({ freeze: true })` freezes them), filled in pair order (a
  key of digits is put first by JavaScript, as at one level). `first()`
  and `last()` at the root give a lens at the first or last pair, at a
  partition at its first or last row; on none, the lens at `'0'` (the
  pair `'0'`, `'0'` at the root), as at one level.
- Decided: the family's keys. A node of the family has the source's
  domain object (it listens to nothing; `backedOf()` stays as it is).
  A new node field, `numbered`, is true for a backed source and every
  node whose rows come from one; the checks that mean "numbered" read it
  where they read `noArrival` or `domain` now (a read of a disposed
  view, the views a read checks, a cut-off view's copy, a set operator's
  cut-off), so a plain family keeps clause 2b as a plain source does. A
  node whose rows are all in one partition knows it (`inPart`), so a
  row key coming in at a partition is joined with it.
- Decided: `partition` goes on every entry of `c.diff` and `c.order`,
  on the first call too, and on a path link's `c` (at one level the
  row's own key, a number on an array-born source); a scalar's entries
  have none, as they have no key. The shipped types: `DiffEntry` gains
  it, and `c.order` is typed with a new `OrderEntry`.
- Decided: not built in this run at two levels, and refused as not
  built yet (T5 and T7 replace each): `ingest` and the lane,
  `connect(records)`, `connect(obj, prop)`, `sink(obj)`, `wireSink`,
  `c.recs()` and `c.text()`, `rowOf` and `versionOf`, `bytesPerRow`,
  and the DOM's bindings over a node of the family.

T3, partition nodes:

- Decided: a partition node is an operator named `partition`, at height
  1, made by a partition lens's first operator or collection link (and
  by nothing else: a read at a partition goes to the index). It is kept
  in its source's map by the partition's escaped text, never among the
  source's children, and joins no scope (a scope's end disposes the
  views made in it, and their partition node goes with the last). It is
  made for a partition with no row too (its rows come as they are
  written). Its last child or effect gone, it is disposed with no copy
  (nothing reads it); cut off with its source, it keeps its copy as a
  filter does. One made inside a batch after a write above it keeps its
  partition's rows then as its birth, never the whole source's, and its
  rebirth takes its partition's change since.
- Decided: a source with partition nodes cuts each commit's batch by
  partition after it settles: the partition of each delta is found by a
  scan of its joined key to the separator, then one lookup; a one-row
  batch is handed on as it is, and a longer one as one batch a touched
  partition, its deltas in their order.
- Decided: a view's partition lens (`v.at(p)` on a view over every row)
  reads (a pass over the view's rows), and takes no operator, as the
  frame says; its links are not built in this run (refused as not built
  yet).
- Decided: a mirror over a node of one partition moves only to a view
  of that partition, and one over every row only to a view over every
  row of the same source; any other move is refused, naming it.

T4, views over every row:

- Decided: pair order on a plain family is the joined key's order as
  text, which the escape keeps (NUL is the smallest code unit), so a
  tie, `limit`, `reverse` and every output with no order of its own
  compare one string a row. A user function given a key gets the row
  key and then the partition (`filter((row, key, partition) => …)`,
  `reduce((acc, row, key, partition) => …)`, a group's function,
  `each((key, row, partition) => …)`).
- Decided: a view over every row gives its value as the source does
  (`{ [p]: { [r]: row } }`) when it has no order and as its rows in
  order when it has one; `v.at(p)` gives the view's rows of p as an
  object in the view's order, `v.at(p, r)` the row. `keys()` gives each
  row key as its row, under its partition. `to()` gives the nested
  value. A bucket's rows (group) are nested by partition over every
  row and flat inside a partition. A set operator's operands must all
  be of one family; the view over two partitions' views is keyed by
  pair (its rows in one partition only when all its operands' are).
- Decided: a row a view's function threw on is named in the flush's
  error by its pair, `["p","r"]`.

### fero's slice 4, part 2: sources in two levels, T1 to T4, as built

This run built D3's T1 to T4. Nothing is exported: the maker is
`grouped(value, { runtime?, name? })` in api/grouped.ts, which
api/index.ts does not import, and `$()` and `backed()` refuse the option
`rows` until T7. The calls decided before the code are in the section
above; the ones made while building are below, each in its commit's
body too.

**What each step built.**

- T1 (7dc22a9): perf/m8-two.ts, the readings on the base (in the
  section above); e2978b6 adds the frame's recorded row
  (perf/m8-two-way.ts, `recordedReading`).
- T2 (f0ce577): the store and the source. kernel/pairkey.ts (the joined
  key: each part's NUL escaped, the parts joined by two NULs, so no two
  pairs share a key and joined keys compare as their pairs do);
  kernel/store.ts keeps the partition index in its own add and remove of
  a key; kernel/grouped.ts (`GroupedSource`, made by one walk;
  `setPart` and `patch` one batch each; its key domain, `PairDomain`);
  `numbered` and `inPart` on every node; every output of the family
  goes out with the row's text key and its partition beside it, in pair
  order; `partition` on every `c.diff` and `c.order` entry (at one level
  the row's own key), `OrderEntry` in the shipped types; the lens's
  second handler for the root of a family node over every row; the
  forms not built at two levels refuse, saying so.
- T3 (cdd747e): partition nodes. `PartNode`, made by a partition lens's
  first operator or link from the store's index, kept by the source
  apart from its children, dropped with its last child, effect and path
  reader; `Runtime.toParts` hands each node its own partition's deltas,
  so a commit settles only the nodes of the partitions it touched; every
  walk meets it (a dispose or cut-off of the source, heights, births and
  rebirth, the dedup cache). A bug found on the way: a link made at a
  partition inside an open batch waits for the commit, and a view made
  and disposed in the same batch dropped the node under it; a node now
  counts the links that wait (`waiting`) and is kept while one does.
- T4 (953a873): views over every row. Most came with T2's family (no
  arrival order, the translator, pair order); T4 built the rest: a
  group's bucket over every row nests its rows by partition and
  compares two levels deep; `to()` gives the nested value in pair
  order; `each()` on a view of one partition gives the partition after
  the row; an intersect or an except is a view of one partition when its
  first operand is, a union only when all its operands are.

**Decided while building** (beyond the section above; none looser than
the frame):

- Decided: a scalar view's c entry has `partition: undefined`, as its key
  is: the frame's "none", spelled the way the key is.
- Decided: the kernel's own versionOf() on the source refuses too, so no
  caller reads a version by a row key alone (data's reads go through
  versionAt by the key inside).
- Decided: the DOM's bindings refuse at the lens's read and at list(), the
  two places a family node reaches render.
- Decided: a bucket view (group) at a partition keys its entries by bucket,
  so each entry's partition is its bucket key: a bucket is a level of its
  own, as at one level.
- Decided: a link at a partition of a disposed source is a link on a node
  cut off as it is made: called once, from the rows the source held, with
  no versions, and never again (a root link on a disposed source at one
  level is still called, as before).
- Decided: inside an open batch a partition node made for a link waits for
  the commit, and one whose views all went before it is dropped there.
- Decided: m8's lines 6 and 7 read 10^5 rows in 10,000 partitions of 10, a
  link on every partition, each write a kept leaf lens's set(v) over every
  row in turn (so every write meets a link), in one process, 9 runs, as m6
  reads; m6's own geometry (10^5 one-row partitions, a link on every tenth)
  is printed beside it, not judged.
- Decided: an intersect's and an except's rows are in one partition when
  their first operand's are (their rows are a part of its rows), so such a
  view reads and links as a view of that partition; a union's only when
  every operand's are.
- Decided: limit() and reverse() over a view with an order of its own take
  pair order, as they take arrival order at one level whatever their
  parent's order.
- Decided: a link's first call on an ordered view over every row lists its
  rows in the view's order (as at one level); every later c.diff is in
  pair order.
- Decided: the frame's recorded row (an operator at a partition over the
  same on a depth-1 source, a view's each() over flat's, bytes a watched
  partition) is read in a process of its own after lines 6 and 7, 5 runs
  (perf/m8-two-way.ts, recordedReading).

**Tests, and the plants each is red on.** Each plant was put in the code,
the tests run, and the plant taken out; the seeded test is red on every
plant but one, named.

- conformance/two.test.ts (9 tests; 40 seeds against M1, one source keyed
  by the pair as JSON, and M2, a source a partition: every read at every
  level and every commit's diff, after writes, inside batches and
  effects, over keys that hold `/`, NUL, U+0001, `__proto__`, an emoji,
  digits and the empty text). Plants: a join by `/` with no escape (2
  tests red); a join by NUL with no escape (2); the index not kept on a
  remove (2); set(rows) as two commits (2); a partition with no row read
  as `{}` (3).
- conformance/two-parts.test.ts (7 tests; 120 seeds of every operator
  and link at a partition against the same over M2, made between
  commits, in batches and effects, disposed, the source disposed; every
  link's calls and every partition node counted). Plants: a node handed
  another partition's delta (3 red); handed the whole batch (3); a node
  not dropped (5); a commit that settles every node (2); a link whose c is
  not cut to its partition (5); a source's dispose that leaves a view at a
  partition live (2); a partition node that does not wait for a link made
  in a batch (1: the batch-wait test only; the seeded run does not reach
  it).
- conformance/two-views.test.ts (6 tests, about 6 s; 100 seeds of 40
  steps, every operator over every row, views over views, a partition's
  views and set operators, links on them, made between commits, in
  batches and effects, disposed, the source disposed, against M1,
  outputs equal exactly and in order; XB-6's case, five partitions, one
  an emoji, za('s', 10); the order a page after the cursor `[5, 'bob',
  'o3']` stands on; a twin given the same rows in another order, 40
  seeds, every output and every link's calls byte-equal; by hand, what
  goes out and the set operators' refusals). Plants: a tie broken by the
  row key alone (4 red); a tie broken by arrival (5); an entry going out
  without its partition (2); keys() giving the joined key (2).

The T2 and T3 plants were run again on T4's code: each still red.

**The readings.** On this box (4 cores, 15 GB, Node 22.23), m8 at
953a873, five gate runs of three runs each (one more gate run, which had
another process running beside it, is left out); each number is the
median of the five gate runs' medians, the lowest and the highest gate
run in brackets. The recorded row was read at e2978b6.

| rows / a partition | line 1, the fold, over flat with the index (≤ 1.10) | line 2, bytes a partition, less flat with the index (≤ 300 B) | line 4, a row write, over flat (≤ 1.2) | a row write, ns (recorded) |
|---|---|---|---|---|
| 10^3 / 1 | 1.003 (0.891 to 1.101) | 56.4 | 1.129 (0.914 to 1.139) | 430 (402 to 466) |
| 10^3 / 100 | 1.001 (0.943 to 1.066) | −2,426 | 1.005 (0.928 to 1.070) | 418 (402 to 457) |
| 10^5 / 1 | 1.032 (1.021 to 1.074) | −4.7 (−5.6 to −4.3) | 1.066 (0.985 to 1.121) | 1,485 (1,467 to 1,565) |
| 10^5 / 100 | 1.034 (0.964 to 1.073) | −8,633 | 1.060 (0.980 to 1.095) | 1,269 (1,240 to 1,275) |
| 10^5 / 10^4 | 0.985 (0.969 to 1.080) | −856,070 | 1.016 (0.989 to 1.242) | 1,202 (1,188 to 1,461) |
| 10^6 / 1 | 1.003 (0.983 to 1.009) | 5.8 | 1.027 (0.981 to 1.067) | 2,348 (2,295 to 2,470) |
| 10^6 / 100 | 1.037 (1.000 to 1.048) | −7,237 | 1.038 (0.995 to 1.056) | 2,408 (2,359 to 2,478) |
| 10^6 / 10^4 | 1.008 (0.979 to 1.046) | −742,010 | 1.043 (0.990 to 1.057) | 2,135 (2,087 to 2,138) |

Every median meets its bar on lines 1, 2 and 4. One run of the five had
two cells over: the fold at 10^3 rows, one a partition, 1.101, and a row
write at 10^5 rows, 10^4 a partition, 1.242. A negative
line 2 is a source of two levels smaller than flat with the index.

- Line 3, a 100-row partition's first state at 10^6 rows (≤ 0.74 ms):
  `get()` 0.220 (0.200 to 0.227) ms, a link's first call 0.245 (0.218 to
  0.258) ms. Passes in every run.
- Line 5, a record's key in JSON over flat's `p/r` (≤ 8 B): +2 B in
  every run.
- Line 6, 10,000 partitions each with a link over none (≤ 1.3): 1.577
  (1.461 to 1.795); a write with no link 1,886 ns (1,855 to 1,990), with
  a link a partition 3,193 (2,776 to 3,244). Misses in every run. By
  count, exact in every run: each link called once at its making and
  once a write into its partition, never for another's.
- Line 7, the partition nodes a commit settles: exact in every run (the
  nodes settled over the single writes, 254,000 to 364,000 a run, equal
  to the writes into a partition with a link; in 2,000 seeded batches a
  case, the count of distinct partitions with a link each wrote).
- Recorded, not judged: m6's own geometry (10^5 one-row partitions, a
  link on every tenth) 1.159 (1.115 to 1.384) over none; a source of two
  levels made of 10^6 rows 5,383 ms at one-row partitions (flat 2,000,
  flat with the index 2,824), 2,149 at 100 a partition and 1,966 at 10^4
  (flat 1,953 and 1,952); bytes a row over a source keyed by the row's
  text alone 292.5 at 10^3 rows, one a partition, 240.0 and 243.2 at 10^5
  and 10^6, and 27.0, −27.6, −21.6, −13.4 and −9.5 at 100 and 10^4 a
  partition.
- Recorded, not judged, the frame's last row (perf/m8-two-way.ts,
  `recordedReading`; three processes of five runs each, the median of
  their medians, the lowest and the highest run): a filter at a
  partition with a link, over the same on a depth-1 source of the
  partition's 100 rows (10^5 rows in 1,000 partitions), 1.55 (1.42 to
  1.74), 1,178 ns a write against 737; making the view and its link
  0.418 ms against 0.253; a view's `each()` over every row of 10^5 rows
  in 1,000 partitions 24.7 ms a pass against flat's 4.58, 5.08 (3.92 to
  6.43) times (each pass sorts the view's rows by pair, as `each()` of a
  view with no arrival order does); bytes a watched partition (a link on
  each of 10,000) 851 B (810 to 1,955).

**Line 6, the speed work.** The line reads 10,000 partitions each with a
link against none, by m6's method; before any cut it read 2.48 (1.91 to
2.67), 1,723 ns a write with no link, 4,172 with a link a partition.

- Cut 1, kept: a translator with one subscription, on a node that is not
  numbered, no longer keeps each batch in its WeakMap (no early pass
  reads it again): 1.684 (1.597 to 1.979), then 1.617 (1.493 to 1.839).
- Cut 2, taken out: a partition's entries as class objects, not
  closures: no gain by A/B (K = 10,000: 2,740 to 2,879 ns before, 2,782
  to 3,068 after).
- Cut 3, kept (simpler, no slower): a one-row batch of the family made
  without the sort's wrapper, a partition node's partition read from
  `inPart`: within the noise (2,740 against 2,758 ns).
- Tried and taken out: a node's per-commit fields declared beside
  `height`: within the noise.

What is left is the partition node itself. A partition node with a bare
effect, and no link work at all, costs about 900 ns a write when its
partition's node is cold (10,000 partitions: 2,471 to 2,556 ns against
1,573 to 1,629 with none, about 1.57 alone, over the bar); with 10
partitions, where the nodes stay in cache, 915 to 1,095 ns raw, 1,071 to
1,251 with links, 691 to 710 with none. At one level a root link costs
about 330 ns a write and a path link at every row 2,234 against 1,002.
The cost is a commit reaching a node that is not in cache, and it does
not shrink by trimming the node's work. Line 6 misses its bar after
this work, and the bar stays: meeting it needs a partition's links read
without a node in the commit (a reader in the store, as D1's path index
is), a design change, or a looser bar, both the owner's. m6's own
geometry, where a write meets a link one time in ten, is printed beside
it and is well under the bar.

**m1 to m7, the base (bf876bc) against the tip (953a873).** Code every
gate runs was touched (the kernel, the lens, the commit object, the
translator), so all seven were read: three rounds taking turns, each gate
in a fresh process; the tip's median over the base's for each judged
number; a second set of three rounds for m1 and m7, whose numbers read
over 1.10 in the first. Every gate passed in every round at the base and
the tip with no ceiling moved, but m7, which is not in `npm run perf`
and misses the same lines at both (3 and 4, 5 and 10 at 10^5 rows, 10 at
10^3, 11 and 12 now and then).

| gate | tip over base, first set | second set |
|---|---|---|
| m1 | chain over bare 1.189, bare 0.956, chain 1.043 | 1.130, bare 0.872, chain 1.045 |
| m2 | brush 1.022, batch 1.061 | |
| m3 | frame-16 1.035, with versions 0.895, at 10^6 keys 1.004 | |
| m4 | B1 1.001 and 1.000, B2 0.991, B3 0.894 (marginal 0.980), B4 0.905, B5 0.984 | |
| m5 | D1 0.976, D2 1.045, D3 1.010, D4 0.996 | |
| m6 | K = 10,000 over K = 0, 1.099 (1.136 against 1.248) | |
| m7 | every judged line 1.07 or less but four: line 6's and 8's `set(v)` at 10^5 1.129, line 7 at 10^3, 10^5 and 10^6 1.173, 1.283 and 2.744, line 10 at 10^3 1.267 | 0.950; 1.107, 2.421 and 1.622; 1.155 |

m1's ratio reads over because the bare write got faster: judged by its
own time, the chain is 1.043 and 1.045. m7's lines 7 and 10 are each a
difference of two times, a write through two steps less the direct
write, a link at the row less D1's reader, and each time moves by about
10 % from round to round: the times themselves are within 1.10 in both
sets (the two-step write 0.958 to 1.091, the direct write 0.886 to
1.054, the link at the row 0.975 to 1.036, D1's reader 0.963 to 1.048).
Read again alone, 10 to 12 processes each way taking turns: line 10 at
10^3 rows 303 ns on the tip against 313; line 7 at 10^3 165 against 157
(1.05), and at 10^5 305 against 272 (1.12), where the direct write is
0.98 of the base's and the two-step write 1.02: over because the plain
write got faster, so judged by its own time, 1.02. Line 1 reads 0.1 B a
key on the tip against 0.0 (its bar 16 B). In the second set line 6's
`set(v)` at 10^3 read 2.119 (0.705 in the first): a difference of 45 to
108 ns between rounds, the kept lens's own `set(v)` 1.082 and 0.927.

**Texts users read, added.** Each is a refusal or a fault message:

- `$(value, { rows })` and `backed(b, { rows })`: "data: $(value, {
  rows }) — a source of rows in two levels is not built yet; $(value)
  makes a source of one level" (and the same for `backed`);
- `grouped()`'s options: "takes opts as a plain object { runtime?,
  name? }", "takes a Runtime", "takes the name as text"; its value: "a
  source of rows in two levels takes a plain object { [partition]: {
  [row]: row } } (got …)", "takes each partition as a plain object {
  [row]: row } (partition "p" is …)";
- the root's writes: "set() (remove(), raf()) on the root of a source
  of rows in two levels — a write goes to a partition, d.at(p).set(rows),
  or to a row, d.at(p, r).set(row)", the same for patch() naming
  `d.at(p).patch([[r, row], …])`, "insert() on a source of rows in two
  levels — a row's key is text, so none is made: set the row at its pair,
  d.at(p, r).set(row)", "move() on a source of rows in two levels — it
  has no order of its own (pair order is given out)", "patch() applies
  to a partition — d.at(p).patch([[r, row], …])";
- a partition's writes: "set(rows) at a partition takes its rows as a
  plain object { [row]: row } (got …) — a row is set at d.at(p,
  r).set(row)", "set(v) takes one value (got n arguments) —
  d.at(p).set(rows), d.at(p, r).set(row)", "patch() at a partition takes
  [row key, row] pairs — patch([[r1, row1], [r2, row2]]) (got …)", the
  same naming TUPLE pairs, "patch() at a partition takes each row key as
  text or a finite number (got …)";
- the lens: "a root lens is not callable — call a verb on it (….get(),
  .at(p), .at(p, r), .filter(fn))", "each(fn) takes a function (key,
  row, partition) => … — it visits the rows, keys as text, each with its
  partition", "name() at a view's partition (at a row or below it) — an
  operator runs on a source's or a view's root lens, or on a source's
  partition (…)";
- views: "union() (intersect(), except()) over views of two families —
  a source of rows in two levels keys its rows by pair, partition then
  row, so a set operator takes views of that one source (its partitions'
  views among them), never another source's or a view of one level";
  "mirror.set() to a view of another family — …; point it at views of
  the same source", "mirror.set() to a view of every row (of the
  partition "p") — this mirror is over … of a source of rows in two
  levels, whose keys its views keep; point it at views of the same rows";
- not built yet, each "data: … over rows in two levels is not built
  yet": ingest() and the lane (`ingest()`, `lane()`), `connect(records)`,
  `connect(obj, prop)`, `sink(obj)`, `wireSink()`, `rowOf()`,
  `versionOf()`, `bytesPerRow()`, a DOM binding, `list()`, a link at a
  view's partition; and "c.recs() and c.text() over rows in two levels
  are not built yet — a wire record names one key a row; read each
  change from c.diff, which gives each row's partition beside its key";
- a row's key in the kernel's write and remove errors and in a row
  fault is its pair as JSON, `["p","r"]` (`data: filter threw on row
  ["b","x"] — left out of that view until the row changes`).

**For the owner.**

- Line 6 misses its bar, 1.3, in every run (above), so m8 is not part
  of `npm run perf`: it joins once every judged line passes in every one
  of five runs or more. Meeting line 6 needs a design change or a looser
  bar, both the owner's.
- Found at the base, not fixed (not D3's): a versioned add outside a
  batch gives its `c.diff` entry `version: undefined` (SourceNode's
  `writeAdd` tells the runtime of the write before it stores the
  version; inside a batch the entry has it). A test in two.test.ts makes
  its versioned add inside a batch, with a note.
- At one level each `c.diff` and `c.order` entry gains `partition` (the
  row's own key): a consumer's test that compares whole entries sees the
  new field. fero's suites were not run against this build.
- Recorded: a view's `each()` over every row reads about five times
  flat's (its rows sorted by pair on each pass, as a view with no arrival
  order is); not judged.

### fero's slice 4, part 2: sources in two levels, T5 to T9, decided before the code

This run builds D3's T5 to T9 (the frame, the owner's answers and "T1 to
T4, as built" above). It starts with a fix at the base: a versioned add
outside a batch gave its `c.diff` entry no version, since the source
stored it after the commit had run (b9e3a1d; its test is red on the code
before, at one level and at two). The calls the frame leaves open are
below, each held to the frame and none looser; calls made while building
go in the section after the code and in their commits.

T9's links first, since T5's links stand on them:

- Decided: a collection link at a partition (`d.at(p)` or a view's
  `v.at(p)`: `connect(fn)`, the loop, `connect(records)`, `connect(obj,
  prop)`, a DOM binding) is a reader in the path index of the node it is
  made on, the source or the view over every row, filed by its
  partition: one lookup a delta (the partition of a joined key is its
  text up to the separator; of a backed key, the key cache's). It is
  told at that node's place in the effect phase, in attach order among
  the node's effects and readers, as a row's link is (D1), and its `c`
  holds its partition's deltas of the node's batch, in pair order. It
  makes no partition node: a partition node is made by an operator or a
  mirror at a partition only, so the count of links that wait inside a
  batch goes.
- Decided: a link at a partition of a disposed source, or of a view
  disposed or cut off, is called once, from the rows it holds, and never
  again, as T3's is (no reader is filed).
- Decided: on an ordered view, a link at its partition is told when a
  row of the partition changes, not for a move alone, and its `c.order`
  is undefined: the partition's value is an object by row key, in the
  view's order, which `get()` reads.
- Decided: line 7 counts partition nodes, which links no longer make: it
  is read on cases of its own, an operator (a filter) at every partition
  of the same two geometries with no link, single writes and the same
  seeded batches, not timed. Line 6's method and bar are unchanged.
- Decided: the T3 tests that counted a partition node for a link count
  none (the link's calls and its `c` are checked as before, and a node
  for each operator); a reader-served link's plants are added: a reader
  told another partition's delta, told the whole batch, not dropped when
  its link ends, and told in the commit it was made in.

T5, the outward forms:

- Decided: `connect(records)` at the root of a source of two levels, or
  of an unordered view over every row, opens with `{ type: 'update', key:
  [], value }` (the nested value `get()` gives), and then gives each
  delta of a commit, in pair order: an add `{ type: 'insert', key: [p],
  value, at: r }` (one level's insert at the root, one step down), a
  remove `{ type: 'remove', key: [p, r], value }`, an update `{ type:
  'update', key: [p, r, ...path], value }`, a field's remove `{ type:
  'remove', key: [p, r, ...path], value }`. At a partition, and at the
  root of a view inside one partition, the same one step up (keys `[r,
  ...path]`, an add `{ type: 'insert', key: [], value, at: r }`). At a
  row and below, as at one level, relative to the lens.
- Decided: over an ordered view of every row, whose value is its rows in
  order, `connect(records)` gives one level's records by place (an insert
  at an index, a remove and an update at `[index, ...path]`, a move), as
  for any array value.
- Decided: `ingest()` at two levels takes the v2 profile with the lane's
  paths: an update at `[]` is the whole nested value, applied as a diff
  (so `connect(records)`'s first record replays), at `[p]` it is refused
  for that record (a partition's write goes as row records), at `[p, r,
  ...path]` it writes; an insert names `[p]` with the row key in `at`, or
  `[p, r]`; a remove of `[p]` removes every row of p, of `[p, r]` the
  row, of a longer key a field; a remove of `[]` and a move are refused
  for that record. A native wire record (`t`) is refused for that record,
  naming the v2 profile and the lane (P3). A step that is a finite number
  is its text; any other step that is not text is refused for that
  record.
- Decided: the lane at two levels: an update needs two steps (one is
  refused for that record, none as at one level); an insert `[p]` with
  `at`, or `[p, r]`; a remove `[p]` removes every row of p, each with the
  record's version; versions ride beside, one a record. Steps as above.
- Decided: `connect(obj, prop)` at the root of the source or of a view
  over every row sets `obj[prop]` to the value `get()` gives, at once and
  in each commit of the node; at a partition, to its value (`{ [r]: row
  }`, or undefined), at once and in each commit that changes a row of it;
  at a row and below, a path link.
- Decided: P3 (a)'s refusals hold on every node of the family, a
  partition's views and a partition's links among them: a wire record
  and an object sink's batch name one key a row, and the partition would
  be lost. Each names `connect(records)` and `c.diff`. A link's `c` at a
  row keeps `recs()` and `text()`: its records are relative to the lens
  and name no row.
- Decided: `rowOf(target, ...keys)` and `versionOf` (P4 (a)) at two
  levels take two keys at the root of the source (and `rowOf` at the root
  of a view over every row), one at a partition lens (`d.at(p)`,
  `v.at(p)`) or at the root of a view inside one partition; any other
  count is refused, naming the forms. `versionOf` of a partition (one key
  at the root) is refused, naming the row's form; a view is refused as at
  one level. At one level both are unchanged.
- Decided: a DOM binding (`text()`, `bind()`, a prop) on a lens of the
  family reads as `get()`: at the root, read again in each commit of its
  node, as at one level; at a partition, a partition's reader, told when
  a row of it changes; at a row and below, a reader of the row (D1's
  rule). `list(view, fn)` over the family calls `fn(row, key, partition)`
  and keys its rows by pair; over an unordered view of the family it is
  refused, naming `az` and `za`, as over a backed source's.
- Decided: `exportContract()` is asserted equal to the base's (the text
  of its JSON at 91e0759, by its SHA-256), with a source of two levels
  made before the read.

T6, a backed source of two levels:

- Decided: a backing for two levels has P6 (a)'s members beside the one
  level's: `RowRead.part` (filled by `read()` and `pass()`, as `key`),
  `find(part, key, out)`, `numOf(part, key)`, `partOf(num)` beside
  `keyOf(num)`, and `pass(out, visit, part)` for one partition's rows; the
  `Teller` unchanged. `backed(b, { rows: 'grouped' })` refuses a backing
  with no `partOf`, naming the members.
- Decided: inside, a row is keyed by its number; the key cache holds both
  texts, each partition's text kept once (one string a partition); pair
  order compares the partition's text, then the row's.
- Decided: B6 by pair: a pair at two numbers in one take breaks the
  source, naming the pair.
- Decided: a partition node of a backed source keeps its partition's row
  numbers, filled by one `pass(out, visit, part)` when it is made and kept
  by the deltas it is handed (each delta's partition from the key cache,
  filled at the take's end); its rows are read by number, each read a new
  frozen value. While it lives it is a listener of the whole row, told
  to the source as it comes and goes.
- Decided: the reads at a partition of a backed source go through
  `pass(out, visit, part)`, a row through `find(part, key, out)`; `rowOf`
  and `versionOf` by pair are one `find()` each.
- Decided: the reference backing at two levels (`new RefBacking({ pairs:
  true, ... })`) keeps rows by pair with the same seeded numbering, and
  counts its passes and the rows each visits, whole and by partition.

T7 and T8:

- Decided: `$(value, { rows: 'grouped' })` and `backed(backing, { rows:
  'grouped' })` make the sources; `rows: undefined` is no option; any
  other value is refused, naming both forms. api/grouped.ts's maker goes:
  the tests make their sources with `$()`.
- Decided: `bytesPerRow()` at two levels counts the store as at one
  level, the partition index's Map and Sets among its tables, over its
  live rows; a partition lens is refused (its rows share one store), as
  are a view and a backed source.

### fero's slice 4, part 2: sources in two levels, T5 to T9, as built

This run built D3's T5 to T9 on 91e0759, 2026-12-28: the base's bug
(b9e3a1d), the calls decided before the code (7cf21db), T9's partition
links (a910053), T5 (33fef9a), T6 (76beb4c), T7 (48633f2), T8 (f7df378,
f5aca56) and a page fix (fa67496). No SCHEDULE clause changed
(`SCHEDULE_VERSION` stays 6). The shipped types gained the two-level
forms (T7, T8); at one level every type reads as before.

**The base's bug** (b9e3a1d): a versioned add outside a batch gave its
`c.diff` entry no version, since the source stored the version after it
told the runtime of the write. Its tests (conformance/versions.test.ts,
an add, an update and an add in a batch, on the source and through a
filter; conformance/two.test.ts, its versioned add now outside a batch)
were red on the code before and are green after.

**What each step built.**

- T9's links (a910053): a link at a partition (`connect(fn)`, the loop,
  `connect(records)`, `connect(obj, prop)`, a DOM binding) is a reader in
  the path index of the node it is made on, filed by its partition, and
  makes no partition node; a row of a plain family carries a tag of its
  partition's reader slot, so a commit finds the slot from the row's
  store slot. Partition nodes are for operators and mirrors.
- T5 (33fef9a): what goes out and comes in. `connect(records)` at every
  level (`PairRecords`, `partRecords`), `connect(obj, prop)`, `ingest()`
  and `lane()` at the lane's paths, `rowOf()` and `versionOf()` by their
  forms, the refusals of what names one key a row, DOM bindings and
  `list()` with the partition; `exportContract()` pinned to the base's.
- T6 (76beb4c): a backed source of two levels: the backing's two-level
  forms, the key cache with each row's text and partition, pair order,
  B6 by pair, a partition node's row numbers from one pass over its
  partition, `rowOf`/`versionOf` by pair one `find()` each; the
  reference backing's `pairs: true`.
- T7 (48633f2): `$(value, { rows: 'grouped' })` and `backed(backing, {
  rows: 'grouped' })`, any other `rows` refused naming both forms;
  api/grouped.ts gone; the shipped types of two levels (`GroupedData`,
  `ReadonlyGroupedData`, `Partition`, `ReadonlyPartition`,
  `ViewPartition`, `InPartition`, `PairCommit`, `PairEntry`, `Grouped`;
  `Ops<T, O, F>`); `RowBacking` one interface for both levels; the
  README's chat example.
- T8 (f7df378, f5aca56): a partition's Set made empty and then added to
  (80 B less a partition of one row: 783 to 704 B a row at 10^5 rows in
  10^5 partitions); `bytesPerRow(d)` at two levels, the partition index
  among the store's tables, a partition's lens, a view and a backed
  source refused.

**Decided while building**, each in its commit's body (none looser than
the frame):

- a910053: a row's tag holds its partition's reader slot or the epoch at
  which it had none, epochs from one counter for every index; a
  partition commit object on a plain family makes its row texts when
  `c.diff` is first read, on a numbered node at once.
- T5: an insert's `at` names the row whenever it is not undefined or
  null (`''` is a key); `ingest()` of a native wire record names v2
  records and `lane()`; over an ordered view of every row the records
  find a row's place by its pair in the sink's own copy of the order;
  `rowOf()` and `versionOf()` count two keys when the third argument is
  not undefined; the root lens's `ingest()` takes records as the free
  function does; a partition's link on a node disposed or cut off reads
  the rows it holds at the making, never told again; `list()` inside one
  partition gives that partition as the third argument.
- T6: a partition's id in a backed family is its text (a plain family's
  its escaped text); a path reader on a numbered family is filed by its
  pair order's text and finds its number by `numOf(part, key)`; a pass
  over one partition that visits another's row breaks the source,
  naming both; a remove's entry carries no version over a backed source,
  as at one level; `ingest()` and `promote()` at its root are refused as
  at one level, every other write naming the backing; a broken source's
  `cutOff()` cuts its partition nodes; until T7, the tests' maker in
  api/grouped.ts.
- T7: a source made by `$()` is named 'grouped' when no name is given;
  `RowBacking` is one interface (`find` and `numOf` a rest of either
  tuple, `partOf?`, `pass`'s optional partition), so C5 is unchanged;
  `Ops<T, O, F>` types the two-level operators by F, and the two-level
  lens types are their own; `union()` at a partition is typed as a view
  inside it (with operands of other partitions the runtime gives a view
  over every row, which the types do not tell); `list()`'s two-level
  forms come first; a partition's `mirror()` is left out of the types,
  and `SourceOpts`/`BackedOpts` keep no `rows`.
- T8: a row's share of its partition (its Set and text over its rows) is
  read for each row the store's walk reads, so no call walks the
  partitions; the index's Map and Sets are counted with the room V8
  gives a table that only gains keys, with no counter kept (a table that
  lost entries holds at most four times its entries' room, up to 60 B a
  row more, which the 25 % line cannot tell); a partition's text as V8
  keeps a cut of the joined key; the path index's tag column left out; a
  partition's lens refused in words of its own; the shipped types take a
  `GroupedData<R>` only.

**Tests, and the plants each is red on** (each plant put in, the tests
run, the plant taken out):

- conformance/two-parts.test.ts with a910053's links: a reader told
  another partition's delta (2 tests red), told the whole batch (2), not
  dropped when its link ends (2), told in the commit it was made in (2);
  T3's node plants again, each still red (3, 3, 5, 2, 3).
- conformance/two-out.test.ts (T5, 7 tests, 40 seeds): 13 plants, each
  red: an add keyed by the row at the partition, a partition's update
  without its row, an ordered sink that loses a move, `rowOf` by the row
  key alone, a partition's remove through the lane without its version,
  a whole-value update that keeps rows it does not hold, `list()` given
  no partition, `list()` keying rows by key alone, an object set once at
  a partition, a partition's records cut to the first, a number step
  given the wrong text, a path dropped from an update, and the empty row
  key refused (a fault the seeded replay found while building).
- conformance/two-backed.test.ts (T6, 11 tests, about 3 s): a row
  number going out as a key (3 tests red), a tie broken by row number
  (1), the partition cached by row key alone (4), a partition node's
  first state from a pass over every row (1).
- T7: the type fixtures' negatives bite by `@ts-expect-error`
  (check.public.ts, check.negative.ts); conformance/two.test.ts's
  `rows` test, every value refused on `$()` and `backed()`.
- conformance/two-bytes.test.ts (T8, 5 tests, about 13 s): the index
  left out (every case of a partition a row, 0.68 to 0.73, and the
  count by hand), a partition counted whole for each row drawn (1.32 to
  5,198, and the count by hand), the partitions the draws meet counted
  once each, times the partitions (the skewed case, 9.67).

**bytesPerRow at two levels**, by the bytes step's heap method and its
25 % line: 0.924 to 1.009 in 23 cases (small and mixed rows at 10^5 in
1 to 10^5 partitions, nested rows, a store walked whole, a source made
by `$()`, skewed and log-even sizes, long, wide, NUL-holding, empty and
one-character names, rows removed alone and partitions whole). The
index costs about 26 B a row in one partition and 220 in a partition a
row (small rows at 10^5). One call: 0.20 to 0.23 ms at 10^5 and 10^6
rows, the median of 21 (0.18 at one level), the first 1.8 to 3.3 ms.

**Line 6, before and after its cut** (perf/m8-two.ts `--links`, the
median of 9 runs a process): before (b9e3a1d) 1.620, 1.753 and 1.257;
after (a910053) 1.407, 1.397 and 1.514; at the tip, taking turns with
a910053, three processes each: a910053 1.416, 1.128 and 1.539, the tip
1.420, 1.678 and 1.625 (a write with no link 1,603 to 2,107 ns, with a
link a partition 2,292 to 2,707; the box had other jobs beside
it, load 2 to 3.5).

**m8, five gate runs at the tip** (fa67496, three runs each; the median
of the five runs' medians, the lowest and the highest run):

| rows / a partition | line 1, the fold (≤ 1.10) | line 2, bytes a partition (≤ 300 B) | line 4, a row write (≤ 1.2) |
|---|---|---|---|
| 10^3 / 1 | 1.121 (0.944 to 1.156), passes in 2 of 5 | −6.3 | 1.146 (1.039 to 1.566), 4 of 5 |
| 10^3 / 100 | 1.049 (0.985 to 1.103), 4 of 5 | −695 | 1.048 (1.023 to 1.110) |
| 10^5 / 1 | 1.009 (0.958 to 1.069) | −78.1 | 1.099 (1.095 to 1.158) |
| 10^5 / 100 | 0.989 (0.966 to 1.095) | −8,616 | 1.065 (0.986 to 1.105) |
| 10^5 / 10^4 | 1.015 (1.013 to 1.023) | −854,322 | 1.017 (0.994 to 1.199) |
| 10^6 / 1 | 0.965 (0.961 to 0.984) | −74 | 1.006 (0.963 to 1.042) |
| 10^6 / 100 | 1.039 (1.011 to 1.062) | −7,232 | 1.037 (1.008 to 1.053) |
| 10^6 / 10^4 | 1.071 (1.014 to 1.082) | −741,836 | 0.987 (0.976 to 1.063) |

- Line 3 (≤ 0.74 ms): `get()` 0.220 (0.217 to 0.222) ms, a link's first
  call 0.190 (0.186 to 0.195) ms; passes in every run.
- Line 5 (≤ 8 B): +2 B in every run.
- Line 6 (≤ 1.3): 1.488 (1.316 to 1.598); misses in every run. By count,
  exact in every run.
- Line 7: exact in every run (400,000 nodes settled over the single
  writes, and the seeded batches).
- Recorded: m6's own geometry 1.179 to 1.312 over none; a filter at a
  partition over the same on a depth-1 source 1.587 (1,206 ns a write
  against 745); `each()` over every row 4.72 times flat's; bytes a
  watched partition −393 B (a link no longer makes a node).

The cell of 10^3 rows, one a partition, is the box's noise: read alone
(`M8_ONLY=1000/1`), four processes each way taking turns, the base
91e0759 gives line 1 0.948 to 1.062 and line 4 1.011 to 1.305 (one
over), the tip 0.961 to 1.111 (one over) and 0.972 to 1.117. Every
other cell passes lines 1 and 4 in every run but the fold at 10^3 rows,
100 a partition, 1.103 once.

**m1 to m7, the base 91e0759 against the tip fa67496** (the lens
frame's rule: three rounds taking turns, the tip's median over the
base's, a second set of three deciding any number over 1.10; every m1
to m6 run passes at both):

- m1: chain over bare 1.049, bare 0.906, chain 1.145 (the second set
  1.012; nine rounds 1.012).
- m2: brush 0.995, batch 0.833.
- m3: frame-16 best 0.990, with versions 1.111 (the second set 0.882),
  10^6 keys 1.011.
- m4: B1 1.002 and 0.998; B2 −1.09 to −1.25 B a record (fewer bytes
  kept); B3 1.043, its marginal 1.046; B4 1.035 (the second set 1.143,
  a third 1.080, nine rounds 1.098; the effect loop it times is the
  base's); B5 1.000.
- m5: D1 0.984, D2 0.991, D3 0.965, D4 1.023.
- m6: K=10,000 over K=0 1.018 (1.193 at the base, 1.215 at the tip),
  K=0 0.857.
- m7: every line 0.765 to 1.098 but line 7 at 10^6 rows, 1.557 (the
  second set 0.864). Line 7 at 10^5 rows, a write through two steps
  less the direct write, read 2.371 in the second set (six rounds
  1.279) where the direct write got faster (0.902): by its own time the
  write through two steps is 0.979 (1,372 ns against 1,402). m7 exits 1
  at both in every run, over the same bars: lines 3 and 4, 5 and 10 at
  10^5 rows in every run, line 10 at 10^3 in 4 runs of 6 at the tip and
  5 at the base, line 12 in 3 at the tip and 1 at the base (1.068 over
  the base), line 9 once each.

**fero** (origin/v5 at b36e626b, a scratch checkout, data's `dist`
built from this tree and linked as its `data`, the patch applied):
client 532 of 532, derive 86 of 86, server 205 of 205 (its native addon
built as the ts-server gate builds it), world 235 of 235, and the
`walls` gate `ok walls: 196 files, walls 1 to 7 hold`. No fero test
compares whole `c.diff` entries, so the patch did not change (three
files, 4,695 bytes, `git apply --check` clean on b36e626b).

**Gates at the tip** (fa67496; this section changes no code)
*(checked)*: `npm test` 922 of 922 pass; `npm run typecheck`, the four
programs, pass (TypeScript 5.7.2); `npm run perf` passes, m1 to m6
(m6's K=10,000 over K=0 1.207); `node contract/build-id.mjs --check` is
`ok`; `npm run pack:check` builds 44 `dist` modules (gates and the
consumer smoke ok) and packs 51 files; examples/first-app's check,
installed from a packed tarball, ends `ok first-app`; `site/lib` and
`site/gen` made again are the same but for their build times, and the
site's audit, in a headless Chromium, reads 257 attested elements and
0 problems with `--proofs 30`.

**Texts users read, added** (each a refusal or a fault):

- `$(value, { rows })` and `backed(b, { rows })`: "data: $(value, {
  rows }) takes 'grouped', for rows in two levels: $(value, { rows:
  'grouped' }) or backed(backing, { rows: 'grouped' }); leave rows out
  for one level (got …)", and the same for `backed(backing`;
- `$(value, { rows: 'grouped' })`'s value: "takes a plain object {
  [partition]: { [row]: row } } (got …)", "takes each partition as a
  plain object { [row]: row } (partition "p" is …)";
- `backed(backing, { rows: 'grouped' })`: "takes a backing of rows in
  two levels — find(part, key, out), numOf(part, key), partOf(num) and
  pass(out, visit, part) beside read(), keyOf(), size(), listen() and
  bind() (it lacks …)";
- a backed source's faults (B6): "row number n has no partition (partOf
  gave …)", "… gave row number n the partition … (…): every key the
  backing gives is text", "the pair ["p","r"] came at two row numbers in
  one take (a and b): within a take a pair keeps its number", "the
  backing's pass() over partition "p" visited a row of partition "q"
  (BACKING.md section 3)", and every write on it: "name() on a backed
  source — its rows change only in its backing, and reach data through
  the backing's takes";
- what names one key a row (`sink(obj)`, `wireSink()`, `c.recs()`,
  `c.text()`): "… over rows in two levels — a wire record names one key
  a row, and a row here has two (its partition and its key): read each
  change from c.diff in connect(fn), which gives each row's partition
  beside its key, or take v2 records with connect(records)";
- `ingest()` and `lane()`: a native wire record ("write v2 records ({
  type, key: [p, r, ...path], value }) or use lane()"), a key that is
  not an array of steps, a step that is not text or a finite number, an
  update at a partition (`ingest()`: "write its rows as row records ([p,
  r]), each its own"; `lane()`: "an update names a row ([p, r,
  ...path])"), an insert with no row key ("names a partition with the
  row's key in at ([p], at: r), or a row ([p, r])", "insert at a
  partition [p] … names its row's key in at"), a remove at `[]`
  ("remove a partition ([p]) or a row ([p, r])"), a move ("it has no
  order of its own"), a whole-value update that is not `{ [partition]: {
  [row]: row } }`, and a record type that is not one of update, insert,
  remove, move;
- `rowOf()` and `versionOf()`: two keys at the root, one at a partition
  (each "… takes two keys at the root, one at a partition (got n) —"
  and the forms), one key inside one partition, a path below a row, a
  partition's version ("one key names a partition, which has none"),
  and the kernel's own `versionOf()` ("reads a row's version by its pair
  — versionOf(d, p, r) at the root of the source, or versionOf(d.at(p),
  r) at a partition");
- `list()` over an unordered view of two levels: "it has no order of its
  own to show its rows in; order the view (az or za, after any filter)";
- `bytesPerRow()` at a partition: "counts a whole source's store, and a
  partition's rows share their source's — pass the source's root lens
  (bytesPerRow(d), not bytesPerRow(d.at("p")))", and at a row, the path
  text with both keys (`d.at("p", "r")`).

Gone: every "… over rows in two levels is not built yet", the `rows`
option's "a source of rows in two levels is not built yet", and
`grouped()`'s own option texts (with api/grouped.ts).

**For the owner.**

- Line 6 misses its bar, 1.3, in every run, after the partition links
  were built with no node (above); the bar stays, and m8 stays out of
  `npm run perf`. Lines 1 and 4 at 10^3 rows miss now and then at the
  base too.
- The words users read, above, as built.
- `union()` at a partition with operands of other partitions is typed
  as a view inside the partition, where the runtime gives a view over
  every row (T7's Decided line).
- Every `c.diff` and `c.order` entry carries `partition` (at one level
  the row's own key); fero's suites pass with it and its patch is
  unchanged; a consumer that compares whole entries meets the new
  field.

### fero's slice 4, part 2: sources in two levels, the review's fixes, decided before the code

A review read D3 at 4c0cb48. These are the rules its fixes need that the
frame (above, "sources in two levels, decided before the code") and the
owner's picks do not state. Each is held to the frame and none is
looser: every refusal the frame makes stands.

**A family's mark** (the review's first finding: a mirror's checks
misfire). A group's or a distinct's keys are its own, so such a view over
a source of two levels has no key domain (`domain` is null), and the
checks that read `domain` took it for a view of one level.

- Decided: every operator whose rows come from a source of rows in two
  levels carries that source's family (`family`: the source's key
  domain), set once when it is made, from its first parent, as `inPart`
  is; group, lengthBuckets and distinct among them. A source of two
  levels carries its own; a node of one level carries none.
- Decided: a mirror's move checks, in this order: the family (both none,
  or the same one), refused with today's family words; inside one
  family, the keys (a view of rows keys them by pair, a bucket view and
  a distinct by its own keys), refused with a new text, since no text
  today names it; the partition, only between two nodes of one family,
  with today's partition words; then, between two nodes of no family,
  today's checks of one level (a backed source's row numbers, its
  arrival order) with their words. So a plain family never reaches the
  backed source's words, and a view of one level is never called one
  of a source of two levels.
- Decided: a set operator's operands check the same way: the family
  first (an operand of another source of two levels, or of a source of
  one level, beside one of a family, is refused with today's family
  words, as the frame's item 2 says, group and distinct views among
  them); inside one family the keys, refused with a new text; then
  today's check of one level.
- The new texts (for the owner, with the others):
  "data: mirror.set() between a view of rows and a view of keys of its
  own (group, lengthBuckets, distinct) of one source of rows in two
  levels — a view of rows keys them by pair, partition then row, a
  bucket view by its buckets, and the views below a mirror keep the
  keys of the views it points at; point it at views of one kind", and
  "data: union() (intersect(), except()) over a view of rows and a view
  of keys of its own (group, lengthBuckets, distinct) of one source of
  rows in two levels — a view of rows keys them by pair, partition then
  row, a bucket view by its buckets, and a set operator joins its
  operands by key; take views of one kind".
- Decided: the DOM's refusals of an unordered view of the family (a
  `list()` over one, and a mirror under a list moved to one) read the
  family's mark too, so a bucket view's and a distinct's are refused in
  the words of rows in two levels, never a backed source's. The
  mirror's, a new text beside list()'s: "data: mirror.set() to an
  unordered view of rows in two levels, under a DOM list — it has no
  order of its own to show its rows in; order the view (az or za, after
  any filter)".

**A source's partition lens where a view is taken** (the second
finding: a union refuses a bare partition lens).

- Decided: a set operator's operand given as a source's partition lens
  (`d.at(p)`, one step below the root of a source of two levels, plain
  or backed) is that partition's node, as the operator's own lens is
  when it is the partition (`d.at(p).union(...)`): made on use, held
  while the view is made, and dropped with its last view. A view's
  partition lens (`v.at(p)`) has no node (a view's partition takes no
  operator, item 2) and stays refused, with today's words.
- Decided: a mirror's `set(d.at(p))` takes a source's partition lens the
  same way: `d.at(p).mirror()` makes a mirror over the partition's
  node, so the mirror moves back to it. A view's partition lens stays
  refused, with today's words. The partition's `mirror()` is left out
  of the shipped types (T7), so this form is the runtime's only, as the
  mirror itself is.
- Decided: the shipped types take a source's partition (`Partition<R>`,
  a backed one's `ReadonlyPartition<R>`) as a set operand at a partition
  and over every row; a view's partition is not a set operand there.
  The union's own type stays the owner's point (T7's Decided line).

**`versionOf` at a view's partition**, found while reading the review's
types point: `versionOf(v.at(p), r)` on a view of two levels is refused,
as every view is, but by the words for a lens at a path of one level,
which name `versionOf(d, p)`, a form refused at two levels.

- Decided: `versionOf` on any lens of a view of two levels (its root, or
  its partition) is refused with the words for a view (an operator view
  keeps no version of its own), as at one level. The shipped types
  refuse it too, and refuse one key at the root of a source of two
  levels, as the runtime does.

**The partition node's birth** (the review's plant D1).

- Decided: a partition node made in an open batch after a write keeps
  its partition's rows as its birth, as built: the node's batch in that
  commit is then its partition's change since it was made, and a view
  over it whose own birth was taken by its commit's rebirth reads the
  node's rows before that batch when it is cut off later in the same
  commit (a view's function that disposes the source). The birth is not
  dead work: with none, such a copy loses the rows written before the
  node was made; with the whole source's rows as birth (the plant), it
  gains another partition's rows. A test pins it.

### fero's slice 4, part 2: sources in two levels, the review's fixes, as built

Built as decided above, on 4c0cb48, 2026-12-28: the rules first
(2616395, 52d0e0f), the bugs (7da93b1, 40b0438, 3dbde98, 0db38b2), the
missing tests (a553fc4), the types (065083a), the pages (f40ecfc,
57ebc82), two speed cuts (a6ab00f, f7f3b48) and the heap the bytes tests
judge by (9662358). No SCHEDULE clause changed (`SCHEDULE_VERSION` stays
6). The shipped types changed in three places (below); no verb was
added.

**The findings and what each became**, each test seen red on the code
before its fix and green after *(checked)*:

1. A mirror's checks misfire (7da93b1). Every operator whose rows come
   from a source of two levels carries the source's family
   (`DataNode.family`, from its first parent), its group, lengthBuckets
   and distinct views among them, whose key domain is null. A mirror's
   move checks the family, then inside one family the kind of keys,
   then the partition, and only between two nodes of one level a backed
   source's row numbers and arrival order; `list()`, and a mirror under
   a list moved to an unordered view, read the family too.
   conformance/two-mirrors.test.ts: red before (four moves refused for
   the wrong reason, four refused as another family, one move taken,
   three lists let through).
2. A set operator's operands (40b0438), the same fault: the family
   first, then the kind of keys, then one level's check. Red before
   (five operands of two families taken, three of one family refused as
   two), in two-views.test.ts.
3. A union at a partition refuses a bare partition lens (3dbde98). A
   source's partition lens given as a set operand, or to a mirror's
   `set()`, is its partition's node, made on use and held while the view
   is made or the mirror moves; a move inside a flush is queued whole
   (clause 5). A view's partition lens stays refused. Red before
   ("operands must be views, got function"; "a mirror moves to a view,
   not to a path below one").
4. `versionOf` at a view of two levels (0db38b2), found reading the
   types point: every lens of a view of the family is refused in a
   view's words, where a view's partition was told to write
   `versionOf(d, "p")`, itself refused. Seven lenses over a plain and a
   backed source, in two-out.test.ts.
5. The missing tests (a553fc4), each red on the review's plant and green
   on the code: D4 (clause 2b at a partition: `values`, `keys`, `az` and
   `distinct` disposed inside a batch keep the rows before it), D1 (a
   partition node's birth), C2 (clause 6 at a partition and at a pair:
   a records link with an origin is not told its own commits, by
   `batch(fn, origin)` and by `ingest()`), D3 (a broken backed source
   keeps no partition node, and its partitions' views are taken off
   them), and mirrors at two levels: every move inside a family, over a
   plain and a backed source, in and out of batches, giving the rows and
   the diffs of the view the mirror points at; a partition's node
   dropped when a mirror, its last view, leaves it, and made again by a
   move from an effect.
6. F1 and B2 have no test: neither plant changes what any read shows.
   - F1 (the key cache's partition texts kept when the cache is
     dropped): the cache is dropped only when no node holds a row number
     (a lean take's end, and listening that turns on before its first
     pass); every write of a number's text writes its partition with it
     (the cache fill, a read by number), and a notice clears both. So a
     partition text left behind sits beside an empty text slot, and is
     written over before any read of a number a node holds; the texts
     themselves are kept once each in the cache's own table either way.
     The plant only keeps memory longer.
   - B2 (a new key's slot gets no tag word): a tag slot past the
     column's end reads `undefined`, as the tag pushed would; a later tag
     write grows the array; a later push writes at an index past every
     tag set; a compact cuts the column to the slots' length. The plant
     gives V8 a holey array, a matter of its speed only.
7. Types (065083a): `rowOf(v.at(p), r)` at a view's partition has an
   overload; `versionOf`'s last form refuses a lens of rows in two levels
   (by `each()` handing a partition after the row), so `versionOf(d, p)`
   at a root and `versionOf` at any lens of a view of two levels are
   refused, and a source's partition, plain or backed, keeps its forms; a
   set operand at two levels takes a source's partition (`Partition`,
   `ReadonlyPartition`). check.public.ts gains seven positives and eleven
   negatives, check.ts two positives, check.negative.ts two negatives;
   against the types before, the six new positives of check.public.ts
   fail and five of its negatives are unused. Still four programs.
8. Pages and dead code: `GroupedSource.eachIn` (no caller) is gone, and
   runtime.ts's comment at the hand-off to partition nodes says a backed
   source has them too (f40ecfc); the refusal of an operator at a path
   no longer ends "operators on a partition come with D3" (57ebc82,
   lens.test.ts reads the whole text, red before).
9. The bytes tests' heap (9662358), the one-level test that failed once
   beside other jobs: see "the heap", below.

**Plants of these fixes' own** (a scratch copy of the tree, each file
put back after), every one red on its test and green on the code
*(checked)*:

| plant | what it breaks | red |
|---|---|---|
| M1 | a mirror's family check left out | 1 (the move's words) |
| M2 | a mirror's kind check left out | 1 (the move's words) |
| M3 | a mirror's partition check left out | 2 (the move's words; a move to a partition lens) |
| M4 | `list()` reads the key domain, not the family | 1 (a DOM list over a view of the family) |
| M5 | a mirror's move tells no update | 1 (moves inside one family) |
| M6 | a mirror's move does not tell the view it left | 1 (the partition's node goes) |
| M7 | a move to a partition lens inside a flush is not queued | 1 (the partition's node goes) |
| S1 | a set operator's family check left out | 3 (T4's set operators; family then kind; a partition lens) |
| S2 | a set operator's kind check left out | 1 (family then kind) |
| S3 | a set operand's partition node not let go | 1 (a partition lens as an operand) |
| V1 | `versionOf` at a view of two levels reads the path words | 1 |
| K1 | a kept lens keeps no path below the row | 1 (a kept lens at or below a row) |
| K2 | a kept lens joins its pair unescaped | 1 (a kept lens at or below a row) |
| H1 | a remove leaves the store's hot key | 1 |
| H3 | the index takes the hot slot for any key | 5 |

H2 (a compact leaves the hot key) turns nothing red, and is
equivalent: only a remove calls `compact()`, and a remove clears the
key first; the clear in `compact()` is for a later caller.

**The review's 23 plants at the tip** (9662358; each planted in a
scratch copy of the tree and the whole suite run, the copy put back
after; the review's counts leave out the build id test, which every
plant turns red, a type-walk test its own scratch file turned red in A1
and A2, and the heap test that failed beside other jobs in E2)
*(checked)*:

| plant | what it breaks | red at the review | red now |
|---|---|---|---|
| none | nothing | 0 | 0 |
| A1 | the join escapes the row part only | 5 | 5 |
| A2 | `partOfKey` splits at the last separator | 6 | 7 (a kept lens at or below a row) |
| B1 | `compact()` leaves the readers' tags behind | 3 | 3 |
| B2 | a new key's slot gets no tag word | 0 | 0 (equivalent, finding 6) |
| B3 | the index keeps a partition's empty set | 2 | 2 |
| C1 | a row tagged "no reader" is never looked up again | 2 | 2 |
| C2 | a partition reader is told its own commits | 0 | 1 (clause 6 at a partition and a pair) |
| D1 | a partition node's birth is the whole source's | 0 | 1 (a partition node's birth) |
| D2 | a backed partition node keeps a removed row's number | 1 | 1 |
| D3 | a broken source's cut misses its partition nodes | 0 | 1 (a broken source keeps no partition node) |
| D4 | a partition node's last keys do not undo the batch | 0 | 1 (clause 2b at a partition) |
| E1 | a union of two partitions' views keeps one partition | 2 | 3 (a partition lens as a set operand) |
| E2 | a plain family's intersect and except cut off with any operand | 2 | 2 |
| E3 | a backed family's pair order by the row text alone | 2 | 2 |
| F1 | the key cache's partition texts kept when it is dropped | 0 | 0 (equivalent, finding 6) |
| F2 | the lane's update at two levels drops its version | 2 | 2 |
| G1 | `snapshot()` at a partition keyed by the joined key | 1 | 1 |
| G2 | `first()` and `last()` at the root swapped | 1 | 1 |
| G3 | a row link's first call names the joined key | 2 | 2 |
| G4 | a plain partition's rows in insertion order | 2 | 3 (mirrors' moves in one family) |
| H1 | `list()`: an update over every row given no partition | 1 | 1 |
| I1 | a family's translated batch in reverse pair order | 7 | 7 |
| I2 | `set(rows)` at a partition keeps its last row | 6 | 6 |

**Speed** *(measured; the 4-core box, the exclusive perf lock; line 6
is m8's: 10,000 partitions each with a link, writes spread over 10^5
rows, over none, by m6's method, bar 1.3)*. Before any cut, the gate's
own reading at the base gave 1.326 (1,894 ns a write with no link,
2,583 with links). A profile at K = 10,000: the store's key lookup
21.9 % (all of it from the write; the reader's lookup was the cut),
collection 14.4 %, `commitOnce` 9.8 %, the lens's two-level write 8.4 %,
the row's copy 6.9 %, `partOf` 5.9 %, `withPaths` 4.2 %.

- (a) The slot the source just wrote handed to the index (a6ab00f):
  `Store.hot` and `hotSlot`, read by `partOf` for that key, cleared by a
  remove, a compact and a promote. Both trees in one process taking
  turns, three processes: base 1.366, 1.247, 1.279 (2,336, 2,155, 2,024
  ns with links), the cut 1.248, 1.122, 1.231 (2,237, 1,998, 2,050); the
  same tree on both sides 1.224 against 1.276, 1.329 against 1.272,
  1.266 against 1.227. By the gate's reading, taking turns: base 1.402,
  1.661, 1.491, the cut 1.456, 1.471, 1.328; again, busier: base 1.877,
  1.765, 1.513, the cut 1.621, 2.072, 1.465. Kept.
- (b) A one-row fast path in `collect`/`parts()`: already in the code
  (`parts()` takes a one-row batch as it is, with no `touched` array and
  no batch object a partition, and line 6 writes one row a commit).
  Nothing to cut.
- (c) A lighter commit object for a partition link (a class of its own
  with the fields a partition link reads): not kept. Seven processes,
  both trees taking turns, the ratio: (a) alone 1.266, 1.207, 1.138,
  1.190, 1.282, 1.330, 1.232; with (c) 1.194, 1.254, 1.213, 1.220, 1.363,
  1.321, 1.224; ns with links (a) 2,336, 2,017, 2,025, 2,035, 2,228,
  2,106, 2,020, with (c) 2,078, 2,165, 2,157, 1,971, 2,237, 2,163, 1,980.
- (d) The joined key kept on a kept lens (f7f3b48): the key and the path
  below the row, two fields of the lens's target set at its first write.
  It lowers both sides, as the brief said it would: in one process taking
  turns, four processes, ns with no link 1,655, 1,641, 1,745, 1,654
  before, 1,239, 1,194, 1,286, 1,276 after; with links 2,335, 2,082,
  2,326, 2,072 before, 1,690, 1,506, 1,738, 1,653 after. By the gate's
  reading the ratio rises: before 1.483, 1.400, 1.495 (1,823, 1,740,
  1,701; 2,582, 2,547, 2,675), after 1.581, 1.789, 1.646 (1,531, 1,133,
  1,627; 2,340, 2,378, 2,743). Kept by the lens frame's rule: the line
  is judged by its own time, which falls, and its ratio is recorded. Two
  other forms were read and not kept: one object holding both (d1; by
  the gate's reading 1.766, 1.777, 2.303 against the base's 1.408, 1.448,
  1.436, and 1.612, 1.676, 1.664 against 1.404, 1.495, 1.568), and the
  path kept with the key joined again (d3; 1.621, 1.609, 1.881 against
  (a)'s 1.483, 1.441, 1.414).

**m8, five gate runs at the tip** (9662358, whose code is f7f3b48's;
three runs a cell in each; the median of the five runs' medians, the
lowest and the highest run) *(measured)*:

| rows / a partition | line 1, the fold (≤ 1.10) | line 2, bytes a partition (≤ 300 B) | line 4, a row write (≤ 1.2) |
|---|---|---|---|
| 10^3 / 1 | 1.019 (0.985 to 1.132), passes in 3 of 5 | −6.3 | 1.098 (1.021 to 1.227), 4 of 5 |
| 10^3 / 100 | 1.090 (1.042 to 1.123), 3 of 5 | −684 | 1.076 (1.029 to 1.195) |
| 10^5 / 1 | 1.050 (0.998 to 1.057) | −78.1 | 1.047 (1.025 to 1.156) |
| 10^5 / 100 | 1.018 (0.938 to 1.051) | −8,616 | 0.939 (0.877 to 1.011) |
| 10^5 / 10^4 | 1.008 (0.933 to 1.038) | −854,317 | 1.003 (0.837 to 1.070) |
| 10^6 / 1 | 0.988 (0.969 to 1.001) | −74 | 0.994 (0.928 to 1.006) |
| 10^6 / 100 | 1.006 (0.980 to 1.025) | −7,233 | 1.007 (0.963 to 1.049) |
| 10^6 / 10^4 | 0.988 (0.956 to 1.045) | −741,835 | 0.996 (0.967 to 1.013) |

- Line 3 (≤ 0.74 ms): `get()` 0.222 (0.212 to 0.225) ms, a link's first
  call 0.201 (0.186 to 0.208) ms; passes in every run.
- Line 5 (≤ 8 B): +2 B in every run.
- Line 6 (≤ 1.3): 1.499 (1.494 to 1.866); misses in every run. Its own
  time, each run's median ns a write: no link 1,278, 1,719, 1,296,
  1,261, 1,227; 10,000 links 2,038, 2,547, 1,999, 2,279, 2,118 (T9's
  five runs read 1,603 to 2,107 and 2,292 to 2,707). By count, exact in
  every run.
- Line 7: exact in every run (400,000 nodes settled over the single
  writes).

So m8 stays out of `npm run perf`: line 6 misses in every run, and the
cells of 10^3 rows miss lines 1 and 4 now and then, as at T9.

**m1 to m7, the base 4c0cb48 against the tip** (9662358; each gate in
a process of its own under the exclusive lock, three rounds taking
turns, the tip's median over the base's, a second set of three for
any number over 1.10) *(measured)*:

- m1: chain over bare 0.922 (1.669, 1.538), bare 0.979, chain 1.074.
  m2: brush 1.016, batch 1.057. m3: frame-16 0.921, with versions 0.963,
  10^6 keys 1.048. m4: B1 1.001 and 1.002, the rest 0.881 to 1.039. m5:
  D1 to D4 0.975 to 1.015. m6: K = 10,000 over K = 0 0.970 (the tip
  1.131 to 1.203; the base missed once, 1.342), its own times 0.839 and
  0.889. Each passes at the tip in every round.
- m7, first set: three numbers over 1.10, all at 10^3 rows. Line 5,
  `at(k, 'n').get()`, 1.182 (its own time 1.168); the second set 0.996
  (its own time 0.957). Line 6's `get()` 1.101 (its own time 1.009, the
  direct read it is measured over 0.709); the second set 1.078. Line 6's
  `set(v)` and line 8, one reading, 1.156 (its own time 0.991, the
  direct write 0.957); the second set 1.091. Every other line 0.735 to
  1.067. In the second set lines 3 and 4 at 10^5 read 1.109 (0.990 in
  the first; its own time 1.099; 1.013 over all six rounds), and line 7
  at 10^6 is a difference of two times of about 2,000 ns that move by
  hundreds from run to run (the base's three: 10.5, −20.5, 316.5 ns).
- m7's misses at the tip, every run of six: lines 3 and 4, 5 and 10 at
  10^5; line 10 at 10^3 in four, line 9 at 10^5 in one; lines 11 and 12
  pass in every run (the base missed 12 in three and 11 in one). The
  same lines as the base's, and the owner's as before.

**The heap the bytes tests judge by** (9662358). The tests read a
source's bytes in the test runner's process: a macrotask, four full
collections, heapUsed + arrayBuffers with the source and with it
dropped. What else that process did between the readings counted as
the rows': the runner's reports, an earlier case's leftovers, code the
optimizing compiler finished in the background, and a heap still
moving after four collections (in a fresh process the heap grew for a
dozen rounds, code space among it). Beside other jobs the review's
shapes test once read 10.0 B a row for rows of 524, and the two-level
test's 1,000 rows once 0.691; under three full suites at once, twelve
runs, that case spread from 0.898 to 0.989. Now each case runs in a Node
process of its own (the test file again, `DATA_BYTES_CASE` naming the
test and the case), after 32 rounds of a macrotask and a full
collection, V8's optimizing compiles on the main thread, and each
reading is taken once a round repeats one of the four before it (the
least since; a quiet heap still swings by 48 to 152 bytes), at most 100
rounds. The line stays 25 % in every case. Under the same load, eight
runs and two quiet: every test passes, and no case moves by more than
0.024 from run to run (the 1,000-row case 0.924 to 0.944). Each of ten
plants on kernel/bytes.ts and kernel/store.ts (the bytes step's five,
the two room counters, the two-level step's three) still turns the
tests red. Not taken: `--single-threaded`, with which V8 marks with no
helper and reads about 14 B a row more on the same rows (514 against
504 at 10^5 small rows in 100 partitions), swinging from run to run.

**fero** (origin/v5 at 932934e6, a scratch checkout, data's `dist`
built from this tree and linked as its `data`, the lens patch applied)
*(checked)*: client 532 of 532, derive 86 of 86, server 209 of 209 (its
native addon built as the ts-server gate builds it), world 235 of 235,
and the `walls` gate `ok walls: 199 files, walls 1 to 7 hold`. No fero
test reads a text these fixes changed, so the patch did not change
(three files, 4,695 bytes, `git apply` clean on 932934e6).

**Gates at the tip** (9662358, with these docs beside it) *(checked)*: `npm
test` 935 of 935; `npm run typecheck`, the four programs, clean;
`npm run perf` passes, m1 to m6 (M6's K = 10,000 over K = 0 1.218);
`node contract/build-id.mjs --check` ok (the id unchanged, as only
docs changed since 9662358); `npm run pack:check` 51 files, 44 `dist`
modules, the consumer smoke ok. The site's engine made again: `site/lib`
and `site/gen` differ only in their build times. The page audit was not
run: the box has no Playwright.

**Decided** (each in its commit's body or in the section before the
code):

- Every operator whose rows come from a source of two levels carries
  the source's family, set once from its first parent; a mirror's move
  and a set operator's operands check the family, then the kind of keys,
  then the partition (a mirror), then one level's checks; the DOM's
  refusals read the family; at one level a mirror still moves between a
  group and a filter.
- The new texts, as in the section before the code (the owner's list).
- Only a source's partition lens is taken as a set operand or a
  mirror's target; a view's stays refused, in today's words. The mirror
  form is the runtime's only, as `d.at(p).mirror()` is left out of the
  shipped types.
- `versionOf` reads the node's family, so a view of one level keeps the
  words for a lens at a path.
- The partition node's birth is kept as built (a test pins it).
- F1 and B2 get no test (above); nor does H2 (above).
- A bucket view over rows in two levels is typed as a view of one
  level, so `versionOf` on it type-checks and the runtime refuses it.
- The union's own type at a partition stays the owner's point.
- `compact()` clears the hot key too, though only a remove calls it.
- Cut (d) is kept though line 6's ratio rises: judged by its own time.
  Its key and path are two fields of the lens's target, made at the
  first write; a lens never written keeps neither.
- The bytes tests' cases each in a process of their own, the test file
  run again, rather than the cases moved into a module; not
  `--single-threaded`; settled as a repeat within four rounds, the
  least since; the sparse array test reads its heap case first and
  times its calls after.

**Open for the owner**, as it stands:

- **m8's line 6** (≤ 1.3): 1.494 to 1.866 over five runs after cuts
  (a) and (d); its own time fell (a write with 10,000 links 1,999 to
  2,547 ns, T9's 2,292 to 2,707), the write with no link more. The bar
  stays, and m8 stays out of `npm run perf`; the cells of 10^3 rows miss
  lines 1 and 4 now and then, as before.
- **The union's own type at a partition**: a union of two partitions'
  views is typed as a view inside one partition, while it is a view over
  every row (T7's point, unchanged).
- **The texts users read, added**: a mirror's move between a view of
  rows and a view of keys of its own, a set operator's operands of the
  two kinds, a mirror under a DOM list moved to an unordered view of
  rows in two levels (each in the section before the code); and one
  changed: an operator at a path ends at the path it names.
- **A bucket view's `versionOf` in the types**: it type-checks as at
  one level, and the runtime refuses it.
- **fero's pin move**: as before, the patch is fero's to take when the
  owner says.

### fero's slice 4, part 2: bytes' length in a walk of a row, a fix

Found by fero's codec guard when fero moved its pin to 110d9c6: 30 of
its 10,000 seeded batches gave the client a row the server did not
hold. Each was a field write of `undefined` at bytes' `length`, at a
row's root or below a field. Since the own-fields walk (c5a8434) a byte
view's `length` read `undefined`, because it is the view's prototype's,
not its own (a text's and an array's are their own). So the write read
as a write of what was there and was dropped (clause 8), and the bytes
stayed; fero's kernel spreads them into fields `0`, `1`, ... and
`length`, as data did before, since its rule takes bytes' length as
there (its SURFACE 5.6 pick 2).

- Decided: every walk of a row finds bytes' `length` as their part, as
  an array's: `holds(v, k)` in kernel/node.ts is `Object.hasOwn`, or
  `length` on a byte view, and `leafAt`, `ownField` and the lens's walks
  (`get()`, a path link) ask it. Any other name bytes hold on their
  prototype (`buffer`, `subarray`) stays not there, and a remove at
  bytes' `length` still leaves them as they are (`pathDelete` keeps
  asking `Object.hasOwn`), as before c5a8434 and as fero's kernel does.
  No numbered clause changes.
- The test: conformance/lens-review.test.ts, "bytes' length is the
  bytes' part", red on 110d9c6. fero's codec guard is green again on it.

### Next

**The backing's design is written** (2026-12-06):
[BACKING.md](BACKING.md) settles `data-backing.1` to `.6` before their
code: the backing's calls, rows made from bytes and frozen at each read,
row numbers inside and text keys outward, listeners and their fields, the
checks (C1 to C6, each with the mistakes it must catch), the pins and the
build's four steps. Steps 1 to 4 are built (above).

**What is left for the pre-release.** For the owner: publishing. The
version reads `5.0.0-pre.0`. Decided 2026-12-07: nothing is published
yet; once fero's kernel has built section 13's asks (fero's kernel lane
took them as its design, to build with the take items in its stage M or
D), the backing interface is checked against fero's shell and the
question of publishing comes back to the owner. Nothing waits on it,
since fero reads data from a checkout, not from npm. For fero: BACKING.md
section 13's asks of its kernel and shell: B4's "no row before" as a
zero-length row before; B5's read-again items for every take whose window
was open while data did not listen; the reads `numOf` and `keyOf` beside
SHAPES 10.1 call 6; the `Teller`'s sequence, closed by `end` or `abort` on
every path; and B6, with its converse (a key keeps its place within a
take). Then fero's shell over its kernel can take the reference backing's
place under data's checks. For data: section 12's open points, then D1
and D2 (below).

**2026-12-16: ready to publish, before section 13's asks.** The
pre-release is made ready now, so that an app can be tried against it.
The asks above are still not built: fero's server step that reads rows
through a backing has not started *(checked: fero v5's STATUS and its
server page's order of work)*. So the backing interface has still met
only data's reference backing, and a change a shell forces would come as
`5.0.0-pre.1`; a plain source, its views and the render layer do not
touch it. What changed for the publish: package.json gains
`publishConfig.tag: "next"`, so a publish that forgets `--tag` still
leaves `latest` on data 4 (it comes out for 5.0.0). npm 10's `--dry-run`
prints the command line's tag in its notice (`latest`), not
`publishConfig`'s, while the upload takes `publishConfig`'s *(checked: npm
10.9's publish.js, and libnpmpublish's `defaultTag`)*, so the step names
it too: `npm publish --tag next`, whose dry run reads `with tag next`.
[examples/first-app](examples/first-app) is a small browser app to try it
with: one source of tasks, five views (two filters, a sorted top three,
a sum and a count) and the render layer, with no bundler. Its check passes
against the packed tarball, in Node (`ok first-app`) and driven in a
headless browser (add, tick, untick, remove; no page error). At this
commit: 738 tests, the four type programs, `npm run pack:check` (44
files) *(checked)*; no runtime code changed since 8c4b934, whose perf
gates m1 to m5 passed, so they are not run again. Publishing is the
owner's.

fero v5's decision V5-42 (2026-11-29) changes what data 5 builds first. On
fero's servers, Rust now holds a resource's rows as key, version and value
bytes, and runs the checks that run no app code; data reads those rows
through one backing and runs the views. On clients nothing changes: data
holds the rows as objects. fero's performance pass (its probes/p4-perf)
measured the pieces below. Each is a record in row D of fero's ledger, in
fero's slice 1. The numbers are that probe's, at a million rows on a shared
4-core box, so provisional *(measured there, not here)*.

**First, for fero's slice 1, in this order:**

1. **A backing for rows held outside JavaScript** (fero's data-backing.1).
   A source keeps its rows behind one backing. data reads a row by key, or
   by the backing's own number for it, and makes the row from bytes only
   when it is read. This is the compact backing of fero's V5-21 item 3,
   now the store of every fero server. A first read by key cost 984 ns,
   against 333 for data's own object row and 496 by number.
2. **Rows keyed by that number** (data-backing.2 and .5). On a server, data
   keys a source's rows by their number in the backing inside its own
   tables, and every order, tie, page cursor and key it gives out uses the
   row's text key, compared in UTF-16 code units, read from the backing. A
   row number differs from server to server, so it never leaves data. A view
   cost 8 to 41 % less a changed row. Its check: data's suite runs each
   operator over a backing that numbers the same rows in two orders, and the
   output must be byte-equal; a type check keeps the row number out of every
   public type (fero's spec/ROWSTORE.md part 7).
3. **Knowing the listeners, and the fields they read** (data-backing.3).
   data knows whether anything listens to a source and which fields its
   listeners read, and tells the backing when either changes. While nothing
   listens, the backing tells data nothing per row: a batch went from 0.158
   to 0.028 ms at the 99th percentile. When something listens, rows are
   made with only the fields the listeners read (2.2 to 3.6 times cheaper
   than a whole row), or whole while a listener runs app code on rows. So
   operators declare the fields they read.
4. **Already done:** the version on writes and on the lane (data-lane.1
   and .2), and the version column (data-store.2), which clients use.

The four go out together as data 5's pre-release for fero's slice 1, and it
passes data's own perf pins first. With item 1, what a read of an
unchanged row gives is settled (fero's V5-43 item 1, 2026-11-30). On a
client, two reads give the same object (`===`), as now (data-store.5). On
a server, the backing hands out a new frozen value at each read, made from
bytes, and code compares two reads by version; data keeps no memo of rows
it hands out (data-backing.6). fero's PERF-10, a held-row read under 100
ns, binds clients only.
fero's kernel now copies two of data 5's deep-write laws in its own apply,
so a change to them breaks fero's server and client rows apart (fero's
SHAPES section 4 and NOTES 50, settled 2026-11-30): a field write of
`undefined` to a field the row lacks writes nothing, and a remove of a
field that holds `undefined` removes nothing. The same goes for a write
below an array (the array is kept) or below bytes (spread into an object),
which fero copies or keeps out until its shape rule.

**Then:**

- **D1** (path subscriptions through a keyed index, data-paths.1) is
  built (2026-12-25, "What landed: path subscriptions found by key"
  above). On fero's prototype, 10,000 path lenses cost 1.09 to 1.52
  times no lens; before D1 it was about 120 times (fero's LAYERS 3.7),
  and m6 now reads 0.8 to 1.3 (its review, above). D1's index keys by whatever key a source
  uses: text on a client, the backing's number on a server. m3 gained
  its case at a million keys with D1 (fero's review, 2026-11-30). **D2**
  (the handle becomes the lens, data-lens.1 and .2) is still due before
  fero's slice 4. D2 makes each step a callable made on use, with `at()`
  and `get()`, no child handle kept for the parent's life, and the read
  verbs `connect`, `changes` and `past`. It is breaking; its lens steps
  connect through D1's `connectKey`. Its frame is written ("the lens,
  decided before the code", above), and of its plan B1, B2 and B5 are
  built (2026-12-25: the readings, the lens beside the handle, and a
  lens told apart where a handle is). The owner answered the frame's
  L1 to L11 on 2026-12-25, every pick (fero's V5-86), and B3 and B4
  are built (the read verbs; views owned, with `scope(fn)`), with the
  speed work on m7's lines ("B3 and B4: m7's speed work": two lines pass
  now, five still miss, for the owner), and B6, the switch (2026-12-25,
  "B6: the switch, as built": every source and view a lens, the handle
  gone to the tests' model), and B7 (2026-12-25, "B7: DOM bindings on a
  path, as built": a binding on a path runs only when the value there
  changes; m7's line 12 from about 1,730 to 1.02 to 1.28).
- **The split key index** (data-store.1, planned for fero's slice 3) now
  matters only where data holds the rows itself: a client that holds a very
  large resource. On a server the backing keeps the index. Its slice is to
  be judged again before slice 3.
- **Snapshots left data** (fero retired data-snapshot.1): on a server the
  rows, and so their snapshot, are the kernel's (fero's row-store.5).
- Then, in fero's TRANSFORMS 9.1 order: D3 and D4, then the merge contract
  with its SCHEDULE bump, and the rest. D4 (one sink shape, `(value, c)`)
  is built in part by fero's slice 4, part 1: `sink(fn)` beside the object
  form; since the lens's switch (part 2's B6) the function form is
  `connect(fn)`, and `tap` and `tapHasParam` are gone. D3 (two-level
  stores) is part 2's two-level sources: T1 to T4 are built, not
  exported yet (above, "T1 to T4, as built"); T5 to T9 come next.
- fero's slice 4, part 2 (above, "part 1"): the lens, path
  subscriptions, two-level sources, views owned by their handle, and the
  schedule version's merge (`data-contract.2`). fero's pin moves after.

**Open for the backing's design** (fero's spec/NOTES.md tracks each, with
the slice it must close by; its spec/ROWSTORE.md settles the row store on
paper, and the text key outward): what a restart, a snapshot or a slot move
does to row numbers; how data learns at once that a listener came or went;
and views that keep a table per row (a filter, a top 10, `sum`), which at a
million rows read at fero's batch line or over it.

### fero's slice 4, part 2: a store's bytes a row, decided before the code

fero's ledger rule `data-store.9`: "A store reports how many bytes it
keeps a row, so a hold can be judged against the memory limit before it
opens." fero's memory guard (its spec/SURFACE.md 2.8, `memory-guard.1` to
`.7`) refuses a whole-resource hold `not-held` at its open when it will
not fit the `memory` key, which counts RSS. The open asks data's store
for its bytes a row and multiplies them by the rows the hold will bring
(fero's COMPACT.md, row 14 and fix 1: asked of the store, "not a
constant"). On a server the rows are fero's kernel's (V5-42), so data's
half is its own store, on a client: a plain source. This piece of part 2
is framed here before its code; each choice below could change what a
test shows. The V8 sizes below were read in scratch on this box before
the frame (Node 22.23, V8 12.4; heapUsed plus arrayBuffers after full
collections, 50,000 to 100,000 values each) *(measured)*.

1. **What is counted.** A plain source's store, divided by its live
   rows:
   - each live row as held: every value it reaches (texts, numbers,
     objects and arrays with their slots, the parts nested in them,
     bytes with their buffers);
   - the key index's share: each key's text, the key Map (its entries
     and its room), and the two slot arrays (rows by slot, keys by slot);
   - the version column (8 bytes a slot, grown by doubling), once a
     versioned write made it;
   - the store's own tables beyond those: each array's spare room, the
     slots of removed rows not yet compacted (their keys' texts are kept
     until then), the Map's removed entries until V8 rebuilds it, an
     array-born source's order once it is made, and an adopted object's
     own table and its key list.

   Left out:
   - views: a view's tables are its own, and on a client its rows are
     its source's objects, by reference (`data-store.5`), so what a hold
     costs is what its source keeps;
   - handles: `get(key)` keeps a child handle per key, but fero reads
     rows with `rowOf`, which keeps none; D1's path index and every
     other subscription are the reader's, not the rows';
   - closures, and a batch's pending writes (kept until its commit);
   - what a source holds whatever its size: its node, its handle, its
     part of the runtime, its tables while empty (a few kilobytes, which
     do not grow with the rows);
   - property names and hidden classes, which V8 shares between the rows
     of one shape.

   A value reached twice (a text in two rows, a row's key also in its
   row) is counted each time, where V8 keeps it once: the count is then
   higher, the safe side for a guard. The count is the heap V8 reports
   (`heapUsed`) and the buffers it counts outside it (`arrayBuffers`),
   not RSS. fero's guard counts RSS, which ran 2.3 to 2.6 times the live
   heap in fero's E-65 (its API.md 9); that step is fero's.
2. **The costs, V8's.** One model: V8 on 64-bit Node (fields of 8 bytes,
   no pointer compression), for values made as fero's client codec and
   data's own `decodeValue` make them, an object made empty and filled
   one field at a time and an array filled by `push`. Each line was read
   in scratch (bytes):
   - `null`, `undefined`, `true`, `false`, and an integer from -2^31 to
     2^31 - 1: 0 beyond the slot that holds it;
   - any other number: 16 (V8 boxes it) in an object's field or in an
     array that holds anything but numbers; 0 in an array of numbers
     only (V8 keeps those unboxed);
   - a text of n characters: 16 + n when every character is below
     U+0100, else 16 + 2n, rounded up to 8; `''`, and one character
     below U+0100, cost 0 (V8 shares them);
   - an object (prototype `Object.prototype` or null, and not a data
     handle) of f fields: 56 for f up to 4; 72, and 24 for every 3
     fields past 4 (rounded up), for f up to 19; for 20 or more V8 holds
     it as a dictionary: 88 + 24 × the power of two at or above 1.5f;
   - an array of n items: 32, and for n above 0 also 16 + 8 × its room,
     the room as `push` grows it (from n full to (n + 1) × 1.5 + 16: 17,
     43, 82, and so on);
   - bytes (a typed array or a DataView) of n bytes: 184, and 16 + n
     rounded up to 8 when n is 1 to 64 (V8 keeps those in its heap),
     else n (in its buffer);
   - any other object (a class's instance, a Date, a Map, a data
     handle): 56, not walked;
   - parts deeper than 64 levels are not counted (`sameContent` stops
     there too);
   - the tables: the key Map 40 + 28 × its room; each slot array 48 +
     8 × its room as `push` grows it; the version column its byte
     length; an array-born source's order 48 + 8 × its room; an adopted
     object's own table by the object rule above, and its key list 48 +
     8 × its keys.

   Values made otherwise can be smaller, and are then overcounted (the
   safe side): an object literal or `JSON.parse` fits its fields (24 +
   8f), an array literal its items (48 + 8n: a two-item array is 64,
   against 184 by `push`). A text that V8 keeps as a chain of pieces is
   larger than counted: `s += c` past 12 characters makes one, 297 bytes
   for a 20-character text against 40 flat, and a Map key does not
   flatten it (324 bytes a key against 170). fero's client codec builds
   its ASCII texts of 13 to 32 bytes that way (`utf8()` in its
   client/src/codec/text.ts); data's `decodeValue` does not (it builds
   at most 12 characters so, and V8 keeps those flat). That is noted for
   fero and the owner. Under pointer compression (Chrome) fields are 4
   bytes, so the count is high there. Another engine lays values out its
   own way: the count is V8's.
3. **How: worked out when asked, from a sample, with two numbers kept on
   the writes that add or remove a key.**
   - A running sum kept on writes would walk each written row, and the
     row it replaced: a walk of fero's small row (E-05's) costs 126 to
     141 ns (scratch), about 250 ns for the two, against about 330 to
     570 ns a lane record in m3 (frame-16, with and without versions).
     Every insert would be half again as slow or more. Rejected.
   - A walk of every row when asked is exact for the rows, but costs
     them all: 13 to 14 ms at 10^5 small rows and 126 to 140 ms at 10^6
     (scratch). Rejected: an open would pay it.
   - **Picked: a sample.** At most 1,024 live rows are walked, each with
     its key (every row when there are 1,024 or fewer) *(changed after
     the review: past 1,024 live rows 256 are drawn, in 256 runs, and a
     call walks 2^17 parts at most, below)*. The store's
     slots (removed ones among them) are cut into 1,024 equal runs, and
     one slot is drawn in each run, at a place given by a fixed-seed
     generator (xorshift32, its seed in the code, the same at every
     call); a slot whose row was removed passes to the next live slot
     *(changed after the review: a removed draw is skipped, below)*.
     So every part of the store is sampled, a pattern that repeats along
     the slots cannot line up with the draws, and two calls on the same
     rows read the same rows and give the same answer. *(Corrected after
     the review: this said "a run of large rows anywhere is met", which
     is false. A sample of a fixed size, drawn by a fixed seed, leaves
     runs of slots that no draw meets, the same ones at every call: at
     100,000 slots the widest is 189 slots, and 150 rows of 1 MiB there
     read 0.229. The review's fixes, below, say what a sample cannot
     see.)* The answer: the sampled rows' mean
     (the row and its key) times the live rows, plus the keys of removed
     slots at the keys' mean, plus the tables worked out from their
     lengths (no walk), divided by the live rows, rounded up to a whole
     byte.
   - **The key Map's room cannot be read.** V8 doubles a Map's table
     when it fills, keeps removed entries until it rebuilds it, and
     halves it when it falls below a quarter full, so after removes the
     room depends on their order. In scratch, 100,000 keys only inserted
     held 36.8 bytes a key in the Map (50,000 would hold 36.7), and
     50,000 live keys held 73.6 after 100,000 inserts and 50,000
     removes, and 73.6 after churn at 50,000 (the bound is 28 to 112).
     Worked out from the live count alone, a source of one number a row
     is then off by a quarter or more, and of small rows by about a
     tenth (item 6 plants it). So the store keeps the two numbers V8 keeps, the Map's room
     and its removed entries since V8 last rebuilt it, and moves them
     as V8 does: on a write that adds a key (a compare, and a doubling
     when it fills) and on a remove (an add and a compare, and a halving
     when it falls below a quarter). A write that changes a row already
     there runs none of it. That is the only work writes do for this.
   - **One call's cost** (scratch, the small row, the sample's walk):
     0.16 ms at 10^3 rows (every row), 0.3 to 1.3 ms at 10^5 and 0.7 to
     1.8 ms at 10^6, the first calls the slowest (at 10^6 most of a
     draw is a cache miss). Past 1,024 rows it does not grow with them;
     each table is a few steps.
4. **The call.** `bytesPerRow(source)` (its name kept as built until the
   owner decides), a free function on the main entry beside `rowOf` and
   `versionOf`, so no name is reserved on the handle. It takes a `$()`
   source's handle or a raw `SourceNode`. It gives a whole number of
   bytes, rounded up; for a source with no live row, `undefined` (no row
   to judge by: the caller judges by its own default). It refuses,
   throwing an error that names what to pass: a child handle (as
   `versionOf` does), a view's handle or node (a view keeps no rows of
   its own: pass its source), a scalar view, a `backed()` source (its
   rows live in its backing, outside data's heap: on a fero server the
   row store counts them, fero's `row-store.1`), and anything else. A
   disposed source answers (it keeps its rows and still takes writes, as
   in data 4). Inside a batch it counts the store as written so far (the
   store applies writes as they come). It freezes no row, makes no order
   real and keeps no handle. On a source whose object was adopted as its
   store and that no write has given a new key yet, the first call makes
   the key list once, as the first `each()` does, and counts it.
5. **The types.** public.d.ts: `bytesPerRow(target)`, taking a `$()`
   handle (`Data<T>`) or a raw node, giving `number | undefined`; its twin
   in surface.ts; check.public.ts: positives (an object-born and an
   array-born source's handle, a raw node) and biting negatives (a
   view's handle, a `backed()` handle, a number, and the result taken as
   `number`). The type gate stays four programs.
6. **The check and its line, fixed now.** conformance/bytes.test.ts, in
   `npm test`:
   - **The measured heap.** The test takes `gc()` with no node flag
     (`v8.setFlagsFromString('--expose-gc')`, then
     `vm.runInNewContext('gc')`). Each source is made on a `Runtime` of
     its own, through `lane()` with a version a record, as fero's client
     writes it, its rows values decoded by `decodeValue` from
     `encodeValue`'s bytes (SHAPES section 4's form, as a client
     receives them), from a seeded generator. After a macrotask (the
     runtime holds its nodes by WeakRef, which V8 keeps until the task
     ends) and four full collections, `heapUsed + arrayBuffers` is read
     with the source (its report taken before), and again with it
     dropped; the difference over the rows is the measured bytes a row.
   - **The line: the report within 25 % of the measured bytes a row**,
     in every case below. Fixed now; a looser line is the owner's.
   - **The shapes**, each at 10^4 and 10^5 rows: (a) small flat rows,
     E-05's small row (`name`, `email`, `region`, `room`, `n`, `active`,
     `tags: ['a', 'b']`); (b) long texts: a Latin text of 32 to 256
     characters and a text of 128 to 1,024 characters in Greek, Chinese
     and emoji (two bytes a character); (c) nested rows: three levels of
     objects and an array of 1 to 8 small objects; (d) bytes: 16 to
     1,024 bytes (on both sides of 64) beside a number; (e) mixed: each
     row one of (a) to (d), or a text of 1 to 4,096 characters drawn
     log-evenly; (f) small first: row i holds a text of 8 + 4,000 ×
     (i/N)² characters, so the first rows are small and the last big.
   - **The store's kinds**, shape (a) at 10^5: object-born and written by
     `lane()` (as above), the same with no versions, array-born
     (`$(array)`), an adopted object (`$(obj)`), and array-born after one
     remove (its keys then go into a Map).
   - **After writes and removes**, shape (a) at 10^5: one field of every
     row written; half the rows removed (not compacted yet); 90 %
     removed (compacted).
   - **A source that grows and shrinks**: 100,000 rows in; a seeded half
     removed; 50,000 new keys; ten rounds of 10,000 removed and 10,000
     new; 90 % removed. Read at each stage against the heap then, the
     heap before the source as the base. Twice: rows of shape (a), and
     rows of one number each (where the key index is nearly all).
   - **An empty source** gives `undefined`, and so does one made empty
     by removes.
   - **Refused**: a view's handle and its node, a scalar view, a child
     handle, a `backed()` handle, a number and `null`, each with an
     error that names what to pass.
   - **Plants that must turn it red** (each in a scratch copy, put back
     after): (a) texts counted one byte a character (the long texts go
     red); (b) nested parts not walked (the nested rows); (c) the key
     index left out: no key texts, no Map, no slot arrays (the small
     flat rows); (d) the sample drawn from the first rows only (the
     small-first rows); (e) the Map's room worked out from its live
     count, no counters (the number rows that grow and shrink).
   - **The cost line**, read by perf/bytes.bench.ts (`npm run
     bench:bytes`; recorded, not one of `npm run perf`'s gates): one
     call on the small row, the median of 21 calls after 5, at most 2 ms
     at 10^3, 10^5 and 10^6 rows, and at 10^6 at most 10 times its time
     at 10^3 (a walk of every row would be about 1,000 times). The
     readings at 10^3, 10^5 and 10^6, for every shape, go into STATUS.
   - **Writes must not slow.** `npm run perf`, base 8e86153 against the
     tip, every gate within its noise and no ceiling moved; and the
     writes the counters touch, read directly: 100,000 inserts of new
     keys and 100,000 removes through `lane()`, base and tip in one
     process taking turns, 21 pairs; the median of tip over base at most
     1.05 for each. An update of a row already there runs none of the
     new code.
7. **No SCHEDULE clause changes**: this is a read of the store, with no
   delta and no timing, so `SCHEDULE_VERSION` stays 6. A new public
   function, so the shipped types change (item 5). `BUILD_ID` moves (a
   new module in the main entry's cone, and store.ts changes). fero's
   pin does not move with this piece: fero's guard is its step A10.
8. **What it is judged by**, written before the runs: `npm test` (the
   new test among them), `npm run typecheck`, `npm run perf` (six gates,
   no ceiling moved), `node contract/build-id.mjs --check`, `npm run
   build` and `npm run pack:check`, the cost line and the write line
   above.

### fero's slice 4, part 2: a store's bytes a row, as built

*(The step as first built. A review then found six cases where the count
is off; the two sections after this one, "the review's fixes", change the
walk, the draws, the cost line's runs, the limits and the open points
below.)*

Built on 8e86153 after the frame (7c057d1), in 050488e (the call, the
store's two counters, the test and the types), aba90dc (the bench),
09bf77e (the site's engine) and the docs commit after it. Every reading
below is from this box: 4 cores, 16 GB, Node 22.23 (V8 12.4), the timed
ones under the box's perf lock *(measured)*.

**As framed.** Items 1 to 5 and 7 are built as the frame says:
kernel/bytes.ts (`bytesPerRow(src)`, the model of item 2, the sample of
item 3), the store's `room` and `gone` (kernel/store.ts, moved only by a
write that adds a key and by a remove), `bytesPerRow(target)` on the main
entry (api/index.ts) with its refusals, and the types (public.d.ts, its
twin `typedBytesPerRow` in surface.ts, check.public.ts with four positives
and eight negatives, check.ts and check.negative.ts beside them; the gate
stays four programs, and a loose type (`object` in, `any` out) leaves six
of check.public.ts's negatives unused, so they bite). No SCHEDULE clause
changed (`SCHEDULE_VERSION` 6); `BUILD_ID` moved. Where the build went past
the frame, each a `Decided:` line in its commit:

- **A draw looks a slot up in the key Map only when the slot holds
  undefined.** A removed row always leaves undefined in its slot, and a
  live row may hold undefined too, so the answer is the same with one Map
  lookup less a draw. Once V8 has optimized the call it reads 1,024 rows
  of 10^6 in 0.29 to 1.60 ms this way (the median of nine processes
  0.52), against 0.71 to 1.44 ms (the median of six 1.09) with a lookup a
  draw (scratch, the median of the 27th to the 60th call in each
  process). A case of undefined rows among removes checks it.
- A function in a row counts 56 bytes and a BigInt 24 (the frame named
  neither).
- `Store.okeysOf()` is no longer private, so the count makes an adopted
  object's key list once, as the first `each()` does.
- The types refuse a child handle too (`bytesPerRow(d.a)`), with a
  negative.
- The shapes and the lane-written source live in conformance/bytes-kit.ts,
  so the bench reads the same rows as the test.

**The check (item 6): every case within 3 %, against a line of 25 %.**
conformance/bytes.test.ts, 8 tests, about 13 s; the report over the heap
measured, bytes a row:

| case | 10^4 rows | 10^5 rows |
|---|---|---|
| (a) small flat rows | 474 / 474.5 (0.999) | 466 / 465.4 (1.001) |
| (b) long texts | 1,497 / 1,484.4 (1.008) | 1,484 / 1,477.0 (1.005) |
| (c) nested rows | 1,006 / 1,000.0 (1.006) | 992 / 989.0 (1.003) |
| (d) bytes | 849 / 861.9 (0.985) | 844 / 849.8 (0.993) |
| (e) mixed sizes | 889 / 905.1 (0.982) | 913 / 887.1 (1.029) |
| (f) small first | 1,516 / 1,515.9 (1.000) | 1,506 / 1,505.9 (1.000) |

| case (small rows, 10^5 unless named) | report / measured (ratio) |
|---|---|
| object-born, the lane with no versions | 455 / 454.9 (1.000) |
| array-born (`$(array)`) | 385 / 385.1 (1.000) |
| an adopted object (`$(obj)`) | 471 / 470.8 (1.000) |
| array-born after one remove (its keys in a Map) | 441 / 438.9 (1.005) |
| a field of every row written | 482 / 481.4 (1.001) |
| half the rows removed (not compacted) | 555 / 555.0 (1.000) |
| 90 % removed (compacted) | 627 / 627.6 (0.999) |
| every other row undefined, a third removed | 325 / 322.3 (1.008) |
| grows and shrinks, small rows: 100,000 in; half removed; 50,000 new; ten rounds of churn; 90 % removed | 466 / 465.5; 555 / 555.4; 534 / 534.1; 536 / 535.8; 761 / 768.3 (0.991 to 1.001) |
| grows and shrinks, one number a row: the same stages | 90 / 89.5; 180 / 179.1; 158 / 158.0; 160 / 159.5; 385 / 389.6 (0.988 to 1.005) |
| one number a row, 100,000 in, removed down to 32,768 (a quarter of the Map) | 206 / 205.7 (1.001) |

Beside them: an empty source, and one made empty by removes, give
`undefined`; the answer is a whole number, the same for two calls, the
same from a raw node as from its handle; a view's handle and node, a
scalar, a child handle, a `backed()` handle and node, a number, `null`,
a plain object and an array are refused, each naming what to pass; a
disposed source still counts; inside a batch the count is of the rows
written so far.

**The harness, fixed before the plants.** The first full run read 1.253
at the last stage of the second grow-and-shrink run (385 against 307.3):
both runs sat in one function, so the first run's list of live rows
(800 KB) was still alive when the second took its base. Each run now
sits in a function of its own; the line and the stages are the same, and
every stage reads within 1.5 %. Each test also reads all its cases now
and fails at its end, naming each case off the line, so a plant's run
shows every reading.

**The plants (item 6), each in a scratch copy of kernel/bytes.ts, put
back after; all five turn the test red:**

- (a) texts counted one byte a character: the long texts 0.618 and 0.614.
  As framed.
- (b) nested parts not walked: the nested rows 0.156 and 0.148, the bytes
  0.181 and 0.172, and every shape with a part in it (the small rows'
  `tags` array: 0.52 to 0.72 across the kinds, the writes and the
  grow-and-shrink stages; the mixed sizes 0.60 and 0.64). As framed, and
  wider.
- (c) the key index left out (no key texts, no Map, no slot arrays): red
  on the removes (half removed 0.715, the undefined rows 0.639, the small
  rows' grow-and-shrink stages 0.715 to 0.743), on every stage of one
  number a row (0.117 to 0.538), on the quarter case (0.156), and on the
  empty-source test (three rows of one number then count 0). **Not** on
  the fresh small rows the frame named: 0.821 at 10^4 and 0.831 at 10^5,
  inside the line.
- (d) the sample drawn from the first rows only: the small-first rows
  0.129 and 0.113. As framed.
- (e) the key Map's room worked out from its live count, no counters:
  **on the frame's stages it stays inside the line**, at worst 0.771 (one
  number a row after 50,000 new keys; 0.800, 0.772, 0.771 and 0.870 on
  the stages after removes). The frame's item 3 said such a count is off
  by a quarter or more on one number a row; that was wrong: the Map's
  part is off by half, the row by 20 to 23 %, since the key's text, the
  slot arrays and the version column are counted right. So one case was
  added, stricter (the plant is as framed): one number a row, 100,000 in
  and a seeded 67,232 removed, leaving 32,768 rows in a Map whose room is
  still 131,072 (V8 halves only below a quarter), the most room a key
  can hold, the 112 bytes the frame names. There the plant reads 0.593,
  red; the build reads 1.001.

**The cost line (item 6): met in three of five runs on the final code,
missed in two.** `npm run bench:bytes`, one call on the small row, five
calls and then the median of 21, ms:

| run | 10^3 | 10^5 | 10^6 | 10^6 over 10^3 | the line |
|---|---|---|---|---|---|
| before the change above (a lookup a draw) | 0.135 | 0.284 | 1.479 | 10.93 | missed (over 10) |
| 1 | 0.245 | 0.269 | 2.204 | 9.00 | missed (over 2 ms) |
| 2 | 0.204 | 0.239 | 1.251 | 6.13 | met |
| 3 | 0.200 | 0.722 | 1.463 | 7.32 | met |
| 4 | 0.203 | 0.235 | 1.589 | 7.84 | met |
| 5 | 0.138 | 0.276 | 1.577 | 11.44 | missed (over 10) |

Every shape across the five runs on the final code: bytes a row, then
the median's range and, after the semicolon, the first call's, ms:

| shape | 10^3 | 10^5 | 10^6 |
|---|---|---|---|
| small flat rows | 442: 0.138 to 0.245; 1.38 to 1.73 | 466: 0.235 to 0.722; 2.27 to 4.53 | 459: 1.251 to 2.204; 3.52 to 5.04 |
| long texts | 1,464: 0.083 to 0.149; 1.26 to 2.24 | 1,477: 0.221 to 0.536; 2.64 to 6.94 | 1,457: 0.758 to 1.106; 2.57 to 9.68 |
| nested rows | 971: 0.386 to 0.429; 3.00 to 3.64 | 983: 0.889 to 1.608; 5.32 to 9.06 | 985: 1.297 to 3.414; 5.58 to 16.03 |
| bytes | 840: 0.096 to 0.133; 1.05 to 1.32 | 853: 0.143 to 0.529; 2.89 to 3.96 | 855: 0.416 to 1.399; 2.51 to 5.21 |
| mixed sizes | 850: 0.187 to 0.267; 1.66 to 2.34 | 881: 0.349 to 0.857; 2.94 to 9.04 | 864: 1.303 to 1.991; 3.24 to 13.05 |
| small first | 1,496: 0.082 to 0.165; 0.72 to 1.08 | 1,506: 0.160 to 0.350; 3.20 to 6.08 | 1,499: 0.434 to 1.035; 2.22 to 5.03 |

The line is on the small row only; the nested rows, with the most parts
a row, read up to 3.4 ms at 10^6. Why the line is thin here *(measured in scratch; the cause reasoned)*: at 10^6 rows a draw
misses the cache several times (the slot, the row, its parts, its key),
and V8 optimizes `bytesPerRow` itself only at about its 20th call (its
helpers by the 4th, in one traced process), so the 21 calls the line
times run mostly before it: their median 1.2 to 2.5 ms, then 0.29 to
1.60 after (nine processes). Moving the draw into a helper of its own,
or each kind of store into a function of its own, did not move the early
calls (scratch, three processes each), and the second slowed 10^3;
neither was kept. At 10^3 the call walks every row from the cache, so
the ratio moves with the 10^3 reading too (0.135 to 0.245 ms across the
runs). The line is not moved; the owner's, below.

**The write line (item 6): met in six of eight runs, missed in two.**
`npm run bench:bytes -- --base <a checkout of 8e86153>`, 21 pairs,
median of tip over base:

| run | 100,000 inserts of new keys | 100,000 removes |
|---|---|---|
| 1 | 1.048 | 1.076 (missed) |
| 2 | 0.961 | 1.019 |
| 3 | 1.015 | 1.034 |
| 4 | 0.939 | 1.022 |
| 5 | 1.052 (missed) | 0.960 |
| 6 | 1.026 | 0.955 |
| 7 | 1.034 | 1.004 |
| 8 | 0.973 | 1.014 |

The median of the eight runs is 1.02 for each. Single pairs range from 0.58 to 2.07, so one run's median of 21
moves by about 5 % between runs; the base's own median moves from 34.3
to 38.3 ms (inserts) and 59.8 to 66.3 ms (removes). The counters add a
compare and an add or two a write against about 350 ns (inserts) and
600 ns (removes) a record here *(reasoned)*. Runs 1 to 6 were read before
the change to the draw, which does not touch a write; 7 and 8 at the
tip.

**`npm run perf`, base 8e86153 against the tip, two runs each, taking
turns:** m1 chain/bare 1.811 and 1.694 against 1.686 and 1.574 (bare
0.663 to 0.695 µs against 0.697 to 0.805); m2 brush 0.177 to 0.180 ms
against 0.175 to 0.179, batch 0.031 to 0.038 against 0.033 to 0.037; m3
frame-16 best 0.366 to 0.376 µs against 0.323 to 0.448, with versions
0.497 to 0.512 against 0.444 to 0.540, at 10^6 keys 1.571 to 1.654
against 1.449 to 1.669; m4 B1 133.1 / 128.8 B against 133.2 to 133.3 /
128.3 to 128.5, B2 to B5 within their gates in every run; m5 D1 136.9
to 162.0 ms against 138.9 to 151.1, D2 85.7 to 90.4 against 88.2 to
92.7, D3 135.1 to 136.9 against 133.2 to 145.8, D4 31.7 to 31.9 against
31.3 to 35.1, every copy count exact. m1 to m5 pass in every run. m6's
timed line failed in both trees: in those runs base 0.918 (pass) and
1.464 (fail), tip 1.335 and 1.640 (fail); m6 alone three more times
each, base 1.144, 0.791, 0.818 and tip 1.149, 0.951, 1.090 (all pass).
A third full run at the tip, after the docs, passed all six gates (m6
0.768). Base 1 fail in 5, tip 2 in 6; m6 writes to rows already there,
which run none of the new code, and its count line read 0.0248 in every
run. D1's notes above say m6 may fail now and then on this box. No
ceiling moved.

**The gates (item 8).** `npm test` 800/800 (about 27 s, the new test
among them); `npm run typecheck` clean (four programs); `node
contract/build-id.mjs --check` ok; `npm run build` 41 modules and its
smoke ok; `npm run pack:check` 48 files, 41 of them `dist` modules,
`dist/kernel/bytes.js` among them. fero's TypeScript suites, in a copy of fero's tree at dae45160 with `data` linked to this tree: client 515/515, world 233/233, server 279/279, the same as with `data` linked to the base. The site's engine is
made again (`site/lib`, `site/gen`; the page preloads kernel/bytes.js);
its honesty audit was not run (no Playwright here).

**Open for the owner** (each kept as built until the owner decides):

- **The name and the shape of the call:** `bytesPerRow(source)`, a free
  function; `undefined` for a source with no live row; a view, a scalar,
  a child handle and a `backed()` source refused (the frame's item 4).
  The words of its errors are the builder's.
- **The cost line**, missed in two runs of five on this box (2.204 ms at
  10^6 once, 10^6 over 10^3 at 11.44 once), by the frame's method of 21
  calls after five. A looser line, or a method that times the call once
  V8 has optimized it (0.29 to 1.60 ms at 10^6 here, the median 0.52),
  is yours. A guard calls it at a hold's open, so most of its calls are
  the early ones: the first call read 3.5 to 5.0 ms at 10^6 small rows.
- **The write line**, missed in two runs of eight (1.076 on the removes
  once, 1.052 on the inserts once); the median of the eight runs is 1.02
  for each. The method cannot tell 5 % apart on this box; a finer one,
  or the eight runs as they are, is yours.
- **Texts that V8 keeps as a chain of pieces** are counted low (frame
  item 2): fero's client codec builds its ASCII texts of 13 to 32 bytes
  by `+=` (`utf8()` in its client/src/codec/text.ts), 297 bytes for a
  20-character text against the 40 counted, and a Map key keeps the
  chain. A row of a few such texts is then undercounted by far more than
  25 %, the unsafe side for a guard. For fero and the owner: build those
  texts flat in the codec, or the guard adds a margin.
- **The model is V8's on 64-bit Node** (frame item 2): high under
  Chrome's pointer compression, unknown on another engine.
- **The frame's two misreadings**, shown by the plants: plant (c) does
  not turn the fresh small rows red (0.82), and plant (e) needed the case
  added above. Neither changes a pick or the line.

**Decided by the builder**, beside the lines in each commit: this
section sits after its frame and before the wishlist ledger, and the log
at the file's end gets no line for this piece, so it merges cleanly
beside part 2's other pieces, framed in STATUS.md too.

### fero's slice 4, part 2: a store's bytes a row, the review's fixes, decided before the code

A review of the step (`7c057d1..6529b7a`) found six cases where the count
is off, a gap in the tests, a cut to the cost, and two claims on this
page that are not true. What it changes in the frame is written here
first, before the code (2026-12-25). Each bug fix ships with a test seen
red on the code before it. The V8 sizes below were read in scratch on
this box (Node 22.23, V8 12.4; heapUsed plus arrayBuffers after full
collections, 50,000 values each) *(measured)*; the speed and sampling
readings are from a scratch copy of the walk this section describes,
the bench's method *(measured)*.

1. **A field remove makes the row a dictionary** (a kernel fault, not
   the count's). `pathDelete` (kernel/node.ts) copies the container that
   loses the field and then `delete`s the field from the copy. V8 turns
   an object that loses a field other than its last one added into a
   dictionary, for its life: the small row with one field removed holds
   817 B where the count gives 442 (0.541), and reads its fields several
   times slower. **Fix:** that container is made without the field: a
   new object given the other fields, in their order (`Object.keys`,
   then the enumerable symbols, as a spread copies them). The rest of
   pathDelete is as it was: the no-op and refusal rules of clause 10
   come first, and every other container on the way is copied as
   before. It is the kernel's write path, so `npm run perf` runs base
   8e86153 against the tip, and the whole conformance suite holds
   (clause 10: holes, arrays, bytes, `undefined` leaves, the four
   field-write and delete merges). Test: one field removed from every
   row of the small rows at 10^5, in the line.
2. **The sampler's removed slots.** A removed slot passed its draw to
   the next live slot, so a run of removed slots gave the first live row
   after it every draw that fell in the run: with the oldest 49,000 of
   100,000 mixed rows removed, about half the draws read one row, 0.654
   to 1.483 over 12 seeds. **Fix:** a draw that falls on a removed slot
   is skipped, and the mean is over the live draws. If no draw is live
   (the store compacts once half its slots are removed, so this needs
   removes that fall exactly on the draws), the first rows of the key
   Map are read, up to the draw count. Test: that pattern, 12 seeds,
   each in the line.
3. **Frozen arrays of doubles** were counted unboxed. V8 keeps an array
   of numbers only unboxed while it can still grow: frozen, sealed or
   not extensible, it holds each number that is not a small integer in a
   box of 16 B (32 doubles by `push`: 392 B, frozen 904; 1 double 184
   and 200; small integers 184 either way). data freezes the rows it
   hands out, and `decodeValue` freezes every array it makes, so this is
   the common case on a client: 32 doubles read 0.517. **Fix:** an
   array that is not extensible counts its boxes even when it holds
   numbers only. Test: rows of 32 doubles, frozen (decoded) and not.
4. **Index keys** (`{ '2021': 5 }`, `{ [String(i)]: 1 }`) live in V8's
   elements store, apart from the fields, and the walk did not count it
   (0.49 to 0.59). V8 lists index keys first, in ascending order. The
   rule, for keys added in that order (as data's and fero's codecs make
   an object), read in scratch:
   - an index i at or past the store's room grows it as `push` grows an
     array, to i + 1 + (i + 1)/2 + 16 slots: `{ '0': 1 }` 208 B (56 for
     the object, 16 + 8 × 17 for the store), `{ '5': 1 }` 272, `{ '100':
     1 }` 1,408, `{ '1000': 1 }` 12,208;
   - unless i is 1,024 or more past the room, or the new room would pass
     5,000 and a dictionary of the keys so far would take a third of it
     or less (V8's `ShouldConvertToSlowElements`, for an object just
     made): then the store is a dictionary for good, 16 + 8 × (4 + 3c) B
     for c the power of two at or above 1.5 times its keys, at least 4:
     `{ '1100': 1 }` and `{ '2021': 5, '2022': 7 }` 200, 4 keys 2,000
     apart 296, 16 keys 872, 40 keys 1,584;
   - a value in the store as in an array that holds anything: a number
     boxed unless a small integer.
   **Fix:** the walk counts an object's index keys this way, and only
   its other keys as fields. Test: the review's two cases and three more
   (ten dense keys of doubles, forty keys three apart, index keys beside
   named fields).
5. **Integers in a field V8 holds as a double.** V8 keeps a field's
   numbers by the field's hidden class: once a field holds a number V8
   boxes, every later number there is boxed, integers too. Four numeric
   fields with the first row fractional read 0.697. **Tried: a walk
   rule.** A field name seen holding a boxed number in the rows a call
   reads counts every number under that name boxed. A name first seen
   boxed in a later row would miss the integers read under it before, so
   the rows read up to the last row where a name was first seen boxed
   are walked again with every such name known. In scratch: one row in
   50 fractional reads 0.701 without the rule and 1.002 with it; the
   review's case stays at 0.697, since the sample reads 256 of 100,000
   rows and the one fractional row is not among them; and the rule costs
   about 5 to 12 % of a call's walk (shapes with a boxed field in every
   row: the nested rows' `y`). **Decided now: kept**, since it brings a
   field fractional in a share of the rows into the line at little cost;
   the review's case is a limit, written as one (below), and so is the
   wider one: the hidden class is the process's, so objects made
   elsewhere with the same fields in the same order (another source, a
   row since removed) decide it too, which no walk of this store sees.
   A dictionary-mode object keeps no field representation, so the rule
   overcounts there (the safe side). Test: one row in 50 fractional, red
   without the rule.
6. **Long or sparse arrays stall a call** (100 rows, each one item at
   index 10^7: 22 to 28 s a call, every hole walked). **Fix: a budget of
   parts a call.** A part is a value walked or a key listed. A call
   spends at most PARTS = 131,072 (2^17):
   - each row read gets an equal share of the values it may walk,
     PARTS over the rows the call reads (128 a row at 1,024 rows, 512 at
     256);
   - an array with more items than its row has left walks its first item,
     then as many more as the parts left fit at the first one's cost,
     spread evenly over the rest, and scales them to all its items; an
     array or an object that runs out part way counts the items or
     fields left at the mean of those walked;
   - V8 lists an object's keys whole (a `for in` that stops at the
     first key costs the whole list on a dictionary object: 3.3 ms at
     20,000 keys), so every key listed is charged, and the call stops
     reading rows once its parts are spent, with the mean of the rows
     read. So that stopping early still reads the whole store, the rows
     are read in an order whose every prefix is spread over it: the
     draws' runs in bit-reversed order (the draws themselves are as
     before);
   - so a call costs at most PARTS parts, and the key list of the one
     object that passes them. A sparse array is counted by its length,
     as if dense: far over (the safe side).
   Test: the case above, one call under 250 ms (fixed now; the code as
   built takes 22 s), three times, and its count at or above the heap
   measured a row.
7. **The room counters' one-pass paths** (`materializeKeys` and
   `promote`, kernel/store.ts) had no test: planted out, the suite stayed
   green. Two cases, one number a row: array-born after one remove, and
   an adopted object after one new key, each red with its `roomOf`
   planted out.
8. **Fewer draws. Picked: past 1,024 live rows, 256 are drawn, one in
   each of 256 equal runs of the slots (was 1,024); a store of 1,024
   rows or fewer is walked whole, as before.** Why 256: the error of a
   mean of d rows is the rows' spread over √d. The frame's most spread
   shapes, mixed sizes and small first (a spread of 0.72 and 0.83 of
   their mean, every row of 10^5 by the model), give 4.5 to 5.2 % at 256
   draws, and the mixed rows 6.4 % when half the slots are removed (128
   live draws): the 25 % line is about four of those away. 128 draws would leave 9 %
   there (under three), and the twelve seeds of item 2 would each have
   about one chance in 200 to read off the line. A draw at 10^6 rows
   costs about a microsecond of cache misses (the slot, the row, each of
   its parts, its key), and a call at 10^6 is about its draws times
   that: 256 draws read 0.26 to 0.62 ms (five processes), 1,024 read
   1.2 to 2.4. The first call at 10^6 read 1.6 to 2.5 ms (3.5 to 4.7 as
   built). A store of 1,024 rows or fewer stays exact and in cache (0.14
   to 0.25 ms a call at 10^3, as built). The cost line and its method
   are not moved. **Two stricter checks beside it**, in the bench: a
   count line (rows walked at most 1,024 at 10^3 and at most 256 at
   10^5 and 10^6, and parts at most PARTS, read from the call's own
   counts), and the first call's time recorded at each size and shape
   (no line). The write line stays as it is and is read again, every
   run reported; bug 1 changes the write path of a field remove, which
   it does not time, so 100,000 field removes are read too, base
   against tip (recorded, no line).
9. **Pages.** What a sample of a fixed size cannot see is written
   plainly (STATUS and the code): rows in a run of slots no draw meets
   (at 256 draws the widest is about 0.76 % of the slots, the same slots
   at every call: 759 at 100,000), a boxed number held by too few rows,
   and the process's hidden classes. The first call's times are given
   after the cuts.
10. **The limits list** (README, and STATUS's open points): texts made at
    run time that V8 keeps as more than their characters (a slice keeps
    its parent, `padStart`, a join by `+`, a slice of a two-byte text),
    texts built by `+=` (fero's client codec, fixed in fero's own step),
    a key set of a row's own (a hidden class and key texts a row), and
    the 64-bit V8 model. One plain list, each with its reading.

What does not change: the call, its types, its refusals, `undefined` for
no row, the line and its method, the write line, the counters, and
SCHEDULE (`SCHEDULE_VERSION` 6). `BUILD_ID` moves with node.ts and
bytes.ts.

### fero's slice 4, part 2: a store's bytes a row, the review's fixes, as built

Built on 6529b7a after the frame above (8d390d2), in 4efdc84 (a field
remove), c84ac3d (the heap check in a module of its own), 073575e (a
removed draw), e8ab68a (arrays that cannot grow), f202a86 (index keys),
989950f (a field boxed by its class), bca7a1c (the parts a call walks),
5ed29c4 (the room counters' tests), 66d8a91 (256 draws), a542242 (the
site's engine) and the docs commit after it. Every reading below is from
this box: 4 cores, 16 GB, Node 22.23 (V8 12.4), the timed ones under the
box's perf lock *(measured)*.

**As framed.** Items 1 to 10 are built as the frame says. Where the
build went past it, each a `Decided:` line in its commit or below:

- Item 2's fallback case has 102,400 rows (100 times the 1,024 a call
  walks whole), its 256 drawn slots removed. At 3,072 rows, the size it
  had at 1,024 draws, the heap read -4.6 B a row once in four runs: too
  small a store to read steady. The pick (every draw removed) and the
  line are the same. The fallback reads the first live rows of the key
  Map, as many as the draws.
- Item 5's case as the frame named it (one row in 50 with a fraction, in
  one field among four) reads 0.916 with the rule planted out, inside
  the line, so a case that bites is added beside it: four integer
  fields, all fractional in one row in 50 (0.701 planted out).
- Item 4 walks an object apart only when its first key starts with a
  digit, since V8 lists index keys first; every other object is walked
  as before. Index keys are taken as added in ascending order, as data's
  and fero's codecs make an object.
- Item 6: the last call's rows and parts walked are kept in
  `last` (kernel/bytes.ts), which the bench's count line reads.
- Item 8: the bench's write reading adds 100,000 removes of one field a
  row, recorded with no line.

**Each finding, its fix and its test** (the report over the heap
measured, bytes a row; "red" is the test on the code before the fix, or
with the fix planted out):

| finding | fix | test | red | now |
|---|---|---|---|---|
| 1. a field remove left the row a dictionary | pathDelete makes the container without the field (kernel/node.ts, `copyWithout`) | kernel.test.ts: pathDelete against the old spread and delete on eleven cases, and V8 says the container keeps fast properties; bytes.test.ts: one field removed from every small row, 10^5 | the container is a dictionary; 0.541 | 1.001 |
| 2. a removed slot passed its draw on | a removed draw is skipped, the mean over the live draws; none live: the first rows of the key Map | bytes-draws.test.ts: the oldest 49,000 of 100,000 mixed rows removed, twelve seeds; every drawn slot removed | 0.645 to 1.530 (seeds 2 and 6 at 0.640 and 1.519 with the old way planted back at 256 draws); NaN with the fallback planted out | 0.921 to 1.106; 0.967 |
| 3. frozen arrays of doubles counted unboxed | an array that is not extensible counts its boxes | bytes.test.ts: 32 doubles a row, frozen and not, and 32 small integers frozen, 10^4 | 0.517 | 1.000 to 1.002, 1.046 to 1.050, 1.000 to 1.007 |
| 4. index keys not counted | an object's index keys count as V8's elements store, a FixedArray grown as push grows one or a dictionary | bytes.test.ts: '2021' and '2022'; String(i); ten dense keys of doubles; forty keys three apart; index keys beside named fields | 0.585, 0.494, 0.829, 1.155, 0.529 (three off the line) | 1.001, 1.016 to 1.062, 1.001, 1.000, 1.001 |
| 5. integers in a field V8 boxes | a field name seen holding a boxed number counts every number under it boxed, the rows before the last new name walked again | bytes.test.ts: four integer fields fractional in one row in 50; one such field among four, 10^5 | 0.701, 0.916 (the rule planted out) | 1.002, 1.002 |
| 6. long or sparse arrays stalled a call | a call walks at most PARTS = 131,072 parts, each row read an equal share, long arrays walked in part and scaled, rows walked in a spread order | bytes.test.ts: 100 rows, each one item at index 10^7, three calls each under 250 ms, the count at or above the heap | the first call 30,743 ms | 4.5 to 10.1 ms; 118,849,127 B against 276 to 299 |
| 7. the room counters' one-pass paths had no test | (tests only) | bytes.test.ts: one number a row, array-born after one remove; an adopted object after one new key, 10^5 | 0.452 and 0.544, each with its `roomOf` planted out (the other stays green) | 1.049, 1.012 |

By hand, one process each, three calls *(measured)*: 1,024 rows of
50,000 integers took 130 to 215 ms a call before the parts and 7 to 10
ms after; 300 rows of 20,000 fields 866 to 1,220 ms before and 24 to 53
ms after; rows nested 60 deep, each an array of three of the one below,
did not end in 120 s before (3^60 values to walk) and take 4.5 to 10 ms
after, counted at 3.9e30 B a row (a value reached twice is counted each
time). The fix of finding 1 also speeds the kernel: 100,000 removes of
one field a row read 125 to 139 ms on the base and 88 to 96 on the tip
(the bench, six runs below), and five reads of one field of every row
17.70 ms against 5.01 (one process, 20 pairs, before the fix and after).

**The frame's five plants still turn the test red** with the fixes in
(each in a scratch copy of kernel/bytes.ts, put back after): texts one
byte a character, the long texts 0.612 and 0.614; nested parts not
walked, 0.148 to 0.611 across six tests (the sparse test too, its count
below the heap); the key index left out, 0.117 to 0.743 (and the
empty-source test); the first rows drawn only, the small-first rows
0.121 and 0.113 (and the one index key a row, 4.616); the Map's room
from its live count, the quarter case 0.593.

**The review's cases, on the tip** (the reviewer's file, pointed at
this tree; the line 25 %):

| case | report / measured | ratio |
|---|---|---|
| R1 small rows made by fero's client codec (`readValue`) | 466 / 645.6 | 0.722 (a limit, below) |
| R2 24-character keys made by fero's codec | 162 / 536.7 | 0.302 (a limit) |
| R3 four integer fields, the first row fractional | 146 / 209.5 | 0.697 (a limit) |
| R4 32 doubles a row, decoded | 1,060 / 1,060.0 | 1.000 |
| R5 index keys '2021' and '2022' | 346 / 345.6 | 1.001 |
| R6 a field removed from each row | 442 / 441.5 | 1.001 |
| R7 mixed rows, the oldest 49 % removed | 988 / 973.8 | 1.015 |
| R8 texts sliced from a longer text | 186 / 2,177.6 | 0.085 (a limit) |
| R9a, R9b, R9c the room counters | 65 / 61.9, 80 / 79.1, 164 / 163.8 | 1.049, 1.012, 1.001 |
| R10 a sub-object with a key of its own each row | 202 / 356.7 | 0.566 (a limit) |

**The cost line: met in all six runs at 256 draws.** `npm run
bench:bytes`, one call on the small row, five calls and then the median
of 21, ms (runs 1 to 3 on the tree of 66d8a91 before it was committed,
4 to 6 on it):

| run | 10^3 | 10^5 | 10^6 | 10^6 over 10^3 | the line | the count line |
|---|---|---|---|---|---|---|
| 1 | 0.244 | 0.200 | 0.323 | 1.32 | met | met |
| 2 | 0.242 | 0.229 | 0.754 | 3.12 | met | met |
| 3 | 0.204 | 0.237 | 0.249 | 1.22 | met | met |
| 4 | 0.428 | 0.088 | 0.323 | 0.76 | met | met |
| 5 | 0.190 | 0.241 | 0.462 | 2.43 | met | met |
| 6 | 0.227 | 0.237 | 0.326 | 1.44 | met | met |

As built (1,024 draws) the same medians at 10^6 read 1.251 to 2.204 and
the line was met in three runs of five. Every shape across the six runs:
bytes a row, rows and parts walked (the same in every run), the
median's range, and after the semicolon the first call's, ms:

| shape | 10^3 | 10^5 | 10^6 |
|---|---|---|---|
| small flat rows | 442, 1,000 rows, 17,000 parts: 0.190 to 0.428; 2.33 to 3.25 | 466, 256, 4,352: 0.088 to 0.241; 1.45 to 2.20 | 459, 256, 4,352: 0.249 to 0.754; 1.62 to 2.54 |
| long texts | 1,464, 1,000, 7,000: 0.142 to 0.228; 1.58 to 3.63 | 1,431, 256, 1,792: 0.125 to 0.394; 1.27 to 4.87 | 1,487, 256, 1,792: 0.196 to 0.376; 1.31 to 3.03 |
| nested rows | 971, 1,000, 47,747: 0.454 to 0.572; 4.10 to 5.83 | 987, 256, 12,433: 0.184 to 0.765; 2.16 to 5.10 | 964, 256, 12,125: 0.840 to 1.610; 2.38 to 11.07 |
| bytes | 840, 1,000, 5,000: 0.136 to 0.208; 1.45 to 2.16 | 837, 256, 1,280: 0.116 to 0.158; 1.35 to 4.76 | 841, 256, 1,280: 0.144 to 0.388; 1.46 to 2.80 |
| mixed sizes | 850, 1,000, 15,559: 0.261 to 0.392; 2.54 to 2.96 | 871, 256, 4,452: 0.343 to 0.472; 3.00 to 4.44 | 885, 256, 4,654: 0.386 to 0.792; 1.88 to 3.73 |
| small first | 1,496, 1,000, 5,000: 0.114 to 0.232; 1.32 to 2.42 | 1,507, 256, 1,280: 0.110 to 0.189; 1.19 to 3.21 | 1,500, 256, 1,280: 0.143 to 0.277; 2.60 to 4.06 |

**The first call** (frame item 9), after the cuts: 1.62 to 2.54 ms at
10^6 small rows (3.5 to 5.0 as built, 3.67 to 7.90 in the review's five
processes), 1.31 to 11.07 across the shapes at 10^6, the nested rows the
most. At 10^3 the first call (2.33 to 3.25 ms on the small rows) is
slower than at 10^6, since it walks four times the rows before V8 has
optimized the walk. No line is on it.

**The write line: met in five of six runs, missed in one.** `npm run
bench:bytes -- --base <a checkout of 8e86153>`, 21 pairs, the median of
tip over base; the field removes recorded with no line:

| run | 100,000 inserts of new keys | 100,000 removes | 100,000 removes of one field a row (base, tip ms) |
|---|---|---|---|
| 1 | 0.933 | 1.005 | 0.671 (132.2, 87.8) |
| 2 | 1.028 | 0.967 | 0.723 (136.0, 89.9) |
| 3 | 0.969 | 1.025 | 0.684 (139.3, 95.4) |
| 4 | 1.040 | 1.024 | 0.675 (138.1, 90.9) |
| 5 | 1.096 (missed) | 0.992 | 0.718 (125.5, 88.5) |
| 6 | 1.026 | 0.988 | 0.744 (130.2, 95.6) |

The fixes do not touch an insert or a whole-row remove: those paths are
the step's as built, which missed the line in two runs of eight. Single
pairs range from 0.51 to 1.82 on the inserts, so one run's median of 21
moves by about 5 % here.

**`npm run perf`, base 8e86153 against the tip (66d8a91's code), two
rounds, each gate alone, taking turns:** m1 chain/bare 1.587 and 1.663
against 1.603 and 1.404; m2 brush 0.174 and 0.239 ms against 0.184 and
0.189, batch 0.058 and 0.041 against 0.041 and 0.035; m3 frame-16 best
0.402 and 0.391 µs against 0.412 and 0.448, with versions 0.556 and
0.514 against 0.517 and 0.550, at 10^6 keys 1.617 and 1.610 against
1.628 and 1.610; m4 B1 133.1 / 128.4 and 133.0 / 128.7 B against 133.1 /
128.5 and 133.0 / 128.9, B2 to B5 within their gates; m5 D1 141.4 and
144.9 ms against 155.8 and 160.4, D2 83.1 and 104.5 against 95.0 and
110.0, D3 150.5 and 139.5 against 144.8 and 160.1, D4 34.1 and 36.7
against 31.7 and 36.6, every copy count exact. m1 to m5 pass in every
run. m6's timed line: tip 1.832 (fail) and 1.143 (pass), base 1.213
(pass) and 1.430 (fail); m6 alone three more times each, taking turns,
base 0.968, 1.075, 0.711 and tip 0.912, 1.089, 0.921 (all pass). m6
writes fields of rows already there, which a field remove's fix and the
count do not touch; its count line read 0.0248 in every run. A full `npm
run perf` at the tip, just before the docs commit, passed all six gates
(m6 1.075). No ceiling moved.

**The gates.** `npm test` 806/806 (about 39 s); `npm run typecheck`
clean (four programs); `node contract/build-id.mjs --check` ok; `npm run
build` 41 modules and its smoke ok; `npm run pack:check` 48 files, 41 of
them `dist` modules. fero's TypeScript suites, in the copy of fero's
tree the step's build used (dae45160), `data` linked to this tree built:
client 515/515, world 233/233, server 279/279, the same as with `data`
linked to the base. The site's engine is made again (no module added, so
the page does not change); its honesty audit was not run (no Playwright
here).

**What the count cannot see** (frame items 9 and 10; README has the
same list). Each reading is one case of 10^5 rows, the count over the
heap measured; rows written by the app, each an object made empty and
given its one text field, so the text is the difference:

- **What a sample of a fixed size cannot see.** Past 1,024 rows a call
  reads 256, the same slots at every call, so rows in a run of slots no
  draw meets are not seen: at 256 draws the widest such run is about
  0.76 % of the slots (759 at 100,000). A number V8 boxes, held by too
  few rows to be drawn, boxes the integers of its field in every row of
  its hidden class: one fractional row of 100,000, the first, reads
  0.697 (R3). And hidden classes are the whole process's: rows of the
  same shape made elsewhere (another source, a row since removed) decide
  how this store's fields are held, which no walk of it sees.
- **Texts made at run time that V8 keeps as more than their
  characters.** A slice of a longer text keeps the longer text: 20
  characters of 2,000 read 0.084. `padStart` to 20 characters reads
  0.666. A join by `+` (three numbers and two dashes, about 20
  characters) reads 0.709. A slice of a two-byte text (20 characters of
  about 105) reads 0.493. The same row with a flat text of 20 reads
  1.002.
- **Texts built by `+=`**, which V8 keeps as a chain of pieces: fero's
  client codec builds its texts so (`utf8()` in its
  client/src/codec/text.ts). A small row made by fero's `readValue`
  reads 0.722, keys of 24 characters made by its codec 0.302. fero
  fixes its codec in its own step.
- **A key set of a row's own** (a sub-object keyed by the row, as `{ by:
  { ['user' + i]: true } }`): a hidden class and key texts a row, which
  the count does not see: 0.566 (R10).
- **The model is V8's on 64-bit Node.** Under Chrome's pointer
  compression most sizes are smaller (the count is high); on another
  engine they are unknown.
- On the safe side, far over: a sparse array is counted as if dense (an
  array of one item at index 10^7 counts 118,849,127 B a row against
  about 290), a value reached twice is counted each time, and an object
  literal (made at its size) or a dictionary-mode object's numbers
  count more than V8 keeps.

**Open for the owner** (each kept as built until the owner decides):

- **The write line**, missed in one run of six here on the inserts
  (1.096), a path the fixes do not touch; with the step's eight runs, in
  three of fourteen. The method cannot tell 5 % apart on this box; a
  finer one, or the runs as they are, is yours.
- **The limits above**: the texts made at run time and the key sets of a
  row's own are counted low, the unsafe side for a guard. A margin in
  the guard, or a walk of V8's own string forms (it has no public way to
  tell a slice or a chain from a flat text), is yours and fero's.
- **The draw count, 256**, and the parts a call, 2^17: the frame's
  picks, kept. A store whose large rows sit in a run of slots no draw
  meets is read low (the 189-slot case of the review read 0.229 at 1,024
  draws; the widest run at 256 is 759 slots at 100,000).

**Decided by the builder**, beside the lines in each commit: this
section sits after its frame and before the wishlist ledger, as the
step's own two sections do, and the log at the file's end gets no line
for it.

### fero's slice 4: versions with no call of the backing a row

On a fero server each call of a backing is a trip to another thread and
back, about 3.5 us on a laptop and 100 us on a busy box. A function link
made two a changed row: the row's number from its text key (`numOf()`) and
its version (`read()`). A first call made two for every row of the view,
so a link on 1,000 rows held the main thread for 66 to 130 ms on a busy
cloud box.

- **In a take's commit** the backing is not asked for what the take told.
  A change record keeps its notice's version (a read-again item's read
  gives it), and `takeEnd()`'s map of keys to numbers, which B6's check
  makes, is kept while the commit runs (`told`). `numOfText()`,
  `numOfPair()` and `versionAt()` look there first; a row the take took
  out has no number and no version, as the backing says.
- **A first call** knows each row's number from the walk that gave it
  (`eachOut()` gives a row's key inside, last), and asks the source to
  find the versions ahead (`versionsAhead()`): one pass when the view has
  a quarter of the source's rows or more, else a read a row.
- Pinned by count: conformance/versions.test.ts, "a commit's versions are
  the ones its take told, with no call of the backing" and "one pass finds
  every version, unless the view has a small part of the rows".
- Read on fero's server, 1,000 rows, a busy cloud box: a link's first call
  112 to 154 ms before, 3 to 6 ms after; 50 commits of one row made 100
  trips before and 2 after.

Left open: an order over a backed source (`az()`, `top()`) reads its
parent's row at each compare as it ranks a changed row, and at each row of
a walk, a call of the backing each time.

### fero's slice 4: what a link on a collection holds, by its runtime

`new Runtime({ linked })`: what `connect(fn)` and a loop hold, and hand on
as their value, on a whole collection or a partition of one, in place of
its lens. `linked(lens, keys)` is called once a link, as the link is made.
`keys` is what names a row under the lens, which no read of a lens says: 1,
its key; over rows in two levels `'pair'`, its partition's key and its own,
or inside one partition (`d.at(p)`, a view of it, a view's `v.at(p)`)
`'part'`, its own. fero gives a room's rows under each partition by it. A
link below a row hands the value there, as before, and so does an operator
of one value. fero's server gives an object of the rows, as its client
does, so an app's function moves from one to the other; the rows are made
when they are read, so a function that reads none costs what it did.

It is a choice of the runtime's maker, not of the call: every link of one
app on one server reads alike. With no `linked` nothing changes. Test:
api/sink.test.ts, "a runtime's `linked` says what connect(fn) and a loop
hold"; the types' fixtures one each way.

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
  walk that gave up (fero's wave 7; fero V4-73). No SCHEDULE clause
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

- 2026-10-29 — data equality (fero's lane 17, seven rounds; fero V4-86): the replay oracle compares by kind, apart from the code it checks; the 3-arg `reduce` sees a change to a named key on an array, and lists arrays only once a walk has found no change; its first walk compares a big shared part once; and on a fold where that costs less by count, it notes every part, measuring the two ways on one settle, the measure of the first way walking as the second does. No SCHEDULE clause touched: `SCHEDULE_VERSION` stays 5.
  - The oracle. `conformance/replay.ts`'s `deepEq` compared `Object.keys` only, so a scalar check over a wrong Map, Set or Date passed, a hole equalled an undefined, and an array's named keys went unseen. The new one imports nothing from `ops/` and is written the plain, slow way: the same prototype and kind, then every own enumerable string key through its descriptor (holes, named keys, an own `"__proto__"`), then the kind's own parts (an array's length; a Map's entries and a Set's members in any order, object keys matched by the same equality, first match wins; a Date's time; a boxed value by `Object.is`; a RegExp's source and flags; an Error's name, message and cause; a buffer's or a DataView's bytes); a WeakMap, WeakSet, WeakRef or Promise matches only itself. Each comparison is a generator on an array the driver keeps, so 100000-deep arrays never grow the stack; a set of begun pairs ends cycles, and a failed Map or Set try takes its pairs out again. `assertScalarOracle` is the scalar twin of `assertOracle`. Against `util.isDeepStrictEqual`: 0 differences on 8000 random plain pairs (the old oracle: 541 in 4000), and 0 on 8000 richer ones (the old: 907 in 4000). On data with no cycle these are the places found where the oracle parts from node: on clones, a float typed array (a Float16Array, Float32Array or Float64Array) that holds NaNs of two bit patterns (the oracle compares items by `Object.is`, node bytes in strict mode), and on data that is not a clone also symbol keys, a RegExp's `lastIndex`, an AggregateError's `errors`, two WeakRefs to one object (a WeakRef matches only itself) and a host object such as a URL (whose state is not an own key). On a cycle the oracle goes by paths, so a ring of one node equals a ring of two equal ones, where node says not.
  - Named keys. Once an array's items match, `namedEq` lists `Object.keys` of both sides; the keys after the items are the named ones, so `"01"`, `"1e3"`, `"-0"` and `"4294967295"` are named keys, and a key the other side lacks is looked up, never read. On the second walk an array with named keys is noted before they are walked (without that, a ring through them would overflow the stack and count as changed on every settle). No cheaper detection exists in JavaScript, and a refusal would need the same listing on every settle. A reduce stops listing its published clone's arrays once a settle that says the same has listed them all and found none, until its next emit.
  - The listings wait. Each walk puts the arrays it matched on a list (`later`) and lists them only once it has said the same (`listLater`): every one when both sides must be listed, else each of more than 16 items; a small array is listed in place when only the new side is. A walk that finds a change lists nothing, or only those small arrays before the change, unless the old way is on. Named keys on both sides of an array send the walk again from the top the old way, which compares them in place, and the reduce keeps to that way until a walk that says the same meets none, or until 16 updates in a row change the fold (`OLD_WAY`); without that second end, a fold whose named keys left and that then changed on every update kept the old way for good (an array of 200000 numbers before `v`: 37 to 43 ms an update, now 8.6 to 10.1 once the 16 have passed). Safe because `namedEq` does nothing but list an array with no named key, so which way a walk takes changes only its cost; the argument is the LATER note in `ops/misc.ts`. The cut-off alone, on a settle that says the same, against the code before named keys were seen (e1ccdb7): 3.6 to 5.2 times on arrays of 8 to 1000 numbers (6.0 to 9.4 when both sides are listed, as on the first such settle after an emit), 9.1 to 12.9 at 20000 to 200000 numbers (about 20 on both sides), 4.5 to 6.4 on rows of small arrays. Whole settles, three passes, one tree per process: a settle that says the same 1.19 at 8 numbers, 1.33 at 64, 1.37 at 1000, 1.47 on 100 rows `[i, i + 1]`, 1.31 on 150000 rows `[i, [i], [i]]`, 1.10 to 1.12 on 100000 rows, and 2.2 to 3.0 on arrays of 20000 to 999999 numbers on a quiet box, up to about 5 under load (V8 makes a new string for each index past about 16000); a settle that changes the fold after its arrays 0.95 to 1.11 on thirteen shapes, on either walk (round 1, which listed in place: up to 4.3, on arrays of 20000 to 999999 numbers); writes that take turns 1.09 to 2.53 a pair, and 1.55 to 1.70 on many small arrays, where the settle right after an emit puts off every array (1.08 to 1.28 times round 1's code). Past the budget, 20000 chains of 30 one-slot arrays pay the listing on top of the noted walk: 1.08 to 1.18 times.
  - The first walk's note. It notes a pair once comparing it has counted more than 256 values (`NOTE_AT`) and found them the same, and meets it again by a lookup that counts nothing; a noted object met with another partner counts as changed (an emit, never a hidden change). A primitive string longer than 64 characters counts one more value for each 64 of its characters wherever it sits, also in a Map or a Set compared side by side, from its first object key or member on (`mapOrder`, `setOrder`). So 20000 rows that share one `{ body }` of a million characters cost the cut-off 5.6 to 8.4 ms, not 1.9 to 2.3 s, and a whole settle of 20000 rows that share `Map [[{ k }, 0], ['body', that string]]` 32 to 46 ms, not about 2 s; a 24-level shared DAG 0.1 ms, not 94. A tree of 8191 small objects pays the lookups: 1.2 to 1.4 times for the cut-off alone.
  - The roads (rounds 4 to 7). With the note alone, linked tasks no longer gave up, but the first walk notes a task only once its compare has counted more than 256 values, and a lookup cuts most compares short, so it compared most tasks again on each path: on 28 and 60 tasks every settle cost 0.6 to 2.1 ms, where the cut's noted walk ran on most settles at 0.1 to 0.3, and 1100 settles cost 1.1 to 2.7 times the cut's total (lane 17's third review). Now the first walk has two roads (`BIG_PARTS`, as above, and `EVERY_PART`, which notes every pair it found the same that counted a value, so it compares each part once), and each reduce keeps the one that costs it less by count: the pairs of objects compared plus 2 (`NOTE_W`) for each pair noted (by values, a walk that saved repeats of a small array of numbers counted as cheaper while its notes made it 1.4 to 2.2 times dearer). The walk on the road kept answers every settle; when it is time, the first walk on the other road walks the same two clones after it, only to measure (`measure`): on `BIG_PARTS` after a walk that counted more than 4096 values (`TRY_FROM`) and met a noted object again, on `EVERY_PART` after any walk. The measure stops once it costs more than the walk on the road kept (a cap in `deepEq`), and the reduce takes the other road only if it ends costing less. By time it costs about one more walk on the road kept, whatever the fold's parts hold. A measure of `EVERY_PART` compares in full only pairs that `BIG_PARTS` compared in full too. A measure of `BIG_PARTS` walks as `EVERY_PART` does (round 7, `AGAIN` in `ops/misc.ts`): it notes every pair it found the same that counted a value, and for one of 256 values or fewer, which `BIG_PARTS` would compare again on each path, it keeps what comparing it counted (pairs, values, and how many levels below it the deepest object it met sits, in `firstNote.memo`), and on meeting it again adds those counts (`metAgain`), stopping where comparing it again would stop: past the cap, the budget or `DEEP`. So its count is `BIG_PARTS`'s own, and it compares in full only the pairs the walk kept compared in full. It stops at a part met with another partner, as the walk kept did, so the two roads are measured up to the same place. Walked as `BIG_PARTS`, it compared a part of 256 values or fewer again on each path, which a count of pairs does not price (lane 17's fifth review: on 2000 rows that share one plain object of 250 keys, next to 60 linked tasks, every update changing them, 87 to 99 ms every 17th update against a median of 3). Round 6's cap by values (`MEASURE_VALUES`) did not bound it either, since a value costs from about 1 ns to about 230 ns by kind (the sixth review: with 450000 numbers in front of that fold, 60 to 135 ms every 17th update again, 1.2 to 1.3 times the cut's total); that cap is gone, and with it round 6's price. And a measure lists none of the arrays it put off, since its answer is not used. Both walks read the same clones, so on a settle that changes the fold both stop at the first path that reads differently, or at the first part shared differently, and are measured up to there. The next measure waits 1024 first walks after a settle that changed nothing, 16 (`SOON`) after one that changed the fold, and none when a measure took the reduce to `BIG_PARTS` by a walk not worth it (a change early in the walk says nothing of the rest); a give-up sends the reduce back to `BIG_PARTS`. Round 4 tried the other road in place of the road kept, and the try answered its settle, so it could only be weighed against a walk on another settle that said the same: a try that landed on a settle that changed the fold kept the road for 1024 first walks, and a fold that changed on every settle never tried, so 60 linked tasks paid 3 to 10 times the cut on every settle, and for good when every 5th settle changed them (lane 17's fourth review). Safe: a road changes only which pairs the first walk notes, and the note's argument holds for any pair noted once found the same; the measure's answer is not used, and it puts the named-key state back; `EVERY_PART` also emits a change in which small parts are shared. On round 5's code (the cut, a17e57b and 1824e56, one tree per process, two passes, load 1.3 to 2): 1100 whole settles of 28 and 60 tasks that change nothing, median 0.085 to 0.17 ms against the cut's 0.081 to 0.166 (round 4's passes: 0.09 to 0.30 against 0.08 to 0.32), 121 to 236 ms in all against 507 to 627, the slowest 6.6 to 11 ms against the cut's 66 to 79; with settles that change the tasks too (every 5th, three in ten, every settle, at the last task or a random one), 60 tasks 0.13 to 0.22 ms at the median against the cut's 0.13 to 0.22 and 326 to 840 ms in all against 833 to 1379 (round 4's rule: up to 1.5 ms a settle), and on 400 tasks changed on every settle 1.06 to 1.07 against 1.1 to 1.13 (round 4: 7.3 to 7.6); 23 tasks 0.25 to 0.29 ms against 57 to 77 (round 4's passes); through fero (busy time, the view held) a write next to 28 or 60 tasks 0.53 to 0.90 ms at the median (the cut 0.54 to 0.93), with every 5th write changing them 0.45 to 0.61 on the others and 0.30 to 0.36 on those (the cut 0.46 to 0.55 and 0.28 to 0.36), at most 6 to 15 ms (the cut's retries 55 to 86). Folds that are never measured (arrays of numbers, rows, Maps of rows that share nothing, chains past the budget) measure within an A/A copy's spread, two trees in one process on the same clones, except a tree of 511 small objects: 1.00 to 1.08 against 0.96 to 1.02 (the cap's compare for each pair of objects); round 6's cap by values added nothing there (0.92 to 1.10 against round 5's code, an A/A copy 0.94 to 1.14), and round 7's measure adds nothing either (0.95 to 1.10 against round 6's code, an A/A copy 0.91 to 1.03). A settle that measures pays the measure, at most the walk on the road kept again by count and about that walk again by time, once in 1025 first walks (once in 17 after a settle that changed the fold). Round 7 (the cut, round 6's code and the final one, one tree per process, two passes, load 2 to 3.6): the measure alone costs 0.86 to 1.27 times the walk kept at the median on the fifth and sixth reviews' folds (round 6's: 1.4 to 32 times), 0.09 to 0.45 on 60 to 1000 linked tasks, and 0.5 to 0.8 on rows that share one `{ body }`; on 28 and 60 linked tasks that change nothing the first measure in a process costs 0.6 to 1.4 ms (its code's first run) and each later one 0.19 to 0.35 ms (round 6: 0.18 to 0.38), against a median settle of 0.08 to 0.24; 1.1 to 1.3 times a settle on rows that share one `{ body }`; 3.3 to 3.4 ms against 2.6 to 2.7 on a fold grown to 1000 linked tasks (round 4's try walked to the budget there: 23 to 25 ms). On the fifth review's fold: 1100 updates 4.2 to 4.5 s against the cut's 5.1 to 6.0, the median 3.4 to 3.7 ms, no update after the first above 11 to 14 ms (round 5: about 90 to 140 ms every 17th update; the cut: 117 to 220 on its retries); with 450000 numbers in front 24.8 to 31.0 s in five passes against the cut's 22.4 to 33.0 and round 6's 27.0 to 38.4, no update after the first above two to three times the median (47 to 79 ms in four passes, the median 21 to 27) (round 6: about 100 to 140 ms every 17th update), and with a typed array of them 6.8 to 7.0 s against 7.7 to 8.9; with no update changing it 4.2 to 4.8 s against the cut's 4.7 to 5.5, and past the budget (4000 rows) 8.6 to 10.9 s against 9.8 to 10.6. The fourth review's mixed workloads (60 tasks, five passes, at load 2 to 4.2: 0.146 to 0.263 ms at the median against the cut's 0.149 to 0.234, 0.82 to 1.10 times the cut's in four passes and 1.20 to 1.32 in one; totals 0.25 to 0.78 times the cut's) and 1100 silent settles of linked tasks (0.95 to 1.12 times the cut's median, the slowest 6.2 to 11.6 ms against 71 to 87) stay at or near the cut's medians. A settle that changes the fold, or shares a part differently, measures the two roads only up to there, so a fold whose parts before and after it favour different roads can keep the dearer one on the whole fold for 16 first walks, and a measure that takes a fold to `BIG_PARTS` on an early change keeps it there until a walk there meets a big part again (for good if none does, as a fold that started there would). Round 6's price fold (2000 rows that share nothing next to 100 paths to one typed array of 200 numbers, after the linked tasks that took it to `EVERY_PART` left) goes back to `BIG_PARTS` again, as on round 5's code: 1.9 to 2.0 ms a settle after, against round 6's 2.2 to 2.5 and the cut's 2.4 to 2.5.
  - Not emitted now: which objects of 256 values or fewer a fold compared by its paths shares (on `EVERY_PART`, only which objects that hold no value, such as `{}` or a Date), which small objects a fold compared as a graph shares, a new order of a plain object's keys or of a primitive-keyed Map or Set, a typed array's offset and outside bytes, which typed arrays share a buffer, and a SharedArrayBuffer's items. A named key is no longer on that list.

  Tests: the suite goes from 393 to 432 (ops/misc.test.ts 76 to 110, two of them the seventh review's ready tests added at the merge, conformance/conformance.test.ts 11 to 16). On the old code 38 of the final 124 fail (27 of round 4's 113), and on 551fdf5's code its six road tests do; on a17e57b's code 9 of the final 102 in ops/misc.test.ts fail, among them round 5's three (for example "only settle 1 walks BIG_PARTS over the whole fold", where a17e57b walks it on every settle from 3 on); on 1824e56's code and on fb8e1da's 11 of them: round 7's test of the measure of `BIG_PARTS` (the fifth review's fold with an array of 60000 numbers in front: a measuring settle lists the shared object 402 times, expected 4), its test that a measure lists none of the arrays it put off (4, expected 2), its five tests of what the measure counts, weighs, hits, where it stops by depth and where it stops at a part shared differently (on fb8e1da, two of them by the road kept: a part shared differently, and round 6's price fold), and the pins that count the measure's own work (on 60 linked tasks it now lists 18 tasks before it stops, against 330 in round 6 and 358 in round 5; on the early change 8, against 24); the oracle's say "Missing expected exception (ReplayError): a Map: a wrong value is caught", the named-key ones "by its paths: a named key changes: re-emits" (0 !== 1). Mutants in scratch copies: 8 of the named-key check, 15 of the first walk's note and the long strings, 15 of the oracle (its typed-array length check is redundant with its key check); in round 2, 3 of the side-by-side long strings, the two double walks the 24-level test now counts, the oracle's Set undo and Map missing key, the named keys' count, and 16 of the waiting listings (one of the named-key ones, N6, changes only cost); in round 3, 5 of the old way's end ("the named key leaves: the 17th change in a row: the old way has ended, nothing listed: listed 0 times", 2 !== 0, which round 2's code also gives), and since round 4 the third review's R3 too (the count compare sets when the walk the old way follows emits: "listed 2 times", 0 !== 2); in round 4, 21 of 24 of the roads, the three left (a tie that switches, the cost kept after a switch, named.saw kept after a try that gives up) changing only cost; in round 5, 15 of 17 of the measure rule (no cap, a measure only after a walk that said the same, always 1024, a wait of 16 after a walk not worth it, a tie that switches, notes that weigh nothing, ...), the two left being the named-key state not put back after a measure (cost only) and the cap's reset in `compare`'s `finally` (equivalent: every first walk sets the cap); in round 6, 5 of 6 of the cap by values (no cap by values, 2 set to 1 or 3, the values counted from `BUDGET` instead of from `budget.from`, `budget.from` never set), the one left (the old way's second walk on a measure given a whole budget) changing only cost; in round 7, 16 of 17 of the new measure (no pairs or no values added on meeting a kept part again, no depth stop, the stop at `DEEP` itself, the height never kept, one too many or one too few, a part that holds no value noted or keeping no height, a measure that lists, a part with another partner compared in full, a kept part replayed with any partner, no hit for a noted part, a memo hit counted as a hit, no `NOTE_W` for a noted part, the memo on a measure of `EVERY_PART` too), the one left (`budget.at` not reset after a walk) equivalent, and round 6's survivor gone with the walk it changed. The seventh review found four more real mutants of the measure that the suite let live (two drop the height kept below a part met again through a memo hit or a big noted part, one drops the stop at a part shared differently on a MERGE, one weighs a pair of exactly `NOTE_AT` values as noted); each changes only which road is kept, never an answer. At the merge the integrator added the review's two ready tests (the height below a hit, red under the first two; the merge, red under the third); the fourth, and a seeded differential test of the measure's count against `BIG_PARTS`'s own walk, are left to lane 17 continued. The first review's cut-off fuzz against `util.isDeepStrictEqual`, three orders, three fold kinds, two seeds, small and big arrays: no hidden change in 36 runs; the second review's long-sequence fuzz (one accumulator changed in place over 40 settles): none in 288000 settles; the third review's F1: none in 126391; round 4's road fuzz (40 linked tasks beside it, edits, relinks, shared and split tags, the tasks swapped for unlinked rows every 300 settles): none in 79200, 18710 of them on `EVERY_PART`, 188 changes of road, and its 396 emits that read the same by their paths were all changes in sharing alone; on round 5's code the road fuzz again (8 runs, 2 with acyclic relinks: 105600 settles, 28361 on `EVERY_PART`, 399 changes of road), the long-sequence fuzz (96000) and F1 (41980): no hidden change, and every spurious emit a change in sharing alone; on round 6's code the same 243580 settles: no hidden change, and run by run the same emits and changes of road; on round 7's code the same again, run by run. Tests that reached the budget with 101 paths to one array now use a typed array of 1000001 bytes (the first walk would compare that array once and never reach the second walk), and the second walk's count pins move by that array's share only. A reviewer read round 1 as an adversary and found no wrong "the same"; it found four statements in the notes the change made false, now fixed; in round 4 it read the roads, found no wrong "the same", and found the cost flaw and six stale comments, fixed; in round 7 it read the new measure as an adversary, found no fold that breaks its count, its time or the answer, and found three wording faults, fixed. Gates on aba798b (the lane's head): data's battery 430/430, typecheck clean, perf m1-m4 PASS; fero v4 17f50fd against this tree: the contract 18/18, api/data.perf.ts 7/7, the full battery 1444/1445 (one test.todo, 1004 s) and the perf tier 67/67 (125 s). At the merge, on 5574496 and fero v4 1910496: data's battery 432/432, typecheck clean, perf M1 to M4 PASS; fero's contract 18/18, its full battery 1552 (1551 pass, 1 todo), the perf tier 69/69 and the sim tier 1000 of 1000 seeds.
  Not done: a pin for a pair of exactly `NOTE_AT` values on the measure (a mutant that weighs it as noted still lives), and a seeded differential test of the measure's count against `BIG_PARTS`'s own walk (lane 17 continued).
- 2026-11-29 — DATA 5 STARTS on the branch `data-5` (see "data 5" above):
  the row version. `write`/`remove` take an optional version, the lane takes
  one per record beside the records, `versionOf` reads it back; a
  `Float64Array` column by slot in `Store`. SCHEDULE_VERSION stays 4. Suite
  341/341, typecheck clean, the four perf gates green with a fourth m3 lane
  (versions) under the same ceiling.
- 2026-12-06 — THE BACKING, STEP 1 (see "data 5" above): the SHAPES
  section 4 value codec and fero's value files (C1), the reference
  backing, a batch that spans two calls, `backed()` with its types, and
  the seeded check against a plain source (C2). Suite 413/413, the four
  type programs clean, the four perf gates green.
- 2026-12-07 — STEP 1'S REVIEW FIXED (see "data 5" above). BACKING.md
  changed first; then each finding in its own commit: backing bytes copied
  from Node Buffers, notices checked before they are kept, a decoder that
  refuses non-UTF-8 text and long varints, a runtime that commits again
  after a settle throws, a broken source with `Teller.abort()`, a
  `runtime` option, four data 4 merge faults fixed in `SourceNode`, C2 cut
  to BACKING.md's two differences with the exact check from reads, and C3.
  Suite 437/437, the four type programs clean under TypeScript 5.7.2, the
  four perf gates green.
- 2026-12-07 — STEP 1'S RECHECK FIXED (see "data 5" above). BACKING.md
  first said what a broken source's old views do and when end() breaks
  it; then, each in its own commit: a leaf flipped twice in one batch
  sends nothing again (the update that merged to nothing keeps its path,
  and settle drops a row whose written leaves all read as before), a
  settle that throws no longer stops the flush (errors kept, queue in
  order), end() breaks a backed source whose take's commit did not
  complete, at -1 comes with length 0, C2 checks the plain source's
  batches, C3 runs clause 6, the hand tests close a take a failed test
  left open, and the surface's runtime option is the Runtime class. Suite
  444/444, the four type programs clean, the four perf gates green.
- 2026-12-07 — THE BACKING, STEP 2 (see "data 5" above): rows keyed by
  row number inside, text keys outward through the `TextKeys` edge, ties
  and orders by text key, C4 and C5. BACKING.md settled two choices first.
  C2's hand test now reads change records through the node, as section 9
  planned. Suite 460/460 after the merge with step 1's second fix round,
  the four type programs clean, the four perf gates green.
- 2026-12-07 — STEP 2'S REVIEW FIXED (see "data 5" above). BACKING.md
  changed first; then, each in its own commit: subscriptions attach to a
  numbered node itself through a translator (no edge node: clause 4's
  order and the registry as on a plain source), C4 reads inside a batch
  and a take and gains `connect(obj, prop)`, a text binding, views over
  bucket views and a mixed union, the UTF-16 order pinned by hand, C2's
  hand test keeps an add and a remove, C5 walks the types with the
  TypeScript compiler, every output over a backing in one order (C4
  compares A and B exactly, B's takes in number order), the
  three-argument `reduce` folds an ordered view in its order, reads after
  a fault and of a disposed view throw, a key read only for a row that
  makes a delta, two dead lines removed and two paths pinned, and the
  two-argument `reduce`'s numbered fold in its own method. Suite 471/471,
  the four type programs clean, the four perf gates green.
- 2026-12-07 — STEP 3'S REVIEW FIXED (see "data 5" above). BACKING.md
  changed first; then, each in its own commit: the reference backing
  tells a lean take in B7's three ways, reads again after any moment of
  not listening and overflows on request (read-again items beside
  notices); the key cache is dropped when listening turns on; a lean
  take's read-again items are not read (by hand); a `listen()` that throws
  breaks the source; a key at two numbers in one take, a key that is not
  text, and a take's dropped commit (before its deferred attaches) break
  it; C2 runs with overflow, C4 one seed in four and reads each output
  once, C6 counts more forms and holds two of a kind under every lean
  mode, and the tests step 3 had turned into read-again or lean takes are
  re-pointed. fero's suite, first run against data 5 at the review: the
  same 29 of 1216 fail at 0e87b92 and db25ec9, none from step 3, and the
  same at this round's code. In data's graph: the translator keeps no
  batch after its commit, a read checks its views once each, a view whose
  making throws leaves nothing behind, `$()` and `backed()` refuse bad
  opts, a broken source's views leave their parents, a mirror under a DOM
  list keeps to ordered views, and a view made inside an open batch (or a
  take) takes it once (`data` 4's own fault). Suite 520/520, the four
  type programs clean, the four perf gates green.
- 2026-12-07 — STEP 4, THE PINS AND THE PRE-RELEASE (see "data 5"
  above). `npm run bench:backing` records section 11's numbers, and both
  `reduce` forms and a filter view's `[value]` and `each()`, at 10^3,
  10^5 and 10^6 rows (three runs in STATUS, provisional); the four perf
  gates pass against 92b96c9, turn about, and m1's ratio did not move in
  26 in-process runs; the build's smoke runs a backed source and `$(value,
  { runtime })` from the built files; `pack:check` lists 44 files; the
  version is `5.0.0-pre.0` (SCHEDULE_VERSION stays 4); README gains a
  data 5 section. Publishing is the owner's. Suite 520/520, the four type
  programs clean.
- 2026-12-07 — THE RECHECK OF STEP 3'S REVIEW FIXED (see "data 5"
  above). Each in its own commit: a view made in a batch over a reactive
  view takes the argument's change once (the walk follows reactive
  arguments, and counts a source with a write waiting in the queue); a
  seeded run of views made inside batches (`conformance/born.test.ts`); a
  view made in a batch is given no update for a row whose content did not
  change; G11's test makes views over a view made before the batch and
  one with a scalar second parent; G9's test holds views two levels below
  a broken source; `mirror.set()` to a broken source or a view of it
  throws; C6's seeded run makes views inside takes; views made in a batch
  over one parent share one copy of its rows. Suite 527/527, the four type
  programs clean, the four perf gates green.
- 2026-12-07 — THE LAST RECHECK OF VIEWS MADE IN A BATCH FIXED (see
  "data 5" above). Each in its own commit: the compare of a row a view
  made in a batch was given goes at most 64 deep, so a cyclic or deep row
  no longer drops the commit, and walks at most 10,000 arrays and objects
  a row; it reads every own key (symbols, fields that are not enumerable,
  an array's named fields, holes); its branches are pinned by tests; a
  view made in a batch skips a parent disposed later in it; a flush drops
  the births no commit is left to take; a between's bounds write is not
  skipped while one waits in the queue (`data` 4's own); the seeded run
  of views made in batches makes the shapes that found it. Suite 537/537,
  the four type programs clean, the four perf gates green.
- 2026-12-07 — THE RECHECK OF THAT ROUND FIXED (see "data 5" above).
  Each in its own commit: a row the commit's compare cannot read (a
  getter or a Proxy trap that throws, a revoked Proxy, detached bytes)
  counts as changed, so it no longer drops the commit; a view made in a
  batch skips a parent below a node disposed later in it; past 1,000
  steps the compare remembers the pairs that compared the same, so a row
  reached by many paths costs its objects, not its paths; tests pin the
  births a flush keeps at the cascade cap and the cycle rule past 1,000
  steps; the comment above `sameContent` says what it compares, reads
  and skips. STATUS records what the exact compare costs on rows with
  arrays, fero's suite at 88ecdcd, and two flush faults of `data` 4's
  own left open. Suite 542/542, the four type programs clean, the four
  perf gates green.
- 2026-12-07 — DATA 4'S SCHEDULE_VERSION 5 WORK MERGED (see "data 5"
  above): data 5 is `SCHEDULE_VERSION` 5 now; its own work changed no
  clause. After the merge, each in its own commit: one way a commit
  unwinds (`flush()` drops it, and names the rows a view left out before
  it); both reduce forms checked over a backed source in C2 and C6; one
  clean-up for a view call that throws (`makeAll()`); clause 4 over data
  5's nodes (a view made in a batch whose rebirth throws is stopped, the
  rows left out named by text key over a backed source, a view's throw
  never breaks a backed source); the cascade cap drops its dropped
  writes' queued counts and births. Suite 652/652, the four type
  programs clean, the four perf gates green; fero's suite as at
  64518fc but for the eight tests that expected SCHEDULE 5, which pass.
- 2026-12-07 — THE REVIEW OF THE MERGE FIXED (see "data 5" above). Each
  in its own commit: a backing's fault met as a take's commit settles
  breaks the backed source again, named once, never taken for a view's
  throw; the cascade cap keeps the errors its flush collected before it;
  clause 8's read of a row written twice counts a throw as a change; a
  source a dropped commit had not settled commits next, in the same
  flush; a write-free batch's attaches each run isolated; no queued write
  is stranded at the end of a flush (an attach's write runs in it, a
  queued write that throws is kept and the queue drains on); the error
  for rows left out says when the backing failed to name one; three dead
  lines go and four lines gain tests; the shipped `Teller` comment, the
  pages and README say what is true, STATUS cites the commits on this
  branch, and the landing page carries the owner's clause-4 line again.
  Suite 672/672, the four type programs clean, the four perf gates
  green; fero's suite as at fbfc1df but for one test that expects the
  cap's error thrown alone, which passes against 70bf778, where the cap's
  error is thrown alone again, its earlier errors as its `cause`.
- 2026-12-07 — ROWOF (see "data 5" above), for fero's client: `rowOf(target,
  key)` reads one row by key as `get(key)[value]` gives it and keeps no
  handle, on a plain or backed source, any collection view or a raw node;
  typed in the shipped types with its twin and biting negatives. On an
  object-born source it costs what `d[node].get(k)` costs within noise, on
  an array-born one 1.5 to 3.7 ns more. Suite 680/680, the four type
  programs clean, the four perf gates green, the tarball as before.
- 2026-12-07 — THE RECHECK OF THE MERGE'S FIXES, AND ROWOF'S REVIEW, FIXED
  (see "data 5" above). Each in its own commit: a backed source's fault
  never unwinds a commit (the source breaks, its family is told none of
  it, the rest commits, the fault named once); six earlier fixes and two
  fault messages pinned; a node made in a batch and disposed before its
  commit is not settled; `batch(fn)` keeps fn's throw when closing throws
  too; `versionOf()` refuses a child handle; `rowOf` typed `any` on an
  `any` target, with negatives on every form; `rowOf` with a Symbol or
  BigInt key answers as `get()`; three of its checks pinned and a seeded
  run against `get(k)[value]`; distinct, keys, values and tap read from
  one snapshot. `rowOf` on an array-born source at 10^3 keys stays 2 to 3
  ns past the noise floor (not met; met at 10^5). Suite 692/692, the four
  type programs clean, the four perf gates green; fero's suite as
  at 70bf778 (the same 26 names fail).
- 2026-12-07 — DATA 4'S FAULTS LEFT OPEN, FIXED (see "data 5" above). Each
  in its own commit: a mirror over a mirror (or a tap of one) turns
  ordered or unordered with it, made in a batch too; a view whose rows
  come from a disposed view (disposed by hand, by a scope's end, or
  stopped by clause 4) is cut off: it leaves every parent, keeps its last
  state and calls nothing again, a view that reads its rows through its
  parents keeping a copy, and a mirror is not cut off; a row or a field
  keyed `__proto__` is an own field of every object data builds; the
  cascade cap runs the attaches a queued batch asked for before it throws.
  The seeded run of views made in batches makes mirrors over mirrors and
  keeps views below a disposed one; a seeded probe outside the suite
  gives 0 mismatches in 2,000 seeds under ten settings. Suite 706/706,
  the four type programs clean, the four perf gates green; fero's suite
  as at 70bf778 (the same 26 names fail).
- 2026-12-07 — THE REVIEW OF DATA 4'S FAULTS LEFT OPEN, FIXED (see "data
  5" above). Each in its own commit: a mirror moved onto a mirror that
  turns in the same commit keeps its order until its own move; a reactive
  view cut off as it is made links to nothing; a view made in a batch
  below a mirror whose target is disposed later ends as one made after;
  the copy a cut-off view keeps costs in proportion to its rows; disposing
  a big graph costs about what it did, but for an owner's dispose of
  thousands of read-through views over a live operand (35 to 44 ms, the
  bar of 10 not met); a disposed source's views keep their rows when it
  is written; a cut-off view is not handed back when asked for again; an
  except or an intersect is cut off only with its first operand; a view
  cut off as it is made never listens to a backed source; the panel shows
  a row keyed `__proto__`. `SCHEDULE_VERSION` 6 promises the cut-off
  (clauses 2b, 4 and 7). The born run follows the narrowed cut, and a test
  checks mirrors three and four levels deep. Suite 723/723, the four type
  programs clean, the four perf gates green; fero's suite as at 70bf778
  (the same 26 names fail), `test:contract` 21/21.
- 2026-12-07 — THE RECHECK OF DATA 4'S FAULTS LEFT OPEN, FIXED (see "data
  5" above). Each in its own commit: a disposed view whose rows are its
  parents' keeps a copy of them, so it reads its last state whatever is
  written after, and an attach on it gets that state; the born run reads
  each view it disposes; a view's function that disposes a view after
  it settled leaves the views below at the last commit; a view disposed
  while it waits to settle in the commit in flight does not settle in
  it; a scope's end cuts off the views below a view it disposes at that
  dispose; over a backed source an except or an intersect is cut off
  with any operand; `mirror.set()` while a flush runs is queued whole
  (`data` 4's own). SCHEDULE 6's sentences are corrected in place
  (clauses 2b, 4, 5 and 7, no new version), nine contract tests more.
  Two guards: the member checks pinned by a test, rebirth's dead check
  removed. A fifth perf gate, m5, counts the copies and times big
  disposes. A scope's end over 1,000 sorts or betweens of 1,000 rows
  costs their copies now (88 and 101 times 46610e4; the 1.5 times bar not
  met). Suite 738/738, the four type programs clean, the five perf gates
  green; fero's suite as at 70bf778 (the same 26 names fail),
  `test:contract` 30/30.
- 2026-12-16 — THE PRE-RELEASE MADE READY TO PUBLISH (see "data 5",
  Next): `publishConfig.tag` is `next`; examples/first-app, a small
  browser app to try data 5, checked in Node and in a headless browser
  against the packed tarball. 738 tests, the four type programs, the
  tarball 44 files. No runtime code changed.
- 2026-12-21 — FERO'S SLICE 4, PART 1 (see "data 5" above): each diff
  entry's version (`versionAt`), `sink((value, c) => …)` with one shared,
  frozen commit object (`c.diff`, `c.order`, `c.origin`, `c.recs()`,
  `c.text()`), rows frozen on hand-out by every read, `sideEffects` for
  the operator sources, and `BUILD_ID`. `data-fixes.1` and `.2` were met
  in data 4. No clause changed (`SCHEDULE_VERSION` 6). Suite 760/760, the
  four type programs clean, the five perf gates green, the build and its
  smoke ok, the tarball 46 files. fero's client tests, in a copy linked
  to this build, 469/469. The site's honesty audit was not run (it needs
  Playwright, which this machine does not have); `site/lib` and
  `site/gen` were made again from the sources.
- 2026-12-21 — THE REVIEW OF FERO'S SLICE 4, PART 1, FIXED (see "data 5"
  above): a union's remove and a mirror's move take their version from
  the view the row was in; a remove's version is dropped when its commit
  ends (`Runtime.endsWithCommit`); the freeze walks plain data only,
  children first; recs()'s paths are frozen copies; `c.text()` refuses
  bytes; one slot in place of a WeakMap for the commit object; seven
  tests that now catch planted mistakes; docs and owner points. No
  clause changed (`SCHEDULE_VERSION` 6). Suite 773/773, the four type
  programs clean, the five perf gates green, the build and its smoke ok,
  the tarball 46 files. The site's honesty audit was not run (no
  Playwright here); `site/lib` and `site/gen` were made again.
- 2026-12-23 — ONE NOTICE A ROW A TAKE (fero's SURFACE 5.15; see "data
  5" above): B2 says a take tells one notice per row it changed, its
  records folded, and that data folds several notices of one row the
  same way; the reference backing tells one a row by default and one a
  record as an option; C7 holds the two give every listener the same;
  C2 runs both. data's fold did not change. No clause changed
  (`SCHEDULE_VERSION` 6). Suite 778/778, the four type programs clean.
- 2026-12-25 — PATH SUBSCRIPTIONS FOUND BY KEY (D1, fero's
  data-paths.1; see "data 5" above): framed first, the gates read on the
  old walk, the test against a copy of the old walk, then
  kernel/paths.ts. A commit tells only the path readers of the keys it
  touched, in the old order among the source's effects. No clause
  changed (`SCHEDULE_VERSION` 6), no public verb. m6 joins `npm run
  perf` (six gates); m3 gains a lane at 10^6 keys. m6 at K = 10,000 over
  K = 0: about 190 on the old walk, 1.105 to 1.268 on the index (two
  runs of three over 1.3 under m6's first sampling, for the owner).
  Suite 780/780, the four type programs clean, the six perf gates green,
  the build and its smoke ok, the tarball 47 files. fero's TypeScript
  suites, `data` linked to this tree, 794/794 on a second run (one
  client test failed once on the first). The site's honesty audit was
  not run (no Playwright here); `site/lib` and `site/gen` were made
  again.
- 2026-12-25 — THE LENS BESIDE THE HANDLE (D2's B2; see "the lens, B2"
  above): api/lens.ts, imported by no entry; the kernel tells a lens by
  `LENS` and `lensAt`, keeps a lens operator's dedup cache on the node,
  and ops/reactive.ts takes a lens at a path as a reactive argument. The
  handle is unchanged. No clause changed (`SCHEDULE_VERSION` 6), no
  public verb. conformance/lens.test.ts holds the lens to the handle on
  twin runtimes, seeded; each of the frame's seven plants turns it, or
  m7's bytes line, red. m7 reads every line within its bar but two at
  10^5 rows (`at(k, 'n').get()`, a kept lens's `set(v)`), for the
  owner; it is not part of `npm run perf`. m1 to m6 read base against
  tip in three sets. Suite 805/805, the four type programs clean, the
  build and its smoke ok. fero's client and derive suites, `data`
  linked to this tree's build, 634/634 (its server suite needs fero's
  native addon built, and was not run). The site's honesty audit was
  not run (no Playwright here); `site/lib` and `site/gen` were made
  again.
- 2026-12-25 — A LENS TOLD APART WHERE A HANDLE IS (D2's B5; see "the
  lens, B5" above): render, the builders, jsx, devtools and the api ask
  `lensAt` before any `typeof … === 'function'`, so a lens is taken
  wherever a handle is and does what a handle at its address does; a
  handle behaves as before. No clause changed (`SCHEDULE_VERSION` 6), no
  public verb. conformance/lens-sites.test.ts is red on the code before,
  and with the frame's plant (the `on…` check before the brand). m1 to
  m6 base against tip: no number over at the end. Suite 813/813, the
  four type programs clean, the build and its smoke ok. fero's client
  and derive suites, `data` linked to this tree's build, 634/634. The
  site's honesty audit was not run (no Playwright here); `site/lib` and
  `site/gen` were made again.
- 2026-12-25 — THE LENS'S READ VERBS (D2's B3; see "the lens, B3"
  above): `connect(fn)` on a root, at a path and on a scalar view,
  `connect()` as a loop, the handle `{ value, disconnect }` and its four
  ends, `connect(records)` and `connect(obj, prop)`, by the owner's picks
  L4 to L7 and L9. Still in api/lens.ts, imported by no entry; the kernel
  gains `attachSettled`'s `owned` and a path reader's origin, and
  `PathRecords` moves to compat. No clause changed (`SCHEDULE_VERSION`
  6), no public verb. conformance/lens-links.test.ts holds the links to
  the handle and to data's rule stated outright, seeded, with E-56's 17
  lifetime cases; each of the frame's six plants turns it red. Suite
  833/833, the four type programs clean, the six perf gates green.
  fero's suites were not run. The site's honesty audit was not run (no
  Playwright here); `site/lib` and `site/gen` were made again.
- 2026-12-25 — A WRITE BELOW A STRING ROW MAKES A CLEAN ROW (found by
  B3's seeded links): `pathCopy` spread a string row's characters into
  the object a write below it made (`{ "0": "x", "1": "y", n: 2 }`, sent
  to every sink and peer), where clause 10c already makes a clean `{}`
  below a string field. Now the row itself is vivified clean too. The
  clause's words already say so (`SCHEDULE_VERSION` 6); schedule.test.ts'
  clause 10c test gains the row case, red before the fix. Suite 833/833.
- 2026-12-25 — VIEWS OWNED (D2's B4; see "the lens, B4" above): data
  exports `scope(fn)`, which runs `fn` in a new scope and gives back its
  end, so an app ends the views, links and sinks it made with one call
  (its name is the owner's to give). The lens's dedup cache is the
  scope's inside one, so two scopes never share a view. Its shipped
  types, twin and fixtures with biting negatives. No clause changed
  (`SCHEDULE_VERSION` 6), no name reserved. conformance/lens-scopes.test.ts
  is E-55 claim 26's shape: 41,732 calls, 0 after their scope's end; red
  with the frame's plant (a view that does not join its scope). Suite
  841/841, the four type programs clean.
- 2026-12-25 — M7'S SPEED WORK AND ITS LINES 9 TO 11 (D2's B3 and B4;
  see "the lens, B3 and B4: m7's speed work" above): `get()` and
  `set(v)` below the root take a short path in the lens's apply trap, and
  a source's settle makes a new Map after each commit where it cleared
  one (V8's `clear()` kept every later table alive through scavenges
  after a full GC: a write at 10^5 rows 438 to 667 ns, then 322 to 340).
  m7 gains lines 9 to 11 (connect and path links). Lines 6's `set(v)` and
  8 now pass in every run; five lines still miss (5 and 3-4 at 10^5, 10,
  11, and 9 at 10^5 once), so m7 stays out of `npm run perf`, for the
  owner. No clause changed (`SCHEDULE_VERSION` 6), no public verb. m1 to
  m6 base against tip in two sets, the second with a third tree. Suite
  841/841, the four type programs clean. fero's suites were not run. The
  site's honesty audit was not run (no Playwright here); `site/lib` and
  `site/gen` were made again for the kernel's change.
- 2026-12-25 — THE SWITCH (D2's B6; see "the lens, B6: the switch, as
  built" above; breaking): `$()`, `backed()`, `handleFor()` and every
  operator give lenses, and the handle is gone from data, its code the
  tests' model (conformance/model/handle.ts, outside the main entry's
  cone). `tap`, `sink(fn)`, `get(k)`, `set(k, v)`, `update(v)`,
  `connect(anchor, fn)` and the traps that read rows went; each throws,
  naming its way. `RESERVED` 51 names (`tap` and `update` out, `at` in),
  32 operators. No clause changed (`SCHEDULE_VERSION` 6); schedule.test.ts'
  asserts as they were, its spellings moved. Every test, m5, m6 and m7,
  the shipped types, README, the repo's guide, the site, examples/first-app and
  the build's smoke moved with it. m7 stays out of `npm run perf` (the
  lines B3 and B4 missed still miss); m1 to m6 base against tip in two
  sets. Suite 851/851, the four type programs clean, the site's audit 0
  problems, `npm run pack:check` 49 files. fero's suites pass against it
  with three of fero's files moved, not committed in fero.
- 2026-12-25 — DOM BINDINGS ON A PATH (D2's B7; see "the lens, B7:
  DOM bindings on a path, as built" above; the owner's pick L10 (a)):
  `text()`, `bind()`, props and children given a lens at a path read
  through the path's link (`LensAt.follow`, a reader of its row in the
  path index), so a binding's function runs at the mount and then only
  in a commit that changes the value there, by a path link's rule; a root
  lens binds as before. No clause changed (`SCHEDULE_VERSION` 6), no
  public verb. conformance/lens-binds.test.ts: seeded against a model of
  the rule, over a backed source against links, six cases by hand; red
  with each of five plants. m7's line 12 from 1,729 to 1.02 to 1.28 in
  five runs, passing in each; m7 stays out of `npm run perf` (lines 3
  and 4, 5, 10 and 11 as at B6). Suite 859/859, the four type programs
  clean, the site's audit 0 problems. fero's suites were not run.
- 2026-12-28 — THE LENS, THE REVIEW'S FIXES (D2; see "the lens, the
  review's fixes, as built" above): every walk of a row reads own fields
  only and `handOut` never freezes a prototype; a first call that throws
  makes no link inside a batch too; links and bindings at a path of a
  view follow the row `get()` reads, through mirror moves and unions of
  both key kinds; a lens argument's identity is its exact steps; a
  loop's turn merges by clause 8; `connect(anchor, fn)`'s words for any
  anchor; the five tests the plants found missing and `sameView`'s; the
  shipped types at four places; a source's `versionAt` with one lookup
  and a path link's hand-out along the write's path (m7's line 10 at
  10^3 from 254 to 374 at B6 to 191 to 222). No clause changed
  (`SCHEDULE_VERSION` 6), no verb. All 24 plants caught but P19
  (near-equivalent). m7 stays out of `npm run perf` (lines 3 and 4, 5
  and 10 at 10^5 in every run). Suite 876/876, the four type programs
  clean, the site's audit 0 problems, `npm run pack:check` 49 files.
  fero's client, derive, server and world suites and its walls gate pass
  against it with the same three files moved, not committed in fero.
- 2026-12-31 — VERSIONS WITH NO CALL OF THE BACKING A ROW, AND WHAT A
  LINK HOLDS (see "data 5" above): a function link over a backed source
  takes a commit's versions from its take and a first call's from one
  pass; `new Runtime({ linked })` says what `connect(fn)` and a loop hold
  on a whole collection in place of the lens, for fero's server. No clause
  changed (`SCHEDULE_VERSION` 6), no verb.
- 2027-01-01 — WHAT NAMES A ROW UNDER A LINKED LENS: `linked` is told
  `keys` beside the lens (see "what a link on a collection holds, by its
  runtime" above), so a maker gives a room's rows under each partition
  over rows in groups. No clause changed (`SCHEDULE_VERSION` 6), no verb.
