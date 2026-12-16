import { assert, test } from 'orca/testing'
import type { RawFailedResult } from '../ado/tests'
import { zipWrite } from '../sys/zip'
import { createTestCollector, type SourceFile, type TestSource } from './run-tests'

const FAILED: RawFailedResult = {
  runId: 1,
  resultId: 10,
  title: 'Login shows an error for a wrong password',
  automatedName: '',
  errorMessage: 'expected error',
  stackTrace: '',
  durationMs: 1200
}
const RUN = { id: 1, name: 'UI tests', total: 3, passed: 2, failed: 1, url: 'https://dev.azure.com/contoso/p/_testManagement/runs?runId=1' }

function source(parts: { attachments?: Record<string, { id: number; fileName: string; size: number }[]>; files?: SourceFile[] }) {
  const calls: string[] = []
  const src: TestSource = {
    key: 'contoso:build:7',
    results: async () => ({ runs: [RUN], failed: [FAILED], more: false }),
    attachments: async (runId, resultId) => {
      calls.push(`attachments ${runId}/${resultId}`)
      return parts.attachments?.[`${runId}/${resultId}`] ?? []
    },
    attachment: async (_runId, _resultId, id) => new Response(`image ${id}`),
    files: async () => {
      calls.push('files')
      return parts.files ?? []
    }
  }
  return { src, calls }
}

test('tests: an image attached to a failed result is its screenshot, and the files are left alone', async () => {
  const { src, calls } = source({ attachments: { '1/10': [{ id: 5, fileName: 'failure.png', size: 7 }] } })
  const collector = createTestCollector(() => {})
  const view = await collector.tests(src, false)
  assert.deepEqual(view.failed[0]!.screenshots.map(shot => shot.name), ['failure.png'])
  assert.equal(calls.includes('files'), false)
  const chunk = await collector.image(src.key, view.failed[0]!.screenshots[0]!.key, 0)
  assert.equal(Buffer.from(chunk.data, 'base64').toString(), 'image 5')
  assert.equal(chunk.next, null)
})

test('tests: screenshots inside a nested zip in the artifacts match by test name', async () => {
  const inner = zipWrite([
    { name: 'cypress/screenshots/login.cy.ts/Login -- shows an error for a wrong password (failed).png', data: Buffer.from('shot') },
    { name: 'cypress/screenshots/other.cy.ts/Dashboard -- loads (failed).png', data: Buffer.from('other') }
  ])
  const outer = zipWrite([
    { name: 'drop/screenshots.zip', data: inner },
    { name: 'drop/web/assets/logo.png', data: Buffer.from('logo') }
  ])
  const { src } = source({ files: [{ name: 'drop.zip', size: outer.length, open: async () => new Response(new Uint8Array(outer)) }] })
  const view = await createTestCollector(() => {}).tests(src, false)
  assert.deepEqual(view.failed[0]!.screenshots.map(shot => shot.name), ['Login -- shows an error for a wrong password (failed).png'])
  assert.deepEqual(view.otherScreenshots.map(shot => shot.name), ['Dashboard -- loads (failed).png'])
})

test('tests: a zip over the size limit is skipped with a note', async () => {
  const { src } = source({ files: [{ name: 'huge.zip', size: 500 * 1024 * 1024, open: async () => assert.fail('should not download') }] })
  const view = await createTestCollector(() => {}).tests(src, false)
  assert.equal(view.notes.length, 1)
  assert.match(view.notes[0]!, /huge\.zip/)
})
