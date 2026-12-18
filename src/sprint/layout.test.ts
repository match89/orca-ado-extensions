import { assert, test } from 'orca/testing'
import { isRemoved, type SprintItem } from '../shared/sprints'
import { layoutSprint, LOOSE_GROUP, treeRows, type TreeRow } from './layout'

const item = (id: number, state: string, parentId: number | null = null): SprintItem => ({ id, rev: 1, type: 'Task', title: `T${id}`, state, assignedTo: null, parentId, remaining: null, url: '' })

const story = (id: number, state = 'Active'): SprintItem => ({ ...item(id, state), type: 'User Story' })

test('by story, every story is a lane, even without tasks, holding only its tasks; parentless tasks share the first lane', () => {
  const layout = layoutSprint([story(1), item(2, 'Done', 1), item(3, 'New', 1), item(4, 'Active'), story(5)], 'story')
  assert.deepEqual(layout.columns, ['New', 'Active', 'Done'])
  assert.deepEqual(layout.lanes.map(lane => lane.id), ['loose', '1', '5'])
  assert.deepEqual(layout.lanes[1].cells.New.map(card => card.id), [3])
  assert.deepEqual(layout.lanes[0].cells.Active.map(card => card.id), [4])
  assert.equal(layout.lanes[0].title, 'Unparented tasks')
  assert.deepEqual(Object.values(layout.lanes[2].cells).flat(), [])
})

test('flat puts every task in one lane and leaves the stories out', () => {
  const layout = layoutSprint([story(1), item(2, 'Done', 1), item(3, 'Active', 1)], 'flat')
  assert.equal(layout.lanes.length, 1)
  assert.deepEqual(layout.columns, ['Active', 'Done'])
  assert.deepEqual(layout.lanes[0].cells.Done.map(card => card.id), [2])
})

test('columns are the task states of the process, in order, without Removed or other types', () => {
  const states = {
    Task: [{ name: 'To Do', category: 'Proposed' }, { name: 'In Progress', category: 'InProgress' }, { name: 'In Review', category: 'Resolved' }, { name: 'Done', category: 'Completed' }, { name: 'Removed', category: 'Removed' }],
    'User Story': [{ name: 'New', category: 'Proposed' }, { name: 'Closed', category: 'Completed' }]
  }
  assert.deepEqual(layoutSprint([story(1, 'New'), item(2, 'Done', 1)], 'story', undefined, states).columns, ['To Do', 'In Progress', 'In Review', 'Done'])
  assert.equal(isRemoved(item(2, 'Removed'), states), true)
  assert.equal(isRemoved(item(2, 'Done'), states), false)
})

test('a filter keeps the columns but drops lanes with no matching cards', () => {
  const items = [story(1, 'New'), item(2, 'Active', 1), item(3, 'Done', 1), item(4, 'New')]
  const layout = layoutSprint(items, 'story', card => card.id === 2)
  assert.deepEqual(layout.columns, ['New', 'Active', 'Done'])
  assert.deepEqual(layout.lanes.map(lane => lane.id), ['1'])
  assert.deepEqual(layout.lanes[0].cells.Active.map(card => card.id), [2])
})

const ids = (rows: TreeRow[]) => rows.map(row => (row.kind === 'group' ? row.title : row.item.id))

test('the tree nests children under parents and keeps ancestors of matches', () => {
  const items = [item(1, 'New'), item(2, 'New', 1), item(3, 'New', 2), story(4)]
  assert.deepEqual(treeRows(items, new Set()).map(row => (row.kind === 'item' ? [row.item.id, row.depth] : null)), [[1, 0], [2, 1], [3, 2], [4, 0]])
  assert.deepEqual(ids(treeRows(items, new Set([1]))), [1, 4])
  const found = treeRows(items, new Set(), card => card.id === 3)
  assert.deepEqual(found.map(row => (row.kind === 'item' ? [row.item.id, row.dim] : null)), [[1, true], [2, true], [3, false]])
})

test('the tree gathers tasks without a parent in the sprint under a first, foldable group', () => {
  const items = [story(1), item(2, 'New', 1), item(3, 'New'), item(4, 'Done', 99)]
  const rows = treeRows(items, new Set())
  assert.deepEqual(ids(rows), ['Unparented tasks', 3, 4, 1, 2])
  assert.deepEqual(rows[0], { kind: 'group', title: 'Unparented tasks', count: 2, collapsed: false })
  assert.deepEqual(rows.slice(1, 3).map(row => (row.kind === 'item' ? row.depth : null)), [1, 1])
  assert.deepEqual(ids(treeRows(items, new Set([LOOSE_GROUP]))), ['Unparented tasks', 1, 2])
  assert.deepEqual(ids(treeRows(items, new Set(), card => card.id === 4)), ['Unparented tasks', 4])
  assert.deepEqual(ids(treeRows(items, new Set(), card => card.id === 2)), [1, 2])
  assert.deepEqual(ids(treeRows([item(3, 'New'), item(4, 'New')], new Set())), [3, 4])
})
