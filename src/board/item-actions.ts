import {
  ACTION_LABELS,
  actionNotice,
  agentLine,
  blockedLines,
  buttonHint,
  contextLine,
  customOf,
  draftOf,
  EFFORT_DEFAULT,
  effortHint,
  effortOptions,
  fileDraftOf,
  modelOptions,
  modelPicked,
  placeLine,
  problemLines,
  problemsTitle,
  WORKSPACE_LABELS,
  editDraft,
  type ActionDraft,
  type DraftChange,
  type FormOption
} from '../shared/action-flow'
import { targetKey, type ActionButton, type ActionList, type ActionPreview, type ActionPreviewInput, type ActionResult, type ActionRunInput, type ActionTarget, type ActionWorkspace } from '../shared/actions'
import { messageOf } from '../shared/messages'
import { alsoOf, pickOf, START_LABELS, type StartNotice } from '../shared/start-flow'
import type { StartRefused, WorkspaceRef } from '../shared/work'
import { icon } from './icons'
import { marked } from './item-paint'
import { button, el } from './render'
import type { StartState } from './start'

export interface ActionRequests {
  actions(input: { target: ActionTarget }): Promise<ActionList>
  previewAction(input: ActionPreviewInput): Promise<ActionPreview | StartRefused>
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
  /** Customize is open on the preview. */
  customizing: boolean
  /** The Customize form's values; edits change it in place, without a repaint. */
  draft: ActionDraft | null
  /** The target the open preview runs on; a failed test's button narrows the strip's target. */
  pressed: ActionTarget | null
}

export type { DraftChange }

export interface ItemActions {
  state(): ActionsState
  /** Follows the item's target, which gains or loses a repository as its workspace and picked repo change. */
  follow(target: ActionTarget | null): void
  /** `fresh` reads Orca's model lists again too. */
  reload(fresh?: boolean): Promise<void>
  /** Runs the action, after a preview when it needs one; `on` narrows the target. */
  press(action: ActionButton, on?: ActionTarget): Promise<void>
  /** Opens the preview with Customize. */
  customize(action: ActionButton, on?: ActionTarget): Promise<void>
  toggleCustomize(): void
  edit(change: DraftChange): void
  /** Previews again with the form's values. */
  update(): Promise<void>
  /** Fills the form with the action file's values and previews again. */
  reset(): Promise<void>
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
  created?(workspace: WorkspaceRef): void
  /** An action ran, so the agent may hand a draft back. */
  ran?(): void
}

export interface ActionHandlers {
  reload(): void
  press(action: ActionButton): void
  customize(action: ActionButton): void
  toggleCustomize(): void
  edit(change: DraftChange): void
  update(): void
  reset(): void
  run(preview: ActionPreview): void
  cancel(): void
  show(workspace: WorkspaceRef): void
  toggleProblems(): void
}

export interface StripOptions {
  /** Why a button can't run right now, beyond what the worker says. */
  blocks?(action: ActionButton): string | null
  heading?: string
}

export function actionHandlersOf(actions: () => ItemActions | null): ActionHandlers {
  return {
    reload: () => void actions()?.reload(true),
    press: action => void actions()?.press(action),
    customize: action => void actions()?.customize(action),
    toggleCustomize: () => actions()?.toggleCustomize(),
    edit: change => actions()?.edit(change),
    update: () => void actions()?.update(),
    reset: () => void actions()?.reset(),
    run: shown => void actions()?.run(shown, !shown.trusted),
    cancel: () => actions()?.cancel(),
    show: workspace => void actions()?.show(workspace),
    toggleProblems: () => actions()?.toggleProblems()
  }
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
  let current: ActionsState = { listing: { status: 'loading' }, preview: null, notice: null, busy: false, problemsOpen: false, customizing: false, draft: null, pressed: null }
  let target: ActionTarget | null = null
  let ticket = 0
  let disposed = false
  const closed = { preview: null, customizing: false, draft: null, pressed: null } as const

  function update(patch: Partial<ActionsState>): void {
    if (disposed) return
    current = { ...current, ...patch }
    deps.changed()
  }

  async function reload(fresh = false): Promise<void> {
    const asked = target
    if (!asked) return
    const mine = ++ticket
    let listing: ActionListing
    try {
      listing = { status: 'ready', listed: await requests.actions({ target: asked, ...(fresh ? { fresh } : {}) }) }
    } catch (error) {
      listing = { status: 'failed', message: messageOf(error) }
    }
    if (mine === ticket) update({ listing, ...(listing.status === 'ready' ? {} : closed) })
  }

  async function act(work: (asked: ActionTarget) => Promise<void>): Promise<void> {
    const asked = target
    if (!asked || current.busy) return
    update({ busy: true, notice: null })
    try {
      await work(asked)
    } catch (error) {
      update({ notice: { tone: 'danger', text: messageOf(error) } })
    } finally {
      update({ busy: false })
    }
  }

  function runOn(action: { key: string; hash: string; title: string }, trust: boolean, on: ActionTarget | null): Promise<void> {
    return act(async asked => {
      const { preview, draft, customizing } = current
      const custom = customizing && draft && preview?.key === action.key ? customOf(draft, preview.customize) : undefined
      const input: ActionRunInput = { target: on ?? current.pressed ?? asked, key: action.key, hash: action.hash, ...(trust ? { trust } : {}), ...(custom ? { custom } : {}) }
      const result = await requests.runAction(input)
      if (result.status === 'refused' && current.preview) update({ notice: actionNotice(action.title, result) })
      else update({ ...closed, notice: actionNotice(action.title, result) })
      if ('workspace' in result && result.status !== 'sent') deps.created?.(result.workspace)
      if (trust || custom || result.status !== 'sent') void reload()
      if (result.status !== 'refused') deps.ran?.()
    })
  }

  function open(action: ActionButton, on: ActionTarget | undefined, customizing: boolean): Promise<void> {
    return act(async asked => {
      const pressed = on ?? asked
      const shown = await requests.previewAction({ target: pressed, key: action.key })
      if ('status' in shown) update({ notice: { tone: shown.tone, text: shown.message } })
      else update({ preview: shown, pressed: on ?? null, customizing, draft: draftOf(shown) })
    })
  }

  function again(draft: ActionDraft): Promise<void> {
    return act(async asked => {
      const { preview } = current
      if (!preview) return
      const custom = customOf(draft, preview.customize)
      const shown = await requests.previewAction({ target: current.pressed ?? asked, key: preview.key, custom })
      if ('status' in shown) update({ notice: { tone: shown.tone, text: shown.message }, draft: { ...draft } })
      else update({ preview: shown, draft: draftOf(shown, draft) })
    })
  }

  return {
    state: () => current,
    follow(next) {
      if (!next || (target && targetKey(target) === targetKey(next))) return
      target = next
      if (current.preview) update(closed)
      void reload()
    },
    reload,
    press(action, on) {
      if (action.needsInput) return open(action, on, true)
      if (!action.confirm && action.warning === null) return runOn(action, false, on ?? null)
      return open(action, on, false)
    },
    customize: (action, on) => open(action, on, true),
    toggleCustomize: () => update({ customizing: !current.customizing }),
    edit(change) {
      if (!current.draft) return
      editDraft(current.draft, change)
      // These picks show or hide other fields.
      if (change.field === 'pickModel' || change.field === 'effort') update({ draft: { ...current.draft } })
    },
    update: () => (current.draft ? again(current.draft) : Promise.resolve()),
    reset: () => (current.preview ? again(fileDraftOf(current.preview)) : Promise.resolve()),
    run: (action, trust) => runOn(action, trust, null),
    cancel: () => update(closed),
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
    }
  }
}

/**
 * The object's action buttons, each with a Customize button beside it, and the prompt to check
 * before one runs. Nothing while the list is on its way, or when no action applies and no action
 * file has a problem.
 */
export function actionsSection(state: ActionsState, handlers: ActionHandlers, disabled: boolean, options: StripOptions = {}): HTMLElement | null {
  const { listing } = state
  if (listing.status === 'loading') return null
  if (listing.status === 'failed') return noticeOf({ tone: 'warning', text: listing.message }, handlers)
  const { listed } = listing
  if (listed.actions.length === 0 && listed.problems.length === 0 && !state.notice) return null
  const off = disabled || state.busy
  const shown = state.preview
  const node = el('section', 'item-actions')
  node.setAttribute('aria-label', options.heading ?? ACTION_LABELS.heading)
  const head = el('div', 'item-actions-head')
  const reload = marked('reload', button('', () => handlers.reload(), 'icon-button'), off)
  reload.setAttribute('aria-label', ACTION_LABELS.reload)
  reload.title = ACTION_LABELS.reload
  reload.append(icon('refresh'))
  head.append(el('span', 'muted', options.heading ?? ACTION_LABELS.heading), reload)
  node.append(head)
  if (listed.actions.length > 0) {
    const row = el('div', 'action-buttons')
    const blockedOf = (action: ActionButton) => action.blocked ?? options.blocks?.(action) ?? null
    for (const action of listed.actions) row.append(actionButton(action, blockedOf(action), off || shown !== null, handlers))
    node.append(row)
  }
  for (const line of blockedLines(listed.actions)) node.append(el('p', 'muted', line))
  if (shown) node.append(previewOf(shown, state, off, handlers))
  if (state.notice) node.append(noticeOf(state.notice, handlers))
  if (listed.problems.length > 0) node.append(...problemsOf(listed, state.problemsOpen, handlers))
  return node
}

/** An action's button and its Customize button, for any strip that lists actions. */
export function actionButton(action: ActionButton, blocked: string | null, off: boolean, handlers: Pick<ActionHandlers, 'press' | 'customize'>, label = action.title): HTMLElement {
  const group = el('span', 'action-group')
  const pressable = marked(`action:${action.key}`, button(label, () => handlers.press(action), 'button secondary'), off || blocked !== null)
  const hint = buttonHint(action, blocked)
  if (hint) pressable.title = hint
  if (action.choices) pressable.classList.add('customized')
  const tune = marked(`customize:${action.key}`, button('', () => handlers.customize(action), 'button secondary action-tune'), off || blocked !== null)
  tune.setAttribute('aria-label', ACTION_LABELS.customizeAction(action.title))
  tune.title = ACTION_LABELS.customizeAction(action.title)
  tune.append(icon('tune'))
  group.append(pressable, tune)
  return group
}

function previewOf(shown: ActionPreview, state: ActionsState, off: boolean, handlers: ActionHandlers): HTMLElement {
  const box = el('div', `notice action-preview${shown.trusted ? '' : ' warning'}`)
  box.append(el('strong', '', shown.title), el('p', '', agentLine(shown.agent, shown.agentName)), el('p', 'muted', placeLine(shown.place, shown.also)), el('p', 'muted', contextLine(shown.context)))
  if (shown.warning) box.append(el('p', 'warning-text', shown.warning))
  const draft = state.customizing ? state.draft : null
  if (draft) box.append(customizeForm(shown, draft, off, handlers))
  else {
    const prompt = el('pre', 'action-prompt', shown.prompt)
    prompt.setAttribute('aria-label', ACTION_LABELS.prompt)
    box.append(el('p', 'muted', ACTION_LABELS.prompt), prompt)
  }
  if (!shown.trusted) box.append(el('p', 'muted', ACTION_LABELS.trustNote))
  const missing = state.customizing && shown.customize.missing.some(name => (state.draft?.inputs[name] ?? '').trim() === '')
  const row = el('div', 'action-buttons')
  row.append(
    marked('run', button(shown.trusted ? ACTION_LABELS.run : ACTION_LABELS.trustAndRun, () => handlers.run(shown)), off || (!state.customizing && shown.customize.missing.length > 0) || missing),
    marked('toggle-customize', button(state.customizing ? ACTION_LABELS.hideCustomize : ACTION_LABELS.customize, () => handlers.toggleCustomize(), 'button secondary'), off),
    marked('cancel', button(ACTION_LABELS.cancel, () => handlers.cancel(), 'button secondary'), off)
  )
  box.append(row)
  return box
}

function customizeForm(shown: ActionPreview, draft: ActionDraft, off: boolean, handlers: ActionHandlers): HTMLElement {
  const { customize } = shown
  const form = el('div', 'action-customize')
  const id = (name: string) => `action-${shown.key.replace(/[^A-Za-z0-9_-]/g, '-')}-${name}`
  const field = (name: string, label: string, control: HTMLElement, hint?: string) => {
    const wrap = el('div', 'action-field')
    const title = el('label', '', label)
    title.setAttribute('for', id(name))
    control.id = id(name)
    wrap.append(title, control)
    if (hint) wrap.append(el('span', 'muted', hint))
    form.append(wrap)
  }
  const pick = (name: string, values: readonly string[], value: string, labels: (value: string) => string, change: (value: string) => void) => {
    const select = marked(name, el('select', 'input'), off)
    for (const each of new Set([value, ...values])) {
      const option = el('option', '', labels(each))
      option.value = each
      if (each === value) option.selected = true
      select.append(option)
    }
    select.value = value
    select.addEventListener('change', () => change(select.value))
    return select
  }
  const text = (name: string, value: string, change: (value: string) => void, list?: string[]) => {
    const input = marked(name, el('input', 'input'), off)
    input.type = 'text'
    input.value = value
    input.addEventListener('input', () => change(input.value))
    if (list && list.length > 0) {
      const options = el('datalist')
      options.id = `${id(name)}-list`
      for (const each of list) {
        const option = el('option')
        option.value = each
        options.append(option)
      }
      input.setAttribute('list', options.id)
      form.append(options)
    }
    return input
  }
  const area = (name: string, value: string, rows: number, change: (value: string) => void) => {
    const box = marked(name, el('textarea', 'input'), off)
    box.rows = rows
    box.value = value
    box.addEventListener('input', () => change(box.value))
    return box
  }

  field('cli', ACTION_LABELS.cli, pick('cli', customize.clis, draft.cli, each => each, value => {
    handlers.edit({ field: 'cli', value })
    handlers.update()
  }))
  const choose = (name: string, options: FormOption[], value: string, change: (value: string) => void) => {
    const select = marked(name, el('select', 'input'), off)
    for (const each of options) {
      const option = el('option', '', each.label)
      option.value = each.value
      if (each.value === value) option.selected = true
      select.append(option)
    }
    select.value = value
    select.addEventListener('change', () => change(select.value))
    return select
  }
  field('model', ACTION_LABELS.model, choose('model', modelOptions(customize, draft), modelPicked(draft), value => handlers.edit({ field: 'pickModel', value, models: customize.models })))
  if (draft.modelTyped) field('model-id', ACTION_LABELS.modelTyped, text('model-id', draft.model, value => handlers.edit({ field: 'model', value })), ACTION_LABELS.modelTypedHint)
  const efforts = draft.modelTyped ? null : effortOptions(customize, draft)
  if (efforts) field('effort', ACTION_LABELS.effort, choose('effort', efforts, draft.effort || EFFORT_DEFAULT, value => handlers.edit({ field: 'effort', value })), effortHint(customize, draft) ?? undefined)
  field('agent', ACTION_LABELS.agentName, text('agent', draft.agentName, value => handlers.edit({ field: 'agentName', value }), customize.agents[draft.cli] ?? []), ACTION_LABELS.agentHint)
  if (customize.workspaces.length > 1)
    field('workspace', ACTION_LABELS.workspace, pick('workspace', customize.workspaces, draft.workspace, each => WORKSPACE_LABELS[each as ActionWorkspace] ?? each, value => {
      handlers.edit({ field: 'workspace', value })
      handlers.update()
    }))
  if (customize.branch !== null) field('branch', ACTION_LABELS.branch, text('branch', draft.branch, value => handlers.edit({ field: 'branch', value })))
  for (const input of customize.inputDefs) {
    const value = draft.inputs[input.name] ?? ''
    const label = input.required ? `${input.title} *` : input.title
    const control = input.options
      ? pick(`input-${input.name}`, input.required ? input.options : ['', ...input.options], value, each => each || '—', next => handlers.edit({ field: 'input', name: input.name, value: next }))
      : area(`input-${input.name}`, value, 2, next => handlers.edit({ field: 'input', name: input.name, value: next }))
    field(`input-${input.name}`, label, control)
  }
  field('extra', ACTION_LABELS.extra, area('extra', draft.extra, 3, value => handlers.edit({ field: 'extra', value })), ACTION_LABELS.extraHint)
  field('prompt', ACTION_LABELS.prompt, area('prompt', draft.prompt, 10, value => handlers.edit({ field: 'prompt', value })), draft.promptEdited ? ACTION_LABELS.editedPrompt : undefined)
  const row = el('div', 'action-buttons')
  row.append(
    marked('update', button(ACTION_LABELS.update, () => handlers.update(), 'button secondary'), off),
    marked('reset', button(ACTION_LABELS.resetFile, () => handlers.reset(), 'button secondary'), off)
  )
  form.append(row)
  return form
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
