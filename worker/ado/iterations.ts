import type { Sprint, SprintItem, SprintItems, SprintTarget, SprintTimeFrame } from '../../src/shared/sprints'
import { MALFORMED } from '../messages'
import type { AdoHttp } from './http'
import { expectList, expectText, shaped } from './shape'
import { patchWorkItem } from './patch'
import { displayName, readFields, textOr, workItemUrl } from './workitems'

export const SPRINT_ITEM_LIMIT = 500
const SPRINT_FIELDS: readonly string[] = ['System.WorkItemType', 'System.Title', 'System.State', 'System.AssignedTo', 'System.Parent', 'System.TeamProject']
const TIME_FRAMES: readonly string[] = ['past', 'current', 'future']

interface RawIteration {
  id: unknown
  name: unknown
  path: unknown
  attributes?: { startDate?: unknown; finishDate?: unknown; timeFrame?: unknown } | null
}

interface RawRelation {
  source?: { id?: unknown } | null
  target?: { id?: unknown } | null
}

function teamPath({ teamId }: SprintTarget, tail: string): string {
  return `/${encodeURIComponent(teamId)}/_apis/work/teamsettings/${tail}`
}

export async function listSprints(http: AdoHttp, org: string, target: SprintTarget): Promise<Sprint[]> {
  const { data } = await http.json<{ value: RawIteration[] }>({ org, project: target.projectId, path: teamPath(target, 'iterations') })
  const sprints = shaped(() => expectList<RawIteration>(data.value).map(sprintOf), MALFORMED.workItem)
  return sprints.sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? '') || a.name.localeCompare(b.name))
}

function sprintOf(raw: RawIteration): Sprint {
  const timeFrame = textOr(raw.attributes?.timeFrame, '').toLowerCase()
  return {
    id: expectText(raw.id),
    name: expectText(raw.name),
    path: textOr(raw.path, ''),
    startDate: textOr(raw.attributes?.startDate, null),
    finishDate: textOr(raw.attributes?.finishDate, null),
    timeFrame: (TIME_FRAMES.includes(timeFrame) ? timeFrame : 'future') as SprintTimeFrame
  }
}

export async function readSprintItems(http: AdoHttp, org: string, orgUrl: string, target: SprintTarget, sprintId: string): Promise<SprintItems> {
  const { data } = await http.json<{ workItemRelations?: RawRelation[] }>({
    org,
    project: target.projectId,
    path: teamPath(target, `iterations/${encodeURIComponent(sprintId)}/workitems`)
  })
  const ids = shaped(() => relatedIds(data.workItemRelations ?? []), MALFORMED.workItem)
  const kept = ids.slice(0, SPRINT_ITEM_LIMIT)
  const raws = await readFields(http, org, target.projectId, kept, SPRINT_FIELDS)
  const items = raws.map((raw): SprintItem => {
    const { fields } = raw
    return {
      id: raw.id,
      rev: raw.rev,
      type: textOr(fields['System.WorkItemType'], ''),
      title: textOr(fields['System.Title'], ''),
      state: textOr(fields['System.State'], ''),
      assignedTo: displayName(fields['System.AssignedTo']),
      parentId: typeof fields['System.Parent'] === 'number' ? fields['System.Parent'] : null,
      url: workItemUrl(orgUrl, textOr(fields['System.TeamProject'], '') || target.projectId, raw.id)
    }
  })
  return { items, truncated: ids.length > kept.length }
}

function relatedIds(relations: RawRelation[]): number[] {
  const ids = new Set<number>()
  for (const relation of expectList<RawRelation>(relations)) {
    for (const end of [relation.source, relation.target]) {
      if (typeof end?.id === 'number') ids.add(end.id)
    }
  }
  return [...ids]
}

export async function moveSprintItem(http: AdoHttp, org: string, projectId: string, id: number, rev: number, state: string): Promise<number> {
  return patchWorkItem(http, org, projectId, id, [
    { op: 'test', path: '/rev', value: rev },
    { op: 'replace', path: '/fields/System.State', value: state }
  ])
}
