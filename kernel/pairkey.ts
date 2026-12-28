// kernel/pairkey.ts — the one key inside data of a row of a source of rows in
// two levels (data 5, D3; STATUS.md, "fero's slice 4, part 2: sources in two
// levels").
//
// A row of such a source sits at two keys, its partition's and its own, each
// any string (SCHEDULE clause 11: NUL and `__proto__` among them). Inside
// data it is keyed by one string, the pair joined so that no two pairs share
// one: each NUL in a part becomes NUL then U+0001, and the two parts join
// with two NULs. An escaped part never holds two NULs in a row and never
// ends with one, so the first two NULs of a joined key are its separator.
// NUL is the smallest code unit, so joined keys compare as their pairs do,
// the partition's text first and then the row's (UTF-16 code units,
// JavaScript's <): a tie, a limit, and every output with no order of its own
// compare one string a row. The joined key never leaves data: every key that
// goes out is the row's text, its partition's beside it.
//
// v2's bug was a join with no escape, which made two pairs one key (`a/b`,
// `c` and `a`, `b/c`); conformance/two.test.ts plants it.

const SEP = '\0\0'

function esc(s: string): string {
  return s.indexOf('\0') === -1 ? s : s.replaceAll('\0', '\0\u0001')
}

function unesc(s: string): string {
  return s.indexOf('\0') === -1 ? s : s.replaceAll('\0\u0001', '\0')
}

// The joined key of a pair.
export function joinPair(part: string, row: string): string {
  return esc(part) + SEP + esc(row)
}

// A partition's text as the index keys it: the joined keys' part before
// their separator.
export function partEsc(part: string): string {
  return esc(part)
}

// The index's key of a joined key's partition (no unescape).
export function partEscOf(key: string): string {
  return key.slice(0, key.indexOf(SEP))
}

// The partition's text of a joined key.
export function partOfKey(key: string): string {
  return unesc(key.slice(0, key.indexOf(SEP)))
}

// The row's text of a joined key.
export function rowOfKey(key: string): string {
  return unesc(key.slice(key.indexOf(SEP) + 2))
}
