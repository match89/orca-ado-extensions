import path from 'node:path'
import type { Link } from '../../src/shared/links'
import type { StartRefused } from '../../src/shared/work'
import type { Links } from '../links/links'
import { CHECKOUT_GONE, noRepoWorkspace, noTabHome } from '../messages'
import type { FolderDeps } from '../workspace/clone'
import { checkoutsIn } from '../workspace/folder-checkouts'
import { isLocalWorkspace, listWorkspaces, type HostCall, type WorkspaceEntry } from '../workspace/focused'
import { refuse } from '../workspace/launch'
import { sameRepo, type AdoRepo, type RemoteSets } from '../workspace/remotes'
import { localRepos, type LocalRepo } from '../workspace/repo-candidates'
import type { RepoWorkspace } from '../workspace/repo-workspaces'
import { checkoutFolder } from '../workspace/start-siblings'
import { PROJECT_ACTIONS_FOLDER } from './catalog'
import type { GitRun } from './folder-worktree'

/** What the actions need to use the Orca project linked to an Azure DevOps project, and the clones in its folder. */
export interface LinkedDeps {
  call: HostCall
  remoteSets: RemoteSets
  log: (message: string) => void
  projects: Pick<Links, 'linkOf' | 'foldersOf'>
  folders: FolderDeps
  home: string
  /** Runs git, for the worktrees agents work in; null when git wasn't found. */
  git: GitRun | null
}

/**
 * Where a plain git worktree of the repository goes: made from `clone`, in `parent`, with the agent's tab
 * in `host`; `remote` is the clone's remote of the repository.
 */
export interface FolderSpot { host: WorkspaceEntry; clone: string; parent: string; repo: string; remote: string }

/** A repository that is only a clone in a linked project folder, not in Orca yet. */
export interface LinkedClone { repo: LocalRepo; link: Link; remote: string }

interface HostProject { id: string; path: string; hostId?: string | null }

const sameFolder = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

async function hasActions(deps: Pick<LinkedDeps, 'folders'>, folder: string): Promise<boolean> {
  const stat = await deps.folders.fs.lstat(path.join(folder, ...PROJECT_ACTIONS_FOLDER.split('/'))).catch(() => null)
  return stat?.isDirectory() ?? false
}

async function projectAt(deps: Pick<LinkedDeps, 'call'>, folder: string): Promise<string | null> {
  const { projects }: { projects: HostProject[] } = await deps.call('project.list')
  return projects.find(project => (project.hostId == null || project.hostId === 'local') && sameFolder(project.path, folder))?.id ?? null
}

/**
 * Where an object's action files are read from: the project of its repository's workspace when it
 * has action files, otherwise the folder project linked to its Azure DevOps project that has them.
 */
export async function actionsHome(
  deps: Pick<LinkedDeps, 'call' | 'projects' | 'folders'>,
  place: { projectId: string | null; projectPath: string | null },
  org: string,
  adoProject: string | null
): Promise<{ projectId: string | null; projectPath: string | null }> {
  if (place.projectPath !== null && (await hasActions(deps, place.projectPath))) return place
  const link = adoProject ? await deps.projects.linkOf(org, adoProject) : null
  if (!link) return place
  for (const folder of await deps.projects.foldersOf(link)) {
    if (!(await hasActions(deps, folder))) continue
    const projectId = await projectAt(deps, folder)
    if (projectId) return { projectId, projectPath: folder }
  }
  return place
}

/** The clone of `repo` in a folder linked to its Azure DevOps project, for a repository Orca doesn't have. */
export async function linkedClone(deps: LinkedDeps, repo: AdoRepo): Promise<LinkedClone | null> {
  const link = await deps.projects.linkOf(repo.org, repo.project)
  if (!link) return null
  const disk = await checkoutsIn(deps.folders, await deps.projects.foldersOf(link))
  if (disk.length === 0) return null
  for (const found of await localRepos(deps, [], disk)) {
    const remote = found.ado.find(each => sameRepo(each, repo))
    if (remote) return { repo: found, link, remote: remote.remote }
  }
  return null
}

/** The checkout folder of a linked clone, checked to be a git checkout that belongs to you. */
export async function cloneFolder(deps: Pick<LinkedDeps, 'folders' | 'home'>, clone: LinkedClone): Promise<string | StartRefused> {
  const folder = await checkoutFolder(deps, clone.repo)
  return folder === 'gone' ? refuse(CHECKOUT_GONE, 'warning') : folder
}

/**
 * The Orca workspace an agent's tab opens in for work on a repository checked out at `checkout`:
 * the linked project folder holding it, else `fallback` (the repository's own workspace), else
 * any linked project folder that is open in Orca.
 */
export async function tabHome(
  deps: Pick<LinkedDeps, 'call' | 'projects'>,
  target: { org: string; project: string; checkout: string },
  fallback: WorkspaceEntry | null
): Promise<WorkspaceEntry | null> {
  const link = await deps.projects.linkOf(target.org, target.project)
  const folders = link ? await deps.projects.foldersOf(link) : []
  if (folders.length === 0) return fallback
  const listed = (await listWorkspaces(deps.call)).filter(isLocalWorkspace)
  const open = folders.flatMap(folder => listed.filter(entry => sameFolder(entry.path, folder)))
  const holding = open.find(entry => isInside(entry.path, target.checkout))
  return holding ?? fallback ?? open[0] ?? null
}

function isInside(folder: string, inner: string): boolean {
  const relative = path.relative(folder.normalize('NFC').toLowerCase(), inner.normalize('NFC').toLowerCase())
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/** The checkout a worktree is made from, and the Orca workspace the agent's tab opens in. */
export async function folderSpot(
  deps: Pick<LinkedDeps, 'call' | 'projects' | 'folders' | 'home'>,
  target: { org: string; project: string; repo: string },
  home: RepoWorkspace | null,
  clone: LinkedClone | null
): Promise<FolderSpot | StartRefused> {
  const checkout = home ? { path: home.workspace.path, remote: home.remote.remote } : clone ? { path: await cloneFolder(deps, clone), remote: clone.remote } : null
  if (!checkout) return refuse(noRepoWorkspace(target.repo), 'warning')
  if (typeof checkout.path !== 'string') return checkout.path
  const host = await tabHome(deps, { org: target.org, project: target.project, checkout: checkout.path }, home?.workspace ?? null)
  if (!host) return refuse(noTabHome(target.repo), 'warning')
  // Inside a project folder, so Orca's explorer shows it; never inside another checkout.
  const parent = host.kind === 'folder' ? host.path : path.dirname(checkout.path)
  return { host, clone: checkout.path, parent, repo: target.repo, remote: checkout.remote }
}
