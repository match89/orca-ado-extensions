import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { AdoError } from '../ado/http'
import { RUN_FILE_MAX_AGE_MS, type RunFileFs } from '../pipelines/run-file'
import type { HostCall } from '../workspace/focused'
import { earlierPrFile, openPrTab, prFileName } from './tab-file'

const NOW = Date.parse('2026-11-05T10:00:00Z')
const DAY = 24 * 60 * 60_000
const CONTEXT = { branch: 'main', displayName: 'web-app', terminals: [] }
const PR = { org: 'contoso', projectId: 'proj-web', repoId: 'repo-web', prId: 4110, title: 'Harden the login redirect' }
const FILE = '!4110 Harden the login redirect · contoso.adopr'

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-file-test-'))
  try {
    await run(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function host(answers: Record<string, unknown>) {
  const calls: { method: string; params: unknown }[] = []
  const call: HostCall = async (method, params) => {
    calls.push({ method, params })
    if (!(method in answers)) throw new Error(`unexpected host call ${method}`)
    return answers[method]
  }
  return { call, calls }
}

function focusedOn(dir: string) {
  const workspace = { id: 'ws-1', kind: 'worktree', name: 'web-app', path: dir, branch: 'main', hostId: null }
  return host({ 'workspace.readContext': CONTEXT, 'workspace.list': { workspaces: [workspace], truncated: false }, 'editor.open': { opened: true } })
}

const untouched = new Proxy({}, { get: (_, name) => async () => assert.fail(`fs.${String(name)} is not used`) }) as RunFileFs

function refusedPr(error: unknown): boolean {
  assert.ok(error instanceof AdoError)
  assert.deepEqual([error.code, error.status, error.message], ['bad_request', 400, "That pull request can't be opened."])
  return true
}

async function aged(file: string, ageMs: number): Promise<void> {
  await fs.writeFile(file, '{}\n')
  const at = new Date(NOW - ageMs)
  await fs.utimes(file, at, at)
}

test('prFileName leads with the id, keeps a safe short title and ends with the org', () => {
  assert.equal(prFileName('contoso', 4110, PR.title), FILE)
  assert.equal(prFileName('contoso', 7, 'a/b\\c:d*e?f"g<h>i|j·k\u0007l'), '!7 a b c d e f g h i j k l · contoso.adopr')
  assert.equal(prFileName('contoso', 7, '  Fix   ..\\..  paths\t\nnow... . '), '!7 Fix . . paths now · contoso.adopr')
  assert.equal(prFileName('contoso', 7, ''), '!7 · contoso.adopr')
  assert.equal(prFileName('contoso', 7, ' ... /// '), '!7 · contoso.adopr')
  assert.equal(prFileName('contoso', 7, 'x'.repeat(60)), `!7 ${'x'.repeat(49)}… · contoso.adopr`)
  assert.equal(prFileName('contoso', 7, `${'x'.repeat(48)} and more`), `!7 ${'x'.repeat(48)}… · contoso.adopr`, 'no space before the cut')
  assert.equal(prFileName('contoso', 7, 'x'.repeat(50)), `!7 ${'x'.repeat(50)} · contoso.adopr`, 'fifty characters fit uncut')
})

test('prFileName refuses an invalid org or pull request id', () => {
  for (const [org, prId] of [
    ['../x', 1],
    ['Contoso', 1],
    ['contoso/x', 1],
    ['contoso', 0],
    ['contoso', -1],
    ['contoso', 1.5],
    ['contoso', Number.NaN]
  ] as const) {
    assert.throws(() => prFileName(org, prId, 'Title'), refusedPr)
  }
})

test('earlierPrFile finds only this pull request in this org', () => {
  const names = ['!12 Other · contoso.adopr', '!1 Old title · fabrikam.adopr', '!1 Old title · contoso.adopr.bak', '!1 Old title · contoso.adopr']
  assert.equal(earlierPrFile(names, 'contoso', 1), '!1 Old title · contoso.adopr')
  assert.equal(earlierPrFile(names.slice(0, 3), 'contoso', 1), null)
  assert.equal(earlierPrFile(names, 'contoso', 12), '!12 Other · contoso.adopr')
})

test('openPrTab writes the pull request file into the focused local workspace and opens it', async () => {
  await withTempDir(async dir => {
    const { call, calls } = focusedOn(dir)
    assert.deepEqual(await openPrTab({ call, fs, now: () => NOW }, PR), { opened: true })
    assert.deepEqual(calls.at(-1), { method: 'editor.open', params: { workspaceId: 'ws-1', path: `.orca-ado/${FILE}` } })
    const file = path.join(dir, '.orca-ado', FILE)
    assert.equal(await fs.readFile(file, 'utf8'), `${JSON.stringify({ org: 'contoso', projectId: 'proj-web', repoId: 'repo-web', prId: 4110 }, null, 2)}\n`)
    assert.equal((await fs.stat(file)).mtimeMs, NOW)
  })
})

test('reopening a pull request whose title changed reuses its earlier file, so the tab is found again', async () => {
  await withTempDir(async dir => {
    const { call, calls } = focusedOn(dir)
    await openPrTab({ call, fs, now: () => NOW }, PR)
    await openPrTab({ call, fs, now: () => NOW + DAY }, { ...PR, title: 'Harden the login redirect, take two' })
    assert.deepEqual(calls.at(-1)?.params, { workspaceId: 'ws-1', path: `.orca-ado/${FILE}` })
    assert.deepEqual((await fs.readdir(path.join(dir, '.orca-ado'))).sort(), [FILE, '.gitignore'].sort())
    assert.equal((await fs.stat(path.join(dir, '.orca-ado', FILE))).mtimeMs, NOW + DAY)
  })
})

test('opening a pull request prunes week-old pull request files only', async () => {
  await withTempDir(async dir => {
    const folder = path.join(dir, '.orca-ado')
    await fs.mkdir(folder)
    await aged(path.join(folder, '!1 Old · contoso.adopr'), RUN_FILE_MAX_AGE_MS + 1)
    await aged(path.join(folder, '!2 Recent · contoso.adopr'), RUN_FILE_MAX_AGE_MS - 1)
    await aged(path.join(folder, 'contoso.4512.adorun'), 30 * DAY)
    await aged(path.join(folder, 'notes.md'), 30 * DAY)
    const { call } = focusedOn(dir)
    assert.deepEqual(await openPrTab({ call, fs, now: () => NOW }, PR), { opened: true })
    assert.deepEqual((await fs.readdir(folder)).sort(), ['!2 Recent · contoso.adopr', FILE, '.gitignore', 'contoso.4512.adorun', 'notes.md'].sort())
  })
})

test('openPrTab refuses without a focused local workspace and writes nothing', async () => {
  const remote = { workspaces: [{ id: 'ws-1', kind: 'worktree', name: 'web-app', path: '/srv/web-app', branch: 'main', hostId: 'ssh:build-box' }], truncated: false }
  for (const answers of [{ 'workspace.readContext': null }, { 'workspace.readContext': CONTEXT, 'workspace.list': remote }]) {
    const { call, calls } = host(answers)
    assert.deepEqual(await openPrTab({ call, fs: untouched, now: () => NOW }, PR), {
      opened: false,
      message: 'Open a local workspace first; pull requests open in a tab there.'
    })
    assert.equal(calls.some(entry => entry.method === 'editor.open'), false)
  }
})

test('openPrTab refuses a bad pull request before asking the host', async () => {
  for (const input of [{ ...PR, org: '../x' }, { ...PR, prId: 0 }, { ...PR, projectId: '' }, { ...PR, repoId: 'r'.repeat(101) }, { ...PR, title: 7 as unknown as string }]) {
    const { call, calls } = host({})
    await assert.rejects(openPrTab({ call, fs: untouched, now: () => NOW }, input), refusedPr)
    assert.deepEqual(calls, [])
  }
})
