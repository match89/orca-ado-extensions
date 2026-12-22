export type Section = 'overview' | 'files' | 'comments' | 'commits'

/** What a pull request tab showed, kept per pull request so it opens the same way again. */
export interface PrMemo {
  section: Section
}

interface Stored extends PrMemo {
  at: number
}

export interface MemoStore {
  get(key: string): Promise<unknown>
  set(key: string, value: never): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

const PREFIX = 'prTab:'
export const MAX_KEPT = 100
export const KEEP_MS = 60 * 24 * 60 * 60_000
const WRITE_AFTER_MS = 400

export const memoKey = (org: string, prId: number): string => `${PREFIX}${org}:${prId}`

export interface PrMemory {
  recall(key: string): Promise<PrMemo | null>
  remember(key: string, memo: PrMemo): void
  flush(): Promise<void>
  /** Deletes memos older than 60 days and all but the newest 100. */
  sweep(): Promise<void>
}

const isSection = (value: unknown): value is Section => value === 'overview' || value === 'files' || value === 'comments' || value === 'commits'

const isStored = (value: unknown): value is Stored =>
  typeof value === 'object' && value !== null && typeof (value as Stored).at === 'number' && isSection((value as Stored).section)

export function createPrMemory(store: MemoStore, deps: { now: () => number; timers?: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'> }): PrMemory {
  const timers = deps.timers ?? globalThis
  const pending = new Map<string, Stored>()
  let timer: ReturnType<typeof setTimeout> | null = null

  async function flush(): Promise<void> {
    if (timer !== null) timers.clearTimeout(timer)
    timer = null
    const writing = [...pending]
    pending.clear()
    await Promise.all(writing.map(([key, memo]) => store.set(key, memo as never).catch(() => {})))
  }

  return {
    async recall(key) {
      const memo = pending.get(key) ?? (await store.get(key).catch(() => null))
      return isStored(memo) ? { section: memo.section } : null
    },
    remember(key, memo) {
      pending.set(key, { ...memo, at: deps.now() })
      if (timer === null) timer = timers.setTimeout(() => void flush(), WRITE_AFTER_MS)
    },
    flush,
    async sweep() {
      const keys = (await store.keys().catch(() => [] as string[])).filter(key => key.startsWith(PREFIX))
      const read = await Promise.all(keys.map(async key => ({ key, memo: await store.get(key).catch(() => null) })))
      const cutoff = deps.now() - KEEP_MS
      const newest = read
        .map(({ key, memo }) => ({ key, at: isStored(memo) ? memo.at : -1 }))
        .sort((a, b) => b.at - a.at)
      const dropped = newest.filter((entry, index) => index >= MAX_KEPT || entry.at < cutoff)
      await Promise.all(dropped.map(({ key }) => store.delete(key).catch(() => {})))
    }
  }
}
