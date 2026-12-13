import type { StartRefused, WorkspaceRef } from './work'

export type ActionSource = 'project' | 'user'

export type ActionWorkspace = 'newBranch' | 'current'

export interface ActionButton {
  key: string
  title: string
  source: ActionSource
  workspace: ActionWorkspace
  hash: string
  trusted: boolean
  confirm: boolean
  warning: string | null
}

export interface ActionProblem { source: ActionSource; file: string; message: string }

export interface ItemActions { actions: ActionButton[]; problems: ActionProblem[] }

export interface ActionPreview {
  key: string
  title: string
  hash: string
  trusted: boolean
  agent: string
  agentName: string | null
  context: string[]
  prompt: string
  warning: string | null
}

export type ItemActionResult =
  | { status: 'created'; branch: string; agent: string; workspace: WorkspaceRef }
  | { status: 'sent'; agent: string; workspace: WorkspaceRef }
  | StartRefused
  | (StartRefused & { workspace: WorkspaceRef })

export interface ItemActionInput { org: string; id: number; repo?: string }
