import type { PrChecks, PrKey, PrSummary } from '../../src/shared/prs'
import { listMyTeams, type MyTeam, type NamedItem } from '../ado/core'
import { AdoError, withSignal, type AdoHttp } from '../ado/http'
import { mapLimit } from '../ado/limit'
import { checksDue, readChecks } from '../ado/policy'
import { listThreads, type RawThread } from '../ado/pr-review'
import { listPullRequests, pullRequestCommitAuthors, pullRequestWorkItems, toPrRecord, toPrSummary, type PrCriteria } from '../ado/pullrequests'
import type { OrgEntities } from '../data/entities'
import { FRESHNESS } from '../data/freshness'
import { createHeat } from '../data/heat'
import { prKey, type PrRecord } from '../data/records'
import { COMPLETED_WINDOW_MS } from './release-sets'

const MINUTE = 60_000
const IN_FLIGHT = 4
const MINE_TOP = 100
const COMPLETED_TOP = 50
const REVIEW_TOP = 100
const SCANNED_TOP = 200
/** Review pull requests whose checks a full load reads; the rest show what is cached. */
export const REVIEW_CHECKS_TOP = 100
const COMPLETED_EVERY_MS = 5 * MINUTE
const ENRICHMENT_OFF_MS = 10 * MINUTE
const TEAMS_EVERY_MS = 30 * MINUTE

export type Enrichment = 'workItems' | 'checks'

export type ThreadRead = { threads: RawThread[] } | { unreadable: 'gone' | 'forbidden' | 'failed' }

export interface FullLoad {
  mine: PrSummary[]
  review: PrSummary[]
  off: Record<Enrichment, boolean>
}

/** You, as ADO knows you and as your commits name you. */
export interface PrAuthor {
  id: string
  email: string
  name: string
}

export interface PrSource {
  full(me: PrAuthor, projects: NamedItem[], all: boolean, signal?: AbortSignal): Promise<FullLoad>
  reviews(me: string, projects: NamedItem[], all: boolean, signal?: AbortSignal): Promise<PrSummary[]>
  active(me: PrAuthor, projects: NamedItem[], all: boolean, signal?: AbortSignal): Promise<PrSummary[]>
  threads(prs: PrKey[], signal?: AbortSignal): Promise<ThreadRead[]>
  /** The teams of `me` read by the last review load; their reviews count as yours. */
  myTeams(me: string): MyTeam[]
}

type PrTables = Pick<OrgEntities, 'prs' | 'prChecks' | 'prWorkItems' | 'prAuthors'>
type Listed = PrSummary & { record: PrRecord }
type List = 'mine' | 'contributed' | 'completed' | 'review'
type Kept = Partial<Record<List, Listed[]>> & { completedAt?: number }

export function createPrSource(http: AdoHttp, org: string, now: () => number, tables: PrTables, longestTickMs: number): PrSource {
  const heat = createHeat<List>(now, longestTickMs)
  const kept = new Map<string, Kept>()
  const offUntil: Record<Enrichment, number> = { workItems: -Infinity, checks: -Infinity }
  let teams: { me: string; list: MyTeam[]; at: number } | null = null

  async function teamsOf(scoped: AdoHttp, me: string, all: boolean): Promise<MyTeam[]> {
    if (teams?.me === me && !all && now() - teams.at < TEAMS_EVERY_MS) return teams.list
    const kept = teams?.me === me ? teams.list : []
    try {
      teams = { me, list: await listMyTeams(scoped, org), at: now() }
    } catch (error) {
      if (!(error instanceof AdoError) || error.code === 'rate_limited' || error.code === 'unauthorized') throw error
      // Without the teams, the reviews that name you still load; try again later.
      teams = { me, list: kept, at: now() }
    }
    return teams.list
  }

  function keptOf(me: string, projectId: string): Kept {
    const key = `${me}/${projectId}`
    const entry = kept.get(key) ?? {}
    kept.set(key, entry)
    return entry
  }

  async function listsOf(scoped: AdoHttp, me: string, projects: NamedItem[], all: boolean, lists: readonly List[], author?: PrAuthor): Promise<Kept[]> {
    const current = new Set(projects.map(project => `${me}/${project.id}`))
    for (const key of kept.keys()) if (!current.has(key)) kept.delete(key)
    const mine = lists.includes('review') ? await teamsOf(scoped, me, all) : []
    const reads = projects.flatMap(project => {
      const entry = keptOf(me, project.id)
      const reviewers = [me, ...mine.filter(team => team.projectId === project.id).map(team => team.id)]
      return lists.flatMap(list => {
        const criteria = (all || !entry[list] || heat.due(list, project.id)) && criteriaOf(me, entry, list, reviewers)
        return criteria ? [{ entry, projectId: project.id, list, criteria }] : []
      })
    })
    await mapLimit(reads, IN_FLIGHT, async ({ entry, projectId, list, criteria }) => {
      entry[list] = merged(await Promise.all(criteria.map(each => listed(scoped, projectId, each))))
      if (list === 'completed') entry.completedAt = now()
    })
    for (const { entry, list } of reads) if (list === 'contributed' && author) entry.contributed = await authoredBy(scoped, author, entry.contributed ?? [])
    for (const { entry, projectId, list } of reads) heat.saw(list, projectId, found(entry))
    return projects.map(project => keptOf(me, project.id))
  }

  function criteriaOf(me: string, entry: Kept, list: List, reviewers: string[]): PrCriteria[] | null {
    if (list === 'mine') return [activeOf(me)]
    if (list === 'review') return reviewers.map(reviewerOf)
    if (list === 'contributed') return [{ status: 'active', top: SCANNED_TOP }]
    if (entry.completedAt !== undefined && now() - entry.completedAt < COMPLETED_EVERY_MS) return null
    return [{ creatorId: me, status: 'completed', closedSince: now() - COMPLETED_WINDOW_MS, top: COMPLETED_TOP }]
  }

  async function listed(scoped: AdoHttp, projectId: string, criteria: PrCriteria): Promise<Listed[]> {
    return (await listPullRequests(scoped, org, projectId, criteria)).map(raw => {
      const record = toPrRecord(raw, org)
      tables.prs.put(prKey(record), record)
      return { ...toPrSummary(raw, org), record }
    })
  }

  /** Others' pull requests with a commit you authored, matched by email or name. */
  async function authoredBy(scoped: AdoHttp, me: PrAuthor, prs: Listed[]): Promise<Listed[]> {
    const you = new Set([me.email, me.name].map(text => text.trim().toLowerCase()).filter(text => text !== ''))
    const others = prs.filter(pr => pr.createdBy.id.toLowerCase() !== me.id.toLowerCase())
    const authored = await mapLimit(others, IN_FLIGHT, async pr => (await authorsOf(scoped, pr.record)).some(author => you.has(author)))
    return others.filter((_, index) => authored[index]).map(pr => ({ ...pr, contributed: true }))
  }

  async function authorsOf(scoped: AdoHttp, pr: PrRecord): Promise<string[]> {
    const key = prKey(pr)
    const held = tables.prAuthors.get(key)
    if (held && (pr.sourceCommit === null ? now() - held.at < FRESHNESS.prAuthors : held.value.commit === pr.sourceCommit)) return held.value.authors
    try {
      return tables.prAuthors.put(key, { commit: pr.sourceCommit, authors: await pullRequestCommitAuthors(scoped, org, pr) }).authors
    } catch (error) {
      if (!(error instanceof AdoError) || error.code === 'rate_limited' || error.code === 'unauthorized') throw error
      // A pull request whose commits can't be read is left out; it's read again next time.
      return []
    }
  }

  async function unlessRefused<T>(enrichment: Enrichment, read: () => Promise<T>): Promise<T | null> {
    if (now() < offUntil[enrichment]) return null
    try {
      return await read()
    } catch (error) {
      if (!(error instanceof AdoError) || error.code !== 'forbidden') throw error
      offUntil[enrichment] = now() + ENRICHMENT_OFF_MS
      return null
    }
  }

  async function workItemsOf(scoped: AdoHttp, pr: PrRecord): Promise<number[]> {
    const key = prKey(pr)
    const maxAge = pr.status === 'active' ? FRESHNESS.prWorkItems : FRESHNESS.prWorkItemsClosed
    const read = async () => tables.prWorkItems.fresh(key, maxAge) ?? tables.prWorkItems.put(key, await pullRequestWorkItems(scoped, org, pr))
    return (await unlessRefused('workItems', read)) ?? []
  }

  function checksOf(scoped: AdoHttp, pr: PrRecord): Promise<PrChecks | null> {
    return unlessRefused('checks', async () => {
      const held = tables.prChecks.get(prKey(pr))
      const { build, policies } = held && !checksDue(pr, held, now()) ? held.value : tables.prChecks.put(prKey(pr), await readChecks(scoped, org, pr))
      return { build, policies }
    })
  }

  /** Checks already held for the current commit of an active pull request, without reading anything. */
  function cachedChecks(pr: PrRecord): PrChecks | null {
    const held = pr.status === 'active' ? tables.prChecks.get(prKey(pr)) : undefined
    return held && held.value.commit === pr.sourceCommit ? { build: held.value.build, policies: held.value.policies } : null
  }

  /** A review pull request whose checks cannot be read, or are refused, keeps what is cached rather than failing the load. */
  async function reviewChecksOf(scoped: AdoHttp, pr: PrRecord, signal?: AbortSignal): Promise<PrChecks | null> {
    try {
      return (await checksOf(scoped, pr)) ?? cachedChecks(pr)
    } catch (error) {
      if (signal?.aborted || (error instanceof AdoError && error.code === 'rate_limited')) throw error
      return cachedChecks(pr)
    }
  }

  /** Review pull requests with checks: read for the newest non-drafts, cached for the rest. */
  async function reviewWithChecks(scoped: AdoHttp | null, listed: Listed[], signal?: AbortSignal): Promise<PrSummary[]> {
    const read = new Set(
      scoped === null
        ? []
        : listed
            .filter(pr => pr.status === 'active' && !pr.isDraft)
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, REVIEW_CHECKS_TOP)
    )
    return mapLimit(listed, IN_FLIGHT, async listing => {
      const { record, ...pr } = listing
      return { ...pr, checks: scoped !== null && read.has(listing) ? await reviewChecksOf(scoped, record, signal) : cachedChecks(record) }
    })
  }

  async function enrich(scoped: AdoHttp, { record, ...pr }: Listed): Promise<PrSummary> {
    const workItemIds = await workItemsOf(scoped, record)
    return { ...pr, workItemIds, checks: pr.status === 'active' ? await checksOf(scoped, record) : null }
  }

  return {
    async full(me, projects, all, signal) {
      const scoped = withSignal(http, signal)
      const held = await listsOf(scoped, me.id, projects, all, ['mine', 'contributed', 'completed', 'review'], me)
      const mine = await mapLimit(merged(held.map(ownOf)), IN_FLIGHT, pr => enrich(scoped, pr))
      const review = await reviewWithChecks(scoped, held.flatMap(entry => entry.review ?? []), signal)
      return { mine, review, off: { workItems: now() < offUntil.workItems, checks: now() < offUntil.checks } }
    },

    async reviews(me, projects, all, signal) {
      const held = await listsOf(withSignal(http, signal), me, projects, all, ['review'])
      return reviewWithChecks(null, held.flatMap(entry => entry.review ?? []))
    },

    async active(me, projects, all, signal) {
      const held = await listsOf(withSignal(http, signal), me.id, projects, all, ['mine', 'contributed'], me)
      return merged(held.map(entry => [...(entry.mine ?? []), ...(entry.contributed ?? [])])).map(summaryOf)
    },

    myTeams: me => (teams?.me === me ? teams.list : []),

    threads(prs, signal) {
      const scoped = withSignal(http, signal)
      return mapLimit(prs, IN_FLIGHT, async (pr): Promise<ThreadRead> => {
        try {
          return { threads: await listThreads(scoped, org, pr, null) }
        } catch (error) {
          if (signal?.aborted || (error instanceof AdoError && error.code === 'rate_limited')) throw error
          return { unreadable: unreadableBecause(error) }
        }
      })
    }
  }
}

function unreadableBecause(error: unknown): 'gone' | 'forbidden' | 'failed' {
  if (error instanceof AdoError && error.code === 'not_found') return 'gone'
  return error instanceof AdoError && error.code === 'forbidden' ? 'forbidden' : 'failed'
}

function activeOf(me: string): PrCriteria {
  return { creatorId: me, status: 'active', top: MINE_TOP }
}

function reviewerOf(reviewer: string): PrCriteria {
  return { reviewerId: reviewer, status: 'active', top: REVIEW_TOP }
}

/** One list from several reads, each pull request once. */
function merged(lists: Listed[][]): Listed[] {
  const seen = new Set<string>()
  return lists.flat().filter(pr => {
    const key = `${pr.repoId}/${pr.prId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Yours: the ones you created, active or lately completed, and the active ones you committed to. */
function ownOf(entry: Kept): Listed[] {
  return [...(entry.mine ?? []), ...(entry.contributed ?? []), ...(entry.completed ?? [])]
}

function found(entry: Kept): boolean {
  return [entry.mine, entry.contributed, entry.completed, entry.review].some(list => (list?.length ?? 0) > 0)
}

function summaryOf({ record: _, ...pr }: Listed): PrSummary {
  return pr
}
