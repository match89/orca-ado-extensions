import * as path from 'node:path'
import { IDLE, type InstallStep, type RunChange, type RunPhase, type RunPlan, type RunStatus, type RunStep, type RunView } from '../../src/shared/run'
import type { CheckoutResult, ReviewKey } from '../../src/shared/reviews'
import type { StorePort } from '../connections'
import { RUN } from '../messages'
import { messageOf } from '../../src/shared/messages'
import { sameArm, type ArmIdentity } from '../../src/shared/work'
import { branchName } from '../ado/pr-links'
import type { Clock } from '../poll/scheduler'
import { PATH_CONTROL } from '../workspace/command'
import type { ArmedBranch } from '../workspace/arm'
import type { HostCall, WorkspaceEntry } from '../workspace/focused'
import { unsupportedShell, type ShellHost } from '../workspace/shell'
import { planFor, type RepoFiles } from './plan'
import { placeName, samePath, type PrPlace } from '../reviews/pr-place'

export const RUNS_KEY = 'prRuns'
export const INSTALL_KEY = 'runInstall'
export const POLL_MS = 2_000
export const INSTALL_CAP_MS = 30 * 60_000
/** How long a run waits for the workspace once Orca has started creating it. */
export const CREATING_MS = 10 * 60_000
const READ_LINES = 40
const EXIT_MARKER = '__ORCA_RUN_INSTALL_EXIT'
const EXIT_LINE = new RegExp(`${EXIT_MARKER}=(\\d+)`)

interface Terminal { title: string; command: string }

/** One pull request's run, as storage keeps it so a restarted worker can still stop it. */
export interface RunRecord {
  key: ReviewKey
  workspaceId: string
  /** The checkout the run is in, when it isn't the workspace's own folder. */
  root?: string
  phase: Exclude<RunPhase, 'idle' | 'waiting'>
  installTerminal: string | null
  terminals: string[]
  /** The terminals to open once Install succeeds. */
  pending: Terminal[]
  installStartedAt: number | null
  message?: string
}

/** A run waiting for the workspace an armed checkout offers. Kept in memory only, like the arm itself. */
interface Waiting {
  key: ReviewKey
  install: boolean
  branch: string
  /** Set once the arm was used to create the workspace; the run waits this long for it. */
  creatingTimer: unknown
}

/** A workspace Orca created, as the `workspace.created` event names it. */
export interface CreatedWorkspace {
  workspaceId: string
  workspaceListId?: string
  path: string
  branch: string
}

export interface RunsDeps {
  call: HostCall
  store: StorePort
  checkout: (key: ReviewKey) => Promise<{ result: CheckoutResult; workspace?: WorkspaceEntry; root?: string; armed?: ArmedBranch }>
  disarm: (only: ArmIdentity) => void
  /** Where the pull request's branch is checked out already, without checking it out. */
  branchWorkspace: (key: ReviewKey) => Promise<PrPlace | null>
  /** The home folder, shown as `~` in folder names. */
  home: string
  files: (root: string) => RepoFiles
  shell: ShellHost
  clock: Clock
  post: (change: RunChange) => void
  log: (message: string) => void
}

export interface Runs {
  view(key: ReviewKey): Promise<RunView>
  run(input: ReviewKey & { install: boolean }): Promise<RunStatus>
  stop(key: ReviewKey): Promise<RunStatus>
  show(key: ReviewKey): Promise<{ focused: boolean; message?: string }>
  setInstall(install: boolean): Promise<{ ok: true }>
  /** The checkout arm changed; a run waiting on a dropped arm stops waiting. */
  armChanged(current: ArmIdentity | null, taken?: ArmedBranch): void
  /** Starts the run waiting for a workspace on this branch, if any. */
  created(workspace: CreatedWorkspace): Promise<void>
  /** Checkout created the pull request's workspace itself; a run waiting for it starts there. */
  checkedOut(key: ReviewKey, workspace: Pick<WorkspaceEntry, 'id' | 'path'>): Promise<void>
  /** Picks up the Install checks of runs a previous worker started. */
  resume(): Promise<void>
  dispose(): void
}

export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

export function installCommand(root: string, steps: readonly InstallStep[]): string {
  // Each step sits on its own lines in a subshell, so its `;`, `&` or `#` can't reach the chain or the marker.
  const chain = steps.map(step => `(cd ${shellQuote(path.join(root, step.folder))} &&\n${step.command}\n)`).join(' &&\n')
  return `${chain}\necho "${EXIT_MARKER}=$?"`
}

export function runTerminal(root: string, step: RunStep, prId: number): Terminal {
  return { title: `${step.name} · PR ${prId}`, command: `cd ${shellQuote(path.join(root, step.folder))} && (\n${step.command}\n)` }
}

/** The Install chain's exit code once its marker shows, newest first. */
export function installExit(lines: readonly string[]): number | null {
  for (let at = lines.length - 1; at >= 0; at--) {
    const found = EXIT_LINE.exec(lines[at])
    if (found) return Number(found[1])
  }
  return null
}

export function runId(key: Pick<ReviewKey, 'org' | 'repoId' | 'prId'>): string {
  return `${key.org}/${key.repoId}/${key.prId}`
}

export function statusOf(record: RunRecord | undefined): RunStatus {
  if (!record) return IDLE
  const status: RunStatus = { phase: record.phase, terminals: record.terminals.length, installOpen: record.installTerminal !== null }
  return record.message ? { ...status, message: record.message } : status
}

const refused = (message: string): RunStatus => ({ ...IDLE, message })
const WAITING: RunStatus = { phase: 'waiting', terminals: 0, installOpen: false }

export function createRuns(deps: RunsDeps): Runs {
  let records: Record<string, RunRecord> | null = null
  const timers = new Map<string, unknown>()
  let queue: Promise<unknown> = Promise.resolve()
  let disposed = false
  const waiting = new Map<string, Waiting>()

  /** Runs one change at a time, so a poll and a Stop never both edit a run. */
  const serial = <T,>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }

  const load = async (): Promise<Record<string, RunRecord>> => (records ??= (await deps.store.get<Record<string, RunRecord>>(RUNS_KEY)) ?? {})
  const save = () => deps.store.set(RUNS_KEY, records ?? {})
  const post = (key: ReviewKey, status: RunStatus) => deps.post({ org: key.org, repoId: key.repoId, prId: key.prId, status })

  const install = async () => (await deps.store.get<boolean>(INSTALL_KEY)) ?? true

  const unwait = (id: string): Waiting | undefined => {
    const entry = waiting.get(id)
    if (entry?.creatingTimer !== undefined) deps.clock.clearTimeout(entry.creatingTimer)
    waiting.delete(id)
    return entry
  }

  const giveUp = (id: string) => {
    const entry = unwait(id)
    if (entry) post(entry.key, refused(RUN.notCreated))
  }

  const unpoll = (id: string) => {
    const timer = timers.get(id)
    if (timer !== undefined) deps.clock.clearTimeout(timer)
    timers.delete(id)
  }

  const poll = (id: string) => {
    unpoll(id)
    if (disposed) return
    timers.set(id, deps.clock.setTimeout(() => void serial(() => tick(id)).catch(error => deps.log(`Run: couldn't check the Install terminal: ${messageOf(error)}`)), POLL_MS))
  }

  /** Drops the terminals Orca no longer lists; a run left with none is over. */
  const reconcile = async (id: string): Promise<RunRecord | undefined> => {
    const all = await load()
    const record = all[id]
    if (!record) return undefined
    // Only a successful, complete list proves a terminal gone; a failed read keeps the run stoppable.
    const listed = await deps.call('terminal.list', { workspaceId: record.workspaceId }).catch(() => null)
    if (!listed || listed.truncated) return record
    const open = new Set<string>(listed.terminals.map((terminal: { id: string }) => terminal.id))
    const installTerminal = record.installTerminal !== null && open.has(record.installTerminal) ? record.installTerminal : null
    const terminals = record.terminals.filter(terminal => open.has(terminal))
    if (installTerminal === record.installTerminal && terminals.length === record.terminals.length) return record
    const over = record.phase === 'running' ? terminals.length === 0 : installTerminal === null && terminals.length === 0
    if (over || (record.phase === 'installing' && installTerminal === null)) {
      unpoll(id)
      delete all[id]
      await save()
      post(record.key, IDLE)
      return undefined
    }
    all[id] = { ...record, installTerminal, terminals }
    await save()
    post(record.key, statusOf(all[id]))
    return all[id]
  }

  const closeAll = async (record: RunRecord) => {
    for (const terminalId of [...record.terminals, ...(record.installTerminal ? [record.installTerminal] : [])]) {
      await deps.call('terminal.close', { terminalId }).catch((error: unknown) => deps.log(`Run: couldn't close a terminal: ${messageOf(error)}`))
    }
  }

  const finish = async (id: string, record: RunRecord, changes: Partial<RunRecord>) => {
    const all = await load()
    const next: RunRecord = { ...record, ...changes }
    if (next.message === undefined) delete next.message
    all[id] = next
    await save()
    post(record.key, statusOf(all[id]))
    return statusOf(all[id])
  }

  /** Opens the command terminals; if one fails, closes those it opened. */
  const openTerminals = async (id: string, record: RunRecord): Promise<RunStatus> => {
    const opened: string[] = []
    try {
      for (const terminal of record.pending) {
        const { terminalId } = await deps.call('terminal.create', { workspaceId: record.workspaceId, ...terminal })
        opened.push(terminalId)
      }
    } catch (error) {
      await closeAll({ ...record, terminals: opened, installTerminal: null })
      return finish(id, record, { phase: 'failed', terminals: [], pending: [], message: RUN.openFailed(messageOf(error)) })
    }
    return finish(id, record, { phase: 'running', terminals: opened, pending: [], installStartedAt: null, message: undefined })
  }

  const tick = async (id: string) => {
    timers.delete(id)
    const record = (await load())[id]
    if (!record || record.phase !== 'installing' || record.installTerminal === null) return
    if (deps.clock.now() - (record.installStartedAt ?? 0) > INSTALL_CAP_MS) {
      await finish(id, record, { phase: 'failed', message: RUN.installTimedOut(INSTALL_CAP_MS / 60_000) })
      return
    }
    let lines: string[]
    try {
      lines = (await deps.call('terminal.read', { terminalId: record.installTerminal, maxLines: READ_LINES })).lines
    } catch {
      if (await reconcile(id)) poll(id)
      return
    }
    const exit = installExit(lines)
    if (exit === null) return poll(id)
    if (exit !== 0) {
      await finish(id, record, { phase: 'failed', message: RUN.installFailed })
      return
    }
    await openTerminals(id, record)
  }

  const live = async (id: string) => {
    const record = await reconcile(id)
    return record && record.phase !== 'failed' ? record : undefined
  }

  const start = async (input: ReviewKey & { install: boolean }): Promise<RunStatus> => {
    const { install: withInstall, ...key } = input
    const id = runId(key)
    if (await live(id)) return refused(RUN.already)
    const shell = unsupportedShell(deps.shell)
    if (shell) return refused(shell)
    const { result, workspace, root, armed } = await deps.checkout(key)
    unwait(id)
    if (result.status === 'refused') return refused(result.message)
    if (result.status === 'armed' && armed) {
      await deps.store.set(INSTALL_KEY, withInstall)
      waiting.set(id, { key, install: withInstall, branch: armed.branch, creatingTimer: undefined })
      return WAITING
    }
    if (!workspace) return refused(result.message)
    return startIn(id, key, withInstall, { id: workspace.id, path: root ?? workspace.path })
  }

  /** Runs the plan at `path`, the checkout on the pull request's branch, in terminals of workspace `id`. */
  const startIn = async (id: string, key: ReviewKey, withInstall: boolean, workspace: Pick<WorkspaceEntry, 'id' | 'path'>): Promise<RunStatus> => {
    if (PATH_CONTROL.test(workspace.path)) return refused(RUN.controlCharacter)
    for (const [other, record] of Object.entries(await load())) {
      // A folder workspace holds many checkouts; one run each, so two runs never start the same app twice.
      const same = record.root !== undefined ? samePath(record.root, workspace.path) : record.workspaceId === workspace.id
      if (other !== id && same && (await live(other))) return refused(RUN.busy(record.key.prId))
    }
    const plan = await planFor(deps.files(workspace.path))
    if (plan.run.length === 0) return refused(plan.note ?? RUN.fixPlan)
    if (plan.problems.length > 0) return refused(RUN.fixPlan)
    await deps.store.set(INSTALL_KEY, withInstall)
    const previous = (await load())[id]
    if (previous) await closeAll(previous)
    unpoll(id)
    const record: RunRecord = {
      key,
      workspaceId: workspace.id,
      root: workspace.path,
      phase: 'running',
      installTerminal: null,
      terminals: [],
      pending: plan.run.map(step => runTerminal(workspace.path, step, key.prId)),
      installStartedAt: null
    }
    if (!withInstall || plan.install.length === 0) return openTerminals(id, record)
    const { terminalId } = await deps.call('terminal.create', { workspaceId: workspace.id, title: `Install · PR ${key.prId}`, command: installCommand(workspace.path, plan.install) })
    const status = await finish(id, record, { phase: 'installing', installTerminal: terminalId, installStartedAt: deps.clock.now() })
    poll(id)
    return status
  }

  return {
    async view(key) {
      const place = await deps.branchWorkspace(key)
      const plan: RunPlan = place ? await planFor(deps.files(place.root)) : { source: 'none', install: [], run: [], problems: [], note: RUN.noWorkspace }
      const record = await serial(() => reconcile(runId(key)))
      const status = waiting.has(runId(key)) ? WAITING : statusOf(record)
      const shown = place && { id: place.workspace.id, name: place.workspace.name, ...(samePath(place.root, place.workspace.path) ? {} : { folder: placeName(place, deps.home) }) }
      return { plan, workspace: shown, status, install: await install() }
    },
    run: input => serial(() => start(input)),
    stop: key =>
      serial(async () => {
        const id = runId(key)
        unpoll(id)
        const wasWaiting = unwait(id)
        if (wasWaiting) deps.disarm({ org: key.org, prId: key.prId })
        const all = await load()
        const record = all[id]
        if (!record) {
          if (wasWaiting) post(key, IDLE)
          return IDLE
        }
        await closeAll(record)
        delete all[id]
        await save()
        post(key, IDLE)
        return IDLE
      }),
    show: async key => {
      const record = await serial(() => reconcile(runId(key)))
      const terminalId = record?.terminals[0] ?? record?.installTerminal ?? null
      if (terminalId === null) return { focused: false, message: RUN.noTerminals }
      const { focused } = await deps.call('terminal.focus', { terminalId })
      return { focused }
    },
    setInstall: async value => {
      await deps.store.set(INSTALL_KEY, value)
      return { ok: true }
    },
    armChanged(current, taken) {
      for (const [id, entry] of [...waiting]) {
        const mine = { org: entry.key.org, prId: entry.key.prId }
        if (current && sameArm(current, mine)) continue
        if (taken && sameArm(taken, mine) && taken.branch === entry.branch) {
          if (entry.creatingTimer === undefined && !disposed) entry.creatingTimer = deps.clock.setTimeout(() => giveUp(id), CREATING_MS)
          continue
        }
        giveUp(id)
      }
    },
    created: workspace =>
      serial(async () => {
        const branch = branchName(workspace.branch)
        // Only the create that took this run's arm counts, and only in the pull request's repository.
        const found = [...waiting].find(([, entry]) => entry.branch === branch && entry.creatingTimer !== undefined)
        if (!found) return
        const [id, entry] = found
        const target = { id: workspace.workspaceListId ?? workspace.workspaceId, path: workspace.path }
        const own = await deps.branchWorkspace(entry.key).catch(() => null)
        if (!own || (own.workspace.id !== target.id && own.root !== target.path)) {
          const left = unwait(id)
          if (left) post(left.key, refused(RUN.otherRepo))
          return
        }
        unwait(id)
        const status = await startIn(id, entry.key, entry.install, target).catch((error: unknown) => refused(RUN.openFailed(messageOf(error))))
        if (status.phase === 'idle') post(entry.key, status)
      }),
    checkedOut: (key, workspace) =>
      serial(async () => {
        const id = runId(key)
        const entry = unwait(id)
        if (!entry) return
        const status = await startIn(id, entry.key, entry.install, workspace).catch((error: unknown) => refused(RUN.openFailed(messageOf(error))))
        if (status.phase === 'idle') post(entry.key, status)
      }),
    resume: () =>
      serial(async () => {
        for (const [id, record] of Object.entries(await load())) if (record.phase === 'installing') poll(id)
      }),
    dispose() {
      disposed = true
      for (const id of [...timers.keys()]) unpoll(id)
      for (const id of [...waiting.keys()]) unwait(id)
    }
  }
}
