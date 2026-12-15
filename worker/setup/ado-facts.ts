import type { AdoHttp } from '../ado/http'

export const MAX_PIPELINES = 1000

export interface AdoFacts {
  /** Work item types the project uses, each with its states. */
  types: { name: string; states: string[] }[]
  /** Pipelines by name, with their folder. */
  pipelines: { name: string; folder: string }[]
}

interface RawType { name?: unknown; isDisabled?: unknown; states?: { name?: unknown }[] }
interface RawPipeline { name?: unknown; folder?: unknown }

/** What action filters name in Azure DevOps: work item types and states, and pipelines. */
export async function readAdoFacts(http: AdoHttp, org: string, project: string): Promise<AdoFacts> {
  const [types, pipelines] = await Promise.all([
    http.json<{ value?: RawType[] }>({ org, project, path: '/_apis/wit/workitemtypes' }),
    http.json<{ value?: RawPipeline[] }>({ org, project, path: '/_apis/pipelines', query: { $top: MAX_PIPELINES, orderBy: 'name asc' } })
  ])
  return {
    types: (types.data.value ?? []).flatMap(type =>
      typeof type.name === 'string' && type.isDisabled !== true
        ? [{ name: type.name, states: (type.states ?? []).flatMap(state => (typeof state.name === 'string' ? [state.name] : [])) }]
        : []
    ),
    pipelines: (pipelines.data.value ?? []).flatMap(pipeline =>
      typeof pipeline.name === 'string' ? [{ name: pipeline.name, folder: typeof pipeline.folder === 'string' ? pipeline.folder : '\\' }] : []
    )
  }
}
