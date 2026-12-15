import type { ActionSource } from './actions'

/** An Orca project, as the Actions tab and its setup agent see it. */
export type ProjectTarget = { kind: 'project'; org: string; projectId: string }

export interface SetupProject {
  projectId: string
  name: string
  /** The Azure DevOps repositories its remotes name in this org, as `project/repo`. */
  repos: string[]
}

export interface ActionFileRow {
  source: ActionSource
  file: string
  /** Null when the file has a problem. */
  title: string | null
  on: 'workItem' | 'pullRequest' | 'run' | null
  hash: string | null
  trust: 'trusted' | 'changed' | 'new' | null
  problem: string | null
}

export type FoundKind = 'agent' | 'skill' | 'prompt'

export interface FoundFile {
  kind: FoundKind
  /** The CLI that reads it; prompts are Copilot's. */
  cli: 'copilot' | 'claude'
  name: string
  where: 'project' | 'home'
  /** For display: from the project root, or from your home folder as `~/…`. */
  file: string
  description: string | null
}

export type FoundRef = Pick<FoundFile, 'kind' | 'cli' | 'name' | 'where'>

export type SetupChange =
  | { kind: 'added' | 'removed' | 'changed'; found: FoundRef; text: string }
  | { kind: 'missingAgent' | 'staleFilter' | 'untrusted'; source: ActionSource; file: string; text: string }

export interface SetupOverview {
  project: { id: string; name: string; path: string }
  actions: ActionFileRow[]
  found: FoundFile[]
  /** Other files agents read: AGENTS.md, CLAUDE.md, instructions. */
  instructions: string[]
  changes: SetupChange[]
  /** When the baseline was last set, by setup or Mark as seen; null before the first. */
  baselineAt: number | null
  /** Why ADO filters couldn't be checked, if they couldn't. */
  adoNote: string | null
  /** Why setup can't run here, if it can't. */
  blocked: string | null
}

export interface ProposedFile {
  name: string
  source: ActionSource
  reason: string | null
  text: string
}

export interface ActionFilesDraft {
  kind: 'actionFiles'
  notes: string | null
  files: ProposedFile[]
}

export interface SetupRunInput { org: string; projectId: string; changesOnly: boolean }

export interface WriteActionFileInput {
  target: ProjectTarget
  id: string
  hash: string
  index: number
  name: string
  source: ActionSource
  text: string
}

export interface ActionFileText { source: ActionSource; file: string; text: string; hash: string }
