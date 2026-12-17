import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { createDiskCache } from '../sys/disk-cache'
import { createSwr, SWR_FRESH_MS } from './swr'

const settle = () => new Promise(resolve => setTimeout(resolve, 20))

test('saved copies answer at once, are checked in the background, and Refresh reads again', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ado-swr-'))
  const cache = createDiskCache({ fs, root, accountOf: async () => 'me', later: () => {}, log: () => {} })
  let clock = 0
  let remote = 'a'
  let reads = 0
  const read = async () => {
    reads += 1
    return remote
  }
  const changes: string[] = []
  const first = createSwr({ cache, now: () => clock, log: () => {} })
  assert.equal(await first.get('contoso', 'sprint/7', read, { changed: () => changes.push('first') }), 'a')
  await settle()

  remote = 'b'
  const restarted = createSwr({ cache, now: () => clock, log: () => {} })
  assert.equal(await restarted.get('contoso', 'sprint/7', read, { changed: () => changes.push('restarted') }), 'a')
  await settle()
  assert.deepEqual(changes, ['restarted'])
  assert.equal(await restarted.get('contoso', 'sprint/7', read, { changed: () => changes.push('again') }), 'b')
  assert.equal(reads, 2, 'a value just read is answered from memory')

  remote = 'c'
  assert.equal(await restarted.get('contoso', 'sprint/7', read, { refresh: true, changed: () => {} }), 'c')
  clock += SWR_FRESH_MS
  restarted.drop('contoso', 'sprint')
  await settle()
  assert.equal(await restarted.get('contoso', 'sprint/7', read, { changed: () => changes.push('dropped') }), 'c')
  assert.equal(reads, 4, 'a dropped group is read again, not answered from disk')
  await fs.rm(root, { recursive: true, force: true })
})
