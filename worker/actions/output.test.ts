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
