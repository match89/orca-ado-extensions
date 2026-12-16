import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { createDownloads, downloadFolder, safeFileName } from './downloads'
import type { RunCommand } from './run'

async function setup() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'ado-downloads-'))
  const runs: string[][] = []
  const run: RunCommand = async (file, args) => {
    runs.push([file, ...args])
    return { code: 0, stdout: '', stderr: '' }
  }
  return { home, runs, downloads: createDownloads({ fs, home, folder: () => '', platform: 'darwin', run }) }
}

test('downloads: saves into Downloads and never overwrites', async () => {
  const { home, downloads } = await setup()
  const first = await downloads.save('CI 42 drop.zip', Buffer.from('one'))
  const second = await downloads.save('CI 42 drop.zip', new Response('two'))
  assert.equal(first.path, path.join(home, 'Downloads', 'CI 42 drop.zip'))
  assert.equal(second.name, 'CI 42 drop (1).zip')
  assert.equal(await fs.readFile(second.path, 'utf8'), 'two')
  assert.equal(second.size, 3)
  await fs.rm(home, { recursive: true })
})

test('downloads: reveals only files it saved', async () => {
  const { home, runs, downloads } = await setup()
  const saved = await downloads.save('logs.zip', Buffer.from('x'))
  assert.deepEqual(await downloads.reveal(saved.path), { revealed: true })
  assert.deepEqual(runs, [['open', '-R', saved.path]])
  assert.equal((await downloads.reveal('/etc/passwd')).revealed, false)
  assert.equal(runs.length, 1)
  await fs.rm(home, { recursive: true })
})

test('downloads: the folder setting and file names', () => {
  assert.equal(downloadFolder('~/ado', '/home/me'), path.join('/home/me', 'ado'))
  assert.equal(downloadFolder('  ', '/home/me'), path.join('/home/me', 'Downloads'))
  assert.equal(safeFileName('Web/CI 1.2: drop?.zip'), 'Web-CI 1.2- drop-.zip')
  assert.equal(safeFileName('...'), 'download')
})
