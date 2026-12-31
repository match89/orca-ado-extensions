import type { ReviewKey } from './reviews'

/** A folder relative to the repository root; `.` is the root itself. */
export interface InstallStep {
  folder: string
  command: string
}

export interface RunStep {
  name: string
  folder: string
  command: string
}

export interface RunProblem {
  /** The 1-based line of `.orca/run.md`, when the problem has one. */
  line?: number
  message: string
}

export type RunSource = 'file' | 'detected' | 'none'

export interface RunPlan {
  source: RunSource
  install: InstallStep[]
  run: RunStep[]
  problems: RunProblem[]
  /** Why there is nothing to run, for a `none` plan. */
  note?: string
}

export const RUN_FILE = '.orca/run.md'

export type RunPhase = 'idle' | 'waiting' | 'installing' | 'running' | 'failed'

export interface RunStatus {
  phase: RunPhase
  /** The run's command terminals open now. */
  terminals: number
  /** True while the Install terminal is open. */
  installOpen: boolean
  /** Why a run was refused or stopped, or how it failed. */
  message?: string
}

export const IDLE: RunStatus = { phase: 'idle', terminals: 0, installOpen: false }

/** A run that still has something to stop, or a workspace to wait for. */
export function isLive(status: RunStatus): boolean {
  return status.phase !== 'idle'
}

export interface RunView {
  plan: RunPlan
  /** The workspace on the pull request's branch the plan was read from; `folder` names the checkout in it the run uses, when it isn't the workspace itself. */
  workspace: { id: string; name: string; folder?: string } | null
  status: RunStatus
  /** The remembered Install dependencies choice. */
  install: boolean
}

/** How asking an agent to write `.orca/run.md` went. */
export type RunWriteResult = { status: 'sent'; agent: string; workspace: string; chat?: true } | { status: 'refused'; message: string }

export type RunChange = Pick<ReviewKey, 'org' | 'repoId' | 'prId'> & { status: RunStatus }
