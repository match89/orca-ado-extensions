import type { PrReviewer, PrSummary, ReleaseSet } from '../../shared/prs'
import type { Chip } from '../chips'
import type { Place } from '../grouping'

const APPROVED_VOTE = 10
const WAITING_FOR_AUTHOR_VOTE = -5
const REJECTED_VOTE = -10

export function prPlace(pr: PrSummary): Place {
  return { projectId: pr.projectId, projectName: pr.projectName, repoId: pr.repoId, repoName: pr.repoName }
}

export function myVoteOn(pr: PrSummary, me: string | null): number {
  return pr.reviewers.find(reviewer => me !== null && reviewer.id.toLowerCase() === me.toLowerCase())?.vote ?? 0
}

const isActive = (pr: PrSummary): boolean => pr.status === 'active'

const hasVote = (pr: PrSummary, vote: number): boolean => pr.reviewers.some(reviewer => reviewer.vote === vote)

/** One chip per fact, so draft, conflicts, checks and auto-complete read apart at a glance. */
export function statusChips(pr: PrSummary): Chip[] {
  if (pr.status === 'completed') return [{ tone: 'success', text: 'merged' }]
  if (pr.status === 'abandoned') return [{ tone: 'neutral', text: 'abandoned' }]
  const chips: Chip[] = []
  if (pr.isDraft) chips.push({ tone: 'neutral', text: 'draft' })
  if (pr.mergeStatus === 'conflicts') chips.push({ tone: 'danger', text: 'conflicts' })
  const build = pr.checks?.build
  if (build === 'failed') chips.push({ tone: 'danger', text: '✗ build' })
  else if (build === 'running') chips.push({ tone: 'warning', text: 'building' })
  else if (build === 'succeeded') chips.push({ tone: 'success', text: '✓ build' })
  const policies = pr.checks?.policies
  if (policies === 'rejected') chips.push({ tone: 'danger', text: '✗ policies' })
  else if (policies === 'pending') chips.push({ tone: 'neutral', text: 'policies pending' })
  else if (policies === 'approved') chips.push({ tone: 'success', text: '✓ policies' })
  if (pr.autoComplete) chips.push({ tone: 'accent', text: 'auto-complete' })
  return chips
}

const isApproval = (vote: number): boolean => vote > 0

/** Votes in short: approvals, rejections and waiting for the author. */
export function voteChips(pr: PrSummary): Chip[] {
  if (!isActive(pr)) return []
  // Blocking votes count even from a reviewer who declined, as needsAttention does.
  const approved = pr.reviewers.filter(reviewer => !reviewer.hasDeclined && isApproval(reviewer.vote)).length
  const rejected = pr.reviewers.filter(reviewer => reviewer.vote === REJECTED_VOTE).length
  const waitingForAuthor = pr.reviewers.filter(reviewer => reviewer.vote === WAITING_FOR_AUTHOR_VOTE).length
  return [
    ...(approved > 0 ? [{ tone: 'success' as const, text: `✓ ${approved} approved` }] : []),
    ...(rejected > 0 ? [{ tone: 'danger' as const, text: `✗ ${rejected} rejected` }] : []),
    ...(waitingForAuthor > 0 ? [{ tone: 'warning' as const, text: 'waiting for author' }] : [])
  ]
}

/** Comment threads on an active pull request, as one chip to stay within the node budget: a warning while any are open, else muted. */
export function commentChips(pr: PrSummary): Chip[] {
  if (!isActive(pr) || !pr.comments) return []
  const { open, resolved } = pr.comments
  const resolvedText = resolved > 0 ? `${resolved} resolved` : null
  if (open > 0) return [{ tone: 'warning', text: [`💬 ${open} open`, resolvedText].filter(Boolean).join(' · ') }]
  return resolvedText ? [{ tone: 'neutral', text: resolvedText }] : []
}

/** Active and blocked: conflicts, a failed build or policy, a rejection or waiting for the author. */
export function needsAttention(pr: PrSummary): boolean {
  return isActive(pr) && isStuck(pr)
}

/** Needing attention first, then active before closed, then newest. */
export function attentionThenNewest(a: PrSummary, b: PrSummary): number {
  return (
    Number(needsAttention(b)) - Number(needsAttention(a)) ||
    Number(isActive(b)) - Number(isActive(a)) ||
    b.createdAt - a.createdAt ||
    b.prId - a.prId
  )
}

export const prKeyOf = (pr: Pick<PrSummary, 'projectId' | 'repoId' | 'prId'>): string => `${pr.projectId}/${pr.repoId}/${pr.prId}`

/** Every pull request in the release sets once. */
export function prsOfSets(sets: readonly ReleaseSet[]): PrSummary[] {
  const byKey = new Map<string, PrSummary>()
  for (const pr of sets.flatMap(set => set.prs)) if (!byKey.has(prKeyOf(pr))) byKey.set(prKeyOf(pr), pr)
  return [...byKey.values()]
}

const isWaitedFor = (reviewer: PrReviewer): boolean => reviewer.isRequired && !reviewer.hasDeclined && reviewer.vote === 0

export function waitingOn(pr: PrSummary): string | null {
  if (!isActive(pr)) return null
  const waiting = pr.reviewers.filter(isWaitedFor).map(reviewer => reviewer.name)
  return waiting.length > 0 ? `waiting for ${waiting.join(', ')}` : null
}

export function needsApprove(pr: PrSummary, me: string | null): boolean {
  return isActive(pr) && !pr.isDraft && myVoteOn(pr, me) !== APPROVED_VOTE
}

export function needsAutoComplete(pr: PrSummary): boolean {
  return isActive(pr) && !pr.isDraft && !pr.autoComplete
}

const isStuck = (pr: PrSummary): boolean =>
  pr.mergeStatus === 'conflicts' ||
  pr.checks?.build === 'failed' ||
  pr.checks?.policies === 'rejected' ||
  hasVote(pr, REJECTED_VOTE) ||
  hasVote(pr, WAITING_FOR_AUTHOR_VOTE)

/** True when every word of the query is in the pull request's id, title, repository, branches or author. */
export function matchesSearch(pr: PrSummary, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(word => word !== '')
  if (words.length === 0) return true
  const haystack = [`!${pr.prId}`, pr.title, pr.repoName, pr.source, pr.target, pr.createdBy.name].join('\n').toLowerCase()
  return words.every(word => haystack.includes(word))
}
