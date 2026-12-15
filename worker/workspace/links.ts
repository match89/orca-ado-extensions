import type { StorePort } from '../connections'

export const LINKS_KEY = 'workspaceLinks'

const LINKS_CAP = 500

export interface ItemRef { org: string; itemId: number }

export interface LinkStore {
  /** `sibling`: the workspace holds the item's work in another repository, next to the item's own workspace. */
  link(workspaceId: string, ref: ItemRef, options?: { sibling?: boolean }): Promise<void>
  byWorkspace(id: string): ItemRef | null
  /** The item's own workspace, where its agent runs; never a sibling. */
  byItem(org: string, itemId: number): string | null
  /** The item's sibling workspaces, oldest first. */
  siblings(org: string, itemId: number): string[]
  isSibling(id: string): boolean
}

interface Link extends ItemRef { linkedAt: number; sibling?: true }

function isLink(value: unknown): value is Link {
  const link = value as Link | null
  return typeof link?.org === 'string' && typeof link.itemId === 'number' && typeof link.linkedAt === 'number' && (link.sibling === undefined || link.sibling === true)
}

function parse(stored: unknown): Map<string, Link> {
  const entries = stored && typeof stored === 'object' && !Array.isArray(stored) ? Object.entries(stored) : []
  const links = entries.filter((entry): entry is [string, Link] => isLink(entry[1])).sort((a, b) => a[1].linkedAt - b[1].linkedAt)
  return new Map(links.slice(-LINKS_CAP))
}

export async function createLinkStore(store: StorePort, now: () => number): Promise<LinkStore> {
  const links = parse(await store.get<unknown>(LINKS_KEY))
  let writes: Promise<void> = Promise.resolve()
  const ofItem = (org: string, itemId: number) => [...links].filter(([, link]) => link.org === org && link.itemId === itemId)

  return {
    link(workspaceId, ref, options) {
      links.delete(workspaceId)
      links.set(workspaceId, { org: ref.org, itemId: ref.itemId, linkedAt: now(), ...(options?.sibling ? { sibling: true as const } : {}) })
      if (links.size > LINKS_CAP) links.delete(links.keys().next().value as string)
      const saved = Object.fromEntries(links)
      writes = writes.catch(() => {}).then(() => store.set(LINKS_KEY, saved))
      return writes
    },

    byWorkspace(id) {
      const link = links.get(id)
      return link ? { org: link.org, itemId: link.itemId } : null
    },

    byItem(org, itemId) {
      const match = ofItem(org, itemId).reverse().find(([, link]) => !link.sibling)
      return match?.[0] ?? null
    },

    siblings: (org, itemId) => ofItem(org, itemId).filter(([, link]) => link.sibling).map(([id]) => id),

    isSibling: id => links.get(id)?.sibling === true
  }
}
