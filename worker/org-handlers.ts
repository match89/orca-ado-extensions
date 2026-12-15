import type { OrcaWorkerApi } from 'orca/worker'
import { listProjects, listTeams } from './ado/core'
import type { AdoHttp } from './ado/http'
import type { Connections } from './connections'

export function registerOrgHandlers(orca: OrcaWorkerApi, connections: Connections, http: AdoHttp): void {
  orca.panels.handle('orgs.list', () => connections.list())
  orca.panels.handle('orgs.connect', input => connections.connect(input))
  orca.panels.handle('orgs.cancel', input => connections.cancel(input.org))
  orca.panels.handle('orgs.signOut', input => connections.signOut(input.org))
  orca.panels.handle('orgs.remove', async input => {
    await connections.remove(input.org)
    return { ok: true as const }
  })
  orca.panels.handle('ado.projects', input => listProjects(http, input.org))
  orca.panels.handle('ado.teams', input => listTeams(http, input.org, input.projectId))
}
