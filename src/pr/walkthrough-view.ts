import { renderRich } from '../board/rich-text'
import type { ChangedFile, FileDiff } from '../shared/reviews'
import type { CriterionStatus, FlagKind, Walkthrough, WalkthroughFlag, WalkthroughHunk, WalkthroughState, WalkthroughStep } from '../shared/walkthrough'
import type { Loaded } from './context-view'
import { parseDiff, type DiffRow } from './diff-model'
import { diffTable } from './files-view'
import { button, card, el } from './view'

/** The walkthrough section's state, kept in the tab's `State` so a repaint redraws it the same. */
export interface WalkModel {
  /** What the worker last said; null before the first read. */
  read: Loaded<WalkthroughState> | null
  /** A start, cancel or show request is on its way. */
  busy: boolean
  /** Understood steps the reader unfolded again. */
  open: ReadonlySet<number>
  /** Steps whose Understood tick is being saved, with the tick asked for. */
  saving: ReadonlyMap<number, boolean>
  /** The step j and k last moved to. */
  current: number | null
  /** Starting a walkthrough also starts the pull request's Run. */
  alsoRun: boolean
}

export interface WalkHandlers {
  start(): void
  alsoRun(on: boolean): void
  cancel(): void
  show(): void
  reread(): void
  understood(step: number, on: boolean): void
  setOpen(step: number, open: boolean): void
  /** Opens the file in Files, at the line when there is one. */
  view(file: string, line: number | null): void
  open(url: string): void
  /** The changed file a walkthrough path names, or null when the pull request doesn't change it. */
  fileOf(path: string): ChangedFile | null
  /** The diff for a hunk; asking starts the read. */
  diff(file: ChangedFile, hunk: WalkthroughHunk): Loaded<FileDiff>
}

/** Unchanged lines shown around a step's range. */
export const HUNK_CONTEXT = 2

export const START_LABEL = 'Walk me through this pull request'
export const AGAIN_LABEL = 'Walk me through again'
export const ALSO_RUN_LABEL = 'Also run it'

const CRITERION: Record<CriterionStatus, { label: string; glyph: string }> = {
  met: { label: 'Met', glyph: '✓' },
  partial: { label: 'Partial', glyph: '◐' },
  'not-addressed': { label: 'Not addressed', glyph: '✕' }
}

const FLAG: Record<FlagKind, string> = { risk: 'Risk', question: 'Question', outOfScope: 'Out of scope' }

export function runningLine(state: WalkthroughState): string {
  const agent = state.agent ?? 'The agent'
  return state.workspaceName ? `${agent} is writing the walkthrough in ${state.workspaceName}…` : `${agent} is writing the walkthrough…`
}

export function outdatedLine(state: WalkthroughState): string {
  const n = state.newCommits
  if (n === undefined || n <= 0) return 'Made for an earlier version — the pull request has new commits'
  return `Made for an earlier version — ${n} new commit${n === 1 ? '' : 's'}`
}

export function progressLine(understood: number, steps: number): string {
  return `${understood} of ${steps} step${steps === 1 ? '' : 's'} understood`
}

/** A walkthrough path as the pull request writes it, with a leading slash. */
export function normalPath(path: string): string {
  const trimmed = path.trim().replace(/\\/g, '/')
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

/**
 * The rows covering new lines `start..end` with `context` lines around them. A removed line belongs
 * just before the new line that follows it, so removals inside the range show and those around it don't.
 */
export function rowsInRange(rows: readonly DiffRow[], start: number, end: number, context = HUNK_CONTEXT): DiffRow[] {
  const low = Math.min(start, end) - context
  const high = Math.max(start, end) + context
  const out: DiffRow[] = []
  let next: number | null = null
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]
    if (row.kind === 'hunk') continue
    if (row.new !== null) next = row.new
    const at = row.new ?? (next === null ? Infinity : next - 0.5)
    if (at >= low && at <= high) out.push(row)
  }
  return out.reverse()
}

function pressable(label: string, onClick: () => void, key: string, off: boolean, className = 'button secondary small'): HTMLButtonElement {
  const node = button(label, () => {
    if (node.getAttribute('aria-disabled') !== 'true') onClick()
  }, className)
  node.dataset.key = key
  if (off) node.setAttribute('aria-disabled', 'true')
  return node
}

/** The "Also run it" choice next to a Walk me through button. */
export function alsoRunCheck(on: boolean, busy: boolean, change: (on: boolean) => void, key: string): HTMLElement {
  const check = el('label', 'handback-check')
  const box = el('input')
  box.type = 'checkbox'
  box.dataset.key = key
  box.checked = on
  if (busy) box.setAttribute('aria-disabled', 'true')
  box.addEventListener('change', () => {
    if (box.getAttribute('aria-disabled') === 'true') box.checked = on
    else change(box.checked)
  })
  check.title = "Once the walkthrough starts, start this pull request's Run too, with your Install choice"
  check.append(box, el('span', '', ALSO_RUN_LABEL))
  return check
}

function startRow(button: HTMLElement, model: WalkModel, handlers: WalkHandlers, key: string): HTMLElement {
  const row = el('div', 'action-row')
  row.append(button, alsoRunCheck(model.alsoRun, model.busy, handlers.alsoRun, key))
  return row
}

function rich(markdown: string, open: (url: string) => void, className = 'rich'): HTMLElement {
  const node = el('div', className)
  node.append(renderRich(markdown, open))
  return node
}

function status(text: string, className: string): HTMLElement {
  const node = el('p', className, text)
  node.setAttribute('role', 'status')
  return node
}

function emptyPart(model: WalkModel, handlers: WalkHandlers): HTMLElement {
  const node = el('section', 'card walk-empty')
  node.append(
    el('div', 'walk-empty-mark', '🧭'),
    el('h2', 'walk-empty-title', 'A guided tour of this pull request'),
    el(
      'p',
      'muted',
      'Your default agent reads the changes and the linked work items — the Task, its Product Backlog Item and the PBI’s other tasks — and writes a step-by-step walkthrough: what each change does, why, and how it serves the work item. It runs in a local workspace on the pull request’s source branch, created in Orca when you have none.'
    ),
    startRow(pressable(START_LABEL, handlers.start, 'walk-start', model.busy, 'button'), model, handlers, 'walk-also-run')
  )
  return node
}

function runningPart(state: WalkthroughState, model: WalkModel, handlers: WalkHandlers): HTMLElement {
  const node = el('div', 'walk-notice running')
  const text = el('div', 'walk-notice-text')
  text.append(el('span', 'walk-spinner'), status(runningLine(state), 'walk-notice-line'))
  const row = el('div', 'action-row')
  row.append(pressable('Show workspace', handlers.show, 'walk-show', false), pressable('Stop waiting', handlers.cancel, 'walk-cancel', model.busy))
  node.append(text, row)
  return node
}

function failedPart(state: WalkthroughState, model: WalkModel, handlers: WalkHandlers): HTMLElement {
  const node = el('div', 'walk-notice failed')
  node.setAttribute('role', 'alert')
  const text = el('div', 'walk-notice-text')
  text.append(el('strong', '', 'The walkthrough couldn’t be read.'), el('span', 'walk-problem', state.problem ?? 'The agent’s answer wasn’t a valid walkthrough.'))
  node.append(text, pressable('Try again', handlers.start, 'walk-retry', model.busy, 'button small'))
  return node
}

function outdatedPart(state: WalkthroughState, model: WalkModel, handlers: WalkHandlers): HTMLElement {
  const node = el('div', 'walk-notice outdated')
  node.append(status(outdatedLine(state), 'walk-notice-line'), pressable(AGAIN_LABEL, handlers.start, 'walk-again-top', model.busy, 'button small'))
  return node
}

function criteriaPart(walkthrough: Walkthrough, handlers: WalkHandlers): HTMLElement | null {
  if (walkthrough.criteria.length === 0) return null
  const list = el('ul', 'walk-criteria')
  for (const criterion of walkthrough.criteria) {
    const { label, glyph } = CRITERION[criterion.status]
    const item = el('li', `walk-criterion ${criterion.status}`)
    const badge = el('span', `walk-badge ${criterion.status}`)
    badge.append(el('span', 'walk-badge-glyph', glyph), document.createTextNode(label))
    const text = el('div', 'walk-criterion-text')
    text.append(rich(criterion.text, handlers.open))
    if (criterion.note) text.append(rich(criterion.note, handlers.open, 'rich muted small'))
    item.append(badge, text)
    list.append(item)
  }
  const met = walkthrough.criteria.filter(criterion => criterion.status === 'met').length
  const title = el('h2', 'card-title', 'Acceptance criteria')
  title.append(el('span', 'walk-count', `${met}/${walkthrough.criteria.length} met`))
  const node = el('section', 'card')
  node.append(title, list)
  return node
}

function progressPart(understood: number, steps: number): HTMLElement {
  const node = el('div', 'walk-progress')
  const bar = el('div', 'walk-bar')
  bar.setAttribute('role', 'progressbar')
  bar.setAttribute('aria-valuemin', '0')
  bar.setAttribute('aria-valuemax', String(steps))
  bar.setAttribute('aria-valuenow', String(understood))
  const fill = el('div', 'walk-bar-fill')
  fill.style.width = `${steps === 0 ? 0 : Math.round((understood / steps) * 100)}%`
  bar.append(fill)
  node.append(el('span', 'walk-progress-line', progressLine(understood, steps)), bar)
  return node
}

function rangeText(hunk: WalkthroughHunk): string {
  return hunk.startLine === hunk.endLine ? `line ${hunk.startLine}` : `lines ${hunk.startLine}–${hunk.endLine}`
}

function hunkPart(hunk: WalkthroughHunk, handlers: WalkHandlers): HTMLElement {
  const node = el('div', 'walk-hunk')
  const head = el('div', 'walk-hunk-head')
  const file = handlers.fileOf(hunk.file)
  const path = el('span', 'walk-hunk-path', normalPath(hunk.file))
  path.title = normalPath(hunk.file)
  head.append(path, el('span', 'muted small', rangeText(hunk)))
  node.append(head)
  if (!file) {
    node.append(el('p', 'walk-hunk-note muted small', "This file isn't in the pull request's changes."))
    return node
  }
  const link = button('View in Files', () => handlers.view(file.path, hunk.startLine), 'link-button walk-view')
  link.dataset.key = `walk-view:${file.path}:${hunk.startLine}`
  head.append(link)
  const loaded = handlers.diff(file, hunk)
  if (loaded.status === 'loading') node.append(el('p', 'walk-hunk-note muted small', 'Loading the lines…'))
  else if (loaded.status === 'failed') node.append(el('p', 'walk-hunk-note danger small', loaded.message))
  else if (loaded.value.text === null) node.append(el('p', 'walk-hunk-note muted small', loaded.value.message ?? 'This diff can’t be shown.'))
  else {
    const rows = rowsInRange(parseDiff(loaded.value.text), hunk.startLine, hunk.endLine)
    if (rows.length === 0) node.append(el('p', 'walk-hunk-note muted small', 'These lines aren’t in the diff.'))
    else {
      const scroll = el('div', 'walk-diff')
      scroll.append(diffTable(rows, file.path))
      node.append(scroll)
    }
  }
  return node
}

function stepPart(step: WalkthroughStep, index: number, model: WalkModel, understood: boolean, handlers: WalkHandlers): HTMLElement {
  const open = !understood || model.open.has(index)
  const node = el('section', `card walk-step${understood ? ' understood' : ''}${open ? '' : ' folded'}${model.current === index ? ' current' : ''}`)
  node.dataset.step = String(index)
  const head = el('div', 'walk-step-head')
  const number = el('span', 'walk-number', understood ? '✓' : String(index + 1))
  number.setAttribute('aria-hidden', 'true')
  const title = el('h3', 'walk-step-title')
  if (understood) {
    const toggle = button('', () => handlers.setOpen(index, !open), 'walk-step-toggle')
    toggle.dataset.key = `walk-toggle:${index}`
    toggle.setAttribute('aria-expanded', String(open))
    toggle.append(el('span', 'walk-sr', `Step ${index + 1}: `), document.createTextNode(step.title), el('span', `walk-chev${open ? ' open' : ''}`, '›'))
    title.append(toggle)
  } else title.append(el('span', 'walk-sr', `Step ${index + 1}: `), document.createTextNode(step.title))
  const check = el('label', 'walk-check')
  const box = el('input')
  box.type = 'checkbox'
  box.dataset.key = `walk-understood:${index}`
  box.checked = understood
  const saving = model.saving.has(index)
  if (saving) box.setAttribute('aria-disabled', 'true')
  box.addEventListener('change', () => {
    if (box.getAttribute('aria-disabled') === 'true') box.checked = understood
    else handlers.understood(index, box.checked)
  })
  check.append(box, el('span', '', 'Understood'))
  head.append(number, title, check)
  node.append(head)
  if (!open) return node
  const parts = el('div', 'walk-step-body')
  const part = (label: string, text: string) => {
    if (text.trim() === '') return
    const block = el('div', 'walk-part')
    block.append(el('div', 'walk-part-label', label), rich(text, handlers.open))
    parts.append(block)
  }
  part('What', step.what)
  part('Why', step.why)
  part('How it ties to the work item', step.ties)
  if (step.hunks.length > 0) {
    const hunks = el('div', 'walk-hunks')
    hunks.append(...step.hunks.map(hunk => hunkPart(hunk, handlers)))
    parts.append(hunks)
  }
  node.append(parts)
  return node
}

function flagPart(flag: WalkthroughFlag, index: number, handlers: WalkHandlers): HTMLElement {
  const item = el('li', `walk-flag ${flag.kind}`)
  item.append(el('span', `walk-badge ${flag.kind}`, FLAG[flag.kind]))
  const text = el('div', 'walk-flag-text')
  text.append(rich(flag.text, handlers.open))
  if (flag.file) {
    const where = flag.line === null ? normalPath(flag.file) : `${normalPath(flag.file)}:${flag.line}`
    const file = handlers.fileOf(flag.file)
    if (file) {
      const link = button(where, () => handlers.view(file.path, flag.line), 'link-button walk-flag-file')
      link.dataset.key = `walk-flag:${index}`
      link.title = 'View in Files'
      text.append(link)
    } else text.append(el('span', 'walk-flag-file muted', where))
  }
  item.append(text)
  return item
}

function flagsPart(flags: readonly WalkthroughFlag[], handlers: WalkHandlers): HTMLElement | null {
  if (flags.length === 0) return null
  const list = el('ul', 'walk-flags')
  list.append(...flags.map((flag, index) => flagPart(flag, index, handlers)))
  const node = el('section', 'card')
  node.append(el('h2', 'card-title', 'Flags'), list)
  return node
}

function walkthroughPart(walkthrough: Walkthrough, state: WalkthroughState, model: WalkModel, handlers: WalkHandlers): HTMLElement[] {
  const understood = new Set(state.understood.filter(step => step >= 0 && step < walkthrough.steps.length))
  const parts: HTMLElement[] = []
  const summary = el('section', 'card walk-summary')
  summary.append(el('h2', 'card-title', 'Summary'), rich(walkthrough.summary, handlers.open))
  parts.push(summary)
  const criteria = criteriaPart(walkthrough, handlers)
  if (criteria) parts.push(criteria)
  if (walkthrough.steps.length > 0) {
    parts.push(progressPart(understood.size, walkthrough.steps.length))
    const steps = el('div', 'walk-steps')
    steps.append(...walkthrough.steps.map((step, index) => stepPart(step, index, model, understood.has(index), handlers)))
    parts.push(steps)
  }
  const flags = flagsPart(walkthrough.flags, handlers)
  if (flags) parts.push(flags)
  if (state.status !== 'running') {
    const again = el('div', 'walk-footer')
    again.append(startRow(pressable(AGAIN_LABEL, handlers.start, 'walk-again', model.busy), model, handlers, 'walk-also-run'))
    parts.push(again)
  }
  return parts
}

/** The Walkthrough section: start one, watch it being written, or read it step by step. */
export function walkthroughSection(model: WalkModel, handlers: WalkHandlers): HTMLElement {
  const node = el('div', 'walkthrough')
  const read = model.read
  if (read === null || read.status === 'loading') {
    node.append(el('p', 'muted pad', 'Reading the walkthrough…'))
    return node
  }
  if (read.status === 'failed') {
    const failure = el('div', 'pad failure')
    failure.append(el('p', '', read.message), pressable('Try again', handlers.reread, 'walk-reread', false, 'button small'))
    node.append(failure)
    return node
  }
  const state = read.value
  const walkthrough = state.walkthrough
  if (state.status === 'running') node.append(runningPart(state, model, handlers))
  else if (state.status === 'failed') node.append(failedPart(state, model, handlers))
  else if (walkthrough && state.outdated) node.append(outdatedPart(state, model, handlers))
  if (walkthrough) node.append(...walkthroughPart(walkthrough, state, model, handlers))
  else if (state.status === 'none' || state.status === 'ready') node.append(emptyPart(model, handlers))
  return node
}
