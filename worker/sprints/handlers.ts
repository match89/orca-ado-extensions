import * as fs from 'node:fs/promises'
import type { OrcaWorkerApi } from 'orca/worker'
import type { OrgStatus } from '../../src/shared/types'
import { readSprintItemDetail, readTypesStates, saveSprintItem } from '../ado/sprint-item'
import { listTeams } from '../ado/core'
import { listSprints, moveSprintItem, readSprintItems } from '../ado/iterations'
import type { AdoHttp } from '../ado/http'
import type { HostCall } from '../workspace/focused'
import { openSprintBoard } from './open'

export interface SprintHandlerDeps { http: AdoHttp; orgs: () => Promise<OrgStatus[]>; call: HostCall }

export function registerSprintHandlers(orca: OrcaWorkerApi, { http, orgs, call }: SprintHandlerDeps): void {
  const orgUrlOf = async (org: string) => (await orgs()).find(status => status.org === org)?.url ?? `https://dev.azure.com/${encodeURIComponent(org)}`
  orca.panels.handle('sprint.states', input => readTypesStates(http, input.org, input.projectId, input.types))
  orca.panels.handle('sprint.item', async input => readSprintItemDetail(http, input.org, await orgUrlOf(input.org), input.projectId, input.id))
  orca.panels.handle('sprint.save', async input => saveSprintItem(http, input.org, await orgUrlOf(input.org), input.projectId, input.id, input.rev, input.changes))
  orca.panels.handle('sprint.list', input => listSprints(http, input.org, input))
  orca.panels.handle('sprint.items', async input => {
    const url = (await orgs()).find(status => status.org === input.org)?.url
    return readSprintItems(http, input.org, url ?? `https://dev.azure.com/${encodeURIComponent(input.org)}`, input, input.sprintId)
  })
  orca.panels.handle('sprint.move', async input => ({ rev: await moveSprintItem(http, input.org, input.projectId, input.id, input.rev, input.state) }))
  orca.panels.handle('sprint.open', input => openSprintBoard({ call, fs, teamName: async (org, projectId, teamId) => (await listTeams(http, org, projectId)).find(team => team.id === teamId)?.name ?? null }, input))
}
