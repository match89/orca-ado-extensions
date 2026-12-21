import { atom, plugin, read, set, shell, update, type Atom } from 'orca'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../../shared/messages'
import { branchNames, MAX_BRANCHES, moveStarred, type PipelinesOverview, type ReleasesOverview } from '../../shared/overview'
import type { OrgStatus } from '../../shared/types'
import { LONG_WAIT, linkedProject, shownTab, type TabId } from '../state'
import { hostIsVisible, surfaceVisibility } from '../visibility'

type Load = { status: 'idle' | 'loading' | 'ready' } | { status: 'failed'; message: string }
type Key = { org: string; projectId: string }
type Starrable = Key & { starred: number[] }
type Watchable = Key & { watched: number[] }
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
  /** Opens and watch changes going, by `open:<id>` or `watch:<id>` of the run or release. */
  busy: Atom<Record<string, true>>
  /** The row whose latest run or release shows its actions; one at a time, as in Mine. */
  actionsOf: Atom<number | null>
  source: Atom<string | null>
  visibility: ReturnType<typeof surfaceVisibility>
  request: (key: Key & { refresh?: boolean }) => Promise<T>
  star: (input: Key & { ids: number[] }) => Promise<T>
}

function overview<T extends Key>(tab: TabId, surface: 'pipelinesAll' | 'releasesAll', request: Overview<T>['request'], star: Overview<T>['star']): Overview<T> {
  return {
    tab,
    value: atom<T | null>(null),
    load: atom<Load>({ status: 'idle' }),
    refreshing: atom(false),
    notice: atom<string | null>(null),
    search: atom(''),
    notes: atom<Record<number, string>>({}),
    busy: atom<Record<string, true>>({}),
    actionsOf: atom<number | null>(null),
    source: atom<string | null>(null),
    visibility: surfaceVisibility(surface),
    request,
    star
  }
}

export const pipelinesAll = overview<PipelinesOverview>(
  'pipelines',
  'pipelinesAll',
  input => plugin.request('runs.overview', input),
  input => plugin.request('runs.starred', input)
)
export const releasesAll = overview<ReleasesOverview>(
  'releases',
  'releasesAll',
  input => plugin.request('releases.overview', input),
  input => plugin.request('releases.starred', input)
)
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
  set(view.busy, {})
  set(view.actionsOf, null)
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

export const isBusy = <T extends Key>(view: Overview<T>, key: string): boolean => read(view.busy)[key] === true

function setBusy<T extends Key>(view: Overview<T>, key: string, on: boolean): void {
  update(view.busy, all => {
    const next = { ...all }
    if (on) next[key] = true
    else delete next[key]
    return next
  })
}

/** Opens a run or release in its own tab; a refusal shows beside the row it came from. */
export async function openFrom<T extends Key>(view: Overview<T>, rowId: number, target: { buildId: number } | { releaseId: number }): Promise<void> {
  const source = read(view.source)
  const busy = `open:${'buildId' in target ? target.buildId : target.releaseId}`
  if (!source || isBusy(view, busy)) return
  const key = parse(source)
  setNote(view, rowId, null)
  setBusy(view, busy, true)
  try {
    const result =
      'buildId' in target
        ? await plugin.request('runs.open', { ...key, buildId: target.buildId }, LONG_WAIT)
        : await plugin.request('releases.open', { ...key, releaseId: target.releaseId }, LONG_WAIT)
    if (isCurrent(view, key) && !result.opened) setNote(view, rowId, result.message ?? messageOf(null))
  } catch (error) {
    if (isCurrent(view, key)) setNote(view, rowId, messageOf(error))
  }
  if (isCurrent(view, key)) setBusy(view, busy, false)
}

/** Watches or stops watching a run or release, as the Mine cards' bell does, and marks it at once. */
export async function toggleWatchFrom<T extends Watchable>(view: Overview<T>, rowId: number, target: { buildId: number } | { releaseId: number }): Promise<void> {
  const source = read(view.source)
  const id = 'buildId' in target ? target.buildId : target.releaseId
  const busy = `watch:${id}`
  const current = read(view.value)
  if (!source || !current || isBusy(view, busy)) return
  const key = parse(source)
  const watched = !current.watched.includes(id)
  setNote(view, rowId, null)
  setBusy(view, busy, true)
  try {
    if ('buildId' in target) await plugin.request('runs.watch', { ...key, buildId: id, watched })
    else await plugin.request('releases.watch', { ...key, releaseId: id, watched })
    const now = read(view.value)
    if (isCurrent(view, key) && now) {
      const others = now.watched.filter(each => each !== id)
      set(view.value, { ...now, watched: watched ? [...others, id] : others })
    }
  } catch (error) {
    if (isCurrent(view, key)) setNote(view, rowId, messageOf(error))
  }
  if (isCurrent(view, key)) setBusy(view, busy, false)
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

/** Saves the starred list, showing it at once and putting back the previous one when saving fails. */
async function saveStarred<T extends Starrable>(view: Overview<T>, ids: number[]): Promise<void> {
  const source = read(view.source)
  const current = read(view.value)
  if (!source || !current) return
  const key = parse(source)
  const before = current.starred
  set(view.value, { ...current, starred: ids })
  set(view.notice, null)
  try {
    const next = await view.star({ ...key, ids })
    if (isCurrent(view, key) && read(view.value)?.starred === ids) set(view.value, next)
  } catch (error) {
    if (!isCurrent(view, key)) return
    const now = read(view.value)
    if (now?.starred === ids) set(view.value, { ...now, starred: before })
    set(view.notice, messageOf(error))
  }
}

/** Stars or unstars an item; a new star goes last. Ids no longer in the list are dropped. */
export function toggleStar<T extends Starrable>(view: Overview<T>, id: number, known: readonly number[]): void {
  const current = read(view.value)
  if (!current) return
  const kept = current.starred.filter(each => known.includes(each))
  void saveStarred(view, kept.includes(id) ? kept.filter(each => each !== id) : [...kept, id])
}

/** Moves a starred item above (-1) or below (1) the starred item shown next to it. */
export function moveStar<T extends Starrable>(view: Overview<T>, id: number, by: -1 | 1, shown: readonly number[]): void {
  const current = read(view.value)
  if (!current) return
  const next = moveStarred(current.starred, id, by, shown)
  if (next.some((each, index) => each !== current.starred[index])) void saveStarred(view, next)
}
