import type { Nudge, WorkSnapshot } from '../shared/work'

export const MAX_NUDGES = 10
// Nothing polls my work while only the sprint view shows it, so an older copy is read again.
export const NUDGES_FRESH_MS = 60_000

export interface Suggestion { nudge: Nudge; id: number; rev: number; title: string }

/** The board's suggested moves for my items, when the board belongs to the project this sprint is in. */
export function suggestionsOf(snapshot: WorkSnapshot, projectId: string): Suggestion[] {
  if (snapshot.board?.projectId !== projectId) return []
  return snapshot.nudges.flatMap(nudge => {
    const item = snapshot.mine.find(candidate => candidate.id === nudge.itemId)
    return item ? [{ nudge, id: item.id, rev: item.rev, title: item.title }] : []
  })
}

export const sameNudge = (a: Nudge, b: Nudge): boolean => a.itemId === b.itemId && a.prId === b.prId

export const moreNudges = (count: number): string => (count === 1 ? '1 more suggestion not shown.' : `${count} more suggestions not shown.`)
