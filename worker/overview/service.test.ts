import { assert, test } from 'orca/testing'
import type { PipelinesOverview } from '../../src/shared/overview'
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

const build = (id: number, definition: number, branch: string, result: string, status = 'completed') => ({
  id,
  buildNumber: `2026.${id}`,
  definition: { id: definition },
  sourceBranch: `refs/heads/${branch}`,
  status,
  result,
  finishTime: status === 'completed' ? '2026-12-16T10:00:00Z' : undefined
})

function setup(initial: Record<string, unknown> = {}) {
  const calls: URL[] = []
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    calls.push(url)
    const path = url.pathname
    if (path.endsWith('/_apis/build/definitions')) return json(200, { value: definitions })
    if (path.endsWith('/_apis/git/repositories')) return json(200, { value: [{ id: 'repo-web', defaultBranch: 'refs/heads/main' }, { id: 'repo-api', defaultBranch: 'refs/heads/develop' }] })
    if (path.endsWith('/_apis/build/builds') && url.searchParams.get('statusFilter') === 'inProgress') return json(200, { value: [build(31, 2, 'develop', '', 'inProgress')] })
    if (path.endsWith('/_apis/build/builds')) {
      const branch = url.searchParams.get('branchName')
      const all = [build(30, 2, 'develop', 'failed'), build(10, 1, 'main', 'succeeded'), build(11, 1, 'release', 'partiallySucceeded')]
      return json(200, { value: all.filter(run => run.sourceBranch === branch) })
    }
    if (path.endsWith('/_apis/release/definitions')) {
      return json(200, {
        value: [
          {
            id: 3,
            name: 'Web-CD',
            path: '\\Apps',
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
  const service = createOverviewService({
    http,
    store,
    scheduler: createScheduler(clock),
    postPipelines: value => posted.push(value),
    postReleases: () => {},
    now: () => clock.now()
  })
  return { service, calls, data, posted }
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
  assert.deepEqual(branchReads.map(url => url.searchParams.get('maxBuildsPerDefinition')), ['1', '1'])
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
