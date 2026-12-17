import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { createDiskCache } from './disk-cache'

async function cacheOf(limitBytes = 1000) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ado-cache-'))
  return createDiskCache({ fs, root, accountOf: async org => (org === 'signed-out' ? null : 'me'), limitBytes, later: () => {}, log: () => {} })
}

test('disk cache: past its limit the least recently used entries go first', async () => {
  const cache = await cacheOf(1000)
  await cache.writeBytes('contoso', 'a', Buffer.alloc(400))
  await cache.writeBytes('contoso', 'b', Buffer.alloc(400))
  await new Promise(resolve => setTimeout(resolve, 20))
  await cache.readBytes('contoso', 'a')
  await cache.writeBytes('contoso', 'c', Buffer.alloc(400))
  await cache.trim()
  assert.equal((await cache.readBytes('contoso', 'b')) === null, true)
  assert.equal((await cache.readBytes('contoso', 'a'))?.length, 400)
  assert.equal((await cache.readBytes('contoso', 'c'))?.length, 400)
})

test('disk cache: a key removes the keys under it, forget drops the org, and a signed-out org keeps nothing', async () => {
  const cache = await cacheOf(10_000)
  await cache.writeJson('contoso', 'tests:build:7', { a: 1 })
  await cache.writeBytes('contoso', 'tests:build:7/s1', Buffer.from('x'))
  await cache.writeJson('contoso', 'run:7', { b: 2 })
  await cache.remove('contoso', 'tests:build:7')
  assert.equal(await cache.readJson('contoso', 'tests:build:7'), null)
  assert.equal(await cache.readBytes('contoso', 'tests:build:7/s1'), null)
  assert.deepEqual(await cache.readJson('contoso', 'run:7'), { b: 2 })
  await cache.forget('Contoso')
  assert.equal(await cache.readJson('contoso', 'run:7'), null)
  await cache.writeJson('signed-out', 'run:7', { b: 2 })
  assert.equal(await cache.readJson('signed-out', 'run:7'), null)
})
