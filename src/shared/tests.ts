// Failed tests, screenshots and downloadable files of a pipeline run or a release stage.

export interface ScreenshotRef {
  /** Opaque to the frame; passed back to fetch the image. */
  key: string
  name: string
  size: number | null
}

export interface FailedTest {
  runId: number
  resultId: number
  title: string
  automatedName: string
  errorMessage: string
  stackTrace: string
  durationMs: number | null
  screenshots: ScreenshotRef[]
}

export interface TestRunSummary {
  id: number
  name: string
  total: number
  passed: number
  failed: number
  url: string
  /** The release stage the tests ran in. */
  stage?: string
}

export interface TestsView {
  runs: TestRunSummary[]
  failed: FailedTest[]
  /** More failed tests exist than were read. */
  more: boolean
  /** Images found in the run's files that no failed test name matched. */
  otherScreenshots: ScreenshotRef[]
  /** Short lines about where screenshots couldn't be read, such as an artifact too large to scan. */
  notes: string[]
  /** When the copy shown was read from Azure DevOps, if it came from the disk cache. */
  savedAt?: number
}

export interface ImageChunk {
  mime: string
  /** Base64. */
  data: string
  total: number
  /** The next offset to ask for, when the image didn't fit one answer. */
  next: number | null
}

export interface ArtifactSummary {
  name: string
  /** What download asks for, when it isn't the name. */
  id?: string
  kind: 'container' | 'pipeline' | 'stageLogs' | 'other'
  size: number | null
  canDownload: boolean
}

export interface SavedFile {
  saved: true
  path: string
  name: string
  size: number
}

export const IMAGE_CHUNK_BYTES = 600 * 1024
