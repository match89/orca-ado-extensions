import { assert, test } from 'orca/testing'
import { MAX_WORD_DIFF_CHARS, changeStarts, nextChange, parseDiff, partners, splitRows, wordDiff, type DiffRow } from './diff-model'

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

test('splitRows pairs each run of removed lines with the added lines after it, and keeps context on both sides', () => {
  const rows = [
    row('hunk', null, null, '@@ -1,6 +1,4 @@'),
    row('context', 1, 1, 'a'),
    row('del', 2, null, 'b'),
    row('del', 3, null, 'c'),
    row('del', 4, null, 'd'),
    row('add', null, 2, 'B'),
    row('context', 5, 3, 'e'),
    row('add', null, 4, 'f'),
    row('hunk', null, null, '@@ -9,1 +6,2 @@'),
    row('del', 9, null, 'x'),
    row('add', null, 6, 'X'),
    row('add', null, 7, 'Y'),
    row('del', 10, null, 'gone')
  ]
  const shown = splitRows(rows).map(split =>
    split.kind === 'hunk' ? `${split.at} hunk` : `${split.at} ${split.left?.text ?? '-'}|${split.right?.text ?? '-'}${split.left !== null && split.left === split.right ? ' same' : ''}`
  )
  assert.deepEqual(shown, ['0 hunk', '1 a|a same', '2 b|B', '3 c|-', '4 d|-', '6 e|e same', '7 -|f', '8 hunk', '9 x|X', '10 -|Y', '12 gone|-'])

  assert.deepEqual(
    [...partners(rows)].sort(([a], [b]) => a - b),
    [
      [2, 5],
      [5, 2],
      [9, 10],
      [10, 9]
    ]
  )
})

test('wordDiff marks only the words that changed between a removed line and its added line', () => {
  assert.deepEqual(wordDiff('const b = 2', 'const b = 3'), { old: [[10, 11]], new: [[10, 11]] })
  assert.deepEqual(wordDiff('let a = f(x)', 'let b = f(y)'), {
    old: [
      [4, 5],
      [10, 11]
    ],
    new: [
      [4, 5],
      [10, 11]
    ]
  })
  assert.deepEqual(wordDiff('return value', 'return value ?? fallback'), { old: [], new: [[12, 24]] })
  assert.equal(wordDiff('alpha beta', 'gamma'), null, 'nothing shared')
  const long = `${'x'.repeat(MAX_WORD_DIFF_CHARS)} y`
  assert.equal(wordDiff(long, `${long} z`), null, 'too long to compare')
})
