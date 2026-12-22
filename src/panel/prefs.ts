import { atom, update, type Atom } from 'orca'
import { MAX_STARRED, moveStarred } from '../shared/overview'
import type { Scope } from './grouping'

export type PrsView = 'mine' | 'review'

const REMEMBERED = { persist: 'plugin', version: 1 } as const

export type PrsPrefs = Scope & { view: PrsView; starredRepos?: Record<string, string[]> }

export const prsPrefs = atom<Record<string, PrsPrefs>>('prsPrefs', {}, REMEMBERED)
export const runsPrefs = atom<Record<string, Scope>>('runsPrefs', {}, REMEMBERED)

const idOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

function entryIn(all: Record<string, unknown> | null | undefined, org: string): Record<string, unknown> {
  const entry = all?.[org]
  return typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? (entry as Record<string, unknown>) : {}
}

export function scopeIn(all: Record<string, Partial<Scope>>, org: string): Scope {
  const entry = entryIn(all, org)
  return { project: idOrNull(entry.project), repo: idOrNull(entry.repo) }
}

export function prsViewIn(all: Record<string, unknown> | null | undefined, org: string): PrsView {
  return entryIn(all, org).view === 'review' ? 'review' : 'mine'
}

export function choosePrsView(org: string, view: PrsView): void {
  update(prsPrefs, all => ({ ...all, [org]: { ...entryIn(all, org), view } as Scope & { view: PrsView } }))
}

export function chooseProject<S extends Scope>(prefs: Atom<Record<string, S>>, org: string, project: string | null): void {
  update(prefs, all => ({ ...all, [org]: { ...entryIn(all, org), project, repo: null } as S }))
}

export function chooseRepo<S extends Scope>(prefs: Atom<Record<string, S>>, org: string, repo: string | null): void {
  update(prefs, all => ({ ...all, [org]: { ...entryIn(all, org), repo } as S }))
}

function starredReposOf(entry: Record<string, unknown>): Record<string, string[]> {
  const value = entry.starredRepos
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, string[]>) : {}
}

/** The starred repository ids of a project, in their saved order. */
export function starredReposIn(all: Record<string, unknown> | null | undefined, org: string, projectId: string): string[] {
  const ids = starredReposOf(entryIn(all, org))[projectId]
  return Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))].slice(0, MAX_STARRED) : []
}

function saveStarredRepos(org: string, projectId: string, next: (starred: string[]) => string[]): void {
  update(prsPrefs, all => {
    const entry = entryIn(all, org)
    const starredRepos = { ...starredReposOf(entry), [projectId]: next(starredReposIn(all, org, projectId)) }
    return { ...all, [org]: { ...entry, starredRepos } as PrsPrefs }
  })
}

/** Star a repository at the end of the starred ones (none once a project has the most), or unstar it. */
export function toggleRepoStar(org: string, projectId: string, repoId: string): void {
  saveStarredRepos(org, projectId, starred =>
    starred.includes(repoId) ? starred.filter(id => id !== repoId) : starred.length >= MAX_STARRED ? starred : [...starred, repoId]
  )
}

/** Swap a starred repository with the starred one shown above (-1) or below (1) it. */
export function moveRepoStar(org: string, projectId: string, repoId: string, by: -1 | 1, shown: readonly string[]): void {
  saveStarredRepos(org, projectId, starred => moveStarred(starred, repoId, by, shown))
}
