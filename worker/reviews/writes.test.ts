import { assert, test } from 'orca/testing'
import type { AutoCompleteOptions } from '../../src/shared/prs'
import type { CompleteInput, CompleteResult, ReviewKey } from '../../src/shared/reviews'
import type { OrgStatus } from '../../src/shared/types'
import { createAdoHttp } from '../ado/http'
import { json, ORG, ORG_URL, PROJECT, REPO, type AdoCall } from '../boards/fake-ado'
import { isEvaluations, ME } from '../prs/fake-prs'
import { fakeReviews } from './fake-reviews'
import { createReviews } from './service'
import { COMPLETE_REREADS, createReviewWrites } from './writes'

const KEY: ReviewKey = { org: ORG, projectId: PROJECT, repoId: REPO, prId: 4110 }
const SEEN = '4110a2000000000000000000000000000000a002'
const DEFAULTS: AutoCompleteOptions = { mergeStrategy: 'squash', deleteSourceBranch: true, transitionWorkItems: false }
const INPUT: CompleteInput = { ...KEY, ...DEFAULTS, sourceCommit: SEEN, message: '  Merged PR 4110: Harden the login redirect  ' }
const COMPLETED: CompleteResult = { ok: true, message: 'Completed.', outcome: 'completed' }
const PENDING: CompleteResult = { ok: true, message: 'Completing… Azure DevOps is still merging.', warn: true, outcome: 'pending' }

const isPrPatch = (call: AdoCall) => call.method === 'PATCH' && call.path.endsWith('/pullrequests/4110')
const isPermission = (call: AdoCall) => call.method === 'GET' && call.path.startsWith(`/${ORG}/_apis/permissions/`)
const writesIn = (calls: readonly AdoCall[]) => calls.filter(call => call.method !== 'GET')

function status(): OrgStatus {
  return {
    org: ORG,
    url: ORG_URL,
    method: 'pat',
    state: 'connected',
    account: { adoId: ME, uniqueName: 'alex@contoso.com', displayName: 'Alex Contoso', tenantId: null, objectId: null },
    tokenStore: { kind: 'orca-secrets' },
    boards: null,
    codeProjects: 'all'
  }
}

/** Each PATCH leaves the pull request as `after` says, and each later read moves it along `reads`. */
function harness(reads: readonly Record<string, unknown>[] = [{ status: 'completed' }]) {
  const ado = fakeReviews()
  const http = createAdoHttp({ fetch: ado.fetch, authHeader: async () => 'Bearer test-credential', sleep: async () => {} })
  const orgs = [status()]
  const reviews = createReviews({ http, orgs: async () => structuredClone(orgs), now: () => 0 })
  reviews.onOrgs(structuredClone(orgs))
  const refreshed: string[] = []
  const slept: number[] = []
  const writes = createReviewWrites({
    http,
    reviews,
    settings: { autoComplete: () => DEFAULTS },
    after: org => refreshed.push(org),
    sleep: async ms => {
      slept.push(ms)
      Object.assign(ado.review.pr!, later.shift() ?? {})
    }
  })
  const later = [...reads]
  ado.on(isPrPatch, () => json(200, { ...structuredClone(ado.review.pr), status: 'active', mergeStatus: 'queued' }))
  ado.on(isPermission, () => json(200, { count: 1, value: [false] }))
  return { ado, writes, reviews, refreshed, slept }
}

test('completeOptions offers the auto-complete settings, the default message and the bypass only when allowed', async () => {
  const { ado, writes } = harness()
  assert.deepEqual(await writes.completeOptions(KEY), {
    defaults: DEFAULTS,
    message: 'Merged PR 4110: Harden the login redirect',
    canBypass: false,
    sourceCommit: SEEN,
    target: 'main'
  })
  const asked = ado.calls.find(isPermission)!
  assert.equal(asked.query.get('tokens'), `repoV2/${PROJECT}/${REPO}/refs/heads/6d00610069006e00/`)
  ado.on(isPermission, () => json(200, { count: 1, value: [true] }))
  assert.equal((await writes.completeOptions(KEY)).canBypass, true)
  ado.on(isPermission, () => json(500, { message: 'boom' }))
  assert.equal((await writes.completeOptions(KEY)).canBypass, false)
})

test('complete sends the seen commit and the chosen options, trimmed, and reports Completed', async () => {
  const { ado, writes, refreshed, slept } = harness()
  assert.deepEqual(await writes.complete(INPUT), COMPLETED)
  const [patch] = writesIn(ado.calls)
  assert.deepEqual(patch.body, {
    status: 'completed',
    lastMergeSourceCommit: { commitId: SEEN },
    completionOptions: { ...DEFAULTS, mergeCommitMessage: 'Merged PR 4110: Harden the login redirect', bypassPolicy: false }
  })
  assert.deepEqual([slept.length, refreshed], [1, [ORG]])

  const bypass = harness()
  const answer = await bypass.writes.complete({ ...INPUT, mergeStrategy: 'rebase', deleteSourceBranch: false, message: '  ', bypass: { reason: '  hotfix for the outage ' } })
  assert.deepEqual(answer, COMPLETED)
  assert.deepEqual(writesIn(bypass.ado.calls)[0].body.completionOptions, {
    mergeStrategy: 'rebase',
    deleteSourceBranch: false,
    transitionWorkItems: false,
    bypassPolicy: true,
    bypassReason: 'hotfix for the outage'
  })
})

test('complete refuses without writing when the commit, reason or strategy is missing, or the pull request is a draft or closed', async () => {
  const cases: [Partial<CompleteInput> | ((h: ReturnType<typeof harness>) => void), string][] = [
    [{ sourceCommit: ' ' }, "Couldn't tell which commit this tab shows. Refresh, then complete again."],
    [{ bypass: { reason: '   ' } }, 'Give a reason for bypassing the branch policies.'],
    [{ mergeStrategy: 'toString' as never }, 'Pick a merge strategy.'],
    [h => (h.ado.review.pr!.isDraft = true), 'Publish this draft before completing it.'],
    [h => (h.ado.review.pr!.status = 'completed'), 'This pull request is no longer active.']
  ]
  for (const [change, message] of cases) {
    const h = harness()
    const input = typeof change === 'function' ? (change(h), INPUT) : { ...INPUT, ...change }
    assert.deepEqual(await h.writes.complete(input), { ok: false, message, outcome: 'refused' }, message)
    assert.deepEqual([writesIn(h.ado.calls), h.refreshed], [[], []], message)
  }
})

test('after the write, complete reads again until the merge lands, fails or time runs out', async () => {
  const later = harness([{}, {}, { status: 'completed' }])
  assert.deepEqual(await later.writes.complete(INPUT), COMPLETED)
  assert.equal(later.slept.length, 3)

  const conflicts = harness([{ mergeStatus: 'conflicts', mergeFailureMessage: 'TF401192: Conflicts in /src/auth/redirect.ts.' }])
  assert.deepEqual(await conflicts.writes.complete(INPUT), { ok: false, message: 'TF401192: Conflicts in /src/auth/redirect.ts.', outcome: 'refused' })
  const failed = harness([{ mergeStatus: 'rejectedByPolicy' }])
  assert.deepEqual(await failed.writes.complete(INPUT), { ok: false, message: "Azure DevOps couldn't merge this pull request.", outcome: 'refused' })

  const slow = harness([])
  assert.deepEqual(await slow.writes.complete(INPUT), PENDING)
  assert.deepEqual([slow.slept.length, slow.refreshed], [COMPLETE_REREADS, [ORG]])
  assert.equal(writesIn(slow.ado.calls).length, 1)
})

test("complete passes on Azure DevOps' refusal and still refreshes the list", async () => {
  const { ado, writes, refreshed } = harness()
  const refusal = 'TF401181: The pull request cannot be completed because the required policies have not been met.'
  ado.on(isPrPatch, () => json(400, { message: refusal }))
  assert.deepEqual(await writes.complete(INPUT), { ok: false, message: refusal, outcome: 'refused' })
  assert.deepEqual(refreshed, [ORG])
})

test('writes to one pull request run one at a time', async () => {
  const { ado, writes } = harness()
  let release!: () => void
  const held = new Promise<void>(resolve => (release = resolve))
  let patches = 0
  ado.on(isPrPatch, async () => {
    patches += 1
    if (patches === 1) await held
    ado.review.pr!.status = 'completed'
    return json(200, { ...structuredClone(ado.review.pr), status: 'completed' })
  })
  const first = writes.complete(INPUT)
  const second = writes.complete(INPUT)
  for (let turn = 0; turn < 50; turn++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(patches, 1)
  release()
  assert.deepEqual(await first, COMPLETED)
  assert.deepEqual(await second, { ok: false, message: 'This pull request is no longer active.', outcome: 'refused' })
  assert.equal(patches, 1)
})

test('cancelAutoComplete clears auto-complete by setting it to nobody, and says so when it was already off', async () => {
  const { ado, writes, refreshed } = harness()
  ado.review.pr!.autoCompleteSetBy = { id: ME }
  ado.on(isPrPatch, () => json(200, { ...structuredClone(ado.review.pr), autoCompleteSetBy: undefined }))
  assert.deepEqual(await writes.cancelAutoComplete(KEY), { ok: true, message: 'Auto-complete canceled.' })
  assert.deepEqual(writesIn(ado.calls).map(call => call.body), [{ autoCompleteSetBy: { id: '00000000-0000-0000-0000-000000000000' } }])
  assert.deepEqual(refreshed, [ORG])

  const off = harness()
  delete off.ado.review.pr!.autoCompleteSetBy
  assert.deepEqual(await off.writes.cancelAutoComplete(KEY), { ok: true, message: 'Auto-complete was already off.' })
  assert.deepEqual([writesIn(off.ado.calls), off.refreshed], [[], []])
})

test("cancelAutoComplete refuses on a closed pull request and passes on Azure DevOps' refusal", async () => {
  const closed = harness()
  Object.assign(closed.ado.review.pr!, { status: 'abandoned', autoCompleteSetBy: { id: ME } })
  assert.deepEqual(await closed.writes.cancelAutoComplete(KEY), { ok: false, message: 'This pull request is no longer active.' })
  assert.deepEqual([writesIn(closed.ado.calls), closed.refreshed], [[], []])

  const denied = harness()
  denied.ado.review.pr!.autoCompleteSetBy = { id: ME }
  denied.ado.on(isPrPatch, () => json(403, { message: 'TF401027: You need the Git Contribute permission.' }))
  assert.deepEqual(await denied.writes.cancelAutoComplete(KEY), { ok: false, message: 'TF401027: You need the Git Contribute permission.' })
  assert.deepEqual(denied.refreshed, [ORG])
})

test('cancelAutoComplete waits for a running complete and then finds the pull request closed', async () => {
  const { ado, writes } = harness()
  ado.review.pr!.autoCompleteSetBy = { id: ME }
  let release!: () => void
  const held = new Promise<void>(resolve => (release = resolve))
  ado.on(isPrPatch, async () => {
    await held
    ado.review.pr!.status = 'completed'
    return json(200, { ...structuredClone(ado.review.pr) })
  })
  const completing = writes.complete(INPUT)
  const canceling = writes.cancelAutoComplete(KEY)
  for (let turn = 0; turn < 50; turn++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(writesIn(ado.calls).length, 1)
  release()
  assert.deepEqual(await completing, COMPLETED)
  assert.deepEqual(await canceling, { ok: false, message: 'This pull request is no longer active.' })
  assert.equal(writesIn(ado.calls).length, 1)
})

test('setDraft publishes a draft and marks an active pull request as draft, and says when it already is', async () => {
  const publish = harness()
  publish.ado.review.pr!.isDraft = true
  assert.deepEqual(await publish.writes.setDraft({ ...KEY, draft: false }), { ok: true, message: 'Published — reviewers can vote now.' })
  assert.deepEqual(writesIn(publish.ado.calls).map(call => call.body), [{ isDraft: false }])
  assert.deepEqual(publish.refreshed, [ORG])

  const mark = harness()
  mark.ado.review.pr!.isDraft = false
  assert.deepEqual(await mark.writes.setDraft({ ...KEY, draft: true }), { ok: true, message: 'Marked as draft.' })
  assert.deepEqual(writesIn(mark.ado.calls).map(call => call.body), [{ isDraft: true }])
  assert.deepEqual(mark.refreshed, [ORG])

  const drafted = harness()
  drafted.ado.review.pr!.isDraft = true
  assert.deepEqual(await drafted.writes.setDraft({ ...KEY, draft: true }), { ok: true, message: 'Already a draft.' })
  const published = harness()
  published.ado.review.pr!.isDraft = false
  assert.deepEqual(await published.writes.setDraft({ ...KEY, draft: false }), { ok: true, message: 'Already published.' })
  assert.deepEqual([writesIn(drafted.ado.calls), drafted.refreshed, writesIn(published.ado.calls), published.refreshed], [[], [], [], []])
})

test("setDraft refuses on a closed pull request and passes on Azure DevOps' refusal", async () => {
  const closed = harness()
  Object.assign(closed.ado.review.pr!, { status: 'completed', isDraft: true })
  assert.deepEqual(await closed.writes.setDraft({ ...KEY, draft: false }), { ok: false, message: 'This pull request is no longer active.' })
  assert.deepEqual([writesIn(closed.ado.calls), closed.refreshed], [[], []])

  const denied = harness()
  denied.ado.review.pr!.isDraft = false
  denied.ado.on(isPrPatch, () => json(403, { message: 'TF401027: You need the Git Contribute permission.' }))
  assert.deepEqual(await denied.writes.setDraft({ ...KEY, draft: true }), { ok: false, message: 'TF401027: You need the Git Contribute permission.' })
  assert.deepEqual(denied.refreshed, [ORG])
})

test('setDraft waits for a running cancel auto-complete, then reads the pull request afresh', async () => {
  const { ado, writes } = harness()
  Object.assign(ado.review.pr!, { isDraft: false, autoCompleteSetBy: { id: ME } })
  let release!: () => void
  const held = new Promise<void>(resolve => (release = resolve))
  ado.on(isPrPatch, async call => {
    if ('autoCompleteSetBy' in (call.body as Record<string, unknown>)) {
      await held
      ado.review.pr!.isDraft = true
      delete ado.review.pr!.autoCompleteSetBy
    }
    return json(200, structuredClone(ado.review.pr))
  })
  const canceling = writes.cancelAutoComplete(KEY)
  const drafting = writes.setDraft({ ...KEY, draft: true })
  for (let turn = 0; turn < 50; turn++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(writesIn(ado.calls).length, 1)
  release()
  assert.deepEqual(await canceling, { ok: true, message: 'Auto-complete canceled.' })
  assert.deepEqual(await drafting, { ok: true, message: 'Already a draft.' })
  assert.equal(writesIn(ado.calls).length, 1)
})

test('edit changes only the title, trimmed, or only the description, and says which was saved', async () => {
  const title = harness()
  assert.deepEqual(await title.writes.edit({ ...KEY, title: '  Harden the login redirect for good  ' }), { ok: true, message: 'Title saved.' })
  assert.deepEqual(writesIn(title.ado.calls).map(call => call.body), [{ title: 'Harden the login redirect for good' }])
  assert.deepEqual(title.refreshed, [ORG])

  const description = harness()
  assert.deepEqual(await description.writes.edit({ ...KEY, description: '  Now with **tests**.\n' }), { ok: true, message: 'Description saved.' })
  assert.deepEqual(writesIn(description.ado.calls).map(call => call.body), [{ description: '  Now with **tests**.\n' }])
  assert.deepEqual(description.refreshed, [ORG])
})

test('edit refuses an empty or too long title, a too long description, both or neither field, and a closed pull request', async () => {
  const cases: [Record<string, unknown> | ((h: ReturnType<typeof harness>) => void), string][] = [
    [{ title: '   ' }, "The title can't be empty."],
    [{ title: 'x'.repeat(401) }, 'Keep the title to 400 characters or fewer.'],
    [{ description: 'x'.repeat(4001) }, 'Keep the description to 4,000 characters or fewer.'],
    [{ title: 'A', description: 'B' }, 'Change either the title or the description.'],
    [{}, 'Change either the title or the description.'],
    [h => (h.ado.review.pr!.status = 'abandoned'), 'This pull request is no longer active.']
  ]
  for (const [change, message] of cases) {
    const h = harness()
    const input = typeof change === 'function' ? (change(h), { ...KEY, title: 'New title' }) : { ...KEY, ...change }
    assert.deepEqual(await h.writes.edit(input as never), { ok: false, message }, message)
    assert.deepEqual([writesIn(h.ado.calls), h.refreshed], [[], []], message)
  }
  const longest = harness()
  assert.equal((await longest.writes.edit({ ...KEY, title: 'x'.repeat(400) })).ok, true)
  assert.equal((await longest.writes.edit({ ...KEY, description: 'x'.repeat(4000) })).ok, true)
})

test('edit says there is nothing to save when the field matches Azure DevOps, mentions, links and line ends included', async () => {
  const { ado, writes, reviews, refreshed } = harness()
  ado.review.pr!.description = 'Thanks @<9d1c2b3a-4444-4e5f-8a6b-7c8d9e0f1a2b>!\r\n\r\nSee [the notes](/docs/notes.md) and ![shot](../img/a.png).'
  const review = await reviews.open(KEY)
  assert.equal(review.rawDescription, ado.review.pr!.description)
  assert.notEqual(review.description, review.rawDescription)
  // A text box hands the description back with \n line ends.
  const typed = review.rawDescription.replace(/\r\n/g, '\n')
  assert.deepEqual(await writes.edit({ ...KEY, description: typed }), { ok: true, message: 'No changes to save.' })
  assert.deepEqual(await writes.edit({ ...KEY, title: ` ${ado.review.pr!.title} ` }), { ok: true, message: 'No changes to save.' })
  assert.deepEqual([writesIn(ado.calls), refreshed], [[], []])
})

test("edit passes on Azure DevOps' refusal and still refreshes the list", async () => {
  const { ado, writes, refreshed } = harness()
  ado.on(isPrPatch, () => json(403, { message: 'TF401027: You need the Git Contribute permission.' }))
  assert.deepEqual(await writes.edit({ ...KEY, title: 'New title' }), { ok: false, message: 'TF401027: You need the Git Contribute permission.' })
  assert.deepEqual(refreshed, [ORG])
})

const FAILED_BUILD = 'c2d3e4f5-6666-4b7c-9d8e-0f1a2b3c4d5e'
const isEvaluationPatch = (call: AdoCall) => call.method === 'PATCH' && call.path.includes('/_apis/policy/evaluations/')

/** A harness whose pull request has one failed build check, and whose re-queue answers with the queued record. */
function requeueHarness(evaluations: Record<string, unknown>[] = [failedBuild()]) {
  const h = harness()
  h.ado.on(isEvaluations, () => json(200, { count: evaluations.length, value: evaluations }))
  h.ado.on(isEvaluationPatch, () => json(200, { ...failedBuild(), status: 'queued' }))
  return h
}

function failedBuild(over: Record<string, unknown> = {}, context: Record<string, unknown> = { buildId: 4520 }): Record<string, unknown> {
  return {
    evaluationId: FAILED_BUILD,
    status: 'rejected',
    configuration: { isEnabled: true, isBlocking: true, type: { displayName: 'Build' }, settings: { buildDefinitionId: 42 } },
    context,
    ...over
  }
}

test('requeue re-reads the checks, runs the still failed build again with an empty PATCH, and refreshes the list', async () => {
  const { ado, writes, refreshed } = requeueHarness()
  assert.deepEqual(await writes.requeue({ ...KEY, evaluationId: FAILED_BUILD.toUpperCase() }), { ok: true, message: 'Build queued.' })
  const [patch, ...more] = writesIn(ado.calls)
  assert.equal(more.length, 0)
  assert.equal(patch.path, `/${ORG}/${PROJECT}/_apis/policy/evaluations/${FAILED_BUILD}`)
  assert.equal(patch.query.get('api-version'), '7.1-preview.1')
  assert.equal(patch.body, undefined)
  assert.equal(ado.calls.findIndex(isEvaluations) < ado.calls.indexOf(patch), true, 'checks are read before the PATCH')
  assert.deepEqual(refreshed, [ORG])

  const manual = requeueHarness([failedBuild({ status: 'queued' }, {})])
  assert.deepEqual(await manual.writes.requeue({ ...KEY, evaluationId: FAILED_BUILD }), { ok: true, message: 'Build queued.' })
})

test('requeue refuses a check that changed meanwhile, one that is not a build, and a closed pull request', async () => {
  const changed = 'This check changed. Refresh to see it.'
  const cases: [string, Record<string, unknown>[] | null, string, string][] = [
    ['gone', [], FAILED_BUILD, changed],
    ['running now', [failedBuild({ status: 'running' })], FAILED_BUILD, changed],
    ['queued with a build', [failedBuild({ status: 'queued' })], FAILED_BUILD, changed],
    ['passed', [failedBuild({ status: 'approved' })], FAILED_BUILD, changed],
    ['disabled', [failedBuild({ configuration: { isEnabled: false, type: { displayName: 'Build' }, settings: { buildDefinitionId: 42 } } })], FAILED_BUILD, changed],
    ['not a build', [failedBuild({ configuration: { isEnabled: true, type: { displayName: 'Minimum number of reviewers' }, settings: {} } })], FAILED_BUILD, changed],
    ['no id', [failedBuild()], '  ', changed],
    ['closed', null, FAILED_BUILD, 'This pull request is no longer active.']
  ]
  for (const [name, evaluations, evaluationId, message] of cases) {
    const h = requeueHarness(evaluations ?? [failedBuild()])
    if (evaluations === null) h.ado.review.pr!.status = 'completed'
    assert.deepEqual(await h.writes.requeue({ ...KEY, evaluationId }), { ok: false, message }, name)
    assert.deepEqual([writesIn(h.ado.calls), h.refreshed], [[], []], name)
  }
})

test("requeue passes on Azure DevOps' refusal and still refreshes the list", async () => {
  const { ado, writes, refreshed } = requeueHarness()
  ado.on(isEvaluationPatch, () => json(403, { message: 'TF401027: You need the Contribute to pull requests permission.' }))
  assert.deepEqual(await writes.requeue({ ...KEY, evaluationId: FAILED_BUILD }), { ok: false, message: 'TF401027: You need the Contribute to pull requests permission.' })
  assert.deepEqual(refreshed, [ORG])
})
