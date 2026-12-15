import { actionsSection, type ActionHandlers } from '../board/item-actions'
import { handbackSection, type HandbackHandlers } from '../board/item-handback'
import { paintSlot, stateKey } from '../board/item-paint'
import { createItemWork, type ItemWork, type ItemWorkDeps } from '../board/item-work'
import { startSection, type StartHandlers } from '../board/start'

export interface WorkSectionDeps extends Omit<ItemWorkDeps, 'changed' | 'board'> {
  url: string
  open(url: string): void
}

export interface WorkSection {
  node: HTMLElement
  work: ItemWork
  dispose(): void
}

/** Start, actions and the handed-back PR draft for a work item in the sprint item dialog. */
export function workSection(deps: WorkSectionDeps): WorkSection {
  const node = document.createElement('div')
  node.className = 'dialog-work'
  const slots = { start: slot(), actions: slot(), handback: slot() }
  node.append(slots.start, slots.actions, slots.handback)
  const work = createItemWork({ ...deps, board: null, changed: () => paint() })
  const { start, actions, handback } = work
  const startHandlers: StartHandlers = {
    startWork: () => void start.startWork(),
    startAgent: () => void start.startAgent(),
    show: workspace => void start.show(workspace),
    changeRepo: () => start.changeRepo(),
    chooseRepo: value => start.chooseRepo(value),
    chooseProject: projectId => start.chooseProject(projectId),
    chooseCloneRepo: repoId => start.chooseCloneRepo(repoId),
    toggleAlso: value => start.toggleAlso(value),
    open: url => deps.open(url),
  }
  const actionHandlers: ActionHandlers = {
    reload: () => void actions.reload(),
    press: action => void actions.press(action),
    run: shown => void actions.run(shown, !shown.trusted),
    cancel: () => actions.cancel(),
    show: workspace => void actions.show(workspace),
    toggleProblems: () => actions.toggleProblems(),
  }
  const handbackHandlers: HandbackHandlers = {
    reload: () => void handback.reload(),
    edit: (id, index, change) => handback.edit(id, index, change),
    create: id => void handback.create(id),
    dismiss: id => void handback.dismiss(id),
    open: url => deps.open(url),
  }

  function paint(): void {
    const started = start.state()
    const listed = actions.state()
    const handed = handback.state()
    paintSlot(slots.start, String(stateKey(started)), () => [startSection(started, deps.url, startHandlers, false)])
    paintSlot(slots.actions, String(stateKey(listed)), () => [actionsSection(listed, actionHandlers, false)])
    paintSlot(slots.handback, String(handed.rev), () => [handbackSection(handed, deps.itemId, handbackHandlers, false)])
  }

  paint()
  return { node, work, dispose: () => work.dispose() }
}

function slot(): HTMLElement {
  const node = document.createElement('div')
  node.className = 'slot'
  return node
}
