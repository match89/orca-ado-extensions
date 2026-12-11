import { assert, test } from 'orca/testing'
import type { SprintItemDetail } from '../shared/sprints'
import { changesOf } from './details'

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
