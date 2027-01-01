# data

A reactive data engine. `$(value)` wraps an object or array into a live
source; chainable operators (`filter`, `between`, `gt`/`lt`/`gte`/`lte`,
`az`/`za`/`top`/`limit`/`reverse`, `length`, `sum`/`avg`/`max`/`min`,
`median`/`percentile`/`quantile`, `some`/`every`, `intersect`/`union`/
`except`, `group`/`distinct`, `map`/`to`/`reduce`, `keys`/`values`)
derive incrementally-maintained views; every source and view is a *lens*,
an address you step down (`orders.o1.qty`) to read, write and listen at;
subscriptions deliver consolidated per-commit deltas (native `sink()`
batches by reference; `connect()` calls a function, fills a list of
v2-profile records or keeps a property up to date; wire batches via
`wireSink()`); a render layer binds views to the DOM (builders or JSX). Work is proportional to the change, not the
data.

**Live:** https://pemrouz.github.io/data/ — the landing page runs this very
engine in the browser (its source is [site/](site)).

## Install

```sh
npm i data
```

```js
import { $, batch, render, el, list } from 'data'
```

ESM only (no `require` entry). Node ≥ 20 imports it as is (no flags — the
package ships JavaScript); a browser takes it through a bundler, or an
importmap that points `data` at the package's `dist/api/index.js`. JSX:
`"jsxImportSource": "data"` resolves the automatic runtime (`data/jsx-runtime`,
`data/jsx-dev-runtime`); the classic `h`/`Fragment`/`For`/`ErrorBoundary` come
off the main entry, typed per tag as well (`"jsx": "react"`, `"jsxFactory": "h"`,
`"jsxFragmentFactory": "Fragment"`). TypeScript resolves the subpaths' types under
`moduleResolution` `node16`/`nodenext`/`bundler` (the legacy `node10` sees
only `data`).
`data/devtools` is the inspector — importing it attaches `$.inspect`/`$.graph`/
`$.trace`/… and, in a browser, mounts the overlay panel (`?nopanel` keeps the
console helpers only); `inspect`/`graph`/`trace`/`profile`/`cascades`/
`mountPanel` are its named exports; `runtime().seq` / `.onCommit(hook)` / `.graph()`
are the observability primitives the shipped `Runtime` type carries.

The tarball is `dist/` — the sources type-stripped FILE-FOR-FILE by
[build.mjs](build.mjs) (Node's `stripTypeScriptTypes`: one module per source
file, `.ts` specifiers rewritten to `.js`, nothing bundled, so a stack trace
names the file you would open) — plus the curated types
([types/public.d.ts](types/public.d.ts) for `data`, `types/jsx-runtime.d.ts`
for `data/jsx-runtime` + `data/jsx-dev-runtime`, `types/devtools.d.ts` for
`data/devtools`: written by hand and gated by `npm run typecheck`, not emitted) and
[contract/SCHEDULE.md](contract/SCHEDULE.md). Zero runtime dependencies.
Inside the repo nothing goes through `dist/`: fero imports
`../../data/api/index.ts` by relative path and Node runs the `.ts` under
`--experimental-strip-types`.

## The contract

Everything runs under an **executable timing contract** —
[contract/SCHEDULE.md](contract/SCHEDULE.md) (`SCHEDULE_VERSION 6`): batch
commit semantics, read-your-writes, effect and operator isolation, origin-token echo
suppression, snapshot-then-deltas subscriptions, emission legality, the
deep-path law, and the value-domain portability table, each pinned by
[conformance/schedule.test.ts](conformance/schedule.test.ts).

The delta protocol is deliberately CLOSED
([contract/delta.ts](contract/delta.ts)): three row verbs (`add`/`update`/
`remove`, update first-class with `prev` and a path), a separate order
channel (`orderInsert`/`orderRemove`/`orderMove`), one scalar shape, one
consolidated batch envelope. Every operator consumes and emits exactly this.

## data 5 (a pre-release)

data 5 (`5.0.0-pre.0`, on the `data-5` branch) adds what fero v5's servers
need. data 5 carries data 4's later work, merged, so a data 4 program
from npm runs as before except where that work changed it (STATUS.md's
log, 2026-10-05 to 10-29): a view whose function throws leaves the row
out or is stopped, and the commit completes (`SCHEDULE_VERSION` 5,
clause 4); `distinct()` buckets an object by its structure, not as one
`[object Object]`; `reduce(add, remove, init)` clones an object `init`,
so the caller's object is not filled; and the 3-argument `reduce` sends
a change when a Map, Set or Date accumulator changes. Where a flush
meets errors, it now keeps them all: the cascade cap's error, still
thrown alone, carries the errors before it as its `cause` (its message
names commits and queued writes, counted together), a queued write
that throws no longer leaves the writes after it waiting, a write
queued by an attach that runs at the end of a flush runs in that flush,
and when the cap fires, the attaches that a queued batch asked for just
before it run first. A view whose rows come from a disposed view or
source (disposed by hand, by its scope's end, or stopped by clause 4),
through views too, is cut off: it keeps its last state, is told nothing
more, and its functions are not called again. A union is cut off when
any of its operands is; an intersect or an except only when its first
is, its other operands read at their last state, as a dependency is
(over a backed source, when any operand is). A mirror is not cut off: it
can be moved. A scope's end cuts off the views below each view it
disposes at that dispose, so a cleanup that writes before their own
dispose reaches none of them. The disposed view, with the views below
it, reads its last state whatever is written after, inside a batch too,
and a sink attached to one gets that state first: in data 4 a disposed
order, between, tap, values or set operator read its live parents, and
a view was recomputed in a batch. Such a view copies its rows as it is
disposed, or cut off, while a parent can still change them, so
disposing many of them costs more than in data 4 (STATUS.md has the
numbers; `npm run perf` watches them). Over a backed source a disposed
or cut view's rows and keys throw when read, and an attach on one
throws. A cut-off view gives no signal: its sinks go quiet, and nothing
on the lens says so. These change clauses 2b, 4 and 7:
`SCHEDULE_VERSION` 6 (STATUS.md, "data 4's faults left open, fixed",
"The review of data 4's faults left open, fixed" and its recheck). A
mirror over a mirror turns ordered or unordered with it, and a row or a
field keyed `__proto__` is an own field of every object data builds.
`mirror.set()` called while a flush runs (from an effect) is a queued
write, as clause 5 now says (`SCHEDULE_VERSION` 6): the mirror moves in
its own commit, after the writes queued before it, and reads its old
rows until then (data 4 moved it at once, so a write queued before the
move reached it under its new parent).
A batch with no write whose attach fails throws an AggregateError (`data:
1 attach(es) failed when the batch closed`), not the attach's own error;
and when `batch(fn)`'s function throws and closing the batch throws too,
both come in one AggregateError, the function's first (STATUS.md, "The
review of the merge, fixed", and the round after it). Apart from the
cut-off and the queued move above (`SCHEDULE_VERSION` 6), data 5's own
work changed no clause.
On npm, `latest` stays on data 4. A pre-release goes out under the tag
`next` (package.json's `publishConfig` holds it), so once it is published
it is installed by that tag or by its exact version: `npm i data@next`, or
`npm i data@5.0.0-pre.0`. [examples/first-app](https://github.com/pemrouz/data/tree/data-5/examples/first-app) is a
small browser app to try it with, and its README says how to run it
before the publish, from a packed tarball.

**Every source and view is a lens** (a breaking change from data 4).
`$()`, `backed()`, `handleFor()` and every operator give a lens: an
address. A property read gives a new lens one key down, and holds
nothing for it, so `orders.o1.qty` and `orders.at('o1', 'qty')` are the
same place, and a reader of many keys keeps nothing. A name is a key
until it is called: a call takes the last name as the verb, on the lens
above it (`orders.o1.qty.set(9)`; a field named like a verb is reached
with `at()`).

```js
import { $ } from 'data'

const orders = $({ o1: { qty: 1 } })
orders.o1.qty.get()                         // 1: the value there now ([value] reads it too)
orders.o1.qty.set(2)                        // a write at a path: set(v), remove(), raf()
orders.at('o2').set({ qty: 5 })             // any key, a name or not, through at()
orders.at('o2').remove()
orders.insert({ qty: 3 })                   // insert, patch, ingest, promote: on a source's root
const big = orders.filter(o => o.qty > 1)   // operators on a root lens give the view's root lens
const link = orders.o1.connect((row, c) => {}) // now, then in each commit that changes it
link.disconnect()                           // or { signal }, or the end of its scope
```

What went, and what does its job: `get(k)` is `at(k)`; `set(k, v)` and
`update(v)` are `set(v)` at the path; `sink(fn)` is `connect(fn)`;
`connect(anchor, fn)` is `connect(records)` or `connect(fn)` and its
`c.recs()`; `tap(fn)` is `connect(fn)` (and the operator is gone).
`connect(records)`, `connect(obj, prop)` and `sink(obj)` stay, and every
`connect` gives a link `{ value, disconnect }`. `for await (const [v, c]
of lens.connect())` reads the newest value a turn. Assignment and
`delete` on a lens throw, naming the write. A root lens keeps `[value]`,
`snapshot()`, `each(fn)`, `rowCount()`, `first()`, `last()`, `mirror()`
(and a mirror's `set(view)`) and `dispose()`; `'k' in d` is false and
`Object.keys(d)` is empty. `rowOf`, `versionOf` and `bytesPerRow` take a
root lens. [STATUS.md](STATUS.md) has the design ("the lens, decided
before the code") and the owner's picks.

**A source on a runtime of its own.** `$(value, { runtime, name })` makes a
plain source that commits on the `Runtime` you pass (the module's own when
you leave it out), with that name in the graph. So one process can hold
several servers, each on its runtime. A view over sources on two runtimes
throws when it is made. `batch()` and `runtime()` stay on the module's
runtime.

**Row versions.** A replica often needs to know which write a row came
from. The lane takes one version per record as an optional second
argument: `apply(records, versions)`, where `versions[i]` (a number)
belongs to `records[i]`. data keeps it for the row the record touches, even
when the record changes nothing, and `versionOf(source, key)` reads it
back. The record keeps its form (`{ type, key, value, at? }`), the version
is never a field of the row, and a whole-row remove drops it with the row.
Without the second argument the lane works exactly as in data 4.

```js
import { $, lane, HOT, versionOf, rowOf } from 'data'

const rows = $({})
const apply = lane(rows)
apply([{ type: HOT.insert, key: ['a'], value: { n: 1 } }], [41])
versionOf(rows, 'a')                        // 41
apply([{ type: HOT.update, key: ['a', 'n'], value: 1 }], [42]) // changes nothing …
versionOf(rows, 'a')                        // 42 — … but the version still moves
rowOf(rows, 'a')                            // { n: 1 }, the stored row, making no lens
```

`rowOf(target, key)` reads one row as `target.at(key).get()` does, but
makes no lens, so a reader of many keys (a client reading its rows on
every delta) pays for nothing but the read. It takes a source's root
lens, any collection view's, or a raw node, and a key as the source keys
its rows (on a `$({})` source, text: a delta's key may need
`String(key)`).

**A store's bytes a row.** `bytesPerRow(source)` says how many bytes a
plain source keeps a row, so an app can judge how much memory more rows
will take before it asks for them: each live row as it is held (its
texts, numbers, objects, arrays and bytes, the parts nested in them), its
key and the store's own tables, divided by the live rows. A store of
1,024 rows or fewer is walked whole; past that a call reads 256 rows,
drawn evenly through the store, and walks at most 131,072 values, so a
call stays small: a few tenths of a millisecond at a thousand rows, and
0.1 to 1.6 ms at a million by the shape of the rows, the first call 1.2
to 11 ms (measured on one box; STATUS.md has the readings). It gives
`undefined` for a source with no row. A view, a `backed()` source and a
lens at a path are refused: a view keeps no rows of its own, and a backed
source's rows live in its backing.

```js
import { $, lane, HOT, bytesPerRow } from 'data'

const rows = $({})
const apply = lane(rows)
apply(Array.from({ length: 1000 }, (_, i) =>
  ({ type: HOT.insert, key: ['u' + i], value: { name: 'user-' + i, n: i } })))
bytesPerRow(rows)                           // 154: bytes a row, rounded up
bytesPerRow($({}))                          // undefined: no row
```

The sizes are V8's on 64-bit Node, for values made as data's own decoder
makes them. What the count cannot see, each read on 100,000 rows (the
count over the heap measured):

- rows in a run of slots that no draw meets: the draws fall on the same
  slots at every call, and the widest run between two of them is about
  0.76 % of the slots;
- a field that holds a fraction in too few rows to be drawn: V8 then
  keeps that field's integers boxed in every row of the same shape (one
  fractional row, the first: 0.70), rows of that shape made elsewhere
  in the program too;
- texts made at run time that V8 keeps as more than their characters: a
  slice keeps the text it was cut from (20 characters of 2,000: 0.08),
  `padStart` (0.67), a join by `+` (0.71), a slice of a two-byte text
  (0.49);
- texts built by `s += c`, which V8 keeps as a chain of pieces (rows
  decoded by a codec that builds its texts so: 0.72; keys of 24
  characters made so: 0.30);
- a key set of a row's own, such as `{ by: { ['user' + i]: true } }`
  (0.57);
- another engine: under Chrome's pointer compression the count is high.

A sparse array, a value reached twice and an object literal are counted
over, the safe side.

**A backed source** keeps its rows outside JavaScript, in a *backing*: on a
fero server, the kernel's row store. `backed(backing, { runtime, name })`
makes one and gives back a lens that reads and builds views like any
source's. It keeps no rows. Every read asks the backing and makes a
new value from the row's bytes (fero's value form), frozen as it is made,
so two reads of an unchanged row are two objects, equal by version
(`versionOf`), never the same one. Every change comes from a *take* that
the backing tells, one commit a take; every write verb throws.

```js
import { backed, versionOf, rowOf, Runtime } from 'data'

const server = new Runtime()
const orders = backed(shell, { runtime: server, name: 'orders' }) // shell: your RowBacking
const total = orders.sum('price')  // data asks the backing to listen, to the field 'price'
orders.at('o1').get()               // a new frozen row, made from the backing's bytes
versionOf(orders, 'o1')             // the row's version, from the backing
rowOf(orders, 'o1')                 // the same read, making no lens (on any source or view)
```

A runtime may say what a function gets from `connect(fn)` on a whole
collection, where the lens is not what its app should see:
`new Runtime({ linked: (lens, keys) => rowsOf(lens) })` calls `linked` once a
link, and a loop gives the same value. `keys` says what names a row under
the lens: `1`, its key; over rows in groups `'pair'`, its partition's key
and its own, or inside one partition `'part'`, its own. fero's server hands an object of the
rows, as its client does.

Inside, data keys a backed source's rows by the backing's own row numbers.
They never leave data: every key you are given is the row's text key, and
every output with no order of its own (`each()`, the keys of `[value]`, a
commit's rows, `group`'s buckets, `limit` and `reverse`) follows the text
keys' order (UTF-16 code units). Ties in `az`, `za` and `top` break by text
key too.

The backing implements three small interfaces, typed in
[types/public.d.ts](types/public.d.ts):

- `RowBacking`: `bind(teller)`, called once; reads as of the last take,
  `size()`, `find(key, out)`, `read(num, out)`, `numOf(key)`, `keyOf(num)`
  and `pass(out, visit)`; and `listen(on, fields)`, which data calls as its
  listeners come and go, with the fields they read. A backing of rows in
  two levels (below) names a row by its pair: `find(part, key, out)`,
  `numOf(part, key)`, `partOf(num)` beside `keyOf(num)`, and
  `pass(out, visit, part)` for one partition's rows.
- `RowRead`: one row as a read fills it: `num`, `key` (and `part`, in two
  levels), `ver`, and its bytes in `buf` at `[at, at + len)`.
- `Teller`: how the backing tells a take: `begin(bytes)`, one
  `notice(...)` per row the take changed (or one `again(...)` per row to read again),
  then `end()`, or `abort(reason)` when it cannot finish.

[BACKING.md](BACKING.md) is the design: what a backing promises (B1 to B7),
what data does, and the checks that hold it (C1 to C7).

**Rows in two levels.** `$(value, { rows: 'grouped' })` makes a source
whose rows sit at two keys, a partition's and a row's, each any text: a
chat's messages by room, say. `backed(backing, { rows: 'grouped' })` makes
one over a backing that names a row by its pair. The value is
`{ [partition]: { [row]: row } }`; a partition with no row is not there.

```js
import { $, rowOf } from 'data'

const chat = $({
  general: { m1: { by: 'ana', text: 'hi', at: 1 } },
  random: { m2: { by: 'bo', text: 'yo', at: 2 } },
}, { rows: 'grouped' })

chat.at('general', 'm3').set({ by: 'bo', text: 'hello', at: 3 }) // a row
const latest = chat.at('general').za('at', 50) // inside one room
const all = chat.az('at')                      // over every room
latest.get()                    // [{ … 'hello' }, { … 'hi' }]
all.get()                       // 'hi', 'yo', 'hello', in order of at
rowOf(chat, 'general', 'm1')    // { by: 'ana', text: 'hi', at: 1 }
chat.connect((rooms, c) => {
  for (const e of c.diff) console.log(e.op, e.partition, e.key) // each row an add, then 'remove random m2'
})
chat.at('random').remove()      // every row of a room, one commit
```

`d.at(p)` is a partition: it reads its rows (`undefined` when it has
none), writes them (`set(rows)`, `remove()`, `patch(pairs)`, each one
commit), links, and takes every operator, which then sees that
partition's rows only; it is also taken as an operand of `union`,
`intersect` and `except` (a view's partition is not). `d.at(p, r)` is a
row, as at one level. An operator
on the root runs over every row; its view reads `v.at(p)` and
`v.at(p, r)`. A function you give data is handed the row's key, then its
partition (`filter((row, key, partition) => …)`, `each((key, row,
partition) => …)`); every `c.diff` and `c.order` entry carries its
`partition`; `connect(records)` gives v2 records keyed `[p, r, ...path]`,
and `ingest()` and `lane()` take them. Ties in an order, `limit`,
`reverse`, and every output with no order of its own, go by the
partition's text and then the row's. What names one key a row is refused
(`sink(obj)`, `c.recs()`, `wireSink`), naming `connect(records)` and
`c.diff`, and so are `set`, `remove`, `insert` and `patch` at the root.
`bytesPerRow(chat)` counts the source's store with its partition index (a
set of keys a partition): on 100,000 small rows, about 26 B a row more
than at one level in one partition, and about 220 in a partition a row.
A partition's lens is refused there, since its rows share their source's
store.

**One commit object a commit.** `view.connect((value, c) => …)` on a
root lens is called once when it attaches, with the view's rows so far
(`c.first` is true), and then once in each commit that changed the view.
`value` is the lens itself; `c` is one frozen object per view per commit,
the same for every such link on that view (at a path, `value` is the
value there and `c` holds the one row's change, read at the path):

```js
import { $ } from 'data'

const orders = $({ o1: { value: 42 } })
const big = orders.filter(o => o.value > 10)
big.connect((value, c) => {
  for (const e of c.diff) {}  // { op, key, partition, row?, prev?, path?, version }: one entry a changed row
  c.order                     // the order deltas, each with its partition, or undefined when nothing moved
  c.origin                    // the commit's origin (null on the first call)
  c.recs()                    // the wire records, as wireSink gives them, made once for all sinks
  c.text()                    // JSON.stringify(c.recs()), made once too; refuses bytes
})
```

An entry's `version` is the version of its row after the commit, or
undefined when it has none. A remove's is the version the remove named
(undefined if it named none), not the one the row had; a row that left
the view but stays in its source (a filter's remove) carries the version
the source holds for it. An entry's `partition` is its row's own key
(over rows in two levels, its row's partition). The object form, `sink({ init, apply,
wantsOrder, origin })`, works as before. `c.text()` loses what JSON loses
(NaN and the infinities become null, a field holding undefined is left
out, a Date becomes its ISO text, a Map or a Set becomes `{}`), and
throws on bytes rather than write them as an object of numbers: encode
`c.recs()` with a codec that keeps them.

**Rows are frozen when they are handed out**, and not before: `[value]`
(the rows; the container is yours), `get()`, `rowOf`, `each`,
`snapshot()`, a link's `c.diff` and `c.recs()`. A write freezes nothing and still works:
data never changes a row in place. Only plain data (arrays, and objects
whose prototype is `Object.prototype` or null) is frozen: bytes, class
instances, a `Date`, a `Map`, a `Set` and data lenses in a row are
handed out as they are. A row stays frozen once handed out, for every
later reader, so code that changed a row it was given (an operator's
function that sets a field on its row, after the app read that row)
now throws in strict mode: return a new row instead.

**`BUILD_ID`** is the exact id of the build: `sha256:` and a digest of
every source file the main entry runs. It moves whenever the fold could
change (a comment's change moves it too). In the repo, run `node
contract/build-id.mjs` after changing such a file: `npm test` fails while
the id is stale, and `npm run build` refuses to build.

## Consumer

Inside the repo this library is source-served — node
`--experimental-strip-types` reads the `.ts` directly; `dist/` exists only
for npm. Its in-repo consumer is **fero** ([github.com/pemrouz/fero](https://github.com/pemrouz/fero);
checked out beside this repo as `../fero-v2`) — a replicated, partitioned
runtime whose substrate imports the one entry
[api/index.ts](api/index.ts) by relative path and applies replication
records through the hot lane ([seam/index.ts](seam/index.ts) `lane()`), with
fero's CI riding this repo's SCHEDULE conformance suite cross-repo.

```js
import { $, batch, scope } from 'data'     // exports["."] → dist/api/index.js (api/index.ts in-repo)

const orders = $({})                        // an object-born (keyed) source
const active = orders.filter(o => o.active) // an incremental view
const avg    = active.avg('value')          // a scalar view

orders.at('o1').set({ active: true, value: 42 })
orders.o1.value.set(43)                     // a write at a path
batch(() => { /* many writes, ONE commit */ })

const link = active.connect((value, c) => {}) // one call a commit: the lens, one shared commit object
link.disconnect()
active.sink({                               // the object form: native per-commit batches, by ref
  init: (snapshot) => {},
  apply: (commit) => {},
})

const end = scope(() => {                   // data 5: what fn makes belongs to a new scope
  orders.filter(o => o.value > 40).connect((value, c) => {})
})
end()                                       // ends its views and links: none is called after
```

## Commands

- `npm test` — the full suite (unit + the SCHEDULE conformance suite).
- `npm run typecheck` — four `tsc` programs, including the shipped
  [types/public.d.ts](types/public.d.ts) consumer gate.
- `npm run perf` — the m1–m6 budget gates (machine-calibrated absolutes;
  m5 also counts the copies disposed views keep; m6 holds a write's cost
  flat as path subscriptions on other rows grow).
- `npm run bench:backing` — data 5's backed source timed at 10^3, 10^5 and
  10^6 rows (recorded in STATUS.md, never judged).
- `npm run build` — `dist/` for npm (`npm run pack:check` builds and lists
  the tarball; `prepublishOnly` = build + test + typecheck).

## History

v4 is the fourth engine: the v2 proxy library and the v3 kernel rewrite —
including the landing site, gallery examples, cross-library benchmarks, and
e2e layer — were retired when v4 was promoted to the repo root (2026-08-16;
all of it remains at the `v3` branch tip). v4 = v3 + fero's W1–W17 wishlist
([STATUS.md](STATUS.md) is the ledger) + the adversarial re-evaluation
hardening that preceded the promotion.
