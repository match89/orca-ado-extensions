import type { ReviewKey } from './reviews'

export const MAX_WALKTHROUGH_STEPS = 30
export const MAX_WALKTHROUGH_FLAGS = 20
export const MAX_WALKTHROUGH_CRITERIA = 30
export const MAX_STEP_HUNKS = 10
export const MAX_WALKTHROUGH_TEXT = 4000

export type CriterionStatus = 'met' | 'partial' | 'not-addressed'
export type FlagKind = 'risk' | 'question' | 'outOfScope'

export interface WalkthroughCriterion {
  text: string
  status: CriterionStatus
  note: string | null
}

/** A range of lines in the new version of a file, as the pull request shows its path. */
export interface WalkthroughHunk {
  file: string
  startLine: number
  endLine: number
}

export interface WalkthroughStep {
  title: string
  what: string
  why: string
  /** How the step serves the Task or PBI; empty when the agent gave none. */
  ties: string
  hunks: WalkthroughHunk[]
}

export interface WalkthroughFlag {
  kind: FlagKind
  text: string
  file: string | null
  line: number | null
}

/** The agent's walkthrough of a pull request, from `output.json`. */
export interface Walkthrough {
  kind: 'walkthrough'
  summary: string
  criteria: WalkthroughCriterion[]
  steps: WalkthroughStep[]
  flags: WalkthroughFlag[]
}

/** `running`: an agent is writing one; `failed`: what it wrote isn't valid, see `problem`. */
export type WalkthroughStatus = 'none' | 'running' | 'ready' | 'failed'

export interface WalkthroughState {
  status: WalkthroughStatus
  /** The last valid walkthrough; it stays while a new one is written or fails. */
  walkthrough?: Walkthrough
  problem?: string
  /** The pull request's last source commit when the shown walkthrough was asked for. */
  madeAt: string | null
  /** The pull request has commits the walkthrough wasn't made for. */
  outdated: boolean
  /** How many, when the pull request's commit list says. */
  newCommits?: number
  /** The indexes of the steps ticked as understood. */
  understood: number[]
  /** The agent and workspace of the running walkthrough, else of the shown one. */
  agent?: string
  workspaceName?: string
}

/** `created`: the walkthrough created `workspace` on the pull request's source branch. */
export type WalkthroughStartResult = { status: 'sent'; agent: string; workspace: string; created?: true; chat?: true } | { status: 'refused'; message: string }

export type WalkthroughUnderstoodInput = ReviewKey & { step: number; on: boolean }

/** Posted as `reviews.walkthroughChanged`; the tab asks `reviews.walkthrough` for the rest. */
export type WalkthroughChange = Pick<ReviewKey, 'org' | 'repoId' | 'prId'> & { status: WalkthroughStatus }
