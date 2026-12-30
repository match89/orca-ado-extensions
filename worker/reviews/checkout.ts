import type { PrSummary } from '../../src/shared/prs'
import type { CheckoutResult, ReviewKey } from '../../src/shared/reviews'
import { branchName } from '../ado/pr-links'
import { toPrSummary, type RawPullRequest } from '../ado/pullrequests'
import {
  ARM_ANY_PROJECT,
  armedCheckout,
  CHECKOUT_FORK,
  CHECKOUT_NEEDS_GIT_PROJECT,
  noRepoWorkspace,
  openedCheckout,
  REVIEW_PR_CLOSED
} from '../messages'
import type { Arm, ArmedBranch } from '../workspace/arm'
import { focusedWorkspace, isLocalWorkspace, listWorkspaces, type HostCall, type WorkspaceEntry } from '../workspace/focused'
import type { AdoRemote } from '../workspace/remotes'
import { workspacesOfRepo } from '../workspace/repo-workspaces'

export interface CheckoutDeps {
  call: HostCall
  remotes: (workspacePath: string) => Promise<AdoRemote[]>
  arm: Pick<Arm, 'arm'>
  pullRequest: (key: ReviewKey) => Promise<RawPullRequest>
  log: (message: string) => void
}

export async function checkoutPr(deps: CheckoutDeps, key: ReviewKey): Promise<CheckoutResult> {
  return (await checkoutPrAt(deps, key)).result
}

/** Checks the pull request out as `checkoutPr` does, and names the workspace it opened. */
export async function checkoutPrAt(deps: CheckoutDeps, key: ReviewKey): Promise<{ result: CheckoutResult; workspace?: WorkspaceEntry; armed?: ArmedBranch }> {
  const raw = await deps.pullRequest(key)
  const pr = toPrSummary(raw, key.org)
  if (pr.status !== 'active') return { result: refused(REVIEW_PR_CLOSED) }
  if (raw.forkSource) return { result: refused(CHECKOUT_FORK) }

  const { found, focused } = await rankedWorkspaces(deps, key, pr)
  const [first] = found
  if (!first) return { result: refused(noRepoWorkspace(pr.repoName)) }

  const { workspace, remote } = first
  if (onBranch(workspace, pr.source)) {
    await deps.call('workspace.open', { workspaceId: workspace.id })
    return { result: { status: 'opened', message: openedCheckout(workspace.name, pr.source) }, workspace }
  }
  if (workspace.kind !== 'worktree') return { result: refused(CHECKOUT_NEEDS_GIT_PROJECT) }
  if (workspace.id !== focused?.id) await deps.call('workspace.open', { workspaceId: workspace.id })
  const base = `${remote.remote}/${pr.source}`
  const armed: ArmedBranch = { org: key.org, branch: pr.source, base, prId: pr.prId }
  const armedUntil = deps.arm.arm(armed)
  const message = `${armedCheckout({ repo: pr.repoName, branch: pr.source, base, prId: pr.prId, target: pr.target })} ${ARM_ANY_PROJECT}`
  return { result: { status: 'armed', message, armedUntil }, armed }
}

/** The local workspace already on the pull request's source branch, ranked as Check out ranks them, or null. */
export async function branchWorkspace(deps: Omit<CheckoutDeps, 'arm'>, key: ReviewKey): Promise<WorkspaceEntry | null> {
  const pr = toPrSummary(await deps.pullRequest(key), key.org)
  const { found } = await rankedWorkspaces(deps, key, pr)
  return found.find(entry => onBranch(entry.workspace, pr.source))?.workspace ?? null
}

/** The best local workspace of the pull request's repository, one on its source branch first, or null. Nothing is checked out. */
export async function repoWorkspace(deps: Omit<CheckoutDeps, 'arm' | 'pullRequest'>, key: ReviewKey, raw: RawPullRequest): Promise<WorkspaceEntry | null> {
  const { found } = await rankedWorkspaces(deps, key, toPrSummary(raw, key.org))
  return found[0]?.workspace ?? null
}

async function rankedWorkspaces(deps: Omit<CheckoutDeps, 'arm' | 'pullRequest'>, key: ReviewKey, pr: PrSummary) {
  const listed = await listWorkspaces(deps.call)
  const focused = await focusedWorkspace(deps.call, listed)
  const target = { org: key.org, project: pr.projectName, repo: pr.repoName }
  const local = listed.filter(isLocalWorkspace)
  const found = await workspacesOfRepo(deps, local, target)
  const rank = (workspace: WorkspaceEntry) =>
    (onBranch(workspace, pr.source) ? 0 : 4) + (workspace.kind === 'worktree' ? 0 : 2) + (workspace.id === focused?.id ? 0 : 1)
  return { found: found.sort((a, b) => rank(a.workspace) - rank(b.workspace)), focused }
}

function onBranch(workspace: WorkspaceEntry, branch: string): boolean {
  return branchName(workspace.branch ?? '') === branch
}

function refused(message: string): CheckoutResult {
  return { status: 'refused', message }
}
