import type { StartRefused, WorkspaceRef } from './work'

export type ActionSource = 'project' | 'user'

export type ActionWorkspace = 'newBranch' | 'prSource' | 'runBranch' | 'artifactBranch' | 'sourceBranch' | 'current'

/** One failed test result. */
export interface TestRef { runId: number; resultId: number }

/** Where failed tests come from: a pipeline run or a release. */
export type TestSourceRef = { kind: 'run'; buildId: number } | { kind: 'release'; releaseId: number }

export type ActionTarget =
  /** `repo` and `also`: the start picker's choice, used only when the item has no workspace yet. */
  | { kind: 'workItem'; org: string; id: number; repo?: string; also?: string[] }
  | { kind: 'pullRequest'; org: string; projectId: string; repoId: string; prId: number }
  | { kind: 'run'; org: string; projectId: string; buildId: number }
  | { kind: 'release'; org: string; projectId: string; releaseId: number }
  /** `tests`: the failed tests to work on; empty for all of them. */
  | { kind: 'test'; org: string; projectId: string; source: TestSourceRef; tests: TestRef[] }

/** A value an action asks for in Customize, used in its prompt as `{{input.<name>}}`. */
export interface ActionInputDef { name: string; title: string; default: string | null; options: string[] | null; required: boolean }

/** What Customize can change and the worker remembers per action: null clears a value (no model, no agent). */
export interface ActionChoices {
  cli?: string
  model?: string | null
  /** The reasoning effort, such as high; needs a model. */
  effort?: string | null
  agentName?: string | null
  inputs?: Record<string, string>
  workspace?: ActionWorkspace
}

/** One run's customisation; `branch` names a new branch, `prompt` replaces the whole prompt. Not remembered: extra, prompt, branch. */
export interface ActionCustom extends ActionChoices {
  extra?: string
  branch?: string
  prompt?: string
}

/** A model the CLI can use, from Orca's catalog; `efforts` is empty when its levels aren't known. */
export interface ModelOption {
  id: string
  label: string
  description: string
  efforts: { value: string; label: string; description: string }[]
  defaultEffort: string | null
}

/** The values a run would use, and what Customize offers. */
export interface ActionCustomize {
  cli: string
  model: string | null
  effort: string | null
  agentName: string | null
  inputs: Record<string, string>
  workspace: ActionWorkspace
  /** The new branch the run would make; null when it reuses a workspace or a branch it can't rename. */
  branch: string | null
  /** The action file's own values, for "Use the file's values". */
  file: { cli: string; model: string | null; effort: string | null; agentName: string | null; inputs: Record<string, string>; workspace: ActionWorkspace }
  inputDefs: ActionInputDef[]
  /** Inputs marked required that have no value yet. */
  missing: string[]
  clis: string[]
  /** Orca's models for the CLI, then the ones used before or suggested in the settings. */
  models: ModelOption[]
  workspaces: ActionWorkspace[]
  /** Custom agents found per CLI, in the project and the user's home. */
  agents: Record<string, string[]>
}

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
  /** Test actions only: the targeted failed tests the action's filters match. */
  tests?: TestRef[]
  /** Remembered choices that differ from the file's, applied to a plain click too. */
  choices?: ActionChoices
  /** Required inputs without a value: a click opens Customize instead. */
  needsInput?: boolean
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
  /** The item's other repositories the agent is told about, made on the same branch where missing. */
  also?: string[]
  prompt: string
  warning: string | null
  customize: ActionCustomize
}

export type ActionResult =
  | { status: 'created'; branch: string; agent: string; workspace: WorkspaceRef; chat?: true }
  | { status: 'sent'; agent: string; workspace: WorkspaceRef; worktree?: { branch: string; folder: string; movedFrom?: string }; chat?: true }
  | StartRefused
  | (StartRefused & { workspace: WorkspaceRef })

export interface ActionRunInput { target: ActionTarget; key: string; hash: string; trust?: boolean; custom?: ActionCustom }

export interface ActionPreviewInput { target: ActionTarget; key: string; custom?: ActionCustom }

/** "model gpt-5 · agent reviewer", for a button's tooltip. */
export function choicesText(choices: ActionChoices | undefined): string {
  if (!choices) return ''
  const parts = [
    choices.cli !== undefined ? `CLI ${choices.cli}` : '',
    choices.model !== undefined ? (choices.model === null ? 'no model' : `model ${choices.model}`) : '',
    choices.effort ? `reasoning ${choices.effort}` : '',
    choices.agentName !== undefined ? (choices.agentName === null ? 'no custom agent' : `agent ${choices.agentName}`) : '',
    choices.workspace !== undefined ? `workspace ${choices.workspace}` : '',
    ...Object.entries(choices.inputs ?? {}).map(([name, value]) => `${name}: ${value.length > 40 ? `${value.slice(0, 39)}…` : value}`)
  ].filter(Boolean)
  return parts.join(' · ')
}

export function targetKey(target: ActionTarget): string {
  switch (target.kind) {
    case 'workItem':
      return `workItem:${target.org}:${target.id}:${target.repo ?? ''}:${(target.also ?? []).join(',')}`
    case 'pullRequest':
      return `pullRequest:${target.org}:${target.repoId}:${target.prId}`
    case 'run':
      return `run:${target.org}:${target.projectId}:${target.buildId}`
    case 'release':
      return `release:${target.org}:${target.projectId}:${target.releaseId}`
    case 'test':
      return `test:${testSourceKey(target.org, target.projectId, target.source)}:${target.tests.map(testKey).join(',')}`
  }
}

export function testKey(test: TestRef): string {
  return `${test.runId}.${test.resultId}`
}

export function testSourceKey(org: string, projectId: string, source: TestSourceRef): string {
  return source.kind === 'run' ? `${org}:${projectId}:run:${source.buildId}` : `${org}:${projectId}:release:${source.releaseId}`
}
