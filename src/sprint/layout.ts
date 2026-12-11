import { typeKind } from './type-icon'
import { columnsFor, nestItems, type SprintItem, type TypeStates } from '../shared/sprints'

export type SprintLanes = 'story' | 'flat'
export interface SprintLane { id: string; title: string; item: SprintItem | null; cells: Record<string, SprintItem[]> }
export interface SprintLayout { columns: string[]; lanes: SprintLane[] }

const LOOSE_LANE = 'Unparented tasks'

// The board holds tasks only (every item if the sprint has none). By story, every other item is a lane, even without tasks, holding them
// and tasks without a parent in the sprint share one lane. Columns are the states tasks support, the same for every lane.
export function layoutSprint(items: readonly SprintItem[], mode: SprintLanes, keep?: (item: SprintItem) => boolean, states: TypeStates = {}): SprintLayout {
  const tasks = items.filter(item => typeKind(item.type) === 'task')
  const pool = new Set((tasks.length > 0 ? tasks : items).map(item => item.id))
  const cards = items.filter(item => pool.has(item.id))
  const { top, children } = nestItems(items)
  const lanes: { id: string; title: string; item: SprintItem | null; cards: SprintItem[] }[] = []
  if (mode === 'flat') {
    lanes.push({ id: 'all', title: '', item: null, cards })
  } else {
    const loose: SprintItem[] = []
    for (const item of top) {
      const held = (children.get(item.id) ?? []).filter(child => pool.has(child.id))
      if (held.length > 0) lanes.push({ id: String(item.id), title: item.title, item, cards: held })
      else if (pool.has(item.id)) loose.push(item)
      else lanes.push({ id: String(item.id), title: item.title, item, cards: [] })
    }
    if (loose.length > 0) lanes.push({ id: 'loose', title: lanes.length > 0 ? LOOSE_LANE : '', item: null, cards: loose })
  }
  const columns = columnsFor(cards, states)
  return {
    columns,
    lanes: lanes
      .map(lane => ({ ...lane, cards: keep ? lane.cards.filter(keep) : lane.cards }))
      .filter(lane => !keep || lane.cards.length > 0)
      .map(lane => ({
        id: lane.id,
        title: lane.title,
        item: lane.item,
        cells: Object.fromEntries(columns.map(column => [column, lane.cards.filter(card => card.state === column)]))
      }))
  }
}

export function initials(name: string): string {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => [...part][0].toUpperCase())
  return letters.join('')
}

export interface TreeRow { item: SprintItem; depth: number; hasChildren: boolean; collapsed: boolean; dim: boolean }

// Parents that are in the sprint hold their children. With `keep`, a row stays when it or any descendant matches;
// ancestors kept only for their descendants are dimmed.
export function treeRows(items: readonly SprintItem[], collapsed: ReadonlySet<number>, keep?: (item: SprintItem) => boolean): TreeRow[] {
  const ids = new Set(items.map(item => item.id))
  const children = new Map<number, SprintItem[]>()
  const roots: SprintItem[] = []
  for (const item of items) {
    if (item.parentId !== null && ids.has(item.parentId) && item.parentId !== item.id) children.set(item.parentId, [...(children.get(item.parentId) ?? []), item])
    else roots.push(item)
  }
  const rows: TreeRow[] = []
  const seen = new Set<number>()
  const matches = (item: SprintItem, path: Set<number>): boolean =>
    !keep || keep(item) || (children.get(item.id) ?? []).some(child => !path.has(child.id) && matches(child, new Set(path).add(item.id)))
  const walk = (item: SprintItem, depth: number): void => {
    if (seen.has(item.id)) return
    seen.add(item.id)
    if (!matches(item, new Set([item.id]))) return
    const kids = children.get(item.id) ?? []
    const isCollapsed = collapsed.has(item.id)
    rows.push({ item, depth, hasChildren: kids.length > 0, collapsed: isCollapsed, dim: keep ? !keep(item) : false })
    if (!isCollapsed) for (const kid of kids) walk(kid, depth + 1)
  }
  for (const root of roots) walk(root, 0)
  return rows
}
