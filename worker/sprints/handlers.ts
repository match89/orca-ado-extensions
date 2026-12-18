import * as fs from 'node:fs/promises'
import type { OrcaWorkerApi } from 'orca/worker'
import type { OrgStatus } from '../../src/shared/types'
import { readSprintItemDetail, readTypesStates, saveSprintItem } from '../ado/sprint-item'
import { listTeams } from '../ado/core'
import { changeRemaining, listSprints, moveSprintItem, readSprintItems } from '../ado/iterations'
import type { AdoHttp } from '../ado/http'
import type { Swr } from '../data/swr'
import type { HostCall } from '../workspace/focused'
import { openSprintBoard } from './open'

export interface SprintHandlerDeps { http: AdoHttp; orgs: () => Promise<OrgStatus[]>; call: HostCall; swr: Swr }

const SPRINT_GROUP = 'sprint'
const itemKey = (id: number) => `sprintitem:${id}`

export function registerSprintHandlers(orca: OrcaWorkerApi, { http, orgs, call, swr }: SprintHandlerDeps): void {
  const orgUrlOf = async (org: string) => (await orgs()).find(status => status.org === org)?.url ?? `https://dev.azure.com/${encodeURIComponent(org)}`
  orca.panels.handle('sprint.states', input => readTypesStates(http, input.org, input.projectId, input.types))
  orca.panels.handle('sprint.item', async input =>
    swr.get(input.org, itemKey(input.id), async () => readSprintItemDetail(http, input.org, await orgUrlOf(input.org), input.projectId, input.id), {
      changed: () => orca.panels.post('sprint.itemChanged', { org: input.org, id: input.id })
    })
  )
  orca.panels.handle('sprint.save', async input => {
    const saved = await saveSprintItem(http, input.org, await orgUrlOf(input.org), input.projectId, input.id, input.rev, input.changes)
    swr.put(input.org, itemKey(input.id), saved)
    swr.drop(input.org, SPRINT_GROUP)
    return saved
  })
  orca.panels.handle('sprint.list', input => listSprints(http, input.org, input))
  orca.panels.handle('sprint.items', input => {
    const { org, teamId, sprintId } = input
    const read = async () => readSprintItems(http, org, await orgUrlOf(org), input, sprintId)
    return swr.get(org, `${SPRINT_GROUP}/${input.projectId}/${teamId}/${sprintId}`, read, {
      refresh: input.refresh === true,
      changed: () => orca.panels.post('sprint.itemsChanged', { org, teamId, sprintId })
    })
  })
  orca.panels.handle('sprint.move', async input => {
    const rev = await moveSprintItem(http, input.org, input.projectId, input.id, input.rev, input.state)
    swr.drop(input.org, SPRINT_GROUP)
    swr.drop(input.org, itemKey(input.id))
    return { rev }
  })
  orca.panels.handle('sprint.work', async input => {
    const changed = await changeRemaining(http, input.org, input.projectId, input.id, input.change)
    swr.drop(input.org, SPRINT_GROUP)
    swr.drop(input.org, itemKey(input.id))
    return changed
  })
  orca.panels.handle('sprint.open', input => openSprintBoard({ call, fs, teamName: async (org, projectId, teamId) => (await listTeams(http, org, projectId)).find(team => team.id === teamId)?.name ?? null }, input))
}
