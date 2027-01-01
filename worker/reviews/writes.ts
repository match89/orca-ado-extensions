import { messageOf } from '../../src/shared/messages'
import { MERGE_STRATEGY_LABELS, type AutoCompleteOptions } from '../../src/shared/prs'
import { MAX_PR_DESCRIPTION, MAX_PR_TITLE, type CompleteInput, type CompleteOptions, type CompleteResult, type PrEdit, type ReviewKey, type ReviewResult } from '../../src/shared/reviews'
import type { AdoHttp } from '../ado/http'
import { branchName } from '../ado/pr-links'
import { loadEvaluations, requeueOf } from '../ado/policy'
import { canBypassPolicy, requeueEvaluation, updatePullRequest } from '../ado/pr-writes'
import type { RawPullRequest } from '../ado/pullrequests'
import {
  AUTO_COMPLETE_ALREADY_OFF,
  AUTO_COMPLETE_CANCELED,
  BUILD_QUEUED,
  CHECK_CHANGED,
  COMPLETE_BAD_STRATEGY,
  COMPLETE_DRAFT,
  COMPLETE_NEEDS_REASON,
  COMPLETE_NO_COMMIT,
  COMPLETED,
  COMPLETING,
  DESCRIPTION_SAVED,
  DESCRIPTION_TOO_LONG,
  EDIT_NO_CHANGES,
  EDIT_ONE_FIELD,
  MERGE_CONFLICTS,
  MERGE_FAILED,
  PR_ALREADY_DRAFT,
  PR_ALREADY_PUBLISHED,
  PR_MARKED_DRAFT,
  PR_PUBLISHED,
  REVIEW_PR_CLOSED,
  TITLE_EMPTY,
  TITLE_SAVED,
  TITLE_TOO_LONG
} from '../messages'
import type { PrSettings } from '../prs/settings'
import type { Reviews } from './service'

export interface ReviewWrites {
  completeOptions(key: ReviewKey): Promise<CompleteOptions>
  complete(input: CompleteInput): Promise<CompleteResult>
  cancelAutoComplete(key: ReviewKey): Promise<ReviewResult>
  setDraft(input: ReviewKey & { draft: boolean }): Promise<ReviewResult>
  edit(input: ReviewKey & PrEdit): Promise<ReviewResult>
  requeue(input: ReviewKey & { evaluationId: string }): Promise<ReviewResult>
}

export interface ReviewWritesDeps {
  http: AdoHttp
  reviews: Pick<Reviews, 'pullRequest'>
  settings: Pick<PrSettings, 'autoComplete'>
  after: (org: string) => void
  sleep?: (ms: number) => Promise<void>
}

/** Completion merges in the background: read the pull request again this many times, this far apart. */
export const COMPLETE_REREADS = 5
export const COMPLETE_REREAD_MS = 2_000

/** Azure DevOps clears auto-complete when it is set by nobody. */
const NOBODY = '00000000-0000-0000-0000-000000000000'

export function createReviewWrites({ http, reviews, settings, after, sleep = wait }: ReviewWritesDeps): ReviewWrites {
  const queues = new Map<string, Promise<unknown>>()

  /** One write at a time per pull request, so a later write never overlaps a running one. */
  function serial<T>(key: ReviewKey, work: () => Promise<T>): Promise<T> {
    const id = JSON.stringify([key.org, key.projectId, key.repoId, key.prId])
    const run = (queues.get(id) ?? Promise.resolve()).then(work, work)
    const tail = run.catch(() => {})
    queues.set(id, tail)
    void tail.then(() => {
      if (queues.get(id) === tail) queues.delete(id)
    })
    return run
  }

  async function completeOptions(input: ReviewKey): Promise<CompleteOptions> {
    const key = keyOf(input)
    const raw = await reviews.pullRequest(key)
    const canBypass = await canBypassPolicy(http, key.org, key.projectId, key.repoId, raw.targetRefName)
    return {
      defaults: settings.autoComplete(),
      message: `Merged PR ${key.prId}: ${raw.title}`,
      canBypass,
      sourceCommit: typeof raw.lastMergeSourceCommit?.commitId === 'string' ? raw.lastMergeSourceCommit.commitId : null,
      target: branchName(raw.targetRefName)
    }
  }

  async function complete(input: CompleteInput): Promise<CompleteResult> {
    const key = keyOf(input)
    const sourceCommit = typeof input.sourceCommit === 'string' ? input.sourceCommit.trim() : ''
    if (sourceCommit === '') return refused(COMPLETE_NO_COMMIT)
    if (typeof input.mergeStrategy !== 'string' || !Object.hasOwn(MERGE_STRATEGY_LABELS, input.mergeStrategy)) return refused(COMPLETE_BAD_STRATEGY)
    const reason = input.bypass ? (typeof input.bypass.reason === 'string' ? input.bypass.reason.trim() : '') : null
    if (reason === '') return refused(COMPLETE_NEEDS_REASON)
    const message = typeof input.message === 'string' ? input.message.trim() : ''
    const options: AutoCompleteOptions = {
      mergeStrategy: input.mergeStrategy,
      deleteSourceBranch: input.deleteSourceBranch === true,
      transitionWorkItems: input.transitionWorkItems === true
    }
    const raw = await reviews.pullRequest(key)
    if (raw.status !== 'active') return refused(REVIEW_PR_CLOSED)
    if (raw.isDraft === true) return refused(COMPLETE_DRAFT)
    try {
      let seen = await updatePullRequest(http, key.org, key, {
        status: 'completed',
        lastMergeSourceCommit: { commitId: sourceCommit },
        completionOptions: {
          ...options,
          ...(message === '' ? {} : { mergeCommitMessage: message }),
          bypassPolicy: reason !== null,
          ...(reason === null ? {} : { bypassReason: reason })
        }
      })
      for (let read = 0; ; read++) {
        const known = outcomeOf(seen)
        if (known) return known
        if (read === COMPLETE_REREADS) return { ok: true, message: COMPLETING, warn: true, outcome: 'pending' }
        await sleep(COMPLETE_REREAD_MS)
        // A failed re-read doesn't undo the write; the tab reads again anyway.
        seen = await reviews.pullRequest(key).catch(() => seen)
      }
    } finally {
      after(key.org)
    }
  }

  async function cancelAutoComplete(input: ReviewKey): Promise<ReviewResult> {
    const key = keyOf(input)
    const raw = await reviews.pullRequest(key)
    if (raw.status !== 'active') return { ok: false, message: REVIEW_PR_CLOSED }
    if (!raw.autoCompleteSetBy) return { ok: true, message: AUTO_COMPLETE_ALREADY_OFF }
    try {
      await updatePullRequest(http, key.org, key, { autoCompleteSetBy: { id: NOBODY } })
    } finally {
      after(key.org)
    }
    return { ok: true, message: AUTO_COMPLETE_CANCELED }
  }

  async function setDraft(input: ReviewKey & { draft: boolean }): Promise<ReviewResult> {
    const key = keyOf(input)
    const draft = input.draft === true
    const raw = await reviews.pullRequest(key)
    if (raw.status !== 'active') return { ok: false, message: REVIEW_PR_CLOSED }
    if ((raw.isDraft === true) === draft) return { ok: true, message: draft ? PR_ALREADY_DRAFT : PR_ALREADY_PUBLISHED }
    try {
      await updatePullRequest(http, key.org, key, { isDraft: draft })
    } finally {
      after(key.org)
    }
    return { ok: true, message: draft ? PR_MARKED_DRAFT : PR_PUBLISHED }
  }

  async function edit(input: ReviewKey & PrEdit): Promise<ReviewResult> {
    const key = keyOf(input)
    const title = typeof input.title === 'string' ? input.title.trim() : null
    const description = typeof input.description === 'string' ? sameLines(input.description) : null
    if ((title === null) === (description === null)) return { ok: false, message: EDIT_ONE_FIELD }
    if (title === '') return { ok: false, message: TITLE_EMPTY }
    if (title !== null && title.length > MAX_PR_TITLE) return { ok: false, message: TITLE_TOO_LONG }
    if (description !== null && description.length > MAX_PR_DESCRIPTION) return { ok: false, message: DESCRIPTION_TOO_LONG }
    const raw = await reviews.pullRequest(key)
    if (raw.status !== 'active') return { ok: false, message: REVIEW_PR_CLOSED }
    const before = title !== null ? raw.title : raw.description
    if ((title ?? description) === sameLines(typeof before === 'string' ? before : '')) return { ok: true, message: EDIT_NO_CHANGES }
    try {
      await updatePullRequest(http, key.org, key, title !== null ? { title } : { description })
    } finally {
      after(key.org)
    }
    return { ok: true, message: title !== null ? TITLE_SAVED : DESCRIPTION_SAVED }
  }

  async function requeue(input: ReviewKey & { evaluationId: string }): Promise<ReviewResult> {
    const key = keyOf(input)
    const id = typeof input.evaluationId === 'string' ? input.evaluationId.trim().toLowerCase() : ''
    if (id === '') return { ok: false, message: CHECK_CHANGED }
    const raw = await reviews.pullRequest(key)
    if (raw.status !== 'active') return { ok: false, message: REVIEW_PR_CLOSED }
    // The tab's list may be old: run only a check that is still on this pull request and still may run again.
    const found = (await loadEvaluations(http, key.org, key)).find(evaluation => typeof evaluation.evaluationId === 'string' && evaluation.evaluationId.toLowerCase() === id)
    if (!found || requeueOf(found) === null) return { ok: false, message: CHECK_CHANGED }
    try {
      await requeueEvaluation(http, key.org, key.projectId, found.evaluationId as string)
    } finally {
      after(key.org)
    }
    return { ok: true, message: BUILD_QUEUED }
  }

  return {
    completeOptions,
    complete: input => serial(input, () => attempt(() => complete(input), message => refused(message))),
    cancelAutoComplete: input => serial(input, () => attempt(() => cancelAutoComplete(input), message => ({ ok: false, message }))),
    setDraft: input => serial(input, () => attempt(() => setDraft(input), message => ({ ok: false, message }))),
    edit: input => serial(input, () => attempt(() => edit(input), message => ({ ok: false, message }))),
    requeue: input => serial(input, () => attempt(() => requeue(input), message => ({ ok: false, message })))
  }
}

function outcomeOf(raw: RawPullRequest | null | undefined): CompleteResult | null {
  if (!raw || typeof raw !== 'object') return null
  if (raw.status === 'completed') return { ok: true, message: COMPLETED, outcome: 'completed' }
  if (raw.status === 'abandoned') return refused(REVIEW_PR_CLOSED)
  const failure = typeof raw.mergeFailureMessage === 'string' && raw.mergeFailureMessage.trim() !== '' ? raw.mergeFailureMessage.trim() : null
  if (raw.mergeStatus === 'conflicts') return refused(failure ?? MERGE_CONFLICTS)
  if (raw.mergeStatus === 'failure' || raw.mergeStatus === 'rejectedByPolicy') return refused(failure ?? MERGE_FAILED)
  return null
}

/** Text boxes hand back \n line ends; Azure DevOps may keep \r\n, which is the same text. */
function sameLines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

function keyOf(input: ReviewKey): ReviewKey {
  return { org: input.org, projectId: input.projectId, repoId: input.repoId, prId: input.prId }
}

async function attempt<T>(work: () => Promise<T>, failed: (message: string) => T): Promise<T> {
  try {
    return await work()
  } catch (error) {
    return failed(messageOf(error))
  }
}

function refused(message: string): CompleteResult {
  return { ok: false, message, outcome: 'refused' }
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
