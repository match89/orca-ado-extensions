import { sameTarget, type HandbackOutput, type HandbackState, type HandbackTarget } from '../../src/shared/handback'
import { messageOf } from '../../src/shared/messages'
import type { StorePort } from '../connections'
import { CONTEXT_OUTSIDE, outputTooLarge } from '../messages'
import { TAB_FOLDER } from '../tab-files'
import { assertInside, type DraftFs } from '../wiki/draft-files'
import type { ActionFs } from './catalog'
import { hashOf, MAX_OUTPUT_BYTES, OUTPUT_FILE, parseOutput } from './output'

const HANDBACKS_KEY = 'actions.handbacks.v1'
const HANDBACK_CAP = 40
const HANDBACK_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

export type HandbackFs = ActionFs & DraftFs & Pick<typeof import('node:fs/promises'), 'rename'>

/** An action run whose agent is to hand a draft back. */
export interface HandbackRecord {
  id: string
  target: HandbackTarget
  actionTitle: string
  output: HandbackOutput
  workspaceId: string
  workspaceName: string
  workspacePath: string
  /** The context folder, from the workspace root: `.orca-ado/context/<action>-<object>`. */
  contextDir: string
  startedAt: number
  /** The hash of the last draft the user was told about. */
  seen: string | null
  /** What was already published from the draft with this hash, so a retry skips it. */
  posted: { hash: string; indices: number[]; prs?: PostedPr[] } | null
}

/** A pull request created from one of a draft's entries, kept to link the others to it. */
export interface PostedPr {
  index: number
  prId: number
  url: string
  repoId: string
  projectId: string
  repo: string
  description: string
}

export type NewHandback = Omit<HandbackRecord, 'id' | 'seen' | 'posted'>

export interface Handbacks {
  record(record: NewHandback): Promise<void>
  of(target: HandbackTarget): HandbackRecord[]
  inWorkspace(workspaceId: string): HandbackRecord[]
  get(id: string): HandbackRecord | null
  update(id: string, patch: Partial<Pick<HandbackRecord, 'seen' | 'posted'>>): Promise<void>
  drop(ids: readonly string[]): Promise<void>
}

export function handbackId(workspaceId: string, contextDir: string): string {
  return `${workspaceId}:${contextDir}`
}

export async function createHandbacks(store: StorePort, now: () => number): Promise<Handbacks> {
  const stored = await store.get<unknown>(HANDBACKS_KEY)
  const fresh = (record: HandbackRecord) => now() - record.startedAt < HANDBACK_DAYS * DAY_MS
  let records = (Array.isArray(stored) ? stored : []).filter(isRecord).filter(fresh)
  let writes: Promise<void> = Promise.resolve()
  const save = () => {
    const saved = records
    writes = writes.catch(() => {}).then(() => store.set(HANDBACKS_KEY, saved))
    return writes
  }
  return {
    record(record) {
      const id = handbackId(record.workspaceId, record.contextDir)
      records = [...records.filter(each => each.id !== id && fresh(each)), { ...record, id, seen: null, posted: null }].slice(-HANDBACK_CAP)
      return save()
    },
    of: target => records.filter(record => sameTarget(record.target, target)),
    inWorkspace: workspaceId => records.filter(record => record.workspaceId === workspaceId),
    get: id => records.find(record => record.id === id) ?? null,
    update(id, patch) {
      records = records.map(record => (record.id === id ? { ...record, ...patch } : record))
      return save()
    },
    drop(ids) {
      if (!records.some(record => ids.includes(record.id))) return Promise.resolve()
      records = records.filter(record => !ids.includes(record.id))
      return save()
    }
  }
}

/** The path of a file in the record's context folder, refusing one a symlink would take out of the workspace. */
export function contextFile(fs: HandbackFs, record: Pick<HandbackRecord, 'workspacePath' | 'contextDir'>, name: string): Promise<string> {
  return assertInside(fs, record.workspacePath, `${record.contextDir.slice(`${TAB_FOLDER}/`.length)}/${name}`, CONTEXT_OUTSIDE)
}

/** Removes a draft left by an earlier run, so the new run's agent starts from nothing. */
export async function clearOutput(fs: HandbackFs, workspacePath: string, contextDir: string): Promise<void> {
  await fs.rm(await contextFile(fs, { workspacePath, contextDir }, OUTPUT_FILE), { force: true })
}

export async function readHandback(fs: HandbackFs, record: HandbackRecord): Promise<HandbackState> {
  let file: string
  try {
    file = await contextFile(fs, record, OUTPUT_FILE)
  } catch (error) {
    return { status: 'invalid', message: messageOf(error) }
  }
  const stat = await fs.stat(file).catch(() => null)
  if (!stat?.isFile()) return { status: 'waiting' }
  if (stat.size > MAX_OUTPUT_BYTES) return { status: 'invalid', message: outputTooLarge(MAX_OUTPUT_BYTES / 1024) }
  const text = await fs.readFile(file, 'utf8')
  const parsed = parseOutput(record.output, text)
  if ('problem' in parsed) return { status: 'invalid', message: parsed.problem }
  const hash = hashOf(text)
  return { status: 'ready', hash, draft: parsed.draft, posted: record.posted?.hash === hash ? record.posted.indices : [] }
}

/** Moves `output.json` aside under `name`, so the draft is not offered again but stays for reference. */
export async function setOutputAside(fs: HandbackFs, record: HandbackRecord, name: string): Promise<void> {
  const from = await contextFile(fs, record, OUTPUT_FILE)
  const to = await contextFile(fs, record, name)
  try {
    await fs.rename(from, to)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
  }
}

function isRecord(value: unknown): value is HandbackRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Partial<HandbackRecord>
  return typeof record.id === 'string' && typeof record.workspaceId === 'string' && typeof record.workspacePath === 'string' &&
    typeof record.contextDir === 'string' && record.contextDir.startsWith(`${TAB_FOLDER}/`) && typeof record.startedAt === 'number' &&
    (record.output === 'reviewComments' || record.output === 'pullRequestDraft' || record.output === 'actionFiles' || record.output === 'walkthrough') && typeof record.target === 'object' && record.target !== null
}
