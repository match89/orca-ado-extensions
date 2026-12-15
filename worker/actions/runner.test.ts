import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, hostError, mountWorker, test } from 'orca/testing'
import type { ActionList, ActionTarget } from '../../src/shared/actions'
import type { LogChunk, RunSummary, RunView } from '../../src/shared/pipelines'
import type { PrReview } from '../../src/shared/reviews'
import type { DetailPr, WorkItemDetails, WorkItemSummary } from '../../src/shared/work'
import { ACTION_CHANGED, ACTION_GONE, ACTION_NEEDS_REPO, ACTION_UNTRUSTED, agentNotFound, CHECKOUT_FORK, NO_ITEM_WORKSPACE, REPO_GONE, RUN_NO_REPO } from '../messages'
import { toPrSummary, type RawPullRequest } from '../ado/pullrequests'
import { memoryStore } from '../test-support'
import type { WorkspaceEntry } from '../workspace/focused'
import { createLinkStore } from '../workspace/links'
import { createPendingLinks } from '../workspace/pending'
import type { AdoRemote } from '../workspace/remotes'
import { createAgentNames } from './agent-name'
import { createActionTrust } from './catalog'
import { createHandbacks } from './handback'
import { multiRepoContract, outputContract } from './output'
import { runContextFiles } from './run-context'
import { createCreateGuard } from '../workspace/create-guard'
import { applies, registerActionHandlers, type ActionDeps } from './runner'
import { prApplies, runApplies } from './subjects'

const T0 = Date.parse('2026-12-11T09:00:00Z')
const ITEM_URL = 'https://dev.azure.com/contoso/Fabrikam%20Web/_workitems/edit/1204'
const WEB: AdoRemote = { remote: 'origin', org: 'contoso', project: 'Fabrikam Web', repo: 'web-app' }
const WEB_KEY = 'contoso/fabrikam web/web-app'
const API: AdoRemote = { remote: 'origin', org: 'contoso', project: 'Fabrikam Web', repo: 'api' }
const API_KEY = 'contoso/fabrikam web/api'
const API_PROJECT = 'repo-api'
const PROJECT = 'repo-web'
const NEW_ID = 'repo-web::/repos/web-1204'
const BRANCH = 'feature/1204-add-vehicle-search-filters'
const ITEM: ActionTarget = { kind: 'workItem', org: 'contoso', id: 1204 }
const TARGET: ActionTarget = { ...ITEM, repo: WEB_KEY }
const IMPLEMENT = [
  '---',
  'title: Implement with the team agent',
  'on: workItem',
  'workspace: newBranch',
  'agent:',
  '  cli: copilot',
  '  name: implementer',
  'context: [item, comments]',
  '---',
  'Implement #{{item.id}} on {{branch}}. Read {{contextDir}}/item.md first.',
  ''
].join('\n')
const REVIEW = '---\ntitle: Review my work\non: workItem\nworkspace: current\nwhen:\n  state: Active\n---\nReview it.\n'

const ME_ID = 'me-0001'
const SOURCE = 'feature/77-faster-search'
const PR_TARGET: ActionTarget = { kind: 'pullRequest', org: 'contoso', projectId: 'proj-1', repoId: 'repo-1', prId: 77 }
const RUN_TARGET: ActionTarget = { kind: 'run', org: 'contoso', projectId: 'proj-1', buildId: 4512 }
const FIX_BRANCH = 'fix/web-app-ci-20261211.3'
const PR_REVIEW = '---\ntitle: Review with the team agent\non: pullRequest\nworkspace: prSource\nwhen:\n  role: reviewer\n  target: [main]\ncontext: [pr, diff]\n---\nReview !{{pr.id}} ({{pr.source}} into {{pr.target}}). Context: {{contextDir}}.\n'
const RUN_FIX = '---\ntitle: Fix the failure\non: run\nworkspace: runBranch\nwhen:\n  result: [failed]\ncontext: [run, failedLogs]\n---\nFix {{run.pipeline}} {{run.number}} on {{branch}}.\n'

function rawPrOf(over: Partial<RawPullRequest> = {}): RawPullRequest {
  return {
    pullRequestId: 77,
    status: 'active',
    title: 'Faster search',
    sourceRefName: `refs/heads/${SOURCE}`,
    targetRefName: 'refs/heads/main',
    createdBy: { id: 'author-1', displayName: 'Grace Hopper' },
    creationDate: new Date(T0).toISOString(),
    repository: { id: 'repo-1', name: 'web-app', project: { id: 'proj-1', name: 'Fabrikam Web' } },
    reviewers: [{ id: ME_ID, displayName: 'Ada', vote: 0 }],
    ...over
  }
}

function reviewOf(): PrReview {
  const pr = toPrSummary(rawPrOf(), 'contoso')
  const files = ['src/search.ts', 'src/filters.ts'].map(file => ({ path: file, originalPath: null, kind: 'edited' as const }))
  return { key: { org: 'contoso', projectId: 'proj-1', repoId: 'repo-1', prId: 77 }, pr, description: 'Speeds up search.', myVote: 0, files, moreFiles: false, threads: [], threadCount: 0, loadedAt: T0 }
}

function runViewOf(over: Partial<RunSummary> = {}): RunView {
  const run: RunSummary = {
    org: 'contoso',
    projectId: 'proj-1',
    buildId: 4512,
    projectName: 'Fabrikam Web',
    pipeline: { id: 7, name: 'Web App CI' },
    runNumber: '20261211.3',
    url: 'https://dev.azure.com/contoso/Fabrikam%20Web/_build/results?buildId=4512',
    branch: 'main',
    prId: null,
    reason: 'individualCI',
    repository: { id: 'repo-1', name: 'web-app' },
    requestedFor: { id: 'u1', name: 'Ada' },
    state: 'failed',
    queuedAt: T0,
    startedAt: T0,
    finishedAt: T0,
    stages: null,
    approvals: [],
    mine: true,
    watched: false,
    ...over
  }
  const step = { id: 'step-1', name: 'Test', state: 'failed' as const, startedAt: T0, finishedAt: T0, logId: 9, logLines: 500, errorCount: 1, warningCount: 0, issues: [] }
  const job = { id: 'job-1', name: 'Build', state: 'failed' as const, startedAt: T0, finishedAt: T0, logId: 8, issues: [], steps: [step] }
  const stage = { id: 'stage-1', identifier: 'Build', name: 'Build', state: 'failed' as const, startedAt: T0, finishedAt: T0, attempt: 1, jobs: [job], canRetry: false, approvalId: null }
  const failures = [{ stageId: 'stage-1', jobId: 'job-1', stepId: 'step-1', path: 'Build / Build / Test', issues: [], logId: 9 }]
  return { org: 'contoso', run, stages: [stage] as RunView['stages'], failures, canCancel: false, updatedAt: T0, stale: false }
}

function logOf(logId: number, first = 1): LogChunk {
  const total = 500
  const lines = Array.from({ length: total - first + 1 }, (_, index) => `\u001b[31mline ${first + index}\u001b[0m`)
  return { logId, first, lines, total }
}

function detailsOf(over: Partial<WorkItemSummary> = {}): WorkItemDetails {
  const item = { org: 'contoso', id: 1204, type: 'User Story', title: 'Add vehicle search filters', state: 'Active', url: ITEM_URL, parentId: null, ...over } as WorkItemSummary
  return { item, descriptionMd: 'Filter by make.', acceptanceMd: '', comments: [], links: [], assignee: null, tasks: [], moreTasks: 0, tasksRead: true, prs: [], taskTypes: [], taskType: null, readAt: 0 }
}

async function setup(
  run: (desk: Awaited<ReturnType<typeof deskOf>>) => Promise<void>,
  launch: () => unknown = () => ({ terminalId: 'term-1' }),
  over: Partial<ActionDeps> = {},
  options: { api?: boolean } = {}
): Promise<void> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ado-runner-')))
  try {
    await run(await deskOf(dir, launch, over, options))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function deskOf(dir: string, launch: () => unknown, over: Partial<ActionDeps>, options: { api?: boolean } = {}) {
  const main: WorkspaceEntry = { id: 'web-main', kind: 'worktree', name: 'web-main', path: path.join(dir, 'web-main'), branch: 'main', hostId: null, projectId: PROJECT }
  const created: WorkspaceEntry = { id: NEW_ID, kind: 'worktree', name: BRANCH, path: path.join(dir, 'web-1204'), branch: `refs/heads/${BRANCH}`, hostId: null, projectId: PROJECT }
  await fs.mkdir(path.join(main.path, '.github/ado-actions'), { recursive: true })
  await fs.mkdir(created.path)
  await fs.writeFile(path.join(main.path, '.github/ado-actions/implement.md'), IMPLEMENT)
  await fs.writeFile(path.join(main.path, '.github/ado-actions/review.md'), REVIEW)
  const listed = [main]
  // A second repository in Orca, for work that spans both.
  const apiMain: WorkspaceEntry = { id: 'api-main', kind: 'worktree', name: 'api-main', path: path.join(dir, 'api-main'), branch: 'main', hostId: null, projectId: API_PROJECT }
  if (options.api) {
    await fs.mkdir(apiMain.path)
    listed.push(apiMain)
  }
  const apiFolder = (folder: string) => options.api === true && (folder === apiMain.path || folder.startsWith(path.join(dir, 'api-')))
  const calls: { method: string; params: unknown }[] = []
  const { store } = memoryStore()
  const links = await createLinkStore(store, () => T0)
  const agentNames = createAgentNames(() => T0)
  const creating = createCreateGuard()
  const handbacks = await createHandbacks(store, () => T0)
  const guarded: string[] = []
  const deps: ActionDeps = {
    call: async (method, params) => {
      calls.push({ method, params })
      if (method === 'workspace.list') return { workspaces: listed, truncated: false }
      if (method === 'workspace.readContext') return null
      if (method === 'project.list')
        return {
          projects: [
            { id: PROJECT, name: 'web-app', kind: 'git', hostId: null, path: main.path },
            ...(options.api ? [{ id: API_PROJECT, name: 'api', kind: 'git', hostId: null, path: apiMain.path }] : [])
          ]
        }
      if (method === 'workspace.create') {
        const { name, projectId } = params as { name: string; projectId: string }
        if (creating.holds(name)) guarded.push(name)
        if (projectId === API_PROJECT) {
          const made: WorkspaceEntry = { ...apiMain, id: `api:${name}`, name, path: path.join(dir, `api-${name.replace(/\W+/g, '-')}`), branch: `refs/heads/${name}` }
          await fs.mkdir(made.path, { recursive: true })
          listed.push(made)
          return { workspaceId: made.id }
        }
        if (name === BRANCH) {
          listed.push(created)
          return { workspaceId: NEW_ID }
        }
        const made: WorkspaceEntry = { ...created, id: `new:${name}`, name, path: path.join(dir, name.replace(/\W+/g, '-')), branch: `refs/heads/${name}` }
        await fs.mkdir(made.path, { recursive: true })
        listed.push(made)
        return { workspaceId: made.id }
      }
      if (method === 'agent.launch') return launch()
      if (method === 'terminal.focus') return {}
      throw new Error(`unexpected ${method}`)
    },
    links,
    pending: createPendingLinks(() => T0),
    log: () => {},
    disarm: () => {},
    remoteSets: async folder => ({ ado: apiFolder(folder) ? [API] : folder === main.path || listed.some(each => each.path === folder && each.id.startsWith('new:')) ? [WEB] : [], other: null }),
    fs,
    handbacks,
    now: () => T0,
    home: path.join(dir, 'home'),
    platform: 'darwin',
    trust: await createActionTrust(store),
    agentNames,
    item: async () => detailsOf().item,
    details: async () => detailsOf(),
    me: async () => null,
    branchTemplate: () => 'feature/{id}-{slug}',
    runBranchTemplate: () => 'fix/{pipeline}-{runNumber}',
    defaultAgent: () => 'claude',
    creating,
    myId: async () => ME_ID,
    pullRequest: async () => rawPrOf(),
    review: async () => reviewOf(),
    fileDiff: async ({ path: file }) => ({ path: file, text: `@@ -1 +1 @@\n-old\n+new ${file}`, lines: { old: 1, new: 1 } }),
    runView: async () => runViewOf(),
    runLog: async ({ logId, first }) => logOf(logId, first),
    defaultBranch: async () => 'main',
    ...over
  }
  const w = await mountWorker({ default: orca => registerActionHandlers(orca, deps, new Map()) })
  const methods = () => calls.map(call => call.method).filter(method => method !== 'workspace.list' && method !== 'project.list' && method !== 'workspace.readContext')
  return { w, calls, methods, main, created, agentNames, guarded, listed, handbacks, home: deps.home }
}

test('a new-branch action needs trust, then creates the workspace bare, writes context and launches the named agent', () =>
  setup(async ({ w, calls, methods, created, agentNames }) => {
    const listed: ActionList = await w.request('actions.list', { target: TARGET })
    assert.deepEqual(
      listed.actions.map(button => [button.key, button.workspace, button.trusted, button.confirm]),
      [
        ['project:implement', 'newBranch', false, true],
        ['project:review', 'current', false, true]
      ]
    )
    const implement = listed.actions[0]
    assert.equal(implement.warning, agentNotFound('implementer', 'copilot'), 'a missing agent file is a warning')

    const preview = await w.request('actions.preview', { target: TARGET, key: implement.key })
    assert.ok(!('status' in preview))
    assert.equal(preview.prompt, `Implement #1204 on ${BRANCH}. Read .orca-ado/context/implement-1204/item.md first.`)
    assert.deepEqual(preview.context, ['.orca-ado/context/implement-1204/item.md', '.orca-ado/context/implement-1204/comments.md'])

    assert.deepEqual(await w.request('actions.run', { target: TARGET, key: implement.key, hash: implement.hash }), { status: 'refused', message: ACTION_UNTRUSTED, tone: 'warning' })
    assert.deepEqual(await w.request('actions.run', { target: TARGET, key: implement.key, hash: 'stale' }), { status: 'refused', message: ACTION_CHANGED, tone: 'warning' })
    assert.deepEqual(methods(), [], 'nothing starts before trust')

    const result = await w.request('actions.run', { target: TARGET, key: implement.key, hash: implement.hash, trust: true })
    assert.deepEqual(result, { status: 'created', branch: BRANCH, agent: 'copilot', workspace: { id: NEW_ID, name: BRANCH } })
    assert.deepEqual(methods(), ['workspace.create', 'agent.launch', 'terminal.focus'])
    const create = calls.find(call => call.method === 'workspace.create')?.params as Record<string, unknown>
    assert.deepEqual(create, { projectId: PROJECT, name: BRANCH, open: true }, 'no agent yet, so the context is there before it starts')
    assert.deepEqual(calls.find(call => call.method === 'agent.launch')?.params, { workspaceId: NEW_ID, agent: 'copilot', prompt: preview.prompt })
    assert.deepEqual((await fs.readdir(path.join(created.path, '.orca-ado/context/implement-1204'))).sort(), ['comments.md', 'item.md'])
    assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: NEW_ID, command: 'copilot' }), 'copilot --agent implementer')

    const again: ActionList = await w.request('actions.list', { target: ITEM })
    assert.deepEqual(
      again.actions.map(button => [button.key, button.trusted, button.confirm]),
      [
        ['project:implement', true, false],
        ['project:review', false, true]
      ],
      'the linked workspace now decides where actions are read from'
    )
  }))

test('actions refuse without a place to run, and when filters hide them', () =>
  setup(async ({ w, methods, home }) => {
    const listed: ActionList = await w.request('actions.list', { target: TARGET })
    const [implement, review] = listed.actions
    assert.deepEqual(await w.request('actions.run', { target: TARGET, key: review.key, hash: review.hash, trust: true }), { status: 'refused', message: NO_ITEM_WORKSPACE, tone: 'warning' })
    const unknownRepo: ActionTarget = { ...ITEM, repo: 'contoso/fabrikam web/api' }
    assert.deepEqual(await w.request('actions.run', { target: unknownRepo, key: implement.key, hash: implement.hash, trust: true }), { status: 'refused', message: ACTION_GONE, tone: 'warning' })

    await fs.mkdir(path.join(home, '.orca-azure-devops/actions'), { recursive: true })
    await fs.writeFile(path.join(home, '.orca-azure-devops/actions/mine.md'), IMPLEMENT)
    const own: ActionList = await w.request('actions.list', { target: ITEM })
    assert.deepEqual(own.actions.map(button => button.key), ['user:mine'], 'without a repo only your own actions are read')
    assert.deepEqual(await w.request('actions.run', { target: ITEM, key: 'user:mine', hash: own.actions[0].hash, trust: true }), { status: 'refused', message: ACTION_NEEDS_REPO, tone: 'warning' })
    assert.deepEqual(methods(), [])

    const details = detailsOf({ state: 'New' })
    assert.equal(applies({ type: null, state: ['active'], assignedToMe: null }, details, null), false)
    assert.equal(applies({ type: ['user story'], state: null, assignedToMe: null }, details, null), true)
    const mine = { ...details, assignee: { displayName: 'Ada', uniqueName: 'ADA@contoso.com' } } as WorkItemDetails
    assert.equal(applies({ type: null, state: null, assignedToMe: true }, mine, 'ada@contoso.com'), true)
    assert.equal(applies({ type: null, state: null, assignedToMe: true }, mine, null), false, 'unknown me is not me')
    assert.equal(applies({ type: null, state: null, assignedToMe: false }, details, 'ada@contoso.com'), true)
  }))

test('a launch that fails after the workspace was made still names the workspace, and leaves no agent name behind', async () => {
  for (const failure of [hostError('capability_denied', 'no'), hostError('timeout', 'slow')]) {
    await setup(
      async ({ w, agentNames }) => {
        const [implement] = ((await w.request('actions.list', { target: TARGET })) as ActionList).actions
        const run = w.request('actions.run', { target: TARGET, key: implement.key, hash: implement.hash, trust: true })
        if (failure.code === 'capability_denied') assert.deepEqual(((await run) as { workspace?: unknown }).workspace, { id: NEW_ID, name: BRANCH })
        else await assert.rejects(run)
        assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: NEW_ID, command: 'copilot' }), null, failure.code)
      },
      () => {
        throw failure
      }
    )
  }
})

async function writeAction(main: WorkspaceEntry, name: string, text: string): Promise<void> {
  await fs.writeFile(path.join(main.path, `.github/ado-actions/${name}.md`), text)
}

test("a work item action makes the other repositories' worktrees on its branch and tells the agent where they are", () =>
  setup(
    async ({ w, calls, methods, guarded, listed, agentNames }) => {
      const wanted = IMPLEMENT.replace('context: [item, comments]', 'context: [item]\nrepos: [ap*]\noutput: pullRequestDraft')
      await writeAction(listed[0], 'implement', wanted)
      const [implement] = ((await w.request('actions.list', { target: TARGET })) as ActionList).actions
      const preview = await w.request('actions.preview', { target: TARGET, key: implement.key })
      assert.ok(!('status' in preview))
      assert.deepEqual(preview.also, ['api'], 'the repos the action names, when in Orca')
      const gone = await w.request('actions.preview', { target: { ...TARGET, also: ['contoso/fabrikam web/nope'] }, key: implement.key })
      assert.deepEqual(gone, { status: 'refused', message: REPO_GONE, tone: 'warning' })

      const result = await w.request('actions.run', { target: { ...TARGET, also: [API_KEY] }, key: implement.key, hash: implement.hash, trust: true })
      assert.equal((result as { status: string }).status, 'created')
      assert.deepEqual(methods(), ['workspace.create', 'workspace.create', 'agent.launch', 'terminal.focus'])
      const creates = calls.filter(call => call.method === 'workspace.create').map(call => call.params)
      assert.deepEqual(creates[1], { projectId: API_PROJECT, name: BRANCH, open: false }, 'the other repo gets the same branch, in the background')
      assert.deepEqual(guarded, [BRANCH], 'and the arm hook leaves it alone')
      const sibling = listed.find(entry => entry.id === `api:${BRANCH}`)
      assert.ok(sibling)
      const prompt = (calls.find(call => call.method === 'agent.launch')?.params as { prompt: string }).prompt
      assert.ok(prompt.startsWith(preview.prompt), prompt)
      assert.match(prompt, /## Repositories/)
      assert.ok(prompt.includes(`- api: \`${sibling.path}\``), prompt)
      assert.ok(prompt.endsWith(multiRepoContract()), 'a pull request draft over several repositories asks for one per repository')
      assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: NEW_ID, command: 'copilot' }), `copilot --agent implementer --add-dir '${sibling.path}'`)

      await writeAction(listed[0], 'review', REVIEW)
      const again = ((await w.request('actions.list', { target: ITEM })) as ActionList).actions
      const review = again.find(button => button.key === 'project:review')
      assert.ok(review)
      const reviewed = await w.request('actions.preview', { target: ITEM, key: review.key })
      assert.deepEqual(!('status' in reviewed) && reviewed.also, ['api'], "an existing workspace brings the item's other worktrees")
      await w.request('actions.run', { target: ITEM, key: review.key, hash: review.hash, trust: true })
      assert.equal(agentNames.commandFor({ agent: 'claude', workspaceId: NEW_ID, command: 'claude' }), `claude --add-dir '${sibling.path}'`)
    },
    undefined,
    {},
    { api: true }
  ))

test('a pull request action creates a workspace on the source branch, then reuses it', () =>
  setup(async ({ w, calls, methods, main, guarded }) => {
    await writeAction(main, 'review-pr', PR_REVIEW)
    const listed: ActionList = await w.request('actions.list', { target: PR_TARGET })
    assert.deepEqual(listed.actions.map(button => [button.key, button.blocked]), [['project:review-pr', null]], 'work item actions stay off pull requests')
    const [action] = listed.actions

    const preview = await w.request('actions.preview', { target: PR_TARGET, key: action.key })
    assert.ok(!('status' in preview))
    assert.equal(preview.place, `New workspace on ${SOURCE}, from origin/${SOURCE}`)
    assert.equal(preview.prompt, `Review !77 (${SOURCE} into main). Context: .orca-ado/context/review-pr-pr-77.`)

    const result = await w.request('actions.run', { target: PR_TARGET, key: action.key, hash: action.hash, trust: true })
    assert.deepEqual(result, { status: 'created', branch: SOURCE, agent: 'claude', workspace: { id: `new:${SOURCE}`, name: SOURCE } })
    assert.deepEqual(calls.find(call => call.method === 'workspace.create')?.params, { projectId: PROJECT, name: SOURCE, baseBranch: `origin/${SOURCE}`, open: true })
    assert.deepEqual(guarded, [SOURCE], 'the arm hook is told to keep out while the action creates')
    const dir = path.join(main.path, '..', SOURCE.replace(/\W+/g, '-'), '.orca-ado/context/review-pr-pr-77')
    assert.deepEqual((await fs.readdir(dir)).sort(), ['diff.md', 'pr.md'])
    assert.match(await fs.readFile(path.join(dir, 'diff.md'), 'utf8'), /\+new src\/filters\.ts/)

    const again = await w.request('actions.run', { target: PR_TARGET, key: action.key, hash: action.hash })
    assert.deepEqual(again, { status: 'sent', agent: 'claude', workspace: { id: `new:${SOURCE}`, name: SOURCE } })
    assert.deepEqual(methods(), ['workspace.create', 'agent.launch', 'terminal.focus', 'agent.launch', 'terminal.focus'])
  }))

test("a pull request action can list the other pull requests of its work items, such as the same change in another repository", () => {
  const review = reviewOf()
  const own: DetailPr = { prId: 77, title: review.pr.title, target: 'main', state: 'open', build: null, policies: null, url: review.pr.url }
  const api: DetailPr = { prId: 77, title: 'Api filters', target: 'develop', state: 'open', build: 'failed', policies: null, url: 'https://dev.azure.com/contoso/Fabrikam%20Web/_git/api/pullrequest/77' }
  const reads: number[] = []
  return setup(
    async ({ w, main }) => {
      await writeAction(main, 'review-pr', PR_REVIEW.replace('context: [pr, diff]', 'context: [pr, relatedPrs]'))
      const [action] = ((await w.request('actions.list', { target: PR_TARGET })) as ActionList).actions
      await w.request('actions.run', { target: PR_TARGET, key: action.key, hash: action.hash, trust: true })
      const dir = path.join(main.path, '..', SOURCE.replace(/\W+/g, '-'), '.orca-ado/context/review-pr-pr-77')
      assert.equal(
        await fs.readFile(path.join(dir, 'related-prs.md'), 'utf8'),
        '# Other pull requests for the work items of !77\n\nOften the same change in another repository; review or fix them together.\n\n' +
          `- api !77 Api filters (open, into develop, build failed), for #1204, #1300: ${api.url}\n`
      )
      assert.deepEqual(reads.sort(), [1204, 1300, 1301])
    },
    undefined,
    {
      review: async () => ({ ...review, pr: { ...review.pr, workItemIds: [1204, 1300, 1301] } }),
      details: async (_org, id) => {
        reads.push(id)
        if (id === 1301) throw new Error('gone')
        return { ...detailsOf({ id }), prs: id === 1204 ? [own, api] : [api] }
      }
    }
  )
})

test("a run's related pull requests come from the pull request it built", () => {
  const files = runContextFiles(['relatedPrs'], { view: runViewOf(), logs: [], omittedLogs: [], related: null })
  assert.match(files['related-prs.md'], /^# Other pull requests for the work items of run Web App CI 20261211\.3\n\nThis run didn't build a pull request/)
})

test('an action that hands back a draft asks for it in the prompt, clears the last one and expects the new one', () =>
  setup(async ({ w, calls, main, handbacks }) => {
    await writeAction(main, 'review-pr', PR_REVIEW.replace('context: [pr, diff]', 'context: [pr]\noutput: reviewComments'))
    const [action] = (await w.request('actions.list', { target: PR_TARGET })).actions
    const dir = path.join(main.path, '..', SOURCE.replace(/\W+/g, '-'), '.orca-ado/context/review-pr-pr-77')
    const preview = await w.request('actions.preview', { target: PR_TARGET, key: action.key })
    assert.ok(!('status' in preview))
    const contract = outputContract('reviewComments').replace('{{outputFile}}', '.orca-ado/context/review-pr-pr-77/output.json')
    assert.equal(preview.prompt, `Review !77 (${SOURCE} into main). Context: .orca-ado/context/review-pr-pr-77.\n\n${contract}`)

    await w.request('actions.run', { target: PR_TARGET, key: action.key, hash: action.hash, trust: true })
    await fs.writeFile(path.join(dir, 'output.json'), '{"summary":"old"}')
    await w.request('actions.run', { target: PR_TARGET, key: action.key, hash: action.hash })
    assert.equal(calls.filter(call => call.method === 'agent.launch').length, 2)
    assert.deepEqual((await fs.readdir(dir)).sort(), ['pr.md'], "the last run's draft is gone before the agent starts")
    assert.deepEqual(
      handbacks.of(PR_TARGET).map(record => [record.id, record.actionTitle, record.output, record.contextDir, record.seen]),
      [[`new:${SOURCE}:.orca-ado/context/review-pr-pr-77`, 'Review with the team agent', 'reviewComments', '.orca-ado/context/review-pr-pr-77', null]],
      'a rerun replaces the record'
    )
    assert.deepEqual(handbacks.of(ITEM), [])
  }))

test('pull request actions follow their filters and refuse forks', async () => {
  await setup(
    async ({ w, main, methods }) => {
      await writeAction(main, 'review-pr', PR_REVIEW)
      const [action] = ((await w.request('actions.list', { target: PR_TARGET })) as ActionList).actions
      assert.equal(action.blocked, CHECKOUT_FORK)
      assert.deepEqual(await w.request('actions.run', { target: PR_TARGET, key: action.key, hash: action.hash, trust: true }), { status: 'refused', message: CHECKOUT_FORK, tone: 'warning' })
      assert.deepEqual(methods(), [])
    },
    undefined,
    { pullRequest: async () => rawPrOf({ forkSource: { repository: {} } }) }
  )
  await setup(
    async ({ w, main }) => {
      await writeAction(main, 'review-pr', PR_REVIEW)
      const [action] = ((await w.request('actions.list', { target: PR_TARGET })) as ActionList).actions
      assert.equal(action.blocked, CHECKOUT_FORK, "a local main isn't the fork's main")
    },
    undefined,
    { pullRequest: async () => rawPrOf({ sourceRefName: 'refs/heads/main', forkSource: { repository: {} } }) }
  )
  await setup(
    async ({ w, main }) => {
      await writeAction(main, 'review-pr', PR_REVIEW)
      assert.deepEqual(((await w.request('actions.list', { target: PR_TARGET })) as ActionList).actions, [], 'only reviewers see a reviewer action')
    },
    undefined,
    { myId: async () => 'someone-else' }
  )
  const pr = toPrSummary(rawPrOf({ isDraft: true }), 'contoso')
  const when = { role: null, draft: null, repo: null, target: null }
  assert.equal(prApplies({ ...when, draft: false }, pr, null), false)
  assert.equal(prApplies({ ...when, target: ['release/*'] }, pr, null), false)
  assert.equal(prApplies({ ...when, repo: ['WEB-*'] }, pr, null), true, 'globs ignore case')
  assert.equal(prApplies({ ...when, role: 'author' }, pr, 'AUTHOR-1'), true)
  assert.equal(prApplies({ ...when, role: 'author' }, pr, null), false, 'unknown me is nobody')
})

test('a run on the default branch gets a fix branch from it, with the failed log tail as context', () =>
  setup(async ({ w, calls, main }) => {
    await writeAction(main, 'fix-run', RUN_FIX)
    const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
    assert.equal(action.key, 'project:fix-run')
    const result = await w.request('actions.run', { target: RUN_TARGET, key: action.key, hash: action.hash, trust: true })
    assert.deepEqual(result, { status: 'created', branch: FIX_BRANCH, agent: 'claude', workspace: { id: `new:${FIX_BRANCH}`, name: FIX_BRANCH } })
    assert.deepEqual(calls.find(call => call.method === 'workspace.create')?.params, { projectId: PROJECT, name: FIX_BRANCH, baseBranch: 'origin/main', open: true })
    assert.deepEqual(calls.find(call => call.method === 'agent.launch')?.params, { workspaceId: `new:${FIX_BRANCH}`, agent: 'claude', prompt: `Fix Web App CI 20261211.3 on ${FIX_BRANCH}.` })
    const logs = await fs.readFile(path.join(main.path, '..', FIX_BRANCH.replace(/\W+/g, '-'), '.orca-ado/context/fix-run-run-4512/failed-logs.md'), 'utf8')
    assert.match(logs, /line 500/)
    assert.ok(!/line 300\b|\u001b/.test(logs), 'only the plain tail is kept')
  }))

test('run actions follow the result filter and use the run branch off the default one', async () => {
  await setup(
    async ({ w, main }) => {
      await writeAction(main, 'fix-run', RUN_FIX)
      assert.deepEqual(((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions, [])
    },
    undefined,
    { runView: async () => runViewOf({ state: 'succeeded' }) }
  )
  await setup(
    async ({ w, main, calls }) => {
      await writeAction(main, 'fix-run', RUN_FIX)
      const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
      await w.request('actions.run', { target: RUN_TARGET, key: action.key, hash: action.hash, trust: true })
      assert.deepEqual(calls.find(call => call.method === 'workspace.create')?.params, { projectId: PROJECT, name: SOURCE, baseBranch: `origin/${SOURCE}`, open: true })
    },
    undefined,
    { runView: async () => runViewOf({ branch: SOURCE, prId: 77 }) }
  )
  await setup(
    async ({ w, main, calls }) => {
      await writeAction(main, 'fix-run', RUN_FIX)
      const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
      assert.equal(action.blocked, null, 'a pull request build naming only its merge ref works on the source branch')
      await w.request('actions.run', { target: RUN_TARGET, key: action.key, hash: action.hash, trust: true })
      assert.deepEqual(calls.find(call => call.method === 'workspace.create')?.params, { projectId: PROJECT, name: SOURCE, baseBranch: `origin/${SOURCE}`, open: true })
    },
    undefined,
    { runView: async () => runViewOf({ branch: 'refs/pull/77/merge', prId: 77 }), pullRequest: async () => rawPrOf() }
  )
  await setup(
    async ({ w, main }) => {
      await writeAction(main, 'fix-run', RUN_FIX)
      const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
      assert.equal(action.blocked, CHECKOUT_FORK)
    },
    undefined,
    { runView: async () => runViewOf({ branch: 'refs/pull/77/merge', prId: 77 }), pullRequest: async () => rawPrOf({ forkSource: { repository: {} } }) }
  )
  await setup(
    async ({ w, home }) => {
      await fs.mkdir(path.join(home, '.orca-azure-devops/actions'), { recursive: true })
      await fs.writeFile(path.join(home, '.orca-azure-devops/actions/fix-run.md'), RUN_FIX)
      const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
      assert.equal(action.blocked, RUN_NO_REPO, 'only your own actions show, and they say why they cannot run')
    },
    undefined,
    { runView: async () => runViewOf({ repository: null }) }
  )
  const run = runViewOf().run
  const when = { result: null, pipeline: null, branch: null }
  assert.equal(runApplies({ ...when, result: ['partiallySucceeded'] }, { ...run, state: 'warning' }), true)
  assert.equal(runApplies({ ...when, result: ['failed'] }, { ...run, state: 'running' }), false, 'a running run has no result yet')
  assert.equal(runApplies({ ...when, pipeline: ['web app *'], branch: ['ma?n'] }, run), true)
})
