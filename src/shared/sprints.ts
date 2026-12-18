import type { Assignee } from './work'

export type SprintTimeFrame = 'past' | 'current' | 'future'

export interface Sprint {
  id: string
  name: string
  path: string
  startDate: string | null
  finishDate: string | null
  timeFrame: SprintTimeFrame
}

export interface SprintItem {
  id: number
  rev: number
  type: string
  title: string
  state: string
  assignedTo: string | null
  parentId: number | null
  /** Remaining Work in hours; null when it isn't set. */
  remaining: number | null
  url: string
}

/** What `sprint.work` changes: Remaining Work set outright, or lowered from its latest value. */
export type WorkChange = { set: number | null } | { deduct: number }

export const MAX_HOURS = 10_000
export const REMAINING_WORK = 'Microsoft.VSTS.Scheduling.RemainingWork'

export interface SprintItems {
  items: SprintItem[]
  truncated: boolean
}

export interface SprintTarget { projectId: string; teamId: string }

const STATE_ORDER: readonly RegExp[] = [/^(new|to ?do|proposed|open|design)$/i, /^(approved|ready|committed)$/i, /active|progress|doing|develop/i, /resolved|review|test/i, /^(done|closed|completed)$/i]

export function stateRank(state: string): number {
  const found = STATE_ORDER.findIndex(pattern => pattern.test(state))
  return found === -1 ? STATE_ORDER.length - 1 : found
}

export function compareStates(a: string, b: string): number {
  return stateRank(a) - stateRank(b) || a.localeCompare(b)
}

// Items whose parent is also in the sprint nest under it; the rest are top level.
export function nestItems(items: readonly SprintItem[]): { top: SprintItem[]; children: Map<number, SprintItem[]> } {
  const ids = new Set(items.map(item => item.id))
  const children = new Map<number, SprintItem[]>()
  const top: SprintItem[] = []
  for (const item of items) {
    if (item.parentId !== null && ids.has(item.parentId) && item.parentId !== item.id) {
      children.set(item.parentId, [...(children.get(item.parentId) ?? []), item])
    } else {
      top.push(item)
    }
  }
  return { top, children }
}

export interface SprintItemField { ref: string; label: string; value: number | null }
export interface SprintItemText { ref: string; label: string; text: string }

export interface SprintItemDetail {
  id: number
  rev: number
  type: string
  title: string
  state: string
  states: string[]
  assignee: Assignee | null
  tags: string
  texts: SprintItemText[]
  numbers: SprintItemField[]
  url: string
}

// Only the keys present are written. `texts` hold plain text and are stored as HTML.
export interface SprintItemChanges {
  title?: string
  state?: string
  assignee?: Assignee | null
  tags?: string
  texts?: Record<string, string>
  numbers?: Record<string, number | null>
}

export interface TypeState { name: string; category: string }
export type TypeStates = Record<string, TypeState[]>

const CATEGORY_ORDER = ['proposed', 'inprogress', 'resolved', 'completed']
const dropped = (state: TypeState): boolean => state.category.toLowerCase() === 'removed' || /^removed$/i.test(state.name)
const categoryRank = (category: string): number => {
  const found = CATEGORY_ORDER.indexOf(category.toLowerCase())
  return found === -1 ? CATEGORY_ORDER.length : found
}

export function isRemoved(item: Pick<SprintItem, 'type' | 'state'>, states: TypeStates): boolean {
  const known = states[item.type]?.find(state => state.name === item.state)
  return known ? dropped(known) : /^removed$/i.test(item.state)
}

export function isCompleted(item: Pick<SprintItem, 'type' | 'state'>, states: TypeStates): boolean {
  const known = states[item.type]?.find(state => state.name === item.state)
  return known ? known.category.toLowerCase() === 'completed' : /^(done|closed|completed)$/i.test(item.state)
}

// What a type's process allows: its states without the removed ones, in process order.
export function supportedStates(type: string, states: TypeStates): string[] | null {
  const list = states[type]
  return list ? list.filter(state => !dropped(state)).map(state => state.name) : null
}

// Columns for a set of cards: every state their types support, ordered by category then process order.
// A type the process wasn't read for falls back to the states its cards are in.
export function columnsFor(cards: readonly SprintItem[], states: TypeStates): string[] {
  const rank = new Map<string, [number, number]>()
  const note = (name: string, category: number, index: number) => {
    const held = rank.get(name)
    if (!held || category < held[0] || (category === held[0] && index < held[1])) rank.set(name, [category, index])
  }
  for (const type of new Set(cards.map(card => card.type))) {
    (states[type] ?? []).forEach((state, index) => {
      if (!dropped(state)) note(state.name, categoryRank(state.category), index)
    })
  }
  for (const card of cards) if (!rank.has(card.state)) note(card.state, 10 + stateRank(card.state), 0)
  return [...rank.keys()].sort((a, b) => rank.get(a)![0] - rank.get(b)![0] || rank.get(a)![1] - rank.get(b)![1] || a.localeCompare(b))
}
