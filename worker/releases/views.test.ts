import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import type { AdoHttp } from '../ado/http'
import { toReleaseSummary, type RawRelease } from '../ado/releases'
import { createDiskCache } from '../sys/disk-cache'
import { createReleaseViews, type ReleaseDetail, type ReleaseRef } from './views'

const REF: ReleaseRef = { org: 'contoso', projectId: 'p1', releaseId: 1490 }
const RELEASE: RawRelease = {
  id: 1490,
  name: 'Release-1490',
  status: 'active',
  createdOn: '2026-12-15T09:00:00Z',
  modifiedOn: '2026-12-15T09:10:00Z',
  createdBy: { id: 'someone', displayName: 'Build Service' },
  createdFor: { id: 'me', displayName: 'Me' },
  releaseDefinition: { id: 3, name: 'Web-CD' },
  environments: [{ id: 10, name: 'Test', rank: 1, status: 'succeeded', deploySteps: [{ attempt: 1, status: 'succeeded', lastModifiedOn: '2026-12-15T09:30:00Z', releaseDeployPhases: [] }] }]
}

const detailOf = (raw: RawRelease): ReleaseDetail => ({ raw, summary: toReleaseSummary(REF.org, REF.projectId, raw, 'me', false) })
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

test('a finished release shows from disk after a restart, is read again in the background, and the tab hears only of a change', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ado-cache-'))
  const cache = createDiskCache({ fs, root, accountOf: async () => 'me', later: () => {}, log: () => {} })
  const http = {} as AdoHttp
  const first = await createReleaseViews({ http, read: async () => detailOf(RELEASE), now: () => 0, cache }).view(REF)
  await settle()

  let reads = 0
  let next = RELEASE
  const changed: ReleaseRef[] = []
  const restarted = () =>
    createReleaseViews({
      http,
      read: async () => {
        reads += 1
        return detailOf(next)
      },
      now: () => 0,
      cache,
      changed: ref => changed.push(ref)
    })
  const shown = await restarted().view(REF)
  assert.deepEqual(shown, first)
  await settle()
  assert.equal(reads, 1)
  assert.deepEqual(changed, [])

  next = { ...RELEASE, environments: [{ ...RELEASE.environments![0]!, name: 'Test (renamed)' }] }
  await restarted().view(REF)
  await settle()
  assert.deepEqual(changed, [REF])
})
