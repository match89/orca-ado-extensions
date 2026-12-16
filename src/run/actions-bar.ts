import { ACTION_LABELS, actionNotice, agentLine, blockedLines, contextLine, placeLine, problemLines, problemsTitle } from '../shared/action-flow'
import { targetKey, type ActionButton, type ActionList, type ActionPreview, type ActionTarget } from '../shared/actions'
import { messageOf } from '../shared/messages'
import { START_LABELS, type StartNotice } from '../shared/start-flow'
import type { WorkspaceRef } from '../shared/work'
import { button, el } from './render'

const LONG_WAIT = { timeoutMs: 90_000 }

interface BarState {
  target: ActionTarget
  key: string
  revision: string
  ticket: number
  listed: ActionList | null
  failure: string | null
  busy: boolean
  notice: StartNotice | null
  preview: ActionPreview | null
  /** The target the open preview runs on; a test action can narrow the bar's target. */
  pressed: ActionTarget | null
}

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
 * The run's agent actions under the toolbar, with a dialog that shows an action's prompt
 * before it runs. Hidden while no action applies and no action file has a problem.
 */
export function createActionsBar(options: ActionsBarOptions = {}) {
  const node = el('section', 'run-actions')
  node.setAttribute('aria-label', ACTION_LABELS.heading)
  node.hidden = true
  const dialog = el('dialog', 'action-dialog')
  let state: BarState | null = null
  let tickets = 0

  async function load(current: BarState): Promise<void> {
    const ticket = ++tickets
    current.ticket = ticket
    try {
      current.listed = await orca.plugin.request('actions.list', { target: current.target })
      current.failure = null
    } catch (error) {
      current.failure = messageOf(error)
    }
    if (state === current && current.ticket === ticket) paint()
  }

  async function act(work: (current: BarState) => Promise<void>): Promise<void> {
    const current = state
    if (!current || current.busy) return
    current.busy = true
    current.notice = null
    paint()
    try {
      await work(current)
    } catch (error) {
      current.notice = { tone: 'danger', text: messageOf(error) }
    }
    current.busy = false
    if (state === current) paint()
  }

  function press(action: ActionButton, on?: ActionTarget): void {
    const current = state
    if (!current) return
    const target = on ?? options.narrow?.(current.target) ?? current.target
    if (!action.confirm && action.warning === null) return void run(action, false, target)
    void act(async current => {
      const shown = await orca.plugin.request('actions.preview', { target, key: action.key })
      if ('status' in shown) current.notice = { tone: shown.tone, text: shown.message }
      else {
        current.preview = shown
        current.pressed = target
      }
    })
  }

  function run(action: { key: string; hash: string; title: string }, trust: boolean, on?: ActionTarget): Promise<void> {
    return act(async current => {
      const target = on ?? current.pressed ?? current.target
      const input = { target, key: action.key, hash: action.hash, ...(trust ? { trust } : {}) }
      const result = await orca.plugin.request('actions.run', input, LONG_WAIT)
      current.preview = null
      current.pressed = null
      current.notice = actionNotice(action.title, result)
      if (trust || result.status !== 'sent') void load(current)
    })
  }

  function show(workspace: WorkspaceRef): void {
    void act(async () => {
      await orca.plugin.request('work.openWorkspace', { workspaceId: workspace.id })
    })
  }

  function cancelPreview(): void {
    if (!state) return
    state.preview = null
    state.pressed = null
    paint()
  }

  function paintDialog(current: BarState): void {
    const shown = current.preview
    if (!shown) {
      if (dialog.open) dialog.close()
      return
    }
    const body = el('div', 'action-dialog-body')
    body.append(el('h2', 'action-dialog-title', shown.title), el('p', '', agentLine(shown.agent, shown.agentName)), el('p', 'muted', placeLine(shown.place, shown.also)), el('p', 'muted', contextLine(shown.context)))
    if (shown.warning) body.append(el('p', 'warning-text', shown.warning))
    body.append(el('p', 'muted', ACTION_LABELS.prompt), el('pre', 'action-prompt', shown.prompt))
    if (!shown.trusted) body.append(el('p', 'muted', ACTION_LABELS.trustNote))
    const go = button(shown.trusted ? ACTION_LABELS.run : ACTION_LABELS.trustAndRun, () => void run(shown, !shown.trusted))
    const stop = button(ACTION_LABELS.cancel, cancelPreview, 'button secondary')
    go.disabled = stop.disabled = current.busy
    const buttons = el('div', 'actions')
    buttons.append(go, stop)
    body.append(buttons)
    dialog.replaceChildren(body)
    if (!dialog.open) dialog.showModal()
  }

  function paint(): void {
    paintBar()
    options.painted?.()
  }

  function paintBar(): void {
    const current = state
    node.replaceChildren()
    if (!current) {
      node.hidden = true
      return
    }
    paintDialog(current)
    const listed = current.listed
    if (current.failure) {
      node.hidden = false
      node.append(el('p', 'muted', current.failure))
      return
    }
    if (!listed || (listed.actions.length === 0 && listed.problems.length === 0 && !current.notice)) {
      node.hidden = true
      return
    }
    node.hidden = false
    const row = el('div', 'actions')
    row.append(el('span', 'muted', options.heading?.() ?? ACTION_LABELS.heading))
    for (const action of listed.actions) {
      const pressable = button(action.title, () => press(action), 'button secondary small')
      const blocked = action.blocked ?? options.blocks?.(action) ?? null
      pressable.disabled = current.busy || current.preview !== null || blocked !== null
      const hint = blocked ?? (action.source === 'user' ? ACTION_LABELS.userAction : null)
      if (hint) pressable.title = hint
      row.append(pressable)
    }
    const reload = button('↻', () => void load(current), 'toggle')
    reload.title = ACTION_LABELS.reload
    reload.setAttribute('aria-label', ACTION_LABELS.reload)
    reload.disabled = current.busy
    row.append(reload)
    node.append(row)
    for (const line of blockedLines(listed.actions)) node.append(el('p', 'muted', line))
    if (current.notice) node.append(noticeNode(current.notice))
    if (listed.problems.length > 0) {
      const details = el('details', 'muted')
      details.append(el('summary', '', problemsTitle(listed.problems.length)), ...problemLines(listed.problems).map(line => el('p', '', line)))
      node.append(details)
    }
  }

  function noticeNode(notice: StartNotice): HTMLElement {
    const box = el('div', `banner ${notice.tone === 'success' ? '' : notice.tone}`.trim())
    box.setAttribute('role', notice.tone === 'danger' ? 'alert' : 'status')
    box.append(el('span', '', notice.text))
    const workspace = notice.show
    if (workspace) box.append(button(START_LABELS.show, () => show(workspace), 'button secondary small'))
    return box
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault()
    cancelPreview()
  })

  return {
    node,
    dialog,
    /** Shows the actions for this run; `revision` changes when the run's result does, which can change what applies. */
    /** The listed actions, or none while loading. */
    get actions(): readonly ActionButton[] {
      return state?.listed?.actions ?? []
    },
    get busy(): boolean {
      return !state || state.busy || state.preview !== null
    },
    /** Runs an action on another target, such as one failed test of the bar's tests. */
    pressOn(action: ActionButton, target: ActionTarget): void {
      press(action, target)
    },
    /** Paints again, after something the options read changed. */
    repaint(): void {
      paint()
    },
    sync(target: ActionTarget | null, revision: string): void {
      if (target === null) {
        state = null
        paint()
        return
      }
      const key = targetKey(target)
      if (state?.key === key) {
        if (state.revision === revision) return
        state.revision = revision
        void load(state)
        return
      }
      state = { target, key, revision, ticket: 0, listed: null, failure: null, busy: false, notice: null, preview: null, pressed: null }
      paint()
      void load(state)
    }
  }
}
