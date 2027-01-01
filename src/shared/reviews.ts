import type { DiffText } from './diff'
import type { AutoCompleteOptions, PrKey, PrSummary } from './prs'

export interface ReviewKey extends PrKey {
  org: string
}

export type VoteChoice = 'approve' | 'suggestions' | 'waitForAuthor' | 'reject'

export const VOTE_VALUE: Record<VoteChoice, number> = {
  approve: 10,
  suggestions: 5,
  waitForAuthor: -5,
  reject: -10
}

export const VOTE_BUTTON: Record<VoteChoice, string> = {
  approve: 'Approve',
  suggestions: 'Approve with suggestions',
  waitForAuthor: 'Wait for author',
  reject: 'Reject'
}

const VOTE_PHRASE: Record<VoteChoice, string> = {
  approve: 'Approved',
  suggestions: 'Approved with suggestions',
  waitForAuthor: 'Waiting for author',
  reject: 'Rejected'
}

export function votePhrase(vote: number): string {
  const choice = (Object.keys(VOTE_VALUE) as VoteChoice[]).find(key => VOTE_VALUE[key] === vote)
  return choice ? VOTE_PHRASE[choice] : 'No vote'
}

export type ChangeKind = 'added' | 'edited' | 'deleted' | 'renamed'

export interface ChangedFile {
  path: string
  originalPath: string | null
  kind: ChangeKind
  /** The file's old and new object ids and its kind, shortened; a viewed tick holds for this revision. */
  revision?: string
}

export type ThreadStatus = 'active' | 'pending' | 'fixed' | 'wontFix' | 'closed' | 'byDesign' | 'unknown'

export const THREAD_STATUS_LABEL: Record<ThreadStatus, string> = {
  active: 'Active',
  pending: 'Pending',
  fixed: 'Resolved',
  wontFix: "Won't fix",
  closed: 'Closed',
  byDesign: 'By design',
  unknown: 'Unknown'
}

const RESOLVED: ReadonlySet<ThreadStatus> = new Set(['fixed', 'wontFix', 'closed', 'byDesign'])

export function isResolved(status: ThreadStatus): boolean {
  return RESOLVED.has(status)
}

export interface ThreadAnchor {
  path: string
  line: number | null
  side: 'new' | 'old'
}

export const MAX_REVIEW_COMMENT = 10_000

export interface ReviewComment {
  id: number
  author: string
  at: number
  content: string
}

export interface ReviewThread {
  id: number
  status: ThreadStatus
  anchor: ThreadAnchor | null
  comments: ReviewComment[]
  hidden: number
}

export interface PrReview {
  key: ReviewKey
  pr: PrSummary
  description: string
  /** The description as Azure DevOps keeps it, unprocessed; the description editor starts from it. */
  rawDescription: string
  myVote: number
  files: ChangedFile[]
  moreFiles: boolean
  threads: ReviewThread[]
  threadCount: number
  /** The source commit of the iteration shown, which Complete merges; null when unknown. */
  sourceCommit: string | null
  loadedAt: number
  message?: string
}

export type LineCount = number | null | 'unknown'

/** A line to keep in view when an expanded diff is too large to send whole. */
export interface DiffFocus {
  side: 'old' | 'new'
  line: number
}

export interface DiffRequest extends ReviewKey {
  path: string
  /** Unchanged lines around each change, 3 by default; the worker keeps it within the file. */
  context?: number
  focus?: DiffFocus
}

/** Added and removed lines; null when unknown (binary, too large, too many changes, or unread). */
export type LineStat = { added: number; removed: number } | null

export interface PrStats {
  /** By path, for the first files of the pull request. */
  counts: Record<string, LineStat>
  /** True when the pull request has more files than were counted. */
  more: boolean
}

export interface FileDiff extends DiffText {
  path: string
  lines: { old: LineCount; new: LineCount }
}

export interface ReviewResult {
  ok: boolean
  message: string
  warn?: true
}

/** What the Complete dialog opens with. */
export interface CompleteOptions {
  /** From the auto-complete settings; dialog changes aren't saved back. */
  defaults: AutoCompleteOptions
  /** Azure DevOps' default merge commit message. */
  message: string
  /** True only when Azure DevOps says you may bypass the target branch's policies. */
  canBypass: boolean
  /** The pull request's source commit now, to warn when it moved since the tab loaded. */
  sourceCommit: string | null
  target: string
}

export type CompleteInput = ReviewKey &
  AutoCompleteOptions & {
    /** The commit the user saw; Azure DevOps refuses when newer commits arrived. */
    sourceCommit: string
    message: string
    bypass?: { reason: string }
  }

/** Azure DevOps' limits on a pull request's title and description, in characters. */
export const MAX_PR_TITLE = 400
export const MAX_PR_DESCRIPTION = 4000

/** One field to change: the title or the description. */
export type PrEdit = { title: string; description?: never } | { description: string; title?: never }

export interface CompleteResult extends ReviewResult {
  outcome: 'completed' | 'pending' | 'refused'
}

export type CheckoutResult =
  | { status: 'opened' | 'refused'; message: string }
  | { status: 'armed'; message: string; armedUntil: number }

/** One part of an answer that can fail on its own, so the rest still shows. */
export type Part<T> = { value: T } | { error: string }

export interface PrWorkItemRef {
  id: number
  type: string
  title: string
  state: string
  url: string
  /** Markdown, cut to about 2,000 characters. */
  description: string
}

export interface PrWorkItem extends PrWorkItemRef {
  /** Markdown, cut to about 2,000 characters. */
  acceptance: string
  /** The item one level up, as the PBI or feature a task belongs to. */
  parent: PrWorkItemRef | null
}

export type CheckStatus = 'approved' | 'rejected' | 'running' | 'queued' | 'notApplicable'

export interface PrCheck {
  name: string
  kind: 'build' | 'policy'
  status: CheckStatus
  /** False for optional checks, which don't hold the merge. */
  blocking: boolean
  /** The build run, for build checks whose run can be read. */
  url: string | null
  /** Azure DevOps' id for this policy on this pull request. */
  evaluationId: string | null
  /** Whether the build can run again: re-queue a failed or expired one, or queue a manual one that never ran. */
  requeue: 'requeue' | 'queue' | null
}

export interface PrContext {
  workItems: Part<PrWorkItem[]>
  checks: Part<PrCheck[]>
}

export interface PrCommit {
  id: string
  /** The first line of the message. */
  message: string
  author: string
  /** When it was authored, in ms; null when Azure DevOps didn't say. */
  date: number | null
}

export interface PrCommits {
  commits: PrCommit[]
  /** True when the pull request has more commits than were read. */
  more: boolean
}
