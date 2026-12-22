import { atom, plugin, read, set, shell, update } from 'orca'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../../shared/messages'
import type { PrSnapshot, PrSummary, RowResult } from '../../shared/prs'
import type { OrgStatus } from '../../shared/types'
import { LONG_WAIT } from '../state'
import { syncSurface, type SyncedSurface } from '../surface-sync'
import { surfaceVisibility } from '../visibility'
import { prKeyOf } from './rows'

type Load = { status: 'idle' | 'loading' | 'ready' } | { status: 'failed'; message: string }
export type Outcome = { prIds: number[] } & ({ results: RowResult[] } | { error: string })
type ActionRequest = 'prs.approve' | 'prs.autoComplete'

export const snapshot = atom<PrSnapshot | null>(null)
export const load = atom<Load>({ status: 'idle' })
export const notice = atom<string | null>(null)
export const reviewNotice = atom<string | null>(null)
export const refreshing = atom(false)
/** Words that narrow the list; kept for the session only. */
export const prSearch = atom('')
const outcomes = atom<Outcome[]>([])
const mergedShown = atom<string[]>([])
const expanded = atom<string[]>([])
const selected = atom<string[]>([])
const lastBulk = atom<number[]>([])
const acting = atom<number[]>([])
const source = atom<string | null>(null)
const visibility = surfaceVisibility('prs')

export const hidePrs = visibility.hide

const sharesPr = (ids: readonly number[], others: readonly number[]): boolean => ids.some(id => others.includes(id))

export function outcomeOf(prIds: readonly number[]): Outcome | undefined {
  return read(outcomes).filter(outcome => sharesPr(outcome.prIds, prIds)).pop()
}

/** Drops `ids` from the stored outcomes, keeping a bulk outcome's other pull requests. */
function forget(ids: readonly number[]): void {
  update(outcomes, list =>
    list.flatMap(outcome => {
      if (!sharesPr(outcome.prIds, ids)) return [outcome]
      const prIds = outcome.prIds.filter(id => !ids.includes(id))
      if (prIds.length === 0) return []
      return 'error' in outcome ? [{ prIds, error: outcome.error }] : [{ prIds, results: outcome.results.filter(result => prIds.includes(result.prId)) }]
    })
  )
}

export function isActing(prIds: readonly number[]): boolean {
  return sharesPr(read(acting), prIds)
}

async function loadSnapshot(org: string): Promise<void> {
  set(load, { status: 'loading' })
  try {
    const next = await plugin.request('prs.snapshot', { org })
    if (read(source) !== org) return
    setSnapshot(next)
    set(load, { status: 'ready' })
  } catch (error) {
    if (read(source) === org) set(load, { status: 'failed', message: messageOf(error) })
  }
}

const surface: SyncedSurface = {
  tab: 'prs',
  source,
  visibility,
  isIdle: () => read(load).status === 'idle',
  reset() {
    set(snapshot, null)
    set(outcomes, [])
    set(acting, [])
    set(mergedShown, [])
    set(expanded, [])
    set(selected, [])
    set(lastBulk, [])
    set(notice, null)
    set(reviewNotice, null)
    set(refreshing, false)
    set(load, { status: 'idle' })
  },
  load: org => void loadSnapshot(org)
}

export const syncPrs = (org: OrgStatus | null, onScreen: boolean): void => syncSurface(surface, org, onScreen)

/** Drops ticks on pull requests the snapshot no longer has, wherever they are drawn. */
function keepSelected(next: PrSnapshot): void {
  const known = new Set([...next.sets.flatMap(each => each.prs), ...next.toReview, ...next.reviewed].map(prKeyOf))
  update(selected, keys => (keys.every(key => known.has(key)) ? keys : keys.filter(key => known.has(key))))
}

function setSnapshot(next: PrSnapshot): void {
  set(snapshot, next)
  keepSelected(next)
}

export function acceptPrs(next: PrSnapshot): void {
  if (read(source) !== next.org) return
  setSnapshot(next)
  set(load, { status: 'ready' })
}

export function retryLoad(): void {
  const org = read(source)
  if (org) void loadSnapshot(org)
}

export async function refresh(org: string): Promise<void> {
  set(refreshing, true)
  set(notice, null)
  try {
    const next = await plugin.request('prs.refresh', { org })
    if (read(source) === org) setSnapshot(next)
  } catch (error) {
    if (read(source) === org) set(notice, messageOf(error))
  }
  if (read(source) === org) set(refreshing, false)
}

const toggled = (keys: readonly string[], key: string): string[] => (keys.includes(key) ? keys.filter(each => each !== key) : [...keys, key])

export const isMergedShown = (sectionKey: string): boolean => read(mergedShown).includes(sectionKey)

export const toggleMerged = (sectionKey: string): void => update(mergedShown, keys => toggled(keys, sectionKey))

/** Whether a card shows its row of actions. */
export const isExpanded = (cardKey: string): boolean => read(expanded).includes(cardKey)

export const toggleExpanded = (cardKey: string): void => update(expanded, keys => toggled(keys, cardKey))

/** Whether a card is ticked for the bulk bar. Keys stay while hidden by a fold, the switch or the repository picker. */
export const isSelected = (cardKey: string): boolean => read(selected).includes(cardKey)

export const toggleSelected = (cardKey: string): void => update(selected, keys => toggled(keys, cardKey))

export function clearSelection(): void {
  set(selected, [])
  set(lastBulk, [])
}

/** The ticked pull requests among `prs`, in their order. */
export function selectedIn<T extends PrSummary>(prs: readonly T[]): T[] {
  const keys = read(selected)
  return prs.filter(pr => keys.includes(prKeyOf(pr)))
}

/** The result of the last bulk action, while it is the latest for all of its pull requests. */
export function bulkOutcome(): Outcome | undefined {
  const ids = read(lastBulk)
  const outcome = ids.length === 0 ? undefined : outcomeOf(ids)
  return outcome && outcome.prIds.length === ids.length && ids.every(id => outcome.prIds.includes(id)) ? outcome : undefined
}

/** Runs an action on several pull requests from the bulk bar. */
export function actOnSelected(request: ActionRequest, org: string, prs: PrSummary[]): Promise<void> {
  set(lastBulk, prs.map(pr => pr.prId))
  return act(request, org, prs)
}

/** Copies plain text for a pull request; the card shows that it was copied, or why not. */
export async function copyFor(pr: PrSummary, text: string, what: string): Promise<void> {
  const org = read(source)
  const ids = [pr.prId]
  forget(ids)
  let outcome: Outcome
  try {
    await plugin.request('prs.copy', { text })
    outcome = { prIds: ids, results: [{ prId: pr.prId, ok: true, message: `Copied ${what}.` }] }
  } catch (error) {
    outcome = { prIds: ids, error: messageOf(error) }
  }
  if (read(source) !== org) return
  update(outcomes, list => [...list, outcome])
}

/** Opens a pull request in its own tab; the refusal, such as no local workspace, or null. */
export async function requestTab(org: string, pr: PrSummary): Promise<string | null> {
  const { projectId, repoId, prId, title } = pr
  try {
    const result = await plugin.request('reviews.openTab', { org, projectId, repoId, prId, title }, LONG_WAIT)
    return result.opened ? null : (result.message ?? "Couldn't open the pull request.")
  } catch (error) {
    return messageOf(error)
  }
}

/** Opens a pull request in its own tab from its card; a refusal shows on the card. */
export async function openInTab(org: string, pr: PrSummary): Promise<void> {
  const ids = [pr.prId]
  forget(ids)
  const error = await requestTab(org, pr)
  if (error !== null && read(source) === org) update(outcomes, list => [...list, { prIds: ids, error }])
}

export function openPr(url: string): void {
  const org = read(source)
  const opening = shell.openExternal(url)
  set(reviewNotice, null)
  const show = (text: string): void => {
    if (read(source) === org) set(reviewNotice, text)
  }
  opening.then(
    result => {
      if (!result.opened && result.reason === 'consent-unavailable') show(OPEN_LINK_UNAVAILABLE)
    },
    error => show(messageOf(error))
  )
}

export async function act(request: ActionRequest, org: string, prs: PrSummary[]): Promise<void> {
  const ids = prs.map(pr => pr.prId)
  if (isActing(ids)) return
  const keys = prs.map(({ projectId, repoId, prId }) => ({ projectId, repoId, prId }))
  forget(ids)
  update(acting, list => [...list, ...ids])
  let outcome: Outcome
  try {
    outcome = { prIds: ids, ...(await plugin.request(request, { org, prs: keys }, LONG_WAIT)) }
  } catch (error) {
    outcome = { prIds: ids, error: messageOf(error) }
  }
  if (read(source) !== org) return
  update(outcomes, list => [...list, outcome])
  update(acting, list => list.filter(id => !ids.includes(id)))
}
