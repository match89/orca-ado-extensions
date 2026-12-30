import { assert, test } from 'orca/testing'
import { MAX_DRAFT_COMMENTS, MAX_DRAFT_PRS, hashOf, multiRepoContract, outputContract, parseOutput } from './output'

test('a review hands back its summary, vote and comments, with the vote named as in the contract', () => {
  const text = JSON.stringify({
    summary: ' Looks fine. ',
    vote: 'approveWithSuggestions',
    comments: [{ file: 'src/a.ts', line: 3, text: 'Rename this.' }, { text: 'General note.', side: 'old' }]
  })
  assert.deepEqual(parseOutput('reviewComments', text), {
    draft: {
      kind: 'reviewComments',
      summary: 'Looks fine.',
      vote: 'suggestions',
      comments: [
        { file: '/src/a.ts', line: 3, side: null, text: 'Rename this.' },
        { file: null, line: null, side: 'old', text: 'General note.' }
      ]
    }
  })
})

test('a review that breaks the contract is reported, not half read', () => {
  const problem = (data: unknown) => {
    const parsed = parseOutput('reviewComments', typeof data === 'string' ? data : JSON.stringify(data))
    return 'problem' in parsed ? parsed.problem : null
  }
  assert.equal(problem('{ nope'), "output.json isn't valid JSON.")
  assert.equal(problem([]), 'output.json must hold a JSON object.')
  assert.match(problem({ vote: 'lgtm' }) ?? '', /^vote must be approve/)
  assert.equal(problem({ comments: [{ line: 2, text: 'x' }] }), 'Comment 1: a line needs a file.')
  assert.equal(problem({ comments: [{ file: 'a', line: 0, text: 'x' }] }), 'Comment 1: line must be a whole number from 1 up.')
  assert.equal(problem({ comments: [{ file: 'a' }] }), 'Comment 1: text is required.')
  assert.match(problem({ comments: Array.from({ length: MAX_DRAFT_COMMENTS + 1 }, () => ({ text: 'x' })) }) ?? '', /at most 50 can be handed back/)
  assert.equal(problem({}), 'The review has no summary, vote or comments.')
})

test('a pull request draft needs a title and keeps the listed work items once', () => {
  const parsed = parseOutput('pullRequestDraft', JSON.stringify({ title: 'Fix search', targetBranch: 'refs/heads/main', workItems: [5, 5, 9] }))
  assert.deepEqual(parsed, {
    draft: { kind: 'pullRequestDraft', pullRequests: [{ repo: null, title: 'Fix search', description: '', targetBranch: 'main', draft: false, workItems: [5, 9] }] }
  })
  const untitled = parseOutput('pullRequestDraft', JSON.stringify({ description: 'x' }))
  assert.ok('problem' in untitled && untitled.problem === 'title is required.')
  const items = parseOutput('pullRequestDraft', JSON.stringify({ title: 't', workItems: ['5'] }))
  assert.ok('problem' in items && items.problem === 'workItems must be a list of work item ids.')
})

test('a draft for several repositories names the repository of each pull request, once each', () => {
  const parsed = parseOutput('pullRequestDraft', JSON.stringify({ pullRequests: [{ repo: 'web-app', title: 'Web' }, { repo: 'api', title: 'Api', draft: true }] }))
  assert.deepEqual('draft' in parsed && parsed.draft.kind === 'pullRequestDraft' ? parsed.draft.pullRequests.map(spec => [spec.repo, spec.draft]) : null, [['web-app', false], ['api', true]])
  const problem = (data: unknown) => {
    const result = parseOutput('pullRequestDraft', JSON.stringify(data))
    return 'problem' in result ? result.problem : null
  }
  assert.equal(problem({ pullRequests: [] }), 'pullRequests must be a list of pull requests.')
  assert.equal(problem({ pullRequests: [{ title: 'Web' }] }), 'Pull request 1: repo is required.')
  assert.equal(problem({ pullRequests: [{ repo: 'api', title: 'A' }, { repo: 'API', title: 'B' }] }), 'API has more than one pull request.')
  assert.equal(problem({ pullRequests: [{ repo: 'api', title: 'A' }, { repo: 'web', workItems: ['5'] }] }), 'Pull request 2: title is required.')
  assert.match(problem({ pullRequests: Array.from({ length: MAX_DRAFT_PRS + 1 }, (_, index) => ({ repo: `r${index}`, title: 't' })) }) ?? '', /at most/)
  assert.match(multiRepoContract(), /"pullRequests"/)
})

test('the contract names the output file and tells the agent not to write to Azure DevOps', () => {
  for (const output of ['reviewComments', 'pullRequestDraft'] as const) {
    assert.match(outputContract(output), /\{\{outputFile\}\}/)
    assert.match(outputContract(output), /^Don't (post|create)/m)
  }
  assert.equal(hashOf('a'), hashOf('a'))
  assert.notEqual(hashOf('a'), hashOf('b'))
})

test('proposed action files are read with their folder, and bad names or duplicates are refused', () => {
  const parsed = parseOutput('actionFiles', JSON.stringify({ notes: 'Two buttons.', files: [{ name: 'review.md', reason: 'Uses reviewer.', text: '---\ntitle: R\n---\nGo' }, { name: 'mine.md', where: 'user', text: 'x\n' }] }))
  assert.deepEqual(parsed, {
    draft: {
      kind: 'actionFiles',
      notes: 'Two buttons.',
      files: [
        { name: 'review.md', source: 'project', reason: 'Uses reviewer.', text: '---\ntitle: R\n---\nGo\n' },
        { name: 'mine.md', source: 'user', reason: null, text: 'x\n' }
      ]
    }
  })
  const problem = (data: unknown) => {
    const read = parseOutput('actionFiles', JSON.stringify(data))
    return 'problem' in read ? read.problem : null
  }
  assert.match(problem({ files: [{ name: '../x.md', text: 'x' }] }) ?? '', /^File 1: name the file/)
  assert.match(problem({ files: [{ name: 'setup-instructions.md', text: 'x' }] }) ?? '', /^File 1: name the file/)
  assert.equal(problem({ files: [{ name: 'a.md', text: 'x' }, { name: 'A.md', text: 'y' }] }), 'a.md is proposed twice for the same folder.')
  assert.equal(problem({ files: [] }), 'The draft has no files and no notes.')
  assert.deepEqual(parseOutput('actionFiles', JSON.stringify({ notes: 'Nothing to add.' })), { draft: { kind: 'actionFiles', notes: 'Nothing to add.', files: [] } })
})

test('a walkthrough hands back its summary, criteria, steps with hunks, and flags', () => {
  const text = JSON.stringify({
    summary: ' Adds search. ',
    criteria: [{ text: 'Results show', status: 'met' }, { text: 'Paging', status: 'not-addressed', note: 'Later.' }],
    steps: [
      { title: 'Types', what: 'A query type.', why: 'Shared by both.', ties: 'Task #5', hunks: [{ file: 'src/a.ts', startLine: 1, endLine: 4 }] },
      { title: 'Tests', what: 'Covers it.' }
    ],
    flags: [{ kind: 'risk', text: 'Slow on big lists.', file: '/src/a.ts', line: 3 }, { kind: 'outOfScope', text: 'Renames a style.' }]
  })
  assert.deepEqual(parseOutput('walkthrough', text), {
    draft: {
      kind: 'walkthrough',
      summary: 'Adds search.',
      criteria: [
        { text: 'Results show', status: 'met', note: null },
        { text: 'Paging', status: 'not-addressed', note: 'Later.' }
      ],
      steps: [
        { title: 'Types', what: 'A query type.', why: 'Shared by both.', ties: 'Task #5', hunks: [{ file: '/src/a.ts', startLine: 1, endLine: 4 }] },
        { title: 'Tests', what: 'Covers it.', why: '', ties: '', hunks: [] }
      ],
      flags: [
        { kind: 'risk', text: 'Slow on big lists.', file: '/src/a.ts', line: 3 },
        { kind: 'outOfScope', text: 'Renames a style.', file: null, line: null }
      ]
    }
  })
  const contract = outputContract('walkthrough')
  for (const part of ['{{outputFile}}', 'met, partial or not-addressed', 'risk, question or outOfScope', 'At most 30 steps, 30 criteria, 20 flags and 10 hunks per step', '4,000 characters']) {
    assert.ok(contract.includes(part), part)
  }
})

test('a walkthrough that breaks the contract or its limits is reported', () => {
  const step = { title: 'T', what: 'W' }
  const base = { summary: 'S', steps: [step] }
  const problem = (data: unknown) => {
    const parsed = parseOutput('walkthrough', JSON.stringify(data))
    return 'problem' in parsed ? parsed.problem : null
  }
  assert.equal(problem(base), null)
  assert.equal(problem({ steps: [step] }), 'summary is required.')
  assert.equal(problem({ summary: 'S' }), 'The walkthrough has no steps.')
  assert.equal(problem({ ...base, steps: {} }), 'steps must be a list.')
  assert.equal(problem({ ...base, steps: [{ title: 'T' }] }), 'Step 1: what is required.')
  assert.equal(problem({ ...base, steps: Array.from({ length: 31 }, () => step) }), 'There are 31 steps; at most 30 can be handed back.')
  assert.equal(problem({ ...base, criteria: Array.from({ length: 31 }, () => ({ text: 'c', status: 'met' })) }), 'There are 31 criteria; at most 30 can be handed back.')
  assert.equal(problem({ ...base, flags: Array.from({ length: 21 }, () => ({ kind: 'risk', text: 'f' })) }), 'There are 21 flags; at most 20 can be handed back.')
  const hunks = Array.from({ length: 11 }, () => ({ file: '/a', startLine: 1, endLine: 1 }))
  assert.equal(problem({ ...base, steps: [{ ...step, hunks }] }), 'Step 1: There are 11 hunks; at most 10 can be handed back.')
  assert.equal(problem({ ...base, summary: 'x'.repeat(4001) }), 'summary is longer than 4,000 characters.')
  assert.equal(problem({ ...base, criteria: [{ text: 'c', status: 'done' }] }), 'Criterion 1: status must be met, partial or not-addressed.')
  assert.equal(problem({ ...base, flags: [{ kind: 'bug', text: 'f' }] }), 'Flag 1: kind must be risk, question or outOfScope.')
  assert.equal(problem({ ...base, flags: [{ kind: 'risk', text: 'f', line: 2 }] }), 'Flag 1: a line needs a file.')
  assert.equal(problem({ ...base, steps: [{ ...step, hunks: [{ file: '/a', startLine: 5, endLine: 2 }] }] }), 'Step 1: hunk 1: endLine comes before startLine.')
  assert.equal(problem({ ...base, steps: [{ ...step, hunks: [{ file: '/a', startLine: 0, endLine: 2 }] }] }), 'Step 1: hunk 1: startLine must be a whole number from 1 up.')
  assert.equal(problem({ ...base, steps: [{ ...step, hunks: [{ file: '/a', startLine: 1 }] }] }), 'Step 1: hunk 1: startLine and endLine are required.')
})
