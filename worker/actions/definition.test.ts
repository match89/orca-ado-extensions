import { assert, test } from 'orca/testing'
import { actionIdOf, globMatches, readAction, render, type Variables } from './definition'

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
      agent: { cli: 'copilot', name: 'implementer', model: null, effort: null },
      inputs: [],
      context: ['item', 'comments'],
      confirm: null,
      output: null,
      body: 'Implement {{item.title}}. Context: {{contextDir}}.',
      repos: []
    }
  })
  const plain = readAction('plain.md', file(BASIC))
  assert.ok('action' in plain && plain.action.context.join() === 'item' && plain.action.agent.cli === null)
})

test('an action declares a model and inputs its prompt uses as {{input.name}}', () => {
  const read = readAction(
    'fix.md',
    file('title: Fix\non: workItem\nworkspace: newBranch\nagent:\n  model: gpt-5\ninputs:\n  scope:\n    title: What to fix\n    required: true\n  depth:\n    options: [quick, deep]\n    default: quick', 'Fix {{input.scope}}, {{input.depth}}.')
  )
  assert.ok('action' in read)
  assert.equal(read.action.agent.model, 'gpt-5')
  assert.deepEqual(read.action.inputs, [
    { name: 'scope', title: 'What to fix', default: null, options: null, required: true },
    { name: 'depth', title: 'depth', default: 'quick', options: ['quick', 'deep'], required: false }
  ])
  assert.match(problemOf(file('title: F\non: workItem\nworkspace: newBranch', 'Fix {{input.scope}}.')) ?? '', /^Unknown variable \{\{input.scope\}\}/)
  assert.match(problemOf(file('title: F\non: workItem\nworkspace: newBranch\ninputs:\n  depth:\n    options: [quick]\n    default: deep')) ?? '', /default must be one of its options/)
  assert.match(problemOf(file('title: F\non: workItem\nworkspace: newBranch\nagent:\n  model: "gpt 5; rm"')) ?? '', /isn't a model name/)
  const levelled = readAction('fix.md', file('title: F\non: workItem\nworkspace: newBranch\nagent:\n  model: gpt-5\n  effort: high'))
  assert.ok('action' in levelled && levelled.action.agent.effort === 'high')
  assert.match(problemOf(file('title: F\non: workItem\nworkspace: newBranch\nagent:\n  effort: high')) ?? '', /agent.effort needs agent.model/)
  assert.match(problemOf(file('title: F\non: workItem\nworkspace: newBranch\nagent:\n  model: gpt-5\n  effort: "very high"')) ?? '', /effort/)
  assert.match(problemOf(file('title: F\non: workItem\nworkspace: newBranch\ninputs:\n  _bad:\n    title: Bad')) ?? '', /name an input/)
})

test('pull request and run actions have their own workspaces, filters, context and variables', () => {
  const pr = readAction('review.md', file('title: Review\non: pullRequest\nworkspace: prSource\nwhen:\n  role: reviewer\n  draft: false\n  target: [main, release/*]\ncontext: [pr, diff]', 'Review !{{pr.id}} into {{pr.target}}.'))
  assert.ok('action' in pr && pr.action.on === 'pullRequest')
  assert.deepEqual(pr.action.when, { role: 'reviewer', draft: false, repo: null, target: ['main', 'release/*'] })
  const run = readAction('fix.md', file('title: Fix\non: run\nworkspace: runBranch\nwhen:\n  result: [failed, partiallySucceeded]\n  pipeline: web-*\ncontext: [failedLogs]', 'Fix {{run.pipeline}} {{run.number}}.'))
  assert.ok('action' in run && run.action.on === 'run')
  assert.deepEqual(run.action.when, { result: ['failed', 'partiallySucceeded'], pipeline: ['web-*'], branch: null })
  assert.match(problemOf(file('title: Fix\non: workItem\nworkspace: runBranch')) ?? '', /^workspace must be newBranch or current for a work item/)
  assert.match(problemOf(file('title: R\non: pullRequest\nworkspace: prSource\nwhen:\n  state: Active', 'Go.')) ?? '', /^when.state isn't a filter for a pull request/)
  assert.match(problemOf(file('title: R\non: pullRequest\nworkspace: prSource\ncontext: [item]', 'Go.')) ?? '', /^context "item" isn't known for a pull request/)
  assert.match(problemOf(file('title: R\non: run\nworkspace: runBranch\nwhen:\n  result: [green]', 'Go.')) ?? '', /^when.result "green" isn't known/)
  assert.match(problemOf(file('title: R\non: run\nworkspace: runBranch'), 'r.md') ?? 'ok', /Unknown variable \{\{item.title\}\}/, 'variables belong to their kind')
})

test('a review is handed back from pull request actions and a pull request draft from work item actions', () => {
  const draft = readAction('implement.md', file(`${BASIC}\noutput: pullRequestDraft`))
  assert.ok('action' in draft && draft.action.output === 'pullRequestDraft')
  const review = readAction('review.md', file('title: R\non: pullRequest\nworkspace: prSource\noutput: reviewComments', 'Go.'))
  assert.ok('action' in review && review.action.output === 'reviewComments')
  assert.equal(problemOf(file(`${BASIC}\noutput: reviewComments`)), 'output: reviewComments is for actions on a pull request.')
  assert.equal(problemOf(file('title: R\non: run\nworkspace: runBranch\noutput: pullRequestDraft', 'Go.')), 'output: pullRequestDraft is for actions on a work item.')
  assert.match(problemOf(file(`${BASIC}\noutput: patch`)) ?? '', /^output must be none, pullRequestDraft or reviewComments/)
})

test('globs match whole names, ignoring case', () => {
  assert.equal(globMatches('release/*', 'Release/2026.12'), true)
  assert.equal(globMatches('web-?', 'web-a'), true)
  assert.equal(globMatches('web', 'web-app'), false)
  assert.equal(globMatches('a.b', 'axb'), false, 'only * and ? are special')
})

test('invalid action files say what is wrong', () => {
  const cases: [string, string, RegExp][] = [
    ['bad name!.md', file(BASIC), /^Name the file/],
    ['a.md', file(`${BASIC}\nextra: 1`), /^Unknown key "extra"/],
    ['a.md', file(`title: ${'x'.repeat(61)}\non: workItem\nworkspace: newBranch`), /longer than 60/],
    ['a.md', file('on: workItem\nworkspace: newBranch'), /^title is required/],
    ['a.md', file('title: T\non: workItem\nworkspace: elsewhere'), /^workspace must be newBranch or current for a work item/],
    ['a.md', file(`${BASIC}\nagent:\n  cli: codex`), /^agent.cli must be copilot or claude/],
    ['a.md', file(`${BASIC}\nagent:\n  name: "x; rm -rf /"`), /^agent.name may hold/],
    ['a.md', file(`${BASIC}\ncontext: [item, secrets]`), /^context "secrets" isn't known/],
    ['a.md', file(`${BASIC}\nconfirm: yes`), /^confirm must be true or false/],
    ['a.md', file(`${BASIC}\nwhen:\n  area: Web`), /^when.area isn't a filter for a work item/],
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

test('work item actions name the other repositories they need with patterns; other actions cannot', () => {
  const read = readAction('implement.md', file(`${BASIC}\nrepos: [api, shared-*, api]`))
  assert.ok('action' in read && read.action.on === 'workItem')
  assert.deepEqual(read.action.repos, ['api', 'shared-*'])
  assert.equal(problemOf(file('title: R\non: pullRequest\nworkspace: prSource\nrepos: api', 'Go.')), 'repos is for actions on a work item.')
  assert.equal(problemOf(file(`${BASIC}\nrepos: []`)), 'repos must be a name or a list of names.')
})
