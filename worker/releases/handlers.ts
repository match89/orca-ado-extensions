import type { OrcaWorkerApi } from 'orca/worker'
import type { ReleaseFiles } from './files'
import type { ReleasesService } from './service'
import type { ReleaseViews } from './views'

export interface ReleaseHandlerDeps {
  releases: ReleasesService
  views: ReleaseViews
  files: ReleaseFiles
  openRelease: (input: { org: string; projectId: string; releaseId: number }) => Promise<{ opened: boolean; message?: string }>
}

export function registerReleaseHandlers(orca: OrcaWorkerApi, { releases, views, files, openRelease }: ReleaseHandlerDeps): void {
  orca.panels.handle('releases.snapshot', input => releases.snapshot(input))
  orca.panels.handle('releases.refresh', input => releases.refresh(input))
  orca.panels.handle('releases.watch', input => releases.watch(input))
  orca.panels.handle('releases.open', input => openRelease(input))
  orca.panels.handle('releases.view', input => views.view(input))
  orca.panels.handle('releases.log', input => views.log(input))
  orca.panels.handle('releases.tests', input => files.tests(input))
  orca.panels.handle('releases.screenshot', input => files.screenshot(input))
  orca.panels.handle('releases.artifacts', input => files.artifacts(input))
  orca.panels.handle('releases.download', input => files.download(input))
}
