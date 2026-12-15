import type { StorePort } from '../connections'
import { foundKey, type Found } from './inventory'

const BASELINE_KEY = 'setup.baseline.v1'
const BASELINE_CAP = 50

export interface Baseline { at: number; found: Record<string, string> }

export interface Baselines {
  of(projectId: string): Baseline | null
  set(projectId: string, found: readonly Found[]): Promise<void>
}

/** What each project's agents and skills were when setup last ran or you marked them seen. */
export async function createBaselines(store: StorePort, now: () => number): Promise<Baselines> {
  const stored = await store.get<unknown>(BASELINE_KEY)
  const all = new Map<string, Baseline>(
    stored && typeof stored === 'object' && !Array.isArray(stored) ? Object.entries(stored).filter((entry): entry is [string, Baseline] => isBaseline(entry[1])) : []
  )
  let writes: Promise<void> = Promise.resolve()
  return {
    of: projectId => all.get(projectId) ?? null,
    set(projectId, found) {
      all.delete(projectId)
      all.set(projectId, { at: now(), found: Object.fromEntries(found.filter(tracked).map(each => [foundKey(each), each.hash])) })
      if (all.size > BASELINE_CAP) all.delete(all.keys().next().value as string)
      const saved = Object.fromEntries(all)
      writes = writes.catch(() => {}).then(() => store.set(BASELINE_KEY, saved))
      return writes
    }
  }
}

/** Agents and skills are compared with the baseline; prompts aren't. */
export function tracked(found: Pick<Found, 'kind'>): boolean {
  return found.kind === 'agent' || found.kind === 'skill'
}

function isBaseline(value: unknown): value is Baseline {
  if (typeof value !== 'object' || value === null) return false
  const baseline = value as Partial<Baseline>
  return typeof baseline.at === 'number' && typeof baseline.found === 'object' && baseline.found !== null &&
    Object.values(baseline.found).every(hash => typeof hash === 'string')
}
