import { ageText } from '../board/age'
import { icon } from '../board/icons'
import { button, el } from '../board/render'
import { renderRich } from '../board/rich-text'
import type { PrReviewer } from '../shared/prs'
import { votePhrase, type PrReview } from '../shared/reviews'
import type { Section } from './tab-memory'

export { button, el }

export type Tone = 'info' | 'success' | 'danger'

export interface HeaderActions {
  refresh(): void
  copyLink(): void
  copyBranch(): void
  openInAdo(): void
}

export interface HeaderModel {
  prId: number
  review: PrReview | null
  loading: boolean
  openable: boolean
  now: number
  locale: string
  /** Chips worked out apart from the pull request, such as the checks. */
  chips?: readonly { text: string; tone: string }[]
  /** The title's pencil, or the editor that stands in for the title while it is edited. */
  title?: InlineEdit
}

/** An inline editor's parts: the pencil that opens it, or the editor while open. */
export interface InlineEdit {
  pencil?: HTMLElement | null
  editor?: HTMLElement | null
}

const APPROVING_VOTE = 5
const REJECTED_VOTE = -10

export function voteTone(vote: number): 'approved' | 'waiting' | 'rejected' | 'none' {
  if (vote === 0) return 'none'
  if (vote >= APPROVING_VOTE) return 'approved'
  return vote > REJECTED_VOTE ? 'waiting' : 'rejected'
}

const VOTE_GLYPH = { approved: '✓', waiting: '…', rejected: '✕', none: '' } as const

function chip(text: string, tone: string): HTMLElement {
  return el('span', `chip ${tone}`, text)
}

export function headerChips(review: PrReview): HTMLElement[] {
  const { pr } = review
  const chips: HTMLElement[] = []
  if (pr.status !== 'active') chips.push(chip(pr.status === 'completed' ? 'Completed' : 'Abandoned', pr.status === 'completed' ? 'approved' : 'neutral'))
  if (pr.isDraft) chips.push(chip('Draft', 'neutral'))
  if (pr.mergeStatus === 'conflicts') chips.push(chip('Merge conflicts', 'rejected'))
  if (pr.autoComplete) chips.push(chip('Auto-complete set', 'info'))
  if (review.myVote !== 0) chips.push(chip(`You: ${votePhrase(review.myVote)}`, voteTone(review.myVote)))
  return chips
}

function actionButton(label: string, onClick: () => void, key: string, glyph?: 'refresh' | 'open'): HTMLButtonElement {
  const node = button('', onClick, 'button secondary small')
  node.dataset.key = key
  if (glyph) node.append(icon(glyph))
  node.append(document.createTextNode(label))
  return node
}

export function header(model: HeaderModel, actions: HeaderActions): HTMLElement {
  const { review } = model
  const node = el('header', 'head')
  const main = el('div', 'head-main')
  const titleRow = el('div', 'head-title')
  titleRow.append(el('span', 'pr-id', `!${model.prId}`))
  if (model.title?.editor) titleRow.append(model.title.editor)
  else titleRow.append(el('h1', 'title', review?.pr.title ?? 'Pull request'), ...(model.title?.pencil ? [model.title.pencil] : []))
  main.append(titleRow)
  if (review) {
    const { pr } = review
    const where = el('div', 'head-meta')
    where.append(el('span', 'repo', pr.repoName), el('span', 'branch', pr.source), el('span', 'arrow muted', '→'), el('span', 'branch', pr.target))
    const who = el('div', 'head-meta muted')
    who.append(
      el('span', 'avatar', initialsOf(pr.createdBy.name)),
      el('span', '', `${pr.createdBy.name} · opened ${ageText(pr.createdAt, model.now, model.locale)} · loaded ${ageText(review.loadedAt, model.now, model.locale)}`)
    )
    main.append(where, who)
    const chips = [...headerChips(review), ...(model.chips ?? []).map(extra => chip(extra.text, extra.tone))]
    if (chips.length > 0) {
      const row = el('div', 'chips')
      row.append(...chips)
      main.append(row)
    }
  }
  const tools = el('div', 'head-actions')
  const refresh = actionButton(model.loading ? 'Refreshing…' : 'Refresh', actions.refresh, 'refresh', 'refresh')
  // aria-disabled, not disabled, so a keyboard Refresh keeps its focus while the tab reads again.
  refresh.setAttribute('aria-disabled', String(model.loading))
  tools.append(refresh)
  if (review) {
    tools.append(actionButton('Copy link', actions.copyLink, 'copy-link'), actionButton('Copy branch', actions.copyBranch, 'copy-branch'))
    if (model.openable) tools.append(actionButton('Open in Azure DevOps', actions.openInAdo, 'open', 'open'))
  }
  node.append(main, tools)
  return node
}

export const SECTIONS: readonly Section[] = ['overview', 'walkthrough', 'files', 'comments', 'commits']

export function sectionLabel(section: Section, review: PrReview | null): string {
  if (section === 'overview') return 'Overview'
  if (section === 'commits') return 'Commits'
  if (section === 'walkthrough') return 'Walkthrough'
  if (!review) return section === 'files' ? 'Files' : 'Comments'
  if (section === 'files') return `Files ${review.files.length}${review.moreFiles ? '+' : ''}`
  return `Comments ${review.threadCount}`
}

export function sectionBar(current: Section, review: PrReview | null, choose: (section: Section) => void): HTMLElement {
  const bar = el('nav', 'sections')
  bar.setAttribute('role', 'tablist')
  bar.setAttribute('aria-label', 'Pull request')
  for (const section of SECTIONS) {
    const tab = button(sectionLabel(section, review), () => choose(section), 'section-tab')
    tab.dataset.key = `section-${section}`
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-selected', String(section === current))
    bar.append(tab)
  }
  return bar
}

export function initialsOf(name: string): string {
  const words = name.replace(/\[[^\]]*\]\\?/g, '').trim().split(/\s+/).filter(Boolean)
  return words.slice(0, 2).map(word => [...word][0]?.toUpperCase() ?? '').join('') || '?'
}

/** Required reviewers first, then those who voted, then the rest. */
export function orderedReviewers(reviewers: readonly PrReviewer[]): PrReviewer[] {
  const rank = (reviewer: PrReviewer) => (reviewer.isRequired ? 0 : reviewer.vote !== 0 ? 1 : 2)
  return reviewers.map((reviewer, index) => ({ reviewer, index })).sort((a, b) => rank(a.reviewer) - rank(b.reviewer) || a.index - b.index).map(({ reviewer }) => reviewer)
}

const MAX_REVIEWERS = 100

function reviewerRow(reviewer: PrReviewer): HTMLElement {
  const tone = voteTone(reviewer.vote)
  const row = el('li', 'reviewer')
  const badge = el('span', `vote ${tone}`, VOTE_GLYPH[tone])
  badge.setAttribute('aria-hidden', 'true')
  const text = el('div', 'reviewer-text')
  const name = el('span', 'reviewer-name', reviewer.name)
  text.append(name, el('span', 'muted small', [votePhrase(reviewer.vote), reviewer.isRequired ? 'required' : '', reviewer.hasDeclined ? 'declined' : ''].filter(Boolean).join(' · ')))
  row.append(el('span', 'avatar', reviewer.isGroup ? '👥' : initialsOf(reviewer.name)), text, badge)
  return row
}

/** A card whose title row also holds `tools`, such as a pencil. */
export function cardWithTools(title: string, tools: readonly HTMLElement[], ...children: (Node | string)[]): HTMLElement {
  if (tools.length === 0) return card(title, ...children)
  const node = el('section', 'card')
  const head = el('div', 'card-head')
  head.append(el('h2', 'card-title', title), ...tools)
  node.append(head, ...children)
  return node
}

export function card(title: string, ...children: (Node | string)[]): HTMLElement {
  const node = el('section', 'card')
  node.append(el('h2', 'card-title', title), ...children)
  return node
}

/**
 * The description and reviewers, with `extra` cards under the description and `aside` cards under the reviewers;
 * `edit` puts a pencil in the description's title row, or its editor in place of the description.
 */
export function overview(review: PrReview, open: (url: string) => void, extra: readonly HTMLElement[] = [], aside: readonly HTMLElement[] = [], edit: InlineEdit = {}): HTMLElement {
  const node = el('div', 'overview')
  let description: HTMLElement
  if (edit.editor) description = edit.editor
  else {
    description = el('div', 'rich')
    if (review.description.trim() === '') description.append(el('p', 'muted', 'No description.'))
    else description.append(renderRich(review.description, open))
  }
  const list = el('ul', 'reviewers')
  const reviewers = orderedReviewers(review.pr.reviewers)
  list.append(...reviewers.slice(0, MAX_REVIEWERS).map(reviewerRow))
  const side = card('Reviewers', reviewers.length === 0 ? el('p', 'muted', 'No reviewers yet.') : list)
  if (reviewers.length > MAX_REVIEWERS) side.append(el('p', 'muted small', `Showing ${MAX_REVIEWERS} of ${reviewers.length} reviewers.`))
  const main = el('div', 'overview-main')
  main.append(cardWithTools('Description', !edit.editor && edit.pencil ? [edit.pencil] : [], description), ...extra)
  const column = el('div', 'overview-side')
  column.append(side, ...aside)
  node.append(main, column)
  return node
}

export function bannerNode(text: string, tone: Tone, dismiss: () => void): HTMLElement {
  const node = el('div', `banner ${tone}`)
  node.setAttribute('role', tone === 'danger' ? 'alert' : 'status')
  const close = button('', dismiss, 'icon-button')
  close.setAttribute('aria-label', 'Dismiss')
  close.append(icon('close'))
  node.append(el('span', '', text), close)
  return node
}
