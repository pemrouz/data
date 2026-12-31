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
- A **notice** says what one take's records did to one row (fero's SHAPES
  10.6): one notice a row a take *(changed 2026-12-23, at fero's SURFACE
  5.15: a notice said what one record did, one a record)*.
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
in `types/public.d.ts` as `RowBacking`, `RowRead` and `Teller`. Each
call is the backing's promise: one that throws or gives what the rules
below refuse breaks the source, wherever `data` makes it (section 4)
*(added 2026-12-07, after the merge's review)*.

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
         at: number, len: number,        // the row after its records; at -1: no bytes
         pat: number, plen: number): void  // the row before; pat -1: not given
  again(num: RowNumber, pat: number, plen: number): void  // read-again; plen 0: no row before
  end(): void                            // the take ends: data commits it
  abort(reason: string): void            // the shell could not finish the take
}
```

*(Added 2026-12-07, after step 3's review.)* Every key the backing gives
`data` is text: `keyOf`'s answer, and the key a `read` or a `pass` fills
in a `RowRead` (a read-again item's `read` among them); `find` gives none,
it leaves the key it is given. `data` checks each where it takes it, and a
key that is not text breaks the source (B6): it would leave `data` as a key.

What the backing promises (fero's shell must hold each one; `data`'s
reference backing, section 10, holds them all):

- **B1. Reads as of the last take.** `find`, `read`, `numOf`, `keyOf`,
  `size` and `pass` show the rows as the last take left them. A `pass` is
  whole and of one take. Nothing changes between `begin` and `end` but what
  the take tells.
- **B2. One take, one commit.** The shell calls `begin`, then one `notice`
  per row the take changed (or one `again` per row changed), then `end`, once per
  take, and never from inside a `data` call. A row's one notice folds its
  records: the last one's change type and version, bit 3 only if every
  record left the row as it was, bit 5 if the row was there as `data` was
  last told it and is not now, and the row's bytes as the take leaves it;
  a row made and taken out again within the take gets no notice (and a
  take whose rows were all so tells nothing). `data` folds several notices
  of one row in a take in order, the same as one: one a record, as fero's
  kernel told a take before its SURFACE 5.15, or one a take when the shell
  tells several takes as one (below), so a listener sees the same either
  way (C7) *(changed 2026-12-23, at fero's SURFACE 5.15: the shell told
  one notice per record applied; the fold is the same, and the versions
  `data` gives come from reads, never from a notice)*. `data` turns the take into one
  commit of its own (SCHEDULE clauses 1 and 3). Every `begin` is closed, on
  every path, by `end` or by `abort`: a take the shell cannot finish ends
  with `abort`, and the source is then broken (section 4). `end` may throw
  clause 4's `AggregateError` when a sink threw; the commit has then
  completed, and the shell catches it and goes on *(added 2026-12-07)*,
  unless the error holds the source's own fault: the source is then
  broken (section 4) *(added 2026-12-07, after the recheck of the merge's
  fixes)*.
  A view that throws while the commit settles does not stop the commit
  either (SCHEDULE clause 4, since `SCHEDULE_VERSION` 5): a `filter`, `map` or
  compare filter leaves the row its function threw on out of its view, as
  if the row did not match, and asks again when a notice or a read-again
  item next names that row; any other operator that throws is stopped
  (disposed, so the source hears it leave, section 6). Every other view
  and every sink takes the take, the commit completes, the source is not
  broken, and `end` throws clause 4's `AggregateError`, which names each
  such view and the rows it left out: the first three by text key, in
  text order, and how many more
  *(changed 2026-12-07, at the merge of `data` 4's `SCHEDULE_VERSION` 5
  work: until then an operator's throw unwound the commit and broke the
  source; and after the merge's review: this said every row left out is
  named)*. Only a user function's throw breaks nothing: a backing's fault
  met as a view reads the source is the backing's, not the view's
  (section 4). A commit that does not complete breaks the source: `end`
  breaks it, naming that error, and then throws it. Since
  `SCHEDULE_VERSION` 5 no user function a view runs unwinds a commit;
  only a throw from `data`'s own commit work outside a view's settle
  does (a source's settle, or a node's ingest of a parent's batch). A
  backing's fault met as the commit settles does not either (section 4):
  the source breaks, no sink of the source or of a view of it is told any
  of the take, a plain source written inside the take commits and its
  sinks are told, and `end` throws clause 4's `AggregateError` holding
  the fault, once *(changed 2026-12-07, after the recheck of the merge's
  fixes: such a fault unwound the take's commit, and the plain source's
  write with it, for good)*. No node in
  `data` throws in its ingest, and a backed source's settle does not
  throw; a plain source's settle reads, for a row written more than once
  in the batch, the row's values along the paths written (clause 8), and
  a getter or a Proxy trap there that throws counts as a change, as it
  does when a view made in a batch compares a row *(changed 2026-12-07,
  after the merge's review: such a throw unwound the commit, and the
  take's with it when that plain source was written inside the take)*.
  `end` and `abort` may also throw clause 4's `AggregateError` when a
  sink or connect asked for during the take fails as it attaches at the
  take's close (clause 7); the take is closed all the same
  *(added 2026-12-07, after step 1's recheck)*.
  Several of the kernel's takes may be told as one take: when the shell
  takes more than once before it hands control back (fero's main thread
  takes until a take gives nothing), it tells all of them between one
  `begin` and one `end`, in the order they came. A take is what the
  shell tells, so B1 holds as of the last kernel take told, and a row
  noticed in two kernel takes comes as two notices in the one commit,
  the second's row before being the first's row after *(added
  2026-12-16, at fero's S6 review: telling the first take alone would
  leave reads ahead of what `data` was told)*.
- **B3. Flags** are fero's SHAPES 10.6 field 1, as given: bits 0 and 1 the
  change type, bit 2 the row before follows, bit 3 the row's records left
  it as it was, bit 4 the bytes hold only the listeners' fields, bit 5 the
  row is taken out (told one notice a row: there as `data` was last told
  it, and not now; told one a record: that record took it out). Bits 6 and 7 are 0. Bit 4 is refused while
  `data` asked for whole rows. A row's bytes are at least one byte (`len`,
  and `plen` unless it says "no row"), and every offset is inside the
  take's bytes *(added 2026-12-07)*.
- **B4. The row before.** While `data` listens, a row's first notice in a
  take carries the row as `data` was last told it (bit 2, `pat`/`plen`). A
  row that was not there is said by `plen` 0: a value is never zero bytes
  (fero's SHAPES 4 starts each with a tag byte). Told one notice a row,
  every notice is a row's first, so each carries both. Later notices of the same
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
  *(Added 2026-12-07, before step 3's code.)* What `data` asked before a
  take's `begin` decides what it expects of that take, since the backing
  switches at the next take (call 7): a `listen` call made inside a take
  counts from the take after it. A take that begins while `data` listens
  is told in full, even if every listener leaves inside it. In such a
  take a read-again item may name any row, beside notices for other rows:
  fero's ROWSTORE part 5 hands them out also when a window's notices pass
  a set size, and one take takes several regions' windows. For each item
  `data` reads the row as it is now (`read`) and makes, against the row
  before the item gives: an add (no row before, a row now), an update (a
  row before and a row now; nothing when the two are one primitive, by
  `Object.is`, as section 4 says), a remove (a row before, none now), or
  nothing (neither). The take that turns listening on may also come as
  notices, from a backing whose window was still empty when `listen`
  came: no part of it was made while nothing listened.
  *(Changed 2026-12-07, after step 3's review.)* Not only the take that
  turns listening on: any take whose window was open while `data` did not
  listen, at any moment since the take before, comes as read-again items
  for the rows that window changed. Listening that goes off and back on
  between two takes (the last view disposed and a new one made, as a
  re-render does) is such a window, though `data` listens at both takes;
  so is listening that goes off and on inside a take, since a call made
  inside a take counts from the take after it, whose window it falls in.
  A backing that reads call 7 as one flag as it applies each record
  (fero's ROWSTORE part 2) would tell the records applied while the flag
  was off as lean notices, and in a take that began while `data` listened
  those break B4 and the source. Section 13 asks fero for this; it widens
  the earlier ask.
  *(Added 2026-12-07, after step 3's review.)* A read-again row whose
  records left it as it was gives an update whose row equals its row
  before, as section 4 says of whole-row updates (nothing only when the
  two are one primitive). Read-again items may come in any take, beside
  notices for other rows (ROWSTORE part 5's overflow), but never for a row
  that also has a notice in that take, and never twice for one row: `data`
  refuses either, and the source breaks (B5).
- **B6. A number keeps its key** while `data` may hold it. In fero's slice
  1 a place never goes to another key. Once places are freed (fero's slice
  3), a place goes to another key only after the take that told `data` of
  its remove (fero's ROWSTORE part 6), so a remove and the add that reuses
  its place never fall in one take; the add's notice says there was no row
  before. A picture installed or a restart numbers rows anew; how the
  backing says so is open (section 12). *(Corrected 2026-12-07: the first
  text said "in one take, in order", after NOTES 41; ROWSTORE part 6 is
  the stricter rule, and `data`'s batch keyed by number needs it.)*
  *(Added 2026-12-07, after step 3's review.)* The converse holds too: a
  key keeps its place within a take. A key removed and added again in one
  take comes back at the same row number (the reference backing keeps a
  removed row's number for its key until a later take gives the place to
  another key). Two numbers for one key in one take would put two deltas
  for one text key in one batch, which `contract/delta.ts` forbids, and a
  consumer told the add first would end without the row. `data` checks it
  when it reads a take's keys, among the rows the take makes a delta for,
  before the commit: a key at two numbers there breaks the source (B6).
  Section 13 asks fero for this.
- **B7. While nothing listens** the backing need not tell `data` anything
  per row (lean notices). It may still call `begin` and `end`.
  *(Added 2026-12-07, before step 3's code.)* Until `data` first calls
  `listen`, nothing listens: `data` makes no call at `bind`. A take that
  begins while `data` does not listen is lean to `data`: it checks each
  notice's and read-again item's flags and offsets (B3; bit 4 is refused
  there too) and otherwise skips it, makes no row and reads nothing from
  the backing, and the take commits no change of the source. At its end
  `data` drops its key cache (section 5): a lean window need not name a
  row, so a place freed in it may go to another key before `data` hears
  of the remove. So, for B6, a lean take has told `data` of every remove
  in its window, named or not.
  *(Changed 2026-12-07, after step 3's review.)* While nothing listens the
  backing may call `begin` and `end` with lean notices, or with no notice,
  or call nothing at all (the reference backing has all three, section
  10). `data` reads nothing for such a take, its read-again items included:
  it holds no view to give them to. It drops its key cache both at the end
  of every take made while nothing listened and whenever listening turns
  on, since a place may have gone to another key unseen: a window told by
  no take, or by one that names no row, leaves no trace in `data`, and the
  drop when listening turns on covers it. So, for B6, a window made while
  nothing listened, told or not, counts as having told `data` of every
  remove in it. The first text dropped the cache only at the end of a lean
  take, which a backing that tells none never reaches.

`data` calls the reads and `listen` whenever it needs them, inside a take
too: a view that settles inside a take reads rows, B5's read-again reads
each row, and a sink attached inside a take may start the listening, which
takes effect at the next take. `data` never calls `bind` again, and never
starts a take.

*(Added 2026-12-07, after step 3's review.)* A `listen` that throws breaks
the source, naming its error, as a broken promise does: from then on every
read, take, view and sink on it throws, naming the fault, and `data` calls
the backing no more. `data` does not throw it from the call that made it
(a view made, an effect connected or disposed, a scope's end, the source
disposed), so that call is not left half done; a view whose first state
then reads the source throws there, naming the fault.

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
  never meets this: section 5's translator makes the rows as it passes
  them out, while the commit runs. Only a consumer connected to the inner
  node itself (`handle[node]`, section 5 item 1) gets change records
  *(changed 2026-12-07, after step 2's review)*.
- **A commit's versions and row numbers are the take's.** The record keeps
  the version its notice gave, so while the commit runs a sink's commit
  object asks the backing for neither. A first call's versions come from
  one `pass()` when the view has a quarter of the rows or more, else from
  a `read()` a row *(2026-12-31)*.
- **Whole-row updates.** A notice does not say which field changed, so a
  backed source's updates are whole-row updates (`path: []`). That is a
  legal delta (SCHEDULE clause 8). So where a plain source drops a field's
  change that comes back to its first value within one batch (same path,
  same leaf), a backed source cannot see the path, and sends an update
  whose row equals its row before; a read-again take does the same for a
  row whose records all left it as it was.
- **A broken source.** When the backing breaks a promise (B2 to B6), the
  shell aborts a take, or the take's commit does not complete (B2), `data`
  drops the take and closes its commit. A backing call that throws or
  gives what section 3 refuses, or bytes that are not a value (in a row
  or a change record), is a broken promise too, wherever `data` meets it:
  inside a take, as the take's commit settles, or in a read inside or
  outside a batch. The source breaks there, naming it. Met in a read
  outside a commit, the error is thrown on *(added 2026-12-07, after the
  merge's review: since the merge such a fault met inside a view's
  function was taken for the function's throw, and the take committed
  without it)*. Met in a commit (as the take's commit settles, or as
  another source's commit runs a view whose function reads the source),
  it never unwinds that commit. In that commit no node whose rows come
  from the source is settled further, and no sink of the source or of
  such a node (a view, its `keys()`, `length()` or `tap()`, the
  translator that gives a sink its text keys) is told any part of the
  change. A view of the source that settled in that commit before the
  fault may hold part of it: every read of it, and every view or sink
  made on it, throws, naming the fault. A view of another source whose
  function met the fault is treated by SCHEDULE clause 4 as for any throw
  (a `filter`, `map` or compare filter leaves the row out; any other view
  is stopped), but the error for it is the fault, not a throw on a row.
  Every other node settles and every other sink is told: the commit
  completes, and a plain source written inside the take commits. The
  flush's `AggregateError` (`end`'s, in a take) names the fault once,
  however many views and translators met it, and counts the backed
  sources that broke *(changed 2026-12-07, after the recheck of the
  merge's fixes: such a fault unwound the commit it was met in, a plain
  source's commit outside any take too, leaving the views before it with
  the write and its sinks and the views after it without, for good; and
  met only as the sinks were told, it reached some of them, and two
  translators named it twice)*. The
  backing's reads may already show that take, so the source's views could
  no longer be kept right: from then on every read of the source, every
  take told to it and every view or sink made on it throws, naming the
  first fault. Other sources on the runtime go on *(added 2026-12-07)*.
  Views and sinks made before the fault are told nothing more. A read of
  such a view that needs the source's rows or keys (a filter's rows, a
  child read by text key, an ordered view's rows, any key turned into
  text) throws, naming the fault: the backing may already show the
  dropped take, so its answers cannot be trusted. A read served wholly
  from the view's own state (a `sum`, an `avg`) gives its last state. No
  read asks the backing after the fault. The shell, which has the error,
  must treat the source and everything made on it as gone
  *(added 2026-12-07, after step 1's recheck; changed 2026-12-07, after
  step 2's review: the first text said reads of such views do not throw,
  which an ordered view's rows did not hold even at step 1, and step 2's
  reads by text key did not either)*.
  *(Changed 2026-12-07, after step 3's review.)* Such reads give their
  last state outside an open batch; inside a batch or a take on that
  runtime they throw, naming the fault, as every read of the view does
  there (inside a batch a view recomputes from its source, SCHEDULE clause
  2). A view over a broken source is told nothing more from any parent: a
  write to a plain source that feeds it (a reactive argument, a `filter`'s
  dependency) commits as if the view were not there, and the view keeps
  its last state (the first code threw the fault from that write and
  dropped its commit for every node). A sink or `connect` asked for inside
  a take whose commit is dropped is refused, naming the fault, like one
  asked for after: the fault is recorded as the commit is dropped, before
  the take's deferred attaches run, and `end` throws clause 4's
  `AggregateError` with the commit's error and the refusal (B2). The
  first code attached it before the fault was recorded, with the dropped
  take's rows in its first state. A mirror moved to a broken source, or to
  a view whose rows come from one, throws too, naming the fault, and
  changes nothing *(changed 2026-12-07, after the round's recheck: the
  code before linked the mirror below a node no commit reaches again)*.
  A view that throws while a take's commit settles breaks nothing (B2,
  SCHEDULE clause 4): it leaves a row out, or it is stopped, and the
  source goes on *(added 2026-12-07, at the merge of `data` 4's
  `SCHEDULE_VERSION` 5 work)*. Only a user function's throw is a view's:
  a backing's fault met inside the function, as it reads the source,
  breaks the source as above *(added 2026-12-07, after the merge's
  review)*.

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

1. **Subscriptions.** A sink, `connect()`'s record forms (`connect([])`
   and `connect(anchor, fn)`: section 1's `records()`, with compat's
   `connectRecords`), `connectPath`, `wireSink`, a DOM `list` and `tap`'s
   records attach, on a numbered node, to the node itself, as any sink on
   a plain node does: the same height, and the same place among the
   node's effects (the order they were attached in). So clause 4's order
   of effects is the one a plain source gives: a source's sinks run
   before the sinks of its views. Each goes through a translator kept for
   that node: made with the node's first such subscription and dropped
   with its last, it turns each commit's batch into text keys and made
   rows once, and hands the same translated batch to every subscription
   of that node. It is not a node: it adds nothing to the node's children
   (fero's substrate counts them) and nothing to the runtime's registry.
   The first state (clause 7) is read from the node, with text keys, and
   an attach inside a batch waits for its commit, as on a plain node.
   `wireSink`'s `keyDomain` for it is `'string'`. `connect(obj, prop)` and
   the DOM's text and attribute bindings listen to the node itself too,
   with no translator: they give out no key of a batch, only the whole
   value read again (item 2). Devtools only reads (`graph()`, `fromDOM`,
   `inspect`) and attaches nothing. `handle[node]` is the inner node: a
   consumer connected to it directly gets row numbers and change records,
   which data's public verbs never give out; fero's substrate uses it only
   to look at the graph. *(Changed 2026-12-07, after step 2's review: step
   2 first built the translator as a child node, `TextKeys`, one level
   below the node, so a sink on a backed source ran after the sinks of
   views made on it before, against clause 4, and each attach after the
   last detach left an entry in the runtime's registry.)*
2. **Reads.** `get`, `[value]`, `snapshot`, `each`, `first`, `last` and a
   child handle's reads turn keys into text keys as they read, and make no
   listener. A text key coming in (`get(key)`, a property name) is turned
   into a row number through the backing (`numOf`, `find`). A read of a
   view over a backed source that was disposed, or any view it reads from
   was (a view cut off below a disposed one, section 6, and a mirror
   pointed at one until it is moved), throws, saying so *(widened
   2026-12-07, after the review of data 4's faults left open: this said
   "or whose parent was")*: its row numbers would be turned into text
   through the live key cache, and a place given to another key since then
   would show the old row under the new key *(changed 2026-12-07, after step
   2's review)*. *(Added 2026-12-07, after step 3's review.)* Operator
   dedup shares one view between two scopes that ask for the same
   operator over the same input; when the scope that made it ends, the
   view is disposed for both, as in `data` 4: over a plain source the
   second scope's handle goes stale, over a backed source its reads throw,
   by the rule above. *(Added 2026-12-07, after the recheck of data 4's
   faults left open.)* This is where a backed source parts from SCHEDULE
   clauses 2b and 7, which say a disposed or cut-off view gives its last
   state: over a backed source a read of its rows or keys throws instead,
   inside a batch too, and so does an attach on it (inside a batch, as
   the batch commits). Its reads served from its own state give its last
   state, as over a plain source: its row count, and a scalar view below
   it (a `sum`, a `length`). Such a view keeps no copy of its rows: one
   would be keyed by row numbers.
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
   order. Both `reduce` forms fold an ordered parent in its order, as
   `data` 4 does (the three-argument one its first state; each commit's
   rows then come in the order the commit gives them, as in `data` 4), and
   an unordered numbered parent in text-key order (in `data` 4, in its
   parent's arrival order): the two-argument one at each fold, the
   three-argument one its first state and each commit's rows *(changed
   2026-12-07, after step 2's review: the first text folded the
   three-argument form's first state in text-key order over an ordered
   parent too, which left `data` 4's order for no gain, and folded each
   commit's rows in the commit's order over an unordered one)*. So a fold
   whose steps do not commute over an ordered view, a `sum` or `avg` of
   numbers that are not whole (adding floats depends on order), and a
   `max` or `min` over values that `<` does not order (NaN, or numbers and
   texts mixed) may give different results on two servers, as on a plain
   source they may for the same rows arriving in two orders. C4 folds commutatively where the order is not
   promised, and sums whole numbers.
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
6. **One order for every output.** *(Changed 2026-12-07, after step 2's
   review. The first text said an output with no order (a snapshot of an
   unordered view, the rows of one commit) has no promised order over a
   backing, as over a plain source, and C4 compared such outputs as sets.
   fero's `data-backing.5` says every order `data` gives out uses the text
   key, and its check asks for byte-equal outputs from two servers; that
   is the stricter reading, and the one taken.)* Over a numbered node, and
   over a view with no arrival order (item 5), every output comes in one
   order, the same on every server: an ordered view's in its order, and
   every other output in its keys' text order (UTF-16 code units), also
   where `data` 4 gives no order. That covers `each()`; the key order of
   `snapshot()` and `[value]`, and so their JSON; a sink's first state;
   the rows of one commit, as every subscription is given them, an ordered
   view's too, whose order deltas keep their own sequence and say where
   each row goes (`wireSink` keeps its application order of verb groups:
   removes, moves, adds at a position, the other adds, updates; text-key
   order inside each group, an add at a position at its place)
   *(added 2026-12-07, after step 2's review: what the code does)*;
   `group`'s buckets; the keys
   of the object `to()` gets; and `keys()`'s rows. A JavaScript object
   lists its integer-like keys first, in numeric order, whatever order
   they were set in, so an object's keys (`[value]`, `snapshot()`, `to()`'s
   object, a bucket's members) come integer-like first, then the rest in
   text order: still the same on every server. A DOM `list` over an
   unordered view with no arrival order is refused when it is made, with
   a message to order the view first (`az` or `za`): it would show its
   rows in the order they came. *(Changed 2026-12-07, after step 3's
   review.)* The message says to order the view last (`az` or `za` after
   any `filter`): a `filter` of an ordered view has no order of its own, so
   `az('n').filter(f)` is refused too, and "first" sent the user the wrong
   way. A mirror moved, under a DOM list, to an unordered view with no
   arrival order throws, as the list would have been refused there (the
   first code let it move, and the list then showed each commit's rows as
   they came). The order is made where it is given out: a
   read sorts its rows (n log n for n rows), and each commit's rows are
   sorted once for all of the node's subscriptions, by item 1's
   translator, which a view with no arrival order has too. `data` 4's
   nodes pay one field check.
7. **Page cursors.** `data` has no paging (`page` is only a reserved
   name), so `data-backing.5`'s page cursor has nothing to cover in `data`
   yet; a paging verb, when one comes, gives its cursors as text keys
   *(added 2026-12-07, after step 2's review)*.

**The key cache.** Turning a row number into its text key reads the backing
(`keyOf`, or the key a `read` or `pass` fills). Each backed source keeps the
text keys it has seen in an array by row number, so a key is read from the
backing at most once per add of a row at that number, and never on an
update or a read *(reasoned: B6 keeps a number's key while `data` may hold
it)*. A notice that brings a row that was not there drops its number's
entry, so a reused place can never show an old key. A key is read only for
a row whose take makes a delta, or when a read or a view needs it: never
for a row that comes and goes within one take, or within the window a
read-again take covers. B6 is checked whenever a key is read. The array
costs one slot a row number seen, and keeps a removed row's key until its
number is reused *(changed 2026-12-07, after step 2's review: the first
text said "at most once", though a key is read again at each add at its
number; and a key was read at every notice, so a backing that answers no
key for a number `data` never held broke the source over a row that made
no delta)*.
*(Added 2026-12-07, before step 3's code.)* At the end of every take that
began while `data` did not listen (B7), before that take's commit, `data`
drops the whole cache: while nothing listens it holds no view keyed by row
numbers, and the backing need not tell it of a remove, so a place may have
gone to another key unseen (in a reference backing that frees places, a
lean notice brings no row before, so the entry would not drop). The next
listener's first state, when it comes from a `pass`, fills the cache
again; any key it does not fill is read from the backing (`keyOf`, or the
`read` of a read-again item) when a take makes a delta for its row.
*(Changed 2026-12-07, after step 3's review.)* `data` also drops the
whole cache whenever listening turns on: a backing may tell a window made
while nothing listened by `begin` and `end` alone, or not at all (B7), so
the end of a lean take is not always seen. When listening turns on no view
is keyed by row numbers, and every key after it comes from a pass, a read
or `keyOf`. A read-again item's key is the one its `read` fills, never the
cache's. "B6 is checked whenever a key is read" now holds of every key the
backing gives (section 3: each is text), and at a take's end no text key
may come at two numbers (B6's converse).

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
  *(Changed 2026-12-07, after step 3's review.)* `length()` with no
  function reads no field: it is in the list above only because it
  declares one, the empty list, and so makes no row whole. `keys()` reads
  no field either, but it declares the whole row today, as every other
  operator does: a saving left open (section 12).
- **Rows with only those fields.** While the source's fields are a list,
  each change record's `row` and `prev` hold only those fields, made by
  `data` from the whole bytes (the kernel's own cut of the bytes, flag bit
  4, is a proposal of fero's and not built). Such a row goes only to the
  listeners that declared its fields, by the rule above.
- **Reads are whole.** `get`, `[value]`, `each` and `snapshot` make whole
  rows. A view's first state is built from a `pass`, with whole rows.

*(Added 2026-12-07, before step 3's code: what the bullets above leave to
the code, settled here because each bends what a listener gets or what C6
counts.)*

- **Coming and going.** A source's listeners are its child nodes and its
  effects. A node comes when it is made on the source, or when a mirror is
  moved to the source; it goes when it is disposed (by hand, or by the
  scope it was made in), or when a mirror is moved away. An effect comes
  when it connects to the source itself (a sink, `connect`'s three forms,
  a path subscription on a row, `wireSink`, a DOM binding: each attaches
  to the node, section 5 item 1) and goes when it is disposed. A dedup
  cache hit makes no node, so no call. A node made, or an effect
  connected, in a scope that has already ended is disposed as it is made,
  so it makes no call either.
  When the source itself is disposed while it listens, `data` tells
  `listen(false, null)`. A broken source (section 4) makes no call to the
  backing at all after its fault, `listen` included.
  *(Added 2026-12-07, after step 3's review.)* A view whose making throws
  after it is linked (its first state runs the user's function, which
  throws) leaves nothing behind: the nodes made since the call began are
  disposed, so the source hears each leave (`listen(false, null)` when the
  view was its only listener, or the list as it was) and keeps no child
  that no handle can dispose. A plain source kept such a child in `data` 4
  too; over a backed source it kept the backing listening to whole rows
  for good. A reactive argument on another runtime is refused before its
  node is made, and `set()` on a disposed mirror throws.
  *(Added 2026-12-07, at the merge of `data` 4's `SCHEDULE_VERSION` 5
  work.)* A view that throws while a commit settles and is stopped (B2)
  is disposed, so it leaves as any disposed view does: the source hears
  the leave, and the fields it listens to are the others' again.
  *(Added 2026-12-07, with `data` 4's faults left open.)* A view whose
  rows come from a view that is disposed (by hand, by a scope's end, or
  stopped as above) is cut off, through views too (a union with any
  operand, an intersect or an except with its first), though no handle
  disposed it: it leaves every parent, so the source hears it leave as a
  disposed one, and it is told nothing more; its rows and keys throw when
  read (section 5 item 2), where over a plain source they give its last
  state. A view made over such a view is cut off as it is made, and the
  source never hears it come. A mirror is not cut off.
  *(Added 2026-12-07, after the recheck of data 4's faults left open.)*
  Over a backed source an intersect or an except is cut off with any
  operand, as a union is: over plain sources its other operands are read
  at their last state, as a dependency is, but over a backed source that
  state is keyed by row numbers, and a later take may give a gone row's
  number to another key, so it cannot decide which rows the view holds.
  A scope's end cuts off the views below each view it disposes at that
  dispose, those it disposes later among them, so each leaves the
  source's listeners then, once; its own dispose tells the source nothing
  more.
- **Which forms declare a field.** The field is given as text:
  `sum('price')`, `max('price')`, `some('active')`, `median('price')`,
  `percentile('price', 90)`. A field given as a handle (a reactive column
  of `sum`, `avg`, `max` or `min`) can change, so that listener reads the
  whole row; so does every form with no field (`sum()` reads the row
  itself). `length()` declares no field: an empty list.
- **The list.** `data` calls `listen(true, fields)` with the union as a
  list, each field once, in UTF-16 code unit order, and calls it again
  only when that set changes: a second `sum('price')`, or a `length()`
  beside it, makes no call; `listen(true, [])` with only `length()`.
- **How a row is cut.** Only a row that is an object (SHAPES 4 tag 8) is
  cut: it is made with those of its own fields that are in the list, in
  their order in the bytes, frozen; with none of them it is an empty
  object, and a field it lacks reads as on the whole row (an inherited
  name too: both are plain objects). Any other row (null, a boolean, a
  number, a text, an array, bytes) is made whole: a field read of it reads
  what the whole value holds (a text's `length`, an array's items), so a
  cut would change what the listener reads. Whether a change record's
  rows are cut is decided when the record is first read, by the source's
  fields then: the fields can change inside a take, as a listener comes or
  goes there. A cut skips the bytes of the fields it leaves out, refusing
  what the whole decode refuses (section 4).

## 7. What does not change

- `data` 4's sources, the `Store`, the lane, `ingest` and their costs.
- The SCHEDULE: no numbered clause changes for the backing.
  `SCHEDULE_VERSION` is 6: 5 from `data` 4's work merged into data 5
  (clauses 4 and 5), and 6 for the cut-off of the views whose rows come
  from a disposed one (clauses 2b, 4 and 7) and a mirror's move queued
  whole from an effect (clause 5), neither for the backing
  *(changed 2026-12-07, at the merge: it said the version stays 4; and
  after the review of data 4's faults left open: it said 5; and after its
  recheck: it named clause 5's sentence)*.
  A backed source keeps clauses 1 to 8 as a source does: one commit a take,
  reads as of the last commit, effects after operators, clause 7's attach,
  clause 8's legal batches (section 10, C3 runs the conformance checks over
  it), with the two parts the clauses themselves carve out for it
  *(added 2026-12-07, after the recheck of data 4's faults left open)*: a
  read of a disposed or cut-off view's rows or keys, and an attach on one,
  throws instead of giving its last state (clauses 2b and 7; section 5
  item 2), and an intersect or an except is cut off with any operand
  disposed (clause 4; section 6).
- The delta algebra (`contract/delta.ts`): a backed source emits the same
  add, update and remove, keyed by text key once outward.
- **`$()` on a runtime the caller passes** *(added 2026-12-07, at step 3,
  for fero's server design)*. `$(value, { runtime?, name? })` makes a
  plain source that commits on that `Runtime`, as `backed()` does, with
  that name in the graph; anything given as the runtime that is not a
  `Runtime` is refused, as `backed()` refuses it. So fero's simulator can
  hold three servers and their clients in one process, each client's
  `lane()` store on a runtime of its own; `lane()` and `ingest()` on such a
  source commit on its runtime, and a view over a source on one runtime
  and a source on another throws when it is made (section 2). The module's
  `batch()` and `runtime()` stay on the module's default runtime; a batch
  on another runtime is that runtime's own `batch(fn)`. With no second
  argument, `$()` is `data` 4's, path and cost.
- **The options are checked** *(added 2026-12-07, after step 3's
  review)*. `$(value, opts)` and `backed(backing, opts)` refuse, with a
  message: `opts` that is null or not a plain object; a `Runtime` passed in
  place of `opts` (the message says to pass `{ runtime }`); and a `name`
  that is not text. The shipped types refused all three already; a caller
  that is not type-checked got a source on the default runtime, a bare
  `TypeError`, or a name that is a number.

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
   number, the numbered domain on every node, the translator and every
   outward place of section 5 *(the translator's name changed 2026-12-07,
   after step 2's review)*, ties and orders by text key, the key cache,
   the type check.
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
  legal batches through `conformance/legality.ts`. *(Added 2026-12-07, at
  the merge of `data` 4's `SCHEDULE_VERSION` 5 work.)* Clause 4's views
  are isolated too: a `filter` whose function throws on a backed row
  leaves it out, the take commits, a sink on a sibling view is told, and
  the row's next notice, or read-again item, asks again (the row comes in
  once the function stops throwing); a sort whose comparator throws is
  stopped, the source stays usable, and its listening drops the sort's
  whole rows.
- **C4. Two numberings** (fero's `data-backing.5` check). Two reference
  backings hold the same rows and get the same writes in the same takes,
  but number the rows in two different orders. For every operator in the
  registry (with a field form where it has one, and a function form that
  reads the key), every read of section 5 item 2, and every subscription of
  item 1, built on each: the outputs are byte-equal, after the first state
  and after every take, each compared exactly *(changed 2026-12-07, after
  step 2's review: outputs with no order were compared as sets of text key
  and the row's JSON, ordered outputs and order deltas exactly)*. The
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
  *Changed 2026-12-07, after step 2's review, each change stricter.* A
  against B, every output is compared exactly, never as a set: what the
  paragraph above compares as sets (an unordered view's snapshot, `to()`'s
  object, the rows and records of one commit, `wireSink`'s other records)
  is compared in the order given, since item 6 gives every output one
  order. The reads are made after the first state and after each take,
  and also inside an open batch on the same runtime (`batch()` with a
  write to a plain control source, the reads made inside it) and from
  inside each take (after its first item, as C3's clause 2 test reads):
  A against B, exactly, each time. The subscriptions add `connect(obj,
  prop)` and a DOM text binding; a DOM `list` over an unordered view is
  refused on A and B (item 6), and the test checks that it is. The
  outputs add views over `group` and `distinct` (`limit`, `reverse`,
  `first()` and `last()`, `az` with ties, both `reduce` forms) and a union
  of a plain `group` view and a backed `group` view on one runtime, the
  plain one first. A against P stays as above: sets, ties left out. B's
  reference backing tells each take's rows in their numbers' order and A's
  in the order they changed, so the rows of one commit reach `data` in two
  orders too *(added 2026-12-07, as C4 was changed: the reference backing
  has the option, `tell`)*. Plants added: each read inside a batch giving row numbers or their order
  (an ordered view's tie, `distinct`'s pick, both `reduce` recomputes,
  `group`'s member names, `to()`, `keys()`); `connect(obj, prop)` reading
  keys by number; a set operator taking its arrival order from its first
  operand only; an output with no order given in row-number order (an
  unordered view's `[value]` or `each()`).
- **C5. The row number is not public.** A test reads the shipped
  `types/public.d.ts` and fails if `RowNumber` appears outside the three
  backing interfaces. *(Changed 2026-12-07, after step 2's review,
  stricter: the test first read the file line by line, and missed an
  indented declaration, one on `Teller`'s closing line, and
  `RowRead['num']`.)* It walks the file with the TypeScript compiler: it
  fails if any type outside the members of `RowBacking`, `RowRead` and
  `Teller` names `RowNumber`, or indexes into one of those three
  interfaces; comments do not count. The four type programs stay four;
  `check.public.ts` gains `backed()`, `RowBacking` and `versionOf` on a
  backed handle, with negatives (a write verb on a backed handle does not
  type-check).
- **C6. Listening.** `listen` is called exactly at the first listener's
  attach, the last one's leave and each change of fields: through views,
  sinks, `connect`, a mid-batch attach, a dispose, a scope's end and a
  dedup cache hit. A run where a listener attaches between two takes loses
  no change (B5). Counted: while nothing listens, a take makes no row and
  reads nothing from the backing; with only a `sum('price')` listening, no
  whole row is made. Plants: no `listen(false)` at the last leave; a
  projected row given to a sink; B5's read-again ignored.
  *How C6 runs (added 2026-12-07, before step 3's code; each part
  stricter than the text above).* **Counted calls.** The reference backing
  logs every `listen` call, and each test states the whole list it must
  see, through each way of section 6's coming and going: a view, a sink,
  `connect`'s record forms, `connect(obj, prop)`, a path subscription, a
  mid-batch attach inside a `batch()` and inside a take, a dispose by
  hand, a scope's end, a dedup cache hit, a mirror's move, a field
  aggregate beside a whole-row listener and each change of the list, and
  the source disposed. **The seeded run**, as C4 runs: two reference
  backings with two numberings (places freed and given again in half the
  runs) and a plain source get the same writes in the same takes. At
  random, between takes, views of several kinds (field aggregates among
  them, so the fields go from a list to the whole row and back) and
  subscriptions on the source and on views are made and disposed; inside
  takes, sinks and connects attach (clause 7 defers them to the take's
  commit) and views and subscriptions are disposed. So listening goes off
  and on, and B5's read-again takes come with rows. After every take: A
  and B byte-equal, every live output exactly (its reads, and each
  subscription's stream from its first state on), and A against the plain
  source as sets, by C4's rule. In the runs that do not overflow (half of
  them), views are made inside takes too: from inside a take, after its
  first item (between two notices, after a read-again item, or in a lean
  take), and from the take's commit hook (`Runtime.onCommit`, as the
  commit ends); the plain source makes them inside its batch and from its
  commit; each is compared as the other views are *(changed 2026-12-07,
  after the round's recheck: until then a view was never made inside a
  take there, and a view made inside an open batch, or between two notices
  of a take, was checked by hand; until step 3's review such a view took
  the batch twice, `data` 4's own fault, fixed in that round; the
  recheck after it found one more shape of it, a view over a reactive
  view after a write to its argument's source, and the next round's
  seeded run another, the same in a batch an effect queues, both fixed in
  that next round)*. **Counted rows.** A hook in the decoder counts each row it
  makes by its number of fields, and the backing counts every call: a take
  while nothing listens makes no row and no backing call; a take while
  only `sum('price')` and `length()` listen, over rows of three fields or
  more, makes no row of more than one field. Plants added: fields not
  widened when a whole-row listener joins; the key cache kept across a
  lean take (rows taken out and their places given to new keys over lean
  takes, then a path subscription on a new key, then a take that takes
  that row out: the subscription must be told of it).

- **C7. One notice a row** *(added 2026-12-23, at fero's SURFACE 5.15)*.
  Two reference backings get the same writes in the same takes, with the
  same numbering and options, one telling each take one notice a row (its
  default, B2) and one a notice a record (`notices: 'record'`), each under
  a backed source on a Runtime of its own, with the same listeners made
  and disposed at the same moments (object and function sinks, a sorted
  view, a field aggregate, a count, filters and a filter's sink). After
  every take, every listener's output on the two must be equal exactly:
  each sink's deltas (op, key, row, row before; a function sink's
  `c.diff` with each version, and `c.order`), every view's `[value]`, a
  sorted view's keys in order, and `versionOf` of every key. The seeds
  take listening off and on (lean takes in each of B7's modes, B5's
  read-again takes after them), tell rows in number order, number keys by
  a seeded permutation, give freed numbers to new keys and overflow; the
  writes put several records on one row in most takes, and make rows and
  take them out again, take rows out and make them again, and set rows
  back to their bytes before. Plants, each red: bit 2 dropped on every
  notice but a take's first (B4 breaks the source); a row made and taken
  out told as a remove (B3 breaks it); bit 3 kept from a row's first
  record when a later one changed it; a row's bytes and version from its
  first record. C2 runs each of its runs both ways too: told a notice a
  record its counts are those it gave before one notice a row came, and
  its floors are the same; told one notice a row it tells fewer notices
  with bit 3 or 5, so those two runs' floors for bit 5 are about half of
  what they give, as every floor there is, and its update of equal content
  is allowed on a key two or more changing records touched, as counted by
  the backing (a row's records fold into one notice now).

*Changed 2026-12-07, after step 3's review, each change stricter.*

- **The reference backing** gains two options. `lean: 'told' | 'unnamed'
  | 'silent'` is how a take made while nothing listens is told: with its
  lean notices (the default), with `begin` and `end` only, or not at all
  (B7). `overflow: n` tells every n-th take with rows some of its rows as
  read-again items, beside notices for the others (ROWSTORE part 5), in a
  lean take too; which rows is fixed by their text keys and the take's
  count, so two numberings given the same takes choose the same rows. And
  it switches to read-again for any take whose window was open while
  `data` did not listen at any moment since the take before (B5), not only
  for the take that turns listening on.
- **C2** also runs its seeded shapes with overflow on. Its first shape
  makes its empty take after the first listener, so that its takes are
  told in full from the first, as it was written for (with nothing
  listening at bind, step 3 had turned its first real take into a
  read-again one, so the shape ran what the second shape runs). Each take's
  batch is checked against the reads around it for exactly the keys its
  changing notices and its read-again items touched, in a mixed take too;
  an update of equal content passes, as before, only on a key two or more
  changing notices touched or a read-again item named. By hand: a read-again item's key comes from its read; a mixed take; a
  row told both as a notice and as a read-again item, and a row told twice
  as a read-again item, are refused (B5); a take made while nothing
  listens reads nothing, its read-again items included. Plants: a
  read-again item's key not taken from its read; a row told both ways
  taken; read-again items refused outside the take that turns listening
  on; a lean take that reads its read-again items.
- **C4** runs one seed in four with overflow on, so its operators meet
  read-again takes across two numberings.
- **C6**'s counted calls also cover the DOM's text and attribute bindings,
  `connectRecords` and `tap`, and a scope whose end disposes only nodes,
  with a node the last of them. Its seeded run sometimes holds two
  listeners of one kind (a dedup hit for a view), and runs under each lean
  mode and with overflow. Its key-cache hand tests run under each lean
  mode. "A take makes no row" counts the rows made around `data`'s work
  only (a take, a read): the reference backing decodes rows for its own
  writes. Plants: the key cache dropped only for the rows a lean take
  names (under the unnamed and silent modes an old key goes out); a
  scope's end that tells no node's leave.
- **By hand** (`seam/backed.test.ts`): listening that goes off and on
  between two takes, and inside one, gives the right outputs and does not
  break the source; a `listen` that throws breaks it, naming the error; a
  key at two numbers in one take breaks it; a key that is not text, from
  `keyOf`, `read`, `pass` or a read-again item's read, breaks it; a sink
  asked for inside a take whose commit is dropped is refused, naming the
  fault. *(Added 2026-12-07, at the merge of `data` 4's `SCHEDULE_VERSION`
  5 work.)* A commit is dropped there by a fault planted in a node's
  ingest, since a view's throw no longer drops one; a `filter`, `map` or
  compare filter whose function throws as a take's commit settles leaves
  its row out, names it by text key, and breaks nothing (any other
  operator that throws is stopped), a sink asked for inside such a take attaches
  as usual, and a reactive compare whose threshold throws leaves every
  row out and takes them back when the threshold moves again. The tests that step 3 turned into read-again or lean takes by
  accident (the clause-7 and clause-8 hand tests, C2's field write on a
  primitive row and its read after a take, and eight more) make their
  empty take after the first listener again, or gain a listener, and
  assert the kind of the take they are about, and so catch again the
  mistakes they were written for.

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
- **`keys()` declares the whole row**, though it reads no field: it could
  declare the empty list, as `length()` does *(added 2026-12-07, after
  step 3's review)*.
- `D1` and `D2` (path subscriptions, the handle as the lens) come after.

## 13. What `data` asks of fero

For fero's pages (their owners write them): B4's "no row before" as a
zero-length row before; B5, the take that turns listening on comes as
read-again; the reads `numOf` and `keyOf` beside SHAPES 10.1 call 6; the
`Teller` sequence of B2 as the shell's way to tell `data` a take, closed by
`end` or `abort` on every path; and B6's rule that a place goes to another
key only after the take that told its remove.

*(Added 2026-12-07, after step 3's review.)* B5 widened: any take whose
window was open while `data` did not listen, at any moment since the take
before (listening off and on again between two takes, as a re-render
makes it, or inside one), comes as read-again items for the rows its
window changed, not only the take that turns listening on; with call 7 as
one flag read per record, the records applied while it was off would
otherwise come as lean notices in a take `data` listens to. And B6's
converse: a key keeps its place within a take, so a key removed and added
again in one take comes back at the same row number.

*(Added 2026-12-23, at fero's SURFACE 5.15.)* fero's kernel now tells one
notice a row a take (its owner's answer to V5-72), with bit 2 and the row
before on each while `data` listens, and no notice for a row made and taken
out again in the take; B2 says so. `data` asks nothing new of it: its fold
is the one it had, and C7 holds that a take told either way gives every
listener the same.
