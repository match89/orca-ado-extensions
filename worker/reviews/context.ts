import type { CheckStatus, Part, PrCheck, PrCommit, PrCommits, PrWorkItem, PrWorkItemRef, ReviewKey } from '../../src/shared/reviews'
import { firstLine } from '../../src/shared/overview'
import { getBuild, runWebUrl, type RawBuild } from '../ado/builds'
import { cutText } from '../ado/cut-text'
import { htmlToMarkdown } from '../ado/html'
import type { AdoHttp } from '../ado/http'
import { orgWebUrl } from '../ado/org'
import { isBlockingAndEnabled, isBuildPolicy, loadEvaluations, type RawEvaluation } from '../ado/policy'
import { pullRequestWorkItems } from '../ado/pullrequests'
import { expectList, shaped } from '../ado/shape'
import { readFields, textOr, workItemUrl, type RawWorkItem } from '../ado/workitems'
import { MALFORMED } from '../messages'
import { loadFailure } from '../org-status'

export const MAX_LINKED_ITEMS = 50
export const MAX_CHECK_BUILDS = 10
export const MAX_COMMITS = 100
const DESCRIPTION_CHARS = 2_000
const MAX_MESSAGE = 200

const FIELDS = ['System.WorkItemType', 'System.Title', 'System.State', 'System.TeamProject', 'System.Description', 'System.Parent', 'Microsoft.VSTS.Common.AcceptanceCriteria'] as const
const PARENT_FIELDS = ['System.WorkItemType', 'System.Title', 'System.State', 'System.TeamProject', 'System.Description'] as const

export interface ContextLoad {
  http: AdoHttp
  key: ReviewKey
  signal: AbortSignal
}

/** Build runs by id; a run's name and link never change, so they are kept. */
export type BuildCache = Map<string, RawBuild>

export async function part<T>(read: () => Promise<T>, fallback: string, signal: AbortSignal): Promise<Part<T>> {
  try {
    return { value: await read() }
  } catch (error) {
    if (signal.aborted) throw error
    return { error: loadFailure(error, fallback).message }
  }
}

function refOf(org: string, home: string, raw: RawWorkItem): PrWorkItemRef {
  const { fields } = raw
  const url = workItemUrl(orgWebUrl(org), textOr(fields['System.TeamProject'], '') || home, raw.id)
  return {
    id: raw.id,
    type: textOr(fields['System.WorkItemType'], ''),
    title: textOr(fields['System.Title'], ''),
    state: textOr(fields['System.State'], ''),
    url,
    description: htmlToMarkdown(textOr(fields['System.Description'], ''), { maxChars: DESCRIPTION_CHARS, itemUrl: url })
  }
}

/** The work items linked to the pull request, each with the item it belongs to one level up. */
export async function readWorkItems({ http, key }: ContextLoad): Promise<PrWorkItem[]> {
  const ids = (await pullRequestWorkItems(http, key.org, key)).slice(0, MAX_LINKED_ITEMS)
  if (ids.length === 0) return []
  const items = await readFields(http, key.org, key.projectId, ids, FIELDS)
  const parentIds = [...new Set(items.flatMap(item => (typeof item.fields['System.Parent'] === 'number' ? [item.fields['System.Parent']] : [])))]
  const parents = new Map((parentIds.length === 0 ? [] : await readFields(http, key.org, key.projectId, parentIds, PARENT_FIELDS)).map(raw => [raw.id, raw]))
  return items.map(raw => {
    const ref = refOf(key.org, key.projectId, raw)
    const parentId = raw.fields['System.Parent']
    const parent = typeof parentId === 'number' ? parents.get(parentId) : undefined
    return {
      ...ref,
      acceptance: htmlToMarkdown(textOr(raw.fields['Microsoft.VSTS.Common.AcceptanceCriteria'], ''), { maxChars: DESCRIPTION_CHARS, itemUrl: ref.url }),
      parent: parent ? refOf(key.org, key.projectId, parent) : null
    }
  })
}

function statusOf(status: string): CheckStatus {
  switch (status) {
    case 'approved':
      return 'approved'
    case 'rejected':
    case 'broken':
      return 'rejected'
    case 'running':
      return 'running'
    case 'queued':
      return 'queued'
    default:
      return 'notApplicable'
  }
}

const buildIdOf = (evaluation: RawEvaluation): number | null => {
  const id = Number(evaluation.context?.buildId)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/** The policies on the pull request, with a link to each build check's run when it can be read. */
export async function readChecks({ http, key, signal }: ContextLoad, builds: BuildCache): Promise<PrCheck[]> {
  const evaluations = (await loadEvaluations(http, key.org, key)).filter(evaluation => evaluation.configuration?.isEnabled !== false)
  const wanted = [...new Set(evaluations.flatMap(evaluation => (isBuildPolicy(evaluation) ? (buildIdOf(evaluation) ?? []) : [])))].slice(0, MAX_CHECK_BUILDS)
  await Promise.all(
    wanted.map(async id => {
      const cacheKey = JSON.stringify([key.org, id])
      if (builds.has(cacheKey)) return
      const build = await getBuild(http, key.org, key.projectId, id, signal).catch(error => {
        if (signal.aborted) throw error
        return null
      })
      if (build) builds.set(cacheKey, build)
    })
  )
  return evaluations.map(evaluation => {
    const build = isBuildPolicy(evaluation)
    const id = build ? buildIdOf(evaluation) : null
    const run = id === null ? undefined : builds.get(JSON.stringify([key.org, id]))
    const named = textOr(evaluation.configuration?.settings?.displayName, '')
    const name = named || run?.definition?.name || textOr(evaluation.configuration?.type?.displayName, '') || 'Policy'
    return {
      name,
      kind: build ? 'build' : 'policy',
      status: statusOf(evaluation.status),
      blocking: isBlockingAndEnabled(evaluation),
      url: run && id !== null ? runWebUrl(key.org, run.project.name, id) : null
    }
  })
}

interface RawPrCommit {
  commitId?: unknown
  comment?: unknown
  author?: { name?: unknown; date?: unknown }
}

/** The pull request's newest commits, newest first. */
export async function readCommits({ http, key }: ContextLoad): Promise<PrCommits> {
  const { data } = await http.json<{ value: RawPrCommit[] }>({
    org: key.org,
    project: key.projectId,
    path: `/_apis/git/repositories/${encodeURIComponent(key.repoId)}/pullRequests/${key.prId}/commits`,
    query: { $top: MAX_COMMITS + 1 }
  })
  const raw = shaped(() => expectList<RawPrCommit>(data.value), MALFORMED.pullRequest)
  const commits = raw.flatMap((commit): PrCommit[] => {
    if (typeof commit.commitId !== 'string' || !/^[0-9a-f]{40}$/i.test(commit.commitId)) return []
    const date = typeof commit.author?.date === 'string' ? Date.parse(commit.author.date) : Number.NaN
    return [
      {
        id: commit.commitId.toLowerCase(),
        message: cutText(firstLine(textOr(commit.comment, '')), MAX_MESSAGE),
        author: textOr(commit.author?.name, ''),
        date: Number.isNaN(date) ? null : date
      }
    ]
  })
  return { commits: commits.slice(0, MAX_COMMITS), more: raw.length > MAX_COMMITS }
}
