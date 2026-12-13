import type { StartRefused } from '../../src/shared/work'
import { CREATE_REFUSED, LINK_NOT_SAVED } from '../messages'
import type { HostCall, WorkspaceEntry } from './focused'
import type { ItemRef, LinkStore } from './links'
import type { PendingLinks } from './pending'
import { runIn } from './repo-for-item'

export interface LaunchDeps {
  call: HostCall
  links: LinkStore
  pending: PendingLinks
  log: (message: string) => void
  disarm: () => void
}

export interface Created { workspaceId: string; terminalId?: string }

const REFUSED_CODES: ReadonlySet<unknown> = new Set(['capability_denied', 'not_permitted', 'consent_required'])

export function projectIdOf(repo: { workspaces: WorkspaceEntry[] }, focusedId: string | null): string | null {
  return runIn(repo, focusedId).projectId ?? repo.workspaces.find(entry => entry.projectId)?.projectId ?? null
}

// Without `agent`, the workspace is created bare so files can be written before an agent starts.
export async function createItemWorkspace(
  deps: LaunchDeps,
  { projectId, branch, ref, agent }: { projectId: string; branch: string; ref: ItemRef; agent?: { agent: string; prompt: string } }
): Promise<Created | StartRefused> {
  // Holds the arm hook off this create; the create hook links the workspace if it runs first.
  deps.pending.expect({ ...ref, branch })
  let created: Created
  try {
    created = await deps.call('workspace.create', { projectId, name: branch, ...agent, open: true })
  } catch (error) {
    return refusedBy(error)
  } finally {
    deps.pending.forget(ref)
  }
  deps.disarm()
  if (created.terminalId) deps.pending.track(created.terminalId, ref)
  await deps.links.link(created.workspaceId, ref).catch(() => deps.log(LINK_NOT_SAVED))
  return created
}

export async function launchItemAgent(
  deps: LaunchDeps,
  { workspaceId, agent, prompt, ref }: { workspaceId: string; agent: string; prompt: string; ref: ItemRef }
): Promise<{ terminalId: string } | StartRefused> {
  let terminalId: string
  try {
    ;({ terminalId } = await deps.call('agent.launch', { workspaceId, agent, prompt }))
  } catch (error) {
    return refusedBy(error)
  }
  deps.pending.track(terminalId, ref)
  deps.call('terminal.focus', { terminalId }).catch(() => undefined)
  return { terminalId }
}

export function refusedBy(error: unknown): StartRefused {
  if (refusedCode(error)) return refuse(CREATE_REFUSED, 'danger')
  throw error
}

export function refusedCode(error: unknown): boolean {
  return REFUSED_CODES.has((error as { code?: unknown } | null)?.code)
}

export function refuse(message: string, tone: StartRefused['tone']): StartRefused {
  return { status: 'refused', message, tone }
}
