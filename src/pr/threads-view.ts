import { ageText } from '../board/age'
import { renderRich } from '../board/rich-text'
import { isResolved, MAX_REVIEW_COMMENT, THREAD_STATUS_LABEL, type ChangedFile, type ReviewResult, type ReviewThread, type ThreadAnchor } from '../shared/reviews'
import { button, el } from './view'

/** Where a new comment goes: the whole pull request, a file, or a line of it. */
export interface CommentTarget {
  path?: string
  line?: number
}

/** Drafts, write progress and the writes themselves, kept by the tab so they outlive a redraw. */
export interface ThreadHandlers {
  draft(slot: string): string
  setDraft(slot: string, text: string): void
  busy(slot: string): boolean
  result(slot: string): ReviewResult | null
  reply(threadId: number): void
  setStatus(threadId: number, status: 'fixed' | 'active'): void
  comment(slot: string, target: CommentTarget): void
  open(url: string): void
  now(): number
  locale: string
}

export const threadSlot = (threadId: number): string => `thread:${threadId}`
export const lineSlot = (path: string, line: number | null): string => `new:${path}:${line ?? 'file'}`
export const GENERAL_SLOT = 'general'

export function anchorText(anchor: ThreadAnchor | null): string {
  if (anchor === null) return 'General'
  if (anchor.line === null) return anchor.path
  return `${anchor.path}:${anchor.line}${anchor.side === 'old' ? ' (old)' : ''}`
}

/** The side a new line comment lands on: the old one for a deleted file, the new one otherwise. */
export function commentSide(file: ChangedFile): 'old' | 'new' {
  return file.kind === 'deleted' ? 'old' : 'new'
}

export function threadsOf(threads: readonly ReviewThread[], file: ChangedFile): ReviewThread[] {
  return threads.filter(thread => thread.anchor !== null && (thread.anchor.path === file.path || (file.originalPath !== null && thread.anchor.path === file.originalPath)))
}

/** Threads by the path they sit on, with how many are still open. */
export function threadCounts(threads: readonly ReviewThread[]): Map<string, { total: number; open: number }> {
  const counts = new Map<string, { total: number; open: number }>()
  for (const thread of threads) {
    if (!thread.anchor) continue
    const count = counts.get(thread.anchor.path) ?? { total: 0, open: 0 }
    count.total += 1
    if (!isResolved(thread.status)) count.open += 1
    counts.set(thread.anchor.path, count)
  }
  return counts
}

/** Open threads first, newest activity first within each group. */
export function orderedThreads(threads: readonly ReviewThread[]): ReviewThread[] {
  const last = (thread: ReviewThread) => thread.comments.at(-1)?.at ?? 0
  return [...threads].sort((a, b) => Number(isResolved(a.status)) - Number(isResolved(b.status)) || last(b) - last(a))
}

function resultNode(result: ReviewResult | null): HTMLElement | null {
  if (!result) return null
  const node = el('p', `write-result ${!result.ok ? 'danger' : result.warn ? 'warning' : 'success'}`, result.message)
  node.setAttribute('role', result.ok ? 'status' : 'alert')
  return node
}

/** Marks a button as waiting without disabling it, so it keeps keyboard focus; the write itself ignores a second press. */
function waiting(node: HTMLButtonElement, busy: boolean): void {
  if (busy) node.setAttribute('aria-disabled', 'true')
}

function draftBox(slot: string, label: string, handlers: ThreadHandlers, rows: number): HTMLTextAreaElement {
  const box = el('textarea', 'draft')
  box.rows = rows
  box.maxLength = MAX_REVIEW_COMMENT
  box.placeholder = label
  box.setAttribute('aria-label', label)
  box.dataset.key = `draft:${slot}`
  box.value = handlers.draft(slot)
  // Read-only, not disabled, so the caret stays in the box while it sends.
  box.readOnly = handlers.busy(slot)
  box.addEventListener('input', () => handlers.setDraft(slot, box.value))
  return box
}

export function threadCard(thread: ReviewThread, handlers: ThreadHandlers, options: { reveal?: (thread: ReviewThread) => void } = {}): HTMLElement {
  const slot = threadSlot(thread.id)
  const resolved = isResolved(thread.status)
  const busy = handlers.busy(slot)
  const card = el('article', `thread${resolved ? ' resolved' : ''}`)
  card.dataset.thread = String(thread.id)
  const top = el('div', 'thread-top')
  if (options.reveal) {
    const where = button(anchorText(thread.anchor), () => options.reveal?.(thread), 'link-button anchor')
    where.title = 'Show it in Files'
    where.disabled = thread.anchor === null
    top.append(where)
  }
  top.append(el('span', `chip ${resolved ? 'neutral' : 'waiting'}`, THREAD_STATUS_LABEL[thread.status]))
  card.append(top)
  for (const comment of thread.comments) {
    const item = el('div', 'comment')
    const meta = el('div', 'comment-meta muted small')
    meta.append(el('strong', 'author', comment.author), document.createTextNode(` · ${ageText(comment.at, handlers.now(), handlers.locale)}`))
    const text = el('div', 'rich')
    text.append(renderRich(comment.content, handlers.open))
    item.append(meta, text)
    card.append(item)
  }
  if (thread.hidden > 0) card.append(el('p', 'muted small', thread.hidden === 1 ? '1 more reply is in Azure DevOps.' : `${thread.hidden} more replies are in Azure DevOps.`))
  const box = draftBox(slot, 'Reply…', handlers, 2)
  const actions = el('div', 'thread-actions')
  const send = button(busy ? 'Sending…' : 'Reply', () => handlers.reply(thread.id), 'button small')
  send.dataset.key = `reply:${thread.id}`
  waiting(send, busy)
  const toggle = button(resolved ? 'Reactivate' : 'Resolve', () => handlers.setStatus(thread.id, resolved ? 'active' : 'fixed'), 'button secondary small')
  toggle.dataset.key = `status:${thread.id}`
  waiting(toggle, busy)
  actions.append(send, toggle)
  card.append(box, actions)
  const result = resultNode(handlers.result(slot))
  if (result) card.append(result)
  return card
}

/** A box for a new comment; `cancel` adds a Cancel button for boxes opened on a line. */
export function composer(slot: string, label: string, target: CommentTarget, handlers: ThreadHandlers, cancel?: () => void): HTMLElement {
  const busy = handlers.busy(slot)
  const node = el('div', 'composer')
  const box = draftBox(slot, label, handlers, 3)
  const actions = el('div', 'thread-actions')
  const send = button(busy ? 'Sending…' : 'Comment', () => handlers.comment(slot, target), 'button small')
  send.dataset.key = `comment:${slot}`
  waiting(send, busy)
  actions.append(send)
  if (cancel) {
    const close = button('Cancel', () => busy || cancel(), 'button secondary small')
    waiting(close, busy)
    actions.append(close)
  }
  node.append(box, actions)
  const result = resultNode(handlers.result(slot))
  if (result) node.append(result)
  return node
}

export interface CommentsModel {
  threads: readonly ReviewThread[]
  threadCount: number
  /** Whether the user unfolded the resolved threads; null until they choose. */
  resolvedOpen: boolean | null
  setResolvedOpen(open: boolean): void
}

/** The Comments section: a box for a general comment, then every thread, open ones first. */
export function commentsSection(model: CommentsModel, handlers: ThreadHandlers, reveal: (thread: ReviewThread) => void): HTMLElement {
  const node = el('div', 'comments')
  node.append(composer(GENERAL_SLOT, 'Comment on the pull request…', {}, handlers))
  const ordered = orderedThreads(model.threads)
  const open = ordered.filter(thread => !isResolved(thread.status))
  const closed = ordered.filter(thread => isResolved(thread.status))
  if (ordered.length === 0) node.append(el('p', 'muted', 'No comments yet.'))
  if (open.length > 0) {
    node.append(el('h2', 'group-title', `Unresolved · ${open.length}`))
    node.append(...open.map(thread => threadCard(thread, handlers, { reveal })))
  }
  if (closed.length > 0) {
    const group = el('details', 'resolved-group')
    const active = closed.some(thread => handlers.busy(threadSlot(thread.id)) || handlers.result(threadSlot(thread.id)) !== null)
    group.open = active || (model.resolvedOpen ?? open.length === 0)
    group.addEventListener('toggle', () => {
      if (group.open !== (model.resolvedOpen ?? open.length === 0)) model.setResolvedOpen(group.open)
    })
    group.append(el('summary', 'group-title', `Resolved · ${closed.length}`), ...closed.map(thread => threadCard(thread, handlers, { reveal })))
    node.append(group)
  }
  if (model.threads.length < model.threadCount) node.append(el('p', 'muted small', `Showing ${model.threads.length} of ${model.threadCount} comment threads. Open the pull request in Azure DevOps for the rest.`))
  return node
}

/** Runs a redraw, then puts the caret back in the box the user was typing in. */
export function keepingFocus(scope: HTMLElement, redraw: () => void): void {
  const active = document.activeElement as HTMLElement | null
  const key = active && typeof scope.contains === 'function' && scope.contains(active) ? active.dataset?.key : undefined
  const tag = active?.tagName?.toLowerCase()
  const typing = tag === 'textarea' || tag === 'input' ? (active as HTMLTextAreaElement | HTMLInputElement) : null
  // Checkboxes and the like have no caret; their selectionStart is null.
  const selection = typing && typeof typing.selectionStart === 'number' && typeof typing.selectionEnd === 'number' ? [typing.selectionStart, typing.selectionEnd] : null
  const scrolled = typing?.scrollTop ?? 0
  redraw()
  if (!key || typeof scope.querySelectorAll !== 'function') return
  const next = [...scope.querySelectorAll<HTMLElement>('[data-key]')].find(node => node.dataset.key === key)
  if (!next || next === active) return
  next.focus()
  if (selection) (next as HTMLTextAreaElement).setSelectionRange?.(selection[0]!, selection[1]!)
  // A long text box keeps the part being typed in view.
  if (scrolled > 0) next.scrollTop = scrolled
}
