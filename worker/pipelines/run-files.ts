import type { ArtifactSummary, ImageChunk, SavedFile, TestsView } from '../../src/shared/tests'
import { artifactZip, buildLogsZip, containerFile, containerFiles, listArtifacts } from '../ado/artifacts'
import { getBuild } from '../ado/builds'
import { finishedStatus } from '../../src/shared/runs'
import type { AdoHttp } from '../ado/http'
import { attachmentContent, failedResults, MAX_FAILED_RESULTS, resultAttachments, testRunsOfBuild } from '../ado/tests'
import { DOWNLOAD } from '../messages'
import type { Downloads } from '../sys/downloads'
import type { SourceFile, TestCollector, TestSource } from './run-tests'

export interface RunRef {
  org: string
  projectId: string
  buildId: number
}

export interface RunFiles {
  tests(input: RunRef & { refresh?: boolean }): Promise<TestsView>
  screenshot(input: RunRef & { key: string; offset?: number }): Promise<ImageChunk>
  /** A screenshot whole, once tests() has read the run's tests. */
  screenshotBytes(input: RunRef & { key: string }): Promise<{ name: string; mime: string; data: Buffer }>
  artifacts(input: RunRef): Promise<ArtifactSummary[]>
  download(input: RunRef & { artifact?: string; label?: string }): Promise<SavedFile>
}

export function createRunFiles(deps: { http: AdoHttp; collector: TestCollector; downloads: Downloads }): RunFiles {
  const { http, collector, downloads } = deps

  function sourceOf({ org, projectId, buildId }: RunRef): TestSource {
    return {
      key: `${org}:build:${buildId}`,
      org,
      finished: async () => finishedStatus((await getBuild(http, org, projectId, buildId)).status),
      reopen: locator =>
        locator.kind === 'attachment'
          ? attachmentContent(http, org, projectId, locator.runId, locator.resultId, locator.id)
          : containerFile(http, org, projectId, locator.containerId, locator.path),
      async results() {
        const runs = await testRunsOfBuild(http, org, projectId, buildId)
        const failed = []
        let more = false
        for (const run of runs.filter(item => item.failed > 0)) {
          const room = MAX_FAILED_RESULTS - failed.length
          if (room <= 0) {
            more = true
            break
          }
          const results = await failedResults(http, org, projectId, run.id, room)
          failed.push(...results)
          if (run.failed > results.length) more = true
        }
        return { runs, failed, more }
      },
      attachments: (runId, resultId) => resultAttachments(http, org, projectId, runId, resultId),
      attachment: (runId, resultId, id) => attachmentContent(http, org, projectId, runId, resultId, id),
      async files() {
        const files: SourceFile[] = []
        for (const artifact of await listArtifacts(http, org, projectId, buildId)) {
          if (artifact.container) {
            const container = artifact.container
            for (const item of await containerFiles(http, org, projectId, container)) {
              files.push({
                name: item.path,
                size: item.size,
                open: () => containerFile(http, org, projectId, container.id, item.path),
                locator: { kind: 'container', containerId: container.id, path: item.path }
              })
            }
          } else if (artifact.downloadUrl) {
            files.push({ name: `${artifact.name}.zip`, size: artifact.size, open: () => artifactZip(http, org, artifact) })
          }
        }
        return files
      }
    }
  }

  return {
    tests: input => collector.tests(sourceOf(input), input.refresh === true),
    screenshot: input => collector.image(sourceOf(input).key, input.key, input.offset ?? 0),
    screenshotBytes: input => collector.bytes(sourceOf(input).key, input.key),
    async artifacts({ org, projectId, buildId }) {
      return (await listArtifacts(http, org, projectId, buildId)).map(({ name, kind, size, canDownload }) => ({ name, kind, size, canDownload }))
    },
    async download({ org, projectId, buildId, artifact, label }) {
      const prefix = label?.trim() || `Run ${buildId}`
      if (artifact === undefined) return downloads.save(`${prefix} logs.zip`, await buildLogsZip(http, org, projectId, buildId))
      const found = (await listArtifacts(http, org, projectId, buildId)).find(item => item.name === artifact)
      if (!found?.downloadUrl) throw new Error(DOWNLOAD.noArtifact)
      return downloads.save(`${prefix} ${found.name}.zip`, await artifactZip(http, org, found))
    }
  }
}
