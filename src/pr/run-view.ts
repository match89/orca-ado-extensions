import { isLive, RUN_FILE, type RunPlan, type RunStatus, type RunView, type RunWriteResult } from '../shared/run'
import { button, card, el } from './view'

export interface RunModel {
  view: RunView | null
  /** Why the plan couldn't be read. */
  failure: string | null
  status: RunStatus
  install: boolean
  /** A Run, Stop or Show request is on its way. */
  busy: boolean
  /** Asking an agent to write the run file: on its way, and what the card says once it was sent. */
  writer: { busy: boolean; sent: string | null }
}

export interface RunHandlers {
  run(): void
  stop(): void
  show(): void
  install(on: boolean): void
  write(): void
  reread(): void
}

/** Starts the Run with the saved Install choice, reading the plan for it first when it isn't loaded yet. */
export async function runWithSavedInstall(deps: { view: RunView | null; install: boolean; readView: () => Promise<RunView>; run: (install: boolean) => Promise<RunStatus> }): Promise<RunStatus> {
  return deps.run(deps.view ? deps.install : (await deps.readView()).install)
}

export function sourceLabel(plan: RunPlan): string {
  if (plan.source === 'file') return `From ${RUN_FILE}`
  if (plan.source === 'detected') return `Detected. Add ${RUN_FILE} to choose the commands.`
  return plan.note ?? `Nothing to run yet. Add ${RUN_FILE}.`
}

/** A plan read from the pull request's workspace that can't run as it is. */
export function unusable(view: RunView | null): boolean {
  return !!view?.workspace && (view.plan.run.length === 0 || view.plan.problems.length > 0)
}

const WAITING_LINE = "Waiting for the workspace… Create it in Orca's dialog."

export function phaseLine(status: RunStatus, busy: boolean): string | null {
  if (status.phase === 'waiting') return WAITING_LINE
  if (status.phase === 'installing') return 'Installing…'
  if (status.phase === 'running') return `Running ${status.terminals} terminal${status.terminals === 1 ? '' : 's'}`
  if (status.phase === 'failed') return status.message ?? 'The run failed.'
  if (busy) return 'Starting…'
  return status.message ?? null
}

export function runOff(model: RunModel): boolean {
  return model.busy || model.view === null || model.status.phase === 'waiting' || model.status.phase === 'installing' || model.status.phase === 'running' || unusable(model.view)
}

/** A workspace on the branch whose plan isn't a sound run file, so an agent could write one. */
export function canWrite(view: RunView | null): boolean {
  return !!view?.workspace && (view.plan.source !== 'file' || view.plan.problems.length > 0)
}

export function writerSent(result: Extract<RunWriteResult, { status: 'sent' }>): string {
  return `${result.agent} is writing ${RUN_FILE} in ${result.workspace}${result.chat ? ', in a chat tab' : ''}. Read again once it's done.`
}

function writerPart(model: RunModel, handlers: RunHandlers): HTMLElement[] {
  const { writer } = model
  if (!canWrite(model.view) && writer.sent === null) return []
  const row = el('div', 'action-row')
  if (canWrite(model.view)) row.append(pressable(`Write ${RUN_FILE} with an agent`, handlers.write, 'run-write', writer.busy))
  if (writer.sent !== null) row.append(pressable('Read again', handlers.reread, 'run-reread', false))
  const parts: HTMLElement[] = [row]
  if (writer.sent !== null) {
    const note = el('p', 'muted small', writer.sent)
    note.setAttribute('role', 'status')
    parts.push(note)
  }
  return parts
}

function pressable(label: string, onClick: () => void, key: string, off: boolean, className = 'button secondary small'): HTMLButtonElement {
  const node = button(label, () => {
    if (node.getAttribute('aria-disabled') !== 'true') onClick()
  }, className)
  node.dataset.key = key
  if (off) node.setAttribute('aria-disabled', 'true')
  return node
}

function steps(title: string, lines: string[]): HTMLElement[] {
  if (!lines.length) return []
  const list = el('ul', 'run-steps')
  for (const line of lines) list.append(el('li', '', line))
  return [el('div', 'run-steps-title small', title), list]
}

function planPart(model: RunModel): HTMLElement[] {
  if (model.failure) return [el('p', 'muted small', model.failure)]
  if (!model.view) return [el('p', 'muted small', 'Reading how this pull request runs…')]
  const { plan, workspace } = model.view
  const parts: HTMLElement[] = [el('p', 'muted small', workspace ? `${sourceLabel(plan)} · ${workspace.folder ?? workspace.name}` : sourceLabel(plan))]
  for (const problem of plan.problems) {
    parts.push(el('p', 'write-result danger small', problem.line ? `Line ${problem.line}: ${problem.message}` : problem.message))
  }
  const where = (folder: string) => (folder === '.' ? '' : ` (in ${folder})`)
  parts.push(...steps('Install', plan.install.map(step => `${step.command}${where(step.folder)}`)))
  parts.push(...steps('Run', plan.run.map(step => `${step.name}: ${step.command}${where(step.folder)}`)))
  return parts
}

/** The Overview's Run card: what runs, the Install choice, Run, Stop and the terminals. */
export function runCard(model: RunModel, handlers: RunHandlers): HTMLElement {
  const { status } = model
  const check = el('label', 'handback-check')
  const box = el('input')
  box.type = 'checkbox'
  box.dataset.key = 'run-install'
  box.checked = model.install
  // Before the plan loads, the saved Install choice isn't known yet.
  if (model.busy || !model.view) box.setAttribute('aria-disabled', 'true')
  box.addEventListener('change', () => {
    if (box.getAttribute('aria-disabled') === 'true') box.checked = model.install
    else handlers.install(box.checked)
  })
  check.append(box, el('span', '', 'Install dependencies'))

  const row = el('div', 'action-row')
  row.append(pressable('Run', handlers.run, 'run-start', runOff(model), 'button small'))
  if (isLive(status)) row.append(pressable(status.phase === 'waiting' ? 'Cancel' : 'Stop', handlers.stop, 'run-stop', model.busy))
  if (status.terminals > 0 || status.installOpen) row.append(pressable('Show terminals', handlers.show, 'run-show', false))

  const parts: HTMLElement[] = [...planPart(model), ...writerPart(model, handlers), check, row]
  const line = phaseLine(status, model.busy)
  if (line) {
    const phase = el('p', status.phase === 'failed' ? 'write-result danger small' : 'muted small', line)
    phase.setAttribute('role', 'status')
    phase.dataset.key = 'run-phase'
    parts.push(phase)
  }
  return card('Run', ...parts)
}
