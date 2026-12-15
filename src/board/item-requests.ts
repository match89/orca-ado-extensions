import { LONG_WAIT } from '../shared/start-flow'
import type { ActionRequests } from './item-actions'
import type { HandbackRequests } from './item-handback'
import type { StartRequests } from './start'

/** The worker requests behind an item's Start, actions and handed-back drafts in an editor. */
export function itemRequests(): StartRequests & ActionRequests & HandbackRequests {
  return {
    itemWorkspace: input => orca.plugin.request('work.itemWorkspace', input),
    startRepos: input => orca.plugin.request('work.startRepos', input, LONG_WAIT),
    cloneTargets: input => orca.plugin.request('work.cloneTargets', input, LONG_WAIT),
    startWork: input => orca.plugin.request('work.startWork', input, LONG_WAIT),
    startAgent: input => orca.plugin.request('work.startAgent', input, LONG_WAIT),
    openWorkspace: input => orca.plugin.request('work.openWorkspace', input),
    actions: input => orca.plugin.request('actions.list', input),
    previewAction: input => orca.plugin.request('actions.preview', input),
    runAction: input => orca.plugin.request('actions.run', input, LONG_WAIT),
    handbacks: input => orca.plugin.request('actions.handbacks', input),
    createPr: input => orca.plugin.request('actions.createPr', input, LONG_WAIT),
    dismissHandback: input => orca.plugin.request('actions.dismissHandback', input),
  }
}
