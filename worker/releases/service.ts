import type { ReleasesSnapshot, ReleaseSummary } from '../../src/shared/releases'
import { isReleaseId } from '../../src/shared/releases'
import { AdoError, type AdoHttp } from '../ado/http'
import { getRelease, listReleases, toReleaseSummary, type RawRelease } from '../ado/releases'
import { badRequest, BAD_RELEASE, failureMessage, RELEASES_MORE_BODY, RELEASES_LOAD_FAILED, RELEASES_NEED_READ, releaseBody, releaseFailedTitle, releaseFinishedTitle } from '../messages'
import { loadFailure } from '../org-status'
import { cutNote, type Shown } from '../pipelines/notify'
import type { Scheduler } from '../poll/scheduler'

export interface ReleasesServiceDeps {
  http: AdoHttp
  scheduler: Scheduler
  me: (org: string) => Promise<string>
  post: (snapshot: ReleasesSnapshot) => void
  notify: (note: Shown) => Promise<unknown>
  notifyWatched: () => boolean
  now: () => number
  log: (message: string) => void
}

export interface ReleasesService {
  snapshot(input: { org: string; projectId: string }): Promise<ReleasesSnapshot>
  refresh(input: { org: string; projectId: string }): Promise<ReleasesSnapshot>
  watch(input: { org: string; projectId: string; releaseId: number; watched: boolean }): Promise<{ ok: true }>
  isWatched(org: string, releaseId: number): boolean
  visibility(input: { org: string; visible: boolean }): { ok: true }
  /** One release, read fresh, with the summary the list would show. */
  release(input: { org: string; projectId: string; releaseId: number }): Promise<{ raw: RawRelease; summary: ReleaseSummary }>
  dispose(): void
}

interface OrgReleases {
  projectId: string
  snapshot: ReleasesSnapshot | null
  loadedAt: number
  loading: Promise<ReleasesSnapshot> | null
}

const LIST_MS = { visibleMs: 60_000, backgroundMs: null }
const WATCH_MS = { visibleMs: 60_000, backgroundMs: 60_000 }
const FRESH_MS = 20_000
const WATCH_JOB = 'releases:watch'
const MAX_WATCHED = 20

export function createReleasesService(deps: ReleasesServiceDeps): ReleasesService {
  const { scheduler, now } = deps
  const orgs = new Map<string, OrgReleases>()
  const watched = new Map<string, { org: string; projectId: string; releaseId: number }>()

  const watchKey = (org: string, releaseId: number) => `${org}:${releaseId}`
  const listKey = (org: string) => `releases:${org}`
  const isWatched = (org: string, releaseId: number) => watched.has(watchKey(org, releaseId))

  function entryOf(org: string, projectId: string): OrgReleases {
    const existing = orgs.get(org)
    if (existing?.projectId === projectId) return existing
    const entry: OrgReleases = { projectId, snapshot: null, loadedAt: -Infinity, loading: null }
    orgs.set(org, entry)
    scheduler.upsert({ key: listKey(org), org, ...LIST_MS, run: () => poll(org) })
    return entry
  }

  function failure(error: unknown): AdoError {
    if (error instanceof AdoError && error.code === 'forbidden') return new AdoError('forbidden', 403, RELEASES_NEED_READ)
    return loadFailure(error, RELEASES_LOAD_FAILED)
  }

  async function read(org: string, entry: OrgReleases): Promise<ReleasesSnapshot> {
    const me = await deps.me(org)
    const raw = await listReleases(deps.http, org, entry.projectId)
    const releases = raw.map(release => toReleaseSummary(org, entry.projectId, release, me, false)).map(release => ({ ...release, watched: isWatched(org, release.releaseId) }))
    return { org, projectId: entry.projectId, releases, updatedAt: now(), stale: false }
  }

  function load(org: string, entry: OrgReleases): Promise<ReleasesSnapshot> {
    entry.loading ??= (async () => {
      try {
        const snapshot = await read(org, entry)
        if (orgs.get(org) === entry) {
          entry.snapshot = snapshot
          entry.loadedAt = now()
          deps.post(snapshot)
        }
        return snapshot
      } catch (error) {
        const failed = failure(error)
        if (entry.snapshot && orgs.get(org) === entry) {
          entry.snapshot = { ...entry.snapshot, stale: true, message: failureMessage(failed, RELEASES_LOAD_FAILED) }
          deps.post(entry.snapshot)
          return entry.snapshot
        }
        throw failed
      } finally {
        entry.loading = null
      }
    })()
    return entry.loading
  }

  async function poll(org: string): Promise<void> {
    const entry = orgs.get(org)
    if (entry) await load(org, entry).catch(() => {})
  }

  function syncWatchJob(): void {
    if (watched.size > 0) scheduler.upsert({ key: WATCH_JOB, ...WATCH_MS, run: () => pollWatched() })
    else scheduler.remove(WATCH_JOB)
  }

  async function pollWatched(): Promise<void> {
    const byProject = new Map<string, { org: string; projectId: string; ids: number[] }>()
    for (const key of watched.values()) {
      const group = byProject.get(`${key.org}:${key.projectId}`) ?? { org: key.org, projectId: key.projectId, ids: [] }
      group.ids.push(key.releaseId)
      byProject.set(`${key.org}:${key.projectId}`, group)
    }
    const notes: Shown[] = []
    for (const { org, projectId, ids } of byProject.values()) {
      const raw = await listReleases(deps.http, org, projectId, { ids, top: ids.length }).catch(() => null)
      if (!raw) continue
      const me = await deps.me(org).catch(() => '')
      for (const release of raw.map(item => toReleaseSummary(org, projectId, item, me, true))) {
        if (release.active) continue
        watched.delete(watchKey(org, release.releaseId))
        if (deps.notifyWatched()) notes.push(finishedNote(org, release))
      }
    }
    syncWatchJob()
    if (notes.length === 0) return
    const shown = notes.length > 3 ? [...notes.slice(0, 2), { title: `${notes.length - 2} more releases finished`, body: RELEASES_MORE_BODY }] : notes
    const results = await Promise.allSettled(shown.map(note => deps.notify(note)))
    if (results.some(result => result.status === 'rejected')) deps.log('Couldn’t show a release notification.')
    for (const [org, entry] of orgs) void load(org, entry).catch(() => {})
  }

  return {
    isWatched,
    async snapshot({ org, projectId }) {
      const entry = entryOf(org, projectId)
      if (entry.snapshot && now() - entry.loadedAt < FRESH_MS) return entry.snapshot
      return load(org, entry)
    },
    refresh({ org, projectId }) {
      return load(org, entryOf(org, projectId))
    },
    async watch({ org, projectId, releaseId, watched: on }) {
      if (!isReleaseId(releaseId)) throw badRequest(BAD_RELEASE)
      const key = watchKey(org, releaseId)
      if (on && !watched.has(key) && watched.size >= MAX_WATCHED) watched.delete(watched.keys().next().value!)
      if (on) watched.set(key, { org, projectId, releaseId })
      else watched.delete(key)
      syncWatchJob()
      const entry = orgs.get(org)
      if (entry?.snapshot) {
        entry.snapshot = { ...entry.snapshot, releases: entry.snapshot.releases.map(release => (release.releaseId === releaseId ? { ...release, watched: on } : release)) }
        deps.post(entry.snapshot)
      }
      return { ok: true }
    },
    visibility({ org, visible }) {
      scheduler.setVisible(listKey(org), visible)
      if (watched.size > 0) scheduler.setVisible(WATCH_JOB, visible)
      return { ok: true }
    },
    async release({ org, projectId, releaseId }) {
      if (!isReleaseId(releaseId)) throw badRequest(BAD_RELEASE)
      try {
        const [raw, me] = await Promise.all([getRelease(deps.http, org, projectId, releaseId), deps.me(org)])
        return { raw, summary: toReleaseSummary(org, projectId, raw, me, isWatched(org, releaseId)) }
      } catch (error) {
        throw failure(error)
      }
    },
    dispose() {
      for (const org of orgs.keys()) scheduler.remove(listKey(org))
      scheduler.remove(WATCH_JOB)
      orgs.clear()
      watched.clear()
    }
  }
}

function finishedNote(org: string, release: ReleaseSummary): Shown {
  const stages = release.stages
    .filter(stage => stage.state !== 'pending')
    .map(stage => `${stage.name} ${stage.state}`)
    .join(' · ')
  const title = release.state === 'failed' ? releaseFailedTitle(release.definition.name, release.name) : releaseFinishedTitle(release.definition.name, release.name)
  const { title: cutTitle, body } = cutNote({ key: '', title, body: releaseBody(org, stages) })
  return { title: cutTitle, body }
}
