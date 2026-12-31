import type { PrSummary } from '../../src/shared/prs'
import type { CheckoutResult, ReviewKey } from '../../src/shared/reviews'
import { branchName } from '../ado/pr-links'
import { toPrSummary, type RawPullRequest } from '../ado/pullrequests'
import {
  ARM_ANY_PROJECT,
  armedCheckout,
  autoCreateFailed,
  CHECKOUT_FORK,
  CHECKOUT_NEEDS_GIT_PROJECT,
  createdCheckout,
  NOT_IN_ORCA_PROJECT,
  noRepoWorkspace,
  openedCheckout,
  REVIEW_PR_CLOSED,
  walkthroughNoBranchWorkspace,
  WORKSPACE_NOT_LISTED
} from '../messages'
import { messageOf } from '../../src/shared/messages'
import type { StorePort } from '../connections'
import type { Arm, ArmedBranch } from '../workspace/arm'
import type { CreateGuard } from '../workspace/create-guard'
import { focusedWorkspace, isLocalWorkspace, listWorkspaces, type HostCall, type WorkspaceEntry } from '../workspace/focused'
import type { AdoRemote } from '../workspace/remotes'
import { workspacesOfRepo } from '../workspace/repo-workspaces'

export interface CheckoutDeps {
  call: HostCall
  remotes: (workspacePath: string) => Promise<AdoRemote[]>
  arm: Pick<Arm, 'arm' | 'disarm'>
  /** Keeps the arm hook off the workspace this checkout creates itself. */
  creating: Pick<CreateGuard, 'hold'>
  pullRequest: (key: ReviewKey) => Promise<RawPullRequest>
  log: (message: string) => void
  /** The workspaces checkout created, for when Orca named the branch apart from the pull request's. */
  made?: MadeWorkspaces
  /** Hears of a workspace checkout created, before this pull request's arm is dropped. */
  checkedOut?: (key: ReviewKey, workspace: WorkspaceEntry) => Promise<void>
}

/** The workspace checkout created for a pull request, and the branch Orca gave it. */
export interface MadeWorkspace { id: string; branch: string }

export interface MadeWorkspaces {
  of(key: ReviewKey): MadeWorkspace | null
  remember(key: ReviewKey, made: MadeWorkspace): Promise<void>
}

const MADE_KEY = 'prMadeWorkspaces'

/** Remembers the workspace checkout created per pull request, in the plugin's storage. */
export async function createMadeWorkspaces(store: StorePort): Promise<MadeWorkspaces> {
  const saved = (await store.get<Record<string, unknown>>(MADE_KEY)) ?? {}
  const made: Record<string, MadeWorkspace> = {}
  for (const [id, value] of Object.entries(saved)) {
    const entry = value as Partial<MadeWorkspace> | null
    if (typeof entry?.id === 'string' && typeof entry.branch === 'string') made[id] = { id: entry.id, branch: entry.branch }
  }
  const id = (key: ReviewKey) => `${key.org}/${key.repoId}/${key.prId}`
  return {
    of: key => made[id(key)] ?? null,
    async remember(key, entry) {
      made[id(key)] = entry
      await store.set(MADE_KEY, made)
    }
  }
}

export interface CheckedOut {
  result: CheckoutResult
  workspace?: WorkspaceEntry
  armed?: ArmedBranch
  /** Set when the checkout created the workspace. */
  created?: true
}

export async function checkoutPr(deps: CheckoutDeps, key: ReviewKey): Promise<CheckoutResult> {
  return (await checkoutPrAt(deps, key)).result
}

const inFlight = new Map<string, Promise<CheckedOut>>()

/**
 * Opens a local workspace already on the pull request's source branch, else creates one on it in the
 * repository's Orca project. When that create fails, arms the branch for the next workspace the user
 * creates, unless `arm` is false: then it refuses. One checkout per pull request runs at a time, so two
 * flows can't both create a workspace; a second caller shares the first one's result.
 */
export function checkoutPrAt(deps: CheckoutDeps, key: ReviewKey, { arm = true }: { arm?: boolean } = {}): Promise<CheckedOut> {
  const id = JSON.stringify([key.org, key.repoId, key.prId])
  const running = inFlight.get(id)
  if (running) return running
  const work = checkOut(deps, key, arm).finally(() => inFlight.delete(id))
  inFlight.set(id, work)
  return work
}

async function checkOut(deps: CheckoutDeps, key: ReviewKey, arm: boolean): Promise<CheckedOut> {
  const raw = await deps.pullRequest(key)
  const pr = toPrSummary(raw, key.org)
  if (pr.status !== 'active') return { result: refused(REVIEW_PR_CLOSED) }
  if (raw.forkSource) return { result: refused(CHECKOUT_FORK) }

  const { found, focused } = await rankedWorkspaces(deps, key, pr)
  const [first] = found
  if (!first) return { result: refused(noRepoWorkspace(pr.repoName)) }

  const { workspace, remote } = first
  if (onBranch(workspace, pr.source, deps.made?.of(key))) {
    await deps.call('workspace.open', { workspaceId: workspace.id })
    return { result: { status: 'opened', message: openedCheckout(workspace.name, pr.source) }, workspace }
  }
  if (workspace.kind !== 'worktree') return { result: refused(CHECKOUT_NEEDS_GIT_PROJECT) }
  const base = `${remote.remote}/${pr.source}`
  let failure = ''
  if (workspace.projectId) {
    const created = await createOnBranch(deps, { projectId: workspace.projectId, branch: pr.source, base })
    if ('workspace' in created) {
      await deps.made
        ?.remember(key, { id: created.workspace.id, branch: branchName(created.workspace.branch ?? '') })
        .catch((error: unknown) => deps.log(`Check out: couldn't remember the new workspace: ${messageOf(error)}`))
      await deps.checkedOut?.(key, created.workspace).catch((error: unknown) => deps.log(`Check out: ${messageOf(error)}`))
      deps.arm.disarm({ org: key.org, prId: pr.prId })
      return { result: { status: 'opened', message: createdCheckout(pr.source) }, workspace: created.workspace, created: true }
    }
    deps.log(`Check out: couldn't create a workspace on the pull request's branch: ${created.reason}`)
    failure = ` ${autoCreateFailed(created.reason)}`
    if (!arm) return { result: refused(walkthroughNoBranchWorkspace(pr.source, created.reason)) }
  }
  if (!arm) return { result: refused(walkthroughNoBranchWorkspace(pr.source, NOT_IN_ORCA_PROJECT)) }
  if (workspace.id !== focused?.id) await deps.call('workspace.open', { workspaceId: workspace.id })
  const armed: ArmedBranch = { org: key.org, branch: pr.source, base, prId: pr.prId }
  const armedUntil = deps.arm.arm(armed)
  const message = `${armedCheckout({ repo: pr.repoName, branch: pr.source, base, prId: pr.prId, target: pr.target })} ${ARM_ANY_PROJECT}${failure}`
  return { result: { status: 'armed', message, armedUntil }, armed }
}

/** Creates and opens a workspace on the branch, from the remote branch, held off the arm hook. */
async function createOnBranch(deps: CheckoutDeps, { projectId, branch, base }: { projectId: string; branch: string; base: string }): Promise<{ workspace: WorkspaceEntry } | { reason: string }> {
  const release = deps.creating.hold(branch)
  try {
    const { workspaceId }: { workspaceId: string } = await deps.call('workspace.create', { projectId, name: branch, baseBranch: base, open: true })
    const workspace = (await listWorkspaces(deps.call)).find(entry => entry.id === workspaceId)
    return workspace ? { workspace } : { reason: WORKSPACE_NOT_LISTED }
  } catch (error) {
    return { reason: messageOf(error) }
  } finally {
    release()
  }
}

/** The local workspace already on the pull request's source branch, ranked as Check out ranks them, or null. */
export async function branchWorkspace(deps: Omit<CheckoutDeps, 'arm' | 'creating'>, key: ReviewKey): Promise<WorkspaceEntry | null> {
  const pr = toPrSummary(await deps.pullRequest(key), key.org)
  const { found } = await rankedWorkspaces(deps, key, pr)
  return found.find(entry => onBranch(entry.workspace, pr.source, deps.made?.of(key)))?.workspace ?? null
}

async function rankedWorkspaces(deps: Omit<CheckoutDeps, 'arm' | 'creating' | 'pullRequest'>, key: ReviewKey, pr: PrSummary) {
  const listed = await listWorkspaces(deps.call)
  const focused = await focusedWorkspace(deps.call, listed)
  const target = { org: key.org, project: pr.projectName, repo: pr.repoName }
  const local = listed.filter(isLocalWorkspace)
  const found = await workspacesOfRepo(deps, local, target)
  const rank = (workspace: WorkspaceEntry) =>
    (onBranch(workspace, pr.source, deps.made?.of(key)) ? 0 : 4) + (workspace.kind === 'worktree' ? 0 : 2) + (workspace.id === focused?.id ? 0 : 1)
  return { found: found.sort((a, b) => rank(a.workspace) - rank(b.workspace)), focused }
}

/**
 * On the branch, or the workspace checkout made for it: Orca names the branch `<branch>-2` when a local
 * branch of that name already exists, and it still holds the pull request's code while its name begins so.
 */
function onBranch(workspace: WorkspaceEntry, branch: string, made?: MadeWorkspace | null): boolean {
  const name = branchName(workspace.branch ?? '')
  return name === branch || (workspace.id === made?.id && name === made.branch)
}

function refused(message: string): CheckoutResult {
  return { status: 'refused', message }
}
