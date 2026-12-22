import { resultNotice, type HandbackNotice, type HandbackRequests } from '../board/item-handback'
import { fromWorkspace, HANDBACK_LABELS, publishLabel, spotOf, suggestedVote, unreadableTitle, waitingLine } from '../shared/action-flow'
import { sameTarget, SUMMARY_INDEX, type Handback, type HandbackResult, type HandbackTarget, type PrTarget, type PublishReviewInput, type ReviewDraft } from '../shared/handback'
import { editsOf, publishCount, publishParts, publishTooLong, type HandbackEdit, type ReviewEdit } from '../shared/handback-edits'
import { messageOf } from '../shared/messages'
import { MAX_REVIEW_COMMENT, VOTE_BUTTON, type VoteChoice } from '../shared/reviews'
import { button, card, el } from './view'

export interface PrHandbackRequests extends Pick<HandbackRequests, 'handbacks' | 'dismissHandback'> {
  publishReview(input: PublishReviewInput): Promise<HandbackResult>
}

export type HandbackListing = { status: 'loading' } | { status: 'ready'; list: Handback[] } | { status: 'failed'; message: string }

export interface PrHandbackState {
  listing: HandbackListing
  /** The edits of each ready draft; typing changes them without a repaint. */
  edits: Record<string, HandbackEdit>
  busy: boolean
  notice: HandbackNotice | null
}

export type ReviewChange = Partial<Pick<ReviewEdit, 'summaryOn' | 'summary'>> | { index: number; on?: boolean; text?: string }

export interface PrHandback {
  state(): PrHandbackState
  reload(): Promise<void>
  /** The worker says a draft for some object appeared or changed. */
  changed(target: HandbackTarget): void
  edit(id: string, change: ReviewChange): void
  publish(id: string): Promise<void>
  dismiss(id: string): Promise<void>
  dispose(): void
}

export interface PrHandbackDeps {
  target: PrTarget
  requests: PrHandbackRequests
  changed(): void
  /** Some comments were posted, so the pull request has new threads. */
  published?(): void
}

export interface HandbackHandlers {
  reload(): void
  edit(id: string, change: ReviewChange): void
  publish(id: string): void
  dismiss(id: string): void
  vote(choice: VoteChoice): void
  open(url: string): void
}

/** Applies one change to a review's edits, in place. */
export function applyReviewChange(edited: ReviewEdit, change: ReviewChange): void {
  if (!('index' in change)) {
    Object.assign(edited, change)
    return
  }
  if (change.on !== undefined) edited.on[change.index] = change.on
  if (change.text !== undefined) edited.texts[change.index] = change.text
}

/** The Agent review drafts handed back for one pull request: read, edit, publish in part, dismiss. */
export function createPrHandback(deps: PrHandbackDeps): PrHandback {
  const { requests, target } = deps
  let current: PrHandbackState = { listing: { status: 'loading' }, edits: {}, busy: false, notice: null }
  let ticket = 0
  let disposed = false

  function update(patch: Partial<PrHandbackState>): void {
    if (disposed) return
    current = { ...current, ...patch }
    deps.changed()
  }

  async function reload(): Promise<void> {
    const mine = ++ticket
    let listing: HandbackListing
    try {
      listing = { status: 'ready', list: await requests.handbacks({ target }) }
    } catch (error) {
      listing = { status: 'failed', message: messageOf(error) }
    }
    if (mine !== ticket) return
    update({ listing, edits: listing.status === 'ready' ? editsOf(listing.list, current.edits) : current.edits })
  }

  async function act(work: () => Promise<HandbackResult | null>): Promise<void> {
    update({ busy: true, notice: null })
    try {
      const result = await work()
      if (result) update({ notice: resultNotice(result) })
    } catch (error) {
      update({ notice: { tone: 'danger', text: messageOf(error) } })
    } finally {
      update({ busy: false })
    }
    await reload()
  }

  return {
    state: () => current,
    reload,
    changed(changed) {
      if (sameTarget(changed, target)) void reload()
    },
    edit(id, change) {
      const edited = current.edits[id]
      if (edited?.kind === 'review') applyReviewChange(edited, change)
    },
    publish(id) {
      const edited = current.edits[id]
      const handback = current.listing.status === 'ready' ? current.listing.list.find(each => each.id === id) : undefined
      if (current.busy || edited?.kind !== 'review' || handback?.state.status !== 'ready') return Promise.resolve()
      const { posted } = handback.state
      if (publishCount(edited, posted) === 0 || publishTooLong(edited)) return Promise.resolve()
      return act(async () => {
        const result = await requests.publishReview({ target, id, hash: edited.hash, ...publishParts(edited, posted) })
        if (result.status !== 'refused') deps.published?.()
        return result
      })
    },
    dismiss(id) {
      if (current.busy) return Promise.resolve()
      return act(async () => {
        await requests.dismissHandback({ target, id })
        return null
      })
    },
    dispose() {
      disposed = true
    }
  }
}

/** A button that stays focusable while it waits; a press then does nothing. */
function pressable(label: string, onClick: () => void, key: string, off: boolean, className = 'button secondary small'): HTMLButtonElement {
  const node = button(label, () => {
    if (node.getAttribute('aria-disabled') !== 'true') onClick()
  }, className)
  node.dataset.key = key
  if (off) node.setAttribute('aria-disabled', 'true')
  return node
}

function checkbox(label: string, key: string, checked: boolean, fixed: boolean, change: (on: boolean) => void, note?: string): HTMLElement {
  const wrap = el('label', 'handback-check')
  const box = el('input')
  box.type = 'checkbox'
  box.dataset.key = key
  box.checked = checked
  if (fixed) box.setAttribute('aria-disabled', 'true')
  box.addEventListener('change', () => {
    if (box.getAttribute('aria-disabled') === 'true') box.checked = checked
    else change(box.checked)
  })
  wrap.append(box, el('span', '', label))
  if (note) wrap.append(el('span', 'chip neutral', note))
  return wrap
}

function textBox(label: string, key: string, value: string, rows: number, fixed: boolean, change: (text: string) => void): HTMLTextAreaElement {
  const box = el('textarea', 'draft')
  box.rows = rows
  box.value = value
  box.dataset.key = key
  box.setAttribute('aria-label', label)
  // Read-only, not disabled, so the caret stays while a publish runs.
  box.readOnly = fixed
  box.addEventListener('input', () => change(box.value))
  return box
}

function reviewBlock(handback: Handback, draft: ReviewDraft, kept: ReviewEdit, posted: readonly number[], off: boolean, voteOff: string | null, handlers: HandbackHandlers): HTMLElement {
  const { id } = handback
  // The block's own copy follows the typing, which the state takes in without a repaint.
  const edited: ReviewEdit = { ...kept, on: [...kept.on], texts: [...kept.texts] }
  const node = el('article', 'handback')
  node.append(el('strong', 'handback-title', handback.actionTitle), el('p', 'muted small', fromWorkspace(handback.workspace.name)))
  const publish = pressable('', () => handlers.publish(id), `handback:publish:${id}`, off, 'button small')
  const refresh = () => {
    const count = publishCount(edited, posted)
    const tooLong = publishTooLong(edited)
    publish.textContent = publishLabel(count)
    publish.title = tooLong ? `A comment is longer than ${MAX_REVIEW_COMMENT} characters.` : ''
    if (off || count === 0 || tooLong) publish.setAttribute('aria-disabled', 'true')
    else publish.removeAttribute('aria-disabled')
  }
  const change = (next: ReviewChange) => {
    applyReviewChange(edited, next)
    handlers.edit(id, next)
    refresh()
  }
  if (draft.summary !== null) {
    const done = posted.includes(SUMMARY_INDEX)
    const part = el('div', 'handback-part')
    part.append(
      checkbox(HANDBACK_LABELS.summary, `handback:summary-on:${id}`, edited.summaryOn || done, off || done, on => change({ summaryOn: on }), done ? HANDBACK_LABELS.posted : undefined),
      textBox(HANDBACK_LABELS.summary, `handback:summary:${id}`, edited.summary, 4, off || done, text => change({ summary: text }))
    )
    node.append(part)
  }
  if (draft.vote !== null) {
    const vote = draft.vote
    const row = el('div', 'handback-vote')
    const apply = pressable(HANDBACK_LABELS.applyVote, () => handlers.vote(vote), `handback:vote:${id}`, off || voteOff !== null)
    if (voteOff) apply.title = voteOff
    row.append(el('span', '', suggestedVote(VOTE_BUTTON[vote])), apply)
    node.append(row)
  }
  draft.comments.forEach((comment, index) => {
    const done = posted.includes(index)
    const part = el('div', 'handback-part')
    part.append(
      checkbox(spotOf(comment), `handback:on:${id}:${index}`, done || edited.on[index], off || done, on => change({ index, on }), done ? HANDBACK_LABELS.posted : undefined),
      textBox(spotOf(comment), `handback:text:${id}:${index}`, edited.texts[index] ?? '', 3, off || done, text => change({ index, text }))
    )
    node.append(part)
  })
  refresh()
  const row = el('div', 'thread-actions')
  row.append(publish, pressable(HANDBACK_LABELS.dismiss, () => handlers.dismiss(id), `handback:dismiss:${id}`, off))
  node.append(row)
  return node
}

function handbackBlock(handback: Handback, edited: HandbackEdit | undefined, off: boolean, voteOff: string | null, handlers: HandbackHandlers): HTMLElement | null {
  const { state, id } = handback
  if (state.status === 'waiting') {
    const row = el('div', 'handback-waiting')
    row.append(
      el('span', 'muted', waitingLine(handback.actionTitle, handback.workspace.name)),
      pressable(HANDBACK_LABELS.reload, () => handlers.reload(), `handback:reload:${id}`, off),
      pressable(HANDBACK_LABELS.forget, () => handlers.dismiss(id), `handback:forget:${id}`, off)
    )
    return row
  }
  if (state.status === 'invalid') {
    const box = el('article', 'handback invalid')
    const row = el('div', 'thread-actions')
    row.append(
      pressable(HANDBACK_LABELS.reload, () => handlers.reload(), `handback:reload:${id}`, off),
      pressable(HANDBACK_LABELS.dismiss, () => handlers.dismiss(id), `handback:dismiss:${id}`, off)
    )
    box.append(el('strong', 'handback-title', unreadableTitle(handback.actionTitle)), el('p', '', state.message), el('p', 'muted small', HANDBACK_LABELS.invalidHint), row)
    return box
  }
  if (state.draft.kind !== 'reviewComments' || edited?.kind !== 'review') return null
  return reviewBlock(handback, state.draft, edited, state.posted, off, voteOff, handlers)
}

/**
 * The Agent review card: the drafts agents handed back for the pull request, to check, edit and
 * publish. Nothing while the list is on its way, or when there are none and nothing was just published.
 * `voteOff` says why a suggested vote can't be applied, or is null.
 */
export function agentReviewCard(state: PrHandbackState, handlers: HandbackHandlers, voteOff: string | null): HTMLElement | null {
  const { listing } = state
  if (listing.status === 'loading') return null
  if (listing.status === 'failed') {
    const node = card('Agent review', el('p', 'muted', listing.message))
    node.classList.add('agent-review')
    return node
  }
  const blocks = listing.list.map(handback => handbackBlock(handback, state.edits[handback.id], state.busy, voteOff, handlers)).filter((node): node is HTMLElement => node !== null)
  if (blocks.length === 0 && state.notice === null) return null
  const node = card('Agent review', ...blocks)
  node.classList.add('agent-review')
  const { notice } = state
  if (notice) {
    const line = el('div', `write-result ${notice.tone}`)
    line.setAttribute('role', notice.tone === 'danger' ? 'alert' : 'status')
    line.append(el('span', '', notice.text))
    const { url } = notice
    if (url) line.append(pressable(HANDBACK_LABELS.openPr, () => handlers.open(url), 'handback:open-pr', false, 'link-button'))
    node.append(line)
  }
  return node
}
