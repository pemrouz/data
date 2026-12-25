# CLAUDE.md

Guide for Claude sessions working in this repo. Read this before making changes.

## What this is

**data v4** — a reactive data engine: sources (`$(value)` handles), a CLOSED
delta algebra ([contract/delta.ts](contract/delta.ts): three row verbs, three
order verbs, one scalar shape, one batch envelope — that is the WHOLE
protocol), incremental operators, native/wire/record subscriptions, and a DOM
render layer (builders + classic/automatic JSX + a devtools panel), all under
the EXECUTABLE timing contract [contract/SCHEDULE.md](contract/SCHEDULE.md)
(`SCHEDULE_VERSION`, currently 6).

**This branch, `data-5`, is data 5** (`5.0.0-pre.0`, a pre-release; `main`
stays on data 4 for fero v4): data 4 plus row versions on writes and on the
lane, `$(value, { runtime, name })`, and backed sources (`backed(backing,
{ runtime, name })`), whose rows live in a backing outside JavaScript
([BACKING.md](BACKING.md) is the design, STATUS.md's data 5 section the
ledger). data 5 carries data 4's SCHEDULE 5 work, merged; its own work
changed clauses 2b, 4, 5 and 7 only, for the cut-off of the views whose
rows come from a disposed view and a mirror's move queued whole from an
effect (SCHEDULE 6). The owner publishes it, and chooses the dist-tag
(package.json's `publishConfig` holds `next` until then, so a publish that
forgets `--tag` cannot take `latest`; it comes out for 5.0.0).

**fero (`../fero-v2`) is the only in-repo consumer.** Its substrate imports
exactly one entry — `../../data/api/index.ts` — and its CI runs this repo's
[conformance/schedule.test.ts](conformance/schedule.test.ts) against data HEAD
(`test:contract`, chained into fero's `npm test`). Inside the repo everything
is SOURCE-SERVED — fero, the suite, the perf gates and the site's strip all
run the `.ts` via `--experimental-strip-types`. For npm the package is
`data@4.0.0` on `main` (`5.0.0-pre.0` here), served from `dist/`: [build.mjs](build.mjs) type-strips the
sources FILE-FOR-FILE (Node refuses to strip under node_modules, so the
tarball ships JavaScript) and `exports` point at `dist/` + the curated
`types/*.d.ts`; nothing in the repo imports `dist/`. The landing page lives in
[site/](site) and runs THIS engine in the browser (see Layout and Commands).

History: the v2 proxy library, the v3 kernel rewrite, the landing site, the
gallery examples, and the Playwright e2e layer were all retired at the v4 root
promotion (2026-08-16). The full old tree remains at the **`v3` branch tip**;
an uncommitted site-redesign WIP is stashed (`git stash list` — apply it on
the `v3` branch only). v4 = v3 + fero's W1–W17 wishlist ([STATUS.md](STATUS.md)
is the ledger), hardened by an adversarial re-evaluation (10 confirmed
findings fixed — see the 2026-08 log entries).

## Layout

| Dir | What lives there |
|---|---|
| [api/](api) | The public surface: `$()` (data 5: `$(value, { runtime?, name? })`, a plain source on the caller's `Runtime`, refused if not one; `batch()`/`runtime()` stay on the module's default), the shared-handler Proxy handles, builtins (`get/set/update/insert/remove/patch/connect/sink/ingest/promote/each/rowCount/snapshot/mirror/raf/first/last`), `connectPath` (per-path records; data 5, D1: each a reader in its source's path index, `connectKey` in kernel/paths.ts, inside `attachSettled`, its entry one `PathRecords` object, its delivery a method shared by all; the api tells ops which arguments are child handles through `setRowOfArg`, set once at its load), operator dispatch off the registry, `handleFor`, `batch`, `runtime`; data 5's `rowOf(target, key)` (one row by key as `target.get(key)[value]` gives it, keeping no handle — `get(key)` keeps a child handle per key for the source's life; a free function, not a builtin, so no name is reserved; target a `$()`/`backed()` handle, any collection view's handle or a raw node; a plain source's key as `get()` takes it (a Symbol or BigInt too), a view over a backed source's by text key through `readable()`; a view with per-key reads of its own through them, one with none (distinct, keys, values, tap: DataNode's fallbacks) from one snapshot, as `get(key)[value]` reads it; typed `any` on an `any` target; costs what `handle[node].get(key)` does within a few ns, 2 to 3 ns past the noise floor at 10^3 keys (STATUS); asked for by fero's client; `conformance/rowof.test.ts` runs it against `get(key)[value]`, seeded); `versionOf` on this entry refuses a child handle (a child's node is its source's), naming `versionOf(d, key)`. data 5, fero's slice 4 part 2 (`data-store.9`): `bytesPerRow(source)`, a free function beside them — the bytes a plain source's store keeps a row (kernel/bytes.ts), a whole number, `undefined` with no live row; a `$()` handle or a raw SourceNode; a view (handle or node), a scalar, a child handle, a `backed()` source and anything else refused, naming what to pass. data 5, fero's slice 4 part 1: `sink(fn)` beside the object form — `fn(value, c)`, the handle and one frozen commit object per view per commit ([seam/commit.ts](seam/commit.ts)); every read that gives rows to the app freezes them (kernel `handOut`); `BUILD_ID` (contract/build.ts). Tests: [sink.test.ts](api/sink.test.ts), [freeze.test.ts](api/freeze.test.ts). Re-exports the render/jsx/devtools/seam surface — fero imports THIS ONE ENTRY. |
| [kernel/](kernel) | `Runtime` (two-phase batch commit, height-ordered settle, effect phase, re-entrant write queue, `attachWhenSettled`; data 5: `openBatch(owner)`/`closeBatch(onDrop?)`, a batch spanning two calls for a backed source's take, its owner told of a dropped commit before the attaches deferred into it run; a commit that unwinds (since SCHEDULE 5 only data's own commit work can: a source's settle or a node's ingest; a view's throw is isolated, clause 4, and a backed source's fault, marked by `backingFault()`, never unwinds one — `sourceBroke()` names it once in the flush's errors (kept once each, by identity), in that commit no node whose rows come from the source settles further and no effect of the source or of such a node runs, a view of it that settled there is `spoiledBy` the source (its reads, and views and sinks made on it, throw), a numbered node's batch is translated before any effect runs (`translateEarly`), and the rest of the commit completes) is dropped by `flush()` (`dropCommit()`) so the next starts clean, its error kept while the flush goes on, with the rows a view left out before it — a source it had not settled yet commits next, in the same flush, the views made in the batch keeping their births for it; the queue drains in order, the errors thrown at its end — and `dropped` (read by tests only) names it; a queued write that throws is kept the same way, the queue draining on, and the end of a flush runs again while an attach's write waits; the error for the rows a view left out names each such view and the rows it left out, the first three by text key in text order over a backed source, and how many more; the cascade cap runs, each isolated, the attaches the batches that ran asked for (their errors join its `cause`), drops the queue with each dropped write's `queued` count and the births waiting (`dropQueue()`), and throws its error alone, never inside an AggregateError (fero's main tells a cut write loop by that shape), the flush's earlier errors as its `cause`; `batch(fn)` whose fn throws while closing the batch throws too gives one AggregateError of the two, fn's first, neither flattened; the born loop skips a node disposed or cut off since it was made, whatever its class), `DataNode`/`SourceNode` (+ `attachSettled`, `diffOrder`, `pathCopy`/`pathDelete` — the clause-10 deep-path law; a view's parents share one runtime; `assertUsable()` lets a broken backed source refuse views and sinks; SourceNode's batch merges follow delta.ts — the first prev and the last row, one path kept, two paths whole-row — and a row whose written leaves all read as before at settle sends nothing (clause 8)), `Store` (adopted containers; minted int keys vs adopted string keys; data 5's version column — a Float64Array by slot, NaN = none, made on the first versioned write; data 5, `data-store.9`: `room` and `gone`, the key Map's room and its removed entries as V8 sizes them, moved only by a write that adds a key and by a remove), `scope`. data 5, step 2: every node's key `domain` (null, or the backed source whose row numbers its keys are) and `noArrival`, set once when made; step 3: `RowDomain.nodeCame/nodeLeft/effectsMoved`, found by `backedOf(n)` (only a backed source is its own domain), tell a backed source each listener that comes or goes (a node made or disposed, a mirror moved, an effect connected or disposed), and a node's `reads` (DataNode's fifth argument) are the fields it declares (null: the whole row); a node's `ups` (the views with no arrival order it reads from, made once) let a read check each once; `makeAll()` disposes the nodes a throwing view call made; `cutOff()` takes a broken source's views off every parent; a node made inside an open batch after a write above it keeps a `birth` (its parents' state then) and, at the commit, `rebirth()` (inside the per-node try: a throw there stops the view) takes each parent's change since in place of its batch (data 4's own fix: such a view took the batch twice) — "above" walks its parents and the nodes its reactive arguments read (`args`, filled by `bindParam`), and counts a source with a write waiting in the runtime's queue (`queued`: a reactive view's param write from an effect), so a view over a reactive view takes the argument's change once; every other parent gives its change from the birth to its state now (a parent disposed since, or one whose state comes through a node disposed since, such as a mirror pointed at one, keeps its last commit's state), skipping only a parent it no longer reads (it is a mirror moved since), so the node ends as one made after the batch; a node held since its making is not settled; a node disposed (by its owner, a scope's end, or data: clause 4's `stopView`; SCHEDULE 6, clauses 2b, 4 and 7) cuts off every view whose rows come from it, through views too (`cutBelow`, `cutWith`: a view's first parent, a union's any operand, an intersect's or an except's first only, its other operands read at their last state as a dependency is, and over a backed source (`domain` not null) any operand of either; a broken backed source's `cutOff` keeps `takesRowsFrom`, every operand; not a mirror, which `moves()`): each is `held` — out of every parent's children in one pass a parent (`unlink`; a backed source told it left), its births and reactive-argument subscriptions dropped, settled in no later commit nor in the one in flight if it has not settled in it yet (`Runtime.cutHere`; the disposed node itself too: `cutOne`), its functions never called again, its reads (`pulls` is false) its last state; a scope's end cuts off the views below each view it disposes at that dispose, those it disposes later among them (a child scope's cleanup may write between), and keeps its dispose and cleanup order; a view whose rows are its parents' (`readsThrough()`: between, an order, a set operator, tap, values), disposed or cut off, keeps a copy (`kept`, `keepRows`) of the rows it had at its last commit, or was made with, when one can still change (`rowsLive`: a source does, disposed or not, since it still takes writes as in data 4; so does a held parent that gave a batch in the commit whose settle runs, `Runtime.gaveHere`, disposed from a view's function after it settled; `keptThen`, read under `Runtime.lastReads`: no pulls, a source's pending writes undone, the batches of a commit in flight undone, over a held node's copy too (`undoingNow`, read once a copy), each parent whose read of one key makes a snapshot (distinct, keys) read from one snapshot a copy: `rowsOnce`), once: a view cut off before its dispose made it then (none over a backed source, where such reads throw: `readable()`; `perf/m5-dispose.ts` counts the copies); a view made over a held node is held as it is made, decided before its constructor tells a backed source it came (so it never hears it), and it links to nothing after (`adoptParam` and `bindParam` make no link for a held node); the dedup cache drops a held node as a disposed one; a row whose content did not change since the making (`sameContent`: arrays and plain objects by `Reflect.ownKeys` in order and the content under each, read as user code reads them (getters and Proxy traps run), a hole a missing key; byte views by their bytes only; anything else by `Object.is`; a throw while it reads counts as changed; at most 64 deep and 10,000 arrays and objects a row, past which it counts as changed; past 1,000 it remembers the pairs that compared the same) gives no update; a flush drops the births no commit is left to take; views made over one parent with no write between share one birth (`Runtime.sharedBirths`, dropped at every write) and one change at the commit (`sharedNow`); [textkeys.ts](kernel/textkeys.ts) (`outward()` and the translator: a subscription on a node with no arrival order attaches to the node itself, and the node's one translator — made by its first such subscription, dropped by its last, no node — turns each commit's batch into text keys, made rows and text-key order once for all of them; and the read helpers, each checking `readable()` — a broken source or a disposed view or ancestor throws: every key that leaves data is a text key, and every output with no order of its own comes in text-key order). data 5, fero's slice 4 part 1: `DataNode.versionAt(key)`, the version of a node's row after the commit in flight (a source's column, or the version its whole-row remove named, kept until the commit ends; a view asks the parent its row comes from: a union the operand that held it before the commit, a mirror in its move's commit the view it left; group, distinct and a held view none), and `Runtime.endsWithCommit(n)`, which tells a node `commitEnded()` when the commit ends (after its effects, or as it unwinds), to drop what it kept for that commit; `handOut(v)` freezes a row the first time data hands it out, children before their parent, plain data only (arrays, objects whose prototype is Object.prototype or null; bytes, class instances, a Date, a Map, a Set, a handle are opaque leaves). data 5, D1 (fero's data-paths.1): [paths.ts](kernel/paths.ts), path subscriptions found by key — a node's `PathIndex` in `DataNode.paths` (null until its first reader, null again after its last; the node's dispose drops it with its readers), its one entry `connectKey(node, key, { origin, apply(d) })` (not exported; a scope owns the handle); a commit looks each row delta's key up once (a bit filter, `keyBit`, in front of the Map, made again as keys grow or go) and tells only that key's readers, at the node's place in the effect phase, merged with its effects by attach stamp (one counter, `nextStamp`, stamps `EffectEntry.at` and each reader; `Runtime.withPaths`), a reader dead, born in the commit or of the batch's origin left out as for an effect; a numbered node files a key under the row number `numOfText` gives as its first reader attaches, a key with no row waits by text until an add brings it, a remove sends it back to waiting (with `reuse` a key may come back at another number), a hit checked against the key cache; its readers get one delta a key with the text key and its rows made, made in the early pass beside `translateEarly`; a backed source listens to the whole row while it has a reader. Since D1's review: a reader is its own handle (`KeyReader.dispose`); the effect phase skips a plain node's one-row commit with no effect when the filter says no reader holds the row (`PathIndex.mayHold`), before `withPaths`; a commit's readers, 32 or fewer, are put in stamp order by an insertion sort in place; `lookups` and `visited` count the Map lookups and the readers visited (m6's count line), `readers` and `slots` what the index holds (tests). data 5, fero's slice 4 part 2 (`data-store.9`): [bytes.ts](kernel/bytes.ts), `bytesPerRow(src)` — a store's bytes a row worked out when asked: each live row walked (texts by length and width, numbers boxed or not, objects by their field count, arrays by their `push` room, bytes, parts to 64 deep, a class's instance or a handle 56 and not walked), with its key, plus the tables from their lengths (the key Map from `room`, the slot arrays, the version column, an order, an adopted object's table and key list); past 1,024 live rows 1,024 drawn, one in each of 1,024 equal runs of the slots by a fixed-seed xorshift32, a removed row's slot passing to the next live one (only an undefined slot is looked up in the Map); the sizes V8's on 64-bit Node (STATUS has the model and its readings). |
| [ops/](ops) | The typed operator registry ([ops/registry.ts](ops/registry.ts): name/kind/category/dedupKey) + implementations: rowops (filter/map/compare + `rescopeFilter` W10), ordered (az/za/top/limit/reverse), between (reactive bounds), setops, bucket (group/lengthBuckets), misc (max/min/some/every incl. col overloads W12, reduce, distinct, tap, to, keys/values, mirror), quantile (median/percentile/quantile W13, R-type-7), aggregate (sum/avg/length), reactive (value-slot reactive args; data 5, D1's review: an argument given as a child handle of a source is a reader of its row in the source's path index, `connectKey`, and any argument hands its value on only when it moved, `Object.is` against the last one handed on). data 5, step 3: a field aggregate given its field as text declares it (`fieldOf`), `length()` declares none, a reactive column and every other form read the whole row (BACKING.md section 6). |
| [seam/](seam) | The outside-world boundary: `ingest()` (both wire profiles, per-record isolation — clause 10d), `lane()` (the HOT ingest lane — fero Recs verbatim, W7; data 5: an optional second argument of one version per record), `versionOf()` (a row's stored version, data 5), `wireSink()` (native egress, application-order emission, keyDomain W1), `fromAsync`, `SourceBacking`/`InMemoryBacking`/`mount()` (W5), `exportContract()`; [commit.ts](seam/commit.ts) (data 5: the commit object a function sink is handed — `c.first`, `c.diff` with each entry's `version`, `c.order`, `c.origin`, and `c.recs()`/`c.text()` made once for every sink of the view; `wireRecords` is wireSink's record making, shared). data 5's backing (BACKING.md, step 1): [value.ts](seam/value.ts) (fero's SHAPES section 4 value form: `decodeValue` makes frozen values from bytes, `encodeValue`), [backing.ts](seam/backing.ts) (`RowBacking`/`RowRead`/`Teller`, the branded `RowNumber`, the notice flags), [backed.ts](seam/backed.ts) (`BackedSource`, behind `backed(backing, { runtime? })`: a source whose rows live in a backing — every read one backing call and a new frozen value, no memo; bytes kept past a call are copied; one take = one commit via `Runtime.openBatch/closeBatch`, one take at a time on a runtime; every write verb throws; a broken promise, `Teller.abort()`, a backing call that throws or refuses or bytes that are not a value, wherever data meets them (inside a take, as its commit settles, in a read; the error marked so no view takes it for its own throw), a `listen()` that throws or a take's commit that unwinds (data's own commit work only: a backing's fault never unwinds a commit, so a plain source written in the take commits and its sinks are told, while no sink of the source's family is told any of it, and `end()` throws clause 4's AggregateError holding the fault, once; a view that throws is isolated, SCHEDULE clause 4, and breaks nothing) breaks the source (the last recorded as the runtime drops the commit, through `closeBatch`'s on-drop callback, so an attach deferred into the take is refused too), and every later read, take, view and sink on it throws (a mirror moved to it, or to a view of it, too); a view made before is told nothing more, and outside an open batch a read served from its own state gives its last state, while a read of its rows or keys, and every read inside a batch or take on its runtime, throws, naming the fault (BACKING.md section 4)); step 2: rows keyed by row number inside, a key cache by number, a key read only for a row a take makes a delta for — at the take's end, before the commit — or a read needs; step 3: it listens exactly while it has a child, an effect or a path reader, to the union of its field aggregates' fields or the whole row, telling the backing at once; a take that began while nothing listened is lean (checked, then skipped, its read-again items unread; the key cache dropped at its end, and whenever listening turns on); read-again items may come in any take, beside notices for other rows, a row told one way or the other; every key the backing gives must be text, and a key at two row numbers in one take breaks the source (B6); while the fields are a list a change record's rows are cut (`decodeFields` in value.ts: an object row's own fields, in byte order; any other row whole); `countMade` in value.ts is the checks' hook that counts rows made). [numbered.test.ts](seam/numbered.test.ts): step 2 by hand. |
| [contract/](contract) | [SCHEDULE.md](contract/SCHEDULE.md) (the law), [delta.ts](contract/delta.ts) (the verb algebra), [index.ts](contract/index.ts) (`SCHEDULE_VERSION`, `SCHEMA_VERSION`, `RESERVED`, `WireRecord`/`WireBatch`/`ChangeRecordV2`). data 5: [build-id.mjs](contract/build-id.mjs) computes `BUILD_ID` (`sha256:` and the hex SHA-256 of every file of `api/index.ts`'s run-time import cone, each as its path, its length and its text, CRLF read as LF, in path order, the holder left out) and writes it into [build.ts](contract/build.ts) (GENERATED, committed; never edit it by hand). |
| [conformance/](conformance) | [schedule.test.ts](conformance/schedule.test.ts) — the executable contract (one+ test per clause; fero rides this file CROSS-REPO, so keep its import cone repo-internal and CWD-independent). Plus legality/replay harness + conformance/differential suites. data 5's backing: [backing-ref.ts](conformance/backing-ref.ts) (the reference backing: B1–B7, seeded numbering, a test-side open window, options `nodeBuffers`, `reuse`, `tell` (`'number'`: each take's rows told in their numbers' order), `lean` (`'told' | 'unnamed' | 'silent'`: how a take made while nothing listens is told) `overflow` (every n-th take with rows tells some rows as read-again items beside notices for the others) and `notices` (`'row'`, the default: one notice a row a take, its records folded, as fero's kernel tells a take since its SURFACE 5.15; `'record'`: one a record, as it told one before); it reads again after any moment of not listening; it counts each take's changing records by key (`changing`); its header names where it differs from fero's kernel), `golden/value/` (fero's value files, COPIED from fero at a fixed commit — see its README), [value.test.ts](conformance/value.test.ts) (C1), [backed.test.ts](conformance/backed.test.ts) (C2: backed vs plain over seeded takes in three run shapes, again with overflow on, each run told one notice a row and told a notice a record; only BACKING.md's two differences pass, plus the exact check of each backed batch against the reads around its take; the plain side's batches pass legality too), [backed-schedule.test.ts](conformance/backed-schedule.test.ts) (C3: SCHEDULE clauses 1 to 8 over a backed source, one test or more each — clause 4: a filter that throws on a row leaves it out and the take commits, a sort that throws is stopped and the source stays usable; clause 6: a take carries the runtime's default origin; 9 and 10 are about data's own writes, 11 is C1's and C2's), [numbering.test.ts](conformance/numbering.test.ts) (C4: two numberings, the second telling its takes in number order, byte-equal in every output exactly — read after each take, inside an open batch and from inside each take — and against a plain source as sets; one seed in four with overflow on; about 14 s), [public-types.test.ts](conformance/public-types.test.ts) (C5: walks the shipped types with the TypeScript compiler — `RowNumber` only in the three backing interfaces, which only `backed()`'s parameter uses), [listening.test.ts](conformance/listening.test.ts) (C6: every listen() call counted through each way a listener comes and goes, the DOM's bindings, `connectRecords`, `tap` and a scope of nodes only among them; a seeded run of two numberings and a plain source with listeners coming and going between and inside takes, two of a kind now and then, under each lean mode and with overflow; rows counted through `countMade`; section 11's one-row, one-call read by key; in the runs that do not overflow, views made inside takes, from inside a take and from its commit hook), [born.test.ts](conformance/born.test.ts) (views made at random points inside batches, nested ones and ones queued up to three deep, over reactive views (reactive arguments that are views of reactive views among them, and a between's bounds from a to() of one), set operators over two views, array moves and moving mirrors (to a view made in the batch too, and to a mirror or a tap of one), mirrors over mirrors, and disposes that keep the views below (each cut off checked against the state its last batch told, `conform()`'s check, and then unchanged; an except or an intersect whose other operand went stays live, checked against its twin over the rows that operand held; the disposed view itself read after later batches and, now and then, inside a batch, and given a sink, for every kind whose rows are its parents', each met in the 40 seeds), each checked by `conform()` from its first state and against the same chain made after the batch on a twin runtime; limit, reverse and length(fn) by output only; about 2 s), [paths.test.ts](conformance/paths.test.ts) (data 5, D1: path readers through the index against a copy of the old walk, each reader its own effect walking every row; two worlds, the same seeded steps, one log each of every delivery (the record, a kernel reader's delta and key, the version then), every other subscriber's call and every error, equal after every step; plain, array-born and backed sources (places given again, takes told in number order on even seeds), batches, origins, the lane with versions, readers on keys with no row, added inside a batch, a take and a delivery, disposed inside a delivery (themselves, one told before, one told after), readers that throw, sinks disposed by a reader, a mirror moved, a source disposed, the backed source broken; and the filter grown and made again over 3,000 keys; since D1's review, cases of their own: a source disposed by its own reader, a backed source broken mid-phase, the early pass, a slot left filed, a fault in a row no reader holds, `numOf` at a path attach, and readers of up to 100 keys in one batch told in attach order; about 0.7 s), [rowof.test.ts](conformance/rowof.test.ts) (rowOf against `get(k)[value]`, seeded, over plain sources and a backed source and every collection view, reactive ones and a filter with a dependency among them: after writes, batches and takes, inside an open batch, a take, an effect and a commit hook, views made in batches and takes, mirrors moved, views disposed, the source broken; no handle made, no backing call but reads, no order made real; about 1 s), `value-kit.ts` (seeded `Rand`, `sameValue`, `deeplyFrozen`). data 5, fero's slice 4 part 1: [versions.test.ts](conformance/versions.test.ts) (`versionAt` through every view kind against a model, seeded, unions and a moving mirror among them; a remove's version kept only for its commit), [notices.test.ts](conformance/notices.test.ts) (C7, fero's SURFACE 5.15: two reference backings, one told one notice a row and one a notice a record, the same writes, listeners and takes, every listener's output equal exactly after every take; about 0.5 s), data 5, fero's slice 4 part 2: [bytes.test.ts](conformance/bytes.test.ts) (`bytesPerRow` against the heap V8 measures, `gc()` with no node flag, heapUsed plus arrayBuffers with the source and without; within 25 % in every case: six shapes at 10^4 and 10^5 rows, the store's kinds, writes, removes, undefined rows among removes, two sources that grow and shrink and one removed to a quarter of its Map; empty, refused, disposed, inside a batch; five plants each turn it red; about 13 s) and [bytes-kit.ts](conformance/bytes-kit.ts) (its shapes and its lane-written source, shared with perf/bytes.bench.ts), [build-id.test.ts](conformance/build-id.test.ts) (the id is fresh, moves with each file of the cone, and the cone is exactly the modules Node loads for the main entry), [side-effects.test.ts](conformance/side-effects.test.ts) (package.json `sideEffects` lists every module an entry imports bare, as source and as built). |
| [compat/](compat) | `V2RecordSink`/`connectRecords`/`materialize` — the v2-record profile (PERMANENT, not a shim; fero's `records()` shape). |
| [render/](render) [jsx/](jsx) [devtools/](devtools) | DOM render layer (el/text/list/bind/component + HTML/SVG builders + mock-dom tests), classic `h` + automatic runtime JSX, devtools + overlay panel. |
| [types/](types) | The FOUR type-gate programs (`npm run typecheck`): `tsconfig.json` (surface.ts + check.ts + check.negative.ts; surface.ts takes the kernel's `Runtime` class by type, so kernel/ and contract/ type-check there too), `tsconfig.jsx.json` (classic JSX), `tsconfig.auto.json` (automatic, `jsxImportSource: "data"`), `tsconfig.public.json` (**the SHIPPED types** — [public.d.ts](types/public.d.ts) for `exports["."]`, `jsx-runtime.d.ts` for `./jsx-runtime` + `./jsx-dev-runtime`, `devtools.d.ts` for `./devtools` — checked via the `check.public.*` fixtures (check.public.ts; check.public.tsx under `jsxImportSource: "data"`; check.public.classic.tsx under the classic `h` pragmas; check.public.devtools.ts; check.public.lockstep.ts) with positives + biting `@ts-expect-error` negatives, every bare specifier resolved through `paths`). |
| [perf/](perf) | The six gates `npm run perf` runs (see below) + `commit.bench.ts` (informational absolute tracker) + `backing.bench.ts` (data 5's recorded numbers, informational; `npm run bench:backing`) + `bytes.bench.ts` (data 5, `data-store.9`: one `bytesPerRow` call at 10^3, 10^5 and 10^6 rows of each shape, and with `-- --base <dir>` the writes the store's counters touch, base against tip; `npm run bench:bytes`, each with its line, exit 1 on a miss; not a gate). |
| [build.mjs](build.mjs) → `dist/` | The npm build (`npm run build`): walks the `exports` entries (`api/index.ts`, `api/jsx-runtime.ts`, `devtools/entry.ts`) and type-strips their import cones FILE-FOR-FILE with Node's `stripTypeScriptTypes` (`.ts` specifiers → `.js`, one module per source file, nothing bundled), then gates: `node --check` on every module, no `.ts`/`node:` specifier survives, no runtime dependencies, a consumer smoke in a fresh Node process (data 5: it first refuses to build while contract/build.ts holds a stale `BUILD_ID`, and the smoke checks the built entry exports it). `dist/` is GENERATED and gitignored (so are `*.tgz`) — never edit it, never import it from repo code. The shipped types are NOT emitted from it (see the contract discipline). |
| [examples/](examples) | `first-app/`: a small browser app that uses data 5 as a user would, installed from npm (or from a packed tarball before a publish), the name `data` mapped by an importmap, no bundler; `npm run check` there ends `ok first-app`, `npm start` serves it; its `live.html` maps `data` to `site/lib` instead, so it runs from the repo with no install (its live link serves this branch through raw.githack.com). Not in the tarball, not run by `npm test`; run its check by hand after a change to the surface it uses. |
| [site/](site) | The landing page (https://pemrouz.github.io/data/): `page.html` + `sections/<name>.{html,css,js}` assembled by `site/build.mjs` (not the root build.mjs); `site/strip.mjs` type-strips the api cone + the conformance suite into `lib/` and extracts the law into `gen/` (gitignored by design, built in CI by [.github/workflows/pages.yml](.github/workflows/pages.yml) on every push — INTERIM since 2026-09-21: TRACKED while the repo's Actions are locked, so regenerate before committing; see .gitignore). [site/REAL.md](site/REAL.md) is the honesty rule (every printed digit `data-attested`), `tools/audit.mjs` its gate; `sections/<name>.md` hold each section's notes and measurements. |

## Commands

| Command | What it does |
|---|---|
| `npm test` | The whole suite (330+ tests) via `node --experimental-strip-types --test` over `api kernel ops seam conformance render jsx devtools`. The suite needs no build — it runs the `.ts` directly (the only build in the repo, `npm run build`, is for npm). |
| `npm run typecheck` | The four type programs (all `noCheck:false`). The pre-commit hook runs this too when TS/tsconfig/package.json is staged. |
| `npm run perf` | m1 (single-tick: chain/bare ratio ≤ 3 + absolute ceilings), m2 (brush/batch flagship shapes, absolute ceilings), m3 (hot-lane replication: the best round's frame-16 ≤ 2.5 µs/rec, plain and with versions (data 5's fourth lane), + CROSS-LANE state equality and the last version each live row was given), m4 (allocation + sink-cost budgets, B1–B5), m5 (dispose: a scope's end of 1,000 sorts or betweens of 1,000 rows with a view below each and of 10^4 unions with a live source, an owner's dispose of a filter with 10^4 mixed views below it; the copies a cut-off view keeps counted exactly, each made once, plus absolute ceilings), m6 (data 5, D1: path subscriptions on K of 100,000 rows, K = 0 to 100,000, a write's ns; K = 10,000 over K = 0 at most 1.3, the median of 9 runs, each sample after a full GC (`M6_SETTLED=1` adds a reading with a 200 ms pause after each GC, not judged); each write to a row with a reader tells it once, no other; and a count line: at 100,000 readers never told, the index's Map lookups plus readers visited at most 1/16 a write). m3's fifth lane is frame-16 at 10^6 keys, its ceiling 2 times the worst of three best rounds before D1. All SELF-CONTAINED and machine-calibrated (the v2-relative referents were retired at the promotion; the final A/B numbers are recorded in each gate's header + STATUS.md). Don't widen a ceiling to make a failing gate pass — investigate. |
| `npm run test:all` | All three above. |
| `npm run bench:commit` | Informational commit-machinery absolute costs. |
| `npm run bench:backing` | data 5, informational (BACKING.md section 11, "recorded, not judged"; never fails on a number): a backed source over the reference backing at 10^3, 10^5 and 10^6 rows of fero's probe shape, each size in a fresh process (about 3 minutes): reads by key and by row number against a plain get, a changed row made whole and with one field, a take of 1,000 notices with `sum` listening, the freeze's share of a read, both `reduce` forms, and `[value]`/`each()` of a filter view (the text-key sort). Run it under the box's perf lock; its numbers go into STATUS.md with the box and the commit. |
| `npm run bench:bytes` | data 5, `data-store.9` (STATUS, "fero's slice 4, part 2: a store's bytes a row"): the cost line, one `bytesPerRow()` call at 10^3, 10^5 and 10^6 rows of each of the six shapes, each in a fresh process (five calls, then the median of 21; on the small row at most 2 ms at each size and at 10^6 at most 10 times 10^3); with `-- --base <dir>` (a checkout of the commit before the step) the write line instead, 100,000 inserts of new keys and 100,000 removes through `lane()`, base and tip taking turns, 21 pairs, tip over base at most 1.05. Prints each line met or not and exits 1 on a miss; not one of `npm run perf`'s gates. Run it under the box's perf lock; this box's readings vary run to run (STATUS). |
| `npm run build` | `node build.mjs` → `dist/` (see Layout). The only build in the repo; only npm consumes it. |
| `node contract/build-id.mjs` | data 5: writes `BUILD_ID` into contract/build.ts. Run it after ANY change to a file of the main entry's run-time cone (a comment's too) and commit build.ts with that change: `npm test` (conformance/build-id.test.ts) fails while the id is stale, and `npm run build` refuses to build. `--check` only checks (exit 1 if stale, else `ok build id <id>`). |
| `npm run pack:check` | Build, then `npm pack --dry-run` — the tarball's file list (exactly `files` — `dist`, the three `types/*.d.ts`, `contract/SCHEDULE.md`, README, LICENSE — plus the package.json npm always adds: 48 files, 41 of them `dist` modules, the backed source's `seam/backed.js`, `seam/backing.js`, `seam/value.js` and `kernel/textkeys.js`, the commit object's `seam/commit.js`, the build id's `contract/build.js`, the path index's `kernel/paths.js` and the store's bytes' `kernel/bytes.js` among them; checked at 5.0.0-pre.0, data-store.9). Run it before a release. |
| `npm publish` | The release step — the USER runs it, never a session. `prepublishOnly` = build + test + typecheck (a red gate aborts the publish). Bump `version` first. A pre-release goes out with `--tag next` (npm 10's `--dry-run` notice prints the command line's tag, not `publishConfig`'s, so name it). |
| `node site/strip.mjs && node site/build.mjs` | Builds the landing page's engine (`site/lib`, `site/gen`) and `site/index.html`; `node site/tools/serve.mjs site 4176` serves it, and `node site/tools/audit.mjs http://localhost:4176/ --proofs 30` is the honesty gate (must report 0 problems). Re-run strip after any engine source change. |

## The contract discipline (the most important convention here)

- **A change to any numbered SCHEDULE clause bumps `SCHEDULE_VERSION`** in
  [contract/index.ts](contract/index.ts) AND the SCHEDULE.md header AND the
  suite assert in schedule.test.ts — one commit, all three. The suite runs in
  BOTH repos, so a behavioral edit that forgets the bump fails everywhere.
- Keep the SHIPPED types in lockstep with the runtime. They are CURATED, not
  emitted — three files, one per export subpath:
  [types/public.d.ts](types/public.d.ts) for `"."` (mirrors `api/index.ts`),
  `types/jsx-runtime.d.ts` for `./jsx-runtime` + `./jsx-dev-runtime` (mirrors
  `api/jsx-runtime.ts`), `types/devtools.d.ts` for `./devtools` (mirrors
  `devtools/entry.ts`); all three are gated by `tsconfig.public.json` (the
  `check.public.*` fixtures — .ts, .tsx, .classic.tsx, .devtools.ts, .lockstep.ts — resolve
  every bare specifier through `paths`; positives + biting negatives), and
  the gate stays FOUR programs. Every new public verb goes into public.d.ts +
  its twin surface in [types/surface.ts](types/surface.ts) + a fixture in
  check.public.ts; a new export of a subpath entry goes into that subpath's
  `.d.ts` + a fixture in its check.public.* file (check.public.tsx for the
  automatic JSX runtime, check.public.classic.tsx for the classic `h`,
  check.public.devtools.ts for devtools); every RESERVED
  addition goes into BOTH
  `Reserved` unions. (The re-evaluation found the W-waves shipped
  runtime-only; don't repeat that.)
- Source-only verbs (`ingest`, `promote`) live on the `Writes<T>` interface,
  never `ReadCore` — a verb the runtime throws on for operator views must not
  type-check there.

## The fero coupling (keep it tight)

- fero's substrate (`../fero-v2/api/substrate.ts`) imports ONE entry:
  `../../data/api/index.ts`, using `$`, `value`, `node`, `lane`, `ingest`,
  `DataNode`, `exportContract`. Renaming/moving any of these is a fero-breaking
  change — update fero in the same session and run its suite.
- fero's `npm test` chains `test:contract` →
  `../data/conformance/schedule.test.ts`. Keep that path valid.
- The `lane()` record shape (`HOT` tags ≅ fero kernel REC: `{type:0|1|2,
  key: [rowKey, ...fieldPath], value, at?}`) and the v2-record profile are
  wire-stability surfaces. data 5's versions ride BESIDE the records
  (`apply(records, versions)`), never inside one — keep it that way.
- The shape of data's errors is read by fero's fault printer (its
  `sayFault`/`stopsAView`): a view's error names its operator and carries
  the throw as `cause`; the flush throws one AggregateError of them; the
  cascade cap's error is thrown ALONE, its message starting `data:
  re-entrant write cascade exceeded <n> commits`, the flush's earlier
  errors as its `cause`, with the errors of the attaches the cap runs as
  it fires. A backed source's fault met in a commit is one
  of the flush's errors, once (the message counts `backed source(s)
  broke`); `batch(fn)` whose fn and close both throw gives one
  AggregateError of the two, fn's first, each whole (a cap's error stays
  whole inside it). Changing any of these breaks fero's main.
- After ANY seam/kernel/api change: `cd ../fero-v2 && npm test` (299+ tests
  + the contract ride). fero's perf pins (`npm run perf` there) guard the seam
  budgets from the consumer side.

## Gotchas that survived into v4 (learned the hard way; all pinned by tests)

- **Mid-batch attach defers** (clause 7, VERSION 4): a `sink()`/`connect()`
  inside an open `batch()` runs its WHOLE attach at the batch's commit via
  `attachSettled` — init reflects the settled state, delivery starts next
  commit. Every public snapshot-then-connect site must go through
  `attachSettled` (api sink/connect, connectPath, connectRecords, wireSink).
  `SourceBacking.subscribe` stays synchronous BY CONTRACT (mount requires it).
- **wireSink emits in application order** (removes → survivor moves → adds at
  ascending final indices → updates): a WireBatch replays sequentially, so
  first-touch rows order desyncs replicas on compound array-born batches.
  `keyDomain` = emitted KEY IDENTITY (root mint mode; bucket views re-key to
  'string'), not orderedness.
- **A throwing operator never wedges the runtime** (clause 4, VERSION 5;
  its cut-off, VERSION 6):
  `commitOnce` isolates each node's settle like an effect. filter/map leave
  the row their function throws on out (`FilterNode.keep()`; MapNode keeps
  membership — removing a left-out row is a no-op, updating one is an add)
  and the runtime names it once per view per commit (`rowThrew`); any other
  operator that throws mid-settle is disposed (`stopView`), and every view
  whose rows come from it is cut off as for any dispose (kernel row: held,
  its last state kept; the stop message says so after its dash, and its
  start, which fero matches, stays). A commit always
  empties its scratch (`dropCommit()` on an internal unwind): pre-fix the stale
  agenda made every later commit, on ANY source, rethrow. The cycle cap
  fires only between commits: it drops the queue, runs (each isolated,
  against the settled state) the attaches the batches that ran asked for,
  and drops the queue again (a write an attach asked for is the
  cascade's), and keeps the errors the flush collected before it: its
  error is thrown alone (fero's `sayFault` looks for it so), the earlier
  errors and the attaches' as its `cause` (one AggregateError). A queued
  write that throws is kept like a commit's throw and the queue drains
  on. A backed source's fault met inside a view's function is NOT the
  view's throw, and never unwinds the commit:
  `rowThrew` and the per-node catch name the `backingFault()` once (not
  as a throw on a row); a view of another source that met it leaves the
  row out or is stopped, a view of the broken source is left as it is
  (`spoiledBy`: its reads throw), no effect of the source's family runs in
  that commit, and the rest completes. A view whose function
  throws while SEEDING fails at the call and `operatorCall` disposes what it
  built (`makeAll`) — DataNode attaches to its parents before the
  subclass seeds.
- **A disposed view keeps its last state, copied once** (clauses 2b, 4
  and 7, VERSION 6): a view whose rows are its parents' copies them at
  its dispose or its cut (`keepRows`) while a parent can still change
  them, never twice (`dispose` skips the copy for a view cut off
  before); a scope's end copies too, so disposing thousands of them costs
  the copies — m5 counts each copy and times four big disposes. A view
  disposed from a view's function mid-commit: `cutOne` keeps it off the
  agenda if it has not settled; if it has, `gaveHere` and the undo over
  a copy keep the views below it at the last commit. Over a backed
  source no copy: the reads throw (`readable()`), and an except or
  intersect is cut off with any operand.
- **A mirror's move inside a flush is a queued write** (clause 5, VERSION
  6; data 4's own fault): `mirror.set()` while a flush runs
  (`!canWriteNow()`) queues itself whole, its checks too (`queueWrite`),
  so the mirror moves in the commit that writes its control source,
  after the writes queued before it; until then it reads its old rows,
  and a refusal joins the flush's errors. Moving at once let a write
  queued before the move reach the mirror under its new parent.
- **Reject delivery survives a throwing effect sink** (`finishIngest`):
  ingest/lane deliver `onReject` even when the flush throws clause-4's
  AggregateError; without onReject both classes merge into ONE AggregateError.
- **Clause-10 edges**: `pathCopy` vivifies ANY non-object intermediate to a
  clean `{}` (a string intermediate must not leak index chars); `pathDelete`'s
  array refusal outranks the undefined-leaf no-op; the four same-batch
  field-write+delete merges in `recordUpdate` are pinned by conformance.
- The `Symbol.for('data.v4.node')`/`('data.v4.value')` registry keys are the
  handle identity — version-branded on purpose; do not rename casually.
- **A numbered node's keys never leave data** (data 5): over a backed
  source, a node's keys are row numbers, which differ per server. Every
  new subscription goes through `outward()` (gated on `noArrival`, not
  `domain`) and every new read through the helpers in kernel/textkeys.ts,
  which check `readable()` first; a user fn that takes a key is wrapped
  with `textKeyed`; wherever data 4 uses arrival order, or gives no order
  at all (`each()`, `[value]`'s keys, `to()`, `group`'s buckets, the rows
  of a commit), a node with `noArrival` uses its keys' order as text
  (UTF-16 code units); a DOM list over an unordered such view is refused.
  C4 catches a miss.
- **A path reader is told where an effect of its source is** (data 5,
  D1): in the effect phase, in attach order among the source's effects,
  by one stamp counter. A new subscriber kind that must keep that order
  takes `nextStamp()` as it attaches (DataNode.connect does), and a
  backed source must count it as a listener (`relisten`). The index
  decides who is told only through its Map: the bit filter in front of
  it may say "maybe", never "no" for a key filed. paths.test.ts catches a
  miss. A reactive argument given as a child handle is such a reader
  (D1's review: as an effect on the whole source, each commit queued one
  param write a view, so 1,000 of them tripped the cascade cap with no
  cycle); arguments that all move in one commit still queue one write
  each, which the cap counts twice (the queued write and its commit: 500
  pass, 501 throw; a limit that stays, STATUS).
- Operator dedup is per-registry `dedupKey` (reactive args key by bound-node
  identity); disposed and cut-off (`held`) nodes are lazily evicted from
  the dedup cache (the dispose-then-rerequest footgun).

## Working conventions (please follow)

- **Keep docs in sync with code** — this file, SCHEDULE.md (+ the version
  discipline above), STATUS.md's ledger/log, README.md.
- **Commit granularly with detailed messages** (Conventional-Commits-ish:
  `fix(kernel): …`, `feat(seam): …`, `docs: …`); one logical change per
  commit; explain WHY in the body.
- **Present every change in chat before committing** (what/why/test results/
  perf results), then commit and keep moving.
- **Run `npm test` on every change; extend the suite when behavior changes.**
  A bug fix ships with the regression test that catches it (verify the test
  fails on the pre-fix code).
- **Run `npm run perf` for behavior/hot-path changes.** Ceilings are guard
  rails calibrated to the dev machine (WSL2 — wall-clock variance is real and
  documented in each gate); investigate regressions, don't widen.
- **Never push / open PRs without the user's explicit instruction.**
