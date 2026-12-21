// build.mjs — the npm build. dist/ = the runtime sources type-stripped FILE-FOR-FILE with Node's
// stripTypeScriptTypes ('strip' mode: types become whitespace, nothing else changes), `.ts`
// specifiers rewritten to `.js`. Zero dependencies (node: builtins only). Same machinery the
// landing page uses (site/strip.mjs) — one module per source file, so dist mirrors the tree and
// a stack trace points at the file you would open.
//
// Why a build at all: the package is source-served for its in-repo consumer (fero imports
// ../../data/api/index.ts), but Node refuses to type-strip anything under node_modules
// (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING), so an npm consumer needs JavaScript. The
// shipped types are the curated types/public.d.ts (+ the two subpath twins), not an emit.
//
// Entries = package.json's exports: api/index.ts (.), api/jsx-runtime.ts (./jsx-runtime and
// ./jsx-dev-runtime), devtools/entry.ts (./devtools). Their import cones are walked from the
// stripped text; a specifier that resolves to no file is a build error (it would be a dangling
// import in the tarball). Gates after emit: every module passes `node --check`, no `.ts` or
// `node:` specifier survives, package.json declares no runtime dependencies, and a consumer
// smoke runs the built entries in a fresh Node process (no flags): a source, a filter, a fold,
// a batch, the jsx runtime, the devtools entry attaching to $; and data 5's surface: a backed
// source on a runtime of its own over a small backing written in the smoke (a take told as
// read-again items, one told as notices, reads by key, versionOf, text keys in their order,
// listening on and off, writes refused), and $(value, { runtime, name }) with the lane's versions.
// Before all of it, the build id (data 5): contract/build.ts must hold the id the sources give
// (contract/build-id.mjs), or the build stops; the smoke checks the built entry exports it.
//
// Run: node build.mjs      (npm run build; prepublishOnly runs it before the test + type gates)

import { stripTypeScriptTypes } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, resolve, relative, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { buildId, heldId, HOLDER } from './contract/build-id.mjs'

const repo = dirname(fileURLToPath(import.meta.url))
const out = join(repo, 'dist')
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))

// the entries ARE the exports map — a new subpath in package.json builds without touching this file
const ENTRIES = [...new Set(Object.values(pkg.exports)
  .map(e => typeof e === 'string' ? e : e.import)
  .filter(p => /^\.\/dist\/.*\.js$/.test(p))
  .map(p => p.replace(/^\.\/dist\//, '').replace(/\.js$/, '.ts')))]
if (!ENTRIES.length) throw new Error('build: package.json exports name no ./dist/*.js entry')

// a stale build id would ship an id that names another build
const BUILD_ID = buildId()
if (heldId() !== BUILD_ID) throw new Error(`build: ${HOLDER} is stale (the sources give ${BUILD_ID}) — run node contract/build-id.mjs`)

rmSync(out, { recursive: true, force: true })

const SPEC = /(['"])(\.[^'"\n]*?)\.ts\1/g
const seen = new Map()   // abs .ts → rel .js
const queue = ENTRIES.map(e => { const f = join(repo, e); if (!existsSync(f)) throw new Error(`build: entry ${e} does not exist`); return f })
let bytes = 0
function emit (file) {
  if (seen.has(file)) return
  const src = readFileSync(file, 'utf8')
  let js = stripTypeScriptTypes(src, { mode: 'strip', sourceMap: false })
  const rel = relative(repo, file).replace(/\.ts$/, '.js')
  seen.set(file, rel)
  for (const m of js.matchAll(SPEC)) {
    const dep = resolve(dirname(file), m[2] + '.ts')
    if (!existsSync(dep)) throw new Error(`build: ${relative(repo, file)} imports ${m[2]}.ts, which does not exist`)
    if (!seen.has(dep)) queue.push(dep)
  }
  js = js.replace(SPEC, (_, q, spec) => `${q}${spec}.js${q}`)
  const dest = join(out, rel)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, js)
  bytes += Buffer.byteLength(js)
}
while (queue.length) emit(queue.pop())

// ── gates ──────────────────────────────────────────────────────────────────────
function walk (dir, acc = []) { for (const n of readdirSync(dir)) { const p = join(dir, n); statSync(p).isDirectory() ? walk(p, acc) : acc.push(p) } return acc }
for (const f of walk(out)) {
  const txt = readFileSync(f, 'utf8')
  if (/from\s*['"]node:|import\s*\(\s*['"]node:/.test(txt)) throw new Error(`build gate: node: specifier in ${relative(repo, f)} — the runtime must run in a browser`)
  if (SPEC.test(txt)) throw new Error(`build gate: a .ts specifier survived in ${relative(repo, f)}`)
  execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' })
}
if (pkg.dependencies && Object.keys(pkg.dependencies).length) throw new Error('build gate: package.json declares runtime dependencies — the "0 dependencies" claim would be false')
for (const e of ENTRIES) if (!existsSync(join(out, e.replace(/\.ts$/, '.js')))) throw new Error(`build gate: entry ${e} was not emitted`)

// ── consumer smoke: the built entries in a fresh Node process, no flags ────────
const smoke = `
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const u = p => pathToFileURL(${JSON.stringify(out + sep)} + p).href
const { $, value, batch, runtime, BUILD_ID } = await import(u('api/index.js'))
assert.equal(BUILD_ID, ${JSON.stringify(BUILD_ID)}, 'the built entry exports the build id')
const rows = $([{ v: 1 }, { v: 2 }, { v: 3 }])
const big = rows.filter(r => r.v > 1)
const n = big.length()
assert.equal(n[value], 2, 'filter → length over three rows')
rows.insert({ v: 7 })
assert.equal(n[value], 3, 'an insert lands in the fold')
const before = runtime().seq
batch(() => { rows.insert({ v: 8 }); rows.insert({ v: 9 }) })
assert.equal(n[value], 5, 'a batch of two inserts lands as one commit')
assert.equal(runtime().seq, before + 1, 'one commit for the batch')
const jsx = await import(u('api/jsx-runtime.js'))
for (const k of ['jsx', 'jsxs', 'jsxDEV', 'Fragment']) assert.equal(typeof jsx[k], 'function', 'jsx-runtime exports ' + k)
const dt = await import(u('devtools/entry.js'))
assert.equal(typeof dt.inspect, 'function', 'devtools exports inspect')
assert.equal(typeof $.inspect, 'function', 'the devtools entry attaches to $ outside a browser')
const info = dt.inspect(rows)
assert.ok(info && typeof info === 'object' && Object.keys(info).length > 0, 'inspect resolves a handle to its info')

// data 5: a backed source over a small backing written here, with its own
// encoder of fero's value form (objects, small whole numbers, ASCII text),
// on a runtime of its own
const { backed, versionOf, lane, HOT, Runtime } = await import(u('api/index.js'))
function encode (v) {
  const out = []
  const varint = (n) => { while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128) } out.push(n) }
  const text = (s) => { varint(s.length); for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i)) }
  const val = (x) => {
    if (typeof x === 'number') { out.push(5); varint(x >= 0 ? 2 * x : -2 * x - 1) }
    else if (typeof x === 'string') { out.push(7); text(x) }
    else { out.push(8); const ks = Object.keys(x); varint(ks.length); for (const k of ks) { text(k); val(x[k]) } }
  }
  val(v)
  return Uint8Array.from(out)
}
class SmokeBacking {
  rows = new Map() // text key -> { num, b (bytes, or null once removed), ver }
  keys = [] // row number -> text key
  teller = null
  on = false
  offInWindow = true // a take whose window was open while data did not listen is read again (B5)
  listens = []
  bind (t) { this.teller = t }
  size () { let n = 0; for (const r of this.rows.values()) if (r.b !== null) n++; return n }
  fill (r, out, withKey) {
    if (r === undefined || r.b === null) return false
    out.num = r.num; if (withKey) out.key = this.keys[r.num]; out.ver = r.ver; out.buf = r.b; out.at = 0; out.len = r.b.length
    return true
  }
  find (k, out) { return this.fill(this.rows.get(k), out, false) }
  read (n, out) { return this.fill(this.rows.get(this.keys[n]), out, true) }
  numOf (k) { const r = this.rows.get(k); return r !== undefined && r.b !== null ? r.num : -1 }
  keyOf (n) { return this.keys[n] }
  pass (out, visit) { for (const k of this.keys) if (this.fill(this.rows.get(k), out, true)) visit() }
  listen (on, fields) { this.listens.push([on, fields]); this.on = on; if (!on) this.offInWindow = true }
  // one take: each key set to a row, or removed (undefined), at version ver
  take (writes, ver) {
    const told = []
    const parts = [new Uint8Array(1)]
    let size = 1
    const put = (b) => { const at = size; if (b !== null) { parts.push(b); size += b.length } return at }
    for (const [k, v] of Object.entries(writes)) {
      let r = this.rows.get(k)
      if (r === undefined) { r = { num: this.keys.length, b: null, ver: NaN }; this.keys.push(k); this.rows.set(k, r) }
      const before = r.b
      r.b = v === undefined ? null : encode(v)
      r.ver = v === undefined ? NaN : ver
      told.push({ num: r.num, before, after: r.b })
    }
    const listened = this.on
    const again = listened && this.offInWindow
    this.offInWindow = !listened
    if (!listened) return // nothing listens: a take may go untold (B7)
    const items = told.map((x) => {
      const pat = put(x.before)
      const plen = x.before === null ? 0 : x.before.length
      if (again) return () => this.teller.again(x.num, pat, plen)
      const type = x.before === null ? 1 : x.after === null ? 2 : 0
      const flags = type | 4 | (x.after === null ? 32 : 0)
      const at = x.after === null ? -1 : put(x.after)
      const len = x.after === null ? 0 : x.after.length
      return () => this.teller.notice(flags, x.num, ver, at, len, pat, plen)
    })
    const bytes = new Uint8Array(size)
    let p = 0
    for (const b of parts) { bytes.set(b, p); p += b.length }
    this.teller.begin(bytes)
    for (const tell of items) tell()
    this.teller.end()
  }
}
const seq0 = runtime().seq
const rt = new Runtime()
const shell = new SmokeBacking()
const server = backed(shell, { runtime: rt, name: 'smoke' })
assert.deepEqual(shell.listens, [], 'nothing listens at bind')
const total = server.sum('n')
assert.deepEqual(shell.listens, [[true, ['n']]], 'sum(n) listens to its one field')
const seq1 = rt.seq
shell.take({ a: { n: 1, s: 'x' }, b: { n: 2, s: 'y' } }, 1) // read again: listening came on
assert.equal(total[value], 3, 'a take told as read-again items lands in the fold')
const big2 = server.filter((r) => r.n > 1)
shell.take({ c: { n: 10, s: 'z' }, a: { n: 5, s: 'x' }, b: undefined }, 2) // notices
assert.equal(total[value], 15, 'a take told as notices lands in the fold')
assert.equal(rt.seq, seq1 + 2, "one commit a take, on the source's runtime")
assert.equal(runtime().seq, seq0, "no commit on the module's runtime")
const a1 = server.get('a')[value]
const a2 = server.get('a')[value]
assert.deepEqual(a1, { n: 5, s: 'x' }, 'a read by key')
assert.ok(Object.isFrozen(a1) && a1 !== a2, 'each read is a new frozen value')
assert.equal(versionOf(server, 'a'), 2, 'versionOf reads the backing')
assert.equal(versionOf(server, 'b'), undefined, 'a removed row has no version')
assert.deepEqual(Object.keys(big2[value]), ['a', 'c'], 'a view gives text keys, in their order')
assert.throws(() => server.set('d', { n: 1 }), /backed source/, 'writes on a backed source throw')
total.dispose()
big2.dispose()
assert.deepEqual(shell.listens.at(-1), [false, null], 'the last listener gone, listening stops')

// data 5: $(value, { runtime, name }) and the lane's versions
const rt2 = new Runtime()
const plain = $({ a: { n: 1 } }, { runtime: rt2, name: 'plain' })
const psum = plain.sum('n')
const seq2 = rt2.seq
plain.set('b', { n: 2 })
lane(plain)([{ type: HOT.insert, key: ['c'], value: { n: 4 } }], [7])
assert.equal(psum[value], 7, 'writes and the lane land on a source on its own runtime')
assert.equal(rt2.seq, seq2 + 2, "two commits on the source's runtime")
assert.equal(runtime().seq, seq0, "none on the module's runtime")
assert.equal(versionOf(plain, 'c'), 7, "the lane stores a record's version")
console.log('smoke ok')
`
const res = execFileSync(process.execPath, ['--input-type=module', '-e', smoke], { cwd: repo, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
if (res !== 'smoke ok') throw new Error('build smoke: unexpected output ' + res)

console.log(`dist: ${seen.size} modules, ${(bytes / 1024).toFixed(0)} KB, from ${ENTRIES.join(' + ')}; gates + consumer smoke ok`)
