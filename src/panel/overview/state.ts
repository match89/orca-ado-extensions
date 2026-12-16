import { atom, plugin, read, set, shell, update, type Atom } from 'orca'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../../shared/messages'
import { branchNames, MAX_BRANCHES, type PipelinesOverview, type ReleasesOverview } from '../../shared/overview'
import type { OrgStatus } from '../../shared/types'
import { LONG_WAIT, linkedProject, shownTab, type TabId } from '../state'
import { hostIsVisible, surfaceVisibility } from '../visibility'

type Load = { status: 'idle' | 'loading' | 'ready' } | { status: 'failed'; message: string }
type Key = { org: string; projectId: string }
/** Whose branches the editor changes: the project's list, or one pipeline's own. */
export type BranchTarget = 'project' | number

export interface Overview<T extends Key> {
  tab: TabId
  value: Atom<T | null>
  load: Atom<Load>
  refreshing: Atom<boolean>
  notice: Atom<string | null>
  search: Atom<string>
  notes: Atom<Record<number, string>>
  source: Atom<string | null>
  visibility: ReturnType<typeof surfaceVisibility>
  request: (key: Key & { refresh?: boolean }) => Promise<T>
}

function overview<T extends Key>(tab: TabId, surface: 'pipelinesAll' | 'releasesAll', request: Overview<T>['request']): Overview<T> {
  return {
    tab,
    value: atom<T | null>(null),
    load: atom<Load>({ status: 'idle' }),
    refreshing: atom(false),
    notice: atom<string | null>(null),
    search: atom(''),
    notes: atom<Record<number, string>>({}),
    source: atom<string | null>(null),
    visibility: surfaceVisibility(surface),
    request
  }
}

export const pipelinesAll = overview<PipelinesOverview>('pipelines', 'pipelinesAll', input => plugin.request('runs.overview', input))
export const releasesAll = overview<ReleasesOverview>('releases', 'releasesAll', input => plugin.request('releases.overview', input))
export const branchEditor = atom<{ target: BranchTarget; text: string } | null>(null)
export const savingBranches = atom(false)
export const branchNotice = atom<string | null>(null)

export const TOO_MANY_BRANCHES = `Name up to ${MAX_BRANCHES} branches.`

const keyOf = ({ org, projectId }: Key): string => `${org}|${projectId}`
const parse = (key: string): Key => {
  const [org = '', projectId = ''] = key.split('|')
  return { org, projectId }
}
const isCurrent = <T extends Key>(view: Overview<T>, key: Key): boolean => read(view.source) === keyOf(key)

function reset<T extends Key>(view: Overview<T>): void {
  set(view.value, null)
  set(view.load, { status: 'idle' })
  set(view.refreshing, false)
  set(view.notice, null)
  set(view.notes, {})
  if (view.tab === 'pipelines') {
    set(branchEditor, null)
    set(branchNotice, null)
    set(savingBranches, false)
  }
}

async function loadOverview<T extends Key>(view: Overview<T>, key: Key): Promise<void> {
  set(view.load, { status: 'loading' })
  try {
    const next = await view.request(key)
    if (!isCurrent(view, key)) return
    set(view.value, next)
    set(view.load, { status: 'ready' })
  } catch (error) {
    if (isCurrent(view, key)) set(view.load, { status: 'failed', message: messageOf(error) })
  }
}

function sync<T extends Key>(view: Overview<T>, org: OrgStatus | null, onScreen: boolean, chosen: boolean): void {
  const connected = org?.state === 'connected' ? org.org : null
  const projectId = org ? linkedProject(org).id : ''
  const key = connected && projectId ? keyOf({ org: connected, projectId }) : null
  const shown = key !== null && chosen && onScreen && hostIsVisible() && shownTab() === view.tab
  void Promise.resolve().then(() => {
    if (read(view.source) !== key) {
      set(view.source, key)
      reset(view)
    }
    if (key && shown && read(view.load).status === 'idle') void loadOverview(view, parse(key))
    view.visibility.report(shown ? connected : null)
  })
}

/** Called while the panel renders, like the other surfaces; the flags say each tab shows its All filter. */
export function syncOverviews(org: OrgStatus | null, onScreen: boolean, pipelines: boolean, releases: boolean): void {
  sync(pipelinesAll, org, onScreen, pipelines)
  sync(releasesAll, org, onScreen, releases)
}

export function hideOverviews(): void {
  pipelinesAll.visibility.hide()
  releasesAll.visibility.hide()
}

function accept<T extends Key>(view: Overview<T>, next: T): void {
  if (!isCurrent(view, next)) return
  set(view.value, next)
  set(view.load, { status: 'ready' })
}

export const acceptPipelinesOverview = (next: PipelinesOverview): void => accept(pipelinesAll, next)
export const acceptReleasesOverview = (next: ReleasesOverview): void => accept(releasesAll, next)

export function retryOverview<T extends Key>(view: Overview<T>): void {
  const key = read(view.source)
  if (key) void loadOverview(view, parse(key))
}

export async function refreshOverview<T extends Key>(view: Overview<T>): Promise<void> {
  const source = read(view.source)
  if (!source || read(view.refreshing)) return
  const key = parse(source)
  set(view.refreshing, true)
  set(view.notice, null)
  try {
    const next = await view.request({ ...key, refresh: true })
    if (isCurrent(view, key)) set(view.value, next)
  } catch (error) {
    if (isCurrent(view, key)) set(view.notice, messageOf(error))
  }
  if (isCurrent(view, key)) set(view.refreshing, false)
}

function setNote<T extends Key>(view: Overview<T>, id: number, text: string | null): void {
  update(view.notes, all => {
    const next = { ...all }
    if (text === null) delete next[id]
    else next[id] = text
    return next
  })
}

export const noteOf = <T extends Key>(view: Overview<T>, id: number): string | undefined => read(view.notes)[id]

/** Opens a run or release in its own tab; a refusal shows beside the row it came from. */
export async function openFrom<T extends Key>(view: Overview<T>, rowId: number, target: { buildId: number } | { releaseId: number }): Promise<void> {
  const source = read(view.source)
  if (!source) return
  const key = parse(source)
  setNote(view, rowId, null)
  try {
    const result =
      'buildId' in target
        ? await plugin.request('runs.open', { ...key, buildId: target.buildId }, LONG_WAIT)
        : await plugin.request('releases.open', { ...key, releaseId: target.releaseId }, LONG_WAIT)
    if (isCurrent(view, key) && !result.opened) setNote(view, rowId, result.message ?? messageOf(null))
  } catch (error) {
    if (isCurrent(view, key)) setNote(view, rowId, messageOf(error))
  }
}

export function openExternal<T extends Key>(view: Overview<T>, rowId: number, url: string): void {
  setNote(view, rowId, null)
  shell.openExternal(url).then(
    result => {
      if (!result.opened && result.reason === 'consent-unavailable') setNote(view, rowId, OPEN_LINK_UNAVAILABLE)
    },
    error => setNote(view, rowId, messageOf(error))
  )
}

export function editBranches(target: BranchTarget): void {
  const current = read(pipelinesAll.value)
  const own = target === 'project' ? current?.branches : current?.pipelines.find(each => each.id === target && each.custom)?.branches.map(b => b.branch)
  set(branchNotice, null)
  set(branchEditor, { target, text: (own ?? []).join(', ') })
}

export const typeBranches = (text: string): void => update(branchEditor, editor => (editor ? { ...editor, text } : editor))

export function closeBranches(): void {
  set(branchEditor, null)
  set(branchNotice, null)
}

/** Saves the typed list; an empty one (or `clear`) falls back to the project's list or the default branch. */
export async function saveBranches(clear = false): Promise<void> {
  const editor = read(branchEditor)
  const source = read(pipelinesAll.source)
  if (!editor || !source || read(savingBranches)) return
  const key = parse(source)
  const branches = clear ? [] : branchNames(editor.text)
  if (branches.length > MAX_BRANCHES) {
    set(branchNotice, TOO_MANY_BRANCHES)
    return
  }
  set(savingBranches, true)
  set(branchNotice, null)
  try {
    const next = await plugin.request('runs.branches', {
      ...key,
      ...(editor.target === 'project' ? {} : { pipelineId: editor.target }),
      branches: branches.length > 0 ? branches : null
    })
    if (isCurrent(pipelinesAll, key)) {
      set(pipelinesAll.value, next)
      set(branchEditor, null)
    }
  } catch (error) {
    if (isCurrent(pipelinesAll, key)) set(branchNotice, messageOf(error))
  }
  if (isCurrent(pipelinesAll, key)) set(savingBranches, false)
}
