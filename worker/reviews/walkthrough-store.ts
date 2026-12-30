import type { ReviewKey } from '../../src/shared/reviews'
import type { Walkthrough, WalkthroughState, WalkthroughStatus } from '../../src/shared/walkthrough'
import type { StorePort } from '../connections'

const WALKTHROUGHS_KEY = 'reviews.walkthroughs.v1'
export const MAX_SAVED_WALKTHROUGHS = 30

/** Who writes a walkthrough, where, and for which commit. */
export interface WalkthroughRun {
  agent: string
  workspaceId: string
  workspaceName: string
  /** The pull request's last source commit when it was asked for. */
  madeAt: string | null
  startedAt: number
}

/** A pull request's saved walkthrough, and the run writing its next one. */
export interface WalkthroughEntry {
  key: ReviewKey
  walkthrough: Walkthrough | null
  /** The run the shown walkthrough came from. */
  made: WalkthroughRun | null
  understood: number[]
  /** The run writing a new walkthrough; it stays after a problem, so a fixed file is still taken. */
  run: WalkthroughRun | null
  problem: string | null
  touchedAt: number
}

export interface WalkthroughStore {
  get(key: ReviewKey): WalkthroughEntry | null
  started(key: ReviewKey, run: WalkthroughRun): Promise<void>
  /** Replaces the walkthrough with the run's and clears the understood steps. */
  arrived(key: ReviewKey, walkthrough: Walkthrough): Promise<void>
  failed(key: ReviewKey, problem: string): Promise<void>
  /** Stops waiting for the run; the last walkthrough stays. */
  cancelled(key: ReviewKey): Promise<void>
  /** Ticks or clears a step; null when there is no walkthrough with that step. */
  understood(key: ReviewKey, step: number, on: boolean): Promise<number[] | null>
}

export function sameKey(a: ReviewKey, b: ReviewKey): boolean {
  return a.org === b.org && a.projectId === b.projectId && a.repoId === b.repoId && a.prId === b.prId
}

export async function createWalkthroughStore(store: StorePort, now: () => number): Promise<WalkthroughStore> {
  const stored = await store.get<unknown>(WALKTHROUGHS_KEY)
  let entries = (Array.isArray(stored) ? stored : []).filter(isEntry)
  let writes: Promise<void> = Promise.resolve()
  const save = () => {
    const saved = entries
    writes = writes.catch(() => {}).then(() => store.set(WALKTHROUGHS_KEY, saved))
    return writes
  }
  const get = (key: ReviewKey) => entries.find(entry => sameKey(entry.key, key)) ?? null
  const put = (key: ReviewKey, change: (entry: WalkthroughEntry) => WalkthroughEntry) => {
    const entry = get(key) ?? { key: { org: key.org, projectId: key.projectId, repoId: key.repoId, prId: key.prId }, walkthrough: null, made: null, understood: [], run: null, problem: null, touchedAt: 0 }
    const next = { ...change(entry), touchedAt: now() }
    // The most recently touched are kept; the oldest go first.
    entries = [...entries.filter(each => each !== entry), next].sort((a, b) => a.touchedAt - b.touchedAt).slice(-MAX_SAVED_WALKTHROUGHS)
    return save()
  }
  return {
    get,
    started: (key, run) => put(key, entry => ({ ...entry, run, problem: null })),
    arrived: (key, walkthrough) => put(key, entry => ({ ...entry, walkthrough, made: entry.run ?? entry.made, understood: [], run: null, problem: null })),
    failed: (key, problem) => put(key, entry => ({ ...entry, problem })),
    async cancelled(key) {
      if (!get(key)?.run) return
      await put(key, entry => ({ ...entry, run: null, problem: null }))
    },
    async understood(key, step, on) {
      const entry = get(key)
      if (!entry?.walkthrough || !Number.isSafeInteger(step) || step < 0 || step >= entry.walkthrough.steps.length) return null
      const understood = [...new Set(on ? [...entry.understood, step] : entry.understood.filter(each => each !== step))].sort((a, b) => a - b)
      await put(key, current => ({ ...current, understood }))
      return understood
    }
  }
}

export function statusOf(entry: WalkthroughEntry | null): WalkthroughStatus {
  if (!entry) return 'none'
  if (entry.problem !== null) return 'failed'
  if (entry.run) return 'running'
  return entry.walkthrough ? 'ready' : 'none'
}

/**
 * What the tab shows. `current` is the pull request's last source commit now, and `commits` its commit
 * ids newest first, when read; a walkthrough made for another commit is out of date.
 */
export function walkthroughState(entry: WalkthroughEntry | null, current: string | null, commits: readonly string[] | null): WalkthroughState {
  const status = statusOf(entry)
  const madeAt = entry?.made?.madeAt ?? null
  const outdated = Boolean(entry?.walkthrough) && madeAt !== null && current !== null && madeAt.toLowerCase() !== current.toLowerCase()
  const index = outdated && commits ? commits.findIndex(id => id.toLowerCase() === madeAt!.toLowerCase()) : -1
  const who = entry?.run ?? entry?.made ?? null
  return {
    status,
    ...(entry?.walkthrough ? { walkthrough: entry.walkthrough } : {}),
    ...(entry?.problem ? { problem: entry.problem } : {}),
    madeAt,
    outdated,
    ...(index > 0 ? { newCommits: index } : {}),
    understood: entry?.understood ?? [],
    ...(who ? { agent: who.agent, workspaceName: who.workspaceName } : {})
  }
}

function isRun(value: unknown): value is WalkthroughRun {
  if (typeof value !== 'object' || value === null) return false
  const run = value as Partial<WalkthroughRun>
  return typeof run.agent === 'string' && typeof run.workspaceId === 'string' && typeof run.workspaceName === 'string' && typeof run.startedAt === 'number' &&
    (run.madeAt === null || typeof run.madeAt === 'string')
}

function isEntry(value: unknown): value is WalkthroughEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Partial<WalkthroughEntry>
  const key = entry.key as Partial<ReviewKey> | undefined
  return typeof key?.org === 'string' && typeof key.projectId === 'string' && typeof key.repoId === 'string' && typeof key.prId === 'number' &&
    (entry.walkthrough === null || (typeof entry.walkthrough === 'object' && entry.walkthrough?.kind === 'walkthrough')) &&
    (entry.made === null || isRun(entry.made)) && (entry.run === null || isRun(entry.run)) &&
    Array.isArray(entry.understood) && entry.understood.every(step => typeof step === 'number') &&
    (entry.problem === null || typeof entry.problem === 'string') && typeof entry.touchedAt === 'number'
}
