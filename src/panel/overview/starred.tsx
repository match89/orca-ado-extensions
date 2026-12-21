import { Button, IconButton, Stack, type OrcaNode } from 'orca'
import type { FoldTab } from '../folds'
import { Group } from '../group'
import { moveStar, toggleStar, type Overview } from './state'

type Starrable = { org: string; projectId: string; starred: number[] }

/** The starred items in their saved order, and the rest in theirs. */
export function splitStarred<T extends { id: number }>(items: readonly T[], starred: readonly number[]): { starred: T[]; rest: T[] } {
  const byId = new Map(items.map(item => [item.id, item]))
  return {
    starred: starred.flatMap(id => byId.get(id) ?? []),
    rest: items.filter(item => !starred.includes(item.id))
  }
}

export function StarButton<T extends Starrable>({ view, id, starred, known }: { view: Overview<T>; id: number; starred: boolean; known: readonly number[] }): OrcaNode {
  return (
    <IconButton
      icon="star"
      label={starred ? 'Unstar' : 'Star to keep it at the top'}
      size="xs"
      variant={starred ? 'solid' : 'ghost'}
      onPress={() => toggleStar(view, id, known)}
    />
  )
}

/** Up and down for a starred item, among the starred items shown. */
export function MoveButtons<T extends Starrable>({ view, id, order }: { view: Overview<T>; id: number; order: readonly number[] }): OrcaNode {
  const at = order.indexOf(id)
  return (
    <>
      <Button size="xs" variant="ghost" tooltip="Move up" disabled={at <= 0} onPress={() => moveStar(view, id, -1, order)}>
        ↑
      </Button>
      <Button size="xs" variant="ghost" tooltip="Move down" disabled={at < 0 || at >= order.length - 1} onPress={() => moveStar(view, id, 1, order)}>
        ↓
      </Button>
    </>
  )
}

interface StarredProps<T> {
  org: string
  tab: FoldTab
  items: readonly T[]
  count: (items: readonly T[]) => string
  hint: (items: readonly T[]) => string | undefined
  draw: (item: T) => OrcaNode
}

export function StarredGroup<T extends { id: number }>({ org, tab, items, count, hint, draw }: StarredProps<T>): OrcaNode {
  if (items.length === 0) return null
  return (
    <Group org={org} tab={tab} foldKey="all/★starred" title="Starred" count={count(items)} hint={hint(items)}>
      <Stack gap="sm">{items.map(draw)}</Stack>
    </Group>
  )
}
