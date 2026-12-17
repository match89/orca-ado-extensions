import path from 'node:path'
import type { Link } from '../../src/shared/links'
import type { StartRefused } from '../../src/shared/work'
import type { Links } from '../links/links'
import { ADD_NEEDS_HOME, CHECKOUT_GONE, COMMAND_TOO_LONG, NO_GIT, repoNotAdded, START_FILES_NOT_REMOVED, TERMINAL_REFUSED } from '../messages'
import { shownPath, type FolderDeps } from '../workspace/clone'
import { repoAddCommand } from '../workspace/command'
import { checkoutsIn } from '../workspace/folder-checkouts'
import { focusedWorkspace, isLocalWorkspace, listWorkspaces, type HostCall } from '../workspace/focused'
import { refuse, refusedCode } from '../workspace/launch'
import { sameRepo, type AdoRepo, type RemoteSets } from '../workspace/remotes'
import { localRepos, type LocalRepo } from '../workspace/repo-candidates'
import { runIn } from '../workspace/repo-for-item'
import { unsupportedShell, type ShellHost } from '../workspace/shell'
import { checkoutFolder } from '../workspace/start-siblings'
import { START_FILE_MS, type StartFiles } from '../workspace/start-files'
import { PROJECT_ACTIONS_FOLDER } from './catalog'

export const ADD_WAIT_MS = 45_000
export const ADD_POLL_MS = 1_000

/** What the actions need to use the Orca project linked to an Azure DevOps project, and the clones in its folder. */
export interface LinkedDeps {
  call: HostCall
  remoteSets: RemoteSets
  log: (message: string) => void
  projects: Pick<Links, 'linkOf' | 'foldersOf' | 'expectProject'>
  folders: FolderDeps
  files: StartFiles
  shell: ShellHost
  hasGit: boolean
  home: string
  later: (ms: number, run: () => void) => void
}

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

/** Runs `orca repo add` for the clone in a terminal and waits for Orca's project there. */
export async function addToOrca(deps: LinkedDeps, clone: LinkedClone): Promise<string | StartRefused> {
  const unsupported = unsupportedShell(deps.shell)
  if (unsupported) return refuse(unsupported, 'warning')
  if (!deps.hasGit) return refuse(NO_GIT, 'danger')
  const folder = await checkoutFolder(deps, clone.repo)
  if (folder === 'gone') return refuse(CHECKOUT_GONE, 'warning')
  if (typeof folder !== 'string') return folder
  const already = await projectAt(deps, folder)
  if (already) return already
  const listed = await listWorkspaces(deps.call)
  const homes = listed.filter(isLocalWorkspace)
  if (homes.length === 0) return refuse(ADD_NEEDS_HOME, 'warning')
  const home = runIn({ workspaces: homes }, (await focusedWorkspace(deps.call, listed))?.id ?? null)
  const built = repoAddCommand({ fileId: deps.files.id(), folder })
  if (!built) return refuse(COMMAND_TOO_LONG, 'danger')
  const remove = () => deps.files.remove(Object.keys(built.files)).catch(() => deps.log(START_FILES_NOT_REMOVED))
  await deps.files.write(built.files)
  deps.later(START_FILE_MS, () => void remove())
  deps.projects.expectProject(folder, clone.link)
  try {
    await deps.call('terminal.create', { workspaceId: home.id, title: `ADO · add ${clone.repo.name}`, command: built.command })
  } catch (error) {
    void remove()
    if (!refusedCode(error)) throw error
    return refuse(TERMINAL_REFUSED, 'danger')
  }
  for (let waited = 0; waited < ADD_WAIT_MS; waited += ADD_POLL_MS) {
    await new Promise<void>(resolve => deps.later(ADD_POLL_MS, resolve))
    const added = await projectAt(deps, folder)
    if (added) return added
  }
  return refuse(repoNotAdded(shownPath(folder, deps.home)), 'warning')
}
