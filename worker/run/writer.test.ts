import { assert, test } from 'orca/testing'
import type { ReviewKey } from '../../src/shared/reviews'
import { createAgentNames } from '../actions/agent-name'
import type { ChatLaunch } from '../actions/chat-launch'
import type { WorkspaceEntry } from '../workspace/focused'
import { parseRunFile } from './plan'
import { RUN_FILE_EXAMPLE, runFilePrompt, writeRunFile, type RunWriterDeps } from './writer'

const KEY: ReviewKey = { org: 'contoso', projectId: 'p1', repoId: 'r1', prId: 4110 }
const WORKSPACE: WorkspaceEntry = { id: 'ws-1', kind: 'worktree', name: 'feature-x', path: '/repos/x', branch: 'refs/heads/feature/x', hostId: null }

function writer(over: Partial<RunWriterDeps> = {}) {
  const calls: { method: string; params: any }[] = []
  const agentNames = createAgentNames(() => 0, 'darwin')
  const deps: RunWriterDeps = {
    call: async (method, params) => {
      calls.push({ method, params })
      if (method === 'agent.launch') return { terminalId: 't1' }
      return {}
    },
    agentNames,
    defaultAgent: () => 'codex',
    setupAgent: () => '',
    platform: 'darwin',
    log: () => {},
    chat: null,
    branchWorkspace: async () => ({ workspace: WORKSPACE, root: WORKSPACE.path, repo: 'web-app', branch: 'feature/x' }),
    home: '/Users/ada',
    ...over
  }
  return { deps, calls, agentNames }
}

test('the prompt explains the run file and its example reads cleanly', () => {
  const prompt = runFilePrompt()
  for (const part of ['Angular', 'Maven', 'Kubernetes', 'README', '- <Name> in <folder>: `<command>`', "Don't start servers"]) assert.ok(prompt.includes(part), part)
  const { plan } = parseRunFile(RUN_FILE_EXAMPLE)
  assert.deepEqual(plan.problems, [])
  assert.deepEqual(plan.run.map(step => [step.name, step.folder]), [['Backend', 'backend'], ['Frontend', 'frontend'], ['Docs', '.']])
  assert.equal(plan.install.length, 2)
})

test('the Default agent is launched in the workspace on the branch, and focused', async () => {
  const { deps, calls } = writer()
  assert.deepEqual(await writeRunFile(deps, KEY), { status: 'sent', agent: 'codex', workspace: 'feature-x' })
  assert.deepEqual(calls, [
    { method: 'agent.launch', params: { workspaceId: 'ws-1', agent: 'codex', prompt: runFilePrompt() } },
    { method: 'terminal.focus', params: { terminalId: 't1' } }
  ])
})

test('the setupAgent setting picks the agent: a Copilot custom agent in a chat, or a Claude subagent', async () => {
  const chats: unknown[] = []
  const chat: ChatLaunch = async request => {
    chats.push(request)
    return { opened: 'chat' }
  }
  const copilot = writer({ setupAgent: () => 'copilot:runner', chat })
  assert.deepEqual(await writeRunFile(copilot.deps, KEY), { status: 'sent', agent: 'copilot', workspace: 'feature-x', chat: true })
  assert.deepEqual(chats, [{ path: '/repos/x', agent: 'copilot', prompt: `Hand this task to the runner custom agent with your task tool, and let it do the work.\n\n${runFilePrompt()}`, model: null }])
  assert.deepEqual(copilot.calls, [])

  const claude = writer({ setupAgent: () => 'claude:runner' })
  await writeRunFile(claude.deps, KEY)
  assert.ok(claude.calls[0].params.prompt.startsWith('Use the runner subagent for this task.\n\n'))
})

test('without a workspace on the branch, with a bad agent or a refused launch, nothing starts and the card is told why', async () => {
  const none = writer({ branchWorkspace: async () => null })
  assert.deepEqual(await writeRunFile(none.deps, KEY), { status: 'refused', message: 'No workspace is on this branch yet. Press Run to check it out, then ask the agent.' })
  assert.deepEqual(none.calls, [])
  const bad = writer({ setupAgent: () => 'codex:runner' })
  assert.equal((await writeRunFile(bad.deps, KEY)).status, 'refused')
  assert.deepEqual(bad.calls, [])
  const denied = writer({
    call: async () => {
      throw Object.assign(new Error('Agents may not launch.'), { code: 'not_permitted' })
    }
  })
  assert.equal((await writeRunFile(denied.deps, KEY)).status, 'refused')
})

test('with the checkout in a folder of the workspace, the agent is told to write the run file there, and may reach it', async () => {
  const work: WorkspaceEntry = { id: 'work', kind: 'folder', name: 'work', path: '/Users/ada/work', branch: null, hostId: null }
  const root = '/Users/ada/work/web-app_pr-review'
  const { deps, calls, agentNames } = writer({ defaultAgent: () => 'claude', branchWorkspace: async () => ({ workspace: work, root, repo: 'web-app', branch: 'feature/x' }) })
  assert.deepEqual(await writeRunFile(deps, KEY), { status: 'sent', agent: 'claude', workspace: '~/work/web-app_pr-review' })
  const launch = calls.find(call => call.method === 'agent.launch')?.params
  assert.equal(launch.workspaceId, 'work')
  assert.ok(launch.prompt.startsWith(runFilePrompt()))
  for (const part of ['## Where to work', root, 'feature/x', 'Write .orca/run.md there']) assert.ok(launch.prompt.includes(part), part)
  assert.equal(agentNames.commandFor({ agent: 'claude', workspaceId: 'work', command: 'claude' }), `claude --add-dir '${root}'`, 'the agent may reach the checkout')
})
