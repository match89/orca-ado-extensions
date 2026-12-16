import type { OrcaWorkerApi } from 'orca/worker'
import type { BoardsService } from './boards/service'
import type { OverviewService } from './overview/service'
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
    releases,
    overview
  }: { boards: BoardsService; prs: PrsService; pipelines: PipelinesService; runViews: RunViews; releases: ReleasesService; overview: OverviewService }
): void {
  orca.panels.handle('ui.visibility', ({ surface, ...input }) => {
    if (surface === 'prs') return prs.visibility(input)
    if (surface === 'pipelines') return pipelines.visibility(input)
    if (surface === 'pipelinesAll' || surface === 'releasesAll') {
      overview.visibility(surface === 'pipelinesAll' ? 'pipelines' : 'releases', input)
      return { ok: true as const }
    }
    if (surface === 'run') return runViews.setVisible(input)
    if (surface === 'releases') return releases.visibility(input)
    return boards.visibility({ ...input, surface })
  })
}
