// conformance/public-types.test.ts — C5 (BACKING.md section 10): the row
// number is not public. A backing's row numbers differ from server to
// server, so data gives out only text keys (section 5); in the shipped
// types, RowNumber appears only where a backing meets data: RowRead,
// RowBacking and Teller. The type programs that check the shipped types stay
// four, and check.public.ts keeps its backed() fixtures and their negatives
// (tsc itself makes each @ts-expect-error bite: an unused one is an error).
//
// The shipped .d.ts files are read with the TypeScript compiler, not line by
// line, so where a declaration starts and what a comment holds do not
// matter: every node outside the three interfaces (and RowNumber's own
// declaration and its brand's) is walked.

import { test } from 'node:test'
import assert from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (path: string): string => readFileSync(root + path, 'utf8')

const BACKING_INTERFACES = new Set(['RowRead', 'RowBacking', 'Teller'])
const NUMBER_NAMES = new Set(['RowNumber', 'rowNumberBrand'])

// The statements RowNumber may be named in: the three interfaces (every
// member), RowNumber's declaration and its brand's.
function home(s: ts.Statement): string | null {
  if (ts.isInterfaceDeclaration(s) && BACKING_INTERFACES.has(s.name.text)) return s.name.text
  if (ts.isTypeAliasDeclaration(s) && s.name.text === 'RowNumber') return 'RowNumber'
  if (ts.isVariableStatement(s)) {
    const ds = s.declarationList.declarations
    if (ds.length === 1 && ts.isIdentifier(ds[0].name) && ds[0].name.text === 'rowNumberBrand') return 'rowNumberBrand'
  }
  return null
}

// A backing given to data: one of the three interfaces as the whole type of
// a declared function's parameter (backed(backing: RowBacking)). Any other
// use of them outside their own declarations (indexed, keyof, extended,
// a type argument, a return or member type, a callback's parameter, a
// re-export) could take a RowNumber out without naming it.
function givenIn(id: ts.Identifier): boolean {
  const ref = id.parent
  if (!ts.isTypeReferenceNode(ref) || ref.typeName !== id || ref.typeArguments !== undefined) return false
  const param = ref.parent
  return ts.isParameter(param) && param.type === ref && ts.isFunctionDeclaration(param.parent)
}

interface Found {
  where: string // path:line
  what: string // the code around it
  in: string // the top-level statement it is in
}

// Every place a shipped .d.ts names RowNumber (or its brand), and every use
// of the three interfaces other than a backing given in; and, apart, the
// statements RowNumber is named in at home.
function scan(path: string): { leaks: Found[]; homes: string[] } {
  const sf = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const leaks: Found[] = []
  const homes: string[] = []
  const found = (n: ts.Node, s: ts.Statement): Found => ({
    where: `${path}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`,
    what: n.parent.getText(sf).slice(0, 100),
    in: s.getText(sf).split('\n')[0].slice(0, 60),
  })
  for (const s of sf.statements) {
    const h = home(s)
    const walk = (n: ts.Node): void => {
      if (ts.isIdentifier(n)) {
        if (h !== null) {
          if (n.text === 'RowNumber') homes.push(h)
        } else if (NUMBER_NAMES.has(n.text)) leaks.push(found(n, s))
        else if (BACKING_INTERFACES.has(n.text) && !givenIn(n)) leaks.push(found(n, s))
      }
      ts.forEachChild(n, walk)
    }
    walk(s)
  }
  return { leaks, homes }
}

test('C5: RowNumber appears in the shipped types only in RowRead, RowBacking and Teller', () => {
  const pub = scan('types/public.d.ts')
  assert.deepStrictEqual(pub.leaks, [], 'types/public.d.ts names RowNumber, or reaches into a backing interface, outside RowRead, RowBacking and Teller')
  // it is declared once, and each of the three names it
  assert.deepStrictEqual([...new Set(pub.homes)].sort(), ['RowBacking', 'RowNumber', 'RowRead', 'Teller'])
  assert.strictEqual(pub.homes.filter((h) => h === 'RowNumber').length, 1)
  // backed() is the one place a backing is given in
  const sf = ts.createSourceFile('p', read('types/public.d.ts'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const backedFn = sf.statements.find((s) => ts.isFunctionDeclaration(s) && s.name?.text === 'backed') as ts.FunctionDeclaration
  assert.strictEqual(backedFn.parameters[0].type?.getText(sf), 'RowBacking')
  // the other shipped types never name it, nor any of the three
  for (const path of ['types/jsx-runtime.d.ts', 'types/devtools.d.ts']) {
    const other = scan(path)
    assert.deepStrictEqual([other.leaks, other.homes], [[], []], `${path} names RowNumber or a backing interface`)
  }
  // and every shipped .d.ts is one of those three (package.json's exports)
  const pkg = JSON.parse(read('package.json'))
  const shipped = new Set<string>()
  for (const entry of Object.values(pkg.exports) as Record<string, string>[]) if (entry.types) shipped.add(entry.types)
  assert.deepStrictEqual([...shipped].sort(), ['./types/devtools.d.ts', './types/jsx-runtime.d.ts', './types/public.d.ts'])
})

test('C5: the type programs stay four, and check.public.ts keeps backed() with its negatives', () => {
  const pkg = JSON.parse(read('package.json'))
  const programs = (pkg.scripts.typecheck as string).split('&&').map((s) => s.trim())
  assert.strictEqual(programs.length, 4, pkg.scripts.typecheck)
  for (const p of programs) assert.match(p, /^tsc -p types(\/tsconfig\.[a-z]+\.json)?$/)
  const configs = readdirSync(root + 'types').filter((f) => /^tsconfig.*\.json$/.test(f))
  assert.deepStrictEqual(configs.sort(), ['tsconfig.auto.json', 'tsconfig.json', 'tsconfig.jsx.json', 'tsconfig.public.json'])
  const fixture = read('types/check.public.ts')
  assert.match(fixture, /\bbacked<Row>\(myBacking/, 'backed() over a RowBacking')
  assert.match(fixture, /const myBacking: RowBacking = \{/, 'a RowBacking, every call implemented')
  assert.match(fixture, /versionOf\(bk, 'a'\)/, 'versionOf on a backed source')
  // the negatives: every write verb refused on a backed source's lens (at a
  // row, by a step, at a field, on its root), and a plain number refused
  // where a RowNumber goes
  for (const neg of [/@ts-expect-error[^\n]*\n\s*bk\.at\('a'\)\.set\(/, /@ts-expect-error[^\n]*\n\s*bk\.a\.set\(/, /@ts-expect-error[^\n]*\n\s*bk\.a\.val\.set\(/, /@ts-expect-error[^\n]*\n\s*bk\.insert\(/, /@ts-expect-error[^\n]*\n\s*myBacking\.read\(3,/])
    assert.match(fixture, neg)
})
