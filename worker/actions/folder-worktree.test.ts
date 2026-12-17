import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { NO_GIT_WORKTREE, worktreeInCheckout, worktreeNotMade } from '../messages'
import { runCommand } from '../sys/run'
import { ensureWorktree, type GitRun } from './folder-worktree'

const git: GitRun = (folder, args) => runCommand('git', ['-C', folder, ...args], { timeoutMs: 30_000 })

function sh(folder: string, ...args: string[]): string {
  return execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim()
}

test('a worktree is made in the project folder from the remote branch, reused, and falls back to a numbered folder', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ado-worktree-')))
  try {
    const origin = path.join(dir, 'origin.git')
    const clone = path.join(dir, 'web')
    const parent = path.join(dir, 'project')
    await fs.mkdir(parent)
    execFileSync('git', ['init', '--bare', '-b', 'main', origin])
    execFileSync('git', ['clone', '-q', origin, clone])
    for (const [key, value] of [['user.email', 'a@b.c'], ['user.name', 'A'], ['commit.gpgsign', 'false']]) sh(clone, 'config', key, value)
    sh(clone, 'commit', '-q', '--allow-empty', '-m', 'one')
    sh(clone, 'push', '-q', 'origin', 'main')
    sh(clone, 'push', '-q', 'origin', 'main:feature/7-search')
    const deps = { git, fs }

    const source = await ensureWorktree(deps, { clone, parent, repo: 'web', name: 'feature/7-search', baseBranch: 'origin/feature/7-search' })
    assert.deepEqual(source, { path: path.join(parent, 'web-worktrees', 'feature-7-search'), made: true })
    assert.ok(!('status' in source))
    assert.equal(sh(source.path, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feature/7-search', 'the source branch tracks its remote')
    assert.deepEqual(await ensureWorktree(deps, { clone, parent, repo: 'web', name: 'feature/7-search', baseBranch: 'origin/feature/7-search' }), { path: source.path, made: false })

    await fs.mkdir(path.join(parent, 'web-worktrees', 'fix-ci-1'))
    const fix = await ensureWorktree(deps, { clone, parent, repo: 'web', name: 'fix/ci-1', baseBranch: 'origin/main' })
    assert.deepEqual(fix, { path: path.join(parent, 'web-worktrees', 'fix-ci-1-2'), made: true }, 'a taken folder gets a number')
    assert.ok(!('status' in fix))
    assert.equal(sh(fix.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'fix/ci-1')
    assert.throws(() => sh(fix.path, 'rev-parse', '--abbrev-ref', '@{upstream}'), /no upstream/)

    await fs.rm(fix.path, { recursive: true })
    const again = await ensureWorktree(deps, { clone, parent, repo: 'web', name: 'fix/ci-1', baseBranch: 'origin/main' })
    assert.deepEqual(again, { path: path.join(parent, 'web-worktrees', 'fix-ci-1-2'), made: true }, 'a removed worktree is pruned and its local branch checked out again')

    const elsewhere = path.join(dir, 'elsewhere', 'hotfix')
    sh(clone, 'worktree', 'add', '-q', '-b', 'hotfix/9', elsewhere, 'origin/main')
    const kept = await ensureWorktree(deps, { clone, parent, repo: 'web', name: 'hotfix/9', baseBranch: 'origin/main', keep: [elsewhere] })
    assert.deepEqual(kept, { path: elsewhere, made: false }, 'a worktree open in Orca stays where it is')
    const moved = await ensureWorktree(deps, { clone, parent, repo: 'web', name: 'hotfix/9', baseBranch: 'origin/main' })
    assert.deepEqual(moved, { path: path.join(parent, 'web-worktrees', 'hotfix-9'), made: false, movedFrom: elsewhere }, 'one outside the project folder is moved into it')
    assert.equal(sh(path.join(parent, 'web-worktrees', 'hotfix-9'), 'rev-parse', '--abbrev-ref', 'HEAD'), 'hotfix/9')

    const inside = path.join(clone, 'sub')
    await fs.mkdir(inside)
    assert.deepEqual(await ensureWorktree(deps, { clone, parent: inside, repo: 'web', name: 'fix/ci-2', baseBranch: 'origin/main' }), {
      status: 'refused',
      message: worktreeNotMade('fix/ci-2', worktreeInCheckout(inside, clone)),
      tone: 'warning'
    })

    assert.deepEqual(await ensureWorktree({ git: null, fs }, { clone, parent, repo: 'web', name: 'x', baseBranch: 'origin/main' }), { status: 'refused', message: NO_GIT_WORKTREE, tone: 'danger' })
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
