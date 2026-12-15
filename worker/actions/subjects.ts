import type { ActionTarget } from '../../src/shared/actions'
import type { LogChunk, RunState, RunSummary, RunView } from '../../src/shared/pipelines'
import type { PrSummary } from '../../src/shared/prs'
import type { FileDiff, PrReview, ReviewKey } from '../../src/shared/reviews'
import { messageOf } from '../../src/shared/messages'
import { MAX_SIBLING_REPOS, type StartRefused, type WorkItemDetails } from '../../src/shared/work'
import { mapLimit } from '../ado/limit'
import { branchName } from '../ado/pr-links'
import { toPrSummary, type RawPullRequest } from '../ado/pullrequests'
import {
  ACTION_NEEDS_REPO,
  actionRepoNotInOrca,
  CHECKOUT_FORK,
  NO_ITEM_WORKSPACE,
  NO_PROJECT,
  noRepoWorkspace,
  prNoWorkspace,
  REPO_GONE,
  REVIEW_PR_CLOSED,
  RUN_NO_REPO,
  RUN_NOT_A_BRANCH,
  runNoWorkspace
} from '../messages'
import { adoRemotes } from '../pipelines/open-file'
import { branchFor, runBranchFor } from '../workspace/arm'
import type { CreateGuard } from '../workspace/create-guard'
import { focusedWorkspace, isLocalWorkspace, listWorkspaces, type WorkspaceEntry } from '../workspace/focused'
import { createItemWorkspace, launchItemAgent, projectIdOf, refuse, refusedBy, type Created, type LaunchDeps } from '../workspace/launch'
import type { PendingLinks } from '../workspace/pending'
import type { RemoteSets } from '../workspace/remotes'
import { workspacesOfRepo, type RepoWorkspace } from '../workspace/repo-workspaces'
import { localRepos, type LocalRepo } from '../workspace/repo-candidates'
import { projectOf } from '../workspace/repo-for-item'
import { siblingsOf, type Sibling } from '../workspace/siblings'
import { workspaceOfItem } from '../workspace/start'
import { createSiblings, NO_EXTRAS } from '../workspace/start-siblings'
import { contextDirOf, contextFiles } from './context'
import { globMatches, type ActionDef, type PrWhen, type RunResult, type RunWhen, type Variables, type WorkItemWhen } from './definition'
import { MAX_DIFF_CONTEXT_BYTES, MAX_LINKED_ITEMS, MAX_RELATED_ITEMS, prContextFiles, type FileDiffText, type RelatedPr } from './pr-context'
import { FAILED_LOG_TAIL_LINES, fitLogs, MAX_FAILED_LOGS, runContextFiles, type FailedLog } from './run-context'

/** Where pull request and run data comes from; main wires these to the review and run services. */
export interface ObjectSources {
  myId: (org: string) => Promise<string | null>
  pullRequest: (key: ReviewKey) => Promise<RawPullRequest>
  review: (key: ReviewKey) => Promise<PrReview>
  fileDiff: (input: ReviewKey & { path: string }) => Promise<FileDiff>
  runView: (input: { org: string; projectId: string; buildId: number }) => Promise<RunView>
  runLog: (input: { org: string; projectId: string; buildId: number; logId: number; first?: number }) => Promise<LogChunk>
  defaultBranch: (org: string, projectId: string, repoId: string) => Promise<string | null>
}

export interface SubjectDeps extends LaunchDeps, ObjectSources {
  pending: PendingLinks
  remoteSets: RemoteSets
  creating: CreateGuard
  item: (org: string, id: number) => Promise<{ id: number; title: string }>
  details: (org: string, id: number, comments: boolean) => Promise<WorkItemDetails>
  me: (org: string) => Promise<string | null>
  branchTemplate: () => string
  runBranchTemplate: () => string
}

export interface CreatePlan { projectId: string; name: string; baseBranch?: string }

export type Where = { workspace: WorkspaceEntry } | { create: CreatePlan } | StartRefused

/** The repositories an agent works in besides its own workspace's: `here` names that one. */
export interface Repos { here: string; siblings: Sibling[] }

export interface Subject {
  objectId: string | number
  projectId: string | null
  projectPath: string | null
  /** The workspace actions would run in now; agent files are looked for there. */
  workspace: WorkspaceEntry | null
  applies(action: ActionDef): Promise<boolean>
  where(action: ActionDef): Promise<Where>
  variables(action: ActionDef, branch: string): Variables
  context(action: ActionDef): Promise<Record<string, string>>
  create(plan: CreatePlan): Promise<Created | StartRefused>
  /** The names of the other repositories the agent will work in, for the preview. */
  others(action: ActionDef): Promise<string[] | StartRefused>
  /** The other repositories' worktrees, made on the workspace's branch when `created`. */
  repos(action: ActionDef, workspace: WorkspaceEntry, created: boolean): Promise<Repos | StartRefused>
  launch(input: { workspaceId: string; agent: string; prompt: string }): Promise<{ terminalId: string } | StartRefused>
}

const OUTPUT_FILE = 'output.json'
const MAX_DIFF_FILES = 60
const READS_AT_ONCE = 4
const DEFAULT_NAMES = new Set(['main', 'master'])

const ALONE: Pick<Subject, 'others' | 'repos'> = {
  others: async () => [],
  repos: async () => ({ here: '', siblings: [] })
}

const RESULT_OF: Partial<Record<RunState, RunResult>> = {
  succeeded: 'succeeded',
  warning: 'partiallySucceeded',
  failed: 'failed',
  canceled: 'canceled'
}

export function subjectOf(deps: SubjectDeps, target: ActionTarget): Promise<Subject> {
  switch (target.kind) {
    case 'workItem':
      return itemSubject(deps, target)
    case 'pullRequest':
      return prSubject(deps, target)
    case 'run':
      return runSubject(deps, target)
  }
}

export function workspaceBranch(workspace: WorkspaceEntry): string {
  return branchName(workspace.branch ?? '') || workspace.name
}

export function applies(when: WorkItemWhen, { item, assignee }: WorkItemDetails, me: string | null): boolean {
  const named = (names: string[] | null, value: string) => names === null || names.some(name => name.toLowerCase() === value.toLowerCase())
  if (!named(when.type, item.type) || !named(when.state, item.state)) return false
  if (when.assignedToMe === null) return true
  const mine = me !== null && assignee !== null && assignee.uniqueName.toLowerCase() === me.toLowerCase()
  return mine === when.assignedToMe
}

export function prApplies(when: PrWhen, pr: PrSummary, myId: string | null): boolean {
  const globbed = (patterns: string[] | null, value: string) => patterns === null || patterns.some(pattern => globMatches(pattern, value))
  if (when.draft !== null && pr.isDraft !== when.draft) return false
  if (!globbed(when.repo, pr.repoName) || !globbed(when.target, pr.target)) return false
  if (when.role === null) return true
  if (myId === null) return false
  const me = myId.toLowerCase()
  return when.role === 'author' ? pr.createdBy.id.toLowerCase() === me : pr.reviewers.some(reviewer => reviewer.id.toLowerCase() === me)
}

export function runApplies(when: RunWhen, run: RunSummary): boolean {
  const globbed = (patterns: string[] | null, value: string) => patterns === null || patterns.some(pattern => globMatches(pattern, value))
  const result = RESULT_OF[run.state]
  if (when.result !== null && (result === undefined || !when.result.includes(result))) return false
  return globbed(when.pipeline, run.pipeline.name) && globbed(when.branch, run.branch)
}

function common(action: ActionDef, objectId: string | number, branch: string, org: string, project: string): Variables {
  const contextDir = contextDirOf(action.id, objectId)
  return { contextDir, outputFile: `${contextDir}/${OUTPUT_FILE}`, branch, org, project }
}

async function itemSubject(deps: SubjectDeps, { org, id, repo, also }: Extract<ActionTarget, { kind: 'workItem' }>): Promise<Subject> {
  const details = await deps.details(org, id, false)
  const listed = await listWorkspaces(deps.call)
  const workspace = await workspaceOfItem(deps, listed, { org, id }, async () => details.item)
  let local: LocalRepo[] = []
  let picked: LocalRepo | null = null
  let focusedId: string | null = null
  let projectId = workspace?.projectId ?? null
  if (!workspace && repo !== undefined) {
    local = await localRepos(deps, listed)
    picked = local.find(each => each.key === repo) ?? null
    focusedId = (await focusedWorkspace(deps.call, listed))?.id ?? null
    projectId = picked && projectIdOf(picked, focusedId)
  }
  const ref = { org, itemId: id }
  let me: Promise<string | null> | null = null
  let existing: Promise<Sibling[]> | null = null
  const linked = () => (existing ??= siblingsOf(deps, listed, ref))

  // A new workspace's other repositories: the ones ticked in the picker and those the action names, in Orca already.
  async function planned(action: ActionDef): Promise<{ reused: Sibling[]; inOrca: LocalRepo[] } | StartRefused> {
    const siblings = await linked()
    if (workspace || !picked) return { reused: siblings, inOrca: [] }
    const wanted = new Map<string, LocalRepo>()
    for (const key of also ?? []) {
      const found = local.find(each => each.key === key)
      if (!found) return refuse(REPO_GONE, 'warning')
      if (found.workspaces.length === 0 && !siblings.some(sibling => sibling.key === key)) return refuse(actionRepoNotInOrca(found.name), 'warning')
      wanted.set(key, found)
    }
    if (action.on === 'workItem') {
      for (const each of local) if (each.workspaces.length > 0 && action.repos.some(pattern => globMatches(pattern, each.name))) wanted.set(each.key, each)
    }
    wanted.delete(picked.key)
    const keys = [...wanted.keys()].slice(0, MAX_SIBLING_REPOS)
    const reused = siblings.filter(sibling => keys.includes(sibling.key))
    return { reused, inOrca: keys.filter(key => !reused.some(sibling => sibling.key === key)).map(key => wanted.get(key) as LocalRepo) }
  }

  return {
    objectId: id,
    projectId,
    projectPath: await projectPathOf(deps, projectId),
    workspace,
    async applies(action) {
      if (action.on !== 'workItem') return false
      const mine = action.when.assignedToMe === null ? null : await (me ??= deps.me(org).catch(() => null))
      return applies(action.when, details, mine)
    },
    async where(action) {
      if (workspace) return { workspace }
      if (action.workspace === 'current') return refuse(NO_ITEM_WORKSPACE, 'warning')
      if (!picked) return refuse(ACTION_NEEDS_REPO, 'warning')
      if (!projectId) return refuse(NO_PROJECT, 'danger')
      return { create: { projectId, name: branchFor(deps.branchTemplate(), details.item) } }
    },
    variables: (action, branch) => ({
      ...common(action, id, branch, org, projectOf(details.item.url) ?? ''),
      'item.id': String(details.item.id),
      'item.type': details.item.type,
      'item.title': details.item.title,
      'item.url': details.item.url
    }),
    async context(action) {
      if (action.on !== 'workItem') return {}
      const full = action.context.includes('comments') ? await deps.details(org, id, true) : details
      const parentId = full.item.parentId
      const parent = action.context.includes('parent') && parentId ? await deps.details(org, parentId, false).catch(() => null) : null
      return contextFiles(action.context, { details: full, parent })
    },
    create: plan => createItemWorkspace(deps, { projectId: plan.projectId, branch: plan.name, ref }),
    async others(action) {
      const plan = await planned(action)
      return 'status' in plan ? plan : [...plan.reused.map(sibling => sibling.repo), ...plan.inOrca.map(each => each.name)]
    },
    async repos(action, made, created) {
      const plan = await planned(action)
      if ('status' in plan) return plan
      const siblings = created
        ? await createSiblings(deps, { ref, branch: workspaceBranch(made), focusedId }, { ...NO_EXTRAS, ...plan })
        : plan.reused
      if ('status' in siblings) return siblings
      if (siblings.length === 0) return { here: '', siblings }
      const here = picked?.name ?? (await localRepos(deps, [made]))[0]?.name ?? made.name
      return { here, siblings }
    },
    launch: input => launchItemAgent(deps, { ...input, ref })
  }
}

async function prSubject(deps: SubjectDeps, { org, projectId: adoProject, repoId, prId }: Extract<ActionTarget, { kind: 'pullRequest' }>): Promise<Subject> {
  const key: ReviewKey = { org, projectId: adoProject, repoId, prId }
  const raw = await deps.pullRequest(key)
  const pr = toPrSummary(raw, org)
  const repo = await repoWorkspaces(deps, { org, project: pr.projectName, repo: pr.repoName })
  const onSource = raw.forkSource ? null : repo.on(pr.source)
  const projectId = (onSource ?? repo.home)?.workspace.projectId ?? null
  let myId: Promise<string | null> | null = null
  return {
    objectId: `pr-${prId}`,
    projectId,
    projectPath: await projectPathOf(deps, projectId),
    workspace: onSource?.workspace ?? null,
    async applies(action) {
      if (action.on !== 'pullRequest') return false
      const mine = action.when.role === null ? null : await (myId ??= deps.myId(org).catch(() => null))
      return prApplies(action.when, pr, mine)
    },
    async where(action) {
      if (!repo.home) return refuse(noRepoWorkspace(pr.repoName), 'warning')
      // A fork's branch isn't in this repository; a local branch of the same name holds other code.
      if (raw.forkSource) return refuse(CHECKOUT_FORK, 'warning')
      if (onSource) return { workspace: onSource.workspace }
      if (action.workspace === 'current') return refuse(prNoWorkspace(pr.source), 'warning')
      if (pr.status !== 'active') return refuse(REVIEW_PR_CLOSED, 'warning')
      if (!projectId) return refuse(NO_PROJECT, 'danger')
      return { create: { projectId, name: pr.source, baseBranch: `${repo.home.remote.remote}/${pr.source}` } }
    },
    variables: (action, branch) => ({
      ...common(action, `pr-${prId}`, branch, org, pr.projectName),
      'pr.id': String(pr.prId),
      'pr.title': pr.title,
      'pr.url': pr.url,
      'pr.source': pr.source,
      'pr.target': pr.target,
      'pr.repo': pr.repoName
    }),
    async context(action) {
      if (action.on !== 'pullRequest') return {}
      const review = await deps.review(key)
      const diff = action.context.includes('diff') ? await diffOf(deps, key, review) : null
      const linked = action.context.includes('linkedItems') ? await linkedOf(deps, review.pr) : []
      const related = action.context.includes('relatedPrs') ? await relatedOf(deps, review.pr) : []
      return prContextFiles(action.context, { review, diff, linked, related })
    },
    create: plan => createGuarded(deps, plan),
    ...ALONE,
    launch: input => launchAgent(deps, input)
  }
}

async function runSubject(deps: SubjectDeps, { org, projectId: adoProject, buildId }: Extract<ActionTarget, { kind: 'run' }>): Promise<Subject> {
  const view = await deps.runView({ org, projectId: adoProject, buildId })
  const built = await builtBranch(deps, org, adoProject, view.run)
  const run = { ...view.run, branch: built.branch }
  const repo = run.repository ? await repoWorkspaces(deps, { org, project: run.projectName, repo: run.repository.name }) : null
  const onBranch = repo?.on(run.branch) ?? null
  const projectId = (onBranch ?? repo?.home)?.workspace.projectId ?? null
  let fixBranch: Promise<string> | null = null
  const branchToFix = (repoId: string) =>
    (fixBranch ??= deps
      .defaultBranch(org, adoProject, repoId)
      .catch(() => null)
      .then(found => {
        const onDefault = found === null ? DEFAULT_NAMES.has(run.branch) : run.branch === found
        const naming = { pipeline: run.pipeline.name, runNumber: run.runNumber, runId: run.buildId, branch: run.branch }
        return onDefault ? runBranchFor(deps.runBranchTemplate(), naming) : run.branch
      }))
  return {
    objectId: `run-${buildId}`,
    projectId,
    projectPath: await projectPathOf(deps, projectId),
    workspace: onBranch?.workspace ?? null,
    applies: async action => action.on === 'run' && runApplies(action.when, run),
    async where(action) {
      if (!run.repository || !repo) return refuse(RUN_NO_REPO, 'warning')
      if (built.fork) return refuse(CHECKOUT_FORK, 'warning')
      if (run.branch.startsWith('refs/')) return refuse(RUN_NOT_A_BRANCH, 'warning')
      if (!repo.home) return refuse(noRepoWorkspace(run.repository.name), 'warning')
      if (action.workspace === 'current') return onBranch ? { workspace: onBranch.workspace } : refuse(runNoWorkspace(run.branch), 'warning')
      const wanted = await branchToFix(run.repository.id)
      const found = repo.on(wanted)
      if (found) return { workspace: found.workspace }
      if (!projectId) return refuse(NO_PROJECT, 'danger')
      return { create: { projectId, name: wanted, baseBranch: `${repo.home.remote.remote}/${run.branch}` } }
    },
    variables: (action, branch) => ({
      ...common(action, `run-${buildId}`, branch, org, run.projectName),
      'run.id': String(run.buildId),
      'run.number': run.runNumber,
      'run.pipeline': run.pipeline.name,
      'run.url': run.url,
      'run.branch': run.branch
    }),
    async context(action) {
      if (action.on !== 'run') return {}
      const read = action.context.includes('failedLogs') ? await failedLogsOf(deps, { org, projectId: adoProject, buildId }, view) : { logs: [], omitted: [] }
      const related = action.context.includes('relatedPrs') ? await runRelatedOf(deps, run) : null
      return runContextFiles(action.context, { view, logs: read.logs, omittedLogs: read.omitted, related })
    },
    create: plan => createGuarded(deps, plan),
    ...ALONE,
    launch: input => launchAgent(deps, input)
  }
}

/**
 * The branch a run built. A pull request build of Azure Repos names only its merge ref, so
 * the pull request's source branch is read; a fork's source can't be worked on here.
 */
async function builtBranch(deps: SubjectDeps, org: string, projectId: string, run: RunView['run']): Promise<{ branch: string; fork: boolean }> {
  if (!run.branch.startsWith('refs/pull/') || run.prId === null || !run.repository) return { branch: run.branch, fork: false }
  try {
    const raw = await deps.pullRequest({ org, projectId, repoId: run.repository.id, prId: run.prId })
    return { branch: toPrSummary(raw, org).source, fork: Boolean(raw.forkSource) }
  } catch (error) {
    deps.log(`Couldn't read pull request ${run.prId} of run ${run.buildId}: ${messageOf(error)}`)
    return { branch: run.branch, fork: false }
  }
}

/** The repository's local workspaces, worktrees and the focused one first. */
async function repoWorkspaces(
  deps: SubjectDeps,
  target: { org: string; project: string; repo: string }
): Promise<{ home: RepoWorkspace | null; on: (branch: string) => RepoWorkspace | null }> {
  const listed = await listWorkspaces(deps.call)
  const focused = await focusedWorkspace(deps.call, listed)
  const found = await workspacesOfRepo({ remotes: adoRemotes(deps.remoteSets), log: deps.log }, listed.filter(isLocalWorkspace), target)
  const rank = ({ workspace }: RepoWorkspace) => (workspace.kind === 'worktree' ? 0 : 2) + (workspace.id === focused?.id ? 0 : 1)
  const ranked = found.sort((a, b) => rank(a) - rank(b))
  return {
    home: ranked.find(each => each.workspace.projectId) ?? ranked[0] ?? null,
    on: branch => ranked.find(each => branchName(each.workspace.branch ?? '') === branch) ?? null
  }
}

async function projectPathOf(deps: SubjectDeps, projectId: string | null): Promise<string | null> {
  if (!projectId) return null
  const { projects }: { projects: { id: string; hostId: string | null; path: string }[] } = await deps.call('project.list')
  const project = projects.find(each => each.id === projectId)
  return project && isLocalWorkspace({ hostId: project.hostId } as WorkspaceEntry) ? project.path : null
}

async function createGuarded(deps: SubjectDeps, { projectId, name, baseBranch }: CreatePlan): Promise<Created | StartRefused> {
  const release = deps.creating.hold(name)
  try {
    return await deps.call('workspace.create', { projectId, name, ...(baseBranch ? { baseBranch } : {}), open: true })
  } catch (error) {
    return refusedBy(error)
  } finally {
    release()
  }
}

async function launchAgent(deps: SubjectDeps, input: { workspaceId: string; agent: string; prompt: string }): Promise<{ terminalId: string } | StartRefused> {
  let terminalId: string
  try {
    ;({ terminalId } = await deps.call('agent.launch', input))
  } catch (error) {
    return refusedBy(error)
  }
  deps.call('terminal.focus', { terminalId }).catch(() => undefined)
  return { terminalId }
}

async function diffOf(deps: SubjectDeps, key: ReviewKey, review: PrReview): Promise<{ files: FileDiffText[]; omitted: string[] }> {
  const wanted = review.files.slice(0, MAX_DIFF_FILES)
  const read = await mapLimit(wanted, READS_AT_ONCE, async (file): Promise<FileDiffText> => {
    try {
      const diff = await deps.fileDiff({ ...key, path: file.path })
      return { path: file.path, text: diff.text, message: diff.message }
    } catch (error) {
      return { path: file.path, text: null, message: `Could not read the diff: ${error instanceof Error ? error.message : String(error)}` }
    }
  })
  const files: FileDiffText[] = []
  const omitted = review.files.slice(MAX_DIFF_FILES).map(file => file.path)
  let used = 0
  for (const file of read) {
    const bytes = file.text === null ? 0 : Buffer.byteLength(file.text)
    if (used + bytes > MAX_DIFF_CONTEXT_BYTES) {
      omitted.push(file.path)
      continue
    }
    used += bytes
    files.push(file)
  }
  return { files, omitted }
}

async function linkedOf(deps: SubjectDeps, pr: PrSummary): Promise<{ id: number; title: string | null; url: string }[]> {
  const base = pr.url.split('/_git/')[0]
  return mapLimit(pr.workItemIds.slice(0, MAX_LINKED_ITEMS), READS_AT_ONCE, async id => ({
    id,
    title: await deps
      .item(pr.org, id)
      .then(item => item.title)
      .catch(() => null),
    url: `${base}/_workitems/edit/${id}`
  }))
}

/** The other pull requests linked to the pull request's work items, each listed once with the items it is for. */
async function relatedOf(deps: SubjectDeps, pr: PrSummary): Promise<RelatedPr[]> {
  const items = pr.workItemIds.slice(0, MAX_RELATED_ITEMS)
  const read = await mapLimit(items, READS_AT_ONCE, id =>
    deps.details(pr.org, id, false).catch(error => {
      deps.log(`Couldn't read work item ${id} for related pull requests: ${messageOf(error)}`)
      return null
    })
  )
  const found = new Map<string, RelatedPr>()
  read.forEach((details, at) => {
    for (const each of details?.prs ?? []) {
      if (each.url === pr.url || (each.prId === pr.prId && repoOfUrl(each.url) === pr.repoName)) continue
      const known = found.get(each.url)
      if (known) known.items.push(items[at])
      else found.set(each.url, { ...each, repo: repoOfUrl(each.url), items: [items[at]] })
    }
  })
  return [...found.values()]
}

async function runRelatedOf(deps: SubjectDeps, run: RunView['run']): Promise<RelatedPr[] | null> {
  if (run.prId === null || !run.repository) return null
  try {
    const review = await deps.review({ org: run.org, projectId: run.projectId, repoId: run.repository.id, prId: run.prId })
    return await relatedOf(deps, review.pr)
  } catch (error) {
    deps.log(`Couldn't read pull request ${run.prId} for related pull requests: ${messageOf(error)}`)
    return []
  }
}

function repoOfUrl(url: string): string | null {
  const match = /\/_git\/([^/]+)\/pullrequest\//i.exec(url)
  return match ? decodeURIComponent(match[1]) : null
}

async function failedLogsOf(
  deps: SubjectDeps,
  run: { org: string; projectId: string; buildId: number },
  view: RunView
): Promise<{ logs: FailedLog[]; omitted: string[] }> {
  const failures = view.failures.filter(failure => failure.logId !== null)
  const lineCounts = new Map(view.stages.flatMap(stage => stage.jobs.flatMap(job => job.steps.map(step => [step.id, step.logLines] as const))))
  const tailFrom = (total: number) => Math.max(1, total - FAILED_LOG_TAIL_LINES + 1)
  const omitted = failures.slice(MAX_FAILED_LOGS).map(failure => failure.path)
  const read = await mapLimit(failures.slice(0, MAX_FAILED_LOGS), READS_AT_ONCE, async (failure): Promise<FailedLog | string> => {
    const logId = failure.logId as number
    try {
      const known = lineCounts.get(failure.stepId) ?? null
      let chunk = await deps.runLog({ ...run, logId, ...(known ? { first: tailFrom(known) } : {}) })
      if (chunk.first + chunk.lines.length - 1 < chunk.total) chunk = await deps.runLog({ ...run, logId, first: tailFrom(chunk.total) })
      const lines = chunk.lines.slice(-FAILED_LOG_TAIL_LINES)
      return { path: failure.path, first: chunk.first + chunk.lines.length - lines.length, lines, total: chunk.total }
    } catch {
      return failure.path
    }
  })
  const fitted = fitLogs(read.filter((each): each is FailedLog => typeof each !== 'string'))
  return { logs: fitted.logs, omitted: [...read.filter((each): each is string => typeof each === 'string'), ...fitted.omitted, ...omitted] }
}

export function placeText(where: Exclude<Where, StartRefused>): string {
  if ('workspace' in where) return `In ${where.workspace.name}, on ${workspaceBranch(where.workspace)}`
  return where.create.baseBranch ? `New workspace on ${where.create.name}, from ${where.create.baseBranch}` : `New workspace on ${where.create.name}`
}
