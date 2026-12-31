import { execFileSync } from 'node:child_process'
import { assert, test } from 'orca/testing'
import type { RunChange } from '../../src/shared/run'
import type { CheckoutResult, ReviewKey } from '../../src/shared/reviews'
import type { StorePort } from '../connections'
import type { Clock } from '../poll/scheduler'
import type { WorkspaceEntry } from '../workspace/focused'
import { createRuns, CREATING_MS, installCommand, installExit, INSTALL_CAP_MS, POLL_MS, runTerminal, shellQuote, type RunsDeps } from './engine'
import type { RepoFiles } from './plan'

const KEY: ReviewKey = { org: 'contoso', projectId: 'p1', repoId: 'r1', prId: 4110 }
const OTHER: ReviewKey = { ...KEY, prId: 4111 }
const WORKSPACE: WorkspaceEntry = { id: 'ws-1', kind: 'worktree', name: 'web-app', path: "/repos/it's", branch: 'refs/heads/feature/x', hostId: null }
const RUN_MD = ['## Install', '- web: `npm ci`', '- api: `mvn -q install`', '## Run', '- Api in api: `mvn spring-boot:run`', '- Web in web: `npm start`'].join('\n')
const OPENED: CheckoutResult = { status: 'opened', message: 'Opened web-app.' }
const ARMED = { result: { status: 'armed', message: 'Now create a new workspace.', armedUntil: 5 } as CheckoutResult, armed: { org: 'contoso', branch: 'feature/x', base: 'origin/feature/x', prId: 4110 } }
const NEW_WORKSPACE = { workspaceId: 'raw-9', workspaceListId: 'ws-9', path: '/repos/new', branch: 'refs/heads/feature/x' }
const NEW_ENTRY: WorkspaceEntry = { id: 'ws-9', kind: 'worktree', name: 'new', path: '/repos/new', branch: 'refs/heads/feature/x', hostId: null }

function repo(files: Record<string, string>, folders: string[] = ['web', 'api']): RepoFiles {
  return {
    text: async file => files[file] ?? null,
    isFile: async file => file in files,
    isFolder: async folder => folder === '.' || folders.includes(folder),
    folders: async () => folders
  }
}

function fakeClock() {
  let now = 1_000
  const timers: { at: number; fn: () => void; id: number }[] = []
  let ids = 0
  const clock: Clock = {
    now: () => now,
    setTimeout: (fn, ms) => {
      timers.push({ at: now + ms, fn, id: ++ids })
      return ids
    },
    clearTimeout: handle => {
      const at = timers.findIndex(timer => timer.id === handle)
      if (at !== -1) timers.splice(at, 1)
    }
  }
  const advance = async (ms: number) => {
    now += ms
    for (const timer of timers.filter(timer => timer.at <= now)) {
      timers.splice(timers.indexOf(timer), 1)
      timer.fn()
    }
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  return { clock, advance, pending: () => timers.length }
}

function memoryStore(data: Record<string, unknown> = {}): StorePort & { data: Record<string, unknown> } {
  return {
    data,
    get: async <T,>(key: string) => (key in data ? (structuredClone(data[key]) as T) : null),
    set: async (key, value) => {
      data[key] = structuredClone(value)
    }
  }
}

interface Desk {
  files?: Record<string, string>
  checkout?: { result: CheckoutResult; workspace?: WorkspaceEntry; root?: string; armed?: typeof ARMED.armed }
  store?: ReturnType<typeof memoryStore>
  shell?: string
}

function desk({ files = { '.orca/run.md': RUN_MD }, checkout = { result: OPENED, workspace: WORKSPACE }, store = memoryStore(), shell = '/bin/zsh' }: Desk = {}) {
  const calls: { method: string; params: any }[] = []
  const open = new Set<string>()
  let lines: string[] = []
  let next = 0
  const posts: RunChange[] = []
  const disarmed: unknown[] = []
  let listed: WorkspaceEntry | null | undefined
  const roots: string[] = []
  const time = fakeClock()
  const deps: RunsDeps = {
    call: async (method, params: any) => {
      calls.push({ method, params })
      if (method === 'terminal.create') {
        const terminalId = `t${++next}`
        open.add(terminalId)
        return { terminalId }
      }
      if (method === 'terminal.read') return { lines, truncated: false }
      if (method === 'terminal.list') return { terminals: [...open].map(id => ({ id })), truncated: false }
      if (method === 'terminal.close') {
        open.delete(params.terminalId)
        return { closed: true }
      }
      if (method === 'terminal.focus') return { focused: true }
      throw new Error(`unexpected ${method}`)
    },
    store,
    checkout: async () => checkout,
    disarm: only => disarmed.push(only),
    branchWorkspace: async () => {
      const workspace = listed !== undefined ? listed : (checkout.workspace ?? null)
      return workspace && { workspace, root: workspace === checkout.workspace ? (checkout.root ?? workspace.path) : workspace.path }
    },
    home: '/Users/ada',
    files: root => {
      roots.push(root)
      return repo(files)
    },
    shell: { platform: 'darwin', shell },
    clock: time.clock,
    post: change => posts.push(change),
    log: () => {}
  }
  const of = (method: string) => calls.filter(call => call.method === method).map(call => call.params)
  return { deps, runs: createRuns(deps), store, time, posts, open, of, disarmed, roots, setLines: (value: string[]) => (lines = value), list: (entry: WorkspaceEntry | null) => (listed = entry) }
}

test('commands quote the folder, chain the installs and end in an exit marker', () => {
  assert.equal(shellQuote("it's"), `'it'\\''s'`)
  assert.equal(
    installCommand('/r', [{ folder: '.', command: 'npm ci' }, { folder: 'api', command: 'mvn install' }]),
    `(cd '/r' &&\nnpm ci\n) &&\n(cd '/r/api' &&\nmvn install\n)\necho "__ORCA_RUN_INSTALL_EXIT=$?"`
  )
  assert.deepEqual(runTerminal('/r', { name: 'Web', folder: 'web', command: 'npm start' }, 7), { title: 'Web · PR 7', command: `cd '/r/web' && (\nnpm start\n)` })
  assert.equal(installExit(['$ npm ci; echo "__ORCA_RUN_INSTALL_EXIT=$?"', 'added 3 packages']), null, 'the typed command is not the marker')
  assert.equal(installExit(['__ORCA_RUN_INSTALL_EXIT=1', 'again', '__ORCA_RUN_INSTALL_EXIT=0']), 0)
})

test('a step\'s own ;, & or # can\'t hide a failure or the marker from a real shell', () => {
  const marker = (steps: { folder: string; command: string }[]) =>
    installExit(execFileSync('bash', ['-c', installCommand('/', steps)], { encoding: 'utf8' }).split('\n'))
  assert.equal(marker([{ folder: '.', command: 'true # uses the lockfile' }]), 0)
  assert.equal(marker([{ folder: '.', command: 'false; true' }, { folder: '.', command: 'true' }]), 0, 'a step answers with its last command, as typed')
  assert.equal(marker([{ folder: '.', command: 'true' }, { folder: '.', command: 'false # broken' }, { folder: '.', command: 'true' }]), 1)
  assert.equal(marker([{ folder: 'no-such-folder', command: 'true' }]), 1)
})

test('Run installs in one terminal, waits for its marker, then opens a terminal per Run step', async () => {
  const { runs, time, posts, of, setLines, store } = desk()
  const status = await runs.run({ ...KEY, install: true })
  assert.deepEqual(status, { phase: 'installing', terminals: 0, installOpen: true })
  assert.deepEqual(of('terminal.create'), [
    { workspaceId: 'ws-1', title: 'Install · PR 4110', command: `(cd '/repos/it'\\''s/web' &&\nnpm ci\n) &&\n(cd '/repos/it'\\''s/api' &&\nmvn -q install\n)\necho "__ORCA_RUN_INSTALL_EXIT=$?"` }
  ])
  setLines(['added 3 packages'])
  await time.advance(POLL_MS)
  assert.equal(of('terminal.read').length, 1)
  assert.equal(of('terminal.create').length, 1, 'no marker yet')
  setLines(['done', '__ORCA_RUN_INSTALL_EXIT=0'])
  await time.advance(POLL_MS)
  assert.deepEqual(of('terminal.create').slice(1), [
    { workspaceId: 'ws-1', title: 'Api · PR 4110', command: `cd '/repos/it'\\''s/api' && (\nmvn spring-boot:run\n)` },
    { workspaceId: 'ws-1', title: 'Web · PR 4110', command: `cd '/repos/it'\\''s/web' && (\nnpm start\n)` }
  ])
  assert.deepEqual(posts.map(post => [post.prId, post.status.phase, post.status.terminals]), [[4110, 'installing', 0], [4110, 'running', 2]])
  assert.equal(time.pending(), 0, 'polling stopped')
  assert.equal(store.data.runInstall, true)
  assert.deepEqual((await runs.view(KEY)).status, { phase: 'running', terminals: 2, installOpen: true })
})

test('a failed install stops there, and Stop closes every terminal the run opened', async () => {
  const { runs, time, of, setLines, open, posts } = desk()
  await runs.run({ ...KEY, install: true })
  setLines(['npm ERR!', '__ORCA_RUN_INSTALL_EXIT=1'])
  await time.advance(POLL_MS)
  assert.deepEqual((await runs.view(KEY)).status, { phase: 'failed', terminals: 0, installOpen: true, message: 'Install failed — see the Install terminal.' })
  assert.equal(of('terminal.create').length, 1)
  assert.deepEqual(await runs.stop(KEY), { phase: 'idle', terminals: 0, installOpen: false })
  assert.deepEqual(of('terminal.close'), [{ terminalId: 't1' }])
  assert.equal(open.size, 0)
  assert.equal(posts.at(-1)!.status.phase, 'idle')
})

test('an install that never finishes fails after the cap', async () => {
  const { runs, time } = desk()
  await runs.run({ ...KEY, install: true })
  for (let waited = 0; waited <= INSTALL_CAP_MS; waited += 5 * 60_000) await time.advance(5 * 60_000)
  const { status } = await runs.view(KEY)
  assert.deepEqual([status.phase, status.message], ['failed', "Install didn't finish within 30 minutes — see the Install terminal."])
  assert.equal(time.pending(), 0)
})

test('with Install off, or nothing to install, the run terminals open at once and the choice is remembered', async () => {
  const { runs, of, store } = desk()
  assert.deepEqual(await runs.run({ ...KEY, install: false }), { phase: 'running', terminals: 2, installOpen: false })
  assert.deepEqual(of('terminal.create').map(params => params.title), ['Api · PR 4110', 'Web · PR 4110'])
  assert.equal(store.data.runInstall, false)
  assert.equal((await runs.view(KEY)).install, false)

  const bare = desk({ files: { '.orca/run.md': '## Run\n- App: `make run`' } })
  assert.equal((await bare.runs.run({ ...KEY, install: true })).phase, 'running')
  assert.deepEqual(bare.of('terminal.create').map(params => params.title), ['App · PR 4110'])
})

test('Run is refused while running, for another live run in the workspace, for a broken plan and when checkout does not open', async () => {
  const { runs, deps } = desk()
  await runs.run({ ...KEY, install: false })
  assert.deepEqual(await runs.run({ ...KEY, install: false }), { phase: 'idle', terminals: 0, installOpen: false, message: 'This pull request is already running. Stop it first.' })
  assert.equal((await runs.run({ ...OTHER, install: false })).message, 'Pull Request 4110 is running in this workspace. Stop it first.')
  await runs.stop(KEY)
  assert.equal((await createRuns(deps).run({ ...OTHER, install: false })).phase, 'running', 'free once stopped')

  const broken = desk({ files: { '.orca/run.md': '## Run\n- Web in web: `npm start`\n- Gone in gone: `x`' } })
  assert.equal((await broken.runs.run({ ...KEY, install: true })).message, 'Fix the problems in .orca/run.md first.')
  const nothing = desk({ files: {} })
  assert.equal((await nothing.runs.run({ ...KEY, install: true })).message, 'Nothing to run was found. Add .orca/run.md to choose the commands.')
  const refused = desk({ checkout: { result: { status: 'refused', message: 'This pull request is no longer active.' } } })
  assert.equal((await refused.runs.run({ ...KEY, install: true })).message, 'This pull request is no longer active.')
  const fish = desk({ shell: '/usr/local/bin/fish' })
  assert.match((await fish.runs.run({ ...KEY, install: true })).message ?? '', /fish/)
  for (const each of [broken, nothing, refused, fish]) assert.deepEqual(each.of('terminal.create'), [])
})

test('a restarted worker can still stop a run, and terminals Orca no longer lists count as stopped', async () => {
  const first = desk()
  await first.runs.run({ ...KEY, install: false })
  first.runs.dispose()
  const again = createRuns({ ...first.deps })
  assert.equal((await again.view(KEY)).status.terminals, 2)
  first.open.delete('t1')
  assert.deepEqual((await again.view(KEY)).status, { phase: 'running', terminals: 1, installOpen: false })
  assert.deepEqual(await again.stop(KEY), { phase: 'idle', terminals: 0, installOpen: false })
  assert.deepEqual(first.of('terminal.close'), [{ terminalId: 't2' }])

  const flaky = desk()
  await flaky.runs.run({ ...KEY, install: false })
  const call = flaky.deps.call
  const failing = createRuns({ ...flaky.deps, call: async (method, params: any) => {
    if (method === 'terminal.list') throw new Error('timeout')
    return call(method, params)
  } })
  assert.equal((await failing.view(KEY)).status.terminals, 2, 'a failed list keeps the run')
  assert.equal(Object.keys(flaky.store.data.prRuns as object).length, 1)

  const gone = desk()
  await gone.runs.run({ ...KEY, install: false })
  gone.open.clear()
  assert.deepEqual((await gone.runs.view(KEY)).status, { phase: 'idle', terminals: 0, installOpen: false })
  assert.deepEqual(gone.store.data.prRuns, {})
})

test('resume picks up an Install a previous worker was waiting for', async () => {
  const first = desk()
  await first.runs.run({ ...KEY, install: true })
  first.runs.dispose()
  assert.equal(first.time.pending(), 0)
  const again = createRuns(first.deps)
  await again.resume()
  first.setLines(['__ORCA_RUN_INSTALL_EXIT=0'])
  await first.time.advance(POLL_MS)
  assert.equal((await again.view(KEY)).status.phase, 'running')
})

test('the view names the workspace on the branch, or says Run checks it out; Show focuses the first run terminal', async () => {
  const { runs, of } = desk()
  const view = await runs.view(KEY)
  assert.deepEqual([view.workspace, view.plan.source, view.plan.run.length, view.install], [{ id: 'ws-1', name: 'web-app' }, 'file', 2, true])
  assert.deepEqual(await runs.show(KEY), { focused: false, message: 'This run has no terminals open.' })
  await runs.run({ ...KEY, install: false })
  assert.deepEqual(await runs.show(KEY), { focused: true })
  assert.deepEqual(of('terminal.focus'), [{ terminalId: 't1' }])

  const none = desk({ checkout: { result: OPENED } })
  assert.deepEqual((await none.runs.view(KEY)).plan, { source: 'none', install: [], run: [], problems: [], note: 'No workspace is on this branch yet. Run checks it out first.' })
})

test('an armed checkout waits, then runs in the workspace Orca creates on the branch', async () => {
  const { runs, of, posts, store, list } = desk({ checkout: ARMED })
  assert.deepEqual(await runs.run({ ...KEY, install: false }), { phase: 'waiting', terminals: 0, installOpen: false })
  assert.equal(store.data.runInstall, false)
  assert.equal((await runs.view(KEY)).status.phase, 'waiting')
  runs.armChanged(null, ARMED.armed)
  await runs.created({ ...NEW_WORKSPACE, branch: 'refs/heads/other' })
  assert.deepEqual(of('terminal.create'), [], 'another branch')
  list(NEW_ENTRY)
  await runs.created(NEW_WORKSPACE)
  assert.deepEqual(of('terminal.create'), [
    { workspaceId: 'ws-9', title: 'Api · PR 4110', command: `cd '/repos/new/api' && (\nmvn spring-boot:run\n)` },
    { workspaceId: 'ws-9', title: 'Web · PR 4110', command: `cd '/repos/new/web' && (\nnpm start\n)` }
  ])
  assert.deepEqual(posts.map(post => post.status.phase), ['running'])
  await runs.created(NEW_WORKSPACE)
  assert.equal(of('terminal.create').length, 2, 'only once')
})

test('a waiting run starts in the workspace a later checkout created, before its arm is dropped', async () => {
  const { runs, of, posts } = desk({ checkout: ARMED })
  await runs.run({ ...KEY, install: false })
  await runs.checkedOut({ ...KEY, prId: 999 }, { id: 'ws-9', path: '/repos/new' })
  assert.deepEqual(of('terminal.create'), [], 'another pull request')
  await runs.checkedOut(KEY, { id: 'ws-9', path: '/repos/new' })
  runs.armChanged(null)
  assert.deepEqual(of('terminal.create').map(each => each.workspaceId), ['ws-9', 'ws-9'])
  assert.deepEqual(posts.map(post => post.status.phase), ['running'], 'no "wasn\'t created" message')
})

test('a waiting run gives up when the arm expires, moves on, or its workspace never comes', async () => {
  const dropped = desk({ checkout: ARMED })
  await dropped.runs.run({ ...KEY, install: true })
  dropped.runs.armChanged({ org: 'contoso', prId: 4110 })
  assert.equal((await dropped.runs.view(KEY)).status.phase, 'waiting', 'armed again for the same pull request')
  dropped.runs.armChanged(null)
  assert.deepEqual(dropped.posts.map(post => [post.status.phase, post.status.message]), [['idle', "The workspace wasn't created, so the run didn't start. Press Run again to retry."]])
  assert.equal((await dropped.runs.view(KEY)).status.phase, 'idle')

  const replaced = desk({ checkout: ARMED })
  await replaced.runs.run({ ...KEY, install: true })
  replaced.runs.armChanged({ org: 'contoso', prId: 999 })
  assert.equal((await replaced.runs.view(KEY)).status.phase, 'idle')

  const slow = desk({ checkout: ARMED })
  await slow.runs.run({ ...KEY, install: true })
  slow.runs.armChanged(null, ARMED.armed)
  await slow.time.advance(CREATING_MS - 1)
  assert.equal((await slow.runs.view(KEY)).status.phase, 'waiting')
  await slow.time.advance(1)
  assert.equal((await slow.runs.view(KEY)).status.phase, 'idle')
  await slow.runs.created(NEW_WORKSPACE)
  assert.deepEqual(slow.of('terminal.create'), [])
})

test('a waiting run starts only in the create that took its arm, in the pull request\'s repository', async () => {
  const early = desk({ checkout: ARMED })
  await early.runs.run({ ...KEY, install: false })
  early.list(NEW_ENTRY)
  await early.runs.created(NEW_WORKSPACE)
  assert.deepEqual(early.of('terminal.create'), [], 'a create that did not take the arm')
  assert.equal((await early.runs.view(KEY)).status.phase, 'waiting')

  const other = desk({ checkout: ARMED })
  await other.runs.run({ ...KEY, install: false })
  other.runs.armChanged(null, ARMED.armed)
  other.list({ ...NEW_ENTRY, id: 'ws-1', path: '/repos/backend' })
  await other.runs.created(NEW_WORKSPACE)
  assert.deepEqual(other.of('terminal.create'), [])
  assert.deepEqual(other.posts.map(post => post.status.message), ["The new workspace isn't in this pull request's repository, so the run didn't start. Press Run again to retry."])
  assert.equal((await other.runs.view(KEY)).status.phase, 'idle')
})

test('Cancel while waiting disarms the checkout, and a refusal in the new workspace is posted', async () => {
  const { runs, posts, disarmed, of } = desk({ checkout: ARMED })
  await runs.run({ ...KEY, install: true })
  assert.deepEqual(await runs.stop(KEY), { phase: 'idle', terminals: 0, installOpen: false })
  assert.deepEqual(disarmed, [{ org: 'contoso', prId: 4110 }])
  assert.deepEqual(posts.map(post => post.status.phase), ['idle'])
  await runs.created(NEW_WORKSPACE)
  assert.deepEqual(of('terminal.create'), [])

  const broken = desk({ checkout: ARMED, files: { '.orca/run.md': '## Run\n- Gone in gone: `x`' } })
  await broken.runs.run({ ...KEY, install: true })
  broken.runs.armChanged(null, ARMED.armed)
  broken.list(NEW_ENTRY)
  await broken.runs.created(NEW_WORKSPACE)
  assert.deepEqual(broken.posts.map(post => post.status.message), ['Fix the problems in .orca/run.md first.'])
})

test('a run in a checkout inside a folder workspace reads the plan there, cds into it, and runs once per checkout', async () => {
  const work: WorkspaceEntry = { id: 'work', kind: 'folder', name: 'work', path: '/Users/ada/work', branch: null, hostId: null }
  const clone = '/Users/ada/work/web-app_pr-review'
  const { runs, of, roots } = desk({ checkout: { result: OPENED, workspace: work, root: clone } })
  const view = await runs.view(KEY)
  assert.deepEqual(view.workspace, { id: 'work', name: 'work', folder: '~/work/web-app_pr-review' })
  assert.deepEqual(roots, [clone])
  assert.equal((await runs.run({ ...KEY, install: false })).phase, 'running')
  assert.deepEqual(roots, [clone, clone], 'the plan is read from the checkout, not the folder')
  assert.deepEqual(of('terminal.create'), [
    { workspaceId: 'work', title: 'Api · PR 4110', command: `cd '${clone}/api' && (\nmvn spring-boot:run\n)` },
    { workspaceId: 'work', title: 'Web · PR 4110', command: `cd '${clone}/web' && (\nnpm start\n)` }
  ])

  const shared = desk({ checkout: { result: OPENED, workspace: work, root: clone } })
  assert.equal((await shared.runs.run({ ...KEY, install: false })).phase, 'running')
  shared.deps.checkout = async () => ({ result: OPENED, workspace: work, root: '/Users/ada/work/web-app-worktrees/feature-y' })
  assert.equal((await shared.runs.run({ ...OTHER, install: false })).phase, 'running', 'another checkout in the same folder workspace runs too')
  shared.deps.checkout = async () => ({ result: OPENED, workspace: work, root: clone })
  assert.equal((await shared.runs.run({ ...KEY, prId: 4112, install: false })).message, 'Pull Request 4110 is running in this workspace. Stop it first.')
})
