import type { Selection } from './view-state'

export type TabMode = 'logs' | 'tests' | 'artifacts' | 'changes'

export interface TestsMemo {
  ticked: string[]
  expanded: string[]
  scroll: number
}

/** What a run or release tab shows, kept so switching back to the tab shows the same. */
export interface TabMemo {
  mode: TabMode
  selection: Selection | null
  pinned: boolean
  tests: TestsMemo | null
}

interface Stored extends TabMemo {
  at: number
}

export interface MemoStore {
  get(key: string): Promise<unknown>
  set(key: string, value: never): Promise<void>
}

export const TAB_MEMORY_KEY = 'runTabs'
export const MAX_TABS = 30
const WRITE_AFTER_MS = 400

export interface TabMemory {
  recall(id: string): Promise<TabMemo | null>
  remember(id: string, memo: TabMemo): void
  /** Writes a pending change now. */
  flush(): Promise<void>
}

export function createTabMemory(store: MemoStore, deps: { now: () => number; timers?: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'> }): TabMemory {
  const timers = deps.timers ?? globalThis
  let pending = new Map<string, Stored>()
  let timer: ReturnType<typeof setTimeout> | null = null

  async function entries(): Promise<Record<string, Stored>> {
    const value = await store.get(TAB_MEMORY_KEY).catch(() => null)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Stored>) : {}
  }

  async function flush(): Promise<void> {
    if (timer !== null) timers.clearTimeout(timer)
    timer = null
    if (pending.size === 0) return
    const writing = pending
    pending = new Map()
    const all = { ...(await entries()), ...Object.fromEntries(writing) }
    const kept = Object.entries(all)
      .filter(([, memo]) => memo && typeof memo.at === 'number')
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, MAX_TABS)
    await store.set(TAB_MEMORY_KEY, Object.fromEntries(kept) as never).catch(() => {})
  }

  return {
    async recall(id) {
      const memo = pending.get(id) ?? (await entries())[id]
      if (!memo || !isMode(memo.mode)) return null
      return { mode: memo.mode, selection: memo.selection ?? null, pinned: memo.pinned === true, tests: memo.tests ?? null }
    },
    remember(id, memo) {
      pending.set(id, { ...memo, at: deps.now() })
      if (timer === null) timer = timers.setTimeout(() => void flush(), WRITE_AFTER_MS)
    },
    flush
  }
}

function isMode(value: unknown): value is TabMode {
  return value === 'logs' || value === 'tests' || value === 'artifacts' || value === 'changes'
}
