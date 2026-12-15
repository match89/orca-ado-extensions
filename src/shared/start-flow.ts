import { MAX_SIBLING_REPOS, type CloneProject, type CloneTargets, type RepoPick, type RepoSource, type SiblingNames, type StartAgentResult, type StartRefused, type StartRepo, type StartRepos, type StartWorkResult, type WorkspaceRef } from './work'

export const LATE_MS = 60_000
export const CLONE_LATE_MS = 600_000

/** The request timeout for starts and actions, which can wait on git and Orca for a while. */
export const LONG_WAIT = { timeoutMs: 90_000 }

export const START_LABELS = {
  work: 'Start a workspace and agent',
  agent: 'Start an agent',
  workspace: 'Open workspace',
  show: 'Show it'
} as const

export const SHORTENED =
  'The description is too long to give the agent, so it got the title and link only. With "Add work item context to agent prompts" on, later prompts in this workspace start with the link too.'

export const SETUP_SKIPPED =
  "This repository's setup didn't run, because the plugin just added it to Orca. Look the repository over, then run its setup steps yourself in the workspace's terminal. Later workspaces in this repository run setup as usual."

export type StartTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export interface StartNotice {
  tone: StartTone
  text: string
  show?: WorkspaceRef
}

export interface Waiting {
  agent: string
  workspace: WorkspaceRef
  awaited: string
  lateMs: number
  typed: boolean
}

export type StartOutcome =
  | { kind: 'notice'; notice: StartNotice; shortened: boolean; setupSkipped: boolean; waitFor: Waiting | null; linked: WorkspaceRef | null }
  | { kind: 'choose'; picker: Picker; message: string | null }

function noticeOnly(notice: StartNotice, linked: WorkspaceRef | null = null): StartOutcome {
  return { kind: 'notice', notice, shortened: false, setupSkipped: false, waitFor: null, linked }
}

const refusedOutcome = (result: StartRefused): StartOutcome => noticeOnly({ tone: result.tone, text: result.message })

type Sent = Extract<StartWorkResult, { status: 'sent' }>

function sentNotice({ branch, repo, workspace, clone, ...names }: Sent): StartNotice {
  const doing = clone.fresh ? `Cloning ${repo} into ${clone.folder}` : `Adding ${clone.folder} to Orca`
  return { tone: 'accent', text: shownText(`${doing}, then creating ${branch}. Orca opens it when it's ready.${siblingsText(names)}`), show: workspace }
}

function listed(names: readonly string[]): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** What a start says about the item's other repositories. */
export function siblingsText({ siblings = [], adding = [] }: SiblingNames): string {
  const parts = [
    siblings.length > 0 ? ` ${listed(siblings)} ${siblings.length === 1 ? 'has' : 'have'} a worktree on the same branch.` : '',
    adding.length > 0 ? ` ${listed(adding)} ${adding.length === 1 ? 'is' : 'are'} being added to Orca in ${adding.length === 1 ? 'its own terminal' : 'terminals of their own'}.` : ''
  ]
  return shownText(parts.join(''))
}

export function startWorkOutcome(result: StartWorkResult): StartOutcome {
  switch (result.status) {
    case 'created':
      return {
        kind: 'notice',
        notice: { ...readyNotice(result.branch, result.agent), text: readyNotice(result.branch, result.agent).text + siblingsText(result) },
        shortened: result.shortened,
        setupSkipped: false,
        waitFor: agentWait(result.agent, result.workspace),
        linked: result.workspace
      }
    case 'sent':
      return {
        kind: 'notice',
        notice: sentNotice(result),
        shortened: result.shortened,
        setupSkipped: result.clone.setupSkipped,
        waitFor: { agent: result.agent, workspace: result.workspace, awaited: `${result.branch} didn't appear`, lateMs: CLONE_LATE_MS, typed: true },
        linked: null
      }
    case 'linked':
      return noticeOnly({ tone: 'success', text: `${result.workspace.name} is already on ${result.branch}, so it's now this item's workspace.` }, result.workspace)
    case 'choose-repo':
      return { kind: 'choose', picker: changeRepo(pickerOf(result.repos)), message: result.message }
    case 'refused':
      return refusedOutcome(result)
  }
}

export function startAgentOutcome(result: StartAgentResult): StartOutcome {
  if (result.status === 'refused') return refusedOutcome(result)
  return {
    kind: 'notice',
    notice: { tone: 'success', text: `${result.agent} is starting in ${result.workspace.name}.` },
    shortened: result.shortened,
    setupSkipped: false,
    waitFor: agentWait(result.agent, result.workspace),
    linked: null
  }
}

function agentWait(agent: string, workspace: WorkspaceRef): Waiting {
  return { agent, workspace, awaited: `${agent} didn't start`, lateMs: LATE_MS, typed: false }
}

export function readyNotice(branch: string, agent: string): StartNotice {
  return { tone: 'success', text: `${branch} is open, and ${agent} is starting with the item's details.` }
}

export function workingNotice(agent: string): StartNotice {
  return { tone: 'success', text: `${agent} is working on it.` }
}

export function lateNotice(itemId: number, waiting: Waiting): StartNotice {
  const terminal = waiting.typed ? `the terminal "ADO #${itemId}"` : `${waiting.agent}'s terminal`
  return { tone: 'neutral', text: `Sent to Orca. If ${waiting.awaited}, ${terminal} in ${waiting.workspace.name} shows why.`, show: waiting.workspace }
}

export const REPO_LABELS = {
  repo: 'Repository',
  change: 'Change repo',
  choose: 'Choose a repository',
  clone: 'Clone from Azure DevOps…',
  project: 'Project',
  chooseProject: 'Choose a project',
  cloneRepo: 'Repository to clone',
  reading: 'Reading the repository list…',
  noRepos: 'No repositories are in Orca on this computer yet. Clone one from Azure DevOps.',
  emptyProject: 'This project has no repositories to clone.',
  hints: { pr: 'linked pull request', last: 'last used' },
  notInOrca: 'in the project folder, added to Orca on start',
  also: 'Also work in',
  alsoNote: 'Each gets a worktree on the same branch, and the agent is told where they are.'
} as const

export const CLONE_VALUE = 'clone'

/** `also`: the other repositories ticked to work in, each in a worktree on the same branch. */
export type Picker =
  | { mode: 'known'; repos: StartRepos; key: string; also: string[] }
  | { mode: 'list'; repos: StartRepos; key: string | null; also: string[] }
  | { mode: 'clone'; repos: StartRepos; targets: CloneTargets | 'loading' | { error: string }; projectId: string | null; repoId: string | null }

type ClonePicker = Extract<Picker, { mode: 'clone' }>

interface Option { value: string; label: string }

const HIDDEN = /[\p{Cc}\p{Cf}]/gu

const HINTS: Partial<Record<RepoSource, string>> = REPO_LABELS.hints

export function shownText(text: string): string {
  return text.replace(HIDDEN, '')
}

function rowLabel(repo: StartRepo): string {
  const hints = [HINTS[repo.source], repo.notInOrca ? REPO_LABELS.notInOrca : undefined].filter(Boolean)
  return `${shownText(repo.name)} · ${shownText(repo.detail)}${hints.length > 0 ? ` (${hints.join(', ')})` : ''}`
}

function cloning(repos: StartRepos): ClonePicker {
  const targets = 'problem' in repos.clone ? { error: repos.clone.problem } : 'loading'
  return { mode: 'clone', repos, targets, projectId: null, repoId: null }
}

function listedTargets(picker: ClonePicker): CloneTargets | null {
  return picker.targets !== 'loading' && 'projects' in picker.targets ? picker.targets : null
}

function projectIn(picker: ClonePicker, projectId: string | null): CloneProject | undefined {
  return listedTargets(picker)?.projects.find(project => project.id === projectId)
}

export function pickerOf(repos: StartRepos): Picker {
  const selected = repos.repos.find(repo => repo.key === repos.selected)
  if (selected) return { mode: 'known', repos, key: selected.key, also: ticked(repos, selected.key) }
  return repos.repos.length === 0 ? cloning(repos) : { mode: 'list', repos, key: null, also: [] }
}

function ticked(repos: StartRepos, key: string): string[] {
  return (repos.also?.[key] ?? []).filter(other => other !== key && repos.repos.some(repo => repo.key === other)).slice(0, MAX_SIBLING_REPOS)
}

export function repoOptions(repos: StartRepos): Option[] {
  return [...repos.repos.map(repo => ({ value: repo.key, label: rowLabel(repo) })), { value: CLONE_VALUE, label: REPO_LABELS.clone }]
}

export function repoSummary(picker: Extract<Picker, { mode: 'known' }>): string {
  const repo = picker.repos.repos.find(row => row.key === picker.key)
  return repo ? rowLabel(repo) : ''
}

export function changeRepo(picker: Picker): Picker {
  return picker.mode === 'known' ? { mode: 'list', repos: picker.repos, key: picker.key, also: picker.also } : picker
}

export function chooseRepo(picker: Picker, value: string): Picker {
  if (value === CLONE_VALUE) return picker.mode === 'clone' ? picker : cloning(picker.repos)
  if (!picker.repos.repos.some(repo => repo.key === value)) return picker
  if (picker.mode === 'list' && picker.key === value) return picker
  const also = picker.mode !== 'clone' && picker.key === value ? picker.also : ticked(picker.repos, value)
  return { mode: 'list', repos: picker.repos, key: value, also }
}

export function toggleAlso(picker: Picker, value: string): Picker {
  if (picker.mode === 'clone' || picker.key === null || value === picker.key || !picker.repos.repos.some(repo => repo.key === value)) return picker
  if (picker.also.includes(value)) return { ...picker, also: picker.also.filter(key => key !== value) }
  return picker.also.length >= MAX_SIBLING_REPOS ? picker : { ...picker, also: [...picker.also, value] }
}

/** The other repositories that can be ticked, with whether each is. Empty until a repository is picked. */
export function alsoOptions(picker: Picker): (Option & { checked: boolean })[] {
  if (picker.mode === 'clone' || picker.key === null) return []
  return picker.repos.repos.filter(repo => repo.key !== picker.key).map(repo => ({ value: repo.key, label: rowLabel(repo), checked: picker.also.includes(repo.key) }))
}

export function alsoOf(picker: Picker): string[] {
  return picker.mode === 'clone' ? [] : picker.also.filter(key => key !== picker.key)
}

export function withTargets(picker: Picker, targets: CloneTargets | { error: string }): Picker {
  return picker.mode === 'clone' && picker.targets === 'loading' ? { ...picker, targets } : picker
}

export function chooseProject(picker: Picker, projectId: string): Picker {
  if (picker.mode !== 'clone') return picker
  return projectIn(picker, projectId) ? { ...picker, projectId, repoId: null } : picker
}

export function chooseCloneRepo(picker: Picker, repoId: string): Picker {
  if (picker.mode !== 'clone' || !projectIn(picker, picker.projectId)?.repos.some(repo => repo.id === repoId)) return picker
  return { ...picker, repoId }
}

export function projectOptions(picker: Picker): Option[] {
  if (picker.mode !== 'clone') return []
  return (listedTargets(picker)?.projects ?? []).map(project => ({ value: project.id, label: shownText(project.name) }))
}

export function cloneRepoOptions(picker: Picker): Option[] {
  if (picker.mode !== 'clone') return []
  return (projectIn(picker, picker.projectId)?.repos ?? []).map(repo => ({ value: repo.id, label: shownText(repo.name) }))
}

export function pickOf(picker: Picker): RepoPick | null {
  if (picker.mode !== 'clone') return picker.key === null ? null : { kind: 'orca', key: picker.key }
  if ('problem' in picker.repos.clone || picker.projectId === null || picker.repoId === null) return null
  return { kind: 'clone', projectId: picker.projectId, repoId: picker.repoId }
}

function unlistedNote(more: number): string | null {
  if (more === 0) return null
  if (more === 1) return "1 more repository isn't listed. Clone it yourself and add it to Orca."
  return `${more} more repositories aren't listed. Clone them yourself and add them to Orca.`
}

export function cloneNote(picker: Picker): string | null {
  if (picker.mode !== 'clone') return null
  const clone = picker.repos.clone
  if ('problem' in clone) return clone.problem
  if (picker.targets === 'loading') return null
  if ('error' in picker.targets) return picker.targets.error
  const project = projectIn(picker, picker.projectId)
  if (project?.repos.length === 0) return REPO_LABELS.emptyProject
  const repo = project?.repos.find(row => row.id === picker.repoId)
  if (repo) return shownText(`Clones into ${clone.folder}/${repo.name}`)
  return unlistedNote(picker.targets.more)
}
