import { atom, read } from 'orca'
import type { Link, LinkState } from '../shared/links'
import type { OrgStatus } from '../shared/types'

export { messageOf } from '../shared/messages'

export type TabId = 'pipelines' | 'releases' | 'prs' | 'wiki' | 'actions'
export type View = 'hub' | 'setup' | 'settings'
export type Busy = 'sign-out' | 'remove' | 'cancel' | null
export type Listing = { status: 'loading' | 'ready' } | { status: 'failed'; message: string }

export { LONG_WAIT } from '../shared/start-flow'

export const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'pipelines', label: 'Pipelines' },
  { id: 'releases', label: 'Releases' },
  { id: 'prs', label: 'PRs' },
  { id: 'wiki', label: 'Wiki' },
  { id: 'actions', label: 'Actions' }
]

export const orgs = atom<OrgStatus[]>([])
// Null until the worker answers: the focused workspace's Orca project and its Azure DevOps link.
export const linkState = atom<LinkState | null>(null)
export const tab = atom<TabId>('tab', 'pipelines', { persist: 'workspace' })
export const view = atom<View>('hub')
export const listing = atom<Listing>({ status: 'loading' })
export const actionError = atom<string | null>(null)
export const busy = atom<Busy>(null)

export const isTab = (value: string): value is TabId => TABS.some(item => item.id === value)

// A tab saved before the Work and Sprint tabs went away falls back to the first tab.
export const shownTab = (): TabId => {
  const saved: string = read(tab)
  return isTab(saved) ? saved : TABS[0].id
}

// The project currentOrg links to; empty only for an org that didn't come from currentOrg.
export const linkedProject = (org: OrgStatus): { id: string; name: string } =>
  org.boards ? { id: org.boards.projectId, name: org.boards.projectName } : { id: '', name: '' }

export const linkOf = (state: LinkState | null): Link | null => (state?.status === 'linked' ? state.link : null)

// The organization of the focused workspace's link; the panel works with no other.
export const currentOrg = (list: readonly OrgStatus[], state: LinkState | null): OrgStatus | null => {
  const link = linkOf(state)
  const found = link ? list.find(item => item.org === link.org) : undefined
  if (!link || !found) return null
  // The worker follows the focused link too, but the panel shouldn't wait for it to catch up.
  return {
    ...found,
    boards: { projectId: link.projectId, projectName: link.projectName, teamId: link.teamId, teamName: link.teamName },
    codeProjects: [{ id: link.projectId, name: link.projectName }]
  }
}

