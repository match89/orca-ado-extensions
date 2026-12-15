import type { OrcaWorkerApi } from 'orca/worker'
import type { Links } from './links'

export function registerLinkHandlers(orca: OrcaWorkerApi, links: Links): void {
  orca.panels.handle('links.state', () => links.state())
  orca.panels.handle('links.set', input => links.set(input))
  orca.panels.handle('links.remove', input => links.remove(input.orcaProjectId))
  orca.events.on('workspace.changed', () => links.focusChanged())
}
