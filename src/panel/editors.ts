import { atom, plugin, set } from 'orca'
import type { OrgStatus } from '../shared/types'
import { messageOf } from './state'

// Why the last Open sprint or Open board press didn't open a tab.
export const editorNotice = atom<{ tone: 'neutral' | 'danger'; text: string } | null>(null)

async function open(request: () => Promise<{ opened: boolean; message?: string }>): Promise<void> {
  set(editorNotice, null)
  try {
    const result = await request()
    if (!result.opened && result.message) set(editorNotice, { tone: 'neutral', text: result.message })
  } catch (error) {
    set(editorNotice, { tone: 'danger', text: messageOf(error) })
  }
}

/** Opens the linked team's sprint in a full tab. */
export function openSprint(org: OrgStatus): Promise<void> {
  const boards = org.boards
  if (!boards) return Promise.resolve()
  return open(() => plugin.request('sprint.open', { org: org.org, projectId: boards.projectId, teamId: boards.teamId }))
}

/** Opens the linked team's board in a full tab. */
export function openBoard(org: OrgStatus): Promise<void> {
  return open(() => plugin.request('work.openBoard', { org: org.org }))
}
