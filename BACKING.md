# data 5: the server backing

This page settles how `data` 5 reads a source's rows when they are held
outside JavaScript, before any of its code is written. It is the design of
fero v5's `data-backing.1` to `data-backing.6` (fero's `spec/ledger.json`,
row D, slice 1). Every choice that could bend a check or a timing is fixed
here, in its own commit, before the code and before the first run. A later
change to a check or a bar may only make it stricter.

Marks: *(checked)* read or run and seen to hold, *(measured)* timed,
*(counted)* counted, *(reasoned)* argued, not run. Timed numbers from a
shared cloud box are provisional.

## 0. Words

- A **backing** holds a source's rows as bytes outside JavaScript. On a
  fero server it is the kernel's row store, reached through fero's
  main-thread layer (the **shell**). `data` never sees the store, only the
  calls of section 3.
- A **backed source** is a source of `data`'s whose rows live in a backing.
  `data` keeps no row of it.
- A **row number** is the backing's own number for a row: its place in the
  store (fero's SHAPES 10.1). It differs from server to server and never
  leaves `data`.
- The **text key** is the row's key as user code knows it: a string.
- A **take** hands `data` what changed in the backing since the last take
  (fero's SHAPES 10.1 call 2). Reads between two takes show the rows as the
  last take left them (fero's `row-store.3`).
- A **notice** says that one record changed one row (fero's SHAPES 10.6).
  A **read-again** item says that a row changed in a window, once, with the
  bytes `data` was last told (fero's SHAPES 10.3 kind 8).
- A **listener** of a source is anything that keeps up with its changes: a
  view built on it (an operator), or a sink or `connect()` on it. A read
  (`get`, `[value]`, `each`, `snapshot`) is not a listener.
- The **fields** of a listener are the row fields it reads, or "the whole
  row".

## 1. What the six rules ask

1. `data-backing.1`: a source can keep its rows behind one backing. `data`
   reads a row by text key or by row number, and makes the row from its
   bytes only when it is read.
2. `data-backing.2`: `data` keys a backed source's rows by row number inside
   its own tables (every operator's state, the batch being built).
3. `data-backing.3`: `data` knows whether anything listens to a source and
   which fields its listeners read, and tells the backing at once when
   either changes.
4. `data-backing.4`: `data` makes a row with only the fields its listeners
   read, or the whole row when a listener needs it.
5. `data-backing.5`: every order, tie, page cursor and key that `data` gives
   out uses the text key, never the row number.
6. `data-backing.6`: each read of a row gives a frozen value made from the
   backing's bytes at that read. Two reads of an unchanged row are equal by
   version, not by identity.

## 2. The shape

`backed(backing, { name?, runtime? })` makes a backed source and gives back
its handle, from the main entry. `runtime` is the `Runtime` the source
commits on (the module's default when left out), so several servers can run
in one process, as fero's simulator runs three; a view whose parents are on
two runtimes throws when it is made *(added 2026-12-07, at step 1's review)*. The handle reads and builds views like any source handle.
Writes on it throw: a backed source's rows change only in the backing (on a
server, through fero's kernel). The source keeps no rows: every read goes to
the backing, and every change comes from a take.

A backed source is a new kind of node, `BackedSource` (in `seam/`), beside
`SourceNode`. Nothing in `SourceNode`, `Store` or the lane changes for it.
`data` 4's sources, and their costs, stay as they are.

## 3. The backing's calls

This is the interface fero's shell implements. It maps one to one onto
fero's SHAPES 10.1 calls 6 (read rows) and 7 (listen) and onto the items a
take gives (10.3 kinds 7 and 8, 10.6), so the shell stays thin. It is typed
in `types/public.d.ts` as `RowBacking`, `RowRead` and `Teller`.

```ts
interface RowRead {          // data makes one and reuses it; the backing fills it
  num: RowNumber             // the row number
  key: string                // the text key (filled by read, pass; find leaves the key given)
  ver: number                // the row's version, an opaque number (NaN: none)
  buf: Uint8Array            // the value's bytes, fero's SHAPES 4, at [at, at + len)
  at: number
  len: number
}

interface RowBacking {
  bind(t: Teller): void                  // data calls it once, from backed()
  size(): number                         // live rows
  find(key: string, out: RowRead): boolean   // a row by text key
  read(num: RowNumber, out: RowRead): boolean  // a row by number, with its key
  numOf(key: string): RowNumber | -1     // a live row's number, or -1
  keyOf(num: RowNumber): string | undefined  // the key of a number the backing gave out
  pass(out: RowRead, visit: () => void): void  // every live row, one visit each
  listen(on: boolean, fields: readonly string[] | null): void  // call 7
}

interface Teller {           // data gives it to the backing through bind()
  begin(bytes: Uint8Array): void         // a take starts; offsets below are into `bytes`
  notice(flags: number, num: RowNumber, ver: number,
         at: number, len: number,        // the row after the record; at -1: no bytes
         pat: number, plen: number): void  // the row before; pat -1: not given
  again(num: RowNumber, pat: number, plen: number): void  // read-again; plen 0: no row before
  end(): void                            // the take ends: data commits it
  abort(reason: string): void            // the shell could not finish the take
}
```

What the backing promises (fero's shell must hold each one; `data`'s
reference backing, section 10, holds them all):

- **B1. Reads as of the last take.** `find`, `read`, `numOf`, `keyOf`,
  `size` and `pass` show the rows as the last take left them. A `pass` is
  whole and of one take. Nothing changes between `begin` and `end` but what
  the take tells.
- **B2. One take, one commit.** The shell calls `begin`, then one `notice`
  per record applied (or one `again` per row changed), then `end`, once per
  take, and never from inside a `data` call. `data` turns the take into one
  commit of its own (SCHEDULE clauses 1 and 3). Every `begin` is closed, on
  every path, by `end` or by `abort`: a take the shell cannot finish ends
  with `abort`, and the source is then broken (section 4). `end` may throw
  clause 4's `AggregateError` when a sink threw; the commit has then
  completed, and the shell catches it and goes on *(added 2026-12-07)*.
  When an operator throws while the commit settles, the commit does not
  complete: `end` breaks the source, naming that error, and then throws
  it. `end` and `abort` may also throw clause 4's `AggregateError` when a
  sink or connect asked for during the take fails as it attaches at the
  take's close (clause 7); the take is closed all the same
  *(added 2026-12-07, after step 1's recheck)*.
- **B3. Flags** are fero's SHAPES 10.6 field 1, as given: bits 0 and 1 the
  change type, bit 2 the row before follows, bit 3 the record left the row
  as it was, bit 4 the bytes hold only the listeners' fields, bit 5 the
  record took the row out. Bits 6 and 7 are 0. Bit 4 is refused while
  `data` asked for whole rows. A row's bytes are at least one byte (`len`,
  and `plen` unless it says "no row"), and every offset is inside the
  take's bytes *(added 2026-12-07)*.
- **B4. The row before.** While `data` listens, a row's first notice in a
  take carries the row as `data` was last told it (bit 2, `pat`/`plen`). A
  row that was not there is said by `plen` 0: a value is never zero bytes
  (fero's SHAPES 4 starts each with a tag byte). Later notices of the same
  row in one take carry none; `data` follows the row through its own batch.
- **B5. The take that turns listening on.** The window before that take
  was made while nothing listened, so its notices have no bytes. That take
  must come as read-again items instead: each row the window changed, once,
  with its bytes as of the take before (fero's saved copies hold them), or
  "no row". `data` then reads each row as it is now. Without this, a
  listener that attached between two takes would miss the rows that changed
  between them, or have no row before for them *(reasoned: the kernel as
  built at fero's step B8 hands that window out lean and switches after)*.
  This is fero's to build; section 13 asks for it.
- **B6. A number keeps its key** while `data` may hold it. In fero's slice
  1 a place never goes to another key. Once places are freed (fero's slice
  3), a place goes to another key only after the take that told `data` of
  its remove (fero's ROWSTORE part 6), so a remove and the add that reuses
  its place never fall in one take; the add's notice says there was no row
  before. A picture installed or a restart numbers rows anew; how the
  backing says so is open (section 12). *(Corrected 2026-12-07: the first
  text said "in one take, in order", after NOTES 41; ROWSTORE part 6 is
  the stricter rule, and `data`'s batch keyed by number needs it.)*
- **B7. While nothing listens** the backing need not tell `data` anything
  per row (lean notices). It may still call `begin` and `end`.

`data` calls the reads and `listen` whenever it needs them, inside a take
too: a view that settles inside a take reads rows, B5's read-again reads
each row, and a sink attached inside a take may start the listening, which
takes effect at the next take. `data` never calls `bind` again, and never
starts a take.

## 4. Rows from bytes (`data-backing.1`, `.6`)

- **`data` makes rows.** A value's bytes are fero's SHAPES 4 (one tag byte,
  then by tag: null, undefined, false, true, int as a zigzag varint, float
  as 8 bytes, text, object as count then key and value in order, array,
  bytes). `data` 5 holds the decoder (`seam/value.ts`), and an encoder for
  its tests, its reference backing and its timings. The decoder trusts the
  backing for the canonical form (the kernel reads every record strictly
  before it is logged), so it does not check shortest varints or repeated
  keys. It never reads past `at + len`, and it refuses an unknown tag, a
  value past its end, a varint longer than 10 bytes, text that is not
  UTF-8 and nesting past 60, each loudly *(UTF-8 and the varint's length
  added 2026-12-07)*.
- **Each read is a new value, frozen.** A read by key or by number, a
  `pass`, and a change record's row and row before each make a new value
  from bytes. Every object and array in it is frozen as it is made. A
  `Uint8Array` cannot be frozen (the platform refuses a typed array with
  elements), so each read makes a fresh copy of the bytes instead; changing
  it changes nothing in the backing. `data` keeps no memo of rows it hands
  out (fero's V5-43 item 1).
- **Equal by version.** `versionOf(handle, key)` reads a backed row's
  version from the backing. Two reads of a row are of the same row state
  when their versions are equal. Two reads never give the same object, even
  of an unchanged row.
- **A change record makes its rows when read.** For each changed row in a
  take, `data` builds one change record (its batch entry) holding where the
  row's bytes are. Its `row` and `prev` are made from those bytes the first
  time an operator or sink reads them, then kept in the record, so every
  listener of that commit shares one value. Reading one after the take's
  `end` throws, loudly: the shell may reuse the bytes. A public consumer
  never meets this: section 5's edge makes the rows as it passes them out.
- **Whole-row updates.** A notice does not say which field changed, so a
  backed source's updates are whole-row updates (`path: []`). That is a
  legal delta (SCHEDULE clause 8). So where a plain source drops a field's
  change that comes back to its first value within one batch (same path,
  same leaf), a backed source cannot see the path, and sends an update
  whose row equals its row before; a read-again take does the same for a
  row whose records all left it as it was.
- **A broken source.** When the backing breaks a promise (B2 to B6) or the
  shell aborts a take, `data` drops the take and closes its commit. The
  backing's reads may already show that take, so the source's views could
  no longer be kept right: from then on every read of the source, every
  take told to it and every view or sink made on it throws, naming the
  first fault. Other sources on the runtime go on *(added 2026-12-07)*.
  Views and sinks made before the fault keep their last state and are told
  nothing more; reading them does not throw, because a check on every
  node's read would cost every source. The shell, which has the error,
  must treat the source and everything made on it as gone
  *(added 2026-12-07, after step 1's recheck)*.

## 5. Row numbers inside, text keys outward (`data-backing.2`, `.5`)

**Inside.** A backed source's key, in every table `data` keeps, is the row
number: the batch being built, each operator's state, each order. Views over
it key by row number too, so a changed row makes no key string
*(measured in fero's probes/p4-perf/reads: 8 to 41 % less a changed row,
provisional)*.

**Which nodes are numbered.** Each node records whose row numbers its keys
are: `null` (its keys are its own) or a backed source. An operator that
keeps its input's keys (the row operators, the ordered ones, the set
operators, `values`, `keys`, a mirror) inherits it. One whose keys are its
own (the bucket operators: `group`, `lengthBuckets`, `distinct`) or that has
no keys (a scalar) has none. An operator over parents of two different
domains (two backed sources, or a backed source and a plain one) throws
when it is made: their row numbers cannot be compared, and set operations
across two backings are left open (section 12). A mirror moved to a view of
another domain throws too. The parents that count are those whose keys the
operator keeps: the one input of a row or ordered operator, of `keys`,
`values` and `tap`, and of a mirror, and every operand of a set operator. A
parent that only makes the operator run again keeps no key of its own in
the output, so its domain does not count: `filter(fn, dep)`'s `dep`, the
node behind a reactive argument (a threshold, a window size, a column,
`between`'s bounds), and a mirror's hidden control
*(added 2026-12-07, before step 2's code)*.

**Outward.** Every place a key leaves `data` gives the text key:

1. **Subscriptions.** A sink, `connect()`, `records()`, `connectPath`,
   `wireSink`, a DOM `list` and devtools attach, on a numbered node, to an
   edge node (`TextKeys`) made for it on first use and dropped with its
   last consumer. It turns each batch's keys and order into text keys, and
   makes the rows it passes out. Its first state (clause 7) is the node's,
   with text keys. `wireSink`'s `keyDomain` for it is `'string'`.
2. **Reads.** `get`, `[value]`, `snapshot`, `each`, `first`, `last` and a
   child handle's reads turn keys into text keys as they read, and make no
   listener. A text key coming in (`get(key)`, a property name) is turned
   into a row number through the backing (`numOf`, `find`).
3. **App code.** Every function of the user's that an operator calls with a
   key (`map`, `filter`, `group`, `length(fn)`, `reduce`, a DOM `list`'s
   row function) gets the text key.
4. **Keys as values.** An operator whose output holds keys as values gives
   text keys: `keys()`'s rows, `group`'s buckets (keyed by row inside), the
   object `to()` and `reduce` make from a snapshot.
5. **Ties and orders.** In an ordered view (`az`, `za`, `top`) over a
   numbered node, two rows that compare equal are ordered by their text
   keys, compared in UTF-16 code units (what JavaScript's `<` does on
   strings), never by arrival. `data` 4 broke ties by arrival; over a
   backing, arrival is the row number's order on that server, so it cannot
   be used. A numbered node has no arrival order to give out at all: where
   `data` 4 used one, over an unordered numbered node `data` 5 uses the text
   keys' order instead. So `limit(n)` keeps the n first text keys,
   `reverse()` gives them last first, `first()` and `last()` give the
   smallest and largest text key, and `distinct` exposes, for each value,
   the row with the smallest text key (fero's `data-merge-contract.4` rule,
   early, over a backing only). This is stricter than fero's
   `data-merge-contract.7` asks of a client, where such outputs stay marked
   as depending on arrival.
   *(Added 2026-12-07, before step 2's code.)* "Over an unordered numbered
   node" covers every numbered node. In `data` 4, `limit` and `reverse`
   follow arrival into the view, not their parent's order (the parent's
   order counts only for the rows there when the view is made), so over a
   backing they follow the text keys whether the parent is ordered or not.
   `first()` and `last()` of an ordered view give the two ends of its
   order. The two-argument `reduce` folds an unordered numbered parent in
   text-key order (in `data` 4, in its parent's arrival order), and an
   ordered one in its order, as before. The three-argument `reduce` folds
   its first state in text-key order, then each commit's rows in the order
   the commit gives them, which item 6 does not promise. So a fold whose
   steps do not commute, a `sum` or `avg` of numbers that are not whole
   (adding floats depends on order), and a `max` or `min` over values that
   `<` does not order (NaN, or numbers and texts mixed) may give different
   results on two servers, as on a plain source they may for the same rows
   arriving in two orders. C4 folds commutatively and sums whole numbers.
   *(Added 2026-12-07, after C4's first run.)* A view whose keys are its
   own but whose rows come from a numbered node (`group`, `lengthBuckets`
   and `distinct` over one, every view over those, and a set operator with
   such an operand) has no arrival order to give either: the order its
   keys first came in is the order of that server's row numbers. Where
   `data` 4 uses arrival on it (the ties of an ordered view, `limit` and
   `reverse`, `first()` and `last()`, `distinct`'s representative, the
   two-argument `reduce` and the three-argument one's first state), `data`
   5 uses its keys' order, compared as text in the same way. A mirror moved
   between such a view and one that has an arrival order throws, as across
   domains. C4 found this: `first()` of a `group` view gave two different
   buckets over the two numberings.
6. **No order.** An output that has no order (a snapshot of an unordered
   view, the rows of one commit) has no promised order over a backing, as
   over a plain source. The check below compares such outputs as sets.

**The key cache.** Turning a row number into its text key reads the backing
(`keyOf`, or the key a `read` or `pass` fills). Each backed source keeps the
text keys it has seen in an array by row number, so a key is read from the
backing at most once *(reasoned: B6 keeps a number's key while `data` may
hold it)*. A notice that brings a row that was not there drops its number's
entry first, so a reused place can never show an old key. The array costs
one slot a row number seen.

**Types.** `RowNumber` is a branded number in the shipped types. It appears
only in `RowBacking`, `RowRead` and `Teller`. No other public type of
`data` names it (section 10, C5).

## 6. Listeners and their fields (`data-backing.3`, `.4`)

- **Who listens.** A backed source listens while it has at least one child
  node or one effect. `data` tells the backing `listen(true, fields)` when
  the first comes, `listen(false, null)` when the last goes, and
  `listen(true, fields)` again when the fields change, each at once: when
  the node is made or disposed, when an effect connects or is disposed, a
  scope's end included. A mid-batch attach defers its whole attach to the
  commit (clause 7), and tells the backing then.
- **Fields.** Only a source's direct listeners declare fields, and only an
  operator that reads one named field and gives out no rows declares it:
  `sum`, `avg`, `max`, `min`, `some`, `every`, `median`, `percentile` and
  `quantile` with a field name, and `length()` with no function (it reads
  no field). Every other listener reads the whole row: an operator that runs
  the user's code on rows, one that passes rows on (its own listeners may
  run code on them), and every effect. The source's fields are the union of
  its direct listeners'; one whole-row listener makes it the whole row.
  *(reasoned: a view that holds rows it was given must hold whole rows, or a
  listener that comes later would read rows made with fewer fields.)*
- **Rows with only those fields.** While the source's fields are a list,
  each change record's `row` and `prev` hold only those fields, made by
  `data` from the whole bytes (the kernel's own cut of the bytes, flag bit
  4, is a proposal of fero's and not built). Such a row goes only to the
  listeners that declared its fields, by the rule above.
- **Reads are whole.** `get`, `[value]`, `each` and `snapshot` make whole
  rows. A view's first state is built from a `pass`, with whole rows.

## 7. What does not change

- `data` 4's sources, the `Store`, the lane, `ingest` and their costs.
- The SCHEDULE: no numbered clause changes, so `SCHEDULE_VERSION` stays 4.
  A backed source keeps clauses 1 to 8 as a source does: one commit a take,
  reads as of the last commit, effects after operators, clause 7's attach,
  clause 8's legal batches (section 10, C3 runs the conformance checks over
  it).
- The delta algebra (`contract/delta.ts`): a backed source emits the same
  add, update and remove, keyed by text key once outward.

## 8. Writes

`set`, `update`, `insert`, `remove`, `patch`, `ingest`, `lane`, `promote`
and `move` on a backed source throw, naming the backing. The rows change only
through the backing.

## 9. The build's order

1. **Step 1, the backing and its rows** (`data-backing.1`, `.6`): the
   decoder and encoder, the reference backing, `BackedSource` with reads by
   key and by number, `pass`, `versionOf`, frozen rows, takes told through
   the `Teller` with change records made on read, writes refused. Until
   step 2 a backed source's keys are its text keys inside too, and its
   sinks get the change records themselves (made on read, throwing once
   their take has ended): the edge of section 5 comes with step 2. C3
   comes with step 1's fixes *(placed 2026-12-07; no step held it)*.
2. **Step 2, row numbers inside** (`data-backing.2`, `.5`): keys by row
   number, the numbered domain on every node, `TextKeys` and every outward
   place of section 5, ties and orders by text key, the key cache, the type
   check.
3. **Step 3, listeners and fields** (`data-backing.3`, `.4`): `listen` at
   once, fields declared, rows made with only those fields, read-again.
4. **Step 4, the pins and the pre-release**: section 11, STATUS, README,
   the version, `npm run pack:check`. Publishing is the owner's.

Each step is built, then read by two adversarial reviewers who plant
mistakes in scratch copies, then fixed and checked again.

## 10. The checks, fixed before the code

Each check must pass, and each planted mistake named must turn it red when
planted in a scratch copy (a reviewer shows it).

- **C1. The decoder.** fero's hand-made value files (`crates/wire/golden/value-*.txt`
  and `bad-value-*.txt`, copied into `conformance/golden/` with where they
  came from) decode to their stated values; every bad file is refused,
  except those that only break the canonical form (a longer varint than
  needed, a repeated key, a whole number too big for tag 5 that should
  have been a float; section 4 says why) and the float file (SHAPES 4
  takes tag 6; fero's `wire` refuses it only until its step B11), which
  the test names *(the float file named 2026-12-07)*. A seeded round trip of 10,000 values through
  `data`'s encoder and decoder gives back each value, its key order, `-0`,
  NaN, `undefined` fields and bytes included. Plants: a tag read as
  another; a varint that drops its top byte.
- **C2. A backed source is a source.** Seeded runs (at least 200 seeds of
  50 takes each) of writes through the reference backing, against a plain
  source given the same writes: after every take, every read (`get` of
  every key, `[value]`, `size`, `versionOf`) and every sink's output agree,
  as sets where section 5 item 6 says there is no order. A sink's deltas
  are compared by op, key, row and row before: a backed source's updates
  are whole-row (section 4), where a plain source's keep their path. Every read is a
  new, deeply frozen value.
  *After its first run (2026-12-07).* The plain source showed two faults
  of `data` 4's own: a remove then an add of an equal value in one batch
  sent an update whose row was its row before (a clause 8 phantom), and a
  field write that made a parent, or wrote into a row that was not an
  object, then came back to its first leaf, sent nothing though the row
  had changed. Both are fixed in `SourceNode`, each with its regression
  test, rather than allowed for. Two differences stay, each named in the
  test: the update's path, and section 4's update of equal content, which
  is allowed only for a key that two or more changing records touched in
  the take, or in a read-again take. Added, so the check is stricter than
  first written: each take's batch on the backed source must equal the
  change between the reads before and after that take, key by key, for
  exactly the keys its changing records touched. The writes include field
  writes and removes on rows that are not objects, and runs with a
  read-again take that has rows. Plants: a memo that gives the same object twice;
  a row not frozen; a remove's `prev` dropped when two notices of one row
  merge in one take.
- **C3. The schedule holds.** The SCHEDULE suite's clauses 1 to 8 that a
  read-only source can show run over a backed source too: one commit a
  take, clause 4's isolated effects, clause 5's queued writes from an
  effect (to a plain source), clause 7's mid-batch attach, clause 8's
  legal batches through `conformance/legality.ts`.
- **C4. Two numberings** (fero's `data-backing.5` check). Two reference
  backings hold the same rows and get the same writes in the same takes,
  but number the rows in two different orders. For every operator in the
  registry (with a field form where it has one, and a function form that
  reads the key), every read of section 5 item 2, and every subscription of
  item 1, built on each: the outputs are byte-equal, after the first state
  and after every take. Outputs with no order are compared as sets of text
  key and the row's JSON; ordered outputs and order deltas exactly. The
  same runs also compare each output with the same view over a plain source
  given the same writes, as sets; rows that tie in an ordered view are left
  out of that comparison, since a plain source breaks ties by arrival.
  Plants: one tie broken by row number; one batch key given out by number;
  a user function given a number; `first()` by row number.
  *How C4 compares (added 2026-12-07, before step 2's code).* Two backed
  sources over the two numberings, A and B, and a plain source P. A against
  B: every read, and every subscription's stream from its first state on,
  where a value with no order is a set: a snapshot object of an unordered
  view, the object `to()` gets, the rows of one commit (by text key), the
  records one commit gives on an unordered view (`connect`, `records()`,
  `tap`, `wireSink`), and the rows a DOM `list` shows for an unordered
  view. What has an order is compared in order: an ordered view's
  snapshot, every commit's order deltas, an ordered view's insert, remove
  and move records in the order given (its update records, addressed by
  position, as a set), `wireSink`'s moves and positioned adds, and a list's
  rows for an ordered view. A against P: the state each output leaves
  after the first state and after each take (the reads, and what a
  consumer of each subscription holds, folded from what it was given), as
  sets; not each commit's deltas, which differ from a plain source's in
  C2's two ways. Left out of the plain comparison: rows that tie in an
  ordered view (in `limit` and `reverse`, every row), `first()` and
  `last()` of an unordered view or where the row at that end ties, and the
  two-argument `reduce` over an unordered view (on a plain source it folds
  in arrival order).
- **C5. The row number is not public.** A test reads the shipped
  `types/public.d.ts` and fails if `RowNumber` appears outside the three
  backing interfaces. The four type programs stay four; `check.public.ts`
  gains `backed()`, `RowBacking` and `versionOf` on a backed handle, with
  negatives (a write verb on a backed handle does not type-check).
- **C6. Listening.** `listen` is called exactly at the first listener's
  attach, the last one's leave and each change of fields: through views,
  sinks, `connect`, a mid-batch attach, a dispose, a scope's end and a
  dedup cache hit. A run where a listener attaches between two takes loses
  no change (B5). Counted: while nothing listens, a take makes no row and
  reads nothing from the backing; with only a `sum('price')` listening, no
  whole row is made. Plants: no `listen(false)` at the last leave; a
  projected row given to a sink; B5's read-again ignored.

## 11. The pins

- **Judged, as before:** `npm run perf` (m1 to m4) passes with no ceiling
  widened, on `data` 4's paths, before and after each step.
- **Judged, counted** (exact; in the suite, so they run on every change):
  C6's counts, and a read by key makes exactly one row and one backing
  read.
- **Recorded, not judged** (fero's slices.json, slice 1, asks to record
  these; provisional on the cloud box): in a new informational bench
  `perf/backing.bench.ts` (`npm run bench:backing`), at 10^3, 10^5 and 10^6
  rows of fero's probe shape, against the reference backing: a read by key
  on a backed source against `get` on a plain source of object rows; a read
  by row number; a changed row made whole and made with one field; a take
  of 1,000 notices with a `sum` listening; the freeze's share of a read.
  The reference backing is JavaScript, so these time `data`'s part only,
  not fero's crossing into Rust. Each number goes into STATUS with its box.

## 12. What stays open

- **A picture installed, a restart, a slot move** renumber rows (fero's
  NOTES 41: slices 2 and 3). The backing will need a call that says "these
  numbers are gone", and `data` will rebuild the views over them. Not in
  slice 1.
- **The kernel's own cut of the bytes** (flag bit 4). When it comes, a
  change of fields that widens them needs B5's read-again too.
- **Set operations across two backings**, or a backing and a plain source,
  throw for now (fero's served views, slice 5).
- **Versions above 2^53** (STATUS "Left open"): a version is a JS number.
- **A view's first state reads whole rows**, even for a `sum('price')`
  that needs one field. A `pass` with fields would make it cheaper.
- **Operators that keep whole rows** (`data-views.7`, fero's slice 5).
- `D1` and `D2` (path subscriptions, the handle as the lens) come after.

## 13. What `data` asks of fero

For fero's pages (their owners write them): B4's "no row before" as a
zero-length row before; B5, the take that turns listening on comes as
read-again; the reads `numOf` and `keyOf` beside SHAPES 10.1 call 6; the
`Teller` sequence of B2 as the shell's way to tell `data` a take, closed by
`end` or `abort` on every path; and B6's rule that a place goes to another
key only after the take that told its remove.
