import { testKey } from '../../src/shared/actions'
import type { RunView } from '../../src/shared/pipelines'
import type { ReleaseSummary } from '../../src/shared/releases'
import type { FailedTest, TestsView } from '../../src/shared/tests'
import { fenceFor } from '../ado/html-blocks'
import type { PrimaryArtifact } from '../ado/releases'
import { mapLimit } from '../ado/limit'

export const MAX_CONTEXT_SCREENSHOTS = 25
export const MAX_CONTEXT_SCREENSHOT_BYTES = 50 * 1024 * 1024
const MAX_DETAIL_CHARS = 8_000
const MAX_NAME_CHARS = 100
const READS_AT_ONCE = 4
export const SCREENSHOTS_FOLDER = 'screenshots'

export interface Screenshots {
  /** `screenshots/<file>` to the image's bytes. */
  files: Record<string, Buffer>
  /** Each test's screenshot files, by testKey. */
  byTest: Map<string, string[]>
  /** Screenshots left out, with why. */
  skipped: string[]
}

/**
 * Copies the tests' screenshots, in test order, until the count or the byte cap runs out.
 * Files are numbered so two images of the same name never collide.
 */
export async function collectScreenshots(
  tests: readonly FailedTest[],
  read: (key: string) => Promise<{ name: string; data: Buffer }>,
  caps = { count: MAX_CONTEXT_SCREENSHOTS, bytes: MAX_CONTEXT_SCREENSHOT_BYTES }
): Promise<Screenshots> {
  const wanted = tests.flatMap(test => test.screenshots.map(shot => ({ test, shot })))
  const files: Record<string, Buffer> = {}
  const byTest = new Map<string, string[]>()
  const skipped: string[] = wanted.slice(caps.count).map(({ shot }) => `${shot.name}: more than ${caps.count} screenshots`)
  const loaded = await mapLimit(wanted.slice(0, caps.count), READS_AT_ONCE, async ({ test, shot }) => {
    try {
      return { test, shot, image: await read(shot.key) }
    } catch (error) {
      return { test, shot, error: error instanceof Error ? error.message : String(error) }
    }
  })
  let used = 0
  let index = 0
  for (const each of loaded) {
    if (!('image' in each) || !each.image) {
      skipped.push(`${each.shot.name}: ${'error' in each ? each.error : "couldn't be read"}`)
      continue
    }
    if (used + each.image.data.length > caps.bytes) {
      skipped.push(`${each.shot.name}: over ${Math.round(caps.bytes / (1024 * 1024))} MB of screenshots`)
      continue
    }
    used += each.image.data.length
    index += 1
    const file = screenshotFile(index, each.shot.name || each.image.name)
    files[`${SCREENSHOTS_FOLDER}/${file}`] = each.image.data
    const key = testKey(each.test)
    byTest.set(key, [...(byTest.get(key) ?? []), file])
  }
  return { files, byTest, skipped }
}

/** A safe, numbered file name that keeps the image's extension. */
export function screenshotFile(index: number, name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? ''
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 ? base.slice(dot).toLowerCase().replace(/[^a-z0-9.]/g, '') : '.png'
  const stem = (dot > 0 ? base.slice(0, dot) : base).replace(/[^A-Za-z0-9._ -]+/g, '-').replace(/^[-. ]+/, '').slice(0, MAX_NAME_CHARS - ext.length).trimEnd()
  return `${String(index).padStart(2, '0')}-${stem || 'screenshot'}${ext}`
}

export interface TestsMarkdownInput {
  /** What the tests failed in, like "CI 20261215.1" or "Deploy Release-12". */
  title: string
  view: TestsView
  tests: readonly FailedTest[]
  shots: Screenshots | null
}

export function testsMarkdown({ title, view, tests, shots }: TestsMarkdownInput): string {
  const heading = `# Failed tests in ${title}`
  if (tests.length === 0) return `${heading}\n\nNo failed tests.`
  const count = `${tests.length} failed test${tests.length === 1 ? '' : 's'}${view.more && tests.length === view.failed.length ? '; more failed than were read' : ''}.`
  const parts = [heading, count]
  for (const test of tests) {
    const run = view.runs.find(each => each.id === test.runId)
    const facts = [
      test.automatedName && test.automatedName !== test.title ? `- Automated name: ${test.automatedName}` : null,
      run ? `- Test run: ${run.name}${run.stage ? ` (stage ${run.stage})` : ''}, ${run.failed} of ${run.total} failed` : `- Test run: ${test.runId}`,
      test.durationMs !== null ? `- Duration: ${Math.round(test.durationMs / 100) / 10}s` : null,
      shotsLine(test, shots)
    ].filter(Boolean)
    const section = [`## ${test.title}`, facts.join('\n')]
    if (test.errorMessage) section.push(`### Error\n\n${fenced(test.errorMessage)}`)
    if (test.stackTrace) section.push(`### Stack trace\n\n${fenced(test.stackTrace)}`)
    parts.push(section.join('\n\n'))
  }
  if (shots && shots.skipped.length > 0) parts.push(`## Screenshots not included\n\n${shots.skipped.map(line => `- ${line}`).join('\n')}`)
  return parts.join('\n\n')
}

function shotsLine(test: FailedTest, shots: Screenshots | null): string | null {
  if (!shots) return null
  const files = shots.byTest.get(testKey(test)) ?? []
  if (files.length > 0) return `- Screenshots: ${files.map(file => `${SCREENSHOTS_FOLDER}/${file}`).join(', ')}`
  return test.screenshots.length > 0 ? '- Screenshots: not included, see below' : '- Screenshots: none found'
}

function fenced(text: string): string {
  const cut = text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}\n…` : text
  const fence = fenceFor(cut, 3)
  return `${fence}text\n${cut.trimEnd()}\n${fence}`
}

export function releaseTitle(summary: ReleaseSummary): string {
  return `${summary.definition.name} ${summary.name}`
}

export function releaseMarkdown(summary: ReleaseSummary, artifact: PrimaryArtifact | null, view: RunView): string {
  const at = (ms: number) => new Date(ms).toISOString()
  const stages = view.stages.map(stage => `  - ${stage.name}: ${stage.state}`)
  const facts = [
    `- Definition: ${summary.definition.name} (id ${summary.definition.id})`,
    `- Release: ${summary.name} (id ${summary.releaseId})`,
    `- State: ${summary.state}`,
    stages.length > 0 ? `- Stages:\n${stages.join('\n')}` : null,
    artifact ? `- Primary artifact: ${artifact.pipeline} ${artifact.version}${artifact.buildId !== null ? ` (build ${artifact.buildId})` : ''}` : '- Primary artifact: none from a build',
    artifact?.branch ? `- Branch: ${artifact.branch}` : null,
    artifact?.repository ? `- Repository: ${artifact.repository.projectName}/${artifact.repository.name}` : null,
    `- Created by: ${summary.createdBy.name}`,
    `- Created: ${at(summary.createdAt)}`,
    `- Link: ${summary.url}`
  ].filter(Boolean)
  return [`# Release ${releaseTitle(summary)}`, facts.join('\n')].join('\n\n')
}
