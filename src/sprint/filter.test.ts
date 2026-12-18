import { assert, test } from 'orca/testing'
import type { SprintItem } from '../shared/sprints'
import { matchesFilter, NO_FILTER } from './filter'

const item = (assignedTo: string | null, title = 'Fix login'): SprintItem => ({ id: 7, rev: 1, type: 'Task', title, state: 'New', assignedTo, parentId: null, remaining: null, url: '' })

test('mine matches the signed-in name, case-insensitively, and nothing before it is known', () => {
  assert.equal(matchesFilter(item('Ada Lovelace'), { ...NO_FILTER, who: 'mine' }, 'ada lovelace'), true)
  assert.equal(matchesFilter(item('Bob'), { ...NO_FILTER, who: 'mine' }, 'Ada Lovelace'), false)
  assert.equal(matchesFilter(item('Ada Lovelace'), { ...NO_FILTER, who: 'mine' }, null), false)
})

test('unassigned keeps only items without an assignee', () => {
  assert.equal(matchesFilter(item(null), { ...NO_FILTER, who: 'unassigned' }, null), true)
  assert.equal(matchesFilter(item('Bob'), { ...NO_FILTER, who: 'unassigned' }, null), false)
})

test('text must match every word across title, assignee, type or id', () => {
  assert.equal(matchesFilter(item('Bob'), { ...NO_FILTER, text: 'login bob' }, null), true)
  assert.equal(matchesFilter(item('Bob'), { ...NO_FILTER, text: '#7' }, null), true)
  assert.equal(matchesFilter(item('Bob'), { ...NO_FILTER, text: 'login alice' }, null), false)
})
