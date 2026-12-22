import type { OrcaWorkerApi } from 'orca/worker'
import type { WikiRef } from '../../src/shared/wiki'
import { badRequest, NOT_LINKED } from '../messages'
import type { Links } from './links'

// Requests that name an Azure DevOps project directly, as the editors and detail views do.
const PROJECT_REQUESTS = new Set([
  'work.board',
  'work.boards',
  'sprint.list',
  'sprint.items',
  'sprint.states',
  'sprint.item',
  'sprint.save',
  'sprint.move',
  'sprint.open',
  'runs.overview',
  'runs.branches',
  'runs.starred',
  'runs.changes',
  'releases.overview',
  'releases.starred',
  'releases.changes',
  'runs.view',
  'runs.log',
  'runs.tests',
  'runs.screenshot',
  'runs.artifacts',
  'runs.download',
  'releases.snapshot',
  'releases.refresh',
  'releases.watch',
  'releases.open',
  'releases.view',
  'releases.log',
  'releases.tests',
  'releases.screenshot',
  'releases.artifacts',
  'releases.download',
  'reviews.open',
  'reviews.openTab',
  'reviews.stats',
  'reviews.context',
  'reviews.commits',
  'wiki.pages',
  'wiki.page',
  'wiki.search',
  'wiki.openInTab',
  'wiki.edit'
])

// Requests that name the project inside an action target.
const TARGET_REQUESTS = new Set(['actions.list', 'actions.preview', 'actions.run'])

type Handler = (input: unknown, context: unknown) => unknown

function projectOf(input: unknown): { org: string; projectId: string } | null {
  if (typeof input !== 'object' || input === null) return null
  const { org, projectId } = input as { org?: unknown; projectId?: unknown }
  return typeof org === 'string' && typeof projectId === 'string' ? { org, projectId } : null
}

/** Refuses requests for Azure DevOps projects no Orca project is linked to, and lists only linked wikis. */
export function withLinkGuard(orca: OrcaWorkerApi, links: Pick<Links, 'isLinked'>): OrcaWorkerApi {
  const guarded = (name: string, handler: Handler): Handler => {
    if (name === 'wiki.list') {
      return async (input, context) => {
        const { org } = input as { org: string }
        const wikis = (await handler(input, context)) as WikiRef[]
        const linked = await Promise.all(wikis.map(wiki => links.isLinked(org, wiki.projectId)))
        return wikis.filter((_, index) => linked[index])
      }
    }
    const targeted = TARGET_REQUESTS.has(name)
    if (!PROJECT_REQUESTS.has(name) && !targeted) return handler
    return async (input, context) => {
      const project = projectOf(targeted ? (input as { target?: unknown } | null)?.target : input)
      if (project && !(await links.isLinked(project.org, project.projectId))) throw badRequest(NOT_LINKED)
      return handler(input, context)
    }
  }
  const handle = (name: string, handler: Handler) => orca.panels.handle(name as never, guarded(name, handler) as never)
  return Object.create(orca, { panels: { value: Object.create(orca.panels, { handle: { value: handle } }) } }) as OrcaWorkerApi
}
