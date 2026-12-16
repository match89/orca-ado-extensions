// The "All" filters: every pipeline's latest run on chosen branches, every release definition's stages.
import type { RunState, StepState } from './pipelines'

export interface BranchRun {
  buildId: number
  number: string
  state: RunState
  finishedAt: number | null
}

export interface BranchStatus {
  branch: string
  /** The latest finished run on the branch; null when it never ran there. */
  last: BranchRun | null
  /** A newer run still going on the branch. */
  running: BranchRun | null
}

export interface PipelineStatus {
  id: number
  name: string
  /** The pipeline's folder without the leading backslash; '' at the root. */
  folder: string
  url: string
  repo: { id: string; name: string } | null
  branches: BranchStatus[]
  /** The pipeline has its own branch list rather than the project's. */
  custom: boolean
}

export interface PipelinesOverview {
  org: string
  projectId: string
  pipelines: PipelineStatus[]
  /** The project's branch list; empty means each repository's default branch. */
  branches: string[]
  updatedAt: number
  stale: boolean
  message?: string
}

export interface StageStatus {
  id: number
  name: string
  /** The release last deployed to this stage; null when nothing ever was. */
  release: { id: number; name: string } | null
  state: StepState
}

export interface ReleaseDefinitionStatus {
  id: number
  name: string
  folder: string
  url: string
  stages: StageStatus[]
}

export interface ReleasesOverview {
  org: string
  projectId: string
  definitions: ReleaseDefinitionStatus[]
  updatedAt: number
  stale: boolean
  message?: string
}

export const MAX_BRANCHES = 5
const MAX_BRANCH_CHARS = 200

/** "master, Development" → ['master', 'Development']: trimmed, `refs/heads/` dropped, duplicates and blanks out. */
export function parseBranches(text: string): string[] {
  return branchNames(text).slice(0, MAX_BRANCHES)
}

/** Every distinct branch name in typed text, without the cap. */
export function branchNames(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of text.split(/[,\n]/)) {
    const name = part.trim().replace(/^refs\/heads\//, '')
    if (name === '' || name.length > MAX_BRANCH_CHARS || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    out.push(name)
  }
  return out
}

export function folderOf(path: unknown): string {
  return typeof path === 'string' ? path.replace(/^\\+/, '').replace(/\\/g, ' / ') : ''
}
