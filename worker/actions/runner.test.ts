import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, hostError, mountWorker, test } from 'orca/testing'
import type { ItemActions } from '../../src/shared/actions'
import type { WorkItemDetails, WorkItemSummary } from '../../src/shared/work'
import { ACTION_CHANGED, ACTION_GONE, ACTION_NEEDS_REPO, ACTION_UNTRUSTED, agentNotFound, NO_ITEM_WORKSPACE } from '../messages'
import { memoryStore } from '../test-support'
import type { WorkspaceEntry } from '../workspace/focused'
import { createLinkStore } from '../workspace/links'
import { createPendingLinks } from '../workspace/pending'
import type { AdoRemote } from '../workspace/remotes'
import { createAgentNames } from './agent-name'
import { createActionTrust } from './catalog'
import { applies, registerActionHandlers, type ActionDeps } from './runner'

const T0 = Date.parse('2026-12-11T09:00:00Z')
const ITEM_URL = 'https://dev.azure.com/contoso/Fabrikam%20Web/_workitems/edit/1204'
const WEB: AdoRemote = { remote: 'origin', org: 'contoso', project: 'Fabrikam Web', repo: 'web-app' }
const WEB_KEY = 'contoso/fabrikam web/web-app'
const PROJECT = 'repo-web'
const NEW_ID = 'repo-web::/repos/web-1204'
const BRANCH = 'feature/1204-add-vehicle-search-filters'
const INPUT = { org: 'contoso', id: 1204, repo: WEB_KEY }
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

function detailsOf(over: Partial<WorkItemSummary> = {}): WorkItemDetails {
  const item = { org: 'contoso', id: 1204, type: 'User Story', title: 'Add vehicle search filters', state: 'Active', url: ITEM_URL, parentId: null, ...over } as WorkItemSummary
  return { item, descriptionMd: 'Filter by make.', acceptanceMd: '', comments: [], links: [], assignee: null, tasks: [], moreTasks: 0, tasksRead: true, prs: [], taskTypes: [], taskType: null, readAt: 0 }
}

async function setup(run: (desk: Awaited<ReturnType<typeof deskOf>>) => Promise<void>, launch: () => unknown = () => ({ terminalId: 'term-1' })): Promise<void> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ado-runner-')))
  try {
    await run(await deskOf(dir, launch))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function deskOf(dir: string, launch: () => unknown) {
  const main: WorkspaceEntry = { id: 'web-main', kind: 'worktree', name: 'web-main', path: path.join(dir, 'web-main'), branch: 'main', hostId: null, projectId: PROJECT }
  const created: WorkspaceEntry = { id: NEW_ID, kind: 'worktree', name: BRANCH, path: path.join(dir, 'web-1204'), branch: `refs/heads/${BRANCH}`, hostId: null, projectId: PROJECT }
  await fs.mkdir(path.join(main.path, '.github/ado-actions'), { recursive: true })
  await fs.mkdir(created.path)
  await fs.writeFile(path.join(main.path, '.github/ado-actions/implement.md'), IMPLEMENT)
  await fs.writeFile(path.join(main.path, '.github/ado-actions/review.md'), REVIEW)
  const listed = [main]
  const calls: { method: string; params: unknown }[] = []
  const { store } = memoryStore()
  const links = await createLinkStore(store, () => T0)
  const agentNames = createAgentNames(() => T0)
  const deps: ActionDeps = {
    call: async (method, params) => {
      calls.push({ method, params })
      if (method === 'workspace.list') return { workspaces: listed, truncated: false }
      if (method === 'workspace.readContext') return null
      if (method === 'project.list') return { projects: [{ id: PROJECT, name: 'web-app', kind: 'git', hostId: null, path: main.path }] }
      if (method === 'workspace.create') {
        listed.push(created)
        return { workspaceId: NEW_ID }
      }
      if (method === 'agent.launch') return launch()
      if (method === 'terminal.focus') return {}
      throw new Error(`unexpected ${method}`)
    },
    links,
    pending: createPendingLinks(() => T0),
    log: () => {},
    disarm: () => {},
    remoteSets: async folder => ({ ado: folder === main.path ? [WEB] : [], other: null }),
    fs,
    home: path.join(dir, 'home'),
    platform: 'darwin',
    trust: await createActionTrust(store),
    agentNames,
    item: async () => detailsOf().item,
    details: async () => detailsOf(),
    me: async () => null,
    branchTemplate: () => 'feature/{id}-{slug}',
    defaultAgent: () => 'claude'
  }
  const w = await mountWorker({ default: orca => registerActionHandlers(orca, deps, new Map()) })
  const methods = () => calls.map(call => call.method).filter(method => method !== 'workspace.list' && method !== 'project.list' && method !== 'workspace.readContext')
  return { w, calls, methods, main, created, agentNames, home: deps.home }
}

test('a new-branch action needs trust, then creates the workspace bare, writes context and launches the named agent', () =>
  setup(async ({ w, calls, methods, created, agentNames }) => {
    const listed: ItemActions = await w.request('work.actions', INPUT)
    assert.deepEqual(
      listed.actions.map(button => [button.key, button.workspace, button.trusted, button.confirm]),
      [
        ['project:implement', 'newBranch', false, true],
        ['project:review', 'current', false, true]
      ]
    )
    const implement = listed.actions[0]
    assert.equal(implement.warning, agentNotFound('implementer', 'copilot'), 'a missing agent file is a warning')

    const preview = await w.request('work.previewAction', { ...INPUT, key: implement.key })
    assert.ok(!('status' in preview))
    assert.equal(preview.prompt, `Implement #1204 on ${BRANCH}. Read .orca-ado/context/implement-1204/item.md first.`)
    assert.deepEqual(preview.context, ['.orca-ado/context/implement-1204/item.md', '.orca-ado/context/implement-1204/comments.md'])

    assert.deepEqual(await w.request('work.runAction', { ...INPUT, key: implement.key, hash: implement.hash }), { status: 'refused', message: ACTION_UNTRUSTED, tone: 'warning' })
    assert.deepEqual(await w.request('work.runAction', { ...INPUT, key: implement.key, hash: 'stale' }), { status: 'refused', message: ACTION_CHANGED, tone: 'warning' })
    assert.deepEqual(methods(), [], 'nothing starts before trust')

    const result = await w.request('work.runAction', { ...INPUT, key: implement.key, hash: implement.hash, trust: true })
    assert.deepEqual(result, { status: 'created', branch: BRANCH, agent: 'copilot', workspace: { id: NEW_ID, name: BRANCH } })
    assert.deepEqual(methods(), ['workspace.create', 'agent.launch', 'terminal.focus'])
    const create = calls.find(call => call.method === 'workspace.create')?.params as Record<string, unknown>
    assert.deepEqual(create, { projectId: PROJECT, name: BRANCH, open: true }, 'no agent yet, so the context is there before it starts')
    assert.deepEqual(calls.find(call => call.method === 'agent.launch')?.params, { workspaceId: NEW_ID, agent: 'copilot', prompt: preview.prompt })
    assert.deepEqual((await fs.readdir(path.join(created.path, '.orca-ado/context/implement-1204'))).sort(), ['comments.md', 'item.md'])
    assert.equal(agentNames.commandFor({ agent: 'copilot', workspaceId: NEW_ID, command: 'copilot' }), 'copilot --agent implementer')

    const again: ItemActions = await w.request('work.actions', { org: 'contoso', id: 1204 })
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
    const listed: ItemActions = await w.request('work.actions', INPUT)
    const [implement, review] = listed.actions
    assert.deepEqual(await w.request('work.runAction', { ...INPUT, key: review.key, hash: review.hash, trust: true }), { status: 'refused', message: NO_ITEM_WORKSPACE, tone: 'warning' })
    const unknownRepo = { ...INPUT, repo: 'contoso/fabrikam web/api' }
    assert.deepEqual(await w.request('work.runAction', { ...unknownRepo, key: implement.key, hash: implement.hash, trust: true }), { status: 'refused', message: ACTION_GONE, tone: 'warning' })

    await fs.mkdir(path.join(home, '.orca-azure-devops/actions'), { recursive: true })
    await fs.writeFile(path.join(home, '.orca-azure-devops/actions/mine.md'), IMPLEMENT)
    const own: ItemActions = await w.request('work.actions', { org: 'contoso', id: 1204 })
    assert.deepEqual(own.actions.map(button => button.key), ['user:mine'], 'without a repo only your own actions are read')
    assert.deepEqual(await w.request('work.runAction', { org: 'contoso', id: 1204, key: 'user:mine', hash: own.actions[0].hash, trust: true }), { status: 'refused', message: ACTION_NEEDS_REPO, tone: 'warning' })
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
        const [implement] = ((await w.request('work.actions', INPUT)) as ItemActions).actions
        const run = w.request('work.runAction', { ...INPUT, key: implement.key, hash: implement.hash, trust: true })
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
