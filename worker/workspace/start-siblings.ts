import { MAX_SIBLING_REPOS, type StartRefused } from '../../src/shared/work'
import { checkoutFolderNotYours, checkoutUnsafe, LINK_NOT_SAVED, NO_GIT, NO_TERMINAL_HOME, START_FILES_NOT_REMOVED, TERMINAL_REFUSED } from '../messages'
import { shownPath, type FolderDeps } from './clone'
import { PATH_CONTROL, siblingCommand } from './command'
import { isLocalWorkspace, listWorkspaces, type HostCall, type WorkspaceEntry } from './focused'
import { projectIdOf, refusedBy, refusedCode, refuse } from './launch'
import type { ItemRef, LinkStore } from './links'
import { PENDING_MS } from './pending'
import type { LocalRepo } from './repo-candidates'
import { runIn } from './repo-for-item'
import { unsupportedShell, type ShellHost } from './shell'
import { siblingsOf, type Adding, type Sibling, type SiblingDeps } from './siblings'
import { START_FILE_MS, type StartFiles } from './start-files'

export interface SiblingStartDeps extends SiblingDeps {
  call: HostCall
  links: Pick<LinkStore, 'siblings' | 'link'>
  creating: { hold(name: string): () => void }
  folders: FolderDeps
  files: StartFiles
  shell: ShellHost
  hasGit: boolean
  home: string
  later: (ms: number, run: () => void) => void
}

/** A repository found only on disk, at a checkout folder Orca can add. */
export interface DiskRepo { repo: string; key: string; folder: string }

/** The other repositories of a start: those already holding the item's work, those in Orca and those only on disk. */
export interface Extras { reused: Sibling[]; inOrca: LocalRepo[]; disk: DiskRepo[]; keys: string[] }

export const NO_EXTRAS: Extras = { reused: [], inOrca: [], disk: [], keys: [] }

export function hasExtras(extras: Extras): boolean {
  return extras.reused.length + extras.inOrca.length + extras.disk.length > 0
}

/** `gone`: a picked repository is no longer listed, or its checkout went away. */
export async function extrasOf(
  deps: SiblingStartDeps,
  { listed, local, ref, primary }: { listed: WorkspaceEntry[]; local: LocalRepo[]; ref: ItemRef; primary: string },
  keys: readonly string[] | undefined
): Promise<Extras | 'gone' | StartRefused> {
  const wanted = [...new Set(keys ?? [])].filter(key => key !== primary).slice(0, MAX_SIBLING_REPOS)
  if (wanted.length === 0) return NO_EXTRAS
  const repos = wanted.map(key => local.find(repo => repo.key === key))
  if (repos.some(repo => repo === undefined)) return 'gone'
  const existing = await siblingsOf(deps, listed, ref)
  const reused = existing.filter(sibling => wanted.includes(sibling.key))
  const rest = (repos as LocalRepo[]).filter(repo => !reused.some(sibling => sibling.key === repo.key))
  const disk: DiskRepo[] = []
  for (const repo of rest.filter(each => each.workspaces.length === 0)) {
    const folder = await checkoutFolder(deps, repo)
    if (typeof folder !== 'string') return folder
    disk.push({ repo: repo.name, key: repo.key, folder })
  }
  if (disk.length > 0) {
    const unsupported = unsupportedShell(deps.shell)
    if (unsupported) return refuse(unsupported, 'warning')
    if (!deps.hasGit) return refuse(NO_GIT, 'danger')
    if (!listed.some(isLocalWorkspace)) return refuse(NO_TERMINAL_HOME, 'warning')
  }
  return { reused, inOrca: rest.filter(repo => repo.workspaces.length > 0), disk, keys: wanted }
}

/** The repository's main checkout, checked so a typed `orca repo add` can't be turned against the person. */
export async function checkoutFolder(deps: Pick<SiblingStartDeps, 'folders' | 'home'>, repo: LocalRepo): Promise<string | 'gone' | StartRefused> {
  const checkout = [...repo.checkouts].sort((a, b) => Number(b.main) - Number(a.main) || a.path.length - b.path.length)[0]
  // `orca worktree create --repo path:` only finds the repo by the real path Orca saved.
  const folder = checkout ? await deps.folders.fs.realpath(checkout.path).catch(() => null) : null
  const stat = folder === null ? null : await deps.folders.fs.lstat(folder).catch(() => null)
  if (folder === null || !stat?.isDirectory() || (await deps.folders.topLevel(folder).catch(() => null)) !== folder) return 'gone'
  const shown = shownPath(folder, deps.home)
  if (stat.uid !== deps.folders.uid) return refuse(checkoutFolderNotYours(shown), 'warning')
  if (PATH_CONTROL.test(folder)) return refuse(checkoutUnsafe(shown), 'danger')
  return folder
}

/**
 * Creates the worktrees of the repositories already in Orca, on `branch` and in the background,
 * and returns every sibling with its folder. Siblings are linked as they come, so a retry reuses them.
 */
export async function createSiblings(deps: Pick<SiblingStartDeps, 'call' | 'links' | 'creating' | 'remoteSets' | 'log'>, { ref, branch, focusedId }: { ref: ItemRef; branch: string; focusedId: string | null }, extras: Extras): Promise<Sibling[] | StartRefused> {
  for (const repo of extras.inOrca) {
    const projectId = projectIdOf(repo, focusedId)
    if (!projectId) continue
    const release = deps.creating.hold(branch)
    let workspaceId: string
    try {
      ;({ workspaceId } = await deps.call('workspace.create', { projectId, name: branch, open: false }))
    } catch (error) {
      return refusedBy(error)
    } finally {
      release()
    }
    await deps.links.link(workspaceId, ref, { sibling: true }).catch(() => deps.log(LINK_NOT_SAVED))
  }
  if (extras.inOrca.length === 0) return extras.reused
  const keys = new Set([...extras.reused, ...extras.inOrca].map(repo => repo.key))
  return (await siblingsOf(deps, await listWorkspaces(deps.call), ref)).filter(sibling => keys.has(sibling.key))
}

/**
 * Types, in a terminal of its own, the command that adds each disk-only repository to Orca and
 * creates its worktree on `branch`; the create hook adopts each as a sibling by its branch.
 */
export async function typeSiblings(deps: SiblingStartDeps, { ref, branch, listed, focusedId }: { ref: ItemRef; branch: string; listed: WorkspaceEntry[]; focusedId: string | null }, disk: readonly DiskRepo[]): Promise<Adding[]> {
  const homes = listed.filter(isLocalWorkspace)
  if (disk.length === 0 || homes.length === 0) return []
  const home = runIn({ workspaces: homes }, focusedId)
  const adding: Adding[] = []
  for (const { repo, folder } of disk) {
    const built = siblingCommand({ fileId: deps.files.id(), folder, branch })
    if (!built) continue
    const names = Object.keys(built.files)
    const remove = () => deps.files.remove(names).catch(() => deps.log(START_FILES_NOT_REMOVED))
    try {
      await deps.files.write(built.files)
    } catch {
      void remove()
      continue
    }
    deps.later(START_FILE_MS, () => void remove())
    deps.later(PENDING_MS, deps.creating.hold(branch))
    try {
      await deps.call('terminal.create', { workspaceId: home.id, title: `ADO #${ref.itemId} · ${repo}`, command: built.command })
      adding.push({ repo, branch, folder })
    } catch (error) {
      if (!refusedCode(error)) throw error
      deps.log(TERMINAL_REFUSED)
    }
  }
  return adding
}

export function siblingDirs(siblings: readonly Sibling[]): string[] {
  return siblings.map(sibling => sibling.workspace.path)
}

export function siblingNames(siblings: readonly Sibling[], adding: readonly Adding[]): { siblings?: string[]; adding?: string[] } {
  return {
    ...(siblings.length > 0 ? { siblings: siblings.map(sibling => sibling.repo) } : {}),
    ...(adding.length > 0 ? { adding: adding.map(each => each.repo) } : {})
  }
}
