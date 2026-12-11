import type { SprintItem } from '../shared/sprints'

export type Who = 'all' | 'mine' | 'unassigned'
export interface SprintFilter { who: Who; text: string }

export const NO_FILTER: SprintFilter = { who: 'all', text: '' }

export function isFiltering(filter: SprintFilter): boolean {
  return filter.who !== 'all' || filter.text.trim() !== ''
}

// "Mine" matches nothing until the signed-in name is known.
export function matchesFilter(item: SprintItem, filter: SprintFilter, me: string | null): boolean {
  if (filter.who === 'unassigned' && item.assignedTo !== null) return false
  if (filter.who === 'mine' && (me === null || item.assignedTo?.toLowerCase() !== me.toLowerCase())) return false
  const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean)
  const haystack = `${item.title} ${item.assignedTo ?? ''} ${item.type} #${item.id}`.toLowerCase()
  return words.every(word => haystack.includes(word))
}
