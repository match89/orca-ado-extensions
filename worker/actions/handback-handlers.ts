import type { OrcaWorkerApi } from 'orca/worker'
import {
  SUMMARY_INDEX,
  sameTarget,
  type CreatePrInput,
  type Handback,
  type HandbackDraft,
  type HandbackResult,
  type HandbackTarget,
  type PrDraft,
  type PublishReviewInput,
  type ReviewDraft
} from '../../src/shared/handback'
import { messageOf } from '../../src/shared/messages'
import type { AdoHttp } from '../ado/http'
import { branchName } from '../ado/pr-links'
import { branchExists, createPullRequest, repositoryOf, toPrSummary, type RepoRef } from '../ado/pullrequests'
import {
  HANDBACK_BUSY,
  HANDBACK_CHANGED,
  HANDBACK_GONE,
  HANDBACK_NO_BRANCH,
  HANDBACK_NO_REMOTE,
  HANDBACK_WORKSPACE_GONE,
  handbackReadyBody,
  handbackReadyTitle,
  NO_TARGET_BRANCH,
  NOTHING_CHOSEN,
  prCreated,
  pushFirst,
  reviewPartly,
  reviewPublished,
  SAME_BRANCH,
  targetMissing
} from '../messages'
import type { CommentOptions, ReviewActions } from '../reviews/actions'
import { listWorkspaces, type HostCall, type WorkspaceEntry } from '../workspace/focused'
import type { RemoteSets } from '../workspace/remotes'
import { readHandback, setOutputAside, type HandbackFs, type HandbackRecord, type Handbacks } from './handback'
import { DISMISSED_FILE, MAX_PR_DESCRIPTION, MAX_PR_TITLE, PUBLISHED_FILE } from './output'

export interface HandbackDeps {
  handbacks: Handbacks
  fs: HandbackFs
  call: HostCall
  http: AdoHttp
  comment: (input: Parameters<ReviewActions['comment']>[0], options: CommentOptions) => ReturnType<ReviewActions['comment']>
  remoteSets: RemoteSets
  notify: (note: { title: string; body: string }) => Promise<unknown>
  log: (message: string) => void
}

export function registerHandbackHandlers(orca: OrcaWorkerApi, deps: HandbackDeps): void {
  const busy = new Set<string>()
  const once = async (id: string, work: () => Promise<HandbackResult>): Promise<HandbackResult> => {
    if (busy.has(id)) return refused(HANDBACK_BUSY)
    busy.add(id)
    try {
      return await work()
    } catch (error) {
      return refused(messageOf(error))
    } finally {
      busy.delete(id)
    }
  }
  orca.panels.handle('actions.handbacks', ({ target }) => listHandbacks(deps, target))
  orca.panels.handle('actions.publishReview', input => once(input.id, () => publishReview(deps, input)))
  orca.panels.handle('actions.createPr', input => once(input.id, () => createPr(deps, input)))
  orca.panels.handle('actions.dismissHandback', async ({ target, id }) => {
    const record = deps.handbacks.get(id)
    if (record && sameTarget(record.target, target) && !busy.has(id)) {
      await setOutputAside(deps.fs, record, DISMISSED_FILE).catch(error => deps.log(`Couldn't set a dismissed draft aside: ${messageOf(error)}`))
      await deps.handbacks.drop([id])
    }
    return { ok: true as const }
  })
  orca.events.on('agent.status.changed', status => {
    if (status.state !== 'done' || !status.workspaceId) return
    return detect(orca, deps, status.workspaceId).catch(error => deps.log(`Couldn't check for an agent's draft: ${messageOf(error)}`))
  })
}

async function detect(orca: OrcaWorkerApi, deps: HandbackDeps, workspaceId: string): Promise<void> {
  for (const record of deps.handbacks.inWorkspace(workspaceId)) {
    const state = await readHandback(deps.fs, record)
    if (state.status === 'ready' && record.seen !== state.hash) {
      await deps.handbacks.update(record.id, { seen: state.hash })
      await deps.notify({ title: handbackReadyTitle(record.actionTitle), body: handbackReadyBody(record.output, placeOf(record.target)) })
    }
    orca.panels.post('actions.handbackChanged', record.target)
  }
}

async function listHandbacks(deps: HandbackDeps, target: HandbackTarget): Promise<Handback[]> {
  const records = deps.handbacks.of(target)
  if (records.length === 0) return []
  const listed = new Map((await listWorkspaces(deps.call)).map(entry => [entry.id, entry]))
  await deps.handbacks.drop(records.filter(record => !listed.has(record.workspaceId)).map(record => record.id))
  const shown: Handback[] = []
  for (const record of records) {
    const workspace = listed.get(record.workspaceId)
    if (!workspace) continue
    const here = { ...record, workspacePath: workspace.path }
    const state = await readHandback(deps.fs, here)
    if (state.status === 'ready' && record.seen !== state.hash) await deps.handbacks.update(record.id, { seen: state.hash })
    const needsTarget = state.status === 'ready' && state.draft.kind === 'pullRequestDraft' && state.draft.targetBranch === null
    shown.push({
      id: record.id,
      actionTitle: record.actionTitle,
      output: record.output,
      workspace: { id: workspace.id, name: workspace.name },
      startedAt: record.startedAt,
      state,
      defaultTarget: needsTarget ? await defaultTarget(deps, here) : null
    })
  }
  return shown.sort((a, b) => b.startedAt - a.startedAt)
}

export interface Ready<D> { record: HandbackRecord; workspace: WorkspaceEntry; hash: string; draft: D; posted: number[] }

export async function readyDraft<D extends HandbackDraft>(
  deps: Pick<HandbackDeps, 'handbacks' | 'call' | 'fs'>,
  input: { target: HandbackTarget; id: string; hash: string },
  kind: D['kind']
): Promise<Ready<D> | HandbackResult> {
  const stored = deps.handbacks.get(input.id)
  if (!stored || stored.output !== kind || !sameTarget(stored.target, input.target)) return refused(HANDBACK_GONE)
  const workspace = (await listWorkspaces(deps.call)).find(entry => entry.id === stored.workspaceId)
  if (!workspace) return refused(HANDBACK_WORKSPACE_GONE)
  const record = { ...stored, workspacePath: workspace.path }
  const state = await readHandback(deps.fs, record)
  if (state.status !== 'ready') return refused(HANDBACK_GONE)
  if (state.hash !== input.hash) return refused(HANDBACK_CHANGED)
  return { record, workspace, hash: state.hash, draft: state.draft as D, posted: state.posted }
}

async function publishReview(deps: HandbackDeps, input: PublishReviewInput): Promise<HandbackResult> {
  const ready = await readyDraft<ReviewDraft>(deps, input, 'reviewComments')
  if ('status' in ready) return ready
  const { record, hash, draft } = ready
  const key = input.target
  const chosen: { index: number; text: string; path?: string; line?: number; side?: 'new' | 'old' }[] = []
  if (input.summary !== null) chosen.push({ index: SUMMARY_INDEX, text: input.summary })
  for (const { index, text } of input.comments) {
    const source = draft.comments[index]
    if (!source) return refused(HANDBACK_CHANGED)
    chosen.push({ index, text, path: source.file ?? undefined, line: source.line ?? undefined, side: source.side ?? undefined })
  }
  if (chosen.length === 0) return refused(NOTHING_CHOSEN)
  const posted = new Set(ready.posted)
  let general = 0
  for (const [done, each] of chosen.entries()) {
    if (posted.has(each.index)) continue
    const { index, ...comment } = each
    const result = await deps.comment({ org: key.org, projectId: key.projectId, repoId: key.repoId, prId: key.prId, ...comment }, { orGeneral: true })
    if (!result.ok) return done === 0 ? refused(result.message) : { status: 'partial', message: reviewPartly(done, chosen.length, result.message) }
    if (result.warn) general += 1
    posted.add(index)
    await deps.handbacks.update(record.id, { posted: { hash, indices: [...posted] } })
  }
  await finish(deps, record, PUBLISHED_FILE)
  return { status: 'done', message: reviewPublished(chosen.length, general) }
}

async function createPr(deps: HandbackDeps, input: CreatePrInput): Promise<HandbackResult> {
  const ready = await readyDraft<PrDraft>(deps, input, 'pullRequestDraft')
  if ('status' in ready) return ready
  const { record, workspace, draft } = ready
  const title = input.title.trim()
  const description = input.description.trim()
  const target = branchName(input.targetBranch.trim())
  if (title === '' || title.length > MAX_PR_TITLE) return refused(`Enter a title of 1 to ${MAX_PR_TITLE} characters.`)
  if (description.length > MAX_PR_DESCRIPTION) return refused(`Keep the description to ${MAX_PR_DESCRIPTION.toLocaleString('en-US')} characters or fewer.`)
  if (target === '') return refused(NO_TARGET_BRANCH)
  const source = branchName(workspace.branch ?? '')
  if (source === '') return refused(HANDBACK_NO_BRANCH)
  if (source === target) return refused(SAME_BRANCH)
  const org = input.target.org
  const repo = await repoOf(deps, workspace.path, org)
  if (!repo) return refused(HANDBACK_NO_REMOTE)
  if (!(await branchExists(deps.http, org, repo, source))) return refused(pushFirst(source))
  if (!(await branchExists(deps.http, org, repo, target))) return refused(targetMissing(target))
  const workItems = [...new Set([input.target.id, ...draft.workItems])]
  const created = toPrSummary(await createPullRequest(deps.http, org, repo, { source, target, title, description, draft: input.draft, workItems }), org)
  await finish(deps, record, PUBLISHED_FILE)
  return { status: 'done', message: prCreated(created.prId), url: created.url }
}

export async function finish(deps: Pick<HandbackDeps, 'handbacks' | 'fs' | 'log'>, record: HandbackRecord, name: string): Promise<void> {
  await deps.handbacks.drop([record.id])
  await setOutputAside(deps.fs, record, name).catch(error => deps.log(`Couldn't set a published draft aside: ${messageOf(error)}`))
}

async function defaultTarget(deps: HandbackDeps, record: HandbackRecord): Promise<string | null> {
  try {
    return (await repoOf(deps, record.workspacePath, record.target.org))?.defaultBranch ?? null
  } catch {
    return null
  }
}

async function repoOf(deps: HandbackDeps, workspacePath: string, org: string): Promise<RepoRef | null> {
  const remotes = (await deps.remoteSets(workspacePath)).ado.filter(remote => remote.org.toLowerCase() === org.toLowerCase())
  const remote = remotes.find(each => each.remote === 'origin') ?? remotes[0]
  return remote ? repositoryOf(deps.http, org, remote.project, remote.repo) : null
}

function placeOf(target: HandbackTarget): string {
  if (target.kind === 'project') return 'the Actions tab'
  if (target.kind === 'workItem') return `#${target.id}`
  if (target.kind === 'pullRequest') return `!${target.prId}`
  return `run ${target.buildId}`
}

export function refused(message: string): HandbackResult {
  return { status: 'refused', message }
}
