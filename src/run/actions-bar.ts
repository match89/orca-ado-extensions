import { actionButton, actionHandlersOf, actionsSection, createItemActions, type ActionHandlers } from '../board/item-actions'
import { itemRequests } from '../board/item-requests'
import { ACTION_LABELS } from '../shared/action-flow'
import { targetKey, type ActionButton, type ActionTarget } from '../shared/actions'
import { el } from './render'

export interface ActionsBarOptions {
  /** The target a strip button runs on; defaults to the bar's target. */
  narrow?(target: ActionTarget): ActionTarget
  /** Why a strip button can't run right now, beyond what the worker says. */
  blocks?(action: ActionButton): string | null
  heading?(): string
  /** Called after each paint, so a view can show per-object buttons from the same list. */
  painted?(): void
}

/**
 * A run's or release's agent actions under the toolbar: the same strip as a work item's, with
 * Customize and the prompt to check inline. Hidden while no action applies and no action file
 * has a problem.
 */
export function createActionsBar(options: ActionsBarOptions = {}) {
  const node = el('section', 'run-actions')
  node.setAttribute('aria-label', ACTION_LABELS.heading)
  node.hidden = true
  let target: ActionTarget | null = null
  let revision = ''
  const core = createItemActions({ requests: itemRequests(), changed: () => paint() })
  const narrowed = () => (target && options.narrow ? options.narrow(target) : undefined)
  const shared = actionHandlersOf(() => core)
  const handlers: ActionHandlers = {
    ...shared,
    press: action => void core.press(action, narrowed()),
    customize: action => void core.customize(action, narrowed())
  }

  function paint(): void {
    const strip = target ? actionsSection(core.state(), handlers, false, { blocks: options.blocks, heading: options.heading?.() }) : null
    node.replaceChildren(...(strip ? [strip] : []))
    node.hidden = strip === null
    options.painted?.()
  }

  return {
    node,
    /** The listed actions, or none while loading. */
    get actions(): readonly ActionButton[] {
      const { listing } = core.state()
      return target && listing.status === 'ready' ? listing.listed.actions : []
    },
    get busy(): boolean {
      const state = core.state()
      return !target || state.busy || state.preview !== null
    },
    /** An action's buttons for another target, such as one failed test of the bar's tests. */
    buttonFor(action: ActionButton, on: ActionTarget, label: string): HTMLElement {
      const state = core.state()
      return actionButton(action, null, !target || state.busy || state.preview !== null, { press: each => void core.press(each, on), customize: each => void core.customize(each, on) }, label)
    },
    /** Paints again, after something the options read changed. */
    repaint(): void {
      paint()
    },
    /** Shows the actions for this target; `revision` changes when its result does, which can change what applies. */
    sync(next: ActionTarget | null, nextRevision: string): void {
      if (next === null) {
        target = null
        core.cancel()
        paint()
        return
      }
      const same = target !== null && targetKey(target) === targetKey(next)
      target = next
      if (same) {
        if (revision === nextRevision) return
        revision = nextRevision
        void core.reload()
        return
      }
      revision = nextRevision
      core.follow(next)
      paint()
    }
  }
}
