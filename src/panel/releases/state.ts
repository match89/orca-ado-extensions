import { atom, plugin, read, set, shell, update } from 'orca'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../../shared/messages'
import type { ReleaseFilter, ReleasesSnapshot, ReleaseSummary } from '../../shared/releases'
import type { OrgStatus } from '../../shared/types'
import { LONG_WAIT, linkedProject } from '../state'
import { syncSurface, type SyncedSurface } from '../surface-sync'
import { surfaceVisibility } from '../visibility'

type Load = { status: 'idle' | 'loading' | 'ready' } | { status: 'failed'; message: string }

/** The release filters plus All, which lists every release definition rather than releases. */
export type ReleasesView = ReleaseFilter | 'all'

export const releaseFilter = atom<ReleasesView>('releasesFilter', 'mine', { persist: 'workspace' })
export const snapshot = atom<ReleasesSnapshot | null>(null)
export const load = atom<Load>({ status: 'idle' })
export const notice = atom<string | null>(null)
export const refreshing = atom(false)
const notes = atom<Record<number, string>>({})
const inFlight = atom<string[]>([])
const source = atom<string | null>(null)
// The linked Azure DevOps project the releases come from; the surface is keyed by org alone.
const project = atom<string>('')
const visibility = surfaceVisibility('releases')

export const hideReleases = visibility.hide

export const noteOf = (releaseId: number): string | undefined => read(notes)[releaseId]

export const isBusy = (key: string): boolean => read(inFlight).includes(key)

const current = (org: string): boolean => read(source) === org

async function loadSnapshot(org: string): Promise<void> {
  const projectId = read(project)
  if (!projectId) return
  set(load, { status: 'loading' })
  try {
    const next = await plugin.request('releases.snapshot', { org, projectId })
    if (!current(org) || read(project) !== projectId) return
    set(snapshot, next)
    set(load, { status: 'ready' })
  } catch (error) {
    if (current(org)) set(load, { status: 'failed', message: messageOf(error) })
  }
}

function reset(): void {
  set(snapshot, null)
  set(notes, {})
  set(inFlight, [])
  set(notice, null)
  set(refreshing, false)
  set(load, { status: 'idle' })
}

const surface: SyncedSurface = {
  tab: 'releases',
  source,
  visibility,
  isIdle: () => read(load).status === 'idle',
  reset,
  load: org => void loadSnapshot(org)
}

export function syncReleases(org: OrgStatus | null, onScreen: boolean): void {
  const projectId = org ? linkedProject(org).id : ''
  if (read(project) !== projectId) {
    void Promise.resolve().then(() => {
      if (read(project) === projectId) return
      set(project, projectId)
      reset()
    })
  }
  syncSurface(surface, projectId ? org : null, onScreen)
}

export function acceptReleases(next: ReleasesSnapshot): void {
  if (!current(next.org) || read(project) !== next.projectId) return
  set(snapshot, next)
  set(load, { status: 'ready' })
}

export function retryLoad(): void {
  const org = read(source)
  if (org) void loadSnapshot(org)
}

export async function refresh(org: string): Promise<void> {
  const projectId = read(project)
  set(refreshing, true)
  set(notice, null)
  try {
    const next = await plugin.request('releases.refresh', { org, projectId })
    if (current(org)) set(snapshot, next)
  } catch (error) {
    if (current(org)) set(notice, messageOf(error))
  }
  if (current(org)) set(refreshing, false)
}

export const selectFilter = (filter: ReleasesView): void => set(releaseFilter, filter)

function setNote(releaseId: number, text: string | null): void {
  update(notes, all => {
    const next = { ...all }
    if (text === null) delete next[releaseId]
    else next[releaseId] = text
    return next
  })
}

async function exclusively(key: string, org: string, work: () => Promise<void>): Promise<void> {
  if (isBusy(key)) return
  update(inFlight, keys => [...keys, key])
  try {
    await work()
  } finally {
    if (current(org)) update(inFlight, keys => keys.filter(item => item !== key))
  }
}

export function openRelease(org: string, release: ReleaseSummary): Promise<void> {
  return exclusively(`open:${release.releaseId}`, org, async () => {
    setNote(release.releaseId, null)
    try {
      const result = await plugin.request('releases.open', { org, projectId: release.projectId, releaseId: release.releaseId }, LONG_WAIT)
      if (current(org) && !result.opened) setNote(release.releaseId, result.message ?? messageOf(null))
    } catch (error) {
      if (current(org)) setNote(release.releaseId, messageOf(error))
    }
  })
}

export function openInAzureDevOps(org: string, release: ReleaseSummary): void {
  setNote(release.releaseId, null)
  const show = (text: string): void => {
    if (current(org)) setNote(release.releaseId, text)
  }
  shell.openExternal(release.url).then(
    result => {
      if (!result.opened && result.reason === 'consent-unavailable') show(OPEN_LINK_UNAVAILABLE)
    },
    error => show(messageOf(error))
  )
}

export function toggleWatch(org: string, release: ReleaseSummary): Promise<void> {
  return exclusively(`watch:${release.releaseId}`, org, async () => {
    setNote(release.releaseId, null)
    try {
      await plugin.request('releases.watch', { org, projectId: release.projectId, releaseId: release.releaseId, watched: !release.watched })
    } catch (error) {
      if (current(org)) setNote(release.releaseId, messageOf(error))
    }
  })
}
