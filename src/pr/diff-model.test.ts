import { assert, test } from 'orca/testing'
import { changeStarts, nextChange, parseDiff, type DiffRow } from './diff-model'

// The worker's format (formatHunks in worker/reviews/diff.ts), hand-written: numbers padded to the widest line number.
const TEXT = [
  '@@ -8,4 +8,5 @@',
  '  8  8 │ const a = 1',
  '- 9    │ const b = 2',
  '+    9 │ const b = 3',
  '+   10 │ const sep = " │ "',
  ' 10 11 │ ',
  '@@ -20,2 +21,1 @@',
  ' 20 21 │ }',
  '-21    │ // gone'
].join('\n')

const row = (kind: DiffRow['kind'], old: number | null, now: number | null, text: string): DiffRow => ({ kind, old, new: now, text })

test('parseDiff reads hunk headers, line numbers, kinds and text that itself holds the separator', () => {
  const rows = parseDiff(TEXT)
  assert.deepEqual(rows, [
    row('hunk', null, null, '@@ -8,4 +8,5 @@'),
    row('context', 8, 8, 'const a = 1'),
    row('del', 9, null, 'const b = 2'),
    row('add', null, 9, 'const b = 3'),
    row('add', null, 10, 'const sep = " │ "'),
    row('context', 10, 11, ''),
    row('hunk', null, null, '@@ -20,2 +21,1 @@'),
    row('context', 20, 21, '}'),
    row('del', 21, null, '// gone')
  ])
})

test('parseDiff skips lines that are not in the format', () => {
  assert.deepEqual(parseDiff('\nnot a diff\n* 1 1 │ x\n+ │ no numbers'), [])
})

test('changeStarts marks the first row of each run of added or deleted lines', () => {
  const kinds: DiffRow['kind'][] = ['hunk', 'context', 'del', 'add', 'add', 'context', 'hunk', 'add', 'context', 'del']
  assert.deepEqual(changeStarts(kinds.map(kind => row(kind, null, null, ''))), [2, 7, 9])
})

test('nextChange steps forward and back between change starts and stops at the ends', () => {
  const starts = [2, 7, 9]
  assert.equal(nextChange(starts, null, 1), 2)
  assert.equal(nextChange(starts, null, -1), 9)
  assert.equal(nextChange(starts, 2, 1), 7)
  assert.equal(nextChange(starts, 4, 1), 7)
  assert.equal(nextChange(starts, 9, 1), null)
  assert.equal(nextChange(starts, 7, -1), 2)
  assert.equal(nextChange(starts, 2, -1), null)
  assert.equal(nextChange([], null, 1), null)
})
