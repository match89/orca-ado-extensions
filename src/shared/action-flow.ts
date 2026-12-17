import { choicesText, type ActionButton, type ActionCustom, type ActionCustomize, type ActionPreview, type ActionProblem, type ActionResult, type ActionWorkspace, type ModelOption } from './actions'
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
  none: 'No actions apply here. Actions live in .github/ado-actions in the repository, or in ~/.orca-azure-devops/actions.',
  customize: 'Customize',
  customizeAction: (title: string) => `Customize "${title}"`,
  hideCustomize: 'Hide Customize',
  cli: 'CLI',
  model: 'Model',
  modelDefault: "The CLI's default",
  modelOther: 'Other…',
  modelTyped: 'Model id',
  modelTypedHint: "A model id the CLI takes. Empty uses the CLI's own model.",
  effort: 'Reasoning',
  effortDefault: (level: string | null) => (level ? `The model's default (${level})` : "The model's default"),
  agentName: 'Custom agent',
  agentHint: 'Empty runs the CLI without a custom agent.',
  workspace: 'Workspace',
  branch: 'New branch',
  extra: 'Extra instructions',
  extraHint: 'Added after the prompt, for this run only.',
  editedPrompt: 'Edited: sent exactly as written, extra instructions included only if you typed them in.',
  update: 'Update preview',
  resetFile: "Use the file's values",
  needsInput: 'Fill in the inputs first.',
  known: (names: readonly string[]) => `Known: ${names.join(', ')}`,
  noValue: 'None',
  remembered: (text: string) => `Uses your last choices: ${text}`
} as const

export const WORKSPACE_LABELS: Record<ActionWorkspace, string> = {
  newBranch: "The item's branch (new or existing)",
  prSource: "The pull request's source branch",
  runBranch: "The run's branch, or a fix branch",
  artifactBranch: "The artifact's branch, or a fix branch",
  sourceBranch: 'Where the tests failed',
  current: 'An existing workspace only'
}

/** What the Customize form holds while the user edits it. */
export interface ActionDraft {
  cli: string
  model: string
  /** True after Other…: the model is typed in, not picked. */
  modelTyped: boolean
  effort: string
  agentName: string
  inputs: Record<string, string>
  workspace: ActionWorkspace
  branch: string
  extra: string
  prompt: string
  promptEdited: boolean
}

/** A form filled from a preview; `kept` carries over the text the user typed that a new preview doesn't know. */
export function draftOf(preview: ActionPreview, kept: ActionDraft | null = null): ActionDraft {
  const { customize } = preview
  return {
    cli: customize.cli,
    model: customize.model ?? '',
    modelTyped: kept?.modelTyped ?? false,
    effort: customize.effort ?? '',
    agentName: customize.agentName ?? '',
    inputs: { ...customize.inputs },
    workspace: customize.workspace,
    branch: customize.branch ?? '',
    extra: kept?.extra ?? '',
    prompt: kept?.promptEdited ? kept.prompt : preview.prompt,
    promptEdited: kept?.promptEdited ?? false
  }
}

export type DraftChange =
  | { field: 'cli' | 'model' | 'effort' | 'agentName' | 'workspace' | 'branch' | 'extra' | 'prompt'; value: string }
  | { field: 'input'; name: string; value: string }
  /** A pick in the model select: a model id, MODEL_DEFAULT or MODEL_OTHER. The form shows other fields after it. */
  | { field: 'pickModel'; value: string; models: readonly ModelOption[] }

// Select options can't be empty, so the two choices that aren't a model id get values no id takes.
export const MODEL_DEFAULT = '\u0000default'
export const MODEL_OTHER = '\u0000other'
export const EFFORT_DEFAULT = '\u0000default'

export interface FormOption { value: string; label: string }

/** The model select's options: the CLI's default, the known models, then Other…. */
export function modelOptions(customize: Pick<ActionCustomize, 'models'>, draft: Pick<ActionDraft, 'model' | 'modelTyped'>): FormOption[] {
  const known = customize.models.map(model => ({ value: model.id, label: model.description ? `${model.label} · ${model.description}` : model.label }))
  const typed = !draft.modelTyped && draft.model !== '' && !known.some(option => option.value === draft.model) ? [{ value: draft.model, label: draft.model }] : []
  return [{ value: MODEL_DEFAULT, label: ACTION_LABELS.modelDefault }, ...known, ...typed, { value: MODEL_OTHER, label: ACTION_LABELS.modelOther }]
}

export function modelPicked(draft: Pick<ActionDraft, 'model' | 'modelTyped'>): string {
  return draft.modelTyped ? MODEL_OTHER : draft.model === '' ? MODEL_DEFAULT : draft.model
}

/** The reasoning select's options for the drafted model, or null when its levels aren't known. */
export function effortOptions(customize: Pick<ActionCustomize, 'models'>, draft: Pick<ActionDraft, 'model'>): FormOption[] | null {
  const model = customize.models.find(each => each.id === draft.model.trim())
  if (!model || model.efforts.length === 0) return null
  return [{ value: EFFORT_DEFAULT, label: ACTION_LABELS.effortDefault(model.defaultEffort) }, ...model.efforts.map(level => ({ value: level.value, label: level.label }))]
}

/** What the picked reasoning level does, as the catalog says. */
export function effortHint(customize: Pick<ActionCustomize, 'models'>, draft: Pick<ActionDraft, 'model' | 'effort'>): string | null {
  const model = customize.models.find(each => each.id === draft.model.trim())
  const level = model?.efforts.find(each => each.value === (draft.effort || model.defaultEffort))
  return level?.description || null
}

/** Types the change into the form in place; editing the prompt marks it as the user's own. */
export function editDraft(draft: ActionDraft, change: DraftChange): void {
  if (change.field === 'input') draft.inputs[change.name] = change.value
  else if (change.field === 'pickModel') {
    draft.modelTyped = change.value === MODEL_OTHER
    if (change.value !== MODEL_OTHER) draft.model = change.value === MODEL_DEFAULT ? '' : change.value
    // An effort is for one model; keep it only if the new one has that level.
    const levels = change.models.find(model => model.id === draft.model)?.efforts ?? []
    if (!levels.some(level => level.value === draft.effort)) draft.effort = ''
  } else if (change.field === 'effort') draft.effort = change.value === EFFORT_DEFAULT ? '' : change.value
  else if (change.field === 'prompt') {
    draft.prompt = change.value
    draft.promptEdited = true
  } else if (change.field === 'workspace') draft.workspace = change.value as ActionWorkspace
  else draft[change.field] = change.value
}

/** The form with the action file's own values. */
export function fileDraftOf(preview: ActionPreview): ActionDraft {
  const { file } = preview.customize
  return { ...draftOf(preview), cli: file.cli, model: file.model ?? '', modelTyped: false, effort: file.effort ?? '', agentName: file.agentName ?? '', inputs: { ...file.inputs }, workspace: file.workspace }
}

export function customOf(draft: ActionDraft, customize: Pick<ActionCustomize, 'branch'>): ActionCustom {
  const branch = draft.branch.trim()
  const extra = draft.extra.trim()
  return {
    cli: draft.cli.trim(),
    model: draft.model.trim() || null,
    effort: draft.model.trim() !== '' && draft.effort !== '' ? draft.effort : null,
    agentName: draft.agentName.trim() || null,
    inputs: { ...draft.inputs },
    workspace: draft.workspace,
    ...(customize.branch !== null && branch !== '' ? { branch } : {}),
    ...(extra !== '' ? { extra } : {}),
    ...(draft.promptEdited ? { prompt: draft.prompt } : {})
  }
}

/** A button's tooltip: why it can't run, where it comes from, and the remembered choices it uses. */
export function buttonHint(action: Pick<ActionButton, 'source' | 'choices' | 'needsInput'>, blocked: string | null): string | null {
  if (blocked) return blocked
  const lines = [
    action.source === 'user' ? ACTION_LABELS.userAction : '',
    action.choices ? ACTION_LABELS.remembered(choicesText(action.choices)) : '',
    action.needsInput ? ACTION_LABELS.needsInput : ''
  ].filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : null
}

/** The distinct reasons buttons can't run here, in button order. */
export function blockedLines(buttons: Pick<ActionButton, 'blocked'>[]): string[] {
  return [...new Set(buttons.map(button => button.blocked).filter((reason): reason is string => reason !== null))]
}

export function agentLine(agent: string, agentName: string | null): string {
  return agentName ? `Agent: ${agent}, using ${agentName}` : `Agent: ${agent}`
}

export function placeLine(place: string, also: readonly string[] = []): string {
  return also.length === 0 ? `Where: ${place}` : `Where: ${place}, with ${also.join(', ')} on the same branch`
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
      return { tone: 'success', text: `${result.branch} is open, and ${result.agent} is starting "${title}"${result.chat ? ' in a chat' : ''}.`, show: result.workspace }
    case 'sent': {
      const tab = result.chat ? 'a new chat' : 'a new tab'
      return result.worktree
        ? { tone: 'success', text: `${result.agent} is starting "${title}" in ${tab} of ${result.workspace.name}, on ${result.worktree.branch} in ${result.worktree.folder}${result.worktree.movedFrom ? `, moved there from ${result.worktree.movedFrom}` : ''}.`, show: result.workspace }
        : { tone: 'success', text: `${result.agent} is starting "${title}" in ${result.chat ? 'a new chat of ' : ''}${result.workspace.name}.`, show: result.workspace }
    }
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
  invalidHint: 'Ask the agent to fix output.json, or dismiss the draft.',
  fileName: 'File name',
  folder: 'Folder',
  fileText: 'Action file',
  writeFile: 'Write file',
  written: 'Written',
  projectFolder: 'This project (.github/ado-actions)',
  userFolder: 'Yours, for all projects (~/.orca-azure-devops/actions)'
} as const

export function filesDraftTitle(actionTitle: string, count: number): string {
  return `${actionTitle}: ${count === 1 ? '1 action file' : `${count} action files`} proposed`
}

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

export function createPrsLabel(count: number): string {
  return count <= 1 ? HANDBACK_LABELS.create : `Create ${count} pull requests`
}

/** A draft's pull request in one of the work's repositories, and the worktree it is opened from. */
export function prRepoLine(repo: string, workspace: string | null): string {
  return workspace === null ? `${repo}: none of this item's worktrees is in this repository` : `${repo}, from ${workspace}`
}

export function prCreatedLine(prId: number): string {
  return `Created !${prId}`
}

export function linksLine(ids: number[]): string {
  return `Links ${ids.map(id => `#${id}`).join(', ')}`
}

export const SETUP_LABELS = {
  tab: 'Actions',
  run: 'Set up actions',
  update: 'Update setup with these changes',
  markSeen: 'Mark as seen',
  reviewTrust: 'Review and trust',
  trust: 'Trust',
  cancel: 'Cancel',
  files: 'Action files',
  noFiles: 'No action files yet. Set up actions to have an agent propose some.',
  loading: 'Reading the project…',
  runHint: 'An agent looks at the project, its agents and skills, and this organization, then proposes action files for you to check and write.',
  trustNote: "Trusting remembers this file's exact content. If the file changes, you'll be asked again.",
  instructions: 'Instructions files'
} as const

export function setupTabLabel(changes: number): string {
  return changes > 0 ? `${SETUP_LABELS.tab} · ${changes}` : SETUP_LABELS.tab
}

export function changesTitle(count: number): string {
  return count === 1 ? '1 change since the last setup' : `${count} changes since the last setup`
}

export function foundTitle(count: number): string {
  return `Agents, skills and prompts found (${count})`
}

export function trustLabel(trust: 'trusted' | 'changed' | 'new' | null): string | null {
  if (trust === 'changed') return 'Changed since trusted'
  if (trust === 'new') return 'Not trusted yet'
  return null
}

export function lastSetupLine(at: number | null): string {
  return at === null ? "Setup hasn't run for this project yet." : `Last set up or marked seen ${new Date(at).toLocaleString()}.`
}
