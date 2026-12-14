import { assert, test } from 'orca/testing'
import type { SprintItemDetail } from '../shared/sprints'
import { changesOf, splitTags } from './details'

const before: SprintItemDetail = {
  id: 1, rev: 3, type: 'Task', title: 'T', state: 'New', states: ['New', 'Active'], assignee: { displayName: 'Ada', uniqueName: 'ada@x' }, tags: 'a',
  texts: [{ ref: 'System.Description', label: 'Description', text: 'hi' }], numbers: [{ ref: 'Microsoft.VSTS.Scheduling.RemainingWork', label: 'Remaining work', value: 4 }], url: ''
}
const same = { title: 'T', state: 'New', assignee: 'ada@x', tags: 'a', texts: { 'System.Description': 'hi' }, numbers: { 'Microsoft.VSTS.Scheduling.RemainingWork': '4' } }
const bob = { displayName: 'Bob', uniqueName: 'bob@x' }

test('an untouched form produces no changes', () => {
  assert.deepEqual(changesOf(before, same, [bob]), {})
})

test('only edited fields are reported, with clearing and reassigning', () => {
  const changes = changesOf(before, { ...same, state: 'Active', assignee: 'bob@x', texts: { 'System.Description': 'new' }, numbers: { 'Microsoft.VSTS.Scheduling.RemainingWork': '' } }, [bob])
  assert.deepEqual(changes, { state: 'Active', assignee: bob, texts: { 'System.Description': 'new' }, numbers: { 'Microsoft.VSTS.Scheduling.RemainingWork': null } })
  assert.deepEqual(changesOf(before, { ...same, assignee: '' }, []), { assignee: null })
})

test('tags are split on ;, trimmed and kept once regardless of case', () => {
  assert.deepEqual(splitTags(' a;b ;; A; c '), ['a', 'b', 'c'])
})

test('tags that differ only in spacing are no change, and an added or removed tag is', () => {
  const tagged = { ...before, tags: 'a;b' }
  assert.deepEqual(changesOf(tagged, { ...same, tags: 'a; b' }, []), {})
  assert.deepEqual(changesOf(tagged, { ...same, tags: 'a; b; c' }, []), { tags: 'a; b; c' })
  assert.deepEqual(changesOf(tagged, { ...same, tags: 'b' }, []), { tags: 'b' })
})
