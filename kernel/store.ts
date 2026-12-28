// kernel/store.ts — the keyed row store with a packed dense lane.
//
// Keys are permanent identity; slots are physical detail no consumer ever
// sees. Removal tombstones (never shifts survivors); compaction runs off the
// hot path and remaps key→slot, never keys. A slot is live iff
// keySlot.get(slotKey[i]) === i — no separate bitmap needed at M1 (the
// packed-slots layout stays columnar-ready: a columnar SourceBacking swaps
// `slots: T[]` for per-field columns behind the same keySlot map).
//
// INVARIANT: kernel state is keyed ONLY via Map/Set — 1 and '1' can never
// collide (the v2 string/number coercion family is unrepresentable). The
// ADOPTED lane preserves it with a string guard: a non-string key can never
// hit the adopted object (obj[1] would coerce to obj['1'] — the exact v2
// collision family), so numeric probes MISS until promote() puts them in
// Map-world.
//
// ── ADOPTED-OBJECT MODE (M6 Phase 2) ─────────────────────────────────────────
// $(obj) adopts the user's object AS the row table (take-ownership — matches
// v2's proxy-wrap semantics; rows were always shared by reference) plus ONE
// Object.keys() array as the iteration-order authority. keySlot/slots are
// not built at all — a 10k-row $() ingests in O(keys array), not 10k
// Map.sets — until the first STRUCTURAL write (a new-key set or any del)
// runs the one-shot promote(): okeys-ordered fill of the packed lane, so
// iteration order is identical before and after (Map preserves insertion
// order). Reads/updates of EXISTING keys never promote: value overwrites go
// through obj[key] in place. `mode` is `obj !== null`; adopted stores have
// no tombstones (the first del promotes), so okeys is always exactly the
// live key set while adopted.

//
// ── THE VERSION COLUMN (data 5) ──────────────────────────────────────────────
// A caller that tracks versions (fero: a record's place in its log) can hand
// a version to each write. The store keeps it in `vers`, a Float64Array
// indexed by SLOT, beside `slots`: one number per row, read by key (the
// keySlot probe, then one load). It is never a field of the row handed out
// and never a separate Map (fero's E-62: a Map costs a write +8 to +397 ns
// and 29 to 53 B a row). The column costs 8 B a slot (8 to 16 B a row, as it
// grows by doubling) and about one memory touch a lane record: +5 to +26 ns
// at 10^3 rows, +16 to +80 ns at 10^5 to 10^6 (STATUS "data 5"). It never
// shrinks; compaction only moves versions down. NaN means "no version". The
// column is made on the first versioned write (keepVersions); a store that
// never sees a version never pays for it. Every slot appended while the
// column exists gets an entry (NaN until a version is written), so a stale
// number can never show through a new row.
//
// ── THE KEY MAP'S ROOM (data 5, data-store.9) ────────────────────────────────
// bytesPerRow() (kernel/bytes.ts) counts what the store keeps a row, the key
// Map among it. V8 does not say how big a Map's table is, and after removes
// it depends on their order: it doubles the table when its entries (live and
// removed) fill it, keeps removed entries until it rebuilds it, and halves it
// when the live ones fall below a quarter (OrderedHashTable: 4 at first; a
// rebuild clears the removed ones). `room` and `gone` follow that, moved only
// on a write that adds a key and on a remove: a compare and an add or two.
// An update of a row already there touches neither. Counted from the room,
// one Map is 40 + 28 B a slot of room (three fields an entry, a bucket for
// two), which is what 50,000 to 100,000 keys read on Node 22.

import type { RowKey } from '../contract/delta.ts'
import { partEscOf } from './pairkey.ts'

export class Store<T> {
  declare slots: (T | undefined)[]
  declare slotKey: RowKey[]
  declare keySlot: Map<RowKey, number>
  declare nextKey: number // synthetic key counter (array-born rows)
  declare holes: number
  declare obj: Record<string, T> | null // adopted lane — null once promoted
  declare okeys: string[] | null // adopted iteration order (Object.keys at adopt)
  declare ident: boolean // adopted-ARRAY lane: key i ≡ slot i, no keySlot/slotKey
  declare vers: Float64Array | null // the version column, by slot (NaN = none); null until keepVersions()
  declare room: number // the key Map's room, as V8 sizes it (above)
  declare gone: number // its removed entries since V8 last rebuilt it
  // data 5, D3: a source of rows in two levels (kernel/grouped.ts) keys its
  // rows by one joined key a pair (kernel/pairkey.ts), and its store keeps
  // the partition index: each partition's escaped text (the joined key up
  // to its separator) to the set of its rows' keys, kept in the store's own
  // add and remove of a key, so no write misses it, and dropped with the
  // partition's last row. null on every other store: one field check on an
  // add or a remove, none on an update.
  declare parts: Map<string, Set<RowKey>> | null
  // data 5, D3: a word a slot that the node's path index keeps for the
  // slot's row (kernel/paths.ts: the partition readers of the row's
  // partition, found once), moved with the row and cleared with it; null
  // until the index asks (tagsOn), and again after the slots are made anew
  // other than by compact().
  declare tags: unknown[] | null
  // The key a source's write found live, and its slot (SourceNode.write):
  // the path index reads the slot of the row its commit tells back from it
  // (kernel/paths.ts partOf) with no lookup. Cleared by every remove and
  // every move of the slots, so it never names a slot that is not the key's.
  declare hot: RowKey | undefined
  declare hotSlot: number

  constructor() {
    this.slots = []
    this.slotKey = []
    this.keySlot = new Map()
    this.nextKey = 0
    this.holes = 0
    this.obj = null
    this.okeys = null
    this.ident = false
    this.vers = null
    this.room = 4
    this.gone = 0
    this.parts = null
    this.tags = null
    this.hot = undefined
    this.hotSlot = -1
  }

  // The tag column, made on first ask with a word for every slot.
  tagsOn(): unknown[] {
    if (this.tags !== null) return this.tags
    const t: unknown[] = []
    for (let i = 0; i < this.slots.length; i++) t.push(undefined)
    return (this.tags = t)
  }

  // ── THE PARTITION INDEX (D3) ───────────────────────────────────────────────
  private partIn(key: string): void {
    const p = partEscOf(key)
    const parts = this.parts as Map<string, Set<RowKey>>
    const s = parts.get(p)
    // made empty, then added to: a Set made from a list starts with room
    // for 8 keys, one made empty with room for 4 (80 B less a partition of
    // one row, read on Node 22)
    if (s === undefined) parts.set(p, new Set<RowKey>().add(key))
    else s.add(key)
  }

  private partOut(key: string): void {
    const p = partEscOf(key)
    const parts = this.parts as Map<string, Set<RowKey>>
    const s = parts.get(p)
    if (s === undefined) return
    s.delete(key)
    if (s.size === 0) parts.delete(p)
  }

  // ── THE KEY MAP'S ROOM ─────────────────────────────────────────────────────
  // Before a new key goes into keySlot: V8 rebuilds a full table, twice the
  // size unless half of it is removed entries (then the same size).
  private roomFor(): void {
    if (this.keySlot.size + this.gone >= this.room) {
      if (this.gone < this.room >> 1) this.room <<= 1
      this.gone = 0
    }
  }

  // After a key left keySlot: V8 halves a table whose live keys fell below a
  // quarter of it (never below 4).
  private roomLeft(): void {
    this.gone++
    if (this.keySlot.size < this.room >> 2) {
      if (this.room > 4) this.room >>= 1
      this.gone = 0
    }
  }

  // After n keys went into an empty keySlot in one pass (promote,
  // materializeKeys): the room doubles from 4 until it holds them.
  private roomOf(n: number): void {
    let r = 4
    while (r < n) r <<= 1
    this.room = r
    this.gone = 0
  }

  // ── THE VERSION COLUMN ─────────────────────────────────────────────────────
  // Start keeping a version per row. The column is indexed by slot, so an
  // adopted OBJECT store is promoted first (it has no slots); an ident array
  // store keeps its lane (there key i ≡ slot i already). Rows that exist now
  // have no version (NaN). Idempotent.
  keepVersions(): void {
    if (this.vers !== null) return
    if (this.obj !== null) this.promote()
    const v = new Float64Array(Math.max(16, this.slots.length * 2))
    v.fill(NaN)
    this.vers = v
  }

  // Room for one more slot at index `slot` (the append paths call this).
  private verAppend(slot: number): void {
    let v = this.vers as Float64Array
    if (slot >= v.length) {
      const n = new Float64Array(v.length * 2)
      n.set(v)
      n.fill(NaN, v.length)
      this.vers = v = n
    }
    v[slot] = NaN
  }

  // The version of a live row, or undefined (not live, no version, or no
  // column). The probe is the same one a row read makes.
  verOf(key: RowKey): number | undefined {
    const v = this.vers
    if (v === null) return undefined
    const s = this.slotOf(key)
    if (s === undefined) return undefined
    const x = v[s]
    return x === x ? x : undefined // NaN = no version
  }

  // ── ADOPTED-ARRAY (IDENT) MODE (M6 Phase 3) ────────────────────────────────
  // $(arr) adopts the caller's array AS the slots (take-ownership, same
  // contract as adoptObject): key i ≡ slot i while unperturbed, so
  // keySlot/slotKey are never built — a 231k-row ingest is O(1). Appends
  // (key === length) preserve the identity; the first REMOVE (the only
  // structural write that breaks key↔slot identity) runs the one-shot
  // materializeKeys(). Non-integer / out-of-range keys route through
  // materializeKeys() + the packed lane too (map-world minted keys are
  // NUMBERS, so the integer guard preserves the 1-vs-'1' invariant exactly
  // like the object lane's string guard). No tombstones while ident.
  static adoptArray<T>(arr: T[]): Store<T> {
    const st = new Store<T>()
    st.slots = arr as (T | undefined)[]
    st.ident = true
    st.nextKey = arr.length
    return st
  }

  // One-shot exit from the ident lane — the first remove (or a non-append
  // structural key) pays the deferred keySlot/slotKey build.
  materializeKeys(): void {
    if (!this.ident) return
    const n = this.slots.length
    for (let i = 0; i < n; i++) {
      this.slotKey.push(i)
      this.keySlot.set(i, i)
    }
    this.roomOf(n)
    this.ident = false
  }

  // Adopt the caller's object as the row table (no per-row Map.set loop).
  // Even Object.keys is deferred (okeysOf): on a fresh 10k-key dictionary-
  // mode object it costs ~0.6 ms (no enum cache yet), and non-iterating
  // consumers (a to(), a sink that reads no rows) never need it — the first iteration
  // materializes it once. Safe to defer: value updates never change the key
  // set, and structural writes promote (which materializes it first).
  static adoptObject<T>(obj: Record<string, T>): Store<T> {
    const st = new Store<T>()
    st.obj = obj
    return st
  }

  okeysOf(): string[] {
    return (this.okeys ??= Object.keys(this.obj as Record<string, T>))
  }

  // One-shot exit from the adopted lane — called by the first structural
  // write (new-key set / any del). okeys order seeds Map insertion order, so
  // entries/keys/each/snapshot iterate identically across the transition.
  promote(): void {
    const obj = this.obj
    if (obj === null) return
    const okeys = this.okeysOf()
    for (const k of okeys) {
      this.keySlot.set(k, this.slots.length)
      this.slots.push(obj[k])
      this.slotKey.push(k)
    }
    this.roomOf(okeys.length)
    this.obj = null
    this.okeys = null
    this.tags = null // the slots made anew
    this.hot = undefined
  }

  get size(): number {
    if (this.ident) return this.slots.length
    return this.obj !== null ? this.okeysOf().length : this.keySlot.size
  }

  mintKey(): number {
    return this.nextKey++
  }

  private identHit(key: RowKey): boolean {
    return typeof key === 'number' && Number.isInteger(key) && key >= 0 && key < this.slots.length
  }

  has(key: RowKey): boolean {
    if (this.ident) return this.identHit(key)
    if (this.obj !== null) return typeof key === 'string' && Object.hasOwn(this.obj, key)
    return this.keySlot.has(key)
  }

  get(key: RowKey): T | undefined {
    if (this.ident) return this.identHit(key) ? this.slots[key as number] : undefined
    if (this.obj !== null)
      return typeof key === 'string' && Object.hasOwn(this.obj, key) ? this.obj[key] : undefined
    const s = this.keySlot.get(key)
    return s === undefined ? undefined : this.slots[s]
  }

  // In-place overwrite of a key KNOWN to be live (the caller already probed
  // has()/slotOf) — the adopted-lane counterpart of writeSlot.
  updateLive(key: RowKey, row: T): void {
    if (this.ident) {
      this.slots[key as number] = row
      return
    }
    if (this.obj !== null) {
      this.obj[key as string] = row
      return
    }
    this.slots[this.keySlot.get(key) as number] = row
  }

  // Single-lookup accessor for the write hot path (has + get in one hash).
  slotOf(key: RowKey): number | undefined {
    if (this.ident) return this.identHit(key) ? (key as number) : undefined
    return this.keySlot.get(key)
  }

  rowAt(slot: number): T {
    return this.slots[slot] as T
  }

  writeSlot(slot: number, row: T): void {
    this.slots[slot] = row
  }

  // Insert or overwrite; returns previous row (undefined if new). A NEW key
  // on an adopted store is a structural write — promote first (object lane)
  // or materialize keys (ident lane, unless the key is the tail append that
  // preserves identity).
  set(key: RowKey, row: T): T | undefined {
    if (this.ident) {
      if (this.identHit(key)) {
        const prev = this.slots[key as number]
        this.slots[key as number] = row
        return prev
      }
      if (key === this.slots.length) {
        // tail append: key === slot — identity preserved
        this.slots.push(row)
        this.nextKey = (key as number) + 1
        if (this.vers !== null) this.verAppend(key as number)
        if (this.tags !== null) this.tags.push(undefined)
        return undefined
      }
      this.materializeKeys() // non-append new key — leave the ident lane
    }
    if (this.obj !== null) {
      if (typeof key === 'string' && Object.hasOwn(this.obj, key)) {
        const prev = this.obj[key]
        this.obj[key] = row
        return prev
      }
      this.promote()
    }
    const s = this.keySlot.get(key)
    if (s !== undefined) {
      const prev = this.slots[s]
      this.slots[s] = row
      return prev
    }
    const slot = this.slots.length
    this.roomFor()
    this.slots.push(row)
    this.slotKey.push(key)
    this.keySlot.set(key, slot)
    if (typeof key === 'number' && key >= this.nextKey) this.nextKey = key + 1
    if (this.vers !== null) this.verAppend(slot)
    if (this.tags !== null) this.tags.push(undefined)
    if (this.parts !== null) this.partIn(key as string)
    return undefined
  }

  del(key: RowKey): T | undefined {
    if (this.ident) this.materializeKeys() // structural — leave the ident lane
    if (this.obj !== null) this.promote() // structural — leave the adopted lane
    const s = this.keySlot.get(key)
    if (s === undefined) return undefined
    const prev = this.slots[s]
    this.slots[s] = undefined // tombstone — survivors never shift
    if (this.tags !== null) this.tags[s] = undefined
    this.keySlot.delete(key)
    this.hot = undefined
    if (this.parts !== null) this.partOut(key as string)
    this.roomLeft()
    this.holes++
    if (this.holes > (this.slots.length >> 1) && this.slots.length > 16) this.compact()
    return prev
  }

  compact(): void {
    const slots: (T | undefined)[] = []
    const slotKey: RowKey[] = []
    const v = this.vers // moves with its row: a survivor's new slot is never above its old one
    const tg = this.tags // so does its tag
    for (let i = 0; i < this.slots.length; i++) {
      const k = this.slotKey[i]
      if (this.keySlot.get(k) === i) {
        this.keySlot.set(k, slots.length)
        if (v !== null) v[slots.length] = v[i]
        if (tg !== null) tg[slots.length] = tg[i]
        slots.push(this.slots[i])
        slotKey.push(k)
      }
    }
    this.slots = slots
    this.slotKey = slotKey
    this.hot = undefined
    if (tg !== null) tg.length = slots.length
    this.holes = 0
  }

  // Packed iteration in key-insertion order (Map preserves it; the adopted
  // lane iterates okeys — the same order promote() seeds) — the specified
  // total iteration order for object stores.
  *entries(): IterableIterator<[RowKey, T]> {
    if (this.ident) {
      for (let i = 0; i < this.slots.length; i++) yield [i, this.slots[i] as T]
      return
    }
    if (this.obj !== null) {
      for (const k of this.okeysOf()) yield [k, this.obj[k]]
      return
    }
    for (const [k, s] of this.keySlot) yield [k, this.slots[s] as T]
  }

  *keys(): IterableIterator<RowKey> {
    if (this.ident) {
      for (let i = 0; i < this.slots.length; i++) yield i
      return
    }
    if (this.obj !== null) {
      yield* this.okeysOf()
      return
    }
    yield* this.keySlot.keys()
  }

  // No-allocation full pass — the hot path for operator construction.
  each(fn: (key: RowKey, row: T) => void): void {
    if (this.ident) {
      const slots = this.slots
      for (let i = 0; i < slots.length; i++) fn(i, slots[i] as T)
      return
    }
    if (this.obj !== null) {
      const okeys = this.okeysOf()
      const obj = this.obj
      for (let i = 0; i < okeys.length; i++) fn(okeys[i], obj[okeys[i]])
      return
    }
    for (const [k, s] of this.keySlot) fn(k, this.slots[s] as T)
  }

  snapshot(): Map<RowKey, T> {
    const m = new Map<RowKey, T>()
    if (this.ident) {
      for (let i = 0; i < this.slots.length; i++) m.set(i, this.slots[i] as T)
      return m
    }
    if (this.obj !== null) {
      const okeys = this.okeysOf()
      for (let i = 0; i < okeys.length; i++) m.set(okeys[i], this.obj[okeys[i]])
      return m
    }
    for (const [k, s] of this.keySlot) m.set(k, this.slots[s] as T)
    return m
  }
}
