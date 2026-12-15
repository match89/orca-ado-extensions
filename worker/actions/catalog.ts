import { createHash } from 'node:crypto'
import * as path from 'node:path'
import type { ActionProblem, ActionSource } from '../../src/shared/actions'
import type { StorePort } from '../connections'
import { readAction, type ActionDef } from './definition'

export const PROJECT_ACTIONS_FOLDER = '.github/ado-actions'
export const USER_ACTIONS_FOLDER = '.orca-azure-devops/actions'
export const MAX_ACTION_FILES = 50
export const MAX_ACTION_BYTES = 64 * 1024
export const ACTION_TRUST_KEY = 'actionTrust'
/** Extra instructions for the setup agent; never an action itself. */
export const SETUP_INSTRUCTIONS_FILE = 'setup-instructions.md'

const TRUST_CAP = 500

export type ActionFs = Pick<typeof import('node:fs/promises'), 'readdir' | 'stat' | 'readFile'>

export interface LoadedAction { key: string; source: ActionSource; file: string; hash: string; action: ActionDef }

export interface ActionCatalog { actions: LoadedAction[]; problems: ActionProblem[] }

export interface ActionTrust {
  trusted(scope: string, file: string, hash: string): boolean
  /** Whether some version of the file was trusted before. */
  known(scope: string, file: string): boolean
  trust(scope: string, file: string, hash: string): Promise<void>
}

export function actionKey(source: ActionSource, id: string): string {
  return `${source}:${id}`
}

// A project's files are trusted per Orca project; your own files once for all projects.
export function trustScope(source: ActionSource, projectId: string | null): string {
  return source === 'user' ? 'user' : `project:${projectId}`
}

export async function readCatalog(fs: ActionFs, { projectPath, home }: { projectPath: string | null; home: string }): Promise<ActionCatalog> {
  const folders: [ActionSource, string][] = [['user', path.join(home, ...USER_ACTIONS_FOLDER.split('/'))]]
  if (projectPath !== null) folders.unshift(['project', path.join(projectPath, ...PROJECT_ACTIONS_FOLDER.split('/'))])
  const catalog: ActionCatalog = { actions: [], problems: [] }
  for (const [source, folder] of folders) {
    for (const { file, text, problem } of await readFolder(fs, folder)) {
      if (problem !== undefined) {
        catalog.problems.push({ source, file, message: problem })
        continue
      }
      const read = readAction(file, text)
      if ('problem' in read) catalog.problems.push({ source, file, message: read.problem })
      else catalog.actions.push({ key: actionKey(source, read.action.id), source, file, hash: hashOf(text), action: read.action })
    }
  }
  return catalog
}

export function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export async function createActionTrust(store: StorePort): Promise<ActionTrust> {
  const stored = await store.get<unknown>(ACTION_TRUST_KEY)
  const entries = stored && typeof stored === 'object' && !Array.isArray(stored) ? Object.entries(stored) : []
  const hashes = new Map(entries.filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  let writes: Promise<void> = Promise.resolve()
  const keyOf = (scope: string, file: string) => `${scope}\u0000${file}`
  return {
    trusted: (scope, file, hash) => hashes.get(keyOf(scope, file)) === hash,
    known: (scope, file) => hashes.has(keyOf(scope, file)),
    trust(scope, file, hash) {
      const key = keyOf(scope, file)
      hashes.delete(key)
      hashes.set(key, hash)
      if (hashes.size > TRUST_CAP) hashes.delete(hashes.keys().next().value as string)
      const saved = Object.fromEntries(hashes)
      writes = writes.catch(() => {}).then(() => store.set(ACTION_TRUST_KEY, saved))
      return writes
    }
  }
}

async function readFolder(fs: ActionFs, folder: string): Promise<{ file: string; text: string; problem?: string }[]> {
  let names: string[]
  try {
    names = await fs.readdir(folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT' || (error as NodeJS.ErrnoException)?.code === 'ENOTDIR') return []
    throw error
  }
  const files = names.filter(name => name.endsWith('.md') && !name.startsWith('.') && name !== SETUP_INSTRUCTIONS_FILE).sort()
  const read: { file: string; text: string; problem?: string }[] = []
  for (const file of files.slice(0, MAX_ACTION_FILES)) {
    const target = path.join(folder, file)
    const stat = await fs.stat(target).catch(() => null)
    if (!stat?.isFile()) continue
    if (stat.size > MAX_ACTION_BYTES) read.push({ file, text: '', problem: `The file is larger than ${MAX_ACTION_BYTES / 1024} KB.` })
    else read.push({ file, text: await fs.readFile(target, 'utf8') })
  }
  for (const file of files.slice(MAX_ACTION_FILES)) read.push({ file, text: '', problem: `Only the first ${MAX_ACTION_FILES} files are read.` })
  return read
}
