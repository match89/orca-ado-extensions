import { compareStates, nestItems, type Sprint, type SprintItem } from '../../shared/sprints'

export interface SprintRow { item: SprintItem; children: SprintItem[] }
export interface SprintGroup { state: string; rows: SprintRow[] }

// Items whose parent is also in the sprint nest under it; the rest are grouped by state.
export function planSprint(items: readonly SprintItem[]): SprintGroup[] {
  const { top, children } = nestItems(items)
  const groups = new Map<string, SprintRow[]>()
  for (const item of top) groups.set(item.state, [...(groups.get(item.state) ?? []), { item, children: children.get(item.id) ?? [] }])
  return [...groups].map(([state, rows]) => ({ state, rows })).sort((a, b) => compareStates(a.state, b.state))
}

export function defaultSprint(sprints: readonly Sprint[]): Sprint | null {
  return sprints.find(sprint => sprint.timeFrame === 'current') ?? sprints.find(sprint => sprint.timeFrame === 'future') ?? sprints[sprints.length - 1] ?? null
}

export function dateRange(sprint: Sprint): string {
  const day = (value: string | null) => (value ? value.slice(0, 10) : '')
  const range = [day(sprint.startDate), day(sprint.finishDate)].filter(Boolean).join(' → ')
  return range
}
