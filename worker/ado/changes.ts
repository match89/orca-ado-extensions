// What went into a run or a release: the commits and the work items Azure DevOps links to the build.
import { MAX_CHANGES, type ChangeCommit, type ChangesView, type ChangeWorkItem } from '../../src/shared/changes'
import { firstLine } from '../../src/shared/overview'
import { MALFORMED } from '../messages'
import { optionalTimestamp } from './builds'
import { cutText } from './cut-text'
import type { AdoHttp } from './http'
import { orgWebUrl } from './org'
import { expectList, shaped } from './shape'
import { displayName, LINKED_FIELDS, readFields, textOr, workItemUrl } from './workitems'

interface RawChange {
  id?: unknown
  message?: unknown
  author?: { displayName?: unknown }
  timestamp?: unknown
  displayUri?: unknown
}

const MAX_MESSAGE = 300
const BETWEEN_API = '7.1-preview.2'

export type BuildSpan = { buildId: number } | { fromBuildId: number; toBuildId: number }

export function changeCommitOf(raw: RawChange): ChangeCommit | null {
  if (typeof raw.id !== 'string' || raw.id === '') return null
  const url = typeof raw.displayUri === 'string' && raw.displayUri.startsWith('https://') ? raw.displayUri : null
  return {
    id: raw.id,
    message: cutText(firstLine(textOr(raw.message, '')), MAX_MESSAGE),
    author: textOr(raw.author?.displayName, ''),
    at: optionalTimestamp(raw.timestamp),
    url
  }
}

/** The commits of a build, or between two builds of the same pipeline, newest first; one more than shown says there are more. */
export async function buildChanges(http: AdoHttp, org: string, projectId: string, span: BuildSpan): Promise<{ commits: ChangeCommit[]; more: boolean }> {
  const { data } = await http.json<{ value: RawChange[] }>(
    'buildId' in span
      ? { org, project: projectId, path: `/_apis/build/builds/${span.buildId}/changes`, query: { $top: MAX_CHANGES + 1 } }
      : { org, project: projectId, path: '/_apis/build/changes', query: { fromBuildId: span.fromBuildId, toBuildId: span.toBuildId, $top: MAX_CHANGES + 1 }, apiVersion: BETWEEN_API }
  )
  const all = shaped(() => expectList<RawChange>(data.value), MALFORMED.build).flatMap(raw => changeCommitOf(raw) ?? [])
  return { commits: all.slice(0, MAX_CHANGES), more: all.length > MAX_CHANGES }
}

/** The ids of the work items linked to a build's commits and pull requests, or to those between two builds. */
export async function buildWorkItemIds(http: AdoHttp, org: string, projectId: string, span: BuildSpan): Promise<{ ids: number[]; more: boolean }> {
  const { data } = await http.json<{ value: { id?: unknown }[] }>(
    'buildId' in span
      ? { org, project: projectId, path: `/_apis/build/builds/${span.buildId}/workitems`, query: { $top: MAX_CHANGES + 1 } }
      : { org, project: projectId, path: '/_apis/build/workitems', query: { fromBuildId: span.fromBuildId, toBuildId: span.toBuildId, $top: MAX_CHANGES + 1 }, apiVersion: BETWEEN_API }
  )
  const ids = [...new Set(shaped(() => expectList<{ id?: unknown }>(data.value), MALFORMED.build).map(raw => Number(raw.id)).filter(id => Number.isSafeInteger(id) && id > 0))]
  return { ids: ids.slice(0, MAX_CHANGES), more: ids.length > MAX_CHANGES }
}

/** The work items' titles, types, states and assignees; items that can't be read keep only their id. */
export async function workItemsOf(http: AdoHttp, org: string, projectId: string, ids: number[]): Promise<ChangeWorkItem[]> {
  if (ids.length === 0) return []
  const read = await readFields(http, org, projectId, ids, LINKED_FIELDS).catch(() => [])
  const byId = new Map(read.map(raw => [raw.id, raw]))
  return ids.map(id => {
    const fields = byId.get(id)?.fields ?? {}
    const project = textOr(fields['System.TeamProject'], projectId)
    return {
      id,
      type: textOr(fields['System.WorkItemType'], ''),
      title: textOr(fields['System.Title'], ''),
      state: textOr(fields['System.State'], ''),
      assignedTo: displayName(fields['System.AssignedTo']),
      url: workItemUrl(orgWebUrl(org), project, id)
    }
  })
}

/** Everything a span of builds brought in. */
export async function changesOf(http: AdoHttp, org: string, projectId: string, span: BuildSpan, note: string | null): Promise<ChangesView> {
  const [changes, linked] = await Promise.all([buildChanges(http, org, projectId, span), buildWorkItemIds(http, org, projectId, span)])
  return {
    commits: changes.commits,
    workItems: await workItemsOf(http, org, projectId, linked.ids),
    moreCommits: changes.more,
    moreWorkItems: linked.more,
    note
  }
}
