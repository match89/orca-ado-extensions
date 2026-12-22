import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { JsonValue } from 'orca/worker'
import { assert, mockHost, test, type TestWorker } from 'orca/testing'
import type { LinkState } from '../../src/shared/links'
import type { OrgConfig, OrgStatus } from '../../src/shared/types'
import { AdoError, type AdoHttp } from '../ado/http'
import { basicAuth } from '../auth/pat'
import { BOARDS, json, ORG_URL, PROJECT, TEAM } from '../boards/fake-ado'
import * as worker from '../main'
import { NOT_LINKED } from '../messages'
import { drain, memoryStore, storedLinks, withWorker } from '../test-support'
import type { HostCall } from '../workspace/focused'
import { ADOPT_MS, createLinks } from './links'
import { fakeWiki } from '../wiki/fake-wiki'

const PAT = 'pat-links-test-3c9d'
const ADA = { adoId: 'u1', uniqueName: 'ada@contoso.com', displayName: 'Ada Lovelace', tenantId: '0f0e0d0c-0b0a-4908-8706-050403020100', objectId: null }
const ORG = { org: 'contoso', url: ORG_URL, tenantId: ADA.tenantId, method: 'pat', pinned: ADA, boards: null, codeProjects: [] } satisfies OrgConfig
const OTHER = '0e9d8c7b-9999-4a6b-8c7d-9e0f1a2b3c4d'
const OPS = { projectId: PROJECT, projectName: BOARDS.projectName, teamId: 'team-ops', teamName: 'Ops' }

interface Entry { id: string; kind: 'worktree'; name: string; projectId: string; path: string; branch: string; hostId: null }

interface Run { w: TestWorker; host: ReturnType<typeof mockHost>; ado: ReturnType<typeof fakeWiki>; desk: { focused: Entry | null }; dir: string; ops: Entry }

async function withDesk(storage: Record<string, JsonValue>, run: (desk: Run) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'links-test-'))
  for (const args of [['init', '-q'], ['remote', 'add', 'origin', `${ORG_URL}/Fabrikam%20Web/_git/web-app`]]) {
    const result = spawnSync('git', ['-C', dir, ...args])
    assert.equal(result.status, 0, String(result.stderr))
  }
  const web: Entry = { id: 'orca-web::web', kind: 'worktree', name: 'web-app', projectId: 'orca-web', path: dir, branch: 'main', hostId: null }
  const ops: Entry = { id: 'orca-ops::ops', kind: 'worktree', name: 'ops', projectId: 'orca-ops', path: dir, branch: 'main', hostId: null }
  const desk: { focused: Entry | null } = { focused: web }
  const ado = fakeWiki()
  ado.on(call => call.path === '/contoso/_apis/projects', () => json(200, { value: [{ id: PROJECT, name: BOARDS.projectName }, { id: OTHER, name: 'Other' }] }))
  ado.on(call => call.path === `/contoso/_apis/projects/${PROJECT}`, () => json(200, { id: PROJECT, name: BOARDS.projectName, defaultTeam: { id: TEAM, name: BOARDS.teamName } }))
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (new Request(input, init).headers.get('authorization') !== basicAuth(PAT)) return new Response('', { status: 401 })
    return ado.fetch(input, init)
  }) as typeof fetch
  const host = mockHost({
    storage: { orgs: [ORG], ...storage },
    secrets: { 'pat:contoso': PAT },
    results: {
      'project.list': {
        projects: [
          { id: 'orca-web', name: 'Web', kind: 'git', hostId: null, path: dir },
          { id: 'orca-ops', name: 'Ops', kind: 'git', hostId: null, path: dir }
        ],
        truncated: false
      },
      'workspace.readContext': () => (desk.focused ? { branch: desk.focused.branch, displayName: desk.focused.name, terminals: [] } : null),
      'workspace.list': () => ({ workspaces: [web, ops], truncated: false })
    }
  })
  try {
    await withWorker(worker, { host }, async w => {
      await drain()
      await run({ w, host, ado, desk, dir, ops })
    })
  } finally {
    globalThis.fetch = realFetch
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function linksChanged(w: TestWorker): LinkState[] {
  return w.posts.filter(post => post.event === 'links.changed').map(post => post.payload as LinkState)
}

async function orgOf(w: TestWorker): Promise<Pick<OrgStatus, 'boards' | 'codeProjects'>> {
  const [{ boards, codeProjects }] = await w.request('orgs.list', {})
  return { boards, codeProjects }
}

function visible(host: ReturnType<typeof mockHost>): unknown {
  return (host.callsOf('statusBar.update').at(-1) as { visible?: boolean }).visible
}

test('an unlinked focused project is suggested the Azure DevOps project of its git remote', () =>
  withDesk({}, async ({ w, host, dir }) => {
    const unlinked: LinkState = {
      status: 'unlinked',
      project: { id: 'orca-web', name: 'Web', path: dir },
      suggestion: { org: 'contoso', projectName: 'Fabrikam Web', repo: 'web-app' }
    }
    assert.deepEqual(await w.request('links.state', {}), unlinked)
    assert.deepEqual(linksChanged(w), [unlinked], 'posted once, on activate')
    assert.deepEqual(await orgOf(w), { boards: null, codeProjects: [] })
    assert.equal(visible(host), false)
    assert.equal(w.refusals.length, 0)
  }))

test('links.set by project name takes its default team and points the org at it; links.remove undoes that', () =>
  withDesk({}, async ({ w, host }) => {
    const linked = await w.request('links.set', { orcaProjectId: 'orca-web', org: 'Contoso', projectName: 'fabrikam web' })
    const link = { org: 'contoso', ...BOARDS }
    assert.equal(linked.status, 'linked')
    assert.deepEqual(linked.status === 'linked' && linked.link, link)
    assert.deepEqual(linksChanged(w).at(-1), linked)
    assert.deepEqual(host.data().storage.links, { version: 1, byProject: { 'orca-web': link } })
    assert.deepEqual(await orgOf(w), { boards: BOARDS, codeProjects: [{ id: PROJECT, name: BOARDS.projectName }] })
    assert.equal(visible(host), true)

    const removed = await w.request('links.remove', { orcaProjectId: 'orca-web' })
    assert.equal(removed.status, 'unlinked')
    assert.deepEqual(linksChanged(w).at(-1), removed)
    assert.deepEqual(host.data().storage.links, { version: 1, byProject: {} })
    assert.deepEqual(await orgOf(w), { boards: null, codeProjects: [] })
    assert.equal(visible(host), false)
    assert.equal(w.refusals.length, 0)
  }))

test('requests for an unlinked project are refused, and only linked projects list their wikis', () =>
  withDesk({ links: storedLinks({ 'orca-web': { org: 'contoso', target: BOARDS } }) }, async ({ w, ado }) => {
    await assert.rejects(w.request('sprint.list', { org: 'contoso', projectId: OTHER, teamId: 'team-other' }), (error: unknown) => {
      assert.ok(error instanceof AdoError)
      assert.deepEqual([error.code, error.message], ['bad_request', NOT_LINKED])
      return true
    })
    await assert.rejects(w.request('reviews.openTab', { org: 'contoso', projectId: OTHER, repoId: 'repo-other', prId: 7, title: 'Elsewhere' }), (error: unknown) => {
      assert.ok(error instanceof AdoError)
      assert.equal(error.message, NOT_LINKED)
      return true
    })
    await assert.rejects(w.request('reviews.stats', { org: 'contoso', projectId: OTHER, repoId: 'repo-other', prId: 7 }), (error: unknown) => {
      assert.ok(error instanceof AdoError)
      assert.equal(error.message, NOT_LINKED)
      return true
    })
    for (const kind of ['reviews.context', 'reviews.commits'] as const) {
      await assert.rejects(w.request(kind, { org: 'contoso', projectId: OTHER, repoId: 'repo-other', prId: 7 }), (error: unknown) => {
        assert.ok(error instanceof AdoError)
        assert.equal(error.message, NOT_LINKED, kind)
        return true
      })
    }
    const [first] = ado.wikis
    first.projectId = OTHER
    const wikis = await w.request('wiki.list', { org: 'contoso' })
    assert.deepEqual(wikis.map(wiki => wiki.name), ['Fabrikam Web.wiki'])
    assert.ok(!wikis.some(wiki => wiki.projectId === OTHER))
  }))

test('a focus change posts the new link state and moves the org boards to the focused link', () =>
  withDesk({ links: storedLinks({ 'orca-web': { org: 'contoso', target: BOARDS }, 'orca-ops': { org: 'contoso', target: OPS } }) }, async ({ w, host, desk, ops }) => {
    assert.equal(linksChanged(w).at(-1)?.status, 'linked')
    assert.deepEqual(await orgOf(w), { boards: BOARDS, codeProjects: [{ id: PROJECT, name: BOARDS.projectName }] })
    assert.equal(visible(host), true)

    desk.focused = ops
    await w.emit('workspace.changed', { context: { branch: ops.branch, displayName: ops.name, terminals: [] } })
    await drain()
    const state = linksChanged(w).at(-1)
    assert.deepEqual(state?.status === 'linked' && state.link, { org: 'contoso', ...OPS })
    assert.deepEqual((await orgOf(w)).boards, OPS)

    desk.focused = null
    await w.emit('workspace.changed', { context: null })
    await drain()
    assert.deepEqual(linksChanged(w).at(-1), { status: 'noWorkspace' })
    assert.deepEqual((await orgOf(w)).boards, OPS, 'without a focused link the current target stays while it is linked')
    assert.equal(w.refusals.length, 0)
  }))

const WEB_LINK = { org: 'contoso', projectId: PROJECT, projectName: 'Fabrikam Web', teamId: TEAM, teamName: 'Web' }

function bareLinks(projects: { id: string; kind: 'git' | 'folder'; path: string; hostId: string | null }[], byProject: Record<string, typeof WEB_LINK>) {
  const clock = { now: 0 }
  const { data, store } = memoryStore({ links: { version: 1, byProject } })
  const links = createLinks({
    store,
    call: (async (method: string) => {
      if (method === 'project.list') return { projects: projects.map(project => ({ name: project.id, ...project })), truncated: false }
      if (method === 'workspace.readContext') return null
      throw new Error(`unexpected ${method}`)
    }) as HostCall,
    remoteSets: async () => ({ ado: [], other: null }),
    http: {} as AdoHttp,
    connections: { list: async () => [], update: async () => assert.fail('no org is connected') },
    post: () => {},
    log: message => assert.fail(message),
    now: () => clock.now
  })
  return { links, data, clock }
}

test("linkOf finds a link by ADO project id or name; foldersOf lists this computer's linked folder projects", async () => {
  const { links } = bareLinks(
    [
      { id: 'work', kind: 'folder', path: '/home/ada/work', hostId: 'local' },
      { id: 'web', kind: 'git', path: '/home/ada/web', hostId: null },
      { id: 'remote', kind: 'folder', path: '/srv/work', hostId: 'ssh:box' },
      { id: 'other', kind: 'folder', path: '/home/ada/other', hostId: null }
    ],
    { work: WEB_LINK, web: WEB_LINK, remote: WEB_LINK, other: { ...WEB_LINK, projectId: OTHER, projectName: 'Other' } }
  )
  assert.deepEqual(await links.linkOf('Contoso', 'fabrikam web'), WEB_LINK)
  assert.deepEqual(await links.linkOf('contoso', PROJECT.toUpperCase()), WEB_LINK)
  assert.equal(await links.linkOf('fabrikam', 'Fabrikam Web'), null)
  assert.deepEqual(await links.foldersOf(WEB_LINK), ['/home/ada/work'])
})

test('an expected folder that becomes an Orca repo is linked once, never over a link it has, and not after 10 minutes', async () => {
  const mine = { ...WEB_LINK, teamId: 'team-ops', teamName: 'Ops' }
  const projects: { id: string; kind: 'git' | 'folder'; path: string; hostId: string | null }[] = [
    { id: 'work', kind: 'folder', path: '/home/ada/work', hostId: null },
    { id: 'tools', kind: 'git', path: '/home/ada/work/tools', hostId: null }
  ]
  const { links, data, clock } = bareLinks(projects, { work: WEB_LINK, tools: mine })
  const stored = () => (data.links as { byProject: object }).byProject
  for (const folder of ['/home/ada/work/api', '/home/ada/work/tools', '/home/ada/work/old']) links.expectProject(folder, WEB_LINK)
  await links.state()
  assert.deepEqual(stored(), { work: WEB_LINK, tools: mine })

  projects.push({ id: 'api', kind: 'git', path: '/home/ada/work/API', hostId: null })
  clock.now = ADOPT_MS
  await links.state()
  assert.deepEqual(stored(), { work: WEB_LINK, tools: mine, api: WEB_LINK })

  projects.push({ id: 'old', kind: 'git', path: '/home/ada/work/old', hostId: null })
  clock.now = ADOPT_MS + 1
  await links.state()
  assert.equal('old' in stored(), false, 'expired')
})
