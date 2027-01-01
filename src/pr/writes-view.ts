import { MERGE_STRATEGY_LABELS, type AutoCompleteOptions, type MergeStrategy } from '../shared/prs'
import type { CompleteOptions } from '../shared/reviews'
import type { Loaded } from './context-view'
import { button, el } from './view'

/** The Complete dialog's choices; they live in the tab only and are never saved to Settings. */
export interface CompleteDraft extends AutoCompleteOptions {
  message: string
  bypass: boolean
  reason: string
}

export interface CompleteModel {
  options: Loaded<CompleteOptions>
  draft: CompleteDraft
  busy: boolean
  /** True while another write on this pull request, as Auto-complete, is still running. */
  otherWrite?: boolean
  /** True when the pull request's source moved on after the tab loaded. */
  moved: boolean
}

export interface CompleteHandlers {
  edit(change: Partial<CompleteDraft>): void
  submit(): void
  cancel(): void
  retry(): void
}

export const COMPLETE_DIALOG = 'complete-dialog'
export const COMPLETE_FIRST_FIELD = 'complete:strategy'
const STRATEGIES = Object.keys(MERGE_STRATEGY_LABELS) as MergeStrategy[]
const MOVED = 'New commits arrived after this tab loaded. Refresh to review them; Azure DevOps refuses to complete the older commit.'

export function draftOf(options: CompleteOptions): CompleteDraft {
  return { ...options.defaults, message: options.message, bypass: false, reason: '' }
}

/** Why Complete can't be pressed yet, or null when it can. */
export function completeBlocked(model: CompleteModel): string | null {
  if (model.options.status !== 'ready') return 'Loading…'
  if (model.busy) return 'Completing…'
  if (model.otherWrite) return 'Wait for the other change to this pull request to finish.'
  if (model.options.value.canBypass && model.draft.bypass && model.draft.reason.trim() === '') return 'Give a reason for bypassing the branch policies.'
  return null
}

export function completeDialog(model: CompleteModel, handlers: CompleteHandlers): HTMLElement {
  const panel = el('div', `card ${COMPLETE_DIALOG}`)
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', 'Complete pull request')
  const blocked = completeBlocked(model)
  const submit = () => {
    if (completeBlocked(model) === null) handlers.submit()
  }
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      handlers.cancel()
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      event.stopPropagation()
      submit()
    }
  })
  const { options } = model
  panel.append(el('h2', 'card-title', options.status === 'ready' ? `Complete into ${options.value.target}` : 'Complete'))
  const cancel = button('Cancel', handlers.cancel, 'button secondary small')
  cancel.dataset.key = 'complete:cancel'
  if (options.status === 'loading') {
    panel.append(el('p', 'muted small', 'Loading the completion options…'), row(cancel))
    return panel
  }
  if (options.status === 'failed') {
    const retry = button('Retry', handlers.retry, 'button secondary small')
    retry.dataset.key = 'complete:retry'
    panel.append(el('p', 'write-result danger', options.message), row(retry, cancel))
    return panel
  }
  const { draft, busy } = model
  const edit = (change: Partial<CompleteDraft>) => {
    if (!busy) handlers.edit(change)
  }
  const strategy = el('select', 'input')
  strategy.dataset.key = COMPLETE_FIRST_FIELD
  for (const each of STRATEGIES) {
    const option = el('option', '', MERGE_STRATEGY_LABELS[each])
    option.value = each
    if (each === draft.mergeStrategy) option.selected = true
    strategy.append(option)
  }
  strategy.value = draft.mergeStrategy
  if (busy) strategy.setAttribute('aria-disabled', 'true')
  strategy.addEventListener('change', () => {
    if (busy) strategy.value = draft.mergeStrategy
    else edit({ mergeStrategy: strategy.value as MergeStrategy })
  })
  panel.append(field('complete-strategy', 'Merge type', strategy))
  panel.append(
    check('Delete source branch', 'complete:delete', draft.deleteSourceBranch, busy, on => edit({ deleteSourceBranch: on })),
    check('Complete linked work items', 'complete:transition', draft.transitionWorkItems, busy, on => edit({ transitionWorkItems: on }))
  )
  const message = area('complete:message', draft.message, 3, busy, text => edit({ message: text }))
  panel.append(field('complete-message', 'Merge commit message', message))
  if (options.value.canBypass) {
    panel.append(check('Bypass branch policies', 'complete:bypass', draft.bypass, busy, on => edit({ bypass: on })))
    if (draft.bypass) {
      const reason = area('complete:reason', draft.reason, 2, busy, text => edit({ reason: text }))
      reason.required = true
      reason.setAttribute('aria-required', 'true')
      panel.append(field('complete-reason', 'Reason for bypassing (required)', reason))
    }
  }
  if (model.moved) panel.append(el('p', 'warning-text', MOVED))
  const go = button(busy ? 'Completing…' : 'Complete', submit, 'button small')
  go.dataset.key = 'complete:submit'
  if (blocked !== null) {
    go.setAttribute('aria-disabled', 'true')
    go.title = blocked
  }
  panel.append(row(go, cancel), el('p', 'muted small', 'Ctrl/Cmd+Enter completes · Esc cancels'))
  return panel
}

function row(...nodes: HTMLElement[]): HTMLElement {
  const node = el('div', 'action-row')
  node.append(...nodes)
  return node
}

function field(id: string, label: string, control: HTMLElement): HTMLElement {
  const wrap = el('div', 'action-field')
  const title = el('label', '', label)
  title.setAttribute('for', id)
  control.id = id
  wrap.append(title, control)
  return wrap
}

function area(key: string, value: string, rows: number, busy: boolean, change: (text: string) => void): HTMLTextAreaElement {
  const node = el('textarea', 'input')
  node.dataset.key = key
  node.rows = rows
  node.value = value
  node.readOnly = busy
  node.addEventListener('input', () => change(node.value))
  return node
}

function check(label: string, key: string, checked: boolean, busy: boolean, change: (on: boolean) => void): HTMLElement {
  const wrap = el('label', 'handback-check')
  const box = el('input')
  box.type = 'checkbox'
  box.dataset.key = key
  box.checked = checked
  if (busy) box.setAttribute('aria-disabled', 'true')
  box.addEventListener('change', () => {
    if (busy) box.checked = checked
    else change(box.checked)
  })
  wrap.append(box, el('span', '', label))
  return wrap
}
