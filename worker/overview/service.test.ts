import { assert, test } from 'orca/testing'
import type { PipelinesOverview, ReleasesOverview } from '../../src/shared/overview'
import { parseBranches } from '../../src/shared/overview'
import { createAdoHttp } from '../ado/http'
import { json } from '../boards/fake-ado'
import { createScheduler } from '../poll/scheduler'
import { fakeClock, memoryStore } from '../test-support'
import { createOverviewService } from './service'

const ORG = 'contoso'
const PROJECT = 'proj-web'
const NOW = Date.parse('2026-12-16T12:00:00Z')

const definitions = [
  { id: 1, name: 'Web-CI', path: '\\', repository: { id: 'repo-web', name: 'web', type: 'TfsGit' } },
  { id: 2, name: 'Api-CI', path: '\\Services\\Api', repository: { id: 'repo-api', name: 'api', type: 'TfsGit' } },
  { id: 3, name: 'Docs', path: '\\', repository: { id: 'gh', name: 'docs', type: 'GitHub' } }
]

const REPO_WEB = '11111111-1111-1111-1111-111111111111'
const shaOf = (id: number) => id.toString(16).padStart(40, '0')

const build = (id: number, definition: number, branch: string, result: string, status = 'completed') => ({
  id,
  buildNumber: `2026.${id}`,
  definition: { id: definition },
  sourceBranch: `refs/heads/${branch}`,
  sourceVersion: shaOf(id),
  repository: definition === 1 ? { id: REPO_WEB, type: 'TfsGit' } : { id: 'org/docs', type: 'GitHub' },
  triggerInfo: definition === 1 ? {} : { 'ci.message': 'From GitHub\nmore' },
  status,
  result,
  finishTime: status === 'completed' ? '2026-12-16T10:00:00Z' : undefined
})

const releaseOf = (id: number, environments: unknown[]) => ({
  id,
  name: `Release-${id}`,
  status: 'active',
  createdOn: '2026-12-16T09:00:00Z',
  environments,
  artifacts: [
    {
      type: 'Build',
      isPrimary: true,
      definitionReference: {
        version: { id: String(id * 10), name: `2026.${id}` },
        branch: { id: 'refs/heads/main', name: 'refs/heads/main' },
        project: { id: 'proj-web' },
        repository: { id: REPO_WEB },
        'repository.provider': { id: 'TfsGit' },
        sourceVersion: { id: shaOf(id) }
      }
    }
  ]
})

function setup(initial: Record<string, unknown> = {}, watching = new Set<string>()) {
  const calls: URL[] = []
  let lastRelease = 90
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    calls.push(url)
    const path = url.pathname
    if (path.endsWith('/_apis/build/definitions')) return json(200, { value: definitions })
    if (path.endsWith('/_apis/git/repositories')) return json(200, { value: [{ id: 'repo-web', defaultBranch: 'refs/heads/main' }, { id: 'repo-api', defaultBranch: 'refs/heads/develop' }] })
    if (path.endsWith('/_apis/build/builds') && url.searchParams.get('statusFilter') === 'inProgress') return json(200, { value: [build(31, 2, 'develop', '', 'inProgress')] })
    if (path.endsWith('/_apis/build/builds')) {
      const branch = url.searchParams.get('branchName')
      const all = [build(30, 2, 'develop', 'failed'), build(10, 1, 'main', 'succeeded'), build(9, 1, 'main', 'failed'), build(11, 1, 'release', 'partiallySucceeded')]
      return json(200, { value: all.filter(run => run.sourceBranch === branch) })
    }
    if (path.endsWith('/commitsbatch')) {
      const { ids } = JSON.parse(String(init?.body)) as { ids: string[] }
      return json(200, { value: ids.map(id => ({ commitId: id, comment: `Commit ${id.slice(-2)}\n\ndetails`, author: { name: 'Ann' } })) })
    }
    if (path.endsWith('/_apis/release/definitions')) {
      return json(200, {
        value: [
          {
            id: 3,
            name: 'Web-CD',
            path: '\\Apps',
            lastRelease: { id: lastRelease },
            environments: [
              { id: 21, name: 'Prod', rank: 2, currentRelease: { id: 88 } },
              { id: 20, name: 'Dev', rank: 1, currentRelease: { id: 90 } },
              { id: 22, name: 'DR', rank: 3, currentRelease: { id: 0 } }
            ]
          },
          { id: 4, name: 'Old-CD', isDisabled: true, environments: [] }
        ]
      })
    }
    if (path.endsWith('/_apis/release/releases') && url.searchParams.has('definitionId')) {
      const stage = (definitionEnvironmentId: number, status: string) => ({ id: definitionEnvironmentId * 100, name: 'renamed', rank: 1, status, definitionEnvironmentId })
      const all = [releaseOf(91, [stage(20, 'succeeded')]), releaseOf(90, [stage(20, 'succeeded'), stage(21, 'notStarted')]), releaseOf(88, [stage(21, 'rejected')])]
      return json(200, { value: all.filter(release => release.id <= lastRelease) })
    }
    if (path.endsWith('/_apis/release/releases')) {
      const stage = (definitionEnvironmentId: number, status: string) => ({ id: definitionEnvironmentId * 100, name: 'renamed', rank: 1, status, definitionEnvironmentId })
      return json(200, {
        value: [
          { id: 90, name: 'Release-90', status: 'active', environments: [stage(20, 'succeeded'), stage(21, 'notStarted')] },
          { id: 88, name: 'Release-88', status: 'active', environments: [stage(20, 'succeeded'), stage(21, 'rejected')] }
        ]
      })
    }
    return json(404, { message: `unexpected ${path}` })
  }
  const http = createAdoHttp({ fetch, authHeader: async () => 'Bearer test-credential', sleep: async () => {} })
  const clock = fakeClock(NOW)
  const { data, store } = memoryStore(initial)
  const posted: PipelinesOverview[] = []
  const postedReleases: ReleasesOverview[] = []
  const service = createOverviewService({
    http,
    store,
    scheduler: createScheduler(clock),
    postPipelines: value => posted.push(value),
    postReleases: value => postedReleases.push(value),
    isWatched: (surface, org, id) => watching.has(`${surface}:${org}:${id}`),
    now: () => clock.now()
  })
  return { service, calls, data, posted, postedReleases, clock, release: (id: number) => (lastRelease = id) }
}

const chips = (overview: PipelinesOverview) =>
  Object.fromEntries(
    overview.pipelines.map(each => [each.name, each.branches.map(status => `${status.branch}:${status.last?.state ?? 'none'}${status.running ? '+running' : ''}`)])
  )

test('branch names: refs/heads/ dropped, duplicates ignoring case, at most five', () => {
  assert.deepEqual(parseBranches('main, refs/heads/develop\nMAIN, , a,b,c,d'), ['main', 'develop', 'a', 'b', 'c'])
})

test('without a branch list each pipeline shows its repository’s default branch, with one read per branch', async () => {
  const { service, calls } = setup()
  const overview = await service.pipelines({ org: ORG, projectId: PROJECT })
  assert.deepEqual(chips(overview), { 'Web-CI': ['main:succeeded'], 'Api-CI': ['develop:failed+running'], Docs: [] })
  assert.deepEqual(
    overview.pipelines.map(each => each.folder),
    ['', 'Services / Api', '']
  )
  const branchReads = calls.filter(url => url.searchParams.has('branchName'))
  assert.deepEqual(branchReads.map(url => url.searchParams.get('branchName')).sort(), ['refs/heads/develop', 'refs/heads/main'])
  assert.deepEqual(branchReads.map(url => url.searchParams.get('maxBuildsPerDefinition')), ['5', '5'])
})

test('the project list applies to every pipeline and a pipeline’s own list wins; clearing it falls back', async () => {
  const { service, data } = setup()
  await service.setBranches({ org: ORG, projectId: PROJECT, branches: ['main', 'release'] })
  let overview = await service.setBranches({ org: ORG, projectId: PROJECT, pipelineId: 2, branches: ['develop'] })
  assert.deepEqual(chips(overview), { 'Web-CI': ['main:succeeded', 'release:warning'], 'Api-CI': ['develop:failed+running'], Docs: ['main:none', 'release:none'] })
  assert.equal(overview.pipelines.find(each => each.id === 2)?.custom, true)
  assert.deepEqual(data[`pipelines:branches:${ORG}:${PROJECT}`], { project: ['main', 'release'], pipelines: { 2: ['develop'] } })

  overview = await service.setBranches({ org: ORG, projectId: PROJECT, pipelineId: 2, branches: null })
  assert.deepEqual(chips(overview)['Api-CI'], ['main:none', 'release:none'])
  assert.deepEqual(overview.branches, ['main', 'release'])
})

test('a list longer than five is refused', async () => {
  const { service } = setup()
  await assert.rejects(service.setBranches({ org: ORG, projectId: PROJECT, branches: ['a', 'b', 'c', 'd', 'e', 'f'] }), /up to 5 branches/)
})

test('a second read within 30 seconds is answered from memory', async () => {
  const { service, calls } = setup()
  await service.pipelines({ org: ORG, projectId: PROJECT })
  const before = calls.length
  await service.pipelines({ org: ORG, projectId: PROJECT })
  assert.equal(calls.length, before)
  await service.pipelines({ org: ORG, projectId: PROJECT, refresh: true })
  assert.ok(calls.length > before)
})

test('each release definition shows the release last deployed to each stage, matched by the stage’s id', async () => {
  const { service, calls } = setup()
  const overview = await service.releases({ org: ORG, projectId: PROJECT })
  assert.deepEqual(
    overview.definitions.map(each => [each.name, each.folder, each.stages.map(stage => [stage.name, stage.release?.name ?? null, stage.state])]),
    [
      [
        'Web-CD',
        'Apps',
        [
          ['Dev', 'Release-90', 'succeeded'],
          ['Prod', 'Release-88', 'failed'],
          ['DR', null, 'pending']
        ]
      ]
    ]
  )
  const releaseRead = calls.find(url => url.pathname.endsWith('/_apis/release/releases'))
  assert.deepEqual(releaseRead?.searchParams.get('releaseIdFilter')?.split(',').sort(), ['88', '90'])
})

test('each branch shows its recent runs, newest first, with the commit each built', async () => {
  const { service, calls } = setup()
  const overview = await service.pipelines({ org: ORG, projectId: PROJECT })
  const main = overview.pipelines.find(each => each.name === 'Web-CI')?.branches[0]
  assert.deepEqual(
    main?.recent.map(run => [run.buildId, run.state, run.commit]),
    [
      [10, 'succeeded', { id: shaOf(10), message: 'Commit 0a', author: 'Ann' }],
      [9, 'failed', { id: shaOf(9), message: 'Commit 09', author: 'Ann' }]
    ]
  )
  assert.equal(main?.last, main?.recent[0])
  const api = overview.pipelines.find(each => each.name === 'Api-CI')?.branches[0]
  assert.deepEqual(api?.running?.commit, { id: shaOf(31), message: 'From GitHub', author: '' }, 'other repositories keep the trigger’s message')
  const batches = calls.filter(url => url.pathname.endsWith('/commitsbatch'))
  assert.deepEqual(
    batches.map(url => url.pathname),
    [`/${ORG}/_apis/git/repositories/${REPO_WEB}/commitsbatch`]
  )
  await service.pipelines({ org: ORG, projectId: PROJECT, refresh: true })
  assert.equal(calls.filter(url => url.pathname.endsWith('/commitsbatch')).length, 1, 'commits are read once')
})

test('release definitions show their newest releases, read again only when there is a newer one', async () => {
  const { service, calls, clock, release } = setup()
  const recentReads = () => calls.filter(url => url.pathname.endsWith('/_apis/release/releases') && url.searchParams.has('definitionId'))
  let overview = await service.releases({ org: ORG, projectId: PROJECT })
  assert.deepEqual(
    overview.definitions[0]?.recent.map(each => [each.name, each.state, each.source, each.commit?.message]),
    [
      ['Release-90', 'succeeded', '2026.90 · main', 'Commit 5a'],
      ['Release-88', 'failed', '2026.88 · main', 'Commit 58']
    ]
  )
  assert.equal(recentReads()[0]?.searchParams.get('definitionId'), '3')
  assert.equal(recentReads()[0]?.searchParams.get('$top'), '5')
  assert.match(calls.find(url => url.pathname.endsWith('/_apis/release/definitions'))?.searchParams.get('$expand') ?? '', /lastRelease/)

  await clock.tick(31_000)
  await service.releases({ org: ORG, projectId: PROJECT })
  assert.equal(recentReads().length, 1, 'nothing new, nothing going')

  release(91)
  await clock.tick(31_000)
  overview = await service.releases({ org: ORG, projectId: PROJECT })
  assert.equal(recentReads().length, 2)
  assert.deepEqual(overview.definitions[0]?.recent.map(each => each.name), ['Release-91', 'Release-90', 'Release-88'])
})

test('stars are saved per project in order, shown at once, and checked', async () => {
  const { service, data, posted, calls } = setup()
  await service.pipelines({ org: ORG, projectId: PROJECT })
  const before = calls.length
  const overview = await service.starPipelines({ org: ORG, projectId: PROJECT, ids: [3, 1, 3] })
  assert.deepEqual(overview.starred, [3, 1])
  assert.deepEqual(posted.at(-1)?.starred, [3, 1])
  assert.equal(calls.length, before, 'starring reads nothing again')
  const releases = await service.starReleases({ org: ORG, projectId: PROJECT, ids: [3] })
  assert.deepEqual(releases.starred, [3])
  assert.deepEqual(data[`overview:starred:${ORG}:${PROJECT}`], { pipelines: [3, 1], releases: [3] })
  assert.deepEqual((await service.pipelines({ org: ORG, projectId: PROJECT, refresh: true })).starred, [3, 1])

  await assert.rejects(service.starPipelines({ org: ORG, projectId: PROJECT, ids: [0] }), /star up to 50/)
  await assert.rejects(service.starPipelines({ org: ORG, projectId: PROJECT, ids: Array.from({ length: 51 }, (_, i) => i + 1) }), /star up to 50/)
  await assert.rejects(service.starPipelines({ org: ORG, projectId: PROJECT, ids: 'x' as never }), /star up to 50/)
})

test('the runs and releases you watch are marked on each answer, even from memory', async () => {
  const watching = new Set([`pipelines:${ORG}:31`])
  const { service, posted, calls } = setup({}, watching)
  const first = await service.pipelines({ org: ORG, projectId: PROJECT })
  assert.deepEqual(first.watched, [31])
  assert.deepEqual(posted.at(-1)?.watched, [31])
  assert.match(first.pipelines[0]?.branches[0]?.last?.url ?? '', /_build\/results\?buildId=10$/)
  watching.delete(`pipelines:${ORG}:31`)
  const before = calls.length
  assert.deepEqual((await service.pipelines({ org: ORG, projectId: PROJECT })).watched, [])
  assert.equal(calls.length, before)

  watching.add(`releases:${ORG}:88`)
  const releases = await service.releases({ org: ORG, projectId: PROJECT })
  assert.deepEqual(releases.watched, [88])
  assert.match(releases.definitions[0]?.recent[0]?.url ?? '', /releaseId=90$/)
})
