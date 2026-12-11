import { assert, test } from 'orca/testing'
import type { Sprint, SprintItem } from '../../shared/sprints'
import { defaultSprint, planSprint } from './plan'

const item = (id: number, state: string, parentId: number | null = null): SprintItem => ({ id, rev: 1, type: 'Task', title: `T${id}`, state, assignedTo: null, parentId, url: '' })
const sprint = (id: string, timeFrame: Sprint['timeFrame']): Sprint => ({ id, name: id, path: id, startDate: null, finishDate: null, timeFrame })

test('nests children under a parent in the sprint and orders states', () => {
  const groups = planSprint([item(3, 'Done'), item(1, 'Active'), item(2, 'Active', 1), item(4, 'New', 99)])
  assert.deepEqual(groups.map(group => group.state), ['New', 'Active', 'Done'])
  assert.deepEqual(groups[1].rows[0].children.map(child => child.id), [2])
})

test('picks the current sprint, else the next, else the latest', () => {
  assert.equal(defaultSprint([sprint('a', 'past'), sprint('b', 'current'), sprint('c', 'future')])?.id, 'b')
  assert.equal(defaultSprint([sprint('a', 'past'), sprint('c', 'future')])?.id, 'c')
  assert.equal(defaultSprint([sprint('a', 'past'), sprint('z', 'past')])?.id, 'z')
  assert.equal(defaultSprint([]), null)
})
