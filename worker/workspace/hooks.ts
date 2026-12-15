import type { OrcaWorkerApi } from 'orca/worker'
import { carriesContext, itemLink, type ContextCache, type ItemInfo } from './agents'
import type { AgentNames } from '../actions/agent-name'
import type { Arm } from './arm'
import type { CreateGuard } from './create-guard'
import { branchName } from '../ado/pr-links'
import { isLocalWorkspace, type WorkspaceEntry } from './focused'
import type { ItemRef, LinkStore } from './links'
import type { PendingLinks } from './pending'

export interface WorkspaceHookDeps {
  arm: Arm
  links: LinkStore
  pending: PendingLinks
  context: ContextCache
  itemInfo: (org: string, itemId: number, signal: AbortSignal) => Promise<ItemInfo | null>
  timeout: (ms: number) => AbortSignal
  agentContext: () => boolean
  agentNames: AgentNames
  creating: Pick<CreateGuard, 'holds'>
  listed: () => Promise<WorkspaceEntry[]>
  // A start's worktree is ready; its repo may be a new Orca project to link.
  projectAdded?: () => void
}

const ITEM_INFO_TIMEOUT_MS = 1_000

export function registerWorkspaceHooks(orca: OrcaWorkerApi, deps: WorkspaceHookDeps): void {
  orca.hooks.on('workspace.create.before', (event, next) => {
    // The plugin's own workspace.create names the branch only in `name`.
    const name = event.branch ?? event.name
    if (event.kind !== 'worktree' || deps.pending.awaits(name) || deps.creating.holds(name)) return
    const armed = deps.arm.take()
    if (!armed) return
    return next({ ...event, branch: armed.branch, name: armed.branch, base: armed.base })
  })

  orca.hooks.on('workspace.create.after', async event => {
    const ref = deps.pending.claim(event.branch)
    if (!ref) {
      const sibling = event.kind === 'worktree' ? await adopted(deps, event).catch(() => null) : null
      if (!sibling) return
      await deps.links.link(event.workspaceId, sibling, { sibling: true }).catch(() => orca.log(`could not save the link for workspace ${event.workspaceId}`))
      orca.panels.post('work.siblingsChanged', sibling)
      deps.projectAdded?.()
      return
    }
    deps.links.link(event.workspaceId, ref).catch(() => orca.log(`could not save the link for workspace ${event.workspaceId}`))
    orca.panels.post('work.workspaceReady', { ...ref, workspaceId: event.workspaceId, branch: event.branch })
    deps.projectAdded?.()
  })

  orca.hooks.on('agent.launch.before', (event, next) => {
    if (event.workspaceId && event.terminalId) deps.context.record(event.terminalId, event.workspaceId)
    const command = deps.agentNames.commandFor(event)
    return command === null ? undefined : next({ ...event, command })
  })

  orca.hooks.on('agent.prompt.before', async (event, next) => {
    if (!deps.agentContext() || deps.context.wasGiven(event.terminalId)) return
    const workspaceId = deps.context.workspaceOf(event.terminalId)
    const ref = workspaceId && deps.links.byWorkspace(workspaceId)
    if (!ref) return
    const info = await itemInfoInTime(deps, ref.org, ref.itemId)
    if (!info) return
    deps.context.markGiven(event.terminalId)
    return carriesContext(event.prompt, ref.itemId) ? undefined : next({ ...event, prompt: `${itemLink(ref.itemId, info)}\n\n${event.prompt}` })
  })

  orca.events.on('agent.status.changed', status => {
    if (status.workspaceId && status.terminalId) deps.context.record(status.terminalId, status.workspaceId)
  })
}

/**
 * The item whose own workspace is on exactly the new worktree's branch. Git checks a branch out
 * once per repository, so the new worktree is in another repository: the item's work spreading.
 */
async function adopted(deps: WorkspaceHookDeps, event: { workspaceId: string; branch: string }): Promise<ItemRef | null> {
  if (deps.links.byWorkspace(event.workspaceId)) return null
  const branch = branchName(event.branch)
  if (branch === '') return null
  const owners = (await deps.listed()).flatMap(entry => {
    if (entry.id === event.workspaceId || !isLocalWorkspace(entry) || entry.kind !== 'worktree' || branchName(entry.branch ?? '') !== branch) return []
    const ref = deps.links.byWorkspace(entry.id)
    return ref && deps.links.byItem(ref.org, ref.itemId) === entry.id ? [ref] : []
  })
  return owners.length === 1 ? owners[0] : null
}

function itemInfoInTime(deps: WorkspaceHookDeps, org: string, itemId: number): Promise<ItemInfo | null> {
  const signal = deps.timeout(ITEM_INFO_TIMEOUT_MS)
  const late = new Promise<null>(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }))
  return Promise.race([deps.itemInfo(org, itemId, signal), late]).catch(() => null)
}
