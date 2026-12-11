import { assert, test } from 'orca/testing'
import { createAdoHttp } from './http'
import { listSprints, moveSprintItem, readSprintItems } from './iterations'

const TARGET = { projectId: 'p1', teamId: 't1' }
const BASE = 'https://dev.azure.com/contoso/p1'

function server(routes: Record<string, unknown>) {
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const [path] = String(input).split('?')
    const key = `${init?.method ?? 'GET'} ${path}`
    return new Response(JSON.stringify(routes[key] ?? {}), { status: key in routes ? 200 : 404, headers: { 'content-type': 'application/json' } })
  }
  return createAdoHttp({ fetch: fetch as typeof globalThis.fetch, authHeader: async () => 'Bearer x' })
}

test('lists a team\'s sprints oldest first with their time frame', async () => {
  const http = server({
    [`GET ${BASE}/t1/_apis/work/teamsettings/iterations`]: {
      value: [
        { id: 'b', name: 'Sprint 2', path: 'P\\Sprint 2', attributes: { startDate: '2026-02-01T00:00:00Z', finishDate: '2026-02-14T00:00:00Z', timeFrame: 'current' } },
        { id: 'a', name: 'Sprint 1', path: 'P\\Sprint 1', attributes: { startDate: '2026-01-01T00:00:00Z', finishDate: '2026-01-14T00:00:00Z', timeFrame: 'past' } }
      ]
    }
  })
  const sprints = await listSprints(http, 'contoso', TARGET)
  assert.deepEqual(sprints.map(sprint => [sprint.id, sprint.timeFrame]), [['a', 'past'], ['b', 'current']])
})

test('reads the items of a sprint', async () => {
  const http = server({
    [`GET ${BASE}/t1/_apis/work/teamsettings/iterations/b/workitems`]: {
      workItemRelations: [{ rel: null, source: null, target: { id: 1 } }, { rel: 'Hierarchy-Forward', source: { id: 1 }, target: { id: 2 } }]
    },
    [`POST ${BASE}/_apis/wit/workitemsbatch`]: {
      value: [
        { id: 1, rev: 1, url: '', fields: { 'System.WorkItemType': 'User Story', 'System.Title': 'Story', 'System.State': 'Active', 'System.AssignedTo': { displayName: 'Ada' } } },
        { id: 2, rev: 1, url: '', fields: { 'System.WorkItemType': 'Task', 'System.Title': 'Task', 'System.State': 'New', 'System.Parent': 1 } }
      ]
    }
  })
  const { items, truncated } = await readSprintItems(http, 'contoso', 'https://dev.azure.com/contoso', TARGET, 'b')
  assert.equal(truncated, false)
  assert.deepEqual(items.map(item => [item.id, item.assignedTo, item.parentId]), [[1, 'Ada', null], [2, null, 1]])
  assert.equal(items[0].url, 'https://dev.azure.com/contoso/p1/_workitems/edit/1')
})

test('moves an item by replacing its state, guarded by the revision', async () => {
  const bodies: unknown[] = []
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push([init?.method, String(input).split('?')[0], init?.body])
    return new Response(JSON.stringify({ rev: 6 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const http = createAdoHttp({ fetch: fetch as typeof globalThis.fetch, authHeader: async () => 'Bearer x' })
  assert.equal(await moveSprintItem(http, 'contoso', 'p1', 9, 5, 'Active'), 6)
  assert.deepEqual(bodies, [['PATCH', `${BASE}/_apis/wit/workitems/9`, JSON.stringify([{ op: 'test', path: '/rev', value: 5 }, { op: 'replace', path: '/fields/System.State', value: 'Active' }])]])
})
