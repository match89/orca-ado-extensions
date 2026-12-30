import type { ReviewKey } from '../../src/shared/reviews'
import { htmlToMarkdown } from '../ado/html'
import type { AdoHttp } from '../ado/http'
import { orgWebUrl } from '../ado/org'
import { pullRequestWorkItems } from '../ado/pullrequests'
import { childIdsOf, hydrate, readFields, TASK_FIELDS, textOr, workItemUrl, type RawWorkItem } from '../ado/workitems'

export const WORK_ITEMS_FILE = 'work-items.md'
export const MAX_WALKTHROUGH_ITEMS = 20
export const MAX_SIBLING_TASKS = 30
const DESCRIPTION_CHARS = 2_000

export interface WalkItem {
  id: number
  type: string
  state: string
  title: string
  url: string
  description: string
  acceptance: string
  parentId: number | null
  childIds: number[]
}

export type WalkBrief = Pick<WalkItem, 'id' | 'type' | 'state' | 'title'>

/** The pull request's linked items, their PBIs, and the PBIs' other children; `more` counts linked items left out. */
export interface WalkItems {
  linked: WalkItem[]
  parents: WalkItem[]
  others: WalkBrief[]
  more: number
}

export function isTask(item: Pick<WalkItem, 'type'>): boolean {
  return item.type.toLowerCase() === 'task'
}

/** Reads linked items, Task → PBI → the PBI's other children, in at most three work item batches. */
export async function readWalkItems(http: AdoHttp, key: ReviewKey): Promise<WalkItems> {
  const all = await pullRequestWorkItems(http, key.org, key)
  const ids = all.slice(0, MAX_WALKTHROUGH_ITEMS)
  if (ids.length === 0) return { linked: [], parents: [], others: [], more: 0 }
  const linked = (await hydrate(http, key.org, key.projectId, ids)).map(raw => walkItemOf(key, raw))
  const known = new Set(linked.map(item => item.id))
  const pbiIds = pbiIdsOf(linked)
  const missing = pbiIds.filter(id => !known.has(id))
  const parents = missing.length === 0 ? [] : (await hydrate(http, key.org, key.projectId, missing)).map(raw => walkItemOf(key, raw))
  const pbis = [...linked, ...parents].filter(item => pbiIds.includes(item.id))
  const otherIds = [...new Set(pbis.flatMap(item => item.childIds))].filter(id => !known.has(id)).slice(0, MAX_SIBLING_TASKS)
  const others = otherIds.length === 0 ? [] : (await readFields(http, key.org, key.projectId, otherIds, TASK_FIELDS)).map(raw => briefOf(raw))
  return { linked, parents, others, more: all.length - ids.length }
}

/** The PBIs of the linked items: a Task's parent, or the item itself for a PBI, a Bug or any other type. */
function pbiIdsOf(linked: readonly WalkItem[]): number[] {
  return [...new Set(linked.flatMap(item => (isTask(item) ? (item.parentId === null ? [] : [item.parentId]) : [item.id])))]
}

function walkItemOf(key: ReviewKey, raw: RawWorkItem): WalkItem {
  const { fields } = raw
  const url = workItemUrl(orgWebUrl(key.org), textOr(fields['System.TeamProject'], '') || key.projectId, raw.id)
  const parent = fields['System.Parent']
  return {
    ...briefOf(raw),
    url,
    description: htmlToMarkdown(textOr(fields['System.Description'], ''), { maxChars: DESCRIPTION_CHARS, itemUrl: url }),
    acceptance: htmlToMarkdown(textOr(fields['Microsoft.VSTS.Common.AcceptanceCriteria'], ''), { maxChars: DESCRIPTION_CHARS, itemUrl: url }),
    parentId: typeof parent === 'number' ? parent : null,
    childIds: childIdsOf(raw)
  }
}

function briefOf(raw: RawWorkItem): WalkBrief {
  const { fields } = raw
  return { id: raw.id, type: textOr(fields['System.WorkItemType'], ''), state: textOr(fields['System.State'], ''), title: textOr(fields['System.Title'], '') }
}

interface Group {
  pbiId: number | null
  tasks: WalkItem[]
}

/** One group per PBI, in the order the pull request links them; a Task without a parent stands alone. */
function groupsOf(linked: readonly WalkItem[]): Group[] {
  const groups: Group[] = []
  for (const item of linked) {
    const pbiId = isTask(item) ? item.parentId : item.id
    const group = pbiId === null ? null : groups.find(each => each.pbiId === pbiId)
    if (group) {
      if (isTask(item)) group.tasks.push(item)
    } else {
      groups.push({ pbiId, tasks: isTask(item) ? [item] : [] })
    }
  }
  return groups
}

export function workItemsMarkdown(prId: number, { linked, parents, others, more }: WalkItems): string {
  const title = `# Work items of !${prId}`
  if (linked.length === 0) return `${title}\n\nNo linked work items.`
  const byId = new Map([...parents, ...linked].map(item => [item.id, item]))
  const briefs = new Map(others.map(item => [item.id, item]))
  const linkedIds = new Set(linked.map(item => item.id))
  const parts = [title, "Each linked Task, then the PBI it belongs to, then the PBI's other tasks with their state. A linked PBI or Bug is the PBI itself."]
  for (const { pbiId, tasks } of groupsOf(linked)) {
    for (const task of tasks) parts.push(itemMarkdown('##', task, 'linked to the pull request'))
    if (pbiId === null) {
      parts.push('_This Task has no parent PBI._')
      continue
    }
    const pbi = byId.get(pbiId)
    if (!pbi) {
      parts.push(`_Its parent #${pbiId} couldn't be read._`)
      continue
    }
    parts.push(itemMarkdown('##', pbi, linkedIds.has(pbi.id) ? 'linked to the pull request' : 'the PBI of the tasks above'))
    const rest = pbi.childIds.filter(id => !linkedIds.has(id))
    const shown = rest.flatMap(id => briefs.get(id) ?? [])
    const rows = shown.map(item => `- #${item.id} ${item.title} (${[item.type, item.state].filter(Boolean).join(', ')})`)
    if (rest.length > shown.length) rows.push(`- … and ${rest.length - shown.length} more in Azure DevOps`)
    parts.push(`### Other tasks of #${pbi.id}\n\n${rows.join('\n') || '_None._'}`)
  }
  if (more > 0) parts.push(`_${more} more linked work items in Azure DevOps._`)
  return parts.join('\n\n')
}

function itemMarkdown(level: string, item: WalkItem, role: string): string {
  return [
    `${level} ${item.type} #${item.id}: ${item.title}`,
    [`- Type: ${item.type}`, `- State: ${item.state}`, `- Role: ${role}`, `- Link: ${item.url}`].join('\n'),
    `${level}# Description\n\n${item.description.trim() || '_None._'}`,
    `${level}# Acceptance criteria\n\n${item.acceptance.trim() || '_None._'}`
  ].join('\n\n')
}
