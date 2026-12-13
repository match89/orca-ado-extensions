import { assert, test } from 'orca/testing'
import { actionIdOf, readAction, render, type Variables } from './definition'

const file = (yaml: string, body = 'Implement {{item.title}}. Context: {{contextDir}}.') => `---\n${yaml}\n---\n${body}\n`
const BASIC = 'title: Implement\non: workItem\nworkspace: newBranch'
const problemOf = (text: string, name = 'implement.md') => {
  const read = readAction(name, text)
  return 'problem' in read ? read.problem : null
}

test('an action file becomes a definition with defaults', () => {
  const read = readAction('implement.md', file(`${BASIC}\nagent:\n  cli: copilot\n  name: implementer\ncontext: [item, comments, item]\nwhen:\n  type: Bug`))
  assert.deepEqual(read, {
    action: {
      id: 'implement',
      title: 'Implement',
      on: 'workItem',
      when: { type: ['Bug'], state: null, assignedToMe: null },
      workspace: 'newBranch',
      agent: { cli: 'copilot', name: 'implementer' },
      context: ['item', 'comments'],
      confirm: null,
      body: 'Implement {{item.title}}. Context: {{contextDir}}.'
    }
  })
  const plain = readAction('plain.md', file(BASIC))
  assert.ok('action' in plain && plain.action.context.join() === 'item' && plain.action.agent.cli === null)
})

test('pull request and run actions are listed as coming later, not as mistakes', () => {
  assert.equal(problemOf(file('title: Review\non: pullRequest\nworkspace: prSource')), 'on: pullRequest is supported in a later version.')
  assert.equal(problemOf(file('title: Fix\non: workItem\nworkspace: runBranch')), 'workspace: runBranch is for a pull request or run action, supported in a later version.')
  assert.equal(problemOf(file(`${BASIC}\noutput: reviewComments`)), 'output: reviewComments is supported in a later version.')
})

test('invalid action files say what is wrong', () => {
  const cases: [string, string, RegExp][] = [
    ['bad name!.md', file(BASIC), /^Name the file/],
    ['a.md', file(`${BASIC}\nextra: 1`), /^Unknown key "extra"/],
    ['a.md', file(`title: ${'x'.repeat(61)}\non: workItem\nworkspace: newBranch`), /longer than 60/],
    ['a.md', file('on: workItem\nworkspace: newBranch'), /^title is required/],
    ['a.md', file('title: T\non: workItem\nworkspace: elsewhere'), /^workspace must be newBranch or current/],
    ['a.md', file(`${BASIC}\nagent:\n  cli: codex`), /^agent.cli must be copilot or claude/],
    ['a.md', file(`${BASIC}\nagent:\n  name: "x; rm -rf /"`), /^agent.name may hold/],
    ['a.md', file(`${BASIC}\ncontext: [item, secrets]`), /^context "secrets" isn't known/],
    ['a.md', file(`${BASIC}\nconfirm: yes`), /^confirm must be true or false/],
    ['a.md', file(`${BASIC}\nwhen:\n  area: Web`), /^when.area isn't a work item filter/],
    ['a.md', file(BASIC, '   '), /prompt .* is empty/],
    ['a.md', file(BASIC, 'Read {{env.HOME}}'), /^Unknown variable \{\{env.HOME\}\}/]
  ]
  for (const [name, text, problem] of cases) {
    const found = problemOf(text, name)
    assert.ok(found !== null && problem.test(found), `${name}: ${found}`)
  }
})

test('action ids come from safe file names only', () => {
  assert.equal(actionIdOf('fix-bug.v2.md'), 'fix-bug.v2')
  for (const name of ['.hidden.md', 'no-extension', '../x.md', 'sp ace.md', `${'a'.repeat(65)}.md`]) assert.equal(actionIdOf(name), null, name)
})

test('render fills every variable, with or without spaces in the braces', () => {
  const values = { contextDir: 'C', outputFile: 'O', branch: 'B', org: 'o', project: 'p', 'item.id': '7', 'item.type': 'Bug', 'item.title': 'T', 'item.url': 'U' } satisfies Variables
  assert.equal(render('{{ item.id }}/{{item.title}} in {{contextDir}} on {{branch}}', values), '7/T in C on B')
})
