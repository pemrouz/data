// kernel/runtime.ts — the commit machinery. SCHEDULE.md made executable.
//
// Two-phase batch commit; a bare write is a synchronous batch of one. All
// cascade state lives on this instance (no module globals) — multiple
// independent graphs per page, per-test isolated runtimes, worker-hosted
// graphs by construction.

                                                                            
                                                                  

                             
                      
                              
                                                                       
 

                                
                     
                                                 
                     
                                     
                         
 

const REENTRANCY_CAP = 1000

const byHeight = (a               , b               ) => a.height - b.height

export class Runtime {
  seq = 0
          batchDepth = 0
          flushing = false
          draining = false // executing ONE queued re-entrant write (apply directly)
          dirty                    = [] // array + per-source inDirty flag: no Set hashing/iterator on the hot path
          queue                                                  = [] // re-entrant writes → next commit(s), FIFO (origin captured at issue time)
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

  // True during the apply phase of an open batch() — derived reads must
  // recompute pure (flush-on-read) rather than trust materialized state.
  get midBatch()          {
    return this.batchDepth > 0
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

  attachWhenSettled(run            )       {
    if (this.batchDepth === 0) {
      run()
      return
    }
    ;(this.attaches ??= []).push(run)
  }

          drainAttaches(errors                  )       {
    const list = this.attaches 
    this.attaches = null
    for (const run of list) {
      if (errors === null) run()
      else
        try {
          run()
        } catch (e) {
          errors.push(e)
        }
    }
  }

  register(node               )       {
    this.registry.add(new WeakRef(node))
  }

  // Undo a construction that threw: dispose every node of this runtime built at
  // or after `mark` (an id watermark, nextNodeIdMark() in node.ts). DataNode's
  // constructor attaches to the parents BEFORE the subclass seeds, so a view
  // whose function threw while seeding stayed attached with nobody holding it:
  // it settled on every later commit and ran that function again.
  disposeSince(mark        )       {
    for (const ref of this.registry) {
      const n = ref.deref()
      if (n !== undefined && n.id >= mark && !n.disposed) n.dispose()
    }
  }

  // A row operator's function threw on one row during settle (filter/map —
  // clause 4, VERSION 5). The operator leaves the row out and carries on; the
  // runtime names it once per view per commit in the flush's AggregateError.
  // Outside a flush (a mid-batch read, a construction) nothing calls this.
  rowThrew(node               , key        , e         )       {
    if (!this.flushing) throw e
    const f = (this.rowFaults ??= new Map()).get(node)
    if (f === undefined) this.rowFaults.set(node, { keys: [key], first: e })
    else f.keys.push(key)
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

  queueWrite(w            )       {
    this.queue.push({ origin: this.currentOrigin, w })
  }

  written(source                 )       {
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
      this.queue.push({ origin: this.currentOrigin, w: () => this.batch(fn, origin) })
      return undefined     
    }
    this.batchDepth++
    const prevOrigin = this.currentOrigin
    if (origin) this.currentOrigin = origin
    try {
      return fn()
    } finally {
      this.batchDepth--
      // Flush BEFORE restoring the origin — restoring first meant batch-level
      // origin tokens never stamped the commit (echo suppression silently
      // dead; found by the seam agent's round-trip test).
      try {
        if (this.batchDepth === 0 && !this.flushing) {
          if (this.dirty.length > 0) this.flush()
          // A write-free batch never committed: run deferred attaches now,
          // against the unchanged state. (When this.flushing — a queued
          // re-entrant batch closing mid-flush — the enclosing flush loop
          // drains them at the next commit's settle boundary instead.)
          if (this.attaches !== null) this.drainAttaches(null)
        }
      } finally {
        this.currentOrigin = prevOrigin
      }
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

          flush()       {
    this.flushing = true
    this.viewFailures = 0
    const errors            = []
    try {
      let rounds = 0
      while (this.dirty.length > 0 || this.queue.length > 0) {
        ++rounds
        if (this.dirty.length === 0) {
          // The cycle cap (clause 5) fires only here, between commits: every
          // write so far has committed, so dropping the rest of the cascade
          // leaves nothing behind. It used to fire with the source still dirty
          // and the queue full, and the next write — on ANY source — resumed
          // the cycle and threw the same error.
          if (rounds > REENTRANCY_CAP) {
            this.queue.length = 0
            throw new Error(`data: re-entrant write cascade exceeded ${REENTRANCY_CAP} commits — cycle?`)
          }
          // Drain ONE queued re-entrant write per commit, FIFO (v2's transact
          // discipline: each queued write runs its own cascade).
          const q = this.queue.shift() 
          this.draining = true
          const prevO = this.currentOrigin
          this.currentOrigin = q.origin
          try {
            q.w()
          } finally {
            this.currentOrigin = prevO
            this.draining = false
          }
          continue
        }
        this.commitOnce(errors)
      }
      // A write-free queued batch can leave deferred attaches with nothing
      // left to commit — run them against the settled end-of-flush state.
      if (this.attaches !== null) this.drainAttaches(errors)
    } finally {
      this.flushing = false
    }
    if (errors.length > 0) {
      const views = this.viewFailures
      const fx = errors.length - views
      throw new AggregateError(
        errors,
        views === 0
          ? `data: ${fx} effect(s) failed during commit`
          : `data: ${views} view(s)${fx > 0 ? ` and ${fx} effect(s)` : ''} failed during commit`,
      )
    }
  }

  // Reused per-commit scratch (cleared after each commit; commits never nest).
          _emitN                  = []
          _emitB                     = []
          _agenda                  = []
          _fx                     = []

          commitOnce(errors           )       {
    const seq = ++this.seq
    const origin = this.currentOrigin ?? this.defaultOrigin

    const measure = this.hooks.size > 0
    const stats                                                      = measure ? [] : null
    // Parallel arrays of (node, batch) in settle order — the effect phase.
    const emitN = this._emitN
    const emitB = this._emitB
    const agenda = this._agenda
    const fx = this._fx

    // A commit leaves nothing behind, however it ends. A throw used to escape
    // with the scratch below still full — the next commit, on ANY source,
    // re-settled the stale agenda (re-running the function that threw) and
    // re-delivered the stale emit lists: one bad filter stopped every later
    // write in the process. Views and effects are isolated below, so only an
    // internal fault can still unwind this far; `done` keeps the cleanup off
    // the hot path.
    let done = false
    try {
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
      }
      dirty.length = 0

      // Propagate in topological order by height (stable for equal heights).
      agenda.sort(byHeight)
      for (let i = 0; i < agenda.length; i++) {
        const n = agenda[i]
        if (n.settledSeq === seq) continue
        n.settledSeq = seq
        const t0 = measure ? performance.now() : 0
        let out                         
        try {
          out = n.settle(seq, origin)
        } catch (e) {
          // Operators are exception-isolated like effects (clause 4, VERSION
          // 5). A view whose settle threw stopped mid-update, so its state
          // can't be trusted: it stops for good (disposed, as if its owner had
          // called dispose()). Every other node still settles, every effect
          // still runs, and the failure joins the flush's AggregateError.
          n.clearInputs()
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
      // Rows a filter/map left out this commit: one error per view.
      if (this.rowFaults !== null) this.reportRows(errors)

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
        const effects = emitN[i].effects
        if (effects.length === 0) continue
        const batch = emitB[i]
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
        for (let ei = 0; ei < fx.length; ei++) {
          const entry = fx[ei]
          if (entry.dead === true) continue // tombstoned by an earlier effect this phase
          try {
            entry.apply(batch)
          } catch (e) {
            errors.push(e)
          }
        }
      }
      done = true
    } finally {
      if (!done) this.abandon()
      fx.length = 0
      emitN.length = 0
      emitB.length = 0
      agenda.length = 0
    }

    if (stats) {
      const info             = { seq, origin, nodes: stats }
      for (const h of this.hooks) {
        try {
          h(info)
        } catch (e) {
          errors.push(e)
        }
      }
    }
  }

  // A view whose settle threw: name it in the flush's errors and stop it.
          stopView(n               , e         , errors           )       {
    this.viewFailures++
    errors.push(
      new Error(
        `data: ${n.opName} view threw during a commit and is stopped (disposed) — the other views and effects still updated`,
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
      const k = f.keys
      const shown = k.slice(0, 3).map((x) => JSON.stringify(x)).join(', ') + (k.length > 3 ? `, and ${k.length - 3} more` : '')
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

  // The cleanup for a commit that unwound mid-way (an internal fault — views
  // and effects never unwind it). Its sources leave the dirty list (pending
  // deltas they did not settle ride their next write) and every node still
  // holding this commit's input lets it go.
          abandon()       {
    for (const s of this.dirty) s.inDirty = false
    this.dirty.length = 0
    for (const n of this._agenda) n.clearInputs()
    this.rowFaults = null
  }
}

function countDeltas(b                  )         {
  return b.rows.length + (b.order?.length ?? 0) + (b.scalar ? 1 : 0)
}
