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
