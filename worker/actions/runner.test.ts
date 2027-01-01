import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, hostError, mountWorker, test } from 'orca/testing'
import type { ActionList, ActionPreview, ActionTarget } from '../../src/shared/actions'
import type { ReleaseSummary } from '../../src/shared/releases'
import type { TestsView } from '../../src/shared/tests'
import type { PrimaryArtifact } from '../ado/releases'
import type { LogChunk, RunSummary, RunView } from '../../src/shared/pipelines'
import type { PrReview } from '../../src/shared/reviews'
import type { DetailPr, WorkItemDetails, WorkItemSummary } from '../../src/shared/work'
import { ACTION_BRANCH_FIXED, ACTION_CHANGED, ACTION_GONE, actionCustomBad, actionInputMissing, ACTION_NEEDS_REPO, ACTION_UNTRUSTED, agentNotFound, CHECKOUT_FORK, NO_ITEM_WORKSPACE, RELEASE_NO_REPO, REPO_GONE, RUN_NO_REPO } from '../messages'
import { toPrSummary, type RawPullRequest } from '../ado/pullrequests'
import { memoryStore } from '../test-support'
import type { WorkspaceEntry } from '../workspace/focused'
import { createLinkStore } from '../workspace/links'
import { createPendingLinks } from '../workspace/pending'
import type { AdoRemote } from '../workspace/remotes'
import { copilotChatAgentLine, createAgentNames } from './agent-name'
import { createChatLaunch, type ChatRequest } from './chat-launch'
import { createActionChoices } from './customize'
import { createActionTrust } from './catalog'
import { worktreeSubPath, type GitRun } from './folder-worktree'
import { createHandbacks } from './handback'
import { multiRepoContract, outputContract } from './output'
import { runContextFiles } from './run-context'
import { createCreateGuard } from '../workspace/create-guard'
import { applies, registerActionHandlers, type ActionDeps } from './runner'
import { prApplies, releaseApplies, runApplies, testMatches } from './subjects'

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
  return { key: { org: 'contoso', projectId: 'proj-1', repoId: 'repo-1', prId: 77 }, pr, description: 'Speeds up search.', rawDescription: 'Speeds up search.', myVote: 0, files, moreFiles: false, threads: [], threadCount: 0, sourceCommit: null, loadedAt: T0 }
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

const RELEASE_TARGET: ActionTarget = { kind: 'release', org: 'contoso', projectId: 'proj-1', releaseId: 88 }
const RELEASE_BRANCH = 'fix/web-deploy-release-12'
const RELEASE_FIX = '---\ntitle: Fix the release\non: release\nworkspace: artifactBranch\nwhen:\n  stage: [QA*]\ncontext: [release, failures, tests, screenshots]\n---\nFix {{release.definition}} {{release.name}} ({{release.build}} on {{release.branch}}) on {{branch}}.\n'
const TEST_FIX = '---\ntitle: Fix the test\non: test\nworkspace: sourceBranch\nwhen:\n  test: ["*search*"]\ncontext: [tests, screenshots, source]\n---\nFix {{test.title}} ({{test.count}}) from {{source.kind}} {{source.name}} on {{branch}}.\n'

function releaseOf(over: { summary?: Partial<ReleaseSummary>; artifact?: PrimaryArtifact | null } = {}): { view: RunView; summary: ReleaseSummary; artifact: PrimaryArtifact | null } {
  const summary: ReleaseSummary = {
    org: 'contoso',
    projectId: 'proj-1',
    releaseId: 88,
    name: 'Release-12',
    definition: { id: 3, name: 'Web Deploy' },
    url: 'https://dev.azure.com/contoso/proj-1/_releaseProgress?releaseId=88',
    source: '20261211.3 · main',
    createdBy: { id: 'u1', name: 'Ada' },
    createdAt: T0,
    changedAt: T0,
    state: 'failed',
    stages: [
      { id: '1', name: 'Dev', state: 'succeeded' },
      { id: '2', name: 'QA West', state: 'failed' }
    ],
    active: false,
    mine: true,
    watched: false,
    ...over.summary
  }
  const artifact: PrimaryArtifact | null =
    over.artifact === undefined
      ? { pipeline: 'Web App CI', buildId: 4512, version: '20261211.3', branch: 'main', repository: { id: 'repo-1', name: 'web-app', projectId: 'proj-1', projectName: 'Fabrikam Web' } }
      : over.artifact
  return { view: runViewOf(), summary, artifact }
}

function testsOf(): TestsView {
  const shot = (key: string, name: string) => ({ key, name, size: 8 })
  const failed = [
    { runId: 5, resultId: 1, title: 'search finds vehicles', automatedName: 'Search.finds', errorMessage: 'expected 3 rows', stackTrace: 'at search.spec.ts:12', durationMs: 1200, screenshots: [shot('s1', 'search -- finds (failed).png')] },
    { runId: 5, resultId: 2, title: 'login works', automatedName: 'Login.works', errorMessage: 'timeout', stackTrace: '', durationMs: null, screenshots: [shot('s2', '../evil.png')] }
  ]
  return { runs: [{ id: 5, name: 'Cypress', total: 10, passed: 8, failed: 2, url: 'https://example.test/run/5' }], failed, more: false, otherScreenshots: [], notes: [] }
}

function detailsOf(over: Partial<WorkItemSummary> = {}): WorkItemDetails {
  const item = { org: 'contoso', id: 1204, type: 'User Story', title: 'Add vehicle search filters', state: 'Active', url: ITEM_URL, parentId: null, ...over } as WorkItemSummary
  return { item, descriptionMd: 'Filter by make.', acceptanceMd: '', comments: [], links: [], assignee: null, tasks: [], moreTasks: 0, tasksRead: true, prs: [], taskTypes: [], taskType: null, readAt: 0 }
}

/** The worktree an action makes next to the web-main checkout for a branch. */
function worktreeOf(main: WorkspaceEntry, branch: string): string {
  return path.join(path.dirname(main.path), worktreeSubPath('web-app', branch))
}

const IN_MAIN = { id: 'web-main', name: 'web-main' }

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
  // A stand-in for git: each clone is on main, worktrees are recorded as they're added.
  const gitCalls: { folder: string; args: string[] }[] = []
  const worktrees: { path: string; branch: string }[] = []
  const git: GitRun = async (folder, args) => {
    gitCalls.push({ folder, args })
    const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })
    if (args[0] === 'worktree' && args[1] === 'list') {
      const all = [{ path: folder, branch: 'main' }, ...worktrees]
      return ok(all.map(each => `worktree ${each.path}\nHEAD 0000\nbranch refs/heads/${each.branch}\n`).join('\n'))
    }
    if (args[0] === 'rev-parse') return { code: 1, stdout: '', stderr: '' }
    if (args[0] === 'fetch') return ok()
    if (args[0] === 'worktree' && args[1] === 'add') {
      const at = args.indexOf('-b')
      const name = args[at + 1]
      const target = args[at + 2]
      if (creating.holds(name)) guarded.push(name)
      await fs.mkdir(target, { recursive: true })
      worktrees.push({ path: target, branch: name })
      return ok()
    }
    return ok()
  }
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
    releaseBranchTemplate: () => 'fix/{definition}-{release}',
    defaultAgent: () => 'claude',
    choices: await createActionChoices(store),
    modelSuggestions: () => ['gpt-5'],
    creating,
    myId: async () => ME_ID,
    pullRequest: async () => rawPrOf(),
    review: async () => reviewOf(),
    fileDiff: async ({ path: file }) => ({ path: file, text: `@@ -1 +1 @@\n-old\n+new ${file}`, lines: { old: 1, new: 1 } }),
    runView: async () => runViewOf(),
    runLog: async ({ logId, first }) => logOf(logId, first),
    defaultBranch: async () => 'main',
    releaseView: async () => releaseOf(),
    releaseLog: async ({ logId, first }) => logOf(logId, first),
    tests: async () => testsOf(),
    screenshot: async (_org, _project, _source, key) => ({ name: `${key}.png`, data: Buffer.from(`png ${key}`) }),
    projects: { linkOf: async () => null, foldersOf: async () => [] },
    folders: { fs, uid: process.getuid?.() ?? 0, topLevel: async folder => folder, hasHead: async () => true, remotes: async () => [] },
    git,
    chat: null,
    models: null,
    ...over
  }
  const w = await mountWorker({ default: orca => registerActionHandlers(orca, deps, new Map()) })
  const methods = () => calls.map(call => call.method).filter(method => method !== 'workspace.list' && method !== 'project.list' && method !== 'workspace.readContext')
  return { w, calls, methods, main, created, agentNames, guarded, listed, handbacks, home: deps.home, gitCalls, worktrees }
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

test('a pull request action opens a new tab with a git worktree on the source branch, then reuses the worktree', () =>
  setup(async ({ w, calls, methods, main, guarded, gitCalls, agentNames }) => {
    await writeAction(main, 'review-pr', PR_REVIEW)
    const listed: ActionList = await w.request('actions.list', { target: PR_TARGET })
    assert.deepEqual(listed.actions.map(button => [button.key, button.blocked]), [['project:review-pr', null]], 'work item actions stay off pull requests')
    const [action] = listed.actions

    const preview = await w.request('actions.preview', { target: PR_TARGET, key: action.key })
    assert.ok(!('status' in preview))
    assert.equal(preview.place, `New tab in web-main, on ${SOURCE} of web-app in the worktree ${path.basename(path.dirname(main.path))}/web-app-worktrees/feature-77-faster-search (from origin/${SOURCE} when new)`)
    assert.equal(preview.prompt, `Review !77 (${SOURCE} into main). Context: .orca-ado/context/review-pr-pr-77.`)

    const result = await w.request('actions.run', { target: PR_TARGET, key: action.key, hash: action.hash, trust: true })
    const worktree = worktreeOf(main, SOURCE)
    assert.deepEqual(result, { status: 'sent', agent: 'claude', workspace: { id: 'web-main', name: 'web-main' }, worktree: { branch: SOURCE, folder: worktree } })
    assert.deepEqual(
      gitCalls.map(call => call.args.join(' ')),
      ['worktree list --porcelain', 'rev-parse --show-toplevel', `rev-parse --verify --quiet refs/heads/${SOURCE}`, `fetch origin ${SOURCE}`, `worktree add --track -b ${SOURCE} ${worktree} origin/${SOURCE}`]
    )
    const fromCheckout = gitCalls.filter(call => call.args[1] !== '--show-toplevel')
    assert.ok(fromCheckout.every(call => call.folder === main.path), 'the worktree comes from the checkout Orca knows')
    assert.deepEqual(gitCalls.find(call => call.args[1] === '--show-toplevel')?.folder, path.dirname(main.path), 'the folder it goes in is checked not to be in a checkout')
    assert.deepEqual(guarded, [SOURCE], 'the arm hook is told to keep out while the worktree is made')
    const launch = calls.find(call => call.method === 'agent.launch')?.params as { workspaceId: string; prompt: string }
    assert.equal(launch.workspaceId, 'web-main', 'the agent opens in a new tab of the same workspace')
    assert.ok(launch.prompt.includes(`## Where to work\n\nThe code is in a git worktree of web-app at \`${worktree}\`, on branch \`${SOURCE}\``), launch.prompt)
    assert.equal(agentNames.commandFor({ agent: 'claude', workspaceId: 'web-main', command: 'claude' }), `claude --add-dir '${worktree}'`)
    const dir = path.join(main.path, '.orca-ado/context/review-pr-pr-77')
    assert.deepEqual((await fs.readdir(dir)).sort(), ['diff.md', 'pr.md'])
    assert.match(await fs.readFile(path.join(dir, 'diff.md'), 'utf8'), /\+new src\/filters\.ts/)

    const again = await w.request('actions.run', { target: PR_TARGET, key: action.key, hash: action.hash })
    assert.deepEqual(again, result)
    assert.equal(gitCalls.filter(call => call.args[1] === 'add').length, 1, 'the second press reuses the worktree')
    assert.deepEqual(methods(), ['agent.launch', 'terminal.focus', 'agent.launch', 'terminal.focus'], 'no Orca workspace or project is made')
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
      const dir = path.join(main.path, '.orca-ado/context/review-pr-pr-77')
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
    const dir = path.join(main.path, '.orca-ado/context/review-pr-pr-77')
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
      [['web-main:.orca-ado/context/review-pr-pr-77', 'Review with the team agent', 'reviewComments', '.orca-ado/context/review-pr-pr-77', null]],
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
  setup(async ({ w, calls, main, gitCalls }) => {
    await writeAction(main, 'fix-run', RUN_FIX)
    const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
    assert.equal(action.key, 'project:fix-run')
    const result = await w.request('actions.run', { target: RUN_TARGET, key: action.key, hash: action.hash, trust: true })
    assert.deepEqual(result, { status: 'sent', agent: 'claude', workspace: IN_MAIN, worktree: { branch: FIX_BRANCH, folder: worktreeOf(main, FIX_BRANCH) } })
    assert.deepEqual(gitCalls.at(-1)?.args, ['worktree', 'add', '--no-track', '-b', FIX_BRANCH, worktreeOf(main, FIX_BRANCH), 'origin/main'], 'a new branch from the default one')
    const launch = calls.find(call => call.method === 'agent.launch')?.params as { workspaceId: string; prompt: string }
    assert.equal(launch.workspaceId, 'web-main')
    assert.ok(launch.prompt.startsWith(`Fix Web App CI 20261211.3 on ${FIX_BRANCH}.\n\n## Where to work`), launch.prompt)
    const logs = await fs.readFile(path.join(main.path, '.orca-ado/context/fix-run-run-4512/failed-logs.md'), 'utf8')
    assert.match(logs, /line 500/)
    assert.ok(!/line 300\b|\u001b/.test(logs), 'only the plain tail is kept')
  }))

test('with the orca CLI, an action opens as a chat in place of a terminal, and a custom agent is asked for in the prompt', async () => {
  const asked: ChatRequest[] = []
  const copilotFix = RUN_FIX.replace('context: [run, failedLogs]', 'context: [run]\nagent:\n  cli: copilot\n  name: fixer')
  await setup(
    async ({ w, main, methods, agentNames }) => {
      await writeAction(main, 'fix-run', copilotFix)
      const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
      const preview = (await w.request('actions.preview', { target: RUN_TARGET, key: action.key })) as ActionPreview
      assert.equal(preview.prompt, `${copilotChatAgentLine('fixer')}\n\nFix Web App CI 20261211.3 on ${FIX_BRANCH}.`)
      const result = await w.request('actions.run', { target: RUN_TARGET, key: action.key, hash: action.hash, trust: true })
      assert.deepEqual(result, { status: 'sent', agent: 'copilot', workspace: IN_MAIN, worktree: { branch: FIX_BRANCH, folder: worktreeOf(main, FIX_BRANCH) }, chat: true })
      assert.deepEqual(methods(), [], 'no terminal is started')
      assert.equal(asked.length, 1)
      assert.equal(asked[0].path, main.path)
      assert.ok(asked[0].prompt.startsWith(preview.prompt), asked[0].prompt)
      assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: 'web-main', command: 'copilot' }), null, 'no terminal flags are waiting')
    },
    undefined,
    {
      chat: async request => {
        asked.push(request)
        return { opened: 'chat' }
      }
    }
  )
  const logged: string[] = []
  await setup(
    async ({ w, main, methods, agentNames }) => {
      await writeAction(main, 'fix-run', copilotFix)
      const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
      const result = await w.request('actions.run', { target: RUN_TARGET, key: action.key, hash: action.hash, trust: true })
      assert.equal((result as { chat?: true }).chat, undefined)
      assert.deepEqual(methods(), ['agent.launch', 'terminal.focus'], 'a refused chat falls back to a terminal')
      assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: 'web-main', command: 'copilot' }), `copilot --agent fixer --add-dir '${worktreeOf(main, FIX_BRANCH)}'`)
      assert.ok(logged.some(line => line.includes('no chat here')))
    },
    undefined,
    { chat: async () => ({ failed: 'no chat here' }), log: line => void logged.push(line) }
  )
})

test('the chat launch passes values as --flag=value and reads what Orca opened', async () => {
  const seen: string[][] = []
  const reply = (stdout: string, code = 0) => async (args: string[]) => {
    seen.push(args)
    return { code, stdout, stderr: code ? 'boom\n' : '' }
  }
  const request = { path: '/work', agent: 'copilot', prompt: '-starts with a dash', model: 'gpt-5', effort: 'high' }
  assert.deepEqual(await createChatLaunch(reply('{"ok":true,"result":{"outcome":{"kind":"structured"}}}'))(request), { opened: 'chat' })
  assert.deepEqual(seen[0], ['agent', 'launch', '--agent=copilot', '--worktree=path:/work', '--surface=chat', '--prompt=-starts with a dash', '--model=gpt-5', '--effort=high', '--focus', '--json'])
  await createChatLaunch(reply('{"ok":true,"result":{"outcome":{"kind":"structured"}}}'))({ ...request, model: null })
  assert.ok(!seen[1]?.some(arg => arg.startsWith('--effort')), 'Orca takes an effort only with a model')
  assert.deepEqual(await createChatLaunch(reply('{"ok":true,"result":{"outcome":{"kind":"terminal"}}}'))(request), { opened: 'terminal' })
  assert.deepEqual(await createChatLaunch(reply('{"ok":false,"error":{"message":"selector_not_found"}}'))(request), { failed: 'selector_not_found' })
  assert.deepEqual(await createChatLaunch(reply('', 1))(request), { failed: 'boom' })
})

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
    async ({ w, main, gitCalls }) => {
      await writeAction(main, 'fix-run', RUN_FIX)
      const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
      await w.request('actions.run', { target: RUN_TARGET, key: action.key, hash: action.hash, trust: true })
      assert.deepEqual(gitCalls.at(-1)?.args, ['worktree', 'add', '--track', '-b', SOURCE, worktreeOf(main, SOURCE), `origin/${SOURCE}`])
    },
    undefined,
    { runView: async () => runViewOf({ branch: SOURCE, prId: 77 }) }
  )
  await setup(
    async ({ w, main, gitCalls }) => {
      await writeAction(main, 'fix-run', RUN_FIX)
      const [action] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
      assert.equal(action.blocked, null, 'a pull request build naming only its merge ref works on the source branch')
      await w.request('actions.run', { target: RUN_TARGET, key: action.key, hash: action.hash, trust: true })
      assert.deepEqual(gitCalls.at(-1)?.args, ['worktree', 'add', '--track', '-b', SOURCE, worktreeOf(main, SOURCE), `origin/${SOURCE}`])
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

test('a release action works on the primary artifact branch, or a fix branch off the default one, with tests and screenshots', () =>
  setup(async ({ w, calls, main, gitCalls }) => {
    await writeAction(main, 'fix-release', RELEASE_FIX)
    const [action] = ((await w.request('actions.list', { target: RELEASE_TARGET })) as ActionList).actions
    assert.equal(action.workspace, 'artifactBranch')
    const result = await w.request('actions.run', { target: RELEASE_TARGET, key: action.key, hash: action.hash, trust: true })
    assert.deepEqual(result, { status: 'sent', agent: 'claude', workspace: IN_MAIN, worktree: { branch: RELEASE_BRANCH, folder: worktreeOf(main, RELEASE_BRANCH) } })
    assert.deepEqual(gitCalls.at(-1)?.args, ['worktree', 'add', '--no-track', '-b', RELEASE_BRANCH, worktreeOf(main, RELEASE_BRANCH), 'origin/main'])
    assert.ok((calls.find(call => call.method === 'agent.launch')?.params as { prompt: string }).prompt.startsWith(`Fix Web Deploy Release-12 (20261211.3 on main) on ${RELEASE_BRANCH}.\n\n`))
    const dir = path.join(main.path, '.orca-ado/context/fix-release-release-88')
    assert.match(await fs.readFile(path.join(dir, 'release.md'), 'utf8'), /- Primary artifact: Web App CI 20261211\.3 \(build 4512\)\n- Branch: main\n- Repository: Fabrikam Web\/web-app/)
    const tests = await fs.readFile(path.join(dir, 'tests.md'), 'utf8')
    assert.match(tests, /## search finds vehicles[\s\S]*screenshots\/01-search -- finds -failed-\.png/)
    assert.match(tests, /screenshots\/02-evil\.png/, 'a screenshot name is reduced to a safe file name')
    assert.deepEqual((await fs.readdir(path.join(dir, 'screenshots'))).sort(), ['01-search -- finds -failed-.png', '02-evil.png'])
    assert.equal(await fs.readFile(path.join(dir, 'screenshots', '02-evil.png'), 'utf8'), 'png s2')
  }))

test('release actions follow their filters and need a build artifact from Azure Repos', async () => {
  const { summary, artifact } = releaseOf()
  const when = { result: null, definition: null, stage: null, branch: null }
  assert.equal(releaseApplies({ ...when, stage: ['qa*'] }, summary, artifact), true, 'a failed stage matching the pattern')
  assert.equal(releaseApplies({ ...when, stage: ['Dev'] }, summary, artifact), false, "Dev didn't fail")
  assert.equal(releaseApplies({ ...when, definition: ['web *'], branch: ['main'], result: ['failed'] }, summary, artifact), true)
  assert.equal(releaseApplies({ ...when, branch: ['main'] }, summary, null), false, 'no artifact, no branch')
  await setup(
    async ({ w, home }) => {
      await fs.mkdir(path.join(home, '.orca-azure-devops/actions'), { recursive: true })
      await fs.writeFile(path.join(home, '.orca-azure-devops/actions/fix-release.md'), RELEASE_FIX)
      const [action] = ((await w.request('actions.list', { target: RELEASE_TARGET })) as ActionList).actions
      assert.equal(action.blocked, RELEASE_NO_REPO)
    },
    undefined,
    { releaseView: async () => releaseOf({ artifact: { pipeline: 'Web App CI', buildId: 4512, version: '1', branch: 'main', repository: null } }) }
  )
})

test('test actions list the tests they match, and get only those tests and their screenshots', () =>
  setup(async ({ w, calls, main }) => {
    await writeAction(main, 'fix-test', TEST_FIX)
    const all: ActionTarget = { kind: 'test', org: 'contoso', projectId: 'proj-1', source: { kind: 'run', buildId: 4512 }, tests: [] }
    const [action] = ((await w.request('actions.list', { target: all })) as ActionList).actions
    assert.deepEqual(action.tests, [{ runId: 5, resultId: 1 }], 'the test filter picks the matching failed tests')
    const login: ActionTarget = { ...all, tests: [{ runId: 5, resultId: 2 }] }
    assert.deepEqual(((await w.request('actions.list', { target: login })) as ActionList).actions, [], 'nothing applies to a test the filter leaves out')

    const one: ActionTarget = { ...all, tests: [{ runId: 5, resultId: 1 }] }
    await w.request('actions.run', { target: one, key: action.key, hash: action.hash, trust: true })
    assert.ok((calls.find(call => call.method === 'agent.launch')?.params as { prompt: string }).prompt.startsWith(`Fix search finds vehicles (1) from run Web App CI 20261211.3 on ${FIX_BRANCH}.\n\n`))
    const root = path.join(main.path, '.orca-ado/context')
    const [dir] = (await fs.readdir(root)).filter(name => name.startsWith('fix-test-tests-run-4512-'))
    assert.ok(dir, 'a selection gets its own folder')
    const tests = await fs.readFile(path.join(root, dir, 'tests.md'), 'utf8')
    assert.ok(tests.includes('search finds vehicles') && !tests.includes('login works'))
    assert.deepEqual(await fs.readdir(path.join(root, dir, 'screenshots')), ['01-search -- finds -failed-.png'])
    assert.match(await fs.readFile(path.join(root, dir, 'source.md'), 'utf8'), /# Run Web App CI 20261211\.3/)
  }))

test('a test name pattern matches the title or the automated name', () => {
  const [test1] = testsOf().failed
  assert.equal(testMatches({ test: ['Search.*'], source: null, pipeline: null }, test1), true)
  assert.equal(testMatches({ test: ['login*'], source: null, pipeline: null }, test1), false)
  assert.equal(testMatches({ test: null, source: null, pipeline: null }, test1), true)
})

const CUSTOM = [
  '---',
  'title: Fix with inputs',
  'on: workItem',
  'workspace: newBranch',
  'agent:',
  '  cli: copilot',
  'inputs:',
  '  scope:',
  '    title: What to fix',
  '    required: true',
  '  depth:',
  '    options: [quick, deep]',
  '    default: quick',
  '---',
  'Fix {{input.scope}} ({{input.depth}}) on {{branch}}.',
  ''
].join('\n')

test('Customize sets inputs, model, extra text and the new branch; the choices are remembered for a plain click', () =>
  setup(async ({ w, calls, main, agentNames }) => {
    await fs.writeFile(path.join(main.path, '.github/ado-actions/custom.md'), CUSTOM)
    const custom = ((await w.request('actions.list', { target: TARGET })) as ActionList).actions.find(button => button.key === 'project:custom')
    assert.ok(custom)
    assert.equal(custom.needsInput, true, 'a required input without a value opens Customize')
    assert.equal(custom.choices, undefined)
    assert.deepEqual(await w.request('actions.run', { target: TARGET, key: custom.key, hash: custom.hash, trust: true }), { status: 'refused', message: actionInputMissing(['What to fix']), tone: 'warning' })

    const plain = (await w.request('actions.preview', { target: TARGET, key: custom.key })) as ActionPreview
    assert.deepEqual(
      [plain.customize.cli, plain.customize.model, plain.customize.inputs, plain.customize.missing, plain.customize.branch, plain.customize.workspaces, plain.customize.models],
      ['copilot', null, { scope: '', depth: 'quick' }, ['scope'], BRANCH, ['newBranch', 'current'], [{ id: 'gpt-5', label: 'gpt-5', description: '', efforts: [], defaultEffort: null }]]
    )

    const choices = { model: 'gpt-5', inputs: { scope: 'the search box', depth: 'deep' }, extra: 'Keep it small.', branch: 'feature/1204-custom' }
    const preview = (await w.request('actions.preview', { target: TARGET, key: custom.key, custom: choices })) as ActionPreview
    assert.equal(preview.prompt, 'Fix the search box (deep) on feature/1204-custom.\n\nKeep it small.')
    assert.match(preview.place, /feature\/1204-custom/)
    assert.deepEqual(preview.customize.missing, [])

    assert.deepEqual(await w.request('actions.preview', { target: TARGET, key: custom.key, custom: { model: 'gpt 5; rm -rf' } }), {
      status: 'refused',
      message: actionCustomBad('"gpt 5; rm -rf" isn\'t a model name.'),
      tone: 'warning'
    })
    assert.deepEqual(await w.request('actions.preview', { target: TARGET, key: custom.key, custom: { workspace: 'prSource' } }), {
      status: 'refused',
      message: actionCustomBad('workspace must be newBranch or current.'),
      tone: 'warning'
    })
    assert.deepEqual(await w.request('actions.preview', { target: TARGET, key: custom.key, custom: { inputs: { depth: 'huge' } } }), {
      status: 'refused',
      message: actionCustomBad('depth must be one of quick, deep.'),
      tone: 'warning'
    })
    assert.deepEqual(await w.request('actions.preview', { target: TARGET, key: custom.key, custom: { branch: 'bad..branch' } }), {
      status: 'refused',
      message: actionCustomBad('"bad..branch" isn\'t a branch name git takes.'),
      tone: 'warning'
    })

    const result = await w.request('actions.run', { target: TARGET, key: custom.key, hash: custom.hash, trust: true, custom: choices })
    assert.equal((result as { status: string }).status, 'created')
    const made = calls.find(call => call.method === 'workspace.create')?.params as { name: string }
    assert.equal(made.name, 'feature/1204-custom')
    const launched = calls.find(call => call.method === 'agent.launch')?.params as { workspaceId: string; prompt: string }
    assert.equal(launched.prompt, preview.prompt)
    assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: launched.workspaceId, command: 'copilot' }), 'copilot --model gpt-5')

    const again = ((await w.request('actions.list', { target: ITEM })) as ActionList).actions.find(button => button.key === 'project:custom')
    assert.ok(again)
    assert.deepEqual(again.choices, { model: 'gpt-5', inputs: { scope: 'the search box', depth: 'deep' } }, 'extra text and the branch are not remembered')
    assert.equal(again.needsInput, undefined)
    const remembered = (await w.request('actions.preview', { target: ITEM, key: custom.key })) as ActionPreview
    assert.equal(remembered.prompt, `Fix the search box (deep) on feature/1204-custom.`, 'a plain click uses the remembered inputs')
    assert.equal(remembered.customize.file.model, null)
    assert.equal(remembered.customize.branch, null, 'the workspace exists, so there is no new branch to name')
    assert.deepEqual(await w.request('actions.preview', { target: ITEM, key: custom.key, custom: { branch: 'feature/other' } }), { status: 'refused', message: ACTION_BRANCH_FIXED, tone: 'warning' })

    calls.length = 0
    const plainRun = await w.request('actions.run', { target: ITEM, key: custom.key, hash: custom.hash, custom: { prompt: 'Do exactly this.' } })
    assert.equal((plainRun as { status: string }).status, 'sent')
    assert.equal((calls.find(call => call.method === 'agent.launch')?.params as { prompt: string }).prompt, 'Do exactly this.', 'an edited prompt is sent as it is')
    assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: launched.workspaceId, command: 'copilot' }), 'copilot --model gpt-5', 'the remembered model applies')
  }))

test("Customize lists the CLI's models with their reasoning levels, and a level reaches the agent only with its model", () => {
  const opus = { id: 'claude-opus-5.5', label: 'Claude Opus 5.5', description: 'Deep work', efforts: [{ value: 'low', label: 'Low', description: '' }, { value: 'high', label: 'High', description: '' }], defaultEffort: 'high' }
  const asked: string[] = []
  const models = {
    of: async (cli: string) => {
      asked.push(cli)
      return [opus]
    },
    forget: () => void asked.push('forget')
  }
  return setup(
    async ({ w, calls, main, agentNames }) => {
      await fs.writeFile(path.join(main.path, '.github/ado-actions/custom.md'), CUSTOM)
      const custom = ((await w.request('actions.list', { target: TARGET, fresh: true })) as ActionList).actions.find(button => button.key === 'project:custom')
      assert.ok(custom)
      assert.equal(asked[0], 'forget', 'Reload reads the model lists again')
      const plain = (await w.request('actions.preview', { target: TARGET, key: custom.key })) as ActionPreview
      assert.deepEqual(plain.customize.models, [opus, { id: 'gpt-5', label: 'gpt-5', description: '', efforts: [], defaultEffort: null }], 'the catalog first, then suggested ids')
      assert.equal(plain.customize.effort, null)
      const bare = (await w.request('actions.preview', { target: TARGET, key: custom.key, custom: { effort: 'high' } })) as ActionPreview
      assert.equal(bare.customize.effort, null, "without a model the CLI's own level applies")

      const leftover = (await w.request('actions.preview', { target: TARGET, key: custom.key, custom: { model: 'claude-opus-5.5', effort: 'max' } })) as ActionPreview
      assert.equal(leftover.customize.effort, null, "a level the model doesn't list is dropped")

      const choices = { model: 'claude-opus-5.5', effort: 'low', inputs: { scope: 'the search box' } }
      const result = await w.request('actions.run', { target: TARGET, key: custom.key, hash: custom.hash, trust: true, custom: choices })
      assert.equal((result as { status: string }).status, 'created')
      const launched = calls.find(call => call.method === 'agent.launch')?.params as { workspaceId: string }
      assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: launched.workspaceId, command: 'copilot' }), 'copilot --model claude-opus-5.5 --reasoning-effort low')
      const again = ((await w.request('actions.list', { target: TARGET })) as ActionList).actions.find(button => button.key === 'project:custom')
      assert.equal(again?.choices?.effort, 'low', 'the level is remembered with the model')
    },
    undefined,
    { models }
  )
})

test('a run fix branch can be renamed, a pull request source branch cannot', () =>
  setup(async ({ w, main, worktrees }) => {
    await writeAction(main, 'fix-run', RUN_FIX)
    await writeAction(main, 'review-pr', PR_REVIEW)
    const [fix] = ((await w.request('actions.list', { target: RUN_TARGET })) as ActionList).actions
    const preview = (await w.request('actions.preview', { target: RUN_TARGET, key: fix.key })) as ActionPreview
    assert.equal(preview.customize.branch, FIX_BRANCH)
    const result = await w.request('actions.run', { target: RUN_TARGET, key: fix.key, hash: fix.hash, trust: true, custom: { branch: 'fix/flaky-search' } })
    assert.equal((result as { status: string }).status, 'sent')
    assert.deepEqual(worktrees.map(each => each.branch), ['fix/flaky-search'])

    const [review] = ((await w.request('actions.list', { target: PR_TARGET })) as ActionList).actions
    const reviewPreview = (await w.request('actions.preview', { target: PR_TARGET, key: review.key })) as ActionPreview
    assert.equal(reviewPreview.customize.branch, null)
    assert.deepEqual(await w.request('actions.run', { target: PR_TARGET, key: review.key, hash: review.hash, trust: true, custom: { branch: 'other' } }), { status: 'refused', message: ACTION_BRANCH_FIXED, tone: 'warning' })
  }))

test("a run whose repository is only a clone in the linked folder offers that folder's actions, and works in a worktree inside that folder from a new tab of it", async () => {
  let linked = ''
  let clone = ''
  const calls: { method: string; params: unknown }[] = []
  const listed: WorkspaceEntry[] = []
  const link = { org: 'contoso', projectId: 'proj-1', projectName: 'Fabrikam Web', teamId: 't', teamName: 'Team' }
  await setup(
    async ({ w, main, gitCalls }) => {
      linked = path.join(path.dirname(main.path), 'work')
      clone = path.join(linked, 'web-clone')
      await fs.mkdir(path.join(linked, '.github/ado-actions'), { recursive: true })
      await fs.writeFile(path.join(linked, '.github/ado-actions/fix-run.md'), RUN_FIX)
      await fs.mkdir(path.join(clone, '.git'), { recursive: true })
      listed.push({ id: 'work-ws', kind: 'folder', name: 'work', path: linked, branch: null, hostId: null, projectId: 'work' })
      const listedRun: ActionList = await w.request('actions.list', { target: RUN_TARGET })
      assert.deepEqual(listedRun.actions.map(each => [each.key, each.blocked]), [['project:fix-run', null]])
      const preview = (await w.request('actions.preview', { target: RUN_TARGET, key: 'project:fix-run' })) as ActionPreview
      assert.equal(preview.place, `New tab in work, on ${FIX_BRANCH} of web-app in the worktree work/web-app-worktrees/fix-web-app-ci-20261211.3 (from origin/main when new)`)
      const result = await w.request('actions.run', { target: RUN_TARGET, key: 'project:fix-run', hash: preview.hash, trust: true })
      const worktree = path.join(linked, worktreeSubPath('web-app', FIX_BRANCH))
      assert.deepEqual(result, { status: 'sent', agent: 'claude', workspace: { id: 'work-ws', name: 'work' }, worktree: { branch: FIX_BRANCH, folder: worktree } })
      assert.ok(gitCalls.filter(call => call.args[1] !== '--show-toplevel').every(call => call.folder === clone), 'the worktree comes from the clone')
      assert.deepEqual(gitCalls.at(-1)?.args, ['worktree', 'add', '--no-track', '-b', FIX_BRANCH, worktree, 'origin/main'])
      assert.deepEqual(
        calls.map(call => call.method).filter(method => method !== 'workspace.list' && method !== 'project.list' && method !== 'workspace.readContext'),
        ['agent.launch', 'terminal.focus'],
        'nothing is added to Orca'
      )
      assert.equal((calls.find(call => call.method === 'agent.launch')?.params as { workspaceId: string }).workspaceId, 'work-ws')
      assert.ok((await fs.readdir(path.join(linked, '.orca-ado/context'))).includes('fix-run-run-4512'), 'the context sits in the folder the tab opens in')
    },
    undefined,
    {
      projects: { linkOf: async () => link, foldersOf: async () => [linked] },
      remoteSets: async folder => ({ ado: folder === clone ? [WEB] : [], other: null }),
      call: async (method, params) => {
        calls.push({ method, params })
        if (method === 'workspace.list') return { workspaces: listed, truncated: false }
        if (method === 'workspace.readContext') return null
        if (method === 'project.list') return { projects: [{ id: 'work', name: 'work', kind: 'folder', hostId: null, path: linked }] }
        if (method === 'agent.launch') return { terminalId: 'term-1' }
        if (method === 'terminal.focus') return {}
        throw new Error(`unexpected ${method}`)
      }
    }
  )
})
