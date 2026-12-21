// conformance/side-effects.test.ts — the package lists the modules a bare
// import keeps, so a bundle keeps the operators (data 5: fero's
// data-fixes.3).
//
// The operators register themselves when their module runs: api/index.ts
// (and seam/index.ts) import ops/*.ts bare, for that effect alone. A
// bundler drops a module imported bare when package.json's `sideEffects`
// says it has none, and then group, the set operators and the quantiles
// throw "has no implementation yet". The list held only the built
// modules (./dist/ops/*.js), so a bundle of the SOURCE (fero imports
// api/index.ts by path) dropped all eight.
//
// The check: walk the static import cone of every `exports` entry (in its
// source form; type-only imports leave nothing at run time and are not
// followed); every module imported bare in it must be listed, as its
// source file and as its built file in dist/; and every built file the
// list names on its own (not by a wildcard) must have its source listed
// too. Read with the TypeScript compiler, so comments do not count.

import { test } from 'node:test'
import assert from 'node:assert'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  sideEffects: string[]
  exports: Record<string, string | { import?: string; default?: string }>
}

// './dist/api/index.js' -> 'api/index.ts'
const sourceOf = (built: string): string => built.replace(/^\.\/dist\//, '').replace(/\.js$/, '.ts')
const builtOf = (source: string): string => './dist/' + source.replace(/\.ts$/, '.js')

// sideEffects patterns as bundlers read them: relative to the package
// root, `*` within one folder, `**` across folders, a pattern with no `/`
// matched against the file name alone.
function listed(path: string): boolean {
  const p = path.startsWith('./') ? path : './' + path
  return pkg.sideEffects.some((pat) => {
    const re = new RegExp(
      '^' +
        pat
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replace(/\*\*/g, '\u0000')
          .replace(/\*/g, '[^/]*')
          .replace(/\u0000/g, '.*')
          .replace(/\?/g, '[^/]') +
        '$',
    )
    return pat.includes('/') ? re.test(p) || re.test(p.slice(2)) : re.test(p.slice(p.lastIndexOf('/') + 1))
  })
}

function entries(): string[] {
  const out = new Set<string>()
  for (const v of Object.values(pkg.exports)) {
    const target = typeof v === 'string' ? v : v.import ?? v.default
    if (target !== undefined && target.startsWith('./dist/')) out.add(sourceOf(target))
  }
  return [...out]
}

// every module of the entries' cones, and the modules imported bare in them
function walk(): { cone: Set<string>; bare: Map<string, string> } {
  const cone = new Set<string>()
  const bare = new Map<string, string>() // module -> first importer
  const todo = entries()
  while (todo.length > 0) {
    const file = todo.pop()!
    if (cone.has(file)) continue
    cone.add(file)
    const sf = ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest)
    for (const s of sf.statements) {
      let spec: string | null = null
      let isBare = false
      if (ts.isImportDeclaration(s)) {
        if (s.importClause?.isTypeOnly === true) continue
        spec = (s.moduleSpecifier as ts.StringLiteral).text
        isBare = s.importClause === undefined
      } else if (ts.isExportDeclaration(s) && s.moduleSpecifier !== undefined) {
        if (s.isTypeOnly) continue
        spec = (s.moduleSpecifier as ts.StringLiteral).text
      }
      if (spec === null || !spec.startsWith('.')) continue
      const target = relative(root, join(root, dirname(file), spec)).split('\\').join('/')
      assert.ok(existsSync(join(root, target)), `${file} imports ${spec}, which is not there`)
      if (isBare && !bare.has(target)) bare.set(target, file)
      todo.push(target)
    }
  }
  return { cone, bare }
}

test('every module an entry imports bare is listed in sideEffects, as its source and as its built file', () => {
  const { cone, bare } = walk()
  assert.ok(cone.has('api/index.ts') && cone.size > 20, 'the walk reached the cone')
  for (const op of ['rowops', 'aggregate', 'between', 'setops', 'bucket', 'ordered', 'misc', 'quantile'])
    assert.ok(bare.has(`ops/${op}.ts`), `ops/${op}.ts is imported bare`)
  const missing: string[] = []
  for (const [mod, by] of bare) {
    if (!listed(mod)) missing.push(`${mod} (imported bare by ${by})`)
    if (!listed(builtOf(mod))) missing.push(`${builtOf(mod)} (imported bare by ${by}, built)`)
  }
  assert.deepStrictEqual(missing, [], 'sideEffects leaves out modules that a bare import keeps')
})

test('every built file sideEffects names has its source named too', () => {
  const missing = pkg.sideEffects
    .filter((p) => p.startsWith('./dist/') && !p.includes('*'))
    .filter((p) => !listed(sourceOf(p)))
  assert.deepStrictEqual(missing, [])
  // a pattern over built files has its twin over the sources
  for (const p of pkg.sideEffects.filter((x) => x.startsWith('./dist/') && x.includes('*')))
    assert.ok(pkg.sideEffects.includes('./' + sourceOf(p)), `${p} has no twin over the sources`)
})
