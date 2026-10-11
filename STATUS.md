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
