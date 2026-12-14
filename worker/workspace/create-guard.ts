/** Names of workspaces the plugin is creating itself, so the arm hook leaves those creates alone. */
export interface CreateGuard {
  hold(name: string): () => void
  holds(name: string): boolean
}

export function createCreateGuard(): CreateGuard {
  const held = new Map<string, number>()
  return {
    hold(name) {
      held.set(name, (held.get(name) ?? 0) + 1)
      let released = false
      return () => {
        if (released) return
        released = true
        const left = (held.get(name) ?? 1) - 1
        if (left > 0) held.set(name, left)
        else held.delete(name)
      }
    },
    holds: name => held.has(name)
  }
}
