// Reads for the "All" filters: pipeline definitions with their latest runs per branch, release definitions with
// the release last deployed to each stage.
import { firstLine, folderOf, RECENT_RUNS, type BranchRun, type CommitSummary, type RecentRelease, type ReleaseDefinitionStatus } from '../../src/shared/overview'
import { MALFORMED } from '../messages'
import { artifactBuild, listReleases, releaseChips, releaseState, releaseWebUrl, sourceOf, type RawRelease } from './releases'
import { MAX_BUILD_IDS, optionalTimestamp, runStateOf, runWebUrl, type RawBuild } from './builds'
import type { CommitWant } from './commits'
import { cutText } from './cut-text'
import type { AdoHttp } from './http'
import { orgWebUrl } from './org'
import { parsedHref } from './pr-links'
import { expectId, expectList, shaped } from './shape'

export interface RawDefinition {
  id: unknown
  name?: unknown
  path?: unknown
  repository?: { id?: unknown; name?: unknown; type?: unknown }
  _links?: { web?: { href?: unknown } }
}

export interface Definition {
  id: number
  name: string
  folder: string
  url: string
  repo: { id: string; name: string } | null
}

interface RawReleaseDefinition {
  id: unknown
  name?: unknown
  path?: unknown
  isDisabled?: unknown
  environments?: { id?: unknown; name?: unknown; rank?: unknown; currentRelease?: { id?: unknown; name?: unknown } }[]
  lastRelease?: { id?: unknown } | null
}

/** A run with the Azure Repos commit to read for it, if any; the run's commit is filled in once read. */
export interface FoundRun {
  run: BranchRun
  want: CommitWant | null
}

/** Reads each definition's newest releases, given the id of its last release. */
export type RecentReader = (definitions: readonly { id: number; lastReleaseId: number }[]) => Promise<Map<number, RecentRelease[]>>

const RUNNING_TOP = 200
const RELEASE_IDS_PER_READ = 100

export async function listDefinitions(http: AdoHttp, org: string, projectId: string): Promise<Definition[]> {
  // includeAllProperties is what brings each definition's repository.
  const { data } = await http.json<{ value: RawDefinition[] }>({
    org,
    project: projectId,
    path: '/_apis/build/definitions',
    query: { includeAllProperties: true, queryOrder: 'definitionNameAscending' }
  })
  return shaped(() => expectList<RawDefinition>(data.value).map(raw => toDefinition(org, projectId, raw)), MALFORMED.build)
}

function toDefinition(org: string, projectId: string, raw: RawDefinition): Definition {
  const id = expectId(raw.id)
  const { repository } = raw
  const repo =
    repository?.type === 'TfsGit' && typeof repository.id === 'string' && typeof repository.name === 'string' ? { id: repository.id, name: repository.name } : null
  const href = raw._links?.web?.href
  return {
    id,
    name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : `Pipeline ${id}`,
    folder: folderOf(raw.path),
    url: typeof href === 'string' && href.startsWith('https://') ? href : `${orgWebUrl(org)}/${encodeURIComponent(projectId)}/_build?definitionId=${id}`,
    repo
  }
}

/** Each repository's default branch name, without `refs/heads/`, by repository id. */
export async function defaultBranches(http: AdoHttp, org: string, projectId: string): Promise<Map<string, string>> {
  const { data } = await http.json<{ value: { id?: unknown; defaultBranch?: unknown }[] }>({ org, project: projectId, path: '/_apis/git/repositories' })
  const out = new Map<string, string>()
  for (const repo of shaped(() => expectList<{ id?: unknown; defaultBranch?: unknown }>(data.value), MALFORMED.build)) {
    if (typeof repo.id === 'string' && typeof repo.defaultBranch === 'string') out.set(repo.id, repo.defaultBranch.replace(/^refs\/heads\//, ''))
  }
  return out
}

const SHA = /^[0-9a-f]{40}$/i
const MAX_MESSAGE = 200

export function branchRunOf(raw: RawBuild, org: string, projectId: string): BranchRun {
  const buildId = expectId(raw.id)
  const href = raw._links?.web?.href
  return {
    buildId,
    number: String(raw.buildNumber ?? raw.id),
    state: runStateOf(raw),
    finishedAt: optionalTimestamp(raw.finishTime),
    commit: null,
    url: (typeof href === 'string' ? parsedHref(href) : undefined) ?? runWebUrl(org, projectId, buildId)
  }
}

/** The run, with the commit Azure DevOps names on the build until its message is read. */
export function foundRunOf(raw: RawBuild, org: string, projectId: string): FoundRun {
  const run = branchRunOf(raw, org, projectId)
  const sha = typeof raw.sourceVersion === 'string' && SHA.test(raw.sourceVersion) ? raw.sourceVersion.toLowerCase() : null
  if (!sha) return { run, want: null }
  const message = raw.triggerInfo?.['ci.message']
  run.commit = { id: sha, message: typeof message === 'string' ? cutText(firstLine(message), MAX_MESSAGE) : '', author: '' }
  const repo = raw.repository
  return { run, want: repo?.type === 'TfsGit' && typeof repo.id === 'string' ? { repoId: repo.id, id: sha } : null }
}

/** Fills in the commits read for the runs that have one. */
export function withCommits(found: Iterable<FoundRun>, commits: ReadonlyMap<string, CommitSummary>): void {
  for (const { run, want } of found) {
    const commit = want ? commits.get(want.id) : undefined
    if (commit) run.commit = commit
  }
}

/** The latest finished runs of each definition on a branch, newest first, by definition id. */
export async function latestOnBranch(http: AdoHttp, org: string, projectId: string, ids: readonly number[], branch: string): Promise<Map<number, FoundRun[]>> {
  const out = new Map<number, FoundRun[]>()
  for (let start = 0; start < ids.length; start += MAX_BUILD_IDS) {
    const chunk = ids.slice(start, start + MAX_BUILD_IDS)
    const { data } = await http.json<{ value: RawBuild[] }>({
      org,
      project: projectId,
      path: '/_apis/build/builds',
      query: {
        definitions: chunk.join(','),
        branchName: `refs/heads/${branch}`,
        statusFilter: 'completed',
        maxBuildsPerDefinition: RECENT_RUNS,
        queryOrder: 'finishTimeDescending',
        $top: chunk.length * RECENT_RUNS
      }
    })
    for (const raw of shaped(() => expectList<RawBuild>(data.value), MALFORMED.build)) {
      const id = raw.definition?.id
      if (typeof id !== 'number') continue
      const runs = out.get(id) ?? []
      if (runs.length < RECENT_RUNS) out.set(id, [...runs, foundRunOf(raw, org, projectId)])
    }
  }
  return out
}

/** Runs still going in the project, newest first, keyed `<definition>:<branch>`. */
export async function runningByBranch(http: AdoHttp, org: string, projectId: string): Promise<Map<string, FoundRun>> {
  const { data } = await http.json<{ value: RawBuild[] }>({
    org,
    project: projectId,
    path: '/_apis/build/builds',
    query: { statusFilter: 'inProgress', queryOrder: 'queueTimeDescending', $top: RUNNING_TOP }
  })
  const out = new Map<string, FoundRun>()
  for (const raw of shaped(() => expectList<RawBuild>(data.value), MALFORMED.build)) {
    const key = runningKey(raw.definition?.id, raw.sourceBranch)
    if (key && !out.has(key)) out.set(key, foundRunOf(raw, org, projectId))
  }
  return out
}

export function runningKey(definitionId: unknown, branch: unknown): string | null {
  if (typeof definitionId !== 'number' || typeof branch !== 'string') return null
  return `${definitionId}:${branch.replace(/^refs\/heads\//, '').toLowerCase()}`
}

/** Every enabled release definition with the release last deployed to each stage, that deployment's state and its newest releases. */
export async function releaseDefinitionStatuses(http: AdoHttp, org: string, projectId: string, readRecent: RecentReader): Promise<ReleaseDefinitionStatus[]> {
  const { data } = await http.json<{ value: RawReleaseDefinition[] }>({
    org,
    host: 'vsrm',
    project: projectId,
    path: '/_apis/release/definitions',
    query: { $expand: 'environments,lastRelease', queryOrder: 'nameAscending' }
  })
  const definitions = shaped(() => expectList<RawReleaseDefinition>(data.value), MALFORMED.release).filter(raw => raw.isDisabled !== true)
  const ids = [...new Set(definitions.flatMap(raw => (raw.environments ?? []).map(env => env.currentRelease?.id)).filter(isPositive))]
  const releases = new Map<number, RawRelease>()
  for (let start = 0; start < ids.length; start += RELEASE_IDS_PER_READ) {
    const chunk = ids.slice(start, start + RELEASE_IDS_PER_READ)
    for (const release of await listReleases(http, org, projectId, { ids: chunk, top: chunk.length })) {
      if (typeof release.id === 'number') releases.set(release.id, release)
    }
  }
  const withReleases = definitions.flatMap(raw => {
    const lastReleaseId = raw.lastRelease?.id
    return typeof raw.id === 'number' && isPositive(lastReleaseId) ? [{ id: raw.id, lastReleaseId }] : []
  })
  const recent = await readRecent(withReleases)
  return definitions.map(raw => toDefinitionStatus(org, projectId, raw, releases, recent))
}

/** A definition's newest releases, newest first. */
export function recentReleases(http: AdoHttp, org: string, projectId: string, definitionId: number): Promise<RawRelease[]> {
  return listReleases(http, org, projectId, { definitionId, top: RECENT_RUNS })
}

/** A release for the outcome strip, with the commit to read for it, if any. */
export function recentReleaseOf(raw: RawRelease, org: string, projectId: string): { release: RecentRelease; want: CommitWant | null } {
  const id = expectId(raw.id)
  const stages = releaseChips(raw).map(stage => stage.state)
  const build = artifactBuild(raw)
  const sha = build?.commitId && SHA.test(build.commitId) ? build.commitId.toLowerCase() : null
  return {
    release: {
      id,
      name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : `Release ${id}`,
      state: releaseState(raw, stages),
      createdAt: optionalTimestamp(raw.createdOn) ?? 0,
      source: sourceOf(raw),
      commit: sha ? { id: sha, message: '', author: '' } : null,
      url: releaseWebUrl(org, projectId, id)
    },
    want: sha && build?.repoId ? { repoId: build.repoId, id: sha } : null
  }
}

function toDefinitionStatus(
  org: string,
  projectId: string,
  raw: RawReleaseDefinition,
  releases: ReadonlyMap<number, RawRelease>,
  recent: ReadonlyMap<number, RecentRelease[]>
): ReleaseDefinitionStatus {
  const id = expectId(raw.id)
  const environments = [...(raw.environments ?? [])].sort((a, b) => Number(a.rank ?? 0) - Number(b.rank ?? 0))
  return {
    id,
    name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : `Release definition ${id}`,
    folder: folderOf(raw.path),
    url: `${orgWebUrl(org)}/${encodeURIComponent(projectId)}/_release?_a=releases&view=mine&definitionId=${id}`,
    stages: environments.flatMap(env => {
      if (typeof env.id !== 'number') return []
      const releaseId = env.currentRelease?.id
      const release = isPositive(releaseId) ? releases.get(releaseId) : undefined
      // A release's stage carries the definition's stage id, so a stage renamed since still matches.
      const state = release ? stateOfStage(release, env.id) : 'pending'
      const name = typeof env.name === 'string' && env.name !== '' ? env.name : `Stage ${env.id}`
      return [{ id: env.id, name, release: release && isPositive(releaseId) ? { id: releaseId, name: typeof release.name === 'string' ? release.name : `Release ${releaseId}` } : null, state }]
    }),
    recent: recent.get(id) ?? []
  }
}

function stateOfStage(release: RawRelease, definitionEnvironmentId: number): ReleaseDefinitionStatus['stages'][number]['state'] {
  const env = (release.environments ?? []).find(item => item.definitionEnvironmentId === definitionEnvironmentId)
  if (!env) return 'pending'
  return releaseChips({ ...release, environments: [env] })[0]?.state ?? 'pending'
}

function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}
