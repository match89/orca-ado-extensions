import { LOG_FIRST_LINE, MAX_LOG_LINES, type LogChunk, type RunView } from '../../src/shared/pipelines'
import type { ReleaseSummary } from '../../src/shared/releases'
import { isReleaseId } from '../../src/shared/releases'
import type { AdoHttp } from '../ado/http'
import { decodeLogId, environmentOfPhase, releaseTaskLog, releaseView, type RawRelease } from '../ado/releases'
import { BAD_RELEASE, badRequest, RELEASES_LOAD_FAILED } from '../messages'
import { loadFailure } from '../org-status'
import { capChunk } from '../pipelines/run-views'

export interface ReleaseRef {
  org: string
  projectId: string
  releaseId: number
}

export interface ReleaseDetail {
  raw: RawRelease
  summary: ReleaseSummary
}

export interface ReleaseViews {
  view(input: ReleaseRef): Promise<RunView>
  log(input: ReleaseRef & { logId: number; first?: number }): Promise<LogChunk>
  /** The release, read again when the copy held is older than maxAgeMs. */
  detail(input: ReleaseRef, maxAgeMs?: number): Promise<ReleaseDetail>
}

const FRESH_MS = 5_000
const MAX_DETAILS = 6
const MAX_LOGS = 6

export function createReleaseViews(deps: { http: AdoHttp; read: (ref: ReleaseRef) => Promise<ReleaseDetail>; now: () => number }): ReleaseViews {
  const { http, now } = deps
  const details = new Map<string, { at: number; detail: Promise<ReleaseDetail> }>()
  // Whole logs of finished tasks, so paging back through one doesn't read it again.
  const logs = new Map<string, string[]>()

  const keyOf = (ref: ReleaseRef) => `${ref.org}:${ref.projectId}:${ref.releaseId}`

  function check(ref: ReleaseRef): void {
    if (!isReleaseId(ref.releaseId)) throw badRequest(BAD_RELEASE)
  }

  function detail(ref: ReleaseRef, maxAgeMs = FRESH_MS): Promise<ReleaseDetail> {
    check(ref)
    const key = keyOf(ref)
    const held = details.get(key)
    if (held && now() - held.at < maxAgeMs) return held.detail
    const read = deps.read(ref)
    details.delete(key)
    details.set(key, { at: now(), detail: read })
    while (details.size > MAX_DETAILS) details.delete(details.keys().next().value!)
    read.catch(() => {
      if (details.get(key)?.detail === read) details.delete(key)
    })
    return read
  }

  function remember(key: string, lines: string[]): void {
    logs.delete(key)
    logs.set(key, lines)
    while (logs.size > MAX_LOGS) logs.delete(logs.keys().next().value!)
  }

  return {
    detail,
    async view(ref) {
      const { raw, summary } = await detail(ref)
      return releaseView(ref.org, raw, summary, now())
    },
    async log({ logId, first, ...ref }) {
      check(ref)
      const at = decodeLogId(logId)
      if (!at || (first !== undefined && !(Number.isSafeInteger(first) && first >= LOG_FIRST_LINE))) throw badRequest(BAD_RELEASE)
      try {
        const { raw, summary } = await detail(ref, Infinity)
        let environmentId = environmentOfPhase(raw, at.phaseId)
        if (environmentId === null) environmentId = environmentOfPhase((await detail(ref, 0)).raw, at.phaseId)
        if (environmentId === null) throw badRequest(BAD_RELEASE)
        const target = { releaseId: ref.releaseId, environmentId, ...at }
        const key = `${keyOf(ref)}:${logId}`
        const tail = first === undefined
        let whole = logs.get(key)
        if (!whole && (tail || !summary.active)) {
          whole = await releaseTaskLog(http, ref.org, ref.projectId, target)
          if (!summary.active) remember(key, whole)
        }
        if (whole) {
          const from = tail ? Math.max(LOG_FIRST_LINE, whole.length - MAX_LOG_LINES + 1) : first
          return capChunk({ logId, first: from, lines: whole.slice(from - 1, from - 1 + MAX_LOG_LINES), total: whole.length }, tail)
        }
        const start = first ?? LOG_FIRST_LINE
        const lines = await releaseTaskLog(http, ref.org, ref.projectId, target, { first: start, last: start + MAX_LOG_LINES - 1 })
        return capChunk({ logId, first: start, lines, total: start + lines.length - 1 }, false)
      } catch (error) {
        throw loadFailure(error, RELEASES_LOAD_FAILED)
      }
    }
  }
}
