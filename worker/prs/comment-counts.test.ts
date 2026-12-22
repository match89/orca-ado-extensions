import { assert, test } from 'orca/testing'
import type { RawThread } from '../ado/pr-review'
import { commentCounts } from './comment-counts'

const said = { id: 1, content: 'Please add a test.', commentType: 'text' }

function thread(id: number, status: string, overrides: Partial<RawThread> = {}): RawThread {
  return { id, status, comments: [said], ...overrides }
}

test('active and pending threads are open; fixed, wont-fix, closed and by-design ones are resolved', () => {
  const threads = ['active', 'pending', 'fixed', 'wontFix', 'closed', 'byDesign'].map((status, index) => thread(index, status))
  assert.deepEqual(commentCounts(threads), { open: 2, resolved: 4 })
})

test('system-only, deleted and unknown-status threads are not counted', () => {
  const threads = [
    thread(1, 'active', { comments: [{ ...said, commentType: 'system' }] }),
    thread(2, 'active', { comments: [{ ...said, isDeleted: true }] }),
    thread(3, 'active', { comments: [] }),
    thread(4, 'fixed', { isDeleted: true }),
    thread(5, 'unknown'),
    thread(6, 'somethingNew'),
    thread(7, 'active', { comments: [{ ...said, commentType: 'system' }, said] })
  ]
  assert.deepEqual(commentCounts(threads), { open: 1, resolved: 0 })
})
