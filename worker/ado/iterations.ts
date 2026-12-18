import { MAX_HOURS, REMAINING_WORK as REMAINING, type Sprint, type SprintItem, type SprintItems, type SprintTarget, type SprintTimeFrame, type WorkChange } from '../../src/shared/sprints'
import { badRequest, BAD_HOURS, MALFORMED } from '../messages'
import { AdoError, type AdoHttp } from './http'
import { expectList, expectText, shaped } from './shape'
import { patchWorkItem } from './patch'
import { displayName, readFields, textOr, workItemUrl } from './workitems'

export const SPRINT_ITEM_LIMIT = 500
const SPRINT_FIELDS: readonly string[] = ['System.WorkItemType', 'System.Title', 'System.State', 'System.AssignedTo', 'System.Parent', 'System.TeamProject', REMAINING]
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
      remaining: hoursOf(fields[REMAINING]),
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

function hoursOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const round = (hours: number) => Math.round(hours * 100) / 100

/** The new Remaining Work; a deduction starts from the latest value and stops at zero. */
export function remainingAfter(latest: number | null, change: WorkChange): number | null {
  if ('set' in change) {
    if (change.set !== null && !(Number.isFinite(change.set) && change.set >= 0 && change.set <= MAX_HOURS)) throw badRequest(BAD_HOURS)
    return change.set === null ? null : round(change.set)
  }
  if (!(Number.isFinite(change.deduct) && change.deduct > 0 && change.deduct <= MAX_HOURS)) throw badRequest(BAD_HOURS)
  return round(Math.max(0, (latest ?? 0) - change.deduct))
}

// Reads the latest value and revision first, so a deduction never undoes someone else's; one retry covers a change in between.
export async function changeRemaining(http: AdoHttp, org: string, projectId: string, id: number, change: WorkChange): Promise<{ rev: number; remaining: number | null }> {
  for (let attempt = 0; ; attempt++) {
    const [raw] = await readFields(http, org, projectId, [id], [REMAINING])
    if (!raw) throw badRequest(MALFORMED.workItem)
    const latest = hoursOf(raw.fields[REMAINING])
    const remaining = remainingAfter(latest, change)
    if (remaining === latest) return { rev: raw.rev, remaining }
    try {
      const rev = await patchWorkItem(http, org, projectId, id, [
        { op: 'test', path: '/rev', value: raw.rev },
        remaining === null ? { op: 'remove', path: `/fields/${REMAINING}`, value: null } : { op: 'add', path: `/fields/${REMAINING}`, value: remaining }
      ])
      return { rev, remaining }
    } catch (error) {
      if (attempt > 0 || !(error instanceof AdoError) || error.code !== 'conflict') throw error
    }
  }
}
