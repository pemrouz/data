// M3 replication gate (W7b/c): the hot ingest lane under fero's frame-run
// shape — a deterministic 60/20/20 update/insert/remove stream applied
// through lane() at three framings (16 records/frame — fero's realistic
// inbound; 1/frame — the unbatched two-phase floor; 512/frame — the batch
// amortization ceiling), each riding one native sink + one filter→sum chain.
//
// HISTORY: born as the corpus row that never existed — v4 lane vs fero's v2
// terminal apply ([view].res per record), gate ≤ 1.15×. The v2 referent was
// RETIRED at the v4 root promotion (2026-08-03); the final recorded A/B on
// the dev machine was frame-16 at 0.151× of the v2 path (µs/rec ≈ 0.79 vs
// 6.07) — the lane beat the referent by ~6.6×, with per-rec (batch-of-1) at
// ~0.53× and frame-512 at ~0.13×.
//
// What gates NOW:
// 1. absolute ceiling on the BEST (minimum) round: frame-16 ≤ 2.5 µs/rec.
//    Min-of-rounds is the noise-robust estimator for an absolute wall-clock
//    gate: scheduler contention only ever INFLATES a round (observed
//    median spread 0.79–3.95 µs/rec on this WSL machine when the battery
//    runs back-to-back with other work), while a real regression raises the
//    floor itself. The retired v2 referent sat at ~6 µs/rec; best-of ≤ 2.5
//    catches that class, a lost lane fast path, or a per-record
//    reshape/allocation, without flaking under load.
// 2. CROSS-LANE STATE EQUALITY: all three framings replay the IDENTICAL
//    script, so their live sets and derived sums must agree exactly — a
//    silently-diverging lane fails long before any ratio matters.
// 3. data 5: THE VERSIONED LANE. A fourth engine replays the same script at
//    frame-16 with one version per record (lane(records, versions), a
//    Float64Array beside each frame). It must stay under the SAME ceiling
//    (best-of-rounds ≤ 2.5 µs/rec), end state-equal to the others, and hold
//    exactly the last version each live row was given. The plain lanes never
//    name a version, so they keep data 4's store (no column) — their numbers
//    are data 4's path. The versioned/plain ratio is printed, not gated.
// 4. data 5 (D1): THE LANE AT A MILLION KEYS. A fifth engine holds 10^6
//    rows (at 10^4 the lane's cost at a million rows does not show: fero's
//    review, 2026-11-30) and replays the same 60/20/20 mix at frame-16,
//    its updates spread over all 10^6 keys (a stride), its rows checked
//    against a model kept outside the timed part. Its gate is its best
//    round against a ceiling of 2 times the worst of three best rounds of
//    the code before D1 (m5's form), read before D1's code existed, under
//    the box's perf lock (µs/rec): see M_CEIL below.
//
// Run: node --experimental-strip-types --no-warnings perf/m3-replication.ts

type Row = { region: string; val: number }
const N = 10_000

const { Runtime } = await import('../kernel/runtime.ts')
const { SourceNode } = await import('../kernel/node.ts')
const { filter } = await import('../ops/rowops.ts')
const { sum } = await import('../ops/aggregate.ts')
const { lane, HOT } = await import('../seam/index.ts')

function mk(): Record<string, Row> {
  const o: Record<string, Row> = {}
  for (let i = 0; i < N; i++) o['k' + i] = { region: i % 2 ? 'north' : 'south', val: i }
  return o
}

// ── the deterministic replication stream ─────────────────────────────────────
// 60% field updates (monotonic — always a real write), 20% inserts (fresh
// minted keys — the source grows), 20% removes (the oldest previously
// inserted key — steady live-set). One shared script; every lane replays
// the identical sequence, so final states must be deep-equal (asserted).
let stamp = 1
let mintSeq = 0
let reapSeq = 0
type Op = { t: 0 | 1 | 2; k: string; path: boolean; v: number }
function nextOp(i: number): Op {
  const r = i % 10
  if (r < 6) return { t: 0, k: 'k' + (i % N), path: true, v: ++stamp }
  if (r < 8) return { t: 1, k: 'm' + mintSeq++, path: false, v: ++stamp }
  return { t: 2, k: 'm' + Math.min(reapSeq++, mintSeq - 1), path: false, v: 0 }
}

// One engine per framing so EVERY lane replays the IDENTICAL script exactly
// once (a shared source would double-apply).
function mkEngine() {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, mk())
  let sinkN = 0
  src.connect({ wantsOrder: false, origin: null, apply: () => sinkN++ })
  const total = sum(filter(src, (r: Row) => r.region === 'north'), 'val')
  return { src, total, sink: () => sinkN, lane: lane(src) }
}
// The million-key engine: the same chain over 10^6 rows, its own script
// (the same mix; updates at k((i * STRIDE) mod 10^6), so every round's
// writes land all over the table, never in a warm run of rows).
const NM = 1_000_000
const STRIDE = 7919 // a prime, so the stride meets every key
function mkM(): Record<string, Row> {
  const o: Record<string, Row> = {}
  for (let i = 0; i < NM; i++) o['k' + i] = { region: i % 2 ? 'north' : 'south', val: i }
  return o
}
const eM = (() => {
  const rt = new Runtime()
  const src = new SourceNode<Row>(rt, mkM())
  let sinkN = 0
  src.connect({ wantsOrder: false, origin: null, apply: () => sinkN++ })
  const total = sum(filter(src, (r: Row) => r.region === 'north'), 'val')
  return { src, total, sink: () => sinkN, lane: lane(src) }
})()
let stampM = 1
let mintM = 0
let reapM = 0
let seqM = 0
function nextOpM(i: number): Op {
  const r = i % 10
  if (r < 6) return { t: 0, k: 'k' + ((i * STRIDE) % NM), path: true, v: ++stampM }
  if (r < 8) return { t: 1, k: 'm' + mintM++, path: false, v: ++stampM }
  return { t: 2, k: 'm' + Math.min(reapM++, mintM - 1), path: false, v: 0 }
}
function scriptM(): Op[] {
  const ops: Op[] = []
  for (let i = 0; i < RECS; i++) ops.push(nextOpM(seqM * RECS + i))
  seqM++
  return ops
}
// the model of the million engine's rows: every key's val, and the minted
// rows live; applied after each replay, outside the timed part
const modelM = new Float64Array(NM)
for (let i = 0; i < NM; i++) modelM[i] = i
const mintedM = new Map<string, number>()
const applyModelM = (ops: Op[]) => {
  for (const op of ops) {
    if (op.t === 0) modelM[Number(op.k.slice(1))] = op.v
    else if (op.t === 1) mintedM.set(op.k, op.v)
    else mintedM.delete(op.k)
  }
}

const e16 = mkEngine()
const eRec = mkEngine()
const e512 = mkEngine()
const eVer = mkEngine()

const hotOf = (op: Op) =>
  op.t === 0
    ? { type: HOT.update, key: [op.k, 'val'], value: op.v }
    : op.t === 1
      ? { type: HOT.insert, key: [op.k], value: { region: 'north', val: op.v } }
      : { type: HOT.remove, key: [op.k] }

const RECS = 2000 // records per script
let scriptSeq = 0
function script(): Op[] {
  const ops: Op[] = []
  for (let i = 0; i < RECS; i++) ops.push(nextOp(scriptSeq * RECS + i))
  scriptSeq++
  return ops
}

const applyFramed = (e: ReturnType<typeof mkEngine>, size: number) => (ops: Op[]) => {
  const frame: any[] = []
  for (let i = 0; i < ops.length; i++) {
    frame.push(hotOf(ops[i]))
    if (frame.length === size) {
      e.lane(frame)
      frame.length = 0
    }
  }
  if (frame.length) e.lane(frame)
}
// The versioned lane: each record's version is its place in the whole
// stream (a running count, as a log position would be). verModel holds the
// last version each live row was given — removes drop it with the row. The
// model is kept OUTSIDE the timed call (modelVersions, after each replay).
let verSeq = 0
const verModel = new Map<string, number>()
const applyVersioned = (e: ReturnType<typeof mkEngine>, size: number) => (ops: Op[]) => {
  const frame: any[] = []
  const vers = new Float64Array(size)
  for (let i = 0; i < ops.length; i++) {
    vers[frame.length] = ++verSeq
    frame.push(hotOf(ops[i]))
    if (frame.length === size) {
      e.lane(frame, vers)
      frame.length = 0
    }
  }
  if (frame.length) e.lane(frame, vers.subarray(0, frame.length))
}
const modelVersions = (ops: Op[]) => {
  let v = verSeq - ops.length // the replay just numbered these ops base+1 .. verSeq
  for (const op of ops) {
    v++
    if (op.t === 2) verModel.delete(op.k)
    else verModel.set(op.k, v)
  }
}
const CASES: [string, (ops: Op[]) => void][] = [
  ['lane/frame16', applyFramed(e16, 16)],
  ['lane/rec', applyFramed(eRec, 1)],
  ['lane/frame512', applyFramed(e512, 512)],
  ['lane/frame16+versions', applyVersioned(eVer, 16)],
]

function sample(fn: (ops: Op[]) => void, ops: Op[]): number {
  const t0 = performance.now()
  fn(ops)
  return ((performance.now() - t0) * 1000) / ops.length // µs/record
}

// Warmup: two scripts through EVERY engine (JIT-hot, identical states kept).
for (let w = 0; w < 2; w++) {
  const ops = script()
  for (const [, fn] of CASES) fn(ops)
  modelVersions(ops)
  const opsM = scriptM()
  applyFramed(eM, 16)(opsM)
  applyModelM(opsM)
}

const ROUNDS = 11
const info = { f16: [] as number[], rec: [] as number[], f512: [] as number[], ver: [] as number[], ratio: [] as number[], m: [] as number[] }
for (let r = 0; r < ROUNDS; r++) {
  const ops = script() // ONE script per round; every lane replays it
  info.f16.push(sample(CASES[0][1], ops))
  info.rec.push(sample(CASES[1][1], ops))
  info.f512.push(sample(CASES[2][1], ops))
  info.ver.push(sample(CASES[3][1], ops))
  modelVersions(ops)
  info.ratio.push(info.ver[r] / info.f16[r]) // inside one round: the versioned/plain cost
  const opsM = scriptM()
  info.m.push(sample(applyFramed(eM, 16), opsM))
  applyModelM(opsM)
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

// Cross-lane state equality: the three lanes replayed the identical script —
// live sets and derived chains must agree exactly (guards a silently-
// diverging lane long before any timing matters).
{
  const ref = e16.src.snapshot()
  for (const [name, e] of [['rec', eRec], ['frame512', e512], ['frame16+versions', eVer]] as const) {
    const snap = e.src.snapshot()
    if (ref.size !== snap.size) throw new Error(`state divergence (${name}): ${ref.size} rows vs ${snap.size}`)
    for (const [k, a] of ref) {
      const b = snap.get(k) as Row
      if (a.val !== b.val || a.region !== b.region)
        throw new Error(`state divergence (${name}) at ${String(k)}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`)
    }
    const t16 = (e16.total as any).value()
    const tb = (e.total as any).value()
    if (t16 !== tb) throw new Error(`derived divergence (${name}): sum ${t16} vs ${tb}`)
  }
}

// The versioned lane holds exactly the last version each live row was given;
// the plain lanes never made a version column (data 4's store).
{
  for (const k of eVer.src.snapshot().keys()) {
    const got = eVer.src.versionOf(k)
    if (got !== verModel.get(k as string))
      throw new Error(`version divergence at ${String(k)}: ${got} vs model ${verModel.get(k as string)}`)
  }
  for (const [name, e] of [['frame16', e16], ['rec', eRec], ['frame512', e512]] as const)
    if (e.src.store.vers !== null) throw new Error(`plain lane ${name} grew a version column`)
}

// The million-key engine holds exactly its model's rows, and its chain
// agrees.
{
  const snap = eM.src.snapshot()
  if (snap.size !== NM + mintedM.size) throw new Error(`state divergence (10^6 keys): ${snap.size} rows vs ${NM + mintedM.size}`)
  let north = 0
  for (let i = 0; i < NM; i++) {
    const b = snap.get('k' + i) as Row
    if (b === undefined || b.val !== modelM[i]) throw new Error(`state divergence (10^6 keys) at k${i}: ${JSON.stringify(b)} vs ${modelM[i]}`)
    if (i % 2) north += modelM[i]
  }
  for (const [k, v] of mintedM) {
    const b = snap.get(k) as Row
    if (b === undefined || b.val !== v) throw new Error(`state divergence (10^6 keys) at ${k}: ${JSON.stringify(b)} vs ${v}`)
    north += v
  }
  if ((eM.total as any).value() !== north) throw new Error(`derived divergence (10^6 keys): sum ${(eM.total as any).value()} vs ${north}`)
}

const f16 = med(info.f16)
const f16best = Math.min(...info.f16)
const verBest = Math.min(...info.ver)
console.log(`lane/frame16 ${f16.toFixed(3)} µs/rec (best ${f16best.toFixed(3)})   lane/rec ${med(info.rec).toFixed(3)}   lane/frame512 ${med(info.f512).toFixed(3)}`)
console.log(`lane/frame16+versions ${med(info.ver).toFixed(3)} µs/rec (best ${verBest.toFixed(3)})   versioned/plain ${med(info.ratio).toFixed(3)} (median of in-round ratios, informational)`)
console.log('---')
const mBest = Math.min(...info.m)
console.log(`lane/frame16 at 10^6 keys ${med(info.m).toFixed(3)} µs/rec (best ${mBest.toFixed(3)})`)
console.log('---')
const CEIL = 2.5
// 2 times the worst of three best rounds of the code before D1 (data-5 at
// 089fbe0, 2026-12-25, the box's perf lock held): 1.509, 1.581 and 1.566
// µs/rec, so 2 x 1.581
const M_CEIL = 3.162
console.log(`frame-16 best-of-rounds ${f16best.toFixed(3)} µs/rec, with versions ${verBest.toFixed(3)} (gate ≤ ${CEIL} each); frame-16 batching is the D1 design point`)
console.log(`frame-16 at 10^6 keys best-of-rounds ${mBest.toFixed(3)} µs/rec (gate ≤ ${M_CEIL})`)
if (f16best > CEIL || verBest > CEIL) {
  console.log(`FAIL: M3 replication gate exceeded (best ${f16best.toFixed(3)}, with versions ${verBest.toFixed(3)}; ceiling ${CEIL})`)
  process.exit(1)
}
if (mBest > M_CEIL) {
  console.log(`FAIL: M3 replication gate at 10^6 keys exceeded (best ${mBest.toFixed(3)}; ceiling ${M_CEIL})`)
  process.exit(1)
}
console.log(`PASS: M3 replication lane within budget (four lanes state-equal, versions exact, the 10^6-key lane equal to its model; sinks ${e16.sink()}, ${eM.sink()})`)
