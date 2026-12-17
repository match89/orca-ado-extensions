import type { DiskCache } from '../sys/disk-cache'

/** How long a value just read is answered from memory without reading it again. */
export const SWR_FRESH_MS = 30_000

export interface SwrOptions<T> {
  /** Read now, skipping saved copies (a Refresh button). */
  refresh?: boolean
  /** Called when a saved copy that was answered turns out to differ from what Azure DevOps has now. */
  changed: () => void
  /** Whether two values show the same; by default their JSON matches. */
  same?: (a: T, b: T) => boolean
}

/** Answers a saved copy at once and reads again in the background ("stale while revalidate"). */
export interface Swr {
  get<T>(org: string, key: string, read: () => Promise<T>, options: SwrOptions<T>): Promise<T>
  /** Keeps a value just written to Azure DevOps. */
  put(org: string, key: string, value: unknown): void
  /** Forgets everything held in memory for an organization (signed out). */
  forget(org: string): void
  /** Drops a key, or every key in a group when `key` has no `/`. */
  drop(org: string, key: string): void
}

interface Held {
  value: unknown
  at: number
}

export function createSwr(deps: { cache: DiskCache | null; now: () => number; log: (message: string) => void }): Swr {
  const { cache, now } = deps
  const memory = new Map<string, Held>()
  const reading = new Map<string, Promise<unknown>>()
  const MAX_HELD = 200

  const idOf = (org: string, key: string) => `${org.toLowerCase()}\u0000${key}`

  function hold(id: string, value: unknown): void {
    memory.delete(id)
    memory.set(id, { value, at: now() })
    while (memory.size > MAX_HELD) memory.delete(memory.keys().next().value!)
  }

  function readOnce<T>(org: string, key: string, read: () => Promise<T>): Promise<T> {
    const id = idOf(org, key)
    const running = reading.get(id)
    if (running) return running as Promise<T>
    const next = read().then(value => {
      if (reading.get(id) === next) {
        hold(id, value)
        if (cache) void cache.writeJson(org, key, { value })
      }
      return value
    })
    reading.set(id, next)
    const clear = () => {
      if (reading.get(id) === next) reading.delete(id)
    }
    next.then(clear, clear)
    return next
  }

  return {
    async get<T>(org: string, key: string, read: () => Promise<T>, options: SwrOptions<T>): Promise<T> {
      const id = idOf(org, key)
      if (!options.refresh) {
        const held = memory.get(id)
        if (held && now() - held.at < SWR_FRESH_MS) return held.value as T
        const saved = held ? { value: held.value as T } : await cache?.readJson<{ value: T }>(org, key).catch(() => null)
        if (saved && saved.value !== undefined && !reading.has(id)) {
          const same = options.same ?? ((a: T, b: T) => JSON.stringify(a) === JSON.stringify(b))
          void readOnce(org, key, read).then(
            value => {
              if (!same(saved.value, value)) options.changed()
            },
            error => deps.log(`Couldn't check a saved copy: ${String(error)}`)
          )
          return saved.value
        }
      }
      return readOnce(org, key, read)
    },

    put(org, key, value) {
      const id = idOf(org, key)
      reading.delete(id)
      hold(id, value)
      if (cache) void cache.writeJson(org, key, { value })
    },

    forget(org) {
      const prefix = `${org.toLowerCase()}\u0000`
      for (const each of [...memory.keys()]) if (each.startsWith(prefix)) memory.delete(each)
      for (const each of [...reading.keys()]) if (each.startsWith(prefix)) reading.delete(each)
    },

    drop(org, key) {
      const id = idOf(org, key)
      const group = key.includes('/') ? null : `${id}/`
      for (const each of [...memory.keys()]) if (each === id || (group && each.startsWith(group))) memory.delete(each)
      for (const each of [...reading.keys()]) if (each === id || (group && each.startsWith(group))) reading.delete(each)
      if (cache) void cache.remove(org, key)
    }
  }
}
