import { assert, test } from 'orca/testing'
import { parsePrRef } from './ref'

const REF = { org: 'contoso', projectId: 'proj-web', repoId: 'repo-web', prId: 4110 }

test('parsePrRef accepts a pull request file and refuses anything else', () => {
  assert.deepEqual(parsePrRef(`${JSON.stringify(REF, null, 2)}\n`), REF)
  assert.deepEqual(parsePrRef(JSON.stringify({ ...REF, title: 'ignored' })), REF)
  const refused = [
    '',
    '{',
    'null',
    '[]',
    JSON.stringify([REF]),
    '4110',
    JSON.stringify({ ...REF, org: '' }),
    JSON.stringify({ ...REF, projectId: '' }),
    JSON.stringify({ ...REF, repoId: 7 }),
    JSON.stringify({ ...REF, prId: '4110' }),
    JSON.stringify({ ...REF, prId: 0 }),
    JSON.stringify({ ...REF, prId: -3 }),
    JSON.stringify({ ...REF, prId: 41.5 }),
    JSON.stringify({ ...REF, prId: 2 ** 60 }),
    JSON.stringify({ org: 'contoso', projectId: 'proj-web', buildId: 4512 })
  ]
  for (const text of refused) assert.equal(parsePrRef(text), null, text)
  for (const missing of Object.keys(REF)) {
    const partial: Record<string, unknown> = { ...REF }
    delete partial[missing]
    assert.equal(parsePrRef(JSON.stringify(partial)), null, missing)
  }
})
