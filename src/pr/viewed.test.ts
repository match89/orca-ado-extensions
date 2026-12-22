import { assert, test } from 'orca/testing'
import type { ChangedFile } from '../shared/reviews'
import { isViewed, toggleViewed, viewedCount } from './viewed'

const fileAt = (path: string, revision?: string): ChangedFile => ({ path, originalPath: null, kind: 'edited', ...(revision === undefined ? {} : { revision }) })

test('a file is viewed only when it has a revision and the tick is for that revision', () => {
  assert.equal(isViewed({ '/a.ts': 'r1' }, fileAt('/a.ts', 'r1')), true)
  assert.equal(isViewed({ '/a.ts': 'r1' }, fileAt('/a.ts', 'r2')), false)
  assert.equal(isViewed({}, fileAt('/a.ts', 'r1')), false)
  assert.equal(isViewed({ '/a.ts': 'r1' }, fileAt('/a.ts')), false)
})

test('toggleViewed ticks and unticks a file and drops ticks for files no longer in the pull request', () => {
  const a = fileAt('/a.ts', 'r1')
  const b = fileAt('/b.ts', 'r1')
  const ticked = toggleViewed({ '/gone.ts': 'r9' }, a, [a, b])
  assert.deepEqual(ticked, { '/a.ts': 'r1' })
  assert.deepEqual(toggleViewed(ticked, a, [a, b]), {})
  assert.deepEqual(Object.keys(toggleViewed({ '/a.ts': 'r1', '/b.ts': 'r1' }, fileAt('/a.ts', 'r1'), [a, b])), ['/b.ts'])
  assert.deepEqual(toggleViewed({}, fileAt('/a.ts'), [a]), {}, 'a file without a revision cannot be ticked')
})

test('a push keeps ticks on files it did not change, drops them on files it did, and a renamed file starts unviewed', () => {
  const before = [fileAt('/a.ts', 'a1'), fileAt('/b.ts', 'b1'), fileAt('/c.ts', 'c1')]
  let viewed = {}
  for (const file of before) viewed = toggleViewed(viewed, file, before)
  assert.equal(viewedCount(viewed, before), 3)
  const after = [fileAt('/a.ts', 'a1'), fileAt('/b.ts', 'b2'), fileAt('/renamed/c.ts', 'c1')]
  assert.deepEqual(after.map(file => isViewed(viewed, file)), [true, false, false])
  assert.equal(viewedCount(viewed, after), 1)
  assert.deepEqual(toggleViewed(viewed, after[1], after), { '/a.ts': 'a1', '/b.ts': 'b2' }, 'ticking it again ticks the new revision and prunes the old path')
})
