// conformance/public-types.test.ts — C5 (BACKING.md section 10): the row
// number is not public. A backing's row numbers differ from server to
// server, so data gives out only text keys (section 5); in the shipped
// types, RowNumber appears only where a backing meets data: RowRead,
// RowBacking and Teller. The type programs that check the shipped types stay
// four, and check.public.ts keeps its backed() fixtures and their negatives
// (tsc itself makes each @ts-expect-error bite: an unused one is an error).

import { test } from 'node:test'
import assert from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (path: string): string => readFileSync(root + path, 'utf8')

// The code of a .d.ts without its comments (line and block), lines kept.
function code(src: string): string[] {
  const noBlocks = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  return noBlocks.split('\n').map((l) => {
    let inStr: string | null = null
    for (let i = 0; i < l.length; i++) {
      const c = l[i]
      if (inStr !== null) {
        if (c === '\\') i++
        else if (c === inStr) inStr = null
      } else if (c === "'" || c === '"' || c === '`') inStr = c
      else if (c === '/' && l[i + 1] === '/') return l.slice(0, i)
    }
    return l
  })
}

// Each line that names RowNumber, with the top-level declaration it is in
// (shipped .d.ts files start each declaration at column 0).
function uses(path: string): { line: number; decl: string }[] {
  const lines = code(read(path))
  const out: { line: number; decl: string }[] = []
  let decl = '(none)'
  lines.forEach((l, i) => {
    if (/^\S/.test(l) && !/^[})\]]/.test(l)) {
      const m = l.match(/^(?:export\s+)?(?:declare\s+)?(?:interface|type|function|const|class|namespace|let|var)\s+([A-Za-z_$][\w$]*)/)
      decl = m !== null ? m[1] : l.trim()
    }
    if (/\bRowNumber\b/.test(l)) out.push({ line: i + 1, decl })
  })
  return out
}

const BACKING_INTERFACES = new Set(['RowRead', 'RowBacking', 'Teller'])

test('C5: RowNumber appears in the shipped types only in RowRead, RowBacking and Teller', () => {
  const found = uses('types/public.d.ts')
  const outside = found.filter((u) => u.decl !== 'RowNumber' && !BACKING_INTERFACES.has(u.decl))
  assert.deepStrictEqual(outside, [], 'RowNumber named outside the three backing interfaces of types/public.d.ts')
  // it is declared once, and each of the three uses it
  assert.deepStrictEqual(found.filter((u) => u.decl === 'RowNumber').length, 1)
  assert.deepStrictEqual([...new Set(found.map((u) => u.decl))].sort(), ['RowBacking', 'RowNumber', 'RowRead', 'Teller'])
  // the other shipped types never name it
  for (const path of ['types/jsx-runtime.d.ts', 'types/devtools.d.ts'])
    assert.deepStrictEqual(uses(path), [], `${path} names RowNumber`)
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
  assert.match(fixture, /versionOf\(bk, 'a'\)/, 'versionOf on a backed handle')
  // the negatives: every write verb refused on a backed handle, and a plain
  // number refused where a RowNumber goes
  for (const neg of [/@ts-expect-error[^\n]*\n\s*bk\.set\(/, /@ts-expect-error[^\n]*\n\s*bk\.a\.update\(/, /@ts-expect-error[^\n]*\n\s*bk\.insert\(/, /@ts-expect-error[^\n]*\n\s*myBacking\.read\(3,/])
    assert.match(fixture, neg)
})
