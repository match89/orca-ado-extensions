import { atom, plugin, read, set, shell, update } from 'orca'
import { messageOf, OPEN_LINK_UNAVAILABLE } from '../../shared/messages'
import type { PrSnapshot, PrSummary, RowResult } from '../../shared/prs'
import type { OrgStatus } from '../../shared/types'
import { LONG_WAIT } from '../state'
import { syncSurface, type SyncedSurface } from '../surface-sync'
import { surfaceVisibility } from '../visibility'

type Load = { status: 'idle' | 'loading' | 'ready' } | { status: 'failed'; message: string }
export type Outcome = { prIds: number[] } & ({ results: RowResult[] } | { error: string })
type ActionRequest = 'prs.approve' | 'prs.autoComplete'

export const snapshot = atom<PrSnapshot | null>(null)
export const load = atom<Load>({ status: 'idle' })
export const notice = atom<string | null>(null)
export const reviewNotice = atom<string | null>(null)
export const refreshing = atom(false)
const outcomes = atom<Outcome[]>([])
const mergedShown = atom<string[]>([])
const expanded = atom<string[]>([])
const acting = atom<number[]>([])
const source = atom<string | null>(null)
const visibility = surfaceVisibility('prs')

export const hidePrs = visibility.hide

const sharesPr = (ids: readonly number[], others: readonly number[]): boolean => ids.some(id => others.includes(id))

export function outcomeOf(prIds: readonly number[]): Outcome | undefined {
  return read(outcomes).filter(outcome => sharesPr(outcome.prIds, prIds)).pop()
}

export function isActing(prIds: readonly number[]): boolean {
  return sharesPr(read(acting), prIds)
}

async function loadSnapshot(org: string): Promise<void> {
  set(load, { status: 'loading' })
  try {
    const next = await plugin.request('prs.snapshot', { org })
    if (read(source) !== org) return
    set(snapshot, next)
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
    set(notice, null)
    set(reviewNotice, null)
    set(refreshing, false)
    set(load, { status: 'idle' })
  },
  load: org => void loadSnapshot(org)
}

export const syncPrs = (org: OrgStatus | null, onScreen: boolean): void => syncSurface(surface, org, onScreen)

export function acceptPrs(next: PrSnapshot): void {
  if (read(source) !== next.org) return
  set(snapshot, next)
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
    if (read(source) === org) set(snapshot, next)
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

/** Copies plain text for a pull request; the card shows that it was copied, or why not. */
export async function copyFor(pr: PrSummary, text: string, what: string): Promise<void> {
  const org = read(source)
  const ids = [pr.prId]
  update(outcomes, list => list.filter(outcome => !sharesPr(outcome.prIds, ids)))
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
  update(outcomes, list => list.filter(outcome => !sharesPr(outcome.prIds, ids)))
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
