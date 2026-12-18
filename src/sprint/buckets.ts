import { MAX_HOURS, type SprintItem } from '../shared/sprints'
import { typeKind } from './type-icon'

/** A task kept for timekeeping, such as "Bucket", "AI bucket [21 HRS]" or "Unplanned Bucket". */
export function isBucket(item: Pick<SprintItem, 'type' | 'title'>): boolean {
  return typeKind(item.type) === 'task' && /bucket/i.test(item.title)
}

export interface SprintBuckets {
  /** Buckets without a parent in the sprint, shown above the board. */
  loose: SprintItem[]
  /** Buckets by the id of their parent in the sprint, shown on its lane or row. */
  byParent: Map<number, SprintItem[]>
  /** Everything else, for the board and the list. */
  work: SprintItem[]
}

export function splitBuckets(items: readonly SprintItem[]): SprintBuckets {
  const ids = new Set(items.map(item => item.id))
  const loose: SprintItem[] = []
  const byParent = new Map<number, SprintItem[]>()
  const work: SprintItem[] = []
  for (const item of items) {
    if (!isBucket(item)) work.push(item)
    else if (item.parentId !== null && ids.has(item.parentId) && item.parentId !== item.id) byParent.set(item.parentId, [...(byParent.get(item.parentId) ?? []), item])
    else loose.push(item)
  }
  return { loose, byParent, work }
}

export function hoursText(hours: number | null): string {
  return hours === null ? '– h' : `${Math.round(hours * 100) / 100} h`
}

/** Remaining hours of the tasks among `items`, buckets left out; null when none of them has hours set. */
export function taskHours(items: readonly SprintItem[]): number | null {
  const set = items.filter(item => typeKind(item.type) === 'task' && !isBucket(item) && item.remaining !== null)
  return set.length === 0 ? null : Math.round(set.reduce((total, item) => total + (item.remaining ?? 0), 0) * 100) / 100
}

export function bucketHours(buckets: readonly SprintItem[]): number {
  return Math.round(buckets.reduce((total, bucket) => total + (bucket.remaining ?? 0), 0) * 100) / 100
}

/** Hours typed by the person: '' clears them, a comma works as the decimal point; undefined when it isn't a number in range. */
export function parseHours(text: string): number | null | undefined {
  const trimmed = text.trim().replace(',', '.')
  if (trimmed === '') return null
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(trimmed)) return undefined
  const hours = Number(trimmed)
  return hours <= MAX_HOURS ? hours : undefined
}
