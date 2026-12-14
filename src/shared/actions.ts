import type { StartRefused, WorkspaceRef } from './work'

export type ActionSource = 'project' | 'user'

export type ActionWorkspace = 'newBranch' | 'prSource' | 'runBranch' | 'current'

export type ActionTarget =
  | { kind: 'workItem'; org: string; id: number; repo?: string }
  | { kind: 'pullRequest'; org: string; projectId: string; repoId: string; prId: number }
  | { kind: 'run'; org: string; projectId: string; buildId: number }

export interface ActionButton {
  key: string
  title: string
  source: ActionSource
  workspace: ActionWorkspace
  hash: string
  trusted: boolean
  confirm: boolean
  warning: string | null
  /** Set when the worker already knows the action can't run here, and why. */
  blocked: string | null
}

export interface ActionProblem { source: ActionSource; file: string; message: string }

export interface ActionList { actions: ActionButton[]; problems: ActionProblem[] }

export interface ActionPreview {
  key: string
  title: string
  hash: string
  trusted: boolean
  agent: string
  agentName: string | null
  /** Where the action runs: the workspace it reuses, or the branch it creates. */
  place: string
  context: string[]
  prompt: string
  warning: string | null
}

export type ActionResult =
  | { status: 'created'; branch: string; agent: string; workspace: WorkspaceRef }
  | { status: 'sent'; agent: string; workspace: WorkspaceRef }
  | StartRefused
  | (StartRefused & { workspace: WorkspaceRef })

export interface ActionRunInput { target: ActionTarget; key: string; hash: string; trust?: boolean }

export function targetKey(target: ActionTarget): string {
  switch (target.kind) {
    case 'workItem':
      return `workItem:${target.org}:${target.id}:${target.repo ?? ''}`
    case 'pullRequest':
      return `pullRequest:${target.org}:${target.repoId}:${target.prId}`
    case 'run':
      return `run:${target.org}:${target.projectId}:${target.buildId}`
  }
}
