// The "All" filters: every pipeline's latest run on chosen branches, every release definition's stages.
import type { RunState, StepState } from './pipelines'

/** A commit's first line and author, to say what a run or release built. */
export interface CommitSummary {
  id: string
  message: string
  author: string
}

export interface BranchRun {
  buildId: number
  number: string
  state: RunState
  finishedAt: number | null
  /** The commit it built; null when it isn't an Azure Repos commit or couldn't be read. */
  commit: CommitSummary | null
  /** The run in Azure DevOps. */
  url: string
}

export interface BranchStatus {
  branch: string
  /** The latest finished run on the branch; null when it never ran there. */
  last: BranchRun | null
  /** Up to RECENT_RUNS finished runs on the branch, newest first; the first is `last`. */
  recent: BranchRun[]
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
  /** Starred pipeline ids, in the order they show. */
  starred: number[]
  /** The runs shown that you watch. */
  watched: number[]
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

export interface RecentRelease {
  id: number
  name: string
  state: RunState
  createdAt: number
  /** The primary artifact's version and branch, like "20261215.1 · main". */
  source: string
  commit: CommitSummary | null
  /** The release in Azure DevOps. */
  url: string
}

export interface ReleaseDefinitionStatus {
  id: number
  name: string
  folder: string
  url: string
  stages: StageStatus[]
  /** Up to RECENT_RUNS releases, newest first. */
  recent: RecentRelease[]
}

export interface ReleasesOverview {
  org: string
  projectId: string
  definitions: ReleaseDefinitionStatus[]
  /** Starred release definition ids, in the order they show. */
  starred: number[]
  /** The releases shown that you watch. */
  watched: number[]
  updatedAt: number
  stale: boolean
  message?: string
}

export const MAX_BRANCHES = 5
export const RECENT_RUNS = 5
export const MAX_STARRED = 50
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

/** Keeps known positive ids once each, in order, up to MAX_STARRED; null when the list isn't one. */
export function starredIds(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null
  const out: number[] = []
  for (const id of value) {
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null
    if (!out.includes(id)) out.push(id)
  }
  return out.length > MAX_STARRED ? null : out
}

/** The starred list with `id` swapped with the starred item shown above (-1) or below (1) it; `shown` is what a filter leaves. */
export function moveStarred(starred: readonly number[], id: number, by: -1 | 1, shown: readonly number[] = starred): number[] {
  const order = starred.filter(each => shown.includes(each))
  const at = order.indexOf(id)
  const neighbour = at < 0 ? undefined : order[at + by]
  if (neighbour === undefined) return [...starred]
  const next = [...starred]
  next[starred.indexOf(id)] = neighbour
  next[starred.indexOf(neighbour)] = id
  return next
}

/** A commit as one short line: its abbreviated id, first line and author. */
export function commitLine(commit: CommitSummary): string {
  return [commit.id.slice(0, 7), commit.message, commit.author ? `· ${commit.author}` : ''].filter(part => part !== '').join(' ')
}

/** The first line of a commit message, trimmed. */
export function firstLine(message: string): string {
  return (message.split(/\r?\n/, 1)[0] ?? '').trim()
}

/** A pipeline's newest run on any of its branches, the one its row's buttons act on. */
export function latestRun(pipeline: Pick<PipelineStatus, 'branches'>): { branch: string; run: BranchRun } | null {
  let out: { branch: string; run: BranchRun } | null = null
  for (const status of pipeline.branches) {
    for (const run of [status.running, status.last]) if (run && (!out || run.buildId > out.run.buildId)) out = { branch: status.branch, run }
  }
  return out
}

/** Every run id an overview shows, so the ones you watch can be marked. */
export const runIdsOf = (overview: Pick<PipelinesOverview, 'pipelines'>): number[] =>
  overview.pipelines.flatMap(pipeline => pipeline.branches.flatMap(status => [...status.recent, ...(status.running ? [status.running] : [])].map(run => run.buildId)))

export const releaseIdsOf = (overview: Pick<ReleasesOverview, 'definitions'>): number[] =>
  overview.definitions.flatMap(definition => definition.recent.map(release => release.id))
