import { createWriteStream } from 'node:fs'
import type * as fsPromises from 'node:fs/promises'
import * as path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { SavedFile } from '../../src/shared/tests'
import { DOWNLOAD } from '../messages'
import type { RunCommand } from './run'

export interface DownloadDeps {
  fs: Pick<typeof fsPromises, 'mkdir' | 'open' | 'unlink' | 'stat'>
  home: string
  folder: () => string
  platform: NodeJS.Platform
  run: RunCommand
}

export interface Downloads {
  save(name: string, body: Response | Buffer, signal?: AbortSignal): Promise<SavedFile>
  reveal(file: string): Promise<{ revealed: boolean; message?: string }>
}

const MAX_NAME_TRIES = 200
const REVEAL_TIMEOUT_MS = 10_000

export function createDownloads(deps: DownloadDeps): Downloads {
  // Reveal only shows files this plugin saved, so a frame can't open arbitrary paths.
  const saved = new Set<string>()

  async function claim(folder: string, name: string): Promise<{ file: string; handle: fsPromises.FileHandle }> {
    const ext = path.extname(name)
    const stem = name.slice(0, name.length - ext.length)
    for (let n = 0; n < MAX_NAME_TRIES; n += 1) {
      const file = path.join(folder, n === 0 ? name : `${stem} (${n})${ext}`)
      try {
        return { file, handle: await deps.fs.open(file, 'wx') }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    throw new Error(DOWNLOAD.noName)
  }

  return {
    async save(name, body, signal) {
      const folder = downloadFolder(deps.folder(), deps.home)
      try {
        await deps.fs.mkdir(folder, { recursive: true })
      } catch {
        throw new Error(DOWNLOAD.folder(folder))
      }
      const { file, handle } = await claim(folder, safeFileName(name))
      try {
        if (Buffer.isBuffer(body)) {
          await handle.writeFile(body)
          await handle.close()
        } else {
          await handle.close()
          if (!body.body) throw new Error(DOWNLOAD.empty)
          await pipeline(Readable.fromWeb(body.body as import('node:stream/web').ReadableStream), createWriteStream(file), { signal })
        }
      } catch (error) {
        await handle.close().catch(() => {})
        await deps.fs.unlink(file).catch(() => {})
        throw error
      }
      saved.add(file)
      const { size } = await deps.fs.stat(file)
      return { saved: true, path: file, name: path.basename(file), size }
    },

    async reveal(file) {
      if (!saved.has(file)) return { revealed: false, message: DOWNLOAD.notSaved }
      const [command, args] = revealCommand(deps.platform, file)
      try {
        await deps.run(command, args, { timeoutMs: REVEAL_TIMEOUT_MS })
        return { revealed: true }
      } catch {
        return { revealed: false, message: DOWNLOAD.revealFailed(path.dirname(file)) }
      }
    }
  }
}

export function downloadFolder(setting: string, home: string): string {
  const value = setting.trim()
  if (value === '') return path.join(home, 'Downloads')
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2))
  return path.resolve(home, value)
}

export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 180)
  return cleaned === '' ? 'download' : cleaned
}

function revealCommand(platform: NodeJS.Platform, file: string): [string, string[]] {
  if (platform === 'darwin') return ['open', ['-R', file]]
  if (platform === 'win32') return ['explorer.exe', [`/select,${file}`]]
  return ['xdg-open', [path.dirname(file)]]
}
