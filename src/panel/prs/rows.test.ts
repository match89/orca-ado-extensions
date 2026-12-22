import { assert, test } from 'orca/testing'
import type { PrChecks, PrSummary } from '../../shared/prs'
import { NOW, prOf, reviewerOf, setOf } from './fixtures'
import { attentionThenNewest, commentChips, matchesSearch, needsApprove, needsAttention, needsAutoComplete, prKeyOf, prPlace, prsOfSets, statusChips, voteChips, waitingOn } from './rows'

const checks = (build: PrChecks['build'], policies: PrChecks['policies']): PrChecks => ({ build, policies })

const voted = (...votes: number[]) => votes.map((vote, index) => reviewerOf(`Reviewer ${index}`, vote))

const textsOf = (over: Partial<PrSummary>) => statusChips(prOf(1, over)).map(chip => `${chip.tone}:${chip.text}`)

test('statusChips gives merged or abandoned alone, else one chip per fact in draft, conflicts, build, policies, auto-complete order', () => {
  const everything: Partial<PrSummary> = { isDraft: true, autoComplete: true, mergeStatus: 'conflicts', checks: checks('failed', 'rejected'), reviewers: voted(-10, -5) }
  assert.deepEqual(textsOf({ ...everything, status: 'completed', closedAt: NOW }), ['success:merged'])
  assert.deepEqual(textsOf({ ...everything, status: 'abandoned', closedAt: NOW }), ['neutral:abandoned'])
  assert.deepEqual(textsOf(everything), ['neutral:draft', 'danger:conflicts', 'danger:✗ build', 'danger:✗ policies', 'accent:auto-complete'])
  assert.deepEqual(textsOf({ checks: checks('running', 'pending') }), ['warning:building', 'neutral:policies pending'])
  assert.deepEqual(textsOf({ checks: checks('succeeded', 'approved') }), ['success:✓ build', 'success:✓ policies'])
  assert.deepEqual(textsOf({ checks: checks('none', 'none') }), [])
  assert.deepEqual(textsOf({ reviewers: voted(-10, -5, 10) }), [], 'votes have their own chips')
  assert.deepEqual(textsOf({}), [])
})

test('voteChips counts approvals and rejections, flags waiting for the author, skips closed pull requests and approvals from declined reviewers', () => {
  const texts = (over: Partial<PrSummary>) => voteChips(prOf(1, over)).map(chip => `${chip.tone}:${chip.text}`)
  assert.deepEqual(texts({ reviewers: voted(10, 5, -10, -5, -5, 0) }), ['success:✓ 2 approved', 'danger:✗ 1 rejected', 'warning:waiting for author'])
  assert.deepEqual(texts({ reviewers: voted(10) }), ['success:✓ 1 approved'])
  assert.deepEqual(texts({ reviewers: [reviewerOf('Declined', 10, { hasDeclined: true }), ...voted(0)] }), [])
  assert.deepEqual(texts({ reviewers: voted(10, -10), status: 'completed', closedAt: NOW }), [])
  assert.deepEqual(texts({}), [])
})

test('commentChips gives one chip, a warning while threads are open and neutral when all are resolved, only on an active pull request', () => {
  const texts = (over: Partial<PrSummary>) => commentChips(prOf(1, over)).map(chip => `${chip.tone}:${chip.text}`)
  assert.deepEqual(texts({ comments: { open: 2, resolved: 3 } }), ['warning:💬 2 open · 3 resolved'])
  assert.deepEqual(texts({ comments: { open: 2, resolved: 0 } }), ['warning:💬 2 open'])
  assert.deepEqual(texts({ comments: { open: 0, resolved: 1 } }), ['neutral:1 resolved'])
  assert.deepEqual(texts({ comments: { open: 0, resolved: 0 } }), [])
  assert.deepEqual(texts({ comments: { open: 2, resolved: 3 }, status: 'completed', closedAt: NOW }), [])
  assert.deepEqual(texts({}), [])
})

test('a declined reviewer\'s rejection or wait still gives a chip, so a danger border always has one', () => {
  const declined = (vote: number) => prOf(1, { reviewers: [reviewerOf('Declined', vote, { hasDeclined: true })] })
  assert.deepEqual(voteChips(declined(-10)).map(chip => `${chip.tone}:${chip.text}`), ['danger:✗ 1 rejected'])
  assert.deepEqual(voteChips(declined(-5)).map(chip => `${chip.tone}:${chip.text}`), ['warning:waiting for author'])
  assert.equal(needsAttention(declined(-10)), true)
})

test('needsAttention looks for conflicts, a failed build, rejected policies or a rejecting or waiting vote on an active pull request', () => {
  const needing: Partial<PrSummary>[] = [
    { mergeStatus: 'conflicts' },
    { checks: checks('failed', 'none') },
    { checks: checks('none', 'rejected') },
    { reviewers: voted(-10) },
    { reviewers: voted(-5) }
  ]
  for (const over of needing) assert.equal(needsAttention(prOf(1, over)), true, JSON.stringify(over))
  assert.equal(needsAttention(prOf(1, { isDraft: true, checks: checks('running', 'pending'), reviewers: voted(0, 5, 10) })), false)
  assert.equal(needsAttention(prOf(1, { status: 'completed', closedAt: NOW, mergeStatus: 'conflicts', reviewers: voted(-10) })), false)
})

test('attentionThenNewest puts pull requests needing attention first, then active before closed, then newest, then highest id', () => {
  const prs = [
    prOf(1, { createdAt: NOW + 50, status: 'completed', closedAt: NOW }),
    prOf(2, { createdAt: NOW }),
    prOf(3, { createdAt: NOW + 10 }),
    prOf(4, { createdAt: NOW - 100, mergeStatus: 'conflicts' }),
    prOf(5, { createdAt: NOW }),
    prOf(6, { createdAt: NOW + 99, status: 'completed', closedAt: NOW, mergeStatus: 'conflicts' })
  ]
  assert.deepEqual([...prs].sort(attentionThenNewest).map(pr => pr.prId), [4, 3, 5, 2, 6, 1])
})

test('prsOfSets lists every pull request once, keyed by project, repository and id', () => {
  const shared = prOf(1)
  const sameIdElsewhere = prOf(1, { repoId: 'repo-api', repoName: 'fabrikam-api' })
  const prs = prsOfSets([setOf([shared, prOf(2)]), setOf([prOf(1, { title: 'Later copy' }), sameIdElsewhere])])
  assert.deepEqual(prs.map(prKeyOf), ['proj-web/repo-web/1', 'proj-web/repo-web/2', 'proj-web/repo-api/1'])
  assert.equal(prs[0].title, 'Change 1', 'the first copy wins')
  assert.deepEqual(prsOfSets([]), [])
})

test('waitingOn names required reviewers who have not voted or declined', () => {
  const reviewers = [
    reviewerOf('Ada Optional', 0),
    reviewerOf('Declined Required', 0, { isRequired: true, hasDeclined: true }),
    reviewerOf('Approved Required', 10, { isRequired: true }),
    reviewerOf('Rejected Required', -10, { isRequired: true }),
    reviewerOf('Author Required', -5, { isRequired: true }),
    reviewerOf('Grace Hopper', 0, { isRequired: true }),
    reviewerOf('Release Approvers', 0, { isRequired: true, isGroup: true })
  ]
  assert.equal(waitingOn(prOf(1, { reviewers })), 'waiting for Grace Hopper, Release Approvers')
  assert.equal(waitingOn(prOf(1, { reviewers: reviewers.slice(0, 5) })), null)
  assert.equal(waitingOn(prOf(1)), null)
  assert.equal(waitingOn(prOf(1, { reviewers, status: 'completed', closedAt: NOW })), null, 'a merged pull request waits for nobody')
  assert.equal(waitingOn(prOf(1, { reviewers, status: 'abandoned', closedAt: NOW })), null)
})

test('needsApprove and needsAutoComplete skip drafts, finished pull requests and ones already done', () => {
  const me = 'u-contoso'
  const mine = (vote: number) => reviewerOf('Ada Lovelace', vote, { id: 'U-Contoso' })
  assert.equal(needsApprove(prOf(1), me), true)
  assert.equal(needsApprove(prOf(1), null), true)
  assert.equal(needsApprove(prOf(1, { reviewers: [mine(5)] }), me), true)
  assert.equal(needsApprove(prOf(1, { reviewers: [reviewerOf('Grace Hopper', 10)] }), me), true)
  assert.equal(needsApprove(prOf(1, { reviewers: [mine(10)] }), me), false)
  assert.equal(needsApprove(prOf(1, { isDraft: true }), me), false)
  assert.equal(needsApprove(prOf(1, { status: 'completed', closedAt: NOW }), me), false)
  assert.equal(needsApprove(prOf(1, { status: 'abandoned', closedAt: NOW }), me), false)

  assert.equal(needsAutoComplete(prOf(1)), true)
  assert.equal(needsAutoComplete(prOf(1, { autoComplete: true })), false)
  assert.equal(needsAutoComplete(prOf(1, { isDraft: true })), false)
  assert.equal(needsAutoComplete(prOf(1, { status: 'completed', closedAt: NOW })), false)
  assert.equal(needsAutoComplete(prOf(1, { status: 'abandoned', closedAt: NOW })), false)
})

test('a pull request\'s place is its project and repository', () => {
  const api = prOf(2, { projectId: 'proj-tools', projectName: 'Contoso Tools', repoId: 'repo-tools-app', repoName: 'web-app' })
  assert.deepEqual(prPlace(api), { projectId: 'proj-tools', projectName: 'Contoso Tools', repoId: 'repo-tools-app', repoName: 'web-app' })
})

test('matchesSearch needs every word somewhere in the id, title, repository, branches or author, ignoring case', () => {
  const pr = prOf(4110, { title: 'Harden the login redirect', source: 'hotfix/1211', target: 'main', createdBy: { id: 'u-grace', name: 'Grace Hopper' } })
  assert.equal(matchesSearch(pr, '   '), true)
  assert.equal(matchesSearch(pr, 'LOGIN grace'), true)
  assert.equal(matchesSearch(pr, '!4110'), true)
  assert.equal(matchesSearch(pr, 'hotfix main'), true)
  assert.equal(matchesSearch(pr, 'login ada'), false)
})
