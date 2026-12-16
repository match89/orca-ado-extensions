import type { RunView, StageView, StepState } from '../../src/shared/pipelines'
import { plainText } from '../../src/run/ansi'
import { fenceFor } from '../ado/html-blocks'
import { filesOf } from './context'
import type { RunSource } from './definition'
import { relatedMarkdown, type RelatedPr } from './pr-context'

export const MAX_FAILED_LOGS = 10
export const FAILED_LOG_TAIL_LINES = 200
export const MAX_FAILED_LOG_BYTES = 150 * 1024

export interface FailedLog { path: string; first: number; lines: string[]; total: number }

export interface RunContextInput { view: RunView; logs: FailedLog[]; omittedLogs: string[]; related: RelatedPr[] | null }

export function runContextFiles(sources: readonly RunSource[], input: RunContextInput): Record<string, string> {
  return filesOf(sources, source => markdownOf(source, input))
}

/** The last lines of each failed step's log, newest steps first cut once the byte budget runs out. */
export function fitLogs(logs: readonly FailedLog[], maxBytes = MAX_FAILED_LOG_BYTES): { logs: FailedLog[]; omitted: string[] } {
  const kept: FailedLog[] = []
  const omitted: string[] = []
  let used = 0
  for (const log of logs) {
    const lines = log.lines.map(plainText)
    const bytes = Buffer.byteLength(lines.join('\n'))
    if (used + bytes > maxBytes) {
      omitted.push(log.path)
      continue
    }
    used += bytes
    kept.push({ ...log, lines })
  }
  return { logs: kept, omitted }
}

function markdownOf(source: RunSource, { view, logs, omittedLogs, related }: RunContextInput): string {
  switch (source) {
    case 'run':
      return runMarkdown(view)
    case 'failures':
      return failuresMarkdown(view)
    case 'failedLogs':
      return logsMarkdown(view, logs, omittedLogs)
    case 'timeline':
      return timelineMarkdown(view)
    case 'relatedPrs':
      return relatedMarkdown(`run ${titleOf(view)}`, related)
  }
}

function titleOf({ run }: RunView): string {
  return `${run.pipeline.name} ${run.runNumber}`
}

export function runMarkdown(view: RunView): string {
  const { run } = view
  const at = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())
  const facts = [
    `- Pipeline: ${run.pipeline.name} (definition ${run.pipeline.id})`,
    `- Run: ${run.runNumber} (build ${run.buildId})`,
    `- State: ${run.state}`,
    `- Branch: ${run.branch}`,
    run.prId !== null ? `- Pull request: !${run.prId}` : null,
    run.repository ? `- Repository: ${run.projectName}/${run.repository.name}` : null,
    run.reason ? `- Reason: ${run.reason}` : null,
    `- Requested for: ${run.requestedFor.name}`,
    `- Queued: ${at(run.queuedAt)}`,
    run.startedAt !== null ? `- Started: ${at(run.startedAt)}` : null,
    run.finishedAt !== null ? `- Finished: ${at(run.finishedAt)}` : null,
    `- Link: ${run.url}`
  ].filter(Boolean)
  return [`# Run ${titleOf(view)}`, facts.join('\n')].join('\n\n')
}

export function failuresMarkdown(view: RunView): string {
  if (view.failures.length === 0) return `# Failures in ${titleOf(view)}\n\nNo failed steps.`
  const parts = view.failures.map(failure => {
    const issues = failure.issues.map(issue => {
      const where = issue.file ? ` (${issue.file.path}${issue.file.line !== null ? `:${issue.file.line}` : ''})` : ''
      return `- ${issue.type}: ${issue.message.trim()}${where}`
    })
    return `## ${failure.path}\n\n${issues.join('\n') || '_No error messages; see the log._'}`
  })
  return [`# Failures in ${titleOf(view)}`, ...parts].join('\n\n')
}

export function logsMarkdown(view: RunView, logs: readonly FailedLog[], omitted: readonly string[]): string {
  if (logs.length === 0 && omitted.length === 0) return `# Failed step logs of ${titleOf(view)}\n\nNo failed step has a log.`
  const parts = [`# Failed step logs of ${titleOf(view)}`]
  for (const log of logs) {
    const text = log.lines.join('\n')
    const fence = fenceFor(text, 3)
    const last = log.first + log.lines.length - 1
    parts.push(`## ${log.path}\n\nLines ${log.first}–${last} of ${log.total}.\n\n${fence}text\n${text}\n${fence}`)
  }
  if (omitted.length > 0) parts.push(`## Not included\n\nThese logs were left out to keep this file small:\n\n${omitted.map(path => `- ${path}`).join('\n')}`)
  return parts.join('\n\n')
}

function timelineMarkdown(view: RunView): string {
  if (view.stages.length === 0) return `# Timeline of ${titleOf(view)}\n\nNo stages yet.`
  return [`# Timeline of ${titleOf(view)}`, view.stages.map(stageLines).join('\n')].join('\n\n')
}

function stageLines(stage: StageView): string {
  const lines = [`- Stage ${stage.name}: ${stateText(stage.state, stage.startedAt, stage.finishedAt)}`]
  for (const job of stage.jobs) {
    lines.push(`  - Job ${job.name}: ${stateText(job.state, job.startedAt, job.finishedAt)}`)
    for (const step of job.steps) lines.push(`    - ${step.name}: ${stateText(step.state, step.startedAt, step.finishedAt)}${step.errorCount > 0 ? `, ${step.errorCount} errors` : ''}`)
  }
  return lines.join('\n')
}

function stateText(state: StepState, startedAt: number | null, finishedAt: number | null): string {
  return startedAt !== null && finishedAt !== null ? `${state} in ${Math.max(0, Math.round((finishedAt - startedAt) / 1000))}s` : state
}
