// conformance/build-id.test.ts — data exports the exact id of its build, a
// digest that moves whenever the fold could change (data 5: fero's
// data-contract.1; contract/build-id.mjs says what goes in).
//
// This test is the gate that keeps the id true: it fails while
// contract/build.ts is stale (run `node contract/build-id.mjs`), and it
// checks that the id moves with any change to any file in the main entry's
// run-time cone, and with nothing else.

import { test } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { BUILD_ID } from '../api/index.ts'
import { ROOT, MAIN, HOLDER, cone, buildId, heldId } from '../contract/build-id.mjs'

const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')

test('BUILD_ID is the id of the sources as they are (run node contract/build-id.mjs if not)', () => {
  assert.match(BUILD_ID, /^sha256:[0-9a-f]{64}$/)
  assert.strictEqual(heldId(), BUILD_ID)
  assert.strictEqual(BUILD_ID, buildId(), `${HOLDER} is stale: run node contract/build-id.mjs`)
})

test('the cone is the main entry and every module it reaches at run time', () => {
  const files = cone()
  assert.strictEqual(files[0] < files[files.length - 1], true, 'in path order')
  for (const f of [MAIN, HOLDER, 'kernel/runtime.ts', 'kernel/node.ts', 'kernel/store.ts', 'seam/index.ts', 'seam/commit.ts', 'ops/rowops.ts', 'ops/quantile.ts', 'contract/index.ts'])
    assert.ok(files.includes(f), `${f} is in the cone`)
  for (const f of files) assert.ok(f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith('types/'), `${f} is a run-time source`)
  // the JSX runtime's and the devtools' own entries are not the fold
  assert.ok(!files.includes('api/jsx-runtime.ts') && !files.includes('devtools/entry.ts'))
})

test('the id moves with any change to any file of the cone, and with nothing else', () => {
  const base = buildId()
  const files = cone()
  for (const f of files) {
    if (f === HOLDER) continue
    const changed = buildId(ROOT, (p: string) => (p === f ? read(p) + '\n// one more line\n' : read(p)))
    assert.notStrictEqual(changed, base, `a change to ${f} moves the id`)
  }
  // no file outside the cone is read
  const asked = new Set<string>()
  buildId(ROOT, (p: string) => (asked.add(p), read(p)))
  assert.deepStrictEqual([...asked].filter((p) => !files.includes(p)), [])
  // the holder is left out, and CRLF reads as LF
  assert.strictEqual(buildId(ROOT, (p: string) => (p === HOLDER ? read(p) + '\n// x\n' : read(p))), base)
  assert.strictEqual(buildId(ROOT, (p: string) => read(p).replace(/\n/g, '\r\n')), base)
})

// The modules Node loads when it runs the main entry, found by a resolve
// hook in a process of its own, as paths from the root.
function loaded(): string[] {
  const entry = join(ROOT, MAIN)
  const script = `
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
const seen = new Set()
registerHooks({
  resolve(spec, ctx, next) {
    const r = next(spec, ctx)
    if (r.url.startsWith('file:')) seen.add(fileURLToPath(r.url))
    return r
  },
})
await import(${JSON.stringify(entry)})
process.stdout.write(JSON.stringify([...seen]))
`
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script], { encoding: 'utf8' })
  return (JSON.parse(out) as string[])
    .map((f) => relative(ROOT, f).split(sep).join('/'))
    .filter((f) => !f.startsWith('..'))
    .sort()
}

test('the cone is exactly the modules Node loads to run the main entry', () => {
  const run = loaded()
  assert.ok(run.length > 20 && run.includes('render/index.ts') && run.includes(HOLDER), `${run.length} modules loaded`)
  assert.deepStrictEqual(cone(), run)
})
