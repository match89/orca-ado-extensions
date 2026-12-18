import { assert, test } from 'orca/testing'
import { createAdoHttp } from './http'
import { changeRemaining, listSprints, moveSprintItem, readSprintItems } from './iterations'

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
        { id: 2, rev: 1, url: '', fields: { 'System.WorkItemType': 'Task', 'System.Title': 'Task', 'System.State': 'New', 'System.Parent': 1, 'Microsoft.VSTS.Scheduling.RemainingWork': 2.5 } }
      ]
    }
  })
  const { items, truncated } = await readSprintItems(http, 'contoso', 'https://dev.azure.com/contoso', TARGET, 'b')
  assert.equal(truncated, false)
  assert.deepEqual(items.map(item => [item.id, item.assignedTo, item.parentId, item.remaining]), [[1, 'Ada', null, null], [2, null, 1, 2.5]])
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

const REMAINING = '/fields/Microsoft.VSTS.Scheduling.RemainingWork'

// Answers reads of item 9 with `reads` in turn and records each patch; `patches` are the patch statuses in turn.
function workServer(reads: (number | null)[], patches: number[] = [200]) {
  const sent: unknown[] = []
  let read = 0
  let patched = 0
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (init?.method === 'POST') {
      const value = reads[Math.min(read++, reads.length - 1)]
      return json({ value: [{ id: 9, rev: 4 + read, fields: value === null ? {} : { 'Microsoft.VSTS.Scheduling.RemainingWork': value } }] })
    }
    sent.push(JSON.parse(String(init?.body)))
    const status = patches[patched++] ?? 200
    return status === 200 ? json({ rev: 20 }) : json({ message: 'TF26071: changed by someone else' }, status)
  }
  return { http: createAdoHttp({ fetch: fetch as typeof globalThis.fetch, authHeader: async () => 'Bearer x' }), sent }
}

test('deducting reads the latest hours, never goes below zero, and is guarded by that revision', async () => {
  const { http, sent } = workServer([3])
  assert.deepEqual(await changeRemaining(http, 'contoso', 'p1', 9, { deduct: 5 }), { rev: 20, remaining: 0 })
  assert.deepEqual(sent, [[{ op: 'test', path: '/rev', value: 5 }, { op: 'add', path: REMAINING, value: 0 }]])
})

test('clearing the hours removes the field, and a change to the same value sends nothing', async () => {
  const cleared = workServer([6])
  assert.deepEqual(await changeRemaining(cleared.http, 'contoso', 'p1', 9, { set: null }), { rev: 20, remaining: null })
  assert.deepEqual(cleared.sent, [[{ op: 'test', path: '/rev', value: 5 }, { op: 'remove', path: REMAINING, value: null }]])
  const same = workServer([null])
  assert.deepEqual(await changeRemaining(same.http, 'contoso', 'p1', 9, { set: null }), { rev: 5, remaining: null })
  assert.deepEqual(same.sent, [])
})

test('a deduction that races another edit is retried once from the newer hours', async () => {
  const { http, sent } = workServer([10, 8], [409, 200])
  assert.deepEqual(await changeRemaining(http, 'contoso', 'p1', 9, { deduct: 2 }), { rev: 20, remaining: 6 })
  assert.deepEqual(sent.map(ops => (ops as { value: unknown }[]).map(op => op.value)), [[5, 8], [6, 6]])
  const twice = workServer([10], [409, 409])
  await assert.rejects(changeRemaining(twice.http, 'contoso', 'p1', 9, { deduct: 2 }))
})

test('hours out of range are refused and nothing is written', async () => {
  const { http, sent } = workServer([1])
  for (const change of [{ deduct: 0 }, { deduct: -1 }, { set: 10_001 }, { set: Number.NaN }]) await assert.rejects(changeRemaining(http, 'contoso', 'p1', 9, change))
  assert.deepEqual(sent, [])
})
