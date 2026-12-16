import type { FailedTest, ImageChunk, ScreenshotRef, TestRunSummary, TestsView } from '../../src/shared/tests'
import { IMAGE_CHUNK_BYTES } from '../../src/shared/tests'
import type { RawFailedResult, TestAttachment } from '../ado/tests'
import { DOWNLOAD, TEST_NOTES } from '../messages'
import { isDirectory, zipEntries, zipRead, type ZipEntry } from '../sys/zip'
import { imageMime, isImageName, looksLikeTestOutput, matchScreenshots } from './screenshot-match'

export const ZIP_SCAN_BYTES = 100 * 1024 * 1024
const MAX_KEPT_BYTES = 80 * 1024 * 1024
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_ATTACHMENT_LOOKUPS = 100
const MAX_OTHER = 60
const MAX_ZIP_DEPTH = 3
const LOOKUP_CONCURRENCY = 4
const MAX_COLLECTIONS = 4

/** Where a run's or a release stage's tests and files come from. */
export interface TestSource {
  key: string
  results(): Promise<{ runs: TestRunSummary[]; failed: RawFailedResult[]; more: boolean }>
  attachments(runId: number, resultId: number | null): Promise<TestAttachment[]>
  attachment(runId: number, resultId: number | null, id: number): Promise<Response>
  /** Images and zips in the run's artifacts or logs, read only when some failed test has no screenshot yet. */
  files(): Promise<SourceFile[]>
}

export interface SourceFile {
  name: string
  size: number | null
  open(): Promise<Response>
}

interface Image {
  name: string
  mime: string
  data: Buffer | null
  load: (() => Promise<Response>) | null
}

interface Collection {
  view: TestsView
  images: Map<string, Image>
}

export interface TestCollector {
  tests(source: TestSource, refresh: boolean): Promise<TestsView>
  image(sourceKey: string, key: string, offset: number): Promise<ImageChunk>
  /** A whole screenshot of a collection read before, for copying it into an agent's context. */
  bytes(sourceKey: string, key: string): Promise<{ name: string; mime: string; data: Buffer }>
}

export function createTestCollector(log: (message: string) => void): TestCollector {
  const collections = new Map<string, Promise<Collection>>()

  function remember(key: string, collection: Promise<Collection>): void {
    collections.delete(key)
    collections.set(key, collection)
    while (collections.size > MAX_COLLECTIONS) collections.delete(collections.keys().next().value!)
    collection.catch(() => {
      if (collections.get(key) === collection) collections.delete(key)
    })
  }

  return {
    async tests(source, refresh) {
      let collection = refresh ? undefined : collections.get(source.key)
      if (!collection) {
        // Shared by every caller, so one caller going away doesn't cancel it.
        collection = collect(source, log)
        remember(source.key, collection)
      }
      return (await collection).view
    },

    async image(sourceKey, key, offset) {
      const { mime, data } = await bytes(sourceKey, key)
      const end = Math.min(data.length, offset + IMAGE_CHUNK_BYTES)
      return { mime, data: data.subarray(offset, end).toString('base64'), total: data.length, next: end < data.length ? end : null }
    },

    bytes
  }

  async function bytes(sourceKey: string, key: string): Promise<{ name: string; mime: string; data: Buffer }> {
    const image = (await collections.get(sourceKey)?.catch(() => null))?.images.get(key)
    if (!image) throw new Error(DOWNLOAD.noScreenshot)
    if (!image.data && image.load) {
      const read = await readCapped(await image.load(), MAX_IMAGE_BYTES)
      if (!read) throw new Error(DOWNLOAD.tooLarge)
      image.data = read
    }
    if (!image.data) throw new Error(DOWNLOAD.noScreenshot)
    return { name: image.name, mime: image.mime, data: image.data }
  }
}

async function collect(source: TestSource, log: (message: string) => void): Promise<Collection> {
  const { runs, failed, more } = await source.results()
  const images = new Map<string, Image>()
  const notes: string[] = []
  const tests: FailedTest[] = failed.map(result => ({ ...result, screenshots: [] }))
  let kept = 0
  const add = (image: Image, size: number | null): ScreenshotRef => {
    const key = `s${images.size + 1}`
    images.set(key, image)
    return { key, name: image.name, size }
  }
  const pool: { path: string; ref: () => ScreenshotRef }[] = []

  const scanZip = (label: string, zip: Buffer, depth: number): void => {
    let entries
    try {
      entries = zipEntries(zip)
    } catch {
      notes.push(TEST_NOTES.unreadable(label))
      return
    }
    for (const entry of entries) {
      if (isDirectory(entry)) continue
      if (isImageName(entry.name) && entry.size <= MAX_IMAGE_BYTES) {
        // Read out of the zip only when a test or the "other" list keeps the image.
        const name = entry.name.split('/').at(-1)!
        pool.push({
          path: `${label}/${entry.name}`,
          ref: () => {
            kept += entry.size
            return add({ name, mime: imageMime(name), data: kept <= MAX_KEPT_BYTES ? readEntry(zip, entry) : null, load: null }, entry.size)
          }
        })
      } else if (/\.zip$/i.test(entry.name) && depth < MAX_ZIP_DEPTH && entry.size <= ZIP_SCAN_BYTES) {
        try {
          scanZip(`${label}/${entry.name}`, zipRead(zip, entry), depth + 1)
        } catch {
          notes.push(TEST_NOTES.unreadable(`${label}/${entry.name}`))
        }
      }
    }
  }

  const scanFile = async (file: SourceFile): Promise<void> => {
    if (isImageName(file.name)) {
      const name = file.name.split('/').at(-1)!
      pool.push({ path: file.name, ref: () => add({ name, mime: imageMime(name), data: null, load: () => file.open() }, file.size) })
      return
    }
    if (!/\.zip$/i.test(file.name)) return
    if (file.size !== null && file.size > ZIP_SCAN_BYTES) {
      notes.push(TEST_NOTES.tooLarge(file.name, ZIP_SCAN_BYTES / 1024 / 1024))
      return
    }
    try {
      const zip = await readCapped(await file.open(), ZIP_SCAN_BYTES)
      if (!zip) notes.push(TEST_NOTES.tooLarge(file.name, ZIP_SCAN_BYTES / 1024 / 1024))
      else scanZip(file.name, zip, 0)
    } catch (error) {
      log(`tests: reading ${file.name} failed: ${String(error)}`)
      notes.push(TEST_NOTES.unreadable(file.name))
    }
  }

  const attachmentFile = (runId: number, resultId: number | null, item: TestAttachment): SourceFile => ({
    name: item.fileName,
    size: item.size,
    open: () => source.attachment(runId, resultId, item.id)
  })

  // 1. Images attached to each failed result belong to that result.
  await eachLimited(tests.slice(0, MAX_ATTACHMENT_LOOKUPS), async test => {
    const items = await source.attachments(test.runId, test.resultId).catch(() => [] as TestAttachment[])
    for (const item of items) {
      if (isImageName(item.fileName)) {
        const file = attachmentFile(test.runId, test.resultId, item)
        test.screenshots.push(add({ name: item.fileName, mime: imageMime(item.fileName), data: null, load: () => file.open() }, item.size))
      } else if (/\.zip$/i.test(item.fileName)) await scanFile(attachmentFile(test.runId, test.resultId, item))
    }
  })

  // 2. Run attachments, then the run's own files, only while some failed test still lacks a screenshot.
  const lacking = () => tests.some(test => test.screenshots.length === 0) && pool.length === 0
  if (tests.length > 0) {
    for (const run of runs.filter(run => run.failed > 0 || failed.some(result => result.runId === run.id))) {
      const items = await source.attachments(run.id, null).catch(() => [] as TestAttachment[])
      for (const item of items) await scanFile(attachmentFile(run.id, null, item))
    }
    if (lacking()) {
      const files = await source.files().catch(error => {
        log(`tests: listing files failed: ${String(error)}`)
        return []
      })
      for (const file of files) await scanFile(file)
    }
  }

  // 3. Match the found images to tests by name.
  const owners = matchScreenshots(
    pool.map(item => item.path),
    tests
  )
  const otherScreenshots: ScreenshotRef[] = []
  pool.forEach((item, index) => {
    const name = item.path.split('/').at(-1)!
    const needing = owners[index]!.map(owner => tests[owner]!).filter(test => !test.screenshots.some(shot => shot.name === name))
    if (needing.length > 0) {
      const ref = item.ref()
      for (const test of needing) test.screenshots.push(ref)
    } else if (owners[index]!.length === 0 && otherScreenshots.length < MAX_OTHER && looksLikeTestOutput(item.path)) otherScreenshots.push(item.ref())
  })
  if (more) notes.push(TEST_NOTES.moreResults(tests.length))
  return { view: { runs, failed: tests, more, otherScreenshots, notes }, images }
}

function readEntry(zip: Buffer, entry: ZipEntry): Buffer | null {
  try {
    return zipRead(zip, entry)
  } catch {
    return null
  }
}

async function eachLimited<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const lane = async () => {
    while (next < items.length) await work(items[next++]!)
  }
  await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, items.length) }, lane))
}

/** The whole body, or null when it's larger than max. */
export async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel()
    return null
  }
  if (!res.body) return Buffer.alloc(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}
