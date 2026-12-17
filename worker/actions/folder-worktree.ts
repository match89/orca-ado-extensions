import path from 'node:path'
import type { StartRefused } from '../../src/shared/work'
import { NO_GIT_WORKTREE, worktreeNotMade } from '../messages'
import type { RunResult } from '../sys/run'
import { refuse } from '../workspace/launch'

/** Runs git in a folder, as `git -C <folder> <args>`. */
export type GitRun = (folder: string, args: string[]) => Promise<RunResult>

export interface WorktreeDeps {
  git: GitRun | null
  fs: Pick<typeof import('node:fs/promises'), 'lstat'>
}

export interface WorktreePlan {
  /** A checkout of the repository, the worktree is made from. */
  clone: string
  /** The folder a new worktree goes in, as `<repo>.<branch>`. */
  parent: string
  /** The repository's name, for the folder name. */
  repo: string
  /** The branch to work on. */
  name: string
  /** Where the branch starts when it's new, such as `origin/main`. */
  baseBranch: string
}

export interface Worktree {
  path: string
  /** False when a worktree on the branch was there already. */
  made: boolean
}

const MAX_SUFFIX = 20

/** The worktrees `git worktree list --porcelain` names, with their branch. */
export function worktreesOf(porcelain: string): { path: string; branch: string | null }[] {
  const found: { path: string; branch: string | null }[] = []
  for (const block of porcelain.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/)
    const at = lines.find(line => line.startsWith('worktree '))
    if (!at) continue
    const branch = lines.find(line => line.startsWith('branch '))
    found.push({ path: at.slice('worktree '.length), branch: branch ? branch.slice('branch '.length) : null })
  }
  return found
}

export function worktreeFolderName(repo: string, branch: string): string {
  return `${slugOf(repo, 'repo')}.${slugOf(branch, 'work')}`
}

function slugOf(text: string, fallback: string): string {
  return text.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || fallback
}

/**
 * A plain git worktree on `name` in `parent`, not added to Orca: the one already on that branch,
 * or a new one made from the local branch or, failing that, from `baseBranch`.
 */
export async function ensureWorktree(deps: WorktreeDeps, plan: WorktreePlan): Promise<Worktree | StartRefused> {
  const { git } = deps
  if (!git) return refuse(NO_GIT_WORKTREE, 'danger')
  const { clone, parent, repo, name, baseBranch } = plan
  if (name === '' || name.startsWith('-')) return refuse(worktreeNotMade(name, 'that is not a branch name'), 'danger')
  const exists = async (folder: string) => (await deps.fs.lstat(folder).catch(() => null)) !== null
  const listed = await git(clone, ['worktree', 'list', '--porcelain'])
  if (listed.code !== 0) return refuse(worktreeNotMade(name, firstLine(listed.stderr)), 'danger')
  const entries = worktreesOf(listed.stdout)
  const on = entries.find(entry => entry.branch === `refs/heads/${name}`)
  if (on && (await exists(on.path))) return { path: on.path, made: false }
  if (on) await git(clone, ['worktree', 'prune'])

  const first = path.join(parent, worktreeFolderName(repo, name))
  let target: string | null = null
  for (let suffix = 1; suffix <= MAX_SUFFIX && target === null; suffix += 1) {
    const candidate = suffix === 1 ? first : `${first}-${suffix}`
    if (!(await exists(candidate))) target = candidate
  }
  if (target === null) return refuse(worktreeNotMade(name, `${path.basename(first)} and the folders numbered after it are taken`), 'warning')

  const local = (await git(clone, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])).code === 0
  let added: RunResult
  if (local) added = await git(clone, ['worktree', 'add', target, name])
  else {
    const slash = baseBranch.indexOf('/')
    const remote = slash > 0 ? baseBranch.slice(0, slash) : null
    const branch = slash > 0 ? baseBranch.slice(slash + 1) : baseBranch
    // A failed fetch still lets the worktree start from what was fetched before.
    if (remote) await git(clone, ['fetch', remote, branch])
    added = await git(clone, ['worktree', 'add', branch === name ? '--track' : '--no-track', '-b', name, target, baseBranch])
  }
  if (added.code !== 0) return refuse(worktreeNotMade(name, firstLine(added.stderr)), 'danger')
  return { path: target, made: true }
}

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map(line => line.replace(/^fatal:\s*/, '').trim())
      .find(Boolean) ?? 'git failed'
  )
}
