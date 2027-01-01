import { assert, test } from 'orca/testing'
import type { PrKey } from '../../src/shared/prs'
import { fakeAdo, json, ORG, PROJECT, REPO, type AdoCall } from '../boards/fake-ado'
import { createAdoHttp } from './http'
import { branchToken, canBypassPolicy, updatePullRequest } from './pr-writes'

const KEY: PrKey = { projectId: PROJECT, repoId: REPO, prId: 4110 }
const PERMISSIONS = '/contoso/_apis/permissions/2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87/32768'
const isPermission = (call: AdoCall) => call.method === 'GET' && call.path === PERMISSIONS

function setup() {
  const ado = fakeAdo()
  const http = createAdoHttp({ fetch: ado.fetch, authHeader: async () => 'Bearer test-credential', sleep: async () => {} })
  return { ado, http }
}

test('branch tokens hex-encode each name part as UTF-16LE and keep the slashes', () => {
  assert.equal(branchToken('p', 'r', 'refs/heads/main'), 'repoV2/p/r/refs/heads/6d00610069006e00/')
  assert.equal(branchToken('p', 'r', 'refs/heads/master'), 'repoV2/p/r/refs/heads/6d0061007300740065007200/')
  assert.equal(
    branchToken('p', 'r', 'refs/heads/user/mattc/feature1'),
    'repoV2/p/r/refs/heads/7500730065007200/6d006100740074006300/66006500610074007500720065003100/'
  )
  assert.equal(branchToken('p', 'r', 'refs/heads/é'), 'repoV2/p/r/refs/heads/e900/')
  assert.equal(branchToken('p', 'r', 'refs/tags/v1'), null)
  assert.equal(branchToken('p', 'r', 'refs/heads/'), null)
})

test('canBypassPolicy asks for the target branch at org level and is true only for a literal true', async () => {
  const { ado, http } = setup()
  ado.on(isPermission, () => json(200, { count: 1, value: [true] }))
  assert.equal(await canBypassPolicy(http, ORG, PROJECT, REPO, 'refs/heads/releases/2027'), true)
  const [call] = ado.calls
  assert.equal(call.query.get('tokens'), `repoV2/${PROJECT}/${REPO}/refs/heads/720065006c0065006100730065007300/3200300032003700/`)
  assert.equal(call.query.get('alwaysAllowAdministrators'), 'false')
  assert.equal(call.query.get('api-version'), '7.1')

  for (const answer of [{ count: 1, value: [false] }, { count: 1, value: ['true'] }, { value: [] }, {}]) {
    ado.on(isPermission, () => json(200, answer))
    assert.equal(await canBypassPolicy(http, ORG, PROJECT, REPO, 'refs/heads/main'), false, JSON.stringify(answer))
  }
  ado.on(isPermission, () => json(403, { message: 'TF400813: not authorized.' }))
  assert.equal(await canBypassPolicy(http, ORG, PROJECT, REPO, 'refs/heads/main'), false)
  const before = ado.calls.length
  assert.equal(await canBypassPolicy(http, ORG, PROJECT, REPO, 'refs/tags/v1'), false)
  assert.equal(ado.calls.length, before)
})

test('updatePullRequest patches the pull request and answers with what Azure DevOps has', async () => {
  const { ado, http } = setup()
  ado.on(call => call.method === 'PATCH', call => json(200, { pullRequestId: 4110, status: 'active', echoed: call.body }))
  const answer = await updatePullRequest(http, ORG, KEY, { status: 'completed' })
  const [call] = ado.calls
  assert.equal(call.path, `/${ORG}/${PROJECT}/_apis/git/repositories/${REPO}/pullrequests/4110`)
  assert.equal(call.query.get('api-version'), '7.1')
  assert.deepEqual(call.body, { status: 'completed' })
  assert.deepEqual(answer, { pullRequestId: 4110, status: 'active', echoed: { status: 'completed' } } as never)
})
