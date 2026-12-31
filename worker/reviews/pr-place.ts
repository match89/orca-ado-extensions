import path from 'node:path'
import { worktreesOf, worktreeSection, type GitRun, type WorktreeDeps } from '../actions/folder-worktree'
import { linkedClone, tabHome, type LinkedDeps } from '../actions/linked-clone'
import { shownPath } from '../workspace/clone'
import type { WorkspaceEntry } from '../workspace/focused'
import type { AdoRepo } from '../workspace/remotes'
import type { DiskCheckout } from '../workspace/repo-candidates'

/** What finding a pull request's code on disk needs, besides Orca's workspaces. */
export interface PlaceDeps extends Pick<LinkedDeps, 'call' | 'log' | 'remoteSets' | 'projects' | 'folders' | 'home' | 'git'> {
  fs: WorktreeDeps['fs']
}

/**
 * Where a pull request's code is: the Orca workspace terminals and agents open in, and `root`, the
 * checkout on its source branch. `root` is the workspace's own folder unless the code is a clone or a
 * worktree inside it, or next to it.
 */
export interface PrPlace { workspace: WorkspaceEntry; root: string }

/** A place on the pull request's source branch `branch`, of its repository `repo`. */
export interface BranchPlace extends PrPlace { repo: string; branch: string }

/** The section that tells an agent opened in the place's workspace where the code is, when it isn't that folder. */
export function placeSection(place: BranchPlace, doing: string): string {
  return samePath(place.root, place.workspace.path) ? '' : worktreeSection({ repo: place.repo, branch: place.branch, path: place.root, clone: true }, doing)
}

/** The checkout folder an agent works in besides its workspace, for `--add-dir`. */
export function placeDirs(place: PrPlace): string[] {
  return samePath(place.root, place.workspace.path) ? [] : [place.root]
}

/** The workspace's name, or the checkout's folder when the code is in one inside it. */
export function placeName(place: PrPlace, home: string): string {
  return samePath(place.root, place.workspace.path) ? place.workspace.name : shownPath(place.root, home)
}

/**
 * A checkout already on `branch` that isn't an Orca workspace: a clone of the repository in a folder
 * project linked to its Azure DevOps project, or a worktree of one wherever it is (used in place, so
 * Check out, Run and its view agree), else a worktree of `home`, the repository's folder workspace.
 * It opens in the linked folder holding it, else in `home`.
 */
export async function checkoutOnBranch(deps: PlaceDeps, target: AdoRepo, branch: string, home: WorkspaceEntry | null): Promise<PrPlace | null> {
  const { git } = deps
  if (!git) return null
  const roots: string[] = []
  const clone = await linkedClone(deps, target)
  if (clone) roots.push(...(await onBranchIn(git, clone.repo.checkouts, branch)))
  if (home && home.kind !== 'worktree') roots.push(...(await onBranchIn(git, [{ path: home.path, main: true }], branch)))
  for (const root of roots) {
    if (!(await deps.fs.lstat(root).catch(() => null))?.isDirectory()) continue
    const workspace = await tabHome(deps, { org: target.org, project: target.project, checkout: root }, home)
    if (workspace) return { workspace, root }
  }
  return null
}

/**
 * The checkouts on `branch`: those listed first, then their repositories' other worktrees. Any checkout
 * can list its repository's worktrees, a bare repository's included, so each repository is asked once.
 */
async function onBranchIn(git: GitRun, checkouts: readonly DiskCheckout[], branch: string): Promise<string[]> {
  const found: string[] = []
  const add = (folder: string) => {
    if (!found.some(known => samePath(known, folder))) found.push(folder)
  }
  const heads = await Promise.all(checkouts.map(checkout => git(checkout.path, ['branch', '--show-current'])))
  heads.forEach((head, at) => {
    if (head.code === 0 && head.stdout.trim() === branch) add(checkouts[at].path)
  })
  const covered: string[] = []
  for (const checkout of [...checkouts].sort((a, b) => Number(b.main) - Number(a.main))) {
    if (covered.some(known => samePath(known, checkout.path))) continue
    const listed = await git(checkout.path, ['worktree', 'list', '--porcelain'])
    if (listed.code !== 0) continue
    for (const entry of worktreesOf(listed.stdout)) {
      covered.push(entry.path)
      if (entry.branch === `refs/heads/${branch}`) add(entry.path)
    }
  }
  return found
}

export function samePath(a: string, b: string): boolean {
  return path.resolve(a).normalize('NFC').toLowerCase() === path.resolve(b).normalize('NFC').toLowerCase()
}
