import { targetKey } from '../../shared/actions'
import type { HandbackTarget } from '../../shared/handback'

/** One key per object: a work item keeps it when its target gains a repository. */
export function slotKeyOf(target: HandbackTarget): string {
  if (target.kind === 'project') return `project:${target.org}:${target.projectId}`
  return target.kind === 'workItem' ? targetKey({ ...target, repo: undefined }) : targetKey(target)
}
