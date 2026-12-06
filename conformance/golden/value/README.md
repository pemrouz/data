# fero's hand-made value files

These 26 files are copies of fero's `crates/wire/golden/value-*.txt` and
`bad-value-*.txt`, taken at fero commit `a42517fc`. They are copied, not
linked: a later change in fero does not reach them. To take a newer set,
copy the files again and say which fero commit they came from here.

Each file is one value in fero's SHAPES section 4 form:

- the first line is `= ` and then JSON: `{"form":"value","value":...}` for a
  good value (the value written as tagged lists, such as `["int","300"]`),
  or `{"form":"value","refused":"Name"}` for bytes fero's strict read refuses;
- every other line is hex bytes, with a comment after `#`.

`conformance/value.test.ts` reads them (BACKING.md check C1). Every good
file must decode to its value, and data's encoder must give the same bytes.
Every bad file must be refused, but for the few that only break what fero's
strict read checks and data's decoder trusts (BACKING.md section 4); the
test names each of those, with why.
