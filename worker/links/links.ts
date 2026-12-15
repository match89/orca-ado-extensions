import type { Link, LinkedOrcaProject, LinkInput, LinkState, LinkSuggestion } from '../../src/shared/links'
import { messageOf } from '../../src/shared/messages'
import type { BoardsTarget, OrgStatus } from '../../src/shared/types'
import { listProjects, listTeams, projectDefaultTeam } from '../ado/core'
import { AdoError, type AdoHttp } from '../ado/http'
import type { Connections, StorePort } from '../connections'
import { badRequest, LINK_ORCA_PROJECT_GONE, LINK_PROJECT_GONE, LINK_TEAM_GONE, linkNotSignedIn } from '../messages'
import { focusedWorkspace, isLocalWorkspace, type HostCall } from '../workspace/focused'
import type { RemoteSets } from '../workspace/remotes'

const LINKS_KEY = 'links'
// Long enough for a fresh clone before `orca repo add` runs.
export const ADOPT_MS = 600_000

interface Stored {
  version: 1
  byProject: Record<string, Link>
}

interface HostProject {
  id: string
  name: string
  path: string
  kind?: 'git' | 'folder'
  hostId?: string | null
}

interface Expected { folder: string; link: Link; at: number }

export interface LinksDeps {
  store: StorePort
  call: HostCall
  remoteSets: RemoteSets
  http: AdoHttp
  connections: Pick<Connections, 'list' | 'update'>
  post: (state: LinkState) => void
  log: (message: string) => void
  now?: () => number
}

export interface Links {
  state(): Promise<LinkState>
  focusChanged(): void
  set(input: LinkInput): Promise<LinkState>
  remove(orcaProjectId: string): Promise<LinkState>
  all(): Promise<Link[]>
  isLinked(org: string, projectId: string): Promise<boolean>
  reconcile(orgs: readonly OrgStatus[]): Promise<void>
  // The link for an ADO project named by id or name.
  linkOf(org: string, project: string): Promise<Link | null>
  // This computer's folder projects linked to the link's ADO project.
  foldersOf(link: Link): Promise<string[]>
  // A start is about to add `folder` to Orca; link the project Orca makes there to `link`.
  expectProject(folder: string, link: Link): void
}

const sameOrg = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

const sameFolder = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

const isLocalHost = (hostId: string | null | undefined) => hostId == null || hostId === 'local'

const targetOf = (link: Link): BoardsTarget => ({ projectId: link.projectId, projectName: link.projectName, teamId: link.teamId, teamName: link.teamName })

export function createLinks(deps: LinksDeps): Links {
  let stored: Promise<Stored> | null = null
  let focused: string | null = null
  let lastPosted = ''
  let chain: Promise<unknown> = Promise.resolve()
  let expected: Expected[] = []
  const now = deps.now ?? Date.now

  function load(): Promise<Stored> {
    stored ??= deps.store.get<Stored>(LINKS_KEY).then(value => (value?.version === 1 ? value : { version: 1, byProject: {} }))
    return stored
  }

  async function save(next: Stored): Promise<void> {
    stored = Promise.resolve(next)
    await deps.store.set(LINKS_KEY, next)
  }

  function serial<T>(run: () => Promise<T>): Promise<T> {
    const next = chain.then(run, run)
    chain = next.catch(() => {})
    return next
  }

  async function hostProjects(): Promise<HostProject[]> {
    const { projects }: { projects: HostProject[] } = await deps.call('project.list')
    return projects
  }

  async function focusedProject(): Promise<{ project: LinkedOrcaProject; folder: string | null } | null> {
    const entry = await focusedWorkspace(deps.call)
    if (!entry?.projectId) return null
    const found = (await hostProjects()).find(project => project.id === entry.projectId)
    if (!found) return null
    return { project: { id: found.id, name: found.name, path: found.path }, folder: isLocalWorkspace(entry) ? entry.path : null }
  }

  async function suggestionOf(folder: string | null): Promise<LinkSuggestion | null> {
    if (!folder) return null
    try {
      const { ado } = await deps.remoteSets(folder)
      const remote = ado.find(each => each.remote === 'origin') ?? ado[0]
      return remote ? { org: remote.org, projectName: remote.project, repo: remote.repo } : null
    } catch (error) {
      deps.log(`Couldn't read the remotes of ${folder}: ${messageOf(error)}`)
      return null
    }
  }

  function adoptExpected(): Promise<void> {
    return serial(async () => {
      expected = expected.filter(entry => now() - entry.at <= ADOPT_MS)
      if (expected.length === 0) return
      const projects = await hostProjects()
      const { byProject } = await load()
      const added: Record<string, Link> = {}
      expected = expected.filter(entry => {
        const project = projects.find(each => each.kind === 'git' && isLocalHost(each.hostId) && sameFolder(each.path, entry.folder))
        if (!project) return true
        if (!byProject[project.id]) added[project.id] = entry.link
        return false
      })
      if (Object.keys(added).length > 0) await save({ version: 1, byProject: { ...byProject, ...added } })
    })
  }

  async function compute(): Promise<LinkState> {
    await adoptExpected().catch(error => deps.log(`Couldn't link a new Orca project: ${messageOf(error)}`))
    const current = await focusedProject()
    focused = current?.project.id ?? null
    if (!current) return { status: 'noWorkspace' }
    const link = (await load()).byProject[current.project.id]
    if (link) return { status: 'linked', project: current.project, link }
    return { status: 'unlinked', project: current.project, suggestion: await suggestionOf(current.folder) }
  }

  function publish(state: LinkState): void {
    const text = JSON.stringify(state)
    if (text === lastPosted) return
    lastPosted = text
    deps.post(state)
  }

  async function refresh(): Promise<LinkState> {
    const state = await compute()
    publish(state)
    await reconcileWith(await deps.connections.list())
    return state
  }

  // The focused link's team, else the org's current target while it's still linked, else the first linked one.
  function boardsFor(org: string, links: Record<string, Link>, current: BoardsTarget | null): BoardsTarget | null {
    const inOrg = Object.entries(links)
      .filter(([, link]) => sameOrg(link.org, org))
      .sort(([a], [b]) => a.localeCompare(b))
    const chosen =
      inOrg.find(([id]) => id === focused) ??
      (current ? inOrg.find(([, link]) => link.projectId === current.projectId && link.teamId === current.teamId) : undefined) ??
      inOrg[0]
    return chosen ? targetOf(chosen[1]) : null
  }

  function codeProjectsFor(org: string, links: Record<string, Link>): { id: string; name: string }[] {
    const byId = new Map<string, string>()
    for (const link of Object.values(links)) if (sameOrg(link.org, org)) byId.set(link.projectId, link.projectName)
    return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }

  // The services read each org's boards and code projects, so deriving them from the links keeps
  // loading, polling and notifications to linked projects only.
  function reconcileWith(orgs: readonly OrgStatus[]): Promise<void> {
    return serial(async () => {
      const { byProject } = await load()
      for (const status of orgs) {
        const boards = boardsFor(status.org, byProject, status.boards)
        const codeProjects = codeProjectsFor(status.org, byProject)
        const patch: Parameters<Connections['update']>[1] = {}
        if (JSON.stringify(boards) !== JSON.stringify(status.boards)) patch.boards = boards
        if (JSON.stringify(codeProjects) !== JSON.stringify(status.codeProjects)) patch.codeProjects = codeProjects
        if (Object.keys(patch).length > 0) await deps.connections.update(status.org, patch)
      }
    })
  }

  async function resolve(input: LinkInput): Promise<Link> {
    const status = (await deps.connections.list()).find(each => sameOrg(each.org, input.org))
    if (status?.state !== 'connected') throw badRequest(linkNotSignedIn(input.org))
    const org = status.org
    try {
      const projects = await listProjects(deps.http, org)
      const wanted = input.projectName?.toLowerCase()
      const project = projects.find(each => (input.projectId ? each.id === input.projectId : each.name.toLowerCase() === wanted))
      if (!project) throw badRequest(LINK_PROJECT_GONE)
      const team = input.teamId
        ? (await listTeams(deps.http, org, project.id)).find(each => each.id === input.teamId)
        : await projectDefaultTeam(deps.http, org, project.id)
      if (!team) throw badRequest(LINK_TEAM_GONE)
      return { org, projectId: project.id, projectName: project.name, teamId: team.id, teamName: team.name }
    } catch (error) {
      // A project deleted between listing it and reading its teams answers 404.
      if (error instanceof AdoError && error.code === 'not_found') throw badRequest(LINK_PROJECT_GONE)
      throw error
    }
  }

  return {
    state: () => refresh(),

    focusChanged() {
      void refresh().catch(error => deps.log(`Couldn't follow the focused workspace: ${messageOf(error)}`))
    },

    async set(input) {
      if (!(await hostProjects()).some(project => project.id === input.orcaProjectId)) throw badRequest(LINK_ORCA_PROJECT_GONE)
      const link = await resolve(input)
      const { byProject } = await load()
      await save({ version: 1, byProject: { ...byProject, [input.orcaProjectId]: link } })
      return refresh()
    },

    async remove(orcaProjectId) {
      const { [orcaProjectId]: _removed, ...rest } = (await load()).byProject
      await save({ version: 1, byProject: rest })
      return refresh()
    },

    async all() {
      return Object.values((await load()).byProject)
    },

    async isLinked(org, projectId) {
      return Object.values((await load()).byProject).some(link => sameOrg(link.org, org) && link.projectId === projectId)
    },

    reconcile: orgs => reconcileWith(orgs),

    async linkOf(org, project) {
      const wanted = project.toLowerCase()
      return Object.values((await load()).byProject).find(link => sameOrg(link.org, org) && (link.projectId.toLowerCase() === wanted || link.projectName.toLowerCase() === wanted)) ?? null
    },

    async foldersOf(link) {
      const { byProject } = await load()
      const ids = new Set(Object.entries(byProject).filter(([, each]) => sameOrg(each.org, link.org) && each.projectId === link.projectId).map(([id]) => id))
      return (await hostProjects()).filter(project => ids.has(project.id) && project.kind === 'folder' && isLocalHost(project.hostId)).map(project => project.path)
    },

    expectProject(folder, link) {
      expected = [...expected.filter(entry => !sameFolder(entry.folder, folder)), { folder, link, at: now() }]
    }
  }
}
