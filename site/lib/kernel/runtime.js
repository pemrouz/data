// kernel/runtime.ts — the commit machinery. SCHEDULE.md made executable.
//
// Two-phase batch commit; a bare write is a synchronous batch of one. All
// cascade state lives on this instance (no module globals) — multiple
// independent graphs per page, per-test isolated runtimes, worker-hosted
// graphs by construction.

                                                                                      
                                                                                       
import { isBackingFault } from './node.js'
import { translateEarly } from './textkeys.js'
import { partEscOf } from './pairkey.js'
                                           

                             
                      
                              
                                                                       
 

                                
                     
                                                 
                     
                                     
                         
 

const REENTRANCY_CAP = 1000

const byHeight = (a               , b               ) => a.height - b.height

export class Runtime {
  seq = 0
          batchDepth = 0
          flushing = false
          draining = false // executing ONE queued re-entrant write (apply directly)
          dirty                    = [] // array + per-source inDirty flag: no Set hashing/iterator on the hot path
  // re-entrant writes → next commit(s), FIFO (origin captured at issue time);
  // `from`: the source a queued write is to, which counts it (queued)
          queue                                                                                = []
          currentOrigin                     = null
          defaultOrigin              = Symbol('user')
          hooks = new Set                         ()
          registry = new Set                        ()
  // Views that failed during the current flush (clause 4, VERSION 5): the count
  // that names them in the flush's AggregateError, and this commit's rows a row
  // operator left out (node → the keys its function threw on + the first error),
  // reported once per view per commit.
          viewFailures = 0
          rowFaults                                                                = null
  // data 5 (BACKING.md section 4): the flush's errors while it runs (null
  // between flushes), the backed sources' faults among them (each named
  // once), and, while a commit runs, whether one is in flight and the
  // backed sources that broke in it with the nodes whose rows come from
  // them (null: none broke).
          errs                   = null
          faults = 0
          committing = false
          broke                            = null
  // While a commit's settle runs (its sources, then its views by height);
  // and while a copy is made of what nodes gave at their last commit
  // (lastReads, for a view cut off: kernel/node.ts keptThen), whether a
  // node that settled in the commit in flight has its batch undone.
          settling = false
          lastReading = false
          undoing = false
  // data 5: what connect(fn) and a loop hold and hand on a whole collection
  // in place of its lens (api/lens.ts heldFor), made once a link, as the
  // link is made. null: the lens. fero gives an object of the rows, so a
  // server's links read as its client's do. `keys` says what names a row
  // under the lens, which no read of the lens does: 1 its key; over rows in
  // two levels 'pair', its partition's key and its own, and 'part', its own
  // inside one partition.
           linked                                                                

  constructor(opts                                                                          = {}) {
    this.linked = opts.linked ?? null
  }

  // True during the apply phase of an open batch() — derived reads must
  // recompute pure (flush-on-read) rather than trust materialized state.
  get midBatch()          {
    return this.batchDepth > 0 && !this.lastReading
  }

  // Reads of what nodes gave at their last commit, for the copy a view cut
  // off keeps (kernel/node.ts keptThen): inside them no node pulls (each
  // gives the state it holds), and while a commit settles a node that has
  // settled in it has its batch undone (batchHere), unless the view the
  // copy is for gave a batch in it too: that batch, given to its effects
  // in this commit's effect phase, holds that commit's state. (A view data
  // stops there gave none: SCHEDULE clause 4.) Nothing is written inside
  // them.
  lastReads   (view               , fn         )    {
    const reading = this.lastReading
    const undoing = this.undoing
    this.lastReading = true
    this.undoing = this.settling && this._emitN.indexOf(view) < 0
    try {
      return fn()
    } finally {
      this.lastReading = reading
      this.undoing = undoing
    }
  }

  // Inside lastReads: whether a batch given in the commit whose settle runs
  // is undone (false: batchHere gives null for every node).
  get undoingNow()          {
    return this.undoing
  }

  // While a commit's settle runs: whether n gave a batch in it. A view
  // disposed or cut off since holds that commit's change (kernel/node.ts
  // rowsLive): a view below it that has not settled in it keeps a copy of
  // what n gave before it.
  gaveHere(n               )          {
    return this.settling && this._emitN.indexOf(n) >= 0
  }

  // Inside lastReads: the batch n gave in the commit whose settle runs, to
  // be undone; null when it gave none (or none is to be undone).
  batchHere(n               )                          {
    if (!this.undoing) return null
    const emitN = this._emitN
    for (let i = 0; i < emitN.length; i++) if (emitN[i] === n) return this._emitB[i]
    return null
  }

  // The seq to stamp on a subscription born NOW (DataNode.connect). During a
  // commit's effect phase the subscriber's init snapshot ALREADY contains
  // that commit (clause 4), so its entry must skip batch.seq === bornSeq —
  // without this, a sink connected from inside an effect (a row built during
  // an add whose template nests a list over another view that also changed
  // this commit) double-applied the current batch. During a drain (a queued
  // re-entrant write between commits) the snapshot predates the NEXT commit,
  // so 0 (never matches — seq starts at 1) is correct.
  connectSeq()         {
    return this.flushing && !this.draining ? this.seq : 0
  }

  // Clause-7 deferral for MID-BATCH attaches (attachSettled in node.ts). A
  // subscription created inside an open batch() must not snapshot the
  // half-applied batch and then receive that same batch's deltas (overlap),
  // nor snapshot early and miss post-attach writes from the same batch (a
  // gap). The whole attach (init snapshot + connect) is deferred into the
  // batch's own commit — after settle, before the effect phase — where the
  // init snapshot is the settled post-commit state and connectSeq() stamps
  // bornSeq = this commit, so delivery starts at the NEXT commit. A batch
  // that wrote nothing never commits; batch() drains the queue at close
  // against the unchanged state instead (≡ an outside-batch attach).
          attaches                        = null

  // data 5 (data-sink.4): what a node keeps only for its commit's effects (a
  // remove's version, the operand a union's removed row came from, the view
  // a mirror left), dropped when that commit ends: after its effects, or as
  // it unwinds. A node asks once a commit (endsWithCommit); null: none asked.
          ending                                   = null

  endsWithCommit(n                         )       {
    ;(this.ending ??= []).push(n)
  }

          endCommit()       {
    const e = this.ending
    if (e === null) return
    this.ending = null
    for (let i = 0; i < e.length; i++) e[i].commitEnded()
  }

  attachWhenSettled(run            )       {
    if (this.batchDepth === 0) {
      run()
      return
    }
    ;(this.attaches ??= []).push(run)
  }

  // Each deferred attach runs isolated, as an effect does (clause 4): one
  // that throws does not stop the ones after it; its error is collected.
          drainAttaches(errors           )       {
    const list = this.attaches 
    this.attaches = null
    for (const run of list) {
      try {
        run()
      } catch (e) {
        this.named(errors, e)
      }
    }
  }

  // data 4 (K3): the nodes made inside the open batch after a write above
  // them (DataNode.birth). Each settles at the batch's commit, whether a
  // parent's batch reaches it or not, from each parent's change since it was
  // made (DataNode.rebirth): the batch that commits next takes them.
          born                         = null
  // What a parent gave the nodes made over it inside the open batch, by
  // parent: while no write comes between two makings it gives the same, so
  // they share one copy (DataNode.birth). Dropped at every write (written)
  // and with the born list. And what each such parent gives at the commit,
  // by parent, once its own state is settled, with each birth's change
  // since, by birth (DataNode.rebirth): one copy and one batch for all the
  // born children that share a birth. Both null when empty.
  sharedBirths                                     = null
  sharedNow                              = null

  bornIn(n               )       {
    ;(this.born ??= []).push(n)
  }

          dropBorn()       {
    this.sharedBirths = null
    this.sharedNow = null
    const born = this.born
    if (born === null) return
    this.born = null
    for (let i = 0; i < born.length; i++) born[i].birth = null
  }

  register(node               )       {
    this.registry.add(new WeakRef(node))
  }

  // A row operator's function threw on one row during settle (filter/map —
  // clause 4, VERSION 5). The operator leaves the row out and carries on; the
  // runtime names it once per view per commit in the flush's AggregateError.
  // Only a view's settle calls this, and only commitOnce() calls settle,
  // inside a flush (a mid-batch read and a construction call the function
  // bare). A backed source's fault met inside the function (a read of the
  // source that broke it, BACKING.md section 4) leaves the row out the
  // same way, but the error the flush gives for it is the fault itself,
  // named once however many views met it: not "threw on row".
  rowThrew(node               , key        , e         )       {
    if (isBackingFault(e)) {
      this.named(this.errs , e)
      return
    }
    const f = (this.rowFaults ??= new Map()).get(node)
    if (f === undefined) this.rowFaults.set(node, { keys: [key], first: e })
    else f.keys.push(key)
  }

  // data 5 (BACKING.md section 4): a backed source broke, at its first
  // fault; `over` are the nodes whose rows come from it (cutOff). In a
  // commit, the fault never unwinds it: the fault joins the flush's errors
  // (once), none of these nodes is settled further in the commit and no
  // effect of the source or of one of them runs in it (no sink is told any
  // part of its change), and each that settled in it already, or was
  // settling, may hold part of that change: every read of it throws from
  // now on, naming the fault (spoiledBy). Every other node settles and
  // every other effect runs: the commit completes. Outside a commit the
  // read that met the fault throws it, and nothing else is left to do.
  sourceBroke(src               , over                          , fault       )       {
    if (!this.committing) return
    this.named(this.errs , fault)
    const seq = this.seq
    const broke = (this.broke ??= new Set())
    broke.add(src)
    for (let i = 0; i < over.length; i++) {
      const n = over[i]
      broke.add(n)
      if (n.settledSeq === seq) n.spoiledBy = src                        
      else {
        n.settledSeq = seq // not settled in this commit, if it waits on the agenda
        n.clearInputs()
      }
    }
  }

  // A node disposed while a commit is in flight (a view data stopped,
  // clause 4, or one a view's function or an effect disposed), and the
  // views cut off below it (DataNode.cutBelow): one waiting on the agenda
  // is not settled in it, and keeps its last state. One that settled in it
  // already keeps that commit.
  cutHere(over                          )       {
    if (!this.committing) return
    for (let i = 0; i < over.length; i++) this.cutOne(over[i])
  }

  cutOne(n               )       {
    if (!this.committing || n.settledSeq === this.seq) return
    n.settledSeq = this.seq
    n.clearInputs()
  }

  // Whether n is a backed source that broke in the commit in flight, or a
  // node whose rows come from one (its reads in that commit throw the
  // fault itself, so it is named once).
  brokeHere(n               )          {
    return this.broke !== null && this.broke.has(n)
  }

  // An error into the flush's errors, once: the same error met twice (a
  // backed source's fault, met by many views and translators in the commit
  // where it broke) is named once. A backed source's fault is counted as
  // one; true when e is new and is not one, for the caller to count it.
          named(errors           , e         )          {
    if (errors.includes(e)) return false
    errors.push(e)
    if (!isBackingFault(e)) return true
    this.faults++
    return false
  }

  graph()                  {
    const out                  = []
    for (const ref of this.registry) {
      const n = ref.deref()
      if (n === undefined || n.disposed) {
        this.registry.delete(ref)
        continue
      }
      out.push({
        id: n.id, kind: n.kind, op: n.opName,
        parents: n.parents.map((p) => p.id), height: n.height,
      })
    }
    return out
  }

  onCommit(hook                         )                      {
    this.hooks.add(hook)
    return { dispose: () => this.hooks.delete(hook) }
  }

  // ── the write protocol (hot path, zero closure allocation) ────────────────
  // A source checks canWriteNow(); if true it applies its mutation inline and
  // calls written(). If false (a write inside an effect), it queues a thunk —
  // the closure allocation is confined to the rare re-entrant path (clause 5).
  canWriteNow()          {
    return !this.flushing || this.draining
  }

  queueWrite(w            , from                         = null)       {
    this.queue.push({ origin: this.currentOrigin, w, from })
  }

  written(source                 )       {
    if (this.sharedBirths !== null) this.sharedBirths = null // a parent may give other rows now
    if (!source.inDirty) {
      source.inDirty = true
      this.dirty.push(source)
    }
    if (this.batchDepth === 0 && !this.flushing) this.flush()
  }

  batch   (fn         , origin              )    {
    if (this.flushing && !this.draining) {
      // batch() inside an effect: defer the whole batch as the next commit.
      // queue-shape regression (found by the types gate): this pushed a bare
      // closure into the {origin, w} queue — the drain's q.w() then crashed.
      this.queue.push({ origin: this.currentOrigin, w: () => this.batch(fn, origin), from: null })
      return undefined     
    }
    this.batchDepth++
    const prevOrigin = this.currentOrigin
    if (origin) this.currentOrigin = origin
    let own                        = null // fn's own throw
    try {
      return fn()
    } catch (e) {
      own = { e }
      throw e
    } finally {
      this.batchDepth--
      // Flush BEFORE restoring the origin — restoring first meant batch-level
      // origin tokens never stamped the commit (echo suppression silently
      // dead; found by the seam agent's round-trip test).
      try {
        if (this.batchDepth === 0 && !this.flushing) {
          if (this.dirty.length > 0) this.flush()
          // A write-free batch never committed: run deferred attaches now,
          // against the unchanged state, each isolated (clause 4), their
          // errors thrown together, as closeBatch() does. (When
          // this.flushing — a queued re-entrant batch closing mid-flush —
          // the enclosing flush loop drains them at the next commit's
          // settle boundary instead.) Before, the first that threw stopped
          // the rest: their handles looked live and never attached.
          if (this.attaches !== null) {
            const errors            = []
            this.drainAttaches(errors)
            if (errors.length > 0) throw new AggregateError(errors, `data: ${errors.length} attach(es) failed when the batch closed`)
          }
        }
      } catch (e) {
        // fn threw, and closing the batch threw too: neither is lost. The
        // two go together, fn's first, each as it was thrown (the close's
        // AggregateError, or the cascade cap's error, whole).
        if (own === null || own.e === e) throw e
        throw new AggregateError([own.e, e], 'data: the batch\'s function threw, and closing the batch threw too: both errors are here, the function\'s first')
      } finally {
        this.currentOrigin = prevOrigin
      }
    }
  }

  // ── a batch that spans two calls (data 5) ─────────────────────────────────
  // A backed source's take is told through its Teller in separate calls:
  // begin(), one call per notice, then end() (BACKING.md B2). The take must
  // be ONE commit, and the runtime must be mid-batch in between, so that an
  // attach made then defers to the commit (clause 7). openBatch() is
  // batch()'s entry and closeBatch() its exit, split in two. A take is never
  // told from inside a data call, so openBatch() refuses while a batch is
  // open or a commit is flushing. Nothing else calls these: batch() and the
  // write path are unchanged. `owner` (the backed source) is kept while the
  // batch is open, so a second source can tell why it was refused.
          span                = null

  get spanOwner()                {
    return this.span
  }

  openBatch(owner                = null)       {
    if (this.batchDepth !== 0 || this.flushing)
      throw new Error(
        'data: a batch that spans two calls opens only between commits — not inside batch(), not from an effect',
      )
    this.batchDepth = 1
    this.span = owner
  }

  // A write-free span commits nothing, so the attaches it deferred run here,
  // against the unchanged state. Each runs even if one before it threw; the
  // errors come back together (clause 4), as from a commit. `onDrop` is
  // told of each commit of the flush that does not complete (its seq and
  // error) as it is dropped, before the attaches deferred into it run: a
  // backed source records its fault there, so they are refused.
  closeBatch(onDrop                                                 = null)       {
    if (this.batchDepth !== 1) throw new Error('data: closeBatch() without its openBatch(), or with a batch() still open')
    this.batchDepth = 0
    this.span = null
    if (this.dirty.length > 0) this.flush(onDrop)
    // A span that commits nothing leaves its nodes as made: a node made in a
    // take read the backing, which shows the whole take from its begin (B1),
    // and the take changed nothing in the end, or data did not listen.
    this.dropBorn()
    if (this.attaches !== null) {
      const errors            = []
      this.drainAttaches(errors)
      if (errors.length > 0) throw new AggregateError(errors, `data: ${errors.length} attach(es) failed when the batch closed`)
    }
  }

  withOrigin   (origin             , fn         )    {
    const prev = this.currentOrigin
    this.currentOrigin = origin
    try {
      return fn()
    } finally {
      this.currentOrigin = prev
    }
  }

  // The first commit of the latest flush that did not complete (it unwound:
  // a source's settle or a node's ingest threw, or a backed source's fault
  // was met as the commit settled), with its error; null when every commit
  // of that flush completed. Only the kernel's tests read it: a backed
  // source learns that its take's commit was dropped from closeBatch()'s
  // onDrop, told as the commit is dropped (BACKING.md B2).
          drop                                                           = null

  get dropped()                                                           {
    return this.drop
  }

          flush(onDrop                                                 = null)       {
    this.flushing = true
    this.drop = null
    this.viewFailures = 0
    this.faults = 0
    const errors            = []
    this.errs = errors
    let drops = 0
    let writes = 0 // queued writes that threw
    try {
      let rounds = 0
      for (;;) {
        while (this.dirty.length > 0 || this.queue.length > 0) {
          ++rounds
          if (this.dirty.length === 0) {
            // The cycle cap (clause 5) fires only here, between commits: every
            // write so far has committed, so dropping the rest of the cascade
            // leaves nothing behind. It used to fire with the source still dirty
            // and the queue full, and the next write — on ANY source — resumed
            // the cycle and threw the same error. It counts each commit and
            // each queued write run, together (a cycle of one write per
            // commit stops after about half as many commits). The cap's
            // error is always thrown alone, never inside an AggregateError:
            // a consumer tells a cut write loop by that shape (fero's main
            // does). The errors the flush collected before it are kept
            // (clause 4) as its `cause`, one AggregateError of them. The
            // attaches asked for by a write-free queued batch that ran (no
            // commit came after it to run them) run first, each isolated,
            // against the settled state, their errors with the others; a
            // write one of them asks for is the cascade's, and is dropped
            // with the rest. They used to wait for a later commit.
            if (rounds > REENTRANCY_CAP) {
              this.dropQueue()
              if (this.attaches !== null) {
                this.drainAttaches(errors)
                this.dropQueue()
              }
              const msg = `data: re-entrant write cascade exceeded ${REENTRANCY_CAP} commits and queued writes, counted together — cycle?`
              if (errors.length === 0) throw new Error(msg)
              throw new Error(msg, {
                cause: new AggregateError(errors, `data: ${errors.length} error(s) in the flush before the cascade cap`),
              })
            }
            // Drain ONE queued re-entrant write per commit, FIFO (v2's transact
            // discipline: each queued write runs its own cascade).
            const q = this.queue.shift() 
            this.draining = true
            const prevO = this.currentOrigin
            this.currentOrigin = q.origin
            try {
              q.w()
            } catch (e) {
              // A queued write that throws (a write verb that refuses, as a
              // deep write at a missing path does; a queued batch whose
              // function throws, its writes before the throw kept) is caught
              // as a commit's throw is: its error kept with the others, and
              // the rest of the queue drains on, in order (clause 5). It
              // used to leave the flush at once, the rest of the queue
              // stranded until a later write and the errors before it lost.
              if (this.named(errors, e)) writes++
            } finally {
              this.currentOrigin = prevO
              this.draining = false
            }
            continue
          }
          try {
            this.commitOnce(errors)
          } catch (e) {
            // The commit did not complete. Clear what it left, keep its error
            // with the others and go on: errors collected earlier in this
            // flush are not lost (clause 4), and the write queue still drains
            // in order, each queued write its own commit (clause 5).
            this.dropCommit(errors)
            if (this.named(errors, e)) drops++
            if (this.drop === null) this.drop = { seq: this.seq, error: e }
            if (onDrop !== null) onDrop(this.seq, e)
          }
        }
        // No commit is left to come in this flush, so no birth can wait for
        // one: a batch queued by an effect that wrote nothing, before a queued
        // write that changed nothing, leaves its views' births (and a copy of
        // a parent's rows) here. The cap drops them itself (dropQueue).
        this.dropBorn()
        // A write-free queued batch can leave deferred attaches with nothing
        // left to commit — run them against the settled end-of-flush state.
        if (this.attaches !== null) this.drainAttaches(errors)
        // Such an attach may queue a write (its init writes, or opens a
        // batch): it runs now, in this flush, as any queued write does
        // (clause 5). It used to wait in the queue for a later write.
        if (this.dirty.length === 0 && this.queue.length === 0) break
      }
    } finally {
      this.flushing = false
      this.errs = null
    }
    if (errors.length > 0) {
      // One commit that did not complete, or one queued write that threw,
      // and nothing else: its error as it was thrown. Otherwise clause 4's
      // AggregateError, of every error in the order they came, each once,
      // its message counting the views that failed (stopped, or rows left
      // out), the commits that did not complete, the queued writes that
      // threw, the backed sources that broke (each named by its fault,
      // once: BACKING.md section 4) and the rest (effects, attaches).
      if (drops + writes === 1 && errors.length === 1) throw errors[0]
      const views = this.viewFailures
      const faults = this.faults
      const fx = errors.length - views - drops - writes - faults
      const failed =
        views === 0 ? `${fx} effect(s)` : fx === 0 ? `${views} view(s)` : `${views} view(s) and ${fx} effect(s)`
      if (drops === 0 && writes === 0 && faults === 0) throw new AggregateError(errors, `data: ${failed} failed during commit`)
      const parts           = []
      if (drops > 0) parts.push(`${drops} commit(s) did not complete`)
      if (writes > 0) parts.push(`${writes} queued write(s) threw`)
      if (faults > 0) parts.push(`${faults} backed source(s) broke`)
      if (views + fx > 0) parts.push(`${failed} failed`)
      throw new AggregateError(errors, `data: ${errors.length} error(s) during commit: ${parts.join(', ')}`)
    }
  }

  // The cycle cap (clause 5, VERSION 5) drops the rest of the cascade, and
  // with it what the cascade left for a commit that will not come: each
  // dropped write's count on its source (SourceNode.queued, which makes a
  // view made in a batch over it keep a birth), and the births of the views
  // made in a queued batch that ran before a write the cap dropped. No
  // queued write and no birth waits after the cap, nor an attach (flush runs
  // those first).
          dropQueue()       {
    const q = this.queue
    this.queue = []
    for (let i = 0; i < q.length; i++) {
      const from = q[i].from
      if (from !== null) from.queued--
    }
    this.dropBorn()
  }

  // Reused per-commit scratch (cleared after each commit; commits never nest).
          _emitN                  = []
          _emitB                     = []
          _agenda                  = []
          _fx                     = []

  // A commit unwound: a throw from data's own commit work in commitOnce (a
  // source's settle, or a node's ingest; a view's own throw and an effect
  // are isolated there, clause 4, VERSION 5, and a backed source's fault
  // never unwinds it, BACKING.md section 4). Without this the scratch above,
  // the nodes' inputs and the dirty list kept the commit that threw, and
  // every later commit, of any source, met it again and threw too. Clear
  // what the commit left, so the next commit starts clean; flush() keeps
  // the error and goes on, and throws it at its end. Nothing is rolled
  // back: the views of the commit that threw may be left part-settled (a
  // node that settled before the throw holds the change, one after it does
  // not; its effects do not run; a node made inside the batch that had not
  // settled keeps the state it was made with; a row a filter or map left
  // out stays out until it changes).
  //
  // A source the commit had not settled yet (the commit unwound while the
  // sources settled, before its turn: still flagged inDirty, as commitOnce
  // clears the flag of each as it settles it) keeps its pending changes and
  // stays dirty, so it commits next, in this flush, before any queued
  // write. The nodes made inside the batch keep their births for that
  // commit, which takes them: a birth is right only until the next commit,
  // since a view made after the flush starts from the source's rows, which
  // hold the pending change. (Before, such a source was taken off the dirty
  // list and its change waited for its next write, while the births were
  // dropped: that commit gave a view made in the batch the batch again, and
  // a view made in between had it twice.) When every source had settled,
  // no commit is left for the births, and they go with the commit. The
  // write queue drains after it as after any commit, and deferred attaches
  // run at the next commit of this flush, or at its end.
          dropCommit(errors           )       {
    this.committing = false
    this.settling = false
    this.broke = null
    const dirty = this.dirty
    let left = 0
    for (let i = 0; i < dirty.length; i++) if (dirty[i].inDirty) dirty[left++] = dirty[i]
    dirty.length = left
    const agenda = this._agenda
    for (let i = 0; i < agenda.length; i++) {
      // (A node's settledSeq is left as it is: it holds this commit's seq,
      // or its negative, and every later commit has a greater seq, so it
      // never matches one.)
      agenda[i].clearInputs()
      if (left === 0) agenda[i].birth = null
    }
    agenda.length = 0
    if (left === 0) this.dropBorn()
    else {
      // A guard: a stale shared birth matters only if a node is made in a batch before the next commit (none can be today).
      this.sharedBirths = null
      this.sharedNow = null
    }
    // rows a filter or map left out before the unwind stay out (nothing is
    // rolled back): they are named with the other errors
    if (this.rowFaults !== null) this.reportRows(errors)
    this._emitN.length = 0
    this._emitB.length = 0
    this._fx.length = 0
    this.endCommit()
  }

  // A source's batch cut by partition (data 5, D3): each delta's partition
  // found by a scan of its joined key to the separator (kernel/pairkey.ts),
  // then one lookup; a partition node is handed only its partition's
  // deltas, in their order, and the source's own batch when they are all of
  // it. A partition with no node is passed by.
  // A backed source's deltas are keyed by row number: each one's partition
  // comes from the key cache (filled at the take's end), by the family's
  // partIdOf.
          toParts(s                 , pn                            , batch                  , seq        )       {
    const rows = batch.rows
    const pair = s.numbered ? ((s.domain             ).pair            ) : null
    if (rows.length === 1) {
      const k = rows[0].key
      const c = pn.get(pair === null ? partEscOf(k          ) : pair.partIdOf(k))
      if (c !== undefined) this.toPart(c, s, batch, seq)
      return
    }
    let by                                             = null
    for (let i = 0; i < rows.length; i++) {
      const k = rows[i].key
      const c = pn.get(pair === null ? partEscOf(k          ) : pair.partIdOf(k))
      if (c === undefined) continue
      by ??= new Map()
      const rs = by.get(c)
      if (rs === undefined) by.set(c, [rows[i]])
      else rs.push(rows[i])
    }
    if (by === null) return
    for (const [c, rs] of by)
      this.toPart(c, s, rs.length === rows.length ? batch : { seq: batch.seq, origin: batch.origin, rows: rs, order: undefined, scalar: undefined }, seq)
  }

          toPart(c               , s                 , b                  , seq        )       {
    c.ingest(s, b)
    if (c.settledSeq !== seq && c.settledSeq !== -seq) {
      c.settledSeq = -seq
      this._agenda.push(c)
    }
  }

          commitOnce(errors           )       {
    const seq = ++this.seq
    const origin = this.currentOrigin ?? this.defaultOrigin
    this.committing = true
    this.settling = true

    const measure = this.hooks.size > 0
    const stats                                                      = measure ? [] : null
    // Parallel arrays of (node, batch) in settle order — the effect phase.
    const emitN = this._emitN
    const emitB = this._emitB
    const agenda = this._agenda
    const fx = this._fx

    // A commit that unwinds leaves nothing behind: flush() catches it and
    // dropCommit() clears this scratch, the dirty list and the nodes' inputs.
    // Views and effects are isolated below (clause 4, VERSION 5), and a
    // backed source's fault never unwinds it (BACKING.md section 4:
    // sourceBroke), so only data's own commit work can: a source's settle,
    // or a node's ingest of its parent's batch (no in-tree one throws).

    // Settle sources first (height 0), seeding the agenda with children.
    // (settledSeq doubles as the enqueued-marker: enqueue sets it to -seq.)
    const dirty = this.dirty
    for (let di = 0; di < dirty.length; di++) {
      const s = dirty[di]
      s.inDirty = false
      const t0 = measure ? performance.now() : 0
      const batch = s.settle(seq, origin)
      if (batch === null) continue
      if (stats) stats.push({ id: s.id, deltas: countDeltas(batch), ms: performance.now() - t0 })
      emitN.push(s)
      emitB.push(batch)
      const kids = s.children
      for (let ki = 0; ki < kids.length; ki++) {
        const c = kids[ki]
        c.ingest(s, batch)
        if (c.settledSeq !== seq && c.settledSeq !== -seq) {
          c.settledSeq = -seq
          agenda.push(c)
        }
      }
      // data 5, D3: a source of rows in two levels, plain or backed, hands
      // each of its partition nodes its partition's deltas (one check a
      // commit when it has none; null on a source of one level)
      const pn = s.partNodes
      if (pn != null) this.toParts(s, pn, batch, seq)
    }
    dirty.length = 0

    // data 4 (K3): the nodes made inside the batch after a write above them
    // settle at its commit, a parent's batch or not (DataNode.rebirth).
    const born = this.born
    this.sharedBirths = null
    if (born !== null) {
      this.born = null
      for (let i = 0; i < born.length; i++) {
        // One disposed, or cut off from a broken source, since it was made
        // has no birth now: it is not settled. (It has no inputs either, and
        // data's own views give nothing with none; but a node class made
        // outside data, on the exported DataNode, need not.)
        const n = born[i]
        if (n.birth === null) continue
        if (n.settledSeq !== -seq) {
          n.settledSeq = -seq
          agenda.push(n)
        }
      }
    }

    // Propagate in topological order by height (stable for equal heights).
    agenda.sort(byHeight)
    for (let i = 0; i < agenda.length; i++) {
      const n = agenda[i]
      if (n.settledSeq === seq) continue
      n.settledSeq = seq
      const t0 = measure ? performance.now() : 0
      let out                         
      try {
        // made inside the batch: each parent's change since, or nothing to do
        if (born !== null && n.birth !== null && !n.rebirth(seq, origin)) continue
        out = n.settle(seq, origin)
      } catch (e) {
        // Operators are exception-isolated like effects (clause 4, VERSION
        // 5). A view whose settle threw stopped mid-update, so its state
        // can't be trusted: it stops for good (disposed, as if its owner had
        // called dispose()). Every other node still settles, every effect
        // still runs, and the failure joins the flush's AggregateError. A
        // view made in the batch is isolated the same way, its rebirth too.
        // A backed source's fault met as the view read it (BACKING.md
        // section 4) is the backing's: the source broke where the view met
        // it (sourceBroke named it). A view whose rows come from that
        // source is left as it is, its reads throwing the fault; any other
        // is stopped as for any throw, the flush's error for it the fault
        // itself, named once.
        n.clearInputs()
        if (isBackingFault(e)) {
          this.named(errors, e)
          if (!this.brokeHere(n)) this.stopQuietly(n, errors)
          continue
        }
        this.stopView(n, e, errors)
        continue
      }
      n.clearInputs()
      if (out === null) continue
      if (stats) stats.push({ id: n.id, deltas: countDeltas(out), ms: performance.now() - t0 })
      emitN.push(n)
      emitB.push(out)
      const kids = n.children
      for (let ki = 0; ki < kids.length; ki++) {
        const c = kids[ki]
        c.ingest(n, out)
        if (c.settledSeq !== seq && c.settledSeq !== -seq) {
          c.settledSeq = -seq
          // Insert maintaining height order beyond the current cursor.
          let j = agenda.length
          while (j > i + 1 && agenda[j - 1].height > c.height) j--
          agenda.splice(j, 0, c)
        }
      }
    }

    this.sharedNow = null // the born nodes have taken their parents' change
    this.settling = false

    // Rows a filter/map left out this commit: one error per view.
    if (this.rowFaults !== null) this.reportRows(errors)

    // A numbered node's subscriptions are given its batch through its
    // translator (kernel/textkeys.ts), which makes a backed source's rows
    // from bytes and reads text keys: a backed source's fault can be met
    // there. So each such batch is made here, before any attach or effect
    // runs: a fault met then breaks the source before any sink of its
    // family is told part of its change (BACKING.md section 4). So are the
    // deltas its path readers are given and the list of readers to tell
    // (kernel/paths.ts: text keys, the rows of the keys they hold made). A
    // data 4 node pays one field check.
    for (let i = 0; i < emitN.length; i++) {
      const n = emitN[i]
      if (n.domain === null || !n.numbered || this.brokeHere(n)) continue
      try {
        if (n.effects.length > 0) translateEarly(n, emitB[i])
        if (n.paths !== null) n.paths.collect(emitB[i], seq)
      } catch (e) {
        this.named(errors, e)
      }
    }

    // Mid-batch attaches (clause 7): run after settle, before effects — the
    // init snapshot is this commit's settled state, connectSeq() stamps
    // bornSeq = seq so the effect loop below skips this batch for them.
    // Exception-isolated like effects (clause 4).
    if (this.attaches !== null) this.drainAttaches(errors)

    // Effect phase: after ALL operator state is settled (clause 4), in
    // topological order, exception-isolated. Each node's effects run off a
    // SNAPSHOT (reused scratch): an effect that disposes a sibling
    // subscription splices the live array, and pre-snapshot that shifted the
    // cursor so the next sink silently skipped the commit. Tombstoned
    // (dead) entries are skipped; entries born THIS commit (bornSeq === seq)
    // are skipped too — their init snapshot already contains it.
    for (let i = 0; i < emitN.length; i++) {
      const n = emitN[i]
      const effects = n.effects
      const paths = n.paths
      const batch = emitB[i]
      if (effects.length === 0) {
        if (paths === null) continue
        // a plain node's one-row batch with path readers only (the most
        // common such commit): the index's filter says at once that no
        // reader holds the row, with no call of withPaths (data 5, D1)
        if (paths.dom === null && batch.rows.length === 1 && !paths.mayHold(batch.rows[0].key)) continue
      }
      fx.length = 0
      // Filter AT PUSH time (W8/B4): dead, born-this-commit, and
      // origin-suppressed entries never enter the snapshot — a fully
      // suppressed fan-out (a replication peer applying its own origin with
      // N subscribers) costs N identity compares and ZERO pushes, the
      // clause-6 "one compare per sink" promise made literal. These three
      // predicates are immutable for the duration of the batch; only `dead`
      // can change mid-phase (an effect disposing a sibling), so it alone is
      // re-checked in the run loop below.
      for (let ei = 0; ei < effects.length; ei++) {
        const entry = effects[ei]
        if (entry.dead === true || entry.bornSeq === seq) continue
        if (entry.origin !== null && entry.origin === batch.origin) continue // echo suppression
        fx.push(entry)
      }
      // A node with path readers (data 5, D1): its effects and the readers
      // of the keys the batch touched, merged by attach stamp.
      if (paths !== null) {
        this.withPaths(n, paths, batch, seq, fx, errors)
        continue
      }
      for (let ei = 0; ei < fx.length; ei++) {
        const entry = fx[ei]
        if (entry.dead === true) continue // tombstoned by an earlier effect this phase
        // a backed source that broke in this commit (before this effect, or
        // as an effect before it ran), or a node whose rows come from one:
        // none of its effects runs (BACKING.md section 4)
        if (this.broke !== null && this.broke.has(n)) break
        try {
          entry.apply(batch)
        } catch (e) {
          this.named(errors, e)
        }
      }
    }
    fx.length = 0
    emitN.length = 0
    emitB.length = 0
    agenda.length = 0

    if (stats) {
      const info             = { seq, origin, nodes: stats }
      for (const h of this.hooks) {
        try {
          h(info)
        } catch (e) {
          this.named(errors, e)
        }
      }
    }
    this.endCommit()
    this.committing = false
    this.broke = null
  }

  // The effect phase of a node with path readers (kernel/paths.ts): its
  // effects (fx, filtered as above, in stamp order) and the readers batch
  // tells (found by key, filtered the same way, in stamp order), told in
  // one order, the order they attached, as when each reader was an effect.
  // dead is checked again at each turn (a reader or effect before it may
  // dispose it); a backed source that breaks stops them all (BACKING.md
  // section 4); each is isolated (clause 4).
          withPaths(n               , paths                , batch                  , seq        , fx                    , errors           )       {
    const broke = this.broke
    if (broke !== null && broke.has(n)) {
      paths.done()
      return
    }
    let k = 0
    try {
      k = paths.collect(batch, seq)
    } catch (e) {
      this.named(errors, e) // a numbered node's key or row (made in the early pass, unless the index is newer)
    }
    const told = paths.told
    const deltas = paths.deltas
    let ei = 0
    let ri = 0
    while (ri < k || ei < fx.length) {
      if (ri < k && (ei === fx.length || told[ri].at < (fx[ei].at          ))) {
        const r = told[ri]
        const d = deltas[ri]
        ri++
        if (r.dead) continue
        if (this.broke !== null && this.broke.has(n)) break
        try {
          // a key's reader is given its delta; a partition's (data 5, D3)
          // its partition's batch
          ;(r                                              ).tell(d, batch.origin)
        } catch (e) {
          this.named(errors, e)
        }
      } else {
        const entry = fx[ei++]
        if (entry.dead === true) continue
        if (this.broke !== null && this.broke.has(n)) break
        try {
          entry.apply(batch)
        } catch (e) {
          this.named(errors, e)
        }
      }
    }
    paths.done()
  }

  // A view whose settle met a backed source's fault, whose rows come from
  // elsewhere: stopped as for any throw (clause 4), the fault, named
  // already, its only error.
          stopQuietly(n               , errors           )       {
    try {
      n.dispose()
    } catch (d) {
      this.named(errors, d)
    }
  }

  // A view whose settle threw: name it in the flush's errors and stop it.
          stopView(n               , e         , errors           )       {
    this.viewFailures++
    errors.push(
      new Error(
        `data: ${n.opName} view threw during a commit and is stopped (disposed) — the other views and effects still updated; the views whose rows come from it are cut off with it`,
        { cause: e },
      ),
    )
    try {
      n.dispose()
    } catch (d) {
      errors.push(d)
    }
  }

  // One error per view whose function threw on rows this commit: which rows,
  // and that they stay out until they change. `cause` is the first throw.
          reportRows(errors           )       {
    for (const [n, f] of this.rowFaults ) {
      this.viewFailures++
      const { shown: k, fault } = keysShown(n, f.keys)
      const shown = k.slice(0, 3).join(', ') + (k.length > 3 ? `, and ${k.length - 3} more` : '')
      // the backing failed to name a row (BACKING.md section 3): the source
      // broke there, and its fault is named once, before this error
      if (fault !== null) this.named(errors, fault)
      errors.push(
        new Error(
          k.length === 1
            ? `data: ${n.opName} threw on row ${shown} — left out of that view until the row changes`
            : `data: ${n.opName} threw on ${k.length} rows (${shown}) — left out of that view until they change`,
          { cause: f.first },
        ),
      )
    }
    this.rowFaults = null
  }
}

// The keys of rows a view left out, as its error names them (each as
// JSON). Over a backed source a node's keys are row numbers, which never
// leave data, and its rows have no arrival order (BACKING.md section 5): so
// its text keys, in text order (UTF-16 code units), the same on every
// numbering. The keys a commit's views meet are mostly in the source's key
// cache, but not always: a user function may drop it as the commit settles
// (by disposing the source's last listener and making a new one). A key
// not there is read from the backing; if that read fails (its keyOf()
// throws, or gives no text: B6), the source breaks there, the row is named
// as one the backing could not name, after the others, and the fault is
// given back so the flush names the break, once. It is not thrown: this
// runs as a commit that unwound is dropped too, where nothing may throw.
function keysShown(n               , keys          )                                      {
  if (!n.noArrival) return { shown: keys.map((k) => JSON.stringify(k)), fault: null }
  const d = n.domain
  // data 5, D3: a row of a family of rows in two levels is named by its
  // pair, in pair order
  const pair = d?.pair
  if (pair !== undefined) {
    const ks = [...keys].sort((a, b) => {
      const x = pair.orderOf(a)
      const y = pair.orderOf(b)
      return x < y ? -1 : x > y ? 1 : 0
    })
    return { shown: ks.map((k) => JSON.stringify([pair.partOf(k), (d             ).textOf(k)])), fault: null }
  }
  const text           = []
  let unnamed = 0
  let fault          = null
  for (const k of keys) {
    if (d === null) {
      text.push(String(k))
      continue
    }
    try {
      text.push(d.textOf(k))
    } catch (e) {
      unnamed++
      if (fault === null) fault = e
    }
  }
  text.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const shown = text.map((t) => JSON.stringify(t))
  for (let i = 0; i < unnamed; i++) shown.push('a row the backing could not name')
  return { shown, fault }
}

function countDeltas(b                  )         {
  return b.rows.length + (b.order?.length ?? 0) + (b.scalar ? 1 : 0)
}
