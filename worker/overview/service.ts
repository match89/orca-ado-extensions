// The "All" filters of the Pipelines and Releases tabs: read on demand, kept briefly, refreshed while visible.
import { MAX_BRANCHES, parseBranches, type BranchStatus, type PipelinesOverview, type ReleasesOverview } from '../../src/shared/overview'
import { AdoError, type AdoHttp } from '../ado/http'
import { defaultBranches, latestOnBranch, listDefinitions, releaseDefinitionStatuses, runningByBranch, runningKey, type Definition } from '../ado/overview'
import type { StorePort } from '../connections'
import { badRequest, BAD_BRANCHES, failureMessage, RELEASES_LOAD_FAILED, RELEASES_NEED_READ, RUNS_LOAD_FAILED, RUNS_NEED_BUILD_READ } from '../messages'
import { loadFailure } from '../org-status'
import type { Scheduler } from '../poll/scheduler'

export interface BranchConfig {
  project: string[]
  /** Per pipeline id. */
  pipelines: Record<string, string[]>
}

export interface OverviewDeps {
  http: AdoHttp
  store: StorePort
  scheduler: Scheduler
  postPipelines: (overview: PipelinesOverview) => void
  postReleases: (overview: ReleasesOverview) => void
  now: () => number
}

type Surface = 'pipelines' | 'releases'
type ProjectInput = { org: string; projectId: string; refresh?: boolean }

export interface OverviewService {
  pipelines(input: ProjectInput): Promise<PipelinesOverview>
  releases(input: ProjectInput): Promise<ReleasesOverview>
  /** Without pipelineId, the project's list; for a pipeline, null or an empty list drops its own list. */
  setBranches(input: { org: string; projectId: string; pipelineId?: number; branches: string[] | null }): Promise<PipelinesOverview>
  visibility(surface: Surface, input: { org: string; visible: boolean }): void
  dispose(): void
}

interface Entry<T> {
  projectId: string
  value: T | null
  loadedAt: number
  loading: Promise<T> | null
}

const FRESH_MS = 30_000
// Definitions and default branches change rarely, and the definitions read is the large one.
const SLOW_MS = 10 * 60_000
const POLL = { visibleMs: 60_000, backgroundMs: null }
const BRANCH_READS = 4

function slowCache<T>(now: () => number) {
  const hits = new Map<string, { at: number; value: Promise<T> }>()
  return {
    get(key: string, read: () => Promise<T>, force: boolean): Promise<T> {
      const hit = hits.get(key)
      if (hit && !force && now() - hit.at < SLOW_MS) return hit.value
      const value = read()
      hits.set(key, { at: now(), value })
      value.catch(() => {
        if (hits.get(key)?.value === value) hits.delete(key)
      })
      return value
    },
    clear: () => hits.clear()
  }
}

export function createOverviewService(deps: OverviewDeps): OverviewService {
  const { scheduler, now } = deps
  const definitions = slowCache<Definition[]>(now)
  const defaults = slowCache<Map<string, string>>(now)
  const jobs = new Set<string>()
  // The panel may say the view is shown before its first read creates the job.
  const shown = new Set<string>()
  const jobKey = (surface: Surface, org: string) => `overview:${surface}:${org}`
  const configKey = (org: string, projectId: string) => `pipelines:branches:${org}:${projectId}`

  async function config(org: string, projectId: string): Promise<BranchConfig> {
    const stored = await deps.store.get<Partial<BranchConfig>>(configKey(org, projectId))
    const project = Array.isArray(stored?.project) ? parseBranches(stored.project.filter(isText).join(',')) : []
    const pipelines: Record<string, string[]> = {}
    if (stored?.pipelines && typeof stored.pipelines === 'object') {
      for (const [id, list] of Object.entries(stored.pipelines)) {
        const parsed = Array.isArray(list) ? parseBranches(list.filter(isText).join(',')) : []
        if (parsed.length > 0) pipelines[id] = parsed
      }
    }
    return { project, pipelines }
  }

  async function readPipelines(org: string, projectId: string, force: boolean): Promise<PipelinesOverview> {
    const key = `${org}:${projectId}`
    const [defs, branches] = await Promise.all([definitions.get(key, () => listDefinitions(deps.http, org, projectId), force), config(org, projectId)])
    const needDefaults = branches.project.length === 0 && defs.some(def => !branches.pipelines[def.id])
    const repoDefaults = needDefaults ? await defaults.get(key, () => defaultBranches(deps.http, org, projectId), force) : new Map<string, string>()
    const listOf = (def: Definition): string[] => {
      const own = branches.pipelines[def.id]
      if (own) return own
      if (branches.project.length > 0) return branches.project
      const fallback = def.repo ? repoDefaults.get(def.repo.id) : undefined
      return fallback ? [fallback] : []
    }
    const byBranch = new Map<string, number[]>()
    for (const def of defs) for (const branch of listOf(def)) byBranch.set(branch, [...(byBranch.get(branch) ?? []), def.id])
    const latest = new Map<string, Awaited<ReturnType<typeof latestOnBranch>>>()
    const queue = [...byBranch.entries()]
    const work = async (): Promise<void> => {
      for (let next = queue.shift(); next; next = queue.shift()) latest.set(next[0], await latestOnBranch(deps.http, org, projectId, next[1], next[0]))
    }
    const [running] = await Promise.all([runningByBranch(deps.http, org, projectId), ...Array.from({ length: Math.min(BRANCH_READS, queue.length) }, work)])
    return {
      org,
      projectId,
      branches: branches.project,
      pipelines: defs.map(def => ({
        id: def.id,
        name: def.name,
        folder: def.folder,
        url: def.url,
        repo: def.repo,
        custom: Boolean(branches.pipelines[def.id]),
        branches: listOf(def).map((branch): BranchStatus => {
          const last = latest.get(branch)?.get(def.id) ?? null
          const going = running.get(runningKey(def.id, branch) ?? '') ?? null
          return { branch, last, running: going && (!last || going.buildId > last.buildId) ? going : null }
        })
      })),
      updatedAt: now(),
      stale: false
    }
  }

  async function readReleases(org: string, projectId: string): Promise<ReleasesOverview> {
    return { org, projectId, definitions: await releaseDefinitionStatuses(deps.http, org, projectId), updatedAt: now(), stale: false }
  }

  function loader<T extends { stale: boolean; message?: string }>(
    surface: Surface,
    read: (org: string, projectId: string, force: boolean) => Promise<T>,
    post: (value: T) => void,
    fail: (error: unknown) => AdoError,
    fallback: string
  ) {
    const entries = new Map<string, Entry<T>>()

    function entryOf(org: string, projectId: string): Entry<T> {
      const existing = entries.get(org)
      if (existing?.projectId === projectId) return existing
      const entry: Entry<T> = { projectId, value: null, loadedAt: -Infinity, loading: null }
      entries.set(org, entry)
      const key = jobKey(surface, org)
      jobs.add(key)
      scheduler.upsert({
        key,
        org,
        ...POLL,
        run: async () => {
          const current = entries.get(org)
          if (current) await load(org, current, false).catch(() => {})
        }
      })
      if (shown.has(key)) scheduler.setVisible(key, true)
      return entry
    }

    function load(org: string, entry: Entry<T>, force: boolean): Promise<T> {
      entry.loading ??= (async () => {
        try {
          const value = await read(org, entry.projectId, force)
          if (entries.get(org) === entry) {
            entry.value = value
            entry.loadedAt = now()
            post(value)
          }
          return value
        } catch (error) {
          const failed = fail(error)
          if (entry.value && entries.get(org) === entry) {
            entry.value = { ...entry.value, stale: true, message: failureMessage(failed, fallback) }
            post(entry.value)
            return entry.value
          }
          throw failed
        } finally {
          entry.loading = null
        }
      })()
      return entry.loading
    }

    return {
      get({ org, projectId, refresh }: ProjectInput): Promise<T> {
        const entry = entryOf(org, projectId)
        if (!refresh && entry.value && now() - entry.loadedAt < FRESH_MS) return Promise.resolve(entry.value)
        return load(org, entry, refresh === true)
      },
      async reload(org: string, projectId: string): Promise<T> {
        const entry = entryOf(org, projectId)
        // A read already going may have started before the change, so wait for it and read again.
        await entry.loading?.catch(() => {})
        return load(org, entry, false)
      },
      clear: () => entries.clear()
    }
  }

  const failure = (forbidden: string, fallback: string) => (error: unknown) =>
    error instanceof AdoError && error.code === 'forbidden' ? new AdoError('forbidden', 403, forbidden) : loadFailure(error, fallback)

  const pipelines = loader('pipelines', readPipelines, deps.postPipelines, failure(RUNS_NEED_BUILD_READ, RUNS_LOAD_FAILED), RUNS_LOAD_FAILED)
  const releases = loader('releases', readReleases, deps.postReleases, failure(RELEASES_NEED_READ, RELEASES_LOAD_FAILED), RELEASES_LOAD_FAILED)

  return {
    pipelines: input => pipelines.get(input),
    releases: input => releases.get(input),
    async setBranches({ org, projectId, pipelineId, branches }) {
      if (branches !== null && (!Array.isArray(branches) || !branches.every(isText) || branches.length > MAX_BRANCHES)) throw badRequest(BAD_BRANCHES)
      if (pipelineId !== undefined && (typeof pipelineId !== 'number' || !Number.isSafeInteger(pipelineId) || pipelineId <= 0)) throw badRequest(BAD_BRANCHES)
      const current = await config(org, projectId)
      const list = branches === null ? [] : parseBranches(branches.join(','))
      const next: BranchConfig =
        pipelineId === undefined ? { ...current, project: list } : { ...current, pipelines: withList(current.pipelines, String(pipelineId), list) }
      await deps.store.set(configKey(org, projectId), next)
      return pipelines.reload(org, projectId)
    },
    visibility(surface, { org, visible }) {
      const key = jobKey(surface, org)
      if (visible) shown.add(key)
      else shown.delete(key)
      scheduler.setVisible(key, visible)
    },
    dispose() {
      for (const key of jobs) scheduler.remove(key)
      jobs.clear()
      shown.clear()
      pipelines.clear()
      releases.clear()
      definitions.clear()
      defaults.clear()
    }
  }
}

function withList(all: Record<string, string[]>, id: string, list: readonly string[]): Record<string, string[]> {
  const next = { ...all }
  if (list.length > 0) next[id] = [...list]
  else delete next[id]
  return next
}

function isText(value: unknown): value is string {
  return typeof value === 'string'
}
