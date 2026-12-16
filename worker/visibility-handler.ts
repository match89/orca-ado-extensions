import type { OrcaWorkerApi } from 'orca/worker'
import type { BoardsService } from './boards/service'
import type { RunViews } from './pipelines/run-views'
import type { PipelinesService } from './pipelines/service'
import type { PrsService } from './prs/service'
import type { ReleasesService } from './releases/service'

export function registerVisibilityHandler(
  orca: OrcaWorkerApi,
  {
    boards,
    prs,
    pipelines,
    runViews,
    releases
  }: { boards: BoardsService; prs: PrsService; pipelines: PipelinesService; runViews: RunViews; releases: ReleasesService }
): void {
  orca.panels.handle('ui.visibility', ({ surface, ...input }) => {
    if (surface === 'prs') return prs.visibility(input)
    if (surface === 'pipelines') return pipelines.visibility(input)
    if (surface === 'run') return runViews.setVisible(input)
    if (surface === 'releases') return releases.visibility(input)
    return boards.visibility({ ...input, surface })
  })
}
