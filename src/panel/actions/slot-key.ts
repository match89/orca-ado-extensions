import { targetKey, type ActionTarget } from '../../shared/actions'

/** One key per object: a work item keeps it when its target gains a repository. */
export function slotKeyOf(target: ActionTarget): string {
  return target.kind === 'workItem' ? targetKey({ ...target, repo: undefined }) : targetKey(target)
}
