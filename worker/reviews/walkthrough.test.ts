import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import type { ReviewKey } from '../../src/shared/reviews'
import type { WalkthroughChange } from '../../src/shared/walkthrough'
import { createAgentNames } from '../actions/agent-name'
import { createHandbacks } from '../actions/handback'
import type { AdoHttp, AdoRequest } from '../ado/http'
import { toPrSummary, type RawPullRequest } from '../ado/pullrequests'
import { fixture } from '../boards/fake-ado'
import { memoryStore } from '../test-support'
import { shownPath } from '../workspace/clone'
import type { WorkspaceEntry } from '../workspace/focused'
import type { CheckedOut } from './checkout'
import { createWalkthroughs, type WalkthroughDeps } from './walkthrough'
import { createWalkthroughStore } from './walkthrough-store'

const RAW = fixture<RawPullRequest>('pull-request-4110')
const KEY: ReviewKey = { org: 'contoso', projectId: RAW.repository.project.id, repoId: RAW.repository.id, prId: 4110 }
const MADE = RAW.lastMergeSourceCommit?.commitId ?? ''
const DIR = '.orca-ado/context/_walkthrough-pr-4110-1'
const VALID = { summary: 'Fixes the redirect.', steps: [{ title: 'Guard', what: 'Adds a guard.' }, { title: 'Test', what: 'Covers it.' }] }

type Over = Partial<WalkthroughDeps> | ((workspace: WorkspaceEntry) => Partial<WalkthroughDeps>)

async function setup(run: (w: Awaited<ReturnType<typeof walkthroughsIn>>) => Promise<void>, over: Over = {}): Promise<void> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ado-walkthrough-')))
  try {
    await run(await walkthroughsIn(dir, over))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function walkthroughsIn(dir: string, over: Over) {
  const workspace: WorkspaceEntry = { id: 'ws-1', kind: 'folder', name: 'web-app', path: path.join(dir, 'web-app'), branch: `refs/heads/${toPrSummary(RAW, 'contoso').source}`, hostId: null }
  await fs.mkdir(workspace.path)
  const calls: { method: string; params: any }[] = []
  const posts: WalkthroughChange[] = []
  const requests: AdoRequest[] = []
  const handbacks = await createHandbacks(memoryStore().store, () => 1)
  const store = await createWalkthroughStore(memoryStore().store, () => 1)
  let commit = MADE
  const http: AdoHttp = {
    json: async <T>(req: AdoRequest) => {
      requests.push(req)
      if (req.path.endsWith('/workitems')) return { data: { value: [] } as T, headers: new Headers() }
      throw new Error(`unexpected ${req.path}`)
    }
  }
  const deps: WalkthroughDeps = {
    call: async (method, params) => {
      calls.push({ method, params })
      if (method === 'agent.launch') return { terminalId: 't1' }
      if (method === 'workspace.list') return { workspaces: [workspace] }
      return {}
    },
    agentNames: createAgentNames(() => 0, 'darwin'),
    defaultAgent: () => 'codex',
    setupAgent: () => '',
    platform: 'darwin',
    log: () => {},
    chat: null,
    http,
    fs,
    handbacks,
    store,
    pullRequest: async () => ({ ...RAW, lastMergeSourceCommit: { commitId: commit } }),
    review: async key => ({ key, pr: toPrSummary(RAW, 'contoso'), description: 'Fixes it.', rawDescription: 'Fixes it.', myVote: 0, files: [], moreFiles: false, threads: [], threadCount: 0, sourceCommit: null, loadedAt: 1 }),
    fileDiff: async () => { throw new Error('no files') },
    commits: async () => ({ commits: [{ id: 'new2' }, { id: 'new1' }, { id: MADE.toLowerCase() }] }) as any,
    checkout: async () => ({ result: { status: 'opened', message: 'Opened web-app.' }, workspace }),
    post: change => posts.push(change),
    now: () => 1,
    home: os.homedir(),
    ...(typeof over === 'function' ? over(workspace) : over)
  }
  const output = path.join(workspace.path, DIR, 'output.json')
  return { walks: createWalkthroughs(deps), deps, calls, posts, requests, handbacks, workspace, output, setCommit: (id: string) => { commit = id } }
}

test('a refused or armed checkout refuses the walkthrough, and nothing is launched', async () => {
  const noWorkspace = 'Open a local workspace of web-app first.'
  await setup(async ({ walks, calls, posts }) => {
    assert.deepEqual(await walks.start(KEY), { status: 'refused', message: noWorkspace })
    assert.deepEqual(calls, [])
    assert.deepEqual(posts, [])
    assert.equal((await walks.state(KEY)).status, 'none')
  }, { checkout: async () => ({ result: { status: 'refused', message: noWorkspace } }) })

  const armed: CheckedOut = { result: { status: 'armed', message: "Now create a new workspace in Orca. Couldn't create it automatically: denied.", armedUntil: 5 } }
  await setup(async ({ walks, calls, posts }) => {
    assert.deepEqual(await walks.start(KEY), { status: 'refused', message: `${armed.result.message} Then press Walk me through again.` })
    assert.deepEqual([calls, posts], [[], []], "the walkthrough doesn't wait for the workspace")
  }, { checkout: async () => armed })
})

test('a walkthrough runs in the workspace its checkout created on the source branch', async () => {
  await setup(async ({ walks, calls, workspace }) => {
    assert.deepEqual(await walks.start(KEY), { status: 'sent', agent: 'codex', workspace: 'web-app', created: true })
    assert.equal(calls.find(call => call.method === 'agent.launch')?.params.workspaceId, workspace.id)
    await fs.access(path.join(workspace.path, DIR, 'pr.md'))
  }, workspace => ({ checkout: async () => ({ result: { status: 'opened', message: 'Created web-app.' }, workspace, created: true }) }))
})

test('with the checkout in a folder of the workspace, the agent reads the code there and keeps its context in the workspace', async () => {
  await setup(async ({ walks, calls, workspace }) => {
    const root = path.join(workspace.path, 'web-app_pr-review')
    const out = await walks.start(KEY)
    assert.equal(out.status, 'sent')
    assert.equal(out.status === 'sent' && out.workspace, shownPath(root, os.homedir()))
    const launch = calls.find(call => call.method === 'agent.launch')?.params
    assert.equal(launch.workspaceId, workspace.id)
    for (const part of ['## Where to work', root, toPrSummary(RAW, 'contoso').source, 'Read the code there']) assert.ok(launch.prompt.includes(part), part)
    await fs.access(path.join(workspace.path, DIR, 'pr.md'))
  }, workspace => ({ checkout: async () => ({ result: { status: 'opened', message: 'Opened web-app.' }, workspace, root: path.join(workspace.path, 'web-app_pr-review') }) }))
})

test('a walkthrough writes the context files, launches the Default agent, and takes its hand-back', async () => {
  await setup(async ({ walks, calls, posts, handbacks, workspace, output, setCommit }) => {
    assert.deepEqual(await walks.start(KEY), { status: 'sent', agent: 'codex', workspace: 'web-app' })
    for (const file of ['pr.md', 'changes.md', 'diff.md', 'work-items.md']) await fs.access(path.join(workspace.path, DIR, file))
    assert.equal(await fs.readFile(path.join(workspace.path, DIR, 'work-items.md'), 'utf8'), '# Work items of !4110\n\nNo linked work items.\n')
    const launch = calls.find(call => call.method === 'agent.launch')
    assert.equal(launch?.params.workspaceId, 'ws-1')
    assert.ok(launch?.params.prompt.includes(`${DIR}/output.json`))
    assert.ok(launch?.params.prompt.includes('Foundations first'))
    const [record] = handbacks.of({ kind: 'pullRequest', ...KEY })
    assert.equal(record.output, 'walkthrough')
    assert.deepEqual(posts.at(-1), { org: KEY.org, repoId: KEY.repoId, prId: 4110, status: 'running' })
    assert.equal((await walks.state(KEY)).status, 'running')

    await walks.done(record, { status: 'waiting' })
    assert.equal((await walks.state(KEY)).status, 'running', 'another agent finishing in the workspace does not end the run')

    await fs.writeFile(output, JSON.stringify(VALID))
    const state = await walks.state(KEY)
    assert.equal(state.status, 'ready', 'a hand-back whose finishing was missed is picked up')
    assert.equal(state.walkthrough?.steps.length, 2)
    assert.equal(state.outdated, false)
    assert.deepEqual(handbacks.of({ kind: 'pullRequest', ...KEY }), [])

    assert.deepEqual(await walks.understood({ ...KEY, step: 1, on: true }), { ok: true, understood: [1] })
    assert.equal((await walks.understood({ ...KEY, step: 5, on: true })).ok, false)
    setCommit('NEW2')
    const later = await walks.state(KEY)
    assert.deepEqual([later.outdated, later.newCommits, later.understood], [true, 2, [1]])
  })
})

test('an invalid hand-back is a readable problem; a re-run replaces the walkthrough and clears understood', async () => {
  let now = 1
  await setup(async ({ walks, posts, handbacks, output }) => {
    await walks.start(KEY)
    let [record] = handbacks.of({ kind: 'pullRequest', ...KEY })
    await walks.done(record, { status: 'invalid', message: 'The walkthrough has no steps.' })
    assert.deepEqual(posts.at(-1)?.status, 'failed')
    assert.equal((await walks.state(KEY)).problem, 'The walkthrough has no steps.')
    await fs.writeFile(output, JSON.stringify(VALID))
    assert.equal((await walks.state(KEY)).status, 'ready', 'a fixed file is still taken')
    await walks.understood({ ...KEY, step: 0, on: true })

    now = 2
    await walks.start(KEY)
    const running = await walks.state(KEY)
    assert.deepEqual([running.status, running.walkthrough?.summary, running.understood], ['running', 'Fixes the redirect.', [0]])
    assert.equal(await fs.access(output).then(() => true, () => false), false, 'the old run folder is removed')
    ;[record] = handbacks.of({ kind: 'pullRequest', ...KEY })
    assert.equal(record.contextDir, '.orca-ado/context/_walkthrough-pr-4110-2', 'a re-run gets its own folder')
    await walks.done(record, { status: 'ready', draft: { kind: 'walkthrough', summary: 'Again.', criteria: [], steps: [{ title: 'T', what: 'W', why: '', ties: '', hunks: [] }], flags: [] } } as any)
    const again = await walks.state(KEY)
    assert.deepEqual([again.status, again.walkthrough?.summary, again.understood], ['ready', 'Again.', []])
    assert.deepEqual(posts.at(-1)?.status, 'ready')
  }, { now: () => now })
})
