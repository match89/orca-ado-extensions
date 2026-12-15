import { actionTargetOf, createItemActions, type ActionRequests, type ItemActions } from './item-actions'
import { createItemHandback, type HandbackRequests, type ItemHandback } from './item-handback'
import { createStart, type Start, type StartDeps } from './start'

export interface ItemWork {
  start: Start
  actions: ItemActions
  handback: ItemHandback
  dispose(): void
}

export interface ItemWorkDeps extends StartDeps {
  requests: StartDeps['requests'] & ActionRequests & HandbackRequests
}

/** An item's Start, actions and handed-back drafts; actions follow the start's workspace and picked repo, and a workspace an action creates links the start. */
export function createItemWork(deps: ItemWorkDeps): ItemWork {
  const { org, itemId, requests, changed } = deps
  const handback = createItemHandback({ org, itemId, requests, changed })
  const actions = createItemActions({ requests, changed, created: workspace => start.linkWorkspace(workspace), ran: () => void handback.reload() })
  const start = createStart({
    ...deps,
    changed: () => {
      actions.follow(actionTargetOf(org, itemId, start.state()))
      changed()
    },
  })
  return {
    start,
    actions,
    handback,
    dispose() {
      start.dispose()
      actions.dispose()
      handback.dispose()
    },
  }
}
