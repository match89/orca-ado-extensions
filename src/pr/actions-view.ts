import type { ActionHandlers, ActionsState } from '../board/item-actions'
import {
  ACTION_LABELS,
  agentLine,
  blockedLines,
  buttonHint,
  contextLine,
  EFFORT_DEFAULT,
  effortHint,
  effortOptions,
  modelOptions,
  modelPicked,
  placeLine,
  problemLines,
  problemsTitle,
  WORKSPACE_LABELS,
  type ActionDraft,
  type FormOption
} from '../shared/action-flow'
import type { ActionButton, ActionPreview, ActionWorkspace } from '../shared/actions'
import { START_LABELS, type StartNotice } from '../shared/start-flow'
import { button, card, el } from './view'

const OFF = 'aria-disabled'

/** A control that stays focusable while it is off; presses and picks then do nothing. */
function isOff(node: HTMLElement): boolean {
  return node.getAttribute(OFF) === 'true'
}

function setOff(node: HTMLElement, off: boolean): void {
  if (off) node.setAttribute(OFF, 'true')
  else node.removeAttribute(OFF)
}

function pressable(label: string, onClick: () => void, key: string, off: boolean, className = 'button secondary small'): HTMLButtonElement {
  const node = button(label, () => {
    if (!isOff(node)) onClick()
  }, className)
  node.dataset.key = key
  setOff(node, off)
  return node
}

function actionButton(action: ActionButton, locked: boolean, handlers: ActionHandlers): HTMLElement {
  const group = el('span', 'action-group')
  const press = pressable(action.choices ? `${action.title} •` : action.title, () => handlers.press(action), `action:press:${action.key}`, locked || action.blocked !== null)
  const hint = buttonHint(action, action.blocked)
  if (hint) press.title = hint
  const tune = pressable('⚙', () => handlers.customize(action), `action:customize:${action.key}`, locked || action.blocked !== null, 'button secondary small action-tune')
  tune.setAttribute('aria-label', ACTION_LABELS.customizeAction(action.title))
  tune.title = ACTION_LABELS.customizeAction(action.title)
  group.append(press, tune)
  return group
}

/** Inputs marked required that are still empty in the form. */
export function missingInputs(preview: ActionPreview, draft: ActionDraft | null, customizing: boolean): boolean {
  if (!customizing || !draft) return preview.customize.missing.length > 0
  return preview.customize.inputDefs.some(input => input.required && (draft.inputs[input.name] ?? '').trim() === '')
}

function customizeForm(shown: ActionPreview, draft: ActionDraft, off: boolean, handlers: ActionHandlers, typed: () => void): HTMLElement {
  const { customize } = shown
  const form = el('div', 'action-customize')
  const id = (name: string) => `action-${shown.key.replace(/[^A-Za-z0-9_-]/g, '-')}-${name}`
  const field = (name: string, label: string, control: HTMLElement, hint?: string | null) => {
    const wrap = el('div', 'action-field')
    const title = el('label', '', label)
    title.setAttribute('for', id(name))
    control.id = id(name)
    wrap.append(title, control)
    if (hint) wrap.append(el('span', 'muted small', hint))
    form.append(wrap)
  }
  const select = (name: string, options: readonly FormOption[], value: string, change: (value: string) => void) => {
    const node = el('select', 'input')
    node.dataset.key = `action:field:${name}`
    for (const each of options) {
      const option = el('option', '', each.label)
      option.value = each.value
      if (each.value === value) option.selected = true
      node.append(option)
    }
    node.value = value
    setOff(node, off)
    node.addEventListener('change', () => {
      if (isOff(node)) node.value = value
      else change(node.value)
    })
    return node
  }
  const options = (values: readonly string[], label: (value: string) => string) => [...new Set(values)].map(value => ({ value, label: label(value) }))
  const text = (name: string, value: string, change: (value: string) => void, list: readonly string[] = []) => {
    const node = el('input', 'input')
    node.type = 'text'
    node.dataset.key = `action:field:${name}`
    node.value = value
    node.readOnly = off
    node.addEventListener('input', () => change(node.value))
    if (list.length > 0) {
      const known = el('datalist')
      known.id = `${id(name)}-list`
      for (const each of list) {
        const option = el('option')
        option.value = each
        known.append(option)
      }
      node.setAttribute('list', known.id)
      form.append(known)
    }
    return node
  }
  const area = (name: string, value: string, rows: number, change: (value: string) => void) => {
    const node = el('textarea', 'input')
    node.dataset.key = `action:field:${name}`
    node.rows = rows
    node.value = value
    node.readOnly = off
    node.addEventListener('input', () => change(node.value))
    return node
  }

  field('cli', ACTION_LABELS.cli, select('cli', options([draft.cli, ...customize.clis], each => each), draft.cli, value => {
    handlers.edit({ field: 'cli', value })
    handlers.update()
  }))
  field('model', ACTION_LABELS.model, select('model', modelOptions(customize, draft), modelPicked(draft), value => handlers.edit({ field: 'pickModel', value, models: customize.models })))
  if (draft.modelTyped) field('model-id', ACTION_LABELS.modelTyped, text('model-id', draft.model, value => handlers.edit({ field: 'model', value })), ACTION_LABELS.modelTypedHint)
  const efforts = draft.modelTyped ? null : effortOptions(customize, draft)
  if (efforts) field('effort', ACTION_LABELS.effort, select('effort', efforts, draft.effort || EFFORT_DEFAULT, value => handlers.edit({ field: 'effort', value })), effortHint(customize, draft))
  const agents = customize.agents[draft.cli] ?? []
  field('agent', ACTION_LABELS.agentName, text('agent', draft.agentName, value => handlers.edit({ field: 'agentName', value }), agents), agents.length > 0 ? `${ACTION_LABELS.agentHint} ${ACTION_LABELS.known(agents)}` : ACTION_LABELS.agentHint)
  if (customize.workspaces.length > 1)
    field('workspace', ACTION_LABELS.workspace, select('workspace', options([draft.workspace, ...customize.workspaces], each => WORKSPACE_LABELS[each as ActionWorkspace] ?? each), draft.workspace, value => {
      handlers.edit({ field: 'workspace', value })
      handlers.update()
    }))
  if (customize.branch !== null) field('branch', ACTION_LABELS.branch, text('branch', draft.branch, value => handlers.edit({ field: 'branch', value })))
  for (const input of customize.inputDefs) {
    const value = draft.inputs[input.name] ?? ''
    const label = input.required ? `${input.title} *` : input.title
    const change = (next: string) => {
      handlers.edit({ field: 'input', name: input.name, value: next })
      typed()
    }
    const choices = input.options?.filter(Boolean)
    const control = choices
      ? select(`input-${input.name}`, options(input.required && value !== '' ? choices : ['', ...choices], each => each || ACTION_LABELS.noValue), value, change)
      : area(`input-${input.name}`, value, 2, change)
    field(`input-${input.name}`, label, control)
  }
  field('extra', ACTION_LABELS.extra, area('extra', draft.extra, 3, value => handlers.edit({ field: 'extra', value })), ACTION_LABELS.extraHint)
  field('prompt', ACTION_LABELS.prompt, area('prompt', draft.prompt, 10, value => handlers.edit({ field: 'prompt', value })), draft.promptEdited ? ACTION_LABELS.editedPrompt : null)
  const row = el('div', 'action-row')
  row.append(pressable(ACTION_LABELS.update, () => handlers.update(), 'action:update', off), pressable(ACTION_LABELS.resetFile, () => handlers.reset(), 'action:reset', off))
  form.append(row)
  return form
}

function previewOf(shown: ActionPreview, state: ActionsState, off: boolean, handlers: ActionHandlers): HTMLElement {
  const box = el('div', `action-preview${shown.trusted ? '' : ' untrusted'}`)
  box.setAttribute('role', 'group')
  box.setAttribute('aria-label', shown.title)
  box.append(el('strong', '', shown.title), el('p', '', agentLine(shown.agent, shown.agentName)), el('p', 'muted small', placeLine(shown.place, shown.also)), el('p', 'muted small', contextLine(shown.context)))
  if (shown.warning) box.append(el('p', 'warning-text', shown.warning))
  const draft = state.customizing ? state.draft : null
  const run = pressable(off ? 'Working…' : shown.trusted ? ACTION_LABELS.run : ACTION_LABELS.trustAndRun, () => handlers.run(shown), 'action:run', true, 'button small')
  const need = el('p', 'warning-text', ACTION_LABELS.needsInput)
  // Required inputs are checked as the user types, without a repaint.
  const refresh = () => {
    const missing = missingInputs(shown, state.draft, state.customizing)
    setOff(run, off || missing)
    need.hidden = !missing
  }
  if (draft) box.append(customizeForm(shown, draft, off, handlers, refresh))
  else {
    const prompt = el('pre', 'action-prompt', shown.prompt)
    prompt.setAttribute('aria-label', ACTION_LABELS.prompt)
    box.append(el('p', 'muted small', ACTION_LABELS.prompt), prompt)
  }
  box.append(need)
  if (!shown.trusted) box.append(el('p', 'muted small', ACTION_LABELS.trustNote))
  refresh()
  const row = el('div', 'action-row')
  row.append(
    run,
    pressable(state.customizing ? ACTION_LABELS.hideCustomize : ACTION_LABELS.customize, () => handlers.toggleCustomize(), 'action:toggle-customize', off),
    pressable(ACTION_LABELS.cancel, () => handlers.cancel(), 'action:cancel', off)
  )
  box.append(row)
  return box
}

function noticeOf(notice: StartNotice, handlers: Pick<ActionHandlers, 'show'>): HTMLElement {
  const tone = notice.tone === 'neutral' || notice.tone === 'accent' ? 'info' : notice.tone
  const node = el('div', `write-result ${tone}`)
  node.setAttribute('role', notice.tone === 'danger' ? 'alert' : 'status')
  node.append(el('span', '', notice.text))
  const workspace = notice.show
  if (workspace) node.append(pressable(START_LABELS.show, () => handlers.show(workspace), 'action:show', false, 'link-button'))
  return node
}

/**
 * The Actions card: the pull request's custom actions, each with Customize, the preview to check
 * (and trust) before one runs, how the last run went, and the action files with problems. Nothing
 * while the list is on its way, or when no action applies and no action file has a problem.
 */
export function actionsCard(state: ActionsState, handlers: ActionHandlers): HTMLElement | null {
  const { listing } = state
  if (listing.status === 'loading') return null
  const off = state.busy
  const node = card(ACTION_LABELS.heading)
  node.classList.add('actions-card')
  const head = el('div', 'action-row')
  const reload = pressable(ACTION_LABELS.reload, () => handlers.reload(), 'action:reload', off, 'link-button')
  if (listing.status === 'failed') {
    head.append(el('span', 'write-result danger', listing.message), reload)
    node.append(head)
    return node
  }
  const { listed } = listing
  if (listed.actions.length === 0 && listed.problems.length === 0 && !state.notice) return null
  const shown = state.preview
  for (const action of listed.actions) head.append(actionButton(action, off || shown !== null, handlers))
  head.append(reload)
  node.append(head)
  for (const line of blockedLines(listed.actions)) node.append(el('p', 'muted small', line))
  if (off && !shown) {
    const working = el('p', 'muted small', 'Working…')
    working.setAttribute('role', 'status')
    node.append(working)
  }
  if (shown) node.append(previewOf(shown, state, off, handlers))
  if (state.notice) node.append(noticeOf(state.notice, handlers))
  if (listed.problems.length > 0) {
    const toggle = pressable(problemsTitle(listed.problems.length), () => handlers.toggleProblems(), 'action:problems', false, 'link-button')
    toggle.setAttribute('aria-expanded', String(state.problemsOpen))
    node.append(toggle)
    if (state.problemsOpen) {
      const list = el('div', 'action-problems')
      list.append(...problemLines(listed.problems).map(line => el('p', 'muted small', line)))
      node.append(list)
    }
  }
  return node
}
