// Reads for the "All" filters: pipeline definitions with their latest runs per branch, release definitions with
// the release last deployed to each stage.
import { folderOf, type BranchRun, type ReleaseDefinitionStatus } from '../../src/shared/overview'
import { MALFORMED } from '../messages'
import { listReleases, releaseChips, type RawRelease } from './releases'
import { MAX_BUILD_IDS, optionalTimestamp, runStateOf, type RawBuild } from './builds'
import type { AdoHttp } from './http'
import { orgWebUrl } from './org'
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
}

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

export function branchRunOf(raw: RawBuild): BranchRun {
  return { buildId: expectId(raw.id), number: String(raw.buildNumber ?? raw.id), state: runStateOf(raw), finishedAt: optionalTimestamp(raw.finishTime) }
}

/** The latest finished run of each definition on a branch, by definition id. */
export async function latestOnBranch(http: AdoHttp, org: string, projectId: string, ids: readonly number[], branch: string): Promise<Map<number, BranchRun>> {
  const out = new Map<number, BranchRun>()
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
        maxBuildsPerDefinition: 1,
        queryOrder: 'finishTimeDescending'
      }
    })
    for (const raw of shaped(() => expectList<RawBuild>(data.value), MALFORMED.build)) {
      const id = raw.definition?.id
      if (typeof id === 'number' && !out.has(id)) out.set(id, branchRunOf(raw))
    }
  }
  return out
}

/** Runs still going in the project, newest first, keyed `<definition>:<branch>`. */
export async function runningByBranch(http: AdoHttp, org: string, projectId: string): Promise<Map<string, BranchRun>> {
  const { data } = await http.json<{ value: RawBuild[] }>({
    org,
    project: projectId,
    path: '/_apis/build/builds',
    query: { statusFilter: 'inProgress', queryOrder: 'queueTimeDescending', $top: RUNNING_TOP }
  })
  const out = new Map<string, BranchRun>()
  for (const raw of shaped(() => expectList<RawBuild>(data.value), MALFORMED.build)) {
    const key = runningKey(raw.definition?.id, raw.sourceBranch)
    if (key && !out.has(key)) out.set(key, branchRunOf(raw))
  }
  return out
}

export function runningKey(definitionId: unknown, branch: unknown): string | null {
  if (typeof definitionId !== 'number' || typeof branch !== 'string') return null
  return `${definitionId}:${branch.replace(/^refs\/heads\//, '').toLowerCase()}`
}

/** Every enabled release definition with the release last deployed to each stage and that deployment's state. */
export async function releaseDefinitionStatuses(http: AdoHttp, org: string, projectId: string): Promise<ReleaseDefinitionStatus[]> {
  const { data } = await http.json<{ value: RawReleaseDefinition[] }>({
    org,
    host: 'vsrm',
    project: projectId,
    path: '/_apis/release/definitions',
    query: { $expand: 'environments', queryOrder: 'nameAscending' }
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
  return definitions.map(raw => toDefinitionStatus(org, projectId, raw, releases))
}

function toDefinitionStatus(org: string, projectId: string, raw: RawReleaseDefinition, releases: ReadonlyMap<number, RawRelease>): ReleaseDefinitionStatus {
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
    })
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
