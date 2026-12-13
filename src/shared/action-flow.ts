import type { ActionButton, ActionProblem, ItemActionResult } from './actions'
import type { StartNotice } from './start-flow'

export const ACTION_LABELS = {
  heading: 'Actions',
  run: 'Run',
  trustAndRun: 'Trust and run',
  cancel: 'Cancel',
  prompt: 'Prompt',
  userAction: 'From your actions folder (~/.orca-azure-devops/actions)',
  trustNote: "Trusting remembers this file's exact content. If the file changes, you'll be asked again.",
  needsRepo: 'Choose a repository above to run actions that create a workspace.',
  needsWorkspace: 'Actions marked "current" run in the item\'s workspace. Start one first.'
} as const

export interface ActionPlace { hasWorkspace: boolean; repo: string | undefined }

export type Blocked = 'repo' | 'workspace' | null

export function blockedBy(button: Pick<ActionButton, 'workspace'>, place: ActionPlace): Blocked {
  if (place.hasWorkspace) return null
  if (button.workspace === 'current') return 'workspace'
  return place.repo === undefined ? 'repo' : null
}

export function agentLine(agent: string, agentName: string | null): string {
  return agentName ? `Agent: ${agent}, using ${agentName}` : `Agent: ${agent}`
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

export function actionNotice(title: string, result: ItemActionResult): StartNotice {
  switch (result.status) {
    case 'refused':
      return 'workspace' in result ? { tone: result.tone, text: result.message, show: result.workspace } : { tone: result.tone, text: result.message }
    case 'created':
      return { tone: 'success', text: `${result.branch} is open, and ${result.agent} is starting "${title}".`, show: result.workspace }
    case 'sent':
      return { tone: 'success', text: `${result.agent} is starting "${title}" in ${result.workspace.name}.`, show: result.workspace }
  }
}
