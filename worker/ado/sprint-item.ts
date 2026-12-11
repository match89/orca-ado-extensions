import type { Assignee } from '../../src/shared/work'
import type { TypeState, TypeStates, SprintItemChanges, SprintItemDetail, SprintItemField, SprintItemText } from '../../src/shared/sprints'
import { BAD_FIELD, badRequest, EMPTY_TITLE, MALFORMED } from '../messages'
import { parseBlocks, safeHref, type Block, type Inline } from '../../src/board/rich-text'
import { identityValue } from './assign'
import type { AdoHttp } from './http'
import { htmlToMarkdown } from './html'
import { patchWorkItem, type PatchOp } from './patch'
import { readFields, textOr, workItemUrl, type RawWorkItem } from './workitems'

const MAX_TEXT = 60_000
const DESCRIPTION = 'System.Description'
const ACCEPTANCE = 'Microsoft.VSTS.Common.AcceptanceCriteria'
const REPRO = 'Microsoft.VSTS.TCM.ReproSteps'
const PRIORITY = 'Microsoft.VSTS.Common.Priority'
const POINTS: readonly [string, string][] = [['Microsoft.VSTS.Scheduling.StoryPoints', 'Story points'], ['Microsoft.VSTS.Scheduling.Effort', 'Effort'], ['Microsoft.VSTS.Scheduling.Size', 'Size']]
const WORK: readonly [string, string][] = [['Microsoft.VSTS.Scheduling.RemainingWork', 'Remaining work'], ['Microsoft.VSTS.Scheduling.CompletedWork', 'Completed work']]

const TEXT_REFS: ReadonlySet<string> = new Set([DESCRIPTION, ACCEPTANCE, REPRO])
const NUMBER_REFS: ReadonlySet<string> = new Set([PRIORITY, ...POINTS.map(([ref]) => ref), ...WORK.map(([ref]) => ref)])
const DETAIL_FIELDS: readonly string[] = [
  'System.WorkItemType', 'System.Title', 'System.State', 'System.AssignedTo', 'System.Tags', 'System.TeamProject',
  DESCRIPTION, ACCEPTANCE, REPRO, PRIORITY, ...NUMBER_REFS
]

function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function assigneeOf(value: unknown): Assignee | null {
  if (typeof value !== 'object' || value === null) return null
  const { displayName, uniqueName } = value as { displayName?: unknown; uniqueName?: unknown }
  return typeof displayName === 'string' ? { displayName, uniqueName: typeof uniqueName === 'string' ? uniqueName : '' } : null
}

function textFields(type: string): [string, string][] {
  if (type === 'Task') return [[DESCRIPTION, 'Description']]
  if (type === 'Bug') return [[REPRO, 'Repro steps'], [ACCEPTANCE, 'Acceptance criteria']]
  return [[DESCRIPTION, 'Description'], [ACCEPTANCE, 'Acceptance criteria']]
}

function numberFields(type: string, fields: Record<string, unknown>): [string, string][] {
  const present = POINTS.filter(([ref]) => ref in fields)
  const fallback = type === 'User Story' ? [POINTS[0]] : type === 'Product Backlog Item' ? [POINTS[1]] : []
  return [[PRIORITY, 'Priority'], ...(type === 'Task' ? WORK : present.length > 0 ? present : fallback)]
}

export function detailOf(raw: RawWorkItem, states: string[], orgUrl: string, projectId: string): SprintItemDetail {
  const { fields } = raw
  const type = textOr(fields['System.WorkItemType'], '')
  const url = workItemUrl(orgUrl, textOr(fields['System.TeamProject'], '') || projectId, raw.id)
  const state = textOr(fields['System.State'], '')
  return {
    id: raw.id,
    rev: raw.rev,
    type,
    title: textOr(fields['System.Title'], ''),
    state,
    states: states.includes(state) ? states : [state, ...states],
    assignee: assigneeOf(fields['System.AssignedTo']),
    tags: textOr(fields['System.Tags'], ''),
    texts: textFields(type).map(([ref, label]): SprintItemText => ({ ref, label, text: htmlToMarkdown(textOr(fields[ref], ''), { maxChars: MAX_TEXT, itemUrl: url }) })),
    numbers: numberFields(type, fields).map(([ref, label]): SprintItemField => ({ ref, label, value: numberOf(fields[ref]) })),
    url
  }
}

export async function readTypeStates(http: AdoHttp, org: string, projectId: string, type: string): Promise<TypeState[]> {
  try {
    const { data } = await http.json<{ value?: { name?: unknown; category?: unknown; stateCategory?: unknown }[] }>({ org, project: projectId, path: `/_apis/wit/workitemtypes/${encodeURIComponent(type)}/states` })
    return (data.value ?? []).flatMap(entry => (typeof entry.name === 'string' ? [{ name: entry.name, category: [entry.category, entry.stateCategory].find((value): value is string => typeof value === 'string') ?? '' }] : []))
  } catch {
    return []
  }
}

const MAX_TYPES = 30

export async function readTypesStates(http: AdoHttp, org: string, projectId: string, types: string[]): Promise<TypeStates> {
  const names = [...new Set(types.filter(type => type !== ''))].slice(0, MAX_TYPES)
  const lists = await Promise.all(names.map(type => readTypeStates(http, org, projectId, type)))
  return Object.fromEntries(names.flatMap((type, index) => (lists[index].length > 0 ? [[type, lists[index]]] : [])))
}

export async function readSprintItemDetail(http: AdoHttp, org: string, orgUrl: string, projectId: string, id: number): Promise<SprintItemDetail> {
  const [raw] = await readFields(http, org, projectId, [id], DETAIL_FIELDS)
  if (!raw) throw badRequest(MALFORMED.workItem)
  const type = textOr(raw.fields['System.WorkItemType'], '')
  const states = (type ? await readTypeStates(http, org, projectId, type) : []).map(state => state.name)
  return detailOf(raw, states, orgUrl, projectId)
}

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function inlineHtml(runs: Inline[]): string {
  return runs
    .map(run => {
      if (run.kind === 'text') return escape(run.text)
      if (run.kind === 'break') return '<br>'
      if (run.kind === 'code') return `<code>${escape(run.text)}</code>`
      const inner = inlineHtml(run.children)
      if (run.kind === 'strong') return `<b>${inner}</b>`
      if (run.kind === 'em') return `<i>${inner}</i>`
      const href = safeHref(run.href)
      return href ? `<a href="${escape(href)}">${inner}</a>` : inner
    })
    .join('')
}

function blockHtml(block: Block): string {
  if (block.kind === 'heading') return `<h${block.level}>${inlineHtml(block.children)}</h${block.level}>`
  if (block.kind === 'paragraph') return `<div>${inlineHtml(block.children)}</div>`
  if (block.kind === 'code') return `<pre><code>${escape(block.text)}</code></pre>`
  if (block.kind === 'list') {
    const tag = block.ordered ? 'ol' : 'ul'
    return `<${tag}>${block.items.map(item => `<li>${item.map((part, index) => (index === 0 && part.kind === 'paragraph' ? inlineHtml(part.children) : blockHtml(part))).join('')}</li>`).join('')}</${tag}>`
  }
  const row = (cells: Inline[][], cell: string) => `<tr>${cells.map(runs => `<${cell}>${inlineHtml(runs)}</${cell}>`).join('')}</tr>`
  return `<table>${block.header ? row(block.header, 'th') : ''}${block.rows.map(cells => row(cells, 'td')).join('')}</table>`
}

// Descriptions are shown and edited as markdown and stored as HTML.
export function markdownToHtml(markdown: string): string {
  return parseBlocks(markdown).map(blockHtml).join('')
}

export function savePatch(rev: number, changes: SprintItemChanges): PatchOp[] {
  const set = (ref: string, value: unknown): PatchOp => ({ op: 'add', path: `/fields/${ref}`, value })
  const ops: PatchOp[] = []
  if (changes.title !== undefined) {
    const title = changes.title.trim()
    if (!title) throw badRequest(EMPTY_TITLE)
    ops.push(set('System.Title', title))
  }
  if (changes.state !== undefined) ops.push(set('System.State', changes.state))
  if (changes.assignee !== undefined) ops.push(set('System.AssignedTo', identityValue(changes.assignee)))
  if (changes.tags !== undefined) ops.push(set('System.Tags', changes.tags.trim()))
  for (const [ref, text] of Object.entries(changes.texts ?? {})) {
    if (!TEXT_REFS.has(ref)) throw badRequest(BAD_FIELD)
    ops.push(set(ref, markdownToHtml(text)))
  }
  for (const [ref, value] of Object.entries(changes.numbers ?? {})) {
    if (!NUMBER_REFS.has(ref) || (value !== null && !Number.isFinite(value))) throw badRequest(BAD_FIELD)
    ops.push(set(ref, value))
  }
  return ops.length === 0 ? [] : [{ op: 'test', path: '/rev', value: rev }, ...ops]
}

export async function saveSprintItem(http: AdoHttp, org: string, orgUrl: string, projectId: string, id: number, rev: number, changes: SprintItemChanges): Promise<SprintItemDetail> {
  const patch = savePatch(rev, changes)
  if (patch.length > 0) await patchWorkItem(http, org, projectId, id, patch)
  return readSprintItemDetail(http, org, orgUrl, projectId, id)
}
