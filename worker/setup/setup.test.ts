import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, mountWorker, test } from 'orca/testing'
import type { ActionResult } from '../../src/shared/actions'
import type { HandbackResult } from '../../src/shared/handback'
import type { ProjectTarget, SetupOverview } from '../../src/shared/setup'
import type { AdoHttp, AdoRequest } from '../ado/http'
import { createAgentNames } from '../actions/agent-name'
import { createActionTrust } from '../actions/catalog'
import { readAction } from '../actions/definition'
import { createHandbacks } from '../actions/handback'
import { ACTION_CHANGED, ACTION_FILE_OUTSIDE, HANDBACK_CHANGED, SETUP_NO_CHANGES, SETUP_NO_CHECKOUT } from '../messages'
import { memoryStore } from '../test-support'
import type { WorkspaceEntry } from '../workspace/focused'
import { createBaselines } from './baseline'
import { staleFilters } from './changes'
import { registerSetupHandlers, type SetupDeps } from './handlers'

const T0 = Date.parse('2026-12-14T09:00:00Z')
const SETUP_DIR = '.orca-ado/context/setup'
const TARGET: ProjectTarget = { kind: 'project', org: 'contoso', projectId: 'p1' }

const IMPLEMENT = `---
title: Implement
on: workItem
workspace: newBranch
when:
  type: [User Story, Epic]
agent:
  name: implementer
---
Implement #{{item.id}}.
`

async function put(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}

async function setup(run: (desk: Awaited<ReturnType<typeof deskOf>>) => Promise<void>): Promise<void> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ado-setup-')))
  try {
    await run(await deskOf(dir))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function deskOf(dir: string) {
  const home = path.join(dir, 'home')
  const proj = path.join(dir, 'web')
  await put(path.join(home, '.copilot/agents/helper.agent.md'), '---\ndescription: Helps.\n---\nHelp.\n')
  await put(path.join(proj, '.github/agents/reviewer.agent.md'), '---\ndescription: Reviews code.\n---\nReview.\n')
  await put(path.join(proj, '.github/skills/build/SKILL.md'), '---\ndescription: Builds it.\n---\nBuild.\n')
  await put(path.join(proj, '.github/prompts/fix.prompt.md'), 'Fix it.\n')
  await put(path.join(proj, 'AGENTS.md'), '# Agents\n')
  await put(path.join(proj, 'azure-pipelines.yml'), 'steps:\n  - task: PublishTestResults@2\n')
  await put(path.join(proj, 'pipelines/deploy/release.yaml'), 'stages:\n  - stage: QA\n')
  await put(path.join(proj, '.github/ado-actions/implement.md'), IMPLEMENT)
  await put(path.join(proj, '.github/ado-actions/broken.md'), 'no front matter\n')
  await put(path.join(proj, '.github/ado-actions/setup-instructions.md'), 'Prefer the reviewer agent.\n')

  const main: WorkspaceEntry = { id: 'ws-main', kind: 'folder', name: 'web', path: proj, branch: 'refs/heads/main', hostId: null }
  const workspaces = [main]
  const calls: { method: string; params: any }[] = []
  const call = async (method: string, params?: any) => {
    calls.push({ method, params })
    if (method === 'project.list') {
      return {
        projects: [
          { id: 'p1', name: 'Web', kind: 'git', hostId: null, path: proj },
          { id: 'p2', name: 'Elsewhere', kind: 'git', hostId: null, path: path.join(dir, 'other') },
          { id: 'p3', name: 'Hidden', kind: 'git', hostId: null, path: proj, hidden: true }
        ]
      }
    }
    if (method === 'workspace.list') return { workspaces }
    if (method === 'agent.launch') return { terminalId: 'term-1' }
    if (method === 'terminal.focus') return {}
    throw new Error(`unexpected ${method}`)
  }
  const http: AdoHttp = {
    json: async <T>(req: AdoRequest) => {
      const answer = (data: unknown) => ({ data: data as T, headers: new Headers() })
      if (req.path === '/_apis/wit/workitemtypes') {
        return answer({ value: [{ name: 'User Story', states: [{ name: 'New' }, { name: 'Active' }] }, { name: 'Old', isDisabled: true, states: [] }] })
      }
      if (req.path === '/_apis/pipelines') return answer({ value: [{ name: 'web-ci', folder: '\\' }] })
      if (req.path === '/_apis/release/definitions' && req.host === 'vsrm') return answer({ value: [{ name: 'Web Deploy', path: '\\' }] })
      throw new Error(`unexpected ${req.path}`)
    }
  }
  const handbacks = await createHandbacks(memoryStore().store, () => T0)
  let setupAgent = ''
  const deps: SetupDeps = {
    call,
    fs,
    http,
    remoteSets: async folder => ({
      ado: folder === proj ? [{ remote: 'origin', org: 'contoso', project: 'Fabrikam', repo: 'web' }] : [{ remote: 'origin', org: 'other', project: 'X', repo: 'x' }],
      other: null
    }),
    handbacks,
    trust: await createActionTrust(memoryStore().store),
    baselines: await createBaselines(memoryStore().store, () => T0),
    agentNames: createAgentNames(() => T0),
    defaultAgent: () => 'copilot',
    setupAgent: () => setupAgent,
    home,
    platform: 'darwin',
    now: () => T0,
    log: () => {},
    chat: null
  }
  const w = await mountWorker({ default: orca => registerSetupHandlers(orca, deps) })
  const overview = (): Promise<SetupOverview> => w.request('setup.overview', { org: 'contoso', projectId: 'p1' })
  const run = (changesOnly = false): Promise<ActionResult> => w.request('setup.run', { org: 'contoso', projectId: 'p1', changesOnly })
  const context = (name: string) => fs.readFile(path.join(proj, SETUP_DIR, name), 'utf8').catch(() => null)
  const launched = () => calls.filter(each => each.method === 'agent.launch').map(each => each.params)
  return {
    w, home, proj, workspaces, handbacks, overview, run, context, launched,
    useAgent: (value: string) => void (setupAgent = value)
  }
}

test('the overview lists action files, what was found, and what needs a look', () =>
  setup(async ({ overview }) => {
    const seen = await overview()
    assert.deepEqual(seen.actions.map(row => [row.file, row.title, row.trust, row.problem !== null]), [
      ['broken.md', null, null, true],
      ['implement.md', 'Implement', 'new', false]
    ])
    assert.deepEqual(seen.found.map(each => `${each.where}:${each.cli}:${each.kind}:${each.name}`).sort(), [
      'home:copilot:agent:helper',
      'project:copilot:agent:reviewer',
      'project:copilot:prompt:fix',
      'project:copilot:skill:build'
    ])
    assert.deepEqual(seen.instructions, ['AGENTS.md'])
    assert.deepEqual(seen.changes.map(change => change.kind), ['missingAgent', 'staleFilter', 'untrusted'], 'no baseline yet, so nothing counts as added')
    assert.match(seen.changes[1].text, /type: Epic/)
    assert.deepEqual([seen.baselineAt, seen.adoNote, seen.blocked], [null, null, null])
  }))

test('setup writes its context, launches the agent in the main checkout, waits for its draft and resets the baseline', () =>
  setup(async ({ w, run, context, launched, handbacks, overview, proj, workspaces, useAgent }) => {
    const result = await run()
    assert.deepEqual(result, { status: 'sent', agent: 'copilot', workspace: { id: 'ws-main', name: 'web' } })
    const [launch] = launched()
    assert.equal(launch.workspaceId, 'ws-main')
    assert.match(launch.prompt, /Set up Azure DevOps actions for the Web project/)
    assert.match(launch.prompt, /\.orca-ado\/context\/setup\/output\.json/)
    assert.match(launch.prompt, /setup-instructions\.md/)
    assert.match((await context('format.md')) ?? '', /### on: pullRequest/)
    assert.match((await context('inventory.md')) ?? '', /reviewer: Copilot, the repository/)
    assert.match((await context('ado.md')) ?? '', /User Story: New, Active/)
    assert.match((await context('ado.md')) ?? '', /## Release definitions\n\n- Web Deploy/)
    assert.match((await context('inventory.md')) ?? '', /## Pipeline files\n\n- azure-pipelines\.yml: publishes test results\n- pipelines\/deploy\/release\.yaml: has stages/)
    assert.match(launch.prompt, /releases and failed tests/)
    assert.match((await context('actions.md')) ?? '', /Not usable/)
    assert.equal(await context('setup-instructions.md'), 'Prefer the reviewer agent.\n')
    assert.equal(await context('changes.md'), null)
    assert.deepEqual(handbacks.of({ kind: 'project', org: 'contoso', projectId: 'p1' }).map(each => [each.output, each.contextDir]), [['actionFiles', SETUP_DIR]])

    await put(path.join(proj, '.github/agents/tester.agent.md'), 'Test.\n')
    await put(path.join(proj, '.github/agents/reviewer.agent.md'), 'Review harder.\n')
    const after = await overview()
    assert.equal(after.baselineAt, T0)
    assert.deepEqual(after.changes.filter(change => 'found' in change).map(change => change.text), [
      'Copilot agent reviewer was changed since the last setup.',
      'Copilot agent tester was added since the last setup.'
    ])

    useAgent('claude:setup-helper')
    assert.equal((await run(true)).status, 'sent')
    assert.match(launched()[1].prompt, /^Use the setup-helper subagent/)
    assert.match((await context('changes.md')) ?? '', /tester was added/)
    assert.deepEqual((await overview()).changes.filter(change => 'found' in change), [], 'the run reset the baseline')

    await w.request('setup.trust', { org: 'contoso', projectId: 'p1', source: 'project', file: 'implement.md', hash: (await w.request('setup.fileText', { org: 'contoso', projectId: 'p1', source: 'project', file: 'implement.md' })).hash })
    await fs.writeFile(path.join(proj, '.github/ado-actions/implement.md'), IMPLEMENT.replace('[User Story, Epic]', 'User Story').replace('  name: implementer\n', '  name: reviewer\n'))
    await fs.rm(path.join(proj, '.github/ado-actions/broken.md'))
    assert.deepEqual((await overview()).changes.map(change => change.kind), ['untrusted'], 'an edited file needs trust again')
    await w.request('setup.trust', { org: 'contoso', projectId: 'p1', source: 'project', file: 'implement.md', hash: (await w.request('setup.fileText', { org: 'contoso', projectId: 'p1', source: 'project', file: 'implement.md' })).hash })
    assert.deepEqual(await run(true), { status: 'refused', message: SETUP_NO_CHANGES, tone: 'warning' })

    workspaces.length = 0
    assert.deepEqual(await run(), { status: 'refused', message: SETUP_NO_CHECKOUT, tone: 'warning' })
    assert.equal((await overview()).blocked, SETUP_NO_CHECKOUT)
  }))

test('approved files are checked, written where chosen, trusted, and the draft is set aside once all are written', () =>
  setup(async ({ w, run, proj, home, overview, handbacks }) => {
    await run()
    const text = '---\ntitle: Review\non: pullRequest\nworkspace: prSource\n---\nReview it.\n'
    await put(path.join(proj, SETUP_DIR, 'output.json'), JSON.stringify({ files: [{ name: 'review.md', text }, { name: 'mine.md', where: 'user', text }] }))
    const [record] = handbacks.of(TARGET)
    const { readHandback } = await import('../actions/handback')
    const state = await readHandback(fs, record)
    assert.ok(state.status === 'ready')
    const write = (index: number, over: Record<string, unknown> = {}): Promise<HandbackResult> =>
      w.request('setup.writeFile', { target: TARGET, id: record.id, hash: state.hash, index, name: 'review.md', source: 'project', text, ...over })

    assert.match(((await write(0, { text: '---\ntitle: R\n---\nx' })) as { message: string }).message, /^The file wasn't written: /)
    assert.deepEqual(await write(0, { hash: 'stale' }), { status: 'refused', message: HANDBACK_CHANGED })
    assert.deepEqual(await write(0), { status: 'done', message: 'Wrote .github/ado-actions/review.md. Its button shows on matching objects now.' })
    assert.equal(await fs.readFile(path.join(proj, '.github/ado-actions/review.md'), 'utf8'), text)
    assert.equal((await overview()).actions.find(row => row.file === 'review.md')?.trust, 'trusted')
    assert.equal(handbacks.of(TARGET).length, 1, 'one file is still to come')

    assert.equal((await write(1, { name: 'mine.md', source: 'user' })).status, 'done')
    assert.equal(await fs.readFile(path.join(home, '.orca-azure-devops/actions/mine.md'), 'utf8'), text)
    assert.equal(handbacks.of(TARGET).length, 0)
    assert.ok(await fs.stat(path.join(proj, SETUP_DIR, 'output.published.json')))
  }))

test('a write through a symlinked actions folder is refused', () =>
  setup(async ({ w, run, proj, handbacks }) => {
    await run()
    const text = '---\ntitle: Review\non: pullRequest\nworkspace: prSource\n---\nReview it.\n'
    await put(path.join(proj, SETUP_DIR, 'output.json'), JSON.stringify({ files: [{ name: 'review.md', text }] }))
    const outside = path.join(proj, '..', 'outside')
    await fs.mkdir(outside)
    await fs.rm(path.join(proj, '.github/ado-actions'), { recursive: true })
    await fs.symlink(outside, path.join(proj, '.github/ado-actions'))
    const [record] = handbacks.of(TARGET)
    const { readHandback } = await import('../actions/handback')
    const state = await readHandback(fs, record)
    assert.ok(state.status === 'ready')
    const result = await w.request('setup.writeFile', { target: TARGET, id: record.id, hash: state.hash, index: 0, name: 'review.md', source: 'project', text })
    assert.deepEqual(result, { status: 'refused', message: ACTION_FILE_OUTSIDE })
    assert.deepEqual(await fs.readdir(outside), [])
  }))

test('a file is trusted only at the content reviewed, and Mark as seen clears agent changes', () =>
  setup(async ({ w, overview, proj }) => {
    const file = await w.request('setup.fileText', { org: 'contoso', projectId: 'p1', source: 'project', file: 'implement.md' })
    assert.equal(file.text, IMPLEMENT)
    const trust = (hash: string) => w.request('setup.trust', { org: 'contoso', projectId: 'p1', source: 'project', file: 'implement.md', hash })
    assert.deepEqual(await trust('stale'), { status: 'refused', message: ACTION_CHANGED, tone: 'warning' })
    assert.deepEqual(await trust(file.hash), { ok: true })
    assert.equal((await overview()).actions.find(row => row.file === 'implement.md')?.trust, 'trusted')
    await assert.rejects(w.request('setup.fileText', { org: 'contoso', projectId: 'p1', source: 'project', file: '../AGENTS.md' }))

    await w.request('setup.markSeen', { org: 'contoso', projectId: 'p1' })
    await put(path.join(proj, '.github/skills/deploy/SKILL.md'), 'Deploy.\n')
    assert.deepEqual((await overview()).changes.filter(change => 'found' in change).map(change => change.kind), ['added'])
    await w.request('setup.markSeen', { org: 'contoso', projectId: 'p1' })
    assert.deepEqual((await overview()).changes.filter(change => 'found' in change), [])
  }))

test('release and failed test filters that name no release definition or pipeline are flagged, unless releases are unknown', () => {
  const loaded = (text: string) => {
    const read = readAction('a.md', text)
    assert.ok('action' in read)
    return { key: 'project:a', source: 'project' as const, file: 'a.md', hash: 'h', action: read.action }
  }
  const facts = { types: [], pipelines: [{ name: 'web-ci', folder: '\\' }], releases: [{ name: 'Web Deploy', folder: '\\' }] }
  const release = loaded('---\ntitle: R\non: release\nworkspace: current\nwhen:\n  definition: [web *, Gone]\n---\nGo.\n')
  assert.deepEqual(staleFilters(release, facts), ['definition: Gone'])
  assert.deepEqual(staleFilters(release, { ...facts, releases: null }), [], "unread release definitions aren't stale")
  const tests = loaded('---\ntitle: T\non: test\nworkspace: current\nwhen:\n  pipeline: [web-ci, web deploy, Gone]\n---\nGo.\n')
  assert.deepEqual(staleFilters(tests, facts), ['pipeline: Gone'], 'a test pipeline filter matches pipelines and release definitions')
  const runTests = loaded('---\ntitle: T\non: test\nworkspace: current\nwhen:\n  source: [run]\n  pipeline: [web deploy]\n---\nGo.\n')
  assert.deepEqual(staleFilters(runTests, { ...facts, releases: null }), ['pipeline: web deploy'])
})
