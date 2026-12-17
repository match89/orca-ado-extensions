import { createHash } from 'node:crypto'
import * as path from 'node:path'

export const CACHE_LIMIT_BYTES = 1000 * 1024 * 1024
const TRIM_TO = 0.9
const TRIM_DELAY_MS = 30_000
const VERSION = 'v1'

export type DiskCacheFs = Pick<typeof import('node:fs/promises'), 'mkdir' | 'readFile' | 'writeFile' | 'rename' | 'rm' | 'readdir' | 'stat' | 'utimes'>

export interface DiskCacheDeps {
  fs: DiskCacheFs
  /** The cache's folder, e.g. ~/.orca-azure-devops/cache. */
  root: string
  /** The signed-in account of an org, or null when it isn't signed in: nothing is read or kept for it then. */
  accountOf: (org: string) => Promise<string | null>
  limitBytes?: number
  later?: (run: () => void, ms: number) => void
  log: (message: string) => void
}

/** Data that rarely changes, kept on disk per org and account; the least recently used goes first past the limit. */
export interface DiskCache {
  readJson<T>(org: string, key: string): Promise<T | null>
  writeJson(org: string, key: string, value: unknown): Promise<void>
  readBytes(org: string, key: string): Promise<Buffer | null>
  writeBytes(org: string, key: string, data: Buffer): Promise<void>
  /** Drops what a key and the keys under it (`key/...`) hold. */
  remove(org: string, key: string): Promise<void>
  /** Drops everything kept for an org, for every account. */
  forget(org: string): Promise<void>
  trim(): Promise<void>
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32)

export function createDiskCache(deps: DiskCacheDeps): DiskCache {
  const { fs, log } = deps
  const root = path.join(deps.root, VERSION)
  const limit = deps.limitBytes ?? CACHE_LIMIT_BYTES
  const later = deps.later ?? ((run, ms) => void setTimeout(run, ms).unref?.())
  let trimQueued = false
  let trimming: Promise<void> | null = null
  let seq = 0

  async function folderOf(org: string, key: string): Promise<string | null> {
    const account = await deps.accountOf(org).catch(() => null)
    if (!account) return null
    const [group] = key.split('/', 1)
    return path.join(root, hash(org.toLowerCase()), hash(account), hash(group!))
  }

  async function fileOf(org: string, key: string, ext: string): Promise<string | null> {
    const folder = await folderOf(org, key)
    return folder && path.join(folder, `${hash(key)}${ext}`)
  }

  async function read(file: string | null): Promise<Buffer | null> {
    if (!file) return null
    try {
      const data = await fs.readFile(file)
      const at = new Date()
      await fs.utimes(file, at, at).catch(() => {})
      return data
    } catch {
      return null
    }
  }

  async function write(file: string | null, data: Buffer | string): Promise<void> {
    if (!file) return
    try {
      await fs.mkdir(path.dirname(file), { recursive: true })
      const temp = `${file}.${process.pid}.${++seq}.tmp`
      await fs.writeFile(temp, data)
      await fs.rename(temp, file)
      queueTrim()
    } catch (error) {
      log(`Cache: couldn't write: ${String(error)}`)
    }
  }

  function queueTrim(): void {
    if (trimQueued) return
    trimQueued = true
    later(() => {
      trimQueued = false
      void trim()
    }, TRIM_DELAY_MS)
  }

  function trim(): Promise<void> {
    trimming ??= trimNow().finally(() => (trimming = null))
    return trimming
  }

  async function trimNow(): Promise<void> {
    try {
      const files: { file: string; size: number; at: number }[] = []
      await walk(root, files)
      let total = files.reduce((sum, item) => sum + item.size, 0)
      if (total <= limit) return
      files.sort((a, b) => a.at - b.at)
      for (const item of files) {
        if (total <= limit * TRIM_TO) break
        await fs.rm(item.file, { force: true }).catch(() => {})
        total -= item.size
      }
    } catch (error) {
      log(`Cache: couldn't trim: ${String(error)}`)
    }
  }

  async function walk(folder: string, into: { file: string; size: number; at: number }[]): Promise<void> {
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const full = path.join(folder, entry.name)
      if (entry.isDirectory()) await walk(full, into)
      else if (entry.isFile()) {
        const stat = await fs.stat(full).catch(() => null)
        if (stat) into.push({ file: full, size: stat.size, at: stat.mtimeMs })
      }
    }
  }

  return {
    async readJson<T>(org: string, key: string) {
      const data = await read(await fileOf(org, key, '.json'))
      if (!data) return null
      try {
        return JSON.parse(data.toString('utf8')) as T
      } catch {
        return null
      }
    },
    async writeJson(org, key, value) {
      await write(await fileOf(org, key, '.json'), JSON.stringify(value))
    },
    async readBytes(org, key) {
      return read(await fileOf(org, key, '.bin'))
    },
    async writeBytes(org, key, data) {
      await write(await fileOf(org, key, '.bin'), data)
    },
    async remove(org, key) {
      const folder = await folderOf(org, key)
      if (!folder) return
      if (!key.includes('/')) {
        await fs.rm(folder, { recursive: true, force: true }).catch(() => {})
        return
      }
      for (const ext of ['.json', '.bin']) await fs.rm(path.join(folder, `${hash(key)}${ext}`), { force: true }).catch(() => {})
    },
    async forget(org) {
      await fs.rm(path.join(root, hash(org.toLowerCase())), { recursive: true, force: true }).catch(() => {})
    },
    trim
  }
}
