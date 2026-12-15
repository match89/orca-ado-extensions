import { atom, plugin, read, set } from 'orca'
import { actionNotice, SETUP_LABELS } from '../../shared/action-flow'
import type { ActionFileRow, ActionFileText, SetupOverview, SetupProject } from '../../shared/setup'
import type { StartNotice } from '../../shared/start-flow'
import { LONG_WAIT, messageOf } from '../state'
import { reloadHandbacks } from './handback-section'

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'failed'; message: string }

export interface Review { row: ActionFileRow; file: ActionFileText }

// Per org, then per `org:projectId`; tickets keep a late reply off a newer one.
export const projects = atom<Record<string, Loaded<SetupProject[]>>>({})
export const overviews = atom<Record<string, Loaded<SetupOverview>>>({})
export const chosen = atom<string | null>('setupProject', null, { persist: 'workspace' })
export const busy = atom(false)
export const notice = atom<StartNotice | null>(null)
export const reviewing = atom<Review | null>(null)

const tickets = new Map<string, number>()
let ticket = 0

export function overviewKey(org: string, projectId: string): string {
  return `${org}:${projectId}`
}

/** The project shown: the one chosen, while it is listed, else the first. */
export function shownProject(list: readonly SetupProject[]): SetupProject | null {
  return list.find(each => each.projectId === read(chosen)) ?? list[0] ?? null
}

/** The count on the tab: changes of the project shown, once its overview was read. */
export function changeCount(org: string): number {
  const listed = read(projects)[org]
  const project = listed?.status === 'ready' ? shownProject(listed.value) : null
  const overview = project ? read(overviews)[overviewKey(org, project.projectId)] : undefined
  return overview?.status === 'ready' ? overview.value.changes.length : 0
}

export function loadProjectsWhenNew(org: string): void {
  if (read(projects)[org] || tickets.has(`projects:${org}`)) return
  tickets.set(`projects:${org}`, 0)
  void Promise.resolve().then(() => loadProjects(org))
}

export async function loadProjects(org: string): Promise<void> {
  const key = `projects:${org}`
  const mine = ++ticket
  tickets.set(key, mine)
  set(projects, { ...read(projects), [org]: { status: 'loading' } })
  let loaded: Loaded<SetupProject[]>
  try {
    loaded = { status: 'ready', value: await plugin.request('setup.projects', { org }) }
  } catch (error) {
    loaded = { status: 'failed', message: messageOf(error) }
  }
  if (tickets.get(key) === mine) set(projects, { ...read(projects), [org]: loaded })
}

export function loadOverviewWhenNew(org: string, projectId: string): void {
  const key = overviewKey(org, projectId)
  if (read(overviews)[key] || tickets.has(key)) return
  tickets.set(key, 0)
  void Promise.resolve().then(() => loadOverview(org, projectId))
}

export async function loadOverview(org: string, projectId: string): Promise<void> {
  const key = overviewKey(org, projectId)
  const mine = ++ticket
  tickets.set(key, mine)
  const before = read(overviews)[key]
  // A reload keeps showing what was there until the new overview arrives.
  if (before?.status !== 'ready') set(overviews, { ...read(overviews), [key]: { status: 'loading' } })
  let loaded: Loaded<SetupOverview>
  try {
    loaded = { status: 'ready', value: await plugin.request('setup.overview', { org, projectId }, LONG_WAIT) }
  } catch (error) {
    loaded = { status: 'failed', message: messageOf(error) }
  }
  if (tickets.get(key) === mine) set(overviews, { ...read(overviews), [key]: loaded })
  // A draft the setup agent wrote shows up with the overview.
  reloadHandbacks({ kind: 'project', org, projectId })
}

export function chooseProject(projectId: string): void {
  set(chosen, projectId)
  set(notice, null)
  set(reviewing, null)
}

async function work(run: () => Promise<StartNotice | null>, after: () => Promise<void>): Promise<void> {
  set(busy, true)
  set(notice, null)
  try {
    set(notice, await run())
  } catch (error) {
    set(notice, { tone: 'danger', text: messageOf(error) })
  } finally {
    set(busy, false)
  }
  await after()
}

export function runSetup(org: string, projectId: string, changesOnly: boolean): Promise<void> {
  return work(
    async () => actionNotice(SETUP_LABELS.run, await plugin.request('setup.run', { org, projectId, changesOnly }, LONG_WAIT)),
    () => loadOverview(org, projectId)
  )
}

export function markSeen(org: string, projectId: string): Promise<void> {
  return work(
    async () => {
      await plugin.request('setup.markSeen', { org, projectId })
      return null
    },
    () => loadOverview(org, projectId)
  )
}

export function startReview(org: string, projectId: string, row: ActionFileRow): Promise<void> {
  return work(
    async () => {
      set(reviewing, { row, file: await plugin.request('setup.fileText', { org, projectId, source: row.source, file: row.file }) })
      return null
    },
    async () => {}
  )
}

export function trustReviewed(org: string, projectId: string, { file }: Review): Promise<void> {
  return work(
    async () => {
      const result = await plugin.request('setup.trust', { org, projectId, source: file.source, file: file.file, hash: file.hash })
      set(reviewing, null)
      return 'status' in result ? { tone: result.tone, text: result.message } : null
    },
    () => loadOverview(org, projectId)
  )
}

export function forgetSetup(): void {
  tickets.clear()
  set(projects, {})
  set(overviews, {})
  set(notice, null)
  set(reviewing, null)
  set(busy, false)
}
