import type { TestRunSummary } from '../../src/shared/tests'
import { MALFORMED } from '../messages'
import { cutText } from './cut-text'
import type { AdoHttp } from './http'
import { rawOf } from './http'
import { orgWebUrl } from './org'
import { expectId, expectList, shaped } from './shape'

export const MAX_FAILED_RESULTS = 200
const MESSAGE_CHARS = 8 * 1024
const STACK_CHARS = 16 * 1024

export interface RawFailedResult {
  runId: number
  resultId: number
  title: string
  automatedName: string
  errorMessage: string
  stackTrace: string
  durationMs: number | null
}

export interface TestAttachment {
  id: number
  fileName: string
  size: number | null
}

export interface RawRun {
  id: unknown
  name?: unknown
  totalTests?: unknown
  passedTests?: unknown
  unanalyzedTests?: unknown
  runStatistics?: { outcome?: unknown; count?: unknown }[]
}

export async function testRunsOfBuild(http: AdoHttp, org: string, projectId: string, buildId: number, signal?: AbortSignal): Promise<TestRunSummary[]> {
  const { data } = await http.json<{ value: RawRun[] }>({
    org,
    project: projectId,
    path: '/_apis/test/runs',
    query: { buildUri: `vstfs:///Build/Build/${buildId}`, includeRunDetails: true, $top: 100 },
    signal
  })
  return shaped(() => expectList<RawRun>(data.value).map(run => testRunOf(org, projectId, run)), MALFORMED.tests)
}

const QUERY_WINDOW_MS = 7 * 24 * 60 * 60_000
const MAX_QUERY_WINDOWS = 6

/**
 * A release's test runs. The Runs Query API filters by release but only inside a window of at most 7 days, so the
 * release's lifetime is read window by window, newest last, up to 6 weeks.
 */
export async function testRunsOfRelease(
  http: AdoHttp,
  org: string,
  projectId: string,
  releaseId: number,
  span: { from: number; to: number },
  signal?: AbortSignal
): Promise<(TestRunSummary & { environmentId: number | null })[]> {
  const found = new Map<number, TestRunSummary & { environmentId: number | null }>()
  let from = span.from
  for (let windows = 0; from < span.to && windows < MAX_QUERY_WINDOWS; windows += 1) {
    const to = Math.min(span.to, from + QUERY_WINDOW_MS)
    const { data } = await http.json<{ value: (RawRun & { release?: { environmentId?: unknown } })[] }>({
      org,
      project: projectId,
      path: '/_apis/test/runs',
      query: { minLastUpdatedDate: new Date(from).toISOString(), maxLastUpdatedDate: new Date(to).toISOString(), releaseIds: String(releaseId), $top: 100 },
      signal
    })
    shaped(() => {
      for (const run of expectList<RawRun & { release?: { environmentId?: unknown } }>(data.value)) {
        const environmentId = run.release?.environmentId
        const summary = testRunOf(org, projectId, run)
        found.set(summary.id, { ...summary, environmentId: typeof environmentId === 'number' ? environmentId : null })
      }
    }, MALFORMED.tests)
    from = to
  }
  return [...found.values()].sort((a, b) => a.id - b.id)
}

export function testRunOf(org: string, projectId: string, run: RawRun): TestRunSummary {
  const id = expectId(run.id)
  const total = count(run.totalTests)
  const failed = (run.runStatistics ?? []).filter(stat => stat.outcome === 'Failed').reduce((sum, stat) => sum + count(stat.count), 0)
  return {
    id,
    name: typeof run.name === 'string' ? run.name : `Test run ${id}`,
    total,
    passed: count(run.passedTests),
    failed: failed || count(run.unanalyzedTests),
    url: `${orgWebUrl(org)}/${encodeURIComponent(projectId)}/_testManagement/runs?runId=${id}&_a=runCharts`
  }
}

interface RawResult {
  id: unknown
  testCaseTitle?: unknown
  automatedTestName?: unknown
  errorMessage?: unknown
  stackTrace?: unknown
  durationInMs?: unknown
}

export async function failedResults(http: AdoHttp, org: string, projectId: string, runId: number, top: number, signal?: AbortSignal): Promise<RawFailedResult[]> {
  const { data } = await http.json<{ value: RawResult[] }>({
    org,
    project: projectId,
    path: `/_apis/test/Runs/${runId}/results`,
    query: { outcomes: 'Failed', $top: top },
    signal
  })
  return shaped(
    () =>
      expectList<RawResult>(data.value).map(result => ({
        runId,
        resultId: expectId(result.id),
        title: text(result.testCaseTitle) || text(result.automatedTestName) || `Test ${String(result.id)}`,
        automatedName: text(result.automatedTestName),
        errorMessage: cutText(text(result.errorMessage), MESSAGE_CHARS),
        stackTrace: cutText(text(result.stackTrace), STACK_CHARS),
        durationMs: typeof result.durationInMs === 'number' && Number.isFinite(result.durationInMs) ? Math.round(result.durationInMs) : null
      })),
    MALFORMED.tests
  )
}

interface RawAttachment {
  id: unknown
  fileName?: unknown
  size?: unknown
}

export async function resultAttachments(
  http: AdoHttp,
  org: string,
  projectId: string,
  runId: number,
  resultId: number | null,
  signal?: AbortSignal
): Promise<TestAttachment[]> {
  const { data } = await http.json<{ value: RawAttachment[] }>({
    org,
    project: projectId,
    path: resultId === null ? `/_apis/test/Runs/${runId}/attachments` : `/_apis/test/Runs/${runId}/Results/${resultId}/attachments`,
    apiVersion: '7.1-preview.1',
    signal
  })
  return shaped(
    () =>
      expectList<RawAttachment>(data.value).map(item => ({
        id: expectId(item.id),
        fileName: text(item.fileName) || `attachment-${String(item.id)}`,
        size: typeof item.size === 'number' ? item.size : null
      })),
    MALFORMED.tests
  )
}

export async function attachmentContent(
  http: AdoHttp,
  org: string,
  projectId: string,
  runId: number,
  resultId: number | null,
  attachmentId: number,
  signal?: AbortSignal
): Promise<Response> {
  const base = resultId === null ? `/_apis/test/Runs/${runId}/attachments` : `/_apis/test/Runs/${runId}/Results/${resultId}/attachments`
  return rawOf(http)({ org, project: projectId, path: `${base}/${attachmentId}`, apiVersion: '7.1-preview.1', signal })
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}
