import type { ChangedFile, DiffFocus, DiffRequest, FileDiff, LineCount, LineStat, PrCommits, PrContext, PrReview, PrStats, ReviewKey } from '../../src/shared/reviews'
import type { OrgStatus } from '../../src/shared/types'
import { AdoError, type AdoHttp } from '../ado/http'
import { blobSize, fileText, latestIteration, listChanges, listThreads, type FileFacts, type IterationFacts } from '../ado/pr-review'
import { getPullRequest, toPrSummary, type RawPullRequest } from '../ado/pullrequests'
import { textOr } from '../ado/workitems'
import { ANSWER_BUDGET_BYTES } from '../budget'
import {
  badRequest,
  DIFF_BINARY,
  DIFF_NO_BASE,
  DIFF_NO_TEXT_CHANGES,
  DIFF_TOO_LARGE,
  FILE_NOT_IN_PR,
  joinMessages,
  PR_CHECKS_FAILED,
  PR_WORK_ITEMS_FAILED,
  PRS_LOAD_FAILED,
  PRS_NEED_CODE_READ,
  renamedFrom,
  REVIEW_FILES_CAPPED,
  REVIEW_PR_GONE
} from '../messages'
import { createOrgLoads } from '../org-loads'
import { isSignedIn } from '../org-status'
import { panelMarkdown } from '../panel-markdown'
import { sameId } from '../prs/release-sets'
import { part, readChecks, readCommits, readWorkItems, type BuildCache } from './context'
import { changeCounts, diffText, splitLines, type DiffOptions } from './diff'
import { fitReview, peopleOf, toReviewThreads } from './threads'

export interface Reviews {
  onOrgs(orgs: OrgStatus[]): void
  open(key: ReviewKey): Promise<PrReview>
  diff(input: DiffRequest): Promise<FileDiff>
  /** Added and removed lines for the first 200 files, cached by file revision. */
  stats(key: ReviewKey): Promise<PrStats>
  /** The linked work items with their parents, and the checks; each part fails on its own. */
  context(key: ReviewKey): Promise<PrContext>
  commits(key: ReviewKey): Promise<PrCommits>
  pullRequest(key: ReviewKey): Promise<RawPullRequest>
  fileFacts(input: ReviewKey & { path: string }): Promise<{ iterationId: number; file: FileFacts; lines: FileDiff['lines']; binary: boolean } | null>
}

export interface ReviewsDeps {
  http: AdoHttp
  orgs: () => Promise<OrgStatus[]>
  now: () => number
}

interface Facts {
  iteration: IterationFacts
  files: FileFacts[]
}

interface SideText {
  text: string | null
  binary: boolean
}

interface Sides {
  old: SideText | null
  new: SideText | null
  noBase: boolean
  unchanged: boolean
}

interface Load {
  http: AdoHttp
  key: ReviewKey
  me: string
  signal: AbortSignal
}

const MAX_DESCRIPTION_BYTES = 60_000
const MAX_BLOB_BYTES = 2 * 1024 * 1024
const MAX_KEPT_FACTS = 10
const MAX_BLOBS = 100
const MAX_BLOB_CACHE_BYTES = 32 * 1024 * 1024
const UNREAD: SideText = { text: null, binary: false }
export const MAX_STATS_FILES = 200
const STATS_IN_FLIGHT = 4
const MAX_KEPT_STATS = 2_000
const MAX_KEPT_BUILDS = 200

export function createReviews(deps: ReviewsDeps): Reviews {
  const loads = createOrgLoads({ http: deps.http, orgs: deps.orgs, fallback: PRS_LOAD_FAILED, forbidden: PRS_NEED_CODE_READ })
  const facts = new Map<string, { org: string; facts: Facts }>()
  const blobs = new Map<string, { org: string; blob: SideText; bytes: number }>()
  let blobBytes = 0
  const stats = new Map<string, { org: string; stat: LineStat }>()
  const statsRuns = new Map<string, Promise<PrStats>>()
  const builds: BuildCache = new Map()

  function forget(org: string): void {
    loads.forget(org)
    for (const [key, kept] of facts) if (kept.org === org) facts.delete(key)
    for (const [key, kept] of stats) if (kept.org === org) stats.delete(key)
    for (const key of builds.keys()) if ((JSON.parse(key) as unknown[])[0] === org) builds.delete(key)
    for (const [key, kept] of blobs) {
      if (kept.org !== org) continue
      blobs.delete(key)
      blobBytes -= kept.bytes
    }
  }

  function load<T>(input: ReviewKey, work: (load: Load) => Promise<T>): Promise<T> {
    const key: ReviewKey = { org: input.org, projectId: input.projectId, repoId: input.repoId, prId: input.prId }
    return loads.load(input.org, ({ http, signal, status }) => work({ http, key, me: status.account.adoId, signal }))
  }

  function keptFacts(key: ReviewKey): Facts | undefined {
    const id = factsKey(key)
    const kept = facts.get(id)
    if (!kept) return undefined
    facts.delete(id)
    facts.set(id, kept)
    return kept.facts
  }

  function keepFacts(key: ReviewKey, read: Facts, signal: AbortSignal): void {
    if (signal.aborted) return
    const id = factsKey(key)
    facts.delete(id)
    facts.set(id, { org: key.org, facts: read })
    for (const oldest of facts.keys()) {
      if (facts.size <= MAX_KEPT_FACTS) break
      facts.delete(oldest)
    }
  }

  function keptBlob(org: string, objectId: string): SideText | undefined {
    const id = blobKey(org, objectId)
    const kept = blobs.get(id)
    if (!kept) return undefined
    blobs.delete(id)
    blobs.set(id, kept)
    return kept.blob
  }

  function keepBlob(org: string, objectId: string, blob: SideText, signal: AbortSignal): void {
    if (signal.aborted) return
    const id = blobKey(org, objectId)
    const bytes = blob.text === null ? 0 : Buffer.byteLength(blob.text)
    blobBytes -= blobs.get(id)?.bytes ?? 0
    blobs.delete(id)
    blobs.set(id, { org, blob, bytes })
    blobBytes += bytes
    for (const [oldest, kept] of blobs) {
      if (blobs.size <= MAX_BLOBS && blobBytes <= MAX_BLOB_CACHE_BYTES) break
      blobs.delete(oldest)
      blobBytes -= kept.bytes
    }
  }

  async function readFacts({ http, key }: Load): Promise<Facts & { more: boolean }> {
    const iteration = await prGone(latestIteration(http, key.org, key))
    const { files, more } = await listChanges(http, key.org, key, iteration.id)
    return { iteration, files, more }
  }

  async function readBlob({ http, key, signal }: Load, objectId: string | null, path: string, commit: string): Promise<SideText> {
    const cached = objectId === null ? undefined : keptBlob(key.org, objectId)
    if (cached) return cached
    if (objectId !== null && (await blobSize(http, key.org, key, objectId)) > MAX_BLOB_BYTES) {
      keepBlob(key.org, objectId, UNREAD, signal)
      return UNREAD
    }
    const read = await fileText(http, key.org, key, path, commit)
    const blob = Buffer.byteLength(read.text) > MAX_BLOB_BYTES ? UNREAD : read
    if (objectId !== null) keepBlob(key.org, objectId, blob, signal)
    return blob
  }

  async function readSides(load: Load, { iteration }: Facts, file: FileFacts): Promise<Sides> {
    const after = () => readBlob(load, file.objectId, file.path, iteration.source)
    if (file.kind === 'renamed' && file.objectId !== null && file.objectId === file.originalObjectId) {
      const blob = await after()
      return { old: blob, new: blob, noBase: false, unchanged: true }
    }
    if (file.kind === 'added') return { old: null, new: await after(), noBase: false, unchanged: false }
    const { common } = iteration
    const newSide = file.kind === 'deleted' ? Promise.resolve(null) : after()
    if (common === null) return { old: UNREAD, new: await newSide, noBase: true, unchanged: false }
    const [oldBlob, newBlob] = await Promise.all([readBlob(load, file.originalObjectId, file.originalPath ?? file.path, common), newSide])
    return { old: oldBlob, new: newBlob, noBase: false, unchanged: false }
  }

  async function knownFacts(current: Load): Promise<Facts> {
    const kept = keptFacts(current.key)
    if (kept) return kept
    const read = await readFacts(current)
    keepFacts(current.key, read, current.signal)
    return read
  }

  function keepStat(id: string, org: string, stat: LineStat, signal: AbortSignal): void {
    if (signal.aborted) return
    stats.delete(id)
    stats.set(id, { org, stat })
    for (const oldest of stats.keys()) {
      if (stats.size <= MAX_KEPT_STATS) break
      stats.delete(oldest)
    }
  }

  async function statOf(current: Load, read: Facts, file: FileFacts): Promise<LineStat> {
    const id = statKey(current.key.org, file)
    const kept = stats.get(id)
    if (kept) return kept.stat
    if (file.kind === 'renamed' && file.objectId !== null && file.objectId === file.originalObjectId) return { added: 0, removed: 0 }
    const sides = await readSides(current, read, file)
    const stat = sideStat(sides)
    keepStat(id, current.key.org, stat, current.signal)
    return stat
  }

  async function countAll(current: Load): Promise<PrStats> {
    const read = await knownFacts(current)
    const files = read.files.slice(0, MAX_STATS_FILES)
    const counts: Record<string, LineStat> = {}
    let next = 0
    const worker = async () => {
      while (next < files.length) {
        current.signal.throwIfAborted()
        const file = files[next++]
        counts[file.path] = await statOf(current, read, file).catch(error => {
          if (current.signal.aborted) throw error
          return null
        })
      }
    }
    await Promise.all(Array.from({ length: Math.min(STATS_IN_FLIGHT, files.length) }, worker))
    return { counts: Object.fromEntries(files.map(file => [file.path, counts[file.path] ?? null])), more: read.files.length > files.length }
  }

  async function fileOf(load: Load, read: Facts, path: string) {
    const file = read.files.find(item => item.path === path)
    return file ? { file, sides: await readSides(load, read, file) } : null
  }

  return {
    onOrgs(orgs) {
      const signedIn = new Set(orgs.filter(isSignedIn).map(status => status.org))
      const known = new Set([...loads.orgs(), ...[...facts.values(), ...blobs.values(), ...stats.values()].map(kept => kept.org)])
      for (const org of known) if (!signedIn.has(org)) forget(org)
    },

    open: input =>
      load(input, async current => {
        const { http, key, me, signal } = current
        const raw = await prGone(getPullRequest(http, key.org, key))
        const iteration = await prGone(latestIteration(http, key.org, key))
        const [changes, rawThreads] = await Promise.all([
          listChanges(http, key.org, key, iteration.id),
          listThreads(http, key.org, key, iteration.id)
        ])
        const pr = toPrSummary(raw, key.org)
        const people = peopleOf(raw, rawThreads)
        const { threads, total } = toReviewThreads(rawThreads, { people, prUrl: pr.url })
        keepFacts(key, { iteration, files: changes.files }, signal)
        // A count already running read the old files; the next ask starts over.
        statsRuns.delete(factsKey(key))
        const review: PrReview = {
          key,
          pr,
          description: panelMarkdown(textOr(raw.description, ''), { maxBytes: MAX_DESCRIPTION_BYTES, resolve: () => pr.url, people }),
          rawDescription: textOr(raw.description, ''),
          myVote: pr.reviewers.find(reviewer => sameId(reviewer.id, me))?.vote ?? 0,
          files: changes.files.map(changedFile),
          moreFiles: changes.more,
          threads,
          threadCount: total,
          sourceCommit: iteration.source,
          loadedAt: deps.now()
        }
        return fitReview(changes.more ? { ...review, message: REVIEW_FILES_CAPPED } : review, ANSWER_BUDGET_BYTES)
      }),

    diff: input =>
      load(input, async current => {
        const read = await knownFacts(current)
        const found = await fileOf(current, read, input.path)
        if (!found) throw badRequest(FILE_NOT_IN_PR)
        return fileDiff(found.file, found.sides, diffOptions(input))
      }),

    stats: input => {
      const id = factsKey(input)
      const running = statsRuns.get(id)
      if (running) return running
      const run: Promise<PrStats> = load(input, countAll).finally(() => {
        if (statsRuns.get(id) === run) statsRuns.delete(id)
      })
      statsRuns.set(id, run)
      return run
    },

    context: input =>
      load(input, async current => {
        const [workItems, checks] = await Promise.all([
          part(() => readWorkItems(current), PR_WORK_ITEMS_FAILED, current.signal),
          part(() => readChecks(current, builds), PR_CHECKS_FAILED, current.signal)
        ])
        for (const oldest of builds.keys()) {
          if (builds.size <= MAX_KEPT_BUILDS) break
          builds.delete(oldest)
        }
        return { workItems, checks }
      }),

    commits: input => load(input, current => readCommits(current)),

    pullRequest: input => load(input, ({ http, key }) => prGone(getPullRequest(http, key.org, key))),

    fileFacts: input =>
      load(input, async current => {
        const read = await readFacts(current)
        const found = await fileOf(current, read, input.path)
        if (!found) return null
        const { file, sides } = found
        return { iterationId: read.iteration.id, file, lines: linesOf(sides), binary: isBinary(sides) }
      })
  }
}

function factsKey(key: ReviewKey): string {
  return JSON.stringify([key.org, key.projectId, key.repoId, key.prId])
}

function statKey(org: string, file: FileFacts): string {
  return JSON.stringify([org, file.kind, file.originalObjectId, file.objectId])
}

function isFocus(value: unknown): value is DiffFocus {
  if (typeof value !== 'object' || value === null) return false
  const { side, line } = value as Partial<DiffFocus>
  return (side === 'old' || side === 'new') && typeof line === 'number' && Number.isInteger(line) && line > 0
}

/** Only well-formed options pass; anything else falls back to the default diff. */
function diffOptions(input: DiffRequest): DiffOptions {
  const options: DiffOptions = {}
  if (typeof input.context === 'number' && Number.isFinite(input.context)) options.context = input.context
  if (isFocus(input.focus)) options.focus = { side: input.focus.side, line: input.focus.line }
  return options
}

function sideStat(sides: Sides): LineStat {
  if (sides.unchanged) return { added: 0, removed: 0 }
  if (sides.noBase || sides.old?.text === null || sides.new?.text === null || isBinary(sides)) return null
  return changeCounts(sides.old?.text ?? null, sides.new?.text ?? null)
}

function blobKey(org: string, objectId: string): string {
  return JSON.stringify([org, objectId])
}

async function prGone<T>(read: Promise<T>): Promise<T> {
  try {
    return await read
  } catch (error) {
    if (error instanceof AdoError && error.code === 'not_found') throw new AdoError('not_found', 404, REVIEW_PR_GONE)
    throw error
  }
}

const REVISION_CHARS = 12

/** Changes when a push changes the file, so a viewed tick resets only for files that changed. */
function changedFile({ path, originalPath, kind, objectId, originalObjectId }: FileFacts): ChangedFile {
  const short = (id: string | null) => (id ?? '').slice(0, REVISION_CHARS)
  return { path, originalPath, kind, revision: `${short(originalObjectId)}:${short(objectId)}:${kind}` }
}

function lineCount(blob: SideText | null): LineCount {
  if (blob === null) return null
  return blob.text === null ? 'unknown' : splitLines(blob.text).length
}

function linesOf(sides: Sides): FileDiff['lines'] {
  return { old: lineCount(sides.old), new: lineCount(sides.new) }
}

function isBinary(sides: Sides): boolean {
  return sides.old?.binary === true || sides.new?.binary === true
}

function fileDiff(file: FileFacts, sides: Sides, options: DiffOptions = {}): FileDiff {
  const lines = linesOf(sides)
  const note = file.kind === 'renamed' && file.originalPath !== null ? renamedFrom(file.originalPath) : undefined
  const answer = (text: string | null, ...messages: (string | undefined)[]): FileDiff => {
    const message = joinMessages(...messages)
    return message === undefined ? { path: file.path, text, lines } : { path: file.path, text, message, lines }
  }
  if (sides.unchanged) return answer(null, note ?? DIFF_NO_TEXT_CHANGES)
  if (sides.noBase) return answer(null, note, DIFF_NO_BASE)
  if (sides.old?.text === null || sides.new?.text === null) return answer(null, note, DIFF_TOO_LARGE)
  if (isBinary(sides)) return answer(null, note, DIFF_BINARY)
  const shown = diffText(sides.old?.text ?? null, sides.new?.text ?? null, options)
  return answer(shown.text, note, shown.message)
}
