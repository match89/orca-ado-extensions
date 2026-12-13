import { assert, test } from 'orca/testing'
import { splitFrontMatter } from './front-matter'

const doc = (yaml: string, body = 'Do it.') => `---\n${yaml}\n---\n${body}`

test('front matter reads nested maps, lists, quotes and scalars, and keeps the body', () => {
  const yaml = [
    'title: "Implement: #1"   # a comment',
    "name: 'it''s'",
    "quip: 'It''s #1' # not part of it",
    'on: workItem',
    'when:',
    '  type: [User Story, Bug]',
    '  state:',
    '    - New',
    '    - "Active"',
    '  assignedToMe: true',
    'context:',
    '- item',
    '- comments',
    'confirm: false',
    'empty: ~',
    'hash: a#b'
  ].join('\n')
  assert.deepEqual(splitFrontMatter(`\uFEFF${doc(yaml, '\nBody line\r\n')}`.replace(/\n/g, '\r\n')), {
    data: {
      title: 'Implement: #1',
      name: "it's",
      quip: "It's #1",
      on: 'workItem',
      when: { type: ['User Story', 'Bug'], state: ['New', 'Active'], assignedToMe: true },
      context: ['item', 'comments'],
      confirm: false,
      empty: null,
      hash: 'a#b'
    },
    body: 'Body line'
  })
})

test('front matter problems name the line', () => {
  const cases: [string, RegExp][] = [
    ['No front matter', /^The file must start with/],
    ['---\ntitle: x\n', /closing ---/],
    [doc('title: a\ntitle: b'), /^Line 3: .*title.* twice/],
    [doc('title:\n\tx: 1'), /^Line 3: .*tab/i],
    [doc('a:\n  b: 1\n c: 2'), /^Line 4: /],
    [doc('title: "open'), /^Line 2: /]
  ]
  for (const [text, problem] of cases) {
    const read = splitFrontMatter(text)
    assert.ok('error' in read && problem.test(read.error), `${JSON.stringify(text)} → ${JSON.stringify(read)}`)
  }
})
