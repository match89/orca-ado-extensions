import { assert, test } from 'orca/testing'
import { createAdoHttp } from '../ado/http'
import { loadPrChips } from '../ado/pr-links'
import type { RawPullRequest } from '../ado/pullrequests'
import { fixture, json, ORG, PROJECT, type AdoCall } from '../boards/fake-ado'
import { createEntities } from '../data/entities'
import { commitsBy, commitsPrIdOf, fakePrs, isEvaluations, isMineActive, isMineCompleted, isMyTeams, isPrCommits, isPrWorkItems, isReviewList, isScanned, ME, PLATFORM, projectOf, YOU } from './fake-prs'
import { createPrSource } from './load'

const T0 = Date.parse('2026-11-05T09:00:00Z')
const MINUTE = 60_000
const PROJECTS = [
  { id: PROJECT, name: 'Fabrikam Web' },
  { id: PLATFORM, name: 'Fabrikam Platform' }
]

const RUNNING = { count: 1, value: [{ status: 'running', configuration: { type: { displayName: 'Build' }, settings: { buildDefinitionId: 42 } } }] }

function setup() {
  const ado = fakePrs()
  const clock = { now: T0 }
  const http = createAdoHttp({ fetch: ado.fetch, authHeader: async () => 'Bearer test-credential', sleep: async () => {} })
  const tables = createEntities(() => clock.now).of(ORG)
  return { ado, clock, http, tables, source: createPrSource(http, ORG, () => clock.now, tables, 2 * MINUTE) }
}

function listed(name: string): RawPullRequest[] {
  return fixture<{ value: RawPullRequest[] }>(name).value
}

function keyOf(raw: RawPullRequest): string {
  return `${raw.repository.project.id}/${raw.repository.id}/${raw.pullRequestId}`
}

function evaluatedPr(call: AdoCall): number {
  return Number(call.query.get('artifactId')?.split('/').at(-1))
}

test('a signal reaches every request of a full load', async () => {
  const { ado, source } = setup()
  const controller = new AbortController()
  const { mine, review } = await source.full(YOU, PROJECTS, true, controller.signal)

  assert.deepEqual(mine.map(pr => pr.prId), [4101, 4102, 4103, 4104, 4105, 4090, 4091])
  assert.deepEqual(review.map(pr => pr.prId), [4110, 4111])
  assert.deepEqual(
    [isMineActive, isMineCompleted, isReviewList, isPrWorkItems, isEvaluations].map(match => ado.count(match)),
    [2, 2, 2, 7, 7]
  )
  controller.abort()
  assert.ok(ado.calls.every(call => call.signal?.aborted), 'every request carried the signal')
})

test('a full load enriches my PRs: work items for all, checks for active ones only; PRs to review get checks only', async () => {
  const { source } = setup()
  const { mine, review } = await source.full(YOU, PROJECTS, true)
  const byId = new Map(mine.map(pr => [pr.prId, pr]))

  assert.deepEqual(byId.get(4101)?.workItemIds, [1204, 1207])
  assert.deepEqual(byId.get(4101)?.checks, { build: 'succeeded', policies: 'approved' })
  assert.deepEqual(byId.get(4090)?.workItemIds, [1198])
  assert.equal(byId.get(4090)?.checks, null)
  assert.ok(review.every(pr => pr.workItemIds.length === 0), 'PRs to review get no work items')
  assert.deepEqual(review.map(pr => pr.checks), [{ build: 'succeeded', policies: 'approved' }, { build: 'succeeded', policies: 'approved' }])
})

test('caches expire on the polling budget', async () => {
  const { ado, clock, source } = setup()
  ado.on(call => isEvaluations(call) && evaluatedPr(call) === 4102, () => json(200, RUNNING))
  const tally = () => [isMineActive, isMineCompleted, isReviewList, isPrWorkItems, isEvaluations].map(match => ado.count(match))
  const evaluated = () => ado.calls.filter(isEvaluations).map(evaluatedPr)
  await source.full(YOU, PROJECTS, true)
  assert.deepEqual(tally(), [2, 2, 2, 7, 7])

  clock.now += 2 * MINUTE
  await source.full(YOU, PROJECTS, true)
  assert.deepEqual(tally(), [4, 2, 4, 7, 8], 'at 2 minutes only the PR whose build runs is re-read')
  assert.deepEqual(evaluated().slice(7), [4102])

  clock.now += 3 * MINUTE
  await source.full(YOU, PROJECTS, true)
  assert.deepEqual(tally(), [6, 4, 6, 7, 9], 'completed lists last 5 minutes')

  clock.now += 5 * MINUTE
  await source.full(YOU, PROJECTS, true)
  assert.deepEqual(tally(), [8, 6, 8, 12, 10], 'work items of active PRs last 10 minutes')

  clock.now += 20 * MINUTE
  await source.full(YOU, PROJECTS, true)
  assert.deepEqual(tally(), [10, 8, 10, 17, 17], 'at 30 minutes every active PR is re-read')

  clock.now += 30 * MINUTE
  await source.full(YOU, PROJECTS, true)
  assert.deepEqual(tally(), [12, 10, 12, 24, 24], 'work items of completed PRs last an hour')

  const changed = listed('pull-requests-mine').map(raw =>
    raw.pullRequestId === 4101
      ? { ...raw, reviewers: raw.reviewers?.map((reviewer, index) => (index === 0 ? { ...reviewer, vote: 5 } : reviewer)) }
      : raw.pullRequestId === 4103
        ? { ...raw, lastMergeSourceCommit: { commitId: '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f' } }
        : raw
  )
  ado.on(isMineActive, call => json(200, { value: changed.filter(raw => raw.repository.project.id === projectOf(call)) }))
  clock.now += MINUTE
  await source.full(YOU, PROJECTS, true)
  assert.deepEqual(evaluated().slice(24).sort(), [4101, 4103], 'a vote change or a push re-reads that PR at once')
})

test('the completed list of a project is read at most every 5 minutes', async () => {
  const { ado, clock, source } = setup()
  const web = PROJECTS.slice(0, 1)
  const first = await source.full(YOU, web, false)
  for (const all of [false, true, false, true]) {
    clock.now += MINUTE
    const { mine } = await source.full(YOU, web, all)
    assert.deepEqual(mine.map(pr => pr.prId), first.mine.map(pr => pr.prId), 'its last results are kept in between')
  }
  assert.deepEqual([ado.count(isMineActive), ado.count(isMineCompleted)], [5, 1], 'not even Refresh re-reads it sooner')

  clock.now += MINUTE
  await source.full(YOU, web, false)
  assert.deepEqual([ado.count(isMineActive), ado.count(isMineCompleted)], [6, 2])
})

test('listed PRs and their checks land in the shared store', async () => {
  const { tables, source } = setup()
  await source.full(YOU, PROJECTS, true)
  const mine = listed('pull-requests-mine')
  const everyListed = [...mine, ...listed('pull-requests-completed'), ...listed('pull-requests-review')]
  assert.deepEqual(tables.prs.entries().map(([key]) => key).sort(), everyListed.map(keyOf).sort())
  assert.deepEqual(tables.prs.get(keyOf(mine[0]))?.value.sourceCommit, mine[0].lastMergeSourceCommit?.commitId)
  const active = [...mine, ...listed('pull-requests-review')]
  assert.deepEqual(tables.prChecks.entries().map(([key]) => key).sort(), active.map(keyOf).sort(), 'checks of my PRs and those to review')
  assert.deepEqual(tables.prChecks.get(keyOf(mine[0]))?.value, {
    build: 'succeeded',
    policies: 'approved',
    commit: mine[0].lastMergeSourceCommit?.commitId,
    reviewers: tables.prs.get(keyOf(mine[0]))?.value.reviewers
  })
  assert.deepEqual(tables.prWorkItems.get(keyOf(mine[0]))?.value, [1204, 1207])
})

test('checks read for a chip are reused by the PRs tab while fresh', async () => {
  const { ado, clock, http, tables, source } = setup()
  const refs = listed('pull-requests-mine').map(raw => ({ projectId: raw.repository.project.id, repoId: raw.repository.id, prId: raw.pullRequestId }))
  const chips = await loadPrChips(http, ORG, refs, tables, () => clock.now)
  assert.equal(chips.length, 5)
  assert.equal(ado.count(isEvaluations), 5)

  clock.now += MINUTE
  const { mine } = await source.full(YOU, PROJECTS, true)
  assert.equal(ado.count(isEvaluations), 7, 'only the PRs to review are read')
  assert.deepEqual(mine.find(pr => pr.prId === 4101)?.checks, { build: 'succeeded', policies: 'approved' })
})

test('reviews asks only for the to-review list of each project', async () => {
  const { ado, source } = setup()
  const review = await source.reviews(ME, PROJECTS, true)
  assert.deepEqual(review.map(pr => pr.prId), [4110, 4111])
  const lists = ado.calls.filter(call => !isMyTeams(call))
  assert.equal(lists.length, 2)
  assert.ok(lists.every(isReviewList))
  assert.deepEqual(
    lists.map(call => Object.fromEntries(call.query)),
    PROJECTS.map(() => ({ 'searchCriteria.reviewerId': ME, 'searchCriteria.status': 'active', $top: '100', 'api-version': '7.1' }))
  )
})

test('reviews also asks for the reviews of my teams in their own project, reading the teams every 30 minutes', async () => {
  const { ado, clock, source } = setup()
  const TEAM = 'c0ffee00-6666-4a7b-8c9d-0e1f2a3b4c5d'
  ado.on(isMyTeams, () =>
    json(200, { value: [{ id: TEAM, name: 'Web Team', projectId: PROJECT }, { id: 'elsewhere', name: 'Ops', projectId: 'not-a-code-project' }] })
  )
  const review = await source.reviews(ME, PROJECTS, true)
  assert.deepEqual(review.map(pr => pr.prId), [4110, 4111], 'a pull request in both lists shows once')
  const reviewers = (project: string) =>
    ado.calls.filter(call => isReviewList(call) && projectOf(call) === project).map(call => call.query.get('searchCriteria.reviewerId'))
  assert.deepEqual(reviewers(PROJECT), [ME, TEAM])
  assert.deepEqual(reviewers(PLATFORM), [ME])
  assert.deepEqual(source.myTeams(ME).map(team => team.id), [TEAM, 'elsewhere'])
  assert.deepEqual(source.myTeams('someone-else'), [])

  clock.now += 29 * MINUTE
  await source.reviews(ME, PROJECTS, false)
  assert.equal(ado.count(isMyTeams), 1)
  clock.now += 2 * MINUTE
  await source.reviews(ME, PROJECTS, false)
  assert.equal(ado.count(isMyTeams), 2)
})

test('reviews that name me still load when my teams cannot be read', async () => {
  const { ado, source } = setup()
  ado.on(isMyTeams, () => json(403, { message: 'Access denied.' }))
  assert.deepEqual((await source.reviews(ME, PROJECTS, true)).map(pr => pr.prId), [4110, 4111])
  assert.deepEqual(source.myTeams(ME), [])
})

test("others' active pull requests with a commit I authored join mine, marked contributed", async () => {
  const { ado, source } = setup()
  ado.on(call => isPrCommits(call) && commitsPrIdOf(call) === 4110, () => json(200, commitsBy({ name: 'Sam Fabrikam', email: 'sam@fabrikam.com' }, { name: 'A. C.', email: 'Alex@Contoso.com' })))

  const { mine } = await source.full(YOU, PROJECTS, true)
  assert.deepEqual(mine.filter(pr => pr.contributed).map(pr => pr.prId), [4110])
  assert.ok(mine.find(pr => pr.prId === 4110)?.checks, 'a contributed pull request is enriched like your own')
  assert.ok(mine.filter(pr => pr.prId !== 4110).every(pr => !pr.contributed))
  assert.deepEqual((await source.active(YOU, PROJECTS, true)).filter(pr => pr.contributed).map(pr => pr.prId), [4110], 'watched for notifications too')
})

test('a commit under my display name counts when its email differs', async () => {
  const { ado, source } = setup()
  ado.on(call => isPrCommits(call) && commitsPrIdOf(call) === 4111, () => json(200, commitsBy({ name: 'alex contoso', email: 'alex@home.example' })))
  const { mine } = await source.full(YOU, PROJECTS, true)
  assert.deepEqual(mine.filter(pr => pr.contributed).map(pr => pr.prId), [4111])
})

test("commit authors are read again only when a pull request's source commit moves", async () => {
  const { ado, source } = setup()
  await source.full(YOU, PROJECTS, true)
  assert.ok(ado.calls.filter(isScanned).every(call => call.query.get('searchCriteria.status') === 'active' && call.query.get('$top') === '200'))
  assert.deepEqual(ado.calls.filter(isPrCommits).map(commitsPrIdOf), [4110, 4111])

  await source.full(YOU, PROJECTS, true)
  assert.equal(ado.count(isPrCommits), 2)

  const moved = [...listed('pull-requests-mine'), ...listed('pull-requests-review')].filter(raw => raw.status === 'active').map(raw => (raw.pullRequestId === 4111 ? { ...raw, lastMergeSourceCommit: { commitId: 'f00d' } } : raw))
  ado.on(isScanned, call => json(200, { value: moved.filter(raw => raw.repository.project.id === projectOf(call)) }))
  await source.full(YOU, PROJECTS, true)
  assert.deepEqual(ado.calls.filter(isPrCommits).map(commitsPrIdOf), [4110, 4111, 4111])
})

test('my own pull requests are not read for commit authors, and unreadable commits leave a pull request out', async () => {
  const { ado, source } = setup()
  ado.on(isPrCommits, () => json(403, { message: 'Access denied.' }))
  const { mine } = await source.full(YOU, PROJECTS, true)
  assert.deepEqual(ado.calls.filter(isPrCommits).map(commitsPrIdOf), [4110, 4111])
  assert.ok(mine.every(pr => !pr.contributed))
})

test('a full load reads checks for active PRs to review, but not for drafts', async () => {
  const { ado, source } = setup()
  const review = listed('pull-requests-review').map(raw => (raw.pullRequestId === 4111 ? { ...raw, isDraft: true } : raw))
  ado.on(isReviewList, call => json(200, { value: review.filter(raw => raw.repository.project.id === projectOf(call)) }))
  const full = await source.full(YOU, PROJECTS, true)
  assert.deepEqual(ado.calls.filter(isEvaluations).map(evaluatedPr).filter(prId => prId > 4105), [4110])
  assert.deepEqual(full.review.map(pr => [pr.prId, pr.checks]), [[4110, { build: 'succeeded', policies: 'approved' }], [4111, null]])
})

test('reviews reads no checks, but shows those a full load read', async () => {
  const { ado, clock, source } = setup()
  assert.deepEqual((await source.reviews(ME, PROJECTS, true)).map(pr => pr.checks), [null, null])
  await source.full(YOU, PROJECTS, true)
  const read = ado.count(isEvaluations)

  clock.now += 40 * MINUTE
  const review = await source.reviews(ME, PROJECTS, true)
  assert.equal(ado.count(isEvaluations), read)
  assert.deepEqual(review.map(pr => pr.checks), [{ build: 'succeeded', policies: 'approved' }, { build: 'succeeded', policies: 'approved' }], 'even when due for a re-read')
})

test('refused checks leave PRs to review without them, and are not asked for again for 10 minutes', async () => {
  const { ado, clock, source } = setup()
  ado.on(isEvaluations, () => json(403, { message: 'Access denied.' }))
  const first = await source.full(YOU, PROJECTS, true)
  assert.ok(first.off.checks)
  assert.deepEqual(first.review.map(pr => pr.checks), [null, null])
  const refused = ado.count(isEvaluations)

  clock.now += 9 * MINUTE
  const second = await source.full(YOU, PROJECTS, true)
  assert.equal(ado.count(isEvaluations), refused)
  assert.deepEqual(second.review.map(pr => pr.checks), [null, null])

  clock.now += 2 * MINUTE
  await source.full(YOU, PROJECTS, true)
  assert.ok(ado.count(isEvaluations) > refused, 'asked again after the backoff')
})

test("a PR to review whose checks can't be read keeps what was read before, and the load goes on", async () => {
  const { ado, clock, source } = setup()
  await source.full(YOU, PROJECTS, true)
  ado.on(call => isEvaluations(call) && evaluatedPr(call) === 4111, () => json(500, { message: 'Server error.' }))

  clock.now += 40 * MINUTE
  const { mine, review } = await source.full(YOU, PROJECTS, true)
  assert.equal(mine.length, 7)
  assert.deepEqual(review.map(pr => [pr.prId, pr.checks]), [[4110, { build: 'succeeded', policies: 'approved' }], [4111, { build: 'succeeded', policies: 'approved' }]])
})

test('checks read for an older commit are not shown once the source commit moves', async () => {
  const { ado, source } = setup()
  await source.full(YOU, PROJECTS, true)
  const moved = listed('pull-requests-review').map(raw => (raw.pullRequestId === 4111 ? { ...raw, lastMergeSourceCommit: { commitId: 'f'.repeat(40) } } : raw))
  ado.on(isReviewList, call => json(200, { value: moved.filter(raw => raw.repository.project.id === projectOf(call)) }))

  const review = await source.reviews(ME, PROJECTS, true)
  assert.deepEqual(review.map(pr => [pr.prId, pr.checks]), [[4110, { build: 'succeeded', policies: 'approved' }], [4111, null]])
})

test('once checks are refused, PRs to review keep what was read before', async () => {
  const { ado, clock, source } = setup()
  await source.full(YOU, PROJECTS, true)
  ado.on(isEvaluations, () => json(403, { message: 'Access denied.' }))

  clock.now += 40 * MINUTE
  const { review } = await source.full(YOU, PROJECTS, true)
  assert.deepEqual(review.map(pr => pr.checks), [{ build: 'succeeded', policies: 'approved' }, { build: 'succeeded', policies: 'approved' }])
})
