import type { ActionButton, ActionProblem, ActionResult } from './actions'
import type { StartNotice } from './start-flow'

export const ACTION_LABELS = {
  heading: 'Actions',
  run: 'Run',
  trustAndRun: 'Trust and run',
  cancel: 'Cancel',
  prompt: 'Prompt',
  userAction: 'From your actions folder (~/.orca-azure-devops/actions)',
  trustNote: "Trusting remembers this file's exact content. If the file changes, you'll be asked again.",
  reload: 'Reload actions',
  show: 'Actions',
  hide: 'Hide actions',
  loading: 'Reading actions…',
  none: 'No actions apply here. Actions live in .github/ado-actions in the repository, or in ~/.orca-azure-devops/actions.'
} as const

/** The distinct reasons buttons can't run here, in button order. */
export function blockedLines(buttons: Pick<ActionButton, 'blocked'>[]): string[] {
  return [...new Set(buttons.map(button => button.blocked).filter((reason): reason is string => reason !== null))]
}

export function agentLine(agent: string, agentName: string | null): string {
  return agentName ? `Agent: ${agent}, using ${agentName}` : `Agent: ${agent}`
}

export function placeLine(place: string): string {
  return `Where: ${place}`
}

export function contextLine(files: string[]): string {
  return files.length === 0 ? 'Context: none' : `Context: ${files.join(', ')}`
}

export function problemLines(problems: ActionProblem[]): string[] {
  return problems.map(problem => `${problem.source === 'user' ? '~/' : ''}${problem.file}: ${problem.message}`)
}

export function problemsTitle(count: number): string {
  return count === 1 ? '1 action file has a problem' : `${count} action files have problems`
}

export function actionNotice(title: string, result: ActionResult): StartNotice {
  switch (result.status) {
    case 'refused':
      return 'workspace' in result ? { tone: result.tone, text: result.message, show: result.workspace } : { tone: result.tone, text: result.message }
    case 'created':
      return { tone: 'success', text: `${result.branch} is open, and ${result.agent} is starting "${title}".`, show: result.workspace }
    case 'sent':
      return { tone: 'success', text: `${result.agent} is starting "${title}" in ${result.workspace.name}.`, show: result.workspace }
  }
}

export const HANDBACK_LABELS = {
  summary: 'Post the summary as a comment',
  applyVote: 'Apply vote',
  dismiss: 'Dismiss',
  forget: 'Forget',
  reload: 'Check again',
  posted: 'Posted',
  title: 'Title',
  description: 'Description',
  target: 'Merge into',
  draft: 'Create as a draft',
  create: 'Create pull request',
  openPr: 'Open pull request',
  invalidHint: 'Ask the agent to fix output.json, or dismiss the draft.'
} as const

export function reviewTitle(actionTitle: string): string {
  return `Agent review: ${actionTitle}`
}

export function prDraftTitle(actionTitle: string): string {
  return `Pull request draft: ${actionTitle}`
}

export function fromWorkspace(name: string): string {
  return `From ${name}`
}

export function waitingLine(actionTitle: string, workspace: string): string {
  return `${actionTitle}: waiting for the agent's draft in ${workspace}.`
}

export function unreadableTitle(actionTitle: string): string {
  return `${actionTitle}: the draft can't be read`
}

export function suggestedVote(vote: string): string {
  return `Suggested vote: ${vote}`
}

export function spotOf(comment: { file: string | null; line: number | null }): string {
  if (comment.file === null) return 'On the pull request'
  return comment.line === null ? comment.file : `${comment.file}, line ${comment.line}`
}

export function publishLabel(count: number): string {
  return count === 1 ? 'Publish 1 comment' : `Publish ${count} comments`
}

export function linksLine(ids: number[]): string {
  return `Links ${ids.map(id => `#${id}`).join(', ')}`
}
