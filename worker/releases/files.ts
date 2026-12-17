import type { ArtifactSummary, ImageChunk, SavedFile, TestsView } from '../../src/shared/tests'
import type { AdoHttp } from '../ado/http'
import { releaseLogsZip, stagePrefix } from '../ado/releases'
import { attachmentContent, failedResults, MAX_FAILED_RESULTS, resultAttachments, testRunsOfRelease } from '../ado/tests'
import { DOWNLOAD, RELEASE_NO_STAGE, RELEASE_STAGE_NO_LOGS } from '../messages'
import { readCapped, ZIP_SCAN_BYTES, type TestCollector, type TestSource } from '../pipelines/run-tests'
import type { Downloads } from '../sys/downloads'
import { isDirectory, zipEntries, zipSubset } from '../sys/zip'
import type { ReleaseRef, ReleaseViews } from './views'

export interface ReleaseFiles {
  tests(input: ReleaseRef & { refresh?: boolean }): Promise<TestsView>
  screenshot(input: ReleaseRef & { key: string; offset?: number }): Promise<ImageChunk>
  /** A screenshot whole, once tests() has read the release's tests. */
  screenshotBytes(input: ReleaseRef & { key: string }): Promise<{ name: string; mime: string; data: Buffer }>
  artifacts(input: ReleaseRef): Promise<ArtifactSummary[]>
  /** artifact is a stage id; without one, every stage's logs. */
  download(input: ReleaseRef & { artifact?: string; label?: string }): Promise<SavedFile>
}

// Test runs can be published a little before a stage reports it started and after it reports it finished.
const SPAN_SLACK_MS = 60 * 60_000
const LOGS_ZIP = 'Release logs.zip'

export function createReleaseFiles(deps: { http: AdoHttp; views: ReleaseViews; collector: TestCollector; downloads: Downloads; now: () => number }): ReleaseFiles {
  const { http, views, collector, downloads, now } = deps

  async function logsZip(ref: ReleaseRef): Promise<Buffer> {
    const body = await readCapped(await releaseLogsZip(http, ref.org, ref.projectId, ref.releaseId), ZIP_SCAN_BYTES)
    if (!body) throw new Error(DOWNLOAD.logsTooLarge)
    return body
  }

  function sourceOf(ref: ReleaseRef): TestSource {
    return {
      key: `${ref.org}:release:${ref.releaseId}`,
      org: ref.org,
      finished: async () => !(await views.detail(ref)).summary.active,
      reopen: locator =>
        locator.kind === 'attachment'
          ? attachmentContent(http, ref.org, ref.projectId, locator.runId, locator.resultId, locator.id)
          : Promise.reject(new Error(DOWNLOAD.noScreenshot)),
      async results() {
        const { raw, summary } = await views.detail(ref)
        const stageName = new Map((raw.environments ?? []).map(env => [env.id, typeof env.name === 'string' ? env.name : '']))
        const span = { from: summary.createdAt - SPAN_SLACK_MS, to: Math.min(now(), summary.changedAt + SPAN_SLACK_MS) }
        const runs = (await testRunsOfRelease(http, ref.org, ref.projectId, ref.releaseId, span)).map(({ environmentId, ...run }) => {
          const stage = environmentId === null ? '' : (stageName.get(environmentId) ?? '')
          return stage ? { ...run, stage } : run
        })
        const failed = []
        let more = false
        for (const run of runs.filter(item => item.failed > 0)) {
          const room = MAX_FAILED_RESULTS - failed.length
          if (room <= 0) {
            more = true
            break
          }
          const results = await failedResults(http, ref.org, ref.projectId, run.id, room)
          failed.push(...results)
          if (run.failed > results.length) more = true
        }
        return { runs, failed, more }
      },
      attachments: (runId, resultId) => resultAttachments(http, ref.org, ref.projectId, runId, resultId),
      attachment: (runId, resultId, id) => attachmentContent(http, ref.org, ref.projectId, runId, resultId, id),
      // Screenshot uploads in a release land in its logs, so the logs zip is where they're found.
      async files() {
        return [{ name: LOGS_ZIP, size: null, open: () => releaseLogsZip(http, ref.org, ref.projectId, ref.releaseId) }]
      }
    }
  }

  return {
    tests: input => collector.tests(sourceOf(input), input.refresh === true),
    screenshot: input => collector.image(sourceOf(input).key, input.key, input.offset ?? 0),
    screenshotBytes: input => collector.bytes(sourceOf(input).key, input.key),
    async artifacts(ref) {
      const { raw } = await views.detail(ref, 0)
      return (raw.environments ?? [])
        .filter(env => typeof env.id === 'number' && stagePrefix(raw, env.id) !== null)
        .sort((a, b) => Number(a.rank) - Number(b.rank))
        .map(env => ({
          name: `${typeof env.name === 'string' ? env.name : `Stage ${String(env.id)}`} logs`,
          id: String(env.id),
          kind: 'stageLogs' as const,
          size: null,
          canDownload: (env.deploySteps ?? []).length > 0
        }))
    },
    async download({ artifact, label, ...ref }) {
      const prefix = label?.trim() || `Release ${ref.releaseId}`
      if (artifact === undefined) return downloads.save(`${prefix} logs.zip`, await releaseLogsZip(http, ref.org, ref.projectId, ref.releaseId))
      const { raw } = await views.detail(ref, Infinity)
      const env = (raw.environments ?? []).find(item => String(item.id) === artifact)
      const folder = typeof env?.id === 'number' ? stagePrefix(raw, env.id) : null
      if (!env || !folder) throw new Error(RELEASE_NO_STAGE)
      const zip = await logsZip(ref)
      const entries = zipEntries(zip).filter(entry => !isDirectory(entry) && entry.name.startsWith(folder))
      if (entries.length === 0) throw new Error(RELEASE_STAGE_NO_LOGS)
      const name = typeof env.name === 'string' ? env.name : artifact
      return downloads.save(`${prefix} ${name} logs.zip`, zipSubset(zip, entries))
    }
  }
}
