import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { CONTEXT_OUTSIDE } from '../messages'
import { memoryStore } from '../test-support'
import { claudeAgentLine, createAgentNames } from './agent-name'
import { ACTION_TRUST_KEY, createActionTrust, hashOf, MAX_ACTION_BYTES, readCatalog, trustScope } from './catalog'
import { contextDirOf, contextFiles, writeContext } from './context'

const ACTION = '---\ntitle: Implement\non: workItem\nworkspace: newBranch\n---\nGo.\n'

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ado-actions-')))
  try {
    await run(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function put(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}

test('the catalog reads project actions, then user actions, and lists problems without stopping', () =>
  withDir(async dir => {
    const project = path.join(dir, 'repo')
    const home = path.join(dir, 'home')
    await put(path.join(project, '.github/ado-actions/implement.md'), ACTION)
    await put(path.join(project, '.github/ado-actions/broken.md'), 'no front matter')
    await put(path.join(project, '.github/ado-actions/notes.txt'), 'ignored')
    await put(path.join(project, '.github/ado-actions/big.md'), 'x'.repeat(MAX_ACTION_BYTES + 1))
    await put(path.join(home, '.orca-azure-devops/actions/implement.md'), ACTION)

    const catalog = await readCatalog(fs, { projectPath: project, home })
    assert.deepEqual(
      catalog.actions.map(each => [each.key, each.file, each.hash]),
      [
        ['project:implement', 'implement.md', hashOf(ACTION)],
        ['user:implement', 'implement.md', hashOf(ACTION)]
      ]
    )
    assert.deepEqual(
      catalog.problems.map(each => [each.source, each.file]),
      [
        ['project', 'big.md'],
        ['project', 'broken.md']
      ]
    )
    assert.deepEqual((await readCatalog(fs, { projectPath: null, home: path.join(dir, 'nobody') })).actions, [], 'missing folders are empty, not errors')
  }))

test('trust holds one exact hash per scope and file, and survives a restart', async () => {
  const { data, store } = memoryStore()
  const trust = await createActionTrust(store)
  const scope = trustScope('project', 'repo-web')
  await trust.trust(scope, 'implement.md', 'h1')
  assert.equal(trust.trusted(scope, 'implement.md', 'h1'), true)
  assert.equal(trust.trusted(scope, 'implement.md', 'h2'), false, 'an edited file needs trust again')
  assert.equal(trust.trusted(trustScope('project', 'repo-api'), 'implement.md', 'h1'), false, 'another project is another scope')
  assert.equal(trustScope('user', 'repo-web'), trustScope('user', null), 'user actions are trusted once for every project')

  const again = await createActionTrust(memoryStore({ [ACTION_TRUST_KEY]: data[ACTION_TRUST_KEY] }).store)
  assert.equal(again.trusted(scope, 'implement.md', 'h1'), true)
})

test('context files are written inside the workspace, and files no longer asked for are removed', () =>
  withDir(async dir => {
    const details = {
      item: { id: 7, type: 'Bug', title: 'Crash', state: 'Active', url: 'https://dev.azure.com/o/p/_workitems/edit/7', parentId: null },
      descriptionMd: 'Steps',
      acceptanceMd: '',
      comments: [],
      links: [],
      assignee: null,
      tasks: [],
      moreTasks: 0,
      prs: []
    } as unknown as Parameters<typeof contextFiles>[1]['details']
    const folder = contextDirOf('fix', 7)
    const target = path.join(dir, folder)

    await writeContext(fs, dir, folder, contextFiles(['item', 'comments'], { details, parent: null }))
    assert.deepEqual((await fs.readdir(target)).sort(), ['comments.md', 'item.md'])
    assert.match(await fs.readFile(path.join(target, 'item.md'), 'utf8'), /^# Bug #7: Crash\n[\s\S]*## Description\n\nSteps\n/)

    await writeContext(fs, dir, folder, contextFiles(['item'], { details, parent: null }))
    assert.deepEqual(await fs.readdir(target), ['item.md'])
    assert.equal(await fs.readFile(path.join(dir, '.orca-ado/.gitignore'), 'utf8'), '*\n', 'context stays out of git')
  }))

test('context is never written through a link that leaves the workspace', () =>
  withDir(async dir => {
    const workspace = path.join(dir, 'ws')
    const outside = path.join(dir, 'outside')
    await fs.mkdir(path.join(workspace, '.orca-ado'), { recursive: true })
    await fs.mkdir(outside)
    await fs.symlink(outside, path.join(workspace, '.orca-ado/context'))
    await assert.rejects(writeContext(fs, workspace, contextDirOf('fix', 7), { 'item.md': 'x' }), (error: unknown) => (error as Error).message === CONTEXT_OUTSIDE)
    assert.deepEqual(await fs.readdir(outside), [])

    const branch = path.join(dir, 'branch')
    await fs.mkdir(branch)
    await fs.symlink(outside, path.join(branch, '.orca-ado'))
    await assert.rejects(writeContext(fs, branch, contextDirOf('fix', 7), { 'item.md': 'x' }), (error: unknown) => (error as Error).message === CONTEXT_OUTSIDE)
    assert.deepEqual(await fs.readdir(outside), [], 'not even the .gitignore lands outside')
  }))

test('a Copilot agent name is added once, to the expected workspace, within a minute', () => {
  let now = 0
  const names = createAgentNames(() => now)
  const launch = (workspaceId: string | null, agent = 'copilot') => ({ agent, workspaceId, command: 'copilot --yolo' })
  names.expect('ws-1', 'copilot', { name: 'implementer' })
  assert.equal(names.commandFor(launch('ws-2')), null)
  assert.equal(names.commandFor(launch('ws-1', 'claude')), null, 'another CLI keeps waiting')
  assert.equal(names.commandFor(launch('ws-1')), 'copilot --yolo --agent implementer')
  assert.equal(names.commandFor(launch('ws-1')), null, 'only the action launch gets it')

  names.expect('ws-1', 'copilot', { name: 'implementer' })
  now += 60_001
  assert.equal(names.commandFor(launch('ws-1')), null, 'a launch that never came does not leak into a later one')
  assert.throws(() => names.expect('ws-1', 'copilot', { name: 'x; rm' }))
  assert.equal(claudeAgentLine('reviewer'), 'Use the reviewer subagent for this task.')
})

test('sibling folders are added with --add-dir for Copilot and Claude, quoted, and never on Windows', () => {
  const names = createAgentNames(() => 0, 'darwin')
  const launch = (agent: string) => ({ agent, workspaceId: 'ws-1', command: `${agent} --yolo` })
  names.expect('ws-1', 'copilot', { name: 'implementer', dirs: ['/w/api', "/w/it's web", '/w/bad\u0007'] })
  assert.equal(names.commandFor(launch('copilot')), `copilot --yolo --agent implementer --add-dir '/w/api' --add-dir '/w/it'\\''s web'`)
  names.expect('ws-1', 'claude', { name: 'reviewer', dirs: ['/w/api'] })
  assert.equal(names.commandFor(launch('claude')), "claude --yolo --add-dir '/w/api'", 'Claude picks its agent from the prompt')
  names.expect('ws-1', 'codex', { dirs: ['/w/api'] })
  assert.equal(names.commandFor(launch('codex')), null, 'other CLIs get nothing')
  const windows = createAgentNames(() => 0, 'win32')
  windows.expect('ws-1', 'copilot', { dirs: ['C:\\w\\api'] })
  assert.equal(windows.commandFor(launch('copilot')), null)
})
