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
  /** Terminals the run has open now, the Install one included. */
  terminals: number
  /** Why a run was refused or stopped, or how it failed. */
  message?: string
}
