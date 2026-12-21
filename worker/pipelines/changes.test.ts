import { assert, test } from 'orca/testing'
import { createAdoHttp } from '../ado/http'
import { json } from '../boards/fake-ado'
import { createChangesService } from './changes'

const ORG = 'contoso'
const PROJECT = 'proj-web'

const artifact = (buildId: number, type = 'Build') => ({
  type,
  isPrimary: true,
  definitionReference: { version: { id: String(buildId), name: `2026.${buildId}` }, project: { id: 'proj-build' } }
})

function setup(options: { previous?: boolean; artifactType?: string; betweenFails?: boolean } = {}) {
  const calls: URL[] = []
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    calls.push(url)
    const path = url.pathname
    if (path.endsWith('/_apis/build/builds/42/changes') || (path.endsWith('/_apis/build/changes') && !options.betweenFails)) {
      return json(200, {
        value: [
          { id: 'c'.repeat(40), message: 'Fix login\n\nLonger text', author: { displayName: 'Ann' }, timestamp: '2026-12-16T10:00:00Z', displayUri: 'https://dev.azure.com/contoso/_git/web/commit/c' },
          { id: 'd'.repeat(40), message: 'Tidy', author: { displayName: 'Bob' }, displayUri: 'javascript:alert(1)' }
        ]
      })
    }
    if (path.endsWith('/_apis/build/changes')) return json(400, { message: 'not the same pipeline' })
    if (path.endsWith('/_apis/build/builds/42/workitems') || path.endsWith('/_apis/build/workitems')) return json(200, { value: [{ id: '7' }, { id: '8' }, { id: '7' }] })
    if (path.endsWith('/_apis/wit/workitemsbatch')) {
      return json(200, {
        value: [
          {
            id: 7,
            rev: 1,
            fields: { 'System.WorkItemType': 'Bug', 'System.Title': 'Login fails', 'System.State': 'Resolved', 'System.TeamProject': 'Web', 'System.AssignedTo': { displayName: 'Ann' } }
          }
        ]
      })
    }
    if (path.endsWith('/_apis/release/releases/500')) return json(200, { id: 500, name: 'Release-5', releaseDefinition: { id: 3 }, artifacts: [artifact(42, options.artifactType)] })
    if (path.endsWith('/_apis/release/releases')) {
      const older = options.previous ? [{ id: 499, name: 'Release-4', artifacts: [artifact(42)] }, { id: 498, name: 'Release-3', artifacts: [artifact(40)] }] : []
      return json(200, { value: [{ id: 501, name: 'Release-6', artifacts: [artifact(43)] }, { id: 500, artifacts: [artifact(42)] }, ...older] })
    }
    return json(404, { message: `unexpected ${path}` })
  }
  const http = createAdoHttp({ fetch, authHeader: async () => 'Bearer test-credential', sleep: async () => {} })
  return { service: createChangesService(http), calls }
}

test('a run shows its commits’ first lines and its work items, read once', async () => {
  const { service, calls } = setup()
  const view = await service.run({ org: ORG, projectId: PROJECT, buildId: 42 })
  assert.deepEqual(
    view.commits.map(commit => [commit.message, commit.author, commit.url]),
    [
      ['Fix login', 'Ann', 'https://dev.azure.com/contoso/_git/web/commit/c'],
      ['Tidy', 'Bob', null]
    ]
  )
  assert.deepEqual(view.workItems, [
    { id: 7, type: 'Bug', title: 'Login fails', state: 'Resolved', assignedTo: 'Ann', url: 'https://dev.azure.com/contoso/Web/_workitems/edit/7' },
    { id: 8, type: '', title: '', state: '', assignedTo: null, url: `https://dev.azure.com/contoso/${PROJECT}/_workitems/edit/8` }
  ])
  assert.equal(view.note, null)
  const before = calls.length
  await service.run({ org: ORG, projectId: PROJECT, buildId: 42 })
  assert.equal(calls.length, before)
  await assert.rejects(service.run({ org: ORG, projectId: PROJECT, buildId: -1 }), /can't be opened/)
})

test('a release shows what changed since the previous release’s build, in the build’s project', async () => {
  const { service, calls } = setup({ previous: true })
  const view = await service.release({ org: ORG, projectId: PROJECT, releaseId: 500 })
  assert.equal(view.note, 'Changes since Release-3 (2026.40).', 'a release of the same build is skipped')
  const between = calls.find(url => url.pathname.endsWith('/_apis/build/changes'))
  assert.equal(between?.pathname, '/contoso/proj-build/_apis/build/changes')
  assert.deepEqual([between?.searchParams.get('fromBuildId'), between?.searchParams.get('toBuildId')], ['40', '42'])
  assert.equal(view.commits.length, 2)
})

test('a first release, or one whose builds can’t be compared, shows its build’s own changes', async () => {
  const first = await setup().service.release({ org: ORG, projectId: PROJECT, releaseId: 500 })
  assert.equal(first.note, 'Changes in the build this release deploys.')
  assert.equal(first.commits.length, 2)
  const apart = await setup({ previous: true, betweenFails: true }).service.release({ org: ORG, projectId: PROJECT, releaseId: 500 })
  assert.equal(apart.note, 'Changes in the build this release deploys.')
  const other = await setup({ artifactType: 'Git' }).service.release({ org: ORG, projectId: PROJECT, releaseId: 500 })
  assert.deepEqual([other.commits, other.workItems, other.note], [[], [], "This release's primary artifact isn't a pipeline run, so its changes aren't known."])
})
