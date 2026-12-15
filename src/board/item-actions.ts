import { ACTION_LABELS, actionNotice, agentLine, blockedLines, contextLine, placeLine, problemLines, problemsTitle } from '../shared/action-flow'
import { targetKey, type ActionButton, type ActionList, type ActionPreview, type ActionResult, type ActionRunInput, type ActionTarget } from '../shared/actions'
import { messageOf } from '../shared/messages'
import { alsoOf, pickOf, START_LABELS, type StartNotice } from '../shared/start-flow'
import type { StartRefused, WorkspaceRef } from '../shared/work'
import { icon } from './icons'
import { marked } from './item-paint'
import { button, el } from './render'
import type { StartState } from './start'

export interface ActionRequests {
  actions(input: { target: ActionTarget }): Promise<ActionList>
  previewAction(input: { target: ActionTarget; key: string }): Promise<ActionPreview | StartRefused>
  runAction(input: ActionRunInput): Promise<ActionResult>
  openWorkspace(input: { workspaceId: string }): Promise<{ opened: true }>
}

export type ActionListing = { status: 'loading' } | { status: 'ready'; listed: ActionList } | { status: 'failed'; message: string }

export interface ActionsState {
  listing: ActionListing
  preview: ActionPreview | null
  notice: StartNotice | null
  busy: boolean
  problemsOpen: boolean
}

export interface ItemActions {
  state(): ActionsState
  /** Follows the item's target, which gains or loses a repository as its workspace and picked repo change. */
  follow(target: ActionTarget | null): void
  reload(): Promise<void>
  press(action: ActionButton): Promise<void>
  run(action: { key: string; hash: string; title: string }, trust: boolean): Promise<void>
  cancel(): void
  show(workspace: WorkspaceRef): Promise<void>
  toggleProblems(): void
  dispose(): void
}

export interface ActionsDeps {
  requests: ActionRequests
  changed(): void
  /** A run that didn't reuse a workspace created or found one for the item. */
  created(workspace: WorkspaceRef): void
  /** An action ran, so the agent may hand a draft back. */
  ran(): void
}

export interface ActionHandlers {
  reload(): void
  press(action: ActionButton): void
  run(preview: ActionPreview): void
  cancel(): void
  show(workspace: WorkspaceRef): void
  toggleProblems(): void
}

/**
 * Where a work item's actions are read from, as the sidebar decided it: unknown until the item's
 * workspace lookup ends, then the repository picked for a start while no workspace is linked.
 */
export function actionTargetOf(org: string, id: number, start: Pick<StartState, 'lookup' | 'picker'>): ActionTarget | null {
  if (start.lookup.status !== 'ready') return null
  const pick = start.lookup.workspace || !start.picker ? null : pickOf(start.picker)
  if (pick?.kind !== 'orca') return { kind: 'workItem', org, id }
  const also = start.picker ? alsoOf(start.picker) : []
  return { kind: 'workItem', org, id, repo: pick.key, ...(also.length > 0 ? { also } : {}) }
}

export function createItemActions(deps: ActionsDeps): ItemActions {
  const { requests } = deps
  let current: ActionsState = { listing: { status: 'loading' }, preview: null, notice: null, busy: false, problemsOpen: false }
  let target: ActionTarget | null = null
  let ticket = 0
  let disposed = false

  function update(patch: Partial<ActionsState>): void {
    if (disposed) return
    current = { ...current, ...patch }
    deps.changed()
  }

  async function reload(): Promise<void> {
    const asked = target
    if (!asked) return
    const mine = ++ticket
    let listing: ActionListing
    try {
      listing = { status: 'ready', listed: await requests.actions({ target: asked }) }
    } catch (error) {
      listing = { status: 'failed', message: messageOf(error) }
    }
    if (mine === ticket) update({ listing, ...(listing.status === 'ready' ? {} : { preview: null }) })
  }

  async function act(work: (asked: ActionTarget) => Promise<void>): Promise<void> {
    const asked = target
    if (!asked) return
    update({ busy: true, notice: null })
    try {
      await work(asked)
    } catch (error) {
      update({ notice: { tone: 'danger', text: messageOf(error) } })
    } finally {
      update({ busy: false })
    }
  }

  function run(action: { key: string; hash: string; title: string }, trust: boolean): Promise<void> {
    return act(async asked => {
      const result = await requests.runAction({ target: asked, key: action.key, hash: action.hash, ...(trust ? { trust } : {}) })
      update({ preview: null, notice: actionNotice(action.title, result) })
      if ('workspace' in result && result.status !== 'sent') deps.created(result.workspace)
      if (trust || result.status !== 'sent') void reload()
      if (result.status !== 'refused') deps.ran()
    })
  }

  return {
    state: () => current,
    follow(next) {
      if (!next || (target && targetKey(target) === targetKey(next))) return
      target = next
      if (current.preview) update({ preview: null })
      void reload()
    },
    reload,
    press(action) {
      if (!action.confirm && action.warning === null) return run(action, false)
      return act(async asked => {
        const shown = await requests.previewAction({ target: asked, key: action.key })
        if ('status' in shown) update({ notice: { tone: shown.tone, text: shown.message } })
        else update({ preview: shown })
      })
    },
    run,
    cancel: () => update({ preview: null }),
    async show(workspace) {
      try {
        await requests.openWorkspace({ workspaceId: workspace.id })
      } catch (error) {
        update({ notice: { tone: 'danger', text: messageOf(error) } })
      }
    },
    toggleProblems: () => update({ problemsOpen: !current.problemsOpen }),
    dispose() {
      disposed = true
    },
  }
}

/**
 * The item's action buttons, with the prompt to check before one runs. Nothing while the list
 * is on its way, or when no action applies and no action file has a problem.
 */
export function actionsSection(state: ActionsState, handlers: ActionHandlers, disabled: boolean): HTMLElement | null {
  const { listing } = state
  if (listing.status === 'loading') return null
  if (listing.status === 'failed') return noticeOf({ tone: 'warning', text: listing.message }, handlers)
  const { listed } = listing
  if (listed.actions.length === 0 && listed.problems.length === 0) return null
  const off = disabled || state.busy
  const shown = state.preview
  const node = el('section', 'item-actions')
  node.setAttribute('aria-label', ACTION_LABELS.heading)
  const head = el('div', 'item-actions-head')
  const reload = marked('reload', button('', () => handlers.reload(), 'icon-button'), off)
  reload.setAttribute('aria-label', ACTION_LABELS.reload)
  reload.title = ACTION_LABELS.reload
  reload.append(icon('refresh'))
  head.append(el('span', 'muted', ACTION_LABELS.heading), reload)
  node.append(head)
  if (listed.actions.length > 0) {
    const row = el('div', 'action-buttons')
    for (const action of listed.actions) {
      const pressable = marked(`action:${action.key}`, button(action.title, () => handlers.press(action), 'button secondary'), off || shown !== null || action.blocked !== null)
      const hint = action.blocked ?? (action.source === 'user' ? ACTION_LABELS.userAction : null)
      if (hint) pressable.title = hint
      row.append(pressable)
    }
    node.append(row)
  }
  for (const line of blockedLines(listed.actions)) node.append(el('p', 'muted', line))
  if (shown) node.append(previewOf(shown, off, handlers))
  if (state.notice) node.append(noticeOf(state.notice, handlers))
  if (listed.problems.length > 0) node.append(...problemsOf(listed, state.problemsOpen, handlers))
  return node
}

function previewOf(shown: ActionPreview, off: boolean, handlers: ActionHandlers): HTMLElement {
  const box = el('div', `notice action-preview${shown.trusted ? '' : ' warning'}`)
  box.append(el('strong', '', shown.title), el('p', '', agentLine(shown.agent, shown.agentName)), el('p', 'muted', placeLine(shown.place, shown.also)), el('p', 'muted', contextLine(shown.context)))
  if (shown.warning) box.append(el('p', 'warning-text', shown.warning))
  const prompt = el('pre', 'action-prompt', shown.prompt)
  prompt.setAttribute('aria-label', ACTION_LABELS.prompt)
  box.append(el('p', 'muted', ACTION_LABELS.prompt), prompt)
  if (!shown.trusted) box.append(el('p', 'muted', ACTION_LABELS.trustNote))
  const row = el('div', 'action-buttons')
  row.append(
    marked('run', button(shown.trusted ? ACTION_LABELS.run : ACTION_LABELS.trustAndRun, () => handlers.run(shown)), off),
    marked('cancel', button(ACTION_LABELS.cancel, () => handlers.cancel(), 'button secondary'), off)
  )
  box.append(row)
  return box
}

function noticeOf(notice: StartNotice, handlers: Pick<ActionHandlers, 'show'>): HTMLElement {
  const node = el('div', `notice ${notice.tone}`)
  node.setAttribute('role', notice.tone === 'danger' ? 'alert' : 'status')
  node.append(el('div', '', notice.text))
  const workspace = notice.show
  if (workspace) node.append(marked('show', button(START_LABELS.show, () => handlers.show(workspace), 'button secondary')))
  return node
}

function problemsOf(listed: ActionList, open: boolean, handlers: ActionHandlers): HTMLElement[] {
  const toggle = marked('problems', button('', () => handlers.toggleProblems(), 'problems-head'))
  toggle.setAttribute('aria-expanded', String(open))
  toggle.append(icon('chevron'), problemsTitle(listed.problems.length))
  if (!open) return [toggle]
  const list = el('div', 'problems')
  list.append(...problemLines(listed.problems).map(line => el('p', 'muted', line)))
  return [toggle, list]
}
