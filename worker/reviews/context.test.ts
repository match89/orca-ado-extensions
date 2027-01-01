import { assert, test } from 'orca/testing'
import type { PrCheck, ReviewKey } from '../../src/shared/reviews'
import type { OrgStatus } from '../../src/shared/types'
import { createAdoHttp } from '../ado/http'
import { fixture, isFieldsBatch, json, ORG, ORG_URL, PROJECT, REPO, type AdoCall } from '../boards/fake-ado'
import { isEvaluations, isPrCommits, isPrWorkItems, ME } from '../prs/fake-prs'
import { fakeReviews } from './fake-reviews'
import { createReviews } from './service'

const KEY: ReviewKey = { org: ORG, projectId: PROJECT, repoId: REPO, prId: 4110 }
const BUILD = /\/_apis\/build\/builds\/(\d+)$/
const isBuildGet = (call: AdoCall) => call.method === 'GET' && BUILD.test(call.path)
const buildIdOf = (call: AdoCall) => Number(BUILD.exec(call.path)?.[1])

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

function harness(linked: number[] = []) {
  const ado = fakeReviews()
  ado.on(isPrWorkItems, () => json(200, { count: linked.length, value: linked.map(id => ({ id: String(id), url: `${ORG_URL}/_apis/wit/workItems/${id}` })) }))
  ado.on(isBuildGet, call => {
    const id = buildIdOf(call)
    return id === 4520 ? json(200, fixture('build-4520')) : json(404, { message: `TF: build ${id} was not found.` })
  })
  const http = createAdoHttp({ fetch: ado.fetch, authHeader: async () => 'Bearer test-credential', sleep: async () => {} })
  const reviews = createReviews({ http, orgs: async () => [status()], now: () => 0 })
  reviews.onOrgs([status()])
  return { ado, reviews }
}

const evaluation = (status: string, configuration: Record<string, unknown>, context: Record<string, unknown> | null = null) => ({ status, context, configuration })
const buildPolicy = (settings: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
  type: { displayName: 'Build' },
  isEnabled: true,
  isBlocking: true,
  settings: { buildDefinitionId: 12, ...settings },
  ...more
})

test('context reads the linked work items with their parents in two batches', async () => {
  const { ado, reviews } = harness([1207, 1205])
  ado.change(1207, {
    fields: { 'System.Description': '<p>Write <b>tests</b> first.</p>', 'Microsoft.VSTS.Common.AcceptanceCriteria': '<p>All green.</p>', 'System.TeamProject': 'Other Web' }
  })
  ado.change(1204, { fields: { 'System.Description': 'x'.repeat(5_000) } })
  const { workItems } = await reviews.context(KEY)
  assert.ok('value' in workItems, JSON.stringify(workItems))
  const [task, bug] = workItems.value
  assert.deepEqual(
    { ...task, parent: null },
    {
      id: 1207,
      type: 'Task',
      title: 'Write the filter tests',
      state: 'Active',
      url: `${ORG_URL}/Other%20Web/_workitems/edit/1207`,
      description: 'Write **tests** first.',
      acceptance: 'All green.',
      parent: null
    }
  )
  assert.deepEqual({ ...task.parent!, description: '' }, {
    id: 1204,
    type: 'User Story',
    title: 'Add vehicle search filters',
    state: 'Active',
    url: `${ORG_URL}/Fabrikam%20Web/_workitems/edit/1204`,
    description: ''
  })
  assert.ok(task.parent!.description.length > 0 && task.parent!.description.length < 2_100, `cut to ${task.parent!.description.length}`)
  assert.equal(bug.parent, null)
  assert.deepEqual([bug.id, bug.type, bug.description, bug.acceptance], [1205, 'Bug', '', ''])

  const batches = ado.calls.filter(isFieldsBatch)
  assert.deepEqual(batches.map(call => call.body.ids), [[1207, 1205], [1204]])
  assert.ok(batches[0].body.fields.includes('System.Parent'))
  assert.ok(!batches[1].body.fields.includes('System.Parent'), 'a parent is not followed further up')
})

test('context reads no parents when no item has one, and nothing more when none are linked', async () => {
  const one = harness([1205])
  assert.equal(('value' in (await one.reviews.context(KEY)).workItems), true)
  assert.equal(one.ado.count(isFieldsBatch), 1)

  const none = harness([])
  assert.deepEqual((await none.reviews.context(KEY)).workItems, { value: [] })
  assert.equal(none.ado.count(isFieldsBatch), 0)
})

test('a failing part still returns the other', async () => {
  const items = harness([1205])
  items.ado.on(isFieldsBatch, () => json(500, { message: 'boom' }))
  const context = await items.reviews.context(KEY)
  assert.ok('error' in context.workItems && context.workItems.error.length > 0, JSON.stringify(context.workItems))
  assert.ok('value' in context.checks && context.checks.value.length === 2, JSON.stringify(context.checks))

  const checks = harness([1205])
  checks.ado.on(isEvaluations, () => json(500, { message: 'boom' }))
  const other = await checks.reviews.context(KEY)
  assert.ok('error' in other.checks && other.checks.error.length > 0, JSON.stringify(other.checks))
  assert.deepEqual('value' in other.workItems && other.workItems.value.map(item => item.id), [1205])
})

test('checks name, map and link each policy, skip disabled ones, and keep the build runs they read', async () => {
  const { ado, reviews } = harness()
  ado.on(isEvaluations, () =>
    json(200, {
      value: [
        evaluation('approved', { type: { displayName: 'Minimum number of reviewers' }, isEnabled: true, isBlocking: true, settings: { minimumApproverCount: 1 } }),
        evaluation('rejected', buildPolicy({}, { isEnabled: false }), { buildId: 4520 }),
        evaluation('broken', buildPolicy({ displayName: 'Web validation' }), { buildId: 4520 }),
        evaluation('running', buildPolicy({}), { buildId: '4520' }),
        evaluation('queued', buildPolicy({}, { isBlocking: false }), { buildId: 4521 }),
        evaluation('mystery', { type: { displayName: 'Comment requirements' }, isBlocking: true }),
        evaluation('approved', buildPolicy({}), null)
      ]
    })
  )
  const expected: PrCheck[] = [
    { name: 'Minimum number of reviewers', kind: 'policy', status: 'approved', blocking: true, url: null, evaluationId: null, requeue: null },
    { name: 'Web validation', kind: 'build', status: 'rejected', blocking: true, url: `${ORG_URL}/Fabrikam%20Web/_build/results?buildId=4520`, evaluationId: null, requeue: null },
    { name: 'web-app-cd', kind: 'build', status: 'running', blocking: true, url: `${ORG_URL}/Fabrikam%20Web/_build/results?buildId=4520`, evaluationId: null, requeue: null },
    { name: 'Build', kind: 'build', status: 'queued', blocking: false, url: null, evaluationId: null, requeue: null },
    { name: 'Comment requirements', kind: 'policy', status: 'notApplicable', blocking: true, url: null, evaluationId: null, requeue: null },
    { name: 'Build', kind: 'build', status: 'approved', blocking: true, url: null, evaluationId: null, requeue: null }
  ]
  assert.deepEqual((await reviews.context(KEY)).checks, { value: expected })
  assert.deepEqual(ado.calls.filter(isBuildGet).map(buildIdOf).sort(), [4520, 4521], 'each run read once; the failed read leaves no link')

  const count = ado.calls.length
  assert.deepEqual((await reviews.context(KEY)).checks, { value: expected })
  assert.deepEqual(ado.calls.slice(count).filter(isBuildGet).map(buildIdOf), [4521], 'the read run is kept, the failed one is tried again')
})

test('checks offer to run an enabled build again when it failed or expired, and to queue a manual one that never ran', async () => {
  const { ado, reviews } = harness()
  const id = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`
  const withId = (n: number, status: string, configuration: Record<string, unknown>, context: Record<string, unknown> | null = null) => ({
    ...evaluation(status, configuration, context),
    evaluationId: id(n)
  })
  ado.on(isEvaluations, () =>
    json(200, {
      value: [
        withId(1, 'rejected', buildPolicy({ displayName: 'Rejected' }), { buildId: 4520 }),
        withId(2, 'broken', buildPolicy({ displayName: 'Broken' })),
        withId(3, 'queued', buildPolicy({ displayName: 'Expired' }), { buildId: 4520, isExpired: true }),
        withId(4, 'queued', buildPolicy({ displayName: 'Manual', manualQueueOnly: true }), { isExpired: false }),
        withId(5, 'queued', buildPolicy({ displayName: 'Waiting' }), { buildId: 4520 }),
        withId(6, 'running', buildPolicy({ displayName: 'Running' }), { buildId: 4520, isExpired: true }),
        withId(7, 'approved', buildPolicy({ displayName: 'Passed' }), { buildId: 4520, isExpired: false }),
        withId(8, 'rejected', { type: { displayName: 'Minimum number of reviewers' }, isEnabled: true, isBlocking: true }),
        withId(9, 'rejected', buildPolicy({ displayName: 'Disabled' }, { isEnabled: false }), { buildId: 4520 }),
        withId(10, 'notApplicable', buildPolicy({ displayName: 'Elsewhere' }), { isExpired: true }),
        evaluation('rejected', buildPolicy({ displayName: 'No id' }), { buildId: 4520 })
      ]
    })
  )
  const context = await reviews.context(KEY)
  assert.ok('value' in context.checks)
  assert.deepEqual(
    context.checks.value.map(check => [check.name, check.evaluationId, check.requeue]),
    [
      ['Rejected', id(1), 'requeue'],
      ['Broken', id(2), 'requeue'],
      ['Expired', id(3), 'requeue'],
      ['Manual', id(4), 'queue'],
      ['Waiting', id(5), null],
      ['Running', id(6), null],
      ['Passed', id(7), null],
      ['Minimum number of reviewers', id(8), null],
      ['Elsewhere', id(10), null],
      ['No id', null, null]
    ]
  )
})

test('commits reads 101, drops malformed ids, keeps the first line, and says when there are more', async () => {
  const { ado, reviews } = harness()
  const sha = (n: number) => n.toString(16).padStart(40, 'a')
  ado.on(isPrCommits, () =>
    json(200, {
      value: [
        { commitId: sha(1).toUpperCase(), comment: 'Fix the redirect\n\nLonger body.', author: { name: 'Ada', date: '2026-11-04T09:00:00Z' } },
        { commitId: 'c0', comment: 'short id', author: { name: 'Bo' } },
        { commitId: 42, comment: 'numeric id' },
        { commitId: sha(2), author: { name: 'Cy', date: 'not a date' } }
      ]
    })
  )
  assert.deepEqual(await reviews.commits(KEY), {
    commits: [
      { id: sha(1), message: 'Fix the redirect', author: 'Ada', date: Date.parse('2026-11-04T09:00:00Z') },
      { id: sha(2), message: '', author: 'Cy', date: null }
    ],
    more: false
  })
  const [call] = ado.calls.filter(isPrCommits)
  assert.ok(call.path.endsWith(`/_apis/git/repositories/${REPO}/pullRequests/4110/commits`), call.path)
  assert.equal(call.query.get('$top'), '101')

  const many = harness()
  many.ado.on(isPrCommits, () => json(200, { value: Array.from({ length: 101 }, (_, i) => ({ commitId: sha(i + 1), comment: `c${i}` })) }))
  const read = await many.reviews.commits(KEY)
  assert.deepEqual([read.commits.length, read.more, read.commits.at(-1)?.message], [100, true, 'c99'])

  const exact = harness()
  exact.ado.on(isPrCommits, () => json(200, { value: Array.from({ length: 100 }, (_, i) => ({ commitId: sha(i + 1) })) }))
  assert.deepEqual(((r) => [r.commits.length, r.more])(await exact.reviews.commits(KEY)), [100, false])
})
