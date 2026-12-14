import type { ActionTarget } from './actions'
import type { VoteChoice } from './reviews'

/** What an action's agent hands back, in `output.json` of its context folder. */
export type ActionOutput = 'pullRequestDraft' | 'reviewComments'

export type PrTarget = Extract<ActionTarget, { kind: 'pullRequest' }>
export type ItemTarget = Extract<ActionTarget, { kind: 'workItem' }>

export interface DraftComment {
  file: string | null
  line: number | null
  side: 'new' | 'old' | null
  text: string
}

export interface ReviewDraft {
  kind: 'reviewComments'
  summary: string | null
  vote: VoteChoice | null
  comments: DraftComment[]
}

export interface PrDraft {
  kind: 'pullRequestDraft'
  title: string
  description: string
  targetBranch: string | null
  draft: boolean
  workItems: number[]
}

/** The index of the summary among `posted`; comments count from 0. */
export const SUMMARY_INDEX = -1

export type HandbackState =
  | { status: 'waiting' }
  | { status: 'invalid'; message: string }
  | { status: 'ready'; hash: string; draft: ReviewDraft | PrDraft; posted: number[] }

export interface Handback {
  id: string
  actionTitle: string
  output: ActionOutput
  workspace: { id: string; name: string }
  startedAt: number
  state: HandbackState
  /** A pull request draft's target when it names none: the repository's default branch, if known. */
  defaultTarget: string | null
}

export interface PublishReviewInput {
  target: PrTarget
  id: string
  hash: string
  summary: string | null
  comments: { index: number; text: string }[]
}

export interface CreatePrInput {
  target: ItemTarget
  id: string
  hash: string
  title: string
  description: string
  targetBranch: string
  draft: boolean
}

export type HandbackResult =
  | { status: 'done'; message: string; url?: string }
  | { status: 'partial'; message: string }
  | { status: 'refused'; message: string }

export function sameTarget(a: ActionTarget, b: ActionTarget): boolean {
  if (a.kind === 'workItem' && b.kind === 'workItem') return a.org === b.org && a.id === b.id
  if (a.kind === 'pullRequest' && b.kind === 'pullRequest') return a.org === b.org && a.repoId === b.repoId && a.prId === b.prId
  if (a.kind === 'run' && b.kind === 'run') return a.org === b.org && a.projectId === b.projectId && a.buildId === b.buildId
  return false
}
