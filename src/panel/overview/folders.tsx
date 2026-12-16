import { Stack, type OrcaNode } from 'orca'
import { Group } from '../group'
import type { FoldTab } from '../folds'

interface Folder<T> {
  folder: string
  items: T[]
}

/** Root items first, then each folder by name. */
export function byFolder<T extends { folder: string }>(items: readonly T[]): Folder<T>[] {
  const folders = new Map<string, T[]>()
  for (const item of items) folders.set(item.folder, [...(folders.get(item.folder) ?? []), item])
  return [...folders.entries()]
    .map(([folder, list]) => ({ folder, items: list }))
    .sort((a, b) => (a.folder === '' ? -1 : b.folder === '' ? 1 : a.folder.localeCompare(b.folder, undefined, { sensitivity: 'base' })))
}

export function matchesSearch(item: { name: string; folder: string }, search: string): boolean {
  const text = search.trim().toLowerCase()
  return text === '' || item.name.toLowerCase().includes(text) || item.folder.toLowerCase().includes(text)
}

interface FoldersProps<T> {
  org: string
  tab: FoldTab
  items: readonly T[]
  count: (items: readonly T[]) => string
  hint: (items: readonly T[]) => string | undefined
  draw: (item: T) => OrcaNode
}

export function Folders<T extends { id: number; folder: string }>({ org, tab, items, count, hint, draw }: FoldersProps<T>): OrcaNode {
  return (
    <Stack gap="sm">
      {byFolder(items).map(({ folder, items: inside }) =>
        folder === '' ? (
          <Stack key="" gap="sm">
            {inside.map(draw)}
          </Stack>
        ) : (
          <Group key={folder} org={org} tab={tab} foldKey={`all/${folder}`} title={folder} count={count(inside)} hint={hint(inside)}>
            <Stack gap="sm">{inside.map(draw)}</Stack>
          </Group>
        )
      )}
    </Stack>
  )
}
