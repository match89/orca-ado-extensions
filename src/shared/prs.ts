export interface PrKey {
  projectId: string
  repoId: string
  prId: number
}

export interface PrReviewer {
  id: string
  name: string
  uniqueName: string
  vote: number
  isRequired: boolean
  isGroup: boolean
  hasDeclined: boolean
}

export interface PrChecks {
  build: 'none' | 'running' | 'succeeded' | 'failed'
  policies: 'none' | 'pending' | 'approved' | 'rejected'
}

/** Comment threads people started on a pull request, by state. */
export interface PrComments {
  open: number
  resolved: number
}

export interface PrSummary extends PrKey {
  org: string
  projectName: string
  repoName: string
  title: string
  url: string
  source: string
  target: string
  status: 'active' | 'completed' | 'abandoned'
  isDraft: boolean
  mergeStatus: 'ok' | 'pending' | 'conflicts' | 'failed'
  createdBy: { id: string; name: string }
  createdAt: number
  closedAt: number | null
  reviewers: PrReviewer[]
  autoComplete: boolean
  workItemIds: number[]
  checks: PrChecks | null
  /** Someone else's pull request that has commits you authored. */
  contributed?: boolean
  /** Read in the background after a full load; missing until then. */
  comments?: PrComments
}

/** The team a pull request asks for your review through, when it doesn't name you yourself. */
export function teamAsked(pr: PrSummary, me: string, teams: Iterable<string>): PrReviewer | null {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  if (pr.reviewers.some(reviewer => same(reviewer.id, me))) return null
  const ids = [...teams]
  return pr.reviewers.find(reviewer => !reviewer.hasDeclined && ids.some(team => same(reviewer.id, team))) ?? null
}

/** A team reviewer's name without its "[Project]\" prefix. */
export function teamName(reviewer: PrReviewer): string {
  return reviewer.name.replace(/^\[[^\]]*\]\\/, '')
}

export type MergeStrategy = 'noFastForward' | 'squash' | 'rebase' | 'rebaseMerge'

export const MERGE_STRATEGY_LABELS: Record<MergeStrategy, string> = {
  noFastForward: 'Merge (no fast-forward)',
  squash: 'Squash commit',
  rebase: 'Rebase and fast-forward',
  rebaseMerge: 'Semi-linear merge'
}

export interface AutoCompleteOptions {
  mergeStrategy: MergeStrategy
  deleteSourceBranch: boolean
  transitionWorkItems: boolean
}

export interface ReleaseSet {
  key: string
  title: string
  sources: string[]
  workItemIds: number[]
  prs: PrSummary[]
}

export interface PrSnapshot {
  org: string
  me: string | null
  sets: ReleaseSet[]
  toReview: PrSummary[]
  toReviewCount: number
  reviewed: PrSummary[]
  /** Ids of the teams you belong to; a review asked of one of them is yours too. */
  myTeams?: string[]
  autoComplete: AutoCompleteOptions
  updatedAt: number
  stale: boolean
  message?: string
}

export interface RowResult {
  prId: number
  ok: boolean
  message: string
  warn?: true
}
