import { ageText } from '../board/age'
import { renderRich } from '../board/rich-text'
import type { CheckStatus, Part, PrCheck, PrCommits, PrContext, PrWorkItem, PrWorkItemRef } from '../shared/reviews'
import { button, card, el } from './view'

/** A part of the tab read on its own: not asked yet or loading, read, or failed. */
export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'failed'; message: string }

export interface ContextHandlers {
  open(url: string): void
  copy(text: string, what: string): void
  retry(): void
  now(): number
  locale: string
  /** Whether a work item's details are unfolded, so a redraw keeps them so. */
  isOpen(id: number): boolean
  setOpen(id: number, open: boolean): void
  /** Running build checks again; absent once the pull request is closed. */
  checks?: CheckActions
}

export interface CheckActions {
  requeue(evaluationId: string): void
  /** Whether that check's re-queue is running. */
  busy(evaluationId: string): boolean
}

const TYPE_TONE: Record<string, string> = {
  task: 'task',
  bug: 'bug',
  'product backlog item': 'pbi',
  'user story': 'pbi',
  feature: 'feature',
  epic: 'epic'
}

const STATUS_GLYPH: Record<CheckStatus, string> = { approved: '✓', rejected: '✕', running: '●', queued: '○', notApplicable: '–' }
const STATUS_LABEL: Record<CheckStatus, string> = { approved: 'Passed', rejected: 'Failed', running: 'Running', queued: 'Queued', notApplicable: 'Not applicable' }

function typeBadge(type: string): HTMLElement {
  const badge = el('span', `wi-type ${TYPE_TONE[type.toLowerCase()] ?? 'other'}`, type || 'Item')
  return badge
}

function itemLine(item: PrWorkItemRef, handlers: ContextHandlers, className: string): HTMLElement {
  const line = el('div', className)
  const title = button(item.title || `Work item ${item.id}`, () => handlers.open(item.url), 'link-button wi-title')
  title.title = `Open ${item.type} ${item.id} in Azure DevOps`
  line.append(typeBadge(item.type), el('span', 'wi-id muted', `#${item.id}`), title)
  if (item.state) line.append(el('span', 'chip neutral', item.state))
  return line
}

function richBlock(heading: string, markdown: string, handlers: ContextHandlers): HTMLElement | null {
  if (markdown.trim() === '') return null
  const block = el('div', 'wi-text')
  const text = el('div', 'rich')
  text.append(renderRich(markdown, handlers.open))
  block.append(el('h4', 'wi-heading', heading), text)
  return block
}

export function workItemNode(item: PrWorkItem, handlers: ContextHandlers): HTMLElement {
  const node = el('li', 'work-item')
  node.append(itemLine(item, handlers, 'wi-line'))
  if (item.parent) {
    const parent = el('div', 'wi-parent')
    parent.append(el('span', 'muted small', 'Part of'), itemLine(item.parent, handlers, 'wi-line small'))
    node.append(parent)
  }
  const blocks = [
    richBlock('Description', item.description, handlers),
    richBlock('Acceptance criteria', item.acceptance, handlers),
    item.parent ? richBlock(`${item.parent.type || 'Parent'} description`, item.parent.description, handlers) : null
  ].filter((block): block is HTMLElement => block !== null)
  if (blocks.length > 0) {
    const more = el('details', 'wi-more')
    more.open = handlers.isOpen(item.id)
    more.addEventListener('toggle', () => handlers.setOpen(item.id, more.open))
    more.append(el('summary', 'muted small', 'Details'), ...blocks)
    node.append(more)
  }
  return node
}

function partBody<T>(loaded: Loaded<PrContext>, pick: (context: PrContext) => Part<T>, handlers: ContextHandlers, show: (value: T) => HTMLElement): HTMLElement {
  if (loaded.status === 'loading') return el('p', 'muted small', 'Loading…')
  if (loaded.status === 'failed') return failure(loaded.message, handlers)
  const part = pick(loaded.value)
  return 'error' in part ? failure(part.error, handlers) : show(part.value)
}

function failure(message: string, handlers: ContextHandlers): HTMLElement {
  const node = el('div', 'part-failure')
  node.append(el('p', 'muted small', message), button('Try again', handlers.retry, 'link-button'))
  return node
}

export function workItemsCard(loaded: Loaded<PrContext>, handlers: ContextHandlers): HTMLElement {
  return card(
    'Work items',
    partBody(loaded, context => context.workItems, handlers, items => {
      if (items.length === 0) return el('p', 'muted', 'No work items are linked to this pull request.')
      const list = el('ul', 'work-items')
      list.append(...items.map(item => workItemNode(item, handlers)))
      return list
    })
  )
}

/** Checks that hold the merge first, failing ones first within each. */
export function orderedChecks(checks: readonly PrCheck[]): PrCheck[] {
  const rank: Record<CheckStatus, number> = { rejected: 0, running: 1, queued: 2, approved: 3, notApplicable: 4 }
  return [...checks].sort((a, b) => Number(b.blocking) - Number(a.blocking) || rank[a.status] - rank[b.status] || a.name.localeCompare(b.name))
}

export function checksCard(loaded: Loaded<PrContext>, handlers: ContextHandlers): HTMLElement {
  return card(
    'Checks',
    partBody(loaded, context => context.checks, handlers, checks => {
      if (checks.length === 0) return el('p', 'muted', 'No policies apply to this pull request.')
      const list = el('ul', 'checks')
      for (const check of orderedChecks(checks)) {
        const row = el('li', `check ${check.status}`)
        const glyph = el('span', `check-glyph ${check.status}`, STATUS_GLYPH[check.status])
        glyph.title = STATUS_LABEL[check.status]
        const text = el('div', 'check-text')
        text.append(el('span', 'check-name', check.name), el('span', 'muted small', `${STATUS_LABEL[check.status]} · ${check.blocking ? 'Required' : 'Optional'}`))
        row.append(glyph, text)
        if (check.url) {
          const url = check.url
          row.append(button('View run', () => handlers.open(url), 'link-button'))
        }
        const again = requeueButton(check, handlers.checks)
        if (again) row.append(again)
        list.append(row)
      }
      return list
    })
  )
}

function requeueButton(check: PrCheck, actions: CheckActions | undefined): HTMLElement | null {
  const id = check.evaluationId
  if (!actions || !check.requeue || !id) return null
  const busy = actions.busy(id)
  const label = busy ? 'Queuing…' : check.requeue === 'queue' ? 'Queue' : 'Re-queue'
  const node = button(label, () => actions.requeue(id), 'button secondary small')
  node.dataset.key = `requeue:${id}`
  node.title = check.requeue === 'queue' ? `Queue a build for ${check.name}` : `Run ${check.name} again`
  // aria-disabled keeps focus on the button while the build is queued.
  if (busy) node.setAttribute('aria-disabled', 'true')
  return node
}

/** A header chip summing the required checks, or null while unknown or when there are none. */
export function checksChip(loaded: Loaded<PrContext> | null): { text: string; tone: string } | null {
  if (loaded?.status !== 'ready' || 'error' in loaded.value.checks) return null
  const required = loaded.value.checks.value.filter(check => check.blocking && check.status !== 'notApplicable')
  if (required.length === 0) return null
  const failed = required.filter(check => check.status === 'rejected').length
  const pending = required.filter(check => check.status === 'running' || check.status === 'queued').length
  const passed = required.length - failed - pending
  if (failed > 0) return { text: `${failed} check${failed === 1 ? '' : 's'} failed`, tone: 'rejected' }
  if (pending > 0) return { text: `Checks running · ${passed}/${required.length}`, tone: 'waiting' }
  return { text: 'Checks passed', tone: 'approved' }
}

export function commitsSection(loaded: Loaded<PrCommits>, handlers: ContextHandlers): HTMLElement {
  const node = el('div', 'commits')
  if (loaded.status === 'loading') {
    node.append(el('p', 'muted', 'Loading the commits…'))
    return node
  }
  if (loaded.status === 'failed') {
    node.append(failure(loaded.message, handlers))
    return node
  }
  const { commits, more } = loaded.value
  if (commits.length === 0) {
    node.append(el('p', 'muted', 'This pull request has no commits.'))
    return node
  }
  const list = el('ol', 'commit-list')
  for (const commit of commits) {
    const row = el('li', 'commit')
    const sha = el('code', 'sha', commit.id.slice(0, 8))
    sha.title = commit.id
    const text = el('div', 'commit-text')
    const meta = [commit.author, commit.date === null ? '' : ageText(commit.date, handlers.now(), handlers.locale)].filter(Boolean).join(' · ')
    text.append(el('span', 'commit-message', commit.message || '(no message)'), el('span', 'muted small', meta))
    const copy = button('Copy SHA', () => handlers.copy(commit.id, 'the commit SHA'), 'button secondary small')
    copy.dataset.key = `copy-sha:${commit.id}`
    row.append(sha, text, copy)
    list.append(row)
  }
  node.append(el('p', 'muted small', `${commits.length}${more ? '+' : ''} commit${commits.length === 1 && !more ? '' : 's'}, newest first`), list)
  if (more) node.append(el('p', 'muted small', `Showing the newest ${commits.length}. Open the pull request in Azure DevOps for the rest.`))
  return node
}
