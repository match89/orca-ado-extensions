import path from 'node:path'
import type { StartRefused } from '../../src/shared/work'
import { NO_GIT_WORKTREE, worktreeInCheckout, worktreeNotMade, worktreeNotMoved } from '../messages'
import type { RunResult } from '../sys/run'
import { refuse } from '../workspace/launch'

/** Runs git in a folder, as `git -C <folder> <args>`. */
export type GitRun = (folder: string, args: string[]) => Promise<RunResult>

export interface WorktreeDeps {
  git: GitRun | null
  fs: Pick<typeof import('node:fs/promises'), 'lstat' | 'mkdir'>
  log?: (message: string) => void
}

export interface WorktreePlan {
  /** A checkout of the repository, the worktree is made from. */
  clone: string
  /** The folder new worktrees go in, as `<repo>-worktrees/<branch>`; one on the branch elsewhere is moved here. */
  parent: string
  /** The repository's name, for the folder name. */
  repo: string
  /** The branch to work on. */
  name: string
  /** Where the branch starts when it's new, such as `origin/main`. */
  baseBranch: string
  /** Folders open in Orca, never moved. */
  keep?: string[]
}

export interface Worktree {
  path: string
  /** False when a worktree on the branch was there already. */
  made: boolean
  /** Where the worktree was before it was moved into the project folder. */
  movedFrom?: string
}

const MAX_SUFFIX = 20

/**
 * The prompt section that tells an agent its code is in another folder than the one it opens in:
 * a worktree the plugin made, or a `clone` already on the branch. `doing` says what to do there.
 */
export function worktreeSection(
  { repo, branch, path: folder, clone = false }: { repo: string; branch: string; path: string; clone?: boolean },
  doing = 'Read, change, build, commit and push there. Keep the context files of this action where they are.'
): string {
  const shown = (text: string) => text.replace(/[\u0000-\u001f\u007f`]/g, "'")
  return [
    '## Where to work',
    `The code is in a ${clone ? 'checkout' : 'git worktree'} of ${shown(repo)} at \`${shown(folder)}\`, on branch \`${shown(branch)}\`. It is not this folder.`,
    doing
  ].join('\n\n')
}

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

/** Where a branch's worktree goes in the project folder: `<repo>-worktrees/<branch>`. */
export function worktreeSubPath(repo: string, branch: string): string {
  return path.join(`${slugOf(repo, 'repo')}-worktrees`, slugOf(branch, 'work'))
}

function slugOf(text: string, fallback: string): string {
  return text.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || fallback
}

/**
 * A plain git worktree on `name` in `parent`, not added to Orca: the one already on that branch
 * (moved into `parent` when it is elsewhere and not open in Orca), or a new one made from the
 * local branch or, failing that, from `baseBranch`.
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
  const onPath = on && (await exists(on.path)) ? on.path : null
  if (on && !onPath) await git(clone, ['worktree', 'prune'])
  const keep = [clone, entries[0]?.path ?? clone, ...(plan.keep ?? [])]
  if (onPath && (isInside(parent, onPath) || keep.some(folder => samePath(folder, onPath)))) return { path: onPath, made: false }

  // A worktree in a checkout shows up there as new files, and the agent works in the wrong repository.
  const top = await git(parent, ['rev-parse', '--show-toplevel'])
  if (top.code === 0 && top.stdout.trim() !== '') {
    const checkout = top.stdout.trim()
    if (onPath) return { path: onPath, made: false }
    return refuse(worktreeNotMade(name, worktreeInCheckout(parent, checkout)), 'warning')
  }

  const first = path.join(parent, worktreeSubPath(repo, name))
  let target: string | null = null
  for (let suffix = 1; suffix <= MAX_SUFFIX && target === null; suffix += 1) {
    const candidate = suffix === 1 ? first : `${first}-${suffix}`
    if (!(await exists(candidate))) target = candidate
  }
  if (target === null) return refuse(worktreeNotMade(name, `${path.basename(first)} and the folders numbered after it are taken`), 'warning')
  await deps.fs.mkdir(path.dirname(target), { recursive: true }).catch(() => undefined)

  if (onPath) {
    const moved = await git(clone, ['worktree', 'move', onPath, target])
    if (moved.code === 0) return { path: target, made: false, movedFrom: onPath }
    deps.log?.(worktreeNotMoved(name, onPath, firstLine(moved.stderr)))
    return { path: onPath, made: false }
  }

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

const norm = (folder: string) => path.resolve(folder).normalize('NFC').toLowerCase()

function samePath(a: string, b: string): boolean {
  return norm(a) === norm(b)
}

function isInside(folder: string, inner: string): boolean {
  const relative = path.relative(norm(folder), norm(inner))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map(line => line.replace(/^fatal:\s*/, '').trim())
      .find(Boolean) ?? 'git failed'
  )
}
