import type { OrcaWorkerApi } from 'orca/worker'
import {
  SUMMARY_INDEX,
  sameTarget,
  type CreatePrInput,
  type Handback,
  type HandbackDraft,
  type HandbackResult,
  type HandbackState,
  type HandbackTarget,
  type PrDraft,
  type PrPlace,
  type PrSpec,
  type PublishReviewInput,
  type ReviewDraft
} from '../../src/shared/handback'
import { messageOf } from '../../src/shared/messages'
import type { AdoHttp } from '../ado/http'
import { branchName } from '../ado/pr-links'
import { branchExists, createPullRequest, repositoryOf, toPrSummary, updatePullRequestDescription, type RepoRef } from '../ado/pullrequests'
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
  NO_PR_CHOSEN,
  NOTHING_CHOSEN,
  prOfRepo,
  prRepoNotFound,
  prsCreated,
  prsPartly,
  pushFirst,
  reviewPartly,
  reviewPublished,
  SAME_BRANCH,
  targetMissing
} from '../messages'
import type { CommentOptions, ReviewActions } from '../reviews/actions'
import { listWorkspaces, type HostCall, type WorkspaceEntry } from '../workspace/focused'
import type { LinkStore } from '../workspace/links'
import type { RemoteSets } from '../workspace/remotes'
import { localRepos } from '../workspace/repo-candidates'
import { siblingsOf } from '../workspace/siblings'
import { readHandback, setOutputAside, type HandbackFs, type HandbackRecord, type Handbacks, type PostedPr } from './handback'
import { DISMISSED_FILE, MAX_PR_DESCRIPTION, MAX_PR_TITLE, PUBLISHED_FILE } from './output'

export interface HandbackDeps {
  handbacks: Handbacks
  fs: HandbackFs
  call: HostCall
  http: AdoHttp
  comment: (input: Parameters<ReviewActions['comment']>[0], options: CommentOptions) => ReturnType<ReviewActions['comment']>
  remoteSets: RemoteSets
  links: Pick<LinkStore, 'siblings'>
  notify: (note: { title: string; body: string }) => Promise<unknown>
  log: (message: string) => void
  /** Takes a walkthrough's hand-back once its agent is done; walkthroughs show in the pull request tab, not with drafts. */
  walkthroughDone?: (record: HandbackRecord, state: HandbackState) => Promise<void>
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
    if (record.output === 'walkthrough') {
      await deps.walkthroughDone?.(record, state)
      continue
    }
    orca.panels.post('actions.handbackChanged', record.target)
  }
}

async function listHandbacks(deps: HandbackDeps, target: HandbackTarget): Promise<Handback[]> {
  const records = deps.handbacks.of(target).filter(record => record.output !== 'walkthrough')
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
    const places = state.status === 'ready' && state.draft.kind === 'pullRequestDraft' ? await prPlaces(deps, here, workspace, [...listed.values()], state.draft, state.hash) : null
    shown.push({
      id: record.id,
      actionTitle: record.actionTitle,
      output: record.output,
      workspace: { id: workspace.id, name: workspace.name },
      startedAt: record.startedAt,
      state,
      ...(places ? { places } : {})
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

/** A draft's pull request with the worktree it is opened from: the draft's own, or the item's worktree in the repository it names. */
interface Place { spec: PrSpec; repo: string; workspace: WorkspaceEntry | null }

async function placesOf(deps: HandbackDeps, record: HandbackRecord, workspace: WorkspaceEntry, listed: WorkspaceEntry[], draft: PrDraft): Promise<Place[]> {
  const own = (await localRepos(deps, [workspace]).catch(() => []))[0]?.name ?? workspace.name
  const named = draft.pullRequests.some(spec => spec.repo !== null)
  const siblings = named && record.target.kind === 'workItem' ? await siblingsOf(deps, listed, { org: record.target.org, itemId: record.target.id }) : []
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  return draft.pullRequests.map(spec => {
    if (spec.repo === null || same(spec.repo, own)) return { spec, repo: spec.repo ?? own, workspace }
    const sibling = siblings.find(each => each.workspace.id !== workspace.id && same(each.repo, spec.repo!))
    return { spec, repo: sibling?.repo ?? spec.repo, workspace: sibling?.workspace ?? null }
  })
}

function postedPrs(record: HandbackRecord, hash: string): PostedPr[] {
  return record.posted?.hash === hash ? (record.posted.prs ?? []) : []
}

async function prPlaces(deps: HandbackDeps, record: HandbackRecord, workspace: WorkspaceEntry, listed: WorkspaceEntry[], draft: PrDraft, hash: string): Promise<PrPlace[]> {
  const places = await placesOf(deps, record, workspace, listed, draft)
  const posted = postedPrs(record, hash)
  return Promise.all(
    places.map(async ({ spec, repo, workspace: entry }, index) => {
      const created = posted.find(pr => pr.index === index)
      return {
        repo,
        workspace: entry?.name ?? null,
        defaultTarget: entry && spec.targetBranch === null && !created ? await defaultTarget(deps, entry.path, record.target.org) : null,
        created: created ? { prId: created.prId, url: created.url } : null
      }
    })
  )
}

interface Planned { index: number; repo: string; ref: RepoRef; source: string; target: string; title: string; description: string; draft: boolean; workItems: number[] }

async function createPr(deps: HandbackDeps, input: CreatePrInput): Promise<HandbackResult> {
  const ready = await readyDraft<PrDraft>(deps, input, 'pullRequestDraft')
  if ('status' in ready) return ready
  const { record, workspace, hash, draft } = ready
  const org = input.target.org
  const places = await placesOf(deps, record, workspace, await listWorkspaces(deps.call), draft)
  const posted = postedPrs(record, hash)
  const chosen = [...new Map(input.pullRequests.map(choice => [choice.index, choice])).values()]
    .filter(choice => !posted.some(pr => pr.index === choice.index))
    .sort((a, b) => a.index - b.index)
  if (chosen.length === 0) return refused(NO_PR_CHOSEN)
  const many = places.length > 1
  const planned: Planned[] = []
  // Everything is checked before anything is created, so a mistake in one pull request creates none.
  for (const choice of chosen) {
    const place = places[choice.index]
    if (!place) return refused(HANDBACK_CHANGED)
    const problem = (message: string) => refused(many ? prOfRepo(place.repo, message) : message)
    const title = choice.title.trim()
    const description = choice.description.trim()
    const target = branchName(choice.targetBranch.trim())
    if (title === '' || title.length > MAX_PR_TITLE) return problem(`Enter a title of 1 to ${MAX_PR_TITLE} characters.`)
    if (description.length > MAX_PR_DESCRIPTION) return problem(`Keep the description to ${MAX_PR_DESCRIPTION.toLocaleString('en-US')} characters or fewer.`)
    if (target === '') return problem(NO_TARGET_BRANCH)
    if (!place.workspace) return refused(prRepoNotFound(place.repo))
    const source = branchName(place.workspace.branch ?? '')
    if (source === '') return problem(HANDBACK_NO_BRANCH)
    if (source === target) return problem(SAME_BRANCH)
    const ref = await repoOf(deps, place.workspace.path, org)
    if (!ref) return problem(HANDBACK_NO_REMOTE)
    if (!(await branchExists(deps.http, org, ref, source))) return problem(pushFirst(source))
    if (!(await branchExists(deps.http, org, ref, target))) return problem(targetMissing(target))
    const workItems = [...new Set([input.target.id, ...place.spec.workItems])]
    planned.push({ index: choice.index, repo: place.repo, ref, source, target, title, description, draft: choice.draft, workItems })
  }
  const prs = [...posted]
  const made: number[] = []
  for (const pr of planned) {
    try {
      const raw = await createPullRequest(deps.http, org, pr.ref, pr)
      const created = toPrSummary(raw, org)
      made.push(created.prId)
      prs.push({ index: pr.index, prId: created.prId, url: created.url, repoId: pr.ref.id, projectId: pr.ref.projectId, repo: pr.repo, description: pr.description })
      await deps.handbacks.update(record.id, { posted: { hash, indices: [], prs } })
    } catch (error) {
      if (prs.length === 0) return refused(many ? prOfRepo(pr.repo, messageOf(error)) : messageOf(error))
      await linkRelated(deps, org, prs)
      return { status: 'partial', message: prsPartly(made, planned.length, prOfRepo(pr.repo, messageOf(error))) }
    }
  }
  await linkRelated(deps, org, prs)
  if (prs.length >= places.length) await finish(deps, record, PUBLISHED_FILE)
  const first = prs.find(pr => pr.prId === made[0])
  return { status: 'done', message: prsCreated(made), ...(first ? { url: first.url } : {}) }
}

/** Ends each of the draft's pull requests with links to the others, so a reviewer finds the whole change. */
async function linkRelated(deps: HandbackDeps, org: string, prs: readonly PostedPr[]): Promise<void> {
  if (prs.length < 2) return
  for (const pr of prs) {
    const others = prs.filter(other => other !== pr).map(other => `- ${other.repo}: [!${other.prId}](${other.url})`)
    const description = [pr.description, `${RELATED_HEADING}\n${others.join('\n')}`].filter(Boolean).join('\n\n')
    if (description.length > MAX_PR_DESCRIPTION) {
      deps.log(`Pull request !${pr.prId} has no room to link the others.`)
      continue
    }
    await updatePullRequestDescription(deps.http, org, { id: pr.repoId, projectId: pr.projectId }, pr.prId, description).catch(error =>
      deps.log(`Couldn't link pull request !${pr.prId} to the others: ${messageOf(error)}`)
    )
  }
}

const RELATED_HEADING = 'Related pull requests:'

export async function finish(deps: Pick<HandbackDeps, 'handbacks' | 'fs' | 'log'>, record: HandbackRecord, name: string): Promise<void> {
  await deps.handbacks.drop([record.id])
  await setOutputAside(deps.fs, record, name).catch(error => deps.log(`Couldn't set a published draft aside: ${messageOf(error)}`))
}

async function defaultTarget(deps: HandbackDeps, workspacePath: string, org: string): Promise<string | null> {
  try {
    return (await repoOf(deps, workspacePath, org))?.defaultBranch ?? null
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
  if (target.kind === 'run') return `run ${target.buildId}`
  if (target.kind === 'release') return `release ${target.releaseId}`
  return 'the failed tests'
}

export function refused(message: string): HandbackResult {
  return { status: 'refused', message }
}
